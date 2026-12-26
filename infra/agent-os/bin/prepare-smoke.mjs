import { parseArgs } from 'node:util';
import { readFile, writeFile, lstat } from 'node:fs/promises';
import pg from 'pg';
import { agents } from '../src/agents.mjs';
import { PostgresConfigStore } from '../src/admin.mjs';
import { createBudgetPolicy } from '../src/budget-policy.mjs';
import { readLocalAttestation } from '../src/provision.mjs';
import { validateModel } from '../src/contracts.mjs';

// Preparation only: no inference, credentials read, production DB or automatic resets.
const { values } = parseArgs({ options: { database: { type: 'string' }, config: { type: 'string' },
  'secret-directory': { type: 'string' }, model: { type: 'string' }, context: { type: 'string' },
  'model-output': { type: 'string' }, 'input-price': { type: 'string' }, 'output-price': { type: 'string' } } });
const database = new URL(values.database);
if (database.hostname !== '127.0.0.1' || database.pathname !== '/agent_os_test') throw Error('Disposable localhost database required');
if (!values.config?.startsWith('/private/tmp/')) throw Error('Temporary private config required');
try { await lstat(values.config); throw Error('Config already exists'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
const attestation = await readLocalAttestation(values['secret-directory']);
const now = new Date();
const model = { id: values.model, provider: 'groq', accountRef: agents[1].accountRef,
  organizationRef: attestation.organizationRef, contextTokens: Number(values.context),
  maxOutputTokens: Number(values['model-output']), capabilities: ['chat'], hostedTools: false,
  verifiedAt: now.toISOString(), validUntil: new Date(now.valueOf() + 3600000).toISOString(),
  documentation: 'https://console.groq.com/docs/models',
  pricing: { version: `smoke-${now.toISOString().slice(0, 10)}`, inputMicrousdPerMillion: Number(values['input-price']),
    outputMicrousdPerMillion: Number(values['output-price']) } };
validateModel(model);
const registry = agents.map(a => a.id === 'scout' ? { ...a, enabled: true, tools: [], models: [model.id],
  maxCalls: 1, maxSteps: 1, maxOutputTokens: 64 } : structuredClone(a));
const actor = { userId: 'controlled-smoke-test', tenantId: 'controlled-smoke-test' };
const plan = await createBudgetPolicy({ models: [model] }).plan({ agent: registry[1], actor, model: model.id,
  query: 'Reply with the single word Ready. This is an approved connectivity test, not a news question.', evidence: [] });
if (plan.costMicrousd > 50000) throw Error('Conservative reservation exceeds five-cent cap');
const config = { credentialMode: 'local-shared', registry, models: [model],
  organizationLimits: { [attestation.organizationRef]: { rpm: 2, tpm: 2000, concurrency: 1 } } };
const pool = new pg.Pool({ connectionString: database.href, max: 2, connectionTimeoutMillis: 5000 });
try {
  if ((await pool.query("SELECT schema_name FROM information_schema.schemata WHERE schema_name='agent_os'")).rowCount) {
    throw Error('Test database is not empty');
  }
  for (const name of ['001-budget-ledger.sql', '002-configuration.sql', '003-run-audit.sql']) {
    await pool.query(await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  }
  await new PostgresConfigStore(pool).initialize(registry);
  for (const scope of plan.scopes) {
    const end = new Date(scope.periodStart);
    if (scope.key.startsWith('day:')) end.setUTCDate(end.getUTCDate() + 1);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    await pool.query(`INSERT INTO agent_os.budget_accounts
      (scope_key,period_start,period_end,token_limit,cost_limit_microusd) VALUES ($1,$2,$3,$4,$5)`,
    [scope.key, scope.periodStart, end.toISOString(), plan.tokens, 50000]);
  }
  await writeFile(values.config, JSON.stringify(config), { mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify({ prepared: true, model: model.id, inferenceCalls: 0, maxAttempts: 1,
    maxOutputTokens: 64, reservedTokens: plan.tokens, reservedCostMicrousd: plan.costMicrousd,
    scopeCostLimitMicrousd: 50000, tools: 0, database: 'disposable-local-only' }));
} finally { await pool.end(); }
