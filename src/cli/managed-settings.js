// Merge Pacegate keys into an existing managed-settings object without clobbering anything else,
// and undo exactly what was added. Pure functions (no I/O) so they are easy to test.
import { isPacegateCommand } from '../shared/managed-block.js';


const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

function stripOurHooks(hooks, binPath) {
  if (!hooks || typeof hooks !== 'object') return hooks;
  const out = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) { out[event] = groups; continue; }
    const kept = [];
    for (const g of groups) {
      if (!g || !Array.isArray(g.hooks)) { kept.push(g); continue; }
      const hs = g.hooks.filter((h) => !isPacegateCommand(h?.command, binPath));
      if (hs.length) kept.push({ ...g, hooks: hs });
    }
    if (kept.length) out[event] = kept;
  }
  return out;
}

/**
 * Conflicts that need an explicit decision before enrolling: another OTLP collector already configured.
 * Returns [{ key, existing, message }]
 */
export function findConflicts(existing, wantEnv) {
  const env = existing?.env || {};
  const conflicts = [];
  const ours = wantEnv.OTEL_EXPORTER_OTLP_ENDPOINT;
  for (const k of ['OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT', 'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT']) {
    if (env[k] != null && env[k] !== '' && env[k] !== ours) {
      conflicts.push({ key: `env.${k}`, existing: env[k], message: `Managed settings already send Claude Code telemetry to ${env[k]} (${k}). Claude Code exports to one OTLP endpoint.` });
    }
  }
  return conflicts;
}

/**
 * merge(existing, block, binPath, prevManifest) -> { settings, manifest }
 * block = { env, hooks, statusLine }
 * manifest records the previous values of every key we touched (kept from the first install on re-enroll).
 */
export function mergeManaged(existing, block, binPath, prevManifest = null) {
  const s = clone(existing) || {};
  const manifest = prevManifest ? clone(prevManifest) : { env_prev: {}, statusline_prev: undefined, file_existed: existing != null };
  manifest.env_prev = manifest.env_prev || {};

  // env: set ours, remember previous values (null = key did not exist)
  s.env = s.env && typeof s.env === 'object' ? s.env : {};
  for (const [k, v] of Object.entries(block.env || {})) {
    if (!(k in manifest.env_prev)) manifest.env_prev[k] = k in s.env ? s.env[k] : null;
    s.env[k] = v;
  }

  // hooks: drop any old Pacegate entries, then append ours (other hooks are untouched)
  s.hooks = stripOurHooks(s.hooks || {}, null);
  for (const [event, groups] of Object.entries(block.hooks || {})) {
    s.hooks[event] = [...(Array.isArray(s.hooks[event]) ? s.hooks[event] : []), ...clone(groups)];
  }
  manifest.hook_events = Object.keys(block.hooks || {});

  // statusLine: ours wraps an existing non-Pacegate one (the statusline command runs it and appends our segment)
  if (block.statusLine) {
    const cur = s.statusLine;
    if (manifest.statusline_prev === undefined) {
      manifest.statusline_prev = cur && !isPacegateCommand(cur.command, null) ? cur : null;
    }
    s.statusLine = clone(block.statusLine);
  }
  manifest.bin_path = binPath;
  return { settings: s, manifest };
}

/** Remove what mergeManaged added, restoring previous values. -> settings object, or null if nothing remains and the file did not exist before. */
export function unmergeManaged(current, manifest) {
  const s = clone(current) || {};
  if (s.env && manifest?.env_prev) {
    for (const [k, prev] of Object.entries(manifest.env_prev)) {
      if (prev === null || prev === undefined) delete s.env[k];
      else s.env[k] = prev;
    }
    if (Object.keys(s.env).length === 0) delete s.env;
  }
  if (s.hooks) {
    s.hooks = stripOurHooks(s.hooks, null);
    if (Object.keys(s.hooks).length === 0) delete s.hooks;
  }
  if (s.statusLine && isPacegateCommand(s.statusLine.command, null)) {
    if (manifest?.statusline_prev) s.statusLine = manifest.statusline_prev;
    else delete s.statusLine;
  }
  if (Object.keys(s).length === 0 && manifest && manifest.file_existed === false) return null;
  return s;
}
