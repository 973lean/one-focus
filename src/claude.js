// Claude ↔ One Focus: an MCP server (JSON-RPC 2.0) so Claude can put its own
// work on the backlog — add a task with a link to the chat, mark it running,
// ask you for something ("Send a reference video of the jump"), finish it.
// Served by the app on 127.0.0.1 (see main.js); Claude Desktop reaches it
// through mcp-bridge.js, Claude Code over HTTP. Pure: actions are injected.

const PROTOCOL = '2025-06-18';

// Kept short on purpose: this text and the tool list ride along in every
// chat the user has, so they must cost little and stay out of the way.
const INSTRUCTIONS = `One Focus is the user's task list. Every chat or session that does real work is one task there, so the user sees everything running and everything waiting on them.
- Claude Code sessions are added and kept up to date automatically (hooks): don't add yourself; to give yours a clearer title, find it in one_focus_backlog and rename it with one_focus_update_task.
- Any other chat: when it starts real work (not a quick one-reply question), add it once with one_focus_add_task: a short title starting with the project, status "running" and eta (your own estimate, in minutes, of this piece of work). If a matching task exists, One Focus links this chat to it instead of duplicating.
- Keep its turn right with one_focus_update_task (task = its id): "running" with a new eta when you start working on a message, and "needs_you" as your last step whenever you stop and wait for the user (add a short request if you need something specific). Past the eta One Focus assumes it's the user's turn. "done" when the work is finished.
- one_focus_sessions: every Claude session active right now, and which wait on the user. one_focus_today: the user's tasks for today. one_focus_backlog: all open tasks.`;

const STATUS = ['running', 'needs_you', 'queued', 'done'];

const WHEN = '"slot" | "empty" | "after:<task id>" | "at:<ISO time>": when One Focus starts it by itself.';
const TOOLS = [
  {
    name: 'one_focus_sessions',
    title: 'Active Claude sessions',
    description: 'Every Claude session (Claude Code or chat) that is active right now: which are working and which are waiting on the user (with what they need), and for how long. Waiting ones first.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'one_focus_today',
    title: "Today's tasks",
    description: "The user's tasks for today: planned (with times), due or set for today, what's running, and what's already done.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'one_focus_backlog',
    title: 'Read the backlog',
    description: 'Open One Focus tasks with ids, links and what needs the user.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'one_focus_add_task',
    title: 'Add a task',
    description: 'Put this chat in One Focus as a task, or link it to a matching open task.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short, project first, e.g. "Serum ad: hooks batch 4".' },
        status: { type: 'string', enum: ['running', 'needs_you', 'queued'] },
        request: { type: 'string', description: 'What you need from the user (sets needs_you).' },
        link: { type: 'string', description: 'This chat\'s URL, if known.' },
        eta: { type: 'number', description: 'With running: minutes until you reply.' },
        existing: { type: 'string', description: 'Id of the open task to link to.' },
        new: { type: 'boolean', description: 'Add a separate task even if one looks the same.' },
        group: { type: 'string', description: 'List name.' },
        details: { type: 'string', description: 'Two short lines at most.' },
        due: { type: 'string', description: 'YYYY-MM-DD.' },
        work_day: { type: 'string', description: 'YYYY-MM-DD.' },
        top: { type: 'boolean' },
        prompt: { type: 'string', description: 'Sent to a new Claude session when it starts.' },
        run_when: { type: 'string', description: WHEN },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'one_focus_update_task',
    title: 'Update a task',
    description: 'Set a task\'s turn (running / needs_you), finish it (done) or change it.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Task id (or exact title).' },
        status: { type: 'string', enum: STATUS },
        request: { type: 'string', description: 'What you need from the user (sets needs_you); "" clears.' },
        eta: { type: 'number', description: 'With running: minutes until you reply.' },
        link: { type: 'string' },
        title: { type: 'string' },
        group: { type: 'string' },
        details: { type: 'string' },
        due: { type: 'string' },
        work_day: { type: 'string' },
        prompt: { type: 'string' },
        run_when: { type: 'string', description: WHEN },
      },
      required: ['task'],
      additionalProperties: false,
    },
  },
  {
    name: 'one_focus_delete_task',
    title: 'Delete a task',
    description: 'Delete an open task (also from Google Tasks). Only when the user asks.',
    inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'Task id (or exact title).' } }, required: ['task'], additionalProperties: false },
    annotations: { destructiveHint: true },
  },
];

