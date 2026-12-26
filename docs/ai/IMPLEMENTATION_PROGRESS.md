# Implementation Progress

## Stage 1: Local Acceptance and Source Handoff

The commit introducing these files establishes the source handoff into
TrevosAxiom/riffy-search-exgex, based on main commit
726fc3d6b9eae9c5c8f65a2aded4f7b1996efdc2. Package location: infra/agent-os.
No assumption is made that every deployed file matches that base commit.

Implemented: ten disabled templates; strict agent/model/read-tool contracts;
bounded runtime and provider abstraction; Groq discovery/capability policy;
single-process quota/circuits; private key loading and local shared mode;
multi-scope PostgreSQL accounting and unknown-usage handling; versioned basic
administration; minimal run audit; operator inspection and opt-in test tooling.

Historical local acceptance: 87 unit/mock tests passed; ten PostgreSQL tests
passed; usage, configuration history and audit survived a database restart.
A real local shared-key test returned Ready with GPT-OSS 20B after an initial
fallback and one bounded low-reasoning diagnostic attempt. The first usage
remains unknown and is not counted as a pass. See the provider report.

The source handoff adds sanitized docs, scoped ignore rules and a separate
test-only CI workflow. Production files, built frontend and the existing
release workflow are not changed. No key files, account metadata, operator
config, dependency cache, DB export or private operational inventory is included.

Source-handoff verification in this checkout: 89 unit/mock tests, ten real
PostgreSQL integration tests and the restart persistence check passed; syntax
checks passed for 33 modules. No provider requests were made for this commit.
Staged-pattern and exact local-key comparisons passed. See
[source review](SOURCE_REVIEW.md) for provenance and the complete review boundary.

Future work starts with Stage 2 durable task identity, leases, events and scoped
service authentication. This commit is not a production deployment or an
approval to activate agents, migrate live databases or replace existing search.
