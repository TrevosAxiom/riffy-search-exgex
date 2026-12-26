import { mkdir, lstat, open, readFile, readdir, realpath, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { agents } from './agents.mjs';
import { loadAgentSecrets, loadLocalSharedSecrets, localIdentity, requireLocal, validateLocalNamespace } from './secrets.mjs';

export function hiddenInput({ input = process.stdin, output = process.stdout, label = 'API key (hidden): ' } = {}) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function') throw Error('Use your own interactive Terminal');
  return new Promise((resolve, reject) => {
    let value = ''; let done = false;
    const wasRaw = Boolean(input.isRaw);
    const finish = error => {
      if (done) return; done = true;
      input.removeListener('data', onData); input.removeListener('error', onError);
      input.setRawMode(wasRaw); input.pause(); output.write('\n');
      if (error) reject(error); else resolve(value);
      value = '';
    };
    const onError = () => finish(Error('Secret entry interrupted'));
    const onData = chunk => {
      const text = chunk.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z~]/g, '');
      for (const character of text) {
        if (character === '\u0003' || character === '\u0004') return finish(Error('Secret entry cancelled'));
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u007f' || character === '\b') { value = value.slice(0, -1); continue; }
        if (character === '\u0015') { value = ''; continue; }
        if (!/[A-Za-z0-9_-]/.test(character) || value.length >= 256) return finish(Error('Invalid secret entry'));
        value += character;
      }
    };
    output.write(label);
    input.setRawMode(true); input.on('data', onData); input.on('error', onError); input.resume();
  });
}

async function privateDirectory(directory, create = false) {
  if (!isAbsolute(directory) || directory.split(sep).some(part =>
    ['public', 'public_html', 'htdocs', 'www', 'wp-content'].includes(part.toLowerCase()))) throw Error('Use a private directory outside web roots');
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const canonical = await realpath(directory);
  if (canonical !== resolve(directory)) throw Error('Use the canonical private directory path');
  const stat = await lstat(canonical);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw Error('Private directory must be owned by you with mode 0700');
  return canonical;
}

async function privateJson(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > 8192) throw Error('Unsafe account metadata');
    return JSON.parse(await file.readFile('utf8'));
  } finally { await file.close(); }
}

function validateAttestation(a, agentId) {
  if (agentId === 'local-shared' && a?.identitySource === 'local-namespace') return validateLocalNamespace(a);
  if (a?.agentId !== agentId || typeof a.accountId !== 'string' || !/^[A-Za-z0-9_.@+-]{1,128}$/.test(a.accountId) ||
      typeof a.organizationRef !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(a.organizationRef) ||
      a.accountId.startsWith('gsk_') || a.organizationRef.startsWith('gsk_') ||
      typeof a.verifiedAt !== 'string' || !Number.isFinite(Date.parse(a.verifiedAt)) || Date.parse(a.verifiedAt) > Date.now()) {
    throw Error('Invalid account metadata');
  }
}

export async function readAttestations(directory) {
  await privateDirectory(directory);
  const result = [];
  for (const agent of agents) {
    const path = join(directory, `${agent.id}.account.json`);
    try {
      const a = await privateJson(path); validateAttestation(a, agent.id); result.push(a);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return result;
}

export async function provisionAgent({ directory, agentId, accountId, organizationRef, key, environment = 'production', localNamespace = false }) {
  if (localNamespace && agentId !== localIdentity.id) throw Error('Local namespace cannot provision production identities');
  if (agentId === localIdentity.id) requireLocal(environment);
  const agent = agentId === localIdentity.id ? localIdentity : agents.find(a => a.id === agentId);
  if (!agent || typeof key !== 'string' || !/^[A-Za-z0-9_-]{20,256}$/.test(key)) throw Error('Invalid agent or credential');
  const attestation = localNamespace ? { agentId, accountId: 'local-test-account', organizationRef: 'local-test-organization',
    identitySource: 'local-namespace', identityVerified: false, createdAt: new Date().toISOString() }
    : { agentId, accountId, organizationRef, verifiedAt: new Date().toISOString() };
  validateAttestation(attestation, agentId);
  await privateDirectory(directory, true);
  const existing = await readAttestations(directory);
  if (existing.some(a => a.accountId === accountId)) throw Error('Account already assigned; each agent needs a distinct account');
  const fingerprint = createHash('sha256').update(key).digest('hex');
  for (const filename of (await readdir(directory)).filter(f => agents.some(a => f === `${a.id}.key`))) {
    const path = join(directory, filename);
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) || stat.uid !== process.getuid() || stat.size > 4096) throw Error('Unsafe existing key');
      const previous = (await file.readFile('utf8')).trim();
      if (createHash('sha256').update(previous).digest('hex') === fingerprint) throw Error('Credential already assigned');
    } finally { await file.close(); }
  }
  const keyPath = join(directory, `${agentId}.key`);
  let created = false;
  try {
    const file = await open(keyPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    created = true;
    try { await file.writeFile(key, 'utf8'); await file.sync(); } finally { await file.close(); }
    const metadata = await open(join(directory, `${agentId}.account.json`),
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await metadata.writeFile(JSON.stringify(attestation, null, 2) + '\n'); await metadata.sync(); }
    finally { await metadata.close(); }
  } catch (error) {
    if (created) await unlink(keyPath);
    throw error;
  }
}

export async function provisionLocalKey({ directory, key }) {
  await provisionAgent({ directory, agentId: localIdentity.id, key, environment: 'local', localNamespace: true });
  return checkLocalProvisioning(directory);
}

export async function readLocalAttestation(directory) {
  await privateDirectory(directory);
  const attestation = await privateJson(join(directory, 'local-shared.account.json'));
  validateAttestation(attestation, localIdentity.id);
  return attestation;
}

export async function checkLocalProvisioning(directory) {
  const attestation = await readLocalAttestation(directory);
  await loadLocalSharedSecrets({ directory, registry: agents, attestation, environment: 'local' });
  return { ready: true, mode: 'local-shared', configuredKeys: 1, agents: agents.length, productionReady: false };
}

export async function checkProvisioning(directory) {
  const attestations = await readAttestations(directory);
  const missing = agents.filter(a => !attestations.some(t => t.agentId === a.id)).map(a => a.id);
  if (missing.length) return { ready: false, configured: attestations.length, missing };
  await loadAgentSecrets({ directory, registry: agents, attestations });
  return { ready: true, configured: agents.length, missing: [] };
}
