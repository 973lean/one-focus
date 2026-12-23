const test = require('node:test');
const assert = require('node:assert');
const Tracker = require('../src/tracker');

const fresh = () => ({ current: null, open: null, sessions: [], completions: [], heartbeat: null });
const ago = (ms) => new Date(Date.now() - ms).toISOString();

test('switching tasks closes the previous session', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  t.setCurrent({ key: 'g:1', title: 'A', googleId: '1' });
  s.open.start = ago(60e3);
  t.setCurrent({ key: 'g:2', title: 'B', googleId: '2' });
  assert.equal(s.sessions.length, 1);
  assert.equal(s.sessions[0].key, 'g:1');
  assert.equal(s.open.key, 'g:2');
});

test('same task does not restart; title updates', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  t.setCurrent({ key: 'g:1', title: 'A', googleId: '1' });
  const start = s.open.start;
  assert.equal(t.setCurrent({ key: 'g:1', title: 'A2', googleId: '1' }), false);
  assert.equal(s.open.start, start);
  assert.equal(s.current.title, 'A2');
});

test('pauses stack; resume only when all reasons clear', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  t.setCurrent({ key: 'm:x', title: 'x', googleId: null });
  s.open.start = ago(120e3);
  t.pause('lock');
  t.pause('idle');
  assert.equal(s.open, null);
  assert.equal(s.sessions.length, 1);
  t.resume('lock');
  assert.equal(s.open, null);
  t.resume('idle');
  assert.ok(s.open);
});

test('no task running logs idle time', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  t.recover();
  assert.equal(s.open.key, 'idle');
  s.open.start = ago(300e3);
  t.setCurrent({ key: 'g:1', title: 'A', googleId: '1' });
  assert.equal(s.sessions[0].key, 'idle');
  s.open.start = ago(60e3);
  t.setCurrent(null);
  assert.equal(s.sessions[1].key, 'g:1');
  assert.equal(s.open.key, 'idle');
  t.pause('lock');
  assert.equal(s.open, null);
});

test('away mid-task: task ends when input stopped, the rest is idle', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  t.setCurrent({ key: 'g:1', title: 'A', googleId: '1' });
  s.open.start = ago(30 * 60e3);
  const stopped = ago(12 * 60e3);
  t.setAway(true, stopped);
  assert.equal(s.sessions.at(-1).key, 'g:1');
  assert.equal(s.sessions.at(-1).end, stopped);
  assert.equal(s.open.key, 'idle');
  assert.equal(s.open.start, stopped);
  t.setAway(false);
  assert.equal(s.sessions.at(-1).key, 'idle');
  assert.equal(s.open.key, 'g:1');
  assert.equal(s.current.key, 'g:1');
});

test('very short sessions are dropped', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  t.setCurrent({ key: 'm:a', title: 'a', googleId: null });
  t.setCurrent({ key: 'm:b', title: 'b', googleId: null });
  t.setCurrent(null);
  assert.equal(s.sessions.length, 0);
});

test('recover closes a crashed session at the last heartbeat', () => {
  const s = fresh();
  s.current = { key: 'm:a', title: 'a', googleId: null, since: ago(3600e3) };
  s.open = { key: 'm:a', title: 'a', googleId: null, start: ago(3600e3) };
  s.heartbeat = ago(1800e3);
  new Tracker(s, () => {}).recover();
  assert.equal(s.sessions.length, 1);
  assert.equal(s.sessions[0].end, s.heartbeat);
  assert.ok(s.open && s.open.start > s.heartbeat);
});

test('completions dedupe and trackedSince sums current task', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  const task = { key: 'g:1', title: 'A', googleId: '1' };
  t.recordCompletion(task, '2026-10-17T10:00:00.000Z');
  t.recordCompletion(task, '2026-10-17T10:00:00.000Z');
  assert.equal(s.completions.length, 1);
  t.removeCompletion('g:1');
  assert.equal(s.completions.length, 0);

  t.setCurrent(task);
  s.current.since = ago(600e3);
  s.sessions.push({ ...task, start: ago(500e3), end: ago(200e3) });
  s.sessions.push({ ...task, start: ago(900e3), end: ago(700e3) }); // before since: ignored
  assert.equal(Math.round(t.trackedSince(s.current) / 1000), 300);
});

