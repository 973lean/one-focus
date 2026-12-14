const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const Claude = require('../src/claude');
const B = require('../src/backlog');

// A tiny One Focus: open tasks + a backlog, with the same moves main.js makes.
function fakeApp() {
  const app = { open: [], bl: { ...B.blank(), on: true, slots: 2 }, n: 0 };
  const view = () => ({ on: app.bl.on, auto: app.bl.auto, ...B.lanes(app.bl, app.open), open: app.open });
  const apply = (id, { status, request, link }) => {
    const it = app.bl.items[id];
    const wantActive = status === 'running' || status === 'needs_you' || (request && status !== 'queued');
    if (wantActive && it.lane !== 'active') app.bl = B.move(app.bl, id, 'active');
    else if (status === 'queued' && it.lane !== status) app.bl = B.move(app.bl, id, status);
    if (app.bl.items[id].lane === 'active') {
      if (status === 'running') app.bl = B.setTurn(app.bl, id, 'agent');
      if (status === 'needs_you' && !request) app.bl = B.setTurn(app.bl, id, 'you');
    }
    if (typeof request === 'string') app.bl = B.patchItem(app.bl, id, { ask: request });
    if (typeof link === 'string') app.bl = B.patchItem(app.bl, id, { link });
  };
  app.deps = {
    version: 'test',
    view,
    add: async ({ title, status, request, link }) => {
      const t = { id: 't' + ++app.n, title };
      app.open.push(t);
      app.bl = B.reconcile(app.bl, app.open);
      apply(t.id, { status, request, link });
      return t;
    },
    update: async (t, p) => {
      if (p.status === 'done') {
        app.open = app.open.filter((x) => x !== t);
        app.bl = B.reconcile(app.bl, app.open);
        return;
      }
      apply(t.id, p);
    },
  };
  return app;
}
const call = (app, name, args, id = 1) => Claude.handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, app.deps);
const textOf = (r) => r.result.content[0].text;
const list0 = () => Claude.TOOLS;

test('initialize, tools/list, notifications and unknown methods', async () => {
  const app = fakeApp();
  const init = await Claude.handle({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, app.deps);
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.ok(init.result.capabilities.tools);
  assert.match(init.result.instructions, /Every chat or session that does real work is one task/);
  assert.ok(JSON.stringify(list0()).length < 3500, 'tool list stays small');
  assert.equal(await Claude.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, app.deps), null);
  const list = await Claude.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, app.deps);
  assert.deepEqual(list.result.tools.map((t) => t.name), ['one_focus_sessions', 'one_focus_today', 'one_focus_backlog', 'one_focus_add_task', 'one_focus_update_task', 'one_focus_delete_task']);
  const bad = await Claude.handle({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, app.deps);
  assert.equal(bad.error.code, -32601);
});

test('Claude adds running work, asks for something, works again, finishes', async () => {
  const app = fakeApp();
  let r = await call(app, 'one_focus_add_task', { title: 'Roblox: jump animation pass', status: 'running', link: 'https://claude.ai/chat/1' });
  assert.match(textOf(r), /active, running/);
  const id = app.open[0].id;
  assert.equal(app.bl.items[id].link, 'https://claude.ai/chat/1');

  r = await call(app, 'one_focus_update_task', { task: 'jump animation', request: 'Send a reference video of the double jump' });
  assert.match(textOf(r), /needs the user: Send a reference video/);
  assert.equal(app.bl.items[id].turn, 'you');

  r = await call(app, 'one_focus_backlog', {});
  assert.match(textOf(r), /The one thing for the user now: Roblox: jump animation pass — Send a reference video/);

  r = await call(app, 'one_focus_update_task', { task: id, status: 'running' });
  assert.match(textOf(r), /is now running/);
  assert.equal(app.bl.items[id].ask, undefined);

  r = await call(app, 'one_focus_update_task', { task: id, status: 'done' });
  assert.match(textOf(r), /Finished/);
  assert.equal(app.open.length, 0);
});

test('a full Active lane queues the new work and says so', async () => {
  const app = fakeApp();
  await call(app, 'one_focus_add_task', { title: 'A', status: 'running' });
  await call(app, 'one_focus_add_task', { title: 'B', status: 'running' });
  const r = await call(app, 'one_focus_add_task', { title: 'C', request: 'Pick a colour' });
  assert.match(textOf(r), /queued\. Every active slot is busy/);
});

