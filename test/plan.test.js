const test = require('node:test');
const assert = require('node:assert');
const Plan = require('../src/plan');
const { orderTasks, nextDate, repeatsOn, structureOn } = Plan;

test('timed tasks first, earliest first; untimed keep list order', () => {
  const open = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const meta = {
    'g:a': { plan: { start: '2026-11-11T17:00:00.000Z', mins: 30 } },
    'g:c': { plan: { start: '2026-11-11T09:05:00.000Z', mins: 30 } },
    'g:d': { goal: '2026-11-11T12:00:00.000Z' },
  };
  assert.deepEqual(orderTasks(open, meta).map((t) => t.id), ['c', 'd', 'a', 'b']);
});

test('nextDate: daily, weekdays skip the weekend, weekly', () => {
  assert.equal(nextDate('2026-11-11', 'daily'), '2026-11-12');
  assert.equal(nextDate('2026-11-13', 'weekdays'), '2026-11-16'); // Fri -> Mon
  assert.equal(nextDate('2026-11-11', 'weekly'), '2026-11-18');
});

test('repeatsOn for previews', () => {
  assert.equal(repeatsOn('2026-11-11', 'daily', '2026-11-12'), true);
  assert.equal(repeatsOn('2026-11-11', 'weekdays', '2026-11-14'), false); // Sat
  assert.equal(repeatsOn('2026-11-11', 'weekly', '2026-11-18'), true);
  assert.equal(repeatsOn('2026-11-11', 'weekly', '2026-11-17'), false);
  assert.equal(repeatsOn('2026-11-11', 'daily', '2026-11-11'), false);
});

const { describe: label } = require('../src/plan');

test('custom repeats: every 2 days, every 2 weeks on Mon+Thu, monthly', () => {
  assert.equal(nextDate('2026-11-11', { every: 2, unit: 'day' }), '2026-11-13');
  const r = { every: 2, unit: 'week', days: [1, 4] }; // Mon, Thu
  assert.equal(nextDate('2026-11-11', r), '2026-11-12'); // Wed -> Thu same week
  assert.equal(nextDate('2026-11-12', r), '2026-11-23'); // Thu -> Mon two weeks on
  assert.equal(nextDate('2026-01-31', { every: 1, unit: 'month' }), '2026-02-28'); // clamps
  assert.equal(repeatsOn('2026-11-11', r, '2026-11-16'), false);
  assert.equal(repeatsOn('2026-11-11', r, '2026-11-23'), true);
  assert.equal(label(r), 'Every 2 weeks · Mon, Thu');
  assert.equal(label({ every: 1, unit: 'month' }), 'Monthly');
});

test('day structure: types per weekday, dates override, old weekends flag still works', () => {
  const base = { start: '09:00', end: '17:00', work: [], breaks: [] };
  const sat = new Date(2026, 11, 5); // Saturday
  const mon = new Date(2026, 11, 7);
  assert.equal(structureOn({ ...base, weekends: false }, sat).off, true);
  assert.equal(structureOn({ ...base, weekends: true }, sat).start, '09:00');
  const ds = { ...base, types: [{ id: 'wk', name: 'Weekend', start: '10:00', end: '14:00', work: [], breaks: [] }], week: ['off', 'base', 'base', 'base', 'base', 'base', 'wk'], dates: { '2026-12-07': 'off' } };
  assert.equal(structureOn(ds, sat).name, 'Weekend');
  assert.equal(structureOn(ds, sat).start, '10:00');
  assert.equal(structureOn(ds, mon).off, true); // a date set off
  assert.equal(structureOn(ds, new Date(2026, 11, 8)).name, 'Workday');
  assert.equal(structureOn(ds, new Date(2026, 11, 6)).off, true); // Sunday
  // Fixed commitments come through per type; none means an empty list.
  const fx = { ...ds, fixed: [['16:00', '16:30', 'Review']] };
  assert.deepEqual(structureOn(fx, new Date(2026, 11, 8)).fixed, [['16:00', '16:30', 'Review']]);
  assert.deepEqual(structureOn(fx, sat).fixed, []);
});

