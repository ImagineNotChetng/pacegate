// `pacegate uninstall [--yes]`: remove only what Pacegate added, restore previous values.
import { existsSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { layout, managedDir } from './paths.js';
import { readJsonFile, writeJsonAtomic, requireAdmin, parseArgs, removeShim } from './enroll.js';
import { unmergeManaged } from './managed-settings.js';

export async function runUninstall(argv, { log = console.log } = {}) {
  const opts = parseArgs(argv);
  const L = layout(opts.managedDir || managedDir());
  requireAdmin(L.base, !!opts.managedDir);
  const manifest = readJsonFile(L.manifest);
  const current = readJsonFile(L.managedSettings);
  if (!manifest && !existsSync(L.pg)) { log('Pacegate is not installed on this machine.'); return { removed: false }; }
  if (!opts.yes && process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ok = /^y(es)?$/i.test((await rl.question(`Remove Pacegate hooks, status line and telemetry settings from ${L.managedSettings}? [y/N] `)).trim());
    rl.close();
    if (!ok) { log('Cancelled.'); process.exitCode = 1; return { removed: false }; }
  }
  if (current) {
    const restored = unmergeManaged(current, manifest || { env_prev: {} });
    if (restored === null) rmSync(L.managedSettings, { force: true });
    else writeJsonAtomic(L.managedSettings, restored, 0o644);
  }
  rmSync(L.pg, { recursive: true, force: true });
  if (manifest?.shim) removeShim(manifest.shim);
  log(`Pacegate removed from this machine. ${current ? `Restored ${L.managedSettings}.` : ''}
Ask your admin to revoke this device in the Pacegate dashboard (Devices). The per-user cache can be deleted from your user cache folder (pacegate).`);
  return { removed: true };
}
