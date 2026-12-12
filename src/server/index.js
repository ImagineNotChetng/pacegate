// `pacegate server`: start from env / flags.
import { join, resolve } from 'node:path';
import { createApp } from './app.js';

export const flagValue = (argv, name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };

/** Data directory: --data, else DATA_DIR, else ./data (same rule for server, demo-seed and admin commands). */
export function dataDirFrom(argv = [], env = process.env) {
  return resolve(flagValue(argv, 'data') || env.DATA_DIR || join(process.cwd(), 'data'));
}

export async function startServer(argv = [], env = process.env) {
  const flag = (name) => flagValue(argv, name);
  const port = Number(flag('port') || env.PORT || 8787);
  const host = flag('host') || env.HOST || '0.0.0.0';
  const dataDir = dataDirFrom(argv, env);
  const app = await createApp({
    dbFile: join(dataDir, 'pacegate.db'),
    distDir: env.PACEGATE_DASHBOARD_DIR || undefined,
    trustProxy: env.PACEGATE_TRUST_PROXY === '1' || env.PACEGATE_TRUST_PROXY === 'true',
    secureCookie: env.PACEGATE_SECURE_COOKIE === '1',
    adminUsername: env.ADMIN_USERNAME,
    adminPassword: env.ADMIN_PASSWORD,
    metrics: env.PACEGATE_METRICS !== '0',
    metricsToken: env.PACEGATE_METRICS_TOKEN,
  });
  await new Promise((r, j) => { app.server.once('error', j); app.server.listen(port, host, r); });
  const addr = app.server.address();
  app.log(`Pacegate ${app.version} listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${addr.port} (data: ${dataDir})`);
  if (app.setupToken) {
    app.log(`First-run setup: open http://localhost:${addr.port}/setup and enter this setup token: ${app.setupToken}`);
    app.log('(or set ADMIN_PASSWORD to create the admin account non-interactively)');
  }
  let stopping = false;
  const stop = async (sig) => {
    if (stopping) return; stopping = true;
    app.log(`${sig}: shutting down`);
    const t = setTimeout(() => process.exit(1), 10_000); t.unref();
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  return app;
}
