// Builds smooth organic shapes (a heart, a cell, a vessel) from balls and tapered sticks.
// The shape is a blended distance field, turned into triangles with surface nets. Pure maths.

export type Ball = readonly [number, number, number, number];
export type Stick = readonly [number, number, number, number, number, number, number, number];

const CELLS_ON_LONGEST_SIDE = 36;

function ballDistance(ball: Ball, x: number, y: number, z: number): number {
  return Math.hypot(x - ball[0], y - ball[1], z - ball[2]) - ball[3];
}

function stickDistance(s: Stick, x: number, y: number, z: number): number {
  const [ax, ay, az, ar, bx, by, bz, br] = s;
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const length2 = dx * dx + dy * dy + dz * dz;
  const t = length2 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / length2)) : 0;
  return Math.hypot(x - (ax + dx * t), y - (ay + dy * t), z - (az + dz * t)) - (ar + (br - ar) * t);
}

function smoothMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}

export interface BlobMesh {
  positions: Float32Array;
  indices: Uint32Array;
}

export function blobMesh(balls: readonly Ball[], sticks: readonly Stick[] = []): BlobMesh {
  const radii = [...balls.map(ball => ball[3]), ...sticks.flatMap(stick => [stick[3], stick[7]])];
  const blend = (radii.reduce((sum, radius) => sum + radius, 0) / radii.length) * 0.5;
  const field = (x: number, y: number, z: number) => {
    let value = Infinity;
    for (const ball of balls) {
      const d = ballDistance(ball, x, y, z);
      value = value === Infinity ? d : smoothMin(value, d, blend);
    }
    for (const stick of sticks) {
      const d = stickDistance(stick, x, y, z);
      value = value === Infinity ? d : smoothMin(value, d, blend);
    }
    return value;
  };

  const extents = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  const include = (x: number, y: number, z: number, r: number) => {
    [x - r, y - r, z - r].forEach((value, axis) => (extents[axis * 2] = Math.min(extents[axis * 2], value)));
    [x + r, y + r, z + r].forEach((value, axis) => (extents[axis * 2 + 1] = Math.max(extents[axis * 2 + 1], value)));
  };
  for (const [x, y, z, r] of balls) include(x, y, z, r);
  for (const [ax, ay, az, ar, bx, by, bz, br] of sticks) {
    include(ax, ay, az, ar);
    include(bx, by, bz, br);
  }

  const longest = Math.max(extents[1] - extents[0], extents[3] - extents[2], extents[5] - extents[4]);
  const cell = longest / CELLS_ON_LONGEST_SIDE;
  const margin = blend + cell * 2;
  const origin = [extents[0] - margin, extents[2] - margin, extents[4] - margin];
  const count = [0, 1, 2].map(axis => Math.ceil((extents[axis * 2 + 1] - extents[axis * 2] + margin * 2) / cell) + 1);
  const [nx, ny, nz] = count;
  const at = (i: number, j: number, k: number) => i + j * nx + k * nx * ny;

  const samples = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) samples[at(i, j, k)] = field(origin[0] + i * cell, origin[1] + j * cell, origin[2] + k * cell);
    }
  }

  // One vertex per cell the surface passes through, at the average of its edge crossings.
  const vertexOf = new Int32Array(nx * ny * nz).fill(-1);
  const positions: number[] = [];
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(c => [c & 1, (c >> 1) & 1, (c >> 2) & 1]);
  const edges = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]];
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const values = corners.map(([a, b, c]) => samples[at(i + a, j + b, k + c)]);
        let sum = [0, 0, 0];
        let crossings = 0;
        for (const [p, q] of edges) {
          if (values[p] < 0 === values[q] < 0) continue;
          const t = values[p] / (values[p] - values[q]);
          sum = sum.map((total, axis) => total + corners[p][axis] + (corners[q][axis] - corners[p][axis]) * t);
          crossings += 1;
        }
        if (!crossings) continue;
        vertexOf[at(i, j, k)] = positions.length / 3;
        positions.push(origin[0] + (i + sum[0] / crossings) * cell, origin[1] + (j + sum[1] / crossings) * cell, origin[2] + (k + sum[2] / crossings) * cell);
      }
    }
  }

  // Each grid edge the surface crosses becomes a quad joining the four cells around it.
  const indices: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) indices.push(a, c, b, b, c, d);
    else indices.push(a, b, c, b, d, c);
  };
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const inside = samples[at(i, j, k)] < 0;
        if (inside !== samples[at(i + 1, j, k)] < 0) quad(vertexOf[at(i, j - 1, k - 1)], vertexOf[at(i, j, k - 1)], vertexOf[at(i, j - 1, k)], vertexOf[at(i, j, k)], !inside);
        if (inside !== samples[at(i, j + 1, k)] < 0) quad(vertexOf[at(i - 1, j, k - 1)], vertexOf[at(i - 1, j, k)], vertexOf[at(i, j, k - 1)], vertexOf[at(i, j, k)], !inside);
        if (inside !== samples[at(i, j, k + 1)] < 0) quad(vertexOf[at(i - 1, j - 1, k)], vertexOf[at(i, j - 1, k)], vertexOf[at(i - 1, j, k)], vertexOf[at(i, j, k)], !inside);
      }
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
