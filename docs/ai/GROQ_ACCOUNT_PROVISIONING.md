# Private Credential Provisioning

For local testing only, one dedicated test key may serve all ten agents.
Never reuse a production key or place a key in chat, Git, command arguments,
screenshots, operator JSON or a public web root.

From infra/agent-os in your own unrecorded Terminal:

```sh
npm run setup:local
```

The single prompt accepts hidden key input and then saves/checks the files
automatically. The default private directory is
~/.config/rifnote-agent-os-local (0700), with 0600 user-owned regular files.
There are no account-ID questions for local setup. Its namespace is explicitly
identityVerified=false, not a claim of verified provider account ownership.

Optional offline check:

```sh
npm run provision -- --local-shared --check
```

Shared mode needs environment=local and is blocked by NODE_ENV=production,
the production factory and a second gateway binding check. Logical agent
routes/toolkits and attribution stay separate; one physical key uses one
shared quota bucket and catalogue. It is not provider-outage redundancy.

Production must use distinct authorized account/key bindings per agent.
The per-agent provisioning helper asks for actual account/org verification;
its separate default directory is ~/.config/rifnote-agent-os-stage1.
Do not copy the local key into multiple production files or evade provider
restrictions with accounts. Rotation is reviewed; existing keys are never
silently overwritten. Model discovery proves model access, not account ownership.

References: [Groq keys](https://console.groq.com/docs/quickstart),
[model catalogue](https://console.groq.com/docs/models),
[organization rate limits](https://console.groq.com/docs/rate-limits).
