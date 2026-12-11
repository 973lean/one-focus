// Break timer: after so long working, a break. Pure logic, no Electron.
//
// Work time is time on a task (not idle, not a hold: a hold keeps running
// through lunch or a call away from the desk), so it pauses while you're away. It counts from the first session
// of the day, or from the end of the last break. At zero nothing starts by
// itself: "Take a break" holds the running task as "Break" and the break
// counts down. Back (or 5 minutes after the break ends) restarts the work
// countdown. +15m at zero snoozes it.
//
// st (kept by the main process): { day, anchor, breakStart, snoozeUntil }
(function (root) {
  const WORK = [60, 90, 120, 180, 240];
  const LENGTH = [10, 15, 20, 25, 30];
  const BREAK_KEY = 'hold:Break'; // the break itself isn't work
  const GRACE = 5 * 60e3; // the work countdown restarts by itself this long after a break ends

  function clean(b) {
    b = b || {};
    return {
      on: !!b.on,
      workMins: WORK.includes(+b.workMins) ? +b.workMins : 120,
      breakMins: LENGTH.includes(+b.breakMins) ? +b.breakMins : 25,
    };
  }

  const dayOf = (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const sod = (ms) => new Date(ms).setHours(0, 0, 0, 0);

  // A fresh state for today (yesterday's anchor and break don't carry over).
  function today(st, now) {
    const day = dayOf(now);
    if (!st || st.day !== day) return { day, anchor: null, breakStart: null, snoozeUntil: null };
    return st;
  }

  // Non-idle time between a and b, from finished sessions plus the open one.
  function workedBetween(sessions, open, a, b) {
    let ms = 0;
    for (const s of [...(sessions || []), ...(open ? [{ ...open, end: new Date(b).toISOString() }] : [])]) {
      if (!s || !s.key || !s.key.startsWith('g:') && !s.key.startsWith('m:')) continue; // tasks only
      const x = Math.max(Date.parse(s.start), a);
      const y = Math.min(Date.parse(s.end), b);
      if (y > x) ms += y - x;
    }
    return ms;
  }

  // The first non-idle session that touches today.
  function firstStart(sessions, open, now) {
    const t0 = sod(now);
    let first = null;
    for (const s of [...(sessions || []), ...(open ? [{ ...open, end: new Date(now).toISOString() }] : [])]) {
      if (!s || !s.key || !s.key.startsWith('g:') && !s.key.startsWith('m:') || Date.parse(s.end) <= t0) continue;
      const a = Math.max(Date.parse(s.start), t0);
      if (first === null || a < first) first = a;
    }
    return first;
  }

  // Ends a break that's been over for 5 minutes without Back: the work
  // countdown restarts from the break's end. Returns the (maybe new) state.
  function settle(st, settings, now) {
    st = today(st, now);
    const b = clean(settings);
    if (st.breakStart) {
      const end = Date.parse(st.breakStart) + b.breakMins * 60e3;
      if (now >= end + GRACE) return { ...st, breakStart: null, anchor: new Date(end).toISOString(), snoozeUntil: null };
    }
    if (st.snoozeUntil && now >= Date.parse(st.snoozeUntil) + 24 * 3600e3) return { ...st, snoozeUntil: null };
    return st;
  }

  // Where things stand. phase:
  //   off    switched off
  //   idle   nothing worked on yet today (no countdown)
  //   work   counting down: leftMs until a break
  //   due    time for a break
  //   break  on a break: leftMs of it
  //   over   the break's time is up (overMs), waiting for Back
  function status({ settings, st, sessions, open, now }) {
    const b = clean(settings);
    if (!b.on) return { phase: 'off' };
    st = settle(st, settings, now);
    if (st.breakStart) {
      const end = Date.parse(st.breakStart) + b.breakMins * 60e3;
      return now < end ? { phase: 'break', leftMs: end - now, endsAt: end } : { phase: 'over', overMs: now - end, endsAt: end };
    }
    const first = firstStart(sessions, open, now);
    const anchor = st.anchor && Date.parse(st.anchor) >= sod(now) ? Date.parse(st.anchor) : first;
    if (anchor === null || anchor === undefined || anchor > now) return { phase: 'idle' };
    const worked = workedBetween(sessions, open, anchor, now);
    if (st.snoozeUntil && now < Date.parse(st.snoozeUntil)) return { phase: 'work', leftMs: Date.parse(st.snoozeUntil) - now, workedMs: worked, snoozed: true };
    const left = b.workMins * 60e3 - worked;
    if (left <= 0) return { phase: 'due', workedMs: worked }; // also once a snooze runs out
    return { phase: 'work', leftMs: left, workedMs: worked };
  }

  // The answers: take a break now, Back from it, or +15m.
  function take(st, now) {
    st = today(st, now);
    return { ...st, breakStart: new Date(now).toISOString(), snoozeUntil: null };
  }
  function back(st, now) {
    st = today(st, now);
    return { ...st, breakStart: null, anchor: new Date(now).toISOString(), snoozeUntil: null };
  }
  function snooze(st, now, mins = 15) {
    st = today(st, now);
    return { ...st, snoozeUntil: new Date(now + mins * 60e3).toISOString() };
  }

  const api = { clean, status, settle, take, back, snooze, workedBetween, WORK, LENGTH, GRACE, BREAK_KEY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Breaks = api;
})(typeof window !== 'undefined' ? window : globalThis);
