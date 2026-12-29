const { app, BrowserWindow, ipcMain, screen, powerMonitor, shell, desktopCapturer, globalShortcut, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const Tracker = require('./tracker');
const Holds = require('./holds');
const google = require('./google');
const planning = require('./plan');
const Saved = require('./saved');
const TaskTypes = require('./types');
const Breaks = require('./breaks');
const Flex = require('./flex');
const Quality = require('./quality');
const Sounds = require('./sounds');
const Backlog = require('./backlog');
const Claude = require('./claude');
const http = require('http');
const crypto = require('crypto');


const SYNC_MS = 60e3;
const HEARTBEAT_MS = 30e3;
const PANEL_MIN = { width: 440, height: 480 };
const SETUP_MIN = { width: 980, height: 660 }; // the week planner needs room
const FLEX_MIN = { width: 640, height: 480 }; // Flex with more than the time on

let win = null;
let state;
let tracker;
let client = null;
let today = { open: [], done: [], syncedAt: null, error: null };
let restoreBounds = null;
let flexOn = false; // the main window shows Flex with containers (its size is kept apart)
let updater = null;
let update = { status: 'idle', version: null }; // idle | checking | current | downloading | ready | error | dev
let check = null; // null | 'still' | 'eod': the blur is up and waiting for you
let overlays = [];

const isHold = (t) => !!(t && t.key.startsWith('hold:'));
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isScheduled = (t) => !!(t.due && t.due <= localDate()); // today or overdue
const todayDue = () => localDate() + 'T00:00:00.000Z';
const nowIso = () => new Date().toISOString();
const DEFAULT_HOLDS = ['Meeting', 'Call', 'Break'];

// ---------- state shared with the page ----------

function makeClient() {
  const refreshToken = store.getRefreshToken(state);
  const { clientId, clientSecret } = state.settings;
  client = refreshToken && clientId ? new google.Client({ clientId, clientSecret, refreshToken }) : null;
}

// A task's day, as the lists show it: the day set in View, else its planned day, else its date.
function taskDay(t) {
  const it = ((state.backlog && state.backlog.items) || {})[t.id] || {};
  const plan = (state.taskMeta['g:' + t.id] || {}).plan;
  return it.day || (plan ? localDate(new Date(plan.start)) : t.due ? String(t.due).slice(0, 10) : null);
}

// Flex's Tasks box: with Backlog on, whichever lists it shows are in backlog mode.
function boxBacklog() {
  const f = state.settings.flex || {};
  const lists = shownLists();
  if (!lists.length || !JSON.stringify(f.tree || {}).includes('"tasks"')) return;
  const was = state.backlog;
  const on = !!((f.opts || {}).tasks || {}).backlog;
  const ids = nowLists().ids;
  if (on ? ids.every((id) => id in ((was && was.box) || {})) : !(was && was.box)) return;
  let b = Backlog.boxLanes(Backlog.fromLists(was, lists, today.open), on, ids);
  if (b.on && today.syncedAt) b = Backlog.reconcile(b, today.open, new Date(), { prune: false });
  state.backlog = b;
  store.save(state);
}

function snapshot() {
  boxBacklog();
  const cur = state.current;
  const held = state.held;
  // Now's next task: the next one on today's map; then today's without a time, in the list's order.
  const nl = nowLists();
  const nowList = nl.ids[0] || null;
  const inNow = (t) => nl.ids.includes(t.list || state.google.listId);
  const startOf = (t) => {
    const p = (state.taskMeta['g:' + t.id] || {}).plan;
    return p && localDate(new Date(p.start)) === localDate() ? Date.parse(p.start) : null;
  };
  const next = planning.nextUp(today.open.filter((t) => (!cur || t.id !== cur.googleId) && (!held || t.id !== held.googleId)), localDate(), taskDay, startOf, inNow);
  const names = Object.fromEntries(shownLists().map((l) => [l.id, l.name]));
  return {
    nowList: nowList ? { id: nowList, name: nl.ids.map((id) => names[id] || '').filter(Boolean).join(' · ') } : null,
    nowFrom: nl.from, // 'tasks': the Tasks box's lists lead; 'time': the Time box's own list (and schedule)
    shownLists: shownLists(),
    settings: state.settings,
    connected: !!client,
    current: cur, // the started task, or null when idle
    next, // first unfinished task that isn't running: waits for Start
    open: state.open,
    tracked: cur ? tracker.trackedSince(cur) : 0,
    today,
    todayDate: localDate(),
    goals: goalsFor([cur, held, ...today.open.map((t) => ({ key: 'g:' + t.id }))]),
    plans: plansFor([...today.open, ...today.done]),
    notes: state.notes || '',
    notesTokenSet: !!state.notesToken,
    archived: Object.values(state.archived || {}).sort((a, b) => b.at.localeCompare(a.at)),
    archiveFrom: state.archiveFrom || 0,
    googleLists: (state.google.lists || []).filter((l) => l.id !== state.google.archiveId).map((l) => ({ id: l.id, title: l.title })),
    mainListId: state.google.listId || null,
    addListId: state.google.listId ? addList() : null, // where a new task goes right now
    backlog: backlogSnap(),
    claude: { on: !!(state.claude && state.claude.on), port: claudePort, error: claudeError, desktop: claudeDesktopOn, last: state.claude && state.claude.last, autoTrack: !(state.claude && state.claude.autoTrack === false) },
    relay: { on: !!(state.relay && state.relay.url), error: relayError, seen: relaySeen, last: state.relay && state.relay.last, waiting: (state.claudeMsgs || []).length },
    launches: launchLog,
    notesArchive: state.notesArchive || [],
    shortcutTaken,
    itemMins: Object.fromEntries(Object.entries(state.taskMeta).filter(([k, m]) => k.startsWith('i:') && m.mins).map(([k, m]) => [k.slice(2), m.mins])),
    breaks: state.breaks,
    saved: state.saved,
    newIds: Object.fromEntries(realIds), // ids Google has replaced: what's picked follows its tasks
    taskTypes: TaskTypes.normalize(state.taskTypes),
    typeStats: typeStats(),
    claudeKeySet: !!state.claudeKey,
    breakTimer: breakNow(),
    categories: recentCategories(),
    holdNames: recentHolds(),
    held,
    check,
    reminder,
    app: { version: app.getVersion(), update },
  };
}

// Setup: planned start + length and group (category) for each open task.
function plansFor(open) {
  const out = {};
  for (const t of open) {
    const m = state.taskMeta['g:' + t.id];
    if (m && (m.plan || m.repeat || m.mins || m.pinned || m.type || m.dup || m.saved))
      out['g:' + t.id] = { plan: m.plan || null, repeat: m.repeat || null, mins: m.mins || null, pinned: !!m.pinned, added: m.added || 0, base: m.base || null, type: m.type || null, typeBy: m.typeBy || null, dup: m.dup || null, saved: m.saved || null };
  }
  return out;
}

function goalsFor(tasks) {
  const out = {};
  for (const t of tasks) if (t && state.taskMeta[t.key] && state.taskMeta[t.key].goal) out[t.key] = state.taskMeta[t.key].goal;
  return out;
}

function recentHolds() {
  const used = [...state.holdNames].sort((a, b) => b.lastUsed.localeCompare(a.lastUsed)).map((h) => h.name);
  return [...used, ...DEFAULT_HOLDS.filter((d) => !used.some((u) => u.toLowerCase() === d.toLowerCase()))];
}

function recentCategories() {
  return [...state.categories].sort((a, b) => b.lastUsed.localeCompare(a.lastUsed)).map((c) => c.name);
}

// Usable saved bounds: still on a connected screen.
function savedBounds() {
  const w = state.window;
  if (!w) return null;
  const visible = screen.getAllDisplays().some(({ workArea: a }) =>
    w.x < a.x + a.width && w.x + w.width > a.x && w.y < a.y + a.height && w.y + w.height > a.y
  );
  return visible ? w : null;
}

let batching = false; // several changes at once: they show together, at the end
function push() {
  if (batching) return;
  // The blur only makes sense while a real task runs.
  if (check && (!state.current || isHold(state.current))) closeCheck();
  const snap = snapshot();
  if (win && !win.isDestroyed()) win.webContents.send('state', snap);
  if (setupWin && !setupWin.isDestroyed()) setupWin.webContents.send('state', snap);
}

// ---------- "Still on this?" and end of day: blur every screen ----------
// Each monitor gets a window that blurs (Windows 11 acrylic) or dims what's
// behind it. One Focus sits above them, sharp, until you answer.

// Works on any Windows version: snapshot each monitor, show the snapshot
// blurred in a borderless window that exactly covers that monitor (whatever
// its size, position or orientation), then raise One Focus above them all.
async function openCheck(kind) {
  if (check) return;
  check = kind;
  if (reminder) answerReminder('dismiss');
  const displays = screen.getAllDisplays();
  let shots = [];
  try {
    const maxW = Math.max(...displays.map((d) => d.size.width));
    const maxH = Math.max(...displays.map((d) => d.size.height));
    shots = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: maxW, height: maxH } });
  } catch {
    shots = []; // no snapshot: falls back to a dark tint
  }
  if (check !== kind) return; // answered while we were capturing
  const shown = displays.map((d, i) => {
    const shot = shots.find((x) => x.display_id === String(d.id)) || (shots.length === displays.length ? shots[i] : null);
    const o = new BrowserWindow({
      x: d.bounds.x,
      y: d.bounds.y,
      width: d.bounds.width,
      height: d.bounds.height,
      frame: false,
      show: false,
      backgroundColor: '#0B0B0C',
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      thickFrame: false,
      roundedCorners: false,
      enableLargerThanScreen: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    // Set bounds again after creation: Windows can shrink a new window to the
    // work area or rescale it on mixed-DPI setups.
    o.setBounds(d.bounds);
    o.setAlwaysOnTop(true, 'screen-saver');
    overlays.push(o);
    return new Promise((resolve) => {
      o.webContents.once('did-finish-load', async () => {
        if (shot && !shot.thumbnail.isEmpty()) {
          const url = 'data:image/jpeg;base64,' + shot.thumbnail.toJPEG(75).toString('base64');
          await o.webContents.executeJavaScript(`window.setShot(${JSON.stringify(url)})`).catch(() => {});
        }
        if (!o.isDestroyed()) {
          o.setBounds(d.bounds);
          o.showInactive();
        }
        resolve();
      });
      o.loadFile(path.join(__dirname, 'overlay.html'));
    });
  });
  await Promise.all(shown);
  if (check !== kind) return;
  win.setAlwaysOnTop(true, 'screen-saver', 1);
  win.show();
  win.moveTop();
  win.focus();
  push();
}

function closeCheck() {
  if (!check) return;
  check = null;
  for (const o of overlays) if (!o.isDestroyed()) o.destroy();
  overlays = [];
  win.setAlwaysOnTop(!!state.settings.alwaysOnTop);
}

// With a day structure: is it before today's start (or a day off)?
// No idle before the workday starts (or on a day off) — unless you've already
// started something today: then you're working, and idle counts from there.
function beforeWorkday(d = new Date()) {
  const ds = state.settings.dayStructure;
  if (!ds) return false;
  if (state.current) state.workedOn = localDate(d);
  if (state.workedOn === localDate(d)) return false;
  const day = planning.structureOn(ds, d);
  if (day.off) return true;
  const [h, m] = day.start.split(':').map(Number);
  return d.getHours() * 60 + d.getMinutes() < h * 60 + m;
}

function checkDue() {
  const cur = state.current;
  if (check || !cur || isHold(cur) || tracker.away || tracker.pauses.size) return;
  const eod = feat('endOfDay') && state.settings.endOfDay;
  if (eod) {
    const [h, m] = eod.split(':').map(Number);
    const at = new Date();
    at.setHours(h, m, 0, 0);
    const day = new Date().toDateString();
    if (Date.now() >= at.getTime() && state.eodDate !== day) {
      state.eodDate = day;
      store.save(state);
      return openCheck('eod');
    }
  }
  const n = state.settings.checkMinutes;
  const from = Math.max(Date.parse(cur.since), Date.parse(state.checkFrom || 0) || 0);
  if (n && feat('check') && Date.now() - from >= n * 60e3) openCheck('still');
}

// ---------- Google sync ----------

const startOfDay = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};
// Google stores a task's date as midnight UTC of that day: keep "YYYY-MM-DD".
const pick = (t) => ({ id: t.id, title: t.title.trim(), notes: t.notes || '', completed: t.completed || null, due: t.due ? t.due.slice(0, 10) : null, updated: t.updated || null, list: t.list || null });
// Main list first, then each extra list in order; inside a list, Google's order.
const byPosition = (a, b) => (a._li || 0) - (b._li || 0) || (a.position < b.position ? -1 : a.position > b.position ? 1 : 0);

// Finished here: the moment it was, for the order in Done. Google stamps each
// one when it hears of it, so several at once would swap places as it catches up.
const doneAt = new Map(); // id -> ISO
const doneTime = (t) => {
  const at = doneAt.get(t.id);
  return at && Math.abs(Date.parse(t.completed) - Date.parse(at)) < 10 * 60e3 ? at : t.completed;
};
const lastDone = (a, b) => doneTime(b).localeCompare(doneTime(a));

let syncing = null;
function sync() {
  if (!syncing) syncing = doSync().finally(() => (syncing = null));
  return syncing;
}
// Edits are instant in the app; Google Tasks catches up in the background,
// one call after another, then one quiet resync. Until Google confirms,
// syncs keep showing the local version (deleted stays gone, renamed stays renamed).
// Deleted here: id -> until when syncs keep hiding it (Infinity until Google
// confirms, then a minute more, so a sync that read the list before the
// delete, or Google still listing it for a moment, can't bring it back).
const pendingGone = new Map();
const isGone = (id) => {
  const until = pendingGone.get(id);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  pendingGone.delete(id);
  return false;
};
// Sorted here, Google still catching up: list id -> ids in their new order.
const pendingOrder = new Map();
// When Google had the whole order. Like holds.js: let go once a sync begun after
// that shows the same order, or 10 seconds on.
const orderSentAt = new Map();
const orderN = new Map(); // list id -> changes to its order so far
// Returns what to run once Google has it (only the latest order counts).
const holdOrder = (listId, ids) => {
  const n = (orderN.get(listId) || 0) + 1;
  orderN.set(listId, n);
  pendingOrder.set(listId, ids);
  orderSentAt.delete(listId);
  return () => orderN.get(listId) === n && orderSentAt.set(listId, Date.now());
};
let googleOrder = []; // every task's id, done ones too, in order at the last sync
// Just moved to another list, or just added: kept where it is until Google's lists show it there.
const heldTasks = new Map(); // see Plan.holdMoved
// Every other change (done, name, notes, date; subtasks too): see holds.js.
const holds = new Holds();
let gQueue = Promise.resolve();
let resyncTimer = null;
// The one way to write to Google. `done` runs once it has the change, `failed` if it refused.
function toGoogle(fn, done, failed = done) {
  if (!client || !state.google.listId) return;
  const listId = state.google.listId;
  gQueue = gQueue
    .then(() => fn(client, listId))
    .then(
      () => done && done(),
      (e) => ((today = { ...today, error: `Couldn’t update Google Tasks. ${e.message}` }), failed && failed())
    )
    .catch(() => {})
    .then(() => {
      clearTimeout(resyncTimer);
      resyncTimer = setTimeout(() => resync(), 800);
    });
}
// New tasks appear at once under a temporary id; Google creates the real one
// in the queue, then everything that pointed at the temporary id moves over
// (lists, plan, the running task and its time, backlog). Calls queued before
// that look the real id up when they run.
const pendingAdd = new Map(); // tmp id -> task
const pendingItemOrder = new Map(); // task id -> { ids, at }: its subtasks' order; at: when Google had it
const pendingItems = new Map(); // tmp id -> { parent, id, title, at }: subtasks added here, until a sync lists them
const realIds = new Map(); // tmp id -> Google id
const rid = (id) => realIds.get(id) || id;
let tmpN = 0;
function addLocally(fields, { top = false, after = null } = {}) {
  const id = 'tmp-' + Date.now().toString(36) + '-' + tmpN++;
  const due = fields.due ? String(fields.due).slice(0, 10) : null;
  const list = fields.list || addList();
  // Google's "previous" must be a task in the same list: the one asked for, else the last one there.
  const inList = today.open.filter((x) => (x.list || state.google.listId) === list);
  const prev = top ? null : (after && inList.find((x) => x.id === after)) || inList.pop();
  const t = { id, title: fields.title, notes: fields.notes || '', completed: null, due, items: [], list };
  pendingAdd.set(id, t);
  // After the one asked for, else last in its own list (where Google will have it).
  const at = after || prev ? today.open.findIndex((x) => x.id === (after || prev.id)) : -1;
  const open = top ? [t, ...today.open] : at >= 0 ? [...today.open.slice(0, at + 1), t, ...today.open.slice(at + 1)] : [...today.open, t];
  today = { ...today, open };
  const placed = holdOrder(list, open.filter((x) => (x.list || state.google.listId) === list).map((x) => x.id));
  if (state.backlog && state.backlog.on) state.backlog = Backlog.ensure(state.backlog, t);
  toGoogle(async (c, l) => {
    try {
      const body = { title: fields.title, notes: fields.notes || undefined, due: due ? due + 'T00:00:00.000Z' : undefined };
      const after = prev && !String(rid(prev.id)).startsWith('tmp-') ? rid(prev.id) : undefined;
      // A bad "previous" (moved, deleted) shouldn't lose the task: add it without one.
      const made = await c.insert(list, body, after).catch((e) => (after && !e.auth ? c.insert(list, body) : Promise.reject(e)));
      swapId(id, made.id);
      if (!heldTasks.has(made.id)) heldTasks.set(made.id, { list: listFor(made.id), at: Date.now(), pos: '~' });
    } catch (e) {
      // Google refused: take it back out (the error shows) rather than keep a task only here.
      pendingAdd.delete(id);
      today = { ...today, open: today.open.filter((x) => x.id !== id) };
      if (state.current && state.current.googleId === id) tracker.setCurrent(null);
      push();
      throw e;
    }
  }, placed);
  return t;
}
function swapId(tmp, real) {
  realIds.delete(real); // moved back to an id it had before
  realIds.set(tmp, real);
  pendingAdd.delete(tmp);
  const ok = 'g:' + tmp;
  const nk = 'g:' + real;
  const sw = (list) => {
    const has = (list || []).some((t) => t.id === real); // a sync already brought the real one
    return (list || []).flatMap((t) => (t.id !== tmp ? [t] : has ? [] : [{ ...t, id: real }]));
  };
  today = { ...today, open: sw(today.open), done: sw(today.done), recent: sw(today.recent) };
  if (state.taskMeta[ok]) {
    state.taskMeta[nk] = { ...state.taskMeta[ok], ...(state.taskMeta[nk] || {}) };
    delete state.taskMeta[ok];
  }
  const fix = (o) => (o && o.key === ok ? Object.assign(o, { key: nk, googleId: real }) : o);
  fix(state.current);
  fix(state.open);
  fix(state.held);
  for (const x of state.sessions || []) fix(x);
  for (const x of state.completions || []) fix(x);
  if (state.backlog && state.backlog.items && state.backlog.items[tmp]) {
    state.backlog.items[real] = state.backlog.items[tmp];
    delete state.backlog.items[tmp];
  }
  holds.rename(tmp, real);
  if (heldTasks.has(tmp)) heldTasks.set(real, heldTasks.get(tmp)), heldTasks.delete(tmp);
  if (pendingGone.has(tmp)) pendingGone.set(real, pendingGone.get(tmp));
  for (const [l, ids] of pendingOrder) pendingOrder.set(l, ids.map((x) => (x === tmp ? real : x)));
  store.save(state);
  push();
}

// The lists shown, main first: [{ id, name }] (each is one backlog group).
function shownLists() {
  const id = state.google.listId;
  if (!id) return [];
  const names = Object.fromEntries((state.google.lists || []).map((l) => [l.id, l.title]));
  const extra = (state.settings.extraLists || []).filter((x) => x && x !== id);
  return [{ id, name: names[id] || state.settings.listName || 'Tasks' }, ...extra.map((x) => ({ id: x, name: names[x] || 'List' }))];
}
// The Time box's list right now (picked, or by its schedule).
const timeList = () => {
  const lists = shownLists().map((l) => l.id);
  return lists.length ? planning.activeList(((state.settings.flex || {}).opts || {}).time, lists[0], lists) : null;
};
// The list(s) Now takes its next task from: the ones picked in the Tasks box
// when it's on screen and not on Follow Now; otherwise the Time box's own list.
function nowLists() {
  const all = shownLists().map((l) => l.id);
  const f = state.settings.flex || {};
  const v = ((f.opts || {}).tasks || {}).lists;
  const onScreen = JSON.stringify(f.tree || {}).includes('"tasks"');
  if (onScreen && all.length > 1 && v && v !== 'now') {
    const ids = v === 'all' ? all : all.filter((id) => Array.isArray(v) && v.includes(id));
    if (ids.length) return { ids, from: 'tasks' };
  }
  const t = timeList();
  return { ids: t ? [t] : [], from: 'time' };
}
// Where a new task goes when nothing names its list (Settings → Lists → New tasks).
function addList() {
  const ids = shownLists().map((l) => l.id);
  return planning.addList(state.settings.addTo, ids, timeList()) || state.google.listId;
}
const isShownList = (id) => typeof id === 'string' && shownLists().some((l) => l.id === id);

// Move a task to another shown list: here at once, Google in the queue.
function moveToList(rawId, dest) {
  const id = rid(rawId);
  const from = listFor(id);
  if (!isShownList(dest) || from === dest) return;
  const upd = (list) => (list || []).map((t) => (t.id === id ? { ...t, list: dest } : t));
  today = { ...today, open: upd(today.open) };
  const p = pendingAdd.get(rawId);
  if (p) p.list = dest;
  state.backlog = Backlog.fromLists(state.backlog, shownLists(), today.open);
  const h = { list: dest, at: Infinity };
  heldTasks.set(id, h);
  toGoogle(async (c) => {
    const r = rid(id);
    try {
      const moved = await c.moveToList(from, r, dest);
      if (moved && moved.id && moved.id !== r) swapId(r, moved.id);
      h.at = Date.now();
    } catch (e) {
      // Google refused: the next sync shows it where it really is.
      for (const [k, x] of heldTasks) if (x === h) heldTasks.delete(k);
      throw e;
    }
  });
}

// Planner → Tasks: a task dropped at a spot in a list (its own or another):
// after `previous`, or first. Here at once; Google in the queue. Until Google
// has it, syncs keep this list and order.
function placeTask(rawId, dest, rawPrev) {
  const id = rid(rawId);
  if (!isShownList(dest) || !today.open.some((t) => t.id === id)) return;
  moveToList(id, dest);
  const ids = today.open.filter((t) => t.id !== id && listFor(t.id) === dest).map((t) => t.id);
  const prev = rawPrev && ids.includes(rid(rawPrev)) ? rid(rawPrev) : null;
  ids.splice(prev ? ids.indexOf(prev) + 1 : 0, 0, id);
  // List by list, as a sync has them.
  const at = new Map(shownLists().map((l, i) => [l.id, i]));
  const open = today.open.slice().sort((a, b) => (at.get(listFor(a.id)) ?? 99) - (at.get(listFor(b.id)) ?? 99));
  today = { ...today, open: inOrder(open, dest, ids) };
  const placed = holdOrder(dest, ids);
  // The ids as they are when it runs: Google may have given the task a new one.
  const now = (x) => rid(rid(x));
  toGoogle(
    (c) => c.move(dest, now(id), prev ? now(prev) : undefined),
    placed
  );
  store.save(state);
}
ipcMain.handle('task:place', (_e, id, list, previous) => {
  if (client && typeof id === 'string') placeTask(id, list, typeof previous === 'string' ? previous : null);
  push();
  return snapshot();
});

// A repeating task goes to its next date, at its pattern's time and length.
function moveRepeat(id, next) {
  const m = state.taskMeta['g:' + id];
  if (m.plan) {
    const old = new Date(m.plan.start);
    const [hh, mm] = m.base && m.base.at ? m.base.at.split(':').map(Number) : [old.getHours(), old.getMinutes()];
    const [y, mo, d] = next.split('-').map(Number);
    const start = new Date(y, mo - 1, d, hh, mm);
    m.plan = { start: start.toISOString(), mins: (m.base && m.base.mins) || m.plan.mins };
    m.goal = new Date(start.getTime() + m.plan.mins * 60e3).toISOString();
  }
  if (m.base) m.base.day = next;
  setDue(id, next);
  if (m.plan) settleDay(next, null, false, { quiet: true });
}
// Delete → This one: only this time goes; the task moves to its next date as
// the pattern has it (name, time, length), its subtasks unticked.
function skipRepeat(id) {
  const t = today.open.find((x) => x.id === id);
  const m = state.taskMeta['g:' + id];
  if (!t || !m || !m.repeat) return false;
  const day = m.plan ? localDate(new Date(m.plan.start)) : t.due;
  const next = planning.skipOne(m.base && m.base.day, day, m.repeat, localDate());
  if (!next) return false;
  if (state.current && state.current.googleId === id) tracker.setCurrent(null);
  if (state.held && state.held.googleId === id) state.held = null;
  if (lateStart && lateStart.id === id) lateStart = null;
  const b = m.base || {};
  if (b.mins) m.mins = b.mins;
  if (!m.plan) delete m.goal;
  if (b.title && b.title !== t.title) editTask(id, { title: b.title });
  for (const it of t.items || []) if (it.done) setItemDone(id, it.id, false);
  moveRepeat(id, next);
  return true;
}

