const test = require('node:test');
const assert = require('node:assert');
const { Client } = require('../src/google');

// Minimal fake of the Google token + Tasks endpoints.
function fakeGoogle() {
  const lists = [{ id: 'L0', title: 'Other' }];
  const tasks = { };
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const method = opts.method || 'GET';
    calls.push(`${method} ${u.pathname}${u.search}`);
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
    if (u.host === 'oauth2.googleapis.com') return json(200, { access_token: 'AT', expires_in: 3600 });
    const p = u.pathname.replace('/tasks/v1', '');
    if (p === '/users/@me/lists' && method === 'GET') return json(200, { items: lists });
    if (p === '/users/@me/lists' && method === 'POST') {
      const l = { id: 'L' + lists.length, ...JSON.parse(opts.body) };
      lists.push(l);
      tasks[l.id] = [];
      return json(200, l);
    }
    const dl = p.match(/^\/users\/@me\/lists\/([^/]+)$/);
    if (dl && method === 'DELETE') {
      lists.splice(lists.findIndex((l) => l.id === dl[1]), 1);
      return { ok: true, status: 204, json: async () => null };
    }
    let m = p.match(/^\/lists\/([^/]+)\/tasks$/);
    if (m && method === 'GET') return json(200, { items: tasks[m[1]] });
    if (m && method === 'POST') {
      const t = { id: 'T' + Math.random().toString(36).slice(2, 7), status: 'needsAction', position: String(tasks[m[1]].length).padStart(5, '0'), ...JSON.parse(opts.body) };
      tasks[m[1]].push(t);
      return json(200, t);
    }
    m = p.match(/^\/lists\/([^/]+)\/tasks\/([^/]+)$/);
    if (m && method === 'PATCH') {
      const t = tasks[m[1]].find((x) => x.id === m[2]);
      Object.assign(t, JSON.parse(opts.body));
      if (t.status === 'completed') t.completed = new Date().toISOString();
      return json(200, t);
    }
    if (m && method === 'GET') return json(200, { ...tasks[m[1]].find((x) => x.id === m[2]) });
    if (m && method === 'PUT') {
      const i = tasks[m[1]].findIndex((x) => x.id === m[2]);
      tasks[m[1]][i] = JSON.parse(opts.body);
      return json(200, tasks[m[1]][i]);
    }
    if (m && method === 'DELETE') {
      tasks[m[1]] = tasks[m[1]].filter((x) => x.id !== m[2]);
      return { ok: true, status: 204, json: async () => null };
    }
    return json(404, { error: { message: 'not found' } });
  };
  return { lists, tasks, calls };
}

test('ensureList creates the One Focus list once, then reuses it', async () => {
  const g = fakeGoogle();
  const c = new Client({ clientId: 'id', clientSecret: 's', refreshToken: 'r' });
  const id = await c.ensureList('One Focus');
  assert.equal(g.lists.length, 2);
  assert.equal(await c.ensureList('One Focus'), id);
  assert.equal(g.lists.length, 2);
});

test('createList makes a new list each time', async () => {
  const g = fakeGoogle();
  const c = new Client({ clientId: 'id', clientSecret: 's', refreshToken: 'r' });
  const a = await c.createList('Errands');
  assert.equal(a.title, 'Errands');
  assert.ok(a.id);
  const b = await c.createList('Errands');
  assert.notEqual(a.id, b.id);
  assert.equal(g.lists.length, 3);
});

test('insert, complete, rename, delete round-trip', async () => {
  const g = fakeGoogle();
  const c = new Client({ clientId: 'id', clientSecret: 's', refreshToken: 'r' });
  const list = await c.ensureList('One Focus');
  const a = await c.insert(list, { title: 'A' });
  const b = await c.insert(list, { title: 'B' }, a.id);
  assert.ok(g.calls.some((x) => x.includes(`previous=${a.id}`)));
  await c.patch(list, a.id, { status: 'completed' });
  await c.patch(list, b.id, { title: 'B2' });
  let all = await c.listTasks(list);
  assert.equal(all.find((t) => t.id === a.id).status, 'completed');
  assert.equal(all.find((t) => t.id === b.id).title, 'B2');
  await c.remove(list, a.id);
  all = await c.listTasks(list);
  assert.equal(all.length, 1);
  // Token fetched once and reused.
  assert.equal(g.calls.filter((x) => x.startsWith('POST /token')).length, 1);
});

test('clearDue removes the date (Later)', async () => {
  fakeGoogle();
  const c = new Client({ clientId: 'id', clientSecret: 's', refreshToken: 'r' });
  const list = await c.ensureList('One Focus');
  const a = await c.insert(list, { title: 'A', due: '2026-11-11T00:00:00.000Z' });
  await c.clearDue(list, a.id);
  const all = await c.listTasks(list);
  assert.equal(all[0].due, undefined);
  assert.equal(all[0].title, 'A');
});

test('move: a subtask keeps its parent; previous places it, none puts it first', async () => {
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push(`${opts.method || 'GET'} ${u.pathname}${u.search}`);
    if (u.host === 'oauth2.googleapis.com') return { ok: true, status: 200, json: async () => ({ access_token: 'AT', expires_in: 3600 }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const c = new Client({ clientId: 'id', clientSecret: 's', refreshToken: 'r' });
  await c.move('L', 'S2', 'S1', 'P');
  await c.move('L', 'S2', undefined, 'P');
  await c.move('L', 'T1');
  const moves = calls.filter((x) => x.includes('/move'));
  assert.equal(moves[0], 'POST /tasks/v1/lists/L/tasks/S2/move?parent=P&previous=S1');
  assert.equal(moves[1], 'POST /tasks/v1/lists/L/tasks/S2/move?parent=P');
  assert.equal(moves[2], 'POST /tasks/v1/lists/L/tasks/T1/move');
});

test('deleteList removes just that list', async () => {
  fakeGoogle();
  const c = new Client({ clientId: 'a', clientSecret: 'b', refreshToken: 'r' });
  const l = await c.createList('Old');
  await c.deleteList(l.id);
  assert.deepEqual((await c.lists()).map((x) => x.title), ['Other']);
});
