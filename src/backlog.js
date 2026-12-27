// Backlog mode (View tab): every open task sits in one lane.
//   active    — in flight now (often an AI workflow running). Limited by slots.
//               turn 'you' = a request: it needs you (ask says what, e.g.
//               "review the latest batch"); 'agent' = running, you wait.
//               One Focus still holds: of everything in flight, the oldest
//               request is the one thing to do now.
//   queued    — waiting for a free slot, in order.
// Groups are the Google Tasks lists shown (fromLists): each list is one group
// with its own slots, and its own switch (lanes) for sorting its tasks into
// Active / Queued at all — a list with it off is a plain list. A group can start a Claude session when a slot opens:
// for the task that just took the slot (taskMsg), or, with nothing queued,
// with a standing message (emptyMsg) so Claude finds the next thing itself.
// A session started that way holds its slot ("pending") until Claude adds its
// task, or for 15 minutes. perHour caps launches per group.
// Auto mode fills free slots from the top of the queue. Pure: no Electron.

const LANES = ['active', 'queued'];
const MAX_SLOTS = 9;
const LAUNCH = ['off', 'code', 'chat'];
const PENDING_MS = 15 * 60e3;

function blank() {
  return { on: false, auto: true, slots: 3, items: {}, groups: null, pending: [], launched: [] };
}

const clamp = (n, a, z, d) => Math.min(Math.max(Math.round(+n) || d, a), z);

function normGroup(g = {}, i = 0) {
  return {
    id: String(g.id || 'g' + (i + 1)).replace(/[^\w=+\/-]/g, '').slice(0, 200) || 'g' + (i + 1),
    name: String(g.name || '').trim().slice(0, 40) || (i ? 'Group ' + (i + 1) : 'Active'),
    slots: clamp(g.slots, 1, MAX_SLOTS, 3),
    match: String(g.match || '').slice(0, 200),
    launch: LAUNCH.includes(g.launch) ? g.launch : 'off',
    dir: String(g.dir || '').slice(0, 500),
    taskMsg: g.taskMsg == null ? '{task}' : String(g.taskMsg).slice(0, 4000),
    emptyMsg: String(g.emptyMsg || '').slice(0, 4000),
    perHour: clamp(g.perHour, 1, 30, 6),
    lanes: g.lanes !== false, // Active / Queued for this list (off: a plain list)
  };
}

function normalize(bl) {
  const b = { ...blank(), ...(bl || {}) };
  b.items = { ...(b.items || {}) };
  // Evergreen is gone: what was there waits at the end of the queue.
  for (const [id, it] of Object.entries(b.items))
    if (it && it.lane === 'evergreen') {
      const next = { ...it, lane: 'queued', rank: 1e6 + (it.rank || 0) };
      delete next.lastDone;
      b.items[id] = next;
    }
  const seen = new Set();
  b.groups = (Array.isArray(b.groups) && b.groups.length ? b.groups : [{ id: 'main', name: 'Active', slots: b.slots }])
    .slice(0, 13)
    .map(normGroup)
    .map((g, i) => {
      let id = g.id;
      for (let n = i; seen.has(id); n++) id = g.id + n;
      seen.add(id);
      return id === g.id ? g : { ...g, id };
    });
  b.slots = b.groups.reduce((n, g) => n + g.slots, 0);
  b.pending = (Array.isArray(b.pending) ? b.pending : []).filter((p) => p && b.groups.some((g) => g.id === p.group));
  b.launched = Array.isArray(b.launched) ? b.launched : [];
  b.emptySig = { ...(b.emptySig || {}) };
  b.rev = { ...(b.rev || {}) }; // per group: ticks each time a task takes or leaves a slot
  return b;
}

const nextRank = (b, lane) => Object.values(b.items).filter((x) => x.lane === lane).reduce((n, x) => Math.max(n, x.rank || 0), 0) + 1;
const inLane = (b, lane) => Object.entries(b.items).filter(([, x]) => x.lane === lane);
const byRank = (x, y) => (x[1].rank || 0) - (y[1].rank || 0);

