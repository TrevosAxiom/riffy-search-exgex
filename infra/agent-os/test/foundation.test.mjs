import test from 'node:test';
import assert from 'node:assert/strict';
import { agents, validateRegistry } from '../src/agents.mjs';
import { Runtime, LocalLedger, Unavailable } from '../src/runtime.mjs';

function harness(overrides = {}) {
  const registry = [{ ...agents.find(a => a.id === 'scout'), enabled: true }];
  const calls = [];
  const tool = { id: 'news.search', risk: 'read', permission: 'news.read',
    validateInput: i => typeof i?.query === 'string',
    validateOutput: o => Array.isArray(o),
    authorize: (actor, i) => !i.tenantId || i.tenantId === actor.tenantId,
    execute: async () => [{ title: 'Source headline' }],
  };
  const runtime = new Runtime({ registry, tools: [tool, { ...tool, id: 'sources.read' }],
    provider: async request => { calls.push(request); return { text: 'Mock answer' }; },
    secrets: async ref => ({ accountRef: 'groq-account-scout', key: 'mock-only' }),
    catalogue: async () => ({ available: true, provider: 'groq', maxOutputTokens: 700 }),
    fallback: async () => ({ text: 'Source-only fallback' }), ledger: new LocalLedger(), ...overrides });
  return { runtime, calls, request: { agentId: 'scout',
    actor: { userId: 'u1', tenantId: 't1', permissions: ['agents.execute.scout', 'news.read'] },
    query: 'Nigeria', model: 'mock-model', toolCalls: [{ id: 'news.search', input: { query: 'Nigeria' } }] } };
}

