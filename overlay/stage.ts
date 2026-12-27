import * as THREE from 'three';
import type { LessonPart, LessonStep, MaterialName } from '../shared/lesson';
import { layoutLabels, type LabelPosition } from '../shared/label-layout';
import { buildPieces } from './geometry';

const FADE_SECONDS = 0.45;
const GHOST_SECONDS = 0.5;
const CUT_SECONDS = 0.9;
const FOV_DEGREES = 26;
/** Room around the model for labels. */
const FRAME_MARGIN = 1.2;
const LABEL_GAP_PX = 14;
/** Clear space between two labels, and between a label and the edge of the stage. */
const LABEL_SPACING_PX = 4;
/** A moved label stays put until another spot is this much closer to its part. */
const LABEL_HOLD_PX = 10;
/** How quickly a label moves to a new spot. Higher is faster. */
const LABEL_EASE = 10;
/** How quickly the view moves out to fit parts that arrive later. Higher is faster. */
const CAMERA_EASE = 3;
const CAMERA_DIRECTION = new THREE.Vector3(0.28, 0.26, 1).normalize();
const DEFAULT_GHOST_OPACITY = 0.22;
const TAU = Math.PI * 2;
/** How long a part takes to get from wherever it was to the start of a new motion. */
const ANIMATE_BLEND_SECONDS = 0.3;
const RAD = Math.PI / 180;
/** Extra glow on the part under the mouse, and on the one you clicked. */
const HOVER_GLOW = 0.22;
const SELECTED_GLOW = 0.6;
/** How quickly that glow comes and goes. Higher is faster. */
const GLOW_EASE = 14;
/** Fainter than this and a part is a shell to click through, not the thing you meant. */
const SOLID_ENOUGH = 0.5;
/** How close, in pixels, a click must be to a part that is too small to hit. */
const PICK_REACH_PX = 24;

type Axis = 'x' | 'y' | 'z';
const AXIS_VECTORS: Record<Axis, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

interface Finish {
  shininess: number;
  /** How much of the color's own hue is in its highlight. 0 gives a white or grey highlight. */
  tint: number;
  specular: number;
  opacity: number;
  glow: number;
}

// Plain shading with no shadows or reflections, which is cheaper than what it replaced.
const FINISHES: Record<MaterialName, Finish> = {
  plastic: { shininess: 55, tint: 0, specular: 0.3, opacity: 1, glow: 0 },
  metal: { shininess: 110, tint: 0.8, specular: 0.85, opacity: 1, glow: 0 },
  matte: { shininess: 6, tint: 0, specular: 0.06, opacity: 1, glow: 0 },
  rubber: { shininess: 16, tint: 0, specular: 0.14, opacity: 1, glow: 0 },
  glass: { shininess: 140, tint: 0, specular: 0.9, opacity: 0.28, glow: 0 },
  glow: { shininess: 1, tint: 0, specular: 0, opacity: 1, glow: 1 },
};

interface PieceMesh {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhongMaterial> | THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshPhongMaterial>;
  finish: Finish;
  baseColor: THREE.Color;
}

interface Stream {
  curve: THREE.CatmullRomCurve3;
  mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshPhongMaterial>;
  speed: number;
  spread: number;
  offsets: THREE.Vector3[];
}

