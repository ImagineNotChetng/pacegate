# Pacegate

Per-developer budgets, model rules and a live usage dashboard for Claude Code teams. Self-hosted, one container, no proxy.

> Placeholder README for the 2.0 rebuild (branch `v2`). The full README is in progress.
> Pacegate works with Claude Code; it is not affiliated with or endorsed by Anthropic.

Every developer must use their own Claude seat or a company-owned credential (API key, Bedrock, Vertex). Pacegate does not let people share an account or a seat, and it never reads, stores or proxies Claude logins or API keys.

## Quick start

```sh
# server (Node >= 22.5, or Docker: docker/compose.yml)
ADMIN_PASSWORD='choose-a-long-password' npx pacegate server --port 8787

# each developer machine (admin rights, writes Claude Code managed settings)
sudo npx -y pacegate@2 enroll https://pacegate.example.com PG-XXXX-...   --yes
pacegate status    # the developer's own usage, budgets and what is monitored
pacegate doctor    # diagnose the install
# (enroll puts a `pacegate` command in /usr/local/bin on macOS/Linux; elsewhere use `npx -y pacegate@2 status`)
```

Pacegate uses Claude Code hooks only. After each turn a hook reads the token counts of each reply from the local session transcript and reports them (model, token counts, message and session ids; never prompt text or code). Cost is estimated from list prices, and admins can set custom prices. Budgets are enforced with hooks too. Pacegate does not touch Claude Code's telemetry (OpenTelemetry) settings, and enrollment writes only hook entries into managed settings. It is a guardrail, not a security boundary: local administrators can change managed settings, and a developer can edit their own transcripts.

License: MIT
