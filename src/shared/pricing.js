// Estimated cost of one Claude API response from its token counts.
//
// Built-in list prices, USD per million tokens, from Anthropic's pricing page
// https://platform.claude.com/docs/en/about-claude/pricing (checked 12 Dec 2026).
// Columns: input, 5-minute cache write, 1-hour cache write, cache read (hit), output.
// These are Claude API (first-party) list prices. Bedrock / Google Cloud set their own prices;
// admins can override any model with settings.pricing (custom pricing wins).
import { usdToMicros } from './money.js';

const P = (input, cache_write, cache_write_1h, cache_read, output) => ({ input, cache_write, cache_write_1h, cache_read, output });

/** key = "<family>-<major>[.<minor>]" */
export const BUILTIN_PRICES = {
  'fable-5.2': P(8, 10, 16, 0.2, 40),
  'mythos-5.2': P(8, 10, 16, 0.2, 40),
  'fable-5.1': P(10, 12.5, 20, 0.25, 50),
  'mythos-5.1': P(10, 12.5, 20, 0.25, 50),
  'fable-5': P(10, 12.5, 20, 1, 50),
  'mythos-5': P(10, 12.5, 20, 1, 50),
  'opus-5.5': P(4, 5, 8, 0.2, 20),
  'opus-5': P(5, 6.25, 10, 0.5, 25),
  'opus-4.8': P(5, 6.25, 10, 0.5, 25),
  'opus-4.7': P(5, 6.25, 10, 0.5, 25),
  'opus-4.6': P(5, 6.25, 10, 0.5, 25),
  'opus-4.5': P(5, 6.25, 10, 0.5, 25),
  'opus-4.1': P(15, 18.75, 30, 1.5, 75),
  'opus-4': P(15, 18.75, 30, 1.5, 75),
  'sonnet-5.5': P(2, 2.5, 4, 0.1, 10),
  'sonnet-5': P(2, 2.5, 4, 0.2, 10),
  'sonnet-4.6': P(3, 3.75, 6, 0.3, 15),
  'sonnet-4.5': P(3, 3.75, 6, 0.3, 15),
  'sonnet-4': P(3, 3.75, 6, 0.3, 15),
  // Haiku 5.5 is priced by prompt length (input + cache read + cache write): <= 100k tokens / > 100k tokens.
  'haiku-5.5': { ...P(0.1, 0.125, 0.2, 0.01, 0.5), over_100k: P(0.5, 0.625, 1, 0.05, 2.5) },
  'haiku-4.5': P(1, 1.25, 2, 0.1, 5),
};

/** Fast mode (usage.speed === "fast") input/output prices; cache prices scale by the same factor. */
export const FAST_PRICES = {
  'fable-5.2': { input: 16, output: 80 },
  'mythos-5.2': { input: 16, output: 80 },
  'opus-5.5': { input: 8, output: 40 },
  'opus-5': { input: 10, output: 50 },
};

export const WEB_SEARCH_USD = 0.01; // $10 per 1,000 searches
export const US_GEO_MULTIPLIER = 1.1; // inference_geo "us", Claude 4.6 and later

/**
 * Unknown models are counted in tokens and flagged; for budgets they are priced at the most expensive
 * known rate of each column, so an unrecognised (possibly new, possibly pricier) model never looks free.
 */
export const UNKNOWN_MODEL_PRICE = (() => {
  const max = P(0, 0, 0, 0, 0);
  for (const p of Object.values(BUILTIN_PRICES)) for (const k of Object.keys(max)) max[k] = Math.max(max[k], p[k]);
  return max;
})();

/**
 * Map a model id to a table key. Handles API ids (claude-opus-4-7, claude-haiku-4-5-20251001),
 * Bedrock / Vertex forms (us.anthropic.claude-sonnet-4-6-v1:0, claude-opus-4-1@20250805) and suffixes like [1m].
 * -> { key, version } or null
 */
export function modelKey(model) {
  const m = /claude-(fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?![\d])/i.exec(String(model || ''));
  if (!m) return null;
  const family = m[1].toLowerCase();
  const major = Number(m[2]);
  const minor = m[3] != null ? Number(m[3]) : null;
  const exact = `${family}-${major}${minor != null ? `.${minor}` : ''}`;
  // No fallback to the major version: an unlisted opus-4-9 is unknown, not opus-4 ($15).
  return BUILTIN_PRICES[exact] ? { key: exact, version: major + (minor || 0) / 10 } : null;
}

function customPrice(pricing, model) {
  if (!pricing || typeof pricing !== 'object') return null;
  const m = String(model || '').toLowerCase();
  // Longest matching key wins, so "opus-4-7" beats "opus".
  let best = null;
  for (const [key, p] of Object.entries(pricing)) {
    const k = key.toLowerCase();
    if (k && m.includes(k) && (!best || k.length > best[0].length)) best = [k, p];
  }
  return best ? best[1] : null;
}

/**
 * t = { input, output, cache_read, cache_creation, cache_creation_1h, web_search, speed, inference_geo }
 * -> { micros, source: "custom" | "builtin" | "unknown" }
 */
export function estimateCost(model, t, pricing = null) {
  const input = t.input || 0, output = t.output || 0, read = t.cache_read || 0;
  const write = t.cache_creation || 0;
  const write1h = Math.min(t.cache_creation_1h || 0, write);
  const write5m = write - write1h;
  const searchUsd = (t.web_search || 0) * WEB_SEARCH_USD;
  const sum = (p) => (input * (p.input || 0) + output * (p.output || 0) + read * (p.cache_read || 0)
    + write5m * (p.cache_write || 0) + write1h * (p.cache_write_1h ?? p.cache_write ?? 0)) / 1e6;

  const custom = customPrice(pricing, model);
  if (custom) return { micros: usdToMicros(sum(custom) + searchUsd), source: 'custom' };

  const k = modelKey(model);
  if (!k) return { micros: usdToMicros(sum(UNKNOWN_MODEL_PRICE) + searchUsd), source: 'unknown' };
  let p = BUILTIN_PRICES[k.key];
  if (p.over_100k && input + read + write > 100_000) p = p.over_100k;
  const fast = t.speed === 'fast' ? FAST_PRICES[k.key] : null;
  if (fast) {
    const f = fast.input / p.input;
    p = { input: fast.input, output: fast.output, cache_read: p.cache_read * f, cache_write: p.cache_write * f, cache_write_1h: p.cache_write_1h * f };
  }
  let usd = sum(p);
  if (t.inference_geo === 'us' && k.version >= 4.6) usd *= US_GEO_MULTIPLIER;
  return { micros: usdToMicros(usd + searchUsd), source: 'builtin' };
}
