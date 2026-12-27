// Local state: settings, the time log, and the Google sign-in token.
// Everything lives in one JSON file in the OS user-data folder.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  settings: {
    showSince: true,
    showElapsed: true,
    alwaysOnTop: false,
    listName: 'One Focus',
    extraLists: [], // more Google Tasks lists shown as their own sections (ids)
    clientId: '',
    clientSecret: '',
    askCategory: false, // category chips after Done (off on a new install)
    askRating: false, // 1–5 stars after Done (off on a new install)
    joltMinutes: 60, // 0 = off
    goalDisplay: 'ring', // ring | ringPct | text
    setupMode: 'modal', // modal = its own window on the main monitor; inline = inside One Focus
    appMode: 'full', // full | light (just the Google Tasks wrapper, as before Setup)
    plannerBlurClose: true, // clicking outside the Planner closes it
    cornerToday: 'tl', // screen corner (main monitor) to triple-bump for the Planner; off | tl | tr | bl | br
    plannerTab: 'today', // the tab the Planner shortcut and corner open on: today | week | tasks
    shortcuts: true, // global shortcuts for the Planner / Settings / notes to Claude
    shortcutMod: 'ctrlAlt', // ctrlAlt | ctrlShift | altShift
    shortcutKeys: { today: 'T', week: 'W', settings: 'S' },
    shortcutFKeys: { today: 'F8', week: 'F9', settings: 'F10' }, // used with shortcutMod 'shift'
    autoPlan: { mode: 'startEnd', every: 3, times: ['09:00', '13:30'] }, // off | startEnd | every | times
    remindBlocks: true, // when a planned block starts
    remindOver: true, // when the running task passes its planned end
    colorTime: false, // green/red planned blocks by how long they really took
    popupStyle: 'corner', // reminder popup: corner (bottom right) | bar (top middle) | center
    settingsMode: 'inline', // inline = inside One Focus; modal = in the Planner window on the main monitor
    dayStructure: null, // { start, end, work: [[from, to]], fixed: [[from, to, name]], types, week, dates } or null
    mapGoals: true, // show goal markers on the Map
    logView: 'summary', // summary | sessions
    reviewUrl: '', // opened by "Hop off" when the day's tasks are done
    taskView: { tasks: 'modal', days: 'side' }, // a task's details in Planner → Tasks / Today and Week: 'modal' | 'side'
    dupEdits: 'ask', // renaming / changing the length of a duplicated task: 'ask' | 'one' | 'all'
    archiveAfter: 72, // hours overdue before a task is archived; 0 = off
    checkMinutes: 120, // "Still on this?" after a task runs this long; 0 = off
    endOfDay: '', // "HH:MM" to check a still-running task; '' = off
    awayMinutes: 10, // no input this long = away (counts as idle)
    launchAtLogin: false,
  },
  google: { refreshToken: null, listId: null, connectedAt: null },
  current: null, // { key, title, googleId, since }
  open: null, // the session being timed right now: { key, title, googleId, start }
  sessions: [], // finished sessions: { key, title, googleId, start, end }
  completions: [], // { key, title, googleId, at }
  heartbeat: null,
  categories: [], // { name, lastUsed }
  taskMeta: {}, // task key -> { category, rating }
  window: null, // last window bounds { x, y, width, height }
  held: null, // the task paused by a Hold, restored by "Back to"
  holdNames: [], // { name, lastUsed }
  checkFrom: null, // last "Still on this?" confirm
  eodDate: null, // day the end-of-day check last ran
  workedOn: null, // last day you started anything (idle counts from then, even before day start)
  saved: [], // days and groups of tasks to use again (src/saved.js)
  breaks: [], // one-off breaks placed in Setup: { id, start, mins }
  autoPlanFired: { date: null, at: [] }, // Planner auto-opens already done today
  remindFired: { date: null, ids: [] }, // reminders already shown today
  breakTimer: null, // { day, anchor, breakStart, snoozeUntil } (see breaks.js)
  backlog: { on: false, auto: true, slots: 3, items: {} }, // View's backlog mode (src/backlog.js)
};

const dir = () => app.getPath('userData');
const file = () => path.join(dir(), 'state.json');

function load() {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    saved = migrateV1();
  }
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    ...saved,
    settings: { ...base.settings, ...(saved.settings || {}) },
    google: { ...base.google, ...(saved.google || {}) },
  };
}

// v0.1 stored manual tasks in tasks.json; turn them into log sessions once.
function migrateV1() {
  try {
    const old = JSON.parse(fs.readFileSync(path.join(dir(), 'tasks.json'), 'utf8'));
    const sessions = old
      .filter((t) => t.text && t.startedAt && t.endedAt)
      .map((t) => ({ key: 'm:' + t.text, title: t.text, googleId: null, start: t.startedAt, end: t.endedAt }));
    return { sessions };
  } catch {
    return {};
  }
}

function save(state) {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, file());
}

function getRefreshToken(state) {
  const t = state.google.refreshToken;
  if (!t) return null;
  if (t.startsWith('enc:')) {
    try {
      return safeStorage.decryptString(Buffer.from(t.slice(4), 'base64'));
    } catch {
      return null;
    }
  }
  return t.replace(/^plain:/, '');
}

function setRefreshToken(state, token) {
  if (!token) state.google.refreshToken = null;
  else if (safeStorage.isEncryptionAvailable())
    state.google.refreshToken = 'enc:' + safeStorage.encryptString(token).toString('base64');
  else state.google.refreshToken = 'plain:' + token;
}

// Same OS encryption for other tokens (the notes GitHub token).
function getSecret(stored) {
  if (!stored) return null;
  if (stored.startsWith('enc:')) {
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    } catch {
      return null;
    }
  }
  return stored.replace(/^plain:/, '');
}
function makeSecret(value) {
  if (!value) return null;
  return safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(value).toString('base64') : 'plain:' + value;
}

module.exports = { load, save, getRefreshToken, setRefreshToken, getSecret, makeSecret };
