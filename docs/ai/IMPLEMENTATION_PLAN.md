# Implementation Plan

| Stage | Deliverable | Acceptance gate |
| --- | --- | --- |
| 0 | Discovery and architecture | Ownership, risks and unknowns documented |
| 1 | Registry, contracts, runtime, gateway, budget/admin/audit foundation | Isolated tests, bounded real provider test, reviewable source commit |
| 2 | Distributed tasks, workers, scoped auth, durable events | Crash/replay/duplicate/network-failure recovery and no repeated effects |
| 3 | Knowledge adapters, citations and intelligence cache | Relevance, grounding, correction/removal invalidation and owner isolation |
| 4 | Scout, Editor, Concierge; then Analyst/Sentinel/Atlas | Read/draft-only evaluations and bounded delegation |
| 5 | Agent Studio and approval centre | Versioned management, exact-action approvals, audit and shutdown controls |
| 6 | Visitor AI and existing experience integration | Mobile checks, independent fallback and controlled rollout |
| 7 | Personal agents, memory and entitlements | Owner isolation, consent, deletion, scheduling and limits |
| 8 | Business intelligence | Verified business tenants and restricted reporting |
| 9 | Production hardening and rollout | Restore drills, load/security/evaluation gates and deployment approval |

Stage 1 source lives at infra/agent-os. It is disabled and not connected to
production. The reviewed SQL files are development schema sources, not a
production upgrade plan. Existing application files and release automation
must remain unchanged for this milestone.

No new inference is required to review/commit this work. Routine tests use
mocks; PostgreSQL tests use a fresh disposable localhost database; real Groq
testing remains explicit opt-in. Production activation still needs credentials,
capacity, identity integration, migrations, backups and separate approval.
