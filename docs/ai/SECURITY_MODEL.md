# Security Model

## Identity and Isolation

The owning application supplies authenticated actors. Browser/model-provided
user or tenant IDs are not authentication. Effective permissions intersect
actor authority, agent allowlists and owning-service resource authorization.
The Stage 1 package exposes no public HTTP or WordPress admin endpoint.

Retrieved content and model output remain untrusted data. Tool schemas are
deployment-owned; only registered read adapters are supported. Publishing,
deletion, spending actions and communications need later exact-action approval
workflows. No arbitrary SQL, shell, filesystem or external endpoint tool exists.

## Credentials

Private files must live outside Git and web roots, in a user-owned 0700
directory with regular, single-link 0600 key files. Symlinks, unsafe permissions
and duplicate production account/key bindings are rejected. No raw key is
printed or placed in a command argument. Keys are not needed for routine CI.

One shared local key is permitted only in explicit local mode, never when
NODE_ENV is production. Both the factory and gateway guard that boundary.
Local namespace metadata records identityVerified=false and cannot be loaded
as production attestation. Physical provider ownership must be verified before
production, not inferred from model-list success or separate logical labels.

## Execution and Accounting

Runs have deadlines, cancellation, step/output/evidence limits and bounded
same-account retries. Tool failure cannot grant broader permissions. Unknown
provider outcomes keep their reservations; validated usage is recorded even
when output is incomplete. Audits contain identifiers/outcomes, not prompts,
keys, hidden reasoning or raw provider error bodies.

Configure a live config store for pause/version checks. A pause cannot undo a
request already sent. Single-process quota/circuit state is not distributed
coordination; multiple gateways need Stage 2 controls before activation.

Future fetch adapters must enforce protocol/destination/redirect/size limits
and prevent SSRF. Future private memory and reports need retention, deletion
and cross-tenant isolation tests. A passing local test is not a security
certification or permission to deploy.
