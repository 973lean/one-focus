// Quality: small body reminders (walk, posture, eyes…) for Flex's Quality box.
// Pure logic, no DOM.
//
// Each reminder fills up with time on tasks (like the break timer, it pauses
// while you're away or on a hold), from the start of the day or from when you
// last marked it done. Full = due. Done starts it again.
//
// opts: { style: 'bar' | 'ring', every: { walk: mins | 0, … } }   0 = off, else 5–240
// done: { walk: iso, … }   when each was last marked done
(function (root) {
  // [id, name, default minutes (0 = off), what to do]
  const KINDS = [
    ['walk', 'Walk', 60, 'Get up and walk for a few minutes'],
    ['posture', 'Posture', 30, 'Sit back, feet flat, shoulders down and relaxed'],
    ['eyes', 'Eyes', 0, 'Look at something far away for 20 seconds'],
    ['stretch', 'Stretch', 0, 'Stand and stretch your neck, back and wrists'],
    ['water', 'Water', 0, 'Have a glass of water'],
  ];
  const EVERY = [30, 60]; // the presets; Custom takes any whole minutes in MIN–MAX
  const MIN = 5;
  const MAX = 240;
  const IDS = KINDS.map((k) => k[0]);

  function clean(o) {
    o = o && typeof o === 'object' ? o : {};
    const e = o.every && typeof o.every === 'object' ? o.every : {};
    const every = {};
    for (const [id, , def] of KINDS) {
      const v = e[id] === undefined ? def : +e[id];
      every[id] = v === 0 || (Number.isInteger(v) && v >= MIN && v <= MAX) ? v : def;
    }
    return { style: o.style === 'ring' ? 'ring' : 'bar', every };
  }

  function cleanDone(d) {
    const out = {};
    for (const [k, v] of Object.entries((d && typeof d === 'object' && d) || {}))
      if (IDS.includes(k) && typeof v === 'string' && Number.isFinite(Date.parse(v))) out[k] = new Date(Date.parse(v)).toISOString();
    return out;
  }

  // Time on tasks between a and b (finished sessions plus the open one).
  function workedBetween(sessions, open, a, b) {
    let ms = 0;
    for (const s of [...(sessions || []), ...(open ? [{ ...open, end: new Date(b).toISOString() }] : [])]) {
      if (!s || !s.key || (!s.key.startsWith('g:') && !s.key.startsWith('m:'))) continue;
      const x = Math.max(Date.parse(s.start), a);
      const y = Math.min(Date.parse(s.end), b);
      if (y > x) ms += y - x;
    }
    return ms;
  }

  // The reminders that are on, in order: how far along each is.
  function status({ opts, done, sessions, open, now }) {
    const o = clean(opts);
    const d = cleanDone(done);
    const sod = new Date(now).setHours(0, 0, 0, 0);
    const out = [];
    for (const [id, name, , tip] of KINDS) {
      const mins = o.every[id];
      if (!mins) continue;
      const from = Math.max(sod, d[id] ? Date.parse(d[id]) : 0);
      const worked = workedBetween(sessions, open, from, now);
      const need = mins * 60e3;
      out.push({ id, name, tip, mins, worked, leftMs: Math.max(0, need - worked), pct: Math.min(worked / need, 1), due: worked >= need });
    }
    return out;
  }

  const api = { KINDS, EVERY, MIN, MAX, IDS, clean, cleanDone, status, workedBetween };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Quality = api;
})(this);
