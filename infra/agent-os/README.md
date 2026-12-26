# Agent OS: Stage 1 Foundation

Local implementation only. All ten default agents are disabled. No live-site
integration, public HTTP listener, automatic migration or live provider call
is enabled. Read [Stage 1 setup and acceptance](../../docs/ai/STAGE_1_SETUP.md)
before using real credentials or a database.

## Implemented

- Versioned JSON Schema contracts for agents, model policies and read tools.
- Ten agent templates with distinct account/key references and tool allowlists.
- Groq transport on fixed HTTPS endpoints; account-scoped catalogue caching,
  explicit capability policy, output validation and response-size limits.
- Single-process organization admission control, rate-limit cooldown,
  per-account/model circuit breaking and bounded same-account model retries.
- Runtime permission/resource checks, cancellation, step/evidence/deadline
  limits, provider abstraction and injected retrieval fallback.
- Private-file secret resolver that rejects shared keys, duplicate account
  attestations, unsafe permissions, hard links and symlinked key files.
- PostgreSQL multi-scope budget reservations, usage reconciliation,
  idempotent settlement, attribution and conservative unknown-usage handling.
- Basic admin service: list/register/configure/activate/pause/rollback with
  optimistic concurrency, immutable version history and audit records.
- PostgreSQL run audit containing identities/outcomes, not prompts or secrets.
- Assembly factory, operator inspection CLI and disabled-by-default live test.

Shared tools are not duplicated implementations. Each agent has an explicit
allowlist. A deployment-owned alternate read adapter can handle Unavailable
errors using the same permission/schema checks. Authorization failures never
activate a fallback. No agent may borrow another agent's account or toolkit.

## Local Commands

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run status
npm run schemas
npm run manifest
```

For secure key entry, follow the
[account provisioning walkthrough](../../docs/ai/GROQ_ACCOUNT_PROVISIONING.md).
Use `npm run setup:local` once for all ten local test agents. It asks only for
the hidden key, saves it privately and checks the result automatically;
`npm run provision -- --local-shared --check` validates it offline. The private
directory is ~/.config/rifnote-agent-os-local. Factory environment=local and
NODE_ENV not production are mandatory. Production still requires separate
accounts and the per-agent provisioning command. Shared mode never silently
activates in production. All shared-key calls use one organization quota;
agent-level tool permissions and accounting stay separate.
The one-prompt setup uses an explicitly unverified local accounting namespace.
It does not fabricate verified account identities or satisfy production setup.

`node bin/agent-os.mjs validate /private/path/registry.json` checks registry
configuration without activation. CLI inspection does not authenticate a
browser user or replace WordPress admin integration. AgentAdmin receives
trusted authenticated actors; no public admin endpoint is included.

The lockfile pins dependencies. This package lives in the Rifnote repository
under infra/agent-os, outside the WordPress plugin release archive. Manifest
hashes include Git commit and package dirty state when run from a checkout;
exported copies are marked unversioned. A commit is not deployment evidence.

## Isolated PostgreSQL Tests

Create a fresh disposable PostgreSQL 16 container bound only to 127.0.0.1,
using database `agent_os_test`. Wait for readiness. Set
AGENT_OS_TEST_DATABASE_URL to that localhost connection string, then run:

```sh
npm run test:postgres
```

This applies three development migrations and writes mock fixtures. Run only
against an empty disposable database, never a live store. Host/database-name
checks reduce accidents but do not replace operator isolation. The suite
waits for readiness and tests concurrency, rollback, duplicate dispatch,
usage/attribution, overlapping scopes, configuration and full mock assembly.

Restart that same disposable database, wait for readiness, then run:

```sh
npm run test:postgres-restart
```

Remove the container and its anonymous volume afterward. No automated test
starts or migrates a live service. `npm run test:live` skips unless explicitly
opted in; setup and spending requirements are in the acceptance guide.

## Accounting and Safety Boundaries

`createFoundation` requires a durable ledger. LocalLedger remains only for
unit fixtures. Trusted budget policy supplies UTC daily/monthly tenant,
user, agent and organization scopes; all must exist with approved limits.
Missing, expired or exhausted scope accounts deny paid dispatch.

Until a model-specific tokenizer is verified, reserve full configured context
plus the output cap, with integer micro-USD pricing. Byte estimates include
all messages, evidence, instructions and structured schema for context/quota
screening; they are not a promise of exact token counts. Large context windows
can therefore require generous reservation headroom even for a short query.
Successful calls reconcile actual reported tokens against pinned configured
prices. Costs remain estimates, not provider invoices or assumed free-tier
allowances. Price version, actor, agent/version, model and account are recorded.

Each retry has its own reservation within the same actor/agent/org limits.
Unknown billed outcomes retain reservations; never release them on a timer.
Only definitively undispatched attempts settle to zero. Settlement retries
are idempotent; overages are recorded and constrain later dispatch. Dispatch
deduplication is reservation-level, not distributed task replay protection.

Separate account IDs must be attested by an operator. Model discovery proves
key access to models, not account ownership or organization membership. A
Groq-wide outage can affect every account: the safe fallback is existing
retrieval/extractive behavior, not unapproved account rotation.

## Still Outside Stage 1

Distributed task IDs, workers/leases, event outboxes, cross-node recovery and
shared per-minute admission control belong to Stage 2. Run one logical gateway
process until that shared coordination exists. Source-grounded live adapters
and evaluations are Stage 3/4; full Studio, visitor UI, persistent personal
memory, subscriptions, publishing approvals, streaming and audio follow later.

Provide configStore to the factory so paused/changed versions are rejected
before new execution and before paid dispatch. Rebuild a runtime snapshot
after configuration changes. A pause cannot reverse an already sent request.
Global gateway enablement is captured at assembly; disabling it requires
replacing/draining that assembly or pausing agents in the live config store.
No production operator should run a detached stale configuration snapshot.

Tools and provider adapters must honor AbortSignal. Aborting a request does
not guarantee provider-side cancellation or zero billing. No arbitrary SQL,
shell, user-chosen network endpoint or model-authorized write is exposed.