test('logPlans keeps today, drops moved tasks, freezes past days, trims old', () => {
  const at = (d, h) => new Date(2026, 11, d, h).toISOString();
  const old = { '2026-12-08': { 'g:x': { title: 'X', start: at(8, 9), mins: 30 } }, '2026-09-01': { 'g:y': { title: 'Y', start: '', mins: 15 } } };
  const meta = { 'g:a': { plan: { start: at(9, 10), mins: 60 } }, 'g:b': { plan: { start: at(10, 9), mins: 30 } }, 'g:x': { plan: { start: at(11, 9), mins: 30 } } };
  let log = Plan.logPlans(old, [{ id: 'a', title: ' A ' }, { id: 'b', title: 'B' }, { id: 'x', title: 'X' }], meta, '2026-12-09');
  assert.deepEqual(Object.keys(log).sort(), ['2026-12-08', '2026-12-09']);
  assert.deepEqual(log['2026-12-09'], { 'g:a': { title: 'A', start: at(9, 10), mins: 60 } });
  assert.ok(log['2026-12-08']['g:x']); // past day frozen though x moved
  // a finished task that's no longer listed stays; one moved away drops out
  meta['g:a'].plan.start = at(10, 10);
  log = Plan.logPlans({ ...log, '2026-12-09': { ...log['2026-12-09'], 'g:gone': { title: 'G', start: at(9, 8), mins: 15 } } }, [{ id: 'a', title: 'A' }], meta, '2026-12-09');
  assert.deepEqual(Object.keys(log['2026-12-09']), ['g:gone']);
});

test('sortByDate: dated first by day, then planned time; undated keep order at the end', () => {
  const open = [{ id: 'a' }, { id: 'b', due: '2026-12-10' }, { id: 'c', due: '2026-12-09' }, { id: 'd' }, { id: 'e', due: '2026-12-10' }, { id: 'f', due: '2026-12-10' }];
  const meta = { 'g:f': { plan: { start: '2026-12-10T09:00:00.000Z', mins: 30 } } };
  assert.deepEqual(Plan.sortByDate(open, meta).map((t) => t.id), ['c', 'f', 'b', 'e', 'a', 'd']);
});

test('movesFor: fewest moves, and applying them gives the target order', () => {
  const apply = (list, moves) => {
    const l = list.slice();
    for (const { id, previous } of moves) {
      l.splice(l.indexOf(id), 1);
      l.splice(previous ? l.indexOf(previous) + 1 : 0, 0, id);
    }
    return l;
  };
  const cases = [
    [['a', 'b', 'c'], ['a', 'b', 'c'], 0],
    [['c', 'a', 'b'], ['a', 'b', 'c'], 1],
    [['d', 'c', 'b', 'a'], ['a', 'b', 'c', 'd'], 3],
    [['b', 'e', 'a', 'd', 'c'], ['a', 'b', 'c', 'd', 'e'], 3],
  ];
  for (const [from, to, n] of cases) {
    const m = Plan.movesFor(from, to);
    assert.equal(m.length, n);
    assert.deepEqual(apply(from, m), to);
  }
});

test('activeList: picked list, schedule, a pick holds until the next scheduled time', () => {
  const { activeList } = Plan;
  const at = (h, m = 0) => new Date(2026, 11, 13, h, m).getTime();
  const valid = ['main', 'work', 'home'];
  assert.equal(activeList({}, 'main', valid, at(10)), 'main');
  assert.equal(activeList({ list: 'work' }, 'main', valid, at(10)), 'work');
  assert.equal(activeList({ list: 'gone' }, 'main', valid, at(10)), 'main');
  const sched = [{ at: '09:00', list: 'work' }, { at: '18:00', list: 'home' }];
  assert.equal(activeList({ sched }, 'main', valid, at(10)), 'work');
  assert.equal(activeList({ sched }, 'main', valid, at(19)), 'home');
  assert.equal(activeList({ sched }, 'main', valid, at(7)), 'home'); // yesterday's 18:00 still holds
  assert.equal(activeList({ sched, list: 'main', at: at(11) }, 'main', valid, at(12)), 'main'); // picked after 09:00
  assert.equal(activeList({ sched, list: 'main', at: at(11) }, 'main', valid, at(18, 30)), 'home'); // 18:00 takes over
  assert.equal(activeList({ sched: [{ at: '09:00', list: 'gone' }], list: 'home' }, 'main', valid, at(10)), 'home');
});

