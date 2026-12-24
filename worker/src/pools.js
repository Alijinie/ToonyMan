import { ALIEN_UNIT } from './config.js';
import {
  allocatePoolPayouts,
  calculateGrossPotFee,
  formatAlienUnits,
  toBigIntUnits,
} from './ledger.js';

function randomSeed() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return arr[0] >>> 0;
}

function dayKey(timestampMs) {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

function nextUtcMidnightMs(timestampMs) {
  const d = new Date(timestampMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/**
 * Ensures there is always an active Daily Ladder, an open 4-player Bracket,
 * and an open 1v1 PvP pool ready for players to join.
 */
export async function ensureActivePools(db, now = Date.now()) {
  const today = dayKey(now);
  const dailyId = `daily_${today}`;
  const closeAt = nextUtcMidnightMs(now);

  const templates = [
    {
      pool_id: dailyId,
      kind: 'daily_ladder',
      title: `Daily Ladder · ${today}`,
      stake_units: (1n * ALIEN_UNIT).toString(),
      min_players: 2,
      max_players: 100,
      closes_at: closeAt,
    },
    {
      pool_id: `pvp_1alien_${today}`,
      kind: 'pvp',
      title: '1v1 Neon Duel (1 ALIEN)',
      stake_units: (1n * ALIEN_UNIT).toString(),
      min_players: 2,
      max_players: 2,
      closes_at: closeAt,
    },
    {
      pool_id: `bracket_5alien_${today}`,
      kind: 'bracket',
      title: '4-Player Bracket (5 ALIEN)',
      stake_units: (5n * ALIEN_UNIT).toString(),
      min_players: 2,
      max_players: 4,
      closes_at: closeAt,
    },
  ];

  for (const tpl of templates) {
    const exists = await db
      .prepare(`SELECT pool_id FROM pools WHERE pool_id = ?1`)
      .bind(tpl.pool_id)
      .first();
    if (!exists) {
      await db
        .prepare(
          `INSERT INTO pools (pool_id, kind, title, seed, stake_units, min_players, max_players, status, opens_at, closes_at, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'open', ?8, ?9, ?8)`,
        )
        .bind(
          tpl.pool_id,
          tpl.kind,
          tpl.title,
          randomSeed(),
          tpl.stake_units,
          tpl.min_players,
          tpl.max_players,
          now,
          tpl.closes_at,
        )
        .run();
    }
  }
}

export function serializePool(pool, entriesCount = 0, feeBps = 500n) {
  const stake = toBigIntUnits(pool.stake_units);
  const grossPot =
    pool.status === 'open'
      ? stake * BigInt(entriesCount)
      : toBigIntUnits(pool.gross_pot_units);
  const { feeUnits, netPotUnits } = calculateGrossPotFee(grossPot, feeBps);

  return {
    poolId: pool.pool_id,
    kind: pool.kind,
    title: pool.title,
    seed: pool.seed,
    stakeUnits: pool.stake_units,
    stakeDisplay: `${formatAlienUnits(pool.stake_units)} ALIEN`,
    minPlayers: pool.min_players,
    maxPlayers: pool.max_players,
    playerCount: entriesCount,
    status: pool.status,
    grossPotUnits: grossPot.toString(),
    grossPotDisplay: `${formatAlienUnits(grossPot)} ALIEN`,
    feeBps: Number(feeBps),
    feeUnits: feeUnits.toString(),
    feeDisplay: `${formatAlienUnits(feeUnits)} ALIEN`,
    netPayoutUnits: netPotUnits.toString(),
    netPayoutDisplay: `${formatAlienUnits(netPotUnits)} ALIEN`,
    opensAt: pool.opens_at,
    closesAt: pool.closes_at,
    settledAt: pool.settled_at,
  };
}

export async function settlePoolById(db, poolId, feeBps, now = Date.now()) {
  const pool = await db
    .prepare(`SELECT * FROM pools WHERE pool_id = ?1`)
    .bind(poolId)
    .first();

  if (!pool || pool.status !== 'open') return { settled: false, reason: 'not-open' };

  const entriesRes = await db
    .prepare(
      `SELECT * FROM pool_entries WHERE pool_id = ?1 ORDER BY created_at ASC`,
    )
    .bind(poolId)
    .all();
  const entries = entriesRes.results ?? [];

  if (entries.length === 0) {
    await db
      .prepare(
        `UPDATE pools SET status = 'refunded', settled_at = ?1 WHERE pool_id = ?2 AND status = 'open'`,
      )
      .bind(now, poolId)
      .run();
    return { settled: true, action: 'empty-closed' };
  }

  // Refund all entrants if minimum players was not reached (no fee charged on refunds).
  if (entries.length < pool.min_players) {
    const lockRes = await db
      .prepare(
        `UPDATE pools SET status = 'refunded', settled_at = ?1 WHERE pool_id = ?2 AND status = 'open'`,
      )
      .bind(now, poolId)
      .run();
    if ((lockRes.meta?.changes ?? 0) === 0) {
      return { settled: false, reason: 'already-processed' };
    }

    const statements = [];
    for (const entry of entries) {
      const account = await db
        .prepare(
          `SELECT available_units, escrowed_units FROM accounts WHERE account_id = ?1`,
        )
        .bind(entry.account_id)
        .first();
      if (!account) continue;
      const stake = toBigIntUnits(entry.stake_units);
      const nextAvailable = (toBigIntUnits(account.available_units) + stake).toString();
      const escrowedNow = toBigIntUnits(account.escrowed_units);
      const nextEscrowed = (escrowedNow > stake ? escrowedNow - stake : 0n).toString();

      statements.push(
        db
          .prepare(
            `UPDATE accounts SET available_units = ?1, escrowed_units = ?2, updated_at = ?3 WHERE account_id = ?4`,
          )
          .bind(nextAvailable, nextEscrowed, now, entry.account_id),
        db
          .prepare(
            `UPDATE pool_entries SET status = 'refunded' WHERE entry_id = ?1`,
          )
          .bind(entry.entry_id),
        db
          .prepare(
            `INSERT INTO ledger_entries (id, account_id, kind, amount_units, ref_id, created_at)
             VALUES (?1, ?2, 'refund', ?3, ?4, ?5)`,
          )
          .bind(
            crypto.randomUUID(),
            entry.account_id,
            entry.stake_units,
            poolId,
            now,
          ),
      );
    }

    if (statements.length) await db.batch(statements);
    return { settled: true, action: 'refunded', count: entries.length };
  }

  const grossPot = entries.reduce(
    (sum, e) => sum + toBigIntUnits(e.stake_units),
    0n,
  );
  const { feeUnits, netPotUnits } = calculateGrossPotFee(grossPot, feeBps);

  const claimRes = await db
    .prepare(
      `UPDATE pools
       SET status = 'settled', gross_pot_units = ?1, fee_units = ?2, net_payout_units = ?3, settled_at = ?4
       WHERE pool_id = ?5 AND status = 'open'`,
    )
    .bind(
      grossPot.toString(),
      feeUnits.toString(),
      netPotUnits.toString(),
      now,
      poolId,
    )
    .run();

  if ((claimRes.meta?.changes ?? 0) === 0) {
    return { settled: false, reason: 'already-processed' };
  }

  const ranked = allocatePoolPayouts(pool.kind, netPotUnits, entries);
  const payoutByEntry = new Map(ranked.map((r) => [r.entryId, r]));
  const statements = [
    db
      .prepare(
        `INSERT INTO platform_fees (id, pool_id, gross_pot_units, fee_units, fee_bps, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
      )
      .bind(
        crypto.randomUUID(),
        poolId,
        grossPot.toString(),
        feeUnits.toString(),
        Number(feeBps),
        now,
      ),
  ];

  // Aggregate per-account balance updates in case of multiple entries (defensive).
  const accountDeltas = new Map();
  for (const entry of entries) {
    const stake = toBigIntUnits(entry.stake_units);
    const alloc = payoutByEntry.get(entry.entry_id);
    const payout = alloc?.payoutUnits ?? 0n;
    const prev = accountDeltas.get(entry.account_id) ?? {
      releaseEscrow: 0n,
      creditPayout: 0n,
    };
    prev.releaseEscrow += stake;
    prev.creditPayout += payout;
    accountDeltas.set(entry.account_id, prev);

    statements.push(
      db
        .prepare(
          `UPDATE pool_entries
           SET status = 'settled', rank_position = ?1, payout_units = ?2
           WHERE entry_id = ?3`,
        )
        .bind(alloc?.rank ?? null, payout.toString(), entry.entry_id),
    );

    if (payout > 0n) {
      statements.push(
        db
          .prepare(
            `INSERT INTO ledger_entries (id, account_id, kind, amount_units, ref_id, created_at)
             VALUES (?1, ?2, 'payout', ?3, ?4, ?5)`,
          )
          .bind(
            crypto.randomUUID(),
            entry.account_id,
            payout.toString(),
            poolId,
            now,
          ),
      );
    }
  }

  for (const [accountId, delta] of accountDeltas.entries()) {
    const account = await db
      .prepare(
        `SELECT available_units, escrowed_units FROM accounts WHERE account_id = ?1`,
      )
      .bind(accountId)
      .first();
    if (!account) continue;
    const nextAvailable = (
      toBigIntUnits(account.available_units) + delta.creditPayout
    ).toString();
    const escrowedNow = toBigIntUnits(account.escrowed_units);
    const nextEscrowed = (
      escrowedNow > delta.releaseEscrow ? escrowedNow - delta.releaseEscrow : 0n
    ).toString();
    statements.push(
      db
        .prepare(
          `UPDATE accounts SET available_units = ?1, escrowed_units = ?2, updated_at = ?3 WHERE account_id = ?4`,
        )
        .bind(nextAvailable, nextEscrowed, now, accountId),
    );
  }

  await db.batch(statements);
  return {
    settled: true,
    action: 'settled',
    grossPotUnits: grossPot.toString(),
    feeUnits: feeUnits.toString(),
    netPotUnits: netPotUnits.toString(),
  };
}

export async function settleExpiredPools(db, feeBps, now = Date.now()) {
  const dueRes = await db
    .prepare(
      `SELECT pool_id FROM pools WHERE status = 'open' AND closes_at <= ?1`,
    )
    .bind(now)
    .all();

  const results = [];
  for (const row of dueRes.results ?? []) {
    results.push({
      poolId: row.pool_id,
      ...(await settlePoolById(db, row.pool_id, feeBps, now)),
    });
  }
  return results;
}
