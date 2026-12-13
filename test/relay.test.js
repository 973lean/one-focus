const test = require('node:test');
const assert = require('node:assert');
const Core = require('../src/relay/core.js');
const { bundle, deploy } = require('../src/relay/deploy.js');

const call = (id, name, args) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const snap = (open) => ({ on: true, auto: false, slots: 2, groups: [], active: [], queued: open.map((task) => ({ task, lane: 'queued' })), open });

// A fake clock: sleep moves time on and lets the "app" run in between.
function io(s, app) {
  let t = 1000;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
      if (app) app();
    },
    save: async () => {},
    tick: (ms) => (t += ms),
  };
}

test('offline: an add is queued with a pending id, shows in the view, and the reply says so', async () => {
  const s = Core.fresh();
  const clock = io(s);
  Core.sync(s, { view: snap([{ id: 'a1', title: 'Write the brief' }]) }, clock.now());
  clock.tick(Core.ONLINE_MS + 1);
  const r = await Core.mcp(s, call(1, 'one_focus_add_task', { title: 'Ship the relay' }), clock);
  assert.match(r.result.content[0].text, /Added "Ship the relay" \(id p1\)/);
  assert.match(r.result.content[0].text, /isn’t open right now; 1 change will apply/);
  const v = Core.view(s);
  assert.deepEqual(v.open.map((t) => t.title), ['Write the brief', 'Ship the relay']);

  // The app comes back, applies it, acks with the real id; p1 now means it.
  const out = Core.sync(s, {}, clock.now());
  assert.deepEqual(out.cmds.map((c) => [c.seq, c.kind, c.ref, c.params.title]), [[1, 'add', 'p1', 'Ship the relay']]);
  Core.sync(s, { ack: [{ seq: 1, id: 'g9', title: 'Ship the relay' }], view: snap([{ id: 'a1', title: 'Write the brief' }, { id: 'g9', title: 'Ship the relay' }]) }, clock.now());
  assert.equal(s.cmds.length, 0);
  const u = await Core.mcp(s, call(2, 'one_focus_update_task', { task: 'p1', status: 'running' }), clock);
  assert.equal(s.cmds[0].params.task, 'g9');
  assert.match(u.result.content[0].text, /"Ship the relay" is now/);
});

test('online: a command waits for the app and returns its real id; app errors come back to Claude', async () => {
  const s = Core.fresh();
  let open = [{ id: 'a1', title: 'Old task' }];
  const app = () => {
    const out = Core.sync(s, {}, clock.now());
    const ack = [];
    for (const c of out.cmds) {
      if (c.kind === 'add') (open = [...open, { id: 'g1', title: c.params.title }]), ack.push({ seq: c.seq, id: 'g1', title: c.params.title });
      if (c.kind === 'delete') (open = open.filter((t) => t.id !== c.params.task)), ack.push({ seq: c.seq });
      if (c.kind === 'update') ack.push({ seq: c.seq, error: 'Google Tasks is not connected in One Focus.' });
    }
    Core.sync(s, { ack, view: snap(open) }, clock.now());
  };
  const clock = io(s, app);
  Core.sync(s, { view: snap(open) }, clock.now());
  const r = await Core.mcp(s, call(1, 'one_focus_add_task', { title: 'Fresh task', new: true }), clock);
  assert.match(r.result.content[0].text, /Added "Fresh task" \(id g1\)/);
  assert.doesNotMatch(r.result.content[0].text, /isn’t open/);
  const d = await Core.mcp(s, call(2, 'one_focus_delete_task', { task: 'Old task' }), clock);
  assert.match(d.result.content[0].text, /Deleted "Old task"/);
  assert.deepEqual(Core.view(s).open.map((t) => t.id), ['g1']);
  const u = await Core.mcp(s, call(3, 'one_focus_update_task', { task: 'g1', status: 'running' }), clock);
  assert.equal(u.result.isError, true);
  assert.match(u.result.content[0].text, /not connected/);
});

test('messages sent from One Focus ride along with Claude’s next call, once', async () => {
  const s = Core.fresh();
  const clock = io(s);
  Core.sync(s, { view: snap([{ id: 'a1', title: 'Fix login' }]), messages: [{ text: 'Use the staging keys', task: 'a1' }, 'Also check mobile'] }, clock.now());
  const r = await Core.mcp(s, call(1, 'one_focus_backlog', {}), clock);
  assert.match(r.result.content[0].text, /From the user via One Focus:\n- \(about "Fix login"\) Use the staging keys\n- Also check mobile/);
  const again = await Core.mcp(s, call(2, 'one_focus_backlog', {}), clock);
  assert.doesNotMatch(again.result.content[0].text, /From the user/);
});

test('never connected: the reply says to set up the app side', async () => {
  const s = Core.fresh();
  const r = await Core.mcp(s, call(1, 'one_focus_backlog', {}), io(s));
  assert.match(r.result.content[0].text, /hasn’t connected to this relay yet/);
  const init = await Core.mcp(s, { jsonrpc: '2.0', id: 0, method: 'initialize', params: {} }, io(s));
  assert.equal(init.result.serverInfo.name, 'one-focus');
});

test('the bundle is one ES module that loads without the repo beside it', async () => {
  const code = bundle();
  assert.doesNotMatch(code, /^import /m);
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'of-relay-')), 'worker.mjs');
  fs.writeFileSync(f, code);
  const m = await import(require('url').pathToFileURL(f).href); // a file:// URL: a bare C:\ path fails on Windows
  assert.equal(typeof m.default.fetch, 'function');
  assert.equal(typeof m.Relay, 'function');
  const res = await m.default.fetch(new Request('https://x/mcp/wrong'), { CONNECTOR_KEY: 'right', APP_KEY: 'k' });
  assert.equal(res.status, 404);
});

test('deploy: uploads with the migration first, then without it when the class already exists', async () => {
  const calls = [];
  const fetchFn = async (url, opt) => {
    calls.push([opt.method, url.replace('https://api.cloudflare.com/client/v4', '')]);
    const ok = (result) => ({ ok: true, status: 200, json: async () => ({ success: true, result }) });
    if (url.endsWith('/accounts?per_page=5')) return ok([{ id: 'acc' }]);
    if (opt.method === 'PUT' && url.includes('/scripts/')) {
      const meta = JSON.parse(await opt.body.get('metadata').text());
      if (meta.migrations) return { ok: false, status: 400, json: async () => ({ success: false, errors: [{ message: 'migration tag precondition failed' }] }) };
      assert.deepEqual(meta.bindings.map((b) => b.name), ['RELAY', 'CONNECTOR_KEY', 'APP_KEY']);
      return ok({});
    }
    if (url.endsWith('/workers/subdomain')) return ok({ subdomain: 'me' });
    return ok({});
  };
  const r = await deploy({ token: 't', connectorKey: 'c', appKey: 'a', fetchFn, code: 'x' });
  assert.equal(r.url, 'https://one-focus-relay.me.workers.dev');
  assert.deepEqual(calls.map((c) => c[0]), ['GET', 'PUT', 'PUT', 'GET', 'POST']);
});
