import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
let count = 0;
for (const directory of ['src', 'bin', 'test']) {
  const decoded = fileURLToPath(new URL(`${directory}/`, root));
  for (const file of readdirSync(decoded).filter(f => f.endsWith('.mjs'))) {
    execFileSync(process.execPath, ['--check', join(decoded, file)], { stdio: 'pipe' }); count++;
  }
}
console.log(`Syntax checks passed: ${count} JavaScript modules.`);