// Overdue tasks nobody dealt with are archived (Settings → Planner), never
// deleted: they move to an "Archive" list in Google, kept off every list here,
// and come back from Planner → Tasks. A repeating one skips to its next date.
const archiveFailed = new Map(); // task id -> when Google last refused, so it isn't tried on every sync
function archiveTask(rawId) {
  const id = rid(rawId);
  const t = today.open.find((x) => x.id === id);
  const busy = (x) => !!(x && x.googleId === id);
  if (!t || busy(state.current) || busy(state.held)) return false;
  const m = state.taskMeta['g:' + id] || {};
  if (m.repeat && t.due && t.due < localDate()) {
    const from = (m.base && m.base.day) || t.due;
    const next = from < localDate() ? planning.skipTo(from, m.repeat, localDate()) : planning.nextAfter(from, m.repeat, from);
    if (!next) return false;
    moveRepeat(id, next);
    return true;
  }
  const from = listFor(id);
  delete m.plan;
  delete m.goal;
  state.archived = state.archived || {};
  state.archived[id] = { id, title: t.title, list: from, due: t.due || null, at: nowIso() };
  pendingGone.set(id, Infinity);
  today = { ...today, open: today.open.filter((x) => x.id !== id) };
  if (state.backlog && state.backlog.on) state.backlog = Backlog.drop(state.backlog, id);
  toGoogle(async (c) => {
    const r = rid(id);
    try {
      let dest = await c.ensureList('Archive', state.google.archiveId);
      if (isShownList(dest)) dest = (await c.createList('Archive')).id; // one of your own by that name
      if (!dest) throw new Error('No Archive list.');
      state.google.archiveId = dest;
      const moved = await c.moveToList(from, r, dest);
      const now = (moved && moved.id) || r;
      if (now !== r) {
        realIds.set(r, now);
        if (state.taskMeta['g:' + r]) state.taskMeta['g:' + now] = state.taskMeta['g:' + r], delete state.taskMeta['g:' + r];
      }
      const kept = state.archived[id];
      if (kept && now !== id) delete state.archived[id], (state.archived[now] = { ...kept, id: now });
      if (pendingGone.has(id)) pendingGone.set(id, Date.now() + 60e3);
    } catch (e) {
      // Google refused: it comes back to its list with the next sync.
      delete state.archived[id];
      pendingGone.delete(id);
      archiveFailed.set(id, Date.now());
      throw e;
    } finally {
      store.save(state);
    }
  });
  return true;
}
// Back to its list (or the main one), dated today so it isn't overdue at once.
function restoreTask(rawId) {
  const id = (state.archived || {})[rawId] ? rawId : rid(rawId);
  const a = (state.archived || {})[id];
  if (!a) return;
  const dest = isShownList(a.list) ? a.list : state.google.listId;
  const due = localDate();
  const t = { id, title: a.title, due, list: dest, items: [] };
  delete state.archived[id];
  pendingGone.delete(id);
  pendingAdd.set(id, t); // shown until Google has it back in the list
  today = { ...today, open: [...today.open.filter((x) => x.id !== id), t] };
  if (state.backlog && state.backlog.on) state.backlog = Backlog.ensure(state.backlog, t);
  toGoogle(async (c) => {
    const r = rid(id);
    let now = r;
    try {
      const moved = await c.moveToList(state.google.archiveId, r, dest);
      now = (moved && moved.id) || r;
    } catch (e) {
      pendingAdd.delete(id);
      today = { ...today, open: today.open.filter((x) => x.id !== id) };
      // Deleted in Google meanwhile: nothing to bring back.
      if (!/not found|404/i.test(e.message)) state.archived[r] = { ...a, id: r };
      store.save(state);
      throw e;
    }
    pendingGone.delete(now);
    if (now !== id) swapId(id, now);
    pendingAdd.delete(id);
    heldTasks.set(now, { list: dest, at: Date.now() });
    await c.patch(dest, now, { due: due + 'T00:00:00.000Z' });
  });
}
function archiveOverdue() {
  const hours = state.settings.archiveAfter;
  if (!hours) return;
  let n = 0;
  for (const t of today.open.slice()) {
    const at = planning.archiveAt(t.due, hours, state.archiveFrom, localDate());
    if (at === null || at > Date.now() || Date.now() - (archiveFailed.get(t.id) || 0) < 86400e3) continue;
    if (archiveTask(t.id)) n++;
  }
  if (n) store.save(state);
}
ipcMain.handle('task:archive', (_e, ids) => {
  if (client) for (const id of Array.isArray(ids) ? ids.slice(0, 500) : []) if (typeof id === 'string') archiveTask(id);
  store.save(state);
  push();
  return snapshot();
});
ipcMain.handle('task:restore', (_e, id) => {
  if (client && typeof id === 'string') restoreTask(id);
  store.save(state);
  push();
  return snapshot();
});

// Which Google list a task lives in (tasks from extra lists carry `list`).
function listFor(id) {
  const r = rid(id);
  const t = [...(today.open || []), ...(today.done || []), ...(today.recent || [])].find((x) => x.id === r || x.id === id) || pendingAdd.get(id);
  return (t && t.list) || state.google.listId;
}

// Put one list's tasks (within today.open) in the order of `ids`; the
// others keep their places.
function inOrder(open, listId, ids) {
  const of = (t) => (t.list || state.google.listId) === listId;
  const at = new Map(ids.map((x, i) => [rid(x), i]));
  const mine = open.filter(of).sort((a, b) => (at.has(a.id) ? at.get(a.id) : 1e9) - (at.has(b.id) ? at.get(b.id) : 1e9));
  let k = 0;
  return open.map((t) => (of(t) ? mine[k++] : t));
}

// View's sort: by date (View's day, else the task's date), earliest first;
// undated after. Shown at once; Google gets the fewest moves in the background.
// Backlog queues follow the same order. Nothing stops reordering afterwards.
function sortList(listId) {
  if (!listId) return;
  const items = (state.backlog && state.backlog.items) || {};
  const dayOf = (t) => (items[t.id] && items[t.id].day) || (t.due ? String(t.due).slice(0, 10) : null);
  const mine = today.open.filter((t) => (t.list || state.google.listId) === listId);
  const sorted = planning.sortByDate(mine, state.taskMeta, dayOf).map((t) => t.id);
  const ranks = sorted.filter((x) => items[x] && items[x].lane === 'queued').map((x) => items[x].rank || 0);
  const queued = sorted.filter((x) => items[x] && items[x].lane === 'queued');
  ranks.sort((a, b) => a - b);
  queued.forEach((x, i) => (items[x] = { ...items[x], rank: ranks[i] }));
  const moves = planning.movesFor(mine.map((t) => t.id), sorted);
  if (!moves.length) return;
  today = { ...today, open: inOrder(today.open, listId, sorted) };
  const placed = holdOrder(listId, sorted);
  moves.forEach(({ id, previous }, i) =>
    toGoogle(
      (c) => c.move(listId, rid(id), previous ? rid(previous) : undefined),
      i === moves.length - 1 ? placed : null
    )
  );
}
// Midnight: yesterday's leaves Now, Flex and the lists at once, not at the next sync.
let shownDay = null;
function newDay() {
  const d = localDate();
  if (d === shownDay) return;
  const first = shownDay === null;
  shownDay = d;
  if (first) return;
  const sod = startOfDay();
  today = { ...today, done: today.done.filter((t) => t.completed && new Date(t.completed) >= sod) };
  push();
  sync();
}
// Once a day, after midnight (or the first sync of the day), every list is sorted.
function sortDaily() {
  if (!client || !today.syncedAt || state.sortedDay === localDate()) return;
  const first = !state.sortedDay;
  state.sortedDay = localDate();
  if (!first) for (const l of shownLists()) sortList(l.id);
  store.save(state);
}

// View's work day is the task's date: one date for Today, Planner and View.
// No day clears it; a planned time on another day comes off the calendar.
function setDue(id, day) {
  followDue(id);
  const m = state.taskMeta['g:' + rid(id)];
  if (m && m.plan && (!day || localDate(new Date(m.plan.start)) !== day)) delete m.plan, delete m.goal;
  editTask(id, { due: day });
}

// The date changed outside View (Planner, Today, Later): View's work day follows it.
function followDue(id) {
  const it = state.backlog && state.backlog.items && state.backlog.items[rid(id)];
  if (it && it.day) {
    const { day, ...rest } = it;
    state.backlog.items[rid(id)] = rest;
  }
}

// Change a task's name, notes or date: here at once, held until Google has it.
function editTask(id, fields) {
  const upd = (list) => (list || []).map((t) => (t.id === id ? { ...t, ...fields } : t));
  today = { ...today, open: upd(today.open), done: upd(today.done), recent: upd(today.recent) };
  const h = holds.set(id, fields);
  const lst = listFor(id);
  const body = fields.due ? { ...fields, due: fields.due + 'T00:00:00.000Z' } : fields;
  toGoogle((c) => ('due' in fields && !fields.due ? c.clearDue(lst, rid(id)) : c.patch(lst, rid(id), body)), h.sent, h.failed);
}

// Wait for any sync in flight, then run a fresh one (used after edits).
async function resync() {
  if (syncing) await syncing;
  return sync();
}

async function doSync() {
  if (!client) return push();
  try {
    const listId = await client.ensureList(state.settings.listName, state.google.listId);
    if (listId !== state.google.listId) {
      state.google.listId = listId;
      store.save(state);
    }
    const fetchedAt = Date.now(); // tasks added after this aren't in this list yet
    // Extra lists (Settings → Google Tasks): each task keeps its list; lists stay
    // in their own order (main list first), tasks in each list's own order.
    const extra = (state.settings.extraLists || []).filter((x) => x && x !== listId);
    const lists = [listId, ...extra];
    const raw = [];
    for (let li = 0; li < lists.length; li++) {
      let items = [];
      try {
        items = await client.listTasks(lists[li]);
      } catch (e) {
        if (li === 0 || e.auth) throw e; // a removed extra list just drops out
      }
      for (const t of items) raw.push({ ...t, list: lists[li], _li: li });
    }
    // Names of every list on the account, for Settings (cheap, once in a while).
    if (!state.google.lists || Date.now() - (state.google.listsAt || 0) > 10 * 60e3) {
      try {
        state.google.lists = await client.lists();
        state.google.listsAt = Date.now();
      } catch {}
    }
    // Changed here, and Google (or this read of it) isn't there yet: as it is here.
    // An id Google has since replaced (moved meanwhile) is an old copy.
    let all = raw
      .filter((t) => !t.parent && (t.title || '').trim() && !isGone(t.id) && !realIds.has(t.id))
      .map((t) => holds.apply(t, fetchedAt));
    // Subtasks are a task's "items" (a checklist), in list order.
    const itemsOf = {};
    for (const c of raw.filter((x) => x.parent && (x.title || '').trim() && !isGone(x.id)).sort(byPosition).map((x) => holds.apply(x, fetchedAt)))
      (itemsOf[c.parent] = itemsOf[c.parent] || []).push({ id: c.id, title: c.title.trim(), done: c.status === 'completed' });
    for (const [tmp, p] of pendingItems) {
      const own = (itemsOf[rid(p.parent)] = itemsOf[rid(p.parent)] || []);
      const listed = own.some((x) => x.id === p.id);
      if (isGone(p.id) || isGone(tmp) || (p.at < fetchedAt && (listed || p.at + 10e3 < fetchedAt))) pendingItems.delete(tmp);
      else if (!listed) {
        const x = holds.apply({ id: p.id, title: p.title, status: 'needsAction' }, fetchedAt);
        own.push({ id: x.id, title: x.title, done: x.status === 'completed' });
      }
    }
    const seen = new Set(all.map((t) => t.id));
    const here = (id) => {
      const d = today.done.find((t) => t.id === id);
      return today.open.find((t) => t.id === id) || (d && { ...d, status: 'completed', heldStatus: true });
    };
    all = planning.holdMoved(all, heldTasks, here, fetchedAt).map((t) => ({ ...t, _li: Math.max(0, lists.indexOf(t.list)) }));
    for (const t of all) if (!seen.has(t.id) && !itemsOf[t.id]) itemsOf[t.id] = t.items || [];
    // A reorder Google hasn't caught up with yet keeps its order here.
    for (const [k, { ids, at }] of pendingItemOrder) {
      const p = rid(k);
      if (at < fetchedAt) pendingItemOrder.delete(k);
      if (!itemsOf[p]) continue;
      const rank = new Map(ids.map((x, i) => [rid(x), i]));
      itemsOf[p].sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9));
    }
    // List order as in Google Tasks; a time doesn't move a task in the list
    // (the next task to start is still the earliest timed one, see snapshot).
    let open = all.filter((t) => t.status !== 'completed').sort(byPosition);
    // A sort Google hasn't caught up with yet keeps its order here.
    googleOrder = all.slice().sort(byPosition).map((t) => t.id);
    for (const [l, ids] of pendingOrder) {
      const theirs = open;
      open = inOrder(open, l, ids);
      const at = orderSentAt.get(l);
      if (at < fetchedAt && (open.every((t, i) => t.id === theirs[i].id) || at + 10e3 < fetchedAt)) orderSentAt.delete(l), pendingOrder.delete(l);
    }
    const sod = startOfDay();
    const done = all
      .filter((t) => t.status === 'completed' && t.completed && new Date(t.completed) >= sod)
      .sort(lastDone);

    // Log completions (Google's timestamp is the source of truth), but never
    // back-fill tasks finished before One Focus was connected.
    const since = state.google.connectedAt;
    const spawn = [];
    for (const t of all)
      // One only we know is done yet waits: Google's own time for it is the one logged.
      if (t.status === 'completed' && !t.heldStatus && t.completed && since && t.completed >= since) {
        tracker.recordCompletion({ key: 'g:' + t.id, title: t.title.trim(), googleId: t.id }, t.completed);
        const m = state.taskMeta['g:' + t.id];
        if (m && m.repeat && m.spawned && m.spawned !== t.completed) {
          // Re-ticked after being un-ticked: the next one already exists.
          m.spawned = t.completed;
          continue;
        }
        if (m && m.repeat && m.spawned !== t.completed) {
          m.spawned = t.completed; // once per completion
          spawn.push({ t, m });
        }
      }
    // Repeating tasks: finishing one creates the next, same time of day.
    for (const { t, m } of spawn) {
      const doneDay = localDate(new Date(t.completed));
      const from = t.due && t.due.slice(0, 10) > doneDay ? t.due.slice(0, 10) : doneDay;
      // The next copy follows the pattern (m.base), whatever happened to this
      // one: started late, moved, squeezed. Without one it copies this task.
      const b = m.base || {};
      const next = b.day ? planning.nextAfter(b.day, m.repeat, doneDay > b.day ? doneDay : b.day) : planning.nextDate(from, m.repeat);
      const created = await client.insert(t.list || listId, { title: (b.title || t.title).trim(), notes: t.notes || undefined, due: next + 'T00:00:00.000Z' });
      const meta = { repeat: m.repeat };
      if (b.mins || m.mins) meta.mins = b.mins || m.mins;
      if (m.pinned) meta.pinned = true; // a fixed time stays fixed
      if (b.at || (m.plan && b.at !== null)) {
        const old = m.plan ? new Date(m.plan.start) : null;
        const [hh, mm] = b.at ? b.at.split(':').map(Number) : [old.getHours(), old.getMinutes()];
        const mins = b.mins || (m.plan && m.plan.mins) || m.mins || 30;
        const [y, mo, d] = next.split('-').map(Number);
        const start = new Date(y, mo - 1, d, hh, mm);
        meta.plan = { start: start.toISOString(), mins };
        meta.goal = new Date(start.getTime() + mins * 60e3).toISOString();
        meta.base = { at: hmOf(start), mins, day: next };
      }
      state.taskMeta['g:' + created.id] = meta;
      if (meta.plan) settleSoon.set(created.id, next);
    }
    if (spawn.length) {
      store.save(state);
      setTimeout(() => resync(), 500);
    }

    const withItems = (t) => ({ ...pick(t), items: itemsOf[t.id] || [] });
    // Finished in the last 24 hours and not cleared: the lists show these and
    // they clear by themselves a day after they were done (Google keeps them).
    const cleared = (state.clearedDone = state.clearedDone || {});
    const dayAgo = Date.now() - 86400e3;
    for (const [id, at] of Object.entries(cleared)) if (Date.parse(at) < dayAgo - 86400e3) delete cleared[id];
    const recent = all
      .filter((t) => t.status === 'completed' && t.completed && Date.parse(t.completed) >= dayAgo && !cleared[t.id])
      .sort(lastDone);
    // Added here, not created in Google yet: keep showing them.
    const adds = [...pendingAdd.values()].filter((t) => !all.some((x) => x.id === t.id)).map((t) => holds.apply({ ...t, items: itemsOf[t.id] || t.items || [] }, fetchedAt));
    const waiting = adds.filter((t) => t.status !== 'completed');
    const added = adds.filter((t) => t.status === 'completed');
    holds.prune(fetchedAt);
    today = { open: [...open.map(withItems), ...waiting], done: [...added, ...done.map(withItems)], recent: [...added, ...recent.map(withItems)], syncedAt: new Date().toISOString(), error: null };
    keepPatterns();
    archiveOverdue();
    // One column: the first sync tidies today and later days; new repeat copies settle once listed.
    let settled = 0;
    if (!settledAtStart) (settledAtStart = true), (settled += settleAll());
    for (const [id, day] of settleSoon) if (today.open.some((t) => t.id === id)) settleSoon.delete(id), (settled += settleDay(day, null, false, { quiet: true }));
    if (settled) store.save(state);
    // Remember what was planned today, so past days in the Planner keep it.
    const planLog = planning.logPlans(state.planLog, [...today.open, ...today.done], state.taskMeta, localDate());
    if (JSON.stringify(planLog) !== JSON.stringify(state.planLog || {})) {
      state.planLog = planLog;
      store.save(state);
    }
    // Each list shown is one backlog group; new tasks join their list's queue,
    // finished ones leave, auto fills slots (lists with categories on).
    state.backlog = Backlog.fromLists(state.backlog, shownLists(), today.open);
    if (state.backlog.on) {
      state.backlog = Backlog.reconcile(state.backlog, today.open, new Date(), { since: fetchedAt });
      runLaunches();
    }

    runSaved();

    // Tasks never start on their own. If the running task was finished or
    // deleted (here or in Google Tasks), stop it and go idle.
    const cur = state.current;
    if (cur && cur.googleId && !isHold(cur)) {
      const live = today.open.find((t) => t.id === cur.googleId);
      tracker.setCurrent(live ? { key: cur.key, title: live.title, googleId: live.id } : null);
    }
  } catch (e) {
    today = {
      ...today,
      error: e.auth ? 'Google sign-in expired. Reconnect in Settings.' : `Can’t reach Google Tasks. ${e.message}`,
    };
  }
  push();
}

// ---------- window ----------

function createWindow() {
  const saved = savedBounds();
  win = new BrowserWindow({
    ...(saved || { width: 420, height: 300 }),
    minWidth: 280,
    minHeight: 220,
    backgroundColor: '#0B0B0C',
    title: 'One Focus',
    show: false, // shown once the page has drawn (no blink): see ui:ready
    frame: false, // no OS title bar; controls are drawn in the page and appear on hover
    autoHideMenuBar: true,
    alwaysOnTop: !!state.settings.alwaysOnTop,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  // The Planner and the popup stay alive hidden; closing One Focus itself quits.
  win.on('closed', () => app.quit());
  setTimeout(() => win && !win.isDestroyed() && !win.isVisible() && win.show(), 2500); // fallback
  win.on('focus', () => sync());

  // Remember where the window lives (not the temporary panel size).
  let saveTimer;
  const remember = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (win.isDestroyed() || win.isMaximized() || win.isMinimized()) return;
      // Flex with containers keeps its own size and place; panels' sizes aren't kept.
      if (flexOn) state.windowFlex = win.getBounds();
      else if (restoreBounds) return;
      else state.window = win.getBounds();
      store.save(state);
    }, 400);
  };
  win.on('moved', remember);
  win.on('resized', remember);

  // Tell the page when the pointer is over the window. Polling the cursor
  // is more reliable than CSS :hover, which drag regions can swallow.
  // Also report which top corner the pointer is near, so the menu (left)
  // and window controls (right) only appear when you reach for them.
  const NEAR_TOP = 64;
  let inside = false;
  let zone = null;
  const hoverTimer = setInterval(() => {
    if (win.isDestroyed()) return clearInterval(hoverTimer);
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const now = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    if (now !== inside) {
      inside = now;
      win.webContents.send('window:hover', inside);
    }
    // Top strip: menu (left) / window controls (right). Bottom-right corner: settings gear.
    const rx = p.x - b.x;
    const ry = p.y - b.y;
    const z = !now
      ? null
      : ry < NEAR_TOP
      ? rx < b.width / 2 ? 'menu' : 'controls'
      : b.height - ry < 72 && b.width - rx < 96
      ? 'gear'
      : b.height - ry < 72 && rx < 260
      ? 'corner'
      : b.height - ry < 56
      ? 'bottom'
      : null;
    if (z !== zone) {
      zone = z;
      win.webContents.send('window:zone', zone);
    }
  }, 100);

  // Dev mode: reload the window whenever a renderer file changes.
  if (process.argv.includes('--dev')) {
    let timer;
    fs.watch(__dirname, { recursive: true }, (_event, file) => {
      if (!file || !/\.(html|css)$|^ui[\\/].+\.js$/.test(file)) return;
      clearTimeout(timer);
      timer = setTimeout(() => win.webContents.reloadIgnoringCache(), 80);
    });
  }
}

// Panels (Log, Today, Settings) need more room than the clock. Grow the
// window while one is open, staying on the same screen, and restore after.
function setView(name) {
  if (!win) return;
  // Flex with containers beside the time can't shrink past where they still fit.
  if (name === 'flex') win.setMinimumSize(480, 360);
  else win.setMinimumSize(280, 220);
  flexOn = name === 'flex';
  if (flexOn && state.windowFlex) {
    if (!restoreBounds) restoreBounds = win.getBounds();
    const f = state.windowFlex;
    const wa = screen.getDisplayMatching(f).workArea;
    const width = Math.min(Math.max(f.width, 480), wa.width);
    const height = Math.min(Math.max(f.height, 360), wa.height);
    win.setBounds({ width, height, x: Math.max(wa.x, Math.min(f.x, wa.x + wa.width - width)), y: Math.max(wa.y, Math.min(f.y, wa.y + wa.height - height)) }, true);
    return;
  }
  if (name === 'now') {
    if (restoreBounds) win.setBounds(restoreBounds, true);
    restoreBounds = null;
    return;
  }
  const min = name === 'setup' ? SETUP_MIN : name === 'flex' ? FLEX_MIN : PANEL_MIN;
  const b = win.getBounds();
  if (b.width >= min.width && b.height >= min.height) return;
  if (!restoreBounds) restoreBounds = b; // remember the clock-sized window, once
  const PANEL = min;
  const wa = screen.getDisplayMatching(b).workArea;
  const width = Math.min(Math.max(b.width, PANEL.width), wa.width);
  const height = Math.min(Math.max(b.height, PANEL.height), wa.height);
  const x = Math.max(wa.x, Math.min(b.x, wa.x + wa.width - width));
  const y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - height));
  win.setBounds({ x, y, width, height }, true);
}

// ---------- IPC ----------

ipcMain.on('window:action', (e, action) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  if (action === 'minimize') w.minimize();
  else if (action === 'maximize') w.isMaximized() ? w.unmaximize() : w.maximize();
  else if (action === 'close') w.close();
  else if (action === 'quit') app.quit(); // Hop off
});

ipcMain.on('view:set', (_e, name) => setView(name));

ipcMain.handle('state:get', () => snapshot());
ipcMain.handle('update:install', () => installUpdate());

// Done for the day: open the review link set in Settings.
ipcMain.handle('review:open', () => {
  const u = state.settings.reviewUrl;
  if (u && /^https?:\/\//i.test(u)) shell.openExternal(u);
  return !!u;
});

// ---------- Setup window (a large window on the main monitor) ----------

// The Planner: one window, two tabs (Today, Week). Opens on the main monitor;
// clicking anywhere outside it closes it (setting).
let setupWin = null;
const light = () => state.settings.appMode === 'light';
// Features you can switch off one by one (Settings → Features). On unless set false.
const FEATURES = ['planner', 'log', 'hold', 'goals', 'items', 'reminders', 'behind', 'clickCreate', 'fit', 'oneColumn', 'offHours', 'autoNow', 'jolt', 'check', 'endOfDay', 'idleClaim', 'hopOff'];
const feat = (k) => !(state.settings.features && state.settings.features[k] === false);
let quitting = false;

// Windows paints a new or re-shown window for a frame before its content:
// that's the white blink. Show it fully transparent, then fade it in.
// Windows won't let a background app take focus (a shortcut pressed while
// you're in another app would open the window behind it). Pinning it on top
// for a moment brings it in front; then it settles back.
function bringToFront(w) {
  if (!w || w.isDestroyed()) return;
  const pinned = w.isAlwaysOnTop();
  if (!pinned) w.setAlwaysOnTop(true, 'pop-up-menu');
  w.show();
  w.moveTop();
  w.focus();
  if (!pinned) setTimeout(() => !w.isDestroyed() && w.setAlwaysOnTop(false), 400);
}

function fadeIn(w, focus) {
  if (!w || w.isDestroyed()) return;
  w.setOpacity(0);
  if (focus) bringToFront(w);
  else w.showInactive();
  let o = 0;
  const step = () => {
    if (w.isDestroyed()) return;
    o = Math.min(1, o + 0.25);
    w.setOpacity(o);
    if (o < 1) setTimeout(step, 16);
  };
  setTimeout(step, 50);
}

// While the Planner is open, a backdrop sits behind it on every monitor: the
// click that closes the Planner lands on it and goes no further. Barely
// visible; a light dim on the main monitor.
let backdrops = [];
function showBackdrop() {
  if (backdrops.length || state.settings.plannerBlurClose === false) return;
  const primary = screen.getPrimaryDisplay().id;
  for (const d of screen.getAllDisplays()) {
    const b = new BrowserWindow({
      ...d.workArea,
      frame: false,
      show: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    const tint = d.id === primary ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.012)';
    const html = `<!doctype html><html><head><style>html,body{margin:0;height:100%;background:transparent}body{background:${tint};animation:a 220ms cubic-bezier(.2,0,0,1)}@keyframes a{from{opacity:0}}</style></head><body><script>addEventListener('mousedown',(e)=>{e.preventDefault();document.title='close'});addEventListener('contextmenu',(e)=>e.preventDefault())</script></body></html>`;
    b.on('page-title-updated', (e, t) => {
      e.preventDefault();
      if (t === 'close' && setupWin && !setupWin.isDestroyed()) setupWin.hide();
    });
    b.once('ready-to-show', () => {
      if (b.isDestroyed()) return;
      b.showInactive();
      if (setupWin && !setupWin.isDestroyed() && setupWin.isVisible()) setupWin.moveTop();
    });
    b.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    backdrops.push(b);
  }
}
function hideBackdrop() {
  for (const b of backdrops) if (!b.isDestroyed()) b.destroy();
  backdrops = [];
}
// Centred on the main monitor every time it opens. Set twice: Windows can
// rescale a window's position when monitors use different scaling.
function centerPlanner() {
  if (!setupWin || setupWin.isDestroyed()) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.round(Math.min(wa.width * 0.88, 1560));
  const height = Math.round(Math.min(wa.height * 0.88, 1000));
  setupWin.setBounds({ x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round((wa.height - height) / 2), width, height });
}
function showPlanner() {
  centerPlanner();
  showBackdrop();
  fadeIn(setupWin, true);
  setTimeout(centerPlanner, 0);
}

function openSetupWindow(tab = 'week') {
  if ((light() || !feat('planner')) && tab !== 'settings') return;
  // The Planner only opens as its own window; Settings can still open here.
  const inline = tab === 'settings' && state.settings.settingsMode !== 'modal';
  if (inline) {
    bringToFront(win);
    win.webContents.send('planner:tab', tab);
    return;
  }
  if (setupWin && !setupWin.isDestroyed()) {
    setupWin.webContents.send('planner:tab', tab);
    // Kept alive while hidden, so it comes back instantly on the right tab.
    if (!setupWin.isVisible()) setTimeout(showPlanner, 30);
    else bringToFront(setupWin);
    return;
  }
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.round(Math.min(wa.width * 0.88, 1560));
  const height = Math.round(Math.min(wa.height * 0.88, 1000));
  setupWin = new BrowserWindow({
    x: wa.x + Math.round((wa.width - width) / 2),
    y: wa.y + Math.round((wa.height - height) / 2),
    width,
    height,
    minWidth: 760,
    minHeight: 520,
    frame: false,
    show: false,
    backgroundColor: '#0B0B0C',
    title: 'One Focus · Set up',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  setupWin.loadFile(path.join(__dirname, 'index.html'), { query: { mode: 'setup', tab } });
  // Shown when the page says it has drawn (ui:ready), so it appears all at once.
  setTimeout(() => setupWin && !setupWin.isDestroyed() && !setupWin.isVisible() && showPlanner(), 2500);
  // Closing only hides it (until the app quits): reopening is instant, no reload.
  setupWin.on('hide', hideBackdrop);
  setupWin.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    setupWin.hide();
  });
  setupWin.on('blur', () =>
    setTimeout(() => {
      if (setupWin && !setupWin.isDestroyed() && !setupWin.isFocused() && setupWin.isVisible() && state.settings.plannerBlurClose !== false) setupWin.hide();
    }, 200)
  );
  setupWin.on('closed', () => ((setupWin = null), hideBackdrop()));
}
// Done from the Planner runs on the One Focus window, so its after-Done
// questions show where they always do.
ipcMain.on('now:action', (_e, a) => {
  if (a === 'done' && win && !win.isDestroyed()) win.webContents.send('now:action', 'done');
});
ipcMain.handle('setup:open', (_e, tab) => openSetupWindow(['today', 'tasks', 'settings'].includes(tab) ? tab : 'week'));

// A page has drawn its first frame: show its window now (no white blink).
ipcMain.on('ui:ready', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isVisible()) w === setupWin ? showPlanner() : fadeIn(w, false);
});

