// Ingest usage records reported by the `pacegate hook usage` worker (read from Claude Code session transcripts).
// Records carry counts and ids only: never prompt text, tool input or file contents.
import { estimateCost } from '../shared/pricing.js';

export const MAX_RECORDS = 1000;
const MAX_TOKENS = 1e9;
const MAX_MICROS = 10_000 * 1e6;

const int = (x) => { const n = Math.trunc(Number(x)); return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_TOKENS) : 0; };
const str = (x, max) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null);

/** Validate one record; returns a clean row or null (bad records are skipped, not fatal). */
export function cleanRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const id = str(r.id, 120) || str(r.request_id, 120);
  if (!id) return null;
  const t = {
    input: int(r.input_tokens), output: int(r.output_tokens),
    cache_read: int(r.cache_read_tokens), cache_creation: int(r.cache_creation_tokens),
    cache_creation_1h: int(r.cache_creation_1h_tokens), web_search: Math.min(int(r.web_search_requests), 10_000),
    speed: str(r.speed, 20), inference_geo: str(r.inference_geo, 20),
  };
  t.cache_creation_1h = Math.min(t.cache_creation_1h, t.cache_creation);
  if (!t.input && !t.output && !t.cache_read && !t.cache_creation && !t.web_search) return null;
  const ts = Date.parse(r.ts);
  return {
    id, t, model: str(r.model, 120), session_id: str(r.session_id, 100),
    event_ts: Number.isFinite(ts) ? ts : null,
    // main | subagent | a side-call source such as "compact"
    source: typeof r.kind === 'string' && /^[a-z0-9_-]{1,30}$/i.test(r.kind) ? r.kind.toLowerCase() : (r.sidechain === true ? 'subagent' : 'main'),
    project: str(r.project, 200),
  };
}

const tokensOf = (row) => row.input_tokens + row.output_tokens + row.cache_read_tokens + row.cache_creation_tokens;

/**
 * Store records for one authenticated device. De-dup on (device, message id); a repeat with higher counts
 * (a partially written message read earlier) updates the row. Budget time = server receive time.
 * -> { inserted: [row], updated, duplicates, skipped, sessions: Set }
 */
export function ingestUsage(db, device, records, now = Date.now()) {
  const settings = db.settings();
  const out = { inserted: [], updated: 0, duplicates: 0, skipped: 0, sessions: new Set() };
  db.tx(() => {
    for (const raw of records) {
      const r = cleanRecord(raw);
      if (!r) { out.skipped++; continue; }
      const { micros, source } = estimateCost(r.model, r.t, settings.pricing);
      const usd = Math.min(Math.max(0, micros), MAX_MICROS);
      const row = {
        ts: now, event_ts: r.event_ts, user_id: device.user_id, device_id: device.device_id, session_id: r.session_id,
        request_id: r.id, model: r.model, usd_micros: usd,
        input_tokens: r.t.input, output_tokens: r.t.output, cache_read_tokens: r.t.cache_read, cache_creation_tokens: r.t.cache_creation,
        cache_creation_1h_tokens: r.t.cache_creation_1h, web_search_requests: r.t.web_search, price_source: source, query_source: r.source,
      };
      const prev = db.get('SELECT id, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens FROM requests WHERE device_id = ? AND request_id = ?',
        device.device_id, r.id);
      if (prev) {
        const grew = row.input_tokens > prev.input_tokens || row.output_tokens > prev.output_tokens
          || row.cache_read_tokens > prev.cache_read_tokens || row.cache_creation_tokens > prev.cache_creation_tokens;
        if (!grew) { out.duplicates++; continue; }
        db.run(`UPDATE requests SET input_tokens = MAX(input_tokens, ?), output_tokens = MAX(output_tokens, ?), cache_read_tokens = MAX(cache_read_tokens, ?),
          cache_creation_tokens = MAX(cache_creation_tokens, ?), cache_creation_1h_tokens = MAX(cache_creation_1h_tokens, ?),
          web_search_requests = MAX(web_search_requests, ?), usd_micros = MAX(usd_micros, ?), price_source = ? WHERE id = ?`,
        row.input_tokens, row.output_tokens, row.cache_read_tokens, row.cache_creation_tokens, row.cache_creation_1h_tokens,
        row.web_search_requests, row.usd_micros, row.price_source, prev.id);
        out.updated++;
        continue;
      }
      const ins = db.run(`INSERT INTO requests(ts, event_ts, user_id, device_id, session_id, request_id, model, usd_micros,
        input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cache_creation_1h_tokens, web_search_requests, price_source, query_source)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      row.ts, row.event_ts, row.user_id, row.device_id, row.session_id, row.request_id, row.model, row.usd_micros,
      row.input_tokens, row.output_tokens, row.cache_read_tokens, row.cache_creation_tokens, row.cache_creation_1h_tokens,
      row.web_search_requests, row.price_source, row.query_source);
      row.id = Number(ins.lastInsertRowid);
      row.tokens = tokensOf(row);
      out.inserted.push(row);
      if (r.session_id) {
        // The main agent's model is the session model (model rules); a subagent's model does not change it.
        const sessModel = r.source === 'main' ? r.model : null;
        const project = settings.collect_project ? r.project : null;
        db.run(`INSERT INTO sessions(id, user_id, device_id, last_model, project, first_at, last_at) VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET last_at = excluded.last_at, last_model = COALESCE(excluded.last_model, sessions.last_model),
          project = COALESCE(sessions.project, excluded.project)
          WHERE sessions.user_id = excluded.user_id`, r.session_id, device.user_id, device.device_id, sessModel, project, now, now);
        out.sessions.add(r.session_id);
      }
    }
    const nowIso = new Date(now).toISOString();
    db.run('UPDATE devices SET last_usage_at = ?, last_seen_at = ? WHERE id = ?', nowIso, nowIso, device.device_id);
    if (out.inserted.length) db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', nowIso, device.user_id);
  });
  return out;
}
