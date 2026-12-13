// Statistics over session records. Pure functions, local time zone of the runtime.
// A record here is {id, real (epoch ms or null), dur (s), exit, mode, z1, bat, ...}.

export const DAY_MS = 864e5;
export const PERIODS = ['today', 'week', 'month', 'all'];

/** Local midnight of the day containing `ms`. */
export function startOfDay(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Same local wall-clock time `n` calendar days later (DST-safe). */
export function shiftDays(ms, n) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime();
}

export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole local days between two midnights. */
export const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY_MS);

/** Minutes since local midnight. */
export const minuteOfDay = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };

/** Monday-based weekday index 0..6. */
export const weekdayMon = (ms) => (new Date(ms).getDay() + 6) % 7;

/**
 * Does this session count as a smoked stick?
 * Completed sessions always do. Interrupted ones count when they lasted at least
 * `minInterruptedSec` seconds (0 = never count interrupted sessions).
 */
export function isStick(r, minInterruptedSec = 60) {
  if (r.exit === 0) return true;
  return minInterruptedSec > 0 && r.dur >= minInterruptedSec;
}

/** Records that have a usable time, inside [countFrom, now + 10 min], sorted by time. */
export function usableRecords(records, { countFrom = 0, now = Date.now() } = {}) {
  return records
    .filter((r) => r.real != null && r.real >= (countFrom || 0) && r.real <= now + 10 * 60e3)
    .sort((a, b) => a.real - b.real || a.id - b.id);
}

/** Time window for a period plus the comparison window right before it. */
export function periodRange(period, now, dataStart) {
  const today = startOfDay(now);
  if (period === 'today') {
    return { period, start: today, end: now, prevStart: shiftDays(today, -1), prevEnd: shiftDays(now, -1), bucket: 'hour' };
  }
  if (period === 'week' || period === 'month') {
    const n = period === 'week' ? 7 : 30;
    const start = shiftDays(today, -(n - 1));
    return { period, start, end: now, prevStart: shiftDays(start, -n), prevEnd: shiftDays(now, -n), bucket: 'day' };
  }
  const start = dataStart != null ? startOfDay(dataStart) : today;
  const spanDays = daysBetween(start, now) + 1;
  const bucket = spanDays <= 62 ? 'day' : spanDays <= 400 ? 'week' : 'month';
  return { period: 'all', start, end: now, prevStart: null, prevEnd: null, bucket };
}

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

/** Full local days in [from, to) that are at or after `coverageStart` (first day with data). */
function fullDays(from, to, coverageStart) {
  const out = [];
  for (let d = startOfDay(Math.max(from, coverageStart ?? from)); d < to; d = shiftDays(d, 1)) {
    if (shiftDays(d, 1) <= to) out.push(d);
  }
  return out;
}

/** Bars for the main "by time" chart of a period. */
function buildSeries(range, sticks, now) {
  const { bucket, start } = range;
  if (bucket === 'hour') {
    const values = Array(24).fill(0);
    for (const r of sticks) values[new Date(r.real).getHours()]++;
    return { bucket, keys: values.map((_, i) => i), values, current: new Date(now).getHours() };
  }
  if (bucket === 'day') {
    const keys = [];
    for (let d = start; d <= now; d = shiftDays(d, 1)) keys.push(d);
    const idx = new Map(keys.map((k, i) => [dayKey(k), i]));
    const values = Array(keys.length).fill(0);
    for (const r of sticks) { const i = idx.get(dayKey(r.real)); if (i != null) values[i]++; }
    return { bucket, keys, values, current: keys.length - 1 };
  }
  if (bucket === 'week') {
    // Monday-based weeks
    const firstMonday = shiftDays(startOfDay(start), -weekdayMon(start));
    const keys = [];
    for (let w = firstMonday; w <= now; w = shiftDays(w, 7)) keys.push(w);
    const values = Array(keys.length).fill(0);
    for (const r of sticks) {
      const i = Math.floor(daysBetween(firstMonday, r.real) / 7);
      if (i >= 0 && i < values.length) values[i]++;
    }
    return { bucket, keys, values, current: keys.length - 1 };
  }
  // months
  const s = new Date(start);
  const keys = [];
  for (let m = new Date(s.getFullYear(), s.getMonth(), 1); m.getTime() <= now; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) keys.push(m.getTime());
  const values = Array(keys.length).fill(0);
  for (const r of sticks) {
    const d = new Date(r.real);
    const i = (d.getFullYear() - s.getFullYear()) * 12 + d.getMonth() - s.getMonth();
    if (i >= 0 && i < values.length) values[i]++;
  }
  return { bucket, keys, values, current: keys.length - 1 };
}

