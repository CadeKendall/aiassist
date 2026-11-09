import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { blobMesh } from '../shared/blob';
import { clearBow, linkHits, linkPath } from '../shared/diagram';
import { layOut } from '../shared/layout';
import { COMPONENT_TYPES, partSchema, type LessonDiagram, type LessonFigure, type LessonPart } from '../shared/lesson';
import { LessonStream } from '../shared/lesson-stream';
import { halfExtents, isDuplicate, looksLikeRadians, repairFigure, repairPart, snapSmallGap, visibleColor } from '../shared/model-repair';
import { buildPieces, COMPONENT_NAMES } from '../overlay/geometry';

const base = { color: '#4C8BF5', position: [0, 0, 0] as [number, number, number] };
const box = (id: string, position: [number, number, number], size: [number, number, number] = [1, 1, 1]): LessonPart => ({ id, shape: 'box', color: '#4C8BF5', position, size });

function assertSound(piece: { geometry: THREE.BufferGeometry }, name: string): void {
  const position = piece.geometry.getAttribute('position');
  assert.ok(position.count > 0, `${name} is empty`);
  for (const value of Array.from(position.array as ArrayLike<number>)) assert.ok(Number.isFinite(value), `${name} has a bad number`);
}

test('every library component named in the format exists and builds', () => {
  assert.deepEqual([...COMPONENT_NAMES].sort(), [...COMPONENT_TYPES].sort());
  for (const type of COMPONENT_TYPES) {
    const pieces = buildPieces({ id: 'c', shape: 'component', type, size: 2, ...base });
    assert.ok(pieces.length > 0, type);
    for (const piece of pieces) assertSound(piece, type);
  }
});

test('components honor count', () => {
  const vertices = (count: number) => buildPieces({ id: 'w', shape: 'component', type: 'turbine', size: 1, count, ...base })[0].geometry.getAttribute('position').count;
  assert.equal(vertices(20), vertices(10) * 2);
});

test('expressive shapes build sound geometry', () => {
  const parts: LessonPart[] = [
    { id: 'l', shape: 'lathe', profile: [[0.5, -1], [0.8, 0], [0.3, 1]], ...base },
    { id: 't', shape: 'tube', path: [[0, 0, 0], [1, 1, 0], [2, 0, 1]], radius: 0.1, ...base },
    { id: 's', shape: 'spring', radius: 0.5, wire: 0.05, coils: 6, length: 2, ...base },
    { id: 'e', shape: 'extrude', outline: [[0, 0], [2, 0], [2, 1], [0, 1]], depth: 0.2, holes: [[[0.5, 0.25], [1, 0.25], [1, 0.75]]], ...base },
    { id: 'b', shape: 'blob', balls: [[0, 0, 0, 1], [1, 0, 0, 0.6]], sticks: [[0, 0, 0, 0.3, 0, 2, 0, 0.1]], ...base },
    { id: 'm', shape: 'molecule', atoms: [['O', 0, 0, 0], ['H', 1, 0.6, 0], ['H', -1, 0.6, 0]], bonds: [[0, 1], [0, 2], [0, 9]], ...base },
  ];
  for (const part of parts) for (const piece of buildPieces(part)) assertSound(piece, part.id);
});

test('repeat, around and mirror make the right number of copies', () => {
  const single = buildPieces({ id: 'a', shape: 'sphere', radius: 0.1, ...base })[0].geometry.toNonIndexed().getAttribute('position').count;
  const count = (extra: Partial<LessonPart>) => buildPieces({ id: 'a', shape: 'sphere', radius: 0.1, ...base, ...extra } as LessonPart)[0].geometry.getAttribute('position').count;
  assert.equal(count({ repeat: { count: 5, step: [1, 0, 0] } }), single * 5);
  assert.equal(count({ around: { count: 8, radius: 2, axis: 'z' } }), single * 8);
  assert.equal(count({ mirror: 'x', repeat: { count: 3, step: [0, 1, 0] } }), single * 6);
});