// One column (Features → One column, on unless switched off): a day's planned
// blocks never overlap. After a block is placed it keeps its time and whatever
// is in its way moves later (Plan.oneColumn). Running, done and pinned blocks
// stay put. Plans are local, so this changes nothing in Google.
// After it settles: anything moved back past the end of that day's work day
// (or left sitting on the block just placed) gets the quiet popup, so you can
// rearrange. opt.before: the day as it was, when the caller moved blocks
// itself first; opt.quiet: not a change you made (start-up, sync).
function settleDay(day, anchorId, force = false, opt = {}) {
  if (!day) return 0;
  const before = opt.before || dayBlocks(day);
  const n = force || feat('oneColumn') ? settleBlocks(day, anchorId) : 0;
  const fit = fitDay(day);
  if (!opt.quiet) spillCheck(day, anchorId, before);
  return n + fit;
}
// Settings → Planner → Work hours: Keep inside (the default) or Allow outside.
const fitOn = () => state.settings.workHours !== 'free';
// A day's work hours from the Day structure, in ms: { windows, busy } (busy:
// its fixed times and the breaks you placed). null: no structure, or a day off.
function workDay(day) {
  const [y, mo, d] = day.split('-').map(Number);
  const ds = state.settings.dayStructure && planning.structureOn(state.settings.dayStructure, new Date(y, mo - 1, d, 12));
  if (!ds || ds.off) return null;
  const at = (hhmm) => new Date(y, mo - 1, d, +hhmm.slice(0, 2), +hhmm.slice(3, 5)).getTime();
  const ok = (x) => /^\d{2}:\d{2}$/.test(x || '');
  const windows = (ds.work.length ? ds.work : [[ds.start, ds.end]]).filter(([a, b]) => ok(a) && ok(b)).map(([a, b]) => [at(a), at(b)]).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
  if (!windows.length) return null;
  const busy = [];
  for (const [a, b] of ds.fixed) if (ok(a) && ok(b)) busy.push([at(a), at(b)]);
  for (const b of state.breaks || []) {
    const s = Date.parse(b.start);
    if (localDate(new Date(s)) === day) busy.push([s, s + b.mins * 60e3]);
  }
  return { windows, busy };
}
// Keep a day's blocks inside its work hours (Plan.fitWork): Stays put, running
// and done blocks come first; the rest move later in order, then shrink, and
// under 30m come off the calendar entirely: no time and no day (unscheduled,
// in Google too). A task running over its plan holds its place until now.
// Returns how many changed.
function fitDay(day) {
  if (!fitOn() || !day) return 0;
  const wd = workDay(day);
  if (!wd) return 0;
  const isToday = day === localDate();
  const now = Math.ceil(Date.now() / (5 * 60e3)) * 5 * 60e3;
  const curId = state.current && !isHold(state.current) ? state.current.googleId : null;
  const blocks = planBlocks(day).map((x) => (isToday && x.id === curId ? { ...x, b: Math.max(x.b, now) } : x));
  const { moved, off } = planning.fitWork(blocks, wd.windows, wd.busy, isToday ? Date.now() : -Infinity, 30 * 60e3);
  for (const { id, a, len } of moved) {
    const m = state.taskMeta['g:' + id];
    m.plan = { ...m.plan, start: new Date(a).toISOString(), mins: Math.round(len / 60e3) };
    m.goal = new Date(a + m.plan.mins * 60e3).toISOString();
  }
  for (const id of off) setDue(id, null); // its time and its day both go
  if (off.length && !light()) {
    const titles = off.map((x) => (today.open.find((t) => t.id === x) || {}).title).filter(Boolean);
    if (titles.length) setReminder({ id: `conflict:off:${day}:${off.join(',')}:${Date.now()}`, kind: 'conflict', off: true, title: titles[0] + (titles.length > 1 ? ` +${titles.length - 1} more` : ''), day });
  }
  return moved.length + off.length;
}
function workEndOn(day) {
  const [y, mo, d] = day.split('-').map(Number);
  const ds = state.settings.dayStructure && planning.structureOn(state.settings.dayStructure, new Date(y, mo - 1, d, 12));
  return ds && !ds.off && /^\d{2}:\d{2}$/.test(ds.end || '') ? new Date(y, mo - 1, d, +ds.end.slice(0, 2), +ds.end.slice(3, 5)).getTime() : Infinity;
}
function spillCheck(day, anchorId, before) {
  const workEnd = workEndOn(day);
  const ids = planning.startConflicts(before, dayBlocks(day), anchorId, workEnd);
  if (!ids.length || light()) return;
  const titles = ids.map((x) => (today.open.find((t) => t.id === x) || {}).title).filter(Boolean);
  if (!titles.length) return;
  setReminder({ id: `conflict:${day}:${ids.join(',')}:${Date.now()}`, kind: 'conflict', title: titles[0] + (titles.length > 1 ? ` +${titles.length - 1} more` : ''), noEnd: workEnd === Infinity, day });
}
// A day's planned blocks as [{ id, a, b, fixed }] (ms): running, done and
// pinned ones are fixed; a done one holds only the time really worked on it.
function planBlocks(day) {
  const curId = state.current && !isHold(state.current) ? state.current.googleId : null;
  const doneIds = new Set((today.done || []).map((t) => t.id));
  const seen = new Set();
  const blocks = [];
  for (const t of [...(today.open || []), ...(today.done || [])]) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    const m = state.taskMeta['g:' + t.id];
    if (!m || !m.plan) continue;
    const a = Date.parse(m.plan.start);
    if (Number.isNaN(a) || localDate(new Date(a)) !== day) continue;
    // Done: only the time really worked on it holds its place, as the Planner draws
    // it (finished early, the rest of its plan is free). No time logged: its plan.
    if (doneIds.has(t.id)) {
      const worked = [...state.sessions, ...(state.open ? [{ ...state.open, end: new Date().toISOString() }] : [])]
        .filter((x) => x.key === 'g:' + t.id && localDate(new Date(x.start)) === day)
        .map((x) => [Date.parse(x.start), Date.parse(x.end)])
        .filter(([x, y]) => y > x);
      if (worked.length) {
        worked.forEach(([x, y], k) => blocks.push({ id: t.id + '#' + k, a: x, b: y, fixed: true }));
        continue;
      }
    }
    blocks.push({ id: t.id, a, b: a + m.plan.mins * 60e3, fixed: doneIds.has(t.id) || t.id === curId || !!m.pinned });
  }
  return blocks;
}
function movePlans(moved) {
  for (const { id, a } of moved) {
    const m = state.taskMeta['g:' + id];
    m.plan = { ...m.plan, start: new Date(a).toISOString() };
    m.goal = new Date(a + m.plan.mins * 60e3).toISOString();
  }
}
function settleBlocks(day, anchorId) {
  const [y, mo, d] = day.split('-').map(Number);
  const dayEnd = new Date(y, mo - 1, d + 1).getTime();
  const moved = planning.oneColumn(planBlocks(day), anchorId, dayEnd);
  movePlans(moved);
  return moved.length;
}
// Today and every later day with a plan (when One column is switched on, at start-up).
function settleAll() {
  const days = new Set();
  for (const t of [...(today.open || []), ...(today.done || [])]) {
    const m = state.taskMeta['g:' + t.id];
    const day = m && m.plan && localDate(new Date(m.plan.start));
    if (day && day >= localDate()) days.add(day);
  }
  let n = 0;
  for (const day of days) n += settleDay(day, null, false, { quiet: true });
  return n;
}
// Plans made away from these paths (the next copy of a repeating task) settle
// once the task is in the list: id -> day. settleAll waits for the first sync.
const settleSoon = new Map();
let settledAtStart = false;

// Re-plan several blocks at once ([{ id, start, mins }]); dates follow in the background.
// A group moved together (Ctrl-click several, drag one): they keep their
// new times and what they land on moves out of their way.
ipcMain.handle('plan:many', async (_e, list) => {
  const moved = [];
  const items = (Array.isArray(list) ? list.slice(0, 60) : []).filter((it) => it && !Number.isNaN(Date.parse(it.start)));
  const befores = new Map();
  for (const day of new Set(items.map((it) => localDate(new Date(it.start))))) befores.set(day, dayBlocks(day));
  for (const it of items) {
    if (!it || Number.isNaN(Date.parse(it.start))) continue;
    const key = 'g:' + it.id;
    const meta = (state.taskMeta[key] = { ...(state.taskMeta[key] || {}) });
    const mins = Math.min(Math.max(Math.round(+it.mins / 5) * 5 || 30, 10), 12 * 60);
    const was = meta.plan;
    meta.plan = { start: new Date(it.start).toISOString(), mins };
    meta.goal = new Date(Date.parse(it.start) + mins * 60e3).toISOString();
    keepPattern(it.id, was);
    plannedByHand(it.id);
    moved.push({ id: it.id, day: localDate(new Date(it.start)) });
  }
  for (const day of new Set(moved.map((m) => m.day))) settleDay(day, moved.filter((m) => m.day === day).map((m) => m.id), false, { before: befores.get(day) });
  store.save(state);
  for (const m of moved) {
    const t = today.open.find((x) => x.id === m.id);
    if (!(state.taskMeta['g:' + m.id] || {}).plan) continue; // no room: it came off the calendar (no day)
    if (t && t.due === m.day) continue; // same day: nothing to tell Google
    followDue(m.id);
    editTask(m.id, { due: m.day });
  }
  push();
  return snapshot();
});

// Compact (Planner → Today): close the gaps. Today's blocks still to come
// move up, in order, from now, each inside the work hours (Day structure) and
// clear of breaks, fixed times and blocks that stay put. Nothing moves later.
// undo: put back what the last Compact moved (for a few seconds after).
let compactUndo = null; // { at, list: [{ id, start }] }
ipcMain.handle('plan:compact', (_e, undo, dayArg) => {
  if (undo) {
    if (compactUndo && Date.now() - compactUndo.at < 20e3)
      for (const { id, start } of compactUndo.list) {
        const m = state.taskMeta['g:' + id];
        if (!m || !m.plan) continue;
        m.plan = { ...m.plan, start };
        m.goal = new Date(Date.parse(start) + m.plan.mins * 60e3).toISOString();
      }
    compactUndo = null;
    store.save(state);
    push();
    return snapshot();
  }
  const day = typeof dayArg === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dayArg) && dayArg > localDate() ? dayArg : localDate();
  const [y, mo, d] = day.split('-').map(Number);
  const wd = workDay(day);
  const windows = wd ? wd.windows : [[new Date(y, mo - 1, d).getTime(), new Date(y, mo - 1, d + 1).getTime()]];
  const busy = wd ? wd.busy : (state.breaks || []).filter((b) => localDate(new Date(b.start)) === day).map((b) => [Date.parse(b.start), Date.parse(b.start) + b.mins * 60e3]);
  const from = day === localDate() ? Math.ceil(Date.now() / (5 * 60e3)) * 5 * 60e3 : -Infinity;
  const moved = planning.closeGaps(planBlocks(day), windows, busy, from);
  if (!moved.length) return snapshot();
  compactUndo = { at: Date.now(), list: moved.map(({ id }) => ({ id, start: state.taskMeta['g:' + id].plan.start })) };
  movePlans(moved);
  store.save(state);
  push();
  return snapshot();
});

// ---------- Task types and Auto map ----------
// A type ("Write ad · 1h") gives a task its length. A task's type comes from
// you (the details pane), else its title's words (Types.match), else Claude.
// What you set teaches the type that title's words, so matches get better.

// Claude: the key from Settings → Claude, else the usual SDK credentials
// (ANTHROPIC_API_KEY, or an `ant auth login` profile on this computer).
let anthropic = null;
let anthropicFor;
function claudeClient() {
  const key = state.claudeKey ? store.getSecret(state.claudeKey) : null;
  if (anthropic && anthropicFor === key) return anthropic;
  anthropicFor = key;
  try {
    const sdk = require('@anthropic-ai/sdk');
    const Anthropic = sdk.Anthropic || sdk.default || sdk;
    anthropic = new Anthropic(key ? { apiKey: key } : {});
  } catch {
    anthropic = null;
  }
  return anthropic;
}
ipcMain.handle('claude:key', (_e, raw) => {
  const k = typeof raw === 'string' ? raw.trim() : '';
  state.claudeKey = k ? store.makeSecret(k.slice(0, 400)) : null;
  anthropic = null;
  store.save(state);
  push();
  return snapshot();
});

const TYPE_SCHEMA = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, type: { type: 'string' }, mins: { type: 'integer' } },
        required: ['id', 'type', 'mins'],
        additionalProperties: false,
      },
    },
  },
  required: ['tasks'],
  additionalProperties: false,
};
const TYPE_PROMPT = `You sort a person's to-do items into their task types and say how long each will take, so their day can be laid out on a calendar.
For each task, pick the best fitting type by name from the list given. When none fits, give a short new type name (one to three words, like "Admin" or "Write ad") that later tasks of the same kind could share.
Minutes: a length written in the title wins. Otherwise use the type's usual length, changed only when the title or notes clearly say the task is bigger or smaller. Use multiples of 15, from 15 to 480.
Return every task id you were given, once.`;
// Ask Claude for each task's type and length. tasks: [{ id, title, notes }].
// Returns [{ id, type (name), mins }]; throws with a short message on failure.
async function claudeTypes(tasks) {
  const client = claudeClient();
  if (!client) throw new Error('Add a Claude API key in Settings → Claude.');
  const types = TaskTypes.normalize(state.taskTypes).map((t) => ({ name: t.name, mins: t.mins, notes: t.notes || undefined, keywords: t.keywords.slice(0, 12) }));
  const input = { types, tasks: tasks.map((t) => ({ id: t.id, title: t.title, notes: (t.notes || '').slice(0, 400) || undefined })) };
  let r;
  try {
    r = await client.beta.messages.create({
      model: 'claude-opus-5-6',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: TYPE_SCHEMA } },
      system: TYPE_PROMPT,
      messages: [{ role: 'user', content: JSON.stringify(input) }],
    });
  } catch (e) {
    const sdk = require('@anthropic-ai/sdk');
    const A = sdk.Anthropic || sdk.default || sdk;
    if (A.AuthenticationError && e instanceof A.AuthenticationError) throw new Error('Claude didn’t accept the API key (Settings → Claude).');
    if (A.RateLimitError && e instanceof A.RateLimitError) throw new Error('Claude is busy right now. Try again in a minute.');
    if (A.APIConnectionError && e instanceof A.APIConnectionError) throw new Error('Couldn’t reach Claude.');
    if (/api key|apiKey|authentication|credentials/i.test(String(e && e.message))) throw new Error('Add a Claude API key in Settings → Claude.');
    throw new Error('Claude couldn’t sort these (' + String((e && e.message) || e).slice(0, 80) + ').');
  }
  if (r.stop_reason !== 'end_turn') throw new Error(r.stop_reason === 'refusal' ? 'Claude declined to sort these.' : 'Claude couldn’t sort these. Try again.');
  const text = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let out;
  try {
    out = JSON.parse(text);
  } catch {
    throw new Error('Claude couldn’t sort these. Try again.');
  }
  return (out.tasks || []).filter((x) => x && typeof x.id === 'string' && typeof x.type === 'string');
}
// A type by name; a new name becomes a type (seeded with that task's words).
function typeNamed(name, mins, title) {
  const types = TaskTypes.normalize(state.taskTypes);
  const n = String(name || '').trim().slice(0, 40);
  if (!n) return null;
  let t = types.find((x) => x.name.toLowerCase() === n.toLowerCase());
  if (!t) {
    t = { id: 'ty' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: n, mins: mins || 30, notes: '', keywords: TaskTypes.words(title) };
    types.push(t);
  }
  state.taskTypes = types;
  return t;
}
// How the sorting is doing (Settings → Planner → Task types): per source
// (Claude, title words) how many tasks it sorted and how many you corrected,
// and the last corrections. state.typeStats = { claude: { set, fixed }, match: {...}, log: [...] }.
function typeStats() {
  const st = state.typeStats || {};
  const z = (x) => ({ set: (x && x.set) || 0, fixed: (x && x.fixed) || 0 });
  return { claude: z(st.claude), match: z(st.match), log: (st.log || []).slice(0, 12) };
}
function countSorted(by, m, typeId) {
  if (m.type === typeId && m.typeBy === by) return; // already counted
  const st = (state.typeStats = state.typeStats || {});
  st[by] = { ...(st[by] || {}), set: ((st[by] && st[by].set) || 0) + 1, fixed: (st[by] && st[by].fixed) || 0 };
}
// Work out types and lengths for these tasks. Yours stay; then title words;
// then Claude for the rest (all of them when `ask`). Sets each task's length.
// Returns { error } when Claude was needed and couldn't help.
async function detectTypes(tasks, ask = false) {
  const types = () => TaskTypes.normalize(state.taskTypes);
  const need = [];
  for (const t of tasks) {
    const m = (state.taskMeta['g:' + t.id] = state.taskMeta['g:' + t.id] || {});
    const written = TaskTypes.lengthIn(t.title);
    const mine = !ask && m.typeBy === 'you' && types().find((x) => x.id === m.type);
    const hit = !ask && !mine && TaskTypes.match(types(), t.title);
    const ty = mine || (hit && types().find((x) => x.id === hit.id));
    if (ty) {
      if (!mine) countSorted('match', m, ty.id), (m.type = ty.id), (m.typeBy = 'match');
      m.mins = written || ty.mins;
    } else need.push(t);
  }
  if (!need.length) return {};
  try {
    for (const r of await claudeTypes(need)) {
      const t = need.find((x) => x.id === r.id);
      if (!t) continue;
      const mins = Math.min(Math.max(Math.round(+r.mins / 15) * 15 || 30, 15), 8 * 60);
      const ty = typeNamed(r.type, mins, t.title);
      if (!ty) continue;
      const m = state.taskMeta['g:' + t.id];
      countSorted('claude', m, ty.id);
      m.type = ty.id;
      m.typeBy = 'claude';
      m.mins = TaskTypes.lengthIn(t.title) || mins;
    }
    return {};
  } catch (e) {
    for (const t of need) {
      const m = state.taskMeta['g:' + t.id];
      const written = TaskTypes.lengthIn(t.title);
      if (written) m.mins = written;
    }
    return { error: e.message };
  }
}
// The details pane's ✨: ask Claude for this task's type and length.
ipcMain.handle('type:detect', async (_e, id) => {
  const t = today.open.find((x) => x.id === id);
  if (!t) return { error: 'Task not found.' };
  const r = await detectTypes([t], true);
  const m = state.taskMeta['g:' + id];
  if (!r.error && m && m.base && m.mins) m.base.mins = m.mins;
  if (!r.error && m && m.plan && !(state.current && state.current.googleId === id)) {
    m.plan = { ...m.plan, mins: m.mins };
    m.goal = new Date(Date.parse(m.plan.start) + m.mins * 60e3).toISOString();
    settleDay(localDate(new Date(m.plan.start)), id);
  }
  store.save(state);
  push();
  return { ...r, state: snapshot() };
});
// You set a task's type (an id, or a new name), or clear it (null). It takes
// the type's length, and the type learns this title's words.
function setType(id, typeRef, copy = false) {
  const t = today.open.find((x) => x.id === id);
  if (!t) return snapshot();
  const m = (state.taskMeta['g:' + id] = state.taskMeta['g:' + id] || {});
  if (!typeRef) {
    delete m.type;
    delete m.typeBy;
  } else {
    const types = TaskTypes.normalize(state.taskTypes);
    const ty = types.find((x) => x.id === typeRef) || typeNamed(typeRef, m.mins || 30, t.title);
    if (!ty) return snapshot();
    // Sorted by Claude or by words, and you picked another: a correction.
    if ((m.typeBy === 'claude' || m.typeBy === 'match') && m.type !== ty.id) {
      const st = (state.typeStats = state.typeStats || {});
      const by = m.typeBy;
      st[by] = { set: (st[by] && st[by].set) || 1, fixed: ((st[by] && st[by].fixed) || 0) + 1 };
      const was = (TaskTypes.normalize(state.taskTypes).find((x) => x.id === m.type) || {}).name || '?';
      st.log = [{ title: t.title.slice(0, 80), by, from: was, to: ty.name, at: new Date().toISOString() }, ...(st.log || [])].slice(0, 12);
    }
    state.taskTypes = TaskTypes.learn(TaskTypes.normalize(state.taskTypes), ty.id, t.title);
    m.type = ty.id;
    m.typeBy = 'you';
    m.mins = TaskTypes.lengthIn(t.title) || ty.mins;
    if (m.base) m.base.mins = m.mins;
    if (m.plan && !(state.current && state.current.googleId === id)) {
      m.plan = { ...m.plan, mins: copy ? roomFor(id, m.mins) : m.mins };
      m.goal = new Date(Date.parse(m.plan.start) + m.plan.mins * 60e3).toISOString();
      settleDay(localDate(new Date(m.plan.start)), id);
    }
  }
  store.save(state);
  push();
  return snapshot();
}
// A type's name, length or notes; or { remove: true }.
ipcMain.handle('type:edit', (_e, typeId, patch = {}) => {
  let types = TaskTypes.normalize(state.taskTypes);
  if (patch.remove) {
    types = types.filter((x) => x.id !== typeId);
    for (const m of Object.values(state.taskMeta)) if (m && m.type === typeId) delete m.type, delete m.typeBy;
  } else
    types = types.map((x) =>
      x.id !== typeId
        ? x
        : {
            ...x,
            ...(typeof patch.name === 'string' && patch.name.trim() ? { name: patch.name.trim() } : {}),
            ...(patch.mins ? { mins: +patch.mins } : {}),
            ...(typeof patch.notes === 'string' ? { notes: patch.notes } : {}),
            ...(Array.isArray(patch.keywords) ? { keywords: [...new Set(patch.keywords.flatMap((k) => TaskTypes.words(k)))] } : {}),
          }
    );
  state.taskTypes = TaskTypes.normalize(types);
  store.save(state);
  push();
  return snapshot();
});
// A new type from Settings (no task needed).
ipcMain.handle('type:add', (_e, name, mins) => {
  typeNamed(name, Math.min(Math.max(Math.round(+mins / 5) * 5 || 30, 5), 12 * 60), '');
  store.save(state);
  push();
  return snapshot();
});
// Start the score over.
ipcMain.handle('type:resetStats', () => {
  state.typeStats = {};
  store.save(state);
  push();
  return snapshot();
});

// Auto map: a day sketched as a list gets its times. Its untimed tasks, in
// list order, get a type and length (see detectTypes), then go into the
// day's work hours one after another, around what's already planned, breaks
// and fixed times (from now, today). The day then shows as Times. Tasks
// with no room left stay in the tray. Returns { placed, left, error }.
ipcMain.handle('plan:automap', async (_e, day) => {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < localDate()) return { error: 'Pick today or a later day.' };
  const tasks = today.open.filter((t) => t.due === day && !(state.taskMeta['g:' + t.id] && state.taskMeta['g:' + t.id].plan));
  const r = tasks.length ? await detectTypes(tasks) : {};
  const [y, mo, d] = day.split('-').map(Number);
  const at = (h, mi) => new Date(y, mo - 1, d, h, mi).getTime();
  const wd = workDay(day);
  const windows = wd ? wd.windows : [[at(9, 0), at(18, 0)]];
  const busy = [...(wd ? wd.busy : []), ...planBlocks(day).map((x) => [x.a, x.b])];
  const isToday = day === localDate();
  const from = isToday ? Math.ceil(Date.now() / (5 * 60e3)) * 5 * 60e3 : -Infinity;
  const items = tasks.map((t) => ({ id: t.id, len: ((state.taskMeta['g:' + t.id] || {}).mins || 30) * 60e3 }));
  const { placed, left } = planning.placeInOrder(items, windows, busy, from);
  for (const { id, a } of placed) {
    const m = state.taskMeta['g:' + id];
    const mins = m.mins || 30;
    m.plan = { start: new Date(a).toISOString(), mins };
    m.goal = new Date(a + mins * 60e3).toISOString();
  }
  if (placed.length) settleDay(day, placed.map((p) => p.id));
  state.settings.listDays = (state.settings.listDays || []).filter((x) => x !== day);
  store.save(state);
  push();
  return { placed: placed.length, left: left.length, error: r.error };
});

// Behind plan: push today's remaining planned blocks (and breaks) from a time.
ipcMain.handle('plan:shift', (_e, fromIso, raw) => {
  const ms = Math.round(+raw / (5 * 60e3)) * 5 * 60e3;
  const from = Date.parse(fromIso);
  if (!ms || Number.isNaN(from) || Math.abs(ms) > 12 * 3600e3) return snapshot();
  const day = localDate(new Date(from));
  const before = dayBlocks(day);
  for (const t of today.open) {
    const m = state.taskMeta['g:' + t.id];
    if (!m || !m.plan) continue;
    const s = Date.parse(m.plan.start);
    if (s < from || localDate(new Date(s)) !== day) continue;
    m.plan.start = new Date(s + ms).toISOString();
    m.goal = new Date(s + ms + m.plan.mins * 60e3).toISOString();
  }
  for (const b of state.breaks) {
    const s = Date.parse(b.start);
    if (s >= from && localDate(new Date(s)) === day) b.start = new Date(s + ms).toISOString();
  }
  settleDay(day, null, false, { before });
  store.save(state);
  push();
  return snapshot();
});

// ---------- ways in: screen corners (triple bump) and keyboard shortcuts ----------

function cornerAt(p) {
  const b = screen.getPrimaryDisplay().bounds;
  const e = 4;
  const L = p.x <= b.x + e;
  const R = p.x >= b.x + b.width - 1 - e;
  const T = p.y <= b.y + e;
  const B = p.y >= b.y + b.height - 1 - e;
  return T && L ? 'tl' : T && R ? 'tr' : B && L ? 'bl' : B && R ? 'br' : null;
}
// Push the pointer into a corner 3 times within 1.5s.
function watchCorners() {
  let inside = null;
  let hits = [];
  setInterval(() => {
    if (light()) return;
    const c = cornerAt(screen.getCursorScreenPoint());
    if (c === inside) return;
    inside = c;
    if (!c) return;
    const now = Date.now();
    hits = hits.filter((h) => h.c === c && now - h.t < 1500);
    hits.push({ c, t: now });
    if (hits.length < 3) return;
    hits = [];
    if (state.settings.cornerToday === c) openPlanner();
  }, 40);
}

// The Planner shortcut (key and corner) opens on the tab picked in Settings → Planner.
const openPlanner = () => openSetupWindow(['today', 'week', 'tasks'].includes(state.settings.plannerTab) ? state.settings.plannerTab : 'today');

// Global shortcuts: a modifier pair you pick plus one letter each (Settings →
// Planner). Electron can't do two-key sequences, so it's always mod + key.
// Shift alone only goes with F-keys (Shift+letter would fire whenever you type a capital).
const SHORTCUT_MODS = { ctrlAlt: 'CommandOrControl+Alt', ctrlShift: 'CommandOrControl+Shift', altShift: 'Alt+Shift', shift: 'Shift' };
const F_DEFAULT = { today: 'F8', week: 'F9', settings: 'F10', update: 'F11' };
let shortcutTaken = []; // accelerators another app already owns
// A key that couldn't be registered (another app had it, or Windows wasn't
// ready at login) is tried again a few times, then on every unlock/resume.
let shortcutRetry = null;
let shortcutTries = 0;
function retryShortcuts() {
  clearTimeout(shortcutRetry);
  if (!shortcutTaken.length || shortcutTries >= 6) return;
  shortcutRetry = setTimeout(() => {
    shortcutTries++;
    applyShortcuts(true);
  }, [3, 10, 30, 60, 300, 900][shortcutTries] * 1000);
}
function applyShortcuts(retrying) {
  if (!retrying) shortcutTries = 0;
  globalShortcut.unregisterAll();
  shortcutTaken = [];
  if (state.settings.shortcuts === false) return;
  const mod = SHORTCUT_MODS[state.settings.shortcutMod] || SHORTCUT_MODS.ctrlAlt;
  const keys = state.settings.shortcutMod === 'shift' ? { ...F_DEFAULT, ...(state.settings.shortcutFKeys || {}) } : { today: 'T', week: 'W', settings: 'S', update: 'U', ...(state.settings.shortcutKeys || {}) };
  const reg = (k, fn) => {
    const acc = `${mod}+${k}`;
    try {
      if (!globalShortcut.register(acc, fn)) shortcutTaken.push(acc);
    } catch {
      shortcutTaken.push(acc);
    }
  };
  // Settings: here or on the main monitor, as set in Settings → Mode.
  reg(keys.settings, () => openSetupWindow('settings'));
  reg(keys.update, shortcutToClaude); // notes → Claude; with no notes, check for an update
  if (!light()) {
    reg(keys.today, openPlanner); // 'today' is the Planner key (kept for saved letters)
  }
  if (shortcutTaken.length) retryShortcuts();
  if (retrying) push();
}

