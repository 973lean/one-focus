# One Focus cloud relay

Lets Claude anywhere (claude.ai, the Claude apps, cloud Claude Code sessions) read, add, update and delete your One Focus tasks, and get the notes you send it from One Focus.

```
Claude ──(custom connector)──▶ relay on your Cloudflare account ◀──(polls every 4s)── One Focus ──▶ Google Tasks
```

- Claude's changes queue on the relay; One Focus picks them up within seconds and applies them the same way the local connection does, so they reach Google Tasks through One Focus's normal two-way sync.
- When One Focus is closed, Claude still sees the last snapshot, and its changes apply when One Focus opens.
- Right-click a task → **Message Claude**: the note rides along with Claude's next One Focus call.
- It runs on Cloudflare's free plan (one Worker, one SQLite Durable Object).
- Two random keys guard it: one in the connector URL, one for One Focus. Both are made on your computer and stored encrypted.

## Setup (once)

1. **Cloudflare account.** Sign up free at dash.cloudflare.com.
2. **API token.** In Cloudflare: profile icon → **My Profile** → **API Tokens** → **Create Token**. Pick the **Edit Cloudflare Workers** template. Under *Account Resources* choose your account, and under *Zone Resources* choose **All zones**. Then **Continue to summary** → **Create Token**, and copy the token.
3. **One Focus.** Settings → Claude → **Cloud**: paste the token, then press **Connect**. One Focus deploys the relay, which takes a few seconds. A brand-new account's `workers.dev` address can take a minute or two to start answering.
4. **Copy connector URL** in the same row.
5. **Claude.** claude.ai → Settings → **Connectors** → **Add custom connector**. Name it `One Focus`, paste the URL, then press **Add**. There's no sign-in step, because the URL carries the key. It then works in claude.ai, the desktop and mobile apps, and Claude Code on the web. In a chat, make sure One Focus is switched on in the tools menu.

The connector URL works like a password, so don't share it. To change keys, press **Off** and then **Connect** again, then update the connector in Claude with the new URL.

One Focus redeploys the relay itself when a new version of the app changes it. That's why it keeps the token, encrypted.

## By hand (optional)

```
cd src/relay
npx wrangler deploy
npx wrangler secret put CONNECTOR_KEY
npx wrangler secret put APP_KEY
```

One Focus's Cloud row only deploys through the token, so a hand deploy is for testing the Worker.

## Files

- `core.js` holds the logic. It's pure and tested in `test/relay.test.js`, and it reuses `../claude.js`, the same tools as the local connection.
- `worker.js` is the Worker plus its Durable Object.
- `deploy.js` bundles both into one module and uploads it through the Cloudflare API.