// Same task? Words that matter (no filler), compared both ways.
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'my', 'this', 'that', 'it', 'is', 'up', 'new']);
const words = (s) => new Set(String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
function likeness(a, b) {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  const small = Math.min(A.size, B.size);
  // All the words of the shorter title appear in the longer one (and it has
  // at least two), or most words are shared.
  if (both === small && small >= 2) return 0.9;
  return both / (A.size + B.size - both);
}
// The open task this chat already is: same link, else a clearly similar title.
// { task } | { several: [tasks] } | {}
function matchTask(view, title, link) {
  const rows = [...(view.active || []), ...(view.queued || [])];
  if (link) {
    const r = rows.find((x) => x.link && x.link === link);
    if (r) return { task: r.task };
  }
  const scored = (view.open || []).map((t) => ({ t, s: likeness(title, t.title) })).filter((x) => x.s >= 0.6).sort((x, y) => y.s - x.s);
  if (!scored.length) return {};
  if (scored.length === 1 || scored[0].s - scored[1].s >= 0.2) return { task: scored[0].t };
  return { several: scored.slice(0, 4).map((x) => x.t) };
}

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const text = (s, isError = false) => ({ content: [{ type: 'text', text: s }], ...(isError ? { isError: true } : {}) });

// Find a task by id, else by title (exact, then a unique partial match).
function findTask(open, ref) {
  const r = String(ref || '').trim();
  if (!r) return null;
  const byId = open.find((t) => t.id === r);
  if (byId) return byId;
  const low = r.toLowerCase();
  const exact = open.filter((t) => t.title.trim().toLowerCase() === low);
  if (exact.length === 1) return exact[0];
  const part = open.filter((t) => t.title.toLowerCase().includes(low));
  return part.length === 1 ? part[0] : null;
}

// Active Claude sessions: active tasks tied to a Claude session (Claude Code
// hooks, a chat that added itself, or a session One Focus started). Waiting
// on the user first (longest waiting first), then working.
const isSession = (r) => !!(r.session || r.fromClaude || r.launchedAt);
function describeSessions(view, now = Date.now()) {
  const rows = (view.active || []).filter(isSession);
  if (!rows.length) return 'No Claude sessions are active right now.';
  const ago = (iso) => {
    const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60e3));
    return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  };
  const need = rows.filter((r) => r.turn === 'you');
  const lines = [`Active Claude sessions: ${rows.length} (${need.length} waiting on the user, ${rows.length - need.length} working).`];
  for (const r of [...need, ...rows.filter((x) => x.turn !== 'you')])
    lines.push(`  - [${r.turn === 'you' ? 'waiting on the user' : 'working'} · ${r.since ? ago(r.since) : '?'}] ${r.task.title} (${r.session ? 'Claude Code' : 'chat'}, id ${r.task.id})${r.ask ? ` — needs: ${r.ask}` : ''}${r.link ? ` — ${r.link}` : ''}`);
  return lines.join('\n');
}

// Today: planned (time order), then due or set for today, then done.
function describeToday(t) {
  if (!t) return "One Focus hasn't sent today's tasks yet (update the app).";
  const hm = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: t.tz || undefined });
  const lines = [`Today, ${t.date}:`];
  if (!t.tasks.length) lines.push('  (nothing planned or due)');
  for (const x of t.tasks)
    lines.push(`  - ${x.at ? hm(x.at) + (x.mins ? ` (${x.mins}m)` : '') + ' ' : ''}${x.title} (id ${x.id})${x.running ? ' [running now]' : ''}${x.overdue ? ' [overdue]' : ''}${x.list ? ` [${x.list}]` : ''}`);
  if (t.done.length) lines.push(`Done today (${t.done.length}): ${t.done.slice(0, 30).join('; ')}`);
  return lines.join('\n');
}

