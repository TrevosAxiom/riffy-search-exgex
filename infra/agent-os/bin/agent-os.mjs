import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { agents, validateRegistry } from '../src/agents.mjs';
import { agentSchema, modelSchema, toolSchema } from '../src/contracts.mjs';

const [command = 'status', file] = process.argv.slice(2);
try {
  if (command === 'status') {
    console.log(JSON.stringify({ mode: 'local-only', agents: agents.map(a => ({ id: a.id,
      enabled: a.enabled, accountRef: a.accountRef, tools: a.tools })) }, null, 2));
  } else if (command === 'schemas') {
    console.log(JSON.stringify({ agent: agentSchema, model: modelSchema, tool: toolSchema }, null, 2));
  } else if (command === 'validate' && file) {
    const buffer = await readFile(file);
    if (buffer.length > 262144) throw Error('Configuration too large');
    const registry = JSON.parse(buffer.toString('utf8')); validateRegistry(registry);
    console.log(`Valid registry: ${registry.length} agents. No activation or provider calls performed.`);
  } else if (command === 'manifest') {
    const root = new URL('../', import.meta.url);
    const files = ['package.json', 'package-lock.json', 'README.md'];
    for (const directory of ['src', 'bin', 'test', 'migrations']) {
      for (const name of await readdir(new URL(`${directory}/`, root))) {
        if (/\.(mjs|sql)$/.test(name)) files.push(`${directory}/${name}`);
      }
    }
    const hashes = [];
    for (const path of files.sort()) hashes.push({ path,
      sha256: createHash('sha256').update(await readFile(new URL(path, root))).digest('hex') });
    let source = { sourceStatus: 'unversioned-copy' };
    try {
      const cwd = fileURLToPath(root);
      const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim();
      const changes = execFileSync('git', ['status', '--porcelain', '--', '.'], { cwd, encoding: 'utf8' }).trim();
      source = { sourceStatus: 'git-checkout', commit, packageDirty: Boolean(changes) };
    } catch { /* An exported copy remains distinguishable from a Git checkout. */ }
    console.log(JSON.stringify({ schemaVersion: 1,
      repository: 'https://github.com/TrevosAxiom/riffy-search-exgex', ...source, files: hashes }, null, 2));
  } else throw Error('Usage: agent-os.mjs status | schemas | validate <registry.json>');
} catch {
  console.error('Command failed. Check the command and validated configuration; no credentials are printed.');
  process.exitCode = 1;
}
