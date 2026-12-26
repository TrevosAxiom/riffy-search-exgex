# Logical Infrastructure Inventory

| Component | Source / ownership | Stage 1 change |
| --- | --- | --- |
| WordPress/PHP and MariaDB | Existing plugin / website | None |
| React/Vite and built frontend | Existing plugin | None |
| Node/Fastify data API | infra/data-engine/api | None |
| RSS workers and source records | Existing data engine | None |
| PostgreSQL and Redis | Existing data-engine infrastructure | No live change |
| Search index and extractive summaries | Existing services | Remain independent |
| Agent OS | infra/agent-os | New isolated package, disabled by default |
| Agent metadata | Proposed isolated agent_os schema | Test migrations only |

No third server, GPU, public endpoint or new background service is introduced.
The standalone package has no deployment hook or automatic migration entry.
Local PostgreSQL tests require a disposable localhost database. Live-provider
tests require separate explicit opt-in and private out-of-repository credentials.

The detailed operational inventory is private and is not part of this public
repository. Placement, peak capacity, scoped service authentication and backup
restore proof remain deployment prerequisites, not claims supplied by a commit.
