// Saved: a day or a group of tasks kept to use again (Planner → Saved).
// Pure: no Electron imports; the page has it as window.Saved.
// saved: [{ id, name, items, days, laid }]
//   items: { id, title, notes, at: 'HH:MM' | null, mins, steps: [{ title, mins }], type, typeBy, category, pinned, list }
//   days: weekdays it repeats on (0 = Sunday)
//   laid: { 'YYYY-MM-DD': 'repeat' | 'date' | 'off' }: the days it's been put on
//         already ('date': picked by hand; 'off': taken off a day it repeats on).
(function (root) {
  const AT = /^([01]\d|2[0-3]):[0-5]\d$/;
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const MAX = 40;
  const text = (v, n) => String(v || '').trim().slice(0, n);
  const length = (v) => Math.min(Math.max(Math.round(+v / 5) * 5 || 30, 10), 12 * 60);
  let n = 0;
  const newId = (p) => p + Date.now().toString(36) + (n++).toString(36);

  // By time; the ones without a time last, in the order they're in.
  const byTime = (items) => [...items].sort((a, b) => (a.at || '99').localeCompare(b.at || '99'));

  function cleanItem(x) {
    const title = text(x && x.title, 1024);
    if (!title) return null;
    const out = { id: x.id || newId('i'), title, notes: String(x.notes || '').slice(0, 8000), at: AT.test(x.at || '') ? x.at : null, mins: length(x.mins) };
    const steps = (Array.isArray(x.steps) ? x.steps : []).map((s) => ({ title: text(s.title, 1024), mins: s.mins || null })).filter((s) => s.title);
    if (steps.length) out.steps = steps;
    for (const k of ['type', 'typeBy', 'category', 'pinned', 'list']) if (x[k]) out[k] = x[k];
    return out;
  }
  function clean(list) {
    return (Array.isArray(list) ? list : [])
      .filter((s) => s && s.id)
      .map((s) => ({
        id: String(s.id),
        name: text(s.name, 40) || 'Saved',
        items: byTime((Array.isArray(s.items) ? s.items : []).map(cleanItem).filter(Boolean).slice(0, MAX)),
        days: [...new Set((Array.isArray(s.days) ? s.days : []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(),
        laid: Object.fromEntries(Object.entries(s.laid || {}).filter(([k, v]) => DAY.test(k) && ['repeat', 'date', 'off'].includes(v))),
      }));
  }

  // A name no other one has: "Monday", "Monday 2".
  function freeName(list, name) {
    const taken = new Set(list.map((s) => s.name));
    const stem = text(name, 36) || 'Saved';
    let out = stem;
    for (let i = 2; taken.has(out); i++) out = `${stem} ${i}`;
    return out;
  }
  const make = (list, name, items) => clean([{ id: newId('s'), name: freeName(list, name), items }])[0];

  const weekday = (day) => new Date(day + 'T12:00:00').getDay();
  // Does it still have to be put on this day by itself?
  const runsOn = (s, day) => s.days.includes(weekday(day)) && !s.laid[day];

  // Its items a day doesn't have yet. have: [{ title, at }] on that day. One
  // with the same name at the same time is there already (each counts once).
  function missing(items, have) {
    const left = have.map((h) => text(h.title, 1024) + '|' + (h.at || ''));
    return items.filter((it) => {
      const i = left.indexOf(it.title + '|' + (it.at || ''));
      if (i >= 0) left.splice(i, 1);
      return i < 0;
    });
  }

  // Days long gone needn't be remembered.
  function prune(s, before) {
    for (const k of Object.keys(s.laid)) if (k < before) delete s.laid[k];
  }

  const api = { clean, cleanItem, byTime, make, runsOn, missing, prune, weekday, length, MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Saved = api;
})(typeof window !== 'undefined' ? window : globalThis);
