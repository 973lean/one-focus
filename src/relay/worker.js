// One Focus cloud relay: the Cloudflare Worker (free plan). One Durable Object
// holds the state; src/relay/core.js does the work.
//   POST /mcp/<CONNECTOR_KEY>   Claude's custom connector (MCP, streamable HTTP, JSON replies)
//   POST /sync                  One Focus, with Authorization: Bearer <APP_KEY>
// One Focus deploys this itself (Settings → Claude → Cloud); wrangler.toml is
// there for deploying by hand.
import Core from './core.js';

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function same(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);
    let ok = false;
    if (parts[0] === 'mcp' && parts.length === 2) ok = same(parts[1], env.CONNECTOR_KEY);
    else if (parts[0] === 'sync' && parts.length === 1) ok = same(req.headers.get('authorization'), 'Bearer ' + env.APP_KEY);
    else if (url.pathname === '/') return new Response('One Focus relay\n');
    if (!ok) return new Response('Not found\n', { status: 404 });
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const stub = env.RELAY.get(env.RELAY.idFromName('one'));
    return stub.fetch(new Request('https://relay/' + parts[0], { method: 'POST', body: await req.text(), headers: { 'Content-Type': 'application/json' } }));
  },
};

export class Relay {
  constructor(ctx) {
    this.ctx = ctx;
    this.saved = '';
    ctx.blockConcurrencyWhile(async () => {
      this.s = Core.load(await ctx.storage.get('s'));
      this.saved = this.key();
    });
  }
  // seenAt stays in memory: no write for a poll that changed nothing.
  key() {
    const { seenAt, ...rest } = this.s;
    return JSON.stringify(rest);
  }
  async save() {
    const k = this.key();
    if (k === this.saved) return;
    this.saved = k;
    await this.ctx.storage.put('s', this.s);
  }
  async fetch(req) {
    const route = new URL(req.url).pathname.slice(1);
    let body;
    try {
      body = JSON.parse((await req.text()) || 'null');
    } catch {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }
    if (route === 'sync') {
      const r = Core.sync(this.s, body, Date.now());
      await this.save();
      return json(r);
    }
    const io = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), save: () => this.save() };
    const msgs = Array.isArray(body) ? body : [body];
    const replies = [];
    for (const m of msgs) {
      const r = await Core.mcp(this.s, m, io);
      if (r) replies.push(r);
    }
    if (!replies.length) return new Response(null, { status: 202 });
    return json(Array.isArray(body) ? replies : replies[0]);
  }
}
