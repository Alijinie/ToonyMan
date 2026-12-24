import { describe, expect, it } from 'vitest';
import { ALIEN_UNIT } from './config.js';
import {
  allocatePoolPayouts,
  calculateGrossPotFee,
  formatAlienUnits,
} from './ledger.js';

describe('Worker BigInt ledger & 5% gross pot fee', () => {
  it('takes exactly 5% from the gross pot', () => {
    const gross = 20n * ALIEN_UNIT;
    const result = calculateGrossPotFee(gross, 500n);

    expect(result.feeUnits).toBe(1n * ALIEN_UNIT);
    expect(result.netPotUnits).toBe(19n * ALIEN_UNIT);
    expect(result.feeUnits + result.netPotUnits).toBe(gross);
  });

  it('handles odd base units without losing dust', () => {
    const gross = 1000000001n;
    const result = calculateGrossPotFee(gross, 500n);
    expect(result.feeUnits + result.netPotUnits).toBe(gross);
  });

  it('formats 9-decimal ALIEN base units cleanly', () => {
    expect(formatAlienUnits(1n * ALIEN_UNIT)).toBe('1.00');
    expect(formatAlienUnits(19500000000n)).toBe('19.50');
    expect(formatAlienUnits(123450000n)).toBe('0.1234');
  });

  it('splits 1v1 PvP winner-takes-all (95% of gross pot)', () => {
    const { netPotUnits } = calculateGrossPotFee(2n * ALIEN_UNIT, 500n);
    const payouts = allocatePoolPayouts('pvp', netPotUnits, [
      { entry_id: 'e1', account_id: 'a1', verified_score: 900, created_at: 1 },
      { entry_id: 'e2', account_id: 'a2', verified_score: 400, created_at: 2 },
    ]);

    expect(payouts[0]).toMatchObject({
      accountId: 'a1',
      rank: 1,
      payoutUnits: netPotUnits,
    });
    expect(payouts[1].payoutUnits).toBe(0n);
  });

  it('splits ties fairly and conserves every base unit in Daily Ladder', () => {
    const { netPotUnits } = calculateGrossPotFee(10n * ALIEN_UNIT, 500n);
    const payouts = allocatePoolPayouts('daily_ladder', netPotUnits, [
      { entry_id: 'e1', account_id: 'a1', verified_score: 1200, created_at: 1 },
      { entry_id: 'e2', account_id: 'a2', verified_score: 1200, created_at: 2 },
      { entry_id: 'e3', account_id: 'a3', verified_score: 800, created_at: 3 },
      { entry_id: 'e4', account_id: 'a4', verified_score: 200, created_at: 4 },
    ]);

    // Tied 1st & 2nd share 50% + 30% = 80% => 40% each
    expect(payouts[0].payoutUnits).toBe(payouts[1].payoutUnits);
    const totalPaid = payouts.reduce((sum, p) => sum + p.payoutUnits, 0n);
    expect(totalPaid).toBe(netPotUnits);
  });
});
