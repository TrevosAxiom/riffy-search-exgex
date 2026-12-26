import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { PostgresBudgetLedger } from '../src/budget-ledger.mjs';
import { Runtime } from '../src/runtime.mjs';
import { agents } from '../src/agents.mjs';
import { AgentAdmin, PostgresConfigStore, MemoryConfigStore } from '../src/admin.mjs';
import { createFoundation } from '../src/foundation.mjs';
import { agent as fixtureAgent, model as fixtureModel, binding as fixtureBinding, completion } from './fixtures.mjs';
import { PostgresRunAudit } from '../src/audit.mjs';

const url = new URL(process.env.AGENT_OS_TEST_DATABASE_URL);
if (url.hostname !== '127.0.0.1' || url.pathname !== '/agent_os_test') {
  throw Error('Integration tests require disposable localhost agent_os_test database');
}
const pool = new pg.Pool({ connectionString: url.href, max: 8, connectionTimeoutMillis: 10000 });
const ledger = new PostgresBudgetLedger(pool);
const start = '2020-01-01T00:00:00Z';
async function account(key, limit = 100) {
  await pool.query(`INSERT INTO agent_os.budget_accounts
    (scope_key,period_start,period_end,token_limit,cost_limit_microusd)
    VALUES ($1,$2,'2100-01-01', $3,1000)`, [key, start, limit]);
}
function request(id, keys, tokens = 60) {
  return { id, scopes: keys.map(key => ({ key, periodStart: start })), tokens, costMicrousd: 10 };
}
test.before(async () => {
  const deadline = Date.now() + 90000;
  for (;;) {
    try { await pool.query('SELECT 1'); break; }
    catch (error) { if (Date.now() >= deadline) throw error; await sleep(500); }
  }
  await pool.query(await readFile(new URL('../migrations/001-budget-ledger.sql', import.meta.url), 'utf8'));
  await pool.query(await readFile(new URL('../migrations/002-configuration.sql', import.meta.url), 'utf8'));
  await pool.query(await readFile(new URL('../migrations/003-run-audit.sql', import.meta.url), 'utf8'));
}, { timeout: 100000 });
test.after(async () => pool.end());