// Which group a task is in: chosen by hand (or fixed when it took a slot, so a
// rename can't move an active task), else the first whose words are in the
// title, else the first group.
function groupOf(b, id) {
  const it = b.items[id] || {};
  if (it.group && b.groups.some((g) => g.id === it.group)) return it.group;
  const title = String(it.title || '').toLowerCase();
  for (const g of b.groups) {
    const words = g.match.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
    if (words.some((w) => title.includes(w))) return g.id;
  }
  return b.groups[0].id;
}
const bump = (b, gid) => (b.rev[gid] = (b.rev[gid] || 0) + 1);
const groupById = (b, gid) => b.groups.find((g) => g.id === gid) || b.groups[0];
const activeIn = (b, gid) => inLane(b, 'active').filter(([id]) => groupOf(b, id) === gid).length;
const livePending = (b, now) => b.pending.filter((p) => Date.parse(p.until) > now.getTime());
const pendingIn = (b, gid, now) => livePending(b, now).filter((p) => p.group === gid).length;
const freeIn = (b, gid, now) => groupById(b, gid).slots - activeIn(b, gid) - pendingIn(b, gid, now);

// Tasks seen for the first time join the end of the queue; tasks no longer
// open (finished or deleted) leave — except ones added after this list was
// fetched (since, ms), which an older list can't know about yet. Titles are
// kept for the group words.
// prune: false (anywhere but a fresh sync) only adds what's missing.
// The local date, YYYY-MM-DD.
const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Work days never lie in the past: a day that has gone by becomes today.
function rollDays(b, now) {
  const today = dayOf(now);
  for (const [id, it] of Object.entries(b.items)) if (it.day && it.day < today) b.items[id] = { ...it, day: today };
  return b;
}

// Move the work day of the queued tasks planned for today (and any earlier)
// to another day — the whole list, or one group.
function pushDays(bl, to, now = new Date(), group = null) {
  const b = normalize(bl);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(to || ''))) return b;
  const today = dayOf(now);
  for (const [id, it] of inLane(b, 'queued')) if (it.day && it.day <= today && (!group || groupOf(b, id) === group)) b.items[id] = { ...it, day: to };
  return b;
}

function reconcile(bl, open, now = new Date(), { since = null, prune = true } = {}) {
  const b = rollDays(normalize(bl), now);
  const ids = new Set(open.map((t) => t.id));
  for (const [id, it] of Object.entries(b.items))
    if (prune && !ids.has(id) && !(since && Date.parse(it.addedAt || 0) >= since)) {
      if (it.lane === 'active') bump(b, groupOf(b, id));
      delete b.items[id];
    }
  for (const t of open) ensureItem(b, t, now);
  return b.auto ? fill(b, now) : b;
}
function ensureItem(b, t, now) {
  if (b.items[t.id]) {
    if (b.items[t.id].title !== t.title) b.items[t.id] = { ...b.items[t.id], title: t.title };
    return;
  }
  const at = t.updated && Date.parse(t.updated) < now.getTime() ? new Date(t.updated).toISOString() : now.toISOString();
  b.items[t.id] = { lane: 'queued', rank: nextRank(b, 'queued'), queuedAt: at, title: t.title, addedAt: now.toISOString(), ...(t.list ? { group: t.list } : {}) };
}

