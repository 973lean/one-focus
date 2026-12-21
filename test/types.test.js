const test = require('node:test');
const assert = require('node:assert');
const Types = require('../src/types');
const Plan = require('../src/plan');

test('lengthIn reads a length from the title', () => {
  assert.equal(Types.lengthIn('Write ad 1h'), 60);
  assert.equal(Types.lengthIn('Call Sam 45m'), 45);
  assert.equal(Types.lengthIn('Edit 1.5 hours'), 90);
  assert.equal(Types.lengthIn('Write ad'), null);
  assert.equal(Types.lengthIn('Review v2'), null);
});

test('match by keywords; learn adds a title\'s words', () => {
  let types = Types.normalize([{ id: 'w', name: 'Write ad', mins: 60 }, { id: 'c', name: 'Call', mins: 30, keywords: ['phone'] }]);
  assert.equal(Types.match(types, 'Write the new ad for Vault').id, 'w');
  assert.equal(Types.match(types, 'Phone the bank').id, 'c');
  assert.equal(Types.match(types, 'Gym'), null);
  types = Types.learn(types, 'w', 'Script hooks for Vault');
  assert.equal(Types.match(types, 'Vault script v3').id, 'w');
});

test('normalize drops empty and duplicate names, clamps lengths', () => {
  const t = Types.normalize([{ name: ' Deep work ', mins: 999 }, { name: 'deep work' }, { name: '' }, null]);
  assert.equal(t.length, 1);
  assert.equal(t[0].name, 'Deep work');
  assert.equal(t[0].mins, 720);
});

test('placeInOrder: in order, whole, inside work hours, around busy time', () => {
  const work = [[540, 720], [780, 1050]];
  const r = Plan.placeInOrder([{ id: 'a', len: 60 }, { id: 'b', len: 90 }, { id: 'c', len: 30 }, { id: 'big', len: 400 }], work, [[600, 630]], 560);
  assert.deepEqual(r.placed, [{ id: 'a', a: 630 }, { id: 'b', a: 780 }, { id: 'c', a: 870 }]);
  assert.deepEqual(r.left, ['big']);
});
