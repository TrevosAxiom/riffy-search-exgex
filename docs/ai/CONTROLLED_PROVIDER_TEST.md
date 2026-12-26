# Controlled Provider Acceptance Record

A local shared-key test was completed on 2026-12-25 before source handoff.
No live-site data, host connection or production database was used.

| Attempt | Bounds | Result |
| --- | --- | --- |
| Initial | One GPT-OSS 20B attempt, 64 output tokens, no tools | Retrieval fallback; not a pass; usage unavailable |
| Diagnostic | One additional attempt, explicit low reasoning, same output cap | Ready; 1447 ms; 165 total reported tokens; usage settled |

The first cause cannot be established retrospectively. Subsequent code added
redacted status/finish codes and preserves valid usage even for incomplete
outputs. It must not label the first attempt as confirmed truncation or a pass.

The cumulative local cost limit stayed at 50000 micro-USD ($0.05) per scope.
The initial unknown reservation remained 22307 micro-USD; diagnostic estimated
cost settled to 32 micro-USD. Final committed cost per scope was 22339
micro-USD including that unknown amount. Duplicate scopes are not separate
provider charges. The first actual bill remains unknown; this is not an invoice.

Estimates used the reviewed GPT-OSS 20B public rates of $0.17 input/$0.36 output
per million tokens. Re-verify before another test:
[Groq model pricing](https://console.groq.com/docs/models).
The configured reasoning setting came from the
[API reference](https://console.groq.com/docs/api-reference).

All test agents were confirmed paused. The disposable database and temporary
config were removed; the private key was not changed or displayed. In
production, uncertain accounting records must remain durable for reconciliation.
No additional provider calls are needed for source review, unit tests or CI.

This proves connectivity on one local execution route, not all agents' factual
quality, production account readiness, live domain adapters or load capacity.