interface StagePart {
  /** Holds position and motion. Children attach here, so they move with it. */
  group: THREE.Group;
  /** Holds the visible surfaces, which fade without affecting any children. */
  content: THREE.Group;
  pieces: PieceMesh[];
  basePosition: THREE.Vector3;
  baseRotation: THREE.Euler;
  localCenter: THREE.Vector3;
  radius: number;
  target: number;
  fade: number;
  highlighted: boolean;
  /** Glow from the mouse, easing toward what it should be. */
  attention: number;
  spin: Partial<Record<Axis, number>>;
  spun: Record<Axis, number>;
  slide?: { axis: Axis; distance: number; speed: number };
  swing?: { axis: Axis; angle: number; speed: number };
  pulse?: { amount: number; speed: number };
  follow?: { curve: THREE.CatmullRomCurve3; speed: number; startedAt: number };
  animate?: { frames: readonly (readonly number[])[]; period: number; loop: boolean; startedAt: number; from: number[] };
  ghost: number;
  ghostTarget: number;
  cut?: { axis: Axis; progress: number; plane: THREE.Plane; target: number };
  stream?: Stream;
  label?: HTMLElement;
  labelSide: 'above' | 'below';
  /** The order labels were shown in, which is their priority. Zero while not showing. */
  labelRank: number;
  /** Zero until measured. */
  labelWidth: number;
  labelHeight: number;
  /** Where the label would sit if nothing else were in the way. */
  labelWanted: LabelPosition;
  /** The spot chosen for the label, as an offset from where it wants to be. */
  labelGoal?: LabelPosition;
  /** Its current offset, easing toward the goal. */
  labelShift?: LabelPosition;
}

