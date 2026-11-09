import test from 'node:test';
import assert from 'node:assert/strict';
import { figureProblem, figureSchema, type LessonFigure } from '../shared/lesson';
import { LessonStream } from '../shared/lesson-stream';
import { FORM_INSTRUCTIONS, FORMS, buildForm } from '../shared/packs/index';
import { amortize, bondPrice, breakEvenUnits, compounded, equilibrium, internalRate, minimumVarianceWeight, monthlyPayment, netPresentValue, optionBreakeven, optionProfit, portfolioVolatility } from '../shared/packs/finance';
import { COMPLEXITIES, curveUpTo, hashBucket } from '../shared/packs/coding';
import { money } from '../shared/packs/kit';
import { chunkCount, requestCosts, roughTokens, withTemperature } from '../shared/packs/llm';
import { INSTRUCTIONS } from '../electron/lesson-assistant';
import { STRESS } from './pack-stress';

const close = (actual: number, expected: number, tolerance = 0.01) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const STREAM_FIGURE_LIMIT = 100;

for (const [name, entry] of FORMS) {
  test(`${name}: every figure is valid, on the board and within the limits`, () => {
    const built = entry.build(entry.sample);
    assert.ok(built, 'the sample should build');
    assert.ok(built.figures.length <= STREAM_FIGURE_LIMIT, `${built.figures.length} figures`);
    const known = new Map<string, LessonFigure>();
    for (const figure of built.figures) {
      const parsed = figureSchema.safeParse(figure);
      assert.ok(parsed.success, `${figure.id}: ${JSON.stringify(parsed.error?.issues[0])}`);
      assert.equal(figureProblem(figure, known), undefined, figure.id);
      assert.equal(known.has(figure.id), false, `${figure.id} is used twice`);
      known.set(figure.id, figure);
      if (figure.kind === 'box') {
        assert.ok(figure.x - figure.width / 2 >= 0 && figure.x + figure.width / 2 <= 160 && figure.y - figure.height / 2 >= 0 && figure.y + figure.height / 2 <= 90, `${figure.id} is off the board`);
      }
    }
  });

  test(`${name}: the model is told about it, and wrong arguments draw nothing`, () => {
    assert.ok(INSTRUCTIONS.includes(`"${name}"`));
    // RAG has no required fields, so it can always be drawn.
    if (name !== 'rag') assert.equal(entry.build({ nonsense: true }), undefined);
  });
}

test('every form arrives through the stream and reaches the screen', () => {
  for (const [name, entry] of FORMS) {
    const stream = new LessonStream();
    const items = stream.push(`${JSON.stringify({ diagram: { type: name, ...(entry.sample as object) } })}\n`);
    assert.ok(items.length > 0, name);
    const line = stream.push(`${JSON.stringify({ say: 'Here it is.', steps: [] })}\n`)[0];
    assert.ok(line.kind === 'line' && line.line.steps.length > 0, `${name} shows nothing on its first line`);
    assert.ok(line.line.steps.length <= 40, name);
    assert.ok(stream.lesson(), `${name} should save for replay`);
  }
});

for (const [name, value] of Object.entries(STRESS)) {
  test(`the largest allowed input stays valid: ${name}`, () => {
    const built = buildForm(value);
    assert.ok(built, 'should build');
    assert.ok(built.figures.length <= STREAM_FIGURE_LIMIT, `${built.figures.length} figures`);
    const known = new Map<string, LessonFigure>();
    for (const figure of built.figures) {
      assert.ok(figureSchema.safeParse(figure).success, figure.id);
      assert.equal(figureProblem(figure, known), undefined, figure.id);
      known.set(figure.id, figure);
    }
    const stream = new LessonStream();
    stream.push(`${JSON.stringify({ diagram: value })}\n`);
    const line = stream.push(`${JSON.stringify({ say: 'Look.', steps: [{ op: 'highlight', part: built.figures[0].id }] })}\n`)[0];
    assert.ok(line.kind === 'line');
    assert.ok(line.line.steps.length < 40, `${line.line.steps.length} steps leaves no room, and anything past 40 is lost`);
  });
}

test('a supply curve shifted right keeps its slope instead of being squashed at the edge', () => {
  const built = buildForm({ type: 'supply_demand', shift: 'supply_up' })!;
  const shifted = built.figures.filter(figure => figure.kind === 'plot').at(-1)!;
  assert.ok(shifted.kind === 'plot');
  for (const [x, y] of shifted.points) {
    close(y, x - 2);
    assert.ok(x <= 12 && y <= 12);
  }
});

