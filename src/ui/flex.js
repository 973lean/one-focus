// Flex: the time screen, plus containers you add, move and resize.
// Layout logic is in src/flex.js (pure, tested); this draws it.
// Time is the old Now stage, moved in as is. Map, Tasks and Insights reuse
// the Planner's and View's renderers; Subtasks and the break line are new.

const FX_LABEL = { time: 'Time', map: 'Map', tasks: 'Tasks', subtasks: 'Subtasks', upnext: 'Up next', ring: 'Focus', insights: 'Insights', quality: 'Quality' };
const FX_DOCK = ['map', 'tasks', 'subtasks', 'upnext', 'ring', 'insights', 'quality'];
// Flex's own settings (the dock's settings pill); the main process fills the defaults.
const fxOpts = () => {
  const o = (S && S.settings.flex && S.settings.flex.opts) || {};
  return { active: 'step', autoHide: false, hideAfter: 60, showAfter: 0, stay: ['subtasks'], upNext: 3, empty: 'keep', cornerPill: 'hide', ...o, sub: { head: false, done: 'show', last: false, num: false, ...(o.sub || {}) }, tasks: { day: 'today', steps: 1, done: 'hide', num: false, backlog: false, lists: 'now', ...(o.tasks || {}) }, map: { hours: false, ...(o.map || {}) }, time: { list: null, at: 0, title: false, sched: [], ...(o.time || {}) }, quality: Quality.clean(o.quality) };
};
// Everything Flex keeps, sent whole so nothing drops out.
async function fxStore(patch) {
  S.settings.flex = { tree: { c: 'time' }, ...(S.settings.flex || {}), ...patch };
  const s = await api.updateSettings({ flex: S.settings.flex });
  if (s) (S = s), render();
}
const FX_MIN = { time: [240, 180], other: [160, 100] }; // matches the CSS minimums
const fxHost = $('view-now');
const fxRoot = $('fx-root');
const fxBoxes = { time: $('fx-time') };
let fxDrag = null; // moving a container by its grip
let fxSize = null; // dragging a gutter
let fxSig = ''; // the tree last drawn
let fxMapScrolled = false;

// The tree in use: Time alone in Light mode; Map needs the Planner.
function fxTree() {
  const saved = S && S.settings.flex && S.settings.flex.tree;
  let t = saved || { c: 'time' };
  if (!S || S.settings.appMode === 'light') return { c: 'time' };
  if (!feat('planner')) t = Flex.remove(t, 'map');
  return t;
}
const fxMulti = () => !Flex.isLeaf(fxTree());
// What is laid out: the tree less the empty ones folded away (Empty: Hide), and,
// while auto-hide has folded it, less all but Time and the kept ones, so the rest
// take the room they left. Edits always go to fxTree().
let fxFolded = false;
let fxGone = []; // empty containers out of the layout
function fxShown() {
  const t = fxTree();
  const gone = [...fxGone];
  if (fxFolded) {
    const stay = fxOpts().stay;
    for (const c of Flex.list(t)) if (c !== 'time' && !stay.includes(c)) gone.push(c);
  }
  return Flex.prune(t, gone);
}

// ---------- containers ----------

function fxBox(c) {
  if (fxBoxes[c]) return fxBoxes[c];
  const box = el('section', 'fx-box');
  box.dataset.c = c;
  box.id = 'fx-' + c;
  box.append(fxHead(c), el('div', 'fx-body'), fxTonePill(c));
  if (c === 'map') {
    box.querySelector('.fx-body').classList.add('fx-scroll');
    box.append(fxBoxOptsBtn('map'));
  }
  if (c === 'tasks') {
    box.querySelector('.fx-body').classList.add('fx-scroll', 'vw-list');
    box.append(fxBoxOptsBtn('tasks'), fxSortBtn());
  }
  if (c === 'quality' || c === 'upnext' || c === 'subtasks') box.append(fxBoxOptsBtn(c));
  fxBoxes[c] = box;
  return box;
}
function fxHead(c) {
  const h = el('header', 'fx-head');
  const grip = el('span', 'fx-grip');
  grip.title = 'Drag to move';
  grip.innerHTML = '<svg viewBox="0 0 6 10"><circle cx="1.2" cy="1.2" r="1"/><circle cx="4.8" cy="1.2" r="1"/><circle cx="1.2" cy="5" r="1"/><circle cx="4.8" cy="5" r="1"/><circle cx="1.2" cy="8.8" r="1"/><circle cx="4.8" cy="8.8" r="1"/></svg>';
  grip.addEventListener('pointerdown', (e) => fxBeginMove(e, c));
  const label = el(c === 'map' ? 'button' : 'span', 'fx-label', FX_LABEL[c]);
  if (c === 'map') {
    label.title = 'Open the Planner';
    label.addEventListener('click', () => api.openSetup('today'));
  }
  h.append(grip, label);
  if (c !== 'time') {
    const x = el('button', 'fx-x');
    x.setAttribute('aria-label', 'Remove');
    x.title = 'Remove';
    x.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
    x.addEventListener('click', () => fxToggle(c));
    h.append(x);
  }
  return h;
}
// Surfaces a container can take; the pill shows the next one, a click moves on.
const FX_TONES = ['default', 'black', 'grey', 'light', 'white'];
const FX_TONE_HEX = { default: '#111112', black: '#0B0B0C', grey: '#1A1A1B', light: '#262628', white: '#F5F5F4' };
const fxToneOf = (c) => (S && S.settings.flex && S.settings.flex.tones && S.settings.flex.tones[c]) || 'default';
function fxTonePill(c) {
  const b = el('button', 'fx-tone');
  b.dataset.c = c;
  b.addEventListener('click', async () => {
    const next = FX_TONES[(FX_TONES.indexOf(fxToneOf(c)) + 1) % FX_TONES.length];
    const tones = { ...((S.settings.flex && S.settings.flex.tones) || {}) };
    if (next === 'default') delete tones[c];
    else tones[c] = next;
    S.settings.flex = { ...(S.settings.flex || {}), tones };
    fxPaintTones();
    fxStore({ tones });
  });
  return b;
}
// The box in the window's bottom-right corner: the last box down each split.
function fxCornerBox() {
  let n = fxShown();
  while (n && !Flex.isLeaf(n)) n = n.k[n.k.length - 1];
  return n ? n.c : null;
}
function fxPaintTones() {
  const corner = fxOpts().cornerPill === 'hide' ? fxCornerBox() : null;
  for (const [c, box] of Object.entries(fxBoxes)) {
    const t = fxToneOf(c);
    if (t === 'default') delete box.dataset.tone;
    else box.dataset.tone = t;
    box.classList.toggle('no-pill', c === corner);
    const pill = box.querySelector(':scope > .fx-tone');
    if (!pill) continue;
    const next = FX_TONES[(FX_TONES.indexOf(t) + 1) % FX_TONES.length];
    pill.style.setProperty('--fx-next', FX_TONE_HEX[next]);
    pill.title = 'Colour: ' + (t === 'default' ? 'default' : t) + ' · click for ' + next;
    pill.setAttribute('aria-label', pill.title);
  }
}

// The Time box keeps the stage it was given in index.html; add its header and pill,
// its settings (lists) and the list switch beside the pill.
fxBoxes.time.prepend(fxHead('time'));
fxBoxes.time.append(fxTonePill('time'));
const fxListBtn = el('button', 'fx-lists');
fxListBtn.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2.5 3.5h5M2.5 6h5M2.5 8.5h3"/><path d="M8.5 7.5l1.5 1.5-1.5 1.5"/></svg>';
fxListBtn.addEventListener('click', () => {
  const lists = S.shownLists || [];
  const i = lists.findIndex((l) => S.nowList && l.id === S.nowList.id);
  if (lists.length > 1) fxPickList(lists[(i + 1) % lists.length].id);
});
fxBoxes.time.append(fxListBtn);
fxBoxes.time.append(fxBoxOptsBtn('time'));

// Pick the Time box's list by hand: it holds until the next scheduled switch.
function fxPickList(id) {
  const o = fxOpts();
  const opts = { ...o, time: { ...o.time, list: id, at: Date.now() } };
  const l = (S.shownLists || []).find((x) => x.id === id);
  S.settings.flex = { ...(S.settings.flex || {}), opts };
  if (l) S.nowList = { id, name: l.name };
  fxPaintList();
  fxTMenuPaint();
  fxStore({ opts });
}
// The list's name above the time (Title on); the switch's tooltip names the next list.
function fxPaintList() {
  if (!S) return;
  const lists = S.shownLists || [];
  const cur = S.nowList;
  fxBoxes.time.classList.toggle('is-big', !!fxOpts().time.big);
  const t = $('list-title');
  t.textContent = cur ? cur.name : '';
  t.hidden = !(cur && fxOpts().time.title);
  const i = lists.findIndex((l) => cur && l.id === cur.id);
  const nx = lists[(i + 1) % (lists.length || 1)];
  fxListBtn.hidden = lists.length < 2 || S.nowFrom === 'tasks'; // the Tasks box's lists lead
  fxListBtn.title = nx ? 'List: ' + (cur ? cur.name : '') + ' · click for ' + nx.name : '';
  fxListBtn.setAttribute('aria-label', fxListBtn.title);
}

