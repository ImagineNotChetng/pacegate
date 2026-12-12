import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, appendFileSync, readFileSync, mkdirSync, rmSync, renameSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { estimateCost, modelKey, UNKNOWN_MODEL_PRICE } from '../../src/shared/pricing.js';
import { recordFromLine, recordsFromText, dedupRecords, readIncrement, collect, transcriptPaths, usageDir, queueFiles } from '../../src/cli/usage.js';
import { tmp, TRANSCRIPT_FIXTURE, copyFixture } from '../helpers.js';

const M = 1_000_000;

test('model ids map to the right price row (longest version, no fallback to an older major)', () => {
  const k = (m) => modelKey(m)?.key ?? null;
  assert.equal(k('claude-opus-4-7'), 'opus-4.7');
  assert.equal(k('claude-opus-4-1-20250805'), 'opus-4.1');
  assert.equal(k('claude-opus-4-20250514'), 'opus-4');
  assert.equal(k('claude-sonnet-4-20250514'), 'sonnet-4');
  assert.equal(k('claude-haiku-4-5-20251001'), 'haiku-4.5');
  assert.equal(k('us.anthropic.claude-sonnet-4-6-v1:0'), 'sonnet-4.6');
  assert.equal(k('anthropic.claude-opus-5-5'), 'opus-5.5');
  assert.equal(k('claude-opus-4-1@20250805'), 'opus-4.1');
  assert.equal(k('claude-opus-5-5[1m]'), 'opus-5.5');
  assert.equal(k('claude-fable-5-2'), 'fable-5.2');
  assert.equal(k('claude-opus-5'), 'opus-5');
  assert.equal(k('claude-opus-4-9'), null, 'unlisted minor is unknown, not opus-4');
  assert.equal(k('claude-3-5-sonnet-20241022'), null);
  assert.equal(k('<synthetic>'), null);
});

test('built-in prices: input, output, cache read, 5m and 1h cache writes', () => {
  // Sonnet 4.6: $3 in, $15 out, $0.30 read, $3.75 5m write, $6 1h write
  const c = estimateCost('claude-sonnet-4-6', { input: M, output: M, cache_read: M, cache_creation: 3 * M, cache_creation_1h: M });
  assert.deepEqual(c, { micros: (3 + 15 + 0.3 + 2 * 3.75 + 6) * M, source: 'builtin' });
  assert.equal(estimateCost('claude-opus-5-5', { cache_read: M }).micros, 0.2 * M, 'Opus 5.5 cache hits are 0.05x');
  assert.equal(estimateCost('claude-opus-4-1', { output: M }).micros, 75 * M);
  assert.equal(estimateCost('claude-haiku-4-5', { input: 1200, output: 7, cache_read: 300, cache_creation: 50 }).micros, 1328, 'matches Claude Code cost_usd 0.0013275');
});

test('Haiku 5.5 long prompts, fast mode, US inference, web search', () => {
  assert.equal(estimateCost('claude-haiku-5-5', { input: 100_000 }).micros, 10_000);
  assert.equal(estimateCost('claude-haiku-5-5', { input: 90_000, cache_read: 20_000 }).micros, Math.round(90_000 * 0.5 + 20_000 * 0.05), 'over 100k prompt tokens: higher row');
  assert.equal(estimateCost('claude-opus-5-5', { input: M, output: M, speed: 'fast' }).micros, 48 * M);
  assert.equal(estimateCost('claude-opus-5-5', { cache_read: M, speed: 'fast' }).micros, 0.4 * M, 'cache multiplier on top of fast price');
  assert.equal(estimateCost('claude-sonnet-4-6', { input: M, inference_geo: 'us' }).micros, 3.3 * M);
  assert.equal(estimateCost('claude-sonnet-4-5', { input: M, inference_geo: 'us' }).micros, 3 * M, 'no geo multiplier before 4.6');
  assert.equal(estimateCost('claude-sonnet-4-6', { web_search: 3 }).micros, 30_000);
});

