import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { blobMesh } from '../shared/blob';
import { rootRadius, tipRadius, type LessonPart, type MaterialName } from '../shared/lesson';

/** One colored surface. A simple part has one, and a library component has several. */
export interface Piece {
  geometry: THREE.BufferGeometry;
  color: string;
  material: MaterialName;
}

type Shape<K extends LessonPart['shape']> = Extract<LessonPart, { shape: K }>;

const v2 = (x: number, y: number) => new THREE.Vector2(x, y);
const v3 = (p: readonly number[]) => new THREE.Vector3(p[0], p[1], p[2]);
const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts.map(part => part.index ? part.toNonIndexed() : part))!;
const STEEL = '#B9C0C9';
const DARK = '#2A2F36';
const BRASS = '#C9A24B';

function gearGeometry(part: Shape<'gear'>): THREE.BufferGeometry {
  const tip = tipRadius(part.teeth, part.module);
  const root = rootRadius(part.teeth, part.module);
  const pitch = (Math.PI * 2) / part.teeth;
  const at = (radius: number, angle: number) => v2(Math.cos(angle) * radius, Math.sin(angle) * radius);

  const outline: THREE.Vector2[] = [];
  for (let tooth = 0; tooth < part.teeth; tooth++) {
    const center = tooth * pitch;
    outline.push(at(root, center - pitch * 0.33), at(tip, center - pitch * 0.15), at(tip, center + pitch * 0.15), at(root, center + pitch * 0.33));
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
    shape.holes.push(new THREE.Path().absarc(Math.cos(angle) * spokeRadius, Math.sin(angle) * spokeRadius, cutRadius, 0, Math.PI * 2, true));
  }

  const bevel = Math.min(part.module * 0.12, part.thickness * 0.1);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: part.thickness - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, curveSegments: 20 });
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
  return merge([shaft, head]);
}

/** Profiles can be written in either direction, but only one of them faces outward. */
function facingOutward(profile: readonly (readonly [number, number])[]): readonly (readonly [number, number])[] {
  const loop = [...profile, [0, profile[profile.length - 1][1]] as const, [0, profile[0][1]] as const];
  let area = 0;
  loop.forEach(([r, y], i) => {
    const [nextR, nextY] = loop[(i + 1) % loop.length];
    area += r * nextY - nextR * y;
  });
  return area < 0 ? [...profile].reverse() : profile;
}

function latheGeometry(profile: readonly (readonly [number, number])[]): THREE.BufferGeometry {
  return new THREE.LatheGeometry(facingOutward(profile).map(([r, y]) => v2(r, y)), 56);
}

function tubeGeometry(path: readonly (readonly number[])[], radius: number, closed = false): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(path.map(v3), closed, 'centripetal');
  return new THREE.TubeGeometry(curve, Math.min(400, path.length * 16), radius, 14, closed);
}

function helixPoints(radius: number, coils: number, length: number): number[][] {
  const steps = Math.max(24, Math.round(coils * 18));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const angle = t * coils * Math.PI * 2;
    return [Math.cos(angle) * radius, t * length - length / 2, Math.sin(angle) * radius];
  });
}

function extrudeGeometry(part: Shape<'extrude'>): THREE.BufferGeometry {
  const shape = new THREE.Shape(part.outline.map(([x, y]) => v2(x, y)));
  for (const hole of part.holes ?? []) shape.holes.push(new THREE.Path(hole.map(([x, y]) => v2(x, y))));
  const bevel = part.depth * 0.08;
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: part.depth - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 16 });
  geometry.translate(0, 0, -(part.depth - bevel * 2) / 2);
  return geometry;
}

