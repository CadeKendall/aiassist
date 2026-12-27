import katex from 'katex';
import { clearBow } from '../shared/diagram';
import { BACKDROP_ID, BOARD_HEIGHT, BOARD_WIDTH, type LessonFigure, type LessonStep } from '../shared/lesson';
import { layoutLabels, type LabelBox } from '../shared/label-layout';
import { arrowFlowPath, arrowHead, chartFrame, dataToBoard, formatTick, linkPath, linkTextCenter, niceTicks, pathPieces, pathThrough, piecesPath, readableColor, wrapText, type Axes, type Node, type PathPiece, type Point } from '../shared/diagram';

const SVG = 'http://www.w3.org/2000/svg';
const FONT = { small: 2.9, medium: 3.6, large: 5.2 };
const TICK_FONT = 2.5;
const CODE_FONT = 3.1;
const CODE_LINE_HEIGHT = 1.55;
const CHAR_WIDTH = 0.54;
const LINE_HEIGHT = 1.2;
const LABEL_PADDING = 1.2;
const LABEL_SPACING = 0.8;
/** How far, in pixels, a click may miss a thin line and still count. */
const PICK_REACH = [[0, 0], [7, 0], [-7, 0], [0, 7], [0, -7]] as const;
const RETURN_ARROW_BOW = 7;

interface Drawn {
  figure: LessonFigure;
  group: SVGGElement;
  label?: { group: SVGGElement; text: SVGTextElement; plate: SVGRectElement; box?: LabelBox };
}

type Attributes = Record<string, string | number>;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Attributes = {}, className?: string): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (className) element.setAttribute('class', className);
  return element;
}

const corners = (points: readonly Point[]) => points.map(point => point.join(',')).join(' ');

/** Multi-line, centered text. Built from text nodes, so nothing in it can act as markup. */
function textBlock(lines: string[], x: number, y: number, size: number): SVGTextElement {
  const text = svg('text', { x, y, 'font-size': size });
  const height = size * LINE_HEIGHT;
  lines.forEach((line, index) => {
    const span = svg('tspan', { x, y: y + (index - (lines.length - 1) / 2) * height });
    span.textContent = line;
    text.appendChild(span);
  });
  return text;
}

/** The biggest type that fits the shape, wrapped to its width. */
function fitted(content: string, width: number, height: number): { lines: string[]; size: number } {
  for (const size of [FONT.medium, FONT.small]) {
    const lines = wrapText(content, Math.max(4, Math.floor((width - 3) / (size * CHAR_WIDTH))));
    if (lines.length * size * LINE_HEIGHT <= height - 1 || size === FONT.small) return { lines, size };
  }
  return { lines: [content], size: FONT.small };
}

/** Draws 2D lessons on a dark card, so they stay readable over any desktop. */
const POINTER_ACROSS = 0.8;
const POINTER_DOWN = 0.78;

export class Board {
  private readonly figures = new Map<string, Drawn>();
  private readonly linkPairs = new Set<string>();
  private readonly drawing: SVGGElement;
  private readonly labels: SVGGElement;

  constructor(private readonly root: SVGSVGElement) {
    root.setAttribute('viewBox', `0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`);
    this.drawing = root.appendChild(svg('g'));
    this.labels = root.appendChild(svg('g'));
  }

  begin(): void {
    this.clear();
  }

  addFigure(figure: LessonFigure): void {
    const group = svg('g', {}, `figure ${figure.kind}`);
    if ('color' in figure && figure.color) group.style.color = readableColor(figure.color);
    group.dataset.id = figure.id;
    this.build(figure, group);
    this.drawing.appendChild(group);
    this.figures.set(figure.id, { figure, group });
  }

  apply(step: LessonStep): void {
    const drawn = this.figures.get(step.part);
    if (!drawn) return;
    if (drawn.figure.kind === 'group') {
      // A label belongs on one thing, and the first member is the group's heading.
      const members = step.op === 'label' ? drawn.figure.members.slice(0, 1) : drawn.figure.members;
      for (const member of members) this.apply({ ...step, part: member });
      return;
    }
    switch (step.op) {
      case 'show':
        drawn.group.classList.add('shown');
        this.root.classList.add('visible');
        break;
      case 'hide':
        drawn.group.classList.remove('shown', 'highlighted', 'flowing');
        drawn.label?.group.classList.remove('visible');
        break;
      case 'highlight':
        drawn.group.classList.add('highlighted');
        break;
      case 'unhighlight':
        drawn.group.classList.remove('highlighted');
        break;
      case 'flow':
        drawn.group.classList.add('flowing');
        break;
      case 'label':
        this.showLabel(drawn, step.text, step.side ?? 'above');
        break;
      case 'unlabel':
        drawn.label?.group.classList.remove('visible');
        break;
    }
  }

