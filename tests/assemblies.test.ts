import test from 'node:test';
import assert from 'node:assert/strict';
import { partSchema, validateOverlayLesson } from '../shared/lesson';
import { LessonStream } from '../shared/lesson-stream';
import { ASSEMBLIES, buildAssembly, leaveAndEnter, motionSeconds, stageFromWords, type Assembly } from '../shared/assemblies/index';
import { crankPin, valveOpening, wristPin } from '../shared/assemblies/engine';
import { gearSpeeds, meshAngles, pitchRadius } from '../shared/assemblies/machines';
import { camLift, fourBarJoints, hydraulics, isCrankRocker, planetTeeth, planetaryMesh, planetarySpeeds } from '../shared/assemblies/mechanisms';
import { INSTRUCTIONS, chooseModel } from '../electron/lesson-assistant';

const close = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const push = (stream: LessonStream, value: object) => stream.push(`${JSON.stringify(value)}\n`);

for (const [name, entry] of ASSEMBLIES) {
  const built = entry.build(entry.sample) as Assembly;

  test(`${name}: parts are valid, and the model is told about it`, () => {
    assert.ok(built, 'should build');
    assert.ok(INSTRUCTIONS.includes(`"${name}"`));
    const seen = new Set<string>();
    for (const part of built.parts) {
      const parsed = partSchema.safeParse(part);
      assert.ok(parsed.success, `${part.id}: ${JSON.stringify(parsed.error?.issues[0])}`);
      assert.ok(!seen.has(part.id), `${part.id} twice`);
      if (part.parent) assert.ok(seen.has(part.parent), `${part.id}'s parent comes later`);
      seen.add(part.id);
    }
  });

  test(`${name}: every stage is valid and only names parts that exist`, () => {
    const known = new Set(built.parts.map(part => part.id));
    assert.ok(built.stages[built.idle], 'idle stage');
    for (const [stage, { steps }] of Object.entries(built.stages)) {
      const lesson = validateOverlayLesson({ version: 1, title: 'x', parts: built.parts, lines: [{ say: 'x', steps }] });
      assert.ok(lesson, stage);
      for (const step of steps) assert.ok(known.has(step.part), `${stage}: ${step.part}`);
    }
  });

  test(`${name}: a whole lesson through the stream replays`, () => {
    const stream = new LessonStream();
    const items = push(stream, { model: { type: name, ...(entry.sample as object) } });
    assert.equal(items.filter(item => item.kind === 'part').length, built.parts.length);
    for (const stage of Object.keys(built.stages)) {
      const [item] = push(stream, { say: 'Next.', steps: [{ op: 'phase', part: 'model', name: stage }] });
      assert.ok(item.kind === 'line' && item.line.steps.length <= 40, stage);
    }
    assert.ok(stream.lesson());
  });
}

test('the rod keeps its length through the whole cycle, as a solid part must', () => {
  for (let degrees = 0; degrees < 720; degrees += 7) {
    const [x, y] = crankPin(degrees);
    close(Math.hypot(x, wristPin(degrees) - y), 3.2);
  }
});

test('the piston is at the top at 0 degrees, the bottom at 180, and the cycle closes', () => {
  close(wristPin(0), 4.2);
  close(wristPin(180), 2.2);
  close(wristPin(720), wristPin(0));
});

test('each valve opens only during its own stroke', () => {
  close(valveOpening(90, 0), 0.45);
  for (const degrees of [200, 300, 400, 500]) assert.equal(valveOpening(degrees, 0), 0);
  close(valveOpening(630, 540), 0.45);
  for (const degrees of [10, 200, 400, 530]) assert.equal(valveOpening(degrees, 540), 0);
});

test('an open valve never reaches the piston', () => {
  for (let degrees = 0; degrees < 720; degrees++) {
    const pistonTop = wristPin(degrees) + 0.15 + 0.55;
    assert.ok(5.12 - Math.max(valveOpening(degrees, 0), valveOpening(degrees, 540)) > pistonTop, `${degrees}`);
  }
});

test('gears alternate direction, keep surface speed, and sit touching', () => {
  const speeds = gearSpeeds([40, 20, 10], 1);
  assert.deepEqual(speeds, [1, -2, 4]);
  for (let i = 0; i < 2; i++) close(Math.abs(speeds[i]) * [40, 20, 10][i], Math.abs(speeds[i + 1]) * [40, 20, 10][i + 1]);
  const built = buildAssembly({ type: 'gear_train', teeth: [40, 20] })!;
  const [a, b] = built.parts;
  close(b.position[0] - a.position[0], pitchRadius(40) + pitchRadius(20));
});

