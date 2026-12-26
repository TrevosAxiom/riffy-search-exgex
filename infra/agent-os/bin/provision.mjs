import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { hiddenInput, provisionAgent, provisionLocalKey, checkProvisioning, checkLocalProvisioning } from '../src/provision.mjs';
import { agents } from '../src/agents.mjs';
import { requireLocal } from '../src/secrets.mjs';

let phase = 'options';
try {
  process.umask(0o077);
  const { values } = parseArgs({ options: { agent: { type: 'string' }, directory: { type: 'string' },
    check: { type: 'boolean' }, 'local-shared': { type: 'boolean' } } });
  const local = values['local-shared'] === true;
  if (local) { requireLocal('local'); if (values.agent) throw Error('Do not combine shared and per-agent provisioning'); }
  const agentId = local ? 'local-shared' : values.agent;
  const directory = values.directory ?? join(homedir(), '.config', local ? 'rifnote-agent-os-local' : 'rifnote-agent-os-stage1');
  if (values.check) {
    phase = 'offline file check';
    const status = await (local ? checkLocalProvisioning(directory) : checkProvisioning(directory));
    console.log(JSON.stringify(status));
    if (!status.ready) process.exitCode = 1;
  } else {
    if (!local && !agents.some(a => a.id === agentId)) throw Error('Choose a known agent');
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Use your own interactive Terminal');
    console.log(`Provisioning ${agentId}. No network requests will be made.`);
    console.log(local ? 'LOCAL TESTING ONLY: one key for all ten agents; production remains blocked.'
      : 'Each production agent requires its own distinct account.');
    let accountId; let organizationRef; let confirmed;
    if (!local) {
      console.log('Do not paste a key until the hidden API key prompt. Enter the actual account identity, not an invented label.');
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      phase = 'account verification';
      try {
        accountId = (await rl.question('Actual Groq account ID (or verified account email): ')).trim();
        organizationRef = (await rl.question('Actual Groq organization ID: ')).trim();
        confirmed = await rl.question('I verified this account and organization in Groq Console [type VERIFIED]: ');
      } finally { rl.close(); }
      if (confirmed !== 'VERIFIED') throw Error('Account verification required');
    }
    phase = 'hidden key entry';
    const key = await hiddenInput();
    phase = 'private file save';
    if (local) {
      await provisionLocalKey({ directory, key });
      console.log('Saved and checked your local test key. Return to Codex and say saved. No provider request was sent.');
    } else {
      await provisionAgent({ directory, agentId, accountId, organizationRef, key, environment: 'production' });
      console.log(`Saved ${agentId} privately. No agent was activated and no API request was sent.`);
    }
  }
} catch (error) {
  const messages = new Map([
    ['Account verification required', 'Confirm Console ownership by entering VERIFIED exactly.'],
    ['Invalid account metadata', 'Use the actual account ID/email and organization ID, not display names or API keys.'],
    ['Invalid agent or credential', 'Select a known agent and enter the complete key only at the hidden prompt.'],
    ['Use your own interactive Terminal', 'Run this in your own interactive Terminal, without piping input.'],
    ['Secret entry cancelled', 'Key entry was cancelled; no new credential was saved.'],
    ['Invalid secret entry', 'Key entry contained unsupported characters or exceeded the length limit.'],
    ['Shared credentials are local-only', 'Shared-key mode is not allowed in a production environment.'],
    ['Private directory must be owned by you with mode 0700', 'The private directory must belong to your user and have mode 0700.'],
  ]);
  const codes = { ENOENT: 'The expected private directory or credential file is missing. Check the setup location.',
    EACCES: 'Access to a private file was denied. Check ownership without weakening permissions.',
    EPERM: 'Access to the private setup was denied by the operating system.',
    EEXIST: 'A credential or metadata file already exists. Nothing will be overwritten.',
    ELOOP: 'A symlink was rejected. Use regular private files.' };
  const hint = messages.get(error.message) ?? codes[error.code] ??
    'Check the setup options, private file permissions and account binding. Supplied values are not printed.';
  console.error(`Provisioning did not complete (${phase}). ${hint} Existing credentials are never overwritten. No key is printed.`);
  process.exitCode = 1;
}
