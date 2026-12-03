-- Short-lived wallet-connect and swap-approval sessions. No private keys are stored.
CREATE TABLE IF NOT EXISTS swap_sessions (
  id TEXT PRIMARY KEY,
  secret TEXT NOT NULL,
  page_token TEXT NOT NULL,
  pubkey TEXT,
  status TEXT NOT NULL,
  kind TEXT NOT NULL,
  request_id TEXT,
  tx_b64 TEXT,
  signed_b64 TEXT,
  signature TEXT,
  error TEXT,
  in_mint TEXT,
  out_mint TEXT,
  in_amount TEXT,
  summary TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS swap_sessions_exp ON swap_sessions(expires_at);