function blobGeometry(balls: Parameters<typeof blobMesh>[0], sticks?: Parameters<typeof blobMesh>[1]): THREE.BufferGeometry {
  const mesh = blobMesh(balls, sticks);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

function basicGeometry(part: LessonPart): THREE.BufferGeometry {
  switch (part.shape) {
    case 'gear':
      return gearGeometry(part);
    case 'box':
      return new THREE.BoxGeometry(...part.size);
    case 'cylinder':
      return new THREE.CylinderGeometry(part.radius, part.radius, part.height, 48);
    case 'sphere':
      return new THREE.SphereGeometry(part.radius, 48, 32);
    case 'torus':
      return new THREE.TorusGeometry(part.radius, part.tube, 24, 72);
    case 'cone':
      return new THREE.ConeGeometry(part.radius, part.height, 48);
    case 'capsule':
      return new THREE.CapsuleGeometry(part.radius, part.length, 12, 32);
    case 'arrow':
      return arrowGeometry(part.length, part.radius);
    case 'lathe':
      return latheGeometry(part.profile);
    case 'tube':
      return tubeGeometry(part.path, part.radius, part.closed);
    case 'spring':
      return tubeGeometry(helixPoints(part.radius, part.coils, part.length), part.wire);
    case 'extrude':
      return extrudeGeometry(part);
    case 'blob':
      return blobGeometry(part.balls, part.sticks);
    default:
      throw new Error(`No basic geometry for ${part.shape}`);
  }
}

// ---- The library of ready-made parts. Each is built at size 1 and scaled to fit.

const radial = (count: number, make: (angle: number) => THREE.BufferGeometry) => merge(Array.from({ length: count }, (_, i) => make((i / count) * Math.PI * 2)));
/** A cylinder whose axis runs along Z, the way a wheel's axle does. */
const axle = (radius: number, length: number) => new THREE.CylinderGeometry(radius, radius, length, 32).rotateX(Math.PI / 2);
const ring = (inner: number, outer: number, height: number) => latheGeometry([[inner, -height / 2], [outer, -height / 2], [outer, height / 2], [inner, height / 2], [inner, -height / 2]]).rotateX(Math.PI / 2);

const COMPONENTS: Record<string, (color: string, count?: number) => Piece[]> = {
  wheel: (color, count = 18) => [
    { geometry: new THREE.TorusGeometry(0.44, 0.06, 18, 72), color: DARK, material: 'rubber' },
    { geometry: new THREE.TorusGeometry(0.38, 0.018, 12, 72), color, material: 'metal' },
    { geometry: radial(count, a => new THREE.CylinderGeometry(0.005, 0.005, 0.34, 6).translate(0, 0.2, 0).rotateZ(a)), color: STEEL, material: 'metal' },
    { geometry: axle(0.05, 0.1), color: STEEL, material: 'metal' },
  ],
  piston: color => [
    { geometry: latheGeometry([[0, 0.5], [0.28, 0.5], [0.3, 0.46], [0.3, 0.12], [0, 0.12]]), color, material: 'metal' },
    { geometry: merge([0.42, 0.36, 0.3].map(y => new THREE.TorusGeometry(0.3, 0.012, 8, 56).rotateX(Math.PI / 2).translate(0, y, 0))), color: DARK, material: 'rubber' },
    { geometry: new THREE.CylinderGeometry(0.07, 0.09, 0.56, 20).translate(0, -0.16, 0), color: STEEL, material: 'metal' },
    { geometry: axle(0.11, 0.2).translate(0, -0.44, 0), color: STEEL, material: 'metal' },
  ],
  casing: color => [
    { geometry: latheGeometry([[0.34, -0.5], [0.4, -0.5], [0.4, 0.44], [0.48, 0.44], [0.48, 0.5], [0.34, 0.5], [0.34, -0.5]]), color, material: 'glass' },
  ],
  turbine: (color, count = 22) => [
    { geometry: radial(count, a => new THREE.BoxGeometry(0.34, 0.03, 0.07).rotateX(0.5).translate(0.28, 0, 0).rotateZ(a)), color, material: 'metal' },
    { geometry: ring(0.42, 0.5, 0.09), color: STEEL, material: 'metal' },
    { geometry: axle(0.12, 0.18), color: STEEL, material: 'metal' },
  ],
  fan: (color, count = 3) => [
    { geometry: radial(count, a => new THREE.SphereGeometry(0.1, 20, 12).scale(2.1, 0.8, 0.14).rotateX(0.45).translate(0.28, 0, 0).rotateZ(a)), color, material: 'plastic' },
    { geometry: latheGeometry([[0, 0.12], [0.08, 0.09], [0.09, 0], [0.09, -0.08], [0, -0.08]]).rotateX(Math.PI / 2), color: STEEL, material: 'metal' },
  ],
  bearing: (color, count = 10) => [
    { geometry: ring(0.4, 0.5, 0.18), color: STEEL, material: 'metal' },
    { geometry: ring(0.16, 0.26, 0.18), color: STEEL, material: 'metal' },
    { geometry: radial(count, a => new THREE.SphereGeometry(0.07, 20, 14).translate(0.33, 0, 0).rotateZ(a)), color, material: 'metal' },
  ],
  pulley: color => [
    { geometry: latheGeometry([[0.1, -0.1], [0.5, -0.1], [0.5, -0.08], [0.38, 0], [0.5, 0.08], [0.5, 0.1], [0.1, 0.1], [0.1, -0.1]]).rotateX(Math.PI / 2), color, material: 'metal' },
    { geometry: axle(0.1, 0.26), color: STEEL, material: 'metal' },
  ],
  bolt: color => [
    { geometry: new THREE.CylinderGeometry(0.2, 0.2, 0.16, 6).translate(0, 0.42, 0), color, material: 'metal' },
    { geometry: new THREE.CylinderGeometry(0.1, 0.1, 0.84, 20).translate(0, -0.08, 0), color: STEEL, material: 'metal' },
    { geometry: tubeGeometry(helixPoints(0.105, 11, 0.7).map(p => [p[0], p[1] - 0.14, p[2]]), 0.012), color: STEEL, material: 'metal' },
  ],
  battery: color => [
    { geometry: new THREE.CylinderGeometry(0.2, 0.2, 0.84, 40).translate(0, -0.06, 0), color, material: 'plastic' },
    { geometry: new THREE.CylinderGeometry(0.2, 0.2, 0.08, 40).translate(0, 0.4, 0), color: STEEL, material: 'metal' },
    { geometry: new THREE.CylinderGeometry(0.07, 0.07, 0.07, 24).translate(0, 0.47, 0), color: STEEL, material: 'metal' },
  ],
  resistor: color => [
    { geometry: new THREE.CapsuleGeometry(0.1, 0.34, 8, 24).rotateZ(Math.PI / 2), color, material: 'matte' },
    { geometry: merge([-0.14, -0.06, 0.02].map(x => new THREE.CylinderGeometry(0.104, 0.104, 0.04, 24).rotateZ(Math.PI / 2).translate(x, 0, 0))), color: '#7A3B1E', material: 'matte' },
    { geometry: new THREE.CylinderGeometry(0.1, 0.1, 0.04, 24).rotateZ(Math.PI / 2).translate(0.14, 0, 0), color: BRASS, material: 'metal' },
    { geometry: new THREE.CylinderGeometry(0.014, 0.014, 1, 10).rotateZ(Math.PI / 2), color: STEEL, material: 'metal' },
  ],
  capacitor: color => [
    { geometry: new THREE.CylinderGeometry(0.2, 0.2, 0.56, 36).translate(0, 0.14, 0), color, material: 'plastic' },
    { geometry: new THREE.CylinderGeometry(0.17, 0.17, 0.02, 36).translate(0, 0.425, 0), color: STEEL, material: 'metal' },
    { geometry: merge([-0.08, 0.08].map(x => new THREE.CylinderGeometry(0.014, 0.014, 0.4, 10).translate(x, -0.33, 0))), color: STEEL, material: 'metal' },
  ],
  bulb: color => [
    { geometry: latheGeometry([[0, 0.5], [0.15, 0.47], [0.27, 0.32], [0.28, 0.18], [0.16, -0.02], [0.12, -0.14]]), color: '#DDE7F0', material: 'glass' },
    { geometry: new THREE.CylinderGeometry(0.125, 0.11, 0.26, 28).translate(0, -0.27, 0), color: STEEL, material: 'metal' },
    { geometry: new THREE.CylinderGeometry(0.05, 0.03, 0.08, 14).translate(0, -0.44, 0), color: DARK, material: 'matte' },
    { geometry: tubeGeometry([[-0.1, -0.12, 0], [-0.1, 0.14, 0], [-0.04, 0.2, 0], [0, 0.14, 0], [0.04, 0.2, 0], [0.1, 0.14, 0], [0.1, -0.12, 0]], 0.009), color, material: 'glow' },
  ],
  magnet: () => [
    { geometry: new THREE.BoxGeometry(0.5, 0.26, 0.26).translate(-0.25, 0, 0), color: '#E0463C', material: 'plastic' },
    { geometry: new THREE.BoxGeometry(0.5, 0.26, 0.26).translate(0.25, 0, 0), color: '#3B7BE0', material: 'plastic' },
  ],
  coil: (color, count = 12) => [
    { geometry: tubeGeometry(helixPoints(0.2, count, 0.84), 0.026), color, material: 'metal' },
    { geometry: new THREE.CylinderGeometry(0.13, 0.13, 1, 28), color: DARK, material: 'matte' },
  ],
  dna: (color, count = 14) => {
    const turns = count / 10;
    const strand = (offset: number) => Array.from({ length: 49 }, (_, i) => {
      const t = i / 48;
      const angle = t * turns * Math.PI * 2 + offset;
      return [Math.cos(angle) * 0.2, t - 0.5, Math.sin(angle) * 0.2];
    });
    const rungs = (from: number, to: number) => merge(Array.from({ length: count }, (_, i) => {
      const t = (i + 0.5) / count;
      const angle = t * turns * Math.PI * 2;
      return new THREE.CylinderGeometry(0.014, 0.014, (to - from) * 0.2, 8)
        .translate(0, ((from + to) / 2) * 0.2, 0)
        .rotateZ(-Math.PI / 2)
        .rotateY(-angle)
        .translate(0, t - 0.5, 0);
    }));
    return [
      { geometry: tubeGeometry(strand(0), 0.026), color, material: 'plastic' },
      { geometry: tubeGeometry(strand(Math.PI), 0.026), color: '#F2B134', material: 'plastic' },
      { geometry: rungs(-1, 0), color: '#57C26B', material: 'matte' },
      { geometry: rungs(0, 1), color: '#E8665A', material: 'matte' },
    ];
  },
  atom: color => [
    { geometry: merge([[0.05, 0, 0], [-0.05, 0.03, 0.03], [0, -0.05, -0.02], [0, 0.05, -0.04]].map(p => new THREE.SphereGeometry(0.06, 20, 14).translate(p[0], p[1], p[2]))), color: '#E8665A', material: 'plastic' },
    { geometry: merge([0, Math.PI / 3, -Math.PI / 3].map(a => new THREE.TorusGeometry(0.46, 0.006, 8, 96).rotateX(1.15).rotateZ(a))), color: STEEL, material: 'matte' },
    { geometry: merge([0, Math.PI / 3, -Math.PI / 3].map((a, i) => new THREE.SphereGeometry(0.03, 16, 12).translate(0.46 * Math.cos(i * 2), 0.46 * Math.sin(i * 2), 0).rotateX(1.15).rotateZ(a))), color, material: 'glow' },
  ],
  cell: color => [
    { geometry: new THREE.SphereGeometry(0.5, 40, 28), color, material: 'glass' },
    { geometry: new THREE.SphereGeometry(0.17, 32, 22).translate(0.04, 0.05, 0), color: '#7B4FC9', material: 'matte' },
    { geometry: new THREE.SphereGeometry(0.06, 20, 14).translate(0.06, 0.08, 0.14), color: '#3B2470', material: 'matte' },
    { geometry: merge([[-0.28, -0.12, 0.1, 0.5], [0.26, -0.22, -0.05, 2.1], [-0.12, 0.3, 0.05, 1.2], [0.1, -0.33, 0.12, 0.2]].map(([x, y, z, a]) => new THREE.CapsuleGeometry(0.04, 0.09, 6, 14).rotateZ(a).translate(x, y, z))), color: '#E8665A', material: 'plastic' },
    { geometry: tubeGeometry([[-0.2, 0.05, 0.05], [-0.26, 0.14, -0.05], [-0.18, 0.2, 0.08], [-0.26, 0.04, 0.12], [-0.33, 0.12, 0]], 0.012), color: '#F2B134', material: 'plastic' },
  ],
  neuron: color => [
    { geometry: blobGeometry([[-0.34, 0, 0, 0.09]], [[-0.34, 0, 0, 0.05, -0.5, 0.16, 0.03, 0.012], [-0.34, 0, 0, 0.05, -0.5, -0.14, -0.03, 0.012], [-0.34, 0, 0, 0.05, -0.42, 0.22, -0.04, 0.012], [-0.34, 0, 0, 0.05, -0.44, -0.2, 0.05, 0.012], [-0.34, 0, 0, 0.04, 0.34, 0.03, 0, 0.018]]), color, material: 'matte' },
    { geometry: merge([-0.16, -0.02, 0.12, 0.26].map(x => new THREE.CapsuleGeometry(0.036, 0.09, 6, 16).rotateZ(Math.PI / 2).translate(x, 0.003, 0))), color: '#F2DFA6', material: 'plastic' },
    { geometry: blobGeometry([[0.47, 0.13, 0.02, 0.028], [0.49, 0.0, -0.02, 0.028], [0.47, -0.12, 0.03, 0.028]], [[0.34, 0.03, 0, 0.016, 0.47, 0.13, 0.02, 0.01], [0.34, 0.03, 0, 0.016, 0.49, 0, -0.02, 0.01], [0.34, 0.03, 0, 0.016, 0.47, -0.12, 0.03, 0.01]]), color, material: 'matte' },
  ],
  heart: color => [
    { geometry: blobGeometry(
      [[-0.1, 0.1, 0, 0.2], [0.13, 0.08, -0.02, 0.22], [0.03, -0.1, 0, 0.21], [0.05, -0.28, 0.01, 0.1]],
      [[0.03, -0.14, 0.02, 0.15, 0.08, -0.42, 0.02, 0.02]],
    ), color, material: 'matte' },
    { geometry: tubeGeometry([[0.0, 0.22, 0], [-0.02, 0.38, 0], [0.1, 0.46, 0], [0.24, 0.4, 0], [0.26, 0.26, 0]], 0.055), color: '#E0463C', material: 'matte' },
    { geometry: tubeGeometry([[-0.12, 0.22, 0.05], [-0.16, 0.36, 0.08], [-0.26, 0.42, 0.06]], 0.045), color: '#3B7BE0', material: 'matte' },
    { geometry: tubeGeometry([[-0.26, 0.14, -0.02], [-0.32, 0.26, -0.04], [-0.42, 0.26, -0.02]], 0.04), color: '#3B7BE0', material: 'matte' },
  ],
  lens: color => [
    { geometry: latheGeometry([[0, 0.1], [0.24, 0.07], [0.42, 0.015], [0.5, 0], [0.42, -0.015], [0.24, -0.07], [0, -0.1]]).rotateX(Math.PI / 2), color, material: 'glass' },
  ],
  person: color => [
    { geometry: new THREE.SphereGeometry(0.075, 24, 18).translate(0, 0.42, 0), color: '#E2B48F', material: 'matte' },
    { geometry: new THREE.CapsuleGeometry(0.09, 0.26, 8, 18).translate(0, 0.14, 0), color, material: 'matte' },
    { geometry: merge([-1, 1].map(s => new THREE.CapsuleGeometry(0.03, 0.3, 6, 12).rotateZ(s * 0.14).translate(s * 0.14, 0.14, 0))), color, material: 'matte' },
    { geometry: merge([-1, 1].map(s => new THREE.CapsuleGeometry(0.042, 0.4, 6, 12).translate(s * 0.06, -0.29, 0))), color: DARK, material: 'matte' },
  ],
};

export const COMPONENT_NAMES = Object.keys(COMPONENTS);

const ELEMENTS: Record<string, { color: string; radius: number }> = {
  H: { color: '#F2F2F2', radius: 0.26 },
  C: { color: '#4A4F57', radius: 0.42 },
  N: { color: '#3B7BE0', radius: 0.4 },
  O: { color: '#E0463C', radius: 0.38 },
  S: { color: '#E8C93C', radius: 0.5 },
  P: { color: '#F08F35', radius: 0.5 },
  Cl: { color: '#57C26B', radius: 0.46 },
  F: { color: '#8FE08F', radius: 0.34 },
  Na: { color: '#A77BEA', radius: 0.56 },
};

function moleculePieces(part: Shape<'molecule'>): Piece[] {
  const groups = new Map<string, THREE.BufferGeometry[]>();
  for (const [element, x, y, z] of part.atoms) {
    const known = ELEMENTS[element] ?? { color: part.color, radius: 0.42 };
    const list = groups.get(known.color) ?? [];
    list.push(new THREE.SphereGeometry(known.radius, 28, 20).translate(x, y, z));
    groups.set(known.color, list);
  }
  const pieces: Piece[] = [...groups].map(([color, list]) => ({ geometry: merge(list), color, material: 'plastic' as const }));
  const up = new THREE.Vector3(0, 1, 0);
  const sticks: THREE.BufferGeometry[] = [];
  for (const [first, second] of part.bonds ?? []) {
    const a = part.atoms[first];
    const b = part.atoms[second];
    if (!a || !b) continue;
    const from = new THREE.Vector3(a[1], a[2], a[3]);
    const to = new THREE.Vector3(b[1], b[2], b[3]);
    const stick = new THREE.CylinderGeometry(0.09, 0.09, from.distanceTo(to), 14);
    stick.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, to.clone().sub(from).normalize()));
    stick.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    sticks.push(stick);
  }
  if (sticks.length) pieces.push({ geometry: merge(sticks), color: '#AEB5BE', material: 'matte' });
  return pieces;
}