export const DURATION_BINS = [60, 120, 180, 240, 300, 360]; // upper bounds in seconds; last bin is 360+

/**
 * All numbers for one device (or several merged) and one period.
 * opts: {period, now, countFrom, minInterruptedSec}
 */
export function computeStats(records, opts = {}) {
  const now = opts.now ?? Date.now();
  const period = PERIODS.includes(opts.period) ? opts.period : 'today';
  const minInt = opts.minInterruptedSec ?? 60;
  const all = usableRecords(records, { countFrom: opts.countFrom, now });
  const noTime = records.filter((r) => r.real == null).length;
  const dataStart = all.length ? Math.max(all[0].real, opts.countFrom || 0) : null;
  const range = periodRange(period, now, dataStart);

  const inRange = (r, a, b) => r.real >= a && r.real <= b;
  const sessions = all.filter((r) => inRange(r, range.start, range.end));
  const sticks = sessions.filter((r) => isStick(r, minInt));
  const interrupted = sessions.filter((r) => r.exit !== 0);

  // Days used for averages: full days inside the period that are on/after the first record.
  const today = startOfDay(now);
  let avgDays = fullDays(range.start, today, dataStart);
  let avgSticks = sticks.filter((r) => r.real < today);
  if (!avgDays.length && sessions.length) { avgDays = [today]; avgSticks = sticks; }
  const avgPerDay = avgDays.length ? avgSticks.length / avgDays.length : null;

  // Comparison with the previous period (same length, same time of day).
  let prev = null;
  if (range.prevStart != null) {
    const covered = dataStart != null && dataStart <= range.prevEnd;
    const pSessions = all.filter((r) => inRange(r, range.prevStart, range.prevEnd));
    const pSticks = pSessions.filter((r) => isStick(r, minInt));
    const pDays = fullDays(range.prevStart, range.prevEnd, dataStart);
    prev = {
      covered,
      total: pSticks.length,
      avgPerDay: pDays.length ? pSticks.filter((r) => r.real < startOfDay(range.prevEnd) || period === 'today').length / pDays.length : null,
      avgDuration: mean(pSessions.map((r) => r.dur)),
    };
    if (period === 'today') {
      const yStart = shiftDays(today, -1);
      prev.fullDayTotal = all.filter((r) => r.real >= yStart && r.real < today && isStick(r, minInt)).length;
    }
  }

  // Hour of day (totals) and weekday (average per weekday over full days).
  const byHour = Array(24).fill(0);
  for (const r of sticks) byHour[new Date(r.real).getHours()]++;
  const byWeekday = Array(7).fill(0);
  const weekdayDays = Array(7).fill(0);
  for (const d of avgDays) weekdayDays[weekdayMon(d)]++;
  for (const r of avgSticks) byWeekday[weekdayMon(r.real)]++;
  const byWeekdayAvg = byWeekday.map((v, i) => (weekdayDays[i] ? v / weekdayDays[i] : null));

  // Durations.
  const durs = sessions.map((r) => r.dur);
  const hist = Array(DURATION_BINS.length + 1).fill(0);
  for (const d of durs) {
    let i = DURATION_BINS.findIndex((b) => d < b);
    if (i < 0) i = DURATION_BINS.length;
    hist[i]++;
  }
  const stickDurs = sticks.filter((r) => r.exit === 0).map((r) => r.dur);

  // Modes and exit codes.
  const modes = { standard: 0, boost: 0, other: 0 };
  for (const r of sticks) {
    if (r.mode === 0) modes.standard++;
    else if (r.mode === 1) modes.boost++;
    else modes.other++;
  }
  const exitMap = new Map();
  for (const r of interrupted) exitMap.set(r.exit, (exitMap.get(r.exit) || 0) + 1);
  const exits = [...exitMap].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code - b.code);

  // Gaps between consecutive sticks.
  const gapsSameDay = [];
  let longest = null;
  for (let i = 1; i < sticks.length; i++) {
    const a = sticks[i - 1].real;
    const b = sticks[i].real;
    const g = b - a;
    if (dayKey(a) === dayKey(b)) gapsSameDay.push(g);
    if (!longest || g > longest.ms) longest = { ms: g, from: a, to: b, ongoing: false };
  }
  const lastStick = all.filter((r) => isStick(r, minInt)).at(-1) || null;
  const sinceLast = lastStick ? Math.max(0, now - lastStick.real) : null;
  if (lastStick && sticks.length && lastStick === sticks.at(-1) && (!longest || sinceLast > longest.ms)) {
    longest = { ms: sinceLast, from: lastStick.real, to: now, ongoing: true };
  }

  // First / last stick of the day, over days with sticks (today excluded unless period is today).
  const perDay = new Map();
  for (const r of sticks) {
    if (period !== 'today' && r.real >= today) continue;
    const k = dayKey(r.real);
    const e = perDay.get(k);
    if (!e) perDay.set(k, { first: r.real, last: r.real });
    else e.last = r.real;
  }
  const firstOfDay = mean([...perDay.values()].map((e) => minuteOfDay(e.first)));
  const lastOfDay = mean([...perDay.values()].map((e) => minuteOfDay(e.last)));

  const series = buildSeries(range, sticks, now);
  const best = period === 'today' ? null : (() => {
    // fewest sticks on a full day in the period (days with data only)
    const counts = avgDays.map((d) => ({ day: d, n: avgSticks.filter((r) => dayKey(r.real) === dayKey(d)).length }));
    if (counts.length < 2) return null;
    const min = counts.reduce((a, b) => (b.n < a.n ? b : a));
    const max = counts.reduce((a, b) => (b.n > a.n ? b : a));
    return { min, max };
  })();

  return {
    period,
    now,
    range,
    dataStart,
    noTime,
    sessions,
    sticks,
    interrupted,
    total: sticks.length,
    sessionsCount: sessions.length,
    interruptedCount: interrupted.length,
    avgPerDay,
    avgDays: avgDays.length,
    prev,
    series,
    byHour,
    byWeekdayAvg,
    durations: {
      avg: mean(stickDurs),
      median: median(stickDurs),
      min: stickDurs.length ? Math.min(...stickDurs) : null,
      max: stickDurs.length ? Math.max(...stickDurs) : null,
      hist,
    },
    modes,
    exits,
    gaps: {
      medianSameDay: median(gapsSameDay),
      avgSameDay: mean(gapsSameDay),
      longest,
      sinceLast,
      lastStick: lastStick ? lastStick.real : null,
    },
    firstOfDay,
    lastOfDay,
    extremes: best,
    temps: {
      heaterAvgMax: mean(sessions.map((r) => r.z1).filter((v) => v != null && v > 0)),
      batteryMax: sessions.length ? Math.max(...sessions.map((r) => r.bat ?? -Infinity)) : null,
    },
  };
}

/** Sticks per local day for the last `n` days (oldest first), for small context charts. */
export function dailyCounts(records, { now = Date.now(), days = 14, countFrom = 0, minInterruptedSec = 60 } = {}) {
  const today = startOfDay(now);
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(shiftDays(today, -i));
  const idx = new Map(keys.map((k, i) => [dayKey(k), i]));
  const values = Array(days).fill(0);
  for (const r of usableRecords(records, { countFrom, now })) {
    if (!isStick(r, minInterruptedSec)) continue;
    const i = idx.get(dayKey(r.real));
    if (i != null) values[i]++;
  }
  return { keys, values };
}

/** Relative change, e.g. 0.12 for +12 %; null when the base is 0 or missing. */
export function relChange(cur, base) {
  if (base == null || cur == null || base === 0) return null;
  return (cur - base) / base;
}