test('a mirrored copy lands on the other side and still faces outward', () => {
  const [piece] = buildPieces({ id: 'a', shape: 'box', size: [0.2, 0.2, 0.2], color: '#4C8BF5', position: [0, 0, 0], around: { count: 2, radius: 1, axis: 'z' }, mirror: 'y' });
  piece.geometry.computeBoundingBox();
  assert.ok(piece.geometry.boundingBox!.max.x > 1);
  const normals = piece.geometry.getAttribute('normal');
  const positions = piece.geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(positions, i);
    const b = new THREE.Vector3().fromBufferAttribute(positions, i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(positions, i + 2);
    const face = b.clone().sub(a).cross(c.clone().sub(a));
    assert.ok(face.dot(new THREE.Vector3().fromBufferAttribute(normals, i)) > 0, `triangle ${i / 3} is inside out`);
  }
});

test('a blob of one ball is a closed surface at the right radius', () => {
  const { positions, indices } = blobMesh([[0, 0, 0, 1]]);
  for (let i = 0; i < positions.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(positions[i], positions[i + 1], positions[i + 2]) - 1) < 0.05);
  }
  const edges = new Map<string, number>();
  for (let i = 0; i < indices.length; i += 3) {
    for (const [a, b] of [[indices[i], indices[i + 1]], [indices[i + 1], indices[i + 2]], [indices[i + 2], indices[i]]]) {
      const key = `${a}>${b}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  for (const [key, uses] of edges) {
    const [a, b] = key.split('>');
    assert.equal(uses, 1, 'an edge is used twice in one direction');
    assert.equal(edges.get(`${b}>${a}`), 1, 'the surface has a hole');
  }
});

test('two nearby balls melt together, and faces point outward', () => {
  const { positions, indices } = blobMesh([[0, 0, 0, 1], [1.6, 0, 0, 1]]);
  let signed = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]].map(n => new THREE.Vector3(positions[n * 3], positions[n * 3 + 1], positions[n * 3 + 2]));
    signed += a.dot(b.cross(c)) / 6;
  }
  assert.ok(signed > 4 && signed < 9, `volume ${signed}`);
});

test('code in a part is refused, and a parent must already exist', () => {
  assert.equal(partSchema.safeParse({ id: 'a', shape: 'component', type: 'wheel', size: 1, ...base, onload: 'x' }).success, false);
  assert.equal(partSchema.safeParse({ id: 'a', shape: 'component', type: 'spaceship', size: 1, ...base }).success, false);
  const stream = new LessonStream();
  assert.equal(stream.push(`${JSON.stringify({ part: { id: 'a', shape: 'sphere', radius: 1, parent: 'ghost', ...base } })}\n`).length, 0);
  stream.push(`${JSON.stringify({ part: { id: 'p', shape: 'sphere', radius: 1, ...base } })}\n`);
  assert.equal(stream.push(`${JSON.stringify({ part: { id: 'a', shape: 'sphere', radius: 1, parent: 'p', ...base, position: [3, 0, 0] } })}\n`).length, 1);
});

test('rotations given in radians are recognized and converted', () => {
  assert.ok(looksLikeRadians([0, 0, 1.57]));
  assert.ok(looksLikeRadians([3.14, 0, 0]));
  assert.equal(looksLikeRadians([0, 0, 90]), false);
  assert.equal(looksLikeRadians([0, 0, 0]), false);
  assert.equal(looksLikeRadians([0, 12, 0]), false);
  const fixed = repairPart({ ...box('a', [0, 0, 0]), rotation: [0, 0, Math.PI / 2] }, []);
  assert.ok(Math.abs(fixed.rotation![2] - 90) < 1e-9);
});

test('near-black parts are lifted, and normal colors are not touched', () => {
  assert.equal(visibleColor('#4C8BF5'), '#4C8BF5');
  assert.notEqual(visibleColor('#000000'), '#000000');
});

test('a small gap closes, but a large or deliberate one stays', () => {
  const below = box('below', [0, 0, 0]);
  const near = snapSmallGap(box('top', [0, 1.1, 0]), [below]);
  assert.ok(Math.abs(near.position[1] - 1) < 1e-9);
  const far = box('top', [0, 3, 0]);
  assert.deepEqual(snapSmallGap(far, [below]).position, far.position);
  const diagonal = box('side', [1.1, 1.1, 0]);
  assert.deepEqual(snapSmallGap(diagonal, [below]).position, diagonal.position);
  const rotated = { ...box('r', [0, 1.1, 0]), rotation: [0, 0, 30] as [number, number, number] };
  assert.equal(halfExtents(rotated), undefined);
});

test('an exact copy of an earlier part is dropped', () => {
  assert.ok(isDuplicate(box('b', [0, 0, 0]), [box('a', [0, 0, 0])]));
  assert.equal(isDuplicate(box('b', [1, 0, 0]), [box('a', [0, 0, 0])]), false);
});

test('a box hanging off the board or landing on another is moved', () => {
  const a: LessonFigure = { id: 'a', kind: 'box', x: 50, y: 40, width: 30, height: 14, color: '#FFFFFF' };
  const off = repairFigure({ ...a, x: 2, y: 88 }, []);
  assert.ok(off.kind === 'box' && off.x === 15 && off.y === 83);
  const moved = repairFigure({ ...a, id: 'b', x: 55, y: 42 }, [a]);
  assert.ok(moved.kind === 'box' && Math.abs(moved.y - 40) >= 14);
});

test('something a lesson forgets to reveal appears a line later, and a deliberate later reveal is kept', () => {
  const stream = new LessonStream();
  const part = (id: string) => `${JSON.stringify({ part: { id, shape: 'sphere', radius: 1, ...base, position: [Number(id), 0, 0] } })}\n`;
  stream.push(part('1'));
  const say = (steps: object[]) => {
    const [item] = stream.push(`${JSON.stringify({ say: 'Hi.', steps })}\n`);
    return item.kind === 'line' ? item.line.steps : [];
  };
  assert.deepEqual(say([]), []);
  assert.deepEqual(say([]), [{ op: 'show', part: '1' }]);
  stream.push(part('2'));
  assert.deepEqual(say([{ op: 'spin', part: '2', speed: 1 }])[0], { op: 'show', part: '2' });
});

const diagrams: Record<string, LessonDiagram> = {
  chain: { type: 'flow', nodes: 'abcdefghij'.split('').map(id => ({ id, text: `Step ${id}` })), edges: 'abcdefghi'.split('').map((id, i) => ({ from: id, to: 'abcdefghij'[i + 1] })) },
  branch: { type: 'flow', nodes: 'abcde'.split('').map(id => ({ id, text: id })), edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'c', to: 'd' }, { from: 'd', to: 'a' }, { from: 'd', to: 'e' }] },
  tree: { type: 'tree', nodes: 'abcdefg'.split('').map(id => ({ id, text: id })), edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'b', to: 'e' }, { from: 'c', to: 'f' }, { from: 'c', to: 'g' }] },
  cycle: { type: 'cycle', nodes: 'abcdef'.split('').map(id => ({ id, text: id })) },
  timeline: { type: 'timeline', nodes: 'abcdefg'.split('').map(id => ({ id, text: id, date: '1900' })) },
  compare: { type: 'compare', columns: ['a', 'b', 'c'].map(id => ({ id, text: id, items: ['one', 'two', 'three'] })) },
};

for (const [name, diagram] of Object.entries(diagrams)) {
  test(`auto-layout puts every box on the board with none overlapping: ${name}`, () => {
    const boxes = layOut(diagram).figures.filter(figure => figure.kind === 'box');
    assert.ok(boxes.length > 0);
    boxes.forEach((a, i) => {
      assert.ok(a.kind === 'box');
      assert.ok(a.x - a.width / 2 >= 0 && a.x + a.width / 2 <= 160 && a.y - a.height / 2 >= 0 && a.y + a.height / 2 <= 90, `${a.id} is off the board`);
      boxes.slice(i + 1).forEach(b => {
        assert.ok(b.kind === 'box');
        const apart = Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= (a.height + b.height) / 2;
        assert.ok(apart, `${a.id} overlaps ${b.id}`);
      });
    });
  });
}

test('a loop in a flow still lays out', () => {
  const figures = layOut({ type: 'flow', nodes: [{ id: 'a', text: 'a' }, { id: 'b', text: 'b' }], edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] }).figures;
  assert.equal(figures.filter(figure => figure.kind === 'link').length, 2);
});

test('arrows appear once both ends are showing', () => {
  const stream = new LessonStream();
  stream.push(`${JSON.stringify({ diagram: { type: 'flow', nodes: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], edges: [{ from: 'a', to: 'b' }] } })}\n`);
  const steps = (shown: string) => {
    const [item] = stream.push(`${JSON.stringify({ say: 'Hi.', steps: [{ op: 'show', part: shown }] })}\n`);
    return item.kind === 'line' ? item.line.steps : [];
  };
  assert.equal(steps('a').length, 1);
  assert.ok(steps('b').some(step => step.part === 'a-to-b'));
  assert.ok(stream.lesson()!.figures!.some(figure => figure.id === 'a-to-b'));
});

test('a timeline event and a compare column reveal as one', () => {
  const timeline = layOut(diagrams.timeline);
  const event = timeline.figures.find(figure => figure.id === 'a');
  assert.ok(event?.kind === 'group' && event.members.includes('a_box') && event.members.includes('a_stem'));
  const compare = layOut(diagrams.compare);
  const column = compare.figures.find(figure => figure.id === 'b');
  assert.ok(column?.kind === 'group' && column.members.length === 4);
});

test('a lathe faces outward whichever way its profile was written', () => {
  for (const profile of [[[1, -1], [1, 1]], [[1, 1], [1, -1]]] as [number, number][][]) {
    const [piece] = buildPieces({ id: 'l', shape: 'lathe', profile, ...base });
    const positions = piece.geometry.getAttribute('position');
    const normals = piece.geometry.getAttribute('normal');
    for (let i = 0; i < positions.count; i++) {
      assert.ok(positions.getX(i) * normals.getX(i) + positions.getZ(i) * normals.getZ(i) > 0);
    }
  }
});

test('arrows are routed around boxes that sit in their way', () => {
  const nodes = ['bill', 'committee', 'house', 'president', 'signs', 'vetoes', 'override', 'law'].map(id => ({ id, text: id }));
  const edges = [['bill', 'committee'], ['committee', 'house'], ['house', 'president'], ['president', 'signs'], ['president', 'vetoes'], ['signs', 'law'], ['vetoes', 'override'], ['override', 'law']].map(([from, to]) => ({ from, to }));
  const figures = layOut({ type: 'flow', nodes, edges }).figures;
  const boxes = figures.filter((figure): figure is Extract<LessonFigure, { kind: 'box' }> => figure.kind === 'box');
  let bent = 0;
  for (const edge of edges) {
    const from = boxes.find(box => box.id === edge.from)!;
    const to = boxes.find(box => box.id === edge.to)!;
    const others = boxes.filter(box => box !== from && box !== to);
    const bow = clearBow(from, to, others, 160, 90);
    if (bow) bent += 1;
    assert.equal(linkHits(linkPath(from, to, bow)!, others, 160, 90), false, `${edge.from} to ${edge.to} crosses a box`);
  }
  assert.ok(bent > 0);
});
