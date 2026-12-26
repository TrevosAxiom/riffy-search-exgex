import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresBudgetLedger } from '../src/budget-ledger.mjs';
import { PostgresConfigStore } from '../src/admin.mjs';

const url = new URL(process.env.AGENT_OS_TEST_DATABASE_URL);
if (url.hostname !== '127.0.0.1' || url.pathname !== '/agent_os_test') throw Error('Disposable database required');
const pool = new pg.Pool({ connectionString: url.href, connectionTimeoutMillis: 5000 });
try {
  const ledger = new PostgresBudgetLedger(pool);
  const duplicate = await ledger.reserve({ id: 'restart-id',
    scopes: [{ key: 'restart', periodStart: '2020-01-01T00:00:00Z' }], tokens: 60, costMicrousd: 10 });
  assert.equal(duplicate.dispatchAllowed, false);
  assert.equal(duplicate.state, 'settled');
  assert.equal((await pool.query("SELECT tokens_committed FROM agent_os.budget_accounts WHERE scope_key='restart'")).rows[0].tokens_committed, '40');
  const configurations = new PostgresConfigStore(pool);
  assert.equal((await configurations.read()).revision, 2);
  assert.equal((await configurations.history()).length, 2);
  assert(Number((await pool.query('SELECT count(*) FROM agent_os.run_audit')).rows[0].count) >= 2);
  console.log('PASS: usage, dispatch deduplication, configuration history and audit survived PostgreSQL restart');
} finally { await pool.end(); }
