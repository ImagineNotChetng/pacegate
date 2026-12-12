import { createServer } from 'node:http';
import { join } from 'node:path';
import { Router, HttpError, send, sendError, readJson, makeStatic, clientIp, isHttps } from './http.js';
import { sessionAdmin, deviceFromRequest, randomToken } from './auth.js';
import { Db } from './db.js';
import { LiveHub } from './live.js';
import { Alerts } from './alerts.js';
import { startRetention } from './retention.js';
import { ROOT, VERSION } from '../shared/version.js';
import registerSetup from './api/setup.js';
import registerAdmin from './api/admin.js';
import registerUsers from './api/users.js';
import registerUsage from './api/usage.js';
import registerDevice from './api/device.js';
import registerMisc from './api/misc.js';

/**
 * Build the server. opts: { dbFile, distDir, trustProxy, secureCookie, adminUsername, adminPassword, metrics, metricsToken, log }
 */
export async function createApp(opts = {}) {
  const log = opts.log || ((...a) => console.log(new Date().toISOString(), ...a));
  const db = new Db(opts.dbFile || ':memory:');
  const live = new LiveHub();
  const alerts = new Alerts(db, live, { log });
  const ctx = {
    db, live, alerts, log, version: VERSION,
    trustProxy: !!opts.trustProxy, secureCookie: !!opts.secureCookie,
    metricsEnabled: opts.metrics !== false, metricsToken: opts.metricsToken || null,
    setupToken: null, startedAt: Date.now(),
  };

  // First-run admin
  const adminCount = db.get('SELECT COUNT(*) AS n FROM admins').n;
  if (adminCount === 0) {
    if (opts.adminPassword) {
      const { hashPassword } = await import('./auth.js');
      if (String(opts.adminPassword).length < 10) throw new Error('ADMIN_PASSWORD must be at least 10 characters');
      db.run('INSERT INTO admins(username, password_hash, created_at) VALUES (?,?,?)',
        opts.adminUsername || 'admin', await hashPassword(opts.adminPassword), new Date().toISOString());
      ctx.setupMode = 'env';
      log(`created admin "${opts.adminUsername || 'admin'}" from ADMIN_PASSWORD`);
    } else {
      ctx.setupToken = randomToken(18);
      ctx.setupMode = 'token';
    }
  }

  const router = new Router();
  registerSetup(router, ctx);
  registerAdmin(router, ctx);
  registerUsers(router, ctx);
  registerUsage(router, ctx);
  registerDevice(router, ctx);
  registerMisc(router, ctx);

  const serveStatic = makeStatic(opts.distDir || join(ROOT, 'dashboard', 'dist'), VERSION);

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const pathname = url.pathname;
    req.ip = clientIp(req, ctx.trustProxy);
    req.https = ctx.secureCookie || isHttps(req, ctx.trustProxy);
    const isApi = pathname.startsWith('/api/') || pathname === '/api' || pathname.startsWith('/v1/') || pathname === '/healthz' || pathname === '/metrics';
    if (!isApi) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method_not_allowed', message: 'Method not allowed' });
      return serveStatic(req, res, pathname);
    }
    const m = router.match(req.method, pathname);
    if (!m) throw new HttpError(404, 'not_found', 'Not found');
    if (m.methodNotAllowed) throw new HttpError(405, 'method_not_allowed', 'Method not allowed');
    const { route, params } = m;
    const auth = route.opts.auth ?? 'admin';
    const input = { params, query: Object.fromEntries(url.searchParams), url };
    if (auth === 'admin') {
      if (ctx.setupToken && !db.get('SELECT 1 AS x FROM admins LIMIT 1')) throw new HttpError(409, 'setup_required', 'Finish first-run setup first');
      const admin = sessionAdmin(db, req);
      if (!admin) throw new HttpError(401, 'unauthorized', 'Sign in required');
      if (req.method !== 'GET' && req.method !== 'HEAD' && !req.headers['x-pacegate']) throw new HttpError(403, 'csrf', 'Missing X-Pacegate header');
      input.admin = admin;
    } else if (auth === 'device') {
      const device = deviceFromRequest(db, req);
      if (!device || device.revoked_at) throw new HttpError(401, 'unauthorized', device ? 'This device was revoked by your admin' : 'Unknown device token');
      input.device = device;
    }
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && !route.opts.rawBody) {
      input.body = await readJson(req, route.opts.bodyLimit);
    }
    const out = await route.handler(req, res, input);
    if (res.headersSent || res.writableEnded) return;
    if (out === undefined) return send(res, 204);
    return send(res, route.opts.status || 200, out);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!(err instanceof HttpError) && err.code !== 'validation') log('error', req.method, req.url.split('?')[0], err.stack || err);
      sendError(res, err);
    });
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 60_000;
  server.keepAliveTimeout = 65_000;

  const stopRetention = startRetention(ctx);
  ctx.close = async () => {
    stopRetention();
    live.close();
    await alerts.drain();
    const closed = new Promise((r) => server.close(() => r()));
    server.closeAllConnections?.();
    await closed;
    db.close();
  };
  ctx.server = server;
  return ctx;
}
