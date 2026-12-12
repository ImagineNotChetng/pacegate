// Metering from Claude Code session transcripts (hooks only; no OpenTelemetry).
//
// `pacegate hook usage` runs on Stop, SubagentStop, PreCompact and SessionEnd. It reads the hook input
// (transcript_path, agent_transcript_path), spawns a detached `pacegate usage-flush <paths...>` and exits at once,
// so Claude Code never waits on the network.
//
// The flush worker reads each transcript INCREMENTALLY from a byte offset kept per transcript in the user cache
// (one small file per transcript, so concurrent hooks never clobber each other), turns new assistant messages into
// usage records (counts + ids only), queues them as one file per batch, then posts the queue to the server.
// Offline: the queue stays and is flushed by the next hook. Duplicates are harmless: the server de-dups per message id.
import { openSync, readSync, closeSync, fstatSync, statSync, readFileSync, writeFileSync, mkdirSync, renameSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cacheDir } from './paths.js';
import { request } from './client.js';

export const MAX_BATCH = 500;          // records per queue file / POST
const MAX_QUEUE_FILES = 500;           // oldest dropped beyond this (about 250k messages)
const CHUNK = 1 << 20;                 // read 1 MiB at a time
const MAX_READ_PER_RUN = 256 << 20;    // a huge first read is finished by the next run
const OFFSET_TTL_MS = 30 * 86400_000;

export function usageDir(base = cacheDir()) {
  return { root: join(base, 'usage'), offsets: join(base, 'usage', 'offsets'), queue: join(base, 'usage', 'queue') };
}

const num = (x) => { const n = Math.trunc(Number(x)); return Number.isFinite(n) && n > 0 ? n : 0; };

/**
 * One transcript line -> usage record, or null. Only whitelisted metadata leaves this function.
 * - `type:"assistant"` lines: one per content block (same message id, same final usage); callers de-dup by id.
 * - `type:"attachment"` with `attachment.type:"model_call"` (in `<session>/subagents/model-calls/*.record`):
 *   side calls such as compaction. The "sent" entry names the model, the following "came" entry has requestId +
 *   usage. `ctx.model` carries the model from one to the other (also across reads, via the offset state).
 */
export function recordFromLine(o, { sinceMs = 0, collectProject = false, ctx = {} } = {}) {
  if (!o || typeof o !== 'object') return null;
  let model, u, id, kind, requestId = typeof o.requestId === 'string' ? o.requestId : null;
  if (o.type === 'assistant' && o.message && typeof o.message === 'object') {
    if (o.isApiErrorMessage) return null;
    const m = o.message;
    model = typeof m.model === 'string' ? m.model : null;
    u = m.usage;
    id = (typeof m.id === 'string' && m.id) || requestId;
    kind = o.isSidechain === true ? 'subagent' : 'main';
  } else if (o.type === 'attachment' && o.attachment?.type === 'model_call') {
    const a = o.attachment;
    if (a.sent && typeof a.sent === 'object') { ctx.model = typeof a.sent.model === 'string' ? a.sent.model : null; return null; }
    if (!a.came || typeof a.came !== 'object') return null;
    model = ctx.model; ctx.model = null;
    u = a.came.usage;
    requestId = typeof a.came.requestId === 'string' ? a.came.requestId : null;
    id = requestId;
    kind = typeof a.source === 'string' && /^[a-z0-9_-]{1,30}$/i.test(a.source) ? a.source : 'side';
  } else return null;
  if (!model || model === '<synthetic>' || !u || typeof u !== 'object' || !id) return null;
  const ts = typeof o.timestamp === 'string' ? o.timestamp : null;
  if (sinceMs && ts && Date.parse(ts) < sinceMs) return null; // history from before this machine was enrolled
  const rec = {
    id, request_id: requestId,
    session_id: typeof o.sessionId === 'string' ? o.sessionId : null,
    sidechain: kind !== 'main', kind,
    model, ts,
    input_tokens: num(u.input_tokens), output_tokens: num(u.output_tokens),
    cache_read_tokens: num(u.cache_read_input_tokens), cache_creation_tokens: num(u.cache_creation_input_tokens),
    cache_creation_1h_tokens: num(u.cache_creation?.ephemeral_1h_input_tokens),
    web_search_requests: num(u.server_tool_use?.web_search_requests),
    speed: typeof u.speed === 'string' ? u.speed : null,
    inference_geo: typeof u.inference_geo === 'string' && u.inference_geo ? u.inference_geo : null,
  };
  if (!rec.input_tokens && !rec.output_tokens && !rec.cache_read_tokens && !rec.cache_creation_tokens && !rec.web_search_requests) return null;
  if (collectProject && typeof o.cwd === 'string') rec.project = o.cwd.split(/[\\/]/).filter(Boolean).pop() || null;
  return rec;
}

