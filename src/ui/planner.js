// Planner: Today/Week day columns, drag, click to create, side sheet.
// The ui/*.js files share one global scope (plain scripts, loaded in order by index.html).

// ---------- Setup: plan the week. Cards up top, seven day columns below. ----------
// Drag a card onto a day; drag a block to move it, its bottom edge to resize,
// back up to the header to unplan. Click a card or block for its details.

const HOUR = 48; // px per hour
const SNAP = 15; // minutes
let suDrag = null;
// Ctrl / ⌘ + click on planned blocks, or on rows in Tasks: a group, moved together
// by dragging any one of them, changed together from a right-click (bulkEdit).
const suSel = new Set();
function toggleSel(id) {
  if (suSel.has(id)) suSel.delete(id);
  else suSel.add(id);
  paintSel();
}
function clearSel() {
  if (!suSel.size) return;
  suSel.clear();
  paintSel();
}
function paintSel() {
  document.querySelectorAll('.su-block.is-plan[data-task]').forEach((b) => b.classList.toggle('is-selected', suSel.has(b.dataset.task)));
  document.querySelectorAll('.su-board li[data-pick]').forEach((b) => b.classList.toggle('is-picked', suSel.has(b.dataset.pick)));
}
// A state came in: what's picked follows ids Google replaced, and drops what's gone.
function keepSel() {
  if (!suSel.size) return;
  const open = new Set(S.today.open.map((t) => t.id));
  const ids = [...suSel].map((id) => {
    for (let i = 0; i < 5 && !open.has(id) && (S.newIds || {})[id]; i++) id = S.newIds[id];
    return id;
  });
  suSel.clear();
  for (const id of ids) if (open.has(id)) suSel.add(id);
}
// A row in Tasks: Ctrl + click picks it, Shift + click everything from the last
// one picked in its column; right-click on one of several edits them all.
let pickFrom = null;
function pickable(li, t) {
  li.dataset.pick = t.id;
  li.classList.toggle('is-picked', suSel.has(t.id));
  li.addEventListener('click', (e) => {
    if (e.target.closest('input')) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const rows = [...li.parentElement.querySelectorAll('li[data-pick]')].map((x) => x.dataset.pick);
      const a = rows.indexOf(pickFrom);
      const b = rows.indexOf(t.id);
      if (e.shiftKey && a >= 0) rows.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((id) => suSel.add(id));
      else if (suSel.has(t.id)) suSel.delete(t.id);
      else suSel.add(t.id);
      pickFrom = t.id;
      paintSel();
    } else if (!e.target.closest('button')) clearSel(); // a plain click opens it, as ever
  }, true);
  li.addEventListener('contextmenu', (e) => {
    if (suSel.size > 1 && suSel.has(t.id)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      bulkEdit({ x: e.clientX, y: e.clientY });
    } else clearSel();
  }, true);
}
let suDraft = null; // an open "new task here" field: re-renders wait for it
let suSheet = null; // { type: 'task', id } | { type: 'break', id } | { type: 'structure' } | { type: 'saved' }

const ld = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const metaOf = (key) => (S.plans && S.plans[key]) || {};
const planOf = (key) => metaOf(key).plan || null;
const shortDay = new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric' });
const rangeFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
// Repeat rules come from plan.js (shared with the main process).
const repeatLabel = (rule, fromKey) => window.Plan.describe(rule, fromKey);
const SETUP_AHEAD = 30; // days you can plan ahead
const SETUP_BACK = 30; // past days you can look back on
// Past days: also show what was planned (dashed outlines). Remembered.
let pastPlans = true;
// Past days show what was planned (not only what got done) unless you hide it.
try { pastPlans = localStorage.getItem('pastPlans') !== '0'; } catch { pastPlans = true; }
const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const hhmmOf = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
// Card lengths read the same everywhere: 0h 45m, 2h 15m.
const hLen = (mins) => `${Math.floor(Math.round(mins) / 60)}h ${String(Math.round(mins) % 60).padStart(2, '0')}m`;
const lenLabel = (m) => (m % 60 ? (m > 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm') : m / 60 + 'h');
const dateAt = (dayKey, minutes) => {
  const [y, mo, d] = dayKey.split('-').map(Number);
  return new Date(y, mo - 1, d, 0, minutes);
};
// Does a repeating task land on this day (faint preview)?

// Hours shown: the workday (or 7am–11pm), widened to fit anything planned.
function suHours() {
  const ds = S.settings.dayStructure;
  const all = ds ? [ds, ...(ds.types || [])] : [];
  let h0 = ds ? Math.max(0, Math.floor(Math.min(...all.map((x) => toMin(x.start))) / 60) - 1) : 7;
  let h1 = ds ? Math.min(24, Math.ceil(Math.max(...all.map((x) => toMin(x.end))) / 60) + 1) : 23;
  const items = [
    ...S.today.open.map((t) => planOf('g:' + t.id)).filter(Boolean),
    ...(S.breaks || []),
  ];
  for (const p of items) {
    const s = new Date(p.start);
    h0 = Math.min(h0, s.getHours());
    h1 = Math.max(h1, Math.min(24, Math.ceil(s.getHours() + (s.getMinutes() + p.mins) / 60)));
  }
  for (const s of S.saved || [])
    for (const it of s.days.length ? s.items : []) {
      if (!it.at) continue;
      h0 = Math.min(h0, Math.floor(toMin(it.at) / 60));
      h1 = Math.max(h1, Math.min(24, Math.ceil((toMin(it.at) + it.mins) / 60)));
    }
  // And the task running now, from when it started today until now.
  if (S.current && S.current.since) {
    const s = new Date(Math.max(Date.parse(S.current.since), new Date().setHours(0, 0, 0, 0)));
    h0 = Math.min(h0, s.getHours());
    h1 = Math.max(h1, Math.min(24, new Date().getHours() + 1));
  }
  return [h0, h1];
}

function card(cls, title, meta) {
  const c = el('div', 'su-card' + (cls ? ' ' + cls : ''));
  c.append(el('span', 't', title));
  if (meta) c.append(el('span', 'm', meta));
  c.title = title;
  return c;
}

// Planner tab: 'week' (plan the coming days) or 'today' (one big day + how it's going).
const PLAN_TABS = ['today', 'week', 'tasks'];
let planTab = PLAN_TABS.includes(new URLSearchParams(location.search).get('tab')) ? new URLSearchParams(location.search).get('tab') : 'week';
let logFetched = 0;

// Logged time today on a task (finished sessions + the running one).
function trackedOn(key) {
  if (!logData) return 0;
  const sod = new Date();
  sod.setHours(0, 0, 0, 0);
  let ms = 0;
  for (const s of logData.sessions) if (s.key === key && Date.parse(s.end) > sod.getTime()) ms += Date.parse(s.end) - Math.max(Date.parse(s.start), sod.getTime());
  if (logData.open && logData.open.key === key) ms += Date.now() - Date.parse(logData.open.start);
  return ms;
}


// First start to last stop of a task's sessions on a day (live = still running).
// The real work sessions of a task on a day, merged when less than 10 minutes
// apart: [{ start, end, live }]. Separate stretches stay separate.
function actualSessions(key, day) {
  if (!logData) return [];
  const a0 = new Date(day).setHours(0, 0, 0, 0);
  const a1 = a0 + 86400e3;
  const all = [...logData.sessions, ...(logData.open && logData.open.key === key ? [{ ...logData.open, end: null }] : [])];
  const segs = [];
  for (const x of all) {
    if (x.key !== key) continue;
    const st = Math.max(Date.parse(x.start), a0);
    const en = Math.min(x.end ? Date.parse(x.end) : Date.now(), a1);
    if (en - st < 30e3) continue;
    segs.push({ start: st, end: en, live: !x.end });
  }
  segs.sort((x, y) => x.start - y.start);
  const out = [];
  for (const g of segs) {
    const last = out[out.length - 1];
    if (last && g.start - last.end < 10 * 60e3) {
      last.end = Math.max(last.end, g.end);
      last.live = last.live || g.live;
    } else out.push({ ...g });
  }
  return out;
}

function actualSpan(key, day) {
  if (!logData) return null;
  const a0 = new Date(day).setHours(0, 0, 0, 0);
  const a1 = a0 + 86400e3;
  let start = Infinity;
  let end = -Infinity;
  let live = false;
  const all = [...logData.sessions, ...(logData.open && logData.open.key === key ? [{ ...logData.open, end: null }] : [])];
  for (const s of all) {
    if (s.key !== key) continue;
    const st = Date.parse(s.start);
    const en = s.end ? Date.parse(s.end) : Date.now();
    if (en <= a0 || st >= a1) continue;
    start = Math.min(start, Math.max(st, a0));
    end = Math.max(end, Math.min(en, a1));
    if (!s.end) live = true;
  }
  return start < end ? { start, end, live } : null;
}

let dsType = 'base'; // the day type open in the Day structure sheet
let dsChain = Promise.resolve(); // Day structure saves, one after another
// The day structure that applies on a date (its type, or off); null = none set.
const dayOn = (d) => window.Plan.structureOn(S.settings.dayStructure, d);
// Work windows for a day in minutes ([[from, to]]), from the day structure.
// null = no structure set; [] = a day off.
function workWindows(d) {
  const day = dayOn(d);
  if (!day) return null;
  if (day.off) return [];
  const w = day.work.length ? day.work : [[day.start, day.end]];
  return w.map(([a, b]) => [toMin(a), toMin(b)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
}
const outsideWork = (win, a, b) => feat('offHours') && !!win && !win.some(([x, y]) => a >= x && b <= y);

// Gaps in a day (minutes): between work blocks, the structure's fixed
// times and breaks you placed. Merged and sorted.
function dayGaps(d) {
  const out = [];
  const win = workWindows(d) || [];
  for (let i = 1; i < win.length; i++) if (win[i][0] > win[i - 1][1]) out.push([win[i - 1][1], win[i][0]]);
  const day = dayOn(d);
  if (day && !day.off && win.length) for (const [a, b] of day.fixed) out.push([toMin(a), toMin(b)]);
  const key = ld(d);
  for (const b of S.breaks || []) {
    const s = new Date(b.start);
    if (ld(s) === key) out.push([s.getHours() * 60 + s.getMinutes(), s.getHours() * 60 + s.getMinutes() + b.mins]);
  }
  out.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const g of out) {
    const last = merged[merged.length - 1];
    if (last && g[0] <= last[1]) last[1] = Math.max(last[1], g[1]);
    else if (g[1] > g[0]) merged.push([...g]);
  }
  return merged;
}
// The first gap a planned block runs into (it starts before it): [cut, resume].
const gapIn = (gaps, a, b) => gaps.find(([x]) => x - a >= 5 && b - x >= 5) || null;

function openDraft(col, day, min, px) {
  const start = new Date(day);
  start.setHours(0, min, 0, 0);
  const mins = 30;
  const box = el('div', 'su-draft');
  box.style.top = px(min) + 'px';
  box.style.height = mins * (HOUR / 60) - 2 + 'px';
  const input = el('input');
  input.type = 'text';
  input.maxLength = 300;
  input.placeholder = `New task · ${hm(start)}`;
  box.title = `${hm(start)}–${hm(start.getTime() + mins * 60e3)} · ${hLen(mins)}`;
  box.append(input);
  col.append(box);
  suDraft = { box };
  const close = () => {
    if (!suDraft || suDraft.box !== box) return;
    suDraft = null;
    box.remove();
    renderSetup();
  };
  input.addEventListener('keydown', async (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return close();
    if (e.key !== 'Enter' || !input.value.trim()) return;
    const title = input.value.trim();
    input.disabled = true;
    box.classList.add('is-saving');
    S = await api.addPlanned(title, { start: start.toISOString(), mins });
    close();
  });
  input.addEventListener('blur', () => !input.disabled && setTimeout(close, 120));
  requestAnimationFrame(() => input.focus());
}

// The running task, at the top of the Planner: Done or Hold without leaving.
// Done finishes it here and asks category + rating right below (as on Now).
let nowHoldOpen = false;
let suWrap = null; // { key, title, ms, category, rating, timer }
const ICON_DONE = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.4 5 8.8l4.6-5.3"/></svg>';
const ICON_MORE = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.5v7M2.5 6h7"/></svg>';
let nowMoreOpen = false;
const ICON_HOLD = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.25 3v6M7.75 3v6"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="3.25" y="3.25" width="5.5" height="5.5" rx="1"/></svg>';

function closeSuWrap() {
  if (!suWrap) return;
  clearTimeout(suWrap.timer);
  suWrap = null;
  renderNowStrip();
}
function touchSuWrap() {
  clearTimeout(suWrap.timer);
  const answered = (!S.settings.askCategory || suWrap.category) && (!S.settings.askRating || suWrap.rating);
  suWrap.timer = setTimeout(closeSuWrap, answered ? 900 : 25000);
}
async function doneHere() {
  const cur = S.current;
  if (!cur || !cur.googleId) return;
  const ms = S.tracked + (S.open && S.open.key === cur.key ? Date.now() - Date.parse(S.open.start) : 0);
  nowHoldOpen = false;
  if (S.settings.askCategory || S.settings.askRating) suWrap = { key: cur.key, title: cur.title, ms, category: null, rating: null, timer: null };
  if (suWrap) touchSuWrap();
  renderNowStrip();
  await api.task('complete', cur.googleId);
}

function wrapPanel() {
  const w = suWrap;
  const pane = el('div', 'su-live__pick su-live__wrap');
  if (S.settings.askCategory) {
    const row = el('div', 'su-live__cats');
    const draw = (q) => {
      row.replaceChildren();
      const all = S.categories || [];
      for (const n of (q ? all.filter((c) => c.toLowerCase().includes(q.toLowerCase())) : all).slice(0, 4)) {
        const c = el('button', 'su-live__b' + (w.category === n ? ' is-on' : ''), n);
        c.addEventListener('click', () => pick(n));
        row.append(c);
      }
    };
    const pick = async (n) => {
      w.category = n;
      S = await api.setMeta(w.key, { category: n });
      input.value = '';
      draw('');
      touchSuWrap();
    };
    const input = el('input');
    input.placeholder = 'Category';
    input.maxLength = 40;
    input.addEventListener('input', () => (draw(input.value.trim()), touchSuWrap()));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return closeSuWrap();
      if (e.key !== 'Enter' || !input.value.trim()) return;
      const q = input.value.trim();
      const all = S.categories || [];
      pick(all.find((c) => c.toLowerCase() === q.toLowerCase()) || all.find((c) => c.toLowerCase().includes(q.toLowerCase())) || q);
    });
    draw('');
    pane.append(row, input);
  }
  if (S.settings.askRating) {
    const stars = el('div', 'stars su-live__stars');
    const paint = (n) => [...stars.children].forEach((b, k) => b.classList.toggle('is-on', k < n));
    for (let r = 1; r <= 5; r++) {
      const b = el('button', null, '★');
      b.title = `Focus and vibe: ${r}`;
      b.addEventListener('mouseenter', () => paint(r));
      b.addEventListener('click', async () => {
        w.rating = r;
        S = await api.setMeta(w.key, { rating: r });
        paint(r);
        touchSuWrap();
      });
      stars.append(b);
    }
    stars.addEventListener('mouseleave', () => paint(w.rating || 0));
    paint(w.rating || 0);
    pane.append(stars);
  }
  return pane;
}

function renderNowStrip() {
  const box = $('su-live');
  const cur = S.current;
  const typing = document.activeElement && document.activeElement.matches('input') && box.contains(document.activeElement);
  box.hidden = (!cur && !suWrap) || S.settings.appMode === 'light';
  if (box.hidden || typing) return;
  box.replaceChildren();
  if (suWrap) {
    // Just finished: what was it, and how did it go?
    box.classList.remove('is-hold');
    box.append(el('span', 'su-live__ok', '✓'), el('span', 'su-live__t', suWrap.title), el('span', 'su-live__d', hLen(suWrap.ms / 60e3)));
    const x = el('button', 'su-live__b su-live__icon', '×');
    x.title = 'Skip';
    x.addEventListener('click', closeSuWrap);
    box.append(x, wrapPanel());
    return;
  }
  const hold = cur.key && cur.key.startsWith('hold:');
  const spent = S.tracked + (S.open && S.open.key === cur.key ? Date.now() - Date.parse(S.open.start) : 0);
  box.classList.toggle('is-hold', !!hold);
  box.append(el('span', 'dot'), el('span', 'su-live__t', (hold ? 'Hold: ' : '') + cur.title), el('span', 'su-live__d', hLen(spent / 60e3)));
  const btn = (html, title, fn, cls) => {
    const b = el('button', 'su-live__b su-live__icon' + (cls ? ' ' + cls : ''));
    b.innerHTML = html;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', fn);
    box.append(b);
    return b;
  };
  if (hold) {
    const back = el('button', 'su-live__b is-main', S.held ? 'Back' : 'End hold');
    back.title = S.held ? 'Back to: ' + S.held.title : 'End hold';
    back.addEventListener('click', async () => ((S = await api.endHold()), render()));
    box.append(back);
    return;
  }
  if (cur.googleId) btn(ICON_DONE, 'Done', doneHere, 'is-main');
  if (cur.googleId) btn(ICON_MORE, 'More time (pushes the rest of today down)', () => ((nowMoreOpen = !nowMoreOpen), (nowHoldOpen = false), renderNowStrip()));
  if (feat('hold')) btn(ICON_HOLD, 'Hold', () => ((nowHoldOpen = !nowHoldOpen), (nowMoreOpen = false), renderNowStrip()));
  btn(ICON_STOP, 'Stop: back in the queue, not done', async () => ((nowHoldOpen = nowMoreOpen = false), (S = await api.stop()), render()));
  if (nowMoreOpen && cur.googleId) {
    // Deliberate extra time. After +30m (or half the plan) it asks for the
    // good-enough version first; more time is still there, just quieter.
    const pm = metaOf(cur.key);
    const added = pm.added || 0;
    const orig = pm.plan ? pm.plan.mins - added : 0;
    const nudge = added > 0 && (added >= 30 || (orig > 0 && added >= orig * 0.5));
    const pick = el('div', 'su-live__pick su-live__more');
    if (nudge) pick.append(el('p', 'su-live__nudge', `Already +${dur(added * 60e3)} on this. What's the good-enough version you can finish now?`));
    const go = async (n) => {
      nowMoreOpen = false;
      S = await api.extend(n);
      render();
    };
    const opts = nudge ? [[10, '10m to wrap up', 'is-main'], [15, '+15m'], [30, '+30m']] : [[10, '+10m'], [15, '+15m'], [30, '+30m'], [60, '+1h']];
    for (const [n, label, cls] of opts) {
      const c = el('button', 'su-live__b' + (cls ? ' ' + cls : nudge ? ' is-quiet' : ''), label);
      c.title = `${hLen(n)} more on this; later blocks today move down ${hLen(n)}`;
      c.addEventListener('click', () => go(n));
      pick.append(c);
    }
    box.append(pick);
  }
  if (nowHoldOpen && feat('hold')) {
    const pick = el('div', 'su-live__pick');
    const go = async (name) => {
      nowHoldOpen = false;
      if (document.activeElement) document.activeElement.blur();
      S = await api.hold(name);
      render();
    };
    for (const n of (S.holdNames || []).slice(0, 3)) {
      const c = el('button', 'su-live__b', n);
      c.addEventListener('click', () => go(n));
      pick.append(c);
    }
    const input = el('input');
    input.placeholder = 'What pulled you away?';
    input.maxLength = 60;
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return (nowHoldOpen = false), renderNowStrip();
      if (e.key === 'Enter' && input.value.trim()) go(input.value.trim());
    });
    pick.append(input);
    box.append(pick);
    setTimeout(() => input.focus(), 30);
  }
}

// The task's logged time (last 3 days), editable: start/end times, delete,
// end a stretch that's still running, add one you forgot.
let suTimeFor = null;
function timeEditor(t) {
  const key = 'g:' + t.id;
  const out = [el('span', 'label', 'Time')];
  const list = el('ul', 'su-time');
  if (!logData) return [...out, list];
  const since = new Date().setHours(0, 0, 0, 0) - 2 * 86400e3;
  const segs = logData.sessions.filter((x) => x.key === key && Date.parse(x.end) > since);
  const open = logData.open && logData.open.key === key ? logData.open : null;
  const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const onDay = (ref, v) => { const [h, mi] = v.split(':').map(Number); const d = new Date(ref); d.setHours(h, mi, 0, 0); return d.toISOString(); };
  const after = async () => {
    logData = await api.getLog();
    S = await api.getState();
    render();
  };
  const timeIn = (ms) => { const i = el('input'); i.type = 'time'; if (ms) i.value = hhmm(ms); return i; };
  const dayLabel = (ms) => (ld(new Date(ms)) === S.todayDate ? 'Today' : shortDay.format(new Date(ms)));
  for (const x of segs) {
    const li = el('li');
    const a = timeIn(Date.parse(x.start));
    const b = timeIn(Date.parse(x.end));
    // Start then end edited before the redraw: the second save finds the stretch by its new start.
    let at = x.start;
    const save = async () => {
      if (!a.value || !b.value) return;
      const start = onDay(x.start, a.value);
      const ok = await api.editSession('edit', { key: x.key, start: at }, { start, end: onDay(x.start, b.value) });
      if (ok && ok.ok === false) li.classList.add('is-bad');
      else (at = start), li.classList.remove('is-bad');
      after();
    };
    onCommit(a, save);
    onCommit(b, save);
    const del = el('button', 'act x', '×');
    del.title = 'Delete this stretch';
    del.addEventListener('click', async () => (await api.editSession('delete', { key: x.key, start: x.start }), after()));
    li.append(el('span', 'day', dayLabel(Date.parse(x.start))), a, el('span', 'dash', '–'), b, el('span', 'len', hLen((Date.parse(x.end) - Date.parse(x.start)) / 60e3)), del);
    list.append(li);
  }
  if (open) {
    // Still running: change when it started, or end it at the time you really stopped.
    const li = el('li', 'is-live');
    const a = timeIn(Date.parse(open.start));
    const b = timeIn(null);
    b.title = 'Ended at';
    onCommit(a, async (v) => (await api.editSession('openStart', null, { start: onDay(open.start, v) }), after()));
    onCommit(b, async (v) => (await api.editSession('stopAt', null, { at: onDay(Date.now(), v) }), after()));
    li.append(el('span', 'day', 'Now'), a, el('span', 'dash', '–'), b, el('span', 'len', hLen((Date.now() - Date.parse(open.start)) / 60e3)));
    list.append(li);
  }
  // Add a stretch you forgot to log (today).
  const add = el('li', 'is-add');
  const na = timeIn(null);
  const nb = timeIn(null);
  const go = el('button', 'act', 'Add');
  go.addEventListener('click', async () => {
    if (!na.value || !nb.value) return;
    await api.editSession('add', null, { key, title: t.title, googleId: t.id, start: onDay(Date.now(), na.value), end: onDay(Date.now(), nb.value) });
    after();
  });
  add.append(el('span', 'day', '+'), na, el('span', 'dash', '–'), nb, go);
  list.append(add);
  return [...out, list];
}

