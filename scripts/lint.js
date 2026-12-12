// Zero-dependency lint: syntax check every JS file and flag a few banned patterns.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = join(import.meta.dirname, '..');
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    if (['node_modules', '.git', 'dashboard', 'data'].includes(f)) continue;
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p);
  }
};
for (const d of ['bin', 'src', 'test', 'scripts']) walk(join(root, d));

const banned = [
  [/auth\s+logout/, 'never log a developer out of Claude'],
  [/console\.log\(.*device_token/, 'never print device tokens'],
  [/Access-Control-Allow-Origin/, 'no CORS: same-origin only'],
  [/\bdebugger\b/, 'debugger statement'],
];
let bad = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { bad++; console.error(r.stderr); }
  if (f.includes(`${join('scripts', 'lint.js')}`)) continue;
  const text = readFileSync(f, 'utf8');
  for (const [re, why] of banned) if (re.test(text)) { bad++; console.error(`${relative(root, f)}: ${why}`); }
}
console.log(`lint: ${files.length} files, ${bad} problems`);
process.exit(bad ? 1 : 0);
