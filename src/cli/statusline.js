// Claude Code statusLine command: "<existing status line> | $3.20 / $10 today · 68% week (est.)".
// No network on the hot path: reads the cache and triggers a detached refresh when stale.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { loadConfig, readCache, writeCache, spawnRefresh } from './hook.js';
import { isPacegateCommand } from '../shared/managed-block.js';
import { configPath } from './paths.js';

const STALE_MS = 30_000;

function readStdinSync() {
  try { return readFileSync(0, 'utf8'); } catch { return ''; }
}

function passthroughCommand() {
  // 1) a managed statusLine we wrapped at enroll time, 2) the developer's own user-level statusLine
  try {
    const manifest = JSON.parse(readFileSync(join(configPath(), '..', 'install.json'), 'utf8'));
    if (manifest.statusline_prev?.command) return manifest.statusline_prev.command;
  } catch { /* none */ }
  try {
    const user = JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8'));
    const cmd = user?.statusLine?.command;
    if (cmd && !isPacegateCommand(cmd, null)) return cmd;
  } catch { /* none */ }
  return null;
}

export function segment(cache, now = Date.now()) {
  const d = cache.decision;
  if (!d) return 'Pacegate: waiting for server';
  const age = cache.fetched_at ? now - cache.fetched_at : Infinity;
  let s = d.statusline || '';
  if (d.status === 'paused') s = 'Pacegate: PAUSED by admin';
  else if (d.tool_decision === 'block') s = `${s} · LIMIT REACHED`;
  if (age > 10 * 60_000) s += ' · offline';
  return s;
}

export async function runStatusline() {
  const stdin = readStdinSync();
  const cfg = loadConfig();
  const parts = [];
  const cmd = passthroughCommand();
  if (cmd) {
    const r = spawnSync(cmd, { shell: true, input: stdin, encoding: 'utf8', timeout: 1500, windowsHide: true });
    const line = (r.stdout || '').split('\n').filter(Boolean)[0];
    if (line) parts.push(line);
  }
  if (cfg) {
    const cache = readCache();
    parts.push(segment(cache));
    const now = Date.now();
    if ((!cache.fetched_at || now - cache.fetched_at > STALE_MS) && (!cache.refresh_started_at || now - cache.refresh_started_at > STALE_MS)) {
      cache.refresh_started_at = now;
      writeCache(cache);
      spawnRefresh();
    }
  }
  process.stdout.write(parts.join(' | ') + '\n');
}