test('concurrent reservations cannot overspend one account', async () => {
  await account('concurrent');
  const results = await Promise.allSettled(Array.from({ length: 8 }, (_, n) => ledger.reserve(request(`c-${n}`, ['concurrent']))));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const row = (await pool.query("SELECT tokens_committed FROM agent_os.budget_accounts WHERE scope_key='concurrent'")).rows[0];
  assert.equal(row.tokens_committed, '60');
});
test('multi-scope failure rolls back every account and reservation', async () => {
  await account('rollback-a'); await account('rollback-z', 0);
  await assert.rejects(ledger.reserve(request('rollback', ['rollback-a', 'rollback-z'])));
  assert.equal((await pool.query("SELECT tokens_committed FROM agent_os.budget_accounts WHERE scope_key='rollback-a'")).rows[0].tokens_committed, '0');
  assert.equal((await pool.query("SELECT id FROM agent_os.budget_reservations WHERE id='rollback'")).rowCount, 0);
});
test('duplicate concurrent reservation permits a single dispatch', async () => {
  await account('duplicate');
  const results = await Promise.all(Array.from({ length: 5 }, () => ledger.reserve(request('duplicate-id', ['duplicate']))));
  assert.equal(results.filter(r => r.dispatchAllowed).length, 1);
});
test('usage survives new connections and settles once after unknown outcome', async () => {
  await account('restart'); await ledger.reserve(request('restart-id', ['restart']));
  await ledger.markUnknown('restart-id');
  const restartedPool = new pg.Pool({ connectionString: url.href });
  try {
    const restarted = new PostgresBudgetLedger(restartedPool);
    assert.equal((await restarted.reserve(request('restart-id', ['restart']))).dispatchAllowed, false);
    await Promise.all(Array.from({ length: 4 }, () => restarted.settle('restart-id', { tokens: 40, costMicrousd: 5 })));
    assert.equal((await restartedPool.query("SELECT tokens_committed FROM agent_os.budget_accounts WHERE scope_key='restart'")).rows[0].tokens_committed, '40');
  } finally { await restartedPool.end(); }
});
test('overages are recorded and block further reservations', async () => {
  await account('overage'); await ledger.reserve(request('overage-id', ['overage']));
  await ledger.settle('overage-id', { tokens: 120, costMicrousd: 20 });
  await assert.rejects(ledger.reserve(request('overage-next', ['overage'], 1)));
});
test('expired periods deny new reservations', async () => {
  await pool.query(`INSERT INTO agent_os.budget_accounts
    (scope_key,period_start,period_end,token_limit,cost_limit_microusd)
    VALUES ('expired','2020-01-01','2021-01-01',100,100)`);
  await assert.rejects(ledger.reserve(request('expired-id', ['expired'])));
});
test('runtime integrates real reservation and settlement before returning an answer', async () => {
  await account('runtime');
  const runtime = new Runtime({ registry: [{ ...agents[1], enabled: true, tools: [] }], tools: [],
    secrets: async () => ({ accountRef: agents[1].accountRef, key: 'mock-only' }),
    catalogue: async () => ({ available: true, provider: 'groq', maxOutputTokens: 700 }),
    provider: async () => ({ text: 'Mock answer', usage: { tokens: 40, costMicrousd: 5 } }),
    fallback: async () => ({ text: 'Fallback' }),
    budget: { ledger, plan: async () => request('ignored-by-runtime', ['runtime']), usage: async r => r.usage },
  });
  const result = await runtime.run({ agentId: 'scout', actor: { userId: 'u1', tenantId: 't1',
    permissions: ['agents.execute.scout'] }, query: 'Nigeria', model: 'mock-model' });
  assert.equal(result.mode, 'model');
  const row = (await pool.query('SELECT state,actual_tokens FROM agent_os.budget_reservations WHERE id=$1', [result.runId])).rows[0];
  assert.equal(row.state, 'settled'); assert.equal(row.actual_tokens, '40');
});
test('overlapping multi-scope reservations and settlements maintain consistent totals', async () => {
  await account('overlap-a', 10000); await account('overlap-b', 10000);
  await Promise.all(Array.from({ length: 12 }, (_, i) => ledger.reserve(request(`overlap-${i}`,
    i % 2 ? ['overlap-b', 'overlap-a'] : ['overlap-a', 'overlap-b'], 10))));
  await Promise.all(Array.from({ length: 12 }, (_, i) => ledger.settle(`overlap-${i}`, { tokens: 5, costMicrousd: 1 })));
  const rows = (await pool.query("SELECT tokens_committed FROM agent_os.budget_accounts WHERE scope_key LIKE 'overlap-%'")).rows;
  assert.deepEqual(rows.map(r => r.tokens_committed), ['60', '60']);
});
test('persistent config rejects concurrent stale writes and supports paused rollback', async () => {
  const store = new PostgresConfigStore(pool); await store.initialize(agents);
  const admin = new AgentAdmin({ store }); const actor = { userId: 'operator', permissions: ['agents.manage'] };
  const results = await Promise.allSettled([1, 2].map(() => admin.update(actor,
    { id: 'scout', expectedRevision: 0, patch: { maxCalls: 2 } })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const secondStore = new PostgresConfigStore(pool);
  assert.equal((await secondStore.read()).revision, 1);
  await admin.rollback(actor, { id: 'scout', version: 1, expectedRevision: 1 });
  assert.equal((await store.read()).agents.find(a => a.id === 'scout').enabled, false);
  assert.equal((await store.history()).length, 2);
});
test('complete Stage 1 assembly reserves all scopes and records attributable usage', async () => {
  const { createBudgetPolicy } = await import('../src/budget-policy.mjs');
  const policy = createBudgetPolicy({ ledger, models: [fixtureModel] });
  const actor = { userId: 'assembly-user', tenantId: 'assembly-tenant', permissions: ['agents.execute.scout'] };
  const input = { agent: fixtureAgent, actor, model: fixtureModel.id, query: 'Fixture news', evidence: [] };
  const plan = await policy.plan(input);
  for (const scope of plan.scopes) {
    await pool.query(`INSERT INTO agent_os.budget_accounts
      (scope_key,period_start,period_end,token_limit,cost_limit_microusd)
      VALUES ($1,$2,'2100-01-01',1000000,1000000)`, [scope.key, scope.periodStart]);
  }
  const runtime = createFoundation({ registry: [{ ...fixtureAgent, tools: [] }], models: [fixtureModel],
    configStore: new MemoryConfigStore([{ ...fixtureAgent, tools: [] }]),
    secrets: async () => fixtureBinding, ledger, tools: [], enabled: true,
    audit: new PostgresRunAudit(pool),
    organizationLimits: { 'fixture-org': { rpm: 100, tpm: 1000000, concurrency: 1 } },
    fallback: async () => ({ text: 'Fixture fallback' }),
    fetchImpl: async url => Response.json(url.endsWith('/models') ? { data: [{ id: fixtureModel.id }] } : completion()) });
  const result = await runtime.run({ agentId: 'scout', actor, model: fixtureModel.id, query: 'Fixture news' });
  assert.equal(result.mode, 'model');
  const row = (await pool.query('SELECT state,actual_tokens,attribution FROM agent_os.budget_reservations WHERE id=$1', [result.runId])).rows[0];
  assert.equal(row.actual_tokens, '40'); assert.equal(row.attribution.priceVersion, fixtureModel.pricing.version);
  assert.equal(row.attribution.tenantId, actor.tenantId);
  assert.equal((await pool.query('SELECT * FROM agent_os.budget_reservation_scopes WHERE reservation_id=$1', [result.runId])).rowCount, 8);
  const audit = (await pool.query('SELECT event_type,outcome FROM agent_os.run_audit WHERE run_id=$1 ORDER BY sequence', [result.runId])).rows;
  assert.deepEqual(audit.map(r => r.outcome), ['started', 'model']);
});
