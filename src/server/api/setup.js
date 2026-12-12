// First-run setup + admin authentication.
import { HttpError } from '../http.js';
import { hashPassword, verifyPassword, createSession, sessionCookie, clearCookie, safeEqual, RateLimiter } from '../auth.js';
import { parse } from '../../shared/schema.js';
import { isValidTimeZone } from '../../shared/windows.js';
import { audit } from './util.js';

const USERNAME = { type: 'string', required: true, min: 2, maxLen: 64, pattern: /^[A-Za-z0-9._@-]+$/ };
const PASSWORD = { type: 'string', required: true, min: 10, maxLen: 200, trim: false };

export default function register(r, ctx) {
  const { db } = ctx;
  const loginLimiter = new RateLimiter(5, 15 * 60_000);
  const setupLimiter = new RateLimiter(10, 15 * 60_000);

  r.get('/api/setup/status', () => ({
    needs_setup: !!ctx.setupToken && !db.get('SELECT 1 AS x FROM admins LIMIT 1'),
    setup_mode: ctx.setupMode || 'token',
  }), { auth: 'none' });

  r.post('/api/setup', async (req, res, { body }) => {
    if (!ctx.setupToken || db.get('SELECT 1 AS x FROM admins LIMIT 1')) throw new HttpError(409, 'conflict', 'Setup is already complete');
    const wait = setupLimiter.blocked(req.ip);
    if (wait) throw new HttpError(429, 'rate_limited', 'Too many attempts', { retryAfter: wait });
    const v = parse({
      setup_token: { type: 'string', required: true, maxLen: 200 },
      username: USERNAME, password: PASSWORD,
      org_name: { type: 'string', required: true, min: 1, maxLen: 100 },
      timezone: { type: 'string', required: true, check: (t) => (isValidTimeZone(t) ? null : 'is not a valid IANA timezone') },
      licensed_confirm: { type: 'bool', required: true, check: (b) => (b ? null : 'must be confirmed') },
    }, body);
    if (!safeEqual(v.setup_token, ctx.setupToken)) {
      setupLimiter.hit(req.ip);
      throw new HttpError(401, 'unauthorized', 'Wrong setup token (see the server log)');
    }
    const now = new Date().toISOString();
    const hash = await hashPassword(v.password);
    const admin = db.tx(() => {
      const r2 = db.run('INSERT INTO admins(username, password_hash, created_at, last_login_at) VALUES (?,?,?,?)', v.username, hash, now, now);
      db.updateSettings({ org_name: v.org_name, timezone: v.timezone, licensed_confirmed_at: now });
      return { id: Number(r2.lastInsertRowid), username: v.username, created_at: now, last_login_at: now };
    });
    ctx.setupToken = null;
    audit(ctx, req, admin, 'setup.complete', null, { org_name: v.org_name, timezone: v.timezone });
    res.setHeader('Set-Cookie', sessionCookie(createSession(db, admin.id), req.https));
    res.statusCode = 201;
    return { admin };
  }, { auth: 'none', status: 201 });

  r.post('/api/auth/login', async (req, res, { body }) => {
    const v = parse({ username: { type: 'string', required: true, maxLen: 64 }, password: { type: 'string', required: true, maxLen: 200, trim: false } }, body);
    const keys = [`ip:${req.ip}`, `u:${v.username.toLowerCase()}`];
    const wait = Math.max(...keys.map((k) => loginLimiter.blocked(k)));
    if (wait) throw new HttpError(429, 'rate_limited', 'Too many failed sign-ins. Try again later.', { retryAfter: wait });
    const row = db.get('SELECT * FROM admins WHERE username = ?', v.username);
    // Always run scrypt to keep timing similar for unknown users.
    const ok = await verifyPassword(v.password, row?.password_hash || 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
    if (!row || !ok) {
      keys.forEach((k) => loginLimiter.hit(k));
      audit(ctx, req, null, 'login.failure', v.username);
      throw new HttpError(401, 'unauthorized', 'Wrong username or password');
    }
    keys.forEach((k) => loginLimiter.reset(k));
    const now = new Date().toISOString();
    db.run('UPDATE admins SET last_login_at = ? WHERE id = ?', now, row.id);
    const admin = { id: row.id, username: row.username, created_at: row.created_at, last_login_at: now };
    audit(ctx, req, admin, 'login.success');
    res.setHeader('Set-Cookie', sessionCookie(createSession(db, row.id), req.https));
    return { admin };
  }, { auth: 'none' });

  r.post('/api/auth/logout', (req, res) => {
    if (req.sessionTokenHash) db.run('DELETE FROM admin_sessions WHERE token_hash = ?', req.sessionTokenHash);
    res.setHeader('Set-Cookie', clearCookie(req.https));
    return undefined;
  });

  r.get('/api/auth/me', (req, res, { admin }) => ({ admin, settings: db.settings() }));

  r.post('/api/auth/password', async (req, res, { admin, body }) => {
    const v = parse({ current_password: { type: 'string', required: true, maxLen: 200, trim: false }, new_password: PASSWORD }, body);
    const row = db.get('SELECT password_hash FROM admins WHERE id = ?', admin.id);
    if (!(await verifyPassword(v.current_password, row.password_hash))) throw new HttpError(401, 'unauthorized', 'Current password is wrong');
    db.run('UPDATE admins SET password_hash = ? WHERE id = ?', await hashPassword(v.new_password), admin.id);
    db.run('DELETE FROM admin_sessions WHERE admin_id = ? AND token_hash != ?', admin.id, req.sessionTokenHash);
    audit(ctx, req, admin, 'admin.password_change', admin.id);
    return undefined;
  });

  r.get('/api/admins', () => ({ items: db.all('SELECT id, username, created_at, last_login_at FROM admins ORDER BY id') }));

  r.post('/api/admins', async (req, res, { admin, body }) => {
    const v = parse({ username: USERNAME, password: PASSWORD }, body);
    if (db.get('SELECT 1 AS x FROM admins WHERE username = ?', v.username)) throw new HttpError(409, 'conflict', 'Username already exists');
    const now = new Date().toISOString();
    const r2 = db.run('INSERT INTO admins(username, password_hash, created_at) VALUES (?,?,?)', v.username, await hashPassword(v.password), now);
    audit(ctx, req, admin, 'admin.create', v.username);
    return { id: Number(r2.lastInsertRowid), username: v.username, created_at: now, last_login_at: null };
  }, { status: 201 });

  r.delete('/api/admins/:id', (req, res, { admin, params }) => {
    const id = Number(params.id);
    if (id === admin.id) throw new HttpError(409, 'conflict', 'You cannot delete yourself');
    if (db.get('SELECT COUNT(*) AS n FROM admins').n <= 1) throw new HttpError(409, 'conflict', 'Cannot delete the last admin');
    const row = db.get('SELECT username FROM admins WHERE id = ?', id);
    if (!row) throw new HttpError(404, 'not_found', 'Admin not found');
    db.run('DELETE FROM admins WHERE id = ?', id);
    audit(ctx, req, admin, 'admin.delete', row.username);
    return undefined;
  });
}
