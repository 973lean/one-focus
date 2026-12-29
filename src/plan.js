// Planning helpers. Pure: no Electron imports.
// Wrapped so its names don't leak into the page's global scope.
(function (root) {

  // The time a task is pinned to: its planned start, else its "by" goal.
  function timeOf(meta, id) {
    const m = meta['g:' + id];
    if (!m) return null;
    if (m.plan) return Date.parse(m.plan.start);
    if (m.goal) return Date.parse(m.goal);
    return null;
  }

  // Tasks with a time come first, earliest first; the rest keep list order.
  function orderTasks(open, meta) {
    const timed = open.filter((t) => timeOf(meta, t.id) != null).sort((a, b) => timeOf(meta, a.id) - timeOf(meta, b.id));
    const untimed = open.filter((t) => timeOf(meta, t.id) == null);
    return [...timed, ...untimed];
  }

  const dayStr = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Repeat rules. Presets are strings; custom is { every, unit, days }:
  // every N days / weeks (on some weekdays, 0 = Sun) / months.
  function normalize(rule, fromDate) {
    if (!rule) return null;
    if (rule === 'daily') return { every: 1, unit: 'day' };
    if (rule === 'weekdays') return { every: 1, unit: 'week', days: [1, 2, 3, 4, 5] };
    const base = fromDate ? parse(fromDate).getDay() : 1;
    if (rule === 'weekly') return { every: 1, unit: 'week', days: [base] };
    if (typeof rule !== 'object') return null;
    const every = Math.min(Math.max(Math.round(+rule.every) || 1, 1), 99);
    const unit = ['day', 'week', 'month'].includes(rule.unit) ? rule.unit : 'day';
    const days = unit === 'week' ? [...new Set((rule.days || []).filter((d) => d >= 0 && d <= 6))].sort() : undefined;
    return unit === 'week' ? { every, unit, days: days.length ? days : [base] } : { every, unit };
  }

  function parse(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  }
  const mondayOf = (dt) => {
    const m = new Date(dt);
    m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
    return m;
  };

  // Next date for a repeating task, after `from` ("YYYY-MM-DD").
  function nextDate(from, ruleIn) {
    const rule = normalize(ruleIn, from);
    const dt = parse(from);
    if (!rule) return null;
    if (rule.unit === 'day') {
      dt.setDate(dt.getDate() + rule.every);
      return dayStr(dt);
    }
    if (rule.unit === 'month') {
      const day = dt.getDate();
      const n = new Date(dt.getFullYear(), dt.getMonth() + rule.every, 1, 12);
      n.setDate(Math.min(day, new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate()));
      return dayStr(n);
    }
    // Weeks: the next chosen weekday, in a week that's a multiple of `every` away.
    const anchor = mondayOf(dt);
    for (let i = 1; i <= 7 * rule.every + 7; i++) {
      const c = new Date(dt);
      c.setDate(c.getDate() + i);
      const weeks = Math.round((mondayOf(c) - anchor) / (7 * 86400e3));
      if (rule.days.includes(c.getDay()) && weeks % rule.every === 0) return dayStr(c);
    }
    return null;
  }

  // Does a repeating task land on this date (for faint previews in Setup)?
  function repeatsOn(fromDate, rule, date) {
    let d = fromDate;
    for (let i = 0; i < 400 && d && d < date; i++) d = nextDate(d, rule);
    return d === date && date !== fromDate;
  }

  // Short label: "Daily", "Every 2 weeks · Mon, Thu", "Monthly".
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function describe(ruleIn, fromDate) {
    if (ruleIn === 'daily') return 'Daily';
    if (ruleIn === 'weekdays') return 'Weekdays';
    if (ruleIn === 'weekly') return 'Weekly';
    const r = normalize(ruleIn, fromDate);
    if (!r) return '';
    const unit = r.every === 1 ? { day: 'Daily', week: 'Weekly', month: 'Monthly' }[r.unit] : `Every ${r.every} ${r.unit}s`;
    return r.unit === 'week' ? `${unit} · ${r.days.map((d) => DAY[d]).join(', ')}` : unit;
  }

  // Day structure for one date. The structure itself is the "Workday" type;
  // more types (Weekend, Studio day…) live in ds.types. Each weekday maps to
  // a type or 'off' (ds.week, Sunday first) and a date can override that
  // (ds.dates). Older structures: weekends off unless ds.weekends.
  // Returns { off: true } or { off: false, id, name, start, end, work, fixed }.
  function structureOn(ds, d) {
    if (!ds) return null;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const wd = d.getDay();
    const ref = (ds.dates && ds.dates[key]) || (Array.isArray(ds.week) && ds.week.length === 7 ? ds.week[wd] : wd === 0 || wd === 6 ? (ds.weekends ? 'base' : 'off') : 'base');
    if (ref === 'off') return { off: true };
    const t = ref !== 'base' ? (ds.types || []).find((x) => x.id === ref) : null;
    const s = t || ds;
    return { off: false, id: t ? t.id : 'base', name: t ? t.name : 'Workday', start: s.start, end: s.end, work: s.work || [], fixed: s.fixed || [] };
  }

  // Structures used to have breaks of their own; time off is now just the gap
  // between work blocks. Cuts old breaks out of a type's work blocks (or its
  // hours, if it has none) so that time stays free. Times are "HH:MM".
  function foldBreaks(t) {
    const work = t.work || [];
    let out = work.length ? work : [[t.start, t.end]];
    let cut = false;
    for (const [x, y] of t.breaks || []) {
      out = out.flatMap(([a, b, ...tint]) => {
        if (y <= a || x >= b) return [[a, b, ...tint]];
        cut = true;
        return [[a, x, ...tint], [y, b, ...tint]].filter(([p, q]) => p < q);
      });
    }
    return cut ? out : work;
  }

  // Now's next task: today's map in order, so the earliest block today that
  // isn't done, whatever its list. With none left there, the first task dated
  // today without a time, in the order of Now's list(s) (`inNow`). Never an
  // overdue one, a later day's, or one with no day: then it's null.
  // `dayOf(t)` gives "YYYY-MM-DD" or nothing; `startOf(t)` its planned start (ms) or null.
  function nextUp(open, today, dayOf, startOf, inNow = () => true) {
    const mine = open.filter((t) => dayOf(t) === today);
    const timed = mine.filter((t) => startOf(t) != null).sort((a, b) => startOf(a) - startOf(b));
    return timed[0] || mine.find(inNow) || null;
  }

  // Where a copy goes: the first free stretch from `from` on with at least
  // `minLen`, shortened to the room there. windows / taken: [[x, y]].
  // Returns { a, len }, or null when nothing's free.
  function fitAfter(from, len, windows, taken = [], minLen = 0) {
    const need = Math.min(len, minLen);
    const busy = taken.filter(([x, y]) => y > x).sort((p, q) => p[0] - q[0]);
    for (const [wa, wb] of [...windows].sort((p, q) => p[0] - q[0])) {
      let t = Math.max(wa, from);
      for (const [x, y] of [...busy, [wb, Infinity]]) {
        if (y <= t) continue;
        const room = Math.min(x, wb) - t;
        if (room > 0 && room >= need) return { a: t, len: Math.min(len, room) };
        t = Math.max(t, y);
        if (t >= wb) break;
      }
    }
    return null;
  }

  // The free stretch of a day around minute m: { a, b }, or null when m is
  // taken. blocks / busy: [[from, to]]; windows: the hours allowed (null: the
  // whole day); nothing before `from`.
  function gapAt(m, blocks, windows = null, busy = [], from = 0) {
    const w = (windows || [[0, 24 * 60]]).find(([x, y]) => m >= x && m < y);
    if (!w) return null;
    let a = Math.max(w[0], from);
    let b = w[1];
    for (const [x, y] of [...blocks, ...busy]) {
      if (y <= x) continue;
      if (m >= x && m < y) return null;
      if (y <= m) a = Math.max(a, y);
      else b = Math.min(b, x);
    }
    return m >= a && b > a ? { a, b } : null;
  }
  // The free stretches from a to b (minutes), around blocks and busy times and
  // inside the work windows; under 10 minutes doesn't count. [{ a, mins }]
  function freeParts(a, b, blocks, windows = null, busy = []) {
    let free = (windows || [[0, 24 * 60]]).map(([x, y]) => [Math.max(x, a), Math.min(y, b)]);
    for (const [x, y] of [...blocks, ...busy]) if (y > x) free = free.flatMap(([p, q]) => (y <= p || x >= q ? [[p, q]] : [[p, x], [y, q]]));
    return free.filter(([p, q]) => q - p >= 10).map(([p, q]) => ({ a: p, mins: q - p }));
  }

  // A sync's tasks, with the ones just moved or added here kept in place. Lists
  // are read one after another, so a task moved meanwhile can be missing from
  // both (or sit in both). `held` = Map id -> { list, at, pos }: the list it
  // belongs in, and when Google confirmed (Infinity until then). An entry goes
  // once a sync begun after that finds the task there, or 10s on, when Google is
  // believed. `local(id)` is the task as shown here (none: finished or deleted).
  function holdMoved(all, held, local, fetchedAt) {
    let out = all;
    for (const [id, h] of [...held]) {
      const copies = out.filter((t) => t.id === id);
      const there = copies.find((t) => t.list === h.list);
      if (there) {
        if (h.at < fetchedAt) held.delete(id);
        if (copies.length > 1) out = out.filter((t) => t.id !== id || t === there);
        continue;
      }
      const cur = copies[0] || local(id);
      if (!cur || h.at + 10e3 < fetchedAt) {
        held.delete(id);
        continue;
      }
      out = [...out.filter((t) => t.id !== id), { ...cur, status: cur.status || 'needsAction', list: h.list, position: h.pos || '' }];
    }
    return out;
  }

  // When an overdue task gets archived (ms): `hours` after the day it was due
  // ended, or after `from` (when auto archive began here), whichever is later.
  // null: not overdue, or auto archive is off.
  function archiveAt(due, hours, from, today) {
    if (!due || !(due < today) || !hours) return null;
    const [y, m, d] = due.split('-').map(Number);
    return Math.max(new Date(y, m - 1, d + 1).getTime(), from || 0) + hours * 3600e3;
  }
  // A repeating task left overdue: its next date from today on.
  function skipTo(due, rule, today) {
    let d = due;
    for (let i = 0; d && d < today && i < 4000; i++) d = nextDate(d, rule);
    return d;
  }

  // A repeating task's next date after `after`, counted from `anchor` (a date
  // of its pattern), so finishing or starting one late never shifts the rest.
  function nextAfter(anchor, rule, after) {
    let d = nextDate(anchor, rule);
    for (let i = 0; d && d <= after && i < 4000; i++) d = nextDate(d, rule);
    return d;
  }

  // The date a repeating task goes to when just this one is deleted: the next
  // one on its pattern (from `anchor`) after the day it's on, never in the past.
  function skipOne(anchor, day, rule, today) {
    const y = parse(today);
    y.setDate(y.getDate() - 1);
    return nextAfter(anchor || day || today, rule, [anchor || '', day || '', dayStr(y)].sort().pop());
  }

  // The pattern a repeating task's future copies follow ({ at, mins, day,
  // title? }), after its plan changed from `was` to `plan` ({ at, mins, day }).
  // Only planning it for the first time (base has no time) or "This and
  // following" (all) sets it; Start now, a move or a settle never does.
  function patternAfter(base, was, plan, { all = false, now = false } = {}) {
    if (now) return base || { at: null, day: plan.day }; // first planned by starting it: the next ones stay without a time
    if (!base || base.at == null) return { ...(base || {}), ...plan };
    if (!all) return base;
    const out = { ...base };
    if (!was || was.at !== plan.at || was.day !== plan.day) (out.at = plan.at), (out.day = plan.day);
    if (!was || was.mins !== plan.mins) out.mins = plan.mins;
    return out;
  }

  // Plan history: what was planned on each day, kept after the day passes so
  // the Planner can show it. log = { 'YYYY-MM-DD': { key: { title, start, mins } } }.
  // Today's entries follow the live plans; a task moved to another day drops
  // out of today; finished or deleted tasks stay. Past days are frozen.
  function logPlans(log, tasks, meta, today, keepDays = 60) {
    const out = { ...(log || {}) };
    const day = { ...(out[today] || {}) };
    for (const t of tasks) {
      const key = 'g:' + t.id;
      const p = meta[key] && meta[key].plan;
      if (!p) continue;
      const s = new Date(p.start);
      const k = `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}-${String(s.getDate()).padStart(2, '0')}`;
      if (k === today) day[key] = { title: (t.title || '').trim(), start: p.start, mins: p.mins };
      else delete day[key];
    }
    if (Object.keys(day).length) out[today] = day;
    else delete out[today];
    const [y, m, d] = today.split('-').map(Number);
    const cut = new Date(y, m - 1, d - keepDays);
    const cutKey = `${cut.getFullYear()}-${String(cut.getMonth() + 1).padStart(2, '0')}-${String(cut.getDate()).padStart(2, '0')}`;
    for (const k of Object.keys(out)) if (k < cutKey) delete out[k];
    return out;
  }

  // View's sort: dated tasks first, earliest day first (a planned time breaks
  // ties); undated ones after, in their list order. `dayOf(t)` gives the day.
  function sortByDate(open, meta, dayOf = (t) => (t.due ? String(t.due).slice(0, 10) : null)) {
    const key = open.map((t, i) => ({ t, i, d: dayOf(t) || null, at: timeOf(meta, t.id) }));
    key.sort((a, b) => {
      if (!a.d !== !b.d) return a.d ? -1 : 1;
      if (a.d && a.d !== b.d) return a.d < b.d ? -1 : 1;
      if ((a.at != null) !== (b.at != null)) return a.at != null ? -1 : 1;
      if (a.at != null && a.at !== b.at) return a.at - b.at;
      return a.i - b.i;
    });
    return key.map((x) => x.t);
  }

  // The fewest "move after X" steps that turn `from` (ids) into `to`: the
  // longest run already in order stays put, the rest move, in final order.
  // previous null = to the top.
  function movesFor(from, to) {
    const pos = new Map(to.map((id, i) => [id, i]));
    const seq = from.filter((id) => pos.has(id)).map((id) => pos.get(id));
    // Longest increasing subsequence of target positions.
    const tails = [];
    const tailIdx = [];
    const prev = new Array(seq.length).fill(-1);
    seq.forEach((v, i) => {
      let lo = 0;
      let hi = tails.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (tails[mid] < v) lo = mid + 1;
        else hi = mid;
      }
      tails[lo] = v;
      tailIdx[lo] = i;
      prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
    });
    const keep = new Set();
    for (let i = tailIdx[tails.length - 1] ?? -1; i >= 0; i = prev[i]) keep.add(to[seq[i]]);
    return to.flatMap((id, i) => (keep.has(id) ? [] : [{ id, previous: i ? to[i - 1] : null }]));
  }

  // The Time box's list. A schedule ([{ at: 'HH:MM', list }]) switches list at
  // those times each day; a list picked by hand (o.list, picked at o.at) holds
  // until the next scheduled time. Lists not in `valid` are skipped; the main
  // list is the fallback.
  function activeList(o, main, valid, now = Date.now()) {
    o = o || {};
    const ok = (id) => typeof id === 'string' && valid.includes(id);
    let best = null;
    const d = new Date(now);
    for (const s of o.sched || []) {
      if (!ok(s.list) || !/^\d{2}:\d{2}$/.test(s.at || '')) continue;
      const [h, m] = s.at.split(':').map(Number);
      let t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
      if (t > now) t -= 864e5; // not yet today: yesterday's
      if (!best || t > best.t) best = { t, list: s.list };
    }
    if (best && !(o.at && o.at >= best.t && ok(o.list))) return best.list;
    return ok(o.list) ? o.list : main;
  }

  // Where new tasks go (Settings → Lists → New tasks). a = { list, sched }:
  // a list id; 'now', the list Now is on; or 'time', by the schedule
  // ([{ at: 'HH:MM', list }]: each time's list holds until the next time,
  // every day). Anything else, or a list not in `valid`: the main list (valid[0]).
  function addList(a, valid, nowList, now = Date.now()) {
    a = a || {};
    const main = valid[0] || null;
    if (a.list === 'time') return activeList({ sched: a.sched }, null, valid, now) || main;
    if (a.list === 'now') return valid.includes(nowList) ? nowList : main;
    return valid.includes(a.list) ? a.list : main;
  }

  // One column: no two planned blocks of a day overlap.
  // blocks: [{ id, a, b, fixed }] (any time unit; a = start, b = end) for one day.
  // The block just placed (anchorId) keeps its time, unless it lands on a fixed
  // one (running, done, pinned): then it takes the first free time after. Every
  // other block in the way moves later, in order, just far enough (a block it
  // pushes into is pushed on in turn). Nothing moves earlier; a block that would
  // run past dayEnd stays where it was. Returns [{ id, a }] for the ones that moved.
  // anchorId can also be a list (a group moved together): those are placed
  // first, earliest first, each as one anchor.
  function oneColumn(blocks, anchorId, dayEnd = Infinity) {
    const anchors = new Set([].concat(anchorId == null ? [] : anchorId));
    const busy = blocks.filter((x) => x.fixed && !anchors.has(x.id) && x.b > x.a).map((x) => [x.a, x.b]);
    // The earliest start at or after t where len fits without touching busy.
    const firstFree = (t, len) => {
      for (let guard = 0; guard < 1000; guard++) {
        const hit = busy.find(([x, y]) => t < y && t + len > x);
        if (!hit) return t;
        t = hit[1];
      }
      return t;
    };
    const out = [];
    for (const anchor of blocks.filter((x) => anchors.has(x.id)).sort((x, y) => x.a - y.a)) {
      const len = anchor.b - anchor.a;
      let t = firstFree(anchor.a, len);
      if (t + len > dayEnd) t = anchor.a;
      if (t !== anchor.a) out.push({ id: anchor.id, a: t });
      busy.push([t, t + len]);
    }
    const rest = blocks.filter((x) => !x.fixed && !anchors.has(x.id)).sort((x, y) => x.a - y.a || x.b - y.b);
    for (const x of rest) {
      const len = x.b - x.a;
      let t = firstFree(x.a, len);
      if (t + len > dayEnd) t = x.a;
      if (t !== x.a) out.push({ id: x.id, a: t });
      busy.push([t, t + len]);
    }
    return out;
  }

  // Close the gaps: a day's movable blocks move up, in the order they're in,
  // each to the earliest time from `from` that lies wholly inside a work
  // window and clear of everything busy (fixed blocks, breaks), and never
  // before the one ahead of it ends. Nothing moves later: a block with no
  // earlier room stays, and the next waits behind it. Blocks that started
  // before `from` stay. blocks: [{ id, a, b, fixed }]; windows: [[x, y]]
  // (sorted); busy: [[x, y]]. Returns [{ id, a }] for the ones that moved.
  function closeGaps(blocks, windows, busy = [], from = -Infinity) {
    const taken = [...busy, ...blocks.filter((x) => x.fixed && x.b > x.a).map((x) => [x.a, x.b])];
    const fits = (t, len) => {
      for (let guard = 0; guard < 1000; guard++) {
        const w = windows.find(([x, y]) => y - Math.max(t, x) >= len);
        if (!w) return null;
        t = Math.max(t, w[0]);
        const hit = taken.find(([x, y]) => t < y && t + len > x);
        if (!hit) return t;
        t = hit[1];
      }
      return null;
    };
    const out = [];
    let cursor = from;
    for (const x of blocks.filter((b) => !b.fixed && b.b > b.a).sort((p, q) => p.a - q.a || p.b - q.b)) {
      const len = x.b - x.a;
      let t = x.a >= from ? fits(cursor, len) : null;
      if (t === null || t >= x.a) t = x.a;
      else out.push({ id: x.id, a: t });
      cursor = Math.max(cursor, t + len);
    }
    return out;
  }

  // Keep a day inside its work hours (Settings → Planner → Work hours: Keep
  // inside). Fixed blocks (running, done, Stays put) and busy time (breaks,
  // fixed times) never move: they come first. Every other block, in order,
  // starts at the first free work time at or after its own start and after
  // the one before it; nothing moves earlier, and nothing overlaps. A block
  // that doesn't fit in that stretch moves whole to the next free stretch
  // (after lunch, after a Stays put block). In the day's last stretch, with
  // no room left, it shrinks into the room it has; under `minLen` it comes
  // off the calendar. Blocks that ended before `from` are left alone.
  // blocks: [{ id, a, b, fixed }]; windows / busy: [[x, y]].
  // Returns { moved: [{ id, a, len }], off: [ids] } (len = its new length).
  function fitWork(blocks, windows, busy = [], from = -Infinity, minLen = 30) {
    const taken = [...busy, ...blocks.filter((x) => x.fixed && x.b > x.a).map((x) => [x.a, x.b])].sort((p, q) => p[0] - q[0]);
    // Free stretches: the work windows minus everything taken.
    const free = [];
    for (const [wa, wb] of [...windows].sort((p, q) => p[0] - q[0])) {
      let t = wa;
      for (const [x, y] of taken) {
        if (y <= t || x >= wb) continue;
        if (x > t) free.push([t, Math.min(x, wb)]);
        t = Math.max(t, y);
      }
      if (wb > t) free.push([t, wb]);
    }
    const moved = [];
    const off = [];
    let cursor = -Infinity;
    for (const x of blocks.filter((b) => !b.fixed && b.b > b.a && b.b > from).sort((p, q) => p.a - q.a || p.b - q.b)) {
      const len = x.b - x.a;
      const p = Math.max(x.a, cursor);
      const ahead = free.filter(([, y]) => y > p);
      let at = null;
      let size = len;
      for (let i = 0; i < ahead.length; i++) {
        const s = Math.max(p, ahead[i][0]);
        const room = ahead[i][1] - s;
        if (room >= len) { at = s; break; }
        if (i === ahead.length - 1 && room >= minLen) { at = s; size = room; }
      }
      if (at === null) { off.push(x.id); continue; }
      if (at !== x.a || size !== len) moved.push({ id: x.id, a: at, len: size });
      cursor = at + size;
    }
    return { moved, off };
  }

  // Auto map: lay a list of tasks out in the order given, each whole in the
  // first free work time from `from` (after the one before it), around busy
  // time. items: [{ id, len }]. Returns { placed: [{ id, a }], left: [ids] }
  // (left: no room for it whole in what's left of the day).
  function placeInOrder(items, windows, busy = [], from = -Infinity) {
    const taken = [...busy].sort((p, q) => p[0] - q[0]);
    const placed = [];
    const left = [];
    let cursor = from;
    for (const it of items) {
      let at = null;
      for (const [wa, wb] of windows) {
        let t = Math.max(cursor, wa);
        for (let guard = 0; guard < 200 && t + it.len <= wb; guard++) {
          const hit = taken.find(([x, y]) => t < y && t + it.len > x);
          if (!hit) { at = t; break; }
          t = hit[1];
        }
        if (at !== null) break;
      }
      if (at === null) { left.push(it.id); continue; }
      placed.push({ id: it.id, a: at });
      taken.push([at, at + it.len]);
      cursor = at + it.len;
    }
    return { placed, left };
  }

  // A day's blocks were moved (a start early, a drag, a longer block, +15m):
  // which no longer fit? blocks before / after: [{ id, a, b }]; anchorId is
  // the one you placed yourself (never counted). A block that now runs past
  // the end of the work day (and didn't before), or newly sits on the placed
  // one (a Stays put block, or no room before midnight), is a conflict.
  // Returns their ids, earliest first.
  function startConflicts(before, after, anchorId, workEnd = Infinity) {
    const anchors = new Set([].concat(anchorId == null ? [] : anchorId));
    const was = new Map(before.map((x) => [x.id, x]));
    const ancs = after.filter((x) => anchors.has(x.id));
    const on = (x, y) => !!y && x.a < y.b && x.b > y.a;
    return after
      .filter((x) => !anchors.has(x.id) && x.b > x.a)
      .filter((x) => {
        const w = was.get(x.id);
        const spills = x.b > workEnd && !(w && w.b > workEnd);
        const sits = ancs.some((anc) => on(x, anc) && !(w && on(w, was.get(anc.id))));
        return spills || sits;
      })
      .sort((x, y) => x.a - y.a)
      .map((x) => x.id);
  }

  // The running task's block always holds the now line. Ahead of now: it
  // moves to now (same length). Run over: it stretches to now (in `step`s) —
  // or, if other planned work sits between its end and now (you came back to
  // it later), it moves to when this stretch began. A Stays put block after
  // it wins: the running one ends where that one starts (never under a step).
  // run: { a, b } (ms); others: the day's other blocks [{ a, b, pinned }];
  // since: when the current stretch on it began (ms) or null. Returns { a, b }.
  function anchorRunning(run, now, others = [], since = null, step = 5 * 60e3) {
    let { a, b } = run;
    const len = b - a;
    if (a > now) {
      a = now;
      b = now + len;
    } else if (b < now) {
      const between = others.some((x) => x.b > b && x.a < now);
      if (between && since != null && since > b) {
        a = since;
        b = Math.max(since + len, a + Math.ceil((now - a) / step) * step);
      } else b = a + Math.ceil((now - a) / step) * step;
    }
    const pin = others.filter((x) => x.pinned && x.a > a && x.a < b).sort((p, q) => p.a - q.a)[0];
    if (pin) b = Math.max(a + step, pin.a);
    return { a, b };
  }

  // Reorder (Map / Planner: drop a block on another): move block `id` to just
  // before or after `target` in the day's sequence. Only the run of blocks
  // between the two places moves: each keeps its length, and the gaps between
  // the run's slots stay where they were, so only the order changes. A fixed
  // block (running, done, Stays put) inside the run: null (drop by time instead).
  // blocks: [{ id, a, b, fixed }]. Returns [{ id, a }] for the blocks that move.
  function reorder(blocks, id, target, after) {
    const seq = blocks.filter((x) => x.b > x.a).sort((p, q) => p.a - q.a || p.b - q.b);
    const i = seq.findIndex((x) => x.id === id);
    if (i < 0 || id === target || !seq.some((x) => x.id === target)) return null;
    const order = seq.map((x) => x.id);
    order.splice(i, 1);
    order.splice(order.indexOf(target) + (after ? 1 : 0), 0, id);
    const ni = order.indexOf(id);
    if (ni === i) return [];
    const lo = Math.min(i, ni);
    const hi = Math.max(i, ni);
    const run = seq.slice(lo, hi + 1);
    if (run.some((x) => x.fixed)) return null;
    const gaps = run.slice(1).map((x, n) => Math.max(0, x.a - run[n].b));
    const byId = new Map(seq.map((x) => [x.id, x]));
    const out = [];
    let t = run[0].a;
    order.slice(lo, hi + 1).forEach((bid, n) => {
      const x = byId.get(bid);
      if (x.a !== t) out.push({ id: bid, a: t });
      t += x.b - x.a + (n < gaps.length ? gaps[n] : 0);
    });
    return out;
  }

  const api = { skipOne, fitAfter, nextAfter, patternAfter, gapAt, freeParts, holdMoved, archiveAt, skipTo, nextUp, foldBreaks, reorder, placeInOrder, anchorRunning, fitWork, closeGaps, startConflicts, oneColumn, activeList, addList, timeOf, orderTasks, sortByDate, movesFor, nextDate, repeatsOn, describe, normalize, dayStr, structureOn, logPlans };
  // Node (main process, tests) and the page (window.Plan) share this file.
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Plan = api;
})(typeof window !== 'undefined' ? window : globalThis);
