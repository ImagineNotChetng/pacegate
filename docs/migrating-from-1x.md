# Migrating from claude-code-limiter 1.x

Pacegate 2.0 is the successor of `claude-code-limiter` (npm `@howincodes/claude-code-limiter` and `@howincodes/claude-code-limiter-server`). It is a rebuild, not an in-place upgrade:

- **Nothing is migrated.** 1.x counted prompts and "credits"; 2.0 meters token counts and estimated cost per Claude reply. Old usage data has no equivalent, so you start fresh.
- **Account sharing is gone.** 1.x was marketed for sharing one subscription between several people, which Anthropic's terms do not allow. 2.0 is for teams where every developer has their own seat or a company credential. If you used 1.x to share one account, Pacegate is not a replacement for that, and you should stop sharing the account.
- **New names.** Package `pacegate`, command `pacegate`, Docker image `ghcr.io/farisbasha/pacegate`, repository `farisbasha/pacegate` (the old URL redirects).

## What changed

| 1.x | 2.0 |
|---|---|
| Prompt counts per model, and "credits" with weights (opus 10, sonnet 3, haiku 1) | Budgets in estimated USD or tokens, per day, week or month, for a developer, a team or the whole organization |
| Per-model prompt limits | Model allow-lists per developer or team, plus budgets |
| "Kill switch" that ran `claude auth logout` | **Pause** with a message: prompts are blocked, nobody is logged out, credentials are never touched |
| Setup required a logged-in claude.ai account and refused API-key, Bedrock and Vertex users | Works with Team and Enterprise seats, Console and company API keys, Bedrock and Vertex |
| Install code `CLM-<name>-<hex>`, never expired, gave a permanent shared token | Enrollment code `PG-...`: random, single use, valid 24 hours; each device gets its own revocable token, stored hashed |
| `sudo npx @howincodes/claude-code-limiter setup --code ... --server ...` | `sudo npx -y pacegate@2 enroll <server-url> <code>` |
| `allowManagedHooksOnly: true` always, plus a root watchdog (launchd, systemd, scheduled task) restoring files every 5 minutes | Only Pacegate's hook entries are added. No watchdog. Opt-in strict mode (`--strict`) is shown to the developer. |
| Overwrote the existing `SessionStart`, `UserPromptSubmit`, `Stop` and `PreToolUse` managed hooks | Merges with existing managed settings and removes only its own entries on uninstall |
| Separate CLI and server packages, Express, `better-sqlite3`, port 3000, dashboard at `/dashboard` | One package with zero runtime dependencies, `node:sqlite`, port 8787, dashboard at `/` |
| Single shared admin password (default `changeme` in compose) | Admin accounts with hashed passwords, rate-limited sign-in, audit log |
| Unauthenticated WebSocket live feed | Live feed (server-sent events) for signed-in admins only |
| Hook config could be redirected with an environment variable | Config is read from a fixed location only |

## Step by step

### 1. Remove 1.x from every developer machine

Do this **before** enrolling Pacegate: the 1.x watchdog restores its own files every 5 minutes.

First, if the machine's `managed-settings.json` has hooks of your own, make a copy. 1.x uninstall deletes the **entire** `SessionStart`, `UserPromptSubmit`, `Stop` and `PreToolUse` keys (not just its own entries), removes `allowManagedHooksOnly`, and deletes the whole file if 1.x created it.

```sh
# macOS
sudo cp "/Library/Application Support/ClaudeCode/managed-settings.json" ~/managed-settings.before-pacegate.json
# Linux
sudo cp /etc/claude-code/managed-settings.json ~/managed-settings.before-pacegate.json
```

Then run the 1.x uninstaller:

```sh
sudo npx @howincodes/claude-code-limiter uninstall      # macOS / Linux
npx @howincodes/claude-code-limiter uninstall           # Windows, Administrator terminal
```

It asks for confirmation; answer `y`. 1.x ignores `--yes`, so this step can't be fully unattended. It removes the watchdog, the `limiter/` and `.backup/` folders in the managed settings folder, and its hooks.

Afterwards, put back any hooks of your own that you copied.

<details>
<summary>If the 1.x uninstaller doesn't work: remove it by hand</summary>

macOS:

```sh
sudo launchctl unload /Library/LaunchDaemons/com.claude-limiter.watchdog.plist
sudo rm /Library/LaunchDaemons/com.claude-limiter.watchdog.plist
sudo rm -r "/Library/Application Support/ClaudeCode/limiter"
sudo rm -r "/Library/Application Support/ClaudeCode/.backup"
```

Linux:

```sh
sudo systemctl disable --now claude-limiter-watchdog.timer
sudo rm /etc/systemd/system/claude-limiter-watchdog.service /etc/systemd/system/claude-limiter-watchdog.timer
sudo systemctl daemon-reload
sudo rm -r /etc/claude-code/limiter
sudo rm -r /etc/claude-code/.backup
```

Windows (Administrator PowerShell):

```powershell
schtasks /delete /tn "ClaudeLimiterWatchdog" /f
Remove-Item -Recurse -Force "C:\Program Files\ClaudeCode\limiter", "C:\Program Files\ClaudeCode\.backup"
```

Then edit `managed-settings.json` in the same folder: remove the hook entries whose command points into the `limiter` folder (`limiter/hook.js`), and remove `allowManagedHooksOnly` and `_readme` if 1.x added them.

</details>

### 2. Stop the 1.x server

For example `docker rm -f claude-limiter`, or stop the `claude-limiter-server` process. Keep its database only if you want the old numbers for reference; Pacegate can't import it.

### 3. Start Pacegate 2.0

Follow the [quick start](../README.md#quick-start-about-5-minutes) or [install.md](install.md). Recreate developers, teams and budgets in the dashboard. Rough translations:

- A daily prompt limit becomes a daily USD budget. Look at a few days of real usage in the dashboard before you pick the number.
- "Credits" become a USD or token budget.
- "Only Sonnet and Haiku" becomes a model rule: `sonnet`, `haiku`.
- A killed user becomes a paused developer.

### 4. Enroll each machine

Generate a code per developer in **Enroll devices** and run:

```sh
sudo npx -y pacegate@2 enroll https://pacegate.example.com PG-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX
```

Then, as the developer, run `pacegate doctor`. A `FAIL` about a higher managed source means your organization's claude.ai or MDM settings override the file; see [troubleshooting.md](troubleshooting.md#higher-managed-source).

## FAQ

**Can I keep using 1.x?**
It still works as before, but it is no longer maintained, and the account-sharing use it was built for breaks Anthropic's terms. The old npm packages will be deprecated with a pointer to `pacegate`.

**Is `allowManagedHooksOnly` still set?**
No. 1.x set it, which also turned off developers' own hooks and status lines. Pacegate never sets it. If you want it, add it to your managed settings yourself.

**Where did the watchdog go?**
It was removed. On company-managed machines, use your MDM to keep managed settings in place, and use `--strict` if you want Claude Code to stop working when Pacegate can't reach its server.
