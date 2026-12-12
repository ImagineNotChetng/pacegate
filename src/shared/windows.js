// Timezone-aware budget windows (day / week / month) using only Intl.
// Weeks are ISO weeks (Monday 00:00 local). All functions take and return Date objects in UTC terms.

const fmtCache = new Map();
function formatter(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const WEEKDAYS = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { formatter(tz); return true; } catch { return false; }
}

/** Wall-clock parts of `date` in `tz`. */
export function zonedParts(date, tz) {
  const out = {};
  for (const p of formatter(tz).formatToParts(date)) {
    if (p.type === 'weekday') out.weekday = WEEKDAYS[p.value];
    else if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { y: out.year, m: out.month, d: out.day, h: out.hour, mi: out.minute, s: out.second, weekday: out.weekday };
}

function offsetAt(ms, tz) {
  const p = zonedParts(new Date(ms), tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** UTC instant for a local wall-clock time in `tz` (month 1-based; overflowing days/months are normalised). */
export function zonedToUtc(y, m, d, h, mi, s, tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi, s);
  let t = guess - offsetAt(guess, tz);
  const o2 = offsetAt(t, tz);
  const t2 = guess - o2;
  if (t2 !== t) t = t2;
  return new Date(t);
}

/** {start, end} of the window containing `now`. end = next reset. */
export function windowRange(period, now = new Date(), tz = 'UTC') {
  const p = zonedParts(now, tz);
  let sy = p.y, sm = p.m, sd = p.d, ey, em, ed;
  if (period === 'day') {
    [ey, em, ed] = [p.y, p.m, p.d + 1];
  } else if (period === 'week') {
    sd = p.d - (p.weekday - 1);
    [ey, em, ed] = [p.y, p.m, sd + 7];
  } else if (period === 'month') {
    sd = 1;
    [ey, em, ed] = [p.y, p.m + 1, 1];
  } else {
    throw new Error(`unknown period: ${period}`);
  }
  // normalise overflow through Date.UTC before converting
  const n = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()]; };
  const [a, b, c] = n(sy, sm, sd);
  const [e1, e2, e3] = n(ey, em, ed);
  return { start: zonedToUtc(a, b, c, 0, 0, 0, tz), end: zonedToUtc(e1, e2, e3, 0, 0, 0, tz) };
}

/** Local calendar date 'YYYY-MM-DD' of `date` in `tz`. */
export function dayKey(date, tz = 'UTC') {
  const p = zonedParts(date, tz);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

export const PERIODS = ['day', 'week', 'month'];

/** A reset time in the org's timezone, labelled with it: "Sat, Dec 13, 00:00 (Europe/Berlin)". Used by block messages and `pacegate status`. */
export function fmtReset(iso, tz = 'UTC') {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) + ` (${tz})`;
  } catch { return iso; }
}