test('log corrections: edit, split into a hold, delete', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  const a = { key: 'g:1', title: 'A', googleId: '1', start: '2026-10-20T09:00:00.000Z', end: '2026-10-20T11:00:00.000Z' };
  s.sessions.push({ ...a });
  assert.equal(t.editSession(a, { start: a.start, end: '2026-10-20T10:30:00.000Z' }), true);
  assert.equal(s.sessions[0].end, '2026-10-20T10:30:00.000Z');
  assert.equal(t.editSession(a, { start: a.end, end: a.start }), false); // end before start
  assert.equal(t.splitSession(a, '2026-10-20T10:00:00.000Z', 'Meeting'), true);
  assert.equal(s.sessions.length, 2);
  assert.deepEqual([s.sessions[0].end, s.sessions[1].key, s.sessions[1].end], ['2026-10-20T10:00:00.000Z', 'hold:Meeting', '2026-10-20T10:30:00.000Z']);
  assert.equal(t.splitSession(a, '2026-10-20T12:00:00.000Z', 'Call'), false); // outside the session
  assert.equal(t.deleteSession(s.sessions[1]), true);
  assert.equal(s.sessions.length, 1);
});

test('convert an idle stretch into task time', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  const idle = { key: 'idle', title: 'Idle', googleId: null, start: '2026-11-04T09:00:00.000Z', end: '2026-11-04T09:25:00.000Z' };
  s.sessions.push({ ...idle });
  assert.equal(t.convertSession(idle, { key: 'g:7', title: 'Write brief', googleId: '7' }), true);
  assert.deepEqual([s.sessions[0].key, s.sessions[0].title, s.sessions[0].googleId], ['g:7', 'Write brief', '7']);
  assert.equal(t.convertSession(idle, { key: 'g:8', title: 'x' }), false); // no longer idle with that key
});

test('before the workday starts, idle is not logged but tasks are', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  t.setIdleOff(true);
  t.recover();
  assert.equal(s.open, null); // no idle before work starts
  t.setCurrent({ key: 'g:1', title: 'Early start', googleId: '1' });
  assert.equal(s.open.key, 'g:1'); // a task still counts
  s.open.start = ago(60e3);
  t.setCurrent(null);
  assert.equal(s.open, null);
  t.setIdleOff(false); // workday begins
  assert.equal(s.open.key, 'idle');
});

test('fix the log: add forgotten time, move the running start, stop at a past time', () => {
  const s = fresh();
  const t = new Tracker(s, () => {});
  const task = { key: 'g:9', title: 'Concept board', googleId: '9' };
  // forgotten earlier stretch
  assert.equal(t.addSession(task, ago(5 * 3600e3), ago(4 * 3600e3)), true);
  assert.equal(t.addSession(task, ago(60e3), ago(120e3)), false); // end before start
  assert.equal(s.sessions.length, 1);
  // running task really started 40 minutes ago
  t.setCurrent(task);
  assert.equal(t.editOpenStart(ago(40 * 60e3)), true);
  assert.equal(s.current.since, s.open.start);
  // forgot to stop it 10 minutes ago: the 30 minutes are kept, then idle
  const at = ago(10 * 60e3);
  assert.equal(t.stopAt(at), true);
  assert.equal(s.current, null);
  const last = s.sessions[s.sessions.length - 1];
  assert.deepEqual([last.key, last.end], ['g:9', at]);
  assert.deepEqual([s.open.key, s.open.start], ['idle', at]);
  assert.equal(t.stopAt(ago(5 * 60e3)), false); // idle isn't a task to stop
});

test('claimRange: takes idle and unlogged time, trims idle at the edges, leaves other work alone', () => {
  const T = (hm) => `2026-12-24T${hm}:00.000Z`;
  const s = { sessions: [
    { key: 'idle', title: 'Idle', start: T('08:30'), end: T('09:20') },
    { key: 'g:b', title: 'B', start: T('09:20'), end: T('09:30') },
    { key: 'idle', title: 'Idle', start: T('09:40'), end: T('10:10') },
  ], completions: [] };
  const added = new Tracker(s, () => {}).claimRange({ key: 'g:a', title: 'A', googleId: 'a' }, T('09:00'), T('10:00'));
  assert.deepEqual(added, [T('09:00'), T('09:30')]);
  assert.deepEqual(s.sessions.map((x) => [x.key, x.start.slice(11, 16), x.end.slice(11, 16)]), [
    ['idle', '08:30', '09:00'], ['g:a', '09:00', '09:20'], ['g:b', '09:20', '09:30'], ['g:a', '09:30', '10:00'], ['idle', '10:00', '10:10'],
  ]);
});