test('a picture written after the first line appears during that line, and replays there too', () => {
  const stream = new LessonStream();
  stream.push(`${JSON.stringify({ say: 'Here is how a call pays off.', steps: [] })}\n`);
  const items = stream.push(`${JSON.stringify({ diagram: { type: 'option_payoff', option: 'call', position: 'long', strike: 100, premium: 5 } })}\n`);
  const reveal = items.find(item => item.kind === 'reveal');
  assert.ok(reveal?.kind === 'reveal');
  assert.deepEqual(reveal.steps.map(step => step.part).sort(), ['backdrop', 'chart', 'payoff'].sort());
  const [next] = stream.push(`${JSON.stringify({ say: 'Below the strike you lose the premium.', steps: [] })}\n`);
  assert.ok(next.kind === 'line');
  assert.deepEqual(next.line.steps.map(step => step.part), ['strike']);
  assert.ok(stream.lesson()!.lines[0].steps.some(step => step.part === 'payoff'));
});

test('every step of a long picture has appeared by the fourth line', () => {
  const stream = new LessonStream();
  stream.push(`${JSON.stringify({ diagram: { type: 'hash_table', size: 4, entries: Array.from({ length: 10 }, (_, i) => ({ key: `key${i}` })) } })}\n`);
  const shownBy = [0, 1, 2, 3].flatMap(() => {
    const [item] = stream.push(`${JSON.stringify({ say: 'Next.', steps: [] })}\n`);
    return item.kind === 'line' ? item.line.steps.map(step => step.part) : [];
  });
  for (let i = 0; i < 10; i++) assert.ok(shownBy.includes(`e${i}`), `e${i}`);
});

test('small mistakes in a form are repaired instead of losing the whole picture', () => {
  const built = buildForm({ type: 'git_graph', branches: ['main'], extra: 1, commits: [{ id: 'a', branch: 'main', message: 'first commit', text: 'a very long commit message here' }] });
  assert.ok(built);
  const repairedCells = buildForm({ type: 'array', values: ['a value much longer than fourteen characters', 2] });
  assert.ok(repairedCells);
});

test('a form that cannot be drawn says why, for the log', () => {
  const stream = new LessonStream();
  const [item] = stream.push(`${JSON.stringify({ diagram: { type: 'array' } })}\n`);
  assert.ok(item?.kind === 'problem' && item.message.startsWith('array: values'), JSON.stringify(item));
  const [unknown] = stream.push(`${JSON.stringify({ diagram: { type: 'nonsense' } })}\n`);
  assert.ok(unknown?.kind === 'problem' && unknown.message.includes('unknown'));
});

test('nothing can be drawn by hand on top of a finished form', () => {
  const stream = new LessonStream();
  stream.push(`${JSON.stringify({ diagram: { type: 'array', values: [1, 2] } })}\n`);
  assert.deepEqual(stream.push(`${JSON.stringify({ figure: { id: 'x', kind: 'text', x: 80, y: 45, color: '#FFFFFF', text: 'over the top' } })}\n`), []);
});

test('highlighting a stepped item does not also bring on the next one', () => {
  const stream = new LessonStream();
  stream.push(`${JSON.stringify({ diagram: { type: 'call_stack', frames: [{ text: 'a' }, { text: 'b' }] } })}\n`);
  const [item] = stream.push(`${JSON.stringify({ say: 'Hi.', steps: [{ op: 'highlight', part: 'f0' }] })}\n`);
  assert.ok(item.kind === 'line');
  assert.equal(item.line.steps.some(step => step.op === 'show' && step.part === 'f1'), false);
});

test('money stays readable at every size', () => {
  assert.equal(money(0.00918), '$0.00918');
  assert.equal(money(0.0135), '$0.0135');
  assert.equal(money(1250.5), '$1,250.50');
  assert.equal(money(-2500000), '-$2.5M');
});

test('long text counts all of its tokens even though only some fit', () => {
  const built = buildForm({ type: 'tokens', text: 'word '.repeat(40).trim() })!;
  assert.ok(built.figures.some(figure => figure.kind === 'text' && figure.text === 'About 40 tokens, first 36 shown'));
});

test('anything that is not a form draws nothing and cannot throw', () => {
  for (const bad of [null, 3, 'x', {}, { type: 7 }, { type: 'launch_missiles' }, { type: 'array', values: 'no' }]) assert.equal(buildForm(bad), undefined);
});

test('stepped forms reveal one item a line, unless the lesson shows them itself', () => {
  const stream = new LessonStream();
  stream.push(`${JSON.stringify({ diagram: { type: 'call_stack', frames: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] } })}\n`);
  const shows = (steps: object[]) => {
    const [item] = stream.push(`${JSON.stringify({ say: 'Hi.', steps })}\n`);
    return item.kind === 'line' ? item.line.steps.filter(step => step.op === 'show' && /^f\d$/.test(step.part)).map(step => step.part) : [];
  };
  assert.deepEqual(shows([]), ['f0']);
  assert.deepEqual(shows([{ op: 'show', part: 'f2' }]), ['f2']);
  assert.deepEqual(shows([]), ['f1']);
});

