import test from 'node:test';
import assert from 'node:assert/strict';
import { secretFindings } from '../src/secret-scan.mjs';

test('scanner detects provider credentials without returning their values', () => {
  const key = 'gsk_' + 'A'.repeat(40);
  const findings = secretFindings('infra/agent-os/src/example.mjs', Buffer.from(key));
  assert(findings.includes('groq-key')); assert(!JSON.stringify(findings).includes(key));
});
test('scanner rejects private artifacts but permits reviewed schema source', () => {
  assert(secretFindings('infra/agent-os/operator.local.json', Buffer.from('{}')).length);
  assert(secretFindings('infra/agent-os/key.account.json', Buffer.from('{}')).length);
  assert(secretFindings('infra/agent-os/dump.sql', Buffer.from('SELECT 1')).length);
  assert.deepEqual(secretFindings('infra/agent-os/migrations/001-budget-ledger.sql', Buffer.from('CREATE TABLE example(id int);')), []);
});