// One column: blocks as minutes in a day.
const B = (id, a, b, fixed) => ({ id, a, b, fixed: !!fixed });
test('addList: main by default, a picked list, Follow Now, and by time of day', () => {
  const v = ['main', 'work', 'home'];
  assert.equal(Plan.addList(null, v), 'main');
  assert.equal(Plan.addList({ list: 'work' }, v), 'work');
  assert.equal(Plan.addList({ list: 'gone' }, v), 'main');
  assert.equal(Plan.addList({ list: 'now' }, v, 'home'), 'home');
  assert.equal(Plan.addList({ list: 'now' }, v, 'gone'), 'main');
  const sched = [{ at: '09:00', list: 'work' }, { at: '17:30', list: 'home' }];
  const at = (h, m) => new Date(2026, 11, 15, h, m).getTime();
  const P2 = (t) => Plan.addList({ list: 'time', sched }, v, null, t);
  assert.equal(Plan.addList({ list: 'work', sched }, v, null, at(18, 0)), 'work'); // the schedule only counts on By time
  assert.equal(P2(at(10, 0)), 'work');
  assert.equal(P2(at(17, 29)), 'work');
  assert.equal(P2(at(17, 30)), 'home');
  assert.equal(P2(at(8, 59)), 'home'); // yesterday evening's time still holds
  assert.equal(Plan.addList({ list: 'time', sched: [{ at: '09:00', list: 'gone' }] }, v), 'main');
  assert.equal(Plan.addList({ list: 'time', sched: [] }, v), 'main');
});

test('one column: the moved block keeps its time; what it lands on moves after it, in order', () => {
  const day = [B('a', 540, 600), B('b', 600, 660), B('c', 660, 690), B('x', 600, 630)]; // x dropped at 10:00
  assert.deepEqual(Plan.oneColumn(day, 'x'), [{ id: 'b', a: 630 }, { id: 'c', a: 690 }]);
});
test('one column: a block starting before the moved one but running into it moves after it', () => {
  const day = [B('a', 540, 600), B('x', 570, 600)];
  assert.deepEqual(Plan.oneColumn(day, 'x'), [{ id: 'a', a: 600 }]);
});
test('one column: nothing in the way, nothing moves; nothing ever moves earlier', () => {
  assert.deepEqual(Plan.oneColumn([B('a', 540, 600), B('x', 600, 630), B('c', 700, 760)], 'x'), []);
});
test('one column: dropped on a fixed block (running, done, pinned), it takes the next free time; others flow round fixed ones', () => {
  const day = [B('run', 540, 600, true), B('pin', 630, 660, true), B('b', 600, 630), B('x', 550, 580)];
  // x can't sit on the running block: it goes to 10:00; b is pushed past x and past the pinned block.
  assert.deepEqual(Plan.oneColumn(day, 'x'), [{ id: 'x', a: 600 }, { id: 'b', a: 660 }]);
});
test('one column: a push that would run past the end of the day leaves that block where it was', () => {
  const day = [B('a', 1380, 1430), B('x', 1380, 1420)];
  assert.deepEqual(Plan.oneColumn(day, 'x', 1440), []);
});
test('one column: with no anchor (several placed at once), overlaps resolve in time order', () => {
  const day = [B('a', 540, 600), B('b', 570, 630), B('c', 630, 660)];
  assert.deepEqual(Plan.oneColumn(day, null), [{ id: 'b', a: 600 }, { id: 'c', a: 660 }]);
});

