// Task types for Auto map: "Write ad · 1h". Pure, no Electron imports.
// A type has a name, a length and keywords it learns from the tasks you give
// it; a task with no clear match is asked of Claude (in main.js).
// types: [{ id, name, mins, notes, keywords: [word] }].
(function (root) {
  const STOP = new Set('a an and the for to of on in at by with from my our your this that it is be do get go up new re about into out off via per vs'.split(' '));

  // The words a title is recognised by: lowercase, no stop words or lengths.
  function words(title) {
    return String(title || '')
      .toLowerCase()
      .replace(/\b\d+(\.\d+)?\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)\b/g, ' ')
      .split(/[^a-z0-9\u00c0-\u024f]+/)
      .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
  }

  // A length written in the title: "Write ad 1h", "call 45m", "1.5 hours".
  function lengthIn(title) {
    const m = /(?:^|\s)(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)\b/i.exec(String(title || ''));
    if (!m) return null;
    const n = parseFloat(m[1]) * (/^h/i.test(m[2]) ? 60 : 1);
    const mins = Math.round(n / 5) * 5;
    return mins >= 5 && mins <= 12 * 60 ? mins : null;
  }

  // The best type for a title by its words: the most keyword hits (the type's
  // own name counts too). null when nothing matches.
  function match(types, title) {
    const w = new Set(words(title));
    if (!w.size) return null;
    let best = null;
    for (const t of types || []) {
      const keys = new Set([...words(t.name), ...(t.keywords || [])]);
      let score = 0;
      for (const k of keys) if (w.has(k)) score++;
      if (score && (!best || score > best.score)) best = { id: t.id, score };
    }
    return best;
  }

  // You put a task in a type: it learns that title's words (newest first, 40 at most).
  function learn(types, id, title) {
    return (types || []).map((t) => (t.id === id ? { ...t, keywords: [...new Set([...words(title), ...(t.keywords || [])])].slice(0, 40) } : t));
  }

  function normalize(list) {
    const out = [];
    for (const t of Array.isArray(list) ? list : []) {
      if (!t || typeof t.name !== 'string' || !t.name.trim()) continue;
      const name = t.name.trim().slice(0, 40);
      if (out.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
      out.push({
        id: typeof t.id === 'string' && t.id ? t.id.slice(0, 40) : 'ty' + out.length + name.length,
        name,
        mins: Math.min(Math.max(Math.round(+t.mins / 5) * 5 || 30, 5), 12 * 60),
        notes: typeof t.notes === 'string' ? t.notes.slice(0, 300) : '',
        keywords: (Array.isArray(t.keywords) ? t.keywords : []).filter((k) => typeof k === 'string' && k).slice(0, 40),
      });
    }
    return out.slice(0, 60);
  }

  const api = { words, lengthIn, match, learn, normalize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Types = api;
})(typeof window !== 'undefined' ? window : globalThis);