test('unknown task and missing title come back as tool errors', async () => {
  const app = fakeApp();
  let r = await call(app, 'one_focus_update_task', { task: 'nothing like this', status: 'running' });
  assert.equal(r.result.isError, true);
  r = await call(app, 'one_focus_add_task', { title: '  ' });
  assert.equal(r.result.isError, true);
});

test('findTask: id, exact title, unique partial; ambiguous is null', () => {
  const open = [{ id: '1', title: 'Copy: hooks batch 4' }, { id: '2', title: 'Copy: hooks batch 5' }, { id: '3', title: 'Roblox jump' }];
  assert.equal(Claude.findTask(open, '3').id, '3');
  assert.equal(Claude.findTask(open, 'copy: hooks batch 5').id, '2');
  assert.equal(Claude.findTask(open, 'jump').id, '3');
  assert.equal(Claude.findTask(open, 'hooks'), null);
});

// The bridge Claude Desktop runs: stdio lines in, the app's answers out.
function runBridge(apiFile, lines) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'mcp-bridge.js'), apiFile]);
    const got = [];
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        got.push(JSON.parse(buf.slice(0, i)));
        buf = buf.slice(i + 1);
      }
      if (got.length >= lines.filter((l) => l.id !== undefined).length) (p.kill(), resolve(got));
    });
    for (const l of lines) p.stdin.write(JSON.stringify(l) + '\n');
    setTimeout(() => (p.kill(), resolve(got)), 5000);
  });
}

test('bridge forwards to the app with the token; without the app it still starts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-claude-'));
  const apiFile = path.join(dir, 'api.json');
  const app = fakeApp();
  let seenAuth = null;
  const server = http.createServer((req, res) => {
    seenAuth = req.headers.authorization;
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', async () => {
      const r = await Claude.handle(JSON.parse(raw), app.deps);
      if (!r) return res.writeHead(202).end();
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(r));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fs.writeFileSync(apiFile, JSON.stringify({ port: server.address().port, token: 'secret' }));
  const out = await runBridge(apiFile, [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'one_focus_add_task', arguments: { title: 'Copy: batch 4', status: 'running' } } },
  ]);
  server.close();
  assert.equal(seenAuth, 'Bearer secret');
  assert.equal(out[0].result.serverInfo.name, 'one-focus');
  assert.match(out[1].result.content[0].text, /Added "Copy: batch 4"/);

  // App closed: start-up and the tool list still answer (claude.js beside the bridge), calls say why.
  fs.copyFileSync(path.join(__dirname, '..', 'src', 'mcp-bridge.js'), path.join(dir, 'mcp-bridge.js'));
  fs.copyFileSync(path.join(__dirname, '..', 'src', 'claude.js'), path.join(dir, 'claude.js'));
  const closed = await new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(dir, 'mcp-bridge.js'), apiFile]);
    const got = [];
    p.stdout.on('data', (d) => {
      for (const l of String(d).split('\n').filter(Boolean)) got.push(JSON.parse(l));
      if (got.length >= 3) (p.kill(), resolve(got));
    });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'one_focus_backlog', arguments: {} } }) + '\n');
    setTimeout(() => (p.kill(), resolve(got)), 5000);
  });
  const byId = Object.fromEntries(closed.map((m) => [m.id, m]));
  assert.equal(byId[1].result.serverInfo.name, 'one-focus');
  assert.equal(byId[2].result.tools.length, 6);
  assert.equal(byId[3].result.isError, true);
  assert.match(byId[3].result.content[0].text, /not running/);
});

test('bridge: a refused connection (401) still answers Claude instead of going silent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-claude-'));
  fs.copyFileSync(path.join(__dirname, '..', 'src', 'mcp-bridge.js'), path.join(dir, 'mcp-bridge.js'));
  fs.copyFileSync(path.join(__dirname, '..', 'src', 'claude.js'), path.join(dir, 'claude.js'));
  const server = http.createServer((req, res) => res.writeHead(401).end());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const apiFile = path.join(dir, 'api.json');
  fs.writeFileSync(apiFile, JSON.stringify({ port: server.address().port, token: 'old' }));
  const got = await new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(dir, 'mcp-bridge.js'), apiFile]);
    const out = [];
    p.stdout.on('data', (d) => {
      for (const l of String(d).split('\n').filter(Boolean)) out.push(JSON.parse(l));
      if (out.length >= 2) (p.kill(), resolve(out));
    });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'one_focus_backlog', arguments: {} } }) + '\n');
    setTimeout(() => (p.kill(), resolve(out)), 5000);
  });
  server.close();
  const byId = Object.fromEntries(got.map((m) => [m.id, m]));
  assert.equal(byId[1].result.serverInfo.name, 'one-focus');
  assert.match(byId[2].result.content[0].text, /refused the connection/);
});

