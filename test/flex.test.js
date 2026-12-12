const test = require('node:test');
const assert = require('node:assert');
const F = require('../src/flex');

const T = { c: 'time' };
const shape = (n) => (F.isLeaf(n) ? n.c : { [n.s]: n.k.map(shape) });

test('default spots: Map under, Tasks right of Map, Subtasks under Tasks, Insights right of Time', () => {
  let t = F.add(T, 'map');
  assert.deepEqual(shape(t), { col: ['time', 'map'] });
  t = F.add(t, 'tasks');
  assert.deepEqual(shape(t), { col: ['time', { row: ['map', 'tasks'] }] });
  t = F.add(t, 'subtasks');
  assert.deepEqual(shape(t), { col: ['time', { row: ['map', { col: ['tasks', 'subtasks'] }] }] });
  t = F.add(t, 'insights');
  assert.deepEqual(shape(t), { col: [{ row: ['time', 'insights'] }, { row: ['map', { col: ['tasks', 'subtasks'] }] }] });
});

test('Map goes under everything, full width, when Insights is beside Time', () => {
  const t = F.add(F.add(T, 'insights'), 'map');
  assert.deepEqual(shape(t), { col: [{ row: ['time', 'insights'] }, 'map'] });
});

test('anchor off: the new one goes under Time', () => {
  assert.deepEqual(shape(F.add(T, 'tasks')), { col: ['time', 'tasks'] });
  assert.deepEqual(shape(F.add(T, 'subtasks')), { col: ['time', 'subtasks'] });
});

test('removing collapses the split; the sibling takes the space; Time stays', () => {
  let t = F.add(F.add(T, 'map'), 'tasks');
  t = F.remove(t, 'map');
  assert.deepEqual(shape(t), { col: ['time', 'tasks'] });
  t = F.remove(t, 'tasks');
  assert.deepEqual(t, { c: 'time' });
  assert.deepEqual(F.remove(T, 'time'), { c: 'time' });
});

test('fractions always sum to 1', () => {
  let t = F.add(F.add(F.add(F.add(T, 'map'), 'tasks'), 'subtasks'), 'insights');
  t = F.remove(t, 'tasks');
  const walk = (n) => {
    if (F.isLeaf(n)) return;
    assert.ok(Math.abs(n.f.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    n.k.forEach(walk);
  };
  walk(t);
});

test('move: drop on an edge slots in at 50/50 of the target', () => {
  let t = F.add(F.add(T, 'map'), 'tasks'); // col[time, row[map, tasks]]
  t = F.move(t, 'tasks', 'time', 'left');
  assert.deepEqual(shape(t), { col: [{ row: ['tasks', 'time'] }, 'map'] });
  const row = t.k[0];
  assert.deepEqual(row.f.map((x) => +x.toFixed(2)), [0.5, 0.5]);
  assert.deepEqual(shape(F.move(t, 'map', 'tasks', 'above')), { row: [{ col: ['map', 'tasks'] }, 'time'] });
});

test('move onto itself or a missing one changes nothing', () => {
  const t = F.add(T, 'map');
  assert.deepEqual(F.move(t, 'map', 'map', 'left'), t);
  assert.deepEqual(F.move(t, 'map', 'tasks', 'left'), t);
});

test('sideAt: nearest edge by the diagonals', () => {
  assert.equal(F.sideAt(0.1, 0.5), 'left');
  assert.equal(F.sideAt(0.9, 0.4), 'right');
  assert.equal(F.sideAt(0.5, 0.1), 'above');
  assert.equal(F.sideAt(0.6, 0.95), 'below');
});

test('resize and even', () => {
  const t = F.add(T, 'map');
  const r = F.resize(t, [], 0, 0.7);
  assert.deepEqual(r.f.map((x) => +x.toFixed(2)), [0.7, 0.3]);
  assert.deepEqual(F.even(r, []).f, [0.5, 0.5]);
});

test('same-direction splits merge', () => {
  const t = F.norm({ s: 'row', k: [{ c: 'time' }, { s: 'row', k: [{ c: 'map' }, { c: 'tasks' }], f: [0.5, 0.5] }], f: [0.5, 0.5] });
  assert.deepEqual(shape(t), { row: ['time', 'map', 'tasks'] });
  assert.deepEqual(t.f, [0.5, 0.25, 0.25]);
});

test('moving Time moves it (never two of them)', () => {
  const t = F.move(F.add(T, 'insights'), 'time', 'insights', 'right');
  assert.deepEqual(shape(t), { row: ['insights', 'time'] });
  assert.equal(F.list(t).filter((x) => x === 'time').length, 1);
});

test('Up next goes right of Time, the Focus ring left of it', () => {
  assert.deepEqual(shape(F.add(F.add(T, 'upnext'), 'ring')), { row: ['ring', 'time', 'upnext'] });
});

test('prune: hidden containers leave, one-child splits give way, paths map back', () => {
  // row[ time | col[ upnext, ring ] | insights ]  with ring hidden
  const t = { s: 'row', k: [{ c: 'time' }, { s: 'col', k: [{ c: 'upnext' }, { c: 'ring' }], f: [0.5, 0.5] }, { c: 'insights' }], f: [0.5, 0.3, 0.2] };
  const p = F.prune(t, ['ring']);
  assert.deepEqual(shape(p), { row: ['time', 'upnext', 'insights'] });
  assert.deepEqual(p.ki, [0, 1, 2]);
  assert.deepEqual(p.p, []);
  // insights hidden too: time and upnext share the row in their saved ratio
  const q = F.prune(t, ['ring', 'insights']);
  assert.deepEqual(shape(q), { row: ['time', 'upnext'] });
  assert.deepEqual(q.f.map((x) => +x.toFixed(3)), [0.625, 0.375]);
  // a gutter dragged between time and insights (upnext hidden) resizes that pair only
  const r = F.prune(t, ['upnext', 'ring']);
  assert.deepEqual(r.ki, [0, 2]);
  const z = F.resize(t, r.p, r.ki[0], 0.5, r.ki[1]);
  assert.deepEqual(z.f.map((x) => +x.toFixed(2)), [0.35, 0.3, 0.35]);
  // Time stays, everything else gone: just Time
  assert.deepEqual(F.prune(t, ['upnext', 'ring', 'insights', 'time']), { c: 'time' });
  // nothing hidden: same shape, paths equal the view's
  const n = F.prune(t, []);
  assert.deepEqual(n.k[1].p, [1]);
  assert.deepEqual(n.k[1].ki, [0, 1]);
});
