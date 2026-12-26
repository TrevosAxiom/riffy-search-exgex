import test from 'node:test';
import assert from 'node:assert/strict';
import { createFoundation } from '../src/foundation.mjs';
import { MemoryConfigStore, AgentAdmin } from '../src/admin.mjs';
import { readTool } from '../src/tools.mjs';
import { agent, model, binding, completion } from './fixtures.mjs';
import { Unavailable } from '../src/errors.mjs';

function setup(options = {}) {
  const calls = []; const reservations = [];
  const registry = [{ ...agent, tools: [] }];
  const configStore = new MemoryConfigStore(registry);
  const runtime = createFoundation({ registry, configStore, models: [model], tools: [], enabled: true,
    audit: { append: async () => {} },
    secrets: async () => binding, organizationLimits: { 'fixture-org': { rpm: 100, tpm: 1000000, concurrency: 1 } },
    ledger: { reserve: async p => { reservations.push(p); return { dispatchAllowed: true }; },
      settle: async () => {}, markUnknown: async () => {} },
    fallback: async () => ({ text: 'Fallback' }),
    fetchImpl: async url => { calls.push(url); return Response.json(url.endsWith('/models')
      ? { data: [{ id: model.id }] } : completion()); }, ...options });
  return { runtime, configStore, calls, reservations,
    request: { agentId: agent.id, actor: { userId: 'u1', tenantId: 't1', permissions: ['agents.execute.scout'] },
      query: 'Fixture', model: model.id } };
}
test('assembly requires a durable ledger and explicit model policies', () => {
  assert.throws(() => setup({ ledger: null }), /Durable/);
  assert.throws(() => setup({ models: [] }), /policy/);
  assert.throws(() => setup({ audit: null }), /guard and audit/);
});
test('global inference switch falls back without network or paid reservations', async () => {
  const h = setup({ enabled: false }); assert.equal((await h.runtime.run(h.request)).mode, 'retrieval');
  assert.equal(h.calls.length, 0); assert.equal(h.reservations.length, 0);
});
test('admin pause blocks new requests even in a previously assembled runtime', async () => {
  const h = setup(); await h.runtime.run(h.request);
  const admin = new AgentAdmin({ store: h.configStore });
  await admin.update({ userId: 'operator', permissions: ['agents.manage'] },
    { id: agent.id, expectedRevision: 0, patch: { enabled: false } });
  await assert.rejects(h.runtime.run(h.request), /revoked/);
  assert.equal(h.calls.length, 2);
});
test('schema-based tools reject extra parameters and validate output', () => {
  const tool = readTool({ id: 'news.search', permission: 'news.read',
    namespace: 'news', owner: 'rss', executionEndpoint: 'rss.news.search',
    inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string', maxLength: 100 } }, additionalProperties: false },
    outputSchema: { type: 'array', maxItems: 10, items: { type: 'string' } },
    authorize: async () => true, execute: async () => [] });
  assert(tool.validateInput({ query: 'Nigeria' })); assert(!tool.validateInput({ query: 'x', sql: 'x' }));
  assert(!tool.validateOutput({ records: [] }));
});
test('run audit records identity and outcome without prompts or provider credentials', async () => {
  const records = [];
  const h = setup({ audit: { append: async event => records.push(event) } });
  await h.runtime.run(h.request);
  assert.deepEqual(records.map(e => e.type), ['run.started', 'run.completed']);
  assert.equal(records[0].tenantId, 't1');
  assert(!JSON.stringify(records).includes('fixture-only-not-a-real-key'));
  assert(!Object.hasOwn(records[0], 'query'));
});
test('tool fallback is fixed by deployment code and only handles availability failures', async () => {
  let alternate = 0;
  const descriptor = { id: 'news.search', permission: 'news.read',
    namespace: 'news', owner: 'rss', executionEndpoint: 'rss.news.search',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    outputSchema: { type: 'array', items: { type: 'string' } }, authorize: async () => true,
    fallbackExecute: async () => { alternate++; return ['Cached source']; } };
  const available = readTool({ ...descriptor, execute: async () => { throw new Unavailable('offline'); } });
  assert.deepEqual(await available.execute({}, {}, new AbortController().signal), ['Cached source']);
  const forbidden = readTool({ ...descriptor, execute: async () => { throw Error('Forbidden'); } });
  await assert.rejects(forbidden.execute({}, {}, new AbortController().signal), /Forbidden/);
  assert.equal(alternate, 1);
});
