# Contributing to Pacegate

Thanks for helping. Bug reports, fixes, docs and well-scoped features are all welcome.

## Ground rules

Pacegate has a few rules that pull requests must keep:

1. **No account sharing.** No features or wording that help several people use one Claude account or seat.
2. **Never touch credentials.** Don't read, store, forward or delete Claude login tokens, API keys or cloud credentials. Never log anyone out.
3. **Not in the request path.** Pacegate uses Claude Code hooks and managed settings only. No proxying, no telemetry settings, no changes to the Claude Code binary.
4. **Metadata only.** No prompt text, responses, code, file contents or file paths leave the developer's machine.
5. **Transparent and honest.** Developers can always see what is collected about them. Dollar amounts are labelled as estimates. Pacegate is described as a guardrail, never as unbypassable.
6. **Small and dependency-free.** No runtime dependencies in the package. The dashboard (React, Vite, Tailwind) is built ahead of time and shipped as static files.

## Reporting bugs

Use the [bug report form](https://github.com/farisbasha/pacegate/issues/new?template=bug_report.yml). Please include `pacegate doctor` output (or `pacegate doctor --json`), with private details such as server URLs, names, hostnames and paths replaced. Never post device tokens, enrollment codes or `config.json`.

Security problems: please report them privately, see [SECURITY.md](SECURITY.md).

## Development setup

Requirements: Node.js 22.5 or later (22.13+ or 24 recommended), npm, git.

```sh
git clone https://github.com/farisbasha/pacegate.git
cd pacegate

npm test                    # unit and integration tests (node:test)
npm run lint                # syntax check and banned patterns
npm run build:dashboard     # installs dashboard deps and builds dashboard/dist
```

Run the server with demo data:

```sh
node bin/pacegate.js demo-seed --data ./data-demo
node bin/pacegate.js server --data ./data-demo
# open http://localhost:8787 and sign in with the password demo-seed printed
```

Work on the dashboard with hot reload (in a second terminal, while the server runs):

```sh
cd dashboard
PACEGATE_URL=http://127.0.0.1:8787 npm run dev
```

Try the CLI against your local server without touching your real Claude Code settings: `--managed-dir` writes to a folder of your choice instead of the system managed settings folder, and doesn't need admin rights. It is meant for development and tests only.

```sh
node bin/pacegate.js enroll http://localhost:8787 <code> --managed-dir /tmp/pg-managed --yes
node /tmp/pg-managed/pacegate/app/bin/pacegate.js status
node bin/pacegate.js uninstall --managed-dir /tmp/pg-managed --yes
```

`status` and the hooks still use your real per-user cache folder (for example `~/Library/Caches/pacegate`). Delete it when you're done.

## Project layout

```
bin/pacegate.js        CLI entry (kept tiny: hooks must start fast)
src/cli/               enroll, hooks, transcript reader, status, doctor, uninstall (no server code, no sqlite)
src/server/            HTTP API, policy engine, usage ingest, alerts, SQLite + migrations
src/shared/            time windows, money, pricing table, validation, the managed-settings hook block
dashboard/             React + Vite + Tailwind source; built to dashboard/dist
docker/                Dockerfile, compose.yml, Caddyfile
test/unit, test/integration, test/fixtures   node:test suites; a real Claude Code 2.1.346 transcript fixture
docs/                  user documentation
```

## Pull requests

- Open an issue first for anything bigger than a bug fix, so we can agree on the approach.
- Keep pull requests focused. Add or update tests for behaviour changes; `npm test` and `npm run lint` must pass.
- Database changes go into a new migration in `src/server/migrations/index.js`. Never edit a shipped migration.
- Changes to the HTTP API need an update to [docs/api.md](docs/api.md). Changes to commands or flags need an update to [docs/cli.md](docs/cli.md) and the `--help` text.
- Anything a developer sees (hook messages, `status`, the notice) should stay short, clear and honest.
- Prices in `src/shared/pricing.js` must cite the source and the date checked.
- Write plain English in docs and UI text: short sentences, no hype.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