// The groups are the lists shown, in order ([{ id, name }]); every task is in
// its own list's group. Each list keeps its setup (slots, sessions, lanes);
// a newly shown list starts plain. The first time (groups were projects
// before), the main list takes over the first project's setup, with lanes on
// if backlog mode was. on = any list has lanes.
function fromLists(bl, lists, open = []) {
  if (!Array.isArray(lists) || !lists.length) return normalize(bl);
  const legacy = !(bl && Array.isArray(bl.groups) && bl.groups.some((g) => g && lists.some((l) => l.id === g.id) && 'lanes' in g));
  const b = normalize(bl);
  const old = new Map(b.groups.map((g) => [g.id, g]));
  b.groups = lists.slice(0, 13).map((l, i) => {
    const prev = old.get(l.id) || (legacy && i === 0 ? { ...b.groups[0], lanes: !!(bl && bl.on) } : { slots: 3, launch: 'off', lanes: false });
    return normGroup({ ...prev, id: l.id, name: l.name, match: '', lanes: legacy && i === 0 ? !!(bl && bl.on) : prev.lanes }, i);
  });
  const ids = new Set(b.groups.map((g) => g.id));
  for (const t of open) {
    const it = b.items[t.id];
    const gid = ids.has(t.list) ? t.list : b.groups[0].id;
    if (it && it.group !== gid) {
      const next = { ...it, group: gid };
      delete next.pinned;
      b.items[t.id] = next;
    }
  }
  b.pending = b.pending.filter((p) => ids.has(p.group));
  b.slots = b.groups.reduce((n, g) => n + g.slots, 0);
  b.on = b.groups.some((g) => g.lanes);
  return b;
}
// Flex's Tasks box with Backlog on: the lists it shows get their lanes, each
// once (so View can still switch one off). Off again: the lists it switched on
// go back to plain; ones that had lanes already keep them. box remembers them,
// { id: switched on here? }. Nothing to change: the same object back.
function boxLanes(bl, on, ids) {
  const box = (bl && bl.box) || {};
  if (on ? ids.every((id) => id in box) : !(bl && bl.box)) return bl;
  const b = normalize(bl);
  if (on) {
    b.box = { ...box };
    for (const g of b.groups)
      if (ids.includes(g.id) && !(g.id in box)) {
        b.box[g.id] = !g.lanes;
        g.lanes = true;
      }
  } else {
    for (const g of b.groups) if (box[g.id]) g.lanes = false;
    delete b.box;
  }
  b.on = b.groups.some((g) => g.lanes);
  return b;
}
// One task finished here (before Google confirms): it leaves its lane now.
function drop(bl, id, now = new Date()) {
  const b = normalize(bl);
  const it = b.items[id];
  if (!it) return b;
  if (it.lane === 'active') bump(b, groupOf(b, id));
  delete b.items[id];
  return b.auto ? fill(b, now) : b;
}

// One new task (e.g. just added by Claude): joins the queue, nothing pruned.
function ensure(bl, t, now = new Date()) {
  const b = normalize(bl);
  ensureItem(b, t, now);
  return b;
}

// Each group's free slots take its queued tasks, top first.
// Triggers (auto mode): a queued task moves into a free slot of its group
// only when its own trigger says so — a plain queued task waits for you.
//   'slot'        a slot in its group is free
//   'empty'       nothing is active in its group
//   'after:<id>'  that task is done (gone from the list)
//   'at:<iso>'    that time has come
function triggered(b, it, gid, now) {
  const w = String(it.when || '');
  if (w === 'slot') return true;
  if (w === 'empty') return activeIn(b, gid) === 0 && pendingIn(b, gid, now) === 0;
  if (w.startsWith('after:')) return !b.items[w.slice(6)];
  if (w.startsWith('at:')) return Date.parse(w.slice(3)) <= now.getTime();
  return false;
}
function fill(bl, now = new Date()) {
  const b = normalize(bl);
  b.pending = livePending(b, now);
  for (const g of b.groups) {
    if (!g.lanes) continue; // a plain list never fills slots
    let free = freeIn(b, g.id, now);
    for (const [id] of inLane(b, 'queued').filter(([x]) => groupOf(b, x) === g.id).sort(byRank)) {
      if (free <= 0) break;
      if (!triggered(b, b.items[id], g.id, now)) continue;
      const next = activate(b, b.items[id], g, now);
      delete next.when; // a trigger fires once
      b.items[id] = next;
      free--;
    }
  }
  return b;
}

// A task taking a slot in a group that starts sessions is due one — unless
// it came from Claude (it already has a session). Its group is fixed now.
function activate(b, it, g, now) {
  bump(b, g.id);
  const next = { ...it, lane: 'active', activeAt: now.toISOString(), since: now.toISOString(), turn: 'you', group: g.id };
  if (!it.group) next.pinned = true;
  if (((g.launch !== 'off' && g.taskMsg.trim()) || it.prompt) && !it.fromClaude) next.launchDue = true;
  else delete next.launchDue;
  return next;
}
const unpin = (it) => {
  const next = { ...it };
  if (next.pinned) delete next.group;
  delete next.pinned;
  return next;
};

