export class PostgresRunAudit {
  constructor(pool) { this.pool = pool; }
  async append({ runId, tenantId, userId, agentId, agentVersion, type, outcome }) {
    if (!['run.started', 'run.completed', 'run.failed'].includes(type) ||
        !['started', 'model', 'retrieval', 'cancelled', 'failed'].includes(outcome)) throw Error('Invalid audit event');
    await this.pool.query(`INSERT INTO agent_os.run_audit
      (run_id,tenant_id,user_id,agent_id,agent_version,event_type,outcome) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [runId, tenantId, userId, agentId, agentVersion, type, outcome]);
  }
}
