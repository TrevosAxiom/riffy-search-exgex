import test from 'node:test';
import assert from 'node:assert/strict';
import { agents } from '../src/agents.mjs';
import { AgentAdmin, MemoryConfigStore } from '../src/admin.mjs';
const actor = { userId: 'admin-1', permissions: ['agents.manage'] };
function setup() { const store = new MemoryConfigStore(agents); return { store, admin: new AgentAdmin({ store }) }; }
test('administration requires explicit management permission', async () => {
  const { admin } = setup(); await assert.rejects(admin.list({ userId: 'u1', permissions: [] }), /Forbidden/);
});
test('configuration changes are immutable versions with an audit record', async () => {
  const { admin, store } = setup();
  await admin.update(actor, { id: 'scout', expectedRevision: 0, patch: { models: ['fixture-model'] } });
  const current = await admin.list(actor); assert.equal(current.revision, 1);
  assert.equal(current.agents.find(a => a.id === 'scout').version, 2);
  assert.equal(store.history()[0].audit.actorId, actor.userId);
});
test('activation requires configured models and identity changes are forbidden', async () => {
  const { admin } = setup();
  await assert.rejects(admin.update(actor, { id: 'scout', expectedRevision: 0, patch: { enabled: true } }));
  await assert.rejects(admin.update(actor, { id: 'scout', expectedRevision: 0, patch: { secretRef: 'other/key' } }));
});
test('stale concurrent edits cannot overwrite configuration', async () => {
  const { admin } = setup();
  const results = await Promise.allSettled([1, 2].map(() => admin.update(actor,
    { id: 'scout', expectedRevision: 0, patch: { maxCalls: 2 } })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
});
test('rollback creates a new paused version, never reactivates historical work', async () => {
  const { admin } = setup();
  await admin.update(actor, { id: 'scout', expectedRevision: 0, patch: { models: ['fixture-model'], enabled: true } });
  await admin.update(actor, { id: 'scout', expectedRevision: 1, patch: { enabled: false } });
  await admin.rollback(actor, { id: 'scout', version: 2, expectedRevision: 2 });
  const a = (await admin.list(actor)).agents.find(a => a.id === 'scout');
  assert.equal(a.enabled, false); assert.equal(a.version, 4);
});
test('registration requires provisioning permission and distinct account references', async () => {
  const { admin } = setup();
  const configuration = { ...agents[0], id: 'new-template', accountRef: 'groq-account-new-template', secretRef: 'groq/new-template/primary' };
  await assert.rejects(admin.register(actor, { configuration, expectedRevision: 0 }), /operators/);
  const operator = { ...actor, permissions: [...actor.permissions, 'agents.provision'] };
  await admin.register(operator, { configuration, expectedRevision: 0 });
  assert.equal((await admin.list(actor)).agents.length, 11);
  await assert.rejects(admin.register(operator, { configuration: { ...configuration, id: 'another' }, expectedRevision: 1 }), /distinct/);
});