test('a tooth of each gear lands in a gap of the next', () => {
  const teeth = [40, 20, 10];
  const angles = meshAngles(teeth);
  for (let i = 0; i < teeth.length - 1; i++) {
    const pitchA = (Math.PI * 2) / teeth[i];
    const pitchB = (Math.PI * 2) / teeth[i + 1];
    // Where the teeth of each gear are at the contact point, as fractions of a tooth. Rolling keeps the sum fixed.
    const a = (((0 - angles[i]) / pitchA) % 1 + 1) % 1;
    const b = (((Math.PI - angles[i + 1]) / pitchB) % 1 + 1) % 1;
    close((((a + b) % 1) + 1) % 1, 0.5);
  }
});

const engine = buildAssembly({ type: 'four_stroke_engine' })!;

test('a sentence moves the model to the stage it is about', () => {
  assert.equal(stageFromWords(engine, 'During intake, the intake valve opens.'), 'intake');
  assert.equal(stageFromWords(engine, 'A spark ignites the mixture.'), 'power');
  assert.equal(stageFromWords(engine, 'It runs through intake, compression, power, and exhaust.'), undefined);
  assert.equal(stageFromWords(engine, 'Engines make cars go.'), undefined);
});

test('a sentence naming two stages goes to the next one along', () => {
  const heart = buildAssembly({ type: 'heart' })!;
  assert.equal(stageFromWords(heart, 'Blood from the lungs reaches the left atrium.', 'lungs'), 'left_side');
  assert.equal(stageFromWords(heart, 'From the right ventricle it goes to the lungs.', 'right_side'), 'lungs');
});

test('the engine runs during the first line, then each line plays its own stroke', () => {
  const stream = new LessonStream();
  push(stream, { say: 'An engine turns fuel into motion.', steps: [] });
  const items = push(stream, { model: { type: 'four_stroke_engine' } });
  const reveal = items.find(item => item.kind === 'reveal');
  assert.ok(reveal?.kind === 'reveal');
  assert.ok(reveal.steps.some(step => step.op === 'show' && step.part === 'piston'));
  assert.ok(reveal.steps.some(step => step.op === 'animate' && step.part === 'crank' && step.loop === true));
  assert.equal(reveal.steps.some(step => step.op === 'show' && step.part === 'flame'), false);
  const [line] = push(stream, { say: 'During intake, the intake valve opens.', steps: [] });
  assert.ok(line.kind === 'line');
  assert.ok(line.line.steps.some(step => step.op === 'show' && step.part === 'intake_flow'));
});

test('leaving a stage clears what it showed, and a later line goes back to running', () => {
  const stream = new LessonStream();
  push(stream, { model: { type: 'four_stroke_engine' } });
  push(stream, { say: 'An engine has four strokes.', steps: [] });
  push(stream, { say: 'During intake, it fills.', steps: [] });
  const [next] = push(stream, { say: 'The cycle then repeats.', steps: [] });
  assert.ok(next.kind === 'line');
  const parts = (op: string) => next.line.steps.filter(step => step.op === op).map(step => step.part);
  assert.ok(parts('hide').includes('intake_flow'));
  assert.ok(parts('unlabel').includes('intake_port'));
  assert.ok(next.line.steps.some(step => step.op === 'animate' && step.loop === true));
});

test('a bad step from the model cannot cost the stage', () => {
  const stream = new LessonStream();
  push(stream, { model: { type: 'four_stroke_engine' } });
  push(stream, { say: 'An engine has four strokes.', steps: [] });
  const [item] = push(stream, { say: 'Now exhaust.', steps: [{ op: 'spin', part: 'piston', speed: 'fast' }] });
  assert.ok(item.kind === 'line' && item.line.steps.some(step => step.op === 'show' && step.part === 'exhaust_flow'));
});

test('nothing can be added to a finished model, or mixed with a diagram', () => {
  const stream = new LessonStream();
  push(stream, { model: { type: 'dc_motor' } });
  assert.deepEqual(push(stream, { part: { id: 'extra', shape: 'sphere', color: '#112233', position: [0, 0, 0], radius: 1 } }), []);
  const other = new LessonStream();
  push(other, { diagram: { type: 'array', values: [1, 2] } });
  assert.deepEqual(push(other, { model: { type: 'dc_motor' } }), []);
});