test('startConflicts: what was moved back past the work day, or still sits on the started one', () => {
  const P = require('../src/plan.js');
  // Started X early (now 0–60). A and B moved back; B now runs past the work day (end 300).
  const before = [{ id: 'X', a: 200, b: 260 }, { id: 'A', a: 0, b: 120 }, { id: 'B', a: 120, b: 240 }];
  const after = [{ id: 'X', a: 0, b: 60 }, { id: 'A', a: 60, b: 180 }, { id: 'B', a: 200, b: 320 }];
  assert.deepStrictEqual(P.startConflicts(before, after, 'X', 300), ['B']);
  // Everything still fits: nothing to say.
  assert.deepStrictEqual(P.startConflicts(before, after, 'X', 400), []);
  // Already past the end before the start: not this start's doing.
  assert.deepStrictEqual(P.startConflicts([{ id: 'B', a: 280, b: 330 }], [{ id: 'X', a: 0, b: 60 }, { id: 'B', a: 280, b: 330 }], 'X', 300), []);
  // A block that couldn't move (no room before midnight) still sits on the started one.
  assert.deepStrictEqual(P.startConflicts([], [{ id: 'X', a: 0, b: 60 }, { id: 'S', a: 30, b: 90 }], 'X'), ['S']);
});

test('startConflicts: a longer block that already sat on a Stays put one says nothing new', () => {
  const P = require('../src/plan.js');
  // Running R 0–60 extended to 0–90; pinned S at 50–80 already overlapped it.
  assert.deepStrictEqual(P.startConflicts([{ id: 'R', a: 0, b: 60 }, { id: 'S', a: 50, b: 80 }], [{ id: 'R', a: 0, b: 90 }, { id: 'S', a: 50, b: 80 }], 'R'), []);
  // Extended into a Stays put block it didn't touch before: a conflict.
  assert.deepStrictEqual(P.startConflicts([{ id: 'R', a: 0, b: 60 }, { id: 'S', a: 70, b: 80 }], [{ id: 'R', a: 0, b: 90 }, { id: 'S', a: 70, b: 80 }], 'R'), ['S']);
  // No placed block (a shift): only what spills past the work day.
  assert.deepStrictEqual(P.startConflicts([{ id: 'A', a: 200, b: 280 }], [{ id: 'A', a: 230, b: 310 }], null, 300), ['A']);
});

test('closeGaps: moves blocks up in order, inside work windows, around busy time', () => {
  const B = (id, a, b, fixed = false) => ({ id, a, b, fixed });
  const work = [[540, 720], [780, 1050]]; // 9–12, 13–17:30
  // Gaps close from `from`; the lunch gap is skipped; order kept.
  assert.deepEqual(
    Plan.closeGaps([B('a', 600, 660), B('b', 700, 760), B('c', 900, 960)], work, [], 560),
    [{ id: 'a', a: 560 }, { id: 'b', a: 620 }, { id: 'c', a: 780 }],
  );
  // b (150m) can't fit before 12, so it goes to 13:00 and c follows it, even though c alone would fit at 10:00.
  assert.deepEqual(
    Plan.closeGaps([B('a', 540, 600), B('b', 840, 990), B('c', 1000, 1030)], work, [], 540),
    [{ id: 'b', a: 780 }, { id: 'c', a: 930 }],
  );
  // Fixed blocks and busy time are stepped around; fixed ones never move.
  assert.deepEqual(
    Plan.closeGaps([B('p', 600, 630, true), B('a', 700, 760)], work, [[540, 570]], 540),
    [{ id: 'a', a: 630 }],
  );
  // Nothing moves later; a block with no earlier room stays and the next waits behind it.
  assert.deepEqual(Plan.closeGaps([B('a', 560, 620), B('b', 620, 680)], work, [], 600), []);
  assert.deepEqual(Plan.closeGaps([B('long', 900, 1140), B('c', 1150, 1180)], work, [], 540), [{ id: 'long', a: 780 }, { id: 'c', a: 1020 }]);
  // Too long for any window: stays.
  assert.deepEqual(Plan.closeGaps([B('x', 800, 1100)], [[540, 720], [780, 1000]], [], 540), []);
  // No structure: one window for the whole day.
  assert.deepEqual(Plan.closeGaps([B('a', 900, 960)], [[0, 1440]], [], 610), [{ id: 'a', a: 610 }]);
  // A block that started before `from` stays, and the next goes after it.
  assert.deepEqual(Plan.closeGaps([B('late', 590, 650), B('n', 700, 730)], work, [], 600), [{ id: 'n', a: 650 }]);
});