test('adding a chat that is already on the list links it instead of duplicating', async () => {
  const app = fakeApp();
  await call(app, 'one_focus_add_task', { title: 'Landing page: hero copy' });
  await call(app, 'one_focus_add_task', { title: 'Roblox: jump animation' });
  // Similar title: linked to the existing task, now running, with the link.
  let r = await call(app, 'one_focus_add_task', { title: 'Hero copy for the landing page', status: 'running', link: 'https://claude.ai/chat/9' });
  assert.match(textOf(r), /Linked this chat to the existing task "Landing page: hero copy"/);
  assert.equal(app.open.length, 2);
  const id = app.open[0].id;
  assert.equal(app.bl.items[id].link, 'https://claude.ai/chat/9');
  assert.equal(app.bl.items[id].lane, 'active');
  // Same link again, any title: the same task.
  r = await call(app, 'one_focus_add_task', { title: 'Something else', link: 'https://claude.ai/chat/9', status: 'needs_you' });
  assert.match(textOf(r), /existing task "Landing page: hero copy"/);
  assert.equal(app.bl.items[id].turn, 'you');
  // new:true forces a separate task; existing:<id> picks one.
  await call(app, 'one_focus_add_task', { title: 'Landing page hero copy', new: true });
  assert.equal(app.open.length, 3);
  r = await call(app, 'one_focus_add_task', { title: 'Landing page hero copy' });
  assert.match(textOf(r), /Several open tasks look like this/);
  r = await call(app, 'one_focus_add_task', { title: 'x', existing: app.open[1].id });
  assert.match(textOf(r), /Roblox: jump animation/);
  // Unrelated titles don't merge.
  assert.ok(Claude.likeness('Tax return 2026', 'Landing page: hero copy') < 0.6);
});

test("one_focus_today: planned in time order, due, running and done", async () => {
  const app = fakeApp();
  const v = app.deps.view;
  app.deps.view = () => ({ ...v(), today: { date: '2026-12-14', tz: 'UTC', tasks: [{ id: 'a', title: 'Roblox: jump', at: '2026-12-14T09:00:00Z', mins: 45, running: true }, { id: 'b', title: 'Copy: hooks', overdue: true }], done: ['Inbox zero'] } });
  const r = await call(app, 'one_focus_today', {});
  assert.match(textOf(r), /9:00 AM \(45m\) Roblox: jump \(id a\) \[running now\]/);
  assert.match(textOf(r), /Copy: hooks \(id b\) \[overdue\]/);
  assert.match(textOf(r), /Done today \(1\): Inbox zero/);
});

test('one_focus_sessions: only Claude sessions, waiting ones first, with what they need', () => {
  const now = Date.parse('2026-12-14T10:00:00Z');
  const t = (id, title) => ({ id, title });
  const view = { active: [
    { task: t('a', 'game: fix hatch'), turn: 'agent', since: '2026-12-14T09:55:00Z', session: 'sess-1' },
    { task: t('b', 'Copy: hooks'), turn: 'you', since: '2026-12-14T09:30:00Z', fromClaude: true, ask: 'Review batch 4' },
    { task: t('c', 'Laundry'), turn: 'you', since: '2026-12-14T08:00:00Z' }, // not a Claude session
  ] };
  const s = Claude.describeSessions(view, now);
  assert.match(s, /Active Claude sessions: 2 \(1 waiting on the user, 1 working\)/);
  assert.ok(s.indexOf('Copy: hooks') < s.indexOf('game: fix hatch'));
  assert.match(s, /\[waiting on the user · 30m\] Copy: hooks \(chat, id b\) — needs: Review batch 4/);
  assert.match(s, /\[working · 5m\] game: fix hatch \(Claude Code, id a\)/);
  assert.ok(!s.includes('Laundry'));
  assert.equal(Claude.describeSessions({ active: [] }, now), 'No Claude sessions are active right now.');
});