  /** A spot on a showing figure, off its center so the pointer does not cover its text. */
  pointOf(id: string): { x: number; y: number } | undefined {
    const drawn = this.figures.get(id);
    if (!drawn) return undefined;
    if (drawn.figure.kind === 'group') return drawn.figure.members.map(member => this.pointOf(member)).find(point => point !== undefined);
    if (!drawn.group.classList.contains('shown')) return undefined;
    const box = drawn.group.getBoundingClientRect();
    const area = this.root.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return undefined;
    return { x: box.left - area.left + box.width * POINTER_ACROSS, y: box.top - area.top + box.height * POINTER_DOWN };
  }

  /** The nameable thing at a spot in the window: a figure, or the group it belongs to. Scenery does not count. */
  pick(x: number, y: number): string | undefined {
    for (const [dx, dy] of PICK_REACH) {
      const figure = document.elementFromPoint(x + dx, y + dy)?.closest<SVGGElement>('#board [data-id]');
      const id = figure?.dataset.id && this.wholeOf(figure.dataset.id);
      if (id) return id;
    }
    return undefined;
  }

  /** Ready-made pictures are drawn in many small pieces, and only their groups have real names. */
  private wholeOf(id: string): string | undefined {
    const groups = [...this.figures.values()].flatMap(({ figure }) => (figure.kind === 'group' && figure.members.includes(id) ? [figure.id] : []));
    if (!groups.length) return id === BACKDROP_ID ? undefined : id;
    for (const group of groups) {
      const whole = this.wholeOf(group);
      if (whole) return whole;
    }
    return undefined;
  }

  /** Marks one thing as hovered or selected, and nothing else. */
  mark(state: 'hovered' | 'selected', id: string | undefined): void {
    for (const { group } of this.figures.values()) group.classList.remove(state);
    if (id) this.markMembers(state, id);
  }

  private markMembers(state: string, id: string): void {
    const drawn = this.figures.get(id);
    if (drawn?.figure.kind === 'group') for (const member of drawn.figure.members) this.markMembers(state, member);
    else drawn?.group.classList.add(state);
  }

  fadeAll(): void {
    this.root.classList.remove('visible');
  }

  clear(): void {
    this.root.classList.remove('visible');
    this.figures.clear();
    this.linkPairs.clear();
    this.drawing.replaceChildren();
    this.labels.replaceChildren();
  }

  private build(figure: LessonFigure, group: SVGGElement): void {
    switch (figure.kind) {
      case 'box':
        group.appendChild(svg('rect', { x: figure.x - figure.width / 2, y: figure.y - figure.height / 2, width: figure.width, height: figure.height, rx: 2 }, 'body'));
        if (figure.text) this.addFittedText(group, figure.text, figure.x, figure.y, figure.width, figure.height);
        break;
      case 'ellipse':
        group.appendChild(svg('ellipse', { cx: figure.x, cy: figure.y, rx: figure.rx, ry: figure.ry }, 'body'));
        // The widest rectangle that fits comfortably inside an ellipse.
        if (figure.text) this.addFittedText(group, figure.text, figure.x, figure.y, figure.rx * 1.6, figure.ry * 1.6);
        break;
      case 'polygon':
        group.appendChild(svg('polygon', { points: corners(figure.points) }, 'body'));
        break;
      case 'line':
        this.addStroke(group, pathThrough(figure.points, figure.smooth), figure.dashed, figure.arrow ? arrowFlowPath(pathPieces(figure.points, figure.smooth)) : undefined);
        if (figure.arrow) this.addHead(group, figure.points[figure.points.length - 1], figure.points[figure.points.length - 2]);
        break;
      case 'link':
        this.buildLink(figure, group);
        break;
      case 'text':
        group.appendChild(textBlock(wrapText(figure.text, figure.width ? Math.floor(figure.width / (FONT[figure.size ?? 'medium'] * CHAR_WIDTH)) : 46), figure.x, figure.y, FONT[figure.size ?? 'medium']));
        break;
      case 'axes':
        this.buildAxes(figure, group);
        break;
      case 'plot': {
        const axes = this.figures.get(figure.axes)?.figure as Axes | undefined;
        if (axes) this.addStroke(group, pathThrough(figure.points.map(point => dataToBoard(axes, point)), figure.smooth));
        break;
      }
      case 'bars':
        this.buildBars(figure, group);
        break;
      case 'equation':
        this.buildEquation(figure, group);
        break;
      case 'codeline': {
        const height = CODE_FONT * CODE_LINE_HEIGHT;
        group.appendChild(svg('rect', { x: figure.x - 1, y: figure.y - height / 2, width: figure.width + 2, height, rx: 0.8 }, 'code-strip'));
        const line = svg('text', { x: figure.x, y: figure.y, 'font-size': CODE_FONT }, 'code-text');
        line.textContent = figure.text;
        group.appendChild(line);
        break;
      }
      case 'group':
        break;
    }
  }