test('fitWork: keeps blocks inside work hours; pushes, then shrinks, then takes off', () => {
  const B = (id, a, b, fixed = false) => ({ id, a, b, fixed });
  const work = [[540, 720], [780, 1050]]; // 9–12, 13–17:30
  // Already fine: nothing changes.
  assert.deepEqual(Plan.fitWork([B('a', 600, 660), B('b', 800, 860)], work), { moved: [], off: [] });
  // Running over (fixed until 10:30) pushes the next; the gap after it absorbs the push.
  assert.deepEqual(
    Plan.fitWork([B('run', 540, 630, true), B('a', 600, 660), B('b', 720 + 120, 900)], work),
    { moved: [{ id: 'a', a: 630, len: 60 }], off: [] },
  );
  // Across lunch: moves whole to after it, and what follows moves on in order.
  assert.deepEqual(
    Plan.fitWork([B('a', 690, 750), B('b', 750, 810)], work),
    { moved: [{ id: 'a', a: 780, len: 60 }, { id: 'b', a: 840, len: 60 }], off: [] },
  );
  // Before work: moves into it. After work: shrinks into what's left, or comes off under 30m.
  assert.deepEqual(Plan.fitWork([B('early', 480, 510)], work), { moved: [{ id: 'early', a: 540, len: 30 }], off: [] });
  assert.deepEqual(
    Plan.fitWork([B('a', 960, 1020), B('b', 1020, 1080), B('c', 1080, 1110)], work),
    { moved: [{ id: 'b', a: 1020, len: 30 }], off: ['c'] },
  );
  // Stays put has priority: the others shrink or go around it, it never moves.
  assert.deepEqual(
    Plan.fitWork([B('a', 960, 1020), B('pin', 1000, 1050, true)], work),
    { moved: [{ id: 'a', a: 960, len: 40 }], off: [] },
  );
  assert.deepEqual(
    Plan.fitWork([B('a', 990, 1050), B('pin', 1010, 1050, true)], work),
    { moved: [], off: ['a'] },
  );
  assert.deepEqual(
    Plan.fitWork([B('a', 900, 960), B('pin', 990, 1050, true)], work),
    { moved: [], off: [] },
  );
  // Breaks and fixed times are busy; blocks that already ended are left alone.
  assert.deepEqual(Plan.fitWork([B('a', 600, 660)], work, [[600, 630]]), { moved: [{ id: 'a', a: 630, len: 60 }], off: [] });
  assert.deepEqual(Plan.fitWork([B('old', 450, 480)], work, [], 600), { moved: [], off: [] });
});

test('oneColumn: a group moved together anchors as one', () => {
  const B = (id, a, b, fixed = false) => ({ id, a, b, fixed });
  // x and y were dropped together onto a and b: both keep their times, a and b move after them in order.
  assert.deepEqual(
    Plan.oneColumn([B('a', 600, 660), B('b', 660, 720), B('x', 600, 630), B('y', 630, 660)], ['x', 'y']),
    [{ id: 'a', a: 660 }, { id: 'b', a: 720 }],
  );
  assert.deepEqual(Plan.startConflicts([], [B('x', 600, 630), B('y', 630, 660), B('p', 640, 700)], ['x', 'y']), ['p']);
});

// ---------- the running task holds the now line ----------
const { anchorRunning } = require('../src/plan');
const M = 60e3;
test('anchorRunning: ahead of now moves to now; run over stretches to now', () => {
  const now = 600 * M;
  assert.deepEqual(anchorRunning({ a: 660 * M, b: 690 * M }, now), { a: 600 * M, b: 630 * M });
  assert.deepEqual(anchorRunning({ a: 540 * M, b: 570 * M }, now + 2 * M), { a: 540 * M, b: 605 * M });
  assert.deepEqual(anchorRunning({ a: 580 * M, b: 620 * M }, now), { a: 580 * M, b: 620 * M }); // holds now: unchanged
});
test('anchorRunning: came back to it later -> it moves to when this stretch began', () => {
  const now = 800 * M;
  const others = [{ a: 600 * M, b: 700 * M }];
  assert.deepEqual(anchorRunning({ a: 540 * M, b: 570 * M }, now, others, 780 * M), { a: 780 * M, b: 810 * M });
});
test('anchorRunning: a Stays put block after it shortens the running one', () => {
  const now = 600 * M;
  const pin = [{ a: 620 * M, b: 650 * M, pinned: true }];
  assert.deepEqual(anchorRunning({ a: 590 * M, b: 650 * M }, now, pin), { a: 590 * M, b: 620 * M });
  // started early onto the pin: moved to now, then cut where the pin starts
  assert.deepEqual(anchorRunning({ a: 700 * M, b: 760 * M }, now, pin), { a: 600 * M, b: 620 * M });
  // a plain (not pinned) block after it doesn't shorten it
  assert.deepEqual(anchorRunning({ a: 590 * M, b: 650 * M }, now, [{ a: 620 * M, b: 650 * M }]), { a: 590 * M, b: 650 * M });
});

