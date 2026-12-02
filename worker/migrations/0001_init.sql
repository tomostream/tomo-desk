CREATE TABLE users (
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL UNIQUE,
  email TEXT,
  pro_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE wallets (
  user_id TEXT NOT NULL,
  address TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, address)
);
CREATE TABLE nonces (
  nonce TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  message TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  install_id TEXT,
  name TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX devices_user ON devices(user_id);
CREATE TABLE tokens (
  hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX tokens_device ON tokens(device_id);
CREATE TABLE pair_codes (
  hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_code TEXT,
  user_id TEXT,
  install_id TEXT,
  device_name TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX pair_user_code ON pair_codes(user_code);
CREATE TABLE settings (
  user_id TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE signals (
  id TEXT PRIMARY KEY,
  detected_at INTEGER NOT NULL,
  type TEXT NOT NULL,
  pool TEXT NOT NULL,
  mint TEXT NOT NULL,
  json TEXT NOT NULL
);
CREATE INDEX signals_time ON signals(detected_at);
CREATE INDEX signals_mint ON signals(mint);
CREATE TABLE snapshots (
  pool TEXT PRIMARY KEY,
  liquidity REAL NOT NULL,
  price REAL NOT NULL,
  t INTEGER NOT NULL
);
CREATE TABLE cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE usage (
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, day)
);
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  amount_atomic TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  treasury TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  signature TEXT UNIQUE,
  paid_at INTEGER
);
CREATE INDEX invoices_user ON invoices(user_id);