// Schedule: lists by time of day, in a pop-up. The Time box's by default;
// cfg = { title, sched, save(sched) } for another (Settings → New tasks).
function fxSchedOpen(cfg) {
  document.querySelectorAll('.fx-sched').forEach((m) => m.remove());
  const back = el('div', 'su-modal fx-sched');
  const box = el('div', 'su-modal__box cl-box fx-sched__box');
  box.setAttribute('role', 'dialog');
  const title = (cfg && cfg.title) || 'List schedule';
  box.setAttribute('aria-label', title);
  const close = () => (back.remove(), document.removeEventListener('keydown', key, true));
  const key = (e) => e.key === 'Escape' && (e.stopPropagation(), close());
  const lists = S.shownLists || [];
  let rows = ((cfg && cfg.sched) || fxOpts().time.sched).map((x) => ({ ...x }));
  const save = () => {
    const o = fxOpts();
    const sched = rows.filter((r) => /^\d{2}:\d{2}$/.test(r.at) && r.list).sort((a, b) => a.at.localeCompare(b.at));
    if (cfg) return cfg.save(sched);
    const opts = { ...o, time: { ...o.time, sched } };
    S.settings.flex = { ...(S.settings.flex || {}), opts };
    fxStore({ opts });
  };
  const top = el('div', 'cl-top');
  const x = el('button', 'cl-x');
  x.setAttribute('aria-label', 'Close');
  x.title = 'Close';
  x.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
  x.addEventListener('click', close);
  top.append(el('h2', null, title), x);
  const list = el('div', 'fx-sched__list');
  const paint = () => {
    list.replaceChildren();
    rows.forEach((r, i) => {
      const line = el('div', 'fx-sched__row');
      const t = el('input', 'fx-sched__at');
      Object.assign(t, { type: 'time', value: r.at });
      t.setAttribute('aria-label', 'Time');
      t.addEventListener('change', () => ((r.at = t.value), save()));
      const pick = el('div', 'tabs st-seg fx-sched__lists');
      for (const l of lists) {
        const b = el('button', 'tab', l.name);
        b.setAttribute('aria-selected', String(r.list === l.id));
        b.addEventListener('click', () => ((r.list = l.id), save(), paint()));
        pick.append(b);
      }
      const del = el('button', 'cl-x fx-sched__del');
      del.setAttribute('aria-label', 'Remove');
      del.title = 'Remove';
      del.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
      del.addEventListener('click', () => (rows.splice(i, 1), save(), paint()));
      line.append(t, pick, del);
      list.append(line);
    });
  };
  const add = el('button', 'tab fx-sched__add', 'Add a time');
  add.addEventListener('click', () => {
    const last = rows[rows.length - 1];
    const h = last ? Math.min(+last.at.slice(0, 2) + 1, 23) : 9;
    rows.push({ at: String(h).padStart(2, '0') + ':00', list: (lists[rows.length % (lists.length || 1)] || {}).id || null });
    save();
    paint();
  });
  paint();
  box.append(top, list, add);
  back.append(box);
  back.addEventListener('pointerdown', (e) => e.target === back && close());
  document.addEventListener('keydown', key, true);
  document.body.append(back);
  add.focus();
}

// ---------- layout ----------

// Draw the split tree: splits and gutters are rebuilt, the boxes are moved in.
const fxScrollKeep = new Map(); // a box's scroll while it's folded away
function fxLayout() {
  const tree = fxShown();
  const sig = JSON.stringify(tree);
  fxHost.classList.toggle('is-multi', fxMulti());
  if (sig === fxSig) return false;
  fxSig = sig;
  const node = (n) => {
    if (Flex.isLeaf(n)) return fxBox(n.c);
    const wrap = el('div', 'fx-split fx-' + n.s);
    n.k.forEach((k, i) => {
      if (i) wrap.append(fxGutter(n, i - 1));
      const child = node(k);
      child.style.flex = `${n.f[i]} 1 0px`;
      wrap.append(child);
    });
    return wrap;
  };
  // Moving a box out of the DOM and back resets its scroll: keep it.
  for (const x of fxRoot.querySelectorAll('.fx-scroll')) fxScrollKeep.set(x, x.scrollTop);
  const top = node(tree);
  top.style.flex = '1 1 0px';
  fxRoot.replaceChildren(top);
  for (const x of fxRoot.querySelectorAll('.fx-scroll')) if (fxScrollKeep.has(x)) x.scrollTop = fxScrollKeep.get(x);
  for (const [c, b] of Object.entries(fxBoxes)) if (!Flex.has(tree, c)) b.remove();
  return true;
}

// n is a split of the shown tree; n.p and n.ki say where it sits in the saved one.
function fxGutter(n, i) {
  const g = el('div', 'fx-gut');
  g.title = 'Drag to resize · double-click to even out';
  g.addEventListener('dblclick', () => !fxFolded && fxSave(Flex.even(fxTree(), n.p), true));
  g.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const a = g.previousElementSibling;
    const b = g.nextElementSibling;
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    const row = n.s === 'row';
    const total = row ? ra.width + rb.width : ra.height + rb.height;
    // A box's minimum; a split along this axis needs its children's sum
    // (plus gutters), across it the biggest one.
    const minOf = (node, axis) => {
      if (node.classList.contains('fx-box')) return (node.dataset.c === 'time' ? FX_MIN.time : FX_MIN.other)[axis];
      const kids = [...node.children].filter((x) => !x.classList.contains('fx-gut'));
      const mins = kids.map((k) => minOf(k, axis));
      const along = node.classList.contains(axis === 0 ? 'fx-row' : 'fx-col');
      return along ? mins.reduce((x, y) => x + y, 0) + 8 * (kids.length - 1) : Math.max(...mins);
    };
    const ax = row ? 0 : 1;
    const lo = minOf(a, ax);
    const hi = total - minOf(b, ax);
    const start = row ? ra.left : ra.top;
    fxSize = { tree: fxTree() };
    g.classList.add('is-on');
    g.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const px = Math.min(Math.max((row ? ev.clientX : ev.clientY) - start, lo), Math.max(lo, hi));
      const fa = px / total;
      const pair = n.f[i] + n.f[i + 1];
      a.style.flex = `${pair * fa} 1 0px`;
      b.style.flex = `${pair * (1 - fa)} 1 0px`;
      fxSize.a = fa;
    };
    const up = () => {
      g.classList.remove('is-on');
      g.removeEventListener('pointermove', move);
      g.removeEventListener('pointerup', up);
      g.removeEventListener('pointercancel', up);
      const s = fxSize;
      fxSize = null;
      if (s && s.a !== undefined) fxSave(Flex.resize(s.tree, n.p, n.ki[i], s.a, n.ki[i + 1]), false);
    };
    g.addEventListener('pointermove', move);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  });
  return g;
}

// Save a new tree. animate: the other boxes glide to their new places (FLIP).
async function fxSave(tree, animate, fresh) {
  const before = animate ? fxRects() : null;
  S.settings.flex = { ...(S.settings.flex || {}), tree };
  fxLayout();
  fxPaintTones();
  fxPaint(true);
  if (before) fxFlip(before, fresh);
  fxWindow();
  await fxStore({ tree });
}
function fxRects() {
  const r = {};
  for (const [c, b] of Object.entries(fxBoxes)) if (b.isConnected) r[c] = b.getBoundingClientRect();
  return r;
}
const FX_EASE = 'cubic-bezier(0.2, 0, 0, 1)';
function fxFlip(before, fresh) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const [c, b] of Object.entries(fxBoxes)) {
    if (!b.isConnected) continue;
    if (c === fresh || !before[c]) {
      b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: FX_EASE });
      continue;
    }
    const a = before[c];
    const z = b.getBoundingClientRect();
    if (!z.width || !z.height) continue;
    const dx = a.left - z.left;
    const dy = a.top - z.top;
    const sx = a.width / z.width;
    const sy = a.height / z.height;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) continue;
    b.animate([{ transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 240, easing: FX_EASE });
  }
}
// More than the time on: the window grows like a panel; back to Time only returns it.
function fxWindow() {
  if (!setupMode && view === 'now') api.setView(fxMulti() ? 'flex' : 'now');
}

// Add (at its default spot) or remove a container.
// Edits go to the saved tree, so Map survives the Planner being switched off.
function fxToggle(c) {
  const tree = fxTree();
  const saved = (S.settings.flex && S.settings.flex.tree) || { c: 'time' };
  if (Flex.has(tree, c)) {
    const b = fxBoxes[c];
    const go = () => fxSave(Flex.remove(saved, c), true);
    if (b && b.isConnected && !matchMedia('(prefers-reduced-motion: reduce)').matches) b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: FX_EASE, fill: 'forwards' }).onfinish = () => (b.getAnimations().forEach((x) => x.cancel()), go());
    else go();
  } else {
    if (c === 'map') fxMapScrolled = false;
    fxSave(Flex.add(saved, c), true, c);
  }
}

// ---------- move: drag a box by its grip onto another box's edge ----------

