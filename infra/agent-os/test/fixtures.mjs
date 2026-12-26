import { agents } from '../src/agents.mjs';
export const agent = { ...agents.find(a => a.id === 'scout'), enabled: true, models: ['fixture-model'] };
export const model = { id: 'fixture-model', provider: 'groq', accountRef: agent.accountRef,
  hostedTools: false,
  organizationRef: 'fixture-org', contextTokens: 32768, maxOutputTokens: 4096,
  capabilities: ['chat'], verifiedAt: '2020-01-01T00:00:00Z', validUntil: '2100-01-01T00:00:00Z',
  documentation: 'https://console.groq.com/docs/models',
  pricing: { version: 'fixture-price-v1', inputMicrousdPerMillion: 100000, outputMicrousdPerMillion: 200000 } };
export const binding = { key: 'fixture-only-not-a-real-key', accountRef: agent.accountRef, organizationRef: model.organizationRef };
export function completion(text = 'A fixture answer.') {
  return { choices: [{ finish_reason: 'stop', message: { content: text } }],
    usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 } };
}
