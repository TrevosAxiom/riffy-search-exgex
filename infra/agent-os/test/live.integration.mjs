import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { createFoundation } from '../src/foundation.mjs';
import { loadAgentSecrets, loadLocalSharedSecrets } from '../src/secrets.mjs';
import { readLocalAttestation } from '../src/provision.mjs';
import { PostgresBudgetLedger } from '../src/budget-ledger.mjs';
import { PostgresConfigStore, AgentAdmin } from '../src/admin.mjs';
import { PostgresRunAudit } from '../src/audit.mjs';

// Explicit operator opt-in only. The DB must already have reviewed schema and budgets.
test('controlled live Groq account smoke test', { skip: process.env.AGENT_OS_LIVE_TESTS !== '1' }, async () => {
  const config = JSON.parse(await readFile(process.env.AGENT_OS_OPERATOR_CONFIG, 'utf8'));
  const registry = config.registry;
  const agent = registry.find(a => a.id === process.env.AGENT_OS_TEST_AGENT);
  assert(agent?.enabled && agent.maxCalls === 1 && agent.maxOutputTokens <= 64);
  const database = new URL(process.env.AGENT_OS_TEST_DATABASE_URL);
  assert.equal(database.hostname, '127.0.0.1'); assert.equal(database.pathname, '/agent_os_test');
  const pool = new pg.Pool({ connectionString: database.href, max: 2, connectionTimeoutMillis: 5000 });
  const configStore = new PostgresConfigStore(pool);
  try {
    const directory = process.env.AGENT_OS_SECRET_DIRECTORY;
    const secrets = config.credentialMode === 'local-shared'
      ? await loadLocalSharedSecrets({ directory, registry, environment: 'local', attestation: await readLocalAttestation(directory) })
      : await loadAgentSecrets({ directory, registry, attestations: config.attestations });
    const runtime = createFoundation({ registry: [{ ...agent, tools: [] }], models: config.models,
      configStore, audit: new PostgresRunAudit(pool),
      onDiagnostic: event => console.log(JSON.stringify({ diagnostic: event })),
      secrets, ledger: new PostgresBudgetLedger(pool), tools: [], enabled: true,
      organizationLimits: config.organizationLimits, environment: 'local', fallback: async () => ({ text: 'Provider unavailable' }) });
    const started = performance.now();
    const result = await runtime.run({ agentId: agent.id,
      actor: { userId: 'controlled-smoke-test', tenantId: 'controlled-smoke-test', permissions: [`agents.execute.${agent.id}`] },
      query: 'Reply with the single word Ready. This is an approved connectivity test, not a news question.', model: agent.models[0] });
    const elapsedMs = Math.round(performance.now() - started);
    assert.equal(result.mode, 'model'); assert(/^Ready[.!]?$/i.test(result.text.trim()), 'Unexpected connectivity response');
    const usage = (await pool.query('SELECT state,actual_tokens,actual_cost_microusd FROM agent_os.budget_reservations WHERE id=$1', [result.runId])).rows[0];
    assert.equal(usage?.state, 'settled'); assert(Number(usage.actual_tokens) > 0);
    const reservations = (await pool.query('SELECT count(*) FROM agent_os.budget_reservations WHERE id=$1 OR id LIKE $2', [result.runId, `${result.runId}_%`])).rows[0];
    assert.equal(Number(reservations.count), 1, 'Expected exactly one reserved inference attempt');
    const audit = (await pool.query('SELECT outcome FROM agent_os.run_audit WHERE run_id=$1 ORDER BY sequence', [result.runId])).rows;
    assert.deepEqual(audit.map(a => a.outcome), ['started', 'model']);
    console.log(JSON.stringify({ passed: true, model: agent.models[0], response: 'Ready',
      elapsedMs, actualTokens: Number(usage.actual_tokens), estimatedCostMicrousd: Number(usage.actual_cost_microusd),
      usageSettled: true, inferenceReservations: 1, tools: 0, siteDataSent: false }));
  } finally {
    try {
      const latest = await configStore.read();
      await new AgentAdmin({ store: configStore }).update({ userId: 'smoke-test-operator', permissions: ['agents.manage'] },
        { id: agent.id, expectedRevision: latest.revision, patch: { enabled: false } });
    } finally { await pool.end(); }
  }
});
