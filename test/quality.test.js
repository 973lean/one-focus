const test = require('node:test');
const assert = require('node:assert');
const Q = require('../src/quality');

const T = (h, m = 0) => new Date(2026, 11, 13, h, m).getTime();
const iso = (ms) => new Date(ms).toISOString();
const s = (key, a, b) => ({ key, title: key, start: iso(a), end: iso(b) });

test('defaults: walk hourly, posture every 30m, the rest off; bad values fall back', () => {
  assert.deepEqual(Q.clean(), { style: 'bar', every: { walk: 60, posture: 30, eyes: 0, stretch: 0, water: 0, caffeine: 0 }, custom: [] });
  const c = Q.clean({ style: 'ring', every: { walk: 0, eyes: 20, water: 7, stretch: 4, posture: 241, caffeine: 12.5 } });
  assert.deepEqual(c.every, { walk: 0, posture: 30, eyes: 20, stretch: 0, water: 7, caffeine: 0 });
});

test('custom reminders: own ids, trimmed names, at most four', () => {
  const c = Q.clean({ custom: [{ id: 'xa', name: '  Breathe  ', mins: 45 }, { id: 'bad', name: 'No' }, { id: 'xa', name: 'Dup' }, { id: 'xb', name: 'Call mum', mins: 999 }, { id: 'xc' }, { id: 'xd' }, { id: 'xe' }] });
  assert.deepEqual(c.custom.map((x) => [x.id, x.name, x.mins]), [['xa', 'Breathe', 45], ['xb', 'Call mum', 30], ['xc', '', 30], ['xd', '', 30]]);
});

test('done keeps known reminders with real times only', () => {
  assert.deepEqual(Q.cleanDone({ walk: iso(T(9)), xab: iso(T(9)), nope: iso(T(9)), eyes: 'x' }), { walk: iso(T(9)), xab: iso(T(9)) });
});

test('fills with time on tasks only, from the start of the day', () => {
  const sessions = [s('g:a', T(9), T(9, 20)), s('idle', T(9, 20), T(10)), s('hold:Lunch', T(10), T(10, 30)), s('g:b', T(10, 30), T(10, 40))];
  const r = Q.status({ opts: {}, done: {}, sessions, open: null, now: T(11) });
  assert.deepEqual(r.map((x) => x.id), ['walk', 'posture']);
  assert.equal(r[1].worked, 30 * 60e3);
  assert.equal(r[1].due, true);
  assert.equal(r[1].overMs, 0);
  assert.equal(r[0].due, false);
  assert.equal(r[0].leftMs, 30 * 60e3);
  assert.equal(r[0].pct, 0.5);
  assert.equal(r[0].thing, 'a walk');
});

test('custom ones count once named; the wording changes through the day', () => {
  const opts = { every: { walk: 60, posture: 0 }, custom: [{ id: 'xa', name: 'Breathe', mins: 30 }, { id: 'xb', name: '' }] };
  const r = Q.status({ opts, done: {}, sessions: [], open: null, now: T(11) });
  assert.deepEqual(r.map((x) => x.id), ['walk', 'xa']);
  const says = new Set([0, 15, 30, 45, 60].map((m) => Q.status({ opts, done: {}, sessions: [], open: null, now: T(11, m) })[0].tip));
  assert.ok(says.size > 1);
});

test('the running task counts up to now; yesterday does not count', () => {
  const sessions = [s('g:a', T(9) - 86400e3, T(17) - 86400e3)];
  const open = { key: 'g:a', start: iso(T(10)) };
  const r = Q.status({ opts: {}, done: {}, sessions, open, now: T(10, 45) });
  assert.equal(r[0].worked, 45 * 60e3);
  assert.equal(r[1].due, true);
  assert.equal(r[1].overMs, 15 * 60e3); // due 15m of task time ago
});

test('done starts it again', () => {
  const open = { key: 'g:a', start: iso(T(9)) };
  const r = Q.status({ opts: {}, done: { posture: iso(T(9, 50)) }, sessions: [], open, now: T(10) });
  assert.equal(r[1].worked, 10 * 60e3);
  assert.equal(r[1].due, false);
});
