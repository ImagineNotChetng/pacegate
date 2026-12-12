// Daily housekeeping: retention of usage rows, expired sessions/codes, old alert keys.
export function runRetention(ctx, now = Date.now()) {
  const { db } = ctx;
  const days = Math.max(7, Number(db.settings().retention_days) || 90);
  const cutoff = now - days * 86400_000;
  const cutoffDay = new Date(cutoff).toISOString().slice(0, 10);
  const r = {};
  db.tx(() => {
    r.requests = db.run('DELETE FROM requests WHERE ts < ?', cutoff).changes;
    r.sessions = db.run('DELETE FROM sessions WHERE last_at < ?', cutoff).changes;
    r.activity = db.run('DELETE FROM activity WHERE ts < ?', cutoff).changes;
    r.metrics = db.run('DELETE FROM metric_daily WHERE day < ?', cutoffDay).changes;
    db.run('DELETE FROM metric_series WHERE updated_at < ?', now - 7 * 86400_000);
    db.run('DELETE FROM alert_keys WHERE ts < ?', now - 40 * 86400_000);
    db.run('DELETE FROM admin_sessions WHERE expires_at < ? OR hard_expires_at < ?', now, now);
    db.run("DELETE FROM enroll_codes WHERE used_at IS NULL AND expires_at < ?", new Date(now - 7 * 86400_000).toISOString());
    // audit log is kept for max(retention, 365 days)
    db.run('DELETE FROM audit WHERE ts < ?', now - Math.max(days, 365) * 86400_000);
  });
  return r;
}

export function startRetention(ctx) {
  const tick = () => {
    try {
      const r = runRetention(ctx);
      if (r.requests || r.activity) ctx.log(`retention: removed ${r.requests} requests, ${r.activity} activity rows`);
    } catch (e) { ctx.log('retention failed', e.message); }
  };
  const first = setTimeout(tick, 5_000); first.unref();
  const t = setInterval(tick, 6 * 3600_000); t.unref();
  return () => { clearTimeout(first); clearInterval(t); };
}