test('unknown models: priced at the most expensive known rate and flagged; custom pricing wins', () => {
  assert.deepEqual(UNKNOWN_MODEL_PRICE, { input: 15, cache_write: 18.75, cache_write_1h: 30, cache_read: 1.5, output: 75 });
  assert.deepEqual(estimateCost('claude-nova-1', { input: M }), { micros: 15 * M, source: 'unknown' });
  const pricing = { opus: { input: 100 }, 'opus-4-7': { input: 7, output: 1 }, nova: { input: 1 } };
  assert.deepEqual(estimateCost('claude-opus-4-7', { input: M }, pricing), { micros: 7 * M, source: 'custom' });
  assert.deepEqual(estimateCost('claude-opus-4-6', { input: M }, pricing), { micros: 100 * M, source: 'custom' });
  assert.deepEqual(estimateCost('claude-nova-1', { input: M }, pricing), { micros: M, source: 'custom' });
  assert.equal(estimateCost('claude-opus-4-7', { input: M, cache_creation: M, cache_creation_1h: M }, { 'opus-4-7': { input: 1, cache_write: 2 } }).micros, 3 * M, '1h falls back to cache_write');
});

const line = (o) => JSON.stringify(o);
const asst = (id, extra = {}, usage = {}) => ({
  type: 'assistant', sessionId: 's1', timestamp: new Date().toISOString(), requestId: `req_${id}`, isSidechain: false, cwd: '/home/dev/acme',
  message: { id, model: 'claude-sonnet-4-6', content: [{ type: 'text', text: 'SECRET-TEXT' }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage } },
  ...extra,
});

test('transcript lines -> records: whitelisted fields only; errors, synthetic and pre-enrollment lines skipped', () => {
  const r = recordFromLine(asst('m1', {}, { cache_creation_input_tokens: 30, cache_creation: { ephemeral_1h_input_tokens: 20, ephemeral_5m_input_tokens: 10 }, server_tool_use: { web_search_requests: 2 }, speed: 'fast', inference_geo: 'us' }));
  assert.deepEqual(r, {
    id: 'm1', request_id: 'req_m1', session_id: 's1', sidechain: false, kind: 'main', model: 'claude-sonnet-4-6', ts: r.ts,
    input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, cache_creation_tokens: 30, cache_creation_1h_tokens: 20,
    web_search_requests: 2, speed: 'fast', inference_geo: 'us',
  });
  assert.equal(recordFromLine(asst('m1'), { collectProject: true }).project, 'acme', 'project only when the org opted in');
  assert.equal(recordFromLine({ ...asst('m2'), isApiErrorMessage: true }), null);
  assert.equal(recordFromLine(asst('m3', { message: { id: 'x', model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } } })), null);
  assert.equal(recordFromLine(asst('m4', {}, { input_tokens: 0, output_tokens: 0 })), null, 'no usage');
  assert.equal(recordFromLine(asst('m5', { timestamp: '2020-01-01T00:00:00Z' }), { sinceMs: Date.parse('2026-01-01') }), null);
  assert.equal(recordFromLine({ type: 'user', message: { content: 'x' } }), null);
  assert.equal(recordsFromText(`${line(asst('a'))}\nnot json\n${line({ type: 'cost-state', usage: 1 })}\n`).length, 1);
  // side calls (compaction): model from the "sent" entry, usage from the "came" entry, even across reads
  const sent = { type: 'attachment', sessionId: 's1', timestamp: new Date().toISOString(), isSidechain: true, attachment: { type: 'model_call', source: 'compact', sent: { model: 'claude-sonnet-4-6', turns: ['SECRET-TEXT'] } } };
  const came = { ...sent, attachment: { type: 'model_call', source: 'compact', came: { requestId: 'req_c1', usage: { input_tokens: 100, output_tokens: 9 } } } };
  const ctx = {};
  assert.equal(recordFromLine(sent, { ctx }), null);
  const c = recordFromLine(came, { ctx });
  assert.deepEqual([c.id, c.kind, c.model, c.input_tokens, c.sidechain], ['req_c1', 'compact', 'claude-sonnet-4-6', 100, true]);
  assert.equal(recordFromLine(came, { ctx: {} }), null, 'no model known: skipped');
  assert.equal(recordsFromText(`${line(sent)}\n${line(came)}\n`).length, 1);
  const d = dedupRecords([recordFromLine(asst('b', {}, { output_tokens: 1 })), recordFromLine(asst('b', {}, { output_tokens: 9 }))]);
  assert.equal(d.length, 1); assert.equal(d[0].output_tokens, 9);
});