// Put a task in a lane (and optionally a group, chosen by hand) at a
// position (null = the end). Into a full group it's refused; a slot held for
// a started session counts as taken (only Claude's own task frees it: claim).
function move(bl, id, lane, index = null, now = new Date(), group = null) {
  let b = normalize(bl);
  const it = b.items[id];
  if (!it || !LANES.includes(lane)) return b;
  const manual = group && b.groups.some((g) => g.id === group);
  const gid = manual ? group : groupOf(b, id);
  const changesGroup = gid !== groupOf(b, id);
  if (lane === 'active' && (it.lane !== 'active' || changesGroup) && freeIn(b, gid, now) <= 0) return b;
  let next = { ...it };
  if (manual) {
    next.group = group;
    delete next.pinned;
  }
  if (lane !== it.lane) {
    if (lane === 'active') next = activate(b, next, groupById(b, gid), now);
    else {
      if (it.lane === 'active') bump(b, groupOf(b, id));
      next = unpin({ ...next, lane });
      for (const k of ['since', 'turn', 'activeAt', 'launchDue']) delete next[k];
      if (lane === 'queued') next.queuedAt = now.toISOString();
    }
  }
  const order = inLane(b, lane)
    .filter(([x]) => x !== id)
    .sort(byRank)
    .map(([x]) => x);
  // The queue is shown per group, so a position there counts within the group.
  let at = index == null ? order.length : Math.min(Math.max(index, 0), order.length);
  if (lane === 'queued') {
    const peers = order.filter((x) => groupOf(b, x) === gid);
    at = index != null && index < peers.length ? order.indexOf(peers[Math.max(index, 0)]) : peers.length ? order.indexOf(peers[peers.length - 1]) + 1 : order.length;
  }
  order.splice(at, 0, id);
  b.items[id] = next;
  order.forEach((x, i) => (b.items[x] = { ...b.items[x], rank: i + 1 }));
  return b.auto && lane !== 'active' ? fill(b, now) : b;
}

// A task Claude just added: it never gets a session of its own, and if a
// session was started for its group, this is that session's task — it takes
// the held slot itself (not whatever else is queued).
function claim(bl, id, now = new Date()) {
  const b = normalize(bl);
  const it = b.items[id];
  if (!it) return b;
  let next = { ...it, fromClaude: true };
  delete next.launchDue;
  const gid = groupOf(b, id);
  const p = it.fromClaude ? null : livePending(b, now).find((x) => x.group === gid);
  if (p) {
    b.pending = b.pending.filter((x) => x !== p);
    if (next.lane !== 'active') next = activate(b, next, groupById(b, gid), now);
  }
  b.items[id] = next;
  return b;
}

// A start that failed: give back its held slot and its place in the hourly
// cap; a task that was marked running for it waits on you again.
function release(bl, gid, at, id = null, now = new Date()) {
  const b = normalize(bl);
  if (id && b.items[id] && b.items[id].lane === 'active') b.items[id] = { ...b.items[id], turn: 'you', since: now.toISOString() };
  b.pending = b.pending.filter((p) => !(p.group === gid && p.at === at));
  const i = b.launched.findIndex((l) => l.group === gid && l.at === at);
  if (i >= 0) b.launched.splice(i, 1);
  return b;
}

// Active: whose turn it is. Flipping restarts the clock for that state.
function setTurn(bl, id, turn, now = new Date()) {
  const b = normalize(bl);
  const it = b.items[id];
  if (!it || it.lane !== 'active' || !['you', 'agent'].includes(turn)) return b;
  b.items[id] = { ...it, turn, since: now.toISOString() };
  delete b.items[id].guess; // a real turn, not a guess from the time-out
  if (turn === 'agent') delete b.items[id].ask; // handed back: the request is answered
  return b;
}

