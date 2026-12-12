# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for security problems.

Report them privately through GitHub: **[Report a vulnerability](https://github.com/farisbasha/pacegate/security/advisories/new)** (Security tab → Advisories → Report a vulnerability).

Please include:

- the affected version (`pacegate --version`) and how the server runs (Docker, Compose, npm),
- what an attacker can do, and what access they need first,
- steps to reproduce or a proof of concept.

What to expect: an acknowledgement within a few days, a fix or mitigation plan once the report is confirmed, and credit in the advisory and [CHANGELOG.md](CHANGELOG.md) unless you prefer not to be named. Please give us reasonable time to release a fix before you publish details.

## Supported versions

| Version | Supported |
|---|---|
| 2.x (`pacegate`) | Yes |
| 1.x (`@howincodes/claude-code-limiter`) | No. Please migrate: [docs/migrating-from-1x.md](docs/migrating-from-1x.md) |

## Threat model (summary)

Pacegate is a **guardrail for usage budgets**, not a security boundary and not DRM. These are the things it is designed to protect, and the limits it does not claim to cover.

### What Pacegate protects

- **Claude credentials.** Pacegate never reads, stores, forwards or deletes Claude login tokens, API keys or cloud credentials, and is not in the request path to Anthropic, Amazon Bedrock or Google Vertex AI. The lint step rejects code that runs `claude auth logout`.
- **Prompt content.** Only token counts, model names, ids and timestamps leave developer machines. Prompts, responses, code and file contents are never sent.
- **The admin dashboard and API.**
  - Admin passwords are hashed with scrypt.
  - Sessions use an `HttpOnly`, `SameSite=Strict` cookie, `Secure` over HTTPS, and expire after 12 hours idle (7 days at most). A password change signs out other sessions.
  - Every state-changing admin request needs a custom header (CSRF protection).
  - Sign-in is rate limited per IP address and per username.
  - No CORS headers are sent. A strict Content Security Policy is set, and framing is denied.
  - The live feed requires an admin session.
  - Every input is validated.
- **Device credentials.**
  - Enrollment codes are random (130 bits), single use, expire after 24 hours, are stored hashed and are rate limited per IP address.
  - Each device gets its own random token, stored hashed on the server and revocable from the dashboard.
- **Proxy headers.** `X-Forwarded-*` headers are ignored unless `PACEGATE_TRUST_PROXY=1` is set.
- **Hook integrity against casual bypass.**
  - Hooks run with an absolute path to Node.js and to an installed copy of Pacegate.
  - They read their configuration from a fixed location, never from environment variables.
  - Server calls are capped at 1.5 seconds, so a slow server can't stall Claude Code.
- **Supply chain.** The package has zero runtime dependencies. The Docker image runs as a non-root user.

### What Pacegate does not protect against

- **Local administrators.** Anyone with admin rights on a developer machine can edit or remove managed settings and Pacegate's files. Claude Code's own documentation says the same about managed settings. Strict mode makes tampering visible (Claude Code stops working), not impossible.
- **Developers editing their own transcripts.** Usage is read from local transcript files that the developer can write to.
- **Exceeding a budget within one turn.** Usage is reported after each turn, so a single long turn can go past a limit before the next prompt is blocked.
- **Unenrolled machines and other tools.** Usage outside enrolled Claude Code installs is not seen.
- **Device token on the machine.** The device token in `pacegate/config.json` is readable by local users, because the hooks run as the developer. It can only report usage and read that developer's own budget state; revoke it in the dashboard if a machine is lost.
- **A compromised server host.** Whoever controls the server controls the data and the policy.

For hard spending limits, use provider-side controls (Console workspace limits, Team or Enterprise spend limits, cloud budgets) alongside Pacegate.

### Deployment checklist

- Serve the dashboard and API over **HTTPS** (see the Caddy setup in [docs/install.md](docs/install.md#docker-compose-with-https-caddy)).
- Use a long admin password, and limit who has admin accounts.
- Set `PACEGATE_TRUST_PROXY=1` only when a reverse proxy is the only way to reach the server.
- Protect `/metrics` with `PACEGATE_METRICS_TOKEN`, or turn it off with `PACEGATE_METRICS=0`.
- Back up the data directory, and keep the server and Docker image up to date.
- Revoke devices of people who leave, and delete their data when your retention rules say so.