function renderSetup() {
  // One Focus's own window never shows the Planner (it's a pop-up); the Map
  // container uses its Today card, and a click for details opens the pop-up.
  if (!setupMode && view !== 'setup') {
    if (suSheet) (suSheet = null), feat('planner') && api.openSetup('today');
    return !suDrag && !suDraft && render();
  }
  if (!S || suDrag || suDraft || rowDrag) return;
  if (suMenu && suMenu.matches('.cal') && !suMenu.owner.closest('#su-sheet, .bulk-pop')) return; // picking a new day for a row
  keepSel();
  if (bulkPaint) bulkPaint();
  if (document.querySelector('#su-days .bl-menu')) return; // a right-click menu is open: a sync would take it away
  renderNowStrip();
  paintClearDone();
  // Until a Day structure is set: a quiet nudge (off-hours marks and
  // opening by itself all lean on it). "Not now" hides it for the day.
  let dsLater = null;
  try { dsLater = localStorage.getItem('dsHintLater'); } catch {}
  $('su-dshint').hidden = !!S.settings.dayStructure || dsLater === S.todayDate || S.settings.appMode === 'light';
  const now = new Date();
  $('su-structure').setAttribute('aria-pressed', String(!!(suSheet && suSheet.type === 'structure')));
  $('su-saved').setAttribute('aria-pressed', String(!!(suSheet && suSheet.type === 'saved')));
  $('view-setup').classList.toggle('is-modal', setupMode);
  $('view-setup').dataset.tab = planTab;
  document.querySelectorAll('.su-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === planTab)));
  const workSig = (S.current ? S.current.key + S.current.since : '') + '|' + S.today.done.length;
  if (Date.now() - logFetched > 30e3 || workSig !== logSig) {
    logFetched = Date.now();
    logSig = workSig;
    api.getLog().then((d) => ((logData = d), renderSetup()));
  }

  // Header cards: every task not yet on the calendar.
  const tray = $('su-tray');
  tray.replaceChildren();
  if (!S.connected) tray.append(el('span', 'su-note', 'Connect Google Tasks in Settings to plan your tasks here.'));
  else {
    const inTray = trayLists();
    const unplanned = S.today.open.filter((t) => !planOf('g:' + t.id) && inTray.has(t.list || S.mainListId) && !(t.due && listDay(t.due)));
    for (const t of unplanned) {
      const m = metaOf('g:' + t.id);
      const tag = t.due ? (t.due === S.todayDate ? 'today' : t.due < S.todayDate ? 'overdue' : shortDay.format(new Date(t.due + 'T12:00:00'))) : null;
      const items = feat('items') && t.items && t.items.length ? `${t.items.filter((x) => x.done).length}/${t.items.length} items` : null;
      const bits = [hLen(m.mins || 30), m.repeat ? '↻ ' + repeatLabel(m.repeat, t.due || S.todayDate) : null, items, tag].filter(Boolean);
      const c = card('', t.title, bits.join(' · '));
      titleWithSeries(c.querySelector('.t'), t);
      c.addEventListener('pointerdown', (e) => beginDrag(e, { kind: 'task', task: t, mode: 'new', mins: m.mins || 30 }));
      tray.append(c);
    }
    if (!unplanned.length) tray.append(el('span', 'su-note', 'Everything is planned. Click a free spot in a day to add one.'));
  }

  paintTrayLists();
  paintSpan();
  const [h0, h1] = suHours();
  const days = $('su-days');
  const keep = [days.scrollLeft, days.scrollTop];
  // An add field being typed in survives the redraw (text, caret, focus):
  // otherwise a state update drops focus and the next key opens Note.
  const a = document.activeElement;
  const adds = () => [...days.querySelectorAll('.su-tasks__add, .su-board__new')];
  const typing = a && a.matches('.su-tasks__add, .su-board__new') && days.contains(a) ? { i: adds().indexOf(a), v: a.value, s: a.selectionStart, e: a.selectionEnd } : null;
  // The board's own scrollers (sideways, and each column) keep their place.
  const cols = days.querySelector('.su-board__cols');
  const colKeep = cols ? { x: cols.scrollLeft, y: Object.fromEntries([...cols.children].map((c) => [c.dataset.list, c.scrollTop])) } : null;
  days.replaceChildren();
  if (planTab === 'tasks') {
    days.append(tasksBoard());
    const nc = days.querySelector('.su-board__cols');
    if (nc && colKeep) {
      nc.scrollLeft = colKeep.x;
      for (const c of nc.children) if (c.dataset.list in colKeep.y) c.scrollTop = colKeep.y[c.dataset.list];
    }
  } else if (planTab === 'today') {
    const today = dayCard(0, now, h0, h1, { wide: true, planner: true });
    dayFoot(today, now);
    days.append(today, todaySummary());
    nearCompact();
  } else {
    // Past days (view-only: what you did, and what you'd planned) to a month ahead.
    for (let i = -SETUP_BACK; i <= SETUP_AHEAD; i++) {
      const card = dayCard(i, now, h0, h1, {});
      if (i >= 0) dayFoot(card, now);
      days.append(card);
    }
    nearCompact();
  }
  const f = typing && adds()[typing.i];
  if (f) {
    f.value = typing.v;
    f.focus({ preventScroll: true });
    f.setSelectionRange(typing.s, typing.e);
  }
  days.scrollLeft = keep[0];
  days.scrollTop = keep[1];
  updateSetupRange();
  renderSheet();
}

// Compact: a pill at the bottom of Today, shown with the pointer near it.
// It closes the gaps: what's still to come today moves up, in order, inside
// the work hours. Then it offers Undo for a few seconds.
// At the bottom of each day (Today, and Week's days from today on), shown
// with the pointer near it. A day with times: Compact closes the gaps (what's
// left moves up, in order, within your work hours), then offers Undo for a
// few seconds. A day as a list: Auto map gives its tasks types, lengths and
// times (Claude helps with the ones it can't tell), and shows it as Times.
const compactUndo = {}; // day -> until (ms)
const footMsg = {}; // day -> { text, until }: what Auto map or Compact had to say
let compactPointer = null; // the last pointer position over the Planner
const ICON_MAGIC = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.2l1.05 2.75L9.8 5 7.05 6.05 6 8.8 4.95 6.05 2.2 5l2.75-1.05z"/><path d="M9.6 8.4l.45 1.15 1.15.45-1.15.45-.45 1.15-.45-1.15L8 10l1.15-.45z"/></svg>';
function dayFoot(card, now) {
  if (S.settings.appMode === 'light' || !S.connected) return;
  const key = card.dataset.day;
  const isList = card.classList.contains('is-list');
  const msg = footMsg[key] && Date.now() < footMsg[key].until ? footMsg[key].text : null;
  const foot = el('div', 'su-day__foot');
  if (msg) {
    // What Auto map had to say (Claude unreachable, some didn't fit), for a few seconds.
    const n = el('span', 'su-compact su-automap is-note');
    n.innerHTML = ICON_MAGIC;
    n.append(el('span', null, msg));
    foot.append(n);
    return card.append(foot);
  }
  if (isList) {
    const loose = S.today.open.filter((t) => t.due === key && !planOf('g:' + t.id));
    if (!loose.length) return;
    const b = el('button', 'su-compact su-automap');
    b.innerHTML = ICON_MAGIC;
    b.append(el('span', null, 'Auto map'));
    b.title = 'Give these tasks a length from their type and lay them out in your work hours, in this order';
    b.addEventListener('click', async () => {
      b.disabled = true;
      b.classList.add('is-busy');
      b.lastChild.textContent = 'Mapping…';
      const r = await api.autoMap(key);
      const bits = [r.error, r.left ? `${r.left} didn’t fit` : null].filter(Boolean);
      if (bits.length) {
        footMsg[key] = { text: bits.join(' · '), until: Date.now() + 6e3 };
        setTimeout(() => renderSetup(), 6.1e3);
      }
      render();
    });
    foot.append(b);
  } else {
    const undo = Date.now() < (compactUndo[key] || 0);
    const ahead = S.today.open.some((t) => {
      const m = metaOf('g:' + t.id);
      return m.plan && !m.pinned && ld(new Date(m.plan.start)) === key && (key !== S.todayDate || Date.parse(m.plan.start) > now.getTime()) && !(S.current && S.current.googleId === t.id);
    });
    if (!ahead && !undo) return;
    const b = el('button', 'su-compact', undo ? 'Undo' : 'Compact');
    b.title = undo ? 'Put the tasks back where they were' : 'Close the gaps: move this day\'s tasks up, in order, within your work hours';
    b.addEventListener('click', async () => {
      b.disabled = true;
      const was = S.today.open.map((t) => (planOf('g:' + t.id) || {}).start).join();
      S = await api.planCompact(undo, key);
      const moved = S.today.open.map((t) => (planOf('g:' + t.id) || {}).start).join() !== was;
      compactUndo[key] = !undo && moved ? Date.now() + 10e3 : 0;
      if (compactUndo[key]) setTimeout(() => renderSetup(), 10.1e3);
      render();
    });
    foot.append(b);
  }
  // A list ends on its Add line: keep room under it so the pill never sits on it.
  if (isList) card.classList.add('has-foot');
  card.append(foot);
}
function nearCompact() {
  const p = compactPointer;
  const box = $('su-days').getBoundingClientRect();
  for (const foot of document.querySelectorAll('#su-days .su-day__foot')) {
    const card = foot.parentElement.getBoundingClientRect();
    const bottom = Math.min(card.bottom, box.bottom);
    const near = !!p && p.x >= Math.max(card.left, box.left) && p.x <= Math.min(card.right, box.right) && p.y <= bottom + 8 && p.y >= bottom - 72;
    const msg = footMsg[foot.parentElement.dataset.day];
    foot.classList.toggle('is-near', near || !!(msg && Date.now() < msg.until));
  }
}
document.addEventListener('pointermove', (e) => ((compactPointer = { x: e.clientX, y: e.clientY }), nearCompact()), { passive: true });
document.documentElement.addEventListener('mouseleave', () => ((compactPointer = null), nearCompact()));
$('su-days').addEventListener('scroll', nearCompact, { passive: true });

// A finished task's block: click or right-click → Not done (a mistaken tick).
function undoOn(blk, t) {
  if (!t) return;
  blk.classList.add('is-undoable');
  const open = (e) => reopenMenu(blk, t, e);
  blk.addEventListener('pointerdown', (e) => e.stopPropagation());
  blk.addEventListener('click', open);
  blk.addEventListener('contextmenu', open);
}
// Right-click a card on a day: the details panel's actions as a lean list
// (Flex's Map has no details panel; the Planner gets it too).
function blockMenu(blk, t, e) {
  e.preventDefault();
  e.stopPropagation();
  const p = planOf('g:' + t.id);
  const m = metaOf('g:' + t.id);
  const mins = (p && p.mins) || m.mins || 30;
  const nowIso = () => { const n = new Date(); n.setSeconds(0, 0); return n.toISOString(); };
  const running = S.current && S.current.googleId === t.id;
  const items = [];
  if (!running) items.push(['Start now', async () => { if (p || m.mins) S = await api.plan(t.id, { start: nowIso(), mins, now: true }); await startWithClaim(t.id); render(); }]);
  else items.push(['Stop', async () => ((S = await api.stop()), render())]);
  items.push(['Done', () => api.task('complete', t.id)]);
  if (!running) items.push(['Move to now', async () => ((S = await api.plan(t.id, { start: nowIso(), mins, now: true })), render())]);
  items.push(['Adjust time', () => adjustTime(t, { x: e.clientX, y: e.clientY })]);
  if (p) items.push(['Take off calendar', async () => ((S = await api.plan(t.id, null)), render())]);
  items.push(['Duplicate', () => openDuplicate(t)]);
  if (!setupMode && view !== 'setup') { if (feat('planner')) items.push(['Details', () => api.openSetup('today')]); }
  else {
    items.push(['Details', () => ((suSheet = { type: 'task', id: t.id }), renderSetup())]);
    // It, or everything picked with Ctrl + click, into Saved.
    const ids = suSel.has(t.id) ? [...suSel] : [t.id];
    if (ids.length > 1) items.push([`Edit ${ids.length} tasks`, () => bulkEdit({ x: e.clientX, y: e.clientY })]);
    items.push([ids.length > 1 ? `Save ${ids.length} tasks` : 'Save', () => saveNew({ ids }, ids.length > 1 ? 'Group' : t.title)]);
  }
  items.push(['Delete', async () => { if ((await deleteTask(t)) && suSheet && suSheet.id === t.id) (suSheet = null), render(); }]);
  openBlMenu(blk, items, { x: e.clientX, y: e.clientY });
  // Kept inside the scrolling box: moved up just enough that nothing is cut off.
  const box = blk.closest('.fx-scroll, .su-days');
  if (blMenu && box) {
    const mr = blMenu.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    const up = Math.min(mr.bottom - (br.bottom - 6), mr.top - (br.top + 6));
    if (up > 0) blMenu.style.top = parseFloat(blMenu.style.top) - up + 'px';
  }
}

// A task finished recently enough to still be in the lists (so it can be reopened).
const doneTask = (key) => [...(S.today.recent || []), ...(S.today.done || [])].find((x) => 'g:' + x.id === key) || null;

// Tasks finished on a past day (from the time log, so Google isn't needed).
function pastDone(d) {
  if (!logData || !logData.completions) return [];
  const a0 = d.getTime();
  const a1 = a0 + 86400e3;
  const seen = new Map();
  for (const c of logData.completions) {
    const t = Date.parse(c.at);
    if (t >= a0 && t < a1) seen.set(c.key, c); // the last tick wins
  }
  return [...seen.values()];
}

// A past day: what you finished (the real stretches you worked on it, or a
// tick at the time it was done), plus, with "Planned" on, the plan outlines.
function pastItems(d, key, px) {
  const items = [];
  const at = (ms) => Math.round((ms - d.getTime()) / 60e3);
  const done = pastDone(d);
  const doneKeys = new Set(done.map((c) => c.key));
  for (const c of done) {
    const segs = actualSessions(c.key, d);
    const worked = segs.reduce((x, g) => x + (g.end - g.start), 0);
    if (!segs.length) {
      const a = Math.max(at(Date.parse(c.at)) - 15, 0);
      const blk = el('div', 'su-block is-real is-done is-short is-tick');
      blk.style.top = px(a) + 'px';
      blk.style.height = '18px';
      blk.append(el('span', 't', c.title), el('span', 'w', `✓ ${hm(c.at)}`));
      blk.title = `${c.title}\nDone ${hm(c.at)}`;
      undoOn(blk, doneTask(c.key));
      items.push({ a, b: a + 23, nodes: [blk] });
      continue;
    }
    segs.forEach((g, gi) => {
      const len = g.end - g.start;
      const ga = at(g.start);
      const last = gi === segs.length - 1;
      const short = len <= 35 * 60e3;
      const blk = el('div', 'su-block is-real is-done' + (short ? ' is-short' : ''));
      blk.style.top = px(ga) + 'px';
      blk.style.height = Math.max((len / 60e3) * (HOUR / 60) - 2, 14) + 'px';
      const span = `${hm(g.start)}–${hm(g.end)}`;
      blk.append(el('span', 't', c.title), el('span', 'w', last ? (short ? `✓ ${hLen(worked / 60e3)}` : `${span} · ✓ ${hLen(worked / 60e3)}`) : `${span} · ${hLen(len / 60e3)}`));
      blk.title = `${c.title}\nWorked ${segs.map((x) => `${hm(x.start)}–${hm(x.end)}`).join(', ')} · ${hLen(worked / 60e3)}\nDone ${hm(c.at)}`;
      undoOn(blk, doneTask(c.key));
      items.push({ a: ga, b: Math.max(at(g.end), ga + 1), nodes: [blk] });
    });
  }
  if (pastPlans) {
    const plans = { ...((logData && logData.planLog && logData.planLog[key]) || {}) };
    // Still open, its plan left on that day: shown too, even if the log missed it.
    for (const t of S.today.open) {
      const p = planOf('g:' + t.id);
      if (p && ld(new Date(p.start)) === key && !plans['g:' + t.id]) plans['g:' + t.id] = { title: t.title, start: p.start, mins: p.mins };
    }
    for (const [k, p] of Object.entries(plans)) {
      const s = Date.parse(p.start);
      const pa = at(s);
      const hit = doneKeys.has(k);
      // Done: just the plan's outline behind what really happened.
      if (hit) {
        const g = el('div', 'su-planghost');
        g.style.top = px(pa) + 'px';
        g.style.height = Math.max(p.mins * (HOUR / 60) - 2, 6) + 'px';
        g.title = `${p.title}\nPlanned ${hm(s)}–${hm(s + p.mins * 60e3)} · ${hLen(p.mins)}`;
        items.push({ a: pa, b: pa, nodes: [g], placed: true, ghost: g });
        continue;
      }
      const blk = el('div', 'su-block is-plan is-pastplan' + (p.mins <= 30 ? ' is-short' : ''));
      blk.style.top = px(pa) + 'px';
      blk.style.height = Math.max(p.mins * (HOUR / 60) - 2, 16) + 'px';
      blk.append(el('span', 't', p.title), el('span', 'w', `${p.mins <= 20 ? hm(s) : `${hm(s)}–${hm(s + p.mins * 60e3)}`} · ${hLen(p.mins)}`));
      blk.title = `${p.title}\nPlanned ${hm(s)}–${hm(s + p.mins * 60e3)} · ${hLen(p.mins)}\nNot done this day`;
      items.push({ a: pa, b: pa + p.mins, nodes: [blk] });
    }
  }
  return items;
}

// ---------- Week: a day as a list (sketch the day before giving it times) ----------
const listDay = (key) => (S.settings.listDays || []).includes(key);
const ICON_CLOCK = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 1.5v9"/><rect x="4" y="2" width="6" height="3" rx="0.9"/><rect x="4" y="7" width="6" height="2.5" rx="0.9"/></svg>';
const ICON_LIST = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3h5.5M4.5 6h5.5M4.5 9h5.5"/><path d="M2 3h.01M2 6h.01M2 9h.01" stroke-width="1.8"/></svg>';
// Map / List for one day, in its header; shown with the pointer on the header.
function modeToggle(key, isList) {
  const w = el('div', 'su-mode');
  for (const [list, icon, label] of [[false, ICON_CLOCK, 'Times'], [true, ICON_LIST, 'List']]) {
    const b = el('button', 'su-mode__b');
    b.innerHTML = icon;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(list === isList));
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (list === isList) return;
      const days = (S.settings.listDays || []).filter((x) => x !== key && x >= S.todayDate);
      S = await api.updateSettings({ listDays: list ? [...days, key] : days });
      render();
    });
    w.append(b);
  }
  return w;
}
// The day's tasks: those with a time first (by time), then the rest set for
// that day, in list order. Drag one onto a day's times to place it, or here
// from the tray or another day to set it for this day.
function listCard(i, d, key, h0, h1, wide = false) {
  const timed = [];
  const loose = [];
  for (const t of S.today.open) {
    const p = planOf('g:' + t.id);
    if (p && ld(new Date(p.start)) === key) timed.push([t, p]);
    else if (!p && t.due === key) loose.push([t, null]);
  }
  timed.sort((x, y) => Date.parse(x[1].start) - Date.parse(y[1].start));
  const list = el('div', 'su-list');
  list.dataset.day = key;
  if (!wide) list.style.minHeight = (h1 - h0) * HOUR + 'px'; // lines up with the days beside it
  const ul = el('ul', 'su-list__rows');
  for (const [t, p] of [...timed, ...loose]) {
    const m = metaOf('g:' + t.id);
    const mins = p ? p.mins : m.mins || 30;
    const running = S.current && S.current.googleId === t.id;
    const li = el('li', 'su-list__row' + (running ? ' is-running' : ''));
    li.dataset.task = t.id;
    const ty = m.type && (S.taskTypes || []).find((x) => x.id === m.type);
    li.append(el('span', 'tm', p ? hm(new Date(p.start)) : ''), titleWithSeries(el('span', 't', t.title), t), el('span', 'w', (ty ? ty.name + ' · ' : '') + lenLabel(mins) + (m.repeat ? ' · ↻' : '')));
    li.title = t.title + (p ? `\n${hm(new Date(p.start))}–${hm(Date.parse(p.start) + p.mins * 60e3)}` : '') + ` · ${hLen(mins)}`;
    li.addEventListener('pointerdown', (e) => beginDrag(e, { kind: 'task', task: t, mode: p ? 'move' : 'new', mins, start: p && p.start, block: li }));
    ul.append(li);
  }
  const add = el('input', 'su-tasks__add su-list__add');
  add.type = 'text';
  add.maxLength = 300;
  add.placeholder = 'Add';
  add.dataset.day = key;
  add.addEventListener('pointerdown', (e) => e.stopPropagation());
  add.addEventListener('keydown', async (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return add.blur();
    if (e.key !== 'Enter' || !add.value.trim()) return;
    const title = add.value.trim();
    add.value = '';
    await api.task('add', 'day:' + key, title);
    setTimeout(() => { const again = document.querySelector(`.su-list__add[data-day="${key}"]`); if (again) again.focus(); }, 60);
  });
  list.append(ul, add);
  const card = el('section', 'su-day is-list' + (i === 0 ? ' is-today' : '') + (wide ? ' is-wide' : ''));
  card.dataset.day = key;
  const head = el('div', 'su-day__head');
  const name = el('span', 'su-day__name', i === 0 ? (wide ? `Today · ${shortDay.format(d)}` : 'Today') : i === 1 ? 'Tomorrow' : shortDay.format(d));
  const total = timed.reduce((x, [, p]) => x + p.mins, 0) + loose.reduce((x, [t]) => x + (metaOf('g:' + t.id).mins || 30), 0);
  if (total) name.title = `${timed.length + loose.length} tasks · ${hLen(total)}`;
  head.append(name, modeToggle(key, true));
  card.append(head, list);
  return card;
}