function fxBeginMove(e, c) {
  if (e.button !== 0 || !fxMulti()) return;
  e.preventDefault();
  e.stopPropagation();
  const src = fxBoxes[c];
  const hint = el('div', 'fx-drop');
  fxDrag = { c, x0: e.clientX, y0: e.clientY, moved: false, hint, target: null, side: null };
  const move = (ev) => {
    if (!fxDrag.moved && Math.hypot(ev.clientX - fxDrag.x0, ev.clientY - fxDrag.y0) < 4) return;
    if (!fxDrag.moved) {
      fxDrag.moved = true;
      src.classList.add('is-moving');
      fxHost.append(hint);
    }
    const hit = document.elementFromPoint(ev.clientX, ev.clientY);
    const box = hit && hit.closest('.fx-box');
    if (!box || box === src || !fxHost.contains(box)) {
      fxDrag.target = null;
      hint.hidden = true;
      return;
    }
    const r = box.getBoundingClientRect();
    const side = Flex.sideAt((ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height);
    fxDrag.target = box.dataset.c;
    fxDrag.side = side;
    const h = fxHost.getBoundingClientRect();
    const half = { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], above: [0, 0, 1, 0.5], below: [0, 0.5, 1, 0.5] }[side];
    Object.assign(hint.style, { left: r.left - h.left + half[0] * r.width + 'px', top: r.top - h.top + half[1] * r.height + 'px', width: half[2] * r.width + 'px', height: half[3] * r.height + 'px' });
    hint.dataset.side = side;
    hint.hidden = false;
  };
  const end = (ok) => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('keydown', esc, true);
    src.classList.remove('is-moving');
    hint.remove();
    const d = fxDrag;
    fxDrag = null;
    if (ok && d && d.moved && d.target) fxSave(Flex.move(fxTree(), d.c, d.target, d.side), true);
  };
  const up = () => end(true);
  const esc = (ev) => ev.key === 'Escape' && (ev.stopPropagation(), end(false));
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('keydown', esc, true);
}

// ---------- the dock: the containers, then Flex's settings ----------

const fxDock = $('fx-dock');
for (const c of FX_DOCK) {
  const b = el('button', 'fx-dock__t', FX_LABEL[c]);
  b.dataset.c = c;
  b.addEventListener('click', () => fxToggle(c));
  fxDock.append(b);
}
const fxOptsBtn = el('button', 'fx-dock__opts');
fxOptsBtn.title = 'Flex settings';
fxOptsBtn.setAttribute('aria-label', 'Flex settings');
fxOptsBtn.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 3.5h8M2 8.5h8"/><circle cx="4.5" cy="3.5" r="1.3"/><circle cx="7.5" cy="8.5" r="1.3"/></svg>';
fxOptsBtn.addEventListener('click', () => (fxMenu ? fxMenuClose() : fxMenuOpen()));
fxDock.append(fxOptsBtn);

// The settings menu: a small card above the dock.
let fxMenu = null;
let fxHideCustom = false; // Custom picked for the auto-hide delay, before a number is set
let fxShowCustom = false; // same, for the delay before they come back
const fxMenuAway = (e) => fxMenu && !fxMenu.contains(e.target) && e.target !== fxOptsBtn && !fxOptsBtn.contains(e.target) && fxMenuClose();
const fxMenuKey = (e) => e.key === 'Escape' && (e.stopPropagation(), fxMenuClose(), fxOptsBtn.blur());
function fxMenuOpen() {
  fxTMenuClose(); // one settings card at a time
  fxMenu = el('div', 'bl-mini fx-menu');
  fxDock.append(fxMenu);
  fxDock.classList.add('is-open');
  document.addEventListener('pointerdown', fxMenuAway, true);
  document.addEventListener('keydown', fxMenuKey, true);
  fxMenuPaint();
}
function fxMenuClose() {
  if (!fxMenu) return;
  for (const inp of fxMenu.querySelectorAll('.fx-menu__min')) inp.dispatchEvent(new Event('change'));
  fxHideCustom = fxShowCustom = false;
  fxMenu.remove();
  fxMenu = null;
  fxDock.classList.remove('is-open');
  document.removeEventListener('pointerdown', fxMenuAway, true);
  document.removeEventListener('keydown', fxMenuKey, true);
}
function fxMenuPaint() {
  if (!fxMenu) return;
  const o = fxOpts();
  const set = (patch) => {
    const opts = { ...o, ...patch };
    fxStore({ opts });
    S.settings.flex.opts = opts;
    render();
    fxMenuPaint();
  };
  const seg = (choices, cur, pick) => {
    const w = el('div', 'tabs st-seg');
    for (const [v, label, tip] of choices) {
      const x = el('button', 'tab', label);
      if (tip) x.title = tip;
      x.setAttribute('aria-selected', String(cur === v));
      x.addEventListener('click', () => pick(v));
      w.append(x);
    }
    return w;
  };
  const row = (label, ctl, tip) => {
    const r = el('div', 'bl-mini__row');
    const l = el('span', 'bl-mini__label', label);
    if (tip) l.title = tip;
    r.append(l, ctl);
    return r;
  };
  // Flex-wide only; each container's own settings sit on its box (bottom-left).
  fxMenu.replaceChildren(
    row('Empty', seg([['keep', 'Keep'], ['hide', 'Hide']], o.empty, (v) => set({ empty: v })), 'Containers with nothing in them: stay as an empty box, or fold away until there is something to show'),
    row('Corner colour', seg([['show', 'Show'], ['hide', 'Hide']], o.cornerPill, (v) => set({ cornerPill: v })), 'The colour pill of the container in the bottom-right corner: hide it so the Settings gear under it stays reachable'),
    row('Auto-hide', seg([[false, 'Off'], [true, 'On']], o.autoHide, (v) => set({ autoHide: v })), 'While a task runs and the pointer is away, containers fade until you come back')
  );
  if (o.autoHide) {
    // A delay: presets, or Custom (a number in unit u, kept in seconds).
    const delay = (key, pre, isCustom, setCustom, u, max, aria) => {
      const per = u === 'm' ? 60 : 1;
      const custom = isCustom || !pre.some(([v]) => v === o[key]);
      const after = el('div', 'fx-menu__after');
      const pick = seg([...pre, ['custom', 'Custom']], custom ? 'custom' : o[key], (v) => {
        setCustom(v === 'custom');
        if (v === 'custom') fxMenuPaint();
        else set({ [key]: v });
      });
      after.append(pick);
      if (custom) {
        const inp = el('input', 'fx-menu__min');
        inp.type = 'number';
        inp.min = '1';
        inp.max = String(max);
        inp.step = '1';
        inp.value = String(Math.max(1, Math.round(o[key] / per)));
        inp.setAttribute('aria-label', aria);
        const commit = () => {
          const n = Math.min(max, Math.max(1, Math.round(+inp.value || 1)));
          inp.value = String(n);
          if (n * per !== o[key]) set({ [key]: n * per });
        };
        inp.addEventListener('change', commit);
        inp.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), inp.blur()));
        after.append(inp, el('span', 'fx-menu__unit', u));
      }
      return after;
    };
    fxMenu.append(
      row('Away', delay('hideAfter', [[30, '30s'], [60, '1m'], [120, '2m'], [300, '5m']], fxHideCustom, (v) => (fxHideCustom = v), 'm', 60, 'Minutes away before hiding'), 'How long the pointer is away before containers hide'),
      row('Back', delay('showAfter', [[0, 'Instant'], [1, '1s'], [3, '3s'], [5, '5s']], fxShowCustom, (v) => (fxShowCustom = v), 's', 60, 'Seconds back before showing'), 'How long you need to be back in the window before hidden containers return, so a pass over it doesn\'t bring them back')
    );
    // Which containers stay in view (Time always does).
    const chips = el('div', 'fx-menu__chips');
    for (const c of FX_DOCK) {
      if (c === 'map' && !feat('planner')) continue;
      const b = el('button', 'fx-chip', FX_LABEL[c]);
      const on = o.stay.includes(c);
      b.setAttribute('aria-pressed', String(on));
      b.addEventListener('click', () => set({ stay: on ? o.stay.filter((x) => x !== c) : [...o.stay, c] }));
      chips.append(b);
    }
    fxMenu.append(row('Stays', chips, 'These never fade'));
  }
}
function paintDock() {
  const show = !setupMode && view === 'now' && S && S.settings.appMode !== 'light' && !(S.check && S.current);
  fxDock.hidden = !show;
  if (!show) return;
  const tree = fxTree();
  for (const b of fxDock.querySelectorAll('.fx-dock__t')) {
    b.hidden = b.dataset.c === 'map' && !feat('planner');
    b.setAttribute('aria-pressed', String(Flex.has(tree, b.dataset.c)));
  }
  if (fxMenu && !fxMenu.contains(document.activeElement)) fxMenuPaint();
}

// ---------- painting the containers ----------

// One jolt of the time when a break is due, and when a break is over.
function fxBreakWatch() {
  const p = S.breakTimer ? S.breakTimer.phase : null;
  if ((p === 'due' || p === 'over') && fxBreakPhase && fxBreakPhase !== p) jolt();
  fxBreakPhase = p;
}
let fxWasMulti = null;
function renderFlex() {
  if (setupMode || !S) return;
  fxBreakWatch();
  fxEmptyCheck();
  fxLayout();
  // Light mode or the Planner switched off can change single/multi without a save.
  if (fxWasMulti !== null && fxWasMulti !== fxMulti()) fxWindow();
  fxWasMulti = fxMulti();
  fxPaintTones();
  fxPaintList();
  paintDock();
  fxDodge();
  if (fxTMenu && !(view === 'now' && fxBoxes[fxTMenu.c] && fxBoxes[fxTMenu.c].isConnected)) fxTMenuClose();
  if (view !== 'now' || fxDrag) return;
  fxPaint(false);
}
function fxPaint(force) {
  const tree = fxShown();
  if (Flex.has(tree, 'map')) fxPaintMap(force);
  if (Flex.has(tree, 'tasks')) fxPaintTasks(force);
  if (Flex.has(tree, 'subtasks')) fxPaintSubtasks();
  if (Flex.has(tree, 'insights')) fxPaintInsights();
  if (Flex.has(tree, 'upnext')) fxPaintUpNext();
  if (Flex.has(tree, 'ring')) fxPaintRing();
  if (Flex.has(tree, 'quality')) fxPaintQuality();
  fxNeedLog();
}
// Map and Insights read the time log; fetch it like the Planner does.
let fxLogAt = 0;
let fxLogSig = '';
function fxNeedLog() {
  const t = fxTree();
  if (!Flex.has(t, 'map') && !Flex.has(t, 'insights') && !Flex.has(t, 'tasks') && !Flex.has(t, 'quality')) return;
  const sig = (S.current ? S.current.key + S.current.since : '') + '|' + S.today.done.length;
  if (Date.now() - fxLogAt < 30e3 && sig === fxLogSig) return;
  fxLogAt = Date.now();
  fxLogSig = sig;
  api.getLog().then((d) => ((logData = d), view === 'now' && fxPaint(false)));
}

