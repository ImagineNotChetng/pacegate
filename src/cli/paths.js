// Fixed per-OS locations. No environment-variable overrides for config (a developer could point the hook elsewhere).
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

export function managedDir(platform = process.platform) {
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode';
  if (platform === 'win32') return 'C:\\Program Files\\ClaudeCode';
  return '/etc/claude-code';
}

export function layout(baseDir = managedDir()) {
  const pg = join(baseDir, 'pacegate');
  return {
    base: baseDir,
    managedSettings: join(baseDir, 'managed-settings.json'),
    dropInDir: join(baseDir, 'managed-settings.d'),
    pg,
    app: join(pg, 'app'),
    bin: join(pg, 'app', 'bin', 'pacegate.js'),
    config: join(pg, 'config.json'),
    manifest: join(pg, 'install.json'),
    backups: join(pg, 'backup'),
  };
}

/** Install dir of the running copy: <pg>/app/bin/pacegate.js -> <pg>. null if this copy is not an installed one. */
export function installedPgDir() {
  const here = dirname(fileURLToPath(import.meta.url)); // <app>/src/cli
  const pg = join(here, '..', '..', '..');
  return existsSync(join(pg, 'config.json')) && existsSync(join(pg, 'app')) ? pg : null;
}

/** Config file used by hook/statusline/status: the installed copy's own, else the fixed OS location. */
export function configPath() {
  const pg = installedPgDir();
  return pg ? join(pg, 'config.json') : layout().config;
}

/** Per-user writable cache. Fixed under the home directory (env not consulted except LOCALAPPDATA on Windows). */
export function cacheDir(platform = process.platform) {
  const home = homedir();
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'pacegate');
  if (platform === 'win32') return join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'pacegate');
  return join(home, '.cache', 'pacegate');
}
