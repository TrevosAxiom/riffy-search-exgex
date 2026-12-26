# Stage 1 Source Review

## Provenance

Repository: https://github.com/TrevosAxiom/riffy-search-exgex

Base main commit: 726fc3d6b9eae9c5c8f65a2aded4f7b1996efdc2.
Review branch: codex/agent-os-stage1.
Review commit: the commit introducing this document and infra/agent-os.

The repository was identified from the recorded plugin Update URI, confirmed
through GitHub metadata and inspected in a clean clone. It contains both the
WordPress plugin and data-engine scaffold. No production host was contacted;
this is source provenance, not a claim that every live file matches main.

The Stage 1 code/schema transfer preserves 32 original files byte-for-byte.
Intentional handoff additions are repository/package metadata, Git-aware
manifests, sanitized review documentation, secret scanning and test-only CI.
Private operational inventory and machine-specific setup records were not copied.

## Verified Locally in This Checkout

- Clean npm ci --ignore-scripts; audit reported zero known advisories.
- Syntax checks passed for 33 JavaScript modules.
- 89 unit/mock/security tests passed.
- Ten PostgreSQL 16 integration tests passed with mocked provider responses.
- Database restart preserved usage, dispatch deduplication, configuration
  history and run audit. The disposable review container was removed.
- Live-provider test skipped with explicit opt-out; no paid/provider request
  was made while preparing this commit.
- Review-doc links and test-only workflow YAML validated.
- git diff --cached --check passed.
- Staged credential-pattern scan and an in-memory exact comparison against
  the saved local test key passed without printing or staging the key.

The CI workflow is defined but has not been run on GitHub in this handoff.
The previous real-provider acceptance is recorded separately; it was not rerun.

## Change Boundary

Only infra/agent-os, docs/ai, the narrowly scoped ignore additions and the
new read-only test workflow are included. No existing WordPress, data-engine,
built frontend or release-workflow file changed. No tag, release, remote push,
live migration, service restart or deployment is part of this commit.

Stage 1 local development acceptance is complete once this source handoff is
committed. Before public activation, retain separate production account/key
requirements and obtain the later infrastructure/integration/rollout approvals.
