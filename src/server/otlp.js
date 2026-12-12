// OTLP/HTTP JSON receiver for Claude Code logs (events) and metrics.
// Only whitelisted metadata is stored: never prompt text, tool input, or file contents.
import { usdToMicros, priceMicros } from '../shared/money.js';
import { dayKey } from '../shared/windows.js';

export function anyValue(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('intValue' in v) return Number(v.intValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('boolValue' in v) return !!v.boolValue;
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(anyValue);
  return undefined;
}

export function attrMap(list, into = {}) {
  if (Array.isArray(list)) for (const a of list) if (a && typeof a.key === 'string') into[a.key] = anyValue(a.value);
  return into;
}

const int = (x) => { const n = Math.trunc(Number(x)); return Number.isFinite(n) && n > 0 ? Math.min(n, 1e12) : 0; };
const str = (x, max = 200) => (typeof x === 'string' && x ? x.slice(0, max) : null);
const nanoToMs = (n) => { const v = Number(n); return Number.isFinite(v) && v > 0 ? Math.floor(v / 1e6) : null; };

function eventName(rec, attrs) {
  const body = rec.body && anyValue(rec.body);
  const n = typeof body === 'string' && body ? body : attrs['event.name'];
  return typeof n === 'string' ? n.replace(/^claude_code\./, '') : '';
}

/**
 * Ingest a logs payload for one authenticated device.
 * Returns { requests: [row...], sessions: Set }.
 */
export function ingestLogs(db, device, payload, now = Date.now()) {
  const settings = db.settings();
  const out = { requests: [], sessions: new Set(), accountEmail: null };
  const resourceLogs = Array.isArray(payload?.resourceLogs) ? payload.resourceLogs : [];
  db.tx(() => {
    for (const rl of resourceLogs) {
      const res = attrMap(rl?.resource?.attributes);
      for (const sl of Array.isArray(rl?.scopeLogs) ? rl.scopeLogs : []) {
        for (const rec of Array.isArray(sl?.logRecords) ? sl.logRecords : []) {
          const a = attrMap(rec?.attributes, { ...res });
          const name = eventName(rec, a);
          if (typeof a['user.email'] === 'string' && a['user.email'].includes('@')) out.accountEmail = a['user.email'].slice(0, 200);
          const sessionId = str(a['session.id'], 100);
          if (name !== 'api_request') continue;
          const t = {
            input: int(a.input_tokens), output: int(a.output_tokens),
            cache_read: int(a.cache_read_tokens), cache_creation: int(a.cache_creation_tokens),
          };
          const model = str(a.model, 120);
          let micros = priceMicros(settings.pricing, model, t);
          if (micros == null) micros = a.cost_usd_micros != null ? int(a.cost_usd_micros) : usdToMicros(a.cost_usd);
          micros = Math.min(Math.max(0, micros || 0), 10_000 * 1e6);
          const eventTs = Date.parse(a['event.timestamp']) || nanoToMs(rec.timeUnixNano) || null;
          const row = {
            ts: now, event_ts: eventTs, user_id: device.user_id, device_id: device.device_id, session_id: sessionId,
            request_id: str(a.request_id, 120), model, usd_micros: micros,
            input_tokens: t.input, output_tokens: t.output, cache_read_tokens: t.cache_read, cache_creation_tokens: t.cache_creation,
            duration_ms: a.duration_ms != null ? int(a.duration_ms) : null, query_source: str(a.query_source, 40),
          };
          const r = db.run(`INSERT OR IGNORE INTO requests(ts, event_ts, user_id, device_id, session_id, request_id, model, usd_micros,
            input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, duration_ms, query_source)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          row.ts, row.event_ts, row.user_id, row.device_id, row.session_id, row.request_id, row.model, row.usd_micros,
          row.input_tokens, row.output_tokens, row.cache_read_tokens, row.cache_creation_tokens, row.duration_ms, row.query_source);
          if (r.changes === 0) continue; // duplicate (exporter retry)
          row.id = Number(r.lastInsertRowid);
          out.requests.push(row);
          if (sessionId) {
            db.run(`INSERT INTO sessions(id, user_id, device_id, last_model, first_at, last_at) VALUES (?,?,?,?,?,?)
              ON CONFLICT(id) DO UPDATE SET last_at = excluded.last_at, last_model = COALESCE(excluded.last_model, sessions.last_model)
              WHERE sessions.user_id = excluded.user_id`, sessionId, device.user_id, device.device_id, model, now, now);
            out.sessions.add(sessionId);
          }
        }
      }
    }
    db.run('UPDATE devices SET last_telemetry_at = ?, account_email = COALESCE(?, account_email) WHERE id = ?',
      new Date(now).toISOString(), out.accountEmail, device.device_id);
    if (out.requests.length) db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', new Date(now).toISOString(), device.user_id);
  });
  return out;
}

/** Ingest a metrics payload: sums of claude_code.* counters into metric_daily (org-local day). */
export function ingestMetrics(db, device, payload, now = Date.now()) {
  const tz = db.settings().timezone || 'UTC';
  let points = 0;
  const resourceMetrics = Array.isArray(payload?.resourceMetrics) ? payload.resourceMetrics : [];
  db.tx(() => {
    for (const rm of resourceMetrics) {
      for (const sm of Array.isArray(rm?.scopeMetrics) ? rm.scopeMetrics : []) {
        for (const m of Array.isArray(sm?.metrics) ? sm.metrics : []) {
          const name = typeof m?.name === 'string' ? m.name : '';
          if (!name.startsWith('claude_code.') || name.length > 80 || !m.sum) continue;
          const cumulative = Number(m.sum.aggregationTemporality) === 2;
          for (const dp of Array.isArray(m.sum.dataPoints) ? m.sum.dataPoints : []) {
            let v = Number(dp.asDouble ?? dp.asInt ?? 0);
            if (!Number.isFinite(v) || v < 0) continue;
            if (cumulative) {
              const attrs = attrMap(dp.attributes);
              const key = `${device.device_id}|${name}|${Object.keys(attrs).sort().map((k) => `${k}=${attrs[k]}`).join(',')}`.slice(0, 1000);
              const prev = db.get('SELECT value FROM metric_series WHERE key = ?', key);
              db.run('INSERT INTO metric_series(key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', key, v, now);
              v = prev ? (v >= prev.value ? v - prev.value : v) : v;
            }
            if (v === 0) continue;
            const ts = Math.min(nanoToMs(dp.timeUnixNano) || now, now);
            db.run(`INSERT INTO metric_daily(day, user_id, name, value) VALUES (?,?,?,?)
              ON CONFLICT(day, user_id, name) DO UPDATE SET value = value + excluded.value`, dayKey(new Date(ts), tz), device.user_id, name, v);
            points++;
          }
        }
      }
    }
  });
  return points;
}
