-- REVIEW ONLY. No automatic production migrations.
BEGIN;
CREATE TABLE agent_os.configuration (
  id integer PRIMARY KEY CHECK (id=1),
  revision bigint NOT NULL CHECK (revision >= 0),
  registry jsonb NOT NULL CHECK (jsonb_typeof(registry)='array')
);
CREATE TABLE agent_os.configuration_history (
  revision bigint PRIMARY KEY,
  registry jsonb NOT NULL,
  audit jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
