import { ALIEN_UNIT, BPS_DENOM, DEFAULT_FEE_BPS } from './config.js';

export function toBigIntUnits(value) {
  if (typeof value === 'bigint') return value;
  const raw = String(value ?? '0').trim();
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid base unit integer: ${raw}`);
  }
  return BigInt(raw);
}

export function formatAlienUnits(units, fractionDigits = 4) {
  const value = toBigIntUnits(units);
  const whole = value / ALIEN_UNIT;
  const rem = value % ALIEN_UNIT;
  if (rem === 0n) return `${whole}.00`;
  const fracStr = rem
    .toString()
    .padStart(9, '0')
    .slice(0, Math.max(0, Math.min(9, fractionDigits)))
    .replace(/0+$/, '');
  if (!fracStr) return `${whole}.00`;
  return `${whole}.${fracStr.padEnd(2, '0')}`;
}

/**
 * Calculates the platform fee on the GROSS pot (default 5.00% = 500 bps).
 * Remainder base units are rounded into the net payout so zero dust disappears.
 */
export function calculateGrossPotFee(grossPotUnits, feeBps = DEFAULT_FEE_BPS) {
  const gross = toBigIntUnits(grossPotUnits);
  const bps = BigInt(feeBps);
  const feeUnits = (gross * bps) / BPS_DENOM;
  const netPotUnits = gross - feeUnits;
  return {
    grossPotUnits: gross,
    feeUnits,
    netPotUnits,
    feeBps: bps,
  };
}

/**
 * Computes pool payout allocations from ranked entries.
 * Handles exact score ties fairly by pooling tied rank percentages,
 * and distributes any 1-unit rounding remainder to the top recipient(s).
 *
 * Pool split rules (applied to netPotUnits = 95% of gross pot):
 * - pvp (1v1): winner takes 100% of net pot
 * - bracket (up to 4): 1st = 65%, 2nd = 35% (or 100% if only 1 completed)
 * - daily_ladder: 1st = 50%, 2nd = 30%, 3rd = 20% (falls back for 1-2 finishers)
 */
export function allocatePoolPayouts(kind, netPotUnits, rankedEntries) {
  const net = toBigIntUnits(netPotUnits);
  if (!rankedEntries.length || net <= 0n) return [];

  let weightsBps;
  if (rankedEntries.length === 1 || kind === 'pvp') {
    weightsBps = [10000n];
  } else if (kind === 'bracket') {
    weightsBps = [6500n, 3500n];
  } else {
    weightsBps =
      rankedEntries.length === 2 ? [6500n, 3500n] : [5000n, 3000n, 2000n];
  }

  // Group contiguous entries with the same verified_score so ties share equally.
  const sorted = [...rankedEntries].sort((a, b) => {
    const scoreDiff = (b.verified_score ?? -1) - (a.verified_score ?? -1);
    if (scoreDiff !== 0) return scoreDiff;
    return (a.created_at ?? 0) - (b.created_at ?? 0);
  });

  const payouts = new Map();
  let idx = 0;
  let totalAssigned = 0n;

  while (idx < sorted.length && idx < weightsBps.length) {
    const score = sorted[idx].verified_score;
    let groupEnd = idx + 1;
    while (groupEnd < sorted.length && sorted[groupEnd].verified_score === score) {
      groupEnd += 1;
    }

    let groupWeight = 0n;
    for (let slot = idx; slot < groupEnd && slot < weightsBps.length; slot += 1) {
      groupWeight += weightsBps[slot];
    }

    const groupSize = BigInt(groupEnd - idx);
    const groupPool = (net * groupWeight) / BPS_DENOM;
    const each = groupPool / groupSize;
    let remainder = groupPool % groupSize;

    for (let i = idx; i < groupEnd; i += 1) {
      const bonus = remainder > 0n ? 1n : 0n;
      if (remainder > 0n) remainder -= 1n;
      const amount = each + bonus;
      payouts.set(sorted[i].entry_id, amount);
      totalAssigned += amount;
    }

    idx = groupEnd;
  }

  // Assign any rounding dust from BPS division to the 1st-place entry.
  const dust = net - totalAssigned;
  if (dust > 0n && sorted.length > 0) {
    const firstId = sorted[0].entry_id;
    payouts.set(firstId, (payouts.get(firstId) ?? 0n) + dust);
  }

  return sorted.map((entry, i) => ({
    entryId: entry.entry_id,
    accountId: entry.account_id,
    rank: i + 1,
    payoutUnits: payouts.get(entry.entry_id) ?? 0n,
  }));
}