// Map: the Planner's Today card, scrolled to now the first time.
function fxPaintMap(force) {
  const body = fxBox('map').querySelector('.fx-body');
  if (!force && (suDrag || suDraft || (typeof blMenu !== 'undefined' && blMenu && body.contains(blMenu)) || (body.contains(document.activeElement) && document.activeElement.matches('input')))) return;
  fxBox('map').classList.toggle('is-hours', fxOpts().map.hours);
  const [h0, h1] = suHours();
  const keep = body.scrollTop;
  body.replaceChildren(dayCard(0, new Date(), h0, h1, { wide: true }));
  if (!fxMapScrolled && body.clientHeight) {
    fxMapScrolled = true;
    body.scrollTop = Math.max(0, (new Date().getHours() - h0 - 1) * HOUR);
  } else body.scrollTop = keep;
}

// Tasks: View's plain list (no tabs or corner switches), or with Backlog on,
// Active / Queued for every list shown, one under another. Backlog on puts
// those lists in backlog mode (boxBacklog in main.js), the same as View's pill.
function fxPaintTasks(force) {
  const body = fxBox('tasks').querySelector('.fx-body');
  const a = document.activeElement;
  if (!force && (rowDrag || (typeof blMenu !== 'undefined' && blMenu) || (typeof rowEdit !== 'undefined' && rowEdit))) return;
  const typing = a && a.matches('input, textarea') && body.contains(a);
  if (typing && !(a.matches('.su-tasks__add') && !a.value)) return;
  const keep = body.scrollTop;
  const to = fxOpts().tasks;
  fxBox('tasks').classList.toggle('is-num', !!to.num);
  fxBox('tasks').classList.toggle('is-backlog', fxBacklogOn());
  // Its lists: the one Now is on (Follow Now, by the list schedule), all, or the ones picked.
  const ids = fxTaskLists();
  const all = (S.shownLists || []).map((l) => l.id);
  const only = all.length > 1 && ids.length === 1 ? ids[0] : null;
  const lists = only || ids.length === all.length ? null : ids;
  const plain = (o) => tasksList({ inMain: true, flex: true, day: to.day, steps: { cap: to.steps === 'all' ? Infinity : to.steps, strike: to.done === 'strike' }, ...o });
  body.replaceChildren(fxBacklogOn(ids) ? fxBacklog(to.day, ids, plain) : plain({ only, lists }));
  if (typing) {
    const f = body.querySelector('.su-tasks__add');
    if (f) f.focus();
  }
  body.scrollTop = keep;
}

// The list ids the Tasks box shows (never none).
function fxTaskLists() {
  const all = (S.shownLists || []).map((l) => l.id);
  const v = fxOpts().tasks.lists;
  const ids = v === 'now' ? (S.nowList ? [S.nowList.id] : all) : v === 'all' ? all : (Array.isArray(v) ? v : []).filter((x) => all.includes(x));
  return ids.length ? ids : all;
}
// On, with at least one of its lists in backlog mode (View can switch one off).
const fxBacklogOn = (ids = fxTaskLists()) => !!fxOpts().tasks.backlog && ids.some(listLanes);
async function fxSetBacklog(v, set) {
  if (v && fxOpts().tasks.backlog) for (const id of fxTaskLists()) S = await api.backlog({ lanes: true, group: id }); // all switched off in View: on again
  await set({ backlog: v });
  fxTMenuPaint(); // its switch follows the lists' own mode
}
function fxBacklog(day, ids, plain) {
  const ls = shownLists().filter((l) => ids.includes(l.id));
  const wrap = el('div', 'fx-bl');
  ls.forEach((l, i) => {
    const part = listLanes(l.id) ? backlogList(l.id, { day, root: '#fx-tasks', fixed: i === 0 }) : plain({ only: l.id });
    if (ls.length > 1) {
      const h = el('div', 'fx-bl__list', l.name);
      part.prepend(h);
    }
    wrap.append(part);
  });
  return wrap;
}

// Tasks: organise, as View's corner button does, for each list the box shows:
// clear its finished tasks (they stay completed in Google Tasks), then sort
// the open ones by time.
const ORGANISE_ICON = '<svg viewBox="0 0 12 12"><path d="M5.5 2.2C5.8 4.6 6.9 5.7 9.3 6 6.9 6.3 5.8 7.4 5.5 9.8 5.2 7.4 4.1 6.3 1.7 6 4.1 5.7 5.2 4.6 5.5 2.2Z"/><path d="M9.6 1.2v2.4M8.4 2.4h2.4"/></svg>';
function fxSortBtn() {
  const b = el('button', 'fx-tsort');
  b.title = 'Organise: clear finished tasks and sort the rest by time';
  b.setAttribute('aria-label', 'Organise');
  b.innerHTML = ORGANISE_ICON;
  b.addEventListener('click', async () => {
    const recent = (S.today && S.today.recent) || [];
    for (const id of fxTaskLists()) {
      const r = await api.organise(recent.filter((t) => (t.list || S.mainListId) === id).map((t) => t.id), id);
      if (r && r.today) S = r;
    }
    render();
    b.blur();
  });
  return b;
}

