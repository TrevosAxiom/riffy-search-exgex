# Agent OS Architecture

## Stage 1 Foundation

The standalone Node package at infra/agent-os provides configuration contracts,
an agent registry, typed read-tool descriptors, a bounded runtime, a Groq
gateway, budget policy/ledger, basic administration and minimal audit storage.
It is not imported by WordPress, the RSS API or the release archive.

Ten default templates are disabled: Atlas, Scout, Editor, Analyst, Sentinel,
Anchor, Growth, Concierge, Commercial and Moderator. Templates have separate
logical routes and tool allowlists. No model can register executable tools,
authorize an action or acquire shell/SQL/filesystem capabilities.

The assembly requires trusted identity/tool/fallback adapters, model policies,
durable accounting and, when enabled, configuration guards and auditing.
It does not connect to databases or run schema migrations automatically.

## Provider and Budget Boundaries

Groq uses fixed HTTPS endpoints, account-scoped catalogue discovery, explicitly
reviewed capabilities, size/deadline limits, output validation and circuits.
Model policies carry pricing versions and expiry; availability is not assumed
from a model name. Provider implementations remain injected behind the runtime.

User, tenant, agent and organization UTC daily/monthly scopes are reserved
atomically. Without a verified tokenizer, reservations cover full configured
context plus output. Actual usage reconciles estimates. Unknown usage remains
reserved; incomplete responses with reported usage are still accounted for.

Local testing permits one explicitly marked shared key across all agents.
Tool permissions and attribution stay separate while organization quota and
catalogue are shared. Production rejects that resolver/binding and requires
distinct verified account/key bindings. Local metadata never asserts verified
production identity. Per-minute admission is currently single-process only.

## Next Stages

Stage 2 adds durable task identity, leases, worker registration, scoped
cross-service authentication and recoverable event delivery. Stage 3 connects
owner-authorized knowledge and citations. Platform agents, Studio and visitor
features follow after those foundations and evaluations are ready.

Preserve polyglot persistence. Prefer existing typed APIs and deterministic
RSS polling. Evaluate PostgreSQL outbox/task delivery before adding a broker;
do not assume an installed cache is already a durable queue. Vector storage
and additional hosts require measured justification and explicit approval.
