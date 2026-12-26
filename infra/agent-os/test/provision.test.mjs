import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, realpath, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { hiddenInput, provisionAgent, provisionLocalKey, readLocalAttestation, checkProvisioning } from '../src/provision.mjs';
import { loadLocalSharedSecrets, loadAgentSecrets, localIdentity } from '../src/secrets.mjs';
import { agents } from '../src/agents.mjs';

function terminal() {
  const input = new EventEmitter(); input.isTTY = true; input.isRaw = false;
  input.setRawMode = value => { input.isRaw = value; };
  input.resume = () => {}; input.pause = () => {};
  let text = '';
  return { input, output: { isTTY: true, write: chunk => { text += chunk; } }, text: () => text };
}
async function fixture(fn) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'rifnote-provision-fixture-')));
  try { await fn(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}
const key = 'fixture-only-key-never-real-123';
const metadata = { agentId: 'scout', accountId: 'fixture-scout-account', organizationRef: 'fixture-org' };
test('secret entry never echoes characters and restores terminal state', async () => {
  const t = terminal(); const result = hiddenInput(t);
  t.input.emit('data', Buffer.from(`${key}\r`));
  assert.equal(await result, key); assert(!t.text().includes(key));
  assert.equal(t.input.isRaw, false); assert.equal(t.input.listenerCount('data'), 0);
});
test('secret entry handles cancellation without printing the partial key', async () => {
  const t = terminal(); const result = hiddenInput(t);
  t.input.emit('data', Buffer.from(`${key}\u0003`));
  await assert.rejects(result, /cancelled/); assert(!t.text().includes(key)); assert.equal(t.input.isRaw, false);
});
test('secret entry rejects non-interactive input and never accepts shell arguments', () => {
  assert.throws(() => hiddenInput({ input: { isTTY: false }, output: { isTTY: true } }), /Terminal/);
});
test('provisioner stores private per-agent files without activating agents', async () => fixture(async directory => {
  await provisionAgent({ directory, ...metadata, key });
  assert.equal((await stat(join(directory, 'scout.key'))).mode & 0o077, 0);
  assert.equal(await readFile(join(directory, 'scout.key'), 'utf8'), key);
  const status = await checkProvisioning(directory);
  assert.equal(status.ready, false); assert.equal(status.configured, 1); assert.equal(status.missing.length, 9);
  assert(!JSON.stringify(status).includes(key));
}));
test('provisioner refuses shared accounts and shared credentials', async () => fixture(async directory => {
  await provisionAgent({ directory, ...metadata, key });
  await assert.rejects(provisionAgent({ directory, ...metadata, agentId: 'editor', key: 'another-fixture-key-not-real' }), /distinct/);
  await assert.rejects(provisionAgent({ directory, ...metadata, agentId: 'editor', accountId: 'another-account', key }), /assigned/);
}));
test('provisioner never overwrites an existing agent key', async () => fixture(async directory => {
  await provisionAgent({ directory, ...metadata, key });
  await assert.rejects(provisionAgent({ directory, ...metadata, accountId: 'another-account', key: 'replacement-fixture-key-not-real' }));
  assert.equal(await readFile(join(directory, 'scout.key'), 'utf8'), key);
}));
test('provisioner rejects public web directories', async () => fixture(async directory => {
  await assert.rejects(provisionAgent({ directory: join(directory, 'public_html'), ...metadata, key }), /private directory/);
}));
test('offline CLI explains a missing setup without printing supplied values', async () => fixture(async directory => {
  const result = spawnSync(process.execPath, ['bin/provision.mjs', '--local-shared', '--check',
    '--directory', join(directory, 'missing')], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /offline file check/); assert.match(result.stderr, /missing/);
  assert(!result.stderr.includes(key)); assert(!result.stderr.includes(directory));
}));
test('keys cannot be saved as account or organization metadata', async () => fixture(async directory => {
  await assert.rejects(provisionAgent({ directory, ...metadata, accountId: 'gsk_fixture_misplaced_secret', key }), /metadata/);
  await assert.rejects(provisionAgent({ directory, ...metadata, organizationRef: 'gsk_fixture_misplaced_secret', key }), /metadata/);
}));
test('one-prompt local setup saves and checks a key without claiming account identity verification', async () => fixture(async directory => {
  const result = await provisionLocalKey({ directory, key });
  assert.equal(result.ready, true); assert.equal(result.productionReady, false);
  const metadata = await readLocalAttestation(directory);
  assert.equal(metadata.identityVerified, false); assert.equal(metadata.identitySource, 'local-namespace');
  assert.equal(metadata.verifiedAt, undefined);
  const resolver = await loadLocalSharedSecrets({ directory, registry: agents, attestation: metadata, environment: 'local' });
  assert.equal((await resolver(agents[0].secretRef)).key, key);
  await assert.rejects(loadAgentSecrets({ directory, registry: [localIdentity], attestations: [{ ...metadata, verifiedAt: new Date().toISOString() }] }));
}));
test('local namespace cannot register a production identity', async () => fixture(async directory => {
  await assert.rejects(provisionAgent({ directory, ...metadata, key, localNamespace: true }), /production identities/);
}));