test('the opening sentence is an overview, even when it names a stage', () => {
  const stream = new LessonStream();
  push(stream, { model: { type: 'heart' } });
  const [line] = push(stream, { say: 'The heart pumps blood around your body.', steps: [] });
  assert.ok(line.kind === 'line');
  assert.equal(line.line.steps.some(step => step.op === 'show' && step.part === 'flow_body'), false);
});

test('the largest gear trains are still valid parts', () => {
  for (const teeth of [[80, 6, 80, 6, 80], [6, 80, 6, 80, 6], [79, 7, 73, 11, 67]]) {
    const built = buildAssembly({ type: 'gear_train', teeth, rpm: 1e6 })!;
    for (const part of built.parts) assert.ok(partSchema.safeParse(part).success, JSON.stringify(part));
    assert.ok(validateOverlayLesson({ version: 1, title: 'x', parts: built.parts, lines: [{ say: 'x', steps: built.stages.ratio.steps }] }));
  }
});

test('the motor forces match the current and the field', () => {
  const built = buildAssembly({ type: 'dc_motor' })!;
  const arrow = (id: string) => built.parts.find(part => part.id === id)!;
  assert.deepEqual([arrow('force_a').position[0], arrow('force_a').rotation?.[0]], [-2.2, -90]);
  assert.deepEqual([arrow('force_b').position[0], arrow('force_b').rotation?.[0]], [2.2, 90]);
});

test('the motor turns the way the forces push, and each stage carries on from the last', () => {
  const built = buildAssembly({ type: 'dc_motor' })!;
  const shaft = (stage: string) => {
    const step = built.stages[stage].steps.find(item => item.op === 'animate' && item.part === 'shaft');
    assert.ok(step?.op === 'animate');
    return step.frames;
  };
  const yaw = (frame: readonly number[]) => frame[4];
  assert.equal(yaw(shaft('current').at(-1)!), yaw(shaft('force')[0]));
  assert.equal(yaw(shaft('force').at(-1)!), yaw(shaft('commutator')[0]));
  assert.ok(yaw(shaft('run').at(-1)!) < 0);
  const arrow = built.stages.force.steps.find(item => item.op === 'animate' && item.part === 'force_b');
  assert.ok(arrow?.op === 'animate');
  const [start, end] = [shaft('force')[0], arrow.frames[0]];
  close(end[0], 2.2 * Math.cos((yaw(start) * Math.PI) / 180), 0.002);
  close(end[2], -2.2 * Math.sin((yaw(start) * Math.PI) / 180), 0.002);
});

test('a lesson cannot interfere with a ready-made model', () => {
  const stream = new LessonStream();
  push(stream, { model: { type: 'gear_train', teeth: [12, 36], rpm: 60 } });
  push(stream, { say: 'Gears trade speed for torque.', steps: [] });
  const [line] = push(stream, { say: 'This ratio triples the torque.', steps: [{ op: 'unlabel', part: 'g1' }, { op: 'label', part: 'g0', text: 'Mine' }] });
  assert.ok(line.kind === 'line');
  assert.equal(line.line.steps.some(step => step.op === 'unlabel' && step.part === 'g1'), false);
  assert.equal(line.line.steps.some(step => step.op === 'label' && step.text === 'Mine'), false);
  assert.ok(line.line.steps.some(step => step.op === 'label' && step.part === 'g1' && step.text.includes('torque')));
});

test('a stroke lasts as long as the sentence about it, within limits', () => {
  const words = (count: number) => Array(count).fill('word').join(' ');
  assert.equal(motionSeconds(words(22)), 10);
  assert.equal(motionSeconds(words(2)), 3);
  assert.equal(motionSeconds(words(200)), 11);
  const crank = leaveAndEnter(engine, undefined, 'intake', words(22)).find(step => step.op === 'animate' && step.part === 'crank');
  assert.ok(crank?.op === 'animate' && crank.period === 10);
  const flame = leaveAndEnter(engine, undefined, 'power', words(22)).find(step => step.op === 'animate' && step.part === 'flame');
  assert.ok(flame?.op === 'animate' && flame.period === 10, 'the flame stays with the piston');
  const looping = leaveAndEnter(engine, undefined, 'run', words(22)).find(step => step.op === 'animate');
  assert.ok(looping?.op === 'animate' && looping.period === 2.4, 'running is not slowed');
});

test('the four-bar links keep their lengths all the way round', () => {
  const links = { crank: 1, coupler: 3.5, rocker: 3, ground: 3.2 };
  assert.ok(isCrankRocker(links));
  assert.equal(isCrankRocker({ crank: 3, coupler: 1, rocker: 3, ground: 3.2 }), false);
  for (let degrees = 0; degrees < 720; degrees += 3) {
    const { b, c } = fourBarJoints(links, degrees);
    close(Math.hypot(b[0], b[1]), links.crank);
    close(Math.hypot(c[0] - b[0], c[1] - b[1]), links.coupler);
    close(Math.hypot(c[0] - links.ground, c[1]), links.rocker);
  }
});