// One day column: structure bands, hours, now line, repeat previews, breaks,
// planned tasks (and, on Today, what you actually did beside them).
function dayCard(i, now, h0, h1, { wide, planner }) {
  const ds = S.settings.dayStructure;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + i);
  const key = ld(d);
  if (i >= 0 && (!wide || planner) && listDay(key)) return listCard(i, d, key, h0, h1, wide);
  const px = (min) => (min - h0 * 60) * (HOUR / 60);
  const span = (cls, fromMin, toMinute, label) => {
    const b = el('div', cls);
    b.style.top = px(Math.max(fromMin, h0 * 60)) + 'px';
    b.style.height = Math.max(0, px(Math.min(toMinute, h1 * 60)) - px(Math.max(fromMin, h0 * 60))) + 'px';
    if (label) b.append(el('span', null, label));
    return b;
  };
  const col = el('div', 'su-col');
  col.dataset.day = key;
  col.dataset.h0 = h0;
  col.style.height = (h1 - h0) * HOUR + 'px';
  // Click an empty spot: type a task right there (like a calendar).
  col.addEventListener('click', (e) => {
    if (suSel.size && !e.target.closest('.su-block')) return clearSel();
    if (suDraft || suDrag || Date.now() - suDragEnded < 500 || !feat('clickCreate') || e.target.closest('.su-block, .su-break, .su-actual, .su-draft, button')) return;
    if (S.settings.appMode === 'light' || !S.connected || i < 0) return;
    const y = e.clientY - col.getBoundingClientRect().top;
    const raw = h0 * 60 + (y / HOUR) * 60;
    const edge = snapEdge(col, raw, 0);
    const now = edge === null ? snapNow(col, raw) : null;
    const min = edge !== null ? edge : now !== null ? now : Math.min(Math.max(h0 * 60 + Math.floor(((y / HOUR) * 60) / 15) * 15, h0 * 60), h1 * 60 - 15);
    openDraft(col, d, min, px);
  });

  const day = dayOn(d);
  if (day) {
    if (day.off) col.append(span('su-off', h0 * 60, h1 * 60));
    else {
      col.append(span('su-off is-before', h0 * 60, toMin(day.start)), span('su-off is-after', toMin(day.end), h1 * 60));
      for (const [a, b, c] of day.work) {
        const w = span('su-work', toMin(a), toMin(b));
        if (c) w.dataset.tint = c;
        col.append(w);
      }
      for (const [a, b, n] of day.fixed || []) col.append(span('su-sbreak su-sfixed', toMin(a), toMin(b), n || 'fixed'));
    }
  }
  for (let h = h0; h <= h1; h++) {
    const line = el('div', 'su-hour');
    line.style.top = (h - h0) * HOUR + 'px';
    if (h > h0 && h < h1) line.append(el('span', null, hourFmt.format(new Date(2000, 0, 1, h)).replace(' ', '').toLowerCase()));
    col.append(line);
  }
  if (i === 0 && now.getHours() >= h0 && now.getHours() < h1) {
    const n = el('div', 'su-now');
    n.style.top = px(now.getHours() * 60 + now.getMinutes()) + 'px';
    col.append(n);
  }

  // Started without a plan for today: the running task shows as real work
  // (below), not in the slim lane.
  const runLoose = (() => {
    if (i !== 0 || !S.current || !S.current.googleId) return null;
    const t = S.today.open.find((x) => x.id === S.current.googleId);
    const p = t && planOf('g:' + t.id);
    return t && !(p && ld(new Date(p.start)) === key) ? t : null;
  })();
  // Today (wide): what you actually did, as a slim lane on the right.
  if (wide && logData) {
    const sod = d.getTime();
    const plannedKeys = new Set([...S.today.open, ...S.today.done].filter((t) => { const p = planOf('g:' + t.id); return p && ld(new Date(p.start)) === key; }).map((t) => 'g:' + t.id));
    if (runLoose) plannedKeys.add('g:' + runLoose.id);
    const lane = [...logData.sessions, ...(logData.open ? [{ ...logData.open, end: new Date().toISOString() }] : [])].filter(
      (s) => s.key !== 'idle' && !plannedKeys.has(s.key) && Date.parse(s.end) > sod && Date.parse(s.start) < sod + 86400e3
    );
    for (const s of lane) {
      const a = new Date(Math.max(Date.parse(s.start), sod));
      const mins = (Date.parse(s.end) - a.getTime()) / 60e3;
      if (mins < 1) continue;
      const b = el('div', 'su-actual' + (s.key.startsWith('hold:') ? ' is-hold' : ''));
      b.style.top = px(a.getHours() * 60 + a.getMinutes()) + 'px';
      b.style.height = Math.max(mins * (HOUR / 60), 2) + 'px';
      b.title = `${s.key.startsWith('hold:') ? 'Hold: ' : ''}${s.title} · ${hm(a)}–${hm(s.end)} · ${dur(mins * 60e3)}`;
      col.append(b);
    }
  }

  let total = 0;
  const ghosted = []; // repeating tasks previewed on this day
  let dayEnd = 0; // when the day's plan (or work running past it) ends
  for (const t of i < 0 ? [] : S.today.open) {
    const m = metaOf('g:' + t.id);
    if (!m.repeat || !m.plan) continue;
    const s = new Date(m.plan.start);
    // Future copies follow the kept pattern, wherever this one was moved to.
    const b = m.base || {};
    if (b.at === null || key <= ld(s) || !window.Plan.repeatsOn(b.day || ld(s), m.repeat, key)) continue;
    const [gh, gm] = b.at ? b.at.split(':').map(Number) : [s.getHours(), s.getMinutes()];
    const g = el('div', 'su-block is-ghost' + ((b.mins || m.plan.mins) <= 30 ? ' is-short' : ''));
    g.style.top = px(gh * 60 + gm) + 'px';
    g.style.height = Math.max((b.mins || m.plan.mins) * (HOUR / 60) - 2, 16) + 'px';
    g.append(el('span', 't', b.title || t.title), el('span', 'w', '↻ ' + repeatLabel(m.repeat, ld(s))));
    col.append(g);
    ghosted.push({ title: b.title || t.title, at: hhmmOf(gh * 60 + gm) });
  }
  // What's saved for this weekday, until it's added (the day before).
  for (const sv of i < 0 ? [] : S.saved || []) {
    if (!window.Saved.runsOn(sv, key)) continue;
    for (const it of window.Saved.missing(sv.items, ghosted)) {
      if (!it.at) continue;
      const g = el('div', 'su-block is-ghost' + (it.mins <= 30 ? ' is-short' : ''));
      g.style.top = px(toMin(it.at)) + 'px';
      g.style.height = Math.max(it.mins * (HOUR / 60) - 2, 16) + 'px';
      g.append(el('span', 't', it.title), el('span', 'w', '↻ ' + sv.name));
      col.append(g);
    }
  }
  // Planned tasks. Not started: the plan as a dashed outline you can drag.
  // Started, not done: the same block, filling from the top as time is worked
  // on it (a flat fill, the share of the plan used). Done: one solid card per
  // stretch really worked. Cards that overlap sit side by side, like a calendar.
  const dayWin = workWindows(d);
  const gaps = dayGaps(d);
  const items = []; // { a, b (minutes), nodes }
  const at = (ms) => { const x = new Date(ms); return Math.round((x.getTime() - d.getTime()) / 60e3); };
  if (i < 0)
    for (const it of pastItems(d, key, px)) {
      if (it.ghost) col.append(it.ghost); // full width, outside the lanes
      else items.push(it);
    }
  for (const t of i < 0 ? [] : [...S.today.open, ...S.today.done.map((x) => ({ ...x, done: true }))]) {
    const p = planOf('g:' + t.id);
    if (!p || ld(new Date(p.start)) !== key) continue;
    total += p.mins;
    dayEnd = Math.max(dayEnd, new Date(p.start).getTime() + p.mins * 60e3);
    const s = new Date(p.start);
    const pEnd = s.getTime() + p.mins * 60e3;
    const m = metaOf('g:' + t.id);
    const segs = actualSessions('g:' + t.id, d);
    const real = segs.length ? { start: segs[0].start, end: segs[segs.length - 1].end, live: segs.some((g) => g.live) } : null;
    const running = S.current && S.current.googleId === t.id;
    const pa = at(s.getTime());
    const pb = pa + p.mins;
    if (!real || !t.done) {
      const offHours = !t.done && outsideWork(dayWin, pa, pb);
      const blk = el('div', 'su-block is-plan' + (running ? ' is-running' : '') + (p.mins <= 30 ? ' is-short' : '') + (t.done ? ' is-done' : '') + (offHours ? ' is-off' : ''));
      Object.assign(blk.dataset, { a: pa, b: pb, task: t.id });
      blk.style.top = px(pa) + 'px';
      blk.style.height = Math.max(p.mins * (HOUR / 60) - 2, 16) + 'px';
      const span = (p.mins <= 20 ? hm(s) : `${hm(s)}–${hm(pEnd)}`) + ` · `;
      blk.title = `${t.title}\n${hm(s)}–${hm(pEnd)} · ${hLen(p.mins)}` + (offHours ? '\nOutside your work hours (Day structure).' : '');
      let len = hLen(p.mins);
      if (real && !t.done) {
        // Time worked so far fills the plan from the top; past the plan it's full.
        const worked = segs.reduce((x, g) => x + (g.end - g.start), 0);
        const over = worked - p.mins * 60e3;
        const fill = el('div', 'su-fill' + (S.settings.colorTime && over > 60e3 ? ' is-over' : ''));
        fill.style.height = Math.min(100, (worked / (p.mins * 60e3)) * 100) + '%';
        blk.prepend(fill);
        blk.classList.add('is-started');
        len = over > 60e3 ? `${hLen(worked / 60e3)} · ${hLen(over / 60e3)} over` : `${hLen(worked / 60e3)} of ${hLen(p.mins)}`;
        blk.title += `\nWorked ${segs.map((x) => `${hm(x.start)}–${x.live ? 'now' : hm(x.end)}`).join(', ')} · ${hLen(worked / 60e3)}`;
      }
      blk.append(titleWithSeries(el('span', 't', t.title), t), el('span', 'w', span + len + (m.repeat ? ' · ↻' : '') + (offHours ? ' · off hours' : '')));
      // Runs into a gap (a break, or between work blocks): Split on hover cuts
      // it there and moves the rest to after the gap, as a second task.
      const gap = !t.done && !running ? gapIn(gaps, pa, pb) : null;
      if (gap) {
        const sp = el('button', 'su-cut', 'Remove gap');
        sp.title = `Cut it at ${hm(d.getTime() + gap[0] * 60e3)}; the rest moves to ${hm(d.getTime() + gap[1] * 60e3)} as a second part`;
        sp.addEventListener('pointerdown', (e) => e.stopPropagation());
        sp.addEventListener('click', async (e) => {
          e.stopPropagation();
          blk.classList.add('is-busy');
          const r = await api.split(t.id, new Date(d.getTime() + gap[0] * 60e3).toISOString(), new Date(d.getTime() + gap[1] * 60e3).toISOString());
          if (r && r.error) blk.classList.remove('is-busy');
        });
        // It sits just inside the gap part of the block, clear of the title.
        sp.style.top = Math.max(2, Math.min((gap[0] - pa) * (HOUR / 60) + 5, (pb - pa) * (HOUR / 60) - 20)) + 'px';
        blk.append(sp);
      }
      if (t.done) undoOn(blk, t);
      if (!t.done) {
        blk.addEventListener('contextmenu', (e) => blockMenu(blk, t, e));
        blk.append(el('span', 'h'));
        if (suSel.has(t.id)) blk.classList.add('is-selected');
        blk.addEventListener('pointerdown', (e) => {
          if (e.target.closest('.su-cut')) return;
          if ((e.ctrlKey || e.metaKey) && e.button === 0 && !running) {
            e.preventDefault();
            e.stopPropagation();
            return toggleSel(t.id);
          }
          // Dragging one of a group moves the group; anything else starts over.
          const group = suSel.has(t.id) && suSel.size > 1 && !e.target.classList.contains('h');
          if (!group) clearSel();
          beginDrag(e, { kind: 'task', task: t, mode: e.target.classList.contains('h') ? 'resize' : 'move', mins: p.mins, start: p.start, block: blk, group });
        });
      }
      items.push({ a: pa, b: pb, nodes: [blk] });
      continue;
    }
    // Done: one solid card per stretch you really worked on it; the title and
    // the totals sit on the last one. Colour follows the running total: neutral
    // until the planned time is used up, then a fade into red.
    const worked = segs.reduce((x, g) => x + (g.end - g.start), 0);
    const planMs = p.mins * 60e3;
    const overMs = worked - planMs;
    const under = S.settings.colorTime && worked < planMs * 0.8;
    const tail = hLen(worked / 60e3) + (overMs > 60e3 ? ` · ${hLen(overMs / 60e3)} over` : ` of ${hLen(p.mins)}`);
    let before = 0;
    segs.forEach((g, gi) => {
      const len = g.end - g.start;
      const ga = at(g.start);
      const last = gi === segs.length - 1;
      const short = len <= 35 * 60e3;
      const blk = el('div', 'su-block is-real is-done' + (short ? ' is-short' : '') + (under ? ' is-under' : ''));
      Object.assign(blk.dataset, { a: ga, b: Math.max(at(g.end), ga + 1), task: t.id });
      blk.style.top = px(ga) + 'px';
      blk.style.height = Math.max((len / 60e3) * (HOUR / 60) - 2, 14) + 'px';
      if (S.settings.colorTime && before + len > planMs + 60e3) {
        const from = Math.max(0, Math.min(100, ((planMs - before) / len) * 100));
        blk.style.background = `linear-gradient(to bottom, #2F2F2F 0%, #2F2F2F ${from}%, #592F2C 100%)`;
      }
      before += len;
      const span = `${hm(g.start)}–${hm(g.end)}`;
      blk.append(titleWithSeries(el('span', 't', t.title), t), el('span', 'w', last ? (short ? tail : `${span} · ${tail}`) : `${span} · ${hLen(len / 60e3)}`));
      blk.title = `${t.title}\nPlanned ${hm(s)}–${hm(pEnd)} · ${hLen(p.mins)}\nWorked ${segs.map((x) => `${hm(x.start)}–${hm(x.end)}`).join(', ')} · ${hLen(worked / 60e3)}`;
      undoOn(blk, t);
      items.push({ a: ga, b: Math.max(at(g.end), ga + 1), nodes: [blk] });
    });
  }
  // The running unplanned task: one solid card per stretch worked on it today.
  if (runLoose) {
    const t = runLoose;
    const segs = actualSessions('g:' + t.id, d);
    const worked = segs.reduce((x, g) => x + (g.end - g.start), 0);
    segs.forEach((g, gi) => {
      const len = g.end - g.start;
      const ga = at(g.start);
      const short = len <= 35 * 60e3;
      const blk = el('div', 'su-block is-real is-loose' + (g.live ? ' is-live is-running' : '') + (short ? ' is-short' : ''));
      Object.assign(blk.dataset, { a: ga, b: Math.max(at(g.end), ga + 1), task: t.id });
      blk.style.top = px(ga) + 'px';
      blk.style.height = Math.max((len / 60e3) * (HOUR / 60) - 2, 14) + 'px';
      const span = `${hm(g.start)}–${g.live ? 'now' : hm(g.end)}`;
      const tail = gi === segs.length - 1 ? 'so far ' + hLen(worked / 60e3) : hLen(len / 60e3);
      blk.append(titleWithSeries(el('span', 't', t.title), t), el('span', 'w', short ? tail : `${span} · ${tail}`));
      blk.title = `${t.title}\nWorked ${segs.map((x) => `${hm(x.start)}–${x.live ? 'now' : hm(x.end)}`).join(', ')} · ${hLen(worked / 60e3)}`;
      blk.addEventListener('contextmenu', (e) => blockMenu(blk, t, e));
      items.push({ a: ga, b: Math.max(at(g.end), ga + 1), nodes: [blk] });
    });
  }
  for (const n of col.querySelectorAll('.su-block.is-break, .su-block.is-ghost')) {
    const a = h0 * 60 + parseFloat(n.style.top) / (HOUR / 60);
    items.push({ a, b: a + (parseFloat(n.style.height) + 2) / (HOUR / 60), nodes: [n], placed: true });
  }
  // Lanes: overlapping cards share the width.
  items.sort((x, y) => x.a - y.a || y.b - x.b);
  let group = [];
  let groupEnd = -1;
  const flush = () => {
    const lanes = [];
    for (const it of group) {
      let l = lanes.findIndex((end) => end <= it.a);
      if (l < 0) l = lanes.length;
      lanes[l] = it.b;
      it.lane = l;
    }
    // One column (Features): never side by side. Plans don't overlap; where real
    // work runs over into the next block, the later card sits on top.
    const n = feat('oneColumn') ? 1 : lanes.length;
    const gutter = wide ? 14 : 0;
    let reach = -1; // one column: how far the cards above reach
    for (const it of group) {
      const over = n === 1 && it.a < reach;
      reach = Math.max(reach, it.b);
      for (const node of it.nodes) {
        if (over && node.classList.contains('su-block')) node.classList.add('is-over'); // solid, so the one under doesn't show through
        if (n > 1) {
          node.style.left = `calc((100% - ${gutter}px) * ${it.lane / n})`;
          node.style.width = `calc((100% - ${gutter}px) / ${n} - 3px)`;
          node.style.right = 'auto';
        }
        if (!it.placed) col.append(node);
      }
    }
    group = [];
  };
  for (const it of items) {
    if (group.length && it.a >= groupEnd) flush();
    group.push(it);
    groupEnd = Math.max(groupEnd, it.b);
  }
  if (group.length) flush();

  const card = el('section', 'su-day' + (i === 0 ? ' is-today' : '') + (i < 0 ? ' is-past' : '') + (wide ? ' is-wide' : ''));
  card.dataset.day = key;
  const head = el('div', 'su-day__head');
  const name = i === 0 ? (wide ? `Today · ${shortDay.format(d)}` : 'Today') : i === 1 ? 'Tomorrow' : i === -1 ? 'Yesterday' : shortDay.format(d);
  // The day at a glance: how much is planned and when it ends.
  // Just the day's name; how much is planned shows on hover (no extra line).
  const nameEl = el('span', 'su-day__name', name);
  if (total) nameEl.title = `${hLen(total)} planned · ends ${hm(dayEnd)}`;
  head.append(nameEl);
  if (i >= 0 && (!wide || planner)) head.append(modeToggle(key, false));
  if (i < 0) {
    const planned = Object.keys((logData && logData.planLog && logData.planLog[key]) || {}).length;
    const done = pastDone(d).length;
    if (done) nameEl.title = `${done} done`;
    if (planned) {
      const b = el('button', 'su-pastplan', 'Planned');
      b.setAttribute('aria-pressed', String(pastPlans));
      b.title = `${planned} planned`;
      b.addEventListener('click', () => {
        pastPlans = !pastPlans;
        try { localStorage.setItem('pastPlans', pastPlans ? '1' : '0'); } catch {}
        renderSetup();
      });
      head.append(b);
    }
  }
  card.append(head, col);
  return card;
}

// Today's time so far: focused / idle / hold, the sessions, and the first start.
function todayTotals() {
  const sod = new Date();
  sod.setHours(0, 0, 0, 0);
  const sessions = logData
    ? [...logData.sessions, ...(logData.open ? [{ ...logData.open, end: new Date().toISOString() }] : [])]
        .filter((s) => Date.parse(s.end) > sod.getTime())
        .map((s) => ({ ...s, ms: Date.parse(s.end) - Math.max(Date.parse(s.start), sod.getTime()) }))
    : [];
  const sum = (f) => sessions.filter(f).reduce((n, s) => n + s.ms, 0);
  const work = sessions.filter((s) => s.key !== 'idle');
  return {
    sessions,
    focused: sum((s) => s.key !== 'idle' && !s.key.startsWith('hold:')),
    idle: sum((s) => s.key === 'idle'),
    hold: sum((s) => s.key.startsWith('hold:')),
    first: work.length ? Math.min(...work.map((s) => Math.max(Date.parse(s.start), sod.getTime()))) : null,
  };
}

// Today tab: how the day's time has gone so far, and what's left.
function todaySummary() {
  const box = el('aside', 'su-summary');
  const { sessions, focused, idle, hold } = todayTotals();
  const planned = [...S.today.open, ...S.today.done].filter((t) => {
    const p = planOf('g:' + t.id);
    return p && ld(new Date(p.start)) === S.todayDate;
  });
  const plannedDone = planned.filter((t) => S.today.done.some((x) => x.id === t.id)).length;

  box.append(el('span', 'label', 'So far'), el('div', 'su-big', dur(focused) + ' focused'));
  const stats = el('div', 'su-stats');
  for (const [k, v] of [
    ['Idle', dur(idle)],
    ['Hold', dur(hold)],
    ['Done', String(S.today.done.length)],
    ['Planned', planned.length ? `${plannedDone}/${planned.length}` : '—'],
  ]) {
    const s = el('div', 'su-stat');
    s.append(el('span', 'v', v), el('span', 'k', k));
    stats.append(s);
  }
  box.append(stats);

  // Where the time went: focused + hold + idle as one bar, then by task.
  const total = focused + hold + idle || 1;
  const bar = el('div', 'su-split');
  for (const [cls, ms] of [['f', focused], ['h', hold], ['i', idle]]) {
    const seg = el('span', cls);
    seg.style.width = (ms / total) * 100 + '%';
    bar.append(seg);
  }
  box.append(bar);
  const byTask = new Map();
  for (const s of sessions.filter((x) => x.key !== 'idle')) byTask.set(s.key, { title: s.title, ms: ((byTask.get(s.key) || {}).ms || 0) + s.ms, hold: s.key.startsWith('hold:') });
  const top = [...byTask.values()].sort((a, b) => b.ms - a.ms).slice(0, 6);
  if (top.length) {
    const list = el('ul', 'su-by');
    for (const g of top) {
      const li = el('li');
      li.append(el('span', 't', (g.hold ? 'Hold: ' : '') + g.title), el('span', 'd', dur(g.ms)));
      list.append(li);
    }
    box.append(el('span', 'label', 'By task'), list);
  }

  // What's left today, in order.
  const left = S.today.open.filter((t) => scheduled(t));
  box.append(el('span', 'label', left.length ? `Left today · ${left.length}` : 'Left today'));
  if (!left.length) box.append(el('p', 'hint', 'Nothing left for today.'));
  const ul = el('ul', 'su-left');
  for (const t of left.slice(0, 8)) {
    const li = el('li');
    const p = planOf('g:' + t.id);
    const g = goalOf('g:' + t.id);
    li.append(titleWithSeries(el('span', 't', t.title), t), el('span', 'd', p ? hm(p.start) : g ? 'by ' + hm(g) : ''));
    li.addEventListener('click', () => ((suSheet = { type: 'task', id: t.id }), renderSetup()));
    ul.append(li);
  }
  box.append(ul);
  return box;
}

// Click a task's name to rename it in place (Enter saves, Escape cancels).
function renameOnClick(name, t) {
  name.title = 'Click to rename';
  name.addEventListener('click', (e) => {
    e.stopPropagation();
    inlineEdit(name, t.title, 1024, async (v) => {
      if (v && v !== t.title) {
        const also = await askDups(t);
        if (!also) return;
        name.textContent = v;
        if (also.length) S = await api.taskDetail(t.id, { title: v, also });
        else await api.task('rename', t.id, v);
      }
    });
  });
}

// Swap a node for a one-line input; save(value) on Enter or blur.
function inlineEdit(node, value, max, save, placeholder = '') {
  const input = el('input', 'su-tasks__edit');
  input.type = 'text';
  input.maxLength = max;
  input.value = value || '';
  input.placeholder = placeholder;
  let finished = false;
  const finish = async (ok) => {
    if (finished) return;
    finished = true;
    input.replaceWith(node);
    if (ok) await save(input.value.trim());
    render();
  };
  input.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter') finish(true);
    if (ev.key === 'Escape') finish(false);
  });
  input.addEventListener('click', (ev) => ev.stopPropagation());
  input.addEventListener('blur', () => finish(true));
  node.replaceWith(input);
  input.focus();
  input.select();
}

