import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agents } from '../src/agents.mjs';
import { loadLocalSharedSecrets } from '../src/secrets.mjs';
import { provisionAgent, readLocalAttestation, checkLocalProvisioning, checkProvisioning } from '../src/provision.mjs';
import { createFoundation } from '../src/foundation.mjs';
import { MemoryConfigStore } from '../src/admin.mjs';
import { model, completion } from './fixtures.mjs';

async function fixture(fn) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'rifnote-local-shared-fixture-')));
  try {
    await provisionAgent({ directory, agentId: 'local-shared', accountId: 'one-fixture-account',
      organizationRef: 'fixture-org', key: 'fixture-local-shared-key-not-real', environment: 'local' });
    const resolver = await loadLocalSharedSecrets({ directory, registry: agents,
      environment: 'local', attestation: await readLocalAttestation(directory) });
    await fn({ directory, resolver });
  } finally { await rm(directory, { recursive: true, force: true }); }
}
function assembly(resolver, options = {}) {
  const registry = agents.map(a => ({ ...a, enabled: true, models: [model.id], tools: [] }));
  const requests = []; const reservations = [];
  const args = { environment: 'local', enabled: true, registry,
    models: registry.map(a => ({ ...model, accountRef: a.accountRef })), secrets: resolver,
    tools: [], configStore: new MemoryConfigStore(registry), audit: { append: async () => {} },
    ledger: { reserve: async r => { reservations.push(r); return { dispatchAllowed: true }; },
      settle: async () => {}, markUnknown: async () => {} },
    organizationLimits: { 'fixture-org': { rpm: 100, tpm: 1000000, concurrency: 1 } },
    fallback: async () => ({ text: 'Fixture fallback' }),
    fetchImpl: async (url, request) => { requests.push({ url, request });
      return Response.json(url.endsWith('/models') ? { data: [{ id: model.id }] } : completion()); }, ...options };
  return { runtime: createFoundation(args), requests, reservations };
}
const request = id => ({ agentId: id, actor: { userId: 'u1', tenantId: 't1', permissions: [`agents.execute.${id}`] }, query: 'Fixture', model: model.id });

test('one local key serves all ten agent routes without pretending to have ten physical accounts', async () => fixture(async ({ resolver, directory }) => {
  const bindings = await Promise.all(agents.map(a => resolver(a.secretRef)));
  assert.equal(new Set(bindings.map(b => b.key)).size, 1);
  assert.equal(new Set(bindings.map(b => b.accountRef)).size, 10);
  assert(bindings.every(b => b.credentialMode === 'local-shared'));
  assert.deepEqual(await checkLocalProvisioning(directory), { ready: true, mode: 'local-shared', configuredKeys: 1, agents: 10, productionReady: false });
  assert.equal((await checkProvisioning(directory)).ready, false);
}));
test('all ten agents use one shared catalogue and organization budget while retaining separate agent attribution', async () => fixture(async ({ resolver }) => {
  const h = assembly(resolver);
  for (const a of agents) assert.equal((await h.runtime.run(request(a.id))).mode, 'model');
  assert.equal(h.requests.filter(r => r.url.endsWith('/models')).length, 1);
  assert.equal(h.requests.filter(r => r.url.endsWith('/chat/completions')).length, 10);
  assert.equal(new Set(h.requests.map(r => r.request.headers.Authorization)).size, 1);
  assert.equal(new Set(h.reservations.map(r => r.attribution.agentId)).size, 10);
  assert(h.reservations.every(r => r.scopes.filter(s => s.key.includes('organization')).every(s => s.key.includes('fixture-org'))));
}));
test('production assembly rejects the shared resolver by default', async () => fixture(async ({ resolver }) => {
  assert.throws(() => assembly(resolver, { environment: 'production' }), /local-only/);
}));
test('wrapping a shared resolver cannot bypass the production gateway guard', async () => fixture(async ({ resolver }) => {
  const h = assembly(ref => resolver(ref), { environment: 'production' });
  await assert.rejects(h.runtime.run(request('scout')), /local-only/);
  assert.equal(h.requests.length, 0);
}));
test('NODE_ENV=production blocks local shared credentials even with an explicit local environment', async () => fixture(async ({ resolver }) => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(() => assembly(resolver), /local-only/);
    await assert.rejects(resolver(agents[0].secretRef), /local-only/);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
}));
test('local shared provisioning requires explicit local mode', async () => {
  await assert.rejects(provisionAgent({ directory: '/private/tmp/not-written', agentId: 'local-shared',
    accountId: 'fixture', organizationRef: 'fixture', key: 'fixture-local-key-never-real' }), /local-only/);
});