test('lengths that cannot turn fully are refused, with a reason', () => {
  const stream = new LessonStream();
  const [item] = push(stream, { model: { type: 'four_bar_linkage', crank: 5, coupler: 1, rocker: 1, ground: 1 } });
  assert.ok(item?.kind === 'problem' && item.message.includes('cannot'), JSON.stringify(item));
});

test('a planetary set with the ring held matches the textbook ratio', () => {
  const set = { sun: 18, ring: 54, planets: 3 };
  assert.equal(planetTeeth(set), 18);
  close(planetarySpeeds(set).carrier, 1 / 4);
  // Willis: seen from the carrier, the sun and planet turn opposite ways, by the tooth ratio.
  close(planetarySpeeds(set).planet, -0.75);
});

test('every planet interlocks with the sun and the ring', () => {
  for (const set of [{ sun: 18, ring: 54, planets: 3 }, { sun: 20, ring: 60, planets: 4 }, { sun: 24, ring: 48, planets: 6 }]) {
    const { planets, carrierAngles, sun, ring } = planetaryMesh(set);
    const planet = planetTeeth(set);
    const [pSun, pPlanet, pRing] = [(Math.PI * 2) / set.sun, (Math.PI * 2) / planet, (Math.PI * 2) / set.ring];
    const mod1 = (value: number) => ((value % 1) + 1) % 1;
    const nearHalf = (value: number) => close(Math.min(Math.abs(mod1(value) - 0.5), 1), 0, 1e-6);
    carrierAngles.forEach((angle, index) => {
      nearHalf((angle - sun) / pSun + (angle + Math.PI - planets[index]) / pPlanet);
      nearHalf((angle - planets[index]) / pPlanet - (angle - ring) / pRing);
    });
  }
});

test('the cam is continuous, and lifts only where it should', () => {
  close(camLift(0), 0);
  close(camLift(120), 1.1);
  close(camLift(150), 1.1);
  close(camLift(300), 0, 1e-6);
  close(camLift(360), 0);
  for (let degrees = 0; degrees < 360; degrees++) assert.ok(Math.abs(camLift(degrees + 1) - camLift(degrees)) < 0.05, String(degrees));
});

test('hydraulics conserve work', () => {
  const { pressure, output, travel } = hydraulics(100, 5, 50);
  close(pressure, 200);
  close(output, 1000);
  close(travel, 0.1);
  close(output * travel, 100);
});

test('motion that always runs starts once and is not restarted by a stage', () => {
  const stream = new LessonStream();
  push(stream, { model: { type: 'hydraulic_press' } });
  const [first] = push(stream, { say: 'A press multiplies force.', steps: [] });
  const [second] = push(stream, { say: 'Pressure spreads through the oil.', steps: [] });
  assert.ok(first.kind === 'line' && second.kind === 'line');
  assert.ok(first.line.steps.some(step => step.op === 'animate'));
  assert.equal(second.line.steps.some(step => step.op === 'animate'), false);
  assert.ok(second.line.steps.some(step => step.op === 'show' && step.part === 'pressure_flow'));
});

test('a sentence that mentions several parts goes to the one it is about', () => {
  const set = buildAssembly({ type: 'planetary_gear' })!;
  assert.equal(stageFromWords(set, 'The planets spin as the sun drives them, while also traveling around inside the fixed ring.', 'sun'), 'planets');
  assert.equal(stageFromWords(set, 'The carrier connects the planet centers, so their slower journey around the sun turns the output shaft.', 'planets'), 'carrier');
  assert.equal(stageFromWords(set, 'The sun, planets, ring and carrier all work together.', 'ring'), undefined);
});

test('a named AI model is used if offered, and the default if not', () => {
  const list = [{ model: 'sol', isDefault: true }, { id: 'astra' }];
  assert.equal(chooseModel(list, 'astra'), 'astra');
  assert.equal(chooseModel(list, 'gone'), 'sol');
  assert.equal(chooseModel(list), 'sol');
  assert.equal(chooseModel([]), undefined);
});

test('an unknown model says so, for the log', () => {
  const [item] = push(new LessonStream(), { model: { type: 'warp_drive' } });
  assert.ok(item?.kind === 'problem' && item.message.includes('unknown'));
});