// Tasks tab: every open task in your list, as a plain list. Tick to finish,
// click for details; finished today sit faded at the bottom.
function tasksList(opts = {}) {
  const box = el('div', 'su-tasks');
  const ul = el('ul', 'su-tasks__list');
  const when = (t) => {
    const p = planOf('g:' + t.id);
    if (p) {
      const d = ld(new Date(p.start));
      const day = d === S.todayDate ? 'Today' : shortDay.format(new Date(p.start));
      return `${day} ${hm(p.start)} · ${hLen(p.mins)}`;
    }
    if (t.due) return t.due === S.todayDate ? 'Today' : t.due < S.todayDate ? 'Overdue' : shortDay.format(new Date(t.due + 'T12:00:00'));
    return '';
  };
  // Running or finished: minutes spent today, then when it started: 47m [03:22 PM].
  const worked = (t) => {
    if (!logData) return '';
    const sod = new Date().setHours(0, 0, 0, 0);
    const key = 'g:' + t.id;
    const all = [...logData.sessions, ...(logData.open && logData.open.key === key ? [{ ...logData.open, end: null }] : [])].filter(
      (x) => x.key === key && (x.end ? Date.parse(x.end) : Date.now()) > sod
    );
    if (!all.length) return '';
    const first = Math.min(...all.map((x) => Math.max(Date.parse(x.start), sod)));
    const ms = all.reduce((a, x) => a + ((x.end ? Date.parse(x.end) : Date.now()) - Math.max(Date.parse(x.start), sod)), 0);
    return `${Math.max(1, Math.round(ms / 60e3))}m [${hm(first)}]`; // minutes spent [started]
  };
  const row = (t, done) => {
    const li = el('li', done ? 'is-done' : S.current && S.current.googleId === t.id ? 'is-running' : '');
    const check = el('button', 'check');
    check.setAttribute('aria-label', done ? 'Not done' : 'Done');
    check.addEventListener('click', async (e) => {
      e.stopPropagation();
      li.classList.add('is-busy');
      await api.task(done ? 'reopen' : 'complete', t.id);
    });
    const m = metaOf('g:' + t.id);
    const name = titleWithSeries(el('span', 't', t.title), t);
    // Running or finished: real time on it (minutes [first start]); others: planned/due.
    const active = done || (S.current && S.current.googleId === t.id);
    // Priority: the task's place in its list (1 = first). Finishing one moves
    // the rest up; a new task starts last. Click the number to give it another.
    const n = el('span', 'su-tasks__n', done || t === runT ? '' : String(rankOf(t)));
    if (!done && movable.includes(t)) {
      n.title = 'Priority · click to change';
      n.classList.add('is-edit');
      n.addEventListener('click', (e) => (e.stopPropagation(), editRank(n, t)));
    }
    // View: the title, then the task's next steps under it.
    let mainCol = name;
    if (opts.inMain && !done) {
      mainCol = el('div', 'su-tasks__main');
      const line = el('div', 'su-tasks__line');
      line.append(name);
      const pill = timePill(t);
      if (pill) line.append(pill);
      if (pill && pill.classList.contains('is-late')) li.classList.add('is-late');
      mainCol.append(line);
      const st = feat('items') && stepsEl(t, opts.steps);
      if (st) mainCol.append(st);
    }
    // With the time in its pill, the right side keeps just the length.
    const tp = opts.inMain && !done && planOf('g:' + t.id);
    const today = tp && new Date(tp.start).toDateString() === new Date().toDateString();
    li.append(n, check, mainCol, el('span', 'd', (m.repeat ? '↻ ' : '') + ((active && worked(t)) || (today ? hLen(tp.mins) : when(t)))));
    if (opts.inMain && !done) renameOnClick(name, t);
    if (!done && opts.board) pickable(li, t);
    if (!done) li.addEventListener('contextmenu', (e) => !e.target.closest('input') && dropMenu(name, t, e, opts.inMain ? mainCol : null));
    if (done) {
      const x = el('button', 'act su-tasks__clear', '×');
      x.title = 'Clear (stays completed in Google Tasks)';
      x.addEventListener('click', async (e) => {
        e.stopPropagation();
        li.classList.add('is-busy');
        S = await api.clearDone(t.id);
        render();
      });
      li.append(x);
    }
    if (!done && t !== runT && movable.includes(t)) {
      // A small grip in the left margin (on hover): drag it to reorder.
      const grip = el('span', 'su-tasks__grip');
      grip.title = 'Drag to move';
      grip.innerHTML = '<svg viewBox="0 0 6 10"><circle cx="1.2" cy="1.2" r="1"/><circle cx="4.8" cy="1.2" r="1"/><circle cx="1.2" cy="5" r="1"/><circle cx="4.8" cy="5" r="1"/><circle cx="1.2" cy="8.8" r="1"/><circle cx="4.8" cy="8.8" r="1"/></svg>';
      if (!opts.board) grip.addEventListener('pointerdown', (e) => beginRowDrag(e, li, ul, movable.filter((x) => x !== runT)));
      grip.addEventListener('click', (e) => e.stopPropagation());
      li.dataset.id = t.id;
      li.prepend(grip);
    }
    if (opts.inMain) {
      // On View: a quiet Start on hover instead of the details panel.
      // The running one gets Stop instead: back in the queue, not done.
      if (!done) {
        const running = S.current && S.current.googleId === t.id;
        const go = el('button', 'act su-tasks__start', running ? 'Stop' : 'Start');
        go.addEventListener('click', async (e) => (e.stopPropagation(), running ? ((S = await api.stop()), render()) : startWithClaim(t.id)));
        li.append(go);
      }
    } else if (!done) li.addEventListener('click', () => ((suSheet = { type: 'task', id: t.id }), renderSetup()));
    return li;
  };
  // Tasks with a time sort by that time, so only the rest can be moved.
  const only = opts.only || null; // one list (View's tab)
  // View's day filter (corner pill): open tasks by day; done ones hide on Tomorrow.
  const tab = opts.flex ? opts.day || 'all' : opts.inMain ? dayTab() : 'all'; // Flex's Tasks: its own setting
  const inTab = (t) => tab === 'all' || (tab === 'today' ? taskDay(t) === S.todayDate : taskDay(t) === tomorrowKey());
  const inOnly = (t) => !only || (t.list || S.mainListId) === only;
  // Every task keeps its place in the list, timed or not; a time only adds
  // its pill. So all of them can be reordered.
  const movable = S.today.open.filter(inOnly);
  // View: the task you started sits on its own at the top (Now), highlighted.
  const runId = opts.inMain && S.current && S.current.googleId;
  const runT = runId ? S.today.open.find((t) => t.id === runId && inOnly(t)) || null : null;
  const notRun = (t) => t !== runT;
  const listOf = (t) => t.list || S.mainListId;
  const rankOf = (t) => S.today.open.filter((x) => listOf(x) === listOf(t)).indexOf(t) + 1;
  // Type a new priority: the task moves there (among the ones without a time).
  const editRank = (n, t) => {
    const inp = el('input', 'su-tasks__nin');
    Object.assign(inp, { type: 'text', inputMode: 'numeric', maxLength: 3, value: String(rankOf(t)) });
    let fin = false;
    const finish = (save) => {
      if (fin) return;
      fin = true;
      const want = parseInt(inp.value, 10);
      inp.replaceWith(n);
      if (!save || !want || want === rankOf(t)) return render();
      const peers = S.today.open.filter((x) => listOf(x) === listOf(t));
      const mv = movable.filter((x) => listOf(x) === listOf(t));
      const fixedBefore = peers.slice(0, want - 1).filter((x) => x !== t && !mv.includes(x)).length;
      const ids = mv.map((x) => x.id).filter((x) => x !== t.id);
      const to = Math.min(Math.max(want - 1 - fixedBefore, 0), ids.length);
      ids.splice(to, 0, t.id);
      const byId = new Map(S.today.open.map((x) => [x.id, x]));
      const moved = new Set(ids);
      const slots = S.today.open.map((x, i) => (moved.has(x.id) ? i : -1)).filter((i) => i >= 0);
      const next = S.today.open.slice();
      slots.forEach((i, k) => (next[i] = byId.get(ids[k])));
      S.today.open = next;
      const previous = to > 0 ? ids[to - 1] : null;
      moveQueue = moveQueue.then(() => api.task('move', t.id, previous)).catch(() => {});
      render();
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    inp.addEventListener('blur', () => finish(true));
    inp.addEventListener('click', (e) => e.stopPropagation());
    n.replaceWith(inp);
    inp.focus();
    inp.select();
  };
  const add = el('input', 'su-tasks__add');
  add.type = 'text';
  add.maxLength = 300;
  add.placeholder = 'Add a task';
  add.dataset.list = only || '';
  if (!S.connected) ul.append(el('li', 'empty', 'Connect Google Tasks in Settings to see your list here.'));
  // Finished in the last 24 hours follow straight on (they clear by themselves
  // a day later; the corner button clears them all now).
  const recent = tab === 'tomorrow' ? [] : S.today.recent || S.today.done;
  const extra = only ? [] : (S.settings.extraLists || []).filter((x) => x && x !== S.mainListId);
  // Add a task: a row right after the open tasks, where the new one will land.
  const addRow = () => {
    const li = el('li', 'su-tasks__addrow');
    li.append(add);
    return li;
  };
  if (only) {
    for (const t of S.today.open.filter(inOnly).filter(notRun).filter(inTab)) ul.append(row(t, false));
    ul.append(addRow());
    for (const t of recent.filter(inOnly)) ul.append(row(t, true));
  } else if (!extra.length) {
    for (const t of S.today.open.filter(notRun).filter(inTab)) ul.append(row(t, false));
    ul.append(addRow());
    for (const t of recent) ul.append(row(t, true));
  } else {
    // Several Google lists: one plain section per list, each with its own add field.
    const names = Object.fromEntries((S.googleLists || []).map((l) => [l.id, l.title]));
    const inList = (t, id) => (t.list || S.mainListId) === id;
    for (const id of [S.mainListId, ...extra].filter((x) => !opts.lists || opts.lists.includes(x))) { // Flex Tasks: the lists picked
      ul.append(el('li', 'su-tasks__sec', id === S.mainListId ? S.settings.listName || names[id] || 'Tasks' : names[id] || 'List'));
      for (const t of S.today.open.filter((x) => inList(x, id) && notRun(x) && inTab(x))) ul.append(row(t, false));
      const li = el('li', 'su-tasks__addrow');
      const inp = el('input', 'su-tasks__add');
      inp.type = 'text';
      inp.maxLength = 300;
      inp.placeholder = 'Add a task';
      inp.addEventListener('keydown', async (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') return inp.blur();
        if (e.key !== 'Enter' || !inp.value.trim()) return;
        const title = inp.value.trim();
        inp.value = '';
        const day = tab === 'today' ? todayKey() : tab === 'tomorrow' ? tomorrowKey() : null;
        await api.task('add', 'list:' + id + (day ? '|' + day : ''), title);
      });
      li.append(inp);
      ul.append(li);
      for (const t of recent.filter((x) => inList(x, id))) ul.append(row(t, true));
    }
  }
  add.addEventListener('keydown', async (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return add.blur();
    if (e.key !== 'Enter' || !add.value.trim()) return;
    const title = add.value.trim();
    add.value = '';
    // On View's Today / Tomorrow, a new task takes that day, so it stays in view.
    const day = tab === 'today' ? todayKey() : tab === 'tomorrow' ? tomorrowKey() : null;
    const lst = only ? 'list:' + only : ''; // this list, whatever Settings → New tasks says
    await api.task('add', lst || day ? lst + (lst && day ? '|' : '') + (day || '') : null, title);
    setTimeout(() => { const again = document.querySelector(`.su-tasks__add[data-list="${CSS.escape(only || '')}"]`) || document.querySelector('.su-tasks__add'); if (again) again.focus(); }, 60);
  });
  if (runT) {
    const sec = el('section', 'su-nowsec');
    const h = el('div', 'bl-head');
    h.append(el('span', 'bl-head__name', 'Now'));
    const nl = el('ul', 'su-tasks__list su-nowlist');
    nl.append(row(runT, false));
    sec.append(h, nl);
    box.append(sec);
  }
  box.append(ul);
  return box;
}

// Tasks tab: one column per list shown, side by side (scrolls sideways), and
// every Google list on a rail at the left to turn on or off. The lists turned
// on are the ones One Focus shows everywhere (Settings → Lists); the main list
// stays on.
function tasksBoard() {
  if (!S.connected) return tasksList();
  const box = el('div', 'su-board');
  const shown = shownLists();
  const on = new Set(shown.map((l) => l.id));
  const all = S.googleLists || [];
  const overdue = overdueTasks();
  const archived = S.archived || [];
  {
    const rail = el('nav', 'su-board__rail');
    // Overdue and Archive: their own columns, there only when they hold something.
    for (const [k, name, n] of [['overdue', 'Overdue', overdue.length], ['archive', 'Archive', archived.length]]) {
      if (!n) continue;
      const b = el('button', 'su-board__pick su-board__side');
      b.setAttribute('aria-pressed', String(sideOn(k)));
      b.append(el('span', 'su-board__name', name), el('span', 'su-board__n', String(n)));
      b.addEventListener('click', () => {
        const next = !sideOn(k);
        try { localStorage.setItem('of-side-' + k, next ? '1' : '0'); } catch {}
        renderSetup();
        const col = next && document.querySelector('.su-board__col.od[data-side="' + k + '"]');
        if (col) col.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      });
      rail.append(b);
    }
    for (const l of all) {
      const main = l.id === S.mainListId;
      const b = el('button', 'su-board__pick');
      b.setAttribute('aria-pressed', String(on.has(l.id)));
      if (main) b.setAttribute('aria-disabled', 'true'), (b.title = 'Main list');
      b.append(el('span', 'su-board__name', l.title), el('span', 'su-board__box'));
      b.addEventListener('click', async () => {
        if (main) return;
        const next = new Set(on);
        if (next.has(l.id)) next.delete(l.id);
        else next.add(l.id);
        // Main first, the rest in account order (as Settings → Lists does).
        const ordered = [S.mainListId, ...all.map((x) => x.id).filter((x) => next.has(x) && x !== S.mainListId)];
        S = await api.updateSettings({ showLists: ordered });
        render();
      });
      const row = el('div', 'su-board__row');
      row.append(b);
      if (!main) {
        const x = el('button', 'su-board__del', '×');
        x.title = 'Delete list';
        x.setAttribute('aria-label', 'Delete ' + l.title);
        x.addEventListener('click', () => askDeleteList(l));
        row.append(x);
      }
      rail.append(row);
    }
    // New list: type a name, Enter. It's made in Google and shown at once.
    const add = el('input', 'su-board__new');
    Object.assign(add, { type: 'text', maxLength: 100, placeholder: 'New list' });
    add.addEventListener('keydown', async (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return (add.value = ''), add.blur();
      if (e.key !== 'Enter' || !add.value.trim() || add.disabled) return;
      const name = add.value.trim();
      add.disabled = true;
      S = await api.createList(name);
      add.value = '';
      add.disabled = false;
      render();
      // Land in the new list's column, ready for its first task.
      const col = [...document.querySelectorAll('.su-board__col:not(.od)')].pop();
      if (col) col.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      const first = col && col.querySelector('.su-tasks__add');
      if (first) first.focus({ preventScroll: true });
    });
    rail.append(add);
    box.append(rail);
  }
  const cols = el('div', 'su-board__cols');
  if (overdue.length && sideOn('overdue')) cols.append(overdueCol(overdue));
  for (const l of shown) {
    const col = el('section', 'su-board__col');
    col.dataset.list = l.id;
    const head = el('header', 'su-board__head');
    const n = S.today.open.filter((t) => (t.list || S.mainListId) === l.id).length;
    head.append(el('span', 'su-board__title', l.name), el('span', 'su-board__count', n ? String(n) : ''));
    col.append(head, tasksList({ only: l.id, board: true }));
    cols.append(col);
  }
  if (archived.length && sideOn('archive')) cols.append(archiveCol(archived));
  for (const li of cols.querySelectorAll('li[data-id]')) li.addEventListener('pointerdown', (e) => beginBoardDrag(e, li, cols));
  box.append(cols);
  box.addEventListener('click', (e) => !e.target.closest('li[data-pick], button, input') && clearSel());
  return box;
}

// Overdue (Tasks tab only): every task past its date, oldest first, on its own
// column at the front: tick it off, give it another day, or archive it. What's
// left is archived by itself (Settings → Planner), counted down on the right.
const sideOn = (k) => {
  try { return (localStorage.getItem('of-side-' + k) || (k === 'overdue' ? '1' : '0')) === '1'; } catch { return k === 'overdue'; }
};
const overdueTasks = () => S.today.open.filter((t) => t.due && t.due < S.todayDate && !(S.current && S.current.googleId === t.id)).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
const sideDay = (d) => monthDayFmt.format(new Date(d + 'T12:00:00')); // can be weeks back: always the month
function sideCol(kind, name, n, ...acts) {
  const col = el('section', 'su-board__col od');
  col.dataset.side = kind;
  col.dataset.list = '~' + kind; // keeps its scroll place on a redraw
  const head = el('header', 'su-board__head');
  const box = el('span', 'od-acts');
  box.append(...acts);
  head.append(el('span', 'su-board__title', name), box, el('span', 'su-board__count', String(n)));
  const wrap = el('div', 'su-tasks');
  const ul = el('ul', 'su-tasks__list');
  wrap.append(ul);
  col.append(head, wrap);
  return { col, ul };
}
const sideAct = (label, fn, title) => {
  const b = el('button', 'act', label);
  if (title) b.title = title;
  b.addEventListener('click', async (e) => {
    e.stopPropagation();
    await fn(b);
  });
  return b;
};
function sideMain(t, listId, day) {
  const main = el('div', 'od-main');
  const l = shownLists().find((x) => x.id === listId);
  const name = el('span', 't', t.title);
  name.title = t.title;
  main.append(name, el('span', 'od-sub', [l && l.name, day && sideDay(day)].filter(Boolean).join(' · ')));
  return main;
}
function overdueCol(tasks) {
  const ids = tasks.map((t) => t.id);
  const { col, ul } = sideCol(
    'overdue', 'Overdue', tasks.length,
    sideAct('All done', async () => { for (const id of ids) await api.task('complete', id); }),
    sideAct('Archive all', async () => ((S = await api.archive(ids)), render()), 'Repeating tasks skip to their next date')
  );
  for (const t of tasks) {
    const li = el('li', 'od-row');
    pickable(li, t);
    const check = el('button', 'check');
    check.setAttribute('aria-label', 'Done');
    check.title = 'Done';
    check.addEventListener('click', async (e) => (e.stopPropagation(), li.classList.add('is-busy'), await api.task('complete', t.id)));
    const rep = metaOf('g:' + t.id).repeat;
    const at = window.Plan.archiveAt(t.due, S.settings.archiveAfter ?? 72, S.archiveFrom, S.todayDate);
    const h = at === null ? 0 : Math.max(1, Math.ceil((at - Date.now()) / 3600e3));
    const left = el('span', 'd', at === null ? '' : h + 'h left');
    if (at !== null) left.title = (rep ? 'Skips to its next date ' : 'Archived ') + shortDay.format(new Date(at)) + ' ' + hm(at);
    const day = (d) => api.task('setDay', t.id, d);
    const move = sideAct('Reschedule', () => {
      const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
      const mon = plus((8 - new Date().getDay()) % 7 || 7);
      openBlMenu(move, [
        ['Tomorrow', () => day(localDay(plus(1)))],
        [shortDay.format(mon), () => day(localDay(mon))],
        ['Pick a date', () => openCal(li, t.due, day)],
      ]);
    });
    move.classList.add('od-menu'); // a second click closes its menu
    const acts = el('span', 'od-acts');
    acts.append(move, sideAct(rep ? 'Skip' : 'Archive', async () => ((S = await api.archive([t.id])), render()), rep ? 'To its next date' : ''));
    li.append(check, sideMain(t, t.list || S.mainListId, t.due), left, acts);
    li.addEventListener('click', (e) => !e.target.closest('.bl-menu, input') && ((suSheet = { type: 'task', id: t.id }), renderSetup()));
    ul.append(li);
  }
  return col;
}
function archiveCol(items) {
  const { col, ul } = sideCol('archive', 'Archive', items.length);
  for (const a of items) {
    const li = el('li', 'od-row is-archived');
    const acts = el('span', 'od-acts');
    acts.append(sideAct('Restore', async () => ((S = await api.restore(a.id)), render()), 'Back to its list, for today'));
    li.append(sideMain(a, a.list, a.due), acts);
    ul.append(li);
  }
  return col;
}

// The board: drag a task anywhere by its row, up and down its list or across to
// another one. A copy follows the pointer and a line marks the spot; near an
// edge the board (or the list) scrolls. Escape cancels. A press that doesn't
// travel is still a click.
function beginBoardDrag(e, li, cols) {
  if (e.button !== 0 || rowDrag || e.target.closest('button, input, .su-tasks__n.is-edit')) return;
  if (e.ctrlKey || e.metaKey || e.shiftKey) return; // picking
  const id = li.dataset.id;
  const group = suSel.size > 1 && suSel.has(id); // one of several picked: all of them move
  const x0 = e.clientX;
  const y0 = e.clientY;
  let at = { x: x0, y: y0 };
  let ghost = null;
  let line = null;
  let raf = 0;
  let target = null; // { list, previous }
  rowDrag = { x: x0, y: y0 }; // from the press on, so a refresh can't swap the row out from under the pointer
  const colOf = () => {
    const near = (c) => { const r = c.getBoundingClientRect(); return at.x < r.left ? r.left - at.x : at.x > r.right ? at.x - r.right : 0; };
    return [...cols.querySelectorAll('.su-board__col:not(.od)')].reduce((a, c) => (near(c) < near(a) ? c : a));
  };
  const aim = () => {
    ghost.style.transform = `translate(${at.x - x0}px, ${at.y - y0}px)`;
    const col = colOf();
    for (const c of cols.children) c.classList.toggle('is-over', c === col);
    const rows = [...col.querySelectorAll('li[data-id]')].filter((r) => r !== li && !(group && suSel.has(r.dataset.id)));
    let i = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return at.y < b.top + b.height / 2; });
    if (i < 0) i = rows.length;
    const prev = i ? rows[i - 1] : null;
    target = { list: col.dataset.list, previous: prev ? prev.dataset.id : null };
    const ul = col.querySelector('.su-tasks__list');
    const y = prev ? prev.getBoundingClientRect().bottom : rows[0] ? rows[0].getBoundingClientRect().top : ul.getBoundingClientRect().top;
    const c = col.getBoundingClientRect();
    const u = ul.getBoundingClientRect();
    const view = cols.getBoundingClientRect();
    const left = Math.max(u.left, view.left);
    Object.assign(line.style, { left: left + 'px', width: Math.max(0, Math.min(u.right, view.right) - left) + 'px', top: y - 1 + 'px' });
    line.hidden = y < c.top + col.firstChild.offsetHeight - 2 || y > c.bottom;
  };
  // Held near an edge: scroll that way, faster the closer it gets.
  const push = (v, a, b) => (v < a + 48 ? -Math.min(1, (a + 48 - v) / 48) : v > b - 48 ? Math.min(1, (v - b + 48) / 48) : 0) * 14;
  const step = () => {
    const r = cols.getBoundingClientRect();
    cols.scrollLeft += push(at.x, r.left, r.right);
    const col = colOf();
    const c = col.getBoundingClientRect();
    col.scrollTop += push(at.y, c.top + col.firstChild.offsetHeight, c.bottom);
    aim();
    raf = requestAnimationFrame(step);
  };
  const lift = () => {
    li.setPointerCapture(e.pointerId);
    const r = li.getBoundingClientRect();
    ghost = li.cloneNode(true);
    ghost.classList.add('bl-ghost', 'su-board__ghost');
    Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    line = el('div', 'su-board__line');
    if (group) ghost.append(el('span', 'su-board__many', String(suSel.size)));
    document.body.append(ghost, line);
    for (const r of cols.querySelectorAll('li[data-id]')) if (r === li || (group && suSel.has(r.dataset.id))) r.classList.add('is-placeholder');
    cols.classList.add('is-dragging');
    raf = requestAnimationFrame(step);
  };
  const move = (ev) => {
    at = { x: ev.clientX, y: ev.clientY };
    if (!ghost && Math.hypot(at.x - x0, at.y - y0) < 5) return;
    if (!ghost) lift();
    aim();
  };
  const end = async (commit) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    document.removeEventListener('keydown', esc, true);
    if (!ghost) {
      rowDrag = null;
      setTimeout(render, 0); // after the click: anything that changed during the press
      return;
    }
    cancelAnimationFrame(raf);
    // The release also fires a click on the row: not "open its details".
    const eat = (ev) => (ev.stopPropagation(), ev.preventDefault());
    window.addEventListener('click', eat, true);
    setTimeout(() => window.removeEventListener('click', eat, true), 0);
    line.remove();
    const mates = [...li.parentElement.querySelectorAll('li[data-id]')];
    const was = mates[mates.indexOf(li) - 1];
    const same = !group && target && target.list === li.closest('.su-board__col').dataset.list && target.previous === (was ? was.dataset.id : null);
    try {
      if (commit && target && !same) S = (await (group ? api.bulk([...suSel], 'list', target) : api.placeTask(id, target.list, target.previous))) || S;
    } catch {}
    ghost.remove();
    for (const r of cols.querySelectorAll('.is-placeholder')) r.classList.remove('is-placeholder');
    cols.classList.remove('is-dragging');
    for (const c of cols.children) c.classList.remove('is-over');
    rowDrag = null;
    render();
  };
  const up = () => end(true);
  const cancel = () => end(false);
  const esc = (ev) => ev.key === 'Escape' && ghost && (ev.stopPropagation(), end(false));
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  document.addEventListener('keydown', esc, true);
}

// Delete a Google list: asks first, with how many open tasks go with it (from
// Google itself, so it's right for lists not shown here too).
async function askDeleteList(l) {
  document.querySelectorAll('.su-modal').forEach((m) => m.remove());
  const back = el('div', 'su-modal');
  const box = el('div', 'su-modal__box');
  const info = el('p', 'when', ' ');
  const cancel = el('button', 'btn btn--quiet', 'Cancel');
  const go = el('button', 'btn', 'Delete');
  go.disabled = true;
  let count = null;
  const close = () => (document.removeEventListener('keydown', esc, true), back.remove());
  const esc = (e) => e.key === 'Escape' && (e.stopPropagation(), close());
  const ask = async () => {
    go.disabled = true;
    const r = await api.deleteList(l.id, count).catch((e) => ({ error: e.message }));
    if (r.ok) return close();
    if (r.error) return (info.textContent = r.error);
    count = r.count;
    info.textContent = count ? `${count} open task${count === 1 ? '' : 's'} will be deleted too` : 'No open tasks';
    go.disabled = false;
  };
  cancel.addEventListener('click', close);
  back.addEventListener('pointerdown', (e) => e.target === back && close());
  document.addEventListener('keydown', esc, true);
  go.addEventListener('click', ask);
  const acts = el('div', 'su-modal__acts');
  acts.append(cancel, go);
  box.append(el('span', 'su-sheet__name', `Delete “${l.title}”`), info, acts);
  back.append(box);
  $('view-setup').append(back);
  cancel.focus();
  await ask();
}

