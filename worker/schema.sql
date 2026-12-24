-- Toon Man D1 (SQLite) schema
-- All ALIEN amounts are stored as exact integer strings in 9-decimal base units (1 ALIEN = 1000000000).

CREATE TABLE IF NOT EXISTS accounts (
  account_id TEXT PRIMARY KEY,
  display_label TEXT,
  available_units TEXT NOT NULL DEFAULT '0',
  escrowed_units TEXT NOT NULL DEFAULT '0',
  pending_withdrawal_units TEXT NOT NULL DEFAULT '0',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Maps multiple Alien providers (Mini App vs Web SSO) to one canonical account_id.
CREATE TABLE IF NOT EXISTS identities (
  provider_aud TEXT NOT NULL,
  subject TEXT NOT NULL,
  issuer TEXT NOT NULL,
  account_id TEXT NOT NULL,
  linked_at INTEGER NOT NULL,
  PRIMARY KEY (provider_aud, subject),
  FOREIGN KEY (account_id) REFERENCES accounts(account_id)
);

CREATE INDEX IF NOT EXISTS idx_identities_account ON identities(account_id);

-- One-time 6-character code for linking Method 1 (Mini App) and Method 2 (Web SSO) identities.
CREATE TABLE IF NOT EXISTS link_codes (
  code TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (account_id) REFERENCES accounts(account_id)
);

CREATE TABLE IF NOT EXISTS invoices (
  invoice TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  recipient TEXT NOT NULL,
  amount_units TEXT NOT NULL,
  network TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | finalized | failed
  tx_hash TEXT,
  is_test INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  finalized_at INTEGER,
  FOREIGN KEY (account_id) REFERENCES accounts(account_id)
);

CREATE INDEX IF NOT EXISTS idx_invoices_account ON invoices(account_id);

CREATE TABLE IF NOT EXISTS pools (
  pool_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL, -- pvp | bracket | daily_ladder
  title TEXT NOT NULL,
  seed INTEGER NOT NULL,
  stake_units TEXT NOT NULL,
  min_players INTEGER NOT NULL,
  max_players INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | settled | refunded
  gross_pot_units TEXT NOT NULL DEFAULT '0',
  fee_units TEXT NOT NULL DEFAULT '0',
  net_payout_units TEXT NOT NULL DEFAULT '0',
  opens_at INTEGER NOT NULL,
  closes_at INTEGER NOT NULL,
  settled_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pools_status_closes ON pools(status, closes_at);

CREATE TABLE IF NOT EXISTS pool_entries (
  entry_id TEXT PRIMARY KEY,
  pool_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  stake_units TEXT NOT NULL,
  run_id TEXT,
  verified_score INTEGER,
  verified_distance INTEGER,
  verified_district INTEGER,
  payout_units TEXT NOT NULL DEFAULT '0',
  rank_position INTEGER,
  status TEXT NOT NULL DEFAULT 'joined', -- joined | running | completed | settled | refunded
  created_at INTEGER NOT NULL,
  UNIQUE (pool_id, account_id),
  FOREIGN KEY (pool_id) REFERENCES pools(pool_id),
  FOREIGN KEY (account_id) REFERENCES accounts(account_id)
);

CREATE INDEX IF NOT EXISTS idx_pool_entries_pool ON pool_entries(pool_id);

CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  pool_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  seed INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- active | verified | rejected
  claimed_score INTEGER,
  verified_score INTEGER,
  verified_distance INTEGER,
  verified_district INTEGER,
  frames_simulated INTEGER,
  input_log_json TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  FOREIGN KEY (pool_id) REFERENCES pools(pool_id),
  FOREIGN KEY (account_id) REFERENCES accounts(account_id)
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL, -- deposit | stake_lock | payout | refund | withdrawal_request
  amount_units TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (account_id) REFERENCES accounts(account_id)
);

CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger_entries(account_id);

CREATE TABLE IF NOT EXISTS platform_fees (
  id TEXT PRIMARY KEY,
  pool_id TEXT NOT NULL UNIQUE,
  gross_pot_units TEXT NOT NULL,
  fee_units TEXT NOT NULL,
  fee_bps INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (pool_id) REFERENCES pools(pool_id)
);

CREATE TABLE IF NOT EXISTS withdrawals (
  withdrawal_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  amount_units TEXT NOT NULL,
  destination TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | sent | rejected
  tx_hash TEXT,
  created_at INTEGER NOT NULL,
  processed_at INTEGER,
  FOREIGN KEY (account_id) REFERENCES accounts(account_id)
);
