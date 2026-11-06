import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rootRadius, tipRadius, type LessonPart, type LessonStep } from '../shared/lesson';

const FADE_SECONDS = 0.45;
const FOV_DEGREES = 26;
/** Room around the model for labels. */
const FRAME_MARGIN = 1.32;
const LABEL_GAP_PX = 14;
/** How quickly the view moves out to fit parts that arrive later. Higher is faster. */
const CAMERA_EASE = 3;
const CAMERA_DIRECTION = new THREE.Vector3(0.28, 0.26, 1).normalize();

type Axis = 'x' | 'y' | 'z';

interface StagePart {
  group: THREE.Group;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  radius: number;
  baseColor: THREE.Color;
  target: number;
  fade: number;
  highlighted: boolean;
  spin: Partial<Record<Axis, number>>;
  label?: HTMLElement;
  labelSide: 'above' | 'below';
}

function gearGeometry(part: Extract<LessonPart, { shape: 'gear' }>): THREE.BufferGeometry {
  const tip = tipRadius(part.teeth, part.module);
  const root = rootRadius(part.teeth, part.module);
  const pitch = (Math.PI * 2) / part.teeth;
  const at = (radius: number, angle: number) => new THREE.Vector2(Math.cos(angle) * radius, Math.sin(angle) * radius);

  const outline: THREE.Vector2[] = [];
  for (let tooth = 0; tooth < part.teeth; tooth++) {
    const center = tooth * pitch;
    outline.push(
      at(root, center - pitch * 0.33),
      at(tip, center - pitch * 0.15),
      at(tip, center + pitch * 0.15),
      at(root, center + pitch * 0.33),
    );
  }
  const shape = new THREE.Shape(outline);

  const bore = part.bore ?? root * 0.2;
  shape.holes.push(new THREE.Path().absarc(0, 0, bore, 0, Math.PI * 2, true));

  // Cut-outs make the rotation easy to see.
  const spokeRadius = (bore + root) / 2;
  const cutRadius = (root - bore) * 0.24;
  const cuts = part.teeth >= 18 ? 5 : 3;
  for (let cut = 0; cut < cuts; cut++) {
    const angle = (cut / cuts) * Math.PI * 2;
    shape.holes.push(
      new THREE.Path().absarc(Math.cos(angle) * spokeRadius, Math.sin(angle) * spokeRadius, cutRadius, 0, Math.PI * 2, true),
    );
  }

  const bevel = Math.min(part.module * 0.12, part.thickness * 0.1);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: part.thickness - bevel * 2,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
    curveSegments: 20,
  });
  geometry.translate(0, 0, -(part.thickness - bevel * 2) / 2);
  return geometry;
}

/** Centered on its origin and pointing along +Y. */
function arrowGeometry(length: number, radius: number): THREE.BufferGeometry {
  const headLength = Math.min(radius * 4, length * 0.45);
  const shaftLength = length - headLength;
  const shaft = new THREE.CylinderGeometry(radius, radius, shaftLength, 24);
  shaft.translate(0, (shaftLength - length) / 2, 0);
  const head = new THREE.ConeGeometry(radius * 2.2, headLength, 24);
  head.translate(0, (length - headLength) / 2, 0);
  return mergeGeometries([shaft, head])!;
}