// Drag a task by its grip to reorder (View's plain list and Flex's Tasks).
// The row follows the pointer; the others slide out of its way. On drop the
// order shows at once and Google gets "put it after the one above" (none =
// top, which among the untimed tasks is the same thing). Moves are queued so
// quick drags reach Google in order. Escape cancels.
let rowDrag = null;
let moveQueue = Promise.resolve();
function beginRowDrag(e, li, ul, movable) {
  if (e.button !== 0 || rowDrag) return;
  e.preventDefault();
  e.stopPropagation();
  const rows = movable.map((t) => ul.querySelector(`li[data-id="${CSS.escape(t.id)}"]`)).filter(Boolean);
  const from = rows.indexOf(li);
  if (from < 0 || rows.length < 2) return;
  const rects = rows.map((r) => r.getBoundingClientRect());
  const h = rects[from].height;
  const minDy = rects[0].top - rects[from].top;
  const maxDy = rects[rows.length - 1].bottom - rects[from].bottom;
  let to = from;
  const grip = e.currentTarget;
  grip.setPointerCapture(e.pointerId);
  rowDrag = { y: e.clientY };
  li.classList.add('is-lifted');
  ul.classList.add('is-sorting');
  const move = (ev) => {
    const dy = Math.min(Math.max(ev.clientY - rowDrag.y, minDy), maxDy);
    li.style.transform = `translateY(${dy}px)`;
    const mid = rects[from].top + h / 2 + dy;
    to = from;
    rows.forEach((r, i) => {
      if (i === from) return;
      const m = rects[i].top + rects[i].height / 2;
      const shift = i < from && mid <= m ? h : i > from && mid >= m ? -h : 0;
      if (shift > 0) to--;
      if (shift < 0) to++;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const end = (commit) => {
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', up);
    grip.removeEventListener('pointercancel', cancel);
    document.removeEventListener('keydown', esc, true);
    rowDrag = null;
    ul.classList.remove('is-sorting');
    li.classList.remove('is-lifted');
    for (const r of rows) r.style.transform = '';
    if (commit && to !== from) {
      const ids = movable.map((x) => x.id);
      const [id] = ids.splice(from, 1);
      ids.splice(to, 0, id);
      // Untimed tasks follow the timed ones in the list: rebuild that part
      // (by id, in case fresh state arrived during the drag).
      const byId = new Map(S.today.open.map((x) => [x.id, x]));
      S.today.open = [...S.today.open.filter((x) => !ids.includes(x.id)), ...ids.map((x) => byId.get(x)).filter(Boolean)];
      const previous = to > 0 ? ids[to - 1] : null;
      moveQueue = moveQueue.then(() => api.task('move', id, previous)).catch(() => {});
    }
    render();
  };
  const up = () => end(true);
  const cancel = () => end(false);
  const esc = (ev) => ev.key === 'Escape' && (ev.stopPropagation(), end(false));
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up);
  grip.addEventListener('pointercancel', cancel);
  document.addEventListener('keydown', esc, true);
}

// One Focus · View: the time and date over the whole list, made to be left up.
// The corner "organise" button: on View and the Tasks tab. Clears the finished
// tasks and sorts the open ones by time, once (timed first, earliest first).
// On a list in backlog mode it clears only that list, as its Done section shows.
function clearDoneIds() {
  const recent = (S.today && S.today.recent) || [];
  const id = !setupMode && view === 'view' ? curList() : null;
  if (!id || !listLanes(id)) return 'all';
  return recent.filter((t) => (t.list || S.mainListId) === id).map((t) => t.id);
}
// The list it sorts: View's tab when there are several, else every list.
function organiseList() {
  return !setupMode && view === 'view' && shownLists().length > 1 ? curList() : null;
}
function needsSort() {
  const only = organiseList();
  const meta = {};
  for (const t of S.today.open) meta['g:' + t.id] = { plan: planOf('g:' + t.id), goal: (S.goals || {})['g:' + t.id] };
  const lists = [...new Set(S.today.open.map((t) => t.list || S.mainListId))].filter((l) => !only || l === only);
  return lists.some((l) => {
    const xs = S.today.open.filter((t) => (t.list || S.mainListId) === l);
    return window.Plan.orderTasks(xs, meta).some((t, i) => t !== xs[i]);
  });
}
function paintClearDone() {
  const b = $('clear-done');
  if (!b || !S || !S.today) return;
  const onList = (!setupMode && view === 'view') || (view === 'setup' && planTab === 'tasks');
  const ids = onList ? clearDoneIds() : [];
  const done = ids === 'all' ? (S.today.recent || []).length : ids.length;
  b.hidden = !onList || !(done || needsSort());
}
$('clear-done').addEventListener('click', async () => {
  S = await api.organise(clearDoneIds(), organiseList());
  render();
});

// The blur is up: View keeps only the time, the date and the answer.
function paintViewCheck() {
  const on = !!(S && S.check && S.current);
  $('view-view').classList.toggle('is-check', on);
  $('vw-check').hidden = !on;
  if (!on) return false;
  const cur = S.current;
  $('vw-check-task').textContent = cur.title;
  $('vw-check-meta').textContent = metaText.textContent;
  $('vw-confirm').hidden = S.check !== 'still';
  $('vw-eod-done').hidden = !(S.check === 'eod' && cur.googleId);
  $('vw-eod-tomorrow').hidden = S.check !== 'eod';
  plannerClock(new Date(), 'vw-time', 'vw-date');
  return true;
}
$('vw-confirm').addEventListener('click', () => confirmEl.click());
$('vw-eod-done').addEventListener('click', () => eodDoneEl.click());
$('vw-eod-tomorrow').addEventListener('click', () => eodTomorrowEl.click());

function renderViewTab() {
  if (paintViewCheck()) return;
  const box = $('vw-list');
  const a = document.activeElement;
  if (!box || rowDrag || (typeof blMenu !== 'undefined' && blMenu) || (typeof rowEdit !== 'undefined' && rowEdit)) return; // not while dragging or in a menu
  // Not while typing — but an empty add field (just used) redraws and keeps focus.
  const typing = a && a.matches('input, textarea') && box.contains(a);
  if (typing && !(a.matches('.su-tasks__add') && !a.value)) return;
  const refocus = typing ? (a.closest('.bl-group') || {}).dataset?.group || '*' : null;
  const keep = $('view-view').scrollTop;
  // View loads the time log itself (for minutes spent on running/finished tasks).
  const workSig = (S.current ? S.current.key + S.current.since : '') + '|' + (S.today.recent || S.today.done).length;
  if (Date.now() - logFetched > 30e3 || workSig !== logSig) {
    logFetched = Date.now();
    logSig = workSig;
    api.getLog().then((d) => ((logData = d), renderViewTab()));
  }
  // One tab per Google list (with more than one); each is a plain list or,
  // in backlog mode (the corner pill, or Flex's Tasks box), Active / Queued.
  const ls = shownLists();
  const cur = curList();
  const body = listLanes(cur) ? backlogList(cur) : tasksList({ inMain: true, only: ls.length > 1 ? cur : null });
  if (ls.length > 1) {
    const pt = el('div', 'bl-ptabs');
    for (const l of ls) {
      const b = el('button', 'bl-ptab', l.name);
      b.dataset.list = l.id;
      b.setAttribute('aria-selected', String(l.id === cur));
      const asks = Object.entries((S.backlog && S.backlog.items) || {}).some(([id, it]) => it.lane === 'active' && it.turn === 'you' && (S.backlog.groupOf || {})[id] === l.id);
      if (asks && l.id !== cur) {
        b.classList.add('has-ask');
        b.title = 'Something here is waiting on you';
      }
      b.addEventListener('click', async () => ((S = await api.backlog({ listTab: l.id })), render()));
      pt.append(b);
    }
    body.prepend(pt);
  }
  box.replaceChildren(body);
  if (refocus) {
    const f = refocus === '*' ? box.querySelector('.su-tasks__add') : box.querySelector(`.bl-group[data-group="${CSS.escape(refocus)}"] .su-tasks__add`);
    if (f) f.focus();
  }
  paintClearDone();
  $('view-view').scrollTop = keep;
  plannerClock(new Date(), 'vw-time', 'vw-date');
}

// Header date range follows what's on screen.
function updateSetupRange() {
  if (planTab === 'today') return ($('su-range').textContent = ''); // the clock shows the date
  if (planTab === 'tasks') {
    const ids = new Set(shownLists().map((l) => l.id));
    return ($('su-range').textContent = S && S.today ? `${S.today.open.filter((t) => ids.has(t.list || S.mainListId)).length} open` : '');
  }
  const days = $('su-days');
  const cards = [...days.querySelectorAll('.su-day')];
  const r = days.getBoundingClientRect();
  const seen = cards.filter((c) => {
    const b = c.getBoundingClientRect();
    return b.right > r.left + 20 && b.left < r.right - 20;
  });
  if (!seen.length) return;
  const a = dateAt(seen[0].dataset.day, 12 * 60);
  const z = dateAt(seen[seen.length - 1].dataset.day, 12 * 60);
  $('su-range').textContent = `${rangeFmt.format(a)} – ${rangeFmt.format(z)}`;
}
$('su-days').addEventListener('scroll', () => requestAnimationFrame(updateSetupRange));

// Week arrows and Today: scroll the day columns.
function scrollDays(to) {
  const days = $('su-days');
  const cards = [...days.querySelectorAll('.su-day')];
  const w = cards[1] ? cards[1].offsetLeft - cards[0].offsetLeft : 212;
  if (to === 'today') {
    const t = days.querySelector('.su-day.is-today');
    if (t) days.scrollTo({ left: t.offsetLeft - cards[0].offsetLeft, behavior: 'smooth' });
  } else days.scrollBy({ left: to * weekDays() * w, behavior: 'smooth' });
}

// Week: how many days fill the view (1, 3 or 7); the arrows step that many.
const weekDays = () => ([1, 3, 7].includes(S && S.settings.weekDays) ? S.settings.weekDays : 7);
function paintSpan() {
  const n = weekDays();
  $('su-days').style.setProperty('--days-n', n);
  $('view-setup').dataset.span = n;
  document.querySelectorAll('#su-span button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.n === n)));
  const word = n === 1 ? 'day' : n + ' days';
  for (const [id, dir] of [['su-prev', 'Previous'], ['su-next', 'Next']]) ($(id).title = `${dir} ${word}`), $(id).setAttribute('aria-label', `${dir} ${word}`);
}
document.querySelectorAll('#su-span button').forEach((b) =>
  b.addEventListener('click', async () => {
    // Keep the first day in view where it is.
    const days = $('su-days');
    const first = [...days.querySelectorAll('.su-day')].find((c) => c.offsetLeft + c.offsetWidth > days.scrollLeft + 20);
    S.settings.weekDays = +b.dataset.n;
    paintSpan();
    if (first) days.scrollLeft = first.offsetLeft - days.querySelector('.su-day').offsetLeft;
    updateSetupRange();
    const s = await api.updateSettings({ weekDays: +b.dataset.n });
    if (s) S = s;
  })
);

// The tray (tasks not on the calendar yet) takes tasks from the lists ticked
// above it; none ticked by hand = every list shown.
function trayLists() {
  const all = shownLists().map((l) => l.id);
  const v = S.settings.trayLists;
  const ids = Array.isArray(v) ? all.filter((id) => v.includes(id)) : [];
  return new Set(ids.length ? ids : all);
}
function paintTrayLists() {
  const box = $('su-traylists');
  const lists = shownLists();
  box.hidden = lists.length < 2 || !S.connected;
  if (box.hidden) return box.replaceChildren();
  const on = trayLists();
  box.replaceChildren(
    ...lists.map((l) => {
      const b = el('button', 'su-traylists__b', l.name);
      b.setAttribute('aria-pressed', String(on.has(l.id)));
      b.addEventListener('click', async () => {
        const next = new Set(on);
        if (next.has(l.id)) next.delete(l.id);
        else next.add(l.id);
        if (!next.size) return; // at least one
        const ids = lists.map((x) => x.id).filter((id) => next.has(id));
        S.settings.trayLists = ids.length === lists.length ? null : ids;
        renderSetup();
        const s = await api.updateSettings({ trayLists: S.settings.trayLists });
        if (s) (S = s), renderSetup();
      });
      return b;
    })
  );
}
$('su-prev').addEventListener('click', () => scrollDays(-1));
$('su-next').addEventListener('click', () => scrollDays(1));
$('su-today').addEventListener('click', () => scrollDays('today'));

function scrollSetupToNow() {
  if (planTab === 'tasks') return;
  const col = document.querySelector('.su-col');
  if (!col) return;
  const days = $('su-days');
  days.scrollTop = Math.max(0, (new Date().getHours() - +col.dataset.h0 - 1) * HOUR);
  const t = days.querySelector('.su-day.is-today');
  const firstCard = days.querySelector('.su-day');
  if (t && firstCard) days.scrollLeft = t.offsetLeft - firstCard.offsetLeft;
  updateSetupRange();
}

// Minutes since midnight at a pointer y inside a day column, snapped.
// Minutes at a point in a day column, snapped to 15 — or to the now-line
// itself when you're within a few minutes of it on today.
function snapNow(col, raw) {
  if (col.dataset.day !== S.todayDate) return null;
  const n = new Date();
  const nowMin = n.getHours() * 60 + n.getMinutes();
  return Math.abs(raw - nowMin) <= 8 ? nowMin : null;
}
// Cards line up with each other: a start (or, given a length, an end) within
// 8 minutes of another card's edge snaps to it. The dragged task is ignored.
function snapEdge(col, raw, mins, skipId) {
  let best = null;
  let bestD = 8.5;
  col.querySelectorAll('[data-a]').forEach((b) => {
    if (skipId && b.dataset.task === skipId) return;
    for (const e of [+b.dataset.a, +b.dataset.b]) {
      for (const cand of mins ? [e, e - mins] : [e]) {
        const dist = Math.abs(cand - raw);
        if (dist < bestD) (bestD = dist), (best = cand);
      }
    }
  });
  return best;
}
function colMinutes(col, clientY, d) {
  const r = col.getBoundingClientRect();
  const m = +col.dataset.h0 * 60 + ((clientY - r.top) / HOUR) * 60;
  const edge = d ? snapEdge(col, m, d.mins, d.task && d.task.id) : null;
  if (edge !== null) return Math.max(0, Math.min(24 * 60 - 5, edge));
  const now = snapNow(col, m);
  if (now !== null) return now;
  return Math.max(0, Math.min(24 * 60 - SNAP, Math.round(m / SNAP) * SNAP));
}

// Reorder on drop (Map and Planner): dragging a planned task onto another
// block on its own day shows a guide line where it will go (before or after
// that block, by which half you're over) and outlines where the shifted ones
// end up; dropping only changes the order (Plan.reorder: lengths and gaps
// kept). Running, done and Stays put blocks don't move: across one, or
// anywhere else in the column, the drop is by time as before.
function dayBlocksFor(day) {
  const cur = S.current && S.current.googleId;
  const doneIds = new Set((S.today.done || []).map((t) => t.id));
  const out = [];
  for (const t of [...S.today.open, ...(S.today.done || [])]) {
    const p = planOf('g:' + t.id);
    if (!p || ld(new Date(p.start)) !== day || out.some((x) => x.id === t.id)) continue;
    const s0 = new Date(p.start);
    const a = s0.getHours() * 60 + s0.getMinutes();
    out.push({ id: t.id, title: t.title, a, b: a + p.mins, fixed: t.id === cur || doneIds.has(t.id) || !!metaOf('g:' + t.id).pinned });
  }
  return out;
}
function reorderAt(col, clientY, d) {
  if (!col || d.kind !== 'task' || d.mode !== 'move' || d.group || !d.start) return null;
  const day = col.dataset.day;
  if (day !== ld(new Date(d.start)) || day < S.todayDate) return null;
  const r = col.getBoundingClientRect();
  const m = +col.dataset.h0 * 60 + ((clientY - r.top) / HOUR) * 60;
  const blocks = dayBlocksFor(day);
  const over = blocks.find((x) => x.id !== d.task.id && m >= x.a && m < x.b);
  if (!over) return null;
  const after = m >= (over.a + over.b) / 2;
  const moves = window.Plan.reorder(blocks, d.task.id, over.id, after);
  if (!moves || !moves.length) return null;
  return { day, over, after, moves, blocks };
}

// Fit into a gap (Map and Planner): hold a task over a free stretch too short
// for it for 2 seconds and that stretch lights up; dropped there it takes
// exactly that time, shortened. Before that the drop is as always.
const FIT_HOLD = 2000;
function fitGap(col, clientY, d) {
  if (!col || d.kind !== 'task' || d.mode === 'resize' || d.group || col.dataset.day < S.todayDate) return null;
  const r = col.getBoundingClientRect();
  let m = +col.dataset.h0 * 60 + ((clientY - r.top) / HOUR) * 60;
  // Lit up, it holds on a little past its edges, so a small gap is easy to keep.
  const h = d.hold;
  if (h && h.on && h.gap.day === col.dataset.day && m > h.gap.a - 8 && m < h.gap.b + 8) m = Math.min(Math.max(m, h.gap.a), h.gap.b - 0.1);
  const date = dateAt(col.dataset.day, 0);
  const blocks = [...col.querySelectorAll('[data-a]')].filter((b) => b.dataset.task !== d.task.id).map((b) => [+b.dataset.a, +b.dataset.b]);
  const win = S.settings.workHours !== 'free' ? workWindows(date) : null;
  const n = new Date();
  const from = col.dataset.day === S.todayDate ? Math.ceil((n.getHours() * 60 + n.getMinutes()) / 5) * 5 : 0;
  const g = window.Plan.gapAt(m, blocks, win && win.length ? win : null, dayGaps(date), from);
  const mins = g ? Math.floor((g.b - g.a) / 5) * 5 : 0;
  if (mins < 10 || mins >= d.mins) return null;
  return { ...g, mins, day: col.dataset.day, key: `${col.dataset.day} ${g.a} ${g.b}` };
}
// Which gap the pointer is resting in, and since when.
function holdGap(col, e, d) {
  const gap = fitGap(col, e.clientY, d);
  if (gap && d.hold && d.hold.gap.key === gap.key) return d.hold;
  return restOn(gap, d);
}
// The pointer came to rest on a gap (or left it: null): lit after a while.
function restOn(gap, d) {
  if (d.hold) clearTimeout(d.hold.timer);
  d.hold = null;
  if (!gap) return null;
  const h = (d.hold = { gap, on: false });
  h.timer = setTimeout(() => {
    if (suDrag !== d || d.hold !== h) return;
    h.on = true;
    onDragMove(d.last);
  }, FIT_HOLD);
  return h;
}

// Stretch across a gap (Map and Planner): a task's end dragged past something
// in the way (a break, a gap between work blocks, another task) and held there
// for as long lights up the free parts of that range; let go and the task is
// split over them. They follow the pointer once lit. Before that, as always.
function holdSplit(col, d) {
  let gap = null;
  const cur = S.current && S.current.googleId;
  if (col && d.kind === 'task' && d.task.id !== cur && col.dataset.day >= S.todayDate) {
    const date = dateAt(col.dataset.day, 0);
    const s0 = new Date(d.start);
    const a = s0.getHours() * 60 + s0.getMinutes();
    const blocks = [...col.querySelectorAll('[data-a]')].filter((b) => b.dataset.task !== d.task.id).map((b) => [+b.dataset.a, +b.dataset.b]);
    const win = S.settings.workHours !== 'free' ? workWindows(date) : null;
    const parts = window.Plan.freeParts(a, Math.min(a + d.mins, 24 * 60), blocks, win && win.length ? win : null, dayGaps(date));
    if (parts.length > 1 && parts[0].a === a) gap = { parts, day: col.dataset.day, key: parts.map((p) => p.a).join(' ') };
  }
  if (gap && d.hold && (d.hold.on || d.hold.gap.key === gap.key)) return (d.hold.gap = gap), d.hold;
  return restOn(gap, d);
}

let suDragEnded = 0;
function beginDrag(e, d) {
  if (e.button !== 0) return;
  e.preventDefault();
  suDrag = { ...d, x0: e.clientX, y0: e.clientY, moved: false };
  if (d.mode === 'resize') suDrag.h0 = d.block.offsetHeight;
  document.addEventListener('pointermove', onDragMove);
  document.addEventListener('pointerup', onDragEnd, { once: true });
}

function targetAt(x, y) {
  const hit = document.elementFromPoint(x, y);
  const col = hit && hit.closest('.su-col');
  return { col: col && !col.closest('.su-day.is-past') ? col : null, head: hit && hit.closest('.su-head'), list: hit && hit.closest('.su-list') };
}

function onDragMove(e) {
  const d = suDrag;
  if (!d) return;
  if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return;
  d.moved = true;
  d.last = e;
  if (d.mode === 'resize') {
    const h = Math.max(HOUR / 4, d.h0 + (e.clientY - d.y0));
    d.mins = Math.max(SNAP, Math.round(h / (HOUR / 60) / SNAP) * SNAP);
    // The end snaps to the next card's start (or any edge) when it's close.
    const col = d.block.closest('.su-col');
    if (col) {
      const s0 = new Date(d.start);
      const startM = s0.getHours() * 60 + s0.getMinutes();
      const rawEnd = startM + h / (HOUR / 60);
      const edge = snapEdge(col, rawEnd, 0, d.task && d.task.id);
      if (edge !== null && edge - startM >= 10) d.mins = edge - startM;
    }
    d.block.style.height = d.mins * (HOUR / 60) - 2 + 'px';
    d.block.classList.add('is-resizing');
    const rest = holdSplit(col, d);
    const parts = rest && rest.on ? rest.gap.parts : [];
    const lit = col ? [...col.querySelectorAll('.su-preview.is-fit')] : [];
    lit.slice(parts.length).forEach((p) => p.remove());
    parts.forEach((part, i) => {
      const p = lit[i] || el('div', 'su-preview is-fit');
      p.style.top = (part.a - +col.dataset.h0 * 60) * (HOUR / 60) + 'px';
      p.style.height = Math.max(part.mins * (HOUR / 60) - 2, 16) + 'px';
      p.replaceChildren(el('span', null, `${hm(dateAt(rest.gap.day, part.a))} · ${lenLabel(part.mins)}`));
      if (!lit[i]) col.append(p);
    });
    if (parts.length) return void (d.block.style.height = parts[0].mins * (HOUR / 60) - 2 + 'px');
    // Over 30 minutes the time and length show; at 30 or less, just the name.
    if (d.block.classList.contains('is-plan')) d.block.classList.toggle('is-short', d.mins <= 30);
    const s = new Date(d.start);
    const w = d.block.querySelector('.w');
    if (w) w.textContent = `${hm(s)}–${hm(s.getTime() + d.mins * 60e3)} · ${hLen(d.mins)}`;
    return;
  }
  if (d.block) d.block.classList.add('is-dragging');
  if (!d.ghost) {
    d.ghost = el('div', 'su-ghost', d.kind === 'break' ? 'Break' : d.group ? `${suSel.size} tasks` : d.task.title);
    if (d.group) document.querySelectorAll('.su-block.is-selected').forEach((b) => b.classList.add('is-dragging'));
    document.body.append(d.ghost);
  }
  d.ghost.style.left = e.clientX + 'px';
  d.ghost.style.top = e.clientY + 'px';
  document.querySelectorAll('.su-block.is-shifting').forEach((x) => x.classList.remove('is-shifting'));
  document.querySelectorAll('.su-list.is-drop').forEach((x) => x.classList.remove('is-drop'));
  $('su-tray').classList.remove('is-drop');
  const t = targetAt(e.clientX, e.clientY);
  const hold = holdGap(t.col, e, d);
  const lit = hold && hold.on && t.col.querySelector('.su-preview.is-fit');
  document.querySelectorAll('.su-preview').forEach((p) => p !== lit && p.remove());
  if (hold && hold.on) {
    if (lit) return;
    const p = el('div', 'su-preview is-fit');
    p.style.top = (hold.gap.a - +t.col.dataset.h0 * 60) * (HOUR / 60) + 'px';
    p.style.height = Math.max(hold.gap.mins * (HOUR / 60) - 2, 16) + 'px';
    p.append(el('span', null, `${hm(dateAt(hold.gap.day, hold.gap.a))} · ${lenLabel(hold.gap.mins)}`));
    t.col.append(p);
    return;
  }
  if (t.list && d.kind === 'task') t.list.classList.add('is-drop');
  if (t.col && d.group) {
    const moves = groupMoves(d, dateAt(t.col.dataset.day, colMinutes(t.col, e.clientY, d)).getTime());
    const ok = groupFits(moves);
    for (const mv of moves) {
      const s0 = new Date(mv.start);
      const col = document.querySelector(`#su-days .su-col[data-day="${ld(s0)}"], #fx-map .su-col[data-day="${ld(s0)}"]`);
      if (!col) continue;
      const min = s0.getHours() * 60 + s0.getMinutes();
      const p = el('div', 'su-preview' + (ok ? '' : ' is-bad'));
      p.style.top = (min - +col.dataset.h0 * 60) * (HOUR / 60) + 'px';
      p.style.height = mv.mins * (HOUR / 60) - 2 + 'px';
      if (mv.id === d.task.id) p.append(el('span', null, `${hm(s0)} · ${moves.length} tasks`));
      col.append(p);
    }
  } else if (t.col && (d.reorder = reorderAt(t.col, e.clientY, d))) {
    const ro = d.reorder;
    const px = (min) => (min - +t.col.dataset.h0 * 60) * (HOUR / 60);
    // The guide sits where the dragged task will start; its outline carries its name.
    const it = ro.moves.find((mv) => mv.id === d.task.id);
    const line = el('div', 'su-preview su-guide');
    line.style.top = px(it.a) - 1 + 'px';
    t.col.append(line);
    for (const mv of ro.moves) {
      const x = ro.blocks.find((b) => b.id === mv.id);
      const o = el('div', 'su-preview su-preview--slot' + (mv.id === d.task.id ? ' is-it' : ''));
      o.style.top = px(mv.a) + 'px';
      o.style.height = (x.b - x.a) * (HOUR / 60) - 2 + 'px';
      if (mv.id === d.task.id) o.append(el('span', null, `${hm(dateAt(ro.day, mv.a))} · ${x.title}`));
      else t.col.querySelectorAll(`.su-block[data-task="${CSS.escape(mv.id)}"]`).forEach((b) => b.classList.add('is-shifting'));
      t.col.append(o);
    }
  } else if (t.col) {
    const m = colMinutes(t.col, e.clientY, d);
    const p = el('div', 'su-preview');
    p.style.top = (m - +t.col.dataset.h0 * 60) * (HOUR / 60) + 'px';
    p.style.height = d.mins * (HOUR / 60) - 2 + 'px';
    p.append(el('span', null, `${snapNow(t.col, m) === m && m % SNAP ? 'Now' : hm(new Date(2000, 0, 1, 0, m))} · ${lenLabel(d.mins)}`));
    t.col.append(p);
  } else if (t.head && d.mode === 'move') $('su-tray').classList.add('is-drop');
}

// A group drag: every selected block moves by the same time as the one
// dragged (across days too). [{ id, task, start (ms), mins }] at the new time.
function groupMoves(d, newStart) {
  const delta = newStart - Date.parse(d.start);
  const out = [];
  for (const id of suSel) {
    const t = S.today.open.find((x) => x.id === id);
    const p = planOf('g:' + id);
    if (t && p) out.push({ id, task: t, start: Date.parse(p.start) + delta, mins: p.mins });
  }
  return out;
}
const groupFits = (moves) => moves.every((m) => ld(new Date(m.start)) >= S.todayDate && ld(new Date(m.start)) === ld(new Date(m.start + m.mins * 60e3 - 1)));

async function onDragEnd(e) {
  const d = suDrag;
  document.removeEventListener('pointermove', onDragMove);
  document.querySelectorAll('.su-preview').forEach((p) => p.remove());
  document.querySelectorAll('.su-block.is-shifting').forEach((x) => x.classList.remove('is-shifting'));
  document.querySelectorAll('.su-list.is-drop').forEach((x) => x.classList.remove('is-drop'));
  $('su-tray').classList.remove('is-drop');
  if (d && d.ghost) d.ghost.remove();
  suDrag = null;
  if (!d) return;
  if (d.hold) clearTimeout(d.hold.timer);
  const fit = d.moved && d.hold && d.hold.on ? fitGap(targetAt(e.clientX, e.clientY).col, e.clientY, d) : null;
  // The release after a drag also fires a click on the column: not a "new task here".
  if (d.moved) suDragEnded = Date.now();
  if (!d.moved) {
    if (d.group) clearSel();
    // A click, not a drag: open details.
    if (d.kind === 'task') suSheet = { type: 'task', id: d.task.id };
    else if (d.id) suSheet = { type: 'break', id: d.id };
    return renderSetup();
  }
  const save = (start, mins) => (d.kind === 'break' ? api.setBreak(d.id || null, start ? { start, mins } : null) : api.plan(d.task.id, start ? { start, mins } : null));
  // Lit across a gap: split over its parts (a repeating task: just this one, as Remove gap).
  if (d.mode === 'resize' && d.hold && d.hold.on) {
    const g = d.hold.gap;
    S = await api.splitOver(d.task.id, g.parts.map((p) => ({ start: dateAt(g.day, p.a).toISOString(), mins: p.mins })));
    return render();
  }
  // A repeating task: this one, or this and the following ones?
  if (d.kind === 'task' && d.mode !== 'new' && metaOf('g:' + d.task.id).repeat) {
    if (!(await askRepeat(d.task))) return render();
  }
  if (fit && fit.key === d.hold.gap.key) S = await save(dateAt(fit.day, fit.a).toISOString(), fit.mins);
  else if (d.mode === 'resize') {
    const was = planOf('g:' + d.task.id);
    const also = d.kind === 'task' && was && was.mins !== d.mins ? await askDups(d.task) : [];
    if (!also) return (S = await api.repeatScope(d.task.id, null)), render();
    S = await save(d.start, d.mins);
    if (also.length) S = await api.taskDetail(also[0], { mins: d.mins, also: also.slice(1) });
  }
  else if (d.group) {
    const t = targetAt(e.clientX, e.clientY);
    const ids = [...suSel];
    if (t.col && t.col.dataset.day >= S.todayDate) {
      const moves = groupMoves(d, dateAt(t.col.dataset.day, colMinutes(t.col, e.clientY, d)).getTime());
      if (!groupFits(moves)) return render();
      // Repeating ones change this time only, as a single drag's "This one".
      for (const m of moves) if (metaOf('g:' + m.id).repeat) S = await api.repeatScope(m.id, 'one');
      S = await api.planMany(moves.map((m) => ({ id: m.id, start: new Date(m.start).toISOString(), mins: m.mins })));
    } else if (t.head) {
      for (const id of ids) S = await api.plan(id, null);
      clearSel();
    } else if (t.list) {
      for (const id of ids) await api.task('setDay', id, t.list.dataset.day);
      clearSel();
    }
    return render();
  } else {
    const t = targetAt(e.clientX, e.clientY);
    const ro = t.col ? reorderAt(t.col, e.clientY, d) : null;
    if (ro) {
      // Only the order changes: every block in the run keeps its length.
      for (const mv of ro.moves) if (mv.id !== d.task.id && metaOf('g:' + mv.id).repeat) S = await api.repeatScope(mv.id, 'one');
      S = await api.planMany(
        ro.moves.map((mv) => {
          const x = ro.blocks.find((b) => b.id === mv.id);
          return { id: mv.id, start: dateAt(ro.day, mv.a).toISOString(), mins: x.b - x.a };
        })
      );
      return render();
    }
    // Past days are view-only.
    if (t.col && t.col.dataset.day >= S.todayDate) S = await save(dateAt(t.col.dataset.day, colMinutes(t.col, e.clientY, d)).toISOString(), d.mins);
    // Onto a day shown as a list: set for that day, without a time.
    else if (t.list && d.kind === 'task') {
      const day = t.list.dataset.day;
      const p = planOf('g:' + d.task.id);
      if (p && ld(new Date(p.start)) === day) S = await save(null);
      if (d.task.due !== day || p) await api.task('setDay', d.task.id, day);
    }
    else if (t.head && d.mode === 'move') S = await save(null);
  }
  render();
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && suSel.size && !e.target.closest('input, textarea')) clearSel();
});

// Type (details pane): the task's type sets its length. ✨ asks Claude;
// picking one yourself corrects it, and the type learns this title's words.
// The picked type's usual length shows under it.
let typeMsg = null; // { id, text, until }
function typeRows(t, m) {
  const types = S.taskTypes || [];
  const ty = types.find((x) => x.id === m.type);
  const magic = el('button', 'su-magic');
  magic.innerHTML = ICON_MAGIC;
  magic.title = 'Ask Claude';
  magic.setAttribute('aria-label', 'Ask Claude for its type and length');
  magic.addEventListener('click', async () => {
    magic.classList.add('is-busy');
    magic.disabled = true;
    const r = await api.detectType(t.id);
    if (r && r.state) S = r.state;
    if (r && r.error) typeMsg = { id: t.id, text: r.error, until: Date.now() + 6e3 };
    render();
  });
  const auto = ty && m.typeBy && m.typeBy !== 'you';
  const setAll = async (v) => {
    const also = await askDups(t);
    for (const id of also ? [t.id, ...also] : []) S = await api.setType(id, v, id !== t.id);
    render();
  };
  const pick = selectBox(
    [{ v: null, label: 'None' }, ...(types.length ? [{ sep: true }] : []), ...types.map((x) => ({ v: x.id, label: x.name, meta: hLenShort(x.mins) })), { sep: true }, { input: true, placeholder: 'New type', onEnter: (name) => setAll(name) }],
    ty ? ty.id : null,
    setAll,
    { display: ty ? ty.name : 'None', mark: auto }
  );
  if (auto) pick.title = m.typeBy === 'claude' ? 'Set by Claude: pick another to correct it' : 'Matched by its words: pick another to correct it';
  const ctl = el('div', 'su-prop__pair');
  ctl.append(magic, pick);
  const out = [propRow('Type', ctl)];
  if (typeMsg && typeMsg.id === t.id && Date.now() < typeMsg.until) out.push(el('p', 'su-typemsg', typeMsg.text));
  return out;
}

// ---------- Task types window (Settings → Planner → Task types) ----------
// How the sorting is doing (Claude, and matching by title words: how many it
// sorted, how many you corrected, the last corrections), and the types
// themselves: name, usual length, the words they're recognised by, notes for Claude.
function openTypes() {
  document.querySelectorAll('.ty-modal').forEach((x) => x.remove());
  const back = el('div', 'su-modal ty-modal');
  const box = el('div', 'ty-box');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Task types');
  back.append(box);
  const close = () => (closeMenu(), back.remove(), document.removeEventListener('keydown', onKey, true));
  const onKey = (e) => {
    if (e.key !== 'Escape' || suMenu) return;
    if (e.target.closest && e.target.closest('.ty-box input') && e.target.value) return; // Esc in a field: just leave it
    e.stopPropagation();
    close();
  };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('pointerdown', (e) => e.target === back && close());
  const lengths = (cur) => [...new Set([...LENGTHS.map(([v]) => v), 240, cur])].sort((x, y) => x - y).map((v) => ({ v, label: hLenShort(v) }));
  const act = async (fn) => ((S = await fn()), paint());
  function paint() {
    const keep = box.scrollTop;
    const types = S.taskTypes || [];
    const st = S.typeStats || { claude: { set: 0, fixed: 0 }, match: { set: 0, fixed: 0 }, log: [] };
    const counts = {};
    for (const m of Object.values(S.plans || {})) if (m && m.type) counts[m.type] = (counts[m.type] || 0) + 1;
    box.replaceChildren();
    const top = el('div', 'ty-top');
    const x = el('button', 'su-tool su-close');
    x.innerHTML = '<svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7"/></svg>';
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', close);
    top.append(el('span', 'ty-title', 'Task types'), x);
    // The score.
    const score = el('div', 'ty-score');
    for (const [k, name] of [['claude', 'Claude'], ['match', 'Title words']]) {
      const c = st[k];
      const card = el('div', 'ty-card');
      const right = c.set ? Math.round(((c.set - c.fixed) / c.set) * 100) : null;
      card.append(el('span', 'ty-card__k', name), el('span', 'ty-card__n', right === null ? '—' : right + '%'), el('span', 'ty-card__d', c.set ? `${c.set} sorted · ${c.fixed} corrected` : '0 sorted'));
      card.title = right === null ? '' : `${right}% kept as sorted`;
      score.append(card);
    }
    const parts = [top, score];
    if (st.log.length) {
      const sec = el('div', 'ty-sec');
      const head = el('div', 'ty-sec__head');
      const reset = el('button', 'su-btn is-quiet ty-reset', 'Reset');
      reset.title = 'Start the score over';
      reset.addEventListener('click', () => act(() => api.resetTypeStats()));
      head.append(el('span', 'label', 'Corrected'), reset);
      const ul = el('ul', 'ty-log');
      for (const r of st.log.slice(0, 6)) {
        const li = el('li');
        li.append(el('span', 't', r.title), el('span', 'ch', `${r.from} → ${r.to}`), el('span', 'by', r.by === 'claude' ? 'Claude' : 'Words'));
        ul.append(li);
      }
      sec.append(head, ul);
      parts.push(sec);
    }
    // The types.
    const list = el('div', 'ty-sec');
    const typesHead = el('div', 'ty-sec__head');
    typesHead.append(el('span', 'label', 'Types'));
    list.append(typesHead);
    for (const ty of types) {
      const row = el('div', 'ty-type');
      const line = el('div', 'ty-type__line');
      const name = el('input', 'ty-name');
      name.type = 'text';
      name.maxLength = 40;
      name.value = ty.name;
      name.setAttribute('aria-label', 'Type name');
      onCommit(name, (v) => v.trim() && v.trim() !== ty.name && act(() => api.editType(ty.id, { name: v.trim() })));
      const n = counts[ty.id] || 0;
      const del = el('button', 'ty-del');
      del.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
      del.title = 'Delete type' + (n ? ` (${n} task${n > 1 ? 's' : ''} lose it)` : '');
      del.setAttribute('aria-label', 'Delete type');
      del.addEventListener('click', () => act(() => api.editType(ty.id, { remove: true })));
      line.append(name, el('span', 'ty-count', n ? `${n} task${n > 1 ? 's' : ''}` : ''), selectBox(lengths(ty.mins), ty.mins, (v) => act(() => api.editType(ty.id, { mins: v }))), del);
      // The words it's recognised by.
      const words = el('div', 'ty-words');
      for (const w of ty.keywords || []) {
        const chip = el('span', 'ty-word', w);
        const rm = el('button', null, '×');
        rm.setAttribute('aria-label', `Remove ${w}`);
        rm.addEventListener('click', () => act(() => api.editType(ty.id, { keywords: ty.keywords.filter((k) => k !== w) })));
        chip.append(rm);
        words.append(chip);
      }
      const addW = el('input', 'ty-addword');
      addW.type = 'text';
      addW.maxLength = 30;
      addW.placeholder = '+ word';
      addW.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') return addW.blur();
        if (e.key !== 'Enter' || !addW.value.trim()) return;
        const v = addW.value.trim();
        act(() => api.editType(ty.id, { keywords: [...(ty.keywords || []), v] })).then(() => {
          const again = box.querySelectorAll('.ty-addword')[types.indexOf(ty)];
          if (again) again.focus();
        });
      });
      words.append(addW);
      const notes = el('input', 'ty-notes');
      notes.type = 'text';
      notes.maxLength = 300;
      notes.value = ty.notes || '';
      notes.placeholder = 'Notes for Claude';
      onCommit(notes, (v) => v !== (ty.notes || '') && act(() => api.editType(ty.id, { notes: v })));
      row.append(line, words, notes);
      list.append(row);
    }
    const add = el('input', 'ty-new');
    add.type = 'text';
    add.maxLength = 40;
    add.placeholder = 'New type';
    add.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return add.blur();
      if (e.key !== 'Enter' || !add.value.trim()) return;
      const v = add.value.trim();
      act(() => api.addType(v, 30)).then(() => {
        const again = box.querySelector('.ty-new');
        if (again) again.focus();
      });
    });
    list.append(add);
    parts.push(list);
    box.append(...parts);
    box.scrollTop = keep;
  }
  paint();
  appEl.append(back);
  const first = box.querySelector('.ty-new');
  if (first && !(S.taskTypes || []).length) first.focus();
}

