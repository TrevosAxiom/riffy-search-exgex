import test from 'node:test';
import assert from 'node:assert/strict';
import { reservationRequest, PostgresBudgetLedger } from '../src/budget-ledger.mjs';

const request = { id: 'run-1', scopes: [{ key: 'tenant:t1:daily', periodStart: '2026-12-25T00:00:00Z' }], tokens: 1000, costMicrousd: 20 };
function mock(responses) {
  const calls = []; let released = false;
  const client = { query: async (sql, values) => {
    calls.push({ sql, values });
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return {};
    const next = responses.shift();
    if (next instanceof Error) throw next;
    assert(next, `Unexpected query: ${sql}`); return next;
  }, release: () => { released = true; } };
  return { ledger: new PostgresBudgetLedger({ connect: async () => client, query: client.query }), calls, released: () => released };
}

test('scope ordering and timestamp normalization produce a stable request hash', () => {
  const scopes = [...request.scopes, { key: 'agent:scout', periodStart: '2026-12-25T01:00:00+01:00' }];
  assert.equal(reservationRequest({ ...request, scopes }).hash,
    reservationRequest({ ...request, scopes: scopes.reverse() }).hash);
});
test('invalid amounts and duplicate normalized scopes are rejected', () => {
  for (const tokens of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => reservationRequest({ ...request, tokens }));
  }
  assert.throws(() => reservationRequest({ ...request, scopes: [...request.scopes, ...request.scopes] }));
});
test('reservation commits only after all scope updates and links', async () => {
  const h = mock([{ rowCount: 1 }, { rowCount: 1 }, {}]);
  assert.equal((await h.ledger.reserve(request)).dispatchAllowed, true);
  assert.equal(h.calls.at(-1).sql, 'COMMIT'); assert(h.released());
});
test('exhausted or missing budget rolls back the reservation', async () => {
  const h = mock([{ rowCount: 1 }, { rowCount: 0 }]);
  await assert.rejects(h.ledger.reserve(request), /exhausted/);
  assert.equal(h.calls.at(-1).sql, 'ROLLBACK'); assert(h.released());
});
test('duplicate reservation never authorizes another dispatch', async () => {
  const h = mock([{ rowCount: 0 }, { rows: [{ request_hash: reservationRequest(request).hash, state: 'unknown' }] }]);
  assert.equal((await h.ledger.reserve(request)).dispatchAllowed, false);
});
test('same ID with changed parameters is rejected', async () => {
  const h = mock([{ rowCount: 0 }, { rows: [{ request_hash: 'different' }] }]);
  await assert.rejects(h.ledger.reserve(request), /conflict/);
});
test('settlement adjusts committed usage and is transactionally recorded', async () => {
  const h = mock([{ rows: [{ state: 'unknown', reserved_tokens: '1000', reserved_cost_microusd: '20' }] }, {}, {}, {}]);
  assert.deepEqual(await h.ledger.settle('run-1', { tokens: 1200, costMicrousd: 25 }), { settled: true, duplicate: false });
  assert.equal(h.calls.at(-1).sql, 'COMMIT');
});
test('settlement retries are idempotent and conflicting usage fails', async () => {
  const row = { rows: [{ state: 'settled', actual_tokens: '900', actual_cost_microusd: '18' }] };
  assert.equal((await mock([row]).ledger.settle('run-1', { tokens: 900, costMicrousd: 18 })).duplicate, true);
  await assert.rejects(mock([row]).ledger.settle('run-1', { tokens: 901, costMicrousd: 18 }), /conflict/);
});
test('unknown usage retains the existing reservation', async () => {
  const h = mock([{}]); await h.ledger.markUnknown('run-1');
  assert.match(h.calls[0].sql, /state='unknown'/);
  assert.doesNotMatch(h.calls[0].sql, /tokens_committed/);
});
test('deadlocked transactions retry from a fresh transaction', async () => {
  const error = Object.assign(Error('deadlock'), { code: '40P01' });
  const h = mock([error, { rowCount: 1 }, { rowCount: 1 }, {}]);
  assert.equal((await h.ledger.reserve(request)).dispatchAllowed, true);
  assert.equal(h.calls.filter(c => c.sql === 'BEGIN').length, 2);
});
