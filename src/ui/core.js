// Shared state, formatting helpers and view switching. Loaded first.
// The ui/*.js files share one global scope (plain scripts, loaded in order by index.html).

const api = window.oneFocus;
const $ = (id) => document.getElementById(id);
const appEl = $('app');

let S = null; // latest state from the main process
let view = 'now';
let logRange = 'today';
let logData = null;
// Features switched off in Settings → Features (on unless set false).
const feat = (k) => !(S && S.settings.features && S.settings.features[k] === false);
let logSig = '';

// ---------- formatting ----------

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const hm = (iso) => timeFmt.format(new Date(iso));

function dur(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 60) return m + 'm';
  return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
}

// Titles as they are (same-name numbering was removed in 0.86); kept as a hook.
function titleWithSeries(node) {
  return node;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// A field's edit is saved when you leave it, press Enter (not in a textarea), or
// the window loses focus: clicking off the Planner hides it without the field
// ever blurring, so 'change' alone loses the edit. Time fields can't use
// 'change' at all: Chromium fires it as each digit lands (10:15 saves 01:30 first).
const fieldCommits = new Set();
function onCommit(i, fn) {
  let last = i.value;
  const go = () => {
    fieldCommits.delete(go);
    const v = i.value;
    if (v === last || (i.type === 'time' && !v)) return;
    last = v;
    setTimeout(() => fn(v), 0); // after focus has landed on whatever was clicked next
  };
  i.addEventListener('input', () => fieldCommits.add(go));
  i.addEventListener('blur', go);
  if (i.tagName !== 'TEXTAREA') i.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), i.blur()));
  return i;
}
window.addEventListener('blur', () => [...fieldCommits].forEach((f) => f()));

// ---------- views ----------

// The Setup window (on the main monitor) loads this page with ?mode=setup.
const setupMode = new URLSearchParams(location.search).get('mode') === 'setup';
if (setupMode) document.body.classList.add('mode-setup');

function setView(name) {
  if (name === 'settings' && view !== 'settings' && typeof foldSettings === 'function') foldSettings();
  view = name;
  appEl.dataset.view = name;
  for (const id of ['now', 'log', 'today', 'view', 'setup', 'settings']) $('view-' + id).hidden = id !== name;
  document.querySelectorAll('.menu__item').forEach((b) => b.setAttribute('aria-current', String(b.dataset.view === name)));
  if (!setupMode) api.setView(name === 'now' && typeof fxMulti === 'function' && fxMulti() ? 'flex' : name);
  if (name === 'log') loadLog();
  render();
  if (typeof paintClearDone === 'function') paintClearDone();
  if (name === 'setup') setTimeout(scrollSetupToNow, 350);
}

document.querySelectorAll('button[data-view]').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.dataset.view === 'settings' && S && !setupMode && S.settings.settingsMode === 'modal') return api.openSetup('settings');
    if (b.dataset.view === 'settings' && setupMode) return setView(view === 'settings' ? 'setup' : 'settings');
    setView(view === b.dataset.view && b.dataset.view !== 'now' ? 'now' : b.dataset.view);
  })
);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.target.matches('input, textarea')) return;
  // Planner window: Escape closes the details panel (handled there), then
  // Settings, then the window itself. It never shows the hidden Now screen.
  if (setupMode) {
    if (typeof suSheet !== 'undefined' && (suSheet || suSel.size)) return; // or lets go of what's picked
    if (view === 'settings') return setView('setup');
    return api.windowAction('close');
  }
  if (view !== 'now') setView('now');
});

// Window controls and hover state.
api.onHover((inside) => document.body.classList.toggle('is-hover', inside));
api.onZone((zone) => {
  document.body.classList.toggle('near-menu', zone === 'menu');
  document.body.classList.toggle('near-controls', zone === 'controls');
  document.body.classList.toggle('near-gear', zone === 'gear');
  document.body.classList.toggle('near-corner', zone === 'corner');
  document.body.classList.toggle('near-bottom', zone === 'bottom' || zone === 'corner' || zone === 'gear');
});
document.querySelectorAll('.controls__btn').forEach((btn) =>
  btn.addEventListener('click', () => api.windowAction(btn.dataset.action))
);

