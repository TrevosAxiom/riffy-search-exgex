-- REVIEW ONLY. No automatic production migrations.
BEGIN;
CREATE TABLE agent_os.run_audit (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id text NOT NULL,
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  agent_id text NOT NULL,
  agent_version integer NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('run.started','run.completed','run.failed')),
  outcome text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX run_audit_scope_run ON agent_os.run_audit (tenant_id,user_id,run_id,sequence);
COMMIT;
