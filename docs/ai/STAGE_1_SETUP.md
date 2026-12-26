# Stage 1 Setup and Acceptance

## Local Review

From the repository root:

```sh
cd infra/agent-os
npm ci --ignore-scripts
npm run check
npm test
npm run status
npm run schemas
npm run manifest
```

All default agents must remain disabled. No key or provider account is needed
for routine tests. The package's Node engine is >=22, independent of the
existing WordPress release build. Existing plugin/release files are unchanged.

## Disposable Database

Use a fresh PostgreSQL 16 instance bound to localhost with database
agent_os_test. Set AGENT_OS_TEST_DATABASE_URL to its loopback connection URL,
then run npm run test:postgres. This writes test schemas and fixtures; never
point it at an existing store. The suite rejects non-loopback hosts and other
database names, but that check does not replace real operator isolation.

After restarting the same disposable instance, npm run test:postgres-restart
checks accounting/configuration/audit persistence. Remove its container and
volume afterward. Nothing here starts a production process or auto-migrates.

## Optional Provider Acceptance

See [private local key setup](GROQ_ACCOUNT_PROVISIONING.md). The live test
skips unless AGENT_OS_LIVE_TESTS=1. It also needs an explicit private operator
config, secret directory, selected agent and disposable database URL.
Use one attempt, at most 64 output tokens, no tools, fixed non-news input and
approved token/cost limits. A fallback is not a passing provider test.

The prepare-smoke helper accepts reviewed model/pricing parameters and only
prepares an empty disposable database and temporary config. It sends no model
prompt. Do not copy old pricing or model capabilities without re-verification.
Successful/incomplete usage must be reconciled; unknown attempts stay reserved.

## Acceptance Boundary

Local implementation, tests, real provider connectivity and reviewable source
provenance complete the Stage 1 development milestone. They do not authorize
deployment. Distinct production credentials, current permission/tenant wiring,
capacity, backup/migration review and distributed execution gates remain.