// ---------- the Planner opens itself at chosen times ----------

function autoPlanSlots(d = new Date()) {
  const ap = state.settings.autoPlan;
  if (light() || !ap || ap.mode === 'off') return [];
  const ds = planning.structureOn(state.settings.dayStructure || { start: '09:00', end: '17:30', weekends: false }, d);
  if (ds.off) return [];
  const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const toMin = (v) => +v.slice(0, 2) * 60 + +v.slice(3, 5);
  // Each slot has a window it can still fire in: you might sit down at 9:40
  // for a 9:00 start, or unlock after lunch. The day start holds all day.
  if (ap.mode === 'startEnd') return [{ at: ds.start, tab: 'today', until: toMin(ds.end) }, { at: ds.end, tab: 'week', until: toMin(ds.end) + 120 }];
  const withUntil = (list) => list.map((x, i) => ({ ...x, until: i + 1 < list.length ? toMin(list[i + 1].at) : toMin(x.at) + 90 }));
  if (ap.mode === 'every') {
    const out = [];
    for (let m = toMin(ds.start); m < toMin(ds.end); m += (ap.every || 3) * 60) out.push({ at: hhmm(m), tab: 'today' });
    return withUntil(out);
  }
  return withUntil([...(ap.times || [])].sort().map((at) => ({ at, tab: 'today' })));
}
function checkAutoPlan() {
  if (tracker.away || tracker.pauses.size || check || !feat('planner')) return;
  const d = new Date();
  const day = localDate(d);
  if (state.autoPlanFired.date !== day) state.autoPlanFired = { date: day, at: [] };
  const nowMin = d.getHours() * 60 + d.getMinutes();
  for (const s of autoPlanSlots(d)) {
    const m = +s.at.slice(0, 2) * 60 + +s.at.slice(3, 5);
    if (nowMin >= m && nowMin < Math.max(s.until, m + 30) && !state.autoPlanFired.at.includes(s.at)) {
      state.autoPlanFired.at.push(s.at);
      store.save(state);
      openSetupWindow(s.tab);
      return;
    }
  }
}

// ---------- Flex layout (renderer-owned; only checked here) ----------

const FLEX_KINDS = ['time', 'map', 'tasks', 'subtasks', 'upnext', 'ring', 'insights', 'quality'];
// { tree, on }: tree is a container { c } or a split { s: 'row' | 'col', k: [nodes], f: [fractions] }.
function cleanFlex(f) {
  f = f && typeof f === 'object' ? f : {};
  const seen = new Set();
  const node = (n, depth) => {
    if (!n || typeof n !== 'object' || depth > 12) return null;
    if (typeof n.c === 'string') {
      if (!FLEX_KINDS.includes(n.c) || seen.has(n.c)) return null;
      seen.add(n.c);
      return { c: n.c };
    }
    if (n.s !== 'row' && n.s !== 'col' || !Array.isArray(n.k)) return null;
    const k = [];
    const fr = [];
    n.k.forEach((x, i) => {
      const y = node(x, depth + 1);
      const v = Number((n.f || [])[i]);
      if (y) k.push(y), fr.push(v > 0 ? v : 1 / n.k.length);
    });
    if (!k.length) return null;
    return { s: n.s, k, f: fr };
  };
  let tree = Flex.norm(node(f.tree, 0)); // the renderer's own tidy-up, so both agree
  if (!seen.has('time')) tree = tree ? { s: 'col', k: [{ c: 'time' }, tree], f: [0.5, 0.5] } : { c: 'time' };
  // Each container's surface (the pill in its corner); default when unset.
  const tones = {};
  for (const [k, v] of Object.entries((f.tones && typeof f.tones === 'object' && f.tones) || {}))
    if (FLEX_KINDS.includes(k) && ['black', 'grey', 'light', 'white'].includes(v)) tones[k] = v;
  // Flex's own settings (the dock's settings pill).
  const o = (f.opts && typeof f.opts === 'object' && f.opts) || {};
  const opts = {
    active: o.active === 'task' ? 'task' : 'step', // the Time box leads with the first open subtask, or the task
    autoHide: !!o.autoHide, // containers fade while a task runs and you're away from the window
    hideAfter: Number.isFinite(+o.hideAfter) && +o.hideAfter >= 10 && +o.hideAfter <= 3600 ? Math.round(+o.hideAfter) : 60, // seconds away before it does
    showAfter: Number.isFinite(+o.showAfter) && +o.showAfter >= 0 && +o.showAfter <= 60 ? Math.round(+o.showAfter) : 0, // seconds back before they return
    stay: (Array.isArray(o.stay) ? o.stay : ['subtasks']).filter((k) => FLEX_KINDS.includes(k) && k !== 'time'),
    upNext: [1, 2, 3, 4, 5].includes(+o.upNext) ? +o.upNext : 3,
    empty: o.empty === 'hide' ? 'hide' : 'keep', // containers with nothing in them: stay, or fold away until they have something
    // Subtasks container: the active step as a heading, done steps shown/hidden, done last, numbers.
    sub: (() => {
      const u = (o.sub && typeof o.sub === 'object' && o.sub) || {};
      return { head: !!u.head, done: u.done === 'hide' ? 'hide' : 'show', last: !!u.last, num: !!u.num };
    })(),
    // Tasks container's own settings: which days show, how many steps, done steps.
    tasks: (() => {
      const u = (o.tasks && typeof o.tasks === 'object' && o.tasks) || {};
      return { day: ['all', 'tomorrow'].includes(u.day) ? u.day : 'today', steps: u.steps === 0 || u.steps === 'all' ? u.steps : 1, done: u.done === 'strike' ? 'strike' : 'hide', num: !!u.num, backlog: !!u.backlog, lists: (() => {
        // Follow Now's list ('now'), every list ('all'), or the lists picked.
        if (u.lists === 'all') return 'all';
        const ids = Array.isArray(u.lists) ? u.lists.filter((x) => typeof x === 'string' && x.length < 200).slice(0, 20) : [];
        return ids.length ? ids : 'now';
      })() };
    })(),
    // Map container's own settings: work hours (Day structure) shown as bands.
    map: { hours: !!(o.map && typeof o.map === 'object' && o.map.hours) },
    // Time box: its list (picked at `at`), the list's name on top, lists by time of day.
    time: (() => {
      const u = (o.time && typeof o.time === 'object' && o.time) || {};
      const id = (x) => typeof x === 'string' && x.length < 200;
      return {
        big: !!u.big, // larger buttons, more room between them
        list: id(u.list) ? u.list : null,
        at: Number.isFinite(+u.at) && +u.at > 0 ? +u.at : 0,
        title: !!u.title,
        sched: (Array.isArray(u.sched) ? u.sched : []).filter((x) => x && /^\d{2}:\d{2}$/.test(x.at) && id(x.list)).slice(0, 12).map((x) => ({ at: x.at, list: x.list })),
      };
    })(),
    // Quality container: which reminders, how often, bar or circle (src/quality.js).
    quality: Quality.clean(o.quality),
    // The colour pill of the box in the window's bottom-right corner: hidden by
    // default, so the Settings gear under it stays reachable.
    cornerPill: o.cornerPill === 'show' ? 'show' : 'hide',
  };
  // When each Quality reminder was last marked done.
  return { tree, tones, opts, qdone: Quality.cleanDone(f.qdone) };
}

// ---------- breaks: after so long working, a break ----------

function breakNow() {
  const set = state.settings.breaks;
  if (!set || !set.on || light()) return null;
  state.breakTimer = Breaks.settle(state.breakTimer, set, Date.now());
  return { ...state.breakTimer, ...Breaks.status({ settings: set, st: state.breakTimer, sessions: state.sessions, open: state.open, now: Date.now() }) };
}
// Take a break: the running task goes on Hold as "Break" (log, Back and the blur already handle a Hold).
function takeBreak() {
  state.breakTimer = Breaks.take(state.breakTimer, Date.now());
  if (!isHold(state.current)) state.held = state.current;
  tracker.setCurrent({ key: Breaks.BREAK_KEY, title: 'Break', googleId: null });
  store.save(state);
}
ipcMain.handle('break:act', (_e, action) => {
  if (action === 'take') takeBreak();
  else if (action === 'snooze') state.breakTimer = Breaks.snooze(state.breakTimer, Date.now());
  else if (action === 'back') state.breakTimer = Breaks.back(state.breakTimer, Date.now());
  store.save(state);
  push();
  return snapshot();
});
// At zero: if the Insights container isn't on to show it, the reminder popup asks instead.
function checkBreak() {
  const b = breakNow();
  if (!b || b.phase !== 'due' || reminder || check || tracker.away) return;
  if (tracker.pauses.size) return;
  // Insights shows it, when it's on screen; otherwise the popup asks (again every 15 minutes).
  const insights = JSON.stringify((state.settings.flex && state.settings.flex.tree) || {}).includes('"insights"');
  if (insights && flexOn && win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) return;
  const id = `break:${state.breakTimer.day}:${state.breakTimer.anchor || ''}:${state.breakTimer.snoozeUntil || ''}:${Math.floor(Date.now() / (15 * 60e3))}`;
  if (remindFired(id)) return;
  setReminder({ id, kind: 'break', title: 'Take a break' });
}

// Quality reminders (Flex's Quality box): when one is due, the reminder popup
// asks too, in the style picked for reminders. Again every 15 minutes until done.
function checkQuality() {
  if (light() || !feat('reminders') || reminder || check || tracker.away || tracker.pauses.size) return;
  const f = state.settings.flex || {};
  if (!JSON.stringify(f.tree || {}).includes('"quality"')) return;
  const now = Date.now();
  const done = f.qdone || {};
  for (const x of Quality.status({ opts: (f.opts || {}).quality, done, sessions: state.sessions, open: state.open, now })) {
    if (!x.due) continue;
    const id = `quality:${x.id}:${done[x.id] || localDate()}:${Math.floor(now / (15 * 60e3))}`;
    if (remindFired(id)) continue;
    // "Time for a walk"; below it (not on the top bar) one short way of saying it.
    return setReminder({ id, kind: 'quality', qid: x.id, title: 'Time for ' + x.thing, line: Quality.isCustomId(x.id) ? '' : x.tip });
  }
}

// ---------- reminders: a planned block starts / the running task runs over ----------

let reminder = null; // { id, kind: 'block' | 'over', taskId, title, goal, overMs }
let toastWin = null;