// ---------- Details pane controls: rows, dropdowns, switches, segments ----------
const hLenShort = (m) => (m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''));
const ICON_CHEV = '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 4.75 6 7.25l2.5-2.5"/></svg>';
const ICON_CHECK = '<svg class="ok" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.4 5 8.8l4.6-5.3"/></svg>';
function propRow(label, control, cls = '') {
  const row = el('div', 'su-prop' + (cls ? ' ' + cls : ''));
  const v = el('div', 'su-prop__v');
  v.append(control);
  row.append(el('span', 'su-prop__k', label), v);
  return row;
}
// A dropdown: the value and a chevron; a menu of options opens under it
// (above, if there's no room). items: { v, label, meta } | { sep } |
// { input, placeholder, onEnter(text) }. Arrows move, Enter picks, Esc closes.
let suMenu = null;
function closeMenu() {
  if (!suMenu) return;
  const owner = suMenu.owner;
  const gone = suMenu.gone;
  suMenu.remove();
  suMenu = null;
  if (owner && owner.isConnected) owner.setAttribute('aria-expanded', 'false');
  if (gone) gone();
}
// The calendar: a month at a time, under whatever opened it (above, with no
// room below). The Planner's one way to pick a date; days gone by are off.
function openCal(anchor, value, onPick) {
  closeMenu();
  const min = S.todayDate;
  let at = value && value > min ? value : min; // the day the arrow keys are on
  const box = el('div', 'su-menu cal');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Pick a date');
  box.tabIndex = -1;
  box.owner = anchor;
  const title = el('span', 'cal__m');
  const step = (n, label, d) => {
    const b = el('button', 'cal__nav');
    b.setAttribute('aria-label', label);
    b.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${d}"/></svg>`;
    b.addEventListener('click', () => month(n));
    return b;
  };
  const prev = step(-1, 'Month before', 'M7.25 3.5 4.75 6l2.5 2.5');
  const next = step(1, 'Next month', 'M4.75 3.5 7.25 6l-2.5 2.5');
  const head = el('div', 'cal__head');
  head.append(title, prev, next);
  const grid = el('div', 'cal__grid');
  const go = (k) => ((at = k < min ? min : k), paint());
  // Same day of the next month, or its last one.
  const month = (n) => {
    const d = dateAt(at, 720);
    const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0);
    go(ld(new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate()))));
  };
  const paint = () => {
    const d = dateAt(at, 720);
    const [y, m] = [d.getFullYear(), d.getMonth()];
    title.textContent = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    prev.disabled = at.slice(0, 7) <= min.slice(0, 7);
    const cells = [...'SMTWTFS'].map((x) => el('span', 'cal__w', x));
    for (let i = new Date(y, m, 1).getDay(); i > 0; i--) cells.push(el('span'));
    for (let i = 1; i <= new Date(y, m + 1, 0).getDate(); i++) {
      const k = ld(new Date(y, m, i));
      const b = el('button', 'cal__d' + (k === value ? ' is-on' : '') + (k === min ? ' is-today' : ''), String(i));
      b.disabled = k < min;
      b.dataset.day = k;
      b.tabIndex = k === at ? 0 : -1;
      b.setAttribute('aria-label', dateAt(k, 720).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }));
      if (k === value) b.setAttribute('aria-current', 'date');
      b.addEventListener('click', () => (closeMenu(), k !== value && onPick(k)));
      cells.push(b);
    }
    grid.replaceChildren(...cells);
  };
  box.addEventListener('click', (e) => e.stopPropagation());
  box.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
      return anchor.isConnected && anchor.focus();
    }
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (by) go(ld(dateAt(at, by * 1440 + 720)));
    else if (e.key === 'PageUp' || e.key === 'PageDown') month(e.key === 'PageUp' ? -1 : 1);
    else return;
    e.preventDefault();
    grid.querySelector('[tabindex="0"]').focus();
  });
  paint();
  box.append(head, grid);
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  const [w, h] = [box.offsetWidth, box.offsetHeight];
  const y = r.bottom + 6 + h <= innerHeight - 8 || r.top < h + 14 ? r.bottom + 6 : r.top - 6 - h;
  box.style.left = Math.max(8, Math.min(anchor.matches('.sv-day') ? r.left : r.right - w, innerWidth - w - 8)) + 'px';
  box.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
  suMenu = box;
  box.gone = () => setTimeout(render, 0); // whatever came in while it was open
  anchor.setAttribute('aria-expanded', 'true');
  grid.querySelector('[tabindex="0"]').focus({ preventScroll: true });
}
// "+ Date" at the end of a row of dates.
function addDate(cls, onPick) {
  const b = el('button', cls, '+ Date');
  b.addEventListener('click', (e) => (e.stopPropagation(), suMenu && suMenu.owner === b ? closeMenu() : openCal(b, null, onPick)));
  return b;
}
function selectBox(items, value, onPick, { display = null, mark = false } = {}) {
  const b = el('button', 'su-select');
  b.setAttribute('aria-haspopup', 'listbox');
  b.setAttribute('aria-expanded', 'false');
  const cur = items.find((x) => !x.sep && !x.input && x.v === value);
  const v = el('span', 'v', display || (cur ? cur.label : '—'));
  if (mark) v.prepend(el('span', 'mark', '✦'));
  b.append(v);
  b.insertAdjacentHTML('beforeend', ICON_CHEV);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (suMenu && suMenu.owner === b) return closeMenu();
    openMenu(b, items, value, onPick);
  });
  return b;
}
function openMenu(btn, items, value, onPick) {
  closeMenu();
  const host = btn.closest('#su-sheet, .ty-box, .bulk-pop') || document.body;
  const menu = el('div', 'su-menu');
  menu.setAttribute('role', 'listbox');
  menu.owner = btn;
  for (const it of items) {
    if (it.sep) {
      menu.append(el('div', 'su-menu__sep'));
      continue;
    }
    if (it.input) {
      const i = el('input', 'su-menu__input');
      i.type = 'text';
      i.maxLength = 40;
      i.placeholder = it.placeholder;
      i.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') return closeMenu(), btn.focus();
        if (e.key === 'ArrowUp') return e.preventDefault(), moveIn(menu, -1);
        if (e.key !== 'Enter' || !i.value.trim()) return;
        const text = i.value.trim();
        closeMenu();
        it.onEnter(text);
      });
      menu.append(i);
      continue;
    }
    const o = el('button', 'su-menu__opt' + (it.v === value ? ' is-on' : ''));
    o.setAttribute('role', 'option');
    o.setAttribute('aria-selected', String(it.v === value));
    o.append(el('span', 'l', it.label));
    if (it.meta) o.append(el('span', 'm', it.meta));
    o.insertAdjacentHTML('beforeend', ICON_CHECK);
    o.addEventListener('click', (e) => {
      e.stopPropagation();
      closeMenu();
      if (it.v !== value) onPick(it.v);
    });
    menu.append(o);
  }
  host.append(menu);
  const hr = host.getBoundingClientRect();
  const br = btn.getBoundingClientRect();
  const top = br.bottom - hr.top + host.scrollTop + 6;
  menu.style.right = Math.max(8, hr.right - br.right) + 'px';
  menu.style.top = top + 'px';
  const mh = menu.offsetHeight;
  const free = host.matches('.bulk-pop'); // nothing cuts it off but the window
  if (br.bottom + 6 + mh > (free ? innerHeight : hr.bottom) - 8 && br.top - (free ? 0 : hr.top) > mh + 6) menu.style.top = br.top - hr.top + host.scrollTop - 6 - mh + 'px';
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') e.preventDefault(), moveIn(menu, e.key === 'ArrowDown' ? 1 : -1);
    else if (e.key === 'Escape') e.stopPropagation(), closeMenu(), btn.focus();
  });
  suMenu = menu;
  btn.setAttribute('aria-expanded', 'true');
  (menu.querySelector('.su-menu__opt.is-on') || menu.querySelector('.su-menu__opt, .su-menu__input')).focus({ preventScroll: true });
}
function moveIn(menu, dir) {
  const all = [...menu.querySelectorAll('.su-menu__opt, .su-menu__input')];
  const i = all.indexOf(document.activeElement);
  const next = all[Math.min(Math.max(i + dir, 0), all.length - 1)];
  if (next) next.focus({ preventScroll: true });
}
document.addEventListener('pointerdown', (e) => {
  if (suMenu && !suMenu.contains(e.target) && !(suMenu.owner && suMenu.owner.contains(e.target))) closeMenu();
}, true);
// An on/off switch.
function switchBox(on, onChange, label) {
  const b = el('button', 'su-switch');
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', String(on));
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => onChange(!on));
  return b;
}
// A segmented control: a few options side by side on one track.
function segmented(options, current, onPick) {
  const w = el('div', 'su-seg');
  for (const [v, label] of options) {
    const b = el('button', 'su-seg__b', label);
    b.setAttribute('aria-pressed', String(v === current));
    b.addEventListener('click', () => v !== current && onPick(v));
    w.append(b);
  }
  return w;
}

// ---------- Setup side sheet: task details, a break, or the day structure ----------

function tabsRow(options, current, onPick) {
  const row = el('div', 'tabs');
  for (const [value, label] of options) {
    const b = el('button', 'tab', label);
    b.setAttribute('aria-selected', String(value === current));
    b.addEventListener('click', () => onPick(value));
    row.append(b);
  }
  return row;
}