// Delete: a task that isn't needed any more (or was dealt with elsewhere).
// Gone here at once; deleted in Google Tasks in the background, no completion
// logged. Offered in the existing right-click / ⋯ menus only.
async function deleteTask(t) {
  if (!t || !t.id) return false;
  // A repeating one asks: just this one (it goes to its next date), or all of them.
  if (S.today.open.some((x) => x.id === t.id) && metaOf('g:' + t.id).repeat) {
    const scope = await askChoice('Delete repeating task', [['This one', 'one'], ['This and following', 'all']]);
    if (!scope) return false;
    if (scope === 'one') return await api.task('skip', t.id), true;
  }
  const keep = (x) => x.id !== t.id;
  S.today = { ...S.today, open: S.today.open.filter(keep), done: (S.today.done || []).filter(keep), recent: (S.today.recent || []).filter(keep) };
  render();
  await api.task('delete', t.id);
  return true;
}
function dropMenu(anchor, t, e, host) {
  e.preventDefault();
  const items = [];
  if (host && feat('items')) items.push([(t.items || []).length ? `Steps · ${(t.items || []).filter((x) => x.done).length}/${t.items.length}` : 'Steps', () => openSteps(host, t)]);
  // Its day (the date View's Today / Tomorrow go by); ticked when it's set.
  const d = typeof taskDay === 'function' ? taskDay(t) : t.due;
  items.push([(d === todayKey() ? '✓ ' : '') + 'Today', () => setDay(t, d === todayKey() ? '' : todayKey())]);
  items.push([(d === tomorrowKey() ? '✓ ' : '') + 'Tomorrow', () => setDay(t, d === tomorrowKey() ? '' : tomorrowKey())]);
  items.push(['Adjust time', () => adjustTime(t, { x: e.clientX, y: e.clientY })]);
  items.push(['Start in Claude', () => startInClaude(t)]);
  if (claudeReach()) items.push(['Message Claude', () => messageClaude(host || anchor, t)]);
  items.push(['Delete', () => deleteTask(t)]);
  openBlMenu(anchor, items, { x: e.clientX, y: e.clientY });
}
// Adjust time: a small pop-up at the pointer to set a task's start and length,
// or take its time off altogether. Enter saves, Escape or a click away closes.
function adjustTime(t, at) {
  document.querySelectorAll('.adj-pop').forEach((x) => x.remove());
  const p = planOf('g:' + t.id);
  const m = metaOf('g:' + t.id);
  let mins = Math.max(15, Math.round(((p && p.mins) || m.mins || 30) / 15) * 15);
  const mins0 = mins;
  const base = p ? new Date(p.start) : new Date(Math.ceil(Date.now() / (5 * 60e3)) * 5 * 60e3);
  const pad = (n) => String(n).padStart(2, '0');
  const pop = el('div', 'adj-pop');
  const start = el('input');
  Object.assign(start, { type: 'time', value: `${pad(base.getHours())}:${pad(base.getMinutes())}` });
  const len = el('span', 'adj-pop__len');
  const minus = el('button', 'su-step', '−');
  const plus = el('button', 'su-step', '+');
  const paint = () => (len.textContent = hLen(mins));
  minus.addEventListener('click', () => mins > 15 && ((mins -= 15), paint()));
  plus.addEventListener('click', () => mins < 12 * 60 && ((mins += 15), paint()));
  paint();
  const grid = el('div', 'adj-pop__grid');
  const lenRow = el('div', 'adj-pop__row');
  lenRow.append(minus, len, plus);
  grid.append(el('span', 'adj-pop__k', 'Start'), start, el('span', 'adj-pop__k', 'Length'), lenRow);
  const acts = el('div', 'adj-pop__acts');
  const close = () => {
    pop.remove();
    document.removeEventListener('pointerdown', away, true);
    document.removeEventListener('keydown', key, true);
  };
  const save = async () => {
    if (!start.value) return;
    const [h, mi] = start.value.split(':').map(Number);
    const d = new Date(base);
    d.setHours(h, mi, 0, 0);
    close();
    if (p && m.repeat && (mins !== mins0 || d.getTime() !== base.getTime()) && !(await askRepeat(t))) return render();
    const also = mins !== mins0 ? await askDups(t) : [];
    if (!also) return (S = await api.repeatScope(t.id, null)), render();
    S = await api.plan(t.id, { start: d.toISOString(), mins });
    if (also.length) S = await api.taskDetail(also[0], { mins, also: also.slice(1) });
    render();
  };
  if (p) {
    const rm = el('button', 'act adj-pop__rm', 'Remove time');
    rm.addEventListener('click', async () => (close(), (S = await api.plan(t.id, null)), render()));
    acts.append(rm);
  }
  const ok = el('button', 'act adj-pop__save', 'Save');
  acts.append(el('span', 'adj-pop__gap'));
  ok.addEventListener('click', save);
  acts.append(ok);
  pop.append(el('span', 'adj-pop__name', 'Adjust time'), grid, acts);
  const away = (e) => !pop.contains(e.target) && close();
  const key = (e) => {
    if (e.key === 'Escape') (e.stopPropagation(), close());
    else if (e.key === 'Enter') (e.preventDefault(), save());
  };
  pop.addEventListener('click', (e) => e.stopPropagation());
  pop.addEventListener('pointerdown', (e) => e.stopPropagation());
  document.body.append(pop);
  // At the pointer, kept inside the window.
  const r = pop.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(at.x, innerWidth - r.width - 8)) + 'px';
  pop.style.top = Math.max(8, Math.min(at.y + 4, innerHeight - r.height - 8)) + 'px';
  setTimeout(() => {
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
  }, 0);
  start.focus();
}
// Set a task's day: shown at once, Google catches up.
async function setDay(t, day) {
  t.due = day || null;
  if (S.backlog && S.backlog.items && S.backlog.items[t.id]) delete S.backlog.items[t.id].day;
  render();
  await api.task('setDay', t.id, day || '');
}
// Not done after all (a block or row that was ticked by mistake).
function reopenMenu(anchor, t, e) {
  e.preventDefault();
  e.stopPropagation();
  openBlMenu(anchor, [['Not done', () => api.task('reopen', t.id)]], { x: e.clientX, y: e.clientY });
}
// A note for Claude about this task: it reaches Claude with its next One
// Focus tool call (on this computer, or any chat through the cloud relay).
const claudeReach = () => !!((S.relay && S.relay.on) || (S.claude && S.claude.on));
function messageClaude(host, t) {
  const spot = el('div', 'msg-spot');
  host.append(spot);
  inlineEdit(spot, '', 4000, async (v) => {
    spot.remove();
    if (v) S = await api.claudeMessage(v, t.id);
  }, 'Message Claude');
}
// A fresh Claude chat with the task written in; the task goes running.
async function startInClaude(t) {
  const r = await api.claudeStart(t.id);
  if (r && r.today) S = r;
  render();
}

