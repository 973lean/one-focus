const test = require('node:test');
const assert = require('node:assert');
const B = require('../src/breaks');

const T = (h, m = 0) => new Date(2026, 11, 11, h, m).getTime();
const iso = (ms) => new Date(ms).toISOString();
const s = (key, a, b) => ({ key, title: key, start: iso(a), end: iso(b) });
const on = { on: true, workMins: 120, breakMins: 25 };

test('off unless switched on', () => {
  assert.equal(B.status({ settings: {}, st: null, sessions: [], open: null, now: T(10) }).phase, 'off');
});

test('defaults and bad values', () => {
  assert.deepEqual(B.clean({ on: 1, workMins: 7, breakMins: 99 }), { on: true, workMins: 120, breakMins: 25 });
  assert.deepEqual(B.clean({ on: true, workMins: 90, breakMins: 10 }), { on: true, workMins: 90, breakMins: 10 });
});

test('no countdown before the first session of the day', () => {
  const r = B.status({ settings: on, st: null, sessions: [s('idle', T(8), T(9))], open: null, now: T(9) });
  assert.equal(r.phase, 'idle');
});

test('counts work from the first session; idle (away) time pauses it', () => {
  const sessions = [s('g:a', T(9), T(10)), s('idle', T(10), T(10, 30))];
  const open = { key: 'g:b', title: 'b', start: iso(T(10, 30)) };
  const r = B.status({ settings: on, st: null, sessions, open, now: T(11) });
  assert.equal(r.phase, 'work');
  assert.equal(r.leftMs, 30 * 60e3); // 2h − (1h + 30m)
});

test('holds do not count; due at zero', () => {
  let r = B.status({ settings: on, st: null, sessions: [s('g:a', T(9), T(10)), s('hold:Lunch', T(10), T(11))], open: null, now: T(11, 5) });
  assert.equal(r.leftMs, 60 * 60e3);
  r = B.status({ settings: on, st: null, sessions: [s('g:a', T(9), T(11, 1))], open: null, now: T(11, 5) });
  assert.equal(r.phase, 'due');
});

test('yesterday does not count', () => {
  const y = new Date(2026, 11, 10, 22).getTime();
  const r = B.status({ settings: on, st: null, sessions: [s('g:a', y, y + 3600e3 * 1.9)], open: null, now: T(0, 10) });
  assert.equal(r.phase, 'idle'); // the session ending 23:54 yesterday doesn't count
});

test('take a break: counts down, then over', () => {
  const st = B.take(null, T(11));
  let r = B.status({ settings: on, st, sessions: [s('g:a', T(9), T(11))], open: null, now: T(11, 10) });
  assert.equal(r.phase, 'break');
  assert.equal(r.leftMs, 15 * 60e3);
  r = B.status({ settings: on, st, sessions: [], open: null, now: T(11, 27) });
  assert.equal(r.phase, 'over');
  assert.equal(r.overMs, 2 * 60e3);
});

test('back restarts the work countdown from then', () => {
  const st = B.back(B.take(null, T(11)), T(11, 20));
  const sessions = [s('g:a', T(9), T(11)), s('hold:Break', T(11), T(11, 20))];
  const open = { key: 'g:a', title: 'a', start: iso(T(11, 20)) };
  const r = B.status({ settings: on, st, sessions, open, now: T(12) });
  assert.equal(r.phase, 'work');
  assert.equal(r.leftMs, 80 * 60e3);
});

test('no Back within 5 minutes: the countdown restarts from the break end', () => {
  const st = B.settle(B.take(null, T(11)), on, T(11, 31));
  assert.equal(st.breakStart, null);
  assert.equal(st.anchor, iso(T(11, 25)));
  const still = B.settle(B.take(null, T(11)), on, T(11, 29));
  assert.ok(still.breakStart);
});

test('+15m snoozes, then it is due again', () => {
  const sessions = [s('g:a', T(9), T(11, 5))];
  const st = B.snooze(null, T(11, 5));
  let r = B.status({ settings: on, st, sessions, open: null, now: T(11, 10) });
  assert.equal(r.phase, 'work');
  assert.equal(r.leftMs, 10 * 60e3);
  r = B.status({ settings: on, st, sessions, open: null, now: T(11, 21) });
  assert.equal(r.phase, 'due');
});

test('a new day starts fresh', () => {
  const st = B.take(null, new Date(2026, 11, 10, 16).getTime());
  const r = B.status({ settings: on, st, sessions: [], open: null, now: T(9) });
  assert.equal(r.phase, 'idle');
});
