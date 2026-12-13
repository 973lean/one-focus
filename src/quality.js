// Quality: small body reminders (walk, posture, eyes…) for Flex's Quality box.
// Pure logic, no DOM.
//
// Each reminder fills up with time on tasks (like the break timer, it pauses
// while you're away or on a hold), from the start of the day or from when you
// last marked it done. Full = due. Done starts it again.
//
// opts: { style: 'bar' | 'ring',
//         every: { walk: mins | 0, … }            built-in ones; 0 = off
//         custom: [{ id: 'x…', name, mins }] }     your own (named) ones
// done: { walk: iso, x…: iso }   when each was last marked done
(function (root) {
  // id, name, "Time for …", on at first, minutes when switched on, ways to say it (one short clause each)
  const KINDS = [
    { id: 'walk', name: 'Walk', thing: 'a walk', on: true, mins: 60, say: ['Get up and walk', 'Take a lap', 'Stretch your legs', 'Step away for a minute', 'Go for a short walk'] },
    { id: 'posture', name: 'Posture', thing: 'a posture reset', on: true, mins: 30, say: ['Sit back and drop your shoulders', 'Straighten up', 'Feet flat, back tall', 'Roll your shoulders back', 'Unclench and sit tall'] },
    { id: 'eyes', name: 'Eyes', thing: 'an eye break', on: false, mins: 20, say: ['Look at something far away', 'Rest your eyes', 'Blink and look away', 'Look out a window for a bit', 'Give your eyes a break'] },
    { id: 'stretch', name: 'Stretch', thing: 'a stretch', on: false, mins: 45, say: ['Stand and stretch', 'Loosen your neck and back', 'Stretch your wrists', 'Reach up high', 'Shake out your arms'] },
    { id: 'water', name: 'Water', thing: 'some water', on: false, mins: 60, say: ['Drink some water', 'Have a glass of water', 'Refill your water', 'Take a few sips', 'Top up your water'] },
    { id: 'caffeine', name: 'Caffeine', thing: 'caffeine', on: false, mins: 120, say: ['Grab a coffee', 'Make a tea or coffee', 'Top up your caffeine', 'Coffee, if you want one', 'Brew something warm'] },
  ];
  const EVERY = [30, 60]; // the presets; Custom takes any whole minutes in MIN–MAX
  const MIN = 5;
  const MAX = 240;
  const MAX_CUSTOM = 4;
  const IDS = KINDS.map((k) => k.id);
  const isCustomId = (id) => typeof id === 'string' && /^x[a-z0-9]{1,16}$/.test(id);
  const okMins = (v) => Number.isInteger(v) && v >= MIN && v <= MAX;

  function clean(o) {
    o = o && typeof o === 'object' ? o : {};
    const e = o.every && typeof o.every === 'object' ? o.every : {};
    const every = {};
    for (const k of KINDS) {
      const v = e[k.id] === undefined ? (k.on ? k.mins : 0) : +e[k.id];
      every[k.id] = v === 0 || okMins(v) ? v : k.on ? k.mins : 0;
    }
    const seen = new Set();
    const custom = (Array.isArray(o.custom) ? o.custom : [])
      .filter((c) => c && isCustomId(c.id) && !seen.has(c.id) && seen.add(c.id))
      .slice(0, MAX_CUSTOM)
      .map((c) => ({ id: c.id, name: String(c.name || '').trim().slice(0, 24), mins: okMins(+c.mins) ? +c.mins : 30 }));
    return { style: o.style === 'ring' ? 'ring' : 'bar', every, custom };
  }

  function cleanDone(d) {
    const out = {};
    for (const [k, v] of Object.entries((d && typeof d === 'object' && d) || {}))
      if ((IDS.includes(k) || isCustomId(k)) && typeof v === 'string' && Number.isFinite(Date.parse(v))) out[k] = new Date(Date.parse(v)).toISOString();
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

  // One way of saying it, changing every quarter hour.
  const sayAt = (list, now) => list[Math.floor(now / (15 * 60e3)) % list.length];

  // The reminders that are on, in order: how far along each is. Custom ones
  // without a name yet don't count.
  function status({ opts, done, sessions, open, now }) {
    const o = clean(opts);
    const d = cleanDone(done);
    const sod = new Date(now).setHours(0, 0, 0, 0);
    const on = [
      ...KINDS.filter((k) => o.every[k.id]).map((k) => ({ id: k.id, name: k.name, thing: k.thing, mins: o.every[k.id], tip: sayAt(k.say, now) })),
      ...o.custom.filter((c) => c.name).map((c) => ({ id: c.id, name: c.name, thing: c.name.toLowerCase(), mins: c.mins, tip: c.name })),
    ];
    return on.map((x) => {
      const from = Math.max(sod, d[x.id] ? Date.parse(d[x.id]) : 0);
      const worked = workedBetween(sessions, open, from, now);
      const need = x.mins * 60e3;
      return { ...x, worked, leftMs: Math.max(0, need - worked), overMs: Math.max(0, worked - need), pct: Math.min(worked / need, 1), due: worked >= need };
    });
  }

  const api = { KINDS, EVERY, MIN, MAX, MAX_CUSTOM, IDS, isCustomId, clean, cleanDone, status, workedBetween, sayAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Quality = api;
})(this);