// The reminder shows as a small popup in the bottom-right of the main monitor.
// It never takes focus; it closes when answered, or by itself after 3 minutes.
let toastTimer = null;
function setReminder(r) {
  reminder = r;
  const wa = screen.getPrimaryDisplay().workArea;
  const style = state.settings.popupStyle || 'corner';
  const [W, H] = style === 'bar' ? [620, 52] : style === 'center' ? [440, 150] : [380, 118];
  const x = style === 'corner' ? wa.x + wa.width - W - 16 : wa.x + Math.round((wa.width - W) / 2);
  const y = style === 'corner' ? wa.y + wa.height - H - 16 : style === 'bar' ? wa.y + 14 : wa.y + Math.round((wa.height - H) / 2.4);
  const bounds = { x, y, width: W, height: H };
  r = { ...r, style, sound: Sounds.forKind(state.settings.sounds, r.kind) }; // Settings → Sounds
  const send = () => {
    if (!toastWin || toastWin.isDestroyed()) return;
    toastWin.webContents.send('toast', r);
    // Shown as is: fading the window's opacity breaks its see-through corners on
    // Windows (a black box round the pill); the page animates itself in instead.
    if (!toastWin.isVisible()) setTimeout(() => !toastWin.isDestroyed() && toastWin.showInactive(), 30);
  };
  if (toastWin && !toastWin.isDestroyed()) {
    toastWin.setBounds(bounds);
    send();
  } else {
    toastWin = new BrowserWindow({
      ...bounds,
      frame: false,
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      transparent: true, // rounded / pill shapes without square corners
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    toastWin.setAlwaysOnTop(true, 'pop-up-menu');
    toastWin.on('closed', () => (toastWin = null));
    toastWin.webContents.once('did-finish-load', send);
    toastWin.loadFile(path.join(__dirname, 'toast.html'));
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => reminder && reminder.id === r.id && answerReminder('dismiss'), 3 * 60e3);
  return r;
}
function closeToast() {
  clearTimeout(toastTimer);
  if (toastWin && !toastWin.isDestroyed()) toastWin.hide();
}
function remindFired(id) {
  const day = localDate();
  if (state.remindFired.date !== day) state.remindFired = { date: day, ids: [] };
  return state.remindFired.ids.includes(id);
}
function checkReminders() {
  if (light() || !feat('reminders') || reminder || check || tracker.away || tracker.pauses.size) return;
  const now = Date.now();
  const cur = state.current && !isHold(state.current) ? state.current : null;
  const cm = cur && state.taskMeta[cur.key];
  if (state.settings.remindOver !== false && cm && cm.goal && now >= Date.parse(cm.goal)) {
    const slot = Math.floor((now - Date.parse(cm.goal)) / (15 * 60e3)); // again every 15 minutes
    const id = `over:${cur.key}:${cm.goal}:${slot}`;
    if (!remindFired(id)) return setReminder({ id, kind: 'over', taskId: cur.googleId, title: cur.title, goal: cm.goal, overMs: now - Date.parse(cm.goal), added: cm.added || 0, planMins: cm.plan ? cm.plan.mins : 0 });
  }
  if (state.settings.remindBlocks !== false)
    for (const t of today.open) {
      const p = state.taskMeta['g:' + t.id] && state.taskMeta['g:' + t.id].plan;
      if (!p || (cur && cur.googleId === t.id)) continue;
      const start = Date.parse(p.start);
      const id = `block:${t.id}:${p.start}`;
      if (now >= start && now - start < 10 * 60e3 && !remindFired(id)) return setReminder({ id, kind: 'block', taskId: t.id, title: t.title, curTitle: cur && cur.googleId ? cur.title : null });
    }
}

ipcMain.handle('reminder:act', (_e, action) => answerReminder(action));
async function answerReminder(action) {
  const r = reminder;
  reminder = null;
  closeToast();
  if (!r) return snapshot();
  remindFired(r.id);
  state.remindFired.ids.push(r.id);
  store.save(state);
  if (r.kind === 'quality') {
    // Done: it starts filling again (as a click on it in the Quality box does).
    if (action === 'done') {
      const f = state.settings.flex || {};
      state.settings.flex = { ...f, qdone: { ...(f.qdone || {}), [r.qid]: new Date().toISOString() } };
      store.save(state);
    }
    push();
    return snapshot();
  }
  if (r.kind === 'conflict') {
    if (action === 'plan') openSetupWindow(!r.day || r.day === localDate() ? 'today' : 'week');
    push();
    return snapshot();
  }
  if (r.kind === 'break') {
    if (action === 'start') takeBreak();
    else if (action === 'extend') state.breakTimer = Breaks.snooze(state.breakTimer, Date.now());
    store.save(state);
    push();
    return snapshot();
  }
  if (action === 'plan') openSetupWindow('today');
  else if ((action === 'start' || action === 'doneStart') && client) {
    // Done & start: the task you were on is finished, then the planned one begins.
    const prev = state.current;
    if (action === 'doneStart' && prev && prev.googleId && !isHold(prev) && state.google.listId)
      completeNow(prev.googleId);
    const t = today.open.find((x) => x.id === r.taskId);
    const was = idleBefore();
    if (t) tracker.setCurrent({ key: 'g:' + t.id, title: t.title, googleId: t.id });
    if (t) pullPlanToNow(t.id);
    if (t) offerClaim(was);
  } else if (action === 'done' && client && state.google.listId) completeNow(r.taskId); else if (action === 'extend') extendCurrent(15);
  else if (action === 'extend30') extendCurrent(30);
  else if (action === 'wrap') extendCurrent(10);
  push();
  return snapshot();
}

// Items (Google subtasks) on a task: add, tick, rename, delete.
function setItemDone(parentId, itemId, done) {
  for (const t of [...today.open, ...today.done]) if (t.id === parentId) t.items = (t.items || []).map((x) => (x.id === itemId ? { ...x, done } : x));
  const status = done ? 'completed' : 'needsAction';
  const h = holds.set(itemId, { status });
  const lst = listFor(parentId);
  toGoogle((c) => c.patch(lst, rid(itemId), done ? { status } : { status, completed: null }), h.sent, h.failed);
}
// A new subtask, last on its task: here at once, Google in the queue. Returns its id for now.
function addItem(parentId, value) {
  const listId = listFor(parentId);
  const t = today.open.find((x) => x.id === parentId) || today.done.find((x) => x.id === parentId);
  const last = t && t.items.length ? t.items[t.items.length - 1].id : undefined;
  const title = String(value).trim().slice(0, 1024);
  const tmp = 'tmp-item-' + Date.now().toString(36) + '-' + tmpN++;
  const p = { parent: parentId, id: tmp, title, at: Infinity };
  pendingItems.set(tmp, p);
  if (t) t.items = [...t.items, { id: tmp, title, done: false }];
  toGoogle(
    async (c) => {
      const after = last && !String(rid(last)).startsWith('tmp-') ? rid(last) : undefined;
      const made = await c.insert(listId, { title }, after, rid(parentId));
      realIds.set(tmp, made.id);
      p.id = made.id;
      p.at = Date.now();
      holds.rename(tmp, made.id);
      if (pendingGone.has(tmp)) pendingGone.set(made.id, pendingGone.get(tmp));
      if (state.taskMeta['i:' + tmp]) (state.taskMeta['i:' + made.id] = state.taskMeta['i:' + tmp]), delete state.taskMeta['i:' + tmp];
      for (const x of [...today.open, ...today.done]) if (x.items) x.items = x.items.map((y) => (y.id === tmp ? { ...y, id: made.id } : y));
      push();
    },
    null,
    () => pendingItems.delete(tmp)
  );
  return tmp;
}
ipcMain.handle('item:action', async (_e, rawParent, action, itemId, value) => {
  const parentId = rid(rawParent);
  if (!client || !state.google.listId) return snapshot();
  const listId = listFor(parentId);
  const t = today.open.find((x) => x.id === parentId) || today.done.find((x) => x.id === parentId);
  if (typeof itemId === 'string') itemId = rid(itemId);
  // Here at once, held until Google has it (like tasks: holds.js).
  const setItem = (fn) => t && (t.items = t.items.map((x) => (x.id === itemId ? { ...x, ...fn(x) } : x)));
  {
    if (action === 'add' && String(value || '').trim()) {
      addItem(parentId, value);
    } else if (action === 'toggle') {
      const it = t && t.items.find((x) => x.id === itemId);
      setItemDone(parentId, itemId, !(it && it.done));
    } else if (action === 'rename' && String(value || '').trim()) {
      const title = String(value).trim();
      setItem(() => ({ title }));
      const h = holds.set(itemId, { title });
      toGoogle((c) => c.patch(listId, rid(itemId), { title }), h.sent, h.failed);
    } else if (action === 'delete') {
      if (t) t.items = t.items.filter((x) => x.id !== itemId);
      pendingGone.set(itemId, Infinity);
      const gone = (until) => () => [itemId, rid(itemId)].forEach((k) => (until ? pendingGone.set(k, Date.now() + until) : pendingGone.delete(k)));
      toGoogle((c) => c.remove(listId, rid(itemId)).catch((e) => (/not found|404|deleted/i.test(e.message) ? null : Promise.reject(e))), gone(60e3), gone(0));
    }
    else if (action === 'move' && t) {
      // Reorder: here at once, Google in the queue (value: the step it follows; none = first).
      const it = t.items.find((x) => x.id === itemId);
      if (value) value = rid(value);
      const prev = value ? t.items.find((x) => x.id === value) : null;
      if (!it || (value && !prev)) return snapshot();
      const rest = t.items.filter((x) => x !== it);
      rest.splice(prev ? rest.indexOf(prev) + 1 : 0, 0, it);
      t.items = rest;
      const ids = rest.map((x) => x.id);
      const order = { ids, at: Infinity };
      pendingItemOrder.set(parentId, order);
      push();
      toGoogle((c) => c.move(listId, rid(itemId), value ? rid(value) : undefined, rid(parentId)), () => (order.at = Date.now()));
      return snapshot();
    } else if (action === 'mins') {
      // A time for this item: local only (Google subtasks have no duration).
      const n = Math.round(+value);
      if (n > 0 && n <= 480) state.taskMeta['i:' + itemId] = { mins: n };
      else delete state.taskMeta['i:' + itemId];
      store.save(state);
      push();
      return snapshot();
    }
  }
  push();
  return snapshot();
});

// Day structure: times as "HH:MM", ranges kept only if they make sense.
function cleanStructure(d) {
  if (!d) return null;
  const hm = (v) => (/^\d{2}:\d{2}$/.test(v) ? v : null);
  const ranges = (list) =>
    (Array.isArray(list) ? list : []).map(([a, b]) => [hm(a), hm(b)]).filter(([a, b]) => a && b && a < b).slice(0, 8);
  // Work blocks may carry an accent: [from, to, tint].
  const TINTS = ['sage', 'sky', 'amber', 'rose', 'violet'];
  const work = (list) =>
    (Array.isArray(list) ? list : [])
      .map(([a, b, c]) => (TINTS.includes(c) ? [hm(a), hm(b), c] : [hm(a), hm(b)]))
      .filter(([a, b]) => a && b && a < b)
      .slice(0, 16);
  // Breaks from older versions become gaps between work blocks.
  const blocks = (t, from, to) => work(planning.foldBreaks({ start: from, end: to, work: work(t.work), breaks: ranges(t.breaks) }));
  // Fixed: named, timed commitments (a review, a call) — [from, to, name].
  const fixed = (list) =>
    (Array.isArray(list) ? list : []).map(([a, b, n]) => [hm(a), hm(b), String(n || '').trim().slice(0, 30)]).filter(([a, b]) => a && b && a < b).slice(0, 8);
  const start = hm(d.start) || '09:00';
  const e0 = hm(d.end) || '17:30';
  const end = e0 > start ? e0 : '17:30';
  // More day types (Weekend…), which type each weekday is, and dates set apart.
  const types = (Array.isArray(d.types) ? d.types : [])
    .filter((t) => t && /^[\w-]{1,20}$/.test(t.id) && t.id !== 'base' && t.id !== 'off')
    .slice(0, 6)
    .map((t) => {
      const ts = hm(t.start) || start;
      const te = hm(t.end) || end;
      const to = te > ts ? te : end;
      return { id: t.id, name: String(t.name || 'Day').trim().slice(0, 24) || 'Day', start: ts, end: to, work: blocks(t, ts, to), fixed: fixed(t.fixed) };
    });
  const refs = new Set(['base', 'off', ...types.map((t) => t.id)]);
  const week = Array.isArray(d.week) && d.week.length === 7 ? d.week.map((r) => (refs.has(r) ? r : 'base')) : [0, 1, 2, 3, 4, 5, 6].map((i) => (i === 0 || i === 6 ? (d.weekends ? 'base' : 'off') : 'base'));
  const old = localDate(new Date(Date.now() - 2 * 86400e3));
  const dates = {};
  for (const [k, r] of Object.entries(d.dates || {}).slice(0, 80)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && k >= old && refs.has(r)) dates[k] = r;
  return { start, end, work: blocks(d, start, end), fixed: fixed(d.fixed), weekends: week[0] !== 'off' || week[6] !== 'off', types, week, dates };
}

// Task details from Setup: title and notes go to Google; length and repeat stay here.
// The pattern a repeating task's future copies follow lives in m.base
// (Plan.patternAfter). It only changes when you plan it for the first time or
// answer "This and following", never because this one was started late or moved.
const hmOf = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const planAs = (p) => (p ? { at: hmOf(new Date(p.start)), mins: p.mins, day: localDate(new Date(p.start)) } : null);
const scopes = new Map(); // task id -> 'one' | 'all': the answer for the edit about to come
function keepPattern(id, was, now = false) {
  const m = state.taskMeta['g:' + id];
  if (m && m.repeat && m.plan) m.base = planning.patternAfter(m.base, planAs(was), planAs(m.plan), { all: scopes.get(id) === 'all', now });
  scopes.delete(id);
}
// Every planned repeating task has its pattern saved before anything can move it.
function keepPatterns() {
  for (const m of Object.values(state.taskMeta || {})) {
    if (!m || !m.repeat || !m.plan || (m.base && m.base.day)) continue;
    const p = planAs(m.plan);
    m.base = { ...p, ...(m.base || {}), at: (m.base && m.base.at) || p.at, mins: (m.base && m.base.mins) || p.mins };
  }
}
ipcMain.handle('task:repeatScope', (_e, id, scope) => {
  const m = state.taskMeta['g:' + id];
  if (!m || !m.repeat) return snapshot();
  if (scope === 'all' || scope === 'one') scopes.set(id, scope);
  else scopes.delete(id); // the edit was cancelled
  return snapshot();
});

// The longest a planned task can get, up to `mins`, without squeezing another
// block (or itself) or pushing one off its day.
function roomFor(id, mins) {
  const m = state.taskMeta['g:' + id];
  const day = localDate(new Date(m.plan.start));
  const wd = fitOn() && workDay(day);
  if (!wd || mins <= m.plan.mins) return mins;
  const [y, mo, d] = day.split('-').map(Number);
  const dayEnd = new Date(y, mo - 1, d + 1).getTime();
  const from = day === localDate() ? Date.now() : -Infinity;
  for (let len = mins; len > m.plan.mins; len -= 5) {
    const blocks = planBlocks(day).map((x) => (x.id === id ? { ...x, b: x.a + len * 60e3 } : x));
    const at = new Map(planning.oneColumn(blocks, id, dayEnd).map((x) => [x.id, x.a]));
    const placed = blocks.map((x) => (at.has(x.id) ? { ...x, a: at.get(x.id), b: at.get(x.id) + x.b - x.a } : x));
    const r = planning.fitWork(placed, wd.windows, wd.busy, from, 30 * 60e3);
    if (!r.off.length && r.moved.every((v) => v.len >= placed.find((x) => x.id === v.id).b - placed.find((x) => x.id === v.id).a)) return len;
  }
  return m.plan.mins;
}

// patch.also: ids of its duplicates that get the same name / length, earliest
// planned first. Those only grow as far as their day has room.
ipcMain.handle('task:detail', async (_e, rawId, patch) => {
  const { also, ...own } = patch;
  editDetail(rawId, own);
  const start = (id) => Date.parse(((state.taskMeta['g:' + id] || {}).plan || {}).start) || Infinity;
  const ids = (Array.isArray(also) ? also : []).map(rid).filter((id) => id !== rid(rawId) && today.open.some((t) => t.id === id));
  const shared = {};
  for (const k of ['title', 'mins']) if (k in own) shared[k] = own[k];
  for (const id of ids.sort((a, b) => start(a) - start(b))) editDetail(id, shared, true);
  push();
  return snapshot();
});
function editDetail(rawId, patch, copy = false) {
  const id = rid(rawId);
  const key = 'g:' + id;
  const meta = (state.taskMeta[key] = { ...(state.taskMeta[key] || {}) });
  if ('repeat' in patch) {
    if (['daily', 'weekdays', 'weekly'].includes(patch.repeat)) meta.repeat = patch.repeat;
    else if (patch.repeat && typeof patch.repeat === 'object') meta.repeat = planning.normalize(patch.repeat, localDate());
    else delete meta.repeat;
    // A new rule counts from this one's day; its time stays what it was.
    if (!meta.repeat) delete meta.base;
    else if (meta.plan) meta.base = { ...planAs(meta.plan), ...(meta.base || {}), day: localDate(new Date(meta.plan.start)) };
  }
  // "This one": the next copies keep the old name and length. "All": they get the new ones.
  const scope = scopes.get(id);
  scopes.delete(id);
  if (meta.repeat && scope) {
    const t = today.open.find((x) => x.id === id);
    const b = { ...(meta.base || {}) };
    if (typeof patch.title === 'string' && patch.title.trim()) {
      if (scope === 'all') delete b.title;
      else if (!b.title && t) b.title = t.title;
    }
    if ('mins' in patch) b.mins = scope === 'all' ? Math.min(Math.max(Math.round(+patch.mins / 5) * 5 || 30, 10), 12 * 60) : b.mins || meta.mins;
    meta.base = b;
  }
  if ('mins' in patch) {
    let mins = Math.min(Math.max(Math.round(+patch.mins / 5) * 5 || 30, 10), 12 * 60);
    meta.mins = mins;
    plannedByHand(id);
    if (meta.plan) {
      if (copy) mins = roomFor(id, mins);
      meta.plan.mins = mins;
      meta.goal = new Date(Date.parse(meta.plan.start) + mins * 60e3).toISOString();
      settleDay(localDate(new Date(meta.plan.start)), id);
    }
  }
  store.save(state);
  // Another list (only between the lists shown).
  if (typeof patch.list === 'string' && isShownList(patch.list)) moveToList(rawId, patch.list);
  const body = {};
  if (typeof patch.title === 'string' && patch.title.trim()) body.title = patch.title.trim().slice(0, 1024);
  if (typeof patch.notes === 'string') body.notes = patch.notes.slice(0, 8000);
  if (Object.keys(body).length) {
    editTask(id, body);
    if (body.title && state.current && state.current.googleId === id) tracker.setCurrent({ ...state.current, title: body.title });
  }
}

// Duplicate a task n times (same title, notes, date, length and repeat; not
// placed on the calendar). Copies go right after the original.
ipcMain.handle('task:duplicate', async (_e, id, raw) => {
  const n = Math.min(Math.max(Math.round(+raw) || 1, 1), 20);
  const t = today.open.find((x) => x.id === id);
  if (!t || !client || !state.google.listId) return { error: 'Task not found.' };
  const m = state.taskMeta['g:' + id] || {};
  let previous = id;
  // Copies and their original know each other, to be edited together later.
  const dup = m.dup || 'd' + Date.now().toString(36);
  state.taskMeta['g:' + id] = { ...m, dup };
  for (let i = 0; i < n; i++) {
    const c = addLocally({ title: t.title, notes: t.notes || '', due: t.due, list: listFor(id) }, { after: previous });
    previous = c.id;
    const meta = { dup };
    if (m.mins) meta.mins = m.mins;
    if (m.repeat) meta.repeat = m.repeat;
    state.taskMeta['g:' + c.id] = meta;
  }
  store.save(state);
  push();
  return { ok: true };
});

// Ctrl + Duplicate: one copy at once, same name and length, right under the
// original on the calendar: the first free stretch after it (from now on, today),
// shortened if that's too small. Nothing else moves. With no room left that day,
// or an unplanned original, the copy has no time. It doesn't repeat.
function quickDuplicate(rawId) {
  const id = rid(rawId);
  const t = today.open.find((x) => x.id === id);
  if (!t || !client || !state.google.listId) return { error: 'Task not found.' };
  const m = (state.taskMeta['g:' + id] = state.taskMeta['g:' + id] || {});
  m.dup = m.dup || 'd' + Date.now().toString(36);
  const mins = (m.plan && m.plan.mins) || m.mins || 30;
  const meta = { dup: m.dup, mins };
  for (const k of ['type', 'typeBy', 'category']) if (m[k]) meta[k] = m[k];
  let due = t.due ? String(t.due).slice(0, 10) : null;
  if (m.plan) {
    const s = new Date(m.plan.start);
    const past = localDate(s) < localDate();
    const day = past ? localDate() : localDate(s);
    const [y, mo, d] = day.split('-').map(Number);
    const now = Math.ceil(Date.now() / (5 * 60e3)) * 5 * 60e3;
    const end = s.getTime() + m.plan.mins * 60e3;
    const wd = workDay(day);
    const windows = fitOn() && wd ? wd.windows : [[new Date(y, mo - 1, d).getTime(), new Date(y, mo - 1, d + 1).getTime()]];
    const breaks = (state.breaks || []).map((b) => [Date.parse(b.start), Date.parse(b.start) + b.mins * 60e3]);
    const at = planning.fitAfter(day === localDate() ? Math.max(end, now) : end, mins * 60e3, windows, [...planBlocks(day).map((x) => [x.a, x.b]), ...(wd ? wd.busy : breaks)], 15 * 60e3);
    due = day;
    if (at) {
      const len = Math.max(5, Math.floor(at.len / (5 * 60e3)) * 5);
      meta.plan = { start: new Date(at.a).toISOString(), mins: len };
      meta.goal = new Date(at.a + len * 60e3).toISOString();
    }
  }
  const c = addLocally({ title: t.title, notes: t.notes || '', due, list: listFor(id) }, { after: id });
  state.taskMeta['g:' + c.id] = meta;
  store.save(state);
  push();
  return { ok: true };
}

// ---------- Saved: days and groups of tasks to use again (src/saved.js) ----------
// On a day it's picked for, its tasks are added at once; on the weekdays it
// repeats, today's and tomorrow's are (later days show as faint previews).
// Copies are ordinary tasks that remember where they came from (meta.saved),
// so taking a day off, or editing what's saved, finds the ones still to come.
const nextDayKey = () => {
  const [y, m, d] = localDate().split('-').map(Number);
  return localDate(new Date(y, m - 1, d + 1, 12));
};
const atOn = (day, hhmm) => {
  const [y, mo, d] = day.split('-').map(Number);
  return new Date(y, mo - 1, d, +hhmm.slice(0, 2), +hhmm.slice(3, 5));
};
// Everything set for a day as { t, m, at }: planned on it, or dated it without a time.
const withPlan = (t) => {
  const m = state.taskMeta['g:' + t.id] || {};
  return { t, m, at: m.plan ? hmOf(new Date(m.plan.start)) : null };
};
const tasksOn = (day) => [...today.open, ...today.done].filter((t, i, all) => taskDay(t) === day && all.findIndex((x) => x.id === t.id) === i).map(withPlan);
function savedItem({ t, m, at }) {
  const im = (id) => (state.taskMeta['i:' + id] || {}).mins || null;
  return { title: t.title, notes: t.notes, at, mins: (m.plan && m.plan.mins) || m.mins || 30, steps: (t.items || []).map((x) => ({ title: x.title, mins: im(x.id) })), type: m.type, typeBy: m.typeBy, category: m.category, pinned: m.pinned, list: t.list };
}
function planCopy(meta, day, at, mins) {
  const start = atOn(day, at);
  meta.plan = { start: start.toISOString(), mins };
  meta.goal = new Date(start.getTime() + mins * 60e3).toISOString();
}
// Add items to a day at their times, except the ones it has already.
// from: skip what would be over by then (ms).
function layItems(s, items, day, { from = 0, quiet = false } = {}) {
  const have = tasksOn(day).map(({ t, at }) => ({ title: t.title, at }));
  // A repeating task that lands there by itself counts too.
  for (const t of today.open) {
    const m = state.taskMeta['g:' + t.id];
    if (m && m.repeat && m.base && m.base.day && taskDay(t) < day && planning.repeatsOn(m.base.day, m.repeat, day)) have.push({ title: m.base.title || t.title, at: m.base.at || null });
  }
  const placed = [];
  for (const it of Saved.missing(items, have)) {
    if (it.at && atOn(day, it.at).getTime() + it.mins * 60e3 <= from) continue;
    const t = addLocally({ title: it.title, notes: it.notes, due: day, list: isShownList(it.list) ? it.list : undefined });
    const meta = { mins: it.mins, saved: { id: s.id, item: it.id, day } };
    for (const k of ['type', 'typeBy', 'category', 'pinned']) if (it[k]) meta[k] = it[k];
    if (it.at) planCopy(meta, day, it.at, it.mins), placed.push(t.id);
    state.taskMeta['g:' + t.id] = meta;
    for (const x of it.steps || []) {
      const id = addItem(t.id, x.title);
      if (x.mins) state.taskMeta['i:' + id] = { mins: x.mins };
    }
  }
  if (placed.length) settleDay(day, placed, false, { quiet });
}
// Its copies on a day that are still there and not started or done.
const copiesOf = (s, day, itemId) =>
  today.open.filter((t) => {
    const x = (state.taskMeta['g:' + t.id] || {}).saved;
    return x && x.id === s.id && x.day === day && (!itemId || x.item === itemId) && taskDay(t) === day && !(state.current && state.current.googleId === t.id);
  });
const takeOff = (s, day, itemId) => copiesOf(s, day, itemId).forEach((t) => deleteNow(t.id));

// After each sync: the ones that repeat go on today and tomorrow, once.
function runSaved() {
  if (!client || !state.google.listId || !(state.saved || []).length) return;
  let n = 0;
  for (const s of state.saved) {
    Saved.prune(s, localDate(new Date(Date.now() - 3 * 86400e3)));
    for (const day of [localDate(), nextDayKey()])
      if (Saved.runsOn(s, day)) (s.laid[day] = 'repeat'), layItems(s, s.items, day, { quiet: true }), n++;
  }
  if (n) store.save(state);
}

// What changed in a saved task, on its copies from tomorrow on. One you've
// since changed yourself keeps your change.
function editCopies(s, was, now) {
  for (const day of Object.keys(s.laid).filter((d) => d > localDate()).sort())
    for (const t of copiesOf(s, day, was.id)) {
      const m = state.taskMeta['g:' + t.id];
      if (now.title !== was.title && t.title === was.title) editTask(t.id, { title: now.title });
      const at = m.plan ? hmOf(new Date(m.plan.start)) : null;
      const mins = (m.plan && m.plan.mins) || m.mins;
      if ((now.at === was.at || at !== was.at) && (now.mins === was.mins || mins !== was.mins)) continue;
      const len = mins === was.mins ? now.mins : mins;
      const when = at === was.at ? now.at : at;
      m.mins = len;
      if (when) planCopy(m, day, when, len), settleDay(day, t.id, false, { quiet: true });
      else delete m.plan, delete m.goal;
    }
}

const justOn = new Map(); // `id day` -> when a tap put it on today, so a second tap takes it back
ipcMain.handle('saved:act', (_e, action, id, v = {}) => {
  const list = state.saved;
  const s = list.find((x) => x.id === id);
  const day = v && /^\d{4}-\d{2}-\d{2}$/.test(v.day || '') ? v.day : null;
  const ready = !!client && !!state.google.listId && !!today.syncedAt;
  if (action === 'new') {
    // A day, the tasks picked, or nothing yet.
    const ids = Array.isArray(v.ids) ? v.ids.map(rid) : null;
    const from = ids ? today.open.filter((t) => ids.includes(t.id)).map(withPlan) : day ? tasksOn(day) : [];
    list.push(Saved.make(list, v.name, from.map(savedItem)));
  } else if (!s) return snapshot();
  else if (action === 'name' && String(v.name || '').trim()) s.name = String(v.name).trim().slice(0, 40);
  else if (action === 'add' && s.items.length < Saved.MAX) {
    const it = Saved.cleanItem({ title: v.title });
    if (!it) return snapshot();
    s.items = Saved.byTime([...s.items, it]);
    if (ready) for (const [d, how] of Object.entries(s.laid)) if (d > localDate() && how !== 'off') layItems(s, [it], d, { quiet: true });
  } else if (action === 'edit') {
    const was = s.items.find((x) => x.id === v.item);
    const now = was && Saved.cleanItem({ ...was, ...v.set });
    if (!now) return snapshot();
    s.items = Saved.byTime(s.items.map((x) => (x === was ? now : x)));
    if (ready) editCopies(s, was, now);
  } else if (action === 'drop') {
    s.items = s.items.filter((x) => x.id !== v.item);
    if (ready) for (const d of Object.keys(s.laid)) if (d > localDate()) takeOff(s, d, v.item);
  } else if (action === 'weekday' && ready && Number.isInteger(v.weekday)) {
    const on = !s.days.includes(v.weekday);
    s.days = on ? [...s.days, v.weekday].sort() : s.days.filter((x) => x !== v.weekday);
    const d0 = localDate();
    const mine = `${s.id} ${d0}`;
    if (on) {
      // On today's own weekday: what's left of today.
      if (Saved.runsOn(s, d0)) (s.laid[d0] = 'repeat'), layItems(s, s.items, d0, { from: Date.now() }), justOn.set(mine, Date.now());
      runSaved();
    } else
      for (const [d, how] of Object.entries(s.laid)) {
        if (how === 'date' || Saved.weekday(d) !== v.weekday) continue;
        if (d > d0 || (d === d0 && Date.now() - (justOn.get(mine) || 0) < 5 * 60e3)) takeOff(s, d), delete s.laid[d];
      }
  } else if (action === 'date' && ready && day && day >= localDate()) {
    if (v.on) (s.laid[day] = 'date'), layItems(s, s.items, day);
    else {
      takeOff(s, day);
      if (s.days.includes(Saved.weekday(day))) s.laid[day] = 'off';
      else delete s.laid[day];
    }
  } else if (action === 'remove') {
    // The days you picked keep their tasks; the ones it repeats on from tomorrow go.
    if (ready) for (const [d, how] of Object.entries(s.laid)) if (d > localDate() && how === 'repeat') takeOff(s, d);
    state.saved = list.filter((x) => x !== s);
  }
  store.save(state);
  push();
  return snapshot();
});

ipcMain.handle('type:set', (_e, id, typeRef, copy) => setType(id, typeRef, copy));
ipcMain.handle('task:quickDuplicate', (_e, id) => quickDuplicate(id));

// ---------- Several tasks at once (Planner: Ctrl + click, then right-click) ----------
// Put tasks on a day: [{ id, at }], at 'HH:MM' or null (no time). They keep the
// times asked for and what's in their way moves. Repeating ones: just this one.
function placeOn(day, list) {
  const before = dayBlocks(day);
  const placed = [];
  for (const { id, at } of list) {
    if (!at) {
      setDue(id, day);
      continue;
    }
    const m = (state.taskMeta['g:' + id] = { ...(state.taskMeta['g:' + id] || {}) });
    const was = m.plan;
    planCopy(m, day, at, (was && was.mins) || m.mins || 30);
    keepPattern(id, was);
    plannedByHand(id);
    placed.push(id);
  }
  if (!placed.length) return;
  settleDay(day, placed, false, { before });
  for (const id of placed) {
    const t = today.open.find((x) => x.id === id);
    if (!state.taskMeta['g:' + id].plan || t.due === day) continue; // no room left: it came off the calendar
    followDue(id);
    editTask(id, { due: day });
  }
}
// To a list, in the order they're in: after `previous` (null: first), or, with
// none given, at its end, leaving the ones already there where they are.
function placeAll(ids, list, previous) {
  if (!isShownList(list)) return;
  let prev = previous;
  if (previous === undefined) {
    ids = ids.filter((id) => listFor(id) !== list);
    prev = (today.open.filter((t) => listFor(t.id) === list).pop() || {}).id || null;
  }
  for (const id of ids) placeTask(id, list, prev), (prev = id);
}
const BULK = {
  day: (ids, { day }) => {
    if (!day) return ids.forEach((id) => setDue(id, null));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < localDate()) return;
    const at = (id) => withPlan({ id }).at;
    placeOn(day, ids.filter((id) => taskDay(today.open.find((t) => t.id === id)) !== day).map((id) => ({ id, at: at(id) })));
  },
  // One after another from a time. Past midnight: that day, without a time.
  time: (ids, { day, at }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < localDate() || !/^\d{2}:\d{2}$/.test(at)) return;
    let t = atOn(day, at).getTime();
    placeOn(
      day,
      ids.map((id) => {
        const m = state.taskMeta['g:' + id] || {};
        const s = new Date(t);
        t += ((m.plan && m.plan.mins) || m.mins || 30) * 60e3;
        return { id, at: localDate(s) === day ? hmOf(s) : null };
      })
    );
  },
  unplan: (ids) => {
    for (const id of ids) {
      const m = state.taskMeta['g:' + id];
      plannedByHand(id);
      if (m) delete m.plan, delete m.goal;
    }
  },
  mins: (ids, { mins }) => ids.forEach((id) => editDetail(id, { mins })),
  repeat: (ids, { repeat }) => ids.forEach((id) => editDetail(id, { repeat })),
  type: (ids, { type }) => ids.forEach((id) => setType(id, type)),
  pinned: (ids, { pinned }) => {
    for (const id of ids) {
      const m = (state.taskMeta['g:' + id] = state.taskMeta['g:' + id] || {});
      if (pinned) m.pinned = true;
      else delete m.pinned;
    }
  },
  list: (ids, { list, previous }) => placeAll(ids, list, typeof previous === 'string' ? rid(previous) : previous),
  // A moment apart, so they keep one order in Done.
  done: (ids) => {
    const t = Date.now() - ids.length;
    ids.forEach((id, i) => completeNow(id, new Date(t + i).toISOString()));
  },
  duplicate: (ids) => ids.forEach(quickDuplicate),
  archive: (ids) => ids.forEach(archiveTask),
  // following: repeating ones go for good; else they skip to their next date.
  delete: (ids, { following }) => ids.forEach((id) => (!following && (state.taskMeta['g:' + id] || {}).repeat && skipRepeat(id)) || deleteNow(id)),
};
ipcMain.handle('tasks:bulk', (_e, rawIds, action, v) => {
  const want = new Set((Array.isArray(rawIds) ? rawIds : []).map(rid));
  const ids = today.open.map((t) => t.id).filter((id) => want.has(id));
  if (client && state.google.listId && ids.length && Object.hasOwn(BULK, action)) {
    batching = true;
    try {
      BULK[action](ids, v || {});
    } finally {
      batching = false;
    }
    store.save(state);
  }
  push();
  return snapshot();
});

// Split a planned task around a gap (a break, or between work blocks): it
// keeps the part before `cut`, and a same-name copy (so it counts 1/2, 2/2)
// takes the rest from `resume`. Both can then be edited on their own.
ipcMain.handle('task:split', (_e, id, cutIso, resumeIso) => {
  const t = today.open.find((x) => x.id === id);
  const m = state.taskMeta['g:' + id];
  if (!t || !m || !m.plan || !client || !state.google.listId) return { error: 'Task not found.' };
  const start = Date.parse(m.plan.start);
  const cut = Date.parse(cutIso);
  const resume = Date.parse(resumeIso);
  const first = Math.round((cut - start) / 60e3);
  const rest = m.plan.mins - first;
  if (Number.isNaN(cut) || Number.isNaN(resume) || resume < cut || first < 5 || rest < 5) return { error: 'Nothing to split.' };
  return splitInto(t, m, [{ start: m.plan.start, mins: first }, { start: resumeIso, mins: rest }]);
});
// Stretched across something in the way (a drag held there): the parts asked
// for, [{ start, mins }], the first one where the task already starts.
ipcMain.handle('task:splitOver', (_e, rawId, parts) => {
  const id = rid(rawId);
  const t = today.open.find((x) => x.id === id);
  const m = state.taskMeta['g:' + id];
  const ok = (p) => p && !Number.isNaN(Date.parse(p.start)) && p.mins >= 5 && p.mins <= 24 * 60;
  if (!t || !m || !m.plan || !client || !state.google.listId) return snapshot();
  if (Array.isArray(parts) && parts.length > 1 && parts.length <= 12 && parts.every(ok) && Date.parse(parts[0].start) === Date.parse(m.plan.start)) splitInto(t, m, parts);
  return snapshot();
});
// The task takes the first part; a same-name copy takes each of the others.
// Instant: they show under temporary ids; Google catches up in the queue.
function splitInto(t, m, parts) {
  const day = localDate(new Date(parts[0].start));
  const before = dayBlocks(day);
  const end = (p) => new Date(Date.parse(p.start) + p.mins * 60e3).toISOString();
  const ids = [t.id];
  for (const p of parts.slice(1)) {
    const start = new Date(p.start);
    const c = addLocally({ title: t.title, notes: t.notes || '', due: localDate(start), list: listFor(t.id) }, { after: ids[ids.length - 1] });
    const copy = { plan: { start: start.toISOString(), mins: p.mins }, goal: end(p), mins: p.mins };
    for (const k of ['category', 'type', 'typeBy']) if (m[k]) copy[k] = m[k];
    state.taskMeta['g:' + c.id] = copy;
    ids.push(c.id);
  }
  plannedByHand(t.id);
  m.plan = { ...m.plan, mins: parts[0].mins };
  m.goal = end(parts[0]);
  if (m.mins) m.mins = parts[0].mins;
  settleDay(day, ids, false, { before });
  store.save(state);
  push();
  return { ok: true };
}

// ---------- Backlog mode (View): active / queued ----------
// For the page: the backlog plus each task's group and each group's holds.
function backlogSnap() {
  const b = Backlog.normalize(state.backlog);
  const v = Backlog.lanes(b, today.open);
  const groupOf = {};
  for (const r of [...v.active, ...v.queued]) groupOf[r.task.id] = r.group;
  return { ...b, groupOf, groupInfo: v.groups };
}
// settings: { on, auto, slots }. item: { lane, index } moves it; { turn }
// says whose turn; { ask, link, didIt } edit it. Every change re-runs the
// auto fill and goes out to the page.
function backlogChanged() {
  runLaunches();
  store.save(state);
  push();
  return snapshot();
}
ipcMain.handle('backlog:settings', (_e, patch = {}) => {
  let b = Backlog.normalize(state.backlog);
  if ('on' in patch) b.on = !!patch.on;
  if ('auto' in patch) b.auto = !!patch.auto;
  if ('show' in patch) b.show = patch.show === 'details' ? 'details' : 'titles';
  if ('dayTab' in patch) b.dayTab = ['today', 'tomorrow'].includes(patch.dayTab) ? patch.dayTab : 'all';
  if (typeof patch.listTab === 'string') b.listTab = patch.listTab.slice(0, 200);
  // One list's categories (Active / Queued) on or off.
  if ('lanes' in patch) {
    b = Backlog.fromLists(b, shownLists(), today.open);
    const g = b.groups.find((x) => x.id === patch.group);
    if (g) g.lanes = !!patch.lanes;
    if (g && b.box) b.box = { ...b.box, [g.id]: false }; // set by hand: the Tasks box leaves it be
    b.on = b.groups.some((x) => x.lanes);
  }
  if (typeof patch.pushTo === 'string') b = Backlog.pushDays(b, patch.pushTo, new Date(), patch.group || null);
  if (b.on && today.syncedAt) b = Backlog.reconcile(b, today.open, new Date(), { prune: false });
  if (Array.isArray(patch.groups)) {
    b = Backlog.setGroups(b, patch.groups);
    b = Backlog.fromLists(b, shownLists(), today.open);
  }
  if ('slots' in patch) b = Backlog.setSlots(b, patch.slots, new Date(), patch.group || null);
  state.backlog = b;
  return backlogChanged();
});
ipcMain.handle('backlog:item', (_e, id, patch = {}) => {
  if (typeof patch.group === 'string' && patch.group !== listFor(id)) {
    moveToList(id, patch.group); // dropped on another list's tab
    if (!(state.backlog.groups.find((g) => g.id === patch.group) || {}).lanes) return backlogChanged();
  }
  let b = Backlog.normalize(state.backlog);
  if (typeof patch.lane === 'string') b = Backlog.move(b, id, patch.lane, Number.isInteger(patch.index) ? patch.index : null, new Date(), typeof patch.group === 'string' ? patch.group : null);
  if (typeof patch.turn === 'string') b = Backlog.setTurn(b, id, patch.turn);
  if ('ask' in patch || 'link' in patch || 'deadline' in patch || 'day' in patch || 'prompt' in patch || 'when' in patch || patch.didIt) b = Backlog.patchItem(b, id, patch);
  if (b.auto) b = Backlog.fill(b); // a trigger may already hold
  state.backlog = b;
  if ('day' in patch) setDue(id, (b.items[id] || {}).day || null);
  return backlogChanged();
});
// A new task shows right away; the full sync with Google follows on its own.
function showAdded(t) {
  if (!t || today.open.some((x) => x.id === t.id)) return;
  today.open = [...today.open, { ...pick(t), items: [] }];
  if (state.backlog && state.backlog.on) state.backlog = Backlog.ensure(state.backlog, t);
  push();
}
// View: a task added inside a group's section belongs to that group (no picker).
ipcMain.handle('backlog:add', async (_e, title, group, opts = {}) => {
  const t0 = String(title || '').trim().slice(0, 1024);
  if (!t0 || !client || !state.google.listId) return { error: 'Connect Google Tasks in Settings first.' };
  try {
    const list = isShownList(group) ? group : addList();
    const day = opts && typeof opts.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.day) ? opts.day : null;
    const t = addLocally({ title: t0, list, due: day });
    let b = Backlog.ensure(Backlog.normalize(state.backlog), { id: t.id, title: t.title, list });
    b = Backlog.move(b, t.id, 'queued', null, new Date(), typeof group === 'string' ? group : null);
    state.backlog = b;
    backlogChanged();
    // AI on: Claude takes it straight away (a fresh chat with it written in).
    if (opts && opts.claude) {
      const r = startInClaude(t.id);
      if (r && r.error) return { ...snapshot(), error: r.error };
    }
    return snapshot();
  } catch (e) {
    return { error: e.message };
  }
});
// Start in Claude: a fresh chat (or a Claude Code session, if the task's list
// starts Code) with the task already written in: title, details, the steps
// left, and a line that links the chat to this task, so from its first
// reply Claude manages it here. The task goes active, running.
function startInClaude(id) {
  const t = today.open.find((x) => x.id === id);
  if (!t) return { error: 'That task isn’t open.' };
  const steps = (t.items || []).filter((x) => !x.done).map((x, i) => `${i + 1}. ${x.title}`);
  const linkLine = mcpOn()
    ? `This chat is One Focus task ${t.id}: link it with one_focus_add_task (existing: "${t.id}", status "running"), then keep its turn.`
    : '';
  const msg = [t.title, (t.notes || '').trim(), steps.length ? 'Steps:\n' + steps.join('\n') : '', linkLine].filter(Boolean).join('\n\n');
  const gid = listFor(id);
  const g = (Backlog.normalize(state.backlog).groups || []).find((x) => x.id === gid) || {};
  try {
    if (g.launch === 'code') startClaudeCode(g.dir, msg, t.title, () => {});
    else openClaudeChat(msg);
  } catch (e) {
    return { error: e.message };
  }
  state.backlog = lanesFor(Backlog.fromLists(Backlog.normalize(state.backlog), shownLists(), today.open), gid);
  state.backlog = Backlog.ensure(state.backlog, { id: t.id, title: t.title, list: gid });
  claudeApply(id, { status: 'running' });
  store.save(state);
  push();
  return snapshot();
}
// A new Claude chat with the message filled in: the desktop app when it's set
// up (claude:// links are documented there), else claude.ai in the browser.
function openClaudeChat(msg) {
  const q = encodeURIComponent(msg.slice(0, 12000));
  if (process.platform === 'win32' && claudeDesktopOn) return shell.openExternal('claude://claude.ai/new?q=' + q);
  return shell.openExternal('https://claude.ai/new?q=' + q);
}
ipcMain.handle('claude:start', (_e, id) => startInClaude(rid(String(id || ''))));
// Notes → a Claude Code session on the web, in the One Focus repo, with the
// notes as the prompt (claude.ai/code takes prompt + repositories).
function notesToClaude() {
  const text = String(state.notes || '').trim();
  if (!text) return { error: 'Nothing to send.' };
  const u = 'https://claude.ai/code?' + new URLSearchParams({ prompt: text.slice(0, 6000), repositories: '973lean/one-focus' }).toString();
  shell.openExternal(u);
  return { ok: true };
}
ipcMain.handle('notes:claude', () => notesToClaude());
// The send shortcut (Ctrl+Alt+U / Shift+F11): the notes go to Claude and then
// to the archive, as Start in Claude does. No notes: check for an update.
function shortcutToClaude() {
  const text = String(state.notes || '').trim();
  if (!text) return updateNow(true);
  notesToClaude();
  state.notesArchive = [{ at: new Date().toISOString(), text, sent: true }, ...(state.notesArchive || [])].slice(0, 30);
  state.notes = '';
  store.save(state);
  push();
}
ipcMain.handle('link:open', (_e, u) => {
  if (typeof u === 'string' && /^https?:\/\/\S+$/i.test(u)) shell.openExternal(u);
});

