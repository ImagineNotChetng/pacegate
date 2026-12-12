// Money is stored as integer micro-USD (1 USD = 1_000_000) to avoid float drift.
export const MICROS = 1_000_000;

export function usdToMicros(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * MICROS);
}

export function microsToUsd(micros) {
  return Math.round(Number(micros || 0)) / MICROS;
}

/** "$3.20", "$0.004", "$1,234.50" */
export function formatUsd(usd) {
  const n = Number(usd) || 0;
  const abs = Math.abs(n);
  const digits = abs > 0 && abs < 0.01 ? 3 : 2;
  return (n < 0 ? '-$' : '$') + abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 950, 12.3k, 1.2M */
export function formatTokens(n) {
  const v = Number(n) || 0;
  if (v < 1000) return String(Math.round(v));
  if (v < 1e6) return `${(v / 1e3).toFixed(v < 1e4 ? 1 : 0)}k`;
  if (v < 1e9) return `${(v / 1e6).toFixed(v < 1e7 ? 1 : 0)}M`;
  return `${(v / 1e9).toFixed(1)}B`;
}

export function formatAmount(metric, value) {
  return metric === 'usd' ? formatUsd(value) : `${formatTokens(value)} tokens`;
}

/**
 * Cost from custom per-million-token pricing. `pricing` = {"<model substring>": {input, output, cache_read, cache_write}}.
 * Returns micros, or null when no key matches.
 */
export function priceMicros(pricing, model, t) {
  if (!pricing || typeof pricing !== 'object') return null;
  const m = String(model || '').toLowerCase();
  for (const [key, p] of Object.entries(pricing)) {
    if (!m.includes(key.toLowerCase())) continue;
    const usd = ((t.input || 0) * (p.input || 0) + (t.output || 0) * (p.output || 0)
      + (t.cache_read || 0) * (p.cache_read || 0) + (t.cache_creation || 0) * (p.cache_write || 0)) / 1e6;
    return usdToMicros(usd);
  }
  return null;
}