// A box's own settings (Map, Tasks): a small button at its bottom-left (with the
// pointer near), opening a card above it.
let fxTMenu = null; // { c, el }
function fxBoxOptsBtn(c) {
  const b = el('button', 'fx-topts');
  b.title = FX_LABEL[c] + ' settings';
  b.setAttribute('aria-label', b.title);
  b.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 3.5h8M2 8.5h8"/><circle cx="4.5" cy="3.5" r="1.3"/><circle cx="7.5" cy="8.5" r="1.3"/></svg>';
  b.addEventListener('click', () => {
    const was = fxTMenu && fxTMenu.c;
    fxTMenuClose();
    if (was !== c) fxTMenuOpen(c);
  });
  return b;
}
const fxTMenuAway = (e) => fxTMenu && !fxTMenu.el.contains(e.target) && !e.target.closest('.fx-topts') && fxTMenuClose();
const fxTMenuKey = (e) => e.key === 'Escape' && (e.stopPropagation(), fxTMenuClose());
function fxTMenuOpen(c) {
  fxMenuClose(); // one settings card at a time
  fxTMenu = { c, el: el('div', 'bl-mini fx-tmenu is-' + c) };
  document.body.append(fxTMenu.el);
  fxBox(c).classList.add('is-opts');
  document.addEventListener('pointerdown', fxTMenuAway, true);
  document.addEventListener('keydown', fxTMenuKey, true);
  fxTMenuPaint();
}
function fxTMenuClose() {
  if (!fxTMenu) return;
  const typing = fxTMenu.el.querySelector('input:focus');
  if (typing) typing.dispatchEvent(new Event('change')); // a name or minutes typed, then the card closed
  const { c } = fxTMenu;
  fxTMenu.el.remove();
  fxTMenu = null;
  fxBox(c).classList.remove('is-opts');
  const b = fxBox(c).querySelector('.fx-topts');
  if (b) b.blur();
  document.removeEventListener('pointerdown', fxTMenuAway, true);
  document.removeEventListener('keydown', fxTMenuKey, true);
}
function fxTMenuPaint() {
  if (!fxTMenu) return;
  const { c, el: menu } = fxTMenu;
  const btn = fxBox(c).querySelector('.fx-topts');
  if (!btn || !btn.isConnected) return fxTMenuClose();
  const o = fxOpts();
  // A box's settings live under its own key (Subtasks: sub); a few sit at the top (active, upNext).
  const key = c === 'subtasks' ? 'sub' : c;
  const put = (opts) => {
    S.settings.flex.opts = opts;
    render();
    fxPaint(true);
    fxPaintList();
    fxTMenuPaint();
    return fxStore({ opts });
  };
  const set = (patch) => put({ ...o, [key]: { ...o[key], ...patch } });
  const setTop = (patch) => put({ ...o, ...patch });
  const seg = (choices, cur, pick) => {
    const w = el('div', 'tabs st-seg');
    for (const [v, label] of choices) {
      const x = el('button', 'tab', label);
      x.setAttribute('aria-selected', String(cur === v));
      x.addEventListener('click', () => pick(v));
      w.append(x);
    }
    return w;
  };
  const row = (label, ctl, tip) => {
    const r = el('div', 'bl-mini__row');
    const l = el('span', 'bl-mini__label', label);
    if (tip) l.title = tip;
    r.append(l, ctl);
    return r;
  };
  if (c === 'quality') {
    const q = o.quality;
    menu.replaceChildren(row('Show as', seg([['bar', 'Bar'], ['ring', 'Circle']], q.style, (v) => set({ style: v })), 'How each reminder fills up'));
    // First which reminders (and your own, named), then how often each.
    const chips = el('div', 'fx-menu__chips');
    for (const k of Quality.KINDS) {
      const on = !!q.every[k.id];
      const b = el('button', 'fx-chip', k.name);
      b.setAttribute('aria-pressed', String(on));
      b.addEventListener('click', () => set({ every: { ...q.every, [k.id]: on ? 0 : k.mins } }));
      chips.append(b);
    }
    if (q.custom.length < Quality.MAX_CUSTOM) {
      const add = el('button', 'fx-chip fx-chip--add', '+ Custom');
      add.title = 'A reminder of your own';
      add.addEventListener('click', () => {
        const id = 'x' + Date.now().toString(36);
        fxQFocus = id;
        set({ custom: [...q.custom, { id, name: '', mins: 30 }] });
      });
      chips.append(add);
    }
    menu.append(row('Reminders', chips, 'Pick the reminders, then set how often each comes round'));
    // How often: 30m, 1h, or Custom (whole minutes typed in).
    const every = (key, v, put) => {
      const custom = fxQCustom.has(key) || !Quality.EVERY.includes(v);
      const ctl = el('div', 'fx-menu__after');
      ctl.append(
        seg([[30, '30m'], [60, '1h'], ['custom', 'Custom']], custom ? 'custom' : v, (x) => {
          if (x === 'custom') return fxQCustom.add(key), fxTMenuPaint();
          fxQCustom.delete(key);
          put(x);
        })
      );
      if (custom) {
        const inp = el('input', 'fx-menu__min');
        Object.assign(inp, { type: 'number', min: String(Quality.MIN), max: String(Quality.MAX), step: '1', value: String(v) });
        inp.setAttribute('aria-label', 'Every (minutes)');
        const commit = () => {
          const m = Math.min(Quality.MAX, Math.max(Quality.MIN, Math.round(+inp.value || v)));
          inp.value = String(m);
          if (m !== v) put(m);
        };
        inp.addEventListener('change', commit);
        inp.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), inp.blur()));
        ctl.append(inp, el('span', 'fx-menu__unit', 'm'));
      }
      return ctl;
    };
    for (const k of Quality.KINDS)
      if (q.every[k.id]) menu.append(row(k.name, every(k.id, q.every[k.id], (m) => set({ every: { ...q.every, [k.id]: m } })), k.say[0] + ' · fills with time on tasks'));
    // Your own: a name, how often, and × to remove it.
    for (const cu of q.custom) {
      const put = (patch) => set({ custom: q.custom.map((x) => (x.id === cu.id ? { ...x, ...patch } : x)) });
      const r = el('div', 'bl-mini__row fx-q__own');
      const nm = el('input', 'fx-q__name');
      Object.assign(nm, { type: 'text', value: cu.name, maxLength: 24, spellcheck: false, placeholder: 'Name' });
      nm.dataset.id = cu.id;
      nm.setAttribute('aria-label', 'Reminder name');
      nm.addEventListener('keydown', (e) => (e.stopPropagation(), e.key === 'Enter' && nm.blur()));
      nm.addEventListener('change', () => nm.value.trim() !== cu.name && put({ name: nm.value.trim() }));
      const x = el('button', 'fx-q__del');
      x.setAttribute('aria-label', 'Remove');
      x.title = 'Remove';
      x.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
      x.addEventListener('click', () => set({ custom: q.custom.filter((y) => y.id !== cu.id) }));
      const ctl = every(cu.id, cu.mins, (m) => put({ mins: m }));
      ctl.append(x);
      r.append(nm, ctl);
      menu.append(r);
    }
    if (fxQFocus) {
      const f = menu.querySelector(`.fx-q__name[data-id="${fxQFocus}"]`);
      fxQFocus = null;
      if (f) setTimeout(() => f.focus(), 0);
    }
  } else if (c === 'map') {
    menu.replaceChildren(row('Work hours', seg([[false, 'Off'], [true, 'On']], o.map.hours, (v) => set({ hours: v })), 'Shade the time outside your work hours and mark your work blocks (Day structure)'));
  } else if (c === 'time') {
    const lists = S.shownLists || [];
    const cur = S.nowList && S.nowList.id;
    const chips = seg(lists.map((l) => [l.id, l.name]), cur, fxPickList);
    chips.classList.add('fx-tmenu__lists');
    const sched = el('button', 'tab', o.time.sched.length ? o.time.sched.length + (o.time.sched.length === 1 ? ' time' : ' times') : 'Set');
    sched.title = 'Switch to a list at a set time each day';
    sched.addEventListener('click', () => (fxTMenuClose(), fxSchedOpen()));
    const schedSeg = el('div', 'tabs st-seg');
    schedSeg.append(sched);
    menu.replaceChildren(
      row('Active task', seg([['step', 'Subtask'], ['task', 'Task']], o.active, (v) => setTop({ active: v })), 'What the time shows for the running task: its first unfinished subtask, or the task'),
      row('Buttons', seg([[false, 'Normal'], [true, 'Large']], !!o.time.big, (v) => set({ big: v })), 'Start, pause, stop and done: larger, with more room between them')
    );
    // Its own list (and schedule) only while the Tasks box isn't choosing the lists.
    if (lists.length > 1 && S.nowFrom !== 'tasks')
      menu.append(
        row('List', chips, 'Which list Now takes its next task from (Settings → Google Tasks → Lists adds more)'),
        row('Schedule', schedSeg, 'Switch to a list at a set time each day; picking one by hand holds until the next time')
      );
    if (lists.length > 1) menu.append(row('Title', seg([[false, 'Off'], [true, 'On']], !!o.time.title, (v) => set({ title: v })), 'The list’s name above the time'));
  } else if (c === 'upnext') {
    menu.replaceChildren(row('Blocks', seg([1, 2, 3, 4, 5].map((n) => [n, String(n)]), o.upNext, (v) => setTop({ upNext: v })), 'How many planned blocks Up next shows'));
  } else if (c === 'subtasks') {
    const u = o.sub;
    menu.replaceChildren(
      row('Heading', seg([[false, 'Off'], [true, 'On']], u.head, (v) => set({ head: v })), 'The active subtask as a title above the list'),
      row('Done', seg([['show', 'Strike'], ['hide', 'Hide']], u.done, (v) => set({ done: v })), 'Finished subtasks: struck through, or hidden')
    );
    if (u.done === 'show') menu.append(row('Done last', seg([[false, 'Off'], [true, 'On']], u.last, (v) => set({ last: v })), 'Finished subtasks sink to the bottom'));
    menu.append(row('Numbers', seg([[false, 'Off'], [true, 'On']], u.num, (v) => set({ num: v })), 'Number subtasks 1 to n in their order'));
  } else {
    const t = o.tasks;
    const blOn = fxBacklogOn();
    // Lists: Follow Now (the list Now is on, by the Time box's schedule), or any of them.
    const all = (S.shownLists || []).map((l) => l.id);
    const listRow = [];
    if (all.length > 1) {
      const chips = el('div', 'fx-menu__chips');
      const chip = (label, on, tip, fn) => {
        const b = el('button', 'fx-chip', label);
        b.setAttribute('aria-pressed', String(on));
        if (tip) b.title = tip;
        b.addEventListener('click', fn);
        chips.append(b);
      };
      const picked = t.lists === 'now' ? [] : t.lists === 'all' ? all : t.lists.filter((x) => all.includes(x));
      chip('Follow Now', t.lists === 'now', 'The list Now is on; it changes with the Time box’s list schedule', () => set({ lists: 'now' }));
      for (const l of S.shownLists) {
        const on = picked.includes(l.id);
        chip(l.name, on, null, () => {
          const next = on ? picked.filter((x) => x !== l.id) : [...picked, l.id];
          set({ lists: !next.length ? 'now' : next.length === all.length ? 'all' : all.filter((x) => next.includes(x)) });
        });
      }
      listRow.push(row('Lists', chips, 'Which lists this box shows'));
    }
    menu.replaceChildren(
      ...listRow,
      row('Backlog', seg([[false, 'Off'], [true, 'On']], blOn, (v) => fxSetBacklog(v, set)), 'Active and Queued for the lists shown here: what is in flight, what needs you, what waits'),
      row('Show', seg([['today', 'Today'], ['tomorrow', 'Tomorrow'], ['all', 'All']], t.day, (v) => set({ day: v })), 'Which tasks this list shows; a new one takes that day'),
      ...(blOn ? [] : [row('Numbers', seg([[false, 'Off'], [true, 'On']], !!t.num, (v) => set({ num: v })), 'Each task’s place in its list')])
    );
    if (feat('items') && !blOn)
      menu.append(
        row('Steps', seg([[0, 'None'], [1, '1'], ['all', 'All']], t.steps, (v) => set({ steps: v })), 'How many of a task’s next steps show under it'),
        row('Done steps', seg([['hide', 'Hide'], ['strike', 'Cross out']], t.done, (v) => set({ done: v })))
      );
  }
  // Above the button, kept on screen.
  const r = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  menu.style.left = Math.max(10, Math.min(r.left, innerWidth - w - 10)) + 'px';
  menu.style.bottom = innerHeight - r.top + 8 + 'px';
}

