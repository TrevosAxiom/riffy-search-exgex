import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { secretFindings } from '../src/secret-scan.mjs';

const staged = process.argv.includes('--staged');
const root = execFileSync('git', ['rev-parse','--show-toplevel'], { encoding: 'utf8' }).trim();
const args = staged ? ['diff','--cached','--name-only','--diff-filter=ACMR','-z']
  : ['ls-files','-z','--','infra/agent-os','docs/ai','.github/workflows/agent-os-ci.yml','.gitignore'];
const paths = execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
if (!paths.length) throw Error('No review files found; stage or track the package first');
let localKey;
if (process.argv.includes('--local-key-check')) {
  // Optional local exact-value guard; never used in CI or printed in output.
  localKey = (await readFile(join(homedir(),'.config','rifnote-agent-os-local','local-shared.key'),'utf8')).trim();
  if (!localKey) throw Error('Expected local key is unavailable');
}
let failed = false;
for (const path of paths) {
  const content = staged ? execFileSync('git', ['show', `:${path}`], { cwd: root, maxBuffer: 10485760 })
    : await readFile(join(root, path));
  const findings = secretFindings(path, content);
  if (localKey && content.includes(Buffer.from(localKey))) findings.push('exact-local-key');
  if (findings.length) { failed = true; console.error(JSON.stringify({ path, rules: findings })); }
}
if (failed) process.exitCode = 1;
else console.log(`PASS: ${paths.length} reviewed files; no detected credentials, private artifacts or workstation paths.`);