// ---------- reorder: drop a block on another, only the order changes ----------
const { reorder } = require('../src/plan');
test('reorder: a short task dropped under the next one swaps places, lengths kept', () => {
  // A 9:00-9:30, B 9:30-10:30 -> drop A after B: B 9:00-10:00, A 10:00-10:30
  const blocks = [{ id: 'A', a: 540, b: 570 }, { id: 'B', a: 570, b: 630 }];
  assert.deepEqual(reorder(blocks, 'A', 'B', true), [{ id: 'B', a: 540 }, { id: 'A', a: 600 }]);
  // and back
  assert.deepEqual(reorder([{ id: 'B', a: 540, b: 600 }, { id: 'A', a: 600, b: 630 }], 'A', 'B', false), [{ id: 'A', a: 540 }, { id: 'B', a: 570 }]);
});
test('reorder: only the run between moves; gaps stay where they were; later blocks untouched', () => {
  // A 9-10, gap 10-10:30, B 10:30-11, C 11-12, D 13-14 ; move A after C
  const blocks = [{ id: 'A', a: 540, b: 600 }, { id: 'B', a: 630, b: 660 }, { id: 'C', a: 660, b: 720 }, { id: 'D', a: 780, b: 840 }];
  // new order B, C, A in the slots starting 9:00 with the 30m gap kept after the first: B 9-9:30, gap, C 10-11, A 11-12
  assert.deepEqual(reorder(blocks, 'A', 'C', true), [{ id: 'B', a: 540 }, { id: 'C', a: 600 }, { id: 'A', a: 660 }]);
});
test('reorder: a fixed block in the way -> null; same place -> nothing', () => {
  const blocks = [{ id: 'A', a: 540, b: 570 }, { id: 'P', a: 570, b: 600, fixed: true }, { id: 'B', a: 600, b: 630 }];
  assert.equal(reorder(blocks, 'A', 'B', true), null);
  assert.deepEqual(reorder(blocks, 'A', 'P', false), []);
});

// ---------- old structure breaks become gaps between work blocks ----------
const { foldBreaks } = require('../src/plan');
test('foldBreaks: cut out of work blocks (tint kept) or bare hours; breaks already in a gap change nothing', () => {
  const work = [['09:00', '12:00'], ['13:00', '17:30', 'sage']];
  assert.deepEqual(foldBreaks({ work, breaks: [['12:00', '13:00']] }), work);
  assert.deepEqual(foldBreaks({ work, breaks: [['15:00', '15:15']] }), [work[0], ['13:00', '15:00', 'sage'], ['15:15', '17:30', 'sage']]);
  assert.deepEqual(foldBreaks({ start: '09:00', end: '17:00', work: [], breaks: [['12:00', '13:00']] }), [['09:00', '12:00'], ['13:00', '17:00']]);
  assert.deepEqual(foldBreaks({ start: '09:00', end: '17:00', work: [] }), []);
});

// ---------- nextUp: Now's next task, today's map in order ----------
const { nextUp } = require('../src/plan');
test('nextUp: today\'s map by time whatever the list order, then today\'s untimed; nothing overdue, later or undated', () => {
  const T = '2026-12-22';
  const next = (open, inNow) => nextUp(open, T, (t) => t.d, (t) => t.at ?? null, inNow);
  const [late, early, any, old, tom, none] = [{ d: T, at: 900, l: 'A' }, { d: T, at: 600, l: 'B' }, { d: T, l: 'A' }, { d: '2026-12-20' }, { d: '2026-12-23' }, {}];
  assert.equal(next([none, old, any, late, early, tom]), early);
  assert.equal(next([any, late, early], (t) => t.l === 'A'), early); // the map leads, from any list
  assert.equal(next([none, late, any]), late);
  assert.equal(next([none, old, tom, any]), any);
  assert.equal(next([any], (t) => t.l === 'B'), null); // untimed: only Now's lists
  assert.equal(next([none, old, tom]), null);
  assert.equal(next([]), null);
});