// ---------- Claude: an MCP server on 127.0.0.1 (src/claude.js) ----------
// Claude Desktop starts mcp-bridge.js (this exe in node mode) which forwards
// to here; Claude Code connects over HTTP. A random token guards it, and
// requests from web pages (an Origin header) or other hosts are refused.
let claudeServer = null;
let claudePort = null;
let claudeError = null;
let claudeDesktopOn = false; // One Focus is in a Claude Desktop config (checked on start and after adding)
const claudeDir = () => path.join(app.getPath('userData'), 'claude');
const claudeApiFile = () => path.join(claudeDir(), 'api.json');

function claudeView() {
  const b = Backlog.normalize(state.backlog);
  return { on: b.on, auto: b.auto, ...Backlog.lanes(b, today.open), open: today.open, today: todayForClaude(b) };
}
// Today for Claude (one_focus_today): planned today in time order, then due
// or set for today; what's running; what's done. Sent with the view, so the
// cloud relay has it too.
function todayForClaude(b) {
  const key = localDate();
  const planOf = (id) => (state.taskMeta['g:' + id] || {}).plan;
  const names = Object.fromEntries((b.groups || []).map((g) => [g.id, g.name]));
  const tasks = today.open
    .filter((t) => {
      const p = planOf(t.id);
      const it = b.items[t.id];
      return (p && localDate(new Date(p.start)) === key) || (t.due && t.due <= key) || (it && it.day && it.day <= key) || (state.current && state.current.googleId === t.id);
    })
    .map((t) => {
      const p = planOf(t.id);
      const today0 = p && localDate(new Date(p.start)) === key;
      return { id: t.id, title: t.title, at: today0 ? p.start : null, mins: today0 ? p.mins : null, overdue: !!(t.due && t.due < key), running: !!(state.current && state.current.googleId === t.id), list: (b.groups || []).length > 1 ? names[t.list] || null : null };
    })
    .sort((x, y) => (x.at && y.at ? Date.parse(x.at) - Date.parse(y.at) : x.at ? -1 : y.at ? 1 : 0));
  return { date: key, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, tasks, done: today.done.map((t) => t.title) };
}

// Put a task in the lane/turn Claude asked for. Active only if a slot is free.
// claim(): a task from Claude never starts a session for itself, and takes a
// slot held for a session started for its group.
function claudeApply(id, { status, request, link, group, top, due, day, prompt, when, eta, session, added = false }) {
  if (status === 'evergreen') status = 'queued'; // Evergreen is gone
  let b = Backlog.normalize(state.backlog);
  if (!b.items[id]) return;
  const now = new Date();
  const g = typeof group === 'string' && group.trim() ? b.groups.find((x) => x.name.toLowerCase() === group.trim().toLowerCase() || x.id === group.trim()) : null;
  const gid = g ? g.id : null;
  const wasActive = b.items[id].lane === 'active';
  if (gid && gid !== listFor(id)) {
    state.backlog = b;
    moveToList(id, gid); // another list
    b = Backlog.normalize(state.backlog);
  }
  b = lanesFor(b, groupOfTask(id)); // Claude's statuses need the list's categories
  if (gid) b = Backlog.move(b, id, b.items[id].lane, null, now, gid); // regroup (an active one only if the group has room)
  if (added) b = Backlog.claim(b, id, now);
  const lane = b.items[id].lane;
  const wantActive = status === 'running' || status === 'needs_you' || (request && status !== 'queued') || (wasActive && !status);
  if (wantActive && lane !== 'active') b = Backlog.move(b, id, 'active', null, now);
  else if (status === 'queued' && lane !== status) b = Backlog.move(b, id, status, top ? 0 : null, now);
  else if (top && lane === 'queued') b = Backlog.move(b, id, 'queued', 0, now);
  if (b.items[id] && b.items[id].lane === 'active') {
    if (status === 'running') b = Backlog.setTurn(b, id, 'agent', now);
    if (status === 'needs_you' && !request) b = Backlog.setTurn(b, id, 'you', now);
  }
  if (typeof request === 'string') b = Backlog.patchItem(b, id, { ask: request }, now);
  if (typeof link === 'string') b = Backlog.patchItem(b, id, { link }, now);
  if (typeof due === 'string') b = Backlog.patchItem(b, id, { deadline: due }, now);
  if (typeof day === 'string') b = Backlog.patchItem(b, id, { day }, now);
  if (typeof prompt === 'string') b = Backlog.patchItem(b, id, { prompt }, now);
  if (typeof when === 'string') b = Backlog.patchItem(b, id, { when }, now);
  if (eta != null && eta !== '') b = Backlog.patchItem(b, id, { eta }, now);
  if (session) b = Backlog.patchItem(b, id, { session }, now);
  b = Backlog.patchItem(b, id, { noLaunch: true }, now); // Claude is already on it
  state.backlog = b;
}

// Claude Code hooks (Settings → Claude → Claude Code adds them): the prompt
// hook says you sent a message, the stop hook that Claude finished its reply.
// A session tied to a task sets its turn exactly; a prompt that mentions One
// Focus marks the session so the task it adds next is tied to it.
function codeHook(route, raw) {
  let h;
  try {
    h = JSON.parse(raw || '{}');
  } catch {
    return false;
  }
  const sid = String(h.session_id || '').trim();
  if (!/^[\w-]{6,80}$/.test(sid)) return false;
  const b = Backlog.normalize(state.backlog);
  const id = Object.keys(b.items).find((k) => b.items[k].session === sid && b.items[k].lane === 'active');
  // The session ended (closed, /exit, cleared): its task is done.
  if (route === '/hook/end') return id ? completeNow(id) : false;
  if (!id) {
    if (route !== '/hook/prompt') return false;
    // Every Claude Code session tracks itself (Settings → Claude → Every
    // session): its first real message adds it as running, titled from the
    // message and its project folder.
    if (state.claude && state.claude.autoTrack !== false) return void trackSession(sid, h);
    if (/one\s*focus/i.test(String(h.prompt || ''))) pendingSession = { sid, at: Date.now() };
    return false;
  }
  state.backlog = Backlog.setTurn(b, id, route === '/hook/stop' ? 'you' : 'agent');
  store.save(state);
  push();
  return true;
}

// A new Claude Code session: a task named "<project>: <first message>",
// running, tied to the session so its hooks keep the turn exact. Once per
// session (quick repeat prompts don't add twice); slash commands don't count.
const tracking = new Set();
async function trackSession(sid, h) {
  const prompt = String(h.prompt || '').replace(/\s+/g, ' ').trim();
  if (prompt.length < 3 || prompt.startsWith('/') || tracking.has(sid) || !client || !state.google.listId) return;
  tracking.add(sid);
  try {
    const project = String(h.cwd || '').split(/[\\/]+/).filter(Boolean).pop() || 'Claude Code'; // the folder, whichever slashes
    const text = prompt.length > 70 ? prompt.slice(0, 69).replace(/\s+\S*$/, '') + '…' : prompt;
    await claudeDeps({ session: sid, headers: {} }).add({ title: `${project}: ${text}`, status: 'running', group: project });
  } catch {
    tracking.delete(sid); // try again on the next message
  }
}

const groupOfTask = (id) => listFor(id);
function lanesFor(b, gid) {
  const g = b.groups.find((x) => x.id === gid);
  if (g && !g.lanes) {
    g.lanes = true;
    b.on = true;
  }
  return b;
}

// Claude Code (straight over HTTP, not the Desktop bridge): a session that
// just asked for One Focus (seen by the prompt hook) is tied to the task it
// adds or links, so its hooks can set the turn exactly from then on.
const codeSession = (req) => {
  if (req && req.session) return req.session; // a session tracking itself (hooks)
  if (!req || req.headers['x-one-focus-client'] === 'desktop' || !pendingSession) return null;
  if (Date.now() - pendingSession.at > 5 * 60e3) return (pendingSession = null);
  const sid = pendingSession.sid;
  pendingSession = null;
  return sid;
};
let pendingSession = null; // { sid, at }
const claudeDeps = (req) => ({
  version: app.getVersion(),
  view: claudeView,
  add: async ({ title, status, request, link, top, group, due, day, details, prompt, when, eta }) => {
    if (!client || !state.google.listId) throw new Error('Google Tasks is not connected in One Focus.');
    // While the insert is out, a sync may see the new task first: no session
    // starts until it's marked as Claude's (claim), so it never gets its own.
    claudeAdding++;
    let t;
    try {
      // The group is a list: the task goes straight into it.
      const gs = Backlog.normalize(state.backlog).groups;
      const g = typeof group === 'string' && group.trim() ? gs.find((x) => x.name.toLowerCase() === group.trim().toLowerCase() || x.id === group.trim()) : null;
      const list = g && isShownList(g.id) ? g.id : addList();
      const last = today.open.filter((x) => (x.list || state.google.listId) === list).pop();
      t = await client.insert(list, { title, ...(details ? { notes: String(details).slice(0, 8000) } : {}) }, last && last.id);
      t = { ...t, list };
      showAdded(t);
      state.backlog = Backlog.fromLists(state.backlog, shownLists(), today.open);
      state.backlog = Backlog.ensure(lanesFor(Backlog.normalize(state.backlog), list), { id: t.id, title: t.title, list });
      claudeApply(t.id, { status, request, link, top, due, day, prompt, when, eta, session: codeSession(req), added: true });
    } finally {
      claudeAdding--;
    }
    runLaunches();
    store.save(state);
    push();
    await resync(); // so the reply (and one_focus_backlog) shows it
    return { id: t.id, title: t.title };
  },
  update: async (t, { status, request, link, title, group, due, day, details, prompt, when, eta }) => {
    if (!client || !state.google.listId) throw new Error('Google Tasks is not connected in One Focus.');
    const body = {};
    if (typeof title === 'string' && title.trim()) body.title = title.trim().slice(0, 1024);
    if (typeof details === 'string') body.notes = details.slice(0, 8000);
    if (Object.keys(body).length) {
      editTask(t.id, body);
    }
    if (status === 'done') return void completeNow(t.id);
    state.backlog = lanesFor(Backlog.fromLists(state.backlog, shownLists(), today.open), listFor(t.id));
    if (today.syncedAt) state.backlog = Backlog.reconcile(state.backlog, today.open, new Date(), { prune: false });
    claudeApply(t.id, { status, request, link, group, due, day, prompt, when, eta, session: codeSession(req) });
    store.save(state);
    push();
  },
  remove: async (t) => {
    const r = await taskAction('delete', t.id);
    if (r && r.error) throw new Error(r.error);
  },
  inbox: async () => takeClaudeMsgs(),
});

// Notes the user sends Claude from One Focus (right-click → Message Claude):
// they wait here until Claude's next tool call, local or through the relay.
function takeClaudeMsgs() {
  const m = state.claudeMsgs || [];
  if (!m.length) return [];
  state.claudeMsgs = [];
  store.save(state);
  const title = (id) => (today.open.find((t) => t.id === id) || {}).title;
  return m.map((x) => (x.task && title(x.task) ? `(about "${title(x.task)}") ` : '') + x.text);
}

// ---------- Cloud relay (src/relay) ----------
// claude.ai and cloud sessions can't reach this machine, so One Focus deploys
// a small Worker to the user's Cloudflare account and polls it: Claude's
// adds/updates/deletes come down as commands, the current view and the user's
// messages go up. Settings → Claude → Cloud.
const RelayDeploy = require('./relay/deploy');
const RELAY_MS = 4000;
let relayBusy = false;
let relayAck = [];
let relayError = null;
let relaySeen = null;
let relayTimer = null;
const relayKey = (k) => (state.relay && state.relay[k] ? store.getSecret(state.relay[k]) : null);
const relayConnector = () => (state.relay && state.relay.url && relayKey('connectorKey') ? state.relay.url + '/mcp/' + relayKey('connectorKey') : null);

async function relaySetup(token) {
  token = String(token || '').trim() || relayKey('token');
  if (!token) return { error: 'Paste a Cloudflare API token.' };
  const r = (state.relay = { ...(state.relay || {}) });
  if (!relayKey('connectorKey')) r.connectorKey = store.makeSecret(crypto.randomBytes(24).toString('hex'));
  if (!relayKey('appKey')) r.appKey = store.makeSecret(crypto.randomBytes(24).toString('hex'));
  try {
    const out = await RelayDeploy.deploy({ token, connectorKey: relayKey('connectorKey'), appKey: relayKey('appKey'), fetchFn: fetch });
    r.url = out.url;
    r.token = store.makeSecret(token); // kept (encrypted) to redeploy when the relay changes
    r.hash = relayHash();
    relayError = null;
  } catch (e) {
    relayError = e.message;
    store.save(state);
    startRelay(); // an existing relay keeps working on its older version
    push();
    return { error: e.message };
  }
  store.save(state);
  startRelay();
  push();
  return { ok: true };
}

const relayHash = () => crypto.createHash('sha256').update(RelayDeploy.bundle()).digest('hex').slice(0, 16);

function startRelay() {
  // A new version of the relay ships with the app: put it up first.
  if (state.relay && state.relay.url && state.relay.hash !== relayHash() && relayKey('token') && !relayBusy) {
    state.relay.hash = relayHash(); // once per version, even if it fails
    return void relaySetup();
  }
  clearInterval(relayTimer);
  relayTimer = null;
  if (!state.relay || !state.relay.url) return;
  relayTimer = setInterval(relaySync, RELAY_MS);
  relaySync();
}
function stopRelay() {
  clearInterval(relayTimer);
  relayTimer = null;
  state.relay = null; // the Worker stays on Cloudflare; Connect again makes new keys
  relayError = null;
  relaySeen = null;
  store.save(state);
  push();
}

async function relaySync() {
  const r = state.relay;
  const key = relayKey('appKey');
  if (!r || !r.url || !key || relayBusy) return;
  relayBusy = true;
  const msgs = (state.claudeMsgs || []).slice();
  let again = false;
  try {
    const res = await fetch(r.url + '/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ view: claudeView(), ack: relayAck, messages: msgs }),
    });
    if (!res.ok) throw new Error(res.status === 404 ? 'The relay doesn’t know this key. Connect again.' : 'Relay said ' + res.status);
    const { cmds = [] } = await res.json();
    relayAck = [];
    if (msgs.length) state.claudeMsgs = (state.claudeMsgs || []).slice(msgs.length);
    const was = relayError;
    relayError = null;
    relaySeen = Date.now();
    if (was) push();
    for (const c of cmds) {
      r.results = r.results || {};
      // Done already (the ack was lost): say so again, never apply twice.
      if (c.seq <= (r.doneSeq || 0)) {
        relayAck.push(r.results[c.seq] || { seq: c.seq });
        continue;
      }
      relayAck.push(await relayRun(c));
      r.doneSeq = c.seq;
      r.results[c.seq] = relayAck[relayAck.length - 1];
      for (const k of Object.keys(r.results)) if (Number(k) < c.seq - 20) delete r.results[k];
      r.last = nowIso();
    }
    if (cmds.length) {
      store.save(state);
      push();
      again = true; // send the acks and the new view now, Claude is waiting
    }
  } catch (e) {
    const m = String(e.message || e);
    if (m !== relayError) (relayError = m), push();
  } finally {
    relayBusy = false;
  }
  if (again) relaySync();
}

async function relayRun(c) {
  const deps = claudeDeps(null);
  const p = c.params || {};
  try {
    if (c.kind === 'add') {
      const t = await deps.add(p);
      return { seq: c.seq, id: t.id, title: t.title };
    }
    const t = Claude.findTask(today.open, p.task);
    if (!t) return { seq: c.seq, error: 'That task isn’t open in One Focus any more.' };
    if (c.kind === 'update') await deps.update(t, p);
    else if (c.kind === 'delete') await deps.remove(t);
    else return { seq: c.seq, error: 'Unknown command: ' + c.kind };
    return { seq: c.seq, id: t.id, title: t.title };
  } catch (e) {
    return { seq: c.seq, error: e.message };
  }
}

ipcMain.handle('relay:setup', async (_e, token) => ({ ...(await relaySetup(token)), state: snapshot() }));
ipcMain.handle('relay:off', () => (stopRelay(), snapshot()));
ipcMain.handle('relay:copy', () => {
  const u = relayConnector();
  if (u) clipboard.writeText(u);
  return { ok: !!u };
});
ipcMain.handle('claude:message', (_e, text, taskId) => {
  text = String(text || '').trim().slice(0, 4000);
  if (!text) return snapshot();
  state.claudeMsgs = [...(state.claudeMsgs || []), { text, task: taskId ? rid(String(taskId)) : null, at: nowIso() }].slice(-50);
  store.save(state);
  relaySync();
  return snapshot();
});

function startClaude() {
  stopClaude();
  claudeDesktopOn = claudeDesktopPaths().some(hasOurServer);
  const c = (state.claude = { port: 47815, ...(state.claude || {}), on: true });
  if (!c.token) c.token = crypto.randomBytes(24).toString('hex');
  claudeError = null;
  // The bridge (and the tool list it gives while the app is closed) must sit
  // outside the asar: copy both next to api.json.
  try {
    fs.mkdirSync(claudeDir(), { recursive: true });
    for (const f of ['mcp-bridge.js', 'claude.js']) fs.writeFileSync(path.join(claudeDir(), f), fs.readFileSync(path.join(__dirname, f)));
  } catch (e) {
    claudeError = 'Could not write the Claude bridge: ' + e.message;
  }
  const server = http.createServer((req, res) => {
    const send = (code, body) => {
      res.writeHead(code, body ? { 'Content-Type': 'application/json' } : {});
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const host = String(req.headers.host || '');
    const route = req.url.split('?')[0];
    if (route !== '/mcp' && route !== '/hook/prompt' && route !== '/hook/stop' && route !== '/hook/end') return send(404);
    if (req.headers.origin || !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return send(403); // never from a web page
    const auth = Buffer.from(String(req.headers.authorization || ''));
    const want = Buffer.from('Bearer ' + c.token);
    if (auth.length !== want.length || !crypto.timingSafeEqual(auth, want)) return send(401);
    if (req.method !== 'POST') return send(405);
    let raw = '';
    req.on('data', (d) => {
      raw += d;
      if (raw.length > 1e6) req.destroy();
    });
    req.on('end', async () => {
      if (route !== '/mcp') return codeHook(route, raw), send(204); // never any output: Claude Code would read it
      try {
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        }
        const deps = claudeDeps(req);
        // Settings shows when Claude last used a tool (proof it's connected).
        if ((Array.isArray(msg) ? msg : [msg]).some((m) => m && m.method === 'tools/call')) {
          state.claude = { ...(state.claude || {}), last: nowIso() };
          setImmediate(push);
        }
        const replies = (await Promise.all((Array.isArray(msg) ? msg : [msg]).map((m) => Claude.handle(m, deps)))).filter(Boolean);
        if (!replies.length) return send(202);
        send(200, Array.isArray(msg) ? replies : replies[0]);
      } catch (e) {
        if (!res.headersSent) send(500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: e.message } });
      }
    });
  });
  claudeServer = server; // set now, so turning it off before it's listening still closes it
  // Taken port: try the next ones for now, but keep the saved one, so the
  // Claude Code command (which has it) works again next time.
  let tries = 0;
  let port = c.port;
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && tries++ < 10) return server.listen(++port, '127.0.0.1');
    claudeError = 'Could not start: ' + e.message;
    push();
  });
  server.listen(port, '127.0.0.1', () => {
    if (claudeServer !== server) return server.close();
    claudePort = port;
    try {
      fs.writeFileSync(claudeApiFile(), JSON.stringify({ port, token: c.token }));
    } catch (e) {
      claudeError = 'Could not write api.json: ' + e.message;
    }
    store.save(state);
    push();
  });
}
function stopClaude() {
  if (claudeServer) claudeServer.close();
  claudeServer = null;
  claudePort = null;
}

