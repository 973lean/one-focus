const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Holds = require('../src/holds');

const open = { id: 'a', title: 'A', status: 'needsAction', due: '2026-12-24T00:00:00.000Z' };
const clock = (t) => t.mock.timers.enable({ apis: ['Date'], now: 1000 });

test('a finished task stays finished through a sync that began before Google confirmed', (t) => {
  clock(t);
  const h = new Holds();
  const c = h.set('a', { status: 'completed' }, { completed: 'here' });
  assert.deepEqual([h.apply(open, 900).status, h.apply(open, 900).completed], ['completed', 'here']);
  c.sent();
  assert.equal(h.apply(open, 900).status, 'completed'); // in flight since before
  assert.equal(h.apply(open, 2000).status, 'completed'); // Google's list still behind
  const g = { ...open, status: 'completed', completed: 'google' };
  assert.equal(h.apply(g, 3000), g); // Google shows it: its own time, let go
  assert.equal(h.edits.size, 0);
  assert.equal(h.apply(open, 4000).status, 'needsAction'); // reopened in Google later
});
test('after 10 seconds Google is believed; refused changes go at once', (t) => {
  clock(t);
  const h = new Holds();
  h.set('a', { title: 'B' }).sent();
  assert.equal(h.apply(open, 5000).title, 'B');
  assert.equal(h.apply(open, 12000).title, 'A');
  h.set('a', { title: 'C' }).failed();
  assert.equal(h.apply(open, 100).title, 'A');
});
test('a newer change is not released by the older one being confirmed; other fields are their own', (t) => {
  clock(t);
  const h = new Holds();
  const one = h.set('a', { title: 'B', due: null });
  const two = h.set('a', { title: 'C' });
  one.sent();
  assert.equal(h.apply({ ...open, title: 'B', due: undefined }, 2000).title, 'C');
  one.failed(); // no longer its field
  assert.equal(h.apply(open, 2000).title, 'C');
  h.rename('a', 'real');
  two.sent();
  assert.equal(h.apply({ ...open, id: 'real' }, 2000).title, 'C');
});

// The rule itself: nothing in the main process writes to Google around the queue
// and the holds. The few that may (they show nothing until Google answers) are named.
test('main.js: every Google write goes through toGoogle', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const direct = src.split('\n').filter((l) => /\bclient\.(patch|move|moveToList|insert|remove|clearDue)\(/.test(l));
  const allowed = [/const created = await client\.insert/, /t = await client\.insert\(list, \{ title, \.\.\.\(details/];
  assert.deepEqual(direct.filter((l) => !allowed.some((a) => a.test(l))).map((l) => l.trim()), [], 'use editTask / holds + toGoogle (CLAUDE.md → Google sync)');
});