test('option payoffs match worked examples', () => {
  const longCall = { option: 'call', position: 'long', strike: 100, premium: 5 } as const;
  close(optionProfit(longCall, 120), 15);
  close(optionProfit(longCall, 80), -5);
  close(optionBreakeven(longCall), 105);
  const shortPut = { option: 'put', position: 'short', strike: 50, premium: 3 } as const;
  close(optionProfit(shortPut, 40), -7);
  close(optionProfit(shortPut, 60), 3);
  close(optionBreakeven(shortPut), 47);
});

test('present value and IRR match known answers', () => {
  close(netPresentValue([-1000, 1100], 10), 0);
  close(netPresentValue([0, 110, 121], 10), 200);
  close(internalRate([-1000, 1100])!, 10, 1e-6);
  assert.equal(internalRate([100, 100]), undefined);
});

test('compounding and a standard 30-year mortgage match known answers', () => {
  close(compounded(1000, 10, 2), 1210);
  close(compounded(0, 10, 2, 100), 210);
  close(monthlyPayment(200000, 6, 30), 1199.1, 0.05);
  close(monthlyPayment(1200, 0, 1), 100);
  const schedule = amortize(200000, 6, 30);
  close(schedule.reduce((sum, year) => sum + year.principal, 0), 200000, 0.5);
  assert.ok(schedule[0].interest > schedule[0].principal && schedule[29].principal > schedule[29].interest);
});

test('supply and demand shifts move price and quantity the right way', () => {
  const base = equilibrium(0, 0);
  close(base.quantity, 5);
  close(base.price, 5);
  const moreDemand = equilibrium(2, 0);
  assert.ok(moreDemand.price > base.price && moreDemand.quantity > base.quantity);
  const moreSupply = equilibrium(0, -2);
  assert.ok(moreSupply.price < base.price && moreSupply.quantity > base.quantity);
});

test('portfolio risk, bonds and break-even match known answers', () => {
  close(portfolioVolatility(0.5, 10, 10, 1), 10);
  close(portfolioVolatility(0.5, 10, 10, -1), 0);
  close(minimumVarianceWeight(10, 10, 0), 0.5);
  close(bondPrice(1000, 5, 10, 5), 1000);
  assert.ok(bondPrice(1000, 5, 10, 7) < 1000 && bondPrice(1000, 5, 10, 3) > 1000);
  close(breakEvenUnits(10000, 50, 30), 500);
});

test('a balance sheet that does not balance says so', () => {
  const built = buildForm({ type: 'balance_sheet', assets: [{ text: 'Cash', amount: 100 }], liabilities: [], equity: [{ text: 'Equity', amount: 90 }] })!;
  const check = built.figures.find(figure => figure.id === 'check');
  assert.ok(check?.kind === 'text' && check.text.includes('off by $10'));
});

test('coding helpers', () => {
  assert.equal(hashBucket('ab', 4), (97 + 98) % 4);
  assert.equal(COMPLEXITIES['O(n^2)'](4), 16);
  const curve = curveUpTo(COMPLEXITIES['O(2^n)'], 16, 64);
  assert.ok(curve[curve.length - 1][1] >= 64 && curve[curve.length - 2][1] < 64);
});

test('a tree skips the children of an empty spot', () => {
  const ids = buildForm({ type: 'binary_tree', values: [1, null, 3, 4, 5] })!.figures.map(figure => figure.id);
  assert.ok(ids.includes('n0') && ids.includes('n2'));
  assert.equal(ids.includes('n3'), false);
});

test('LLM helpers', () => {
  assert.deepEqual(roughTokens('Hi, there'), ['Hi', ',', 'there']);
  assert.equal(roughTokens('unbelievable').length, 3);
  const hot = withTemperature([0.5, 0.25, 0.25], 2);
  close(hot.reduce((sum, value) => sum + value, 0), 1, 1e-9);
  assert.ok(hot[0] < 0.5);
  const cold = withTemperature([0.5, 0.25, 0.25], 0.5);
  assert.ok(cold[0] > 0.5);
  assert.equal(chunkCount(2000, 500, 100), 5);
  assert.equal(chunkCount(400, 500, 100), 1);
  close(requestCosts({ requests: 1000, input: 1000, output: 1000, inputPrice: 3, outputPrice: 15 }).total, 18);
  close(requestCosts({ requests: 1000, input: 1000, output: 0, inputPrice: 3, outputPrice: 15, cachedPercent: 50, cachedPrice: 1 }).total, 2);
});

test('the format text is reasonably small', () => {
  assert.ok(FORM_INSTRUCTIONS.length < 9000, `${FORM_INSTRUCTIONS.length} characters`);
});