// ---------- overdue: when it's archived, where a repeating one goes ----------
test('archiveAt: hours after the due day ends, or after auto archive began; off and not overdue are null', () => {
  const T = '2026-12-23';
  const end = new Date(2026, 11, 21).getTime(); // the 20th is over
  assert.equal(Plan.archiveAt('2026-12-20', 72, 0, T), end + 72 * 3600e3);
  assert.equal(Plan.archiveAt('2026-11-01', 72, end, T), end + 72 * 3600e3);
  assert.equal(Plan.archiveAt('2026-12-20', 0, 0, T), null);
  assert.equal(Plan.archiveAt(T, 72, 0, T), null);
  assert.equal(Plan.archiveAt(null, 72, 0, T), null);
});
test('skipTo: the first repeat date from today on', () => {
  assert.equal(Plan.skipTo('2026-12-18', 'daily', '2026-12-23'), '2026-12-23');
  assert.equal(Plan.skipTo('2026-12-14', 'weekly', '2026-12-23'), '2026-12-28');
  assert.equal(Plan.skipTo('2026-12-18', null, '2026-12-23'), null);
});

test('holdMoved: a task moved mid-sync stays in its new list, once, until Google shows it there', () => {
  const local = (id) => (id === 'x' ? { id: 'x', title: 'X', list: 'B' } : undefined);
  const held = new Map([['x', { list: 'B', at: Infinity }]]);
  const other = { id: 'o', list: 'A' };
  const lists = (r) => r.filter((t) => t.id === 'x').map((t) => t.list);
  assert.deepEqual(lists(Plan.holdMoved([other], held, local, 100)), ['B']); // in neither
  assert.deepEqual(lists(Plan.holdMoved([other, { id: 'x', list: 'A' }], held, local, 100)), ['B']); // still in the old one
  assert.deepEqual(lists(Plan.holdMoved([{ id: 'x', list: 'A' }, { id: 'x', list: 'B' }], held, local, 100)), ['B']); // in both
  assert.ok(held.has('x'));
  held.get('x').at = 200;
  Plan.holdMoved([{ id: 'x', list: 'B' }], held, local, 150); // read before Google confirmed
  assert.ok(held.has('x'));
  Plan.holdMoved([{ id: 'x', list: 'B' }], held, local, 300);
  assert.ok(!held.has('x'));
  held.set('x', { list: 'B', at: 200 });
  assert.deepEqual(lists(Plan.holdMoved([other], held, local, 20000)), []); // gone from Google for real
  held.set('y', { list: 'B', at: Infinity });
  assert.equal(Plan.holdMoved([other], held, local, 100).length, 1); // finished here
});

test('gapAt: the free stretch around a minute, inside work hours, clear of blocks, breaks and the past', () => {
  const blocks = [[540, 600], [620, 700]];
  assert.deepEqual(Plan.gapAt(610, blocks), { a: 600, b: 620 });
  assert.equal(Plan.gapAt(650, blocks), null); // on a block
  assert.deepEqual(Plan.gapAt(710, blocks, [[540, 720], [780, 1020]]), { a: 700, b: 720 }); // up to the end of a work block
  assert.equal(Plan.gapAt(750, blocks, [[540, 720], [780, 1020]]), null); // between work blocks
  assert.deepEqual(Plan.gapAt(800, blocks, [[780, 1020]], [[815, 830]]), { a: 780, b: 815 });
  assert.deepEqual(Plan.gapAt(612, blocks, null, [], 605), { a: 605, b: 620 });
  assert.equal(Plan.gapAt(602, blocks, null, [], 605), null); // already gone
});