// Subtasks: the running task's steps, ticked here like in View.
const fxRunning = () => (S.current && S.current.googleId ? S.today.open.find((t) => t.id === S.current.googleId) : null);
let fxStepDrag = null; // the step being dragged
function fxPaintSubtasks() {
  const body = fxBox('subtasks').querySelector('.fx-body');
  if (fxStepDrag) return;
  // Renaming, or typing a new one: left alone (an empty add line can be redrawn).
  const a = document.activeElement;
  if (body.contains(a) && a.matches('input') && !(a.classList.contains('su-tasks__add') && !a.value)) return;
  const cur = fxRunning();
  const items = (cur && cur.items) || [];
  body.replaceChildren();
  if (!cur) return; // the box stays, empty
  const wrapOn = !!S.settings.stepsWrap;
  const so = fxOpts().sub;
  const ul = el('ul', 'fx-steps' + (wrapOn ? ' is-wrap' : ''));
  const mins = S.itemMins || {};
  const first = items.find((x) => !x.done);
  // The active step as a heading.
  if (so.head && first) body.append(el('div', 'fx-steps__head' + (wrapOn ? ' is-wrap' : ''), first.title));
  // Numbered by their order in the task, whatever's shown or sorted.
  let rows = items.map((it, i) => ({ it, n: i + 1 }));
  if (so.done === 'hide') rows = rows.filter((r) => !r.it.done);
  else if (so.last) rows = [...rows.filter((r) => !r.it.done), ...rows.filter((r) => r.it.done)];
  for (const { it, n } of rows) {
    const li = el('li', 'fx-step' + (it.done ? ' is-done' : '') + (it === first ? ' is-first' : ''));
    fxStepDragOn(li, cur, it);
    const c = el('button', 'steps__check');
    c.setAttribute('aria-label', it.done ? 'Not done' : 'Step done');
    c.title = it.done ? 'Not done' : 'Step done';
    // Looked up again on click: S may have been replaced since this was drawn.
    c.addEventListener('click', () => {
      const t = S.today.open.find((x) => x.id === cur.id);
      const x = t && (t.items || []).find((y) => y.id === it.id);
      if (!x) return;
      x.done = !x.done;
      fxPaintSubtasks();
      renderMeta();
      api.item(t.id, 'toggle', x.id).then((s) => s && ((S = s), render()));
    });
    const name = el('span', 'fx-step__t', it.title);
    renameStepOn(name, cur, it);
    li.append(c);
    if (so.num) li.append(el('span', 'fx-step__n', n + '.'));
    li.append(name);
    if (mins[it.id]) li.append(el('span', 'fx-step__d', lenLabel(mins[it.id])));
    // × on hover: delete the step (gone at once; Google catches up).
    const x = el('button', 'fx-step__x');
    x.setAttribute('aria-label', 'Delete subtask');
    x.title = 'Delete subtask';
    x.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
    x.addEventListener('click', () => {
      const t = S.today.open.find((y) => y.id === cur.id);
      if (!t) return;
      t.items = (t.items || []).filter((y) => y.id !== it.id);
      fxPaintSubtasks();
      renderMeta();
      api.item(t.id, 'delete', it.id).then((s) => s && ((S = s), render()));
    });
    li.append(x);
    ul.append(li);
  }
  const left = items.filter((x) => !x.done).reduce((a, x) => a + (mins[x.id] || 0), 0);
  // Under the list: the time left, and a small switch for long titles (wrap / one line).
  const foot = el('div', 'fx-steps__foot');
  const wb = el('button', 'fx-steps__wrap');
  wb.setAttribute('aria-pressed', String(wrapOn));
  wb.title = wrapOn ? 'One line each' : 'Wrap long subtasks';
  wb.setAttribute('aria-label', wb.title);
  wb.innerHTML = '<svg viewBox="0 0 12 12"><path d="M1.5 3h9M1.5 6h7a1.75 1.75 0 0 1 0 3.5H6M7.25 8.25 6 9.5l1.25 1.25M1.5 9.5h2.5"/></svg>';
  wb.addEventListener('click', async () => {
    S.settings.stepsWrap = !wrapOn;
    fxPaintSubtasks();
    const s = await api.updateSettings({ stepsWrap: !wrapOn });
    if (s) (S = s), render();
  });
  foot.append(el('span', 'fx-steps__sum', left ? `${lenLabel(left)} left` : ''), wb);
  // A new step, like adding a task in a list: type, Enter, keep typing.
  const addWrap = el('div', 'su-tasks__addwrap fx-steps__addwrap');
  const add = el('input', 'su-tasks__add');
  Object.assign(add, { type: 'text', maxLength: 300, placeholder: 'Add a subtask' });
  add.addEventListener('keydown', async (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return add.blur();
    if (e.key !== 'Enter' || !add.value.trim()) return;
    const title = add.value.trim();
    add.value = '';
    const t = S.today.open.find((x) => x.id === cur.id);
    if (!t) return;
    // Shown at once; Google gives it its real id on the way back.
    t.items = [...(t.items || []), { id: 'tmp-item-' + Date.now().toString(36), title, done: false }];
    fxPaintSubtasks();
    const again = () => { const x = fxBox('subtasks').querySelector('.fx-steps__addwrap .su-tasks__add'); if (x) x.focus(); };
    again();
    const s = await api.item(t.id, 'add', null, title);
    if (s) (S = s), render();
    again();
  });
  addWrap.append(add);
  // The wrap switch shows only with the pointer near the box's bottom.
  if (items.length) body.append(ul, addWrap, foot);
  else body.append(addWrap);
}
// Drag a step up or down to reorder it; the order is saved to Google.
function fxStepDragOn(li, cur, it) {
  if (String(it.id).startsWith('tmp-')) return;
  li.draggable = true;
  li.dataset.id = it.id;
  const clear = () => li.parentElement && li.parentElement.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  li.addEventListener('dragstart', (e) => {
    fxStepDrag = it.id;
    li.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', it.title);
  });
  li.addEventListener('dragend', () => {
    li.classList.remove('is-dragging');
    clear();
    fxStepDrag = null;
    fxPaintSubtasks();
  });
  li.addEventListener('dragover', (e) => {
    if (!fxStepDrag || fxStepDrag === it.id) return;
    e.preventDefault();
    const r = li.getBoundingClientRect();
    const before = e.clientY < r.top + r.height / 2;
    clear();
    li.classList.add(before ? 'drop-before' : 'drop-after');
  });
  li.addEventListener('drop', (e) => {
    e.preventDefault();
    const before = li.classList.contains('drop-before');
    const moving = fxStepDrag;
    clear();
    fxStepDrag = null;
    const t = S.today.open.find((x) => x.id === cur.id);
    if (!t || !moving || moving === it.id) return;
    // Google wants the step it should come after (none = first), in the task's own order.
    const rest = (t.items || []).filter((x) => x.id !== moving);
    const at = rest.findIndex((x) => x.id === it.id) + (before ? 0 : 1);
    const prev = at > 0 ? rest[at - 1].id : null;
    const m = t.items.find((x) => x.id === moving);
    rest.splice(at, 0, m);
    t.items = rest;
    fxPaintSubtasks();
    renderMeta();
    api.item(t.id, 'move', moving, prev).then((s) => s && ((S = s), render()));
  });
}

// Up next: the next planned blocks today (not the running one), soonest first.
function fxUpNext() {
  const now = Date.now();
  const runId = S.current && S.current.googleId;
  return S.today.open
    .map((t) => ({ t, p: planOf('g:' + t.id) }))
    .filter(({ t, p }) => p && t.id !== runId && ld(new Date(p.start)) === S.todayDate && Date.parse(p.start) + p.mins * 60e3 > now)
    .sort((a, b) => Date.parse(a.p.start) - Date.parse(b.p.start))
    .slice(0, fxOpts().upNext);
}
// Up next as one thing: a countdown to the next block (late once it's begun),
// its title and times, and a bar that drains from when you got going to its
// start. The ones after it sit quietly underneath. Built when the blocks
// change; the countdown and bar update in place every second.
function fxPaintUpNext() {
  const body = fxBox('upnext').querySelector('.fx-body');
  const blocks = fxUpNext();
  const sig = blocks.map(({ t, p }) => [t.id, t.title, p.start, p.mins].join('~')).join('|');
  if (!blocks.length) return body.dataset.sig !== '' && ((body.dataset.sig = ''), body.replaceChildren());
  if (body.dataset.sig !== sig) {
    body.dataset.sig = sig;
    const [{ t, p }, ...rest] = blocks;
    const up = el('div', 'fx-up');
    const when = el('div', 'fx-up__when');
    when.append(el('span', 'k'), el('span', 'v'));
    const go = el('button', 'pill fx-up__go', 'Start');
    go.addEventListener('click', () => startWithClaim(t.id));
    const meta = el('div', 'fx-up__meta');
    meta.append(el('span', null, `${hm(p.start)} – ${hm(Date.parse(p.start) + p.mins * 60e3)} · ${lenLabel(p.mins)}`), go);
    const bar = el('div', 'fx-up__bar');
    bar.append(el('i'));
    up.append(when, titleWithSeries(el('div', 'fx-up__t', t.title), t), meta, bar);
    up.title = t.title;
    if (rest.length) {
      const then = el('ol', 'fx-up__then');
      for (const x of rest) {
        const li = el('li');
        li.append(el('span', 'at', hm(x.p.start)), titleWithSeries(el('span', 't', x.t.title), x.t));
        li.title = `${x.t.title}\n${hm(x.p.start)}–${hm(Date.parse(x.p.start) + x.p.mins * 60e3)} · ${hLen(x.p.mins)}`;
        then.append(li);
      }
      up.append(then);
    }
    body.replaceChildren(up);
  }
  fxTickUpNext(body, blocks[0]);
}
// Where the bar starts: when the running task began, else the end of the block
// before this one, else an hour before it.
function fxUpAnchor(p) {
  const start = Date.parse(p.start);
  const cur = S.current && !isHold(S.current) ? Date.parse(S.current.since) : 0;
  if (cur && cur < start) return cur;
  let prev = 0;
  for (const k of Object.keys(S.plans || {})) {
    const q = S.plans[k].plan;
    const e = q ? Date.parse(q.start) + q.mins * 60e3 : 0;
    if (e <= start && e > prev) prev = e;
  }
  return Math.min(prev && start - prev < 4 * 3600e3 ? prev : start - 3600e3, Date.now());
}
function fxTickUpNext(body, first) {
  const up = body.querySelector('.fx-up');
  if (!up || !first) return;
  const start = Date.parse(first.p.start);
  const left = start - Date.now();
  const late = left <= 0;
  up.classList.toggle('is-late', late);
  up.classList.toggle('is-soon', !late && left <= 5 * 60e3);
  up.querySelector('.fx-up__when .k').textContent = late ? 'late' : 'in';
  up.querySelector('.fx-up__when .v').textContent = late ? dur(Math.max(60e3, -left)) : left < 60e3 ? '<1m' : dur(left + 59e3);
  const a = fxUpAnchor(first.p);
  const share = late ? 0 : Math.min(Math.max(left / Math.max(start - a, 60e3), 0), 1);
  up.querySelector('.fx-up__bar i').style.width = (share * 100).toFixed(2) + '%';
}