function flipWinding(geometry: THREE.BufferGeometry): void {
  const attributes = Object.values(geometry.attributes) as THREE.BufferAttribute[];
  for (const attribute of attributes) {
    for (let i = 0; i < attribute.count; i += 3) {
      for (let c = 0; c < attribute.itemSize; c++) {
        const first = attribute.array[(i + 1) * attribute.itemSize + c];
        attribute.array[(i + 1) * attribute.itemSize + c] = attribute.array[(i + 2) * attribute.itemSize + c];
        attribute.array[(i + 2) * attribute.itemSize + c] = first;
      }
    }
  }
}

const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** Applies the part's repeat, around and mirror settings by merging copies into one surface. */
function withCopies(part: LessonPart, source: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!part.repeat && !part.around && !part.mirror) return source;
  const base = source.index ? source.toNonIndexed() : source;
  let copies: THREE.BufferGeometry[] = [base];
  if (part.around) {
    const { axis, count, radius } = part.around;
    const out = axis === 'x' ? new THREE.Vector3(0, radius, 0) : new THREE.Vector3(radius, 0, 0);
    copies = Array.from({ length: count }, (_, i) =>
      base.clone().translate(out.x, out.y, out.z).applyMatrix4(new THREE.Matrix4().makeRotationAxis(AXES[axis], (i / count) * Math.PI * 2)),
    );
  }
  if (part.repeat) {
    const { count, step } = part.repeat;
    copies = copies.flatMap(copy => Array.from({ length: count }, (_, i) => copy.clone().translate(step[0] * i, step[1] * i, step[2] * i)));
  }
  if (part.mirror) {
    const scale = new THREE.Vector3(part.mirror === 'x' ? -1 : 1, part.mirror === 'y' ? -1 : 1, part.mirror === 'z' ? -1 : 1);
    const mirrored = copies.map(copy => {
      const flipped = copy.clone().applyMatrix4(new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z));
      flipWinding(flipped);
      return flipped;
    });
    copies = [...copies, ...mirrored];
  }
  return mergeGeometries(copies)!;
}

/** Turns a part into surfaces. A stream has none of its own: the stage animates it. */
export function buildPieces(part: LessonPart): Piece[] {
  const material = part.material ?? 'plastic';
  let pieces: Piece[];
  if (part.shape === 'component') {
    pieces = COMPONENTS[part.type](part.color, part.count).map(piece => ({
      ...piece,
      geometry: piece.geometry.scale(part.size, part.size, part.size),
      material: part.material ?? piece.material,
    }));
  } else if (part.shape === 'molecule') {
    pieces = moleculePieces(part);
  } else if (part.shape === 'stream') {
    return [];
  } else {
    pieces = [{ geometry: basicGeometry(part), color: part.color, material }];
  }
  return pieces.map(piece => ({ ...piece, geometry: withCopies(part, piece.geometry) }));
}