test('patternAfter: only a first plan or "This and following" sets what future copies follow', () => {
  const nine = { at: '09:00', mins: 60, day: '2026-12-21' };
  const ten = { at: '10:00', mins: 60, day: '2026-12-22' };
  assert.deepEqual(Plan.patternAfter(null, null, nine), nine); // first plan
  assert.equal(Plan.patternAfter(nine, nine, ten), nine); // this one
  assert.equal(Plan.patternAfter(nine, nine, ten, { now: true }), nine); // Start now
  assert.deepEqual(Plan.patternAfter(nine, nine, ten, { all: true }), ten);
  assert.deepEqual(Plan.patternAfter(nine, ten, { ...ten, mins: 30 }, { all: true }), { ...nine, mins: 30 }); // started late, then a new length for all
  assert.deepEqual(Plan.patternAfter(null, null, ten, { now: true }), { at: null, day: '2026-12-22' });
});
test('nextAfter: counted from the pattern, not from when it got done', () => {
  assert.equal(Plan.nextAfter('2026-12-21', 'weekly', '2026-12-22'), '2026-12-28'); // Monday's, done Tuesday
  assert.equal(Plan.nextAfter('2026-12-21', 'daily', '2026-12-23'), '2026-12-24');
  assert.equal(Plan.nextAfter('2026-12-21', { every: 2, unit: 'day' }, '2026-12-22'), '2026-12-23');
});

test('fitAfter: right after, shortened to a small gap, past slivers and breaks, null when full', () => {
  const day = [[540, 720], [780, 1020]];
  assert.deepEqual(Plan.fitAfter(600, 60, day, [[540, 600]], 15), { a: 600, len: 60 });
  assert.deepEqual(Plan.fitAfter(600, 60, day, [[540, 600], [630, 720]], 15), { a: 600, len: 30 });
  assert.deepEqual(Plan.fitAfter(600, 60, day, [[540, 600], [610, 720]], 15), { a: 780, len: 60 }); // 10m is too little; after lunch
  assert.deepEqual(Plan.fitAfter(690, 60, day, [], 15), { a: 690, len: 30 }); // up to lunch
  assert.deepEqual(Plan.fitAfter(600, 10, day, [[610, 1020]], 15), { a: 600, len: 10 }); // a short task keeps its own length
  assert.equal(Plan.fitAfter(600, 60, day, [[600, 1020]], 15), null);
});

test('skipOne: the next date on the pattern after the day it is on, never a past one', () => {
  const T = '2026-12-25'; // a Friday
  assert.equal(Plan.skipOne('2026-12-25', '2026-12-25', 'daily', T), '2026-12-26');
  assert.equal(Plan.skipOne('2026-12-25', '2026-12-27', 'weekly', T), '2027-01-01'); // moved later this once: still Fridays
  assert.equal(Plan.skipOne('2026-12-30', '2026-12-28', 'weekly', T), '2027-01-06'); // moved earlier: not the one skipped
  assert.equal(Plan.skipOne('2026-12-25', '2026-12-26', 'daily', T), '2026-12-27'); // not the same day again
  assert.equal(Plan.skipOne('2026-12-20', '2026-12-20', 'daily', T), '2026-12-25'); // overdue: today's
  assert.equal(Plan.skipOne(null, null, 'daily', T), '2026-12-26');
});

test('freeParts: a range split around what is in the way', () => {
  const work = [[540, 720], [780, 1020]];
  assert.deepEqual(Plan.freeParts(660, 840, [], work), [{ a: 660, mins: 60 }, { a: 780, mins: 60 }]); // across lunch
  assert.deepEqual(Plan.freeParts(600, 700, [[630, 660]]), [{ a: 600, mins: 30 }, { a: 660, mins: 40 }]); // across a task
  assert.deepEqual(Plan.freeParts(600, 700, [[630, 660], [665, 680]], null, [[655, 662]]), [{ a: 600, mins: 30 }, { a: 680, mins: 20 }]); // slivers left out
  assert.deepEqual(Plan.freeParts(600, 650, [[630, 660]]), [{ a: 600, mins: 30 }]); // ends inside it
  assert.deepEqual(Plan.freeParts(600, 650, []), [{ a: 600, mins: 50 }]);
});