// Where a task's details open: 'modal' (the middle) or 'side'.
const viewKey = () => (planTab === 'tasks' ? 'tasks' : 'days');
const sheetView = () => (S.settings.taskView || {})[viewKey()] || 'side';
function closeSheet() {
  // A field still being typed in saves as it's left.
  if ($('su-sheet').contains(document.activeElement)) document.activeElement.blur();
  suSheet = null;
  renderSetup();
}
function sheetTop(titleNode) {
  const top = el('div', 'su-sheet__top');
  const close = el('button', 'su-tool su-close');
  close.innerHTML = '<svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7"/></svg>';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closeSheet);
  const tools = el('div', 'su-sheet__tools');
  if (suSheet.type === 'task') {
    // Pop-up or side pane, kept apart for Tasks and for Today / Week.
    const to = sheetView() === 'modal' ? 'side' : 'modal';
    const b = el('button', 'su-sheet__view');
    b.innerHTML = to === 'side' ? '<svg viewBox="0 0 14 14"><rect x="1.5" y="2.5" width="11" height="9" rx="1.5"/><path d="M8.5 2.5v9"/></svg>' : '<svg viewBox="0 0 14 14"><rect x="1.5" y="2.5" width="11" height="9" rx="1.5"/><rect x="4.5" y="5" width="5" height="4" rx=".6"/></svg>';
    b.title = to === 'side' ? 'Open at the side' : 'Open as a pop-up';
    b.setAttribute('aria-label', b.title);
    b.addEventListener('click', async () => ((S = await api.updateSettings({ taskView: { [viewKey()]: to } })), render()));
    tools.append(b);
  }
  tools.append(close);
  top.append(titleNode, tools);
  return top;
}

const LENGTHS = [15, 30, 45, 60, 90, 120, 180].map((m) => [m, lenLabel(m)]);

function renderSheet() {
  const sheet = $('su-sheet');
  // Don't rebuild while you're typing in it; tab clicks still refresh it.
  const typing = document.activeElement && sheet.contains(document.activeElement) && document.activeElement.matches('input, textarea');
  // Nor while one of its dropdowns is open (a state push would close it mid-pick).
  const menuOpen = !!(suMenu && suMenu.isConnected);
  if (!suSheet || ((typing || menuOpen) && sheet.dataset.for === JSON.stringify(suSheet))) {
    sheet.hidden = !suSheet;
    if (suSheet && sheet.paintItems) sheet.paintItems(); // the subtask list still keeps up
    return;
  }
  sheet.paintItems = null;
  sheet.dataset.for = JSON.stringify(suSheet);
  sheet.replaceChildren();
  closeMenu(); // went with the old content
  sheet.hidden = false;
  sheet.classList.toggle('is-structure', suSheet.type === 'structure' || suSheet.type === 'saved');
  sheet.classList.toggle('is-saved', suSheet.type === 'saved');
  sheet.classList.toggle('is-task', suSheet.type === 'task');
  sheet.classList.toggle('is-modal', suSheet.type === 'task' && sheetView() === 'modal');

  if (suSheet.type === 'task') {
    const t = S.today.open.find((x) => x.id === suSheet.id);
    if (!t) return ((suSheet = null), (sheet.hidden = true));
    const m = metaOf('g:' + t.id);
    const p = m.plan;
    const name = el('input', 'su-sheet__name');
    name.type = 'text';
    name.value = t.title;
    onCommit(name, async (v) => {
      if (!v.trim() || v.trim() === t.title) return;
      if (!(await editShared(t, { title: v.trim() }))) name.value = t.title;
      render();
    });
    const notes = el('textarea');
    notes.placeholder = 'Notes';
    notes.value = t.notes || '';
    onCommit(notes, async (v) => ((S = await api.taskDetail(t.id, { notes: v })), render()));
    // Day and time: pick either to plan it from here. A time without a day is today.
    const curDay = p ? ld(new Date(p.start)) : t.due || null;
    const planAt = async (day, time) => {
      const start = dateAt(day, toMin(time)).toISOString();
      if (p && start === new Date(p.start).toISOString()) return;
      if (p && m.repeat && !(await askRepeat(t))) return render();
      S = await api.plan(t.id, { start, mins: (p && p.mins) || m.mins || 30 });
      render();
    };
    const curTime = p ? hhmmOf(new Date(p.start).getHours() * 60 + new Date(p.start).getMinutes()) : '';
    const toDay = async (d) => {
      if (p && d) return planAt(d, curTime);
      if (p && m.repeat && !(await askRepeat(t))) return render();
      await api.task('setDay', t.id, d || '');
      S = await api.getState();
      render();
    };
    const day = dayBox(curDay, toDay);
    const time = el('input', 'su-time-in');
    time.type = 'time';
    time.value = curTime;
    time.setAttribute('aria-label', 'Start time');
    onCommit(time, (v) => planAt(curDay && curDay >= S.todayDate ? curDay : S.todayDate, v));
    const when = el('div', 'su-prop__pair');
    when.append(time);
    if (p) when.append(el('span', 'su-prop__to', '– ' + hm(Date.parse(p.start) + p.mins * 60e3)));
    const curLen = (p && p.mins) || m.mins || 30;
    const lengthOpts = [...new Set([...LENGTHS.map(([v]) => v), 240, curLen])].sort((x, y) => x - y).map((v) => ({ v, label: hLenShort(v) }));
    const length = selectBox(lengthOpts, curLen, async (v) => {
      if (v !== curLen) await editShared(t, { mins: v });
      render();
    });
    // Repeat: presets, or Custom (every N days/weeks/months, chosen weekdays).
    // (Repeats live in One Focus: finishing one adds the next to Google Tasks.)
    const isCustom = m.repeat && typeof m.repeat === 'object';
    const setRepeat = async (v) => ((S = await api.taskDetail(t.id, { repeat: v })), render());
    const repeat = selectBox(
      [{ v: null, label: 'Never' }, { v: 'daily', label: 'Daily' }, { v: 'weekdays', label: 'Weekdays' }, { v: 'weekly', label: 'Weekly' }, { sep: true }, { v: 'custom', label: 'Custom' }],
      isCustom ? 'custom' : m.repeat || null,
      (v) => setRepeat(v === 'custom' ? { every: 1, unit: 'week', days: [dateAt(t.due || S.todayDate, 12 * 60).getDay()] } : v),
      { display: isCustom ? repeatLabel(m.repeat, t.due || S.todayDate) : null }
    );
    repeat.title = 'Repeats live in One Focus: finishing it adds the next one to Google Tasks. A repeat set in the Google Tasks app can’t be seen here.';
    const custom = el('div', 'su-custom');
    if (isCustom) {
      const r = m.repeat;
      const row = el('div', 'su-custom__row');
      const stepper = el('div', 'su-stepper');
      const minus = el('button', 'su-step', '−');
      const plus = el('button', 'su-step', '+');
      minus.setAttribute('aria-label', 'Less often');
      plus.setAttribute('aria-label', 'More apart');
      minus.addEventListener('click', () => r.every > 1 && setRepeat({ ...r, every: r.every - 1 }));
      plus.addEventListener('click', () => setRepeat({ ...r, every: r.every + 1 }));
      stepper.append(minus, el('span', 'su-every', String(r.every)), plus);
      const unit = segmented([['day', r.every > 1 ? 'Days' : 'Day'], ['week', r.every > 1 ? 'Weeks' : 'Week'], ['month', r.every > 1 ? 'Months' : 'Month']], r.unit, (u) => setRepeat({ ...r, unit: u }));
      unit.classList.add('is-full');
      row.append(el('span', 'su-prop__k', 'Every'), stepper);
      custom.append(row, unit);
      if (r.unit === 'week') {
        const dow = el('div', 'su-dow');
        // Monday first, like the rest of the week.
        for (const d of [1, 2, 3, 4, 5, 6, 0]) {
          const b = el('button', 'su-dow__d', 'SMTWTFS'[d]);
          b.title = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d];
          b.setAttribute('aria-pressed', String(r.days.includes(d)));
          b.addEventListener('click', () => {
            const days = r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d];
            if (days.length) setRepeat({ ...r, days });
          });
          dow.append(b);
        }
        custom.append(dow);
      }
    }
    // Actions: Start now on its own, the rest two by two, Delete last.
    const acts = el('div', 'su-acts');
    const grid = el('div', 'su-acts__grid');
    const act = (label, fn, cls = '') => {
      const b = el('button', 'su-btn' + cls, label);
      b.addEventListener('click', fn);
      return b;
    };
    if (!t.done && !(S.current && S.current.googleId === t.id))
      // Start it now: begin tracking and move its plan to now (same length).
      acts.append(
        act('Start now', async () => {
          const n = new Date();
          n.setSeconds(0, 0);
          suSheet = null;
          if (p || m.mins) S = await api.plan(t.id, { start: n.toISOString(), mins: (p && p.mins) || m.mins || 30, now: true });
          await startWithClaim(t.id);
          render();
        }, ' is-main')
      );
    if (!t.done)
      // Plan it from the now-line exactly (not the 15-minute grid).
      grid.append(
        act('Move to now', async () => {
          const n = new Date();
          n.setSeconds(0, 0);
          S = await api.plan(t.id, { start: n.toISOString(), mins: (p && p.mins) || m.mins || 30, now: true });
          render();
        })
      );
    if (p) grid.append(act('Unplan', async () => ((S = await api.plan(t.id, null)), render())));
    // Edit time: fix the logged stretches (started earlier, ran longer, forgot to stop).
    const timeBtn = act('Edit time', () => {
      suTimeFor = suTimeFor === t.id ? null : t.id;
      if (suTimeFor && !logData) api.getLog().then((d) => ((logData = d), renderSetup()));
      renderSetup();
    }, suTimeFor === t.id ? ' is-on' : '');
    const dupBtn = act('Duplicate', (e) => (e.ctrlKey || e.metaKey ? api.quickDuplicate(t.id) : openDuplicate(t)));
    dupBtn.title = 'Ctrl + click: one copy right under it';
    grid.append(timeBtn, dupBtn);
    if (grid.children.length % 2) grid.lastChild.classList.add('is-wide');
    acts.append(grid);
    acts.append(
      act('Delete', async () => {
        if ((await deleteTask(t)) && suSheet && suSheet.id === t.id) (suSheet = null), render();
      }, ' is-quiet')
    );
    sheet.append(sheetTop(name), notes);
    // The details, one row each: label left, control right.
    const props = el('div', 'su-props');
    props.append(propRow('Day', day), propRow('Time', when), propRow('Length', length));
    props.append(...typeRows(t, m));
    props.append(propRow('Repeat', repeat));
    if (isCustom) props.append(custom);
    // List: which Google list it's in; another one moves it there. Only with several lists on.
    const lists = S.shownLists || [];
    if (lists.length > 1) {
      const inList = t.list || S.mainListId;
      props.append(propRow('List', selectBox(lists.map((l) => ({ v: l.id, label: l.name })), inList, async (v) => ((S = await api.taskDetail(t.id, { list: v })), render()))));
    }
    // Stays put: a pinned block stays where it is when others move around it.
    if (feat('fit')) props.append(propRow('Stays put', switchBox(!!m.pinned, async (v) => ((S = await api.setMeta('g:' + t.id, { pinned: v })), render()), 'Stays put')));
    sheet.append(props);
    // Items: Google subtasks, as a checklist.
    // Painted on its own, so it updates while you type in the pane.
    const items = el('ul', 'su-items');
    const itemsMeta = el('span', 'su-section__meta');
    const paintItems = () => {
      const list = (S.today.open.find((x) => x.id === suSheet.id) || t).items || [];
      const sig = JSON.stringify(list.map((x) => [x.id, x.title, x.done, (S.itemMins || {})[x.id] || 0]));
      if (items.dataset.sig === sig) return;
      items.dataset.sig = sig;
      items.replaceChildren();
      const total = list.reduce((a, x) => a + ((S.itemMins || {})[x.id] || 0), 0);
      itemsMeta.textContent = [list.length ? `${list.filter((x) => x.done).length}/${list.length}` : '', total ? hLen(total) : ''].filter(Boolean).join(' · ');
      for (const it of list) {
        const li = el('li', it.done ? 'is-done' : '');
        const check = el('button', 'check');
        check.setAttribute('aria-label', it.done ? 'Mark not done' : 'Mark done');
        check.addEventListener('click', async () => ((S = await api.item(t.id, 'toggle', it.id)), render()));
        const x = el('button', 'act x', '×');
        x.title = 'Remove item';
        x.addEventListener('click', async () => ((S = await api.item(t.id, 'delete', it.id)), render()));
        // A time for each item: tap to pick, tap the picked one again to clear.
        const im = (S.itemMins || {})[it.id];
        const time = el('button', 'act it-time' + (im ? ' is-set' : ''), im ? hLen(im) : '+ time');
        time.title = 'Time for this item';
        time.addEventListener('click', () => {
          const pick = el('span', 'it-pick');
          for (const n of [5, 10, 15, 20, 30, 45, 60, 90]) {
            const c = el('button', 'act' + (n === im ? ' is-on' : ''), n < 60 ? n + 'm' : n / 60 + 'h' + (n % 60 ? ' ' + (n % 60) + 'm' : ''));
            c.addEventListener('click', async () => ((S = await api.item(t.id, 'mins', it.id, n === im ? 0 : n)), render()));
            pick.append(c);
          }
          time.replaceWith(pick);
        });
        li.append(check, el('span', 't', it.title), time, x);
        items.append(li);
      }
    };
    paintItems();
    sheet.paintItems = paintItems;
    const addItem = el('input', 'su-items__add');
    addItem.type = 'text';
    addItem.placeholder = 'Add a subtask';
    addItem.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter' || !addItem.value.trim()) return;
      const v = addItem.value.trim();
      addItem.value = '';
      S = await api.item(t.id, 'add', null, v);
      render();
      // Clear of the buttons pinned at the pane's bottom.
      if (addItem.isConnected) sheet.scrollTop += Math.max(0, addItem.getBoundingClientRect().bottom + 12 - acts.getBoundingClientRect().top);
    });
    if (feat('items')) {
      const sec = el('section', 'su-section');
      const head = el('div', 'su-section__head');
      head.append(el('span', 'label', 'Subtasks'), itemsMeta);
      sec.append(head, items, addItem);
      sheet.append(sec);
    }
    if (suTimeFor === t.id) sheet.append(...timeEditor(t));
    sheet.append(acts);
    return;
  }

  if (suSheet.type === 'break') {
    const b = (S.breaks || []).find((x) => x.id === suSheet.id);
    if (!b) return ((suSheet = null), (sheet.hidden = true));
    const length = tabsRow(LENGTHS.slice(0, 5), b.mins, async (v) => ((S = await api.setBreak(b.id, { start: b.start, mins: v })), render()));
    const acts = el('div', 'acts-row');
    const del = el('button', 'act', 'Remove break');
    del.addEventListener('click', async () => {
      suSheet = null;
      S = await api.setBreak(b.id, null);
      render();
    });
    acts.append(del);
    sheet.append(sheetTop(el('span', 'su-sheet__name', 'Break')), el('p', 'when', `${shortDay.format(new Date(b.start))} · ${hm(b.start)}–${hm(Date.parse(b.start) + b.mins * 60e3)}`), el('span', 'label', 'Length'), length, acts);
    return;
  }

  if (suSheet.type === 'saved') return savedSheet(sheet);

  // Day structure: day types (Workday, Weekend…), each with its hours, work
  // blocks and fixed times; which weekdays use which type; dates set apart. Off is
  // a type too (no hours). Shown as faint bands; plan anything anywhere.
  // Every change is worked out from the structure as saved at that moment, in
  // turn, so several edits made before the pane closes all keep.
  const DS0 = { start: '09:00', end: '17:30', work: [['09:00', '12:00'], ['13:00', '17:30']], weekends: false };
  const read = () => {
    const ds = (S && S.settings.dayStructure) || DS0;
    const types = ds.types || [];
    const week = Array.isArray(ds.week) && ds.week.length === 7 ? ds.week : [0, 1, 2, 3, 4, 5, 6].map((i) => (i === 0 || i === 6 ? (ds.weekends ? 'base' : 'off') : 'base'));
    return { ds, types, week, dates: ds.dates || {} };
  };
  const save = (fn) =>
    (dsChain = dsChain
      .then(async () => {
        const r = read();
        const next = fn(r);
        if (next) S = await api.updateSettings({ dayStructure: { ...r.ds, week: r.week, dates: r.dates, ...next } });
      })
      .catch(() => {})
      .then(() => render()));
  if (!S.settings.dayStructure) save(() => ({}));
  const { ds, types, week, dates } = read();
  const cur = dsType === 'off' || dsType === 'base' || types.some((t) => t.id === dsType) ? dsType : 'base';
  const editT = cur === 'base' ? ds : types.find((t) => t.id === cur);
  // The type being edited, as saved now (the base type is the structure itself).
  const typeOf = (r) => (cur === 'base' ? r.ds : r.types.find((t) => t.id === cur));
  // Write the type being edited back; patch may be a function of that type.
  const saveT = (patch) =>
    save((r) => {
      const t = typeOf(r);
      if (!t) return null;
      const p = typeof patch === 'function' ? patch(t) : patch;
      return cur === 'base' ? p : { types: r.types.map((x) => (x.id === cur ? { ...x, ...p } : x)) };
    });
  const timeIn = (v, onChange) => {
    const i = el('input');
    i.type = 'time';
    i.value = v;
    return onCommit(i, onChange);
  };
  // Work block accents: a dot that steps through a few soft colours, then none.
  const TINTS = ['sage', 'sky', 'amber', 'rose', 'violet'];
  // One section: its label (and + Add, on the same line, at the right), then its content.
  const sec = (label, add, ...content) => {
    const box = el('section', 'ds-sec');
    const head = el('div', 'ds-sec__head');
    head.append(el('span', 'label', label));
    if (add) head.append(add);
    box.append(head, ...content);
    return box;
  };
  // A time range across the pane's full width: [dot] from – to [×]. Every
  // section's rows share the same columns, so all the times line up.
  const rangeRow = (pair, onChange, onRemove, named, tinted) => {
    const r = el('div', 'ds-row');
    if (named) {
      const nm = el('input', 'ds-fixname');
      Object.assign(nm, { type: 'text', value: pair[2] || '', maxLength: 30, spellcheck: false, placeholder: 'Name' });
      nm.addEventListener('keydown', (e) => (e.stopPropagation(), e.key === 'Enter' && nm.blur()));
      nm.addEventListener('change', () => onChange((q) => [q[0], q[1], nm.value.trim()]));
      r.append(nm);
    }
    if (tinted) {
      const dot = el('button', 'ds-tint');
      if (pair[2]) dot.dataset.tint = pair[2];
      dot.title = 'Colour';
      dot.setAttribute('aria-label', 'Colour: ' + (pair[2] || 'none'));
      dot.addEventListener('click', () =>
        onChange((q) => {
          const next = TINTS[TINTS.indexOf(q[2]) + 1];
          return next ? [q[0], q[1], next] : [q[0], q[1]];
        })
      );
      r.append(dot);
    } else r.append(el('span'));
    r.append(timeIn(pair[0], (v) => onChange((q) => [v, ...q.slice(1)])), el('span', 'ds-dash', '–'), timeIn(pair[1], (v) => onChange((q) => [q[0], v, ...q.slice(2)])));
    if (onRemove) {
      const rm = el('button', 'ds-x', '×');
      rm.title = 'Remove';
      rm.setAttribute('aria-label', 'Remove');
      rm.addEventListener('click', onRemove);
      r.append(rm);
    } else r.append(el('span'));
    return r;
  };
  const list = (field, label, fallback, named, tinted) => {
    const arr = editT[field] || [];
    const add = el('button', 'ds-add', '+ Add');
    add.addEventListener('click', () => saveT((t) => ({ [field]: [...(t[field] || []), fallback] })));
    const rows = arr.map((pair, i) =>
      rangeRow(
        pair,
        (edit) => saveT((t) => ({ [field]: (t[field] || []).map((x, j) => (j === i ? edit(x) : x)) })),
        () => saveT((t) => ({ [field]: (t[field] || []).filter((_, j) => j !== i) })),
        named,
        tinted
      )
    );
    return sec(label, add, ...(rows.length ? [el('div', 'ds-rows')] : []).map((box) => (box.append(...rows), box)));
  };

  // Types: Workday · Weekend · … · Off · +
  const chips = el('div', 'ds-types');
  const chip = (id, name) => {
    const b = el('button', 'ds-type', name);
    b.setAttribute('aria-pressed', String(cur === id));
    b.addEventListener('click', () => ((dsType = id), renderSetup()));
    return b;
  };
  chips.append(chip('base', 'Workday'), ...types.map((t) => chip(t.id, t.name)), chip('off', 'Off'));
  if (types.length < 6) {
    const plus = el('button', 'ds-type ds-type--add', '+');
    plus.title = 'New day type';
    plus.addEventListener('click', () => {
      const id = 't' + Date.now().toString(36);
      dsType = id;
      const name = types.some((t) => t.name === 'Weekend') ? 'Day ' + (types.length + 2) : 'Weekend';
      save((r) => ({ types: [...r.types, { id, name, start: '10:00', end: '15:00', work: [] }] }));
    });
    chips.append(plus);
  }

  // Days: the weekdays on this type (tap a free day to use it; tap again: off).
  // A day another type uses is blocked until it's freed there (or set Off).
  const days = el('div', 'ds-days');
  const order = [1, 2, 3, 4, 5, 6, 0];
  for (const i of order) {
    const b = el('button', 'ds-day', 'SMTWTFS'[i]);
    b.title = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i] + ' · ' + (week[i] === 'off' ? 'Off' : week[i] === 'base' ? 'Workday' : (types.find((t) => t.id === week[i]) || {}).name || 'Workday');
    b.setAttribute('aria-pressed', String(week[i] === cur));
    b.disabled = cur !== 'off' && week[i] !== cur && week[i] !== 'off';
    b.addEventListener('click', () =>
      save((r) => {
        const next = r.week.slice();
        next[i] = r.week[i] === cur ? (cur === 'off' ? 'base' : 'off') : cur;
        return { week: next };
      })
    );
    days.append(b);
  }

  // Dates: specific days on this type (e.g. a holiday Off, a Saturday shoot).
  const dateBox = el('div', 'ds-dates');
  for (const [k, r] of Object.entries(dates).sort()) {
    if (r !== cur) continue;
    const c = el('span', 'ds-date');
    c.append(el('span', null, new Date(k + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })));
    const x = el('button', 'act', '×');
    x.title = 'Remove date';
    x.addEventListener('click', () =>
      save((r) => {
        const next = { ...r.dates };
        delete next[k];
        return { dates: next };
      })
    );
    c.append(x);
    dateBox.append(c);
  }
  dateBox.append(addDate('sv-day', (v) => save((r) => ({ dates: { ...r.dates, [v]: cur } }))));

  const parts = [sheetTop(el('span', 'su-sheet__name', 'Structure')), chips];
  if (cur !== 'off') {
    if (cur !== 'base') {
      const nm = el('input', 'ds-name');
      Object.assign(nm, { type: 'text', value: editT.name, maxLength: 24, spellcheck: false });
      nm.addEventListener('keydown', (e) => (e.stopPropagation(), e.key === 'Enter' && nm.blur()));
      nm.addEventListener('change', () => nm.value.trim() && saveT({ name: nm.value.trim() }));
      parts.push(sec('Name', null, nm));
    }
    const hours = rangeRow([editT.start, editT.end], (edit) => saveT((t) => { const [a, b] = edit([t.start, t.end]); return { start: a, end: b }; }), null);
    parts.push(sec('Hours', null, hours), list('work', 'Work blocks', ['14:00', '16:00'], false, true), list('fixed', 'Fixed', ['16:00', '16:30', 'Review'], true));
  }
  parts.push(sec('Days', null, days), sec('Dates', null, dateBox));
  const acts = el('div', 'acts-row');
  if (cur !== 'base' && cur !== 'off') {
    const del = el('button', 'act', 'Remove ' + editT.name);
    del.addEventListener('click', () => {
      dsType = 'base';
      save((r) => {
        const nd = {};
        for (const [k, v] of Object.entries(r.dates)) if (v !== cur) nd[k] = v;
        return { types: r.types.filter((t) => t.id !== cur), week: r.week.map((v) => (v === cur ? 'off' : v)), dates: nd };
      });
    });
    acts.append(del);
  }
  // Duplicate: the same hours, work blocks and fixed times under a new name,
  // on no days or dates yet.
  if (cur !== 'off' && types.length < 6) {
    const dup = el('button', 'act', 'Duplicate');
    dup.addEventListener('click', () => {
      const id = 't' + Date.now().toString(36);
      const from = cur;
      dsType = id;
      save((r) => {
        const t = from === 'base' ? r.ds : r.types.find((x) => x.id === from);
        if (!t || r.types.length >= 6) return null;
        const taken = new Set(['Workday', ...r.types.map((x) => x.name)]);
        const stem = (from === 'base' ? 'Workday' : t.name).replace(/ \d+$/, '').slice(0, 21);
        let n = 2;
        while (taken.has(`${stem} ${n}`)) n++;
        return { types: [...r.types, { id, name: `${stem} ${n}`, start: t.start, end: t.end, work: t.work, fixed: t.fixed }] };
      });
    });
    acts.append(dup);
  }
  const clear = el('button', 'act', 'Clear structure');
  clear.addEventListener('click', () => {
    suSheet = null;
    dsChain = dsChain.then(async () => (S = await api.updateSettings({ dayStructure: null }))).catch(() => {}).then(() => render());
  });
  acts.append(clear);
  parts.push(acts);
  sheet.append(...parts);
}

