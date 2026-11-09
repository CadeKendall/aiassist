import test from 'node:test';
import assert from 'node:assert/strict';
import { HookWatchdog } from '../electron/hook-watchdog';

function setup() {
  const clock = { now: 0 };
  const state = { restarts: 0 };
  const watchdog = new HookWatchdog(() => (state.restarts += 1), () => clock.now);
  return { clock, state, watchdog };
}

test('a working hook is left alone', () => {
  const { clock, state, watchdog } = setup();
  for (let i = 0; i < 100; i++) {
    clock.now += 3000;
    watchdog.noteEvent();
    assert.equal(watchdog.check(0), false);
  }
  assert.equal(state.restarts, 0);
});

test('a computer nobody is using is not a dead hook', () => {
  const { clock, state, watchdog } = setup();
  clock.now = 600_000;
  assert.equal(watchdog.check(600), false);
  assert.equal(state.restarts, 0);
});

test('you are active but the hook hears nothing: it is restarted', () => {
  const { clock, state, watchdog } = setup();
  clock.now = 9000;
  assert.equal(watchdog.check(0), true);
  assert.equal(state.restarts, 1);
});

test('a short silence while active is not enough', () => {
  const { clock, watchdog } = setup();
  clock.now = 5000;
  assert.equal(watchdog.check(0), false);
});

test('restarts are spaced out while the hook stays silent, as behind an elevated window', () => {
  const { clock, state, watchdog } = setup();
  for (clock.now = 9000; clock.now < 69_000; clock.now += 3000) watchdog.check(0);
  assert.equal(state.restarts, 2);
});
