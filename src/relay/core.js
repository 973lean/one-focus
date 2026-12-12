'use strict';
// One Focus cloud relay: the pure part (no Cloudflare APIs, tested in Node).
//
// Claude (claude.ai, the apps, cloud Claude Code) reaches it as a custom
// connector; One Focus reaches it by polling /sync. Neither can call the
// other directly, so the relay keeps:
//   snap    the last view One Focus sent (what Claude reads)
//   cmds    adds/updates/deletes Claude asked for, until One Focus acks them
//   results what One Focus answered for each command (real id, or an error)
//   aliases pending ids (p12) → the real Google Tasks id once added
//   msgs    notes the user sent from One Focus, handed to Claude's next call
//
// A command is answered straight away when One Focus is online (it waits a few
// seconds for the app's next sync); when it isn't, it's queued and applies
// when the app is back.
const Claude = require('../claude.js');

const ONLINE_MS = 30e3; // seen in the last 30s: wait for the app to apply a command
const WAIT_MS = 9e3; // how long a tool call waits for that
const KEEP = 50;

const fresh = () => ({ snap: null, seenAt: 0, seq: 0, cmds: [], results: {}, aliases: {}, msgs: [] });

function load(s) {
  const f = fresh();
  if (!s || typeof s !== 'object') return f;
  return { ...f, ...s, cmds: Array.isArray(s.cmds) ? s.cmds : [], msgs: Array.isArray(s.msgs) ? s.msgs : [], results: s.results || {}, aliases: s.aliases || {} };
}

const online = (s, now) => !!s.snap && now - s.seenAt < ONLINE_MS;
const resolve = (s, id) => (id && s.aliases[id]) || id;

// What Claude sees: the app's last view with the queued commands laid over it.
function view(s) {
  const v = s.snap ? JSON.parse(JSON.stringify(s.snap)) : { on: false, auto: false, slots: 0, active: [], queued: [], groups: [], open: [] };
  for (const k of ['active', 'queued', 'open', 'groups']) if (!Array.isArray(v[k])) v[k] = [];
  for (const c of s.cmds) {
    const id = resolve(s, c.params.task);
    if (c.kind === 'add') {
      const task = { id: c.ref, title: c.params.title, ...(c.params.details ? { notes: c.params.details } : {}) };
      v.open.push(task);
      v.queued.push({ task, lane: 'queued', ...(c.params.link ? { link: c.params.link } : {}) });
      v.on = true;
    } else if (c.kind === 'delete') {
      v.open = v.open.filter((t) => t.id !== id);
      v.active = v.active.filter((r) => r.task.id !== id);
      v.queued = v.queued.filter((r) => r.task.id !== id);
    } else if (c.kind === 'update' && c.params.title) {
      for (const t of v.open) if (t.id === id) t.title = c.params.title;
    }
  }
  // Rows and open share task objects in the app; keep titles in step here.
  const byId = Object.fromEntries(v.open.map((t) => [t.id, t]));
  for (const r of [...v.active, ...v.queued]) if (r.task && byId[r.task.id]) r.task = byId[r.task.id];
  return v;
}

function enqueue(s, kind, params, now) {
  const seq = ++s.seq;
  const c = { seq, kind, params, at: now };
  if (kind === 'add') c.ref = 'p' + seq;
  s.cmds.push(c);
  return c;
}

// One Focus's poll. body: { view, ack: [{ seq, id?, title?, error? }], messages: [text] }
// → { cmds } still to apply (acked ones are dropped).
function sync(s, body, now) {
  body = body || {};
  if (body.view && typeof body.view === 'object') s.snap = body.view;
  s.seenAt = now;
  for (const a of Array.isArray(body.ack) ? body.ack : []) {
    const seq = Number(a && a.seq);
    if (!seq) continue;
    const c = s.cmds.find((x) => x.seq === seq);
    s.cmds = s.cmds.filter((x) => x.seq !== seq);
    s.results[seq] = { id: a.id || null, title: a.title || null, error: a.error || null, at: now };
    if (c && c.ref && a.id) s.aliases[c.ref] = a.id;
  }
  for (const m of Array.isArray(body.messages) ? body.messages : []) {
    const text = String((m && m.text) || m || '').trim().slice(0, 4000);
    if (text) s.msgs.push({ text, task: (m && m.task) || null, at: now });
  }
  s.msgs = s.msgs.slice(-KEEP);
  const seqs = Object.keys(s.results).map(Number).sort((a, b) => a - b);
  for (const k of seqs.slice(0, Math.max(0, seqs.length - KEEP))) delete s.results[k];
  const refs = Object.keys(s.aliases);
  for (const k of refs.slice(0, Math.max(0, refs.length - KEEP * 4))) delete s.aliases[k];
  return { cmds: s.cmds.map(({ seq, kind, params, ref }) => ({ seq, kind, params, ...(ref ? { ref } : {}) })) };
}

// Claude's side: the same tools as the local connection (claude.js), with
// deps that queue commands for One Focus. io: { now(), sleep(ms), save() }
async function mcp(s, msg, io) {
  const wait = async (c) => {
    if (!online(s, io.now())) return null;
    await io.save();
    const end = io.now() + WAIT_MS;
    while (io.now() < end) {
      await io.sleep(400);
      if (s.results[c.seq]) return s.results[c.seq];
    }
    return null;
  };
  const queue = async (kind, params) => {
    const c = enqueue(s, kind, params, io.now());
    const r = await wait(c);
    if (r && r.error) throw new Error(r.error);
    return { c, r };
  };
  const deps = {
    version: 'relay',
    view: () => view(s),
    add: async (p) => {
      const { c, r } = await queue('add', p);
      return r && r.id ? { id: r.id, title: r.title || p.title } : { id: c.ref, title: p.title };
    },
    update: async (t, p) => void (await queue('update', { ...p, task: resolve(s, t.id) })),
    remove: async (t) => void (await queue('delete', { task: resolve(s, t.id) })),
    inbox: async () => {
      const m = s.msgs;
      s.msgs = [];
      const v = s.snap;
      const title = (id) => ((v && v.open) || []).find((t) => t.id === id);
      return m.map((x) => (x.task && title(x.task) ? `(about "${title(x.task).title}") ` : '') + x.text);
    },
  };
  // A pending id Claude kept (p12) means the real task once it's added.
  const a = msg && msg.params && msg.params.arguments;
  if (a) for (const k of ['task', 'existing']) if (typeof a[k] === 'string') a[k] = resolve(s, a[k].trim());
  const wasOnline = online(s, io.now());
  const r = await Claude.handle(msg, deps);
  if (r && r.result && r.result.content && msg.method === 'tools/call' && !wasOnline) {
    const pending = s.cmds.length;
    r.result.content[0].text += s.snap
      ? `\n\nOne Focus isn’t open right now${pending ? `; ${pending} change${pending > 1 ? 's' : ''} will apply when it is` : ''}.`
      : '\n\nOne Focus hasn’t connected to this relay yet (Settings → Claude → Cloud in One Focus).';
  }
  await io.save();
  return r;
}

module.exports = { fresh, load, view, sync, mcp, online, ONLINE_MS, WAIT_MS };