// ---------- Steps: a task's numbered sub-tasks (Google subtasks) ----------
// View shows the next few under the title (Settings in View's corner: none,
// 1, all or a number); right-click → Steps opens the full list to tick, add
// and remove. Ticking is instant here; Google catches up.
const stepsCap = () => {
  const v = S && S.settings ? S.settings.stepsShow : 1;
  return v === 'all' ? Infinity : Number.isInteger(v) ? v : 1;
};
// Done steps either drop out (the rest renumber 1, 2, …) or stay, crossed out,
// at their own number.
const stepsStrike = () => !!(S && S.settings && S.settings.stepsDone === 'strike');
function tickStep(t, it) {
  it.done = !it.done;
  api.item(t.id, 'toggle', it.id).then((s) => s && (S = s));
}
// Click a step's name to rename it in place (Enter saves, Escape cancels).
function renameStepOn(node, t, it) {
  node.title = 'Click to rename';
  node.classList.add('is-renamable');
  node.addEventListener('pointerdown', (e) => e.stopPropagation());
  node.addEventListener('click', (e) => {
    e.stopPropagation();
    inlineEdit(node, it.title, 300, async (v) => {
      if (!v || v === it.title) return;
      it.title = v;
      node.textContent = v;
      const s = await api.item(t.id, 'rename', it.id, v);
      if (s) S = s;
    });
  });
}