test('incremental reading: offsets, half-written lines, rotation and truncation', () => {
  const t = tmp();
  try {
    const p = join(t.dir, 's.jsonl');
    writeFileSync(p, `${line(asst('a'))}\n${line(asst('b'))}\n${line(asst('c')).slice(0, 40)}`);
    let r = readIncrement(p, null);
    assert.deepEqual(r.records.map((x) => x.id), ['a', 'b']);
    const full = line(asst('c'));
    appendFileSync(p, `${full.slice(40)}\n`);
    r = readIncrement(p, { ino: r.ino, offset: r.offset });
    assert.deepEqual(r.records.map((x) => x.id), ['c'], 'finishes the half line, nothing re-read');
    const state = { ino: r.ino, offset: r.offset };
    assert.equal(readIncrement(p, state).records.length, 0);
    // truncated in place (smaller than the offset): start again from 0
    writeFileSync(p, `${line(asst('d'))}\n`);
    assert.deepEqual(readIncrement(p, state).records.map((x) => x.id), ['d']);
    // rotated (new inode, possibly larger): start again from 0
    const p2 = join(t.dir, 'new.jsonl');
    writeFileSync(p2, `${line(asst('e'))}\n${line(asst('f'))}\n${line(asst('g'))}\n${line(asst('h'))}\n`);
    renameSync(p2, p);
    assert.deepEqual(readIncrement(p, state).records.map((x) => x.id), ['e', 'f', 'g', 'h']);
    // 64-byte chunks: lines span many chunks; same result, offset at the end of the file
    const fx = readFileSync(join(TRANSCRIPT_FIXTURE, 'session.jsonl'), 'utf8');
    writeFileSync(p2, fx);
    const big = readIncrement(p2, null);
    const small = readIncrement(p2, null, { chunk: 64 });
    assert.equal(small.records.length, 5);
    assert.deepEqual(small.records, big.records);
    assert.equal(small.offset, Buffer.byteLength(fx));
    // tiny read budget: progresses in steps, never splits a line
    const r1 = readIncrement(p, null, { maxRead: line(asst('e')).length + 5 });
    assert.deepEqual(r1.records.map((x) => x.id), ['e']);
    assert.ok(readIncrement(join(t.dir, 'missing.jsonl'), null).missing);
  } finally { t.cleanup(); }
});

test('collect: real 2.1.346 fixture incl. subagent transcript -> queue files without content', () => {
  const t = tmp();
  try {
    const proj = join(t.dir, 'projects', 'p');
    const main = copyFixture(proj);
    const paths = transcriptPaths({ transcript_path: main });
    assert.equal(paths.length, 3, 'sibling subagent transcripts and the model-calls log are included');
    assert.deepEqual(transcriptPaths({ transcript_path: 'x.txt', agent_transcript_path: 5 }), []);
    const dirs = usageDir(join(t.dir, 'cache'));
    assert.equal(collect(paths, { dirs }), 7);
    assert.equal(collect(paths, { dirs }), 0, 'offsets remembered');
    const files = queueFiles(dirs);
    assert.equal(files.length, 3);
    const text = files.map((f) => readFileSync(join(dirs.queue, f), 'utf8')).join('');
    assert.doesNotMatch(text, /SECRET|acme-repo|echo|tool_use|CRITICAL/);
    assert.equal(readdirSync(dirs.offsets).length, 3);
    rmSync(dirs.root, { recursive: true, force: true });
    assert.equal(collect(paths, { dirs, sinceMs: Date.now() + 60_000 }), 0, 'nothing before enrollment');
  } finally { t.cleanup(); }
});
