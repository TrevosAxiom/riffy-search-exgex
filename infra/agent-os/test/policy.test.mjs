import test from 'node:test';
import assert from 'node:assert/strict';
import { agent, model } from './fixtures.mjs';
import { createBudgetPolicy, costForUsage, utcPeriods } from '../src/budget-policy.mjs';
import { validateModel, validateAgent } from '../src/contracts.mjs';
const actor = { userId: 'u1', tenantId: 't1' };
const args = { agent, actor, model: model.id, query: 'Nigeria', evidence: [] };
test('policy builds all daily/monthly scopes and reserves full context without a verified tokenizer', async () => {
  const policy = createBudgetPolicy({ models: [model], now: () => Date.parse('2026-12-25T23:00:00Z') });
  const short = await policy.plan(args);
  const long = await policy.plan({ ...args, evidence: [{ text: 'x'.repeat(1000) }] });
  assert.equal(short.scopes.length, 8); assert.equal(long.tokens, model.contextTokens + agent.maxOutputTokens);
  assert.equal(short.tokens, long.tokens);
  assert(short.scopes.some(s => s.key.includes('organization')));
  assert(short.scopes.some(s => s.periodStart === '2026-12-01T00:00:00.000Z'));
});
test('integer costs round up without floating point or assumed free cached tokens', () => {
  assert.equal(costForUsage(1, 1, model.pricing), 2);
  assert.throws(() => costForUsage(-1, 2, model.pricing));
  assert.throws(() => costForUsage(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER,
    { inputMicrousdPerMillion: 1000000000000, outputMicrousdPerMillion: 1000000000000 }));
});
test('context overflow and unauthorized model fail before reservation', async () => {
  const policy = createBudgetPolicy({ models: [model] });
  await assert.rejects(policy.plan({ ...args, evidence: ['x'.repeat(40000)] }), /Context/);
  await assert.rejects(policy.plan({ ...args, model: 'other-model' }), /Unapproved/);
});
test('usage maps provider totals and rejects malformed or inconsistent usage', async () => {
  const policy = createBudgetPolicy({ models: [model] });
  const context = { model: model.id, accountRef: agent.accountRef };
  assert.equal(await policy.usage({}, context), null);
  assert.equal((await policy.usage({ usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 } }, context)).tokens, 30);
  await assert.rejects(policy.usage({ usage: { promptTokens: 10, completionTokens: 20, totalTokens: 40 } }, context));
  await assert.rejects(policy.usage({ usage: { promptTokens: -1, completionTokens: 20 } }, context));
});
test('UTC daily/monthly periods roll over correctly', () => {
  const periods = utcPeriods('2027-01-01T00:00:00Z');
  assert.equal(periods.day, periods.month);
  assert.equal(periods.month, '2027-01-01T00:00:00.000Z');
});
test('model capabilities and validity are explicit rather than inferred', () => {
  validateModel(model);
  assert.throws(() => validateModel({ ...model, validUntil: '2020-01-01' }));
  assert.throws(() => validateModel({ ...model, capabilities: ['arbitrary-tools'] }));
  assert.throws(() => validateAgent({ ...agent, maxCalls: 999 }));
});