// Clicking +n shows every step of that task until you click anywhere else.
let stepsOpen = null;
document.addEventListener('pointerdown', (e) => {
  if (stepsOpen && !e.target.closest('.steps.is-all')) {
    stepsOpen = null;
    setTimeout(render, 0);
  }
}, true);
// o: a container's own { cap, strike } (Flex's Tasks); otherwise View's settings.
function stepsEl(t, o) {
  const items = t.items || [];
  const left = items.filter((x) => !x.done);
  const cap = stepsOpen === t.id ? Infinity : o && o.cap !== undefined ? o.cap : stepsCap();
  const strike = o && o.strike !== undefined ? o.strike : stepsStrike();
  if (cap <= 0 || !(strike ? items.length : left.length)) return null;
  const ul = el('ul', 'steps' + (stepsOpen === t.id ? ' is-all' : ''));
  // Cross out: done steps keep their place up to the last open one shown.
  const open = left.slice(0, cap);
  const lastAt = open.length ? items.indexOf(open[open.length - 1]) : items.length - 1;
  const shown = strike ? items.slice(0, lastAt + 1) : open;
  for (const it of shown) {
    const li = el('li', 'steps__row' + (it.done ? ' is-struck' : ''));
    const c = el('button', 'steps__check');
    c.setAttribute('aria-label', it.done ? 'Not done' : 'Step done');
    c.title = it.done ? 'Not done' : 'Step done';
    c.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!it.done && !strike) li.classList.add('is-done');
      tickStep(t, it);
      setTimeout(render, strike ? 0 : 260);
    });
    const n = strike ? items.indexOf(it) + 1 : left.indexOf(it) + 1;
    const name = el('span', 'steps__t', it.title);
    if (!it.done) renameStepOn(name, t, it);
    li.append(c, el('span', 'steps__n', String(n)), name);
    ul.append(li);
  }
  // The rest as +n at the end of the last shown step's line.
  if (left.length > cap) {
    const more = el('span', 'steps__more', `+${left.length - cap}`);
    more.title = 'Show all';
    more.addEventListener('pointerdown', (e) => e.stopPropagation());
    more.addEventListener('click', (e) => {
      e.stopPropagation();
      stepsOpen = t.id;
      render();
    });
    ul.lastElementChild.append(more);
  }
  return ul;
}
// The full list, in a card under the title.
function openSteps(host, t) {
  if (host.querySelector('.steps-card')) return;
  rowEdit = true;
  const card = el('div', 'steps-card');
  const list = el('ul', 'steps-card__list');
  const draw = () => {
    list.replaceChildren();
    const strike = stepsStrike();
    let k = 0;
    (t.items || []).forEach((it, i) => {
      // Hide: only open steps carry a number, counted 1, 2, … like View.
      const num = strike ? String(i + 1) : it.done ? '' : String(++k);
      const li = el('li', 'steps-card__row' + (it.done ? ' is-done' : ''));
      const c = el('button', 'steps__check');
      c.setAttribute('aria-label', it.done ? 'Not done' : 'Step done');
      c.addEventListener('click', (e) => (e.stopPropagation(), tickStep(t, it), draw()));
      const x = el('button', 'steps-card__x', '×');
      x.title = 'Remove step';
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        t.items = t.items.filter((y) => y !== it);
        api.item(t.id, 'delete', it.id).then((s) => s && (S = s));
        draw();
      });
      const name = el('span', 'steps__t', it.title);
      renameStepOn(name, t, it);
      li.append(c, el('span', 'steps__n', num), name, x);
      list.append(li);
    });
  };
  const add = el('input', 'steps-card__add');
  Object.assign(add, { type: 'text', maxLength: 300, placeholder: 'Add a step', spellcheck: false });
  add.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return close();
    if (e.key !== 'Enter' || !add.value.trim()) return;
    const title = add.value.trim();
    add.value = '';
    t.items = [...(t.items || []), { id: 'tmp-' + Date.now().toString(36), title, done: false }];
    draw();
    api.item(t.id, 'add', null, title).then((s) => {
      if (!s) return;
      S = s;
      const fresh = [...S.today.open, ...(S.today.done || [])].find((x) => x.id === t.id);
      if (fresh && card.isConnected) (t.items = fresh.items), draw();
    });
  });
  let shut = false;
  const close = () => {
    if (shut) return;
    shut = true;
    rowEdit = false;
    card.remove();
    document.removeEventListener('pointerdown', away, true);
    render();
  };
  const away = (e) => !card.contains(e.target) && close();
  card.addEventListener('click', (e) => e.stopPropagation());
  card.append(list, add);
  draw();
  host.append(card);
  setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  add.focus();
}

// A task timed for today: its time in a small pill beside the title (View).
// Planned start, else the "by" time; brighter when it's close or here.
function timePill(t) {
  const p = typeof planOf === 'function' && planOf('g:' + t.id);
  const g = !p && typeof goalOf === 'function' && goalOf('g:' + t.id);
  const at = p ? Date.parse(p.start) : g ? Date.parse(g) : null;
  if (!at) return null;
  const d = new Date(at);
  const t0 = new Date();
  if (d.toDateString() !== t0.toDateString()) return null;
  const pill = el('span', 'time-pill', (g ? 'by ' : '') + hm(at));
  const mins = (at - Date.now()) / 60e3;
  // Passed and not running: orange. Coming up within 30 minutes: brighter.
  const running = S.current && S.current.googleId === t.id;
  if (mins < 0 && !running) pill.classList.add('is-late');
  else if (mins <= 30) pill.classList.add('is-near');
  pill.title = (g ? 'Finish by ' : 'Planned for ') + hm(at) + (p ? ' · ' + hLen(p.mins) : '');
  return pill;
}