// Chats can't tell One Focus when Claude stops typing for sure, so Claude
// gives an estimate (eta, minutes) when it starts working. Quiet for longer
// than that plus slack (a quarter more, and 2 minutes): probably your turn.
// No estimate: 15 minutes. Claude Code sessions (session) are told exactly by
// hooks, so they never time out.
const ETA_DEFAULT = 15;
const etaLimit = (it) => ((it.eta || ETA_DEFAULT) * 1.25 + 2) * 60e3;
function expireTurns(bl, now = new Date()) {
  const b = normalize(bl);
  let changed = false;
  for (const [id, it] of Object.entries(b.items)) {
    if (!it || it.lane !== 'active' || it.turn !== 'agent' || it.session) continue;
    if (now - Date.parse(it.since || 0) < etaLimit(it)) continue;
    b.items[id] = { ...it, turn: 'you', since: now.toISOString(), guess: true };
    changed = true;
  }
  return changed ? b : bl;
}

function patchItem(bl, id, patch, now = new Date()) {
  const b = normalize(bl);
  const it = b.items[id];
  if (!it) return b;
  const next = { ...it };
  if ('link' in patch) {
    const u = String(patch.link || '').trim();
    if (/^https?:\/\/\S+$/i.test(u)) next.link = u.slice(0, 2000);
    else delete next.link;
  }
  if ('ask' in patch) {
    const a = String(patch.ask || '').trim().slice(0, 200);
    if (a && it.lane === 'active') Object.assign(next, { ask: a, turn: 'you', since: it.turn === 'you' ? it.since : now.toISOString() });
    else delete next.ask;
  }
  if ('prompt' in patch) {
    const p = String(patch.prompt || '').trim().slice(0, 4000);
    if (p) next.prompt = p;
    else delete next.prompt;
  }
  if ('when' in patch) {
    const w = String(patch.when || '');
    if (/^(slot|empty|after:[\w-]{1,80}|at:\d{4}-\d{2}-\d{2}T[\d:.]+Z?)$/.test(w)) next.when = w;
    else delete next.when;
  }
  if ('day' in patch) {
    const d = String(patch.day || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) next.day = d < dayOf(now) ? dayOf(now) : d;
    else delete next.day;
  }
  if ('deadline' in patch) {
    const d = String(patch.deadline || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) next.deadline = d;
    else delete next.deadline;
  }
  if ('eta' in patch) {
    const n = Math.round(Number(patch.eta));
    if (n >= 1) next.eta = Math.min(n, 600);
    else delete next.eta;
  }
  if ('session' in patch) {
    const sid = String(patch.session || '').trim();
    if (/^[\w-]{6,80}$/.test(sid)) next.session = sid;
    else delete next.session;
  }
  if (patch.noLaunch) delete next.launchDue;
  b.items[id] = next;
  return b;
}

// A group's slots (the first group when none is named). Never fewer than
// what's active in it.
function setSlots(bl, n, now = new Date(), group = null) {
  const b = normalize(bl);
  const g = groupById(b, group);
  g.slots = Math.min(Math.max(Math.round(+n) || 1, 1, activeIn(b, g.id)), MAX_SLOTS);
  b.slots = b.groups.reduce((s, x) => s + x.slots, 0);
  return b.auto ? fill(b, now) : b;
}

// Replace the groups (from Settings). Tasks whose group is gone fall back to
// the words / the first group. Slots never drop below what's active.
function setGroups(bl, groups, now = new Date()) {
  const b = normalize({ ...normalize(bl), groups: Array.isArray(groups) && groups.length ? groups : null });
  for (const g of b.groups) g.slots = Math.min(Math.max(g.slots, activeIn(b, g.id)), MAX_SLOTS);
  b.slots = b.groups.reduce((n, g) => n + g.slots, 0);
  return b.auto ? fill(b, now) : b;
}

