import test from 'node:test';
import assert from 'node:assert/strict';
import { GroqGateway, QuotaGate, retryDelay } from '../src/groq.mjs';
import { Unavailable } from '../src/errors.mjs';
import { agent, model, binding, completion } from './fixtures.mjs';
function setup(options = {}) {
  const calls = [];
  const gateway = new GroqGateway({ enabled: true, registry: [agent], models: [model],
    secrets: async () => binding,
    quota: new QuotaGate({ limits: { 'fixture-org': { rpm: 100, tpm: 1000000, concurrency: 2 } } }),
    fetchImpl: async (url, init) => { calls.push({ url, init });
      return Response.json(url.endsWith('/models') ? { data: [{ id: model.id }] } : completion()); }, ...options });
  const request = { ...binding, model: model.id, query: 'Nigeria', evidence: [],
    instructions: agent.instructions, maxOutputTokens: agent.maxOutputTokens };
  return { gateway, calls, request };
}
test('gateway disabled by default makes no network request', async () => {
  const h = setup({ enabled: false });
  await assert.rejects(h.gateway.catalogue(model.id, agent.accountRef), Unavailable);
  assert.equal(h.calls.length, 0);
});
test('catalogue discovery is account-scoped and cached', async () => {
  const h = setup();
  const results = await Promise.all(Array.from({ length: 5 }, () => h.gateway.catalogue(model.id, agent.accountRef)));
  assert(results.every(p => p.available)); assert.equal(h.calls.length, 1);
  await h.gateway.catalogue(model.id, agent.accountRef); assert.equal(h.calls.length, 1);
});
test('transport uses fixed URL, redirect rejection and bounded completion tokens', async () => {
  const h = setup(); await h.gateway.catalogue(model.id, agent.accountRef);
  const result = await h.gateway.complete(h.request);
  assert.equal(result.usage.totalTokens, 40);
  assert.equal(h.calls[1].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(h.calls[1].init.redirect, 'error');
  const body = JSON.parse(h.calls[1].init.body);
  assert.equal(body.max_completion_tokens, 700); assert.equal(body.stream, false);
  assert.equal(body.tools, undefined); assert.equal(body.messages[0].role, 'system');
});
test('key/model/account substitution is rejected', async () => {
  const h = setup(); await h.gateway.catalogue(model.id, agent.accountRef);
  await assert.rejects(h.gateway.complete({ ...h.request, key: 'other-agent-key' }), /route/);
  await assert.rejects(h.gateway.catalogue('unapproved-model', agent.accountRef), /Unapproved/);
  assert.equal(h.calls.length, 1);
});
test('catalogue absence and expired documentation do not enable a model', async () => {
  const h = setup({ fetchImpl: async () => Response.json({ data: [] }) });
  assert.equal((await h.gateway.catalogue(model.id, agent.accountRef)).available, false);
  await assert.rejects(h.gateway.complete(h.request), Unavailable);
  await assert.rejects(setup({ models: [{ ...model, validUntil: '2020-01-01' }] }).gateway.catalogue(model.id, agent.accountRef));
});
test('unverified structured output capability is rejected', async () => {
  const h = setup({ outputSchema: { type: 'object', properties: {}, additionalProperties: false } });
  await assert.rejects(h.gateway.catalogue(model.id, agent.accountRef), /unsupported/);
});
test('structured outputs receive local schema validation', async () => {
  const h = setup({ models: [{ ...model, capabilities: ['chat', 'json_schema'] }],
    outputSchema: { type: 'object', required: ['answer'], properties: { answer: { type: 'string' } }, additionalProperties: false },
    fetchImpl: async url => Response.json(url.endsWith('/models') ? { data: [{ id: model.id }] } : completion('{"extra":true}')) });
  await h.gateway.catalogue(model.id, agent.accountRef);
  await assert.rejects(h.gateway.complete(h.request), /structured output/);
});
test('oversized responses are rejected before JSON parsing', async () => {
  const h = setup({ fetchImpl: async () => new Response('x', { headers: { 'content-length': '300000' } }) });
  await assert.rejects(h.gateway.catalogue(model.id, agent.accountRef), /too large/);
});
test('rate limit respects retry-after without exposing response body', async () => {
  let count = 0;
  const h = setup({ fetchImpl: async () => ++count === 1 ? Response.json({ data: [{ id: model.id }] })
    : new Response('secret provider details', { status: 429, headers: { 'retry-after': '3' } }) });
  await h.gateway.catalogue(model.id, agent.accountRef);
  await assert.rejects(h.gateway.complete(h.request), e => e.retryAfterMs === 3000 && !e.message.includes('secret'));
  await assert.rejects(h.gateway.complete(h.request), Unavailable); assert.equal(count, 2);
});
test('repeated provider failure opens a circuit', async () => {
  let count = 0;
  const h = setup({ fetchImpl: async () => ++count === 1 ? Response.json({ data: [{ id: model.id }] })
    : new Response('', { status: 503 }) });
  await h.gateway.catalogue(model.id, agent.accountRef);
  for (let i = 0; i < 3; i++) await assert.rejects(h.gateway.complete(h.request), Unavailable);
  assert.equal(count, 3);
});
test('organization quota combines agents sharing the same organization', () => {
  const quota = new QuotaGate({ limits: { org: { rpm: 2, tpm: 100, concurrency: 1 } } });
  const release = quota.take('org', 60);
  assert.throws(() => quota.take('org', 1), Unavailable); release();
  assert.throws(() => quota.take('org', 50), Unavailable);
  const second = quota.take('org', 20); second(); assert.throws(() => quota.take('org', 1), Unavailable);
});
test('retry-after parses seconds and HTTP dates with bounded waits', () => {
  assert.equal(retryDelay('2', 0), 2000);
  assert.equal(retryDelay('Thu, 01 Jan 1970 00:00:03 GMT', 0), 3000);
  assert.equal(retryDelay(null, 0), 1000);
});
test('truncated outputs preserve validated usage without exposing response content', async () => {
  const response = completion('not reproduced'); response.choices[0].finish_reason = 'length';
  const h = setup({ fetchImpl: async url => Response.json(url.endsWith('/models') ? { data: [{ id: model.id }] } : response) });
  await h.gateway.catalogue(model.id, agent.accountRef);
  await assert.rejects(h.gateway.complete(h.request), e => e.category === 'incomplete-output'
    && e.finishReason === 'length' && e.usage.totalTokens === 40 && !JSON.stringify(e).includes('not reproduced'));
});
test('documented reasoning settings are explicit model policy', async () => {
  const h = setup({ models: [{ ...model, capabilities: ['chat','reasoning'], reasoningEffort: 'low' }] });
  await h.gateway.catalogue(model.id, agent.accountRef); await h.gateway.complete(h.request);
  assert.equal(JSON.parse(h.calls[1].init.body).reasoning_effort, 'low');
});