function describe(view) {
  if (!view.on) return 'Backlog mode is off in One Focus (adding a task turns it on).';
  const lines = [];
  const need = view.active.filter((r) => r.turn === 'you');
  const groups = view.groups || [];
  const gname = (r) => (groups.length > 1 ? ` [${(groups.find((g) => g.id === r.group) || {}).name || ''}]` : '');
  lines.push(`Active ${view.active.length}/${view.slots}${view.auto ? ' (auto fills from the queue)' : ''}:`);
  if (groups.length > 1) lines.push('  Lists: ' + groups.map((g) => `${g.name} ${g.active}/${g.slots}`).join(', '));
  if (!view.active.length) lines.push('  (none)');
  const due = (r) => (r.day ? ` (work day ${r.day})` : '') + (r.deadline ? ` (due ${r.deadline})` : '') + (r.when ? ` (runs: ${r.when})` : '') + (r.task.notes ? ` — details: ${r.task.notes.replace(/\s+/g, ' ').slice(0, 160)}` : '');
  for (const r of view.active) lines.push(`  - [${r.turn === 'you' ? 'needs you' : 'running'}]${gname(r)} ${r.task.title} (id ${r.task.id})${due(r)}${r.ask ? ` — request: ${r.ask}` : ''}${r.link ? ` — ${r.link}` : ''}`);
  lines.push(`Queued ${view.queued.length}:`);
  for (const r of view.queued) lines.push(`  -${gname(r)} ${r.task.title} (id ${r.task.id})${due(r)}`);
  lines.push(need.length ? `The one thing for the user now: ${need[0].task.title}${need[0].ask ? ` — ${need[0].ask}` : ''}.` : 'Nothing needs the user right now.');
  return lines.join('\n');
}