// Sessions to start now. Tasks that just took a slot in a launching group
// (over the hourly cap they wait for the next free start), then — auto mode,
// the Claude connection on (or Claude couldn't report back and the hold would
// never clear), nothing queued in the group, a slot free — one standing
// launch per group, which holds the slot. A standing launch happens once per
// state of the group: if its hold runs out with nothing added, it isn't
// restarted until a task in the group comes or goes. Returns the backlog
// (flags cleared, holds added) and the list.
function launches(bl, now = new Date(), { mcp = true } = {}) {
  const b = normalize(bl);
  const hourAgo = now.getTime() - 3600e3;
  b.launched = b.launched.filter((l) => Date.parse(l.at) > hourAgo);
  b.pending = livePending(b, now);
  const used = (gid) => b.launched.filter((l) => l.group === gid).length;
  const todo = [];
  for (const [id, it] of inLane(b, 'active').filter(([, x]) => x.launchDue)) {
    const g = groupById(b, groupOf(b, id));
    if ((g.launch === 'off' && !it.prompt) || it.fromClaude) {
      const next = { ...it };
      delete next.launchDue;
      b.items[id] = next;
      continue;
    }
    if (used(g.id) >= g.perHour) continue; // waits for the cap
    const next = { ...it, turn: 'agent', since: now.toISOString(), launchedAt: now.toISOString() }; // Claude is on it (a session One Focus started)
    delete next.launchDue;
    b.items[id] = next;
    const at = now.toISOString();
    b.launched.push({ group: g.id, at });
    // A task's own prompt goes where its group sends sessions (Claude Code if nowhere).
    todo.push({ kind: 'task', group: g, id, title: it.title || '', at, prompt: it.prompt || '', how: g.launch !== 'off' ? g.launch : 'code' });
  }
  if (b.on && b.auto && mcp)
    for (const g of b.groups) {
      if (!g.lanes || g.launch === 'off' || !g.emptyMsg.trim() || used(g.id) >= g.perHour) continue;
      if (freeIn(b, g.id, now) <= 0) continue;
      if (inLane(b, 'queued').some(([x]) => groupOf(b, x) === g.id)) continue;
      const sig = g.slots + ':' + (b.rev[g.id] || 0);
      if (b.emptySig[g.id] === sig) continue;
      const at = now.toISOString();
      b.emptySig[g.id] = sig;
      b.pending.push({ group: g.id, at, until: new Date(now.getTime() + PENDING_MS).toISOString() });
      b.launched.push({ group: g.id, at });
      todo.push({ kind: 'empty', group: g, at });
    }
  return { backlog: b, todo };
}

// The message a session starts with. {task}, {group} and {id} are filled in;
// with the Claude connection on, a note says how to report back.
function message(l, mcp) {
  const tpl = l.prompt ? l.prompt : l.kind === 'task' ? l.group.taskMsg : l.group.emptyMsg;
  const vals = { task: l.title || '', group: l.group.name, id: l.id || '' };
  let m = tpl.replace(/\{(task|group|id)\}/g, (_, k) => vals[k]).trim();
  if (mcp)
    m +=
      l.kind === 'task'
        ? `\n\n(One Focus task ${l.id}: use the one_focus tools — set it running while you work, send me a request when you need something from me, and set it done when finished.)`
        : `\n\n(One Focus: when you pick what to work on, add it with one_focus_add_task, status "running", group "${l.group.name}". Send me a request when you need something, and set it done when finished.)`;
  return m;
}

// What to show, in order. Active: your turn first (longest waiting first),
// then running (longest running first). Rows carry their group.
function lanes(bl, open, now = new Date()) {
  const b = normalize(bl);
  const byId = new Map(open.map((t) => [t.id, t]));
  const rows = (lane) =>
    inLane(b, lane)
      .filter(([id]) => byId.has(id))
      .map(([id, it]) => ({ ...it, task: byId.get(id), group: groupOf(b, id) }));
  const rank = (x, y) => (x.rank || 0) - (y.rank || 0);
  const active = rows('active').sort((x, y) => (x.turn === y.turn ? Date.parse(x.since) - Date.parse(y.since) : x.turn === 'you' ? -1 : 1));
  const groups = b.groups.map((g) => ({ ...g, active: active.filter((r) => r.group === g.id).length, pending: livePending(b, now).filter((p) => p.group === g.id) }));
  return { active, queued: rows('queued').sort(rank), slots: b.slots, groups };
}

module.exports = { fromLists, boxLanes, dayOf, pushDays, rollDays, blank, normalize, reconcile, ensure, drop, fill, move, claim, release, setTurn, expireTurns, patchItem, setSlots, setGroups, launches, message, lanes, groupOf, LANES, MAX_SLOTS, PENDING_MS };