// Time over, to the second: +12m 7s (+1h 04m 7s past an hour).
function fxOver(ms) {
  const sec = Math.floor(ms / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return '+' + (h ? h + 'h ' + String(m).padStart(2, '0') : m) + 'm ' + (sec % 60) + 's';
}
// Focus ring: the running task's goal (or its planned length) as one big ring,
// with the time left (or over) in the middle; no target, just time on it.
function fxPaintRing() {
  const body = fxBox('ring').querySelector('.fx-body');
  const cur = S.current;
  let wrap = body.querySelector('.fx-ring');
  if (!wrap) {
    wrap = el('div', 'fx-ring');
    wrap.innerHTML = '<svg viewBox="0 0 100 100"><circle class="fx-ring__track" cx="50" cy="50" r="44"/><circle class="fx-ring__fill" cx="50" cy="50" r="44" pathLength="100"/></svg><div class="fx-ring__mid"><span class="v"></span><span class="k"></span></div>';
    body.replaceChildren(wrap);
  }
  // Nothing running: just the outline.
  const idle = !cur || isHold(cur);
  wrap.classList.toggle('is-empty', idle);
  if (idle) {
    wrap.classList.remove('is-over', 'is-long');
    wrap.querySelector('.fx-ring__fill').style.strokeDasharray = '0 100';
    wrap.querySelector('.v').textContent = '';
    wrap.querySelector('.k').textContent = '';
    wrap.removeAttribute('title');
    return;
  }
  const since = Date.parse(cur.since);
  const p = cur.googleId && planOf('g:' + cur.googleId);
  const g = goalOf(cur.key);
  const end = g ? Date.parse(g) : p ? Math.max(since, Date.parse(p.start)) + p.mins * 60e3 : null;
  const on = S.tracked + (S.open && S.open.key === cur.key ? live() : 0);
  const pct = end ? Math.min(Math.max((Date.now() - since) / Math.max(end - since, 1), 0), 1) : 0;
  const left = end ? end - Date.now() : 0;
  wrap.classList.toggle('is-over', !!end && left < 0);
  wrap.querySelector('.fx-ring__fill').style.strokeDasharray = `${end ? Math.round(pct * 100) : 0} 100`;
  const v = !end ? dur(on) : left >= 0 ? dur(left + 59e3) : fxOver(-left);
  wrap.querySelector('.v').textContent = v;
  wrap.classList.toggle('is-long', v.length > 8); // +1h 04m 7s: smaller, to stay inside the ring
  wrap.querySelector('.k').textContent = end ? (left >= 0 ? 'left' : 'over') : 'on task';
  wrap.title = end ? `${g ? 'Goal' : 'Planned end'} ${hm(end)} · ${dur(on)} on task` : `${dur(on)} on task`;
}

// The pointer near a box's bottom edge brings out its bottom controls (the wrap switch).
document.addEventListener('pointermove', (e) => {
  for (const b of Object.values(fxBoxes)) {
    const r = b.getBoundingClientRect();
    const inX = e.clientX >= r.left && e.clientX <= r.right;
    const low = inX && e.clientY <= r.bottom && e.clientY >= r.bottom - 64;
    b.classList.toggle('is-low', low);
    b.classList.toggle('is-corner', low && e.clientX >= r.right - 80); // the colour pill's corner
  }
  fxDodge();
}, { passive: true });
// A box's bottom controls (settings, colour, list switch) that would sit under
// the dock move up above it, so both can be clicked.
function fxDodge() {
  const d = fxDock.hidden ? null : fxDock.getBoundingClientRect();
  for (const b of Object.values(fxBoxes))
    for (const c of b.querySelectorAll(':scope > .fx-topts, :scope > .fx-tsort, :scope > .fx-tone, :scope > .fx-lists')) {
      const r = c.getBoundingClientRect();
      const lift = c.classList.contains('is-dodge') ? FX_DODGE : 0;
      const hit = d && r.width && r.right > d.left - 6 && r.left < d.right + 6 && r.bottom + lift > d.top - 6 && r.top + lift < d.bottom + 6;
      c.classList.toggle('is-dodge', !!hit);
    }
}
const FX_DODGE = 36;
document.documentElement.addEventListener('mouseleave', () => {
  for (const b of Object.values(fxBoxes)) b.classList.remove('is-low', 'is-corner');
});

// ---------- empty containers (Flex settings → Empty: Hide) ----------

// Nothing to show: Subtasks with no (unhidden) steps, Up next with no blocks, Focus with nothing running.
// Map, Tasks and Insights always have something.
function fxIsEmpty(c) {
  if (c === 'subtasks') {
    return !fxRunning(); // a running task with no steps keeps it, for its first one
  }
  if (c === 'upnext') return !fxUpNext().length;
  if (c === 'ring') return !S.current || isHold(S.current);
  if (c === 'quality') return !Object.values(fxOpts().quality.every).some(Boolean);
  return false;
}
// Like auto-hide: an emptied box fades (240ms), then folds out while the others glide
// into its room; when it has something again it unfolds and fades in as they glide back.
let fxGoing = null; // { key, anims, t } while emptied boxes fade
function fxEmptyCheck() {
  if (!S || setupMode || view !== 'now' || fxDrag || fxSize) return;
  const tree = fxTree();
  const want = fxOpts().empty === 'hide' ? FX_DOCK.filter((c) => Flex.has(tree, c) && fxIsEmpty(c)) : [];
  const key = want.join();
  if (fxGoing && fxGoing.key === key) return;
  if (fxGoing) clearTimeout(fxGoing.t), fxGoing.anims.forEach((a) => a.cancel()), (fxGoing = null);
  if (key === fxGone.join()) return;
  const back = fxGone.some((c) => !want.includes(c));
  const out = want.filter((c) => !fxGone.includes(c) && fxBoxes[c] && fxBoxes[c].isConnected);
  if (!fxSig || back || !out.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return fxGoneSet(want, !!fxSig);
  const anims = out.map((c) => fxBoxes[c].animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: FX_EASE, fill: 'forwards' }));
  fxGoing = { key, anims, t: setTimeout(() => ((fxGoing = null), fxGoneSet(want, true), anims.forEach((a) => a.cancel())), 240) };
}
function fxGoneSet(want, animate) {
  const before = animate ? fxRects() : null;
  fxGone = want;
  if (!fxLayout()) return;
  fxPaint(true);
  if (before) fxFlip(before);
}

// ---------- auto-hide: containers fade while you're away from the window ----------

