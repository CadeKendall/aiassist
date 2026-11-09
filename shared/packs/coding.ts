import { z } from 'zod';
import { AMBER, BLUE, GREEN, GREY, LEGEND_CHART, PALETTE, Sheet, TEAL, clip } from './kit';
import { form, ident, label, type Form } from './form';

const cell = z.union([z.string().min(1).max(14), z.number().finite()]).transform(String);

export function hashBucket(key: string, size: number): number {
  let total = 0;
  for (const character of key) total += character.codePointAt(0)!;
  return total % size;
}

export const COMPLEXITIES = {
  'O(1)': () => 1,
  'O(log n)': (n: number) => Math.log2(n),
  'O(n)': (n: number) => n,
  'O(n log n)': (n: number) => n * Math.log2(n),
  'O(n^2)': (n: number) => n * n,
  'O(2^n)': (n: number) => 2 ** n,
} as const;

const complexityName = z.enum(Object.keys(COMPLEXITIES) as [keyof typeof COMPLEXITIES, ...(keyof typeof COMPLEXITIES)[]]);
const BIG_O_TOP = 64;
const BIG_O_END = 16;

/** Stops a curve just past the top of the chart, so it leaves the chart instead of flattening along it. */
export function curveUpTo(f: (n: number) => number, end: number, top: number): [number, number][] {
  const points: [number, number][] = [];
  for (let n = 1; n <= end; n += 0.25) {
    points.push([n, f(n)]);
    if (f(n) >= top) break;
  }
  return points;
}