function buildPart(part: LessonPart): { geometry: THREE.BufferGeometry; radius: number } {
  switch (part.shape) {
    case 'gear':
      return { geometry: gearGeometry(part), radius: tipRadius(part.teeth, part.module) };
    case 'box':
      return { geometry: new THREE.BoxGeometry(...part.size), radius: Math.hypot(...part.size) / 2 };
    case 'cylinder':
      return {
        geometry: new THREE.CylinderGeometry(part.radius, part.radius, part.height, 48),
        radius: Math.hypot(part.radius, part.height / 2),
      };
    case 'sphere':
      return { geometry: new THREE.SphereGeometry(part.radius, 48, 32), radius: part.radius };
    case 'torus':
      return { geometry: new THREE.TorusGeometry(part.radius, part.tube, 24, 72), radius: part.radius + part.tube };
    case 'cone':
      return {
        geometry: new THREE.ConeGeometry(part.radius, part.height, 48),
        radius: Math.hypot(part.radius, part.height / 2),
      };
    case 'capsule':
      return {
        geometry: new THREE.CapsuleGeometry(part.radius, part.length, 12, 32),
        radius: part.radius + part.length / 2,
      };
    case 'arrow':
      return { geometry: arrowGeometry(part.length, part.radius), radius: part.length / 2 + part.radius };
  }
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;

export class Stage {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV_DEGREES, 1, 0.1, 500);
  private readonly root = new THREE.Group();
  private readonly parts = new Map<string, StagePart>();
  private readonly projected = new THREE.Vector3();
  private readonly resize: ResizeObserver;
  private last = 0;
  private elapsed = 0;
  private bounds = new THREE.Box3();
  private readonly targetCenter = new THREE.Vector3();
  private targetDistance = 0;
  private distance = 0;
  private viewRadius = 1;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly labels: HTMLElement,
  ) {
    // Premultiplied alpha is what makes the edges blend cleanly with the desktop.
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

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
    const { geometry, radius } = buildPart(part);
    const material = new THREE.MeshStandardMaterial({
      color: part.color,
      roughness: 0.42,
      metalness: 0.1,
      transparent: true,
      opacity: 0,
    });
    const mesh = new THREE.Mesh(geometry, material);
    const group = new THREE.Group();
    group.add(mesh);
    group.position.set(...part.position);
    const [rx = 0, ry = 0, rz = 0] = part.rotation ?? [];
    group.rotation.set(THREE.MathUtils.degToRad(rx), THREE.MathUtils.degToRad(ry), THREE.MathUtils.degToRad(rz));
    group.visible = false;
    this.root.add(group);

    this.parts.set(part.id, {
      group,
      mesh,
      radius,
      baseColor: new THREE.Color(part.color),
      target: 0,
      fade: 0,
      highlighted: false,
      spin: {},
      labelSide: 'above',
    });
    const centre = new THREE.Vector3(...part.position);
    this.bounds.union(new THREE.Box3().setFromCenterAndSize(centre, new THREE.Vector3(radius, radius, radius).multiplyScalar(2)));

    const sphere = this.bounds.getBoundingSphere(new THREE.Sphere());
    this.targetCenter.copy(sphere.center).negate();
    this.targetDistance = (sphere.radius * FRAME_MARGIN) / Math.sin(THREE.MathUtils.degToRad(FOV_DEGREES / 2));
    this.viewRadius = sphere.radius;
    // The first part sets the view at once. Later ones move it gently.
    if (this.distance === 0) this.settle();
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
        part.group.visible = true;
        break;
      case 'hide':
        part.target = 0;
        break;
      case 'spin':
        part.spin[step.axis ?? 'z'] = step.speed;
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
        part.label.classList.add('visible');
        break;
      }
      case 'unlabel':
        part.label?.classList.remove('visible');
        break;
    }
  }

  /** Fades everything out. Spins keep running so nothing visibly stops first. */
  fadeAll(): void {
    for (const part of this.parts.values()) {
      part.target = 0;
      part.highlighted = false;
      part.label?.classList.remove('visible');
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
    this.scene.updateMatrixWorld();

    const pulse = 0.34 + 0.12 * Math.sin(this.elapsed * 4);
    for (const part of this.parts.values()) this.updatePart(part, dt, pulse);
    this.renderer.render(this.scene, this.camera);
  }

  private updatePart(part: StagePart, dt: number, pulse: number): void {
    const step = dt / FADE_SECONDS;
    part.fade = part.target > part.fade ? Math.min(part.target, part.fade + step) : Math.max(part.target, part.fade - step);
    const eased = easeOut(part.fade);
    part.mesh.material.opacity = eased;
    part.group.scale.setScalar(0.9 + 0.1 * eased);
    part.group.visible = part.fade > 0;

    for (const axis of ['x', 'y', 'z'] as const) part.group.rotation[axis] += (part.spin[axis] ?? 0) * dt;

    part.mesh.material.emissive.copy(part.baseColor);
    part.mesh.material.emissiveIntensity = part.highlighted ? pulse : 0;

    if (part.label) this.placeLabel(part);
  }

  private placeLabel(part: StagePart): void {
    const canvas = this.renderer.domElement;
    part.group.getWorldPosition(this.projected);
    const direction = part.labelSide === 'above' ? 1 : -1;
    this.projected.y += part.radius * direction;
    this.projected.project(this.camera);
    const x = ((this.projected.x + 1) / 2) * canvas.clientWidth;
    const y = ((1 - this.projected.y) / 2) * canvas.clientHeight;
    const offset = part.labelSide === 'above' ? `calc(-100% - ${LABEL_GAP_PX}px)` : `${LABEL_GAP_PX}px`;
    part.label!.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${offset})`;
  }

  private fitCanvas(): void {
    const box = this.renderer.domElement.parentElement!.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    this.renderer.setSize(box.width, box.height, false);
    this.camera.aspect = box.width / box.height;
    this.camera.updateProjectionMatrix();
  }

  /** Clears the canvas, so an old frame cannot flash when the window next appears. */
  renderEmpty(): void {
    this.renderer.render(this.scene, this.camera);
  }

  clear(): void {
    for (const part of this.parts.values()) {
      part.mesh.geometry.dispose();
      part.mesh.material.dispose();
      part.label?.remove();
    }
    this.parts.clear();
    this.root.clear();
  }
}
