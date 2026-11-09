import { z } from 'zod';
import { layOut } from '../layout';
import { AMBER, BLUE, GREEN, GREY, PALETTE, RED, Sheet, TEAL, clip, count, money, percent } from './kit';
import { form, label, type Form } from './form';

const tokenCount = z.number().int().min(0).max(1e10);

/** A rough split: real tokenizers differ by model, which is why the picture says "about". */
export function roughTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const piece of text.match(/[\p{L}\p{N}']+|[^\s\p{L}\p{N}']/gu) ?? []) {
    if (piece.length <= 6) tokens.push(piece);
    else for (let start = 0; start < piece.length; start += 4) tokens.push(piece.slice(start, start + 4));
  }
  return tokens;
}

/** Raising each chance to 1/T and rescaling is what sampling temperature does to them. */
export function withTemperature(probabilities: readonly number[], temperature: number): number[] {
  const raised = probabilities.map(p => p ** (1 / temperature));
  const total = raised.reduce((sum, p) => sum + p, 0);
  return raised.map(p => p / total);
}

export function chunkCount(length: number, size: number, overlap: number): number {
  return length <= size ? 1 : Math.ceil((length - overlap) / (size - overlap));
}

interface CostArgs {
  requests: number;
  input: number;
  output: number;
  inputPrice: number;
  outputPrice: number;
  cachedPercent?: number;
  cachedPrice?: number;
}

export function requestCosts({ requests, input, output, inputPrice, outputPrice, cachedPercent = 0, cachedPrice = 0 }: CostArgs): { input: number; cached: number; output: number; total: number } {
  const perToken = requests / 1e6;
  const cachedShare = cachedPercent / 100;
  const inputCost = input * (1 - cachedShare) * inputPrice * perToken;
  const cachedCost = input * cachedShare * cachedPrice * perToken;
  const outputCost = output * outputPrice * perToken;
  return { input: inputCost, cached: cachedCost, output: outputCost, total: inputCost + cachedCost + outputCost };
}

const CHAR_UNITS = 1.75;
const CHIP_HEIGHT = 9;
const SCATTER = { left: 12, right: 148, top: 16, bottom: 82 };
const NEAREST_SHOWN = 3;
const CHUNKS_SHOWN = 8;
const MAX_CHIPS = 36;
const LABEL_CHAR = 1.6;
const LABEL_HEIGHT = 3.4;
const LABEL_OFFSET = 4;