/** Merge records with the same message id, keeping the highest counts. */
export function dedupRecords(records) {
  const byId = new Map();
  for (const r of records) {
    const p = byId.get(r.id);
    if (!p) { byId.set(r.id, { ...r }); continue; }
    for (const k of ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_creation_tokens', 'cache_creation_1h_tokens', 'web_search_requests']) p[k] = Math.max(p[k], r[k]);
  }
  return [...byId.values()];
}

/** Parse complete JSONL text. Cheap pre-filter: most lines (request blobs, attachments) are large and irrelevant. */
export function recordsFromText(text, opts = {}) {
  if (!opts.ctx) opts = { ...opts, ctx: {} };
  const out = [];
  for (const line of text.split('\n')) {
    if (!(line.includes('"assistant"') || line.includes('"model_call"')) || !(line.includes('"usage"') || line.includes('"sent"'))) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    const r = recordFromLine(o, opts);
    if (r) out.push(r);
  }
  return out;
}

const offsetFile = (dirs, path) => join(dirs.offsets, createHash('sha1').update(path).digest('hex').slice(0, 32) + '.json');

function readJson(p) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }

function writeJsonAtomic(p, obj) {
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
  renameSync(tmp, p);
}

/**
 * Read what was appended to a transcript since the last run.
 * Rotation/truncation: a different inode or a file smaller than the offset starts again from 0 (server de-dups).
 * Only complete lines are consumed; a half-written last line is read next time.
 * -> { records, offset, size } (records not yet de-duplicated)
 */
export function readIncrement(path, state, opts = {}) {
  let fd;
  try { fd = openSync(path, 'r'); } catch { return { records: [], offset: state?.offset || 0, size: 0, missing: true }; }
  try {
    const st = fstatSync(fd);
    let offset = state && state.ino === st.ino && state.offset <= st.size ? state.offset : 0;
    // carries a model_call "sent" model to its "came" line, also across runs
    opts = { ...opts, ctx: opts.ctx || { model: offset > 0 ? state.model ?? null : null } };
    const records = [];
    let carry = Buffer.alloc(0);
    let pos = offset;
    const limit = Math.min(st.size, offset + (opts.maxRead || MAX_READ_PER_RUN));
    const chunk = opts.chunk || CHUNK;
    const buf = Buffer.allocUnsafe(chunk);
    while (pos < limit) {
      const n = readSync(fd, buf, 0, Math.min(chunk, limit - pos), pos);
      if (n <= 0) break;
      pos += n;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : Buffer.from(buf.subarray(0, n));
      const nl = data.lastIndexOf(0x0a);
      if (nl === -1) { carry = data; continue; }
      records.push(...recordsFromText(data.subarray(0, nl).toString('utf8'), opts));
      carry = data.subarray(nl + 1);
      offset = pos - carry.length; // everything up to the last newline is consumed
    }
    return { records, offset, size: st.size, ino: st.ino, model: opts.ctx.model ?? null };
  } finally { closeSync(fd); }
}

export const isTranscript = (p) => typeof p === 'string' && p.length < 4096 && (p.endsWith('.jsonl') || p.endsWith('.jsonl.record'));

/** Transcripts to read for a hook input: the session, the given subagent, and every subagent file of the session. */
export function transcriptPaths(input) {
  const paths = new Set();
  const ok = (p) => isTranscript(p);
  if (ok(input.transcript_path)) {
    paths.add(input.transcript_path);
    const sub = join(input.transcript_path.slice(0, -'.jsonl'.length), 'subagents');
    try { for (const f of readdirSync(sub)) if (f.endsWith('.jsonl')) paths.add(join(sub, f)); } catch { /* none */ }
    // side calls (compaction, ...) are logged here, not in the session transcript
    try { for (const f of readdirSync(join(sub, 'model-calls'))) if (isTranscript(f)) paths.add(join(sub, 'model-calls', f)); } catch { /* none */ }
  }
  if (ok(input.agent_transcript_path)) paths.add(input.agent_transcript_path);
  return [...paths];
}

/** Read new usage from transcripts into queue files. -> number of records queued */
export function collect(paths, { dirs = usageDir(), sinceMs = 0, collectProject = false } = {}) {
  let queued = 0;
  for (const path of paths) {
    const of = offsetFile(dirs, path);
    const state = readJson(of);
    const r = readIncrement(path, state, { sinceMs, collectProject });
    if (r.missing) continue;
    const records = dedupRecords(r.records);
    for (let i = 0; i < records.length; i += MAX_BATCH) {
      writeJsonAtomic(join(dirs.queue, `${Date.now()}-${process.pid}-${randomBytes(4).toString('hex')}.json`), { records: records.slice(i, i + MAX_BATCH) });
      queued += Math.min(MAX_BATCH, records.length - i);
    }
    // Queue first, then the offset: a crash in between re-reads (harmless), never loses usage.
    if (!state || state.offset !== r.offset || state.ino !== r.ino || (state.model ?? null) !== r.model) {
      writeJsonAtomic(of, { path, ino: r.ino, offset: r.offset, model: r.model, at: Date.now() });
    }
  }
  return queued;
}