test('all ten agents have distinct account and key references, disabled by default', () => {
  assert.equal(agents.length, 10); assert(validateRegistry(agents));
  assert(agents.every(a => !a.enabled));
  assert.notDeepEqual(agents[0].tools, agents[1].tools);
});
test('shared accounts and unknown configuration fields are rejected', () => {
  assert.throws(() => validateRegistry([agents[0], { ...agents[1], accountRef: agents[0].accountRef }]));
  assert.throws(() => validateRegistry([{ ...agents[0], apiKey: 'not-allowed' }]));
});
test('scout dispatches through its own credential, without returning it', async () => {
  const h = harness(); const result = await h.runtime.run(h.request);
  assert.equal(result.mode, 'model'); assert.equal(h.calls[0].accountRef, 'groq-account-scout');
  assert(!JSON.stringify(result).includes('mock-only'));
});
test('wrong account binding falls back and never borrows another agent key', async () => {
  const h = harness({ secrets: async () => ({ accountRef: 'groq-account-editor', key: 'mock-only' }) });
  assert.equal((await h.runtime.run(h.request)).mode, 'retrieval'); assert.equal(h.calls.length, 0);
});
test('provider outage uses retrieval fallback', async () => {
  const h = harness({ provider: async () => { throw new Unavailable('offline'); } });
  assert.equal((await h.runtime.run(h.request)).text, 'Source-only fallback');
});
test('unavailable model does not call provider', async () => {
  const h = harness({ catalogue: async () => ({ available: false }) });
  assert.equal((await h.runtime.run(h.request)).mode, 'retrieval'); assert.equal(h.calls.length, 0);
});
test('unauthorized agent and tool access fail closed', async () => {
  const h = harness();
  await assert.rejects(h.runtime.run({ ...h.request, actor: { ...h.request.actor, permissions: [] } }), /Forbidden/);
  await assert.rejects(h.runtime.run({ ...h.request, toolCalls: [{ id: 'cms.publish', input: {} }] }), /Tool forbidden/);
  assert.equal(h.calls.length, 0);
});
test('cross-tenant resources and invalid tool inputs fail closed', async () => {
  const h = harness();
  await assert.rejects(h.runtime.run({ ...h.request, toolCalls: [{ id: 'news.search', input: { query: 'x', tenantId: 't2' } }] }), /Resource forbidden/);
  await assert.rejects(h.runtime.run({ ...h.request, toolCalls: [{ id: 'news.search', input: {} }] }), /Invalid tool input/);
});
test('concurrent calls cannot exceed the local reservation cap', async () => {
  const h = harness(); const results = await Promise.allSettled([h.runtime.run(h.request), h.runtime.run(h.request)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(h.calls.length, 1);
});
test('disabled templates cannot execute', async () => {
  const h = harness({ registry: [agents.find(a => a.id === 'scout')] });
  await assert.rejects(h.runtime.run(h.request), /disabled/);
});
test('unregistered toolkits are rejected at construction', () => {
  assert.throws(() => harness({ tools: [] }), /Unregistered tool/);
});
test('cancelled runs do not dispatch inference', async () => {
  const h = harness(); const controller = new AbortController(); controller.abort();
  await assert.rejects(h.runtime.run({ ...h.request, signal: controller.signal }));
  assert.equal(h.calls.length, 0);
});

function budgetHarness(options = {}) {
  const events = [];
  const budget = {
    plan: async input => {
      events.push(['plan', input]);
      return { scopes: [{ key: 'trusted-scope', periodStart: '2026-12-25T00:00:00Z' }], tokens: 1000, costMicrousd: 20 };
    },
    usage: async result => result.usage ?? null,
    ledger: {
      reserve: async input => { events.push(['reserve', input]); return { id: input.id, dispatchAllowed: true }; },
      settle: async (id, usage) => events.push(['settle', id, usage]),
      markUnknown: async id => events.push(['unknown', id]),
    },
  };
  return { ...harness({ budget, ...options }), events, budget };
}

test('durable runtime reserves full evidence before dispatch and settles actual usage', async () => {
  const h = budgetHarness({ provider: async () => ({ text: 'Mock answer', usage: { tokens: 50, costMicrousd: 2 } }) });
  const result = await h.runtime.run(h.request);
  assert.equal(h.events[0][0], 'plan');
  assert.equal(h.events[0][1].evidence[0].tool, 'news.search');
  assert.equal(h.events[1][0], 'reserve'); assert.equal(h.events[1][1].id, result.runId);
  assert.deepEqual(h.events[2], ['settle', result.runId, { tokens: 50, costMicrousd: 2 }]);
});
test('outage after dispatch retains unknown usage', async () => {
  const h = budgetHarness({ provider: async () => { throw new Unavailable('timeout'); } });
  const result = await h.runtime.run(h.request);
  assert.equal(result.mode, 'retrieval');
  assert.equal(h.events.at(-1)[0], 'unknown');
});
test('credential failure before dispatch releases reservation without borrowing a key', async () => {
  const h = budgetHarness({ secrets: async () => null });
  assert.equal((await h.runtime.run(h.request)).mode, 'retrieval');
  assert.deepEqual(h.events.at(-1)[2], { tokens: 0, costMicrousd: 0 });
  assert.equal(h.calls.length, 0);
});
test('missing provider usage does not silently release budget', async () => {
  const h = budgetHarness(); await h.runtime.run(h.request);
  assert.equal(h.events.at(-1)[0], 'unknown');
});
test('budget denial prevents secret resolution and inference', async () => {
  let resolved = false;
  const h = budgetHarness({ secrets: async () => { resolved = true; } });
  h.budget.ledger.reserve = async () => { throw Error('Budget exhausted'); };
  await assert.rejects(h.runtime.run(h.request), /Budget exhausted/);
  assert.equal(resolved, false); assert.equal(h.calls.length, 0);
});
test('usage-store failure never returns an unaccounted model response', async () => {
  const h = budgetHarness({ provider: async () => ({ text: 'Mock', usage: { tokens: 2, costMicrousd: 1 } }) });
  h.budget.ledger.settle = async () => { throw Error('Database unavailable'); };
  await assert.rejects(h.runtime.run(h.request), /Inference failed/);
  assert.equal(h.events.at(-1)[0], 'unknown');
});
test('retry attempts stay bounded and use the same account', async () => {
  let calls = 0;
  const h = harness({ registry: [{ ...agents[1], enabled: true, maxCalls: 2 }],
    provider: async r => { calls++; assert.equal(r.accountRef, agents[1].accountRef);
      if (calls === 1) throw new Unavailable('temporary'); return { text: 'Recovered' }; } });
  assert.equal((await h.runtime.run(h.request)).text, 'Recovered'); assert.equal(calls, 2);
});
test('fallback model routes stay on the same account', async () => {
  const models = [];
  const h = harness({ registry: [{ ...agents[1], enabled: true, maxCalls: 2, models: ['primary', 'backup'] }],
    catalogue: async model => { models.push(model); return { provider: 'groq', available: model === 'backup', maxOutputTokens: 700 }; } });
  await h.runtime.run({ ...h.request, model: 'primary' });
  assert.deepEqual(models, ['primary', 'backup']); assert.equal(h.calls[0].accountRef, agents[1].accountRef);
});
test('catalogue outage falls back without consuming inference budget', async () => {
  const h = harness({ catalogue: async () => { throw new Unavailable('offline'); } });
  assert.equal((await h.runtime.run(h.request)).mode, 'retrieval'); assert.equal(h.calls.length, 0);
});
test('cancellation interrupts an in-flight provider and never returns its late result', async () => {
  let aborted = false;
  const h = harness({ provider: async ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); }, { once: true });
  }) });
  const controller = new AbortController(); const result = h.runtime.run({ ...h.request, signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(result); assert.equal(aborted, true);
});
test('evidence size is bounded before model dispatch', async () => {
  const h = harness({ registry: [{ ...agents[1], enabled: true, maxEvidenceBytes: 5 }] });
  await assert.rejects(h.runtime.run(h.request), /Evidence/); assert.equal(h.calls.length, 0);
});
test('authorization callbacks cannot mutate the initiating actor', async () => {
  const h = harness({ registry: [{ ...agents[1], enabled: true, tools: ['news.search'] }], tools: [{
    id: 'news.search', risk: 'read', permission: 'news.read', validateInput: () => true, validateOutput: () => true,
    authorize: async actor => { actor.tenantId = 'different-tenant'; return true; },
    execute: async (_, actor) => { assert.equal(actor.tenantId, 't1'); return []; },
  }] }); const original = structuredClone(h.request.actor);
  await h.runtime.run(h.request); assert.deepEqual(h.request.actor, original);
});
test('known usage on an incomplete response is settled rather than discarded', async () => {
  const diagnostics = [];
  const h = budgetHarness({ onDiagnostic: async e => diagnostics.push(e), provider: async () => {
    throw new Unavailable('Invalid output', { category: 'incomplete-output', finishReason: 'length', usage: { tokens: 64, costMicrousd: 9 } });
  } });
  assert.equal((await h.runtime.run(h.request)).mode, 'retrieval');
  assert.equal(h.events.at(-1)[0], 'settle');
  assert.deepEqual(h.events.at(-1)[2], { tokens: 64, costMicrousd: 9 });
  assert.equal(diagnostics[0].finishReason, 'length');
  assert(!JSON.stringify(diagnostics).includes('Invalid output'));
});