export const LLM: Form[] = [
  form(
    'tokens',
    'text (up to 200 characters), and optionally tokens (the exact pieces, if you know them). Ids: t0, t1 and so on',
    z.strictObject({ text: z.string().min(1).max(200), tokens: z.array(z.string().min(1).max(20)).min(1).max(36).optional() }),
    { text: 'Tokenization splits unbelievable words.' },
    args => {
      const sheet = new Sheet('tok');
      const all = args.tokens ?? roughTokens(args.text);
      const tokens = all.slice(0, MAX_CHIPS);
      sheet.headline(`${args.tokens ? '' : 'About '}${all.length} tokens${all.length > tokens.length ? `, first ${tokens.length} shown` : ''}`);
      let x = 6;
      let y = 18;
      tokens.forEach((token, index) => {
        const width = Math.max(8, token.length * CHAR_UNITS + 4);
        if (x + width > 154) {
          x = 6;
          y += CHIP_HEIGHT + 3;
        }
        sheet.box(x + width / 2, y, width, CHIP_HEIGHT, PALETTE[index % PALETTE.length], token, `t${index}`);
        x += width + 2;
      });
      return sheet.result();
    },
  ),
  form(
    'context_window',
    'limit (tokens), used (up to 7 of {text, tokens}). Ids: s0, s1 and so on, and free',
    z.strictObject({ limit: z.number().int().positive().max(1e10), used: z.array(z.strictObject({ text: label, tokens: tokenCount })).min(1).max(7) }),
    { limit: 200000, used: [{ text: 'System prompt', tokens: 3000 }, { text: 'Conversation', tokens: 60000 }, { text: 'Files', tokens: 40000 }] },
    args => {
      const sheet = new Sheet('ctx');
      const total = args.used.reduce((sum, entry) => sum + entry.tokens, 0);
      const free = args.limit - total;
      sheet.headline(free >= 0 ? `${count(total)} of ${count(args.limit)} tokens used (${percent((total / args.limit) * 100)})` : `Over the limit by ${count(-free)} tokens`);
      const span = Math.max(total, args.limit);
      const scale = 148 / span;
      let x = 6;
      args.used.forEach((entry, index) => {
        const width = Math.max(0.8, entry.tokens * scale);
        sheet.section(`s${index}`, 'step', () => {
          sheet.box(x + width / 2, 26, width, 16, PALETTE[index % PALETTE.length]);
          const y = 45 + index * 6;
          sheet.line([30, y], [36, y], PALETTE[index % PALETTE.length]);
          sheet.beside(36, y, `${clip(entry.text, 40)}: ${count(entry.tokens)} (${percent((entry.tokens / args.limit) * 100)})`, 'right', 2);
        }, entry.text);
        x += width;
      });
      if (free > 0) sheet.box(x + (free * scale) / 2, 26, Math.max(0.8, free * scale), 16, GREY, free * scale > 18 ? 'Free' : undefined, 'free');
      return sheet.result();
    },
  ),
  form(
    'prompt_anatomy',
    'sections (2 to 7 of {text}, in the order they appear in the prompt). Ids: s0, s1 and so on, which appear one per line unless you show them',
    z.strictObject({ sections: z.array(z.strictObject({ text: z.string().min(1).max(80) })).min(2).max(7) }),
    { sections: [{ text: 'Role: you are a tax expert' }, { text: 'Context: the client letter' }, { text: 'Task: list the deductions' }, { text: 'Format: a short table' }] },
    args => {
      const sheet = new Sheet('prompt');
      sheet.headline('Anatomy of a prompt');
      const height = Math.min(14, 76 / args.sections.length);
      args.sections.forEach((section, index) => sheet.box(80, 12 + height * (index + 0.5), 130, height - 2, PALETTE[index % PALETTE.length], section.text, `s${index}`, 'step'));
      return sheet.result();
    },
  ),
  form(
    'rag',
    'optionally question, and source (where the documents live). Ids: question, embed, search, store, chunks, prompt, model, answer, which appear one per line unless you show them',
    z.strictObject({ question: label.optional(), source: label.optional() }),
    { question: 'What is our refund policy?', source: 'Help center' },
    args => {
      const nodes = [
        ['question', args.question ?? 'Question'],
        ['embed', 'Turn into a vector'],
        ['search', 'Find similar text'],
        ['chunks', 'Top matching chunks'],
        ['prompt', 'Add chunks to prompt'],
        ['model', 'Model reads it all'],
        ['answer', 'Answer with sources'],
        ['store', args.source ?? 'Document store'],
      ].map(([id, text]) => ({ id, text }));
      const path = ['question', 'embed', 'search', 'chunks', 'prompt', 'model', 'answer'];
      const edges = [...path.slice(1).map((to, index) => ({ from: path[index], to })), { from: 'store', to: 'search' }];
      const laidOut = layOut({ type: 'flow', nodes, edges });
      for (const [id, role] of laidOut.roles) if (role === 'node') laidOut.roles.set(id, 'step');
      for (const figure of laidOut.figures) if (figure.kind === 'box') laidOut.roles.set(figure.id, 'step');
      return laidOut;
    },
  ),
  form(
    'agent_loop',
    'tools (up to 6 names), and optionally goal. Ids: think, act, observe, done, tools',
    z.strictObject({ tools: z.array(label).max(6), goal: label.optional() }),
    { tools: ['Search', 'Read file', 'Run code'], goal: 'Fix the failing test' },
    args => {
      const sheet = new Sheet('agent');
      sheet.headline(args.goal ?? 'The agent loop');
      sheet.box(52, 20, 34, 13, BLUE, 'Think', 'think', 'step');
      sheet.box(92, 62, 34, 13, AMBER, 'Act: call a tool', 'act', 'step');
      sheet.box(14 + 18, 62, 34, 13, TEAL, 'Observe result', 'observe', 'step');
      sheet.box(102, 20, 34, 13, GREEN, 'Done: answer', 'done', 'step');
      sheet.link('think', 'act');
      sheet.link('act', 'observe');
      sheet.link('observe', 'think');
      sheet.link('think', 'done');
      if (args.tools.length) {
        sheet.section('tools', 'auxiliary', () => {
          sheet.text(142, 42, 'Tools', 'medium');
          args.tools.forEach((tool, index) => sheet.box(142, 50 + index * 6.2, 33, 5.4, GREY, tool));
        }, 'tools');
      }
      return sheet.result();
    },
  ),
  form(
    'temperature',
    'options (2 to 8 of {text, probability}), temperature (above 0, up to 5). Ids: before, after',
    z.strictObject({ options: z.array(z.strictObject({ text: z.string().min(1).max(14), probability: z.number().finite().min(0).max(100) })).min(2).max(8), temperature: z.number().finite().positive().max(5) }).refine(args => args.options.some(option => option.probability > 0)),
    { options: [{ text: 'blue', probability: 0.6 }, { text: 'clear', probability: 0.3 }, { text: 'green', probability: 0.1 }], temperature: 2 },
    args => {
      const sheet = new Sheet('temp');
      const total = args.options.reduce((sum, option) => sum + option.probability, 0);
      const base = args.options.map(option => option.probability / total);
      const labels = args.options.map(option => option.text);
      const asPercent = (values: number[]) => values.map(value => Math.round(value * 1000) / 10);
      sheet.headline(`Chance of each next word at temperature ${args.temperature}`);
      sheet.add({ id: 'before', kind: 'bars', x: 80, y: 27, width: 150, height: 37, color: BLUE, labels, values: asPercent(base), yLabel: 'Original %' });
      sheet.add({ id: 'after', kind: 'bars', x: 80, y: 67, width: 150, height: 37, color: AMBER, labels, values: asPercent(withTemperature(base, args.temperature)), yLabel: 'Adjusted %' }, 'step');
      return sheet.result();
    },
  ),
  form(
    'llm_cost',
    'requests, input and output (tokens per request), inputPrice and outputPrice (dollars per million tokens), and optionally cachedPercent and cachedPrice. Ids: input, cached, output, total',
    z.strictObject({
      requests: z.number().int().positive().max(1e10),
      input: tokenCount,
      output: tokenCount,
      inputPrice: z.number().finite().min(0).max(1e4),
      outputPrice: z.number().finite().min(0).max(1e4),
      cachedPercent: z.number().finite().min(0).max(100).optional(),
      cachedPrice: z.number().finite().min(0).max(1e4).optional(),
    }),
    { requests: 100000, input: 2000, output: 500, inputPrice: 3, outputPrice: 15, cachedPercent: 80, cachedPrice: 0.3 },
    args => {
      const sheet = new Sheet('cost');
      const costs = requestCosts(args);
      const rows = [
        { id: 'input', text: 'Input', cost: costs.input },
        ...(args.cachedPercent ? [{ id: 'cached', text: 'Cached input', cost: costs.cached }] : []),
        { id: 'output', text: 'Output', cost: costs.output },
      ];
      const largest = Math.max(...rows.map(row => row.cost), Number.MIN_VALUE);
      rows.forEach((row, index) => {
        const y = 28 + index * 20;
        const width = Math.max(0.8, (row.cost / largest) * 88);
        sheet.section(row.id, 'step', () => {
          sheet.text(20, y, row.text);
          sheet.box(38 + width / 2, y, width, 13, PALETTE[index]);
          sheet.beside(38 + width, y, money(row.cost), 'right', 2);
        }, row.text);
      });
      sheet.headline(`Total ${money(costs.total)} for ${count(args.requests)} requests (${money(costs.total / args.requests)} each)`, 'total', 'step');
      return sheet.result();
    },
  ),
  form(
    'embeddings',
    'points (up to 14 of {text, x, y}, placing similar meanings close), and optionally query ({text, x, y}). Ids: p0, p1 and so on, query, nearest',
    z.strictObject({
      points: z.array(z.strictObject({ text: z.string().min(1).max(18), x: z.number().finite(), y: z.number().finite() })).min(2).max(14),
      query: z.strictObject({ text: z.string().min(1).max(18), x: z.number().finite(), y: z.number().finite() }).optional(),
    }),
    { points: [{ text: 'cat', x: 1, y: 1 }, { text: 'dog', x: 1.5, y: 1.2 }, { text: 'car', x: 6, y: 5 }, { text: 'truck', x: 6.5, y: 5.5 }], query: { text: 'kitten', x: 1.2, y: 0.8 } },
    args => {
      const sheet = new Sheet('embed');
      const all = [...args.points, ...(args.query ? [args.query] : [])];
      const low = [Math.min(...all.map(point => point.x)), Math.min(...all.map(point => point.y))];
      const high = [Math.max(...all.map(point => point.x)), Math.max(...all.map(point => point.y))];
      const xOf = (x: number) => SCATTER.left + ((x - low[0]) / (high[0] - low[0] || 1)) * (SCATTER.right - SCATTER.left);
      const yOf = (y: number) => SCATTER.bottom - ((y - low[1]) / (high[1] - low[1] || 1)) * (SCATTER.bottom - SCATTER.top);
      // Close meanings are the whole point of this picture, so names must dodge each other.
      const taken: { x: number; y: number; half: number }[] = [];
      const dots = all.map(point => [xOf(point.x), yOf(point.y)]);
      const labelSpot = (point: { text: string; x: number; y: number }): [number, number] => {
        const half = (point.text.length * LABEL_CHAR) / 2;
        const [x, y] = [xOf(point.x), yOf(point.y)];
        const options: [number, number][] = [[x, y - LABEL_OFFSET], [x, y + LABEL_OFFSET], [x + half + 3, y], [x - half - 3, y]];
        const free = ([cx, cy]: [number, number]) => cx - half >= 1 && cx + half <= 159 && cy >= 11 && cy <= 88
          && taken.every(other => Math.abs(other.x - cx) > other.half + half || Math.abs(other.y - cy) > LABEL_HEIGHT)
          && dots.every(([dx, dy]) => Math.abs(dx - cx) > half + 2 || Math.abs(dy - cy) > LABEL_HEIGHT - 0.8);
        const spot = options.find(free) ?? options[0];
        taken.push({ x: spot[0], y: spot[1], half });
        return spot;
      };
      const spots = new Map([...(args.query ? [args.query] : []), ...args.points].map(point => [point, labelSpot(point)]));
      const mark = (point: { text: string; x: number; y: number }, id: string, color: string, radius: number) => {
        sheet.section(id, 'auxiliary', () => {
          sheet.dot(xOf(point.x), yOf(point.y), color, radius);
          const [x, y] = spots.get(point)!;
          sheet.text(x, y, point.text);
        }, point.text);
      };
      args.points.forEach((point, index) => mark(point, `p${index}`, BLUE, 1.6));
      if (args.query) {
        const query = args.query;
        const closest = [...args.points].sort((a, b) => Math.hypot(a.x - query.x, a.y - query.y) - Math.hypot(b.x - query.x, b.y - query.y)).slice(0, Math.min(NEAREST_SHOWN, Math.ceil(args.points.length / 3)));
        sheet.headline(`Closest to "${query.text}": ${closest.map(point => point.text).join(', ')}`);
        sheet.section('nearest', 'step', () => {
          for (const point of closest) sheet.line([xOf(query.x), yOf(query.y)], [xOf(point.x), yOf(point.y)], AMBER, { dashed: true });
        }, 'nearest');
        mark(query, 'query', RED, 2);
      } else {
        sheet.headline('Similar meanings sit close together');
      }
      return sheet.result();
    },
  ),
  form(
    'chunking',
    'length (document tokens), size (tokens per chunk), overlap (tokens, smaller than size). Ids: document, c0, c1 and so on, which appear one per line unless you show them',
    z.strictObject({ length: z.number().int().positive().max(1e10), size: z.number().int().positive().max(1e8), overlap: z.number().int().min(0).max(1e8) }).refine(args => args.overlap < args.size),
    { length: 2000, size: 500, overlap: 100 },
    args => {
      const sheet = new Sheet('chunk');
      const total = chunkCount(args.length, args.size, args.overlap);
      const shown = Math.min(total, CHUNKS_SHOWN);
      const stride = args.size - args.overlap;
      sheet.headline(`${count(total)} chunks of ${count(args.size)} tokens, overlapping by ${count(args.overlap)}`);
      const visibleLength = total > CHUNKS_SHOWN ? stride * CHUNKS_SHOWN + args.overlap : Math.max(args.length, args.size);
      const scale = 148 / visibleLength;
      sheet.box(80, 15, 148, 8, GREY, total > CHUNKS_SHOWN ? 'Start of the document' : 'Document', 'document');
      for (let index = 0; index < shown; index++) {
        const start = index * stride;
        const end = Math.min(start + args.size, visibleLength);
        sheet.box(6 + ((start + end) / 2) * scale, 25 + index * 7, Math.max(1, (end - start) * scale), 5.6, PALETTE[index % PALETTE.length], undefined, `c${index}`, 'step');
      }
      if (total > CHUNKS_SHOWN) sheet.text(80, 85, `and ${count(total - CHUNKS_SHOWN)} more`);
      return sheet.result();
    },
  ),
  form(
    'eval_scores',
    'versions (2 to 8 of {text, passed, total}). Ids: scores',
    z.strictObject({ versions: z.array(z.strictObject({ text: z.string().min(1).max(24), passed: z.number().int().min(0), total: z.number().int().positive() })).min(2).max(8) }),
    { versions: [{ text: 'Prompt A', passed: 41, total: 50 }, { text: 'Prompt B', passed: 47, total: 50 }] },
    args => {
      const sheet = new Sheet('eval');
      const rates = args.versions.map(version => (Math.min(version.passed, version.total) / version.total) * 100);
      const best = rates.indexOf(Math.max(...rates));
      sheet.headline(`Best: ${args.versions[best].text}, ${percent(rates[best])} passed`);
      sheet.add({ id: 'scores', kind: 'bars', x: 80, y: 49, width: 150, height: 78, color: BLUE, labels: args.versions.map(version => version.text), values: rates.map(rate => Math.round(rate * 10) / 10), yLabel: 'Passed (%)' });
      return sheet.result();
    },
  ),
];
