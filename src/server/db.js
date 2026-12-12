import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import migrations from './migrations/index.js';

export const DEFAULT_SETTINGS = {
  org_name: 'My team',
  timezone: 'UTC',
  fail_mode: 'open',
  warn_pct: 80,
  retention_days: 90,
  collect_project: false,
  pricing: null,
  alerts: { webhooks: [], runaway_usd: 20, runaway_minutes: 30 },
  notice: 'Your organization monitors Claude Code usage metadata (estimated cost, tokens, model, session counts) with Pacegate. No prompt text or file contents are collected. Run `pacegate status` (or `npx -y pacegate@2 status`) to see your own usage.',
  licensed_confirmed_at: null,
  server_url: null,
};

const nul = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

export class Db {
  constructor(file) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
    this.stmts = new Map();
    this.migrate();
    this._settings = null;
  }

  migrate() {
    const current = this.db.prepare('PRAGMA user_version').get().user_version;
    for (const m of migrations) {
      if (m.id <= current) continue;
      this.tx(() => {
        this.db.exec(m.sql);
        this.db.exec(`PRAGMA user_version = ${Number(m.id)}`);
      });
    }
  }

  stmt(sql) {
    let s = this.stmts.get(sql);
    if (!s) { s = this.db.prepare(sql); this.stmts.set(sql, s); }
    return s;
  }

  // undefined -> NULL (node:sqlite refuses to bind undefined)
  all(sql, ...params) { return this.stmt(sql).all(...params.map(nul)); }
  get(sql, ...params) { return this.stmt(sql).get(...params.map(nul)); }
  run(sql, ...params) { return this.stmt(sql).run(...params.map(nul)); }

  tx(fn) {
    if (this.inTx) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.inTx = true;
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw e;
    } finally {
      this.inTx = false;
    }
  }

  settings() {
    if (!this._settings) {
      const s = structuredClone(DEFAULT_SETTINGS);
      for (const row of this.all('SELECT key, value FROM settings')) {
        if (row.key in s) {
          try { s[row.key] = JSON.parse(row.value); } catch { /* keep default */ }
        }
      }
      this._settings = s;
    }
    return this._settings;
  }

  updateSettings(patch) {
    this.tx(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (!(k in DEFAULT_SETTINGS)) continue;
        this.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v));
      }
    });
    this._settings = null;
    return this.settings();
  }

  close() { try { this.db.close(); } catch { /* ignore */ } }
}
