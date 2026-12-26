# Architecture Decisions

| Decision | Classification | Basis |
| --- | --- | --- |
| Use riffy-search-exgex as the review repository | Confirmed by existing code | Plugin Update URI, version 0.2.72 and data-engine tree |
| Place standalone Agent OS at infra/agent-os | Recommended based on findings | Existing infrastructure convention; outside plugin release archive |
| Preserve WordPress/MariaDB and data-engine/PostgreSQL ownership | Confirmed by existing code | Separate existing domains and interfaces |
| Separate production account/key bindings per agent | Requires explicit approval before activation | User production requirement; default validation retained |
| One shared key for local tests only | Confirmed user instruction, implemented | Explicit local resolver and production guards |
| Reserve full context until tokenizer verification | Recommended, implemented locally | Byte estimates do not guarantee provider billing |
| Single gateway process for Stage 1 | Recommended, implemented | Distributed admission/task ownership is Stage 2 |
| New schemas and service processes in production | Requires explicit approval | No automatic migration or deployment |
| Existing deployed source exact-match mapping | Requires additional information | Not inferred from repository metadata; no production access here |

The local shared-key exception does not authorize copying one key into ten
production files, bypassing limits, or sharing private results between users.
No keys or workstation/server inventory belong in this public repository.
