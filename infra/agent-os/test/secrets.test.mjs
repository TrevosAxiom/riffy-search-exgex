import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agents } from '../src/agents.mjs';
import { loadAgentSecrets } from '../src/secrets.mjs';
async function fixture(fn) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'rifnote-mock-secrets-')));
  await chmod(dir, 0o700);
  try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
const registry = agents.slice(0, 2);
const attestations = registry.map(a => ({ agentId: a.id, accountId: `operator-verified-${a.id}`,
  organizationRef: `org-${a.id}`, verifiedAt: '2020-01-01T00:00:00Z' }));
test('private per-agent keys resolve only through their own references', async () => fixture(async directory => {
  for (const a of registry) await writeFile(join(directory, `${a.id}.key`), `fixture-key-only-${a.id}-not-real`, { mode: 0o600 });
  const resolve = await loadAgentSecrets({ directory, registry, attestations });
  assert.equal((await resolve(registry[0].secretRef)).accountRef, registry[0].accountRef);
  await assert.rejects(resolve('unknown'));
}));
test('shared credentials and shared account attestations are rejected', async () => fixture(async directory => {
  for (const a of registry) await writeFile(join(directory, `${a.id}.key`), 'fixture-only-shared-key-not-real', { mode: 0o600 });
  await assert.rejects(loadAgentSecrets({ directory, registry, attestations }), /share credentials/);
  await assert.rejects(loadAgentSecrets({ directory, registry,
    attestations: attestations.map(a => ({ ...a, accountId: 'same-account' })) }), /Distinct/);
}));
test('world-readable and symlinked key files fail closed', async () => fixture(async directory => {
  const a = registry[0]; const path = join(directory, `${a.id}.key`);
  await writeFile(path, 'fixture-key-only-not-a-real-key', { mode: 0o644 });
  await assert.rejects(loadAgentSecrets({ directory, registry: [a], attestations }), /Unsafe/);
  await rm(path); await writeFile(join(directory, 'target'), 'fixture-key-only-not-a-real-key', { mode: 0o600 });
  await symlink(join(directory, 'target'), path);
  await assert.rejects(loadAgentSecrets({ directory, registry: [a], attestations }));
}));
