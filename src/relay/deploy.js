'use strict';
// Deploys the relay to the user's Cloudflare account with an API token
// (template "Edit Cloudflare Workers"), so nothing needs installing: one
// Worker, one Durable Object, a workers.dev address. Run again to update it.
const fs = require('fs');
const path = require('path');

const SCRIPT = 'one-focus-relay';
const API = 'https://api.cloudflare.com/client/v4';
const DATE = '2025-01-01';

// worker.js imports core.js, which requires claude.js: wrap both as CommonJS
// in one ES module, so the upload is a single file with no build step.
function bundle(read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8')) {
  const wrap = (name, src) => `mods[${JSON.stringify(name)}] = (() => { const module = { exports: {} }; (function (module, exports, require) {\n${src}\n})(module, module.exports, req); return module.exports; })();\n`;
  const worker = read('worker.js');
  if (!worker.includes("import Core from './core.js';")) throw new Error('worker.js no longer imports core.js the expected way');
  return (
    'const mods = {};\nconst req = (n) => mods[String(n).replace(/^.*\\//, "").replace(/\\.js$/, "")];\n' +
    wrap('claude', read('../claude.js')) +
    wrap('core', read('core.js')) +
    worker.replace("import Core from './core.js';", 'const Core = mods.core;')
  );
}

async function call(fetchFn, token, method, url, body) {
  const headers = { Authorization: 'Bearer ' + token };
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  let r;
  try {
    r = await fetchFn(API + url, { method, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
  } catch (e) {
    throw new Error('Couldn’t reach Cloudflare: ' + e.message);
  }
  let j = {};
  try {
    j = await r.json();
  } catch {}
  if (!r.ok || j.success === false) {
    const m = (j.errors || []).map((e) => e.message).filter(Boolean).join('; ');
    const err = new Error(m || 'Cloudflare said ' + r.status);
    err.status = r.status;
    throw err;
  }
  return j.result;
}

function upload(fetchFn, token, account, code, keys, migrate) {
  const meta = {
    main_module: 'worker.js',
    compatibility_date: DATE,
    bindings: [
      { type: 'durable_object_namespace', name: 'RELAY', class_name: 'Relay' },
      { type: 'secret_text', name: 'CONNECTOR_KEY', text: keys.connectorKey },
      { type: 'secret_text', name: 'APP_KEY', text: keys.appKey },
    ],
    ...(migrate ? { migrations: { new_tag: 'v1', new_sqlite_classes: ['Relay'] } } : {}),
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js');
  return call(fetchFn, token, 'PUT', `/accounts/${account}/workers/scripts/${SCRIPT}`, form);
}

// → { url, account }
async function deploy({ token, connectorKey, appKey, fetchFn = fetch, code = bundle(), random = () => Math.random().toString(36).slice(2, 8) }) {
  if (!token) throw new Error('Paste a Cloudflare API token first.');
  const accounts = await call(fetchFn, token, 'GET', '/accounts?per_page=5');
  if (!accounts || !accounts.length) throw new Error('This token can’t see a Cloudflare account. Make it from the “Edit Cloudflare Workers” template.');
  const account = accounts[0].id;
  // The Durable Object's class is registered once (migration v1); after
  // that, the same upload without it.
  try {
    await upload(fetchFn, token, account, code, { connectorKey, appKey }, true);
  } catch (e) {
    try {
      await upload(fetchFn, token, account, code, { connectorKey, appKey }, false);
    } catch {
      throw e;
    }
  }
  let sub = null;
  try {
    sub = (await call(fetchFn, token, 'GET', `/accounts/${account}/workers/subdomain`)).subdomain;
  } catch {}
  if (!sub) sub = (await call(fetchFn, token, 'PUT', `/accounts/${account}/workers/subdomain`, { subdomain: 'onefocus-' + random() })).subdomain;
  await call(fetchFn, token, 'POST', `/accounts/${account}/workers/scripts/${SCRIPT}/subdomain`, { enabled: true, previews_enabled: false });
  return { url: `https://${SCRIPT}.${sub}.workers.dev`, account };
}

module.exports = { bundle, deploy, SCRIPT };