function makeMaterial(name: MaterialName, color: THREE.Color): THREE.MeshPhongMaterial {
  const finish = FINISHES[name];
  const specular = new THREE.Color(0xffffff).lerp(color, finish.tint).multiplyScalar(finish.specular);
  return new THREE.MeshPhongMaterial({
    color,
    specular,
    shininess: finish.shininess,
    transparent: true,
    opacity: 0,
    emissive: color,
    emissiveIntensity: finish.glow,
    depthWrite: name !== 'glass',
  });
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;

export class Stage {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV_DEGREES, 1, 0.1, 500);
  private readonly root = new THREE.Group();
  private readonly parts = new Map<string, StagePart>();
  private readonly projected = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly resize: ResizeObserver;
  private last = 0;
  private elapsed = 0;
  private bounds = new THREE.Box3();
  private readonly targetCenter = new THREE.Vector3();
  private targetDistance = 0;
  private distance = 0;
  private viewRadius = 1;
  private labelCount = 0;
  private readonly raycaster = new THREE.Raycaster();
  private hoveredId?: string;
  private selectedId?: string;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly labels: HTMLElement,
  ) {
    // Premultiplied alpha is what makes the edges blend cleanly with the desktop.
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;

    this.scene.add(this.root);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 2.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 4, 6);
    this.scene.add(key);

    this.resize = new ResizeObserver(() => this.fitCanvas());
    this.resize.observe(canvas.parentElement ?? canvas);
    this.fitCanvas();
  }

  get gpuName(): string {
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  }

  /** Empties the stage for a new lesson, whose parts then arrive through addPart. */
  begin(): void {
    this.clear();
    this.bounds = new THREE.Box3();
    this.distance = 0;
    this.last = 0;
    this.elapsed = 0;
  }

  addPart(part: LessonPart): void {
    let built: ReturnType<typeof buildPieces>;
    try {
      built = buildPieces(part);
    } catch {
      // Valid numbers can still describe an impossible shape. The rest of the lesson carries on.
      return;
    }
    const parent = part.parent ? this.parts.get(part.parent) : undefined;
    const group = new THREE.Group();
    group.position.set(...part.position);
    const [rx = 0, ry = 0, rz = 0] = part.rotation ?? [];
    group.rotation.set(THREE.MathUtils.degToRad(rx), THREE.MathUtils.degToRad(ry), THREE.MathUtils.degToRad(rz));
    (parent?.group ?? this.root).add(group);
    const content = new THREE.Group();
    content.visible = false;
    group.add(content);

    const pieces: PieceMesh[] = built.map(piece => {
      const color = new THREE.Color(piece.color);
      const mesh = new THREE.Mesh(piece.geometry, makeMaterial(piece.material, color));
      if (piece.material === 'glass') mesh.renderOrder = 1;
      content.add(mesh);
      return { mesh, finish: FINISHES[piece.material], baseColor: color };
    });

    const stream = part.shape === 'stream' ? this.buildStream(part, content, pieces) : undefined;
    const box = new THREE.Box3();
    if (stream) for (const point of part.shape === 'stream' ? part.path : []) box.expandByPoint(new THREE.Vector3(...point));
    else for (const piece of pieces) box.union(new THREE.Box3().setFromBufferAttribute(piece.mesh.geometry.getAttribute('position') as THREE.BufferAttribute));
    const sphere = box.getBoundingSphere(new THREE.Sphere());

    this.parts.set(part.id, {
      group,
      content,
      pieces,
      basePosition: group.position.clone(),
      baseRotation: group.rotation.clone(),
      localCenter: sphere.center,
      radius: sphere.radius,
      target: 0,
      fade: 0,
      highlighted: false,
      attention: 0,
      spin: {},
      spun: { x: 0, y: 0, z: 0 },
      ghost: 1,
      ghostTarget: 1,
      stream,
      labelSide: 'above',
      labelRank: 0,
      labelWidth: 0,
      labelHeight: 0,
      labelWanted: { x: 0, y: 0 },
    });

    this.extendBounds(group, box);
  }

  private buildStream(part: Extract<LessonPart, { shape: 'stream' }>, content: THREE.Group, pieces: PieceMesh[]): Stream {
    const color = new THREE.Color(part.color);
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(part.size, 8, 6), makeMaterial(part.material ?? 'glow', color), part.count);
    mesh.frustumCulled = false;
    content.add(mesh);
    pieces.push({ mesh, finish: FINISHES[part.material ?? 'glow'], baseColor: color });
    const spread = part.spread ?? 0;
    // Evenly scattered without randomness, so a replay looks the same.
    const offsets = Array.from({ length: part.count }, (_, i) => {
      const angle = i * 2.399963;
      const distance = Math.sqrt((i + 0.5) / part.count) * spread;
      return new THREE.Vector3(Math.cos(angle) * distance, Math.sin(angle) * distance, Math.sin(angle * 1.7) * distance);
    });
    return { curve: new THREE.CatmullRomCurve3(part.path.map(point => new THREE.Vector3(...point))), mesh, speed: part.speed, spread, offsets };
  }

  /** Grows the framed area to include this part, wherever its parents have put it. */
  private extendBounds(group: THREE.Group, box: THREE.Box3): void {
    const placed = box.clone();
    for (let node: THREE.Object3D | null = group; node && node !== this.root; node = node.parent) {
      node.updateMatrix();
      placed.applyMatrix4(node.matrix);
    }
    this.bounds.union(placed);
    this.frameBounds();
    // The first part sets the view at once. Later ones move it gently.
    if (this.distance === 0) this.settle();
  }

  /** Finds how far back the camera must sit for the model to fill the view's actual shape. */
  private frameBounds(): void {
    if (this.bounds.isEmpty()) return;
    const overall = this.bounds.getBoundingSphere(new THREE.Sphere());
    const center = this.bounds.getCenter(new THREE.Vector3());
    const right = new THREE.Vector3(0, 1, 0).cross(CAMERA_DIRECTION).normalize();
    const up = CAMERA_DIRECTION.clone().cross(right);
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(FOV_DEGREES / 2));
    const { min, max } = this.bounds;
    let distance = 0;
    for (const x of [min.x, max.x]) {
      for (const y of [min.y, max.y]) {
        for (const z of [min.z, max.z]) {
          const corner = new THREE.Vector3(x, y, z).sub(center);
          const depth = corner.dot(CAMERA_DIRECTION);
          distance = Math.max(distance, depth + (Math.abs(corner.dot(right)) * FRAME_MARGIN) / (tanHalf * this.camera.aspect), depth + (Math.abs(corner.dot(up)) * FRAME_MARGIN) / tanHalf);
        }
      }
    }
    this.targetCenter.copy(center).negate();
    this.targetDistance = distance;
    this.viewRadius = overall.radius;
  }

  /** Jumps straight to the final view, for a lesson whose parts are all known up front. */
  settle(): void {
    this.distance = this.targetDistance;
    this.root.position.copy(this.targetCenter);
    this.placeCamera();
  }

  private placeCamera(): void {
    this.camera.position.copy(CAMERA_DIRECTION).multiplyScalar(this.distance);
    this.camera.near = Math.max(0.01, this.distance - this.viewRadius * 3);
    this.camera.far = this.distance + this.viewRadius * 3;
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  }

  apply(step: LessonStep): void {
    const part = this.parts.get(step.part);
    if (!part) return;
    switch (step.op) {
      case 'show':
        part.target = 1;
        part.content.visible = true;
        break;
      case 'hide':
        part.target = 0;
        break;
      case 'spin':
        part.spin[step.axis ?? 'z'] = step.speed;
        break;
      case 'slide':
        part.slide = { axis: step.axis, distance: step.distance, speed: step.speed };
        break;
      case 'swing':
        part.swing = { axis: step.axis, angle: THREE.MathUtils.degToRad(step.angle), speed: step.speed };
        break;
      case 'pulse':
        part.pulse = { amount: step.amount, speed: step.speed };
        break;
      case 'follow':
        part.follow = { curve: new THREE.CatmullRomCurve3(step.path.map(point => new THREE.Vector3(...point))), speed: step.speed, startedAt: this.elapsed };
        break;
      case 'animate': {
        const { position, rotation } = part.group;
        part.animate = { frames: step.frames, period: step.period, loop: step.loop === true, startedAt: this.elapsed, from: [position.x, position.y, position.z, rotation.x, rotation.y, rotation.z] };
        break;
      }
      case 'stop':
        part.spin = {};
        part.slide = part.swing = part.pulse = part.follow = part.animate = undefined;
        break;
      case 'ghost':
        part.ghostTarget = step.opacity ?? DEFAULT_GHOST_OPACITY;
        break;
      case 'solid':
        part.ghostTarget = 1;
        break;
      case 'cut':
        this.startCut(part, step.axis ?? 'z');
        break;
      case 'uncut':
        if (part.cut) part.cut.target = 0;
        break;
      case 'highlight':
        part.highlighted = true;
        break;
      case 'unhighlight':
        part.highlighted = false;
        break;
      case 'label': {
        part.label ??= this.labels.appendChild(Object.assign(document.createElement('div'), { className: 'label' }));
        part.label.textContent = step.text;
        part.labelSide = step.side ?? 'above';
        part.labelWidth = 0;
        if (!part.labelRank) {
          // It is invisible until now, so it starts at its spot rather than gliding there.
          part.labelRank = ++this.labelCount;
          part.labelGoal = part.labelShift = undefined;
        }
        part.label.classList.add('visible');
        break;
      }
      case 'unlabel':
        part.label?.classList.remove('visible');
        part.labelRank = 0;
        break;
    }
  }

  private startCut(part: StagePart, axis: Axis): void {
    const plane = part.cut?.plane ?? new THREE.Plane();
    part.cut = { axis, plane, progress: part.cut?.progress ?? 0, target: 1 };
    for (const piece of part.pieces) {
      // The inside of the shell has to be drawn once the front is sliced away.
      piece.mesh.material.side = THREE.DoubleSide;
      piece.mesh.material.clippingPlanes = [plane];
      piece.mesh.material.needsUpdate = true;
    }
  }

  /** Fades everything out. Motion keeps running so nothing visibly stops first. */
  fadeAll(): void {
    for (const part of this.parts.values()) {
      part.target = 0;
      part.highlighted = false;
      part.label?.classList.remove('visible');
      part.labelRank = 0;
    }
  }

  frame(now: number): void {
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 0;
    this.last = now;
    this.elapsed += dt;

    if (this.distance > 0) {
      const ease = 1 - Math.exp(-CAMERA_EASE * dt);
      this.distance += (this.targetDistance - this.distance) * ease;
      this.root.position.lerp(this.targetCenter, ease);
      this.placeCamera();
    }

    // A slow drift, so the model reads as floating.
    this.scene.rotation.y = Math.sin(this.elapsed * 0.45) * 0.07;
    this.scene.rotation.x = Math.sin(this.elapsed * 0.33) * 0.03;

    for (const part of this.parts.values()) this.movePart(part, dt);
    this.scene.updateMatrixWorld(true);

    const pulse = 0.34 + 0.12 * Math.sin(this.elapsed * 4);
    for (const part of this.parts.values()) this.updatePart(part, dt, pulse);
    this.placeLabels(dt);
    this.renderer.render(this.scene, this.camera);
  }

  private movePart(part: StagePart, dt: number): void {
    const t = this.elapsed;
    part.group.position.copy(part.basePosition);
    if (part.follow) {
      const lap = ((t - part.follow.startedAt) * part.follow.speed) % 1;
      part.follow.curve.getPointAt(lap, part.group.position);
    }
    if (part.slide) part.group.position[part.slide.axis] += Math.sin(t * part.slide.speed * TAU) * part.slide.distance;

    for (const axis of ['x', 'y', 'z'] as const) {
      part.spun[axis] += (part.spin[axis] ?? 0) * dt;
      part.group.rotation[axis] = part.baseRotation[axis] + part.spun[axis];
    }
    if (part.swing) part.group.rotation[part.swing.axis] += Math.sin(t * part.swing.speed * TAU) * part.swing.angle;
    if (part.animate) this.applyAnimation(part, part.animate);
  }

  private applyAnimation(part: StagePart, motion: NonNullable<StagePart['animate']>): void {
    const running = this.elapsed - motion.startedAt;
    const progress = motion.loop ? (running / motion.period) % 1 : Math.min(running / motion.period, 1);
    const last = motion.frames.length - 1;
    const exact = progress * last;
    const index = Math.min(Math.floor(exact), last - 1);
    const mix = exact - index;
    const pose = motion.frames[index].map((value, slot) => {
      const amount = value + (motion.frames[index + 1][slot] - value) * mix;
      return slot < 3 ? amount : amount * RAD;
    });
    const blend = Math.min(running / ANIMATE_BLEND_SECONDS, 1);
    if (blend < 1) {
      for (let slot = 0; slot < 6; slot++) {
        // Angles take the short way round, so a crank at 720 degrees does not unwind to 0.
        const gap = slot < 3 ? pose[slot] - motion.from[slot] : Math.atan2(Math.sin(pose[slot] - motion.from[slot]), Math.cos(pose[slot] - motion.from[slot]));
        pose[slot] = motion.from[slot] + gap * blend;
      }
    }
    part.group.position.set(pose[0], pose[1], pose[2]);
    part.group.rotation.set(pose[3], pose[4], pose[5]);
  }

  private updatePart(part: StagePart, dt: number, pulse: number): void {
    const step = dt / FADE_SECONDS;
    part.fade = part.target > part.fade ? Math.min(part.target, part.fade + step) : Math.max(part.target, part.fade - step);
    const ghostStep = dt / GHOST_SECONDS;
    part.ghost += Math.sign(part.ghostTarget - part.ghost) * Math.min(Math.abs(part.ghostTarget - part.ghost), ghostStep);
    const eased = easeOut(part.fade);
    const beat = part.pulse ? 1 + part.pulse.amount * (0.5 + 0.5 * Math.sin(this.elapsed * part.pulse.speed * TAU)) : 1;
    part.content.scale.setScalar((0.9 + 0.1 * eased) * beat);
    part.content.visible = part.fade > 0;
    if (!part.content.visible) return;

    const marked = this.parts.get(this.selectedId ?? '') === part ? SELECTED_GLOW : this.parts.get(this.hoveredId ?? '') === part ? HOVER_GLOW : 0;
    part.attention += (marked - part.attention) * (1 - Math.exp(-GLOW_EASE * dt));
    for (const piece of part.pieces) {
      piece.mesh.material.opacity = eased * piece.finish.opacity * part.ghost;
      piece.mesh.material.emissiveIntensity = piece.finish.glow + (part.highlighted ? pulse : 0) + part.attention;
    }
    if (part.cut) this.updateCut(part, dt);
    if (part.stream) this.updateStream(part.stream);
  }

  private updateCut(part: StagePart, dt: number): void {
    const cut = part.cut!;
    const step = dt / CUT_SECONDS;
    cut.progress += Math.sign(cut.target - cut.progress) * Math.min(Math.abs(cut.target - cut.progress), step);
    // The cut sweeps from outside the part to its center, removing the side facing that axis.
    const normal = this.scratch.copy(AXIS_VECTORS[cut.axis]).applyQuaternion(this.scene.quaternion).clone();
    const offset = part.radius * (1 - easeOut(cut.progress)) * 1.05;
    const point = part.localCenter.clone().applyMatrix4(part.group.matrixWorld).addScaledVector(normal, offset);
    cut.plane.setFromNormalAndCoplanarPoint(normal.negate(), point);
  }

  private updateStream(stream: Stream): void {
    const count = stream.offsets.length;
    for (let i = 0; i < count; i++) {
      const lap = (this.elapsed * stream.speed + i / count) % 1;
      stream.curve.getPointAt(lap, this.scratch).add(stream.offsets[i]);
      this.matrix.makeTranslation(this.scratch.x, this.scratch.y, this.scratch.z);
      stream.mesh.setMatrixAt(i, this.matrix);
    }
    stream.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Where the label would sit on its own, in the label container's coordinates. */
  private wantedLabelSpot(part: StagePart, width: number, height: number): void {
    this.projected.copy(part.localCenter).applyMatrix4(part.group.matrixWorld);
    const direction = part.labelSide === 'above' ? 1 : -1;
    this.projected.y += part.radius * direction;
    this.projected.project(this.camera);
    const x = ((this.projected.x + 1) / 2) * width;
    const y = ((1 - this.projected.y) / 2) * height;
    part.labelWanted.x = x - part.labelWidth / 2;
    part.labelWanted.y = part.labelSide === 'above' ? y - part.labelHeight - LABEL_GAP_PX : y + LABEL_GAP_PX;
  }

  /** Lays out all the labels together, because where one can go depends on the others. */
  private placeLabels(dt: number): void {
    const width = this.labels.clientWidth;
    const height = this.labels.clientHeight;
    if (width === 0 || height === 0) return;

    const labelled: StagePart[] = [];
    for (const part of this.parts.values()) {
      if (!part.label) continue;
      if (!part.labelWidth) {
        part.labelWidth = part.label.offsetWidth;
        part.labelHeight = part.label.offsetHeight;
      }
      this.wantedLabelSpot(part, width, height);
      labelled.push(part);
    }

    const shown = labelled.filter(part => part.labelRank > 0).sort((a, b) => a.labelRank - b.labelRank);
    const bounds = { left: LABEL_SPACING_PX, top: LABEL_SPACING_PX, right: width - LABEL_SPACING_PX, bottom: height - LABEL_SPACING_PX };
    const size = (part: StagePart) => ({ width: part.labelWidth, height: part.labelHeight });
    const offsetFromWanted = (part: StagePart, offset: LabelPosition) => ({ x: part.labelWanted.x + offset.x, y: part.labelWanted.y + offset.y });

    const goals = layoutLabels(
      shown.map(part => ({ ...part.labelWanted, ...size(part), held: part.labelGoal && offsetFromWanted(part, part.labelGoal) })),
      bounds,
      { gap: LABEL_SPACING_PX, hold: LABEL_HOLD_PX },
    );
    const ease = 1 - Math.exp(-LABEL_EASE * dt);
    shown.forEach((part, index) => {
      const goal = { x: goals[index].x - part.labelWanted.x, y: goals[index].y - part.labelWanted.y };
      const shift = part.labelShift ?? goal;
      part.labelGoal = goal;
      part.labelShift = { x: shift.x + (goal.x - shift.x) * ease, y: shift.y + (goal.y - shift.y) * ease };
    });

    // Two labels can still cross while easing to new spots, so what is drawn gets resolved as well.
    const drawn = layoutLabels(
      shown.map(part => ({ ...offsetFromWanted(part, part.labelShift!), ...size(part) })),
      bounds,
      { gap: LABEL_SPACING_PX },
    );
    const spots = new Map(shown.map((part, index) => [part, drawn[index]]));
    for (const part of labelled) {
      const spot = spots.get(part) ?? offsetFromWanted(part, part.labelShift ?? { x: 0, y: 0 });
      part.label!.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`;
    }
  }

  private fitCanvas(): void {
    const box = this.renderer.domElement.parentElement!.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    // Label text can be sized relative to its container, so measure again.
    for (const part of this.parts.values()) part.labelWidth = 0;
    this.renderer.setSize(box.width, box.height, false);
    this.camera.aspect = box.width / box.height;
    this.camera.updateProjectionMatrix();
    this.frameBounds();
  }

  /**
   * The part at a spot on the canvas. Solid parts come first, so a click goes through a glass
   * casing to what is inside it, then anything small and close by, then the casing itself.
   */
  pick(x: number, y: number): string | undefined {
    const canvas = this.renderer.domElement;
    if (!this.parts.size) return undefined;
    this.raycaster.setFromCamera(new THREE.Vector2((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2), this.camera);
    let shell: { id: string; distance: number } | undefined;
    let solid: { id: string; distance: number } | undefined;
    for (const [id, part] of this.parts) {
      if (part.target === 0) continue;
      for (const { mesh, finish } of part.pieces) {
        // The particles move, so where they were is no use.
        if (mesh instanceof THREE.InstancedMesh) mesh.boundingSphere = null;
        // The half that was cut away is still there, only not drawn.
        const hit = this.raycaster.intersectObject(mesh, false).find(({ point }) => !part.cut || part.cut.plane.distanceToPoint(point) >= 0);
        if (!hit) continue;
        if (finish.opacity * part.ghost < SOLID_ENOUGH) {
          if (!shell || hit.distance < shell.distance) shell = { id, distance: hit.distance };
        } else if (!solid || hit.distance < solid.distance) solid = { id, distance: hit.distance };
      }
    }
    return solid?.id ?? this.nearest(x, y, shell?.id) ?? shell?.id;
  }

  private nearest(x: number, y: number, except?: string): string | undefined {
    let best: string | undefined;
    let reach = PICK_REACH_PX;
    for (const id of this.parts.keys()) {
      const point = id === except ? undefined : this.pointOf(id);
      const away = point ? Math.hypot(point.x - x, point.y - y) : Infinity;
      if (away < reach) [best, reach] = [id, away];
    }
    return best;
  }

  /** The part a label belongs to. */
  labelled(element: Element): string | undefined {
    return [...this.parts].find(([, part]) => part.label === element)?.[0];
  }

  /** What a part is called on screen. */
  labelOf(id: string): string | undefined {
    const part = this.parts.get(id);
    return part?.labelRank ? (part.label?.textContent ?? undefined) : undefined;
  }

  mark(state: 'hovered' | 'selected', id: string | undefined): void {
    if (state === 'hovered') this.hoveredId = id;
    else {
      this.selectedId = id;
      for (const [key, part] of this.parts) part.label?.classList.toggle('selected', key === id);
    }
  }

  /** Where a showing part currently is on the canvas, for the pointer. */
  pointOf(id: string): { x: number; y: number } | undefined {
    const part = this.parts.get(id);
    if (!part || part.target === 0) return undefined;
    const point = part.localCenter.clone().applyMatrix4(part.group.matrixWorld).project(this.camera);
    const canvas = this.renderer.domElement;
    return { x: ((point.x + 1) / 2) * canvas.clientWidth, y: ((1 - point.y) / 2) * canvas.clientHeight };
  }

  /** Clears the canvas, so an old frame cannot flash when the window next appears. */
  renderEmpty(): void {
    this.renderer.render(this.scene, this.camera);
  }

  clear(): void {
    for (const part of this.parts.values()) {
      for (const piece of part.pieces) {
        piece.mesh.geometry.dispose();
        piece.mesh.material.dispose();
        if (piece.mesh instanceof THREE.InstancedMesh) piece.mesh.dispose();
      }
      part.label?.remove();
    }
    this.parts.clear();
    this.hoveredId = this.selectedId = undefined;
    this.root.clear();
  }
}
