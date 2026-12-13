const test = require('node:test');
const assert = require('node:assert');
const Snd = require('../src/sounds');

test('defaults on at mid volume; bad values fall back', () => {
  assert.deepEqual(Snd.clean(), { on: true, volume: 'mid', start: 'lift', done: 'glass', block: 'chime', over: 'pulse', break: 'bell', quality: 'drop' });
  assert.deepEqual(Snd.clean({ on: false, volume: 'loud', block: 'off', over: 'kazoo', quality: 'lift' }), { on: false, volume: 'mid', start: 'lift', done: 'glass', block: 'off', over: 'pulse', break: 'bell', quality: 'lift' });
});

test('a reminder sounds only when sounds are on and its cue is not off', () => {
  assert.deepEqual(Snd.forKind({}, 'break'), { name: 'bell', volume: Snd.VOLUME.mid });
  assert.equal(Snd.forKind({ block: 'off' }, 'block'), null);
  assert.equal(Snd.forKind({ on: false }, 'quality'), null);
  assert.equal(Snd.forKind({}, 'nope'), null);
});
