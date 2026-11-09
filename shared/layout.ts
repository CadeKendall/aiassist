import { BOARD_HEIGHT, BOARD_WIDTH, type LessonDiagram, type LessonFigure } from './lesson';

// Turns "these things connect like this" into positioned shapes, so a model never has to
// work out coordinates and nothing lands on top of anything else.

const MARGIN = 6;
const PALETTE = ['#4C8BF5', '#57C26B', '#F2B134', '#E8665A', '#A77BEA', '#3CC6C0', '#F08FC0'];
const LINK_COLOR = '#C9D2DC';
const MAX_COLUMNS = 4;

/** How a generated piece gets revealed. Anything not listed is revealed by the lesson itself. */
export type Role = 'node' | 'link' | 'auxiliary' | 'member' | 'step';

export interface LaidOut {
  figures: LessonFigure[];
  roles: Map<string, Role>;
}

type GraphDiagram = Exclude<LessonDiagram, { type: 'compare' }>;
type Edge = NonNullable<GraphDiagram['edges']>[number];

export const linkId = (from: string, to: string) => `${from}-to-${to}`;

const colorOf = (node: { color?: string }, index: number) => node.color ?? PALETTE[index % PALETTE.length];

function addLinks(result: LaidOut, edges: readonly Edge[], known: ReadonlySet<string>): void {
  const seen = new Set<string>();
  for (const edge of edges) {
    const id = linkId(edge.from, edge.to);
    if (edge.from === edge.to || !known.has(edge.from) || !known.has(edge.to) || seen.has(id)) continue;
    seen.add(id);
    result.figures.push({ id, kind: 'link', from: edge.from, to: edge.to, color: LINK_COLOR, ...(edge.text ? { text: edge.text } : {}) });
    result.roles.set(id, 'link');
  }
}

/** The step each node sits at, following the arrows and ignoring any that loop backward. */
function layersOf(ids: readonly string[], edges: readonly Edge[]): Map<string, number> {
  const next = new Map<string, string[]>(ids.map(id => [id, []]));
  for (const edge of edges) next.get(edge.from)?.push(edge.to);
  const state = new Map<string, 'open' | 'done'>();
  const forward = new Map<string, string[]>(ids.map(id => [id, []]));
  const visit = (id: string) => {
    state.set(id, 'open');
    for (const target of next.get(id) ?? []) {
      if (!next.has(target) || state.get(target) === 'open') continue;
      forward.get(id)!.push(target);
      if (!state.has(target)) visit(target);
    }
    state.set(id, 'done');
  };
  const pointedAt = new Set(edges.map(edge => edge.to));
  for (const id of ids) if (!pointedAt.has(id) && !state.has(id)) visit(id);
  for (const id of ids) if (!state.has(id)) visit(id);

  const layer = new Map<string, number>(ids.map(id => [id, 0]));
  // Longest path, by relaxing as many times as there are nodes.
  for (let round = 0; round < ids.length; round++) {
    for (const [from, targets] of forward) {
      for (const to of targets) layer.set(to, Math.max(layer.get(to)!, layer.get(from)! + 1));
    }
  }
  return layer;
}

