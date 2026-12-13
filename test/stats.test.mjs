import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../js/stats.js';

// Local-time helper: L(2026, 3, 10, 9, 30) = 10 March 2026 09:30 in the runtime time zone.
const L = (y, m, d, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();
let nextId = 1;
const rec = (real, o = {}) => ({ id: nextId++, real, dur: 300, exit: 0, mode: 0, z1: 295, bat: 30, ...o });

test('day helpers are calendar based', () => {
  const t = L(2026, 3, 29, 1, 30); // a DST night in Europe; must still be "one calendar day later"
  assert.equal(new Date(S.shiftDays(t, 1)).getDate(), 30);
  assert.equal(new Date(S.shiftDays(t, 1)).getHours(), 1);
  assert.equal(S.dayKey(L(2026, 1, 5, 23, 59)), '2026-01-05');
  assert.equal(S.daysBetween(L(2026, 2, 27), L(2026, 3, 2, 12)), 3);
  assert.equal(S.weekdayMon(L(2026, 1, 5)), 0, '5 Jan 2026 is a Monday');
  assert.equal(S.minuteOfDay(L(2026, 1, 5, 8, 45)), 525);
});

test('what counts as a stick', () => {
  assert.equal(S.isStick({ exit: 0, dur: 5 }), true);
  assert.equal(S.isStick({ exit: 1, dur: 14 }), false, 'a 14 s aborted start is not a stick');
  assert.equal(S.isStick({ exit: 1, dur: 200 }), true, 'stopped after 3+ min: the stick is used');
  assert.equal(S.isStick({ exit: 2, dur: 200 }, 0), false, 'threshold 0 = never count interrupted');
});

test('today: counts, interrupted, comparison with yesterday at the same time', () => {
  const now = L(2026, 1, 15, 14, 0);
  const recs = [
    rec(L(2026, 1, 14, 8, 0)), rec(L(2026, 1, 14, 10, 0)), rec(L(2026, 1, 14, 13, 0)),
    rec(L(2026, 1, 14, 20, 0)), // after "now" yesterday: not in the comparison window
    rec(L(2026, 1, 15, 8, 0)), rec(L(2026, 1, 15, 9, 30), { mode: 1, dur: 255 }),
    rec(L(2026, 1, 15, 9, 40), { exit: 1, dur: 14 }),
    rec(L(2026, 1, 15, 12, 0), { exit: 2, dur: 180 }),
  ];
  const s = S.computeStats(recs, { period: 'today', now });
  assert.equal(s.total, 3, 'two completed + one removed after 3 min');
  assert.equal(s.sessionsCount, 4);
  assert.equal(s.interruptedCount, 2);
  assert.equal(s.prev.total, 3, 'yesterday until 14:00');
  assert.equal(s.prev.fullDayTotal, 4);
  assert.equal(s.series.values.length, 24);
  assert.equal(s.series.values[8], 1);
  assert.equal(s.series.values[9], 1);
  assert.equal(s.series.values[12], 1);
  assert.deepEqual(s.modes, { standard: 2, boost: 1, other: 0 });
  assert.deepEqual(s.exits, [{ code: 1, count: 1 }, { code: 2, count: 1 }]);
  assert.equal(s.gaps.sinceLast, 2 * 36e5);
  assert.equal(s.gaps.medianSameDay, 2 * 36e5, 'gaps 1.5 h and 2.5 h → median 2 h');
});

test('week: averages over full days only, from the first record on', () => {
  const now = L(2026, 1, 15, 12, 0);
  // data starts 3 days ago: 13th (4 sticks), 14th (6 sticks), today 2
  const recs = [];
  for (let i = 0; i < 4; i++) recs.push(rec(L(2026, 1, 13, 8 + i)));
  for (let i = 0; i < 6; i++) recs.push(rec(L(2026, 1, 14, 8 + i)));
  for (let i = 0; i < 2; i++) recs.push(rec(L(2026, 1, 15, 8 + i)));
  const s = S.computeStats(recs, { period: 'week', now });
  assert.equal(s.total, 12);
  assert.equal(s.avgDays, 2, '13th and 14th; days before the first record and today are excluded');
  assert.equal(s.avgPerDay, 5);
  assert.equal(s.series.values.length, 7);
  assert.deepEqual(s.series.values.slice(-3), [4, 6, 2]);
  assert.equal(s.prev.covered, false, 'no data in the previous week');
  assert.equal(s.extremes.min.n, 4);
  assert.equal(s.extremes.max.n, 6);
  assert.equal(s.firstOfDay, 8 * 60);
  // weekday averages: 13 Jan 2026 is a Tuesday (index 1), 14th Wednesday (2)
  assert.equal(s.byWeekdayAvg[1], 4);
  assert.equal(s.byWeekdayAvg[2], 6);
  assert.equal(s.byWeekdayAvg[0], null);
});

test('month: previous 30 days comparison', () => {
  const now = L(2026, 3, 31, 20, 0);
  const recs = [];
  // previous window: 10 sticks per day for 30 days, current: 8 per day
  for (let d = 0; d < 60; d++) {
    const day = S.shiftDays(L(2026, 3, 31), -59 + d);
    const n = d < 30 ? 10 : 8;
    for (let i = 0; i < n; i++) recs.push(rec(day + (8 + i) * 36e5));
  }
  const s = S.computeStats(recs, { period: 'month', now });
  assert.equal(s.total, 240);
  assert.equal(s.avgPerDay, 8);
  assert.equal(s.prev.total, 300);
  assert.equal(s.prev.avgPerDay, 10);
  assert.equal(Math.round(S.relChange(s.avgPerDay, s.prev.avgPerDay) * 100), -20);
});

test('all time: bucket size grows with the span; countFrom hides older records', () => {
  const now = L(2026, 12, 1, 12);
  const recs = [rec(L(2025, 1, 10, 9)), rec(L(2025, 6, 1, 9)), rec(L(2026, 6, 1, 9)), rec(L(2026, 11, 30, 9))];
  const s = S.computeStats(recs, { period: 'all', now });
  assert.equal(s.series.bucket, 'month');
  assert.equal(s.total, 4);
  const s2 = S.computeStats(recs, { period: 'all', now, countFrom: L(2026, 11, 1) });
  assert.equal(s2.total, 1);
  assert.equal(s2.series.bucket, 'day');
  const s3 = S.computeStats(recs, { period: 'all', now, countFrom: L(2026, 5, 1) });
  assert.equal(s3.total, 2);
  assert.equal(s3.series.bucket, 'week', 'span starts at the first record after countFrom');
});

test('records without a known time are reported, not plotted', () => {
  const now = L(2026, 1, 15, 12);
  const s = S.computeStats([rec(null), rec(L(2026, 1, 15, 9))], { period: 'today', now });
  assert.equal(s.noTime, 1);
  assert.equal(s.total, 1);
});

test('durations, histogram and longest break', () => {
  const now = L(2026, 1, 15, 23, 0);
  const recs = [
    rec(L(2026, 1, 15, 7, 0), { dur: 300 }),
    rec(L(2026, 1, 15, 8, 0), { dur: 270 }),
    rec(L(2026, 1, 15, 14, 0), { dur: 330 }),
    rec(L(2026, 1, 15, 14, 30), { dur: 20, exit: 1 }),
  ];
  const s = S.computeStats(recs, { period: 'today', now });
  assert.equal(s.durations.avg, 300);
  assert.equal(s.durations.median, 300);
  assert.equal(s.durations.min, 270);
  assert.deepEqual(s.durations.hist, [1, 0, 0, 0, 1, 2, 0]);
  assert.equal(s.gaps.longest.ms, 9 * 36e5, 'current break 14:00→23:00 beats 8:00→14:00');
  assert.equal(s.gaps.longest.ongoing, true);
});

test('relChange', () => {
  assert.equal(S.relChange(12, 10), 0.2);
  assert.equal(S.relChange(5, 0), null);
  assert.equal(S.relChange(null, 3), null);
});