  private buildEquation(figure: Extract<LessonFigure, { kind: 'equation' }>, group: SVGGElement): void {
    const height = 30;
    const holder = svg('foreignObject', { x: 0, y: figure.y - height / 2, width: BOARD_WIDTH, height });
    // Centered on the figure's x, by padding the block toward it.
    const box = document.createElement('div');
    box.className = 'equation';
    box.style.fontSize = `${FONT[figure.size ?? 'large'] * 1.15}px`;
    box.style.width = `${figure.x * 2}px`;
    box.style.height = `${height}px`;
    // With trust left off, KaTeX refuses links and raw HTML, so the text can only produce maths.
    katex.render(figure.tex, box, { throwOnError: false, displayMode: true, trust: false, strict: 'ignore' });
    holder.appendChild(box);
    group.appendChild(holder);
  }

  private addFittedText(group: SVGGElement, content: string, x: number, y: number, width: number, height: number): void {
    const { lines, size } = fitted(content, width, height);
    group.appendChild(textBlock(lines, x, y, size));
  }

  /** `flow` is the path for the moving dots: the stroke's own unless given, none if null. */
  private addStroke(group: SVGGElement, path: string, dashed = false, flow: string | null = path): void {
    // A dashed line cannot also use dashes to draw itself on, so it fades in instead.
    group.appendChild(svg('path', dashed ? { d: path, 'stroke-dasharray': '2.4 2' } : { d: path, pathLength: 1 }, dashed ? 'stroke' : 'stroke draw'));
    if (flow) group.appendChild(svg('path', { d: flow }, 'flow'));
  }

  private addHead(group: SVGGElement, tip: Point, from: Point): void {
    group.appendChild(svg('polygon', { points: corners(arrowHead(tip, from)) }, 'head'));
  }

  private buildLink(figure: Extract<LessonFigure, { kind: 'link' }>, group: SVGGElement): void {
    const from = this.figures.get(figure.from)?.figure as Node | undefined;
    const to = this.figures.get(figure.to)?.figure as Node | undefined;
    if (!from || !to) return;
    const preferred = this.linkPairs.has(`${figure.to}>${figure.from}`) ? RETURN_ARROW_BOW : 0;
    this.linkPairs.add(`${figure.from}>${figure.to}`);
    const others = [...this.figures.values()].map(entry => entry.figure).filter((other): other is Extract<LessonFigure, { kind: 'box' | 'ellipse' }> => (other.kind === 'box' || other.kind === 'ellipse') && other.id !== from.id && other.id !== to.id);
    const route = linkPath(from, to, clearBow(from, to, others, BOARD_WIDTH, BOARD_HEIGHT, preferred));
    if (!route) return;
    const { start, end, control } = route;
    const pieces: PathPiece[] = [control ? [start, control, end] : [start, end]];
    this.addStroke(group, piecesPath(pieces), false, arrowFlowPath(pieces));
    this.addHead(group, end, control ?? start);
    if (!figure.text) return;
    const lines = wrapText(figure.text, 24);
    const width = Math.max(...lines.map(line => line.length)) * FONT.small * CHAR_WIDTH + 2;
    const height = lines.length * FONT.small * LINE_HEIGHT + 1;
    const middle = linkTextCenter(start, end, control, width, height);
    group.appendChild(svg('rect', { x: middle[0] - width / 2, y: middle[1] - height / 2, width, height, rx: 1 }, 'plate'));
    group.appendChild(textBlock(lines, middle[0], middle[1], FONT.small));
  }