function layoutFlow(diagram: GraphDiagram): LaidOut {
  const edges = diagram.edges ?? [];
  const result: LaidOut = { figures: [], roles: new Map() };
  const layer = layersOf(diagram.nodes.map(node => node.id), edges);
  const layerCount = Math.max(...layer.values()) + 1;
  const columns = Math.min(MAX_COLUMNS, layerCount);
  const rows = Math.ceil(layerCount / MAX_COLUMNS);
  const cellWidth = (BOARD_WIDTH - MARGIN * 2) / columns;
  const cellHeight = (BOARD_HEIGHT - MARGIN * 2) / rows;

  const members = Array.from({ length: layerCount }, () => [] as (typeof diagram.nodes)[number][]);
  for (const node of diagram.nodes) members[layer.get(node.id)!].push(node);
  // Long chains snake back and forth, so the last step of a row sits above the next one.
  const placeOf = (index: number) => {
    const row = Math.floor(index / MAX_COLUMNS);
    const position = index % MAX_COLUMNS;
    return { row, column: row % 2 === 0 ? position : columns - 1 - position };
  };

  const placed = new Map<string, number>();
  members.forEach((nodes, index) => {
    // Sits each node level with what feeds it, which keeps arrows from crossing.
    const weight = (id: string) => {
      const sources = edges.filter(edge => edge.to === id && placed.has(edge.from)).map(edge => placed.get(edge.from)!);
      return sources.length ? sources.reduce((sum, value) => sum + value, 0) / sources.length : 0;
    };
    nodes.sort((a, b) => weight(a.id) - weight(b.id));
    const { row, column } = placeOf(index);
    const x = MARGIN + cellWidth * (column + 0.5);
    const width = Math.min(38, cellWidth - 14);
    const slot = cellHeight / nodes.length;
    const height = Math.min(18, slot - 5);
    nodes.forEach((node, position) => {
      const y = MARGIN + cellHeight * row + slot * (position + 0.5);
      placed.set(node.id, y);
      result.figures.push({ id: node.id, kind: 'box', x, y, width, height, color: colorOf(node, diagram.nodes.indexOf(node)), text: node.text });
    });
  });
  addLinks(result, edges, new Set(diagram.nodes.map(node => node.id)));
  return result;
}

function layoutTree(diagram: GraphDiagram): LaidOut {
  const edges = diagram.edges ?? [];
  const result: LaidOut = { figures: [], roles: new Map() };
  const ids = diagram.nodes.map(node => node.id);
  const known = new Set(ids);
  const children = new Map<string, string[]>(ids.map(id => [id, []]));
  const hasParent = new Set<string>();
  for (const edge of edges) {
    if (!known.has(edge.from) || !known.has(edge.to) || hasParent.has(edge.to)) continue;
    children.get(edge.from)!.push(edge.to);
    hasParent.add(edge.to);
  }
  const depth = new Map<string, number>();
  const leaves = new Map<string, number>();
  const measure = (id: string, level: number, path: Set<string>): number => {
    depth.set(id, level);
    const below = children.get(id)!.filter(child => !path.has(child));
    const count = below.reduce((sum, child) => sum + measure(child, level + 1, new Set([...path, child])), 0);
    leaves.set(id, Math.max(1, count));
    return leaves.get(id)!;
  };
  const roots = ids.filter(id => !hasParent.has(id));
  const totalLeaves = roots.reduce((sum, id) => sum + measure(id, 0, new Set([id])), 0);
  const levels = Math.max(...depth.values()) + 1;
  const leafWidth = (BOARD_WIDTH - MARGIN * 2) / totalLeaves;
  const levelHeight = (BOARD_HEIGHT - MARGIN * 2) / levels;
  const width = Math.min(36, leafWidth - 3);
  const height = Math.min(16, levelHeight - 9);

  const place = (id: string, left: number) => {
    const node = diagram.nodes.find(entry => entry.id === id)!;
    result.figures.push({
      id,
      kind: 'box',
      x: left + (leaves.get(id)! * leafWidth) / 2,
      y: MARGIN + levelHeight * (depth.get(id)! + 0.5),
      width,
      height,
      color: colorOf(node, depth.get(id)!),
      text: node.text,
    });
    let offset = left;
    for (const child of children.get(id)!) {
      if (depth.get(child) !== depth.get(id)! + 1) continue;
      place(child, offset);
      offset += leaves.get(child)! * leafWidth;
    }
  };
  let offset = MARGIN;
  for (const root of roots) {
    place(root, offset);
    offset += leaves.get(root)! * leafWidth;
  }
  addLinks(result, edges, new Set(result.figures.map(figure => figure.id)));
  return result;
}

function layoutCycle(diagram: GraphDiagram): LaidOut {
  const result: LaidOut = { figures: [], roles: new Map() };
  const count = diagram.nodes.length;
  const width = count > 8 ? 26 : 32;
  const height = count > 8 ? 11 : 14;
  diagram.nodes.forEach((node, index) => {
    const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
    result.figures.push({
      id: node.id,
      kind: 'box',
      x: BOARD_WIDTH / 2 + Math.cos(angle) * (BOARD_WIDTH / 2 - MARGIN - width / 2),
      y: BOARD_HEIGHT / 2 + Math.sin(angle) * (BOARD_HEIGHT / 2 - MARGIN - height / 2),
      width,
      height,
      color: colorOf(node, index),
      text: node.text,
    });
  });
  const ring = diagram.nodes.map((node, index) => ({ from: node.id, to: diagram.nodes[(index + 1) % count].id }));
  addLinks(result, diagram.edges?.length ? diagram.edges : ring, new Set(diagram.nodes.map(node => node.id)));
  return result;
}