export function queueFiles(dirs = usageDir()) {
  try { return readdirSync(dirs.queue).filter((f) => f.endsWith('.json')).sort(); } catch { return []; }
}

/** Post queued batches. Network errors keep the file; 2xx and permanent 4xx remove it. -> { sent, kept, dropped } */
export async function flushQueue(cfg, { dirs = usageDir(), timeoutMs = 10_000 } = {}) {
  const res = { sent: 0, kept: 0, dropped: 0 };
  let files = queueFiles(dirs);
  if (files.length > MAX_QUEUE_FILES) {
    for (const f of files.slice(0, files.length - MAX_QUEUE_FILES)) { try { rmSync(join(dirs.queue, f)); res.dropped++; } catch { /* gone */ } }
    files = files.slice(files.length - MAX_QUEUE_FILES);
  }
  for (const f of files) {
    const p = join(dirs.queue, f);
    const batch = readJson(p);
    if (!batch || !Array.isArray(batch.records)) { try { rmSync(p); } catch { /* gone */ } res.dropped++; continue; }
    const r = await request('POST', `${cfg.server_url}/api/v1/usage`, { token: cfg.device_token, body: { records: batch.records }, timeoutMs });
    if (r.ok) { try { rmSync(p); } catch { /* another worker sent it */ } res.sent += batch.records.length; continue; }
    // revoked device, invalid or oversized batch: retrying cannot help
    if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 413) { try { rmSync(p); } catch { /* gone */ } res.dropped++; continue; }
    res.kept++;
    break; // server down: keep the rest for the next run
  }
  return res;
}

function pruneOffsets(dirs, now = Date.now()) {
  try {
    for (const f of readdirSync(dirs.offsets)) {
      const p = join(dirs.offsets, f);
      try {
        const st = statSync(p);
        if (now - st.mtimeMs > OFFSET_TTL_MS || f.endsWith('.tmp')) rmSync(p);
      } catch { /* gone */ }
    }
  } catch { /* none */ }
}

/** `pacegate usage-flush [transcript...]`: the detached worker (also usable by hand). */
export async function runUsageFlush(paths, cfg) {
  if (!cfg || !cfg.server_url || !cfg.device_token) return { queued: 0 };
  const dirs = usageDir();
  const cache = readJson(join(cacheDir(), 'state.json')) || {};
  const sinceMs = Date.parse(cfg.installed_at) || 0;
  const queued = collect(paths.filter(isTranscript), { dirs, sinceMs, collectProject: !!cache.decision?.collect_project });
  const flushed = await flushQueue(cfg, { dirs });
  if (Math.random() < 0.05) pruneOffsets(dirs);
  writeJsonAtomic(join(dirs.root, 'last-flush.json'), { at: new Date().toISOString(), queued, ...flushed, pending: queueFiles(dirs).length });
  return { queued, ...flushed };
}

/** Start the worker detached so the hook returns immediately. */
export function spawnFlush(paths) {
  try {
    const bin = fileURLToPath(new URL('../../bin/pacegate.js', import.meta.url));
    const c = spawn(process.execPath, [bin, 'usage-flush', ...paths], { detached: true, stdio: 'ignore', windowsHide: true });
    c.unref();
    return true;
  } catch { return false; }
}

/**
 * Prompt/tool hooks: start a flush when the transcript grew since the last read (usage of a long turn reaches the
 * server before Stop) or the queue has leftovers. Throttled; costs two stats and a tiny read.
 */
export function maybeSpawnFlush(input, { throttleMs = 15_000, now = Date.now(), dirs = usageDir() } = {}) {
  const t = input && input.transcript_path;
  if (typeof t !== 'string' || !t.endsWith('.jsonl')) return false;
  const mark = join(dirs.root, 'last-spawn');
  try { if (now - statSync(mark).mtimeMs < throttleMs) return false; } catch { /* never spawned */ }
  let grew = false;
  try {
    const st = statSync(t);
    const state = readJson(offsetFile(dirs, t));
    grew = !state || state.ino !== st.ino || st.size > state.offset;
  } catch { /* no transcript yet */ }
  if (!grew && !queueFiles(dirs).length) return false;
  try { mkdirSync(dirs.root, { recursive: true, mode: 0o700 }); writeFileSync(mark, String(now)); } catch { return false; }
  return spawnFlush(transcriptPaths(input));
}

export { offsetFile };
