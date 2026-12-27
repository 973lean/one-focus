const test = require('node:test');
const assert = require('node:assert');
const Saved = require('../src/saved');

test('make: items sorted by time, untimed last, details kept, empty ones dropped', () => {
  const s = Saved.make([], 'Monday', [
    { title: 'Loose', mins: 30 },
    { title: 'Late', at: '14:00', mins: 62, pinned: true, type: 'ty1' },
    { title: ' ', at: '08:00' },
    { title: 'Early', at: '09:15', mins: 45, notes: 'n', steps: [{ title: 'a', mins: 5 }, { title: '' }] },
  ]);
  assert.deepEqual(s.items.map((x) => [x.title, x.at, x.mins]), [['Early', '09:15', 45], ['Late', '14:00', 60], ['Loose', null, 30]]);
  assert.deepEqual(s.items[0].steps, [{ title: 'a', mins: 5 }]);
  assert.equal(s.items[1].pinned, true);
  assert.equal(new Set(s.items.map((x) => x.id)).size, 3);
});

test('names never repeat', () => {
  assert.equal(Saved.make([{ name: 'Monday' }, { name: 'Monday 2' }], 'Monday', []).name, 'Monday 3');
});

test('runsOn: its weekdays, once per day, not a day it was taken off', () => {
  const s = Saved.clean([{ id: 'x', name: 'A', items: [], days: [1, 1, 9], laid: { '2026-12-28': 'repeat', '2027-01-04': 'off', nope: 'date' } }])[0];
  assert.deepEqual(s.days, [1]);
  assert.deepEqual(Object.keys(s.laid), ['2026-12-28', '2027-01-04']);
  assert.equal(Saved.runsOn(s, '2026-12-28'), false); // laid
  assert.equal(Saved.runsOn(s, '2027-01-04'), false); // off
  assert.equal(Saved.runsOn(s, '2027-01-11'), true);
  assert.equal(Saved.runsOn(s, '2027-01-12'), false); // Tuesday
});

test('missing: same name and time is there already, each counted once', () => {
  const items = [{ title: 'Gym', at: '08:00' }, { title: 'Ad', at: '09:00' }, { title: 'Ad', at: '09:00' }, { title: 'Mail', at: null }];
  const left = Saved.missing(items, [{ title: 'Gym', at: '10:00' }, { title: 'Ad', at: '09:00' }, { title: 'Mail', at: null }]);
  assert.deepEqual(left.map((x) => x.title), ['Gym', 'Ad']);
});

test('prune and bad data', () => {
  const s = Saved.clean([{ id: 'x', laid: { '2026-01-01': 'date', '2026-12-28': 'date' } }, null, {}])[0];
  Saved.prune(s, '2026-12-01');
  assert.deepEqual(s.laid, { '2026-12-28': 'date' });
  assert.deepEqual(Saved.clean(undefined), []);
});
