# Toon Man API (Cloudflare Worker)

Backend for **Toon Man** supporting:
- **Dual-provider Alien auth** (Method 1 Mini App address `0000000e040000000000209d894165ef` + Method 2 Web SSO Provider address) with one-time account linking.
- **Native Aliencoin (`ALIEN`) deposits** with Alien Payments **Webhook v3** Ed25519 signature verification and idempotent crediting.
- **Pooled PvP / 4-Player Bracket / Daily Ladder** tournaments with a **5% platform fee on the gross pot** (`BigInt` base-unit math).
- **Anti-cheat replay verification** using the exact shared `src/game/world.js` simulation and Mulberry32 seeded PRNG.

## Your Live Endpoints

- **Worker URL:** `https://toon-man-api.sbagambisa.workers.dev`
- **Health check:** `https://toon-man-api.sbagambisa.workers.dev/health`
- **Alien Payments Webhook URL:** `https://toon-man-api.sbagambisa.workers.dev/api/webhooks/payment`

## One-Time Setup & Deploy

### 1. Install Worker dependencies & create the D1 database
```bash
cd worker
npm install
npx wrangler login
npx wrangler d1 create toon-man-db
```
Copy the printed `database_id` into `worker/wrangler.toml` (replacing `REPLACE_WITH_D1_DATABASE_ID`), then apply the schema:
```bash
npm run db:schema:remote
```

### 2. Deploy the Worker
```bash
npm run deploy
```
Confirm it responds at `https://toon-man-api.sbagambisa.workers.dev/health`.

### 3. Set up the Alien Payments Webhook (in Alien Developer Portal)
1. Go to **https://dev.alien.org/** → **Mini Apps** → open **Toon Man** (`toon-man`).
2. Switch to the **Payments** tab and click **Create webhook**.
3. Set **Webhook URL** to:
   ```
   https://toon-man-api.sbagambisa.workers.dev/api/webhooks/payment
   ```
4. Click **Create** and **immediately copy the Ed25519 Webhook Public Key** (it is shown only once).
5. Save it as a Cloudflare secret (and save your Web SSO Provider address so Method 2 tokens verify too):
   ```bash
   npx wrangler secret put WEBHOOK_PUBLIC_KEY
   npx wrangler secret put ALIEN_SSO_PROVIDER_ADDRESS
   ```
6. Back in the Dev Portal Payments tab, click **Send test event** to verify delivery returns `200`. (Note: test webhooks carry `test: true`; set `ALLOW_TEST_WEBHOOKS = "false"` in `wrangler.toml` before going live for real money.)

### 4. Update Allowed Origins & GitHub Pages Variables
- In the Alien Developer Portal → Mini App **Allowed Origins**, make sure **`https://alijinie.github.io`** is listed (not just `https://github.io`, because browser origins include the subdomain).
- In GitHub repo **Settings → Secrets and variables → Actions → Variables**, add:
  - `VITE_API_BASE_URL` = `https://toon-man-api.sbagambisa.workers.dev`
  - `ALIEN_PROVIDER_ADDRESS` = *(your Method 2 Web SSO Provider address)*
  - `VITE_ALIEN_MINIAPP_ADDRESS` = `0000000e040000000000209d894165ef`
  - `VITE_ALIEN_MINIAPP_SLUG` = `toon-man`
- Push to `main` (or trigger **Deploy Toon Man to Pages**) so GitHub Pages rebuilds with `VITE_API_BASE_URL`.

## Going Live Checklist
- Switch `ALLOW_TEST_WEBHOOKS = "false"` in `worker/wrangler.toml` and redeploy.
- Test a `1 ALIEN` deposit inside `https://alien.app/miniapp/toon-man` and confirm the row in D1 `invoices` turns `finalized` and `accounts.available_units` increases by `1000000000`.
- Remember: Alien's Mini App bridge only supports **inbound** deposits (`payment:request`). Outbound withdrawals are queued in the `withdrawals` D1 table for settlement from your treasury wallet.
