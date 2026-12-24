export const ALIEN_DECIMALS = 9;
export const ALIEN_UNIT = 10n ** BigInt(ALIEN_DECIMALS); // 1 ALIEN = 1,000,000,000 base units
export const DEFAULT_FEE_BPS = 500n; // 5.00% of gross pot
export const BPS_DENOM = 10000n;
export const SUPPORTED_WEBHOOK_VERSION = '3';
export const DEFAULT_MINIAPP_ADDRESS = '0000000e040000000000209d894165ef';
export const DEFAULT_SSO_BASE_URL = 'https://sso.alien-api.com';

// Server-authoritative deposit tiers (never trust client-submitted amounts).
export const DEPOSIT_TIERS = Object.freeze([
  { id: 'alien_1', label: '1 ALIEN', amountUnits: (1n * ALIEN_UNIT).toString() },
  { id: 'alien_5', label: '5 ALIEN', amountUnits: (5n * ALIEN_UNIT).toString() },
  { id: 'alien_10', label: '10 ALIEN', amountUnits: (10n * ALIEN_UNIT).toString() },
  { id: 'alien_25', label: '25 ALIEN', amountUnits: (25n * ALIEN_UNIT).toString() },
]);

export function findDepositTier(tierId) {
  return DEPOSIT_TIERS.find((tier) => tier.id === tierId) ?? null;
}

export function getFeeBps(env) {
  const parsed = Number(env?.PLATFORM_FEE_BPS);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2500) {
    return DEFAULT_FEE_BPS;
  }
  return BigInt(parsed);
}
