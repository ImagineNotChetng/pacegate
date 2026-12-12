// Model allow-list matching. Patterns are case-insensitive; "*" is a wildcard;
// a pattern without "*" matches when the model id contains it ("opus" matches "claude-opus-4-7").
export function modelMatches(pattern, model) {
  const p = String(pattern || '').toLowerCase().trim();
  const m = String(model || '').toLowerCase().trim();
  if (!p || !m) return false;
  if (p.includes('*')) {
    const re = new RegExp('^' + p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    return re.test(m);
  }
  return m.includes(p);
}

/** null list = everything allowed. Unknown/empty model = allowed (cannot judge). */
export function modelAllowed(list, model) {
  if (list == null) return true;
  if (!model) return true;
  return list.some((p) => modelMatches(p, model));
}