// deps: { view() -> { on, auto, slots, active, queued, open },
//         add({ title, status, request, link, top }) -> task,
//         update(task, { status, request, link, title }) -> void,
//         version }
async function handleCore(msg, deps) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(msg && msg.id != null ? msg.id : null, -32600, 'Invalid request');
  const { id, method, params = {} } = msg;
  if (id === undefined || id === null) return null; // a notification: nothing to send back
  try {
    if (method === 'initialize')
      return ok(id, {
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'one-focus', title: 'One Focus', version: deps.version || '0' },
        instructions: INSTRUCTIONS,
      });
    if (method === 'ping') return ok(id, {});
    if (method === 'tools/list') return ok(id, { tools: TOOLS });
    if (method !== 'tools/call') return fail(id, -32601, 'Method not found: ' + method);

    const a = params.arguments || {};
    if (params.name === 'one_focus_backlog') return ok(id, text(describe(deps.view())));
    if (params.name === 'one_focus_sessions') return ok(id, text(describeSessions(deps.view())));
    if (params.name === 'one_focus_today') return ok(id, text(describeToday(deps.view().today)));
    if (params.name === 'one_focus_add_task') {
      const title = String(a.title || '').trim().slice(0, 300);
      if (!title) return ok(id, text('A title is needed.', true));
      if (a.status && !STATUS.includes(a.status)) return ok(id, text('Unknown status: ' + a.status, true));
      const status = a.status || (a.request ? 'needs_you' : 'queued');
      // Already on the list (this chat's link, a chosen id, or a clearly
      // similar title)? Link this chat to that task instead of adding another.
      const v0 = deps.view();
      const pick = a.existing ? { task: findTask(v0.open, a.existing) } : a.new ? {} : matchTask(v0, title, a.link);
      if (a.existing && !pick.task) return ok(id, text(`No open task matches "${a.existing}".`, true));
      if (pick.several)
        return ok(id, text(`Several open tasks look like this: ${pick.several.map((t) => `"${t.title}" (id ${t.id})`).join(', ')}. Call again with existing:<id>, or new:true for a separate task.`));
      if (pick.task) {
        const t = pick.task;
        await deps.update(t, { status, request: a.request, link: a.link, details: a.details, prompt: a.prompt, when: a.run_when, eta: a.eta });
        const after = deps.view();
        const row = [...after.active, ...after.queued].find((r) => r.task.id === t.id);
        const where = !row ? 'linked' : row.lane === 'active' ? (row.turn === 'you' ? 'active, waiting on the user' : 'active, running') : row.lane;
        return ok(id, text(`Linked this chat to the existing task "${t.title}" (id ${t.id}): ${where}. Use this id from now on (new:true adds a separate task instead).`));
      }
      const t = await deps.add({ title, status, request: a.request, link: a.link, top: !!a.top, group: a.group, due: a.due, day: a.work_day, details: a.details, prompt: a.prompt, when: a.run_when, eta: a.eta });
      const v = deps.view();
      const row = [...v.active, ...v.queued].find((r) => r.task.id === t.id);
      const where = !row ? 'added' : row.lane === 'active' ? (row.turn === 'you' ? 'active, waiting on the user' : 'active, running') : row.lane;
      const full = (a.status === 'running' || a.status === 'needs_you' || a.request) && row && row.lane !== 'active';
      return ok(id, text(`Added "${t.title}" (id ${t.id}): ${where}.${full ? ' Every active slot is busy, so it is queued.' : ''} Use this id from now on.`));
    }
    if (params.name === 'one_focus_update_task') {
      const v = deps.view();
      const t = findTask(v.open, a.task);
      if (!t) return ok(id, text(`No open task matches "${a.task}". Use one_focus_backlog to see the ids.`, true));
      if (a.status && !STATUS.includes(a.status)) return ok(id, text('Unknown status: ' + a.status, true));
      await deps.update(t, { status: a.status, request: a.request, link: a.link, title: a.title, group: a.group, due: a.due, day: a.work_day, details: a.details, prompt: a.prompt, when: a.run_when, eta: a.eta });
      if (a.status === 'done') return ok(id, text(`Finished "${t.title}".`));
      const after = deps.view();
      const row = [...after.active, ...after.queued].find((r) => r.task.id === t.id);
      const state = !row ? 'updated' : row.lane === 'active' ? (row.turn === 'you' ? `needs the user${row.ask ? ': ' + row.ask : ''}` : 'running') : row.lane;
      const refused = (a.status === 'running' || a.status === 'needs_you' || a.request) && row && row.lane !== 'active';
      return ok(id, text(`"${(a.title || t.title).trim()}" is now ${state}.${refused ? ' Every active slot is busy, so it stays ' + row.lane + '.' : ''}`));
    }
    if (params.name === 'one_focus_delete_task') {
      if (!deps.remove) return ok(id, text('Deleting isn’t available here.', true));
      const t = findTask(deps.view().open, a.task);
      if (!t) return ok(id, text(`No open task matches "${a.task}". Use one_focus_backlog to see the ids.`, true));
      await deps.remove(t);
      return ok(id, text(`Deleted "${t.title}".`));
    }
    return fail(id, -32602, 'Unknown tool: ' + params.name);
  } catch (e) {
    return ok(id, text('One Focus could not do that: ' + e.message, true));
  }
}

// Notes the user sent from One Focus ride along with whatever tool Claude
// calls next (Claude can't be pushed to; it reads them on its next call).
async function handle(msg, deps) {
  const r = await handleCore(msg, deps);
  if (!r || !r.result || !r.result.content || !msg || msg.method !== 'tools/call' || !deps.inbox) return r;
  const notes = await deps.inbox();
  if (notes && notes.length) r.result.content[0].text += '\n\nFrom the user via One Focus:\n' + notes.map((n) => '- ' + n).join('\n');
  return r;
}

module.exports = { describeSessions, describeToday, handle, findTask, matchTask, likeness, describe, TOOLS, INSTRUCTIONS, PROTOCOL };
