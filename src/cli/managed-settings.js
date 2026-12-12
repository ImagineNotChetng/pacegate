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

/** Uninstall only: put back env values a 2.0 pre-release install changed. Enroll never sets or changes env. */
function restoreEnv(s, envPrev) {
  if (!s.env || !envPrev) return;
  for (const [k, prev] of Object.entries(envPrev)) {
    if (prev === null || prev === undefined) delete s.env[k];
    else s.env[k] = prev;
  }
  if (Object.keys(s.env).length === 0) delete s.env;
}

/**
 * merge(existing, block, binPath, prevManifest) -> { settings, manifest }
 * block = { hooks, statusLine? }. Only Pacegate hook entries (and the statusLine when asked for) are written.
 * manifest records the previous statusLine (kept from the first install on re-enroll).
 */
export function mergeManaged(existing, block, binPath, prevManifest = null) {
  const s = clone(existing) || {};
  const manifest = prevManifest ? clone(prevManifest) : { statusline_prev: undefined, file_existed: existing != null };
  // env is never touched here. (A pre-release install recorded env_prev; it stays in the manifest and uninstall restores it.)

  // hooks: drop any old Pacegate entries, then append ours (other hooks are untouched)
  s.hooks = stripOurHooks(s.hooks || {}, null);
  for (const [event, groups] of Object.entries(block.hooks || {})) {
    s.hooks[event] = [...(Array.isArray(s.hooks[event]) ? s.hooks[event] : []), ...clone(groups)];
  }
  manifest.hook_events = Object.keys(block.hooks || {});

  // statusLine (opt-in): ours wraps an existing non-Pacegate one (it runs it and appends our segment)
  if (block.statusLine) {
    const cur = s.statusLine;
    if (manifest.statusline_prev === undefined) {
      manifest.statusline_prev = cur && !isPacegateCommand(cur.command, null) ? cur : null;
    }
    s.statusLine = clone(block.statusLine);
  } else if (s.statusLine && isPacegateCommand(s.statusLine.command, null)) {
    // re-enrolled without --statusline: give back what was there before
    if (manifest.statusline_prev) s.statusLine = manifest.statusline_prev;
    else delete s.statusLine;
    manifest.statusline_prev = undefined;
  }
  manifest.bin_path = binPath;
  return { settings: s, manifest };
}

/** Remove what mergeManaged added, restoring previous values. -> settings object, or null if nothing remains and the file did not exist before. */
export function unmergeManaged(current, manifest) {
  const s = clone(current) || {};
  restoreEnv(s, manifest?.env_prev);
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