let fxTouched = Date.now();
let fxBackAt = 0; // when you came back while they're hidden (0: not back yet)
let fxBackTimer = 0;
const fxTouch = (e) => {
  fxTouched = Date.now();
  if (!fxHost.classList.contains('is-quiet')) return;
  // On a gutter, resizing what stayed, doesn't count as coming back: the wait starts after.
  if (fxSize || (e && e.target && e.target.closest && e.target.closest('.fx-gut'))) fxBackAt = 0;
  else if (!fxBackAt) {
    fxBackAt = Date.now();
    clearTimeout(fxBackTimer);
    fxBackTimer = setTimeout(() => fxSafe(fxQuiet), fxOpts().showAfter * 1e3 + 30);
  }
  fxQuiet();
};
// Only real movement counts: Chromium can send a "move" when the page redraws
// under a still pointer (Up next, Quality and the ring redraw every second).
let fxLastXY = '';
document.addEventListener('pointermove', (e) => {
  const xy = e.screenX + ',' + e.screenY;
  if (xy === fxLastXY) return;
  fxLastXY = xy;
  fxTouch(e);
}, { passive: true, capture: true });
for (const ev of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(ev, fxTouch, { passive: true, capture: true });
api.onHover((inside) => (inside ? fxTouch() : (fxBackAt = 0)));
// Away: the others fade (600ms), then fold out so Time and the kept ones take their room.
// Back: they unfold to their places at once and fade in while the rest glide back.
let fxFoldTimer = 0;
function fxQuiet() {
  const o = fxOpts();
  const running = !!(S && S.current && !isHold(S.current));
  const can = !setupMode && view === 'now' && fxMulti() && o.autoHide && running && !fxDrag && !fxMenu && !fxTMenu;
  const was = fxHost.classList.contains('is-quiet');
  // Hidden: they come back once you've been back for Back (and not mid-resize).
  // Shown: they hide after Away.
  const back = fxBackAt && Date.now() - fxBackAt >= o.showAfter * 1e3;
  const quiet = can && (was ? !!fxSize || !back : !fxSize && Date.now() - fxTouched > o.hideAfter * 1e3);
  if (quiet !== was) fxBackAt = 0;
  for (const [c, b] of Object.entries(fxBoxes)) b.classList.toggle('is-stay', c === 'time' || o.stay.includes(c));
  if (quiet && !was) {
    fxHost.classList.add('is-quiet');
    clearTimeout(fxFoldTimer);
    fxFoldTimer = setTimeout(() => fxHost.classList.contains('is-quiet') && fxFold(true), 650);
  } else if (!quiet && was) {
    clearTimeout(fxFoldTimer);
    fxHost.classList.remove('is-quiet');
    fxFold(false);
  } else if (quiet && fxFolded) fxFold(true); // the kept set changed while folded
}
function fxFold(on) {
  if (fxFolded === on && !on) return;
  const before = fxRects();
  fxFolded = on;
  if (!fxLayout()) return;
  if (!on) fxPaint(true);
  fxFlip(before);
}

// Insights: today's split, the day line, the break line.
let fxBreakPhase = null;
let fxBreakAt = 0;
let fxBreakSrc = null;
function fxPaintInsights() {
  const body = fxBox('insights').querySelector('.fx-body');
  const t = todayTotals();
  body.replaceChildren();
  const big = el('div', 'fx-big');
  big.append(el('span', 'v', dur(t.focused)), el('span', 'k', 'focused'));
  const stats = el('div', 'fx-stats');
  for (const [k, v] of [['Idle', t.idle], ['Hold', t.hold]]) {
    const s = el('div', 'su-stat');
    s.append(el('span', 'v', dur(v)), el('span', 'k', k));
    stats.append(s);
  }
  const bar = el('div', 'su-split');
  const total = t.focused + t.hold + t.idle || 1;
  for (const [cls, ms] of [['f', t.focused], ['h', t.hold], ['i', t.idle]]) {
    const seg = el('span', cls);
    seg.style.width = (ms / total) * 100 + '%';
    bar.append(seg);
  }
  body.append(big, stats, bar);
  // The day: Day structure hours and what's left of them, or since the first session.
  const day = typeof dayOn === 'function' ? dayOn(new Date()) : null;
  let line = '';
  if (day && !day.off) {
    const n = new Date();
    const end = dateAt(S.todayDate, toMin(day.end)).getTime();
    const range = `${hm(dateAt(S.todayDate, toMin(day.start)))} – ${hm(end)}`;
    line = end > n.getTime() ? `${range} · ${hLen((end - n.getTime()) / 60e3)} left` : range;
  } else if (t.first) line = 'Since ' + hm(t.first);
  if (line) body.append(el('div', 'fx-line', line));
  const br = fxBreakLine();
  if (br) body.append(br);
}

// The break timer's line (and its one jolt when it's time, or the break is over).
function fxBreakLine() {
  const b = S.breakTimer;
  if (b !== fxBreakSrc) (fxBreakSrc = b), (fxBreakAt = Date.now());
  if (!b || b.phase === 'off') return null;
  const since = Date.now() - fxBreakAt;
  const row = el('div', 'fx-line fx-break');
  const pill = (text, loud, fn) => {
    const p = el('button', 'pill' + (loud ? ' is-loud' : ''), text);
    p.addEventListener('click', fn);
    return p;
  };
  if (b.phase === 'idle') return null;
  if (b.phase === 'work') row.append(el('span', null, 'Break in ' + dur(Math.max(0, b.leftMs - since) + 59e3)));
  else if (b.phase === 'due') {
    row.classList.add('is-due');
    row.append(pill('Take a break', true, async () => ((S = await api.breakAct('take')), render())));
    const snooze = el('button', 'act', '+15m');
    snooze.addEventListener('click', async () => ((S = await api.breakAct('snooze')), render()));
    row.append(snooze);
  } else if (b.phase === 'break') {
    row.append(el('span', null, 'Break · ' + dur(Math.max(0, b.leftMs - since) + 59e3) + ' left'), fxBack(pill));
  } else if (b.phase === 'over') {
    row.classList.add('is-due');
    row.append(el('span', null, 'Break over'), fxBack(pill, true));
  }
  return row;
}

// Back from a break: resumes the held task while the Break hold runs; if
// something else was started meanwhile, it only ends the break.
function fxBack(pill, loud) {
  const onBreak = S.current && S.current.key === 'hold:Break';
  return pill('Back', loud, async () => {
    if (onBreak) return backEl.click();
    S = await api.breakAct('back');
    render();
  });
}

// Live bits once a second: auto-hide first, then the ring, Up next, Quality and
// the break countdown, each on its own so one failing can't stop the others.
const fxSafe = (fn) => {
  try {
    fn();
  } catch (e) {
    console.error(e);
  }
};
setInterval(() => {
  if (!S) return;
  fxSafe(fxQuiet);
  fxSafe(fxEmptyCheck);
  if (setupMode || view !== 'now') return;
  const t = fxTree();
  if (Flex.has(t, 'ring')) fxSafe(fxPaintRing);
  if (Flex.has(t, 'upnext')) fxSafe(fxPaintUpNext);
  if (Flex.has(t, 'quality')) fxSafe(() => fxPaintQuality());
  if (!Flex.has(t, 'insights')) return;
  fxSafe(() => {
    const body = fxBoxes.insights && fxBoxes.insights.querySelector('.fx-body');
    const old = body && body.querySelector('.fx-break');
    const fresh = fxBreakLine();
    if (old && fresh && old.textContent !== fresh.textContent) old.replaceWith(fresh);
  });
}, 1000);

// Quality: small reminders (walk, posture…) filling up with time on tasks, as
// bars or circles. Built when the set changes; the fill and time left update
// in place every second. Full = due: it lights up and the time jolts once.
// Click one to mark it done (any time), which starts it again.
let fxQDue = null; // ids due last paint
const fxQCustom = new Set(); // Custom picked in Quality settings, before minutes are typed
let fxQFocus = null; // a new reminder of your own: its name field takes focus
function fxQStatus() {
  const log = logData || { sessions: [], open: null };
  return Quality.status({ opts: fxOpts().quality, done: (S.settings.flex && S.settings.flex.qdone) || {}, sessions: log.sessions, open: log.open, now: Date.now() });
}
function fxPaintQuality(force) {
  const body = fxBox('quality').querySelector('.fx-body');
  const style = fxOpts().quality.style;
  const list = fxQStatus();
  const sig = style + '|' + list.map((x) => x.id + x.mins + x.name).join();
  if (force || body.dataset.sig !== sig) {
    body.dataset.sig = sig;
    const wrap = el('div', 'fx-q is-' + style);
    for (const x of list) {
      const b = el('button', 'fx-q__i');
      b.dataset.id = x.id;
      if (style === 'ring') {
        const r = el('div', 'fx-q__ring');
        r.innerHTML = '<svg viewBox="0 0 40 40"><circle class="tr" cx="20" cy="20" r="17"/><circle class="fi" cx="20" cy="20" r="17" pathLength="100"/><circle class="disc" cx="20" cy="20" r="18.25"/></svg><span class="m"><span class="v"></span><span class="o"></span></span>';
        b.append(el('span', 'n', x.name), r);
      } else {
        const top = el('div', 'fx-q__top');
        const end = el('span', 'fx-q__end');
        end.append(el('span', 'o'), el('span', 'v'));
        top.append(el('span', 'n', x.name), end);
        const bar = el('div', 'fx-q__bar');
        bar.append(el('i'));
        b.append(top, bar);
      }
      b.addEventListener('click', () => {
        const qdone = { ...((S.settings.flex && S.settings.flex.qdone) || {}), [x.id]: new Date().toISOString() };
        S.settings.flex = { ...(S.settings.flex || {}), qdone };
        fxPaintQuality();
        fxStore({ qdone });
      });
      wrap.append(b);
    }
    body.replaceChildren(wrap);
  }
  const due = [];
  for (const x of list) {
    const b = body.querySelector(`.fx-q__i[data-id="${x.id}"]`);
    if (!b) continue;
    if (x.due) due.push(x.id);
    b.classList.toggle('is-due', x.due);
    // Due: GO, and how long it's waited (+12m, in time on tasks).
    const over = x.due && x.overMs >= 60e3 ? '+' + dur(x.overMs) : '';
    b.title = `${x.tip}\nEvery ${lenLabel(x.mins)} on tasks · ${x.due ? 'due' + (over ? ' ' + over + ' ago' : ' now') + ' · press when done' : dur(x.leftMs + 59e3) + ' to go · press if done early'}`;
    b.querySelector('.v').textContent = x.due ? 'GO' : dur(x.leftMs + 59e3);
    b.querySelector('.o').textContent = over;
    const pct = (x.pct * 100).toFixed(2);
    if (style === 'ring') b.querySelector('.fi').style.strokeDasharray = `${pct} 100`;
    else b.querySelector('.fx-q__bar i').style.width = pct + '%';
  }
  if (fxQDue && due.some((id) => !fxQDue.includes(id))) jolt();
  fxQDue = due;
}
