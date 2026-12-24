import { findOrCreateAccount, verifyBearerRequest } from './auth.js';
import {
  DEFAULT_MINIAPP_ADDRESS,
  DEPOSIT_TIERS,
  findDepositTier,
  getFeeBps,
} from './config.js';
import { formatAlienUnits, toBigIntUnits } from './ledger.js';
import {
  ensureActivePools,
  serializePool,
  settleExpiredPools,
  settlePoolById,
} from './pools.js';
import { replayRun } from './replay.js';
import { handlePaymentWebhook } from './webhook.js';

function getAllowedOrigins(env) {
  return String(env?.ALLOWED_ORIGINS ?? 'https://alijinie.github.io')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function corsHeadersFor(request, env) {
  const origin = request.headers.get('Origin') ?? '';
  const allowed = getAllowedOrigins(env);
  const allowOrigin = allowed.includes(origin) ? origin : allowed[0] ?? '*';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(data, status, corsHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

function generateLinkCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function formatAccount(account) {
  return {
    accountId: account.account_id,
    displayLabel: account.display_label,
    availableUnits: account.available_units,
    availableDisplay: `${formatAlienUnits(account.available_units)} ALIEN`,
    escrowedUnits: account.escrowed_units,
    escrowedDisplay: `${formatAlienUnits(account.escrowed_units)} ALIEN`,
    pendingWithdrawalUnits: account.pending_withdrawal_units,
    pendingWithdrawalDisplay: `${formatAlienUnits(account.pending_withdrawal_units)} ALIEN`,
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeadersFor(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === '/health' || url.pathname === '/') {
      return jsonResponse(
        {
          ok: true,
          service: 'toon-man-api',
          miniAppSlug: env?.ALIEN_MINIAPP_SLUG ?? 'toon-man',
          feeBps: Number(getFeeBps(env)),
          webhookPath: '/api/webhooks/payment',
        },
        200,
        cors,
      );
    }

    // Alien Payments v3 webhook (NO CORS / NO Bearer token — verified by Ed25519 signature)
    if (request.method === 'POST' && url.pathname === '/api/webhooks/payment') {
      const result = await handlePaymentWebhook(request, env);
      return jsonResponse(result.body, result.status);
    }

    if (!env.DB) {
      return jsonResponse(
        { error: 'D1 database binding (DB) is not configured yet.' },
        500,
        cors,
      );
    }

    // All /api/* endpoints below require a verified Alien JWT (Mini App OR Web SSO).
    let identity;
    try {
      identity = await verifyBearerRequest(request, env);
    } catch (error) {
      return jsonResponse(
        { error: error?.message ?? 'Unauthorized' },
        error?.status ?? 401,
        cors,
      );
    }

    const now = Date.now();
    const feeBps = getFeeBps(env);
    const account = await findOrCreateAccount(env.DB, identity, now);

    // GET /api/me
    if (request.method === 'GET' && url.pathname === '/api/me') {
      const identitiesRes = await env.DB.prepare(
        `SELECT provider_aud, subject FROM identities WHERE account_id = ?1`,
      )
        .bind(account.account_id)
        .all();

      return jsonResponse(
        {
          account: formatAccount(account),
          authMode: identity.isMiniApp ? 'miniapp' : 'sso',
          subject: identity.subject,
          linkedProviders: identitiesRes.results?.length ?? 1,
          feeBps: Number(feeBps),
          depositTiers: DEPOSIT_TIERS,
          recipientAddress: env?.ALIEN_MINIAPP_ADDRESS || DEFAULT_MINIAPP_ADDRESS,
        },
        200,
        cors,
      );
    }

    // POST /api/link/create — generates a one-time code to merge Method 1 & Method 2 accounts
    if (request.method === 'POST' && url.pathname === '/api/link/create') {
      const code = generateLinkCode();
      const expiresAt = now + 10 * 60 * 1000;
      await env.DB.prepare(
        `INSERT INTO link_codes (code, account_id, expires_at, created_at)
         VALUES (?1, ?2, ?3, ?4)`,
      )
        .bind(code, account.account_id, expiresAt, now)
        .run();

      return jsonResponse({ code, expiresAt }, 200, cors);
    }

    // POST /api/link/redeem — links current provider identity into target account
    if (request.method === 'POST' && url.pathname === '/api/link/redeem') {
      const body = await readJsonBody(request);
      const code = String(body?.code ?? '').trim().toUpperCase();
      if (!code) {
        return jsonResponse({ error: 'Link code is required' }, 400, cors);
      }

      const row = await env.DB.prepare(
        `SELECT * FROM link_codes WHERE code = ?1`,
      )
        .bind(code)
        .first();

      if (!row || row.used_at || row.expires_at < now) {
        return jsonResponse(
          { error: 'That link code is invalid or expired.' },
          400,
          cors,
        );
      }

      if (row.account_id === account.account_id) {
        return jsonResponse({ linked: true, alreadyLinked: true }, 200, cors);
      }

      const sourceHasBalance =
        toBigIntUnits(account.available_units) > 0n ||
        toBigIntUnits(account.escrowed_units) > 0n;
      if (sourceHasBalance) {
        return jsonResponse(
          {
            error:
              'Please redeem the code from the empty account so balances are not orphaned.',
          },
          409,
          cors,
        );
      }

      await env.DB.batch([
        env.DB.prepare(
          `UPDATE link_codes SET used_at = ?1 WHERE code = ?2`,
        ).bind(now, code),
        env.DB.prepare(
          `UPDATE identities SET account_id = ?1 WHERE provider_aud = ?2 AND subject = ?3`,
        ).bind(row.account_id, identity.providerAud, identity.subject),
      ]);

      return jsonResponse({ linked: true, accountId: row.account_id }, 200, cors);
    }

    // POST /api/invoices — creates a native ALIEN deposit intent for payment:request
    if (request.method === 'POST' && url.pathname === '/api/invoices') {
      const body = await readJsonBody(request);
      const tier = findDepositTier(String(body?.tierId ?? ''));
      if (!tier) {
        return jsonResponse({ error: 'Invalid deposit tier' }, 400, cors);
      }

      const recipient = env?.ALIEN_MINIAPP_ADDRESS || DEFAULT_MINIAPP_ADDRESS;
      const invoice = crypto.randomUUID(); // 36 bytes (< 64-byte memo limit)

      await env.DB.prepare(
        `INSERT INTO invoices (invoice, account_id, tier_id, recipient, amount_units, network, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'alien', 'pending', ?6)`,
      )
        .bind(invoice, account.account_id, tier.id, recipient, tier.amountUnits, now)
        .run();

      return jsonResponse(
        {
          invoice,
          recipient,
          amount: tier.amountUnits,
          token: 'ALIEN',
          network: 'alien',
          item: {
            title: `${tier.label} Stake Credit`,
            iconUrl: 'https://alijinie.github.io/ToonyMan/images/Idle.png',
            quantity: 1,
          },
        },
        201,
        cors,
      );
    }

    // GET /api/pools — lists active Pooled PvP, Bracket, and Daily Ladder pools
    if (request.method === 'GET' && url.pathname === '/api/pools') {
      await ensureActivePools(env.DB, now);
      const poolsRes = await env.DB.prepare(
        `SELECT p.*,
                (SELECT COUNT(*) FROM pool_entries e WHERE e.pool_id = p.pool_id) AS entry_count,
                (SELECT e.status FROM pool_entries e WHERE e.pool_id = p.pool_id AND e.account_id = ?1) AS my_status,
                (SELECT e.verified_score FROM pool_entries e WHERE e.pool_id = p.pool_id AND e.account_id = ?1) AS my_score,
                (SELECT e.run_id FROM pool_entries e WHERE e.pool_id = p.pool_id AND e.account_id = ?1) AS my_run_id
         FROM pools p
         ORDER BY CASE WHEN p.status = 'open' THEN 0 ELSE 1 END, p.created_at DESC
         LIMIT 20`,
      )
        .bind(account.account_id)
        .all();

      const pools = (poolsRes.results ?? []).map((row) => ({
        ...serializePool(row, Number(row.entry_count ?? 0), feeBps),
        myStatus: row.my_status ?? null,
        myScore: row.my_score ?? null,
        myRunId: row.my_run_id ?? null,
      }));

      return jsonResponse({ pools, feeBps: Number(feeBps) }, 200, cors);
    }

    // GET /api/pools/:poolId — pool details + verified leaderboard
    const poolDetailMatch = url.pathname.match(/^\/api\/pools\/([^/]+)$/);
    if (request.method === 'GET' && poolDetailMatch) {
      const poolId = decodeURIComponent(poolDetailMatch[1]);
      const pool = await env.DB.prepare(
        `SELECT * FROM pools WHERE pool_id = ?1`,
      )
        .bind(poolId)
        .first();
      if (!pool) {
        return jsonResponse({ error: 'Pool not found' }, 404, cors);
      }

      const entriesRes = await env.DB.prepare(
        `SELECT e.account_id, a.display_label, e.verified_score, e.verified_distance,
                e.verified_district, e.rank_position, e.payout_units, e.status
         FROM pool_entries e
         JOIN accounts a ON a.account_id = e.account_id
         WHERE e.pool_id = ?1
         ORDER BY COALESCE(e.verified_score, -1) DESC, e.created_at ASC`,
      )
        .bind(poolId)
        .all();

      const entries = (entriesRes.results ?? []).map((row, idx) => ({
        rank: row.rank_position ?? idx + 1,
        player: row.display_label ?? row.account_id.slice(0, 8),
        isMe: row.account_id === account.account_id,
        score: row.verified_score,
        distance: row.verified_distance,
        district: row.verified_district,
        status: row.status,
        payoutUnits: row.payout_units,
        payoutDisplay: `${formatAlienUnits(row.payout_units)} ALIEN`,
      }));

      return jsonResponse(
        {
          pool: serializePool(pool, entries.length, feeBps),
          leaderboard: entries,
        },
        200,
        cors,
      );
    }

    // POST /api/pools/:poolId/join — locks stake from player's available ALIEN balance
    const poolJoinMatch = url.pathname.match(/^\/api\/pools\/([^/]+)\/join$/);
    if (request.method === 'POST' && poolJoinMatch) {
      const poolId = decodeURIComponent(poolJoinMatch[1]);
      const pool = await env.DB.prepare(
        `SELECT * FROM pools WHERE pool_id = ?1`,
      )
        .bind(poolId)
        .first();

      if (!pool || pool.status !== 'open' || pool.closes_at <= now) {
        return jsonResponse({ error: 'This pool is closed.' }, 409, cors);
      }

      const existing = await env.DB.prepare(
        `SELECT entry_id FROM pool_entries WHERE pool_id = ?1 AND account_id = ?2`,
      )
        .bind(poolId, account.account_id)
        .first();
      if (existing) {
        return jsonResponse({ joined: true, alreadyJoined: true }, 200, cors);
      }

      const countRow = await env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM pool_entries WHERE pool_id = ?1`,
      )
        .bind(poolId)
        .first();
      if (Number(countRow?.cnt ?? 0) >= pool.max_players) {
        return jsonResponse({ error: 'This pool is already full.' }, 409, cors);
      }

      const stake = toBigIntUnits(pool.stake_units);
      const available = toBigIntUnits(account.available_units);
      if (available < stake) {
        return jsonResponse(
          {
            error: `Insufficient ALIEN balance. Need ${formatAlienUnits(stake)} ALIEN.`,
          },
          402,
          cors,
        );
      }

      const entryId = crypto.randomUUID();
      const nextAvailable = (available - stake).toString();
      const nextEscrowed = (toBigIntUnits(account.escrowed_units) + stake).toString();

      await env.DB.batch([
        env.DB.prepare(
          `UPDATE accounts SET available_units = ?1, escrowed_units = ?2, updated_at = ?3
           WHERE account_id = ?4 AND available_units = ?5`,
        ).bind(
          nextAvailable,
          nextEscrowed,
          now,
          account.account_id,
          account.available_units,
        ),
        env.DB.prepare(
          `INSERT INTO pool_entries (entry_id, pool_id, account_id, stake_units, status, created_at)
           VALUES (?1, ?2, ?3, ?4, 'joined', ?5)`,
        ).bind(entryId, poolId, account.account_id, pool.stake_units, now),
        env.DB.prepare(
          `INSERT INTO ledger_entries (id, account_id, kind, amount_units, ref_id, created_at)
           VALUES (?1, ?2, 'stake_lock', ?3, ?4, ?5)`,
        ).bind(
          crypto.randomUUID(),
          account.account_id,
          `-${pool.stake_units}`,
          poolId,
          now,
        ),
      ]);

      return jsonResponse(
        {
          joined: true,
          entryId,
          poolId,
          availableUnits: nextAvailable,
          availableDisplay: `${formatAlienUnits(nextAvailable)} ALIEN`,
        },
        201,
        cors,
      );
    }

    // POST /api/runs/start — issues the pool's deterministic seed for a joined player
    if (request.method === 'POST' && url.pathname === '/api/runs/start') {
      const body = await readJsonBody(request);
      const poolId = String(body?.poolId ?? '');
      const pool = await env.DB.prepare(
        `SELECT * FROM pools WHERE pool_id = ?1`,
      )
        .bind(poolId)
        .first();
      if (!pool || pool.status !== 'open') {
        return jsonResponse({ error: 'Pool is not open for runs.' }, 409, cors);
      }

      const entry = await env.DB.prepare(
        `SELECT * FROM pool_entries WHERE pool_id = ?1 AND account_id = ?2`,
      )
        .bind(poolId, account.account_id)
        .first();
      if (!entry) {
        return jsonResponse({ error: 'Join the pool before starting a run.' }, 403, cors);
      }
      if (entry.status === 'completed' || entry.status === 'settled') {
        return jsonResponse({ error: 'You already submitted your run for this pool.' }, 409, cors);
      }
      if (entry.run_id) {
        return jsonResponse(
          { runId: entry.run_id, seed: pool.seed, poolId, label: pool.title },
          200,
          cors,
        );
      }

      const runId = crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO runs (run_id, pool_id, account_id, seed, status, started_at)
           VALUES (?1, ?2, ?3, ?4, 'active', ?5)`,
        ).bind(runId, poolId, account.account_id, pool.seed, now),
        env.DB.prepare(
          `UPDATE pool_entries SET run_id = ?1, status = 'running' WHERE entry_id = ?2`,
        ).bind(runId, entry.entry_id),
      ]);

      return jsonResponse(
        { runId, seed: pool.seed, poolId, label: pool.title },
        201,
        cors,
      );
    }

    // POST /api/runs/finish — deterministically replays inputLog server-side to prevent cheating
    if (request.method === 'POST' && url.pathname === '/api/runs/finish') {
      const body = await readJsonBody(request);
      const runId = String(body?.runId ?? '');
      const run = await env.DB.prepare(
        `SELECT * FROM runs WHERE run_id = ?1 AND account_id = ?2`,
      )
        .bind(runId, account.account_id)
        .first();
      if (!run) {
        return jsonResponse({ error: 'Run not found.' }, 404, cors);
      }
      if (run.status !== 'active') {
        return jsonResponse(
          {
            verified: run.status === 'verified',
            verifiedScore: run.verified_score,
            duplicate: true,
          },
          200,
          cors,
        );
      }

      const replay = replayRun(run.seed, body?.inputLog);
      if (!replay.valid) {
        return jsonResponse({ error: 'Invalid replay input log.' }, 400, cors);
      }

      const verifiedScore = replay.summary.score;
      const claimedScore = Number(body?.claimedSummary?.score ?? 0);

      await env.DB.batch([
        env.DB.prepare(
          `UPDATE runs
           SET status = 'verified', claimed_score = ?1, verified_score = ?2,
               verified_distance = ?3, verified_district = ?4, frames_simulated = ?5,
               input_log_json = ?6, finished_at = ?7
           WHERE run_id = ?8`,
        ).bind(
          claimedScore,
          verifiedScore,
          replay.summary.distance,
          replay.summary.district,
          replay.frames,
          JSON.stringify(body?.inputLog),
          now,
          runId,
        ),
        env.DB.prepare(
          `UPDATE pool_entries
           SET status = 'completed', verified_score = ?1, verified_distance = ?2, verified_district = ?3
           WHERE pool_id = ?4 AND account_id = ?5`,
        ).bind(
          verifiedScore,
          replay.summary.distance,
          replay.summary.district,
          run.pool_id,
          account.account_id,
        ),
      ]);

      // Auto-settle fixed-size PvP / Bracket pools as soon as all seats finish!
      const pool = await env.DB.prepare(
        `SELECT kind, max_players, status FROM pools WHERE pool_id = ?1`,
      )
        .bind(run.pool_id)
        .first();

      let settlement = null;
      if (pool && pool.status === 'open' && pool.kind !== 'daily_ladder') {
        const doneRow = await env.DB.prepare(
          `SELECT COUNT(*) AS done_cnt FROM pool_entries WHERE pool_id = ?1 AND status = 'completed'`,
        )
          .bind(run.pool_id)
          .first();
        if (Number(doneRow?.done_cnt ?? 0) >= pool.max_players) {
          settlement = await settlePoolById(env.DB, run.pool_id, feeBps, now);
        }
      }

      return jsonResponse(
        {
          verified: true,
          verifiedScore,
          claimedScore,
          mismatch: verifiedScore !== claimedScore,
          summary: replay.summary,
          settlement,
        },
        200,
        cors,
      );
    }

    // POST /api/withdrawals — queues payout request from available ledger balance
    if (request.method === 'POST' && url.pathname === '/api/withdrawals') {
      const body = await readJsonBody(request);
      const destination = String(body?.destination ?? '').trim();
      if (!destination || destination.length < 8) {
        return jsonResponse(
          { error: 'Please provide a valid Alien destination address.' },
          400,
          cors,
        );
      }

      let amount;
      try {
        amount = toBigIntUnits(body?.amountUnits);
      } catch {
        return jsonResponse({ error: 'Invalid withdrawal amount.' }, 400, cors);
      }

      const available = toBigIntUnits(account.available_units);
      if (amount <= 0n || amount > available) {
        return jsonResponse(
          { error: 'Insufficient available ALIEN balance.' },
          400,
          cors,
        );
      }

      const withdrawalId = crypto.randomUUID();
      const nextAvailable = (available - amount).toString();
      const nextPending = (
        toBigIntUnits(account.pending_withdrawal_units) + amount
      ).toString();

      await env.DB.batch([
        env.DB.prepare(
          `UPDATE accounts SET available_units = ?1, pending_withdrawal_units = ?2, updated_at = ?3
           WHERE account_id = ?4 AND available_units = ?5`,
        ).bind(
          nextAvailable,
          nextPending,
          now,
          account.account_id,
          account.available_units,
        ),
        env.DB.prepare(
          `INSERT INTO withdrawals (withdrawal_id, account_id, amount_units, destination, status, created_at)
           VALUES (?1, ?2, ?3, ?4, 'pending', ?5)`,
        ).bind(withdrawalId, account.account_id, amount.toString(), destination, now),
        env.DB.prepare(
          `INSERT INTO ledger_entries (id, account_id, kind, amount_units, ref_id, created_at)
           VALUES (?1, ?2, 'withdrawal_request', ?3, ?4, ?5)`,
        ).bind(
          crypto.randomUUID(),
          account.account_id,
          `-${amount.toString()}`,
          withdrawalId,
          now,
        ),
      ]);

      return jsonResponse(
        {
          withdrawalId,
          status: 'pending',
          amountUnits: amount.toString(),
          availableUnits: nextAvailable,
          availableDisplay: `${formatAlienUnits(nextAvailable)} ALIEN`,
        },
        201,
        cors,
      );
    }

    return jsonResponse({ error: 'Not found' }, 404, cors);
  },

  async scheduled(_controller, env) {
    if (!env.DB) return;
    const now = Date.now();
    await settleExpiredPools(env.DB, getFeeBps(env), now);
    await ensureActivePools(env.DB, now);
  },
};