// Claude Desktop keeps its MCP servers in claude_desktop_config.json (the
// Store version keeps it under its package folder).
function claudeDesktopPaths() {
  if (process.platform !== 'win32') return [path.join(app.getPath('appData'), 'Claude', 'claude_desktop_config.json')];
  const out = [path.join(app.getPath('appData'), 'Claude', 'claude_desktop_config.json')];
  const pk = path.join(process.env.LOCALAPPDATA || '', 'Packages');
  try {
    for (const d of fs.readdirSync(pk)) if (/^Claude_/i.test(d)) out.push(path.join(pk, d, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'));
  } catch {}
  return out;
}
function hasOurServer(file) {
  try {
    return !!JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers['one-focus'];
  } catch {
    return false;
  }
}
const claudeDesktopEntry = () => ({ command: process.execPath, args: [path.join(claudeDir(), 'mcp-bridge.js'), claudeApiFile()], env: { ELECTRON_RUN_AS_NODE: '1' } });

ipcMain.handle('claude:set', (_e, on) => {
  if (on) startClaude();
  else {
    stopClaude();
    state.claude = { ...(state.claude || {}), on: false };
    store.save(state);
  }
  push();
  return snapshot();
});
// Every session: Claude Code sessions add themselves (hooks); off = only when asked.
ipcMain.handle('claude:auto', (_e, on) => {
  state.claude = { ...(state.claude || {}), autoTrack: !!on };
  store.save(state);
  push();
  return snapshot();
});
// Add One Focus to Claude Desktop (every config found; the usual one if none).
ipcMain.handle('claude:desktop', () => {
  const found = claudeDesktopPaths().filter((f) => fs.existsSync(path.dirname(f)));
  const targets = found.length ? found : [claudeDesktopPaths()[0]];
  try {
    for (const f of targets) {
      let cfg = {};
      try {
        cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
      } catch (e) {
        if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').trim()) throw new Error(`${f} isn't valid JSON, so it was left alone.`);
      }
      cfg.mcpServers = { ...(cfg.mcpServers || {}), 'one-focus': claudeDesktopEntry() };
      fs.mkdirSync(path.dirname(f), { recursive: true });
      if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak');
      fs.writeFileSync(f, JSON.stringify(cfg, null, 2));
    }
    claudeDesktopOn = true;
    return { ok: true, snap: snapshot() };
  } catch (e) {
    return { error: e.message };
  }
});
// Claude Code: one command to paste in a terminal (copied for you).
ipcMain.handle('claude:code', () => {
  const c = state.claude || {};
  if (!claudePort || !c.token) return { error: 'Turn on the Claude connection first.' };
  const cmd = `claude mcp add --scope user --transport http one-focus http://127.0.0.1:${claudePort}/mcp --header "Authorization: Bearer ${c.token}"`;
  clipboard.writeText(cmd);
  let hooks = true;
  try {
    addCodeHooks(claudePort, c.token);
  } catch {
    hooks = false;
  }
  return { ok: true, hooks };
});
// Two Claude Code hooks in ~/.claude/settings.json (kept with a .bak): when
// you send a message and when Claude finishes, a quiet local call tells One
// Focus (curl, 2s at most, no output; nothing happens if One Focus is off).
function addCodeHooks(port, token) {
  const file = path.join(app.getPath('home'), '.claude', 'settings.json');
  let cfg = {};
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.trim()) cfg = JSON.parse(raw); // not valid JSON: throws, the file is left alone
    fs.copyFileSync(file, file + '.bak');
  }
  const cmd = (ev) => `curl -s -m 2 -X POST -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" --data-binary @- "http://127.0.0.1:${port}/hook/${ev}?from=one-focus" || true`;
  const ours = (h) => String((h && h.command) || '').includes('?from=one-focus');
  cfg.hooks = cfg.hooks || {};
  for (const [event, ev] of [['UserPromptSubmit', 'prompt'], ['Stop', 'stop'], ['SessionEnd', 'end']]) {
    const list = (cfg.hooks[event] || []).map((m) => ({ ...m, hooks: (m.hooks || []).filter((h) => !ours(h)) })).filter((m) => m.hooks.length);
    list.push({ hooks: [{ type: 'command', command: cmd(ev), timeout: 5 }] });
    cfg.hooks[event] = list;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
}

// ---------- Starting Claude sessions when a slot opens (Backlog.launches) ----------
// Claude Code: a PowerShell window in the group's folder running
// `claude "<message>"` (the message goes through a file, so no quoting
// trouble). Claude chat: claude.ai/new with the message filled in.
let launchLog = []; // the last few, for Settings: { at, group, kind, title, error }
const mcpOn = () => !!(state.claude && state.claude.on && claudePort);
let claudeAdding = 0; // Claude adds in flight
function runLaunches() {
  if (!state.backlog || !state.backlog.on || claudeAdding > 0) return;
  const { backlog, todo } = Backlog.launches(state.backlog, new Date(), { mcp: mcpOn() });
  state.backlog = backlog;
  if (!todo.length) return;
  store.save(state);
  for (const l of todo) startSession(l);
}
// A start that fails gives back its held slot and its place in the cap.
function startSession(l, { test = false } = {}) {
  const msg = Backlog.message(l, !test && mcpOn());
  const entry = { at: nowIso(), group: l.group.name, kind: l.kind, how: l.how || l.group.launch, title: l.title || '' };
  const failed = (e) => {
    entry.error = e.message;
    if (l.at) state.backlog = Backlog.release(state.backlog, l.group.id, l.at, l.kind === 'task' ? l.id : null);
    store.save(state);
    push();
  };
  try {
    const how = l.how || l.group.launch;
    if (how === 'chat') shell.openExternal('https://claude.ai/new?q=' + encodeURIComponent(msg)).catch(failed);
    else if (how === 'code') startClaudeCode(l.group.dir, msg, l.kind === 'task' ? l.title : l.group.name, failed);
  } catch (e) {
    failed(e);
  }
  launchLog = [entry, ...launchLog].slice(0, 10);
  push();
}
function startClaudeCode(dirRaw, msg, label, failed) {
  const dir = dirRaw && fs.existsSync(dirRaw) ? dirRaw : null;
  if (dirRaw && !dir) throw new Error(`Folder not found: ${dirRaw}`);
  const cwd = dir || app.getPath('home');
  if (process.platform !== 'win32') throw new Error('Starting Claude Code works on Windows for now.');
  const dirP = path.join(claudeDir(), 'prompts');
  fs.mkdirSync(dirP, { recursive: true });
  for (const f of fs.readdirSync(dirP)) if (Date.now() - fs.statSync(path.join(dirP, f)).mtimeMs > 86400e3) fs.rmSync(path.join(dirP, f), { force: true });
  const file = path.join(dirP, Date.now().toString(36) + '.txt');
  // Windows PowerShell 5 drops double quotes inside arguments: use curly ones.
  fs.writeFileSync(file, msg.replace(/"([^"]*)"/g, '“$1”').replace(/"/g, '”'), 'utf8');
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  const script = `$Host.UI.RawUI.WindowTitle = ${q('One Focus · ' + label)}; Set-Location -LiteralPath ${q(cwd)}; claude (Get-Content -Raw -Encoding UTF8 -LiteralPath ${q(file)})`;
  // `start` gives PowerShell its own real console (keyboard and all); the
  // script goes base64 (UTF-16LE), so paths and messages need no quoting.
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const { spawn } = require('child_process');
  const p = spawn('cmd.exe', ['/d /c start "" powershell.exe -NoExit -NoProfile -ExecutionPolicy Bypass -EncodedCommand ' + encoded], {
    cwd,
    windowsVerbatimArguments: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  p.on('error', (e) => failed && failed(e));
  p.on('exit', (code) => code && failed && failed(new Error('Couldn’t open a terminal (exit ' + code + ').')));
}
// The Time box's schedule: when its list changes, Now follows.
let lastTimeList = null;
setInterval(() => {
  if (!state) return;
  const l = timeList();
  if (l !== lastTimeList && lastTimeList !== null) push();
  lastTimeList = l;
}, 20e3);

// Each minute: the running task holds the now line (anchorActive); what it
// pushes moves later, inside the work hours (Work hours: Keep inside).
setInterval(() => {
  if (!state) return;
  let n = 0;
  if (anchorActive()) n = 1 + settleDay(localDate(), null, false, { quiet: true });
  else if (fitOn()) n = fitDay(localDate());
  if (n) store.save(state), push();
}, 60e3);

// Each minute: holds that ran out give their slot back (auto fill), then any starts due.
setInterval(() => {
  if (!state || !state.backlog || !state.backlog.on) return;
  if (state.backlog.auto) state.backlog = Backlog.fill(state.backlog);
  runLaunches();
  push();
}, 60e3);

// View corner → Tidy: a Claude Code session that cleans up titles and details.
const TIDY = `Tidy up my One Focus backlog using the one_focus tools.
1. Call one_focus_backlog to see every task.
2. For each task: make the title short and specific, starting with its project ("Roblox: jump animation pass"); fix typos; keep details to at most two short lines (cut filler, keep only what's needed to act); merge nothing and delete nothing.
3. Don't change status, deadlines, groups, triggers or order.
4. Apply each change with one_focus_update_task (title, details), then list what you changed in a few lines.`;
ipcMain.handle('backlog:tidy', () => {
  if (!mcpOn()) return { error: 'Turn on Settings → Claude first.' };
  const b = Backlog.normalize(state.backlog);
  const g = b.groups.find((x) => x.launch === 'code' && x.dir) || {};
  startSession({ kind: 'empty', group: { id: 'tidy', name: 'Tidy', launch: 'code', dir: g.dir || '', emptyMsg: TIDY } }, { test: true });
  return { ok: true, last: launchLog[0] };
});

// Settings → Groups: start one now, to check the folder and the message.
ipcMain.handle('backlog:test', (_e, gid) => {
  const b = Backlog.normalize(state.backlog);
  const g = b.groups.find((x) => x.id === gid);
  if (!g) return { error: 'No such group.' };
  if (g.launch === 'off') return { error: 'Pick Claude Code or Claude chat first.' };
  const top = Backlog.lanes(b, today.open).queued.find((r) => r.group === g.id);
  if (g.emptyMsg.trim() && !top) startSession({ kind: 'empty', group: g });
  else if (top) startSession({ kind: 'task', group: g, id: top.task.id, title: top.task.title });
  else startSession({ kind: 'task', group: g, id: '', title: 'Test task from One Focus' }, { test: true });
  return { ok: true, last: launchLog[0] };
});

// One-off breaks placed in Setup. plan null = remove.
ipcMain.handle('break:set', (_e, id, plan) => {
  const keep = Date.now() - 14 * 86400e3;
  state.breaks = state.breaks.filter((b) => Date.parse(b.start) > keep && b.id !== id);
  if (plan && !Number.isNaN(Date.parse(plan.start))) {
    const mins = Math.min(Math.max(Math.round(+plan.mins / 15) * 15 || 15, 15), 4 * 60);
    state.breaks.push({ id: id || 'b' + Date.now().toString(36), start: new Date(plan.start).toISOString(), mins });
  }
  store.save(state);
  push();
  return snapshot();
});

// Setup: place a task at a time on a day for a number of minutes. Its
// Google date becomes that day and its goal the planned end, so Now, Map
// all follow the plan. null = take it off the calendar.
ipcMain.handle('plan:set', async (_e, rawId, plan) => {
  const id = rid(rawId);
  const key = 'g:' + id;
  const meta = (state.taskMeta[key] = { ...(state.taskMeta[key] || {}) });
  if (plan && !Number.isNaN(Date.parse(plan.start))) {
    const start = new Date(plan.start);
    const mins = Math.min(Math.max(Math.round(+plan.mins / 5) * 5 || 30, 10), 12 * 60);
    const was = meta.plan;
    if (plan.now) rememberLate(id);
    else if (lateStart && lateStart.id === id) lateStart = null; // planned again by hand
    plannedByHand(id);
    meta.plan = { start: start.toISOString(), mins };
    meta.goal = new Date(start.getTime() + mins * 60e3).toISOString();
    keepPattern(id, was, !!plan.now);
    settleDay(localDate(start), id);
    store.save(state);
    // No room for it in the work day: it came off the calendar (no time, no day).
    if (!state.taskMeta[key] || !state.taskMeta[key].plan) return push(), snapshot();
    const due = localDate(new Date(meta.plan.start)); // it may have moved off a fixed block
    followDue(id);
    editTask(id, { due });
  } else {
    plannedByHand(id);
    delete meta.plan;
    delete meta.goal;
    if (meta.repeat && scopes.get(id) === 'all') meta.base = { ...(meta.base || {}), at: null };
    scopes.delete(id);
    store.save(state);
  }
  push();
  return snapshot();
});

// Click on an empty spot in the Planner: a new task, already planned there.
ipcMain.handle('plan:add', async (_e, rawTitle, plan) => {
  const title = String(rawTitle || '').trim().slice(0, 1024);
  if (!title || !plan || Number.isNaN(Date.parse(plan.start)) || !client || !state.google.listId) return snapshot();
  const start = new Date(plan.start);
  const mins = Math.min(Math.max(Math.round(+plan.mins / 5) * 5 || 30, 10), 12 * 60);
  const t = addLocally({ title, due: localDate(start) });
  state.taskMeta['g:' + t.id] = { plan: { start: start.toISOString(), mins }, goal: new Date(start.getTime() + mins * 60e3).toISOString() };
  settleDay(localDate(start), t.id);
  store.save(state);
  push();
  return snapshot();
});

// Running over: push the current goal and every goal planned after it.
// More time on the running task, on purpose: its plan grows and the rest of
// today's blocks move down by the same amount (pinned ones stay). How much was
// added is kept, so the app can ask "good enough?" before it becomes a habit.
function extendCurrent(rawMins) {
  const mins = Math.min(Math.max(Math.round(+rawMins) || 0, 5), 120);
  const cur = state.current && !isHold(state.current) ? state.current : null;
  if (!cur || !cur.googleId) return;
  const m = (state.taskMeta[cur.key] = { ...(state.taskMeta[cur.key] || {}) });
  const now = Date.now();
  const oldEnd = m.goal ? Date.parse(m.goal) : now;
  const newEnd = Math.max(oldEnd, now) + mins * 60e3;
  const shift = newEnd - oldEnd;
  m.goal = new Date(newEnd).toISOString();
  if (m.plan) m.plan.mins = Math.min(12 * 60, Math.round((newEnd - Date.parse(m.plan.start)) / 60e3));
  m.added = (m.added || 0) + mins;
  const day = localDate();
  const before = dayBlocks(day);
  for (const t of today.open) {
    if (t.id === cur.googleId) continue;
    const tm = state.taskMeta['g:' + t.id];
    if (!tm || !tm.plan || tm.pinned) continue;
    const st = Date.parse(tm.plan.start);
    if (localDate(new Date(st)) !== day || st < oldEnd - 60e3) continue;
    tm.plan.start = new Date(st + shift).toISOString();
    tm.goal = new Date(st + shift + tm.plan.mins * 60e3).toISOString();
  }
  settleDay(day, cur.googleId, false, { before }); // around pinned ones too
  store.save(state);
  push();
}
// Clear finished tasks from the lists (one, or all of them). Only hides them
// here; they stay completed in Google Tasks and in the time log.
ipcMain.handle('done:clear', (_e, ids) => {
  const cleared = (state.clearedDone = state.clearedDone || {});
  const list = ids === 'all' ? (today.recent || []).map((t) => t.id) : [].concat(ids || []);
  for (const id of list) {
    const t = (today.recent || []).find((x) => x.id === id);
    cleared[id] = (t && t.completed) || new Date().toISOString();
  }
  today.recent = (today.recent || []).filter((t) => !cleared[t.id]);
  store.save(state);
  push();
  return snapshot();
});

// Organise (the corner button): clear the finished ones, then a one-time sort
// of the open ones by time: timed first, earliest first; the rest keep their
// order. One list (listId) or all of them. Google is told in the background.
ipcMain.handle('tasks:organise', (_e, ids, listId) => {
  const cleared = (state.clearedDone = state.clearedDone || {});
  const drop = ids === 'all' ? (today.recent || []).map((t) => t.id) : [].concat(ids || []);
  for (const id of drop) {
    const t = (today.recent || []).find((x) => x.id === id);
    cleared[id] = (t && t.completed) || new Date().toISOString();
  }
  const main = state.google.listId;
  const lists = [...new Set((today.open || []).map((t) => t.list || main))].filter((l) => !listId || l === listId);
  let open = (today.open || []).slice();
  const moves = [];
  for (const l of lists) {
    const slots = open.map((t, i) => ((t.list || main) === l ? i : -1)).filter((i) => i >= 0);
    const before = slots.map((i) => open[i]);
    const after = planning.orderTasks(before, state.taskMeta);
    slots.forEach((i, k) => (open[i] = after[k]));
    const first = after.findIndex((t, k) => t !== before[k]);
    if (first < 0) continue;
    for (let k = first; k < after.length; k++) moves.push([l, after[k].id, k ? after[k - 1].id : null]);
  }
  today = { ...today, open, recent: (today.recent || []).filter((t) => !cleared[t.id]) };
  store.save(state);
  push();
  if (moves.length)
    toGoogle(async (c) => {
      for (const [l, id, prev] of moves) await c.move(l, rid(id), prev ? rid(prev) : undefined);
    });
  return snapshot();
});

// Notes (Settings): ideas for changes. Copy & clear puts them on the
// clipboard and keeps a dated copy in a light archive (last 30).
ipcMain.handle('notes:set', (_e, text) => {
  state.notes = String(text || '').slice(0, 20000);
  store.save(state);
  return true;
});
// Notes → Claude: Send posts the notes as a comment on the "One Focus notes"
// issue in the One Focus repo (public; created if missing). A nightly Claude
// task builds them and replies there. Needs a token with Issues: Read and write.
const NOTES_REPO = '973lean/one-focus';
const NOTES_TITLE = 'One Focus notes';
async function ghApi(path, token, opts = {}) {
  const r = await fetch('https://api.github.com' + path, {
    ...opts,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'one-focus', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (r.status === 401 || r.status === 403 || r.status === 404) throw new Error(`GitHub refused the token. It needs Issues: Read and write on ${NOTES_REPO}.`);
  if (!r.ok) throw new Error(`GitHub said ${r.status}. Try again.`);
  return r.json();
}
ipcMain.handle('notes:token', (_e, raw) => {
  const t = String(raw || '').trim();
  state.notesToken = t ? store.makeSecret(t) : null;
  store.save(state);
  push();
  return snapshot();
});
ipcMain.handle('notes:send', async () => {
  const text = (state.notes || '').trim();
  const token = store.getSecret(state.notesToken);
  if (!text) return { error: 'Nothing to send.' };
  if (!token) return { error: 'Add a GitHub token first.' };
  try {
    let num = state.notesIssue;
    if (!num) {
      const list = await ghApi(`/repos/${NOTES_REPO}/issues?state=open&per_page=100`, token);
      const hit = list.find((i) => i.title === NOTES_TITLE && !i.pull_request);
      num = hit ? hit.number : (await ghApi(`/repos/${NOTES_REPO}/issues`, token, { method: 'POST', body: JSON.stringify({ title: NOTES_TITLE, body: 'Notes sent from One Focus. A scheduled Claude task builds them and replies here.' }) })).number;
      state.notesIssue = num;
    }
    await ghApi(`/repos/${NOTES_REPO}/issues/${num}/comments`, token, { method: 'POST', body: JSON.stringify({ body: text }) });
  } catch (e) {
    return { error: e.message };
  }
  state.notesArchive = [{ at: new Date().toISOString(), text, sent: true }, ...(state.notesArchive || [])].slice(0, 30);
  state.notes = '';
  store.save(state);
  push();
  return { ok: true };
});

// The typing bar: each submitted line is added to the end of Notes.
ipcMain.handle('notes:add', (_e, raw) => {
  const line = String(raw || '').trim().slice(0, 2000);
  if (!line) return snapshot();
  const cur = (state.notes || '').replace(/\s+$/, '');
  state.notes = (cur ? cur + '\n' : '') + line;
  store.save(state);
  push();
  return snapshot();
});
ipcMain.handle('notes:cut', () => {
  const text = (state.notes || '').trim();
  if (!text) return snapshot();
  clipboard.writeText(text);
  state.notesArchive = [{ at: new Date().toISOString(), text }, ...(state.notesArchive || [])].slice(0, 30);
  state.notes = '';
  store.save(state);
  push();
  return snapshot();
});

ipcMain.handle('current:extend', (_e, mins) => (extendCurrent(mins), snapshot()));

ipcMain.handle('goals:shift', (_e, raw) => {
  const ms = Number(raw);
  if (!ms || Math.abs(ms) > 12 * 3600e3) return snapshot();
  const cur = state.current && !isHold(state.current) ? state.current : null;
  const curGoal = cur && state.taskMeta[cur.key] && state.taskMeta[cur.key].goal;
  const base = curGoal ? Date.parse(curGoal) : Date.now();
  const before = dayBlocks(localDate());
  const keys = new Set(today.open.map((t) => 'g:' + t.id));
  if (cur) keys.add(cur.key);
  for (const k of keys) {
    const m = state.taskMeta[k];
    if (m && m.goal && Date.parse(m.goal) >= base) {
      m.goal = new Date(Date.parse(m.goal) + ms).toISOString();
      if (m.plan) m.plan.start = new Date(Date.parse(m.plan.start) + ms).toISOString(); // planned blocks move too
    }
  }
  fitDay(localDate());
  if (ms > 0) spillCheck(localDate(), cur && cur.googleId, before);
  store.save(state);
  push();
  return snapshot();
});
// Check by hand (Settings, or the update shortcut): install as soon as it's in.
function updateNow(tell = false) {
  if (!updater) return tell && notify('Running from source: no updates here.');
  if (update.status === 'ready') return installUpdate();
  installWhenReady = true;
  tellUpdate = tell;
  if (tell) notify(update.status === 'downloading' ? `Downloading ${update.version || 'the update'}… it installs when it's in.` : 'Checking for updates…');
  updater.checkForUpdates().catch(() => {});
}
let tellUpdate = false;
function notify(body) {
  try {
    const { Notification } = require('electron');
    if (Notification.isSupported()) new Notification({ title: 'One Focus', body, silent: true }).show();
  } catch {}
}
ipcMain.handle('update:check', () => updateNow());

// ---------- auto-update ----------
// Installed builds check the `builds` branch on GitHub every 5 minutes,
// download new versions in the background and install them by themselves
// at the next 5-second pause in input (or on restart).

function setUpdate(patch) {
  update = { ...update, ...patch };
  push();
}

function setupUpdates() {
  if (!app.isPackaged) return setUpdate({ status: 'dev' });
  const { autoUpdater } = require('electron-updater');
  updater = autoUpdater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => update.status !== 'ready' && setUpdate({ status: 'checking' }));
  autoUpdater.on('update-not-available', () => setUpdate({ status: 'current' }));
  autoUpdater.on('update-available', (i) => setUpdate({ status: 'downloading', version: i.version }));
  autoUpdater.on('update-downloaded', (i) => {
    setUpdate({ status: 'ready', version: i.version });
    if (installWhenReady) return installUpdate();
    // Otherwise it installs by itself within seconds: as soon as there's a
    // 5-second gap in typing and mouse (never mid-keystroke), and not while the
    // "Still on this?" blur is up. The button and shortcut install at once.
    clearInterval(autoInstallTimer);
    autoInstallTimer = setInterval(() => {
      if (update.status !== 'ready') return clearInterval(autoInstallTimer);
      if (!check && powerMonitor.getSystemIdleTime() >= 5) installUpdate();
    }, 2000);
  });
  autoUpdater.on('update-not-available', () => {
    installWhenReady = false;
    if (tellUpdate) notify(`Up to date (${app.getVersion()}).`);
    tellUpdate = false;
  });
  autoUpdater.on('update-available', (i) => tellUpdate && notify(`Updating to ${i.version}… One Focus restarts by itself.`));
  autoUpdater.on('error', () => update.status !== 'ready' && setUpdate({ status: 'error' }));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 5 * 60e3);
}

// One click: nothing may hold the quit back (the hidden Planner window only
// hides on close), so every window goes first, then the silent install
// runs and reopens the app.
function installUpdate() {
  if (!updater || update.status !== 'ready') return;
  quitting = true;
  tracker.pause('quit');
  store.save(state);
  for (const w of BrowserWindow.getAllWindows()) w.removeAllListeners('close');
  relaunchAfterInstall();
  // The installer must be started by quitAndInstall (silent + run after)
  // before anything can quit the app: an ordinary quit installs on its own
  // without reopening, and then quitAndInstall is ignored.
  updater.quitAndInstall(true, true);
  setTimeout(() => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy();
    app.exit(0);
  }, 1500);
}
// The silent installer is asked to reopen the app, but that doesn't always
// happen. A small detached PowerShell script waits for the installer itself
// (by its path) to start and exit, then starts One Focus if it isn't running.
// It writes what it did to update-relaunch.log in the app's data folder.
function relaunchAfterInstall() {
  if (process.platform !== 'win32') return;
  try {
    const q = (v) => "'" + String(v || '').replace(/'/g, "''") + "'";
    const dir = app.getPath('userData');
    const script = path.join(dir, 'relaunch.ps1');
    const lines = [
      `$exe = ${q(process.execPath)}`,
      `$name = ${q(path.basename(process.execPath, '.exe'))}`,
      `$inst = ${q(updater && updater.installerPath)}`,
      `$log = ${q(path.join(dir, 'update-relaunch.log'))}`,
      'function Log($m) { Add-Content -LiteralPath $log -Value ((Get-Date -Format s) + "  " + $m) }',
      'Log ("start, installer: " + $inst)',
      'function Busy { if (-not $inst) { return $false }; [bool](Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -eq $inst }) }',
      '$seen = $false; $t = 0',
      // Wait (up to 40s) for the installer to start, then (up to 4 min) for it to end.
      'while ($t -lt 40 -and -not $seen) { Start-Sleep -Seconds 1; $t++; $seen = Busy }',
      'Log ("installer seen: " + $seen)',
      '$t = 0',
      'while ($seen -and $t -lt 240 -and (Busy)) { Start-Sleep -Seconds 1; $t++ }',
      'Start-Sleep -Seconds 3',
      'if (Get-Process -Name $name -ErrorAction SilentlyContinue) { Log "already running" } else { Start-Process -FilePath $exe; Log "started" }',
    ];
    fs.writeFileSync(script, lines.join('\r\n'), 'utf8');
    const child = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch {}
}
let autoInstallTimer = null;
let installWhenReady = false; // a check asked for by hand installs as soon as it's downloaded

ipcMain.handle('log:get', () => ({
  taskMeta: state.taskMeta,
  sessions: state.sessions,
  open: state.open,
  completions: state.completions,
  planLog: state.planLog || {},
}));

ipcMain.handle('manual:set', (_e, text) => {
  const title = String(text || '').trim().slice(0, 200);
  if (client || !title) return snapshot();
  tracker.setCurrent({ key: 'm:' + title, title, googleId: null });
  push();
  return snapshot();
});

// Start a task: the given one, or the first in the queue. Starting a task
// that isn't first moves it to the top in Google so the order matches.
// Starting a task planned for later today: its whole plan moves to now (same
// length), so the Planner shows it where you are and you can push from there.
// Starting it late, before any work on it today (its slot has passed): same
// thing, so the "over" count runs from when you really began, not the old slot.
// Started late and finished within minutes: it was really done in its slot, and
// Start was only pressed to tick it off. So starting late remembers the day's
// plans as they were, and finishing soon after puts them back.
const LATE_DONE = 5 * 60e3;
let lateStart = null; // { id, at, day, plans: Map id -> { plan, goal } }
const workedOn = (id) => state.sessions.some((x) => x.key === 'g:' + id && Date.parse(x.end) > new Date().setHours(0, 0, 0, 0));
function rememberLate(id) {
  if (lateStart && lateStart.id === id && Date.now() - lateStart.at < LATE_DONE) return;
  const p = (state.taskMeta['g:' + id] || {}).plan;
  const day = localDate();
  if (!p || localDate(new Date(p.start)) !== day || Date.parse(p.start) > Date.now() - 5 * 60e3 || workedOn(id)) return;
  const plans = new Map();
  for (const x of dayBlocks(day)) {
    const m = state.taskMeta['g:' + x.id];
    plans.set(x.id, { plan: { ...m.plan }, goal: m.goal });
  }
  lateStart = { id, at: Date.now(), day, plans };
}
// You planned another task yourself meanwhile: that one stays as you put it.
const plannedByHand = (id) => lateStart && lateStart.id !== id && lateStart.plans.delete(id);
// Called as a task is finished (already off the open list, nothing running).
function finishLate(t) {
  const l = lateStart;
  if (!l || !t || l.id !== t.id) return;
  lateStart = null;
  if (Date.now() - l.at > LATE_DONE || l.day !== localDate()) return;
  const key = 'g:' + t.id;
  const { plan } = l.plans.get(t.id);
  // Its planned time, up to now, is the time worked; the minute since Start isn't.
  // Unless you already counted the idle time before Start as this task.
  if (!state.sessions.some((x) => x.key === key && Date.parse(x.start) < l.at - 5000 && Date.parse(x.end) > Date.parse(plan.start))) {
    for (const x of state.sessions) if (x.key === key && Date.parse(x.start) >= l.at - 5000) Object.assign(x, { key: 'idle', title: 'Idle', googleId: null });
    const end = Math.min(Date.parse(plan.start) + plan.mins * 60e3, Date.now());
    state.taskMeta[key].lateLog = tracker.claimRange({ key, title: t.title, googleId: t.id }, new Date(plan.start).toISOString(), new Date(end).toISOString());
  }
  for (const [id, was] of l.plans) {
    const o = today.open.find((x) => x.id === id);
    if (id !== t.id && !o) continue; // finished or deleted since
    if (o && o.due !== l.day) setDue(id, l.day); // pushed off the day
    const m = (state.taskMeta['g:' + id] = state.taskMeta['g:' + id] || {});
    m.plan = was.plan;
    if (was.goal) m.goal = was.goal;
    else delete m.goal;
  }
  if (reminder && reminder.kind === 'conflict' && reminder.day === l.day) (reminder = null), closeToast(); // nothing's off the calendar any more
  settleDay(l.day, null, false, { quiet: true });
}
function pullPlanToNow(id) {
  const m = state.taskMeta['g:' + id];
  if (!m || !m.plan) return;
  const st = Date.parse(m.plan.start);
  if (localDate(new Date(st)) !== localDate()) return;
  const early = st > Date.now() + 5 * 60e3;
  const late = st < Date.now() - 5 * 60e3 && !workedOn(id);
  if (!early && !late) return;
  if (late) rememberLate(id);
  const n = new Date();
  n.setSeconds(0, 0);
  m.plan.start = n.toISOString();
  m.goal = new Date(n.getTime() + m.plan.mins * 60e3).toISOString();
  // What it now sits on (the ones queued ahead of it, the one you left): moved
  // back after it, in order (Settings → Planner → Start early), or left.
  settleDay(localDate(n), id, state.settings.startEarly !== 'keep');
  store.save(state);
}
// The running task always holds the now line (Plan.anchorRunning): ahead of
// now it comes to now, run over it stretches to now (or, coming back to it
// after other work, it moves to when you started again), and a Stays put
// block after it cuts it short instead of moving. A plan on another day
// comes to now. Returns true when its plan changed (the caller settles the day).
function anchorActive() {
  const id = state.current && !isHold(state.current) ? state.current.googleId : null;
  const m = id && state.taskMeta['g:' + id];
  if (!m || !m.plan) return false;
  const day = localDate();
  const n = new Date();
  n.setSeconds(0, 0);
  const now = n.getTime();
  const len = m.plan.mins * 60e3;
  let a = Date.parse(m.plan.start);
  if (Number.isNaN(a) || localDate(new Date(a)) !== day) a = now;
  const doneIds = new Set((today.done || []).map((t) => t.id));
  const others = planBlocks(day)
    .filter((x) => x.id !== id)
    .map((x) => {
      const base = String(x.id).split('#')[0];
      return { a: x.a, b: x.b, pinned: !doneIds.has(base) && !!(state.taskMeta['g:' + base] || {}).pinned };
    });
  const since = state.open && state.open.key === 'g:' + id ? Date.parse(state.open.start) : null;
  const r = planning.anchorRunning({ a, b: a + len }, now, others, since);
  const mins = Math.max(5, Math.round((r.b - r.a) / 60e3));
  if (r.a === Date.parse(m.plan.start) && mins === m.plan.mins) return false;
  m.plan = { ...m.plan, start: new Date(r.a).toISOString(), mins };
  m.goal = new Date(r.a + mins * 60e3).toISOString();
  return true;
}

// Today's open planned blocks on a day, as [{ id, a, b }] (ms).
function dayBlocks(day) {
  const out = [];
  for (const t of today.open || []) {
    const p = state.taskMeta['g:' + t.id] && state.taskMeta['g:' + t.id].plan;
    const a = p ? Date.parse(p.start) : NaN;
    if (!Number.isNaN(a) && localDate(new Date(a)) === day) out.push({ id: t.id, a, b: a + p.mins * 60e3 });
  }
  return out;
}

// Started after sitting idle (from anywhere: Now, View, the Planner, a
// reminder): One Focus offers to count that idle stretch as this task.
function idleBefore() {
  const o = state.open;
  return o && o.key === 'idle' ? Date.now() - Date.parse(o.start) : 0;
}
function offerClaim(idleMs) {
  if (idleMs >= 5 * 60e3 && feat('idleClaim') && win && !win.isDestroyed()) win.webContents.send('claim:offer', idleMs);
}

ipcMain.handle('current:start', async (_e, rawId) => {
  if (!client) return { error: 'Connect Google Tasks in Settings first.' };
  const id = rawId && rid(rawId);
  const t = id ? today.open.find((x) => x.id === id) : snapshot().next;
  if (!t) return { error: 'Nothing in the list to start.' };
  // Starting something else ends a break.
  if (state.breakTimer && state.breakTimer.breakStart) state.breakTimer = Breaks.back(state.breakTimer, Date.now());
  const was = idleBefore();
  tracker.setCurrent({ key: 'g:' + t.id, title: t.title, googleId: t.id });
  // After the switch: the task you left no longer holds its slot, so the plan comes to now.
  pullPlanToNow(t.id);
  if (anchorActive()) settleDay(localDate(), null, false, { quiet: true }), store.save(state);
  offerClaim(was);
  push();
  // Instant: moving it to the top of the list happens in Google in the background.
  const lst = listFor(t.id);
  if ((today.open.find((x) => listFor(x.id) === lst) || t).id !== t.id) placeTask(t.id, lst, null), push();
  return { ok: true };
});

// Forgot to press Start: count the idle stretch just before it as this task.
ipcMain.handle('idle:claim', () => {
  const cur = state.current;
  if (!cur || isHold(cur)) return snapshot();
  const since = Date.parse(cur.since);
  const idle = [...state.sessions].reverse().find((s) => s.key === 'idle' && Math.abs(Date.parse(s.end) - since) < 5000);
  if (idle && tracker.convertSession(idle, cur)) state.current.since = idle.start;
  store.save(state);
  push();
  return snapshot();
});

// Hold: pause the running task for a meeting, call, break… and come back.
ipcMain.handle('hold:start', (_e, raw) => {
  const name = String(raw || '').trim().slice(0, 40);
  if (!name) return snapshot();
  const hit = state.holdNames.find((h) => h.name.toLowerCase() === name.toLowerCase());
  if (hit) hit.lastUsed = nowIso();
  else state.holdNames.push({ name, lastUsed: nowIso() });
  if (!isHold(state.current)) state.held = state.current;
  tracker.setCurrent({ key: 'hold:' + (hit ? hit.name : name), title: hit ? hit.name : name, googleId: null });
  store.save(state);
  push();
  return snapshot();
});

ipcMain.handle('hold:end', () => {
  if (state.breakTimer && state.breakTimer.breakStart) state.breakTimer = Breaks.back(state.breakTimer, Date.now());
  const held = state.held;
  state.held = null;
  let back = null;
  if (held && held.googleId) {
    const live = today.open.find((t) => t.id === held.googleId);
    if (live) back = { key: held.key, title: live.title, googleId: live.id };
  } else if (held) back = { key: held.key, title: held.title, googleId: null };
  tracker.setCurrent(back);
  if (back) state.current.since = held.since; // time on task continues from before the hold
  state.checkFrom = nowIso();
  store.save(state);
  push();
  return snapshot();
});

ipcMain.handle('check:answer', async (_e, answer) => {
  if (answer === 'confirm') state.checkFrom = nowIso();
  if (answer === 'tomorrow') tracker.setCurrent(null); // stays first in the queue
  if (answer === 'done' && state.current && state.current.googleId) completeNow(state.current.googleId);
  store.save(state);
  closeCheck();
  push();
  return snapshot();
});

ipcMain.handle('session:edit', (_e, op, id, payload = {}) => {
  let ok = false;
  if (op === 'edit') ok = tracker.editSession(id, payload);
  else if (op === 'split') ok = tracker.splitSession(id, payload.at, String(payload.name || '').trim().slice(0, 40));
  else if (op === 'delete') ok = tracker.deleteSession(id);
  else if (op === 'convert' && payload.key) ok = tracker.convertSession(id, payload);
  else if (op === 'add' && payload.key) ok = tracker.addSession({ key: payload.key, title: String(payload.title || ''), googleId: payload.googleId || null }, payload.start, payload.end);
  else if (op === 'openStart') ok = tracker.editOpenStart(payload.start);
  else if (op === 'stopAt') ok = tracker.stopAt(payload.at);
  push();
  return { ok };
});

// Stop: the running task stops (it stays in the list, first in the queue);
// time on it is logged up to now. A hold stays a hold: Back ends that.
ipcMain.handle('current:stop', () => {
  if (isHold(state.current)) return snapshot();
  tracker.setCurrent(null);
  closeCheck();
  store.save(state);
  push();
  return snapshot();
});

// Finishing a task is instant: it leaves the lists (and stops, if it was
// running) right away; Google is told in the background, then a sync. Until
// Google confirms, syncs keep treating it as done. If Google refuses, the
// next sync brings it back and the error shows.
function setStatus(id, status, completed) {
  const h = holds.set(id, { status }, { completed });
  const lst = listFor(id);
  toGoogle((c) => c.patch(lst, rid(id), status === 'completed' ? { status } : { status, completed: null }), h.sent, h.failed);
}
function completeNow(id, at = nowIso()) {
  if (!client || !state.google.listId || !id) return false;
  doneAt.set(id, at);
  const t = today.open.find((x) => x.id === id);
  if (t) {
    const d = { ...t, completed: at };
    today = { ...today, open: today.open.filter((x) => x.id !== id), done: [d, ...today.done], recent: [d, ...(today.recent || [])] };
  }
  if (state.current && state.current.googleId === id && !isHold(state.current)) tracker.setCurrent(null), finishLate(t);
  if (state.backlog && state.backlog.on) {
    state.backlog = Backlog.drop(state.backlog, id);
    runLaunches();
  }
  store.save(state);
  push();
  setStatus(id, 'completed', at);
  return true;
}

// Not done after all: instant too. It goes back to the open list here at once
// (and its logged completion is removed); Google catches up in the background.
// The open list with t back in its own spot (Google keeps a done task's place).
function backIn(t) {
  const at = new Map(googleOrder.map((x, i) => [x, i]));
  const own = at.get(t.id);
  const i = own === undefined ? -1 : today.open.findIndex((x) => listFor(x.id) === (t.list || state.google.listId) && at.get(x.id) > own);
  return i < 0 ? [...today.open, t] : [...today.open.slice(0, i), t, ...today.open.slice(i)];
}
function reopenNow(id) {
  if (!client || !state.google.listId || !id) return false;
  const t = [...(today.done || []), ...(today.recent || [])].find((x) => x.id === id);
  if (t) {
    const drop = (list) => (list || []).filter((x) => x.id !== id);
    const o = { ...t, completed: null };
    today = { ...today, open: today.open.some((x) => x.id === id) ? today.open : backIn(o), done: drop(today.done), recent: drop(today.recent) };
    if (state.backlog && state.backlog.on) state.backlog = Backlog.ensure(state.backlog, { id, title: t.title, list: t.list || state.google.listId });
  }
  tracker.removeCompletion('g:' + id);
  // Time counted because it was finished right after a late start goes back to idle.
  const lm = state.taskMeta['g:' + id];
  if (lm && lm.lateLog) {
    for (const start of lm.lateLog) tracker.convertSession({ key: 'g:' + id, start }, { key: 'idle', title: 'Idle' });
    delete lm.lateLog;
  }
  store.save(state);
  push();
  setStatus(id, 'needsAction', null);
  return true;
}

// Delete: gone at once here; Google is told in the background.
function deleteNow(rawId) {
  const id = rid(rawId);
  const lst = listFor(id); // before it leaves the lists
  pendingGone.set(id, Infinity);
  const drop = (list) => (list || []).filter((t) => t.id !== id);
  today = { ...today, open: drop(today.open), done: drop(today.done), recent: drop(today.recent) };
  pendingAdd.delete(rawId);
  if (state.current && state.current.googleId === id) tracker.setCurrent(null);
  delete state.taskMeta['g:' + id]; // its plan and repeat go with it
  const linger = () => {
    const until = Date.now() + 60e3;
    pendingGone.set(id, until);
    pendingGone.set(rid(id), until);
  };
  // Already gone in Google counts as done.
  toGoogle((c) => c.remove(lst, rid(id)).catch((e) => (/not found|404|deleted/i.test(e.message) ? null : Promise.reject(e))), linger);
}

async function taskAction(action, rawId, value) {
  const id = typeof rawId === 'string' ? rid(rawId) : rawId;
  if (!client || !state.google.listId) return { error: 'Connect Google Tasks in Settings first.' };
  const listId = listFor(id);
  const title = typeof value === 'string' ? value.trim().slice(0, 1024) : '';
  // Add targets: "today", "day:YYYY-MM-DD", "list:<id>", or "list:<id>|YYYY-MM-DD".
  const addM = typeof id === 'string' ? /^(?:list:([^|]+))?(?:\|?(?:day:)?(\d{4}-\d{2}-\d{2}))?$/.exec(id) : null;
  const addTarget = addM && addM[1] ? addM[1] : null;
  const addDay = id === 'today' ? todayDue() : addM && addM[2] ? addM[2] : null;
  if (action === 'complete') return completeNow(id) ? { ok: true } : { error: 'Couldn’t finish it.' };
  if (action === 'reopen') return reopenNow(id) ? { ok: true } : { error: 'Couldn’t reopen it.' };
  if (action === 'sort') {
    sortList(isShownList(rawId) ? rawId : state.google.listId);
    store.save(state);
    push();
    return { ok: true };
  }
  if (action === 'setDay') {
    // View's day for a task (Today, Tomorrow, a date, or none): its date.
    const d = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? (value < localDate() ? localDate() : value) : null;
    setDue(id, d);
    store.save(state);
    push();
    return { ok: true };
  }
  try {
    if (action === 'rename' && title) {
      editTask(id, { title });
      if (state.current && state.current.googleId === id) tracker.setCurrent({ ...state.current, title });
      push();
      return { ok: true };
    } else if (action === 'add' && title) {
      // Added from the Today tab: scheduled for today. From All: no date. Instant.
      addLocally({ title, due: addDay, list: addTarget || undefined });
      store.save(state);
      push();
      return { ok: true };
    } else if (action === 'schedule') {
      setDue(id, localDate());
    } else if (action === 'unschedule') {
      // Later: off today. Clears its date and any planned time.
      const m = state.taskMeta['g:' + id];
      if (m) delete m.goal;
      setDue(id, null);
    } else if (action === 'skip') {
      if (!skipRepeat(id)) return { error: 'Couldn’t skip it.' };
    } else if (action === 'delete') {
      deleteNow(rawId);
      store.save(state);
      push();
      return { ok: true };
    }
    else if (action === 'focus') placeTask(id, listId, null);
    else if (action === 'move') placeTask(id, listId, value && listFor(value) === listId ? value : null);
    else if (action === 'addStart' && title) {
      // Switch to something unplanned: add it to the top and start it now. Instant.
      const t = addLocally({ title, due: todayDue() }, { top: true });
      if (isHold(state.current)) state.held = null;
      tracker.setCurrent({ key: 'g:' + t.id, title: t.title, googleId: t.id });
      push();
      return { ok: true };
    }
    store.save(state);
    push();
    return { ok: true };
  } catch (e) {
    return { error: e.message };
  }
}
ipcMain.handle('task:action', (_e, action, rawId, value) => taskAction(action, rawId, value));

// A new Google list (Planner → Tasks rail): made in Google, then shown.
ipcMain.handle('list:create', async (_e, name) => {
  const title = typeof name === 'string' ? name.trim().slice(0, 100) : '';
  if (!client || !state.google.listId || !title) return snapshot();
  try {
    const l = await client.createList(title);
    state.google.lists = [...(state.google.lists || []).filter((x) => x.id !== l.id), l];
    const extra = (state.settings.extraLists || []).filter((x) => x && x !== state.google.listId);
    if (extra.length < 12) state.settings.extraLists = [...extra, l.id];
    state.backlog = Backlog.fromLists(state.backlog, shownLists(), today.open);
    store.save(state);
    resync();
  } catch (e) {
    today = { ...today, error: e.auth ? 'Google sign-in expired. Reconnect in Settings.' : `Couldn’t make the list. ${e.message}` };
  }
  push();
  return snapshot();
});

// Delete a Google list and its tasks (Planner → Tasks rail). First call: how
// many open tasks it holds in Google. It's deleted only when the count the user
// agreed to still holds; otherwise the new count comes back. Queued edits (a
// task just moved out) reach Google first. The main list can't be deleted.
ipcMain.handle('list:delete', async (_e, id, count) => {
  if (!client || typeof id !== 'string' || !id || id === state.google.listId) return { error: 'This list can’t be deleted.' };
  try {
    await gQueue;
    const open = (await client.listTasks(id)).filter((t) => t.status !== 'completed' && !t.parent && (t.title || '').trim()).length;
    if (count !== open) return { count: open };
    await client.deleteList(id);
  } catch (e) {
    return { error: e.auth ? 'Google sign-in expired. Reconnect in Settings.' : `Couldn’t delete the list. ${e.message}` };
  }
  const mine = (t) => (t.list || state.google.listId) === id;
  const had = (x) => !!(x && x.googleId && today.open.some((t) => t.id === x.googleId && mine(t)));
  if (had(state.current)) tracker.setCurrent(null);
  if (had(state.held)) state.held = null;
  const keep = (list) => (list || []).filter((t) => !mine(t));
  today = { ...today, open: keep(today.open), done: keep(today.done), recent: keep(today.recent) };
  state.google.lists = (state.google.lists || []).filter((l) => l.id !== id);
  state.settings.extraLists = (state.settings.extraLists || []).filter((x) => x !== id);
  state.backlog = Backlog.fromLists(state.backlog, shownLists(), today.open);
  store.save(state);
  push();
  resync();
  return { ok: true };
});

// Category and/or rating for a finished task. A new category name is added.
ipcMain.handle('task:meta', (_e, key, patch) => {
  if (!key) return snapshot();
  const meta = (state.taskMeta[key] = { ...(state.taskMeta[key] || {}) });
  if (typeof patch.category === 'string' && patch.category.trim()) {
    const name = patch.category.trim().slice(0, 40);
    const hit = state.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (hit) hit.lastUsed = new Date().toISOString();
    else state.categories.push({ name, lastUsed: new Date().toISOString() });
    meta.category = hit ? hit.name : name;
  }
  if (Number.isInteger(patch.rating) && patch.rating >= 1 && patch.rating <= 5) meta.rating = patch.rating;
  // Goal: the time you want this task finished by (ISO), or null to clear.
  if ('goal' in patch) {
    if (patch.goal && !Number.isNaN(Date.parse(patch.goal))) meta.goal = new Date(patch.goal).toISOString();
    else delete meta.goal;
  }
  // Pinned: Fit leaves this task where it is.
  if ('pinned' in patch) {
    if (patch.pinned) meta.pinned = true;
    else delete meta.pinned;
  }
  store.save(state);
  push();
  return snapshot();
});

ipcMain.handle('settings:update', async (_e, patch) => {
  const allowed = ['showSince', 'showElapsed', 'alwaysOnTop', 'listName', 'clientId', 'clientSecret', 'askCategory', 'askRating', 'launchAtLogin'];
  const prev = { ...state.settings };
  for (const k of allowed) if (k in patch) state.settings[k] = typeof patch[k] === 'string' ? patch[k].trim() : !!patch[k];
  for (const k of ['plannerBlurClose', 'shortcuts', 'remindBlocks', 'remindOver', 'colorTime'])
    if (k in patch) state.settings[k] = !!patch[k];
  if (patch.features && typeof patch.features === 'object') {
    const f = { ...(state.settings.features || {}) };
    const wasOne = feat('oneColumn');
    for (const [k, v] of Object.entries(patch.features)) if (FEATURES.includes(k)) f[k] = !!v;
    state.settings.features = f;
    if (!wasOne && feat('oneColumn')) settleAll(); // switched on: tidy what overlaps now
  }
  // Settings → Lists: the lists to show, main first.
  if (Array.isArray(patch.showLists)) {
    const known = new Map((state.google.lists || []).map((l) => [l.id, l.title]));
    const ids = patch.showLists.filter((x) => typeof x === 'string' && known.has(x)).slice(0, 13);
    if (ids.length) {
      state.google.listId = ids[0];
      state.settings.listName = known.get(ids[0]);
      prev.listName = state.settings.listName; // not a rename: keep the id
      patch.extraLists = ids.slice(1);
    }
  }
  if (Array.isArray(patch.extraLists)) {
    state.settings.extraLists = patch.extraLists.filter((x) => typeof x === 'string' && x.length < 200).slice(0, 12);
    state.backlog = Backlog.fromLists(state.backlog, shownLists(), today.open);
    resync();
  }
  // Settings → Lists → New tasks: a list, 'now' (Now's list) or 'time' (the schedule).
  if (patch.addTo && typeof patch.addTo === 'object') {
    const a = patch.addTo;
    const okId = (x) => typeof x === 'string' && x.length < 200;
    state.settings.addTo = {
      list: okId(a.list) ? a.list : null, // an id, 'now' or 'time'
      sched: (Array.isArray(a.sched) ? a.sched : []).filter((x) => x && /^\d{2}:\d{2}$/.test(x.at) && okId(x.list)).slice(0, 24).map((x) => ({ at: x.at, list: x.list })),
    };
  }
  if ('stepsWrap' in patch) state.settings.stepsWrap = !!patch.stepsWrap;
  if ('stepsDone' in patch) state.settings.stepsDone = patch.stepsDone === 'strike' ? 'strike' : 'hide';
  if ('stepsShow' in patch) state.settings.stepsShow = patch.stepsShow === 'all' ? 'all' : Math.min(Math.max(Math.round(+patch.stepsShow) || 0, 0), 20);
  if ('nowColor' in patch) state.settings.nowColor = ['white', 'blue', 'orange'].includes(patch.nowColor) || /^#[0-9a-f]{6}$/i.test(String(patch.nowColor)) ? patch.nowColor : 'white';
  if ('popupStyle' in patch) state.settings.popupStyle = ['corner', 'bar', 'center'].includes(patch.popupStyle) ? patch.popupStyle : 'corner';
  if ('settingsMode' in patch) state.settings.settingsMode = patch.settingsMode === 'modal' ? 'modal' : 'inline';
  if ('appMode' in patch) state.settings.appMode = patch.appMode === 'light' ? 'light' : 'full';
  if ('cornerToday' in patch) state.settings.cornerToday = ['tl', 'tr', 'bl', 'br'].includes(patch.cornerToday) ? patch.cornerToday : 'off';
  // Planner → Week: days in view (1, 3 or 7), and which lists the tray takes tasks from (null = all).
  if ('weekDays' in patch) state.settings.weekDays = [1, 3, 7].includes(+patch.weekDays) ? +patch.weekDays : 7;
  if ('trayLists' in patch) state.settings.trayLists = Array.isArray(patch.trayLists) ? patch.trayLists.filter((x) => typeof x === 'string' && x.length < 200).slice(0, 20) : null;
  if ('startEarly' in patch) state.settings.startEarly = patch.startEarly === 'keep' ? 'keep' : 'push';
  if ('workHours' in patch) {
    state.settings.workHours = patch.workHours === 'free' ? 'free' : 'fit';
    if (fitOn()) for (let i = 0; i < 31; i++) fitDay(localDate(new Date(Date.now() + i * 86400e3)));
  }
  // Planner → Week: days shown as a list rather than on the clock (dates, today on).
  if ('listDays' in patch) state.settings.listDays = Array.isArray(patch.listDays) ? [...new Set(patch.listDays.filter((x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && x >= localDate()))].slice(0, 60) : [];
  if ('plannerTab' in patch) state.settings.plannerTab = ['today', 'week', 'tasks'].includes(patch.plannerTab) ? patch.plannerTab : 'today';
  if ('autoPlan' in patch) {
    const a = patch.autoPlan || {};
    state.settings.autoPlan = {
      mode: ['off', 'startEnd', 'every', 'times'].includes(a.mode) ? a.mode : 'startEnd',
      every: [2, 3, 4].includes(+a.every) ? +a.every : 3,
      times: (Array.isArray(a.times) ? a.times : []).filter((x) => /^\d{2}:\d{2}$/.test(x)).slice(0, 6),
    };
  }
  if ('shortcutMod' in patch && SHORTCUT_MODS[patch.shortcutMod]) state.settings.shortcutMod = patch.shortcutMod;
  if (patch.shortcutFKeys && typeof patch.shortcutFKeys === 'object') {
    const k = { ...F_DEFAULT, ...(state.settings.shortcutFKeys || {}) };
    for (const [name, v] of Object.entries(patch.shortcutFKeys)) {
      const key = String(v || '').trim().toUpperCase().replace(/^(\d+)$/, 'F$1');
      if (['today', 'week', 'settings', 'update'].includes(name) && /^F([1-9]|1[0-2])$/.test(key)) k[name] = key;
    }
    state.settings.shortcutFKeys = k;
  }
  if (patch.shortcutKeys && typeof patch.shortcutKeys === 'object') {
    const k = { today: 'T', week: 'W', settings: 'S', update: 'U', ...(state.settings.shortcutKeys || {}) };
    for (const [name, v] of Object.entries(patch.shortcutKeys)) {
      const key = String(v || '').trim().toUpperCase();
      if (['today', 'week', 'settings', 'update'].includes(name) && /^[A-Z0-9]$/.test(key)) k[name] = key;
    }
    state.settings.shortcutKeys = k;
  }
  if ('appMode' in patch || 'shortcuts' in patch || 'shortcutMod' in patch || 'shortcutKeys' in patch || 'shortcutFKeys' in patch) applyShortcuts();
  if ('dayStructure' in patch) state.settings.dayStructure = cleanStructure(patch.dayStructure);
  if ('logView' in patch) state.settings.logView = patch.logView === 'sessions' ? 'sessions' : 'summary';
  if ('mapGoals' in patch) state.settings.mapGoals = !!patch.mapGoals;
  if ('flex' in patch) state.settings.flex = cleanFlex(patch.flex);
  if ('sounds' in patch) state.settings.sounds = Sounds.clean({ ...(state.settings.sounds || {}), ...(patch.sounds || {}) });
  if ('breaks' in patch) state.settings.breaks = Breaks.clean({ ...(state.settings.breaks || {}), ...(patch.breaks || {}) });
  if ('reviewUrl' in patch) {
    const u = String(patch.reviewUrl || '').trim();
    state.settings.reviewUrl = /^https?:\/\/\S+$/i.test(u) ? u : '';
  }
  if ('goalDisplay' in patch) state.settings.goalDisplay = ['ring', 'ringPct', 'text'].includes(patch.goalDisplay) ? patch.goalDisplay : 'ring';
  if ('joltMinutes' in patch) state.settings.joltMinutes = [0, 30, 60, 90, 120].includes(+patch.joltMinutes) ? +patch.joltMinutes : 0;
  if (patch.taskView && typeof patch.taskView === 'object')
    for (const k of ['tasks', 'days']) if (['modal', 'side'].includes(patch.taskView[k])) state.settings.taskView = { ...state.settings.taskView, [k]: patch.taskView[k] };
  if ('dupEdits' in patch) state.settings.dupEdits = ['ask', 'one', 'all'].includes(patch.dupEdits) ? patch.dupEdits : 'ask';
  if ('archiveAfter' in patch) state.settings.archiveAfter = [0, 24, 72, 168].includes(+patch.archiveAfter) ? +patch.archiveAfter : 72;
  if ('checkMinutes' in patch) state.settings.checkMinutes = [0, 60, 120, 180].includes(+patch.checkMinutes) ? +patch.checkMinutes : 120;
  if ('awayMinutes' in patch) state.settings.awayMinutes = [5, 10, 20, 30].includes(+patch.awayMinutes) ? +patch.awayMinutes : 10;
  if ('endOfDay' in patch) state.settings.endOfDay = /^\d{2}:\d{2}$/.test(patch.endOfDay) ? patch.endOfDay : '';
  if (state.settings.launchAtLogin !== prev.launchAtLogin) applyLoginItem();
  if (!state.settings.listName) state.settings.listName = 'One Focus';
  if (state.settings.alwaysOnTop !== prev.alwaysOnTop) win.setAlwaysOnTop(state.settings.alwaysOnTop);
  const listChanged = state.settings.listName !== prev.listName;
  if (listChanged) state.google.listId = null;
  if (state.settings.clientId !== prev.clientId || state.settings.clientSecret !== prev.clientSecret) makeClient();
  store.save(state);
  if (listChanged) await resync();
  push();
  return snapshot();
});

ipcMain.handle('google:connect', async () => {
  const { clientId, clientSecret } = state.settings;
  if (!clientId || !clientSecret) return { error: 'Add your Client ID and Client secret first.' };
  try {
    const tokens = await google.signIn({ clientId, clientSecret, openExternal: (u) => shell.openExternal(u) });
    if (!tokens.refresh_token) return { error: 'Google didn’t return a sign-in token. Try connecting again.' };
    store.setRefreshToken(state, tokens.refresh_token);
    state.google.connectedAt = new Date().toISOString();
    state.google.listId = null;
    store.save(state);
    makeClient();
    client.setAccess(tokens);
    await resync();
    return { ok: true };
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle('google:disconnect', () => {
  const token = store.getRefreshToken(state);
  if (token) google.revoke(token);
  store.setRefreshToken(state, null);
  state.google.listId = null;
  client = null;
  today = { open: [], done: [], syncedAt: null, error: null };
  tracker.setCurrent(null);
  store.save(state);
  push();
  return snapshot();
});

// ---------- lifecycle ----------

// Open at login: written to Windows' startup list on every launch (not only
// when the switch is flipped), so an update or a reinstall can't quietly drop
// it. Only for the installed app, never for a dev run.
function applyLoginItem() {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({ openAtLogin: !!state.settings.launchAtLogin, path: process.execPath, args: [] });
  } catch {}
}

// One copy at a time (a login start plus a manual one would sync and start
// Claude sessions twice). A second start just brings this one forward.
if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => win && !win.isDestroyed() && bringToFront(win));

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('com.onefocus.app'); // so Windows shows its notifications
  if (!app.hasSingleInstanceLock()) return;
  state = store.load();
  keepPatterns();
  state.saved = Saved.clean(state.saved);
  state.settings.dayStructure = cleanStructure(state.settings.dayStructure);
  // Auto archive counts from here for tasks already overdue, so an old pile gets its 72 hours too.
  if (!state.archiveFrom) state.archiveFrom = Date.now();
  // Flex's Tasks box shows today by default (0.99); set once for older setups.
  if (!state.flexToday) {
    state.flexToday = true;
    const fo = state.settings.flex && state.settings.flex.opts;
    if (fo && fo.tasks) fo.tasks.day = 'today';
  }
  tracker = new Tracker(state, () => store.save(state));
  tracker.idleOff = beforeWorkday(); // set before recover opens a session
  tracker.recover();
  makeClient();
  createWindow();
  sync();
  setupUpdates();
  watchCorners();
  applyShortcuts();
  if (state.claude && state.claude.on) startClaude();
  startRelay();
  applyLoginItem();
  app.on('will-quit', () => globalShortcut.unregisterAll());

  setInterval(sync, SYNC_MS);
  setInterval(newDay, 1000);

  // Heartbeat keeps crash recovery accurate. After N minutes (Settings) with no
  // input you're "away": task time stops and idle time runs instead,
  // back-dated to when input stopped.
  setInterval(() => {
    const idle = powerMonitor.getSystemIdleTime();
    const awayAfter = (state.settings.awayMinutes || 10) * 60;
    // A Hold is time away from the keyboard on purpose (a break, a call): it
    // keeps counting while you're idle.
    const holding = isHold(state.current);
    if (idle >= awayAfter && !tracker.away && !holding) tracker.setAway(true, new Date(Date.now() - idle * 1000).toISOString());
    else if (idle < awayAfter && tracker.away) tracker.setAway(false);
    tracker.setIdleOff(beforeWorkday());
    tracker.heartbeat();
    if (update.status === 'ready' && !check && (idle >= 5 || tracker.away)) installUpdate();
    // A chat that went quiet past Claude's estimate: probably your turn.
    if (state.backlog) {
      const was = state.backlog;
      state.backlog = Backlog.expireTurns(state.backlog);
      if (state.backlog !== was) store.save(state);
    }
    sortDaily();
    checkDue();
    checkBreak();
    checkReminders();
    checkQuality();
    checkAutoPlan();
    push();
  }, HEARTBEAT_MS);

  // Locking the screen for a break doesn't stop a Hold (sleep still does).
  powerMonitor.on('lock-screen', () => (isHold(state.current) || tracker.pause('lock'), push()));
  powerMonitor.on('unlock-screen', () => (tracker.resume('lock'), sync(), setTimeout(checkAutoPlan, 4000), shortcutTaken.length && applyShortcuts()));
  powerMonitor.on('suspend', () => (tracker.pause('sleep'), push()));
  powerMonitor.on('resume', () => (tracker.resume('sleep'), sync(), setTimeout(checkAutoPlan, 4000), shortcutTaken.length && applyShortcuts()));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => ((quitting = true), tracker && tracker.pause('quit')));

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
