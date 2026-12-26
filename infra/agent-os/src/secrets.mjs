import { constants } from 'node:fs';
import { open, lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';

const localResolvers = new WeakSet();
export const isLocalSharedResolver = resolver => localResolvers.has(resolver);
export function requireLocal(environment) {
  if (environment !== 'local' || process.env.NODE_ENV === 'production') throw Error('Shared credentials are local-only');
}

export const localIdentity = Object.freeze({ id: 'local-shared', accountRef: 'groq-account-local-shared', secretRef: 'groq/local-shared/primary' });

export function validateLocalNamespace(a) {
  if (a?.agentId !== 'local-shared' || a.identitySource !== 'local-namespace' || a.identityVerified !== false ||
      a.accountId !== 'local-test-account' || a.organizationRef !== 'local-test-organization' ||
      typeof a.createdAt !== 'string' || !Number.isFinite(Date.parse(a.createdAt)) || Date.parse(a.createdAt) > Date.now()) {
    throw Error('Invalid local credential metadata');
  }
}

async function assertPrivateDirectory(directory) {
  if (!isAbsolute(directory) || await realpath(directory) !== directory) throw Error('Secret directory must be canonical');
  const dir = await lstat(directory);
  if (!dir.isDirectory() || (dir.mode & 0o077) || dir.uid !== process.getuid()) throw Error('Unsafe secret directory');
}

async function readKeyFile(directory, id) {
  if (!/^[a-z0-9-]+$/.test(id)) throw Error('Invalid secret identity');
  const file = await open(join(directory, `${id}.key`), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) || stat.uid !== process.getuid() || stat.size > 4096) {
      throw Error('Unsafe secret file');
    }
    const key = (await file.readFile('utf8')).trim();
    if (!/^[A-Za-z0-9_-]{20,256}$/.test(key)) throw Error('Invalid secret format');
    return key;
  } finally { await file.close(); }
}

export async function loadLocalSharedSecrets({ directory, registry, attestation, environment }) {
  requireLocal(environment);
  let binding;
  if (attestation?.identitySource === 'local-namespace') {
    validateLocalNamespace(attestation);
    await assertPrivateDirectory(directory);
    binding = { key: await readKeyFile(directory, localIdentity.id), accountRef: localIdentity.accountRef,
      organizationRef: attestation.organizationRef };
  } else {
    const single = await loadAgentSecrets({ directory, registry: [localIdentity], attestations: [attestation] });
    binding = await single(localIdentity.secretRef);
  }
  const routes = new Map(registry.map(a => [a.secretRef, a.accountRef]));
  const resolver = async ref => {
    requireLocal(environment);
    const accountRef = routes.get(ref);
    if (!accountRef) throw Error('Unknown credential reference');
    return { ...binding, accountRef, credentialMode: 'local-shared' };
  };
  localResolvers.add(resolver);
  return resolver;
}

// A private directory of operator-provisioned files; never a model-supplied path.
export async function loadAgentSecrets({ directory, registry, attestations }) {
  await assertPrivateDirectory(directory);
  const bindings = new Map(); const fingerprints = new Set(); const accountIds = new Set();
  for (const agent of registry) {
    const attestation = attestations.find(a => a.agentId === agent.id);
    if (attestation?.identitySource === 'local-namespace' || typeof attestation?.accountId !== 'string' || !attestation.accountId || attestation.accountId.length > 128 ||
        typeof attestation.organizationRef !== 'string' || !attestation.organizationRef || attestation.organizationRef.length > 128 ||
        typeof attestation.verifiedAt !== 'string' || !attestation.verifiedAt ||
        !Number.isFinite(Date.parse(attestation.verifiedAt)) || Date.parse(attestation.verifiedAt) > Date.now() ||
        accountIds.has(attestation.accountId)) throw Error('Distinct account attestation required');
    accountIds.add(attestation.accountId);
    const key = await readKeyFile(directory, agent.id);
    const fingerprint = createHash('sha256').update(key).digest('hex');
    if (fingerprints.has(fingerprint)) throw Error('Agents cannot share credentials');
    fingerprints.add(fingerprint);
    bindings.set(agent.secretRef, Object.freeze({ key, accountRef: agent.accountRef,
      organizationRef: attestation.organizationRef }));
  }
  return async ref => {
    const binding = bindings.get(ref);
    if (!binding) throw Error('Unknown credential reference');
    return { ...binding };
  };
}