// A day as a dropdown: the next seven, any other from a date picker, or none.
function dayBox(value, onPick, display = null) {
  const label = (k) => (k === S.todayDate ? 'Today' : k === ld(dateAt(S.todayDate, 36 * 60)) ? 'Tomorrow' : shortDay.format(dateAt(k, 12 * 60)));
  const next = [0, 1, 2, 3, 4, 5, 6].map((i) => ld(dateAt(S.todayDate, (i * 24 + 12) * 60)));
  if (display) value = undefined; // several days: none is ticked
  const pick = (v) => {
    if (v !== 'other') return onPick(v);
    openCal(box, value || null, onPick);
  };
  const box = selectBox([...next.map((k) => ({ v: k, label: label(k) })), { v: 'other', label: 'Other date' }, { sep: true }, { v: null, label: 'No day' }], value, pick, { display: display || (value ? label(value) : 'No day') });
  return box;
}

// ---------- Several tasks at once ----------
// A small pop-up at the pointer with what makes sense for all of them. Each
// change is saved as it's picked and the pop-up stays for the next one; values
// they don't share read Mixed. The actions at the bottom close it.
let bulkPaint = null; // redraws the open pop-up
function bulkEdit(at) {
  document.querySelectorAll('.adj-pop, .bulk-pop').forEach((x) => x.remove());
  const pop = el('div', 'bulk-pop');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Edit tasks');
  let sure = false; // Delete asks once, in its own button
  const close = () => {
    closeMenu();
    pop.remove();
    bulkPaint = null;
    document.removeEventListener('pointerdown', away, true);
    document.removeEventListener('keydown', key, true);
  };
  const away = (e) => !pop.contains(e.target) && !e.target.closest('.cal') && close();
  const key = (e) => {
    if (e.key !== 'Escape' || suMenu) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const set = async (action, v) => {
    S = await api.bulk([...suSel], action, v);
    render();
  };
  const last = async (action, v) => {
    const ids = [...suSel];
    close();
    clearSel();
    S = await api.bulk(ids, action, v);
    render();
  };
  const paint = () => {
    const typing = pop.contains(document.activeElement) && document.activeElement.matches('input');
    if (typing || (suMenu && pop.contains(suMenu.owner))) return;
    const ts = S.today.open.filter((t) => suSel.has(t.id));
    if (!ts.length) return close();
    const sig = JSON.stringify([ts.map((t) => [t.id, t.due, t.list, metaOf('g:' + t.id)]), S.shownLists, S.taskTypes, sure]);
    if (pop.dataset.sig === sig) return;
    pop.dataset.sig = sig;
    // The value all of them have, or Mixed.
    const shared = (f) => {
      const vs = new Set(ts.map((t) => JSON.stringify(f(t, metaOf('g:' + t.id)) ?? null)));
      return vs.size === 1 ? { v: JSON.parse([...vs][0]), display: null } : { v: undefined, display: 'Mixed' };
    };
    const props = el('div', 'su-props');
    const day = shared((t, m) => (m.plan ? ld(new Date(m.plan.start)) : t.due));
    props.append(propRow('Day', dayBox(day.v, (v) => set('day', { day: v }), day.display)));
    const time = el('input', 'su-time-in');
    time.type = 'time';
    const starts = ts.map((t) => planOf('g:' + t.id)).filter(Boolean).map((p) => new Date(p.start));
    if (day.v && starts.length === ts.length) time.value = hhmmOf(Math.min(...starts.map((d) => d.getHours() * 60 + d.getMinutes())));
    time.title = 'One after another, from this time';
    time.setAttribute('aria-label', time.title);
    onCommit(time, (v) => set('time', { day: day.v && day.v >= S.todayDate ? day.v : S.todayDate, at: v }));
    props.append(propRow('From', time));
    const len = shared((t, m) => (m.plan && m.plan.mins) || m.mins || 30);
    const lens = [...new Set([...LENGTHS.map(([v]) => v), 240, ...(len.v ? [len.v] : [])])].sort((x, y) => x - y).map((v) => ({ v, label: hLenShort(v) }));
    props.append(propRow('Length', selectBox(lens, len.v, (v) => set('mins', { mins: v }), len)));
    const types = S.taskTypes || [];
    const type = shared((t, m) => (types.some((x) => x.id === m.type) ? m.type : null));
    props.append(propRow('Type', selectBox([{ v: null, label: 'None' }, ...(types.length ? [{ sep: true }] : []), ...types.map((x) => ({ v: x.id, label: x.name, meta: hLenShort(x.mins) })), { sep: true }, { input: true, placeholder: 'New type', onEnter: (v) => set('type', { type: v }) }], type.v, (v) => set('type', { type: v }), type)));
    const rep = shared((t, m) => m.repeat);
    if (rep.v && typeof rep.v === 'object') rep.display = repeatLabel(rep.v, S.todayDate);
    props.append(propRow('Repeat', selectBox([{ v: null, label: 'Never' }, { v: 'daily', label: 'Daily' }, { v: 'weekdays', label: 'Weekdays' }, { v: 'weekly', label: 'Weekly' }], rep.v, (v) => set('repeat', { repeat: v }), rep)));
    const lists = S.shownLists || [];
    if (lists.length > 1) {
      const list = shared((t) => t.list || S.mainListId);
      props.append(propRow('List', selectBox(lists.map((l) => ({ v: l.id, label: l.name })), list.v, (v) => set('list', { list: v }), list)));
    }
    if (feat('fit')) {
      const all = ts.every((t) => metaOf('g:' + t.id).pinned);
      props.append(propRow('Stays put', switchBox(all, (v) => set('pinned', { pinned: v }), 'Stays put')));
    }
    const acts = el('div', 'bulk-pop__acts');
    const act = (label, fn, cls = '') => {
      const b = el('button', 'su-btn' + cls, label);
      b.addEventListener('click', fn);
      acts.append(b);
      return b;
    };
    act('Done', () => last('done'));
    act('Duplicate', () => last('duplicate'));
    act('Save', () => { const ids = [...suSel]; close(); saveNew({ ids }, 'Group'); });
    act('Unplan', () => set('unplan')).disabled = !starts.length;
    act('Archive', () => last('archive'));
    act(sure ? `Delete ${ts.length}?` : 'Delete', async () => {
      if (!sure) return (sure = true), paint();
      if (!ts.some((t) => metaOf('g:' + t.id).repeat)) return last('delete');
      close();
      const scope = await askChoice('Delete repeating tasks', [['This one', 'one'], ['This and following', 'all']]);
      if (scope) last('delete', { following: scope === 'all' });
    }, sure ? ' is-sure' : '');
    pop.replaceChildren(el('span', 'bulk-pop__n', ts.length === 1 ? '1 task' : `${ts.length} tasks`), props, acts);
  };
  document.body.append(pop);
  bulkPaint = paint;
  paint();
  // At the pointer, kept inside the window.
  const r = pop.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(at.x, innerWidth - r.width - 8)) + 'px';
  pop.style.top = Math.max(8, Math.min(at.y + 4, innerHeight - r.height - 8)) + 'px';
  setTimeout(() => {
    if (!pop.isConnected) return;
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
  }, 0);
}

// ---------- Saved: a day or a group of tasks, kept to use again ----------
// Chips pick one (+ saves another); then its name, the weekdays it repeats on,
// the dates it's been added to and its tasks (time, name, length).
let svCur = null; // the one open, or 'new'
let svFresh = false; // just saved: its name is ready to be typed over
async function saveNew(what, name) {
  S = await api.saved('new', null, { ...what, name });
  svCur = S.saved[S.saved.length - 1].id;
  svFresh = true;
  suSheet = { type: 'saved' };
  clearSel();
  if (document.activeElement) document.activeElement.blur();
  render();
}
function savedSheet(sheet) {
  const all = S.saved || [];
  const sv = svCur === 'new' ? null : all.find((x) => x.id === svCur) || all[0] || null;
  const act = async (action, v) => ((S = await api.saved(action, sv.id, v)), render());
  const sec = (label, meta, ...content) => {
    const box = el('section', 'ds-sec');
    const head = el('div', 'ds-sec__head');
    head.append(el('span', 'label', label));
    if (meta) head.append(el('span', 'su-section__meta', meta));
    box.append(head, ...content);
    return box;
  };
  const chips = el('div', 'ds-types');
  const chip = (label, on, go, cls = '') => {
    const b = el('button', 'ds-type' + cls, label);
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', go);
    chips.append(b);
    return b;
  };
  for (const x of all) chip(x.name, x === sv, () => ((svCur = x.id), renderSetup())).title = x.name;
  if (all.length) chip('+', !sv, () => ((svCur = 'new'), renderSetup()), ' ds-type--add').title = 'Save another';
  sheet.append(sheetTop(el('span', 'su-sheet__name', 'Saved')));
  if (all.length) sheet.append(chips);

  if (!sv) {
    // What to save: the tasks picked, a day that has some, or start empty.
    const from = el('div', 'sv-from');
    const row = (label, n, go) => {
      const b = el('button', 'sv-from__b');
      b.append(el('span', null, label), el('span', 'n', n ? String(n) : ''));
      b.addEventListener('click', go);
      from.append(b);
    };
    if (suSel.size) row('Selected', suSel.size, () => saveNew({ ids: [...suSel] }, 'Group'));
    for (let i = 0; i < 7; i++) {
      const d = dateAt(S.todayDate, (i * 24 + 12) * 60);
      const k = ld(d);
      const on = (t) => { const p = planOf('g:' + t.id); return (p ? ld(new Date(p.start)) : t.due) === k; };
      const n = new Set([...S.today.open, ...S.today.done].filter(on).map((t) => t.id)).size;
      if (n) row(i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : shortDay.format(d), n, () => saveNew({ day: k }, d.toLocaleDateString('en-US', { weekday: 'long' })));
    }
    row('Empty', 0, () => saveNew({}, 'New'));
    sheet.append(sec('Save', null, from));
    return;
  }

  const name = el('input', 'ds-name');
  Object.assign(name, { type: 'text', value: sv.name, maxLength: 40, spellcheck: false });
  onCommit(name, (v) => (v.trim() ? act('name', { name: v }) : (name.value = sv.name)));

  const rows = el('div', 'sv-rows');
  for (const it of sv.items) {
    const r = el('div', 'sv-row');
    const time = el('input', 'su-time-in' + (it.at ? '' : ' is-none'));
    time.type = 'time';
    time.value = it.at || '';
    time.setAttribute('aria-label', 'Time');
    onCommit(time, (v) => act('edit', { item: it.id, set: { at: v } }));
    // Emptied (Delete or Backspace on it): no time.
    time.addEventListener('blur', () => !time.value && it.at && act('edit', { item: it.id, set: { at: null } }));
    const title = el('input', 'sv-row__t');
    Object.assign(title, { type: 'text', value: it.title, maxLength: 1024, spellcheck: false });
    title.title = [it.title, ...(it.steps || []).map((x) => '· ' + x.title), it.notes].filter(Boolean).join('\n');
    onCommit(title, (v) => (v.trim() ? act('edit', { item: it.id, set: { title: v } }) : (title.value = it.title)));
    const lens = [...new Set([...LENGTHS.map(([v]) => v), 240, it.mins])].sort((a, b) => a - b).map((v) => ({ v, label: hLenShort(v) }));
    const len = selectBox(lens, it.mins, (v) => act('edit', { item: it.id, set: { mins: v } }));
    const rm = el('button', 'ds-x', '×');
    rm.title = 'Remove';
    rm.setAttribute('aria-label', 'Remove ' + it.title);
    rm.addEventListener('click', () => act('drop', { item: it.id }));
    r.append(time, title, len, rm);
    rows.append(r);
  }
  const add = el('input', 'su-items__add sv-add');
  Object.assign(add, { type: 'text', placeholder: 'Add a task', maxLength: 1024 });
  add.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || !add.value.trim()) return;
    const v = add.value.trim();
    add.blur(); // so the pane redraws with it
    await act('add', { title: v });
    const again = document.querySelector('.sv-add');
    if (again) again.focus();
  });
  const total = sv.items.reduce((a, x) => a + x.mins, 0);

  const days = el('div', 'ds-days');
  for (const i of [1, 2, 3, 4, 5, 6, 0]) {
    const b = el('button', 'ds-day', 'SMTWTFS'[i]);
    b.title = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i];
    b.setAttribute('aria-pressed', String(sv.days.includes(i)));
    b.addEventListener('click', () => act('weekday', { weekday: i }));
    days.append(b);
  }

  // One-off days: a chip each; × takes its tasks off that day again.
  const dates = el('div', 'ds-dates');
  const label = (k) => (k === S.todayDate ? 'Today' : shortDay.format(dateAt(k, 12 * 60)));
  for (const k of Object.keys(sv.laid).sort()) {
    if (sv.laid[k] !== 'date' || k < S.todayDate) continue;
    const c = el('span', 'ds-date', label(k));
    const x = el('button', 'act', '×');
    x.title = 'Take its tasks off this day';
    x.setAttribute('aria-label', 'Take off ' + label(k));
    x.addEventListener('click', () => act('date', { day: k, on: false }));
    c.append(x);
    dates.append(c);
  }
  const tomorrow = ld(dateAt(S.todayDate, 36 * 60));
  for (const [k, text] of [[S.todayDate, 'Today'], [tomorrow, 'Tomorrow']]) {
    if (sv.laid[k] && sv.laid[k] !== 'off') continue;
    const b = el('button', 'sv-day', '+ ' + text);
    b.addEventListener('click', () => act('date', { day: k, on: true }));
    dates.append(b);
  }
  dates.append(addDate('sv-day', (v) => sv.laid[v] !== 'date' && act('date', { day: v, on: true })));

  const acts = el('div', 'acts-row');
  const del = el('button', 'act', 'Delete');
  del.addEventListener('click', () => ((svCur = null), act('remove')));
  acts.append(del);
  sheet.append(sec('Name', null, name), sec('Repeat', null, days), sec('Dates', null, dates), sec('Tasks', total ? hLen(total) : '', rows, add), acts);
  if (svFresh) {
    svFresh = false;
    name.focus();
    name.select();
  }
}

// Like Google Calendar: changing a repeating task asks whether it's just this
// one or this and the ones after it. Resolves 'one' | 'all', or null (cancel).
function askRepeat(t) {
  document.querySelectorAll('.su-modal').forEach((x) => x.remove());
  return new Promise((resolve) => {
    const back = el('div', 'su-modal');
    const box = el('div', 'su-modal__box');
    const done = async (scope) => {
      back.remove();
      if (scope) S = await api.repeatScope(t.id, scope);
      resolve(scope);
    };
    const opt = (label, desc, scope) => {
      const b = el('button', 'choice');
      b.append(el('b', null, label), el('span', null, desc));
      b.addEventListener('click', () => done(scope));
      return b;
    };
    const cancel = el('button', 'act', 'Cancel');
    cancel.addEventListener('click', () => done(null));
    back.addEventListener('click', (e) => e.target === back && done(null));
    const acts = el('div', 'su-modal__acts');
    acts.append(cancel);
    box.append(
      el('span', 'su-sheet__name', 'Change a repeating task'),
      el('p', 'hint', `“${t.title}” repeats.`),
      opt('This one', 'Only this time. The next ones stay as they were.', 'one'),
      opt('This and following', 'This one and every one after it.', 'all'),
      acts
    );
    back.append(box);
    (view === 'setup' ? $('view-setup') : appEl).append(back); // also from Flex's Map
  });
}

// The other copies of a duplicated task: made with Duplicate, or the same name.
function dupsOf(t) {
  const g = metaOf('g:' + t.id).dup;
  // The same saved task on another day is its own task, not a copy.
  const sv = metaOf('g:' + t.id).saved;
  const other = (x) => { const s = metaOf('g:' + x.id).saved; return (sv || s) && (sv || {}).day !== (s || {}).day; };
  return S.today.open.filter((x) => x.id !== t.id && ((x.title.trim() === t.title.trim() && !other(x)) || (g && metaOf('g:' + x.id).dup === g)));
}
// Changing something copies share: this one, or all of them? Resolves to the
// other ids to change too ([] = just this one), or null (cancel). Settings →
// Planner → Edit duplicates can answer it for good.
function askDups(t) {
  const ids = dupsOf(t).map((x) => x.id);
  const how = S.settings.dupEdits || 'ask';
  if (!ids.length || how === 'one') return Promise.resolve([]);
  if (how === 'all') return Promise.resolve(ids);
  return askChoice('Change duplicates', [['This one', []], [`All ${ids.length + 1}`, ids]]);
}
// A small window with a few choices, [[label, value]], and Cancel (null).
function askChoice(title, options) {
  document.querySelectorAll('.su-modal').forEach((x) => x.remove());
  return new Promise((resolve) => {
    const back = el('div', 'su-modal');
    const box = el('div', 'su-modal__box dup-ask');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', title);
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      done(null);
    };
    const done = (v) => (back.remove(), document.removeEventListener('keydown', onKey, true), resolve(v));
    const opt = (label, v) => {
      const b = el('button', 'choice');
      b.append(el('b', null, label));
      b.addEventListener('click', () => done(v));
      return b;
    };
    const cancel = el('button', 'act', 'Cancel');
    cancel.addEventListener('click', () => done(null));
    document.addEventListener('keydown', onKey, true);
    back.addEventListener('pointerdown', (e) => e.target === back && done(null));
    const acts = el('div', 'su-modal__acts');
    acts.append(cancel);
    box.append(el('span', 'su-sheet__name', title), ...options.map(([label, v]) => opt(label, v)), acts);
    back.append(box);
    (view === 'setup' ? $('view-setup') : appEl).append(back); // also from Flex and Now
    // Not a button: the Enter that saved the field would press it.
    box.tabIndex = -1;
    box.focus({ preventScroll: true });
  });
}
// A new name or length: asks about its repeats, then its duplicates. false = cancelled.
async function editShared(t, patch) {
  const scope = metaOf('g:' + t.id).repeat ? await askRepeat(t) : 'one';
  if (!scope) return false;
  const also = await askDups(t);
  if (!also) return (S = await api.repeatScope(t.id, null)), false;
  for (const id of also) if (metaOf('g:' + id).repeat) S = await api.repeatScope(id, scope);
  S = await api.taskDetail(t.id, { ...patch, also });
  return true;
}

// Duplicate: a small window asking how many copies.
function openDuplicate(t) {
  document.querySelectorAll('.su-modal').forEach((m) => m.remove());
  let n = 1;
  const back = el('div', 'su-modal');
  const box = el('div', 'su-modal__box');
  const count = el('span', 'su-every', '1');
  const minus = el('button', 'su-step', '−');
  const plus = el('button', 'su-step', '+');
  const paint = () => {
    count.textContent = String(n);
    go.textContent = n === 1 ? 'Duplicate once' : `Make ${n} copies`;
  };
  minus.addEventListener('click', () => n > 1 && (n--, paint()));
  plus.addEventListener('click', () => n < 20 && (n++, paint()));
  const row = el('div', 'su-custom__row');
  row.append(el('span', null, 'Copies'), minus, count, plus);
  const acts = el('div', 'su-modal__acts');
  const cancel = el('button', 'btn btn--quiet', 'Cancel');
  const go = el('button', 'btn', 'Duplicate once');
  const close = () => back.remove();
  cancel.addEventListener('click', close);
  back.addEventListener('pointerdown', (e) => e.target === back && close());
  go.addEventListener('click', async () => {
    go.disabled = true;
    go.textContent = 'Duplicating…';
    const r = await api.duplicate(t.id, n);
    if (r && r.error) return (go.textContent = r.error);
    close();
  });
  acts.append(cancel, go);
  box.append(el('span', 'su-sheet__name', 'Duplicate'), el('p', 'when', t.title), row, el('p', 'hint', 'Copies keep the length, repeat and day, and wait in the header to be planned.'), acts);
  back.append(box);
  (view === 'setup' ? $('view-setup') : appEl).append(back); // also from Flex's Map
  back.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  go.focus();
}

$('su-dshint-go').addEventListener('click', () => $('su-structure').click());
$('su-dshint-x').addEventListener('click', () => {
  try { localStorage.setItem('dsHintLater', S.todayDate); } catch {}
  renderSetup();
});
$('su-structure').addEventListener('click', () => {
  suSheet = suSheet && suSheet.type === 'structure' ? null : { type: 'structure' };
  renderSetup();
});
$('su-sheetback').addEventListener('click', closeSheet);
$('su-saved').addEventListener('click', () => {
  suSheet = suSheet && suSheet.type === 'saved' ? null : { type: 'saved' };
  svCur = suSheet && suSel.size ? 'new' : svCur === 'new' ? null : svCur;
  renderSetup();
});
$('su-close').addEventListener('click', () => (setupMode ? api.windowAction('close') : setView('now')));

// The sheet holds still while you type in it; once focus leaves it, catch up.
$('su-sheet').addEventListener('focusout', (e) => {
  if (!e.relatedTarget || !$('su-sheet').contains(e.relatedTarget)) setTimeout(() => view === 'setup' && renderSetup(), 0);
});

document.addEventListener('keydown', (e) => {
  // The pop-up closes from its fields too.
  if (e.key === 'Escape' && view === 'setup' && suSheet && (!e.target.matches('input, textarea') || e.target.closest('.su-sheet.is-modal'))) closeSheet();
});

// Drag a row to reorder; the new order is saved to Google.
function enableDrag(listEl, open) {
  let dragId = null;
  const rows = [...listEl.querySelectorAll('.row')];
  rows.forEach((li, i) => {
    li.draggable = true;
    li.dataset.id = open[i].id;
    li.addEventListener('dragstart', (e) => {
      dragId = li.dataset.id;
      li.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    li.addEventListener('dragend', () => {
      dragId = null;
      li.classList.remove('is-dragging');
      rows.forEach((r) => r.classList.remove('drop-before', 'drop-after'));
    });
    li.addEventListener('dragover', (e) => {
      if (!dragId || dragId === li.dataset.id) return;
      e.preventDefault();
      const before = e.offsetY < li.offsetHeight / 2;
      li.classList.toggle('drop-before', before);
      li.classList.toggle('drop-after', !before);
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop-before', 'drop-after'));
    li.addEventListener('drop', async (e) => {
      e.preventDefault();
      const before = li.classList.contains('drop-before');
      li.classList.remove('drop-before', 'drop-after');
      const moving = dragId;
      if (!moving || moving === li.dataset.id) return;
      // Google wants the task it should come after (none = top).
      const ids = open.map((t) => t.id).filter((x) => x !== moving);
      const at = ids.indexOf(li.dataset.id) + (before ? 0 : 1);
      const previous = at > 0 ? ids[at - 1] : null;
      $('today-status').textContent = 'Saving order…';
      const r = await api.task('move', moving, previous);
      if (r && r.error) $('today-status').textContent = r.error;
    });
  });
}

$('today-add').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const input = e.target;
  const v = input.value.trim();
  if (!v) return;
  input.disabled = true;
  const r = await api.task(e.shiftKey ? 'addStart' : 'add', todayTab === 'today' ? 'today' : null, v);
  input.disabled = false;
  if (r && r.error) $('today-status').textContent = r.error;
  else input.value = '';
  input.focus();
});
