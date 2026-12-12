// `pacegate admin <subcommand>`: account recovery, run on the server host (direct database access).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { hostname, userInfo } from 'node:os';
import { Db } from './db.js';
import { hashPassword, randomToken } from './auth.js';
import { dataDirFrom } from './index.js';

const USAGE = `Usage: pacegate admin reset-password <username> [--data ./data]

Run on the server host, against the same data directory the server uses (--data, else DATA_DIR, else ./data).
Docker: docker compose -f docker/compose.yml exec pacegate node bin/pacegate.js admin reset-password <username>
It sets a new random temporary password, signs that admin out everywhere and records the reset in the audit log.`;

/**
 * Reset an admin's password directly in the database. Returns { username, password }.
 * The caller prints it; nothing else ever sees it. Safe while the server runs (SQLite WAL + busy timeout).
 */
export async function resetAdminPassword(db, username, { password = null, actor = 'server host' } = {}) {
  const a = db.get('SELECT id, username FROM admins WHERE username = ?', username);
  if (!a) {
    const names = db.all('SELECT username FROM admins ORDER BY id').map((r) => r.username);
    const err = new Error(`No admin named "${username}".${names.length ? ` Admins: ${names.join(', ')}` : ' There are no admins yet: open /setup.'}`);
    err.code = 'not_found';
    throw err;
  }
  const pw = password || randomToken(15); // 20 base64url chars, 120 bits
  const hash = await hashPassword(pw);
  db.tx(() => {
    db.run('UPDATE admins SET password_hash = ? WHERE id = ?', hash, a.id);
    db.run('DELETE FROM admin_sessions WHERE admin_id = ?', a.id);
    db.run('INSERT INTO audit(ts, admin_id, admin_username, action, target, details, ip) VALUES (?,?,?,?,?,?,?)',
      Date.now(), null, 'server host (CLI)', 'admin.password_reset', String(a.id), JSON.stringify({ username: a.username, via: 'cli', by: actor }), null);
  });
  return { username: a.username, password: pw };
}

export async function runAdminCli(argv = [], env = process.env) {
  const [sub, username] = argv.filter((x, i) => !x.startsWith('--') && !(i > 0 && argv[i - 1] === '--data'));
  if (sub !== 'reset-password' || !username) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  const dataDir = dataDirFrom(argv, env);
  const file = join(dataDir, 'pacegate.db');
  if (!existsSync(file)) {
    console.error(`No Pacegate database at ${file}. Pass the server's data directory with --data.`);
    process.exitCode = 1;
    return;
  }
  const db = new Db(file);
  try {
    let actor = 'server host';
    try { actor = `${userInfo().username}@${hostname()}`; } catch { /* keep default */ }
    const r = await resetAdminPassword(db, username, { actor });
    console.log(`New temporary password for admin "${r.username}":\n\n  ${r.password}\n`);
    console.log('Sign in with it, then change it under Settings, Admins. All of this admin\'s sessions were signed out,');
    console.log('and the reset is in the audit log. If sign-in is rate limited after failed attempts, wait 15 minutes or restart the server.');
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
