// `pacegate doctor`: explain what is (not) working on this machine.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { loadConfig } from './hook.js';
import { request } from './client.js';
import { configPath, installedPgDir, layout, managedDir, cacheDir } from './paths.js';
import { isPacegateCommand } from '../shared/managed-block.js';
import { queueFiles, usageDir } from './usage.js';
import { detectClaudeVersion, versionAtLeast } from './enroll.js';

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

export async function runDoctor(argv = [], { log = console.log } = {}) {
  const results = [];
  const add = (level, title, detail = '') => results.push({ level, title, detail });
  const pg = installedPgDir();
  const L = layout(pg ? join(pg, '..') : managedDir());
  const cfg = loadConfig();

  add('info', `Node ${process.version} at ${process.execPath}`);
  if (!cfg) {
    add('fail', 'Not enrolled', `No config at ${configPath()}. Run: sudo npx -y pacegate@2 enroll <server-url> <code>`);
  } else {
    add('ok', `Enrolled as ${cfg.user?.name} (${cfg.org_name}), device ${cfg.device_id}, ${cfg.strict ? 'strict (fail closed)' : 'guardrail (fail open)'}`);
    if (!existsSync(cfg.node_path)) add('fail', `Node used by the hooks is missing: ${cfg.node_path}`, 'Re-run enroll with the current Node (hooks fail open while this is broken, or block in strict mode).');
    else add('ok', `Hook runtime: ${cfg.node_path}`);
  }

  // managed settings file
  const ms = readJson(L.managedSettings);
  if (!ms) add(cfg ? 'fail' : 'info', `No readable ${L.managedSettings}`);
  else {
    const hookEvents = Object.entries(ms.hooks || {}).filter(([, gs]) => (gs || []).some((g) => (g.hooks || []).some((h) => isPacegateCommand(h.command, null)))).map(([e]) => e);
    add(hookEvents.length ? 'ok' : 'fail', `Managed hooks: ${hookEvents.join(', ') || 'none'}`);
    const missing = ['UserPromptSubmit', 'PreToolUse', 'Stop', 'SubagentStop'].filter((e) => !hookEvents.includes(e));
    if (hookEvents.length && missing.length) add('fail', `Missing Pacegate hooks: ${missing.join(', ')}`, 'Usage is metered by the Stop/SubagentStop hooks. Re-run enroll to repair.');
    if (ms.statusLine) add('info', `Managed statusLine ${isPacegateCommand(ms.statusLine.command, null) ? 'is Pacegate' : 'is not Pacegate'}`);
    if (ms.allowManagedHooksOnly) add('info', 'allowManagedHooksOnly is on: only managed hooks run (yours from Pacegate are managed).');
  }

  // other managed sources that can shadow ours
  if (existsSync(L.dropInDir)) {
    const files = readdirSync(L.dropInDir).filter((f) => f.endsWith('.json'));
    if (files.length) add('info', `Drop-in managed settings present: ${files.join(', ')}`, 'They merge with managed-settings.json; check they do not set disableAllHooks or allowManagedHooksOnly in a way that drops Pacegate.');
  }
  // Precedence: server-managed (claude.ai) > MDM > managed-settings file. Under the default "first-wins", Claude Code
  // uses only the highest-ranked source that delivers ANY policy key; the others are ignored as a whole.
  // So a claude.ai console policy (any key) silently drops Pacegate's hooks from the file, which stops both
  // enforcement and metering. https://code.claude.com/docs/en/managed-settings
  const CONTROL = new Set(['managedSourcesBehavior', 'wslInheritsWindowsSettings']);
  const hasPolicy = (o) => !!o && Object.keys(o).some((k) => !CONTROL.has(k));
  const higher = [];
  const remote = readJson(join(homedir(), '.claude', 'remote-settings.json'));
  if (hasPolicy(remote)) higher.push({ name: 'claude.ai server-managed settings', s: remote });
  if (process.platform === 'darwin') {
    for (const p of ['/Library/Managed Preferences/com.anthropic.claudecode.plist']) {
      if (existsSync(p)) higher.push({ name: `MDM profile (${p})`, s: null });
    }
  }
  for (const h of higher) {
    const merge = h.s?.managedSourcesBehavior === 'merge';
    if (merge) add('ok', `${h.name} present with managedSourcesBehavior "merge": Pacegate's hooks still apply`);
    else {
      add('fail', `${h.name} outrank this machine's managed-settings.json`,
        'Under the default "first-wins" behaviour Claude Code then ignores the managed settings FILE completely, including Pacegate\'s hooks, '
        + 'so budgets are neither metered nor enforced. Fix: add "managedSourcesBehavior": "merge" to that higher source (claude.ai admin console '
        + 'managed settings or the MDM profile) so the file\'s hooks are merged in, or deploy Pacegate\'s hook entries through that source.');
    }
    if (h.s?.disableAllHooks === true) add('fail', `${h.name} set disableAllHooks: Pacegate cannot meter or enforce`);
    if (!h.s) add('info', 'Could not read the MDM profile contents; check it for managedSourcesBehavior and disableAllHooks.');
  }

  // server
  if (cfg) {
    const h = await request('GET', `${cfg.server_url}/healthz`, { timeoutMs: 3000 });
    add(h.ok ? 'ok' : 'fail', `Server ${cfg.server_url}: ${h.ok ? `up (${h.json.version}, ${h.ms} ms)` : `unreachable (${h.error || `HTTP ${h.status}`})`}`);
    if (h.ok) {
      const me = await request('GET', `${cfg.server_url}/api/v1/me`, { token: cfg.device_token, timeoutMs: 3000 });
      if (!me.ok) add('fail', `Device token rejected: ${me.json?.message || me.error || me.status}`, 'Ask your admin for a new enroll code.');
      else {
        const t = me.json.device?.last_usage_at;
        add(t ? 'ok' : 'warn', t ? `Last usage report received ${t}` : 'The server has not received usage from this device yet', t ? '' : 'Start Claude Code and finish one prompt (usage is reported when a turn ends), then re-run doctor.');
      }
    }
    // hook latency
    const bin = join(L.app, 'bin', 'pacegate.js');
    if (existsSync(bin)) {
      const t0 = Date.now();
      const r = spawnSync(cfg.node_path || process.execPath, [bin, 'hook', 'tool'], { input: '{"session_id":"doctor","tool_name":"Read"}', encoding: 'utf8', timeout: 5000 });
      const ms = Date.now() - t0;
      add(r.status === 0 && ms < 2000 ? 'ok' : 'warn', `Hook round trip (PreToolUse): ${ms} ms, exit ${r.status}`);
    }
    const cache = join(cacheDir(), 'state.json');
    if (existsSync(cache)) add('info', `Decision cache: ${cache} (updated ${statSync(cache).mtime.toISOString()})`);
    const pending = queueFiles().length;
    const last = readJson(join(usageDir().root, 'last-flush.json'));
    if (pending) add('warn', `${pending} usage batch(es) waiting to be sent`, `They are retried after each turn.${last ? ` Last attempt ${last.at}.` : ''}`);
    else if (last) add('ok', `Usage queue empty (last report ${last.at})`);
  }

  const cv = detectClaudeVersion();
  if (!cv) add('warn', 'Claude Code not found on PATH');
  else {
    add(versionAtLeast(cv, '2.1.295') ? 'ok' : 'warn', `Claude Code ${cv}`, versionAtLeast(cv, '2.1.295') ? '' : 'Update to >= 2.1.295 for onFailure (strict mode) and >= 2.1.251 for model-switch rules.');
  }

  const sym = { ok: 'OK  ', warn: 'WARN', fail: 'FAIL', info: 'INFO' };
  if (argv.includes('--json')) log(JSON.stringify(results, null, 2));
  else for (const r of results) log(`${sym[r.level]} ${r.title}${r.detail ? `\n       ${r.detail}` : ''}`);
  if (results.some((r) => r.level === 'fail')) process.exitCode = 1;
  return results;
}
