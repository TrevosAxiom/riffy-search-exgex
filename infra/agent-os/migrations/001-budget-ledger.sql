-- REVIEW ONLY. Apply only to an isolated test database until deployment approval.
BEGIN;
CREATE SCHEMA IF NOT EXISTS agent_os;
CREATE TABLE agent_os.budget_accounts (
  scope_key text NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL CHECK (period_end > period_start),
  token_limit bigint NOT NULL CHECK (token_limit >= 0),
  cost_limit_microusd bigint NOT NULL CHECK (cost_limit_microusd >= 0),
  tokens_committed bigint NOT NULL DEFAULT 0 CHECK (tokens_committed >= 0),
  cost_committed_microusd bigint NOT NULL DEFAULT 0 CHECK (cost_committed_microusd >= 0),
  PRIMARY KEY (scope_key, period_start)
);
CREATE TABLE agent_os.budget_reservations (
  id text PRIMARY KEY,
  request_hash text NOT NULL,
  attribution jsonb NOT NULL DEFAULT '{}'::jsonb,
  reserved_tokens bigint NOT NULL CHECK (reserved_tokens >= 0),
  reserved_cost_microusd bigint NOT NULL CHECK (reserved_cost_microusd >= 0),
  actual_tokens bigint CHECK (actual_tokens >= 0),
  actual_cost_microusd bigint CHECK (actual_cost_microusd >= 0),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'unknown', 'settled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
CREATE TABLE agent_os.budget_reservation_scopes (
  reservation_id text REFERENCES agent_os.budget_reservations(id),
  scope_key text NOT NULL,
  period_start timestamptz NOT NULL,
  PRIMARY KEY (reservation_id, scope_key, period_start),
  FOREIGN KEY (scope_key, period_start)
    REFERENCES agent_os.budget_accounts(scope_key, period_start)
);
COMMIT;
