// Activity log + alert fan-out (SSE + webhooks). Budget crossings fire once per user+budget+window+level.
import { formatUsd, formatAmount, formatTokens } from '../shared/money.js';

const WEBHOOK_EVENTS = new Set(['warn', 'block', 'pause', 'runaway']);

export class Alerts {
  constructor(db, live, { log = () => {} } = {}) { this.db = db; this.live = live; this.log = log; this.pending = new Set(); }

  /** Insert an activity row, broadcast it, and send webhooks for alertable types. */
  activity(type, user, message, details = {}, budget = null) {
    const ts = Date.now();
    const r = this.db.run('INSERT INTO activity(ts, type, user_id, message, details) VALUES (?,?,?,?,?)',
      ts, type, user?.id ?? null, message, JSON.stringify(details));
    const row = { id: Number(r.lastInsertRowid), ts: new Date(ts).toISOString(), type, user_id: user?.id ?? null, user_name: user?.name ?? null, message, details };
    this.live.broadcast('activity', row);
    if (WEBHOOK_EVENTS.has(type)) this.webhooks(type, user, message, budget);
    return row;
  }

  /** true the first time a key is seen */
  once(key) {
    const r = this.db.run('INSERT OR IGNORE INTO alert_keys(key, ts) VALUES (?, ?)', key, Date.now());
    return r.changes > 0;
  }

  budgetCrossings(user, evalRes) {
    for (const b of evalRes.budgets) {
      if (b.state === 'ok') continue;
      const level = b.state;
      if (!this.once(`${level}:${b.id}:${user.id}:${b.window_start}`)) continue;
      const amount = b.metric === 'usd' ? `${formatUsd(b.used)} / ${formatUsd(b.limit)} estimated` : `${formatTokens(b.used)} / ${formatAmount('tokens', b.limit)}`;
      const msg = level === 'block'
        ? `${user.name} reached 100% of ${b.label} (${amount})`
        : `${user.name} is at ${Math.round(b.pct)}% of ${b.label} (${amount})`;
      this.activity(level === 'block' ? 'block' : 'warn', user, msg, { budget_id: b.id, pct: b.pct, hard: b.hard }, b);
    }
  }

  runaway(user, sessionId) {
    const a = this.db.settings().alerts || {};
    const usd = Number(a.runaway_usd) || 0; const minutes = Number(a.runaway_minutes) || 0;
    if (!usd || !minutes || !sessionId) return;
    const since = Date.now() - minutes * 60_000;
    const row = this.db.get('SELECT COALESCE(SUM(usd_micros),0) AS m FROM requests WHERE session_id = ? AND ts >= ?', sessionId, since);
    if (row.m / 1e6 < usd) return;
    if (!this.once(`runaway:${sessionId}:${Math.floor(Date.now() / (minutes * 60_000))}`)) return;
    this.activity('runaway', user, `Session spent ${formatUsd(row.m / 1e6)} (estimated) in the last ${minutes} min`, { session_id: sessionId, usd: row.m / 1e6, minutes });
  }

  webhooks(event, user, message, budget) {
    const s = this.db.settings();
    const hooks = (s.alerts?.webhooks || []).filter((w) => !w.events || w.events.includes(event));
    for (const w of hooks) {
      const p = this.post(w, { event, org: s.org_name, user: user ? { id: user.id, name: user.name } : null, budget, message, ts: new Date().toISOString() })
        .then((r) => {
          if (!r.ok) {
            this.db.run('INSERT INTO activity(ts, type, user_id, message, details) VALUES (?,?,?,?,?)', Date.now(), 'alert_failed', null,
              `Webhook ${w.id} failed: ${r.error || r.status}`, JSON.stringify({ webhook_id: w.id }));
          }
        })
        .finally(() => this.pending.delete(p));
      this.pending.add(p);
    }
  }

  async post(w, payload) {
    const body = w.kind === 'slack' ? { text: `Pacegate: ${payload.message}` } : payload;
    try {
      const r = await fetch(w.url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'pacegate' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000), redirect: 'error',
      });
      return { ok: r.ok, status: r.status };
    } catch (e) {
      return { ok: false, error: e.name === 'TimeoutError' ? 'timeout' : (e.cause?.code || e.message) };
    }
  }

  async drain() { await Promise.allSettled([...this.pending]); }
}