function layoutTimeline(diagram: GraphDiagram): LaidOut {
  const result: LaidOut = { figures: [], roles: new Map() };
  const axisY = BOARD_HEIGHT / 2;
  const axisId = 'timeline_axis';
  result.figures.push({ id: axisId, kind: 'line', color: LINK_COLOR, arrow: true, points: [[MARGIN, axisY], [BOARD_WIDTH - MARGIN, axisY]] });
  result.roles.set(axisId, 'auxiliary');
  const count = diagram.nodes.length;
  // The room left of the axis's arrowhead. Boxes alternate sides, so each only has to clear
  // the box two along from it, and the outer two have to stay on the board.
  const span = BOARD_WIDTH - MARGIN * 2 - 8;
  const sameSideGap = 3;
  const width = Math.min(40, (2 * span - sameSideGap * (count - 1)) / (count + 1));
  const spacing = count > 1 ? (span - width) / (count - 1) : 0;
  const height = 16;
  diagram.nodes.forEach((node, index) => {
    const x = count > 1 ? MARGIN + width / 2 + spacing * index : MARGIN + span / 2;
    const above = index % 2 === 0;
    const y = axisY + (above ? -1 : 1) * 22;
    const color = colorOf(node, index);
    const stem = `${node.id}_stem`;
    const box = `${node.id}_box`;
    const members = [stem, box];
    result.figures.push({ id: stem, kind: 'line', color, points: [[x, axisY], [x, y + (above ? height / 2 : -height / 2)]] });
    result.figures.push({ id: box, kind: 'box', x, y, width, height, color, text: node.text });
    result.roles.set(stem, 'member');
    result.roles.set(box, 'member');
    if (node.date) {
      const date = `${node.id}_date`;
      result.figures.push({ id: date, kind: 'text', x, y: axisY + (above ? 3.6 : -3.6), color: '#FFFFFF', text: node.date, size: 'small' });
      result.roles.set(date, 'member');
      members.push(date);
    }
    result.figures.push({ id: node.id, kind: 'group', members });
  });
  return result;
}

function layoutCompare(diagram: Extract<LessonDiagram, { type: 'compare' }>): LaidOut {
  const result: LaidOut = { figures: [], roles: new Map() };
  const gap = 4;
  const width = (BOARD_WIDTH - MARGIN * 2 - gap * (diagram.columns.length - 1)) / diagram.columns.length;
  const headerHeight = 12;
  const mostItems = Math.max(...diagram.columns.map(column => column.items.length));
  const itemHeight = Math.min(16, (BOARD_HEIGHT - MARGIN * 2 - headerHeight - gap * mostItems) / mostItems);
  diagram.columns.forEach((column, index) => {
    const x = MARGIN + (width + gap) * index + width / 2;
    const color = colorOf(column, index);
    const header = `${column.id}_head`;
    result.figures.push({ id: header, kind: 'box', x, y: MARGIN + headerHeight / 2, width, height: headerHeight, color, text: column.text });
    result.roles.set(header, 'member');
    const members = [header];
    column.items.forEach((item, row) => {
      const id = `${column.id}_${row}`;
      result.figures.push({ id, kind: 'text', x, y: MARGIN + headerHeight + gap + (itemHeight + gap) * row + itemHeight / 2, color: '#FFFFFF', text: item, size: 'small' });
      result.roles.set(id, 'member');
      members.push(id);
    });
    result.figures.push({ id: column.id, kind: 'group', members });
  });
  return result;
}

export function layOut(diagram: LessonDiagram): LaidOut {
  switch (diagram.type) {
    case 'flow':
      return layoutFlow(diagram);
    case 'tree':
      return layoutTree(diagram);
    case 'cycle':
      return layoutCycle(diagram);
    case 'timeline':
      return layoutTimeline(diagram);
    case 'compare':
      return layoutCompare(diagram);
  }
}