  private buildAxes(axes: Axes, group: SVGGElement): void {
    const frame = chartFrame(axes);
    for (const tick of niceTicks(axes.yMin, axes.yMax)) {
      const [, y] = dataToBoard(axes, [axes.xMin, tick]);
      group.appendChild(svg('line', { x1: frame.left, x2: frame.right, y1: y, y2: y }, 'grid'));
      group.appendChild(textBlock([formatTick(tick)], frame.left - 4, y, TICK_FONT));
    }
    for (const tick of niceTicks(axes.xMin, axes.xMax)) {
      const [x] = dataToBoard(axes, [tick, axes.yMin]);
      group.appendChild(textBlock([formatTick(tick)], x, frame.bottom + 2.6, TICK_FONT));
    }
    group.appendChild(svg('path', { d: `M${frame.left} ${frame.top}L${frame.left} ${frame.bottom}L${frame.right} ${frame.bottom}` }, 'axis'));
    if (axes.xLabel) group.appendChild(textBlock([axes.xLabel], (frame.left + frame.right) / 2, frame.bottom + 6.6, FONT.small));
    if (axes.yLabel) {
      const centre = (frame.top + frame.bottom) / 2;
      const name = textBlock([axes.yLabel], frame.left - 9, centre, FONT.small);
      name.setAttribute('transform', `rotate(-90 ${frame.left - 9} ${centre})`);
      group.appendChild(name);
    }
  }

  private buildBars(figure: Extract<LessonFigure, { kind: 'bars' }>, group: SVGGElement): void {
    const frame = chartFrame(figure);
    const low = Math.min(0, ...figure.values);
    const high = Math.max(0, ...figure.values);
    const top = high === low ? low + 1 : high;
    const yOf = (value: number) => frame.bottom - ((value - low) / (top - low)) * (frame.bottom - frame.top);
    for (const tick of niceTicks(low, top)) {
      group.appendChild(svg('line', { x1: frame.left, x2: frame.right, y1: yOf(tick), y2: yOf(tick) }, 'grid'));
      group.appendChild(textBlock([formatTick(tick)], frame.left - 4, yOf(tick), TICK_FONT));
    }
    const slot = (frame.right - frame.left) / figure.values.length;
    figure.values.forEach((value, index) => {
      const x = frame.left + slot * index + slot * 0.15;
      const height = Math.abs(yOf(value) - yOf(0));
      group.appendChild(svg('rect', { x, y: Math.min(yOf(value), yOf(0)), width: slot * 0.7, height, rx: 0.6 }, 'bar'));
      group.appendChild(textBlock([formatTick(value)], x + slot * 0.35, Math.min(yOf(value), yOf(0)) - 2, TICK_FONT));
      const name = wrapText(figure.labels[index], Math.max(4, Math.floor(slot / (TICK_FONT * CHAR_WIDTH)))).slice(0, 2);
      group.appendChild(textBlock(name, x + slot * 0.35, frame.bottom + 3.2, TICK_FONT));
    });
    group.appendChild(svg('line', { x1: frame.left, x2: frame.right, y1: yOf(0), y2: yOf(0) }, 'zero'));
    if (figure.yLabel) {
      const centre = (frame.top + frame.bottom) / 2;
      const name = textBlock([figure.yLabel], frame.left - 9, centre, FONT.small);
      name.setAttribute('transform', `rotate(-90 ${frame.left - 9} ${centre})`);
      group.appendChild(name);
    }
  }

  private showLabel(drawn: Drawn, content: string, side: 'above' | 'below'): void {
    drawn.label ??= (() => {
      const group = this.labels.appendChild(svg('g', {}, 'figure-label'));
      const plate = group.appendChild(svg('rect', { rx: 1 }, 'plate'));
      const text = group.appendChild(svg('text', { 'font-size': FONT.small }));
      return { group, plate, text };
    })();
    const label = drawn.label;
    const { group, plate, text } = label;
    text.textContent = content;
    const box = drawn.group.getBBox();
    const measured = text.getBBox();
    const width = measured.width + LABEL_PADDING * 2;
    const height = measured.height + LABEL_PADDING;
    const wanted = side === 'above' ? box.y - height / 2 - 1.5 : box.y + box.height + height / 2 + 1.5;
    // Labels already showing keep their places, so the board does not shift under the viewer.
    const showing = [...this.figures.values()].flatMap(other => (other !== drawn && other.label?.box && other.label.group.classList.contains('visible') ? [other.label.box] : []));
    const mine = { x: box.x + box.width / 2 - width / 2, y: wanted - height / 2, width, height };
    const spot = layoutLabels([...showing, mine], { left: 1, top: 1, right: BOARD_WIDTH - 1, bottom: BOARD_HEIGHT - 1 }, { gap: LABEL_SPACING }).at(-1)!;
    label.box = { x: spot.x, y: spot.y, width, height };
    const x = spot.x + width / 2;
    const y = spot.y + height / 2;
    text.setAttribute('x', String(x));
    text.setAttribute('y', String(y));
    plate.setAttribute('x', String(x - width / 2));
    plate.setAttribute('y', String(y - height / 2));
    plate.setAttribute('width', String(width));
    plate.setAttribute('height', String(height));
    group.classList.add('visible');
  }
}