export const CODING: Form[] = [
  form(
    'array',
    'values (up to 16), and optionally name and pointers ([{text, index}]). Ids: c0, c1 and so on, for each cell',
    z.strictObject({ values: z.array(cell).min(1).max(16), name: label.optional(), pointers: z.array(z.strictObject({ text: z.string().min(1).max(12), index: z.number().int().min(0) })).max(4).optional() }),
    { values: [3, 8, 1, 9, 4], name: 'nums', pointers: [{ text: 'left', index: 0 }, { text: 'right', index: 4 }] },
    args => {
      const sheet = new Sheet('array');
      const size = Math.min(22, 148 / args.values.length);
      const xOf = (index: number) => 80 + (index - (args.values.length - 1) / 2) * size;
      if (args.name) sheet.headline(args.name);
      args.values.forEach((value, index) => {
        sheet.box(xOf(index), 45, size - 1.5, 16, PALETTE[0], value, `c${index}`);
      });
      sheet.section('indexes', 'auxiliary', () => args.values.forEach((_, index) => sheet.text(xOf(index), 57, String(index))));
      const pointersAt = new Map<number, number>();
      (args.pointers ?? []).filter(pointer => pointer.index < args.values.length).forEach((pointer, order) => {
        const x = xOf(pointer.index);
        const stacked = pointersAt.get(pointer.index) ?? 0;
        pointersAt.set(pointer.index, stacked + 1);
        sheet.section(`pointer${order}`, 'auxiliary', () => {
          sheet.text(x, 24 - stacked * 5, pointer.text, 'medium');
          sheet.line([x, 28], [x, 36], AMBER, { arrow: true });
        }, pointer.text);
      });
      return sheet.result();
    },
  ),
  form(
    'linked_list',
    'values (up to 8), and optionally name. Ids: n0, n1 and so on',
    z.strictObject({ values: z.array(cell).min(1).max(8), name: label.optional() }),
    { values: ['A', 'B', 'C'], name: 'head' },
    args => {
      const sheet = new Sheet('list');
      const gap = Math.min(9, 40 / args.values.length);
      const width = Math.min(26, (136 - gap * args.values.length) / args.values.length);
      const total = args.values.length * (width + gap);
      const xOf = (index: number) => 80 - total / 2 + (width + gap) * index + width / 2;
      if (args.name) sheet.headline(args.name);
      args.values.forEach((value, index) => sheet.box(xOf(index), 45, width, 16, BLUE, value, `n${index}`));
      args.values.slice(1).forEach((_, index) => sheet.link(`n${index}`, `n${index + 1}`));
      sheet.text(xOf(args.values.length - 1) + width / 2 + gap / 2 + 1, 45, 'null');
      return sheet.result();
    },
  ),
  form(
    'binary_tree',
    'values (up to 31, in level order; null for an empty spot). Ids: n0, n1 and so on, by position in values',
    z.strictObject({ values: z.array(cell.nullable()).min(1).max(31) }),
    { values: [8, 3, 10, 1, 6, null, 14] },
    args => {
      const sheet = new Sheet('tree');
      const levels = Math.floor(Math.log2(args.values.length)) + 1;
      const levelHeight = 78 / levels;
      const present = (index: number): boolean => {
        if (args.values[index] === null || args.values[index] === undefined) return false;
        return index === 0 || present(Math.floor((index - 1) / 2));
      };
      args.values.forEach((value, index) => {
        if (!present(index)) return;
        const level = Math.floor(Math.log2(index + 1));
        const across = 2 ** level;
        const spacing = 150 / across;
        sheet.add({ id: `n${index}`, kind: 'ellipse', x: 5 + spacing * (index + 1 - across + 0.5), y: 8 + levelHeight * (level + 0.5), rx: Math.min(9, spacing * 0.42), ry: Math.min(6, levelHeight * 0.3), color: PALETTE[level % PALETTE.length], text: value as string });
      });
      args.values.forEach((_, index) => {
        if (index > 0 && present(index)) sheet.link(`n${Math.floor((index - 1) / 2)}`, `n${index}`);
      });
      return sheet.result();
    },
  ),
  form(
    'call_stack',
    'frames (up to 8 of {text, detail?}, oldest first). Ids: f0, f1 and so on, which appear one per line unless you show them',
    z.strictObject({ frames: z.array(z.strictObject({ text: label, detail: label.optional() })).min(1).max(8) }),
    { frames: [{ text: 'main()' }, { text: 'fact(3)', detail: 'n = 3' }, { text: 'fact(2)', detail: 'n = 2' }] },
    args => {
      const sheet = new Sheet('stack');
      sheet.headline('Call stack');
      const height = Math.min(11, 70 / args.frames.length);
      args.frames.forEach((frame, index) => {
        sheet.box(80, 81 - height * (index + 0.5), 84, height - 1.2, PALETTE[index % PALETTE.length], frame.detail ? `${frame.text}: ${frame.detail}` : frame.text, `f${index}`, 'step');
      });
      sheet.line([132, 80], [132, 12], GREY, { arrow: true });
      sheet.text(146, 45, 'Newest on top');
      return sheet.result();
    },
  ),
  form(
    'hash_table',
    'size (2 to 8 buckets), entries (up to 10 of {key, value?, bucket?}; the bucket is worked out if you leave it out). Ids: b0, b1 and so on for buckets, e0, e1 and so on for entries',
    z.strictObject({ size: z.number().int().min(2).max(8), entries: z.array(z.strictObject({ key: z.string().min(1).max(14), value: z.string().min(1).max(14).optional(), bucket: z.number().int().min(0).optional() })).min(1).max(10) }),
    { size: 4, entries: [{ key: 'cat', value: '1' }, { key: 'dog', value: '2' }, { key: 'act', value: '3' }] },
    args => {
      const sheet = new Sheet('hash');
      const rowHeight = 76 / args.size;
      const yOf = (bucket: number) => 11 + rowHeight * (bucket + 0.5);
      const boxHeight = Math.min(11, rowHeight - 2);
      sheet.headline('Hash table');
      for (let bucket = 0; bucket < args.size; bucket++) sheet.box(12, yOf(bucket), 12, boxHeight, GREY, String(bucket), `b${bucket}`);
      const lastInBucket = new Map<number, string>();
      const depth = new Map<number, number>();
      args.entries.forEach((entry, index) => {
        const bucket = (entry.bucket ?? hashBucket(entry.key, args.size)) % args.size;
        const position = depth.get(bucket) ?? 0;
        depth.set(bucket, position + 1);
        if (position >= 4) return;
        const id = `e${index}`;
        sheet.box(42 + position * 31, yOf(bucket), 24, boxHeight, PALETTE[bucket % PALETTE.length], entry.value ? `${entry.key}: ${entry.value}` : entry.key, id, 'step');
        sheet.link(lastInBucket.get(bucket) ?? `b${bucket}`, id);
        lastInBucket.set(bucket, id);
      });
      return sheet.result();
    },
  ),
  form(
    'memory',
    'stack (up to 7 of {name, value?, ref?}), heap (up to 5 of {id, text}); a ref is a heap id. Ids: v_ plus the name, h_ plus the heap id',
    z.strictObject({
      stack: z.array(z.strictObject({ name: ident, value: z.string().min(1).max(18).optional(), ref: ident.optional() })).min(1).max(7),
      heap: z.array(z.strictObject({ id: ident, text: label })).max(5),
    }),
    { stack: [{ name: 'x', value: '5' }, { name: 'a', ref: 'arr' }, { name: 'b', ref: 'arr' }], heap: [{ id: 'arr', text: '[1, 2, 3]' }] },
    args => {
      const sheet = new Sheet('memory');
      sheet.text(38, 6, 'Stack', 'large');
      sheet.text(122, 6, 'Heap', 'large');
      const known = new Set(args.heap.map(entry => entry.id));
      const stackHeight = Math.min(12, 72 / args.stack.length);
      args.stack.forEach((entry, index) => sheet.box(38, 14 + stackHeight * (index + 0.5), 46, stackHeight - 1.5, BLUE, entry.value ? `${entry.name} = ${entry.value}` : entry.name, `v_${entry.name}`));
      const heapHeight = Math.min(16, 72 / Math.max(1, args.heap.length));
      args.heap.forEach((entry, index) => sheet.box(122, 14 + heapHeight * (index + 0.5), 46, heapHeight - 2.5, AMBER, entry.text, `h_${entry.id}`));
      for (const entry of args.stack) if (entry.ref && known.has(entry.ref)) sheet.link(`v_${entry.name}`, `h_${entry.ref}`);
      return sheet.result();
    },
  ),
  form(
    'big_o',
    'curves (2 to 6 of "O(1)", "O(log n)", "O(n)", "O(n log n)", "O(n^2)", "O(2^n)"). Ids: chart, curve0, curve1 and so on',
    z.strictObject({ curves: z.array(complexityName).min(2).max(6) }),
    { curves: ['O(log n)', 'O(n)', 'O(n^2)'] },
    args => {
      const sheet = new Sheet('bigo');
      sheet.headline('How work grows with input size');
      const axes = sheet.axes(LEGEND_CHART, [1, BIG_O_END], [0, BIG_O_TOP], 'Input size n', 'Operations', 'chart');
      const unique = [...new Set(args.curves)];
      unique.forEach((name, index) => sheet.plot(axes, curveUpTo(COMPLEXITIES[name], BIG_O_END, BIG_O_TOP), PALETTE[index], true, `curve${index}`, 'step'));
      sheet.legend(unique.map((name, index) => ({ color: PALETTE[index], text: name })));
      return sheet.result();
    },
  ),
  form(
    'sequence',
    'actors (2 to 6 names), messages (up to 10 of {from, to, text, reply?}; from and to are actor names). Ids: m0, m1 and so on, which appear one per line unless you show them',
    z.strictObject({ actors: z.array(label).min(2).max(6), messages: z.array(z.strictObject({ from: label, to: label, text: label, reply: z.boolean().optional() })).min(1).max(10) }),
    { actors: ['Browser', 'Server', 'Database'], messages: [{ from: 'Browser', to: 'Server', text: 'GET /user' }, { from: 'Server', to: 'Database', text: 'SELECT' }, { from: 'Database', to: 'Server', text: 'row', reply: true }, { from: 'Server', to: 'Browser', text: '200 OK', reply: true }] },
    args => {
      const sheet = new Sheet('seq');
      const spacing = 150 / args.actors.length;
      const xOf = new Map(args.actors.map((actor, index) => [actor, 5 + spacing * (index + 0.5)]));
      const rowHeight = Math.min(8, 66 / args.messages.length);
      args.actors.forEach((actor, index) => {
        const x = xOf.get(actor)!;
        sheet.section(`actor${index}`, 'auxiliary', () => {
          sheet.box(x, 7, Math.min(34, spacing - 4), 10, PALETTE[index % PALETTE.length], actor);
          sheet.line([x, 12], [x, 86], GREY, { dashed: true });
        }, actor);
      });
      args.messages.forEach((message, index) => {
        const from = xOf.get(message.from);
        const to = xOf.get(message.to);
        if (from === undefined || to === undefined) return;
        const y = 20 + rowHeight * index;
        sheet.section(`m${index}`, 'step', () => {
          if (from === to) {
            sheet.add({ kind: 'line', points: [[from, y], [from + 10, y], [from + 10, y + 3.5], [from, y + 3.5]], color: AMBER, arrow: true });
            sheet.text(from + 10 + message.text.length * 0.8, y + 1.7, message.text);
          } else {
            sheet.line([from, y + 1.6], [to, y + 1.6], message.reply ? TEAL : AMBER, { arrow: true, dashed: message.reply === true });
            sheet.text((from + to) / 2, y - 1.4, message.text);
          }
        }, message.text);
      });
      return sheet.result();
    },
  ),
  form(
    'git_graph',
    'branches (1 to 4 names, main first), commits (up to 14 of {id, branch, text?, merge?, from?}, oldest first; from is the commit a new branch started at, merge the commit merged in). Ids: the commit ids',
    z.strictObject({
      branches: z.array(label).min(1).max(4),
      commits: z.array(z.strictObject({ id: ident, branch: label, text: z.string().min(1).max(20).optional(), merge: ident.optional(), from: ident.optional() })).min(1).max(14),
    }),
    { branches: ['main', 'feature'], commits: [{ id: 'a', branch: 'main' }, { id: 'b', branch: 'main' }, { id: 'c', branch: 'feature', from: 'b', text: 'add form' }, { id: 'd', branch: 'main', merge: 'c', text: 'merge' }] },
    args => {
      const sheet = new Sheet('git');
      const laneHeight = 74 / args.branches.length;
      const laneY = new Map(args.branches.map((name, index) => [name, 12 + laneHeight * (index + 0.5)]));
      args.branches.forEach((name, index) => sheet.text(14, laneY.get(name)!, name, 'medium', `lane${index}`));
      const step = Math.min(14, 124 / args.commits.length);
      const last = new Map<string, string>();
      const drawn = new Set<string>();
      const links: [string, string][] = [];
      args.commits.forEach((commit, index) => {
        const y = laneY.get(commit.branch);
        if (y === undefined || drawn.has(commit.id)) return;
        const x = 32 + step * (index + 0.5);
        sheet.add({ id: commit.id, kind: 'ellipse', x, y, rx: 3, ry: 3, color: PALETTE[args.branches.indexOf(commit.branch) % PALETTE.length] });
        // Arrows from other branches arrive from the side facing the other lanes.
        if (commit.text) sheet.text(x, y + (commit.branch === args.branches[0] ? -6 : 6), commit.text);
        const parent = last.get(commit.branch) ?? commit.from;
        if (parent && drawn.has(parent)) links.push([parent, commit.id]);
        if (commit.merge && drawn.has(commit.merge)) links.push([commit.merge, commit.id]);
        last.set(commit.branch, commit.id);
        drawn.add(commit.id);
      });
      for (const [from, to] of links) sheet.link(from, to);
      return sheet.result();
    },
  ),
  form(
    'state_machine',
    'states (2 to 8 names; the first is the start), transitions (up to 14 of {from, to, text?}). Ids: s0, s1 and so on, in the order of states',
    z.strictObject({ states: z.array(label).min(2).max(8), transitions: z.array(z.strictObject({ from: label, to: label, text: z.string().min(1).max(20).optional() })).max(14) }),
    { states: ['Idle', 'Loading', 'Ready'], transitions: [{ from: 'Idle', to: 'Loading', text: 'fetch' }, { from: 'Loading', to: 'Ready', text: 'done' }, { from: 'Ready', to: 'Idle', text: 'reset' }] },
    args => {
      const sheet = new Sheet('state');
      const idOf = new Map(args.states.map((state, index) => [state, `s${index}`]));
      args.states.forEach((state, index) => {
        const angle = (index / args.states.length) * Math.PI * 2 - Math.PI / 2;
        sheet.add({ id: `s${index}`, kind: 'ellipse', x: 80 + Math.cos(angle) * 58, y: 46 + Math.sin(angle) * 30, rx: 14, ry: 7.5, color: index === 0 ? GREEN : BLUE, text: state });
      });
      const seen = new Set<string>();
      for (const transition of args.transitions) {
        const from = idOf.get(transition.from);
        const to = idOf.get(transition.to);
        if (!from || !to || from === to || seen.has(`${from}>${to}`)) continue;
        seen.add(`${from}>${to}`);
        sheet.link(from, to, transition.text);
      }
      return sheet.result();
    },
  ),
  form(
    'code',
    'lines (up to 16 strings of code, indented as written), and optionally language. Ids: L1, L2 and so on. "highlight" a line while talking about it, and "unhighlight" it afterward',
    z.strictObject({ lines: z.array(z.string().max(120)).min(1).max(16), language: label.optional() }),
    { lines: ['def fact(n):', '    if n <= 1:', '        return 1', '    return n * fact(n - 1)'], language: 'Python' },
    args => {
      const sheet = new Sheet('code');
      if (args.language) sheet.headline(args.language);
      const rowHeight = Math.min(7, 78 / args.lines.length);
      args.lines.forEach((line, index) => {
        if (!line.trim()) return;
        sheet.add({ id: `L${index + 1}`, kind: 'codeline', x: 6, y: 12 + rowHeight * (index + 0.5), width: 148, color: AMBER, text: clip(line, 80) });
      });
      return sheet.result();
    },
  ),
  form(
    'table',
    'columns (2 to 6 names), rows (up to 8 lists of short cells). Ids: r0, r1 and so on for rows',
    z.strictObject({ columns: z.array(label).min(2).max(6), rows: z.array(z.array(z.union([z.string().min(1).max(40), z.number().finite()]).transform(String)).min(1).max(6)).min(1).max(8) }),
    { columns: ['Model', 'Speed', 'Cost'], rows: [['Small', 'Fast', 'Low'], ['Large', 'Slow', 'High']] },
    args => {
      const sheet = new Sheet('table');
      const width = 152 / args.columns.length;
      const xOf = (column: number) => 4 + width * (column + 0.5);
      const rowHeight = Math.min(13, 72 / args.rows.length);
      args.columns.forEach((column, index) => sheet.box(xOf(index), 8, width - 1.5, 11, PALETTE[index % PALETTE.length], column, `h${index}`));
      args.rows.forEach((row, rowIndex) => {
        sheet.section(`r${rowIndex}`, 'step', () => {
          row.slice(0, args.columns.length).forEach((value, column) => sheet.box(xOf(column), 15.5 + rowHeight * (rowIndex + 0.5), width - 1.5, rowHeight - 1.5, GREY, value));
        }, row[0]);
      });
      return sheet.result();
    },
  ),
];
