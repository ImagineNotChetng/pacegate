import { HttpError } from '../http.js';

export function audit(ctx, req, admin, action, target = null, details = {}) {
  ctx.db.run('INSERT INTO audit(ts, admin_id, admin_username, action, target, details, ip) VALUES (?,?,?,?,?,?,?)',
    Date.now(), admin?.id ?? null, admin?.username ?? null, action, target == null ? null : String(target), JSON.stringify(details), req.ip || null);
}

export function intParam(v, name = 'id') {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'bad_request', `Invalid ${name}`);
  return n;
}

export function limitParam(v, def = 50, max = 500) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : def;
}

export function notFound(what = 'Not found') { return new HttpError(404, 'not_found', what); }

export const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
export const json = (s, fallback = null) => { if (s == null) return fallback; try { return JSON.parse(s); } catch { return fallback; } };
