# Installing Pacegate

Pacegate has two parts:

1. **The server**: API, dashboard and SQLite database, in one process. Run it once for the whole team.
2. **The developer machines**: `pacegate enroll` adds Claude Code hooks to each machine's managed settings.

Contents:

- [Server](#server)
  - [Docker](#docker)
  - [Docker Compose with HTTPS (Caddy)](#docker-compose-with-https-caddy)
  - [npm / Node.js](#npm--nodejs)
  - [Behind your own reverse proxy](#behind-your-own-reverse-proxy)
  - [First-run setup](#first-run-setup)
  - [Backups and upgrades](#backups-and-upgrades)
- [Developer machines](#developer-machines)
  - [macOS and Linux](#macos-and-linux)
  - [Windows](#windows)
  - [What enrollment changes](#what-enrollment-changes)
  - [Rolling out with MDM](#rolling-out-with-mdm)
  - [Organizations that already use managed settings](#organizations-that-already-use-managed-settings)
- [Uninstalling](#uninstalling)

---

## Server

Requirements: Docker, **or** Node.js 22.5 or later (the server uses Node's built-in `node:sqlite`; on Node 22.5 to 22.12 Pacegate turns on the `--experimental-sqlite` flag for you). Every developer machine must be able to reach the server's URL.

Use HTTPS for anything other than a local test. Device tokens and usage metadata travel to the server, and `pacegate enroll` warns when the URL is plain `http` and not `localhost`.

### Docker

```sh
docker run -d --name pacegate --restart unless-stopped \
  -p 8787:8787 -v pacegate-data:/data \
  -e ADMIN_PASSWORD='choose-a-long-password' \
  ghcr.io/farisbasha/pacegate:2
```

- The image runs as the unprivileged `node` user and stores its database in the `/data` volume (`/data/pacegate.db`).
- It has a built-in health check against `/healthz`.
- `ADMIN_PASSWORD` creates an admin named `admin` (or `ADMIN_USERNAME`) the first time the server starts with an empty database. It must be at least 10 characters. Once an admin exists, the variable is ignored, so changing it later does nothing. Change passwords in the dashboard, or see [Resetting a lost admin password](troubleshooting.md#lost-admin-password).
- Without `ADMIN_PASSWORD`, read the setup token from the log (`docker logs pacegate`) and open `/setup`. See [First-run setup](#first-run-setup).

### Docker Compose with HTTPS (Caddy)

The repository ships `docker/compose.yml` and `docker/Caddyfile`. Caddy gets and renews a certificate automatically. Point a DNS name at the host and open ports 80 and 443 first.

```sh
git clone https://github.com/farisbasha/pacegate.git
cd pacegate

# Plain HTTP on port 8787 (local network or testing)
ADMIN_PASSWORD='choose-a-long-password' docker compose -f docker/compose.yml up -d

# HTTPS on https://pacegate.example.com
DOMAIN=pacegate.example.com PACEGATE_TRUST_PROXY=1 PACEGATE_PORT=127.0.0.1:8787 \
ADMIN_PASSWORD='choose-a-long-password' \
docker compose -f docker/compose.yml --profile https up -d
```

- `PACEGATE_PORT=127.0.0.1:8787` publishes the Pacegate port on localhost only, so Caddy is the only way in from outside.
- `PACEGATE_TRUST_PROXY=1` makes the server trust `X-Forwarded-For` and `X-Forwarded-Proto` from Caddy (for login rate limits and the `Secure` cookie flag). Set it **only** when the proxy is the only way to reach the server; otherwise clients could spoof their IP address.
- Caddy is configured to keep the dashboard's live feed (server-sent events) streaming.
- Without `ADMIN_PASSWORD`, read the setup token with `docker compose -f docker/compose.yml logs pacegate`.

### npm / Node.js

```sh
ADMIN_PASSWORD='choose-a-long-password' npx pacegate@2 server --port 8787 --data /var/lib/pacegate
```

| Flag | Environment variable | Default |
|---|---|---|
| `--port` | `PORT` | `8787` |
| `--host` | `HOST` | `0.0.0.0` |
| `--data` | `DATA_DIR` | `./data` in the **current directory** |

Flags win over environment variables. Pass `--data` (or `DATA_DIR`) explicitly so the database does not end up wherever you happened to start the server. Run it under a service manager (systemd, launchd, pm2) so it restarts on reboot.

Other environment variables:

| Variable | Meaning |
|---|---|
| `ADMIN_PASSWORD`, `ADMIN_USERNAME` | Create the first admin non-interactively (see above). Username defaults to `admin`. |
| `PACEGATE_TRUST_PROXY=1` | Trust `X-Forwarded-*` headers from a reverse proxy. Off by default. |
| `PACEGATE_SECURE_COOKIE=1` | Always set the `Secure` flag on the session cookie. Without it, the flag is set when the request arrived over HTTPS (directly, or via a trusted proxy). |
| `PACEGATE_METRICS=0` | Turn off `/metrics` (it answers 404). |
| `PACEGATE_METRICS_TOKEN` | Lets Prometheus read `/metrics` with `Authorization: Bearer <token>`. Otherwise `/metrics` needs an admin session. |
| `PACEGATE_DASHBOARD_DIR` | Serve the dashboard from another directory (development only). |

### Behind your own reverse proxy

Any proxy works (nginx, Traefik, a cloud load balancer). Two things matter:

1. **Don't buffer `/api/live`.** It is a server-sent events stream. In nginx, set `proxy_buffering off;` for that location.
2. **Trust the proxy only if it is the only way in:** set `PACEGATE_TRUST_PROXY=1` and bind Pacegate to localhost or a private network.

Caching needs no setup: the server sends `index.html` with `Cache-Control: no-cache` and an `ETag` (a cheap 304 on each page load, so a new version shows up at once), and the hashed files under `/assets/` as immutable. Keep those headers if your proxy or CDN caches.

Then, in **Settings → Organization**, set **Public server URL** to the public `https://` address. That URL goes into the enroll commands the dashboard shows. When it is empty, the dashboard uses the address you opened it with.

### First-run setup

On the first start with an empty database:

- **With `ADMIN_PASSWORD`:** the admin account exists. Sign in. The dashboard shows a banner until you confirm, in **Settings**, that every developer you enroll has their own Claude seat or uses a company-owned credential.
- **Without it:** the log shows a line like
  `First-run setup: open http://localhost:8787/setup and enter this setup token: ...`.
  The setup page asks for the token, an admin username and password (10 characters or more), the organization name and timezone, and the same licensing confirmation.

Then:

1. **Settings → Organization:** set the timezone. Daily, weekly and monthly budgets reset at midnight in this timezone; weeks start on Monday.
2. **Developers:** add each developer (name, optional email, team).
3. **Budgets:** add limits for the organization, a team or a developer. See [configuration.md](configuration.md#budgets).
4. **Enroll devices:** generate an enrollment code per developer and run the command on their machine.

### Backups and upgrades

- All state is in one SQLite file: `<data>/pacegate.db` (plus `-wal` and `-shm` files while the server runs). Back up the data directory or volume. For a consistent copy while the server is running, use `sqlite3 pacegate.db ".backup backup.db"`, or stop the server first.
- **Upgrade:** pull the new image (`docker compose -f docker/compose.yml pull && docker compose -f docker/compose.yml up -d`) or run the new npm version. Database migrations run automatically at start.
- Developer machines run the copy of the CLI that was installed at enrollment. To update them, run `enroll` again with a new code.

---

## Developer machines

Requirements:

- **Node.js 22.5 or later**, installed for the machine (not only inside one user's version manager, see the note below).
- **Admin rights**, because Claude Code reads managed settings from a system folder.
- **Claude Code** 2.1.251 or later for model-switch rules; 2.1.295 or later for strict mode to also cover hook crashes (`onFailure`). Older versions still get budgets and usage.

Enroll only machines your organization manages, for developers who have their own seat or a company credential. Tell developers first; see [privacy.md](privacy.md#notice-for-developers).

### macOS and Linux

```sh
sudo npx -y pacegate@2 enroll https://pacegate.example.com PG-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX
```

Options:

| Option | Effect |
|---|---|
| `--yes`, `-y` | Don't ask for confirmation (for scripts and MDM). |
| `--strict` | Fail closed: if the server can't be reached, prompts are blocked (after a 5-minute grace period), and crashed or timed-out hooks block too. Shown to the developer. |
| `--statusline` | Add a status line segment with today's usage. An existing managed status line is kept and shown first. |

> **Node version managers (nvm, fnm, asdf):** `sudo` usually can't see a Node.js that lives in your home folder, so `sudo npx` fails with "command not found". Either install Node.js system-wide (from nodejs.org, Homebrew or your distribution), or pass your PATH through: `sudo env "PATH=$PATH" npx -y pacegate@2 enroll ...`. The hooks keep using the exact Node.js that ran `enroll`. If you later remove that Node.js version, the hooks stop working until you enroll again; `pacegate doctor` reports this.

After enrolling:

- Restart Claude Code (it reads managed settings at start).
- Run `pacegate status` and `pacegate doctor` **as the developer, without sudo**. Both read files in the developer's own home folder.

### Windows

Open **Terminal (Admin)** or PowerShell as Administrator:

```powershell
npx -y pacegate@2 enroll https://pacegate.example.com PG-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX
```

Windows has no `pacegate` command on the PATH after enrolling. Developers use `npx -y pacegate@2 status` and `npx -y pacegate@2 doctor`.

### What enrollment changes

| Platform | Managed settings file | Pacegate files |
|---|---|---|
| macOS | `/Library/Application Support/ClaudeCode/managed-settings.json` | `/Library/Application Support/ClaudeCode/pacegate/` |
| Linux | `/etc/claude-code/managed-settings.json` | `/etc/claude-code/pacegate/` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` | `C:\Program Files\ClaudeCode\pacegate\` |

1. Registers the machine with the server using the one-time code, and receives a device token.
2. Copies the Pacegate CLI (no server code) into `pacegate/app/`, so hooks never depend on an `npx` cache.
3. Writes `pacegate/config.json`: server URL, device id and token, developer name, mode, and the absolute path of Node.js. This file is readable by local users because the hooks run as the developer. The token is scoped to this device and can be revoked in the dashboard.
4. Backs up an existing `managed-settings.json` to `pacegate/backup/` (first enrollment only).
5. Adds Pacegate's hook entries to `managed-settings.json`. All other keys and hooks are kept. It writes no `env` values and no telemetry settings, and adds a `statusLine` only with `--statusline`.

   | Hook | Runs | Purpose |
   |---|---|---|
   | `SessionStart` | `pacegate hook session-start` | Shows the monitoring notice (once per notice text) and any warning; records the session model |
   | `UserPromptSubmit` | `pacegate hook prompt` | Allow, warn or block the prompt |
   | `PreToolUse` (all tools) | `pacegate hook tool` | Deny tool calls when paused or over a hard budget |
   | `PreModelSwitch` | `pacegate hook model-switch` | Refuse disallowed models (left out for Claude Code older than 2.1.251) |
   | `Stop`, `SubagentStop`, `PreCompact`, `SessionEnd` | `pacegate hook usage` | Report token counts in the background |

   Each hook has a 5-second timeout. In strict mode, the prompt, tool and model-switch hooks also get `"onFailure": "block"`.
6. Records what it added in `pacegate/install.json`, so `uninstall` can remove exactly that.
7. On macOS and Linux, writes a small `/usr/local/bin/pacegate` script that runs the installed copy. It never overwrites a file it did not write.

Per-user files are created later, when Claude Code runs the hooks: a decision cache and the usage queue in `~/Library/Caches/pacegate` (macOS), `~/.cache/pacegate` (Linux) or `%LOCALAPPDATA%\pacegate` (Windows).

Re-running `enroll` (with a new code) is safe: it replaces Pacegate's own entries and keeps everything else.

### Rolling out with MDM

Enrollment codes are **per developer, single use, and valid for 24 hours**. There is no fleet-wide code: each machine is tied to one developer. Generate the code in **Enroll devices**, then pass it to your MDM job as a parameter. Run the job as root or SYSTEM, with `--yes`.

The dashboard's **Enroll devices** page also shows the exact hook block Pacegate writes (with `<NODE>` and `<PACEGATE_BIN>` placeholders), for review or for deploying through a higher-ranked source.

These snippets follow the documented paths but have not been tested in every MDM product. Try them on one machine first.

**Jamf Pro (macOS).** Add a script, set parameter 4 to the server URL and parameter 5 to the developer's code, and scope the policy to that developer's computer:

```sh
#!/bin/sh
# Pacegate enrollment. Jamf runs scripts as root.
# $4 = server URL (https://pacegate.example.com), $5 = enrollment code for this machine's developer
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"   # where Node.js lives (Homebrew or nodejs.org)
npx -y pacegate@2 enroll "$4" "$5" --yes
```

**Microsoft Intune (Windows).** Add a PowerShell platform script (run as SYSTEM, 64-bit PowerShell), assigned to that developer's device:

```powershell
# Pacegate enrollment. Replace the URL and the developer's code.
& "$env:ProgramFiles\nodejs\npx.cmd" -y pacegate@2 enroll https://pacegate.example.com PG-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX --yes
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

**Linux (Ansible, Salt, shell):**

```sh
sudo npx -y pacegate@2 enroll https://pacegate.example.com "$PACEGATE_CODE" --yes
```

Notes:

- When the job runs as root or SYSTEM without `sudo`, the dashboard records the OS user as `root` or `SYSTEM`, and the Claude Code version may show as unknown. Both are informational only.
- `enroll` exits with a non-zero status on failure (bad or expired code, unreachable server, no admin rights), so MDM reports it as failed.
- If the job also deploys a `com.anthropic.claudecode` configuration profile, read the next section.

### Organizations that already use managed settings

Claude Code reads policy from several admin sources. By default (`"managedSourcesBehavior": "first-wins"`), only the **highest-ranked** source that delivers any policy applies, and the others are ignored as a whole:

1. claude.ai server-managed settings (Team and Enterprise admin console)
2. MDM: the `com.anthropic.claudecode` configuration profile on macOS, or the `HKLM\SOFTWARE\Policies\ClaudeCode` registry value on Windows
3. the `managed-settings.json` file, where Pacegate writes its hooks

So if your organization uses the admin console or an MDM profile for **any** Claude Code setting, Claude Code ignores the file, including Pacegate's hooks. Nothing is metered or enforced. Two fixes:

- **Recommended:** add `"managedSourcesBehavior": "merge"` to the higher source. Claude Code then merges the file's hooks in. Only do this if every lower source on those machines is under your control.
- Or copy Pacegate's hook block (from **Enroll devices**, with the placeholders replaced by the real paths) into the higher source. The console asks developers to approve hooks it delivers. You still need to run `enroll` on each machine for the device token and runtime.

`pacegate doctor` reports this as a FAIL. It reads `~/.claude/remote-settings.json` for console settings and checks for a macOS MDM profile. It cannot see MDM settings on Windows or Linux, so check those yourself. Reference: [Claude Code managed settings](https://code.claude.com/docs/en/managed-settings).

Two more settings to know about:

- `allowManagedHooksOnly`: if you set it, only managed hooks run. Pacegate's hooks are managed, so they still run, but developers' own hooks and status lines stop working. Pacegate never sets it.
- `disableAllHooks` in a managed source turns Pacegate off.

---

## Uninstalling

**A developer machine** (with admin rights):

```sh
sudo pacegate uninstall          # macOS / Linux, using the installed command
sudo npx -y pacegate@2 uninstall # works too, on any platform (Windows: Administrator terminal, no sudo)
```

Uninstall removes only Pacegate's hook entries (and its status line, putting back the one that was there before), deletes the `pacegate/` folder and the `/usr/local/bin/pacegate` script, and keeps every other setting. If the managed settings file did not exist before Pacegate and nothing else is left in it, the file is removed. Add `--yes` to skip the confirmation; it is required in scripts and MDM, where there is no terminal (without it nothing is changed).

Then:

- **Revoke the device** in the dashboard (the developer's page, **Devices**). This stops its token.
- Optionally delete the per-user cache folder (`~/Library/Caches/pacegate`, `~/.cache/pacegate` or `%LOCALAPPDATA%\pacegate`).

**The server:** stop the container or process and delete the data volume or directory. That removes all data.
