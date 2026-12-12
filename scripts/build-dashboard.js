// Build dashboard/ into dashboard/dist if the dashboard source exists. Always leaves dashboard/dist present
// (empty is fine: the server then serves its built-in placeholder page).
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = join(import.meta.dirname, '..');
const dash = join(root, 'dashboard');
const run = (args) => {
  const r = spawnSync('npm', args, { cwd: dash, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
if (existsSync(join(dash, 'package.json'))) {
  run([existsSync(join(dash, 'package-lock.json')) ? 'ci' : 'install', '--no-audit', '--no-fund']);
  run(['run', 'build']);
} else {
  console.log('build-dashboard: no dashboard/package.json, skipping (server will serve its placeholder page)');
}
mkdirSync(join(dash, 'dist'), { recursive: true });
