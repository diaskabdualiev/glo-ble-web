// Hero card, main chart and context chart.

import { $, html, raw, setHTML, cardHead } from './dom.js';
import * as I from './i18n.js';
import { t } from './i18n.js';
import { barChart, timeline } from './charts.js';
import { relChange, dailyCounts, minuteOfDay, startOfDay } from './stats.js';
import { modeNames } from './protocol.js';

/** Usable chart width inside a card (text in SVG then stays at its natural size). */
export const chartWidth = (el) => Math.max(240, Math.floor((el?.clientWidth || 360) - 30));

function delta(cur, base, label) {
  const ch = relChange(cur, base);
  const cls = ch == null ? '' : ch > 0.02 ? 'up' : ch < -0.02 ? 'down' : '';
  return html`<span class="delta ${cls}">${label}${ch != null ? html` <b>${I.fmtPercent(ch)}</b>` : ''}</span>`;
}

export function renderHero(ctx) {
  const el = $('hero');
  const { st, period } = ctx;
  const extraInt = st.sessionsCount - st.total;
  let cmp = '';
  let sub = '';
  if (period === 'today' && st.prev) {
    cmp = st.prev.covered ? delta(st.total, st.prev.total, t('hero.vs.today', { n: st.prev.total })) : html`<span class="delta">${t('hero.noPrev')}</span>`;
    if (st.prev.covered) sub = t('hero.yesterdayTotal', { n: st.prev.fullDayTotal ?? 0 });
  } else if (st.prev) {
    cmp = st.prev.covered ? delta(st.total, st.prev.total, t(`hero.vs.${period}`, { n: st.prev.total })) : html`<span class="delta">${t('hero.noPrev')}</span>`;
    sub = t(`period.hint.${period}`);
  } else if (st.dataStart != null) {
    sub = t('hero.since', { date: I.fmtDateYear(st.dataStart) });
  }

  const g = st.gaps;
  const kpi = (v, l) => html`<div class="kpi"><div class="kv">${v}</div><div class="kl">${l}</div></div>`;
  const last = g.lastStick != null ? kpi(I.fmtTime(g.lastStick), `${t('hero.lastStick')} · ${I.fmtAgo(g.sinceLast)}`) : kpi('—', t('hero.lastStick'));
  const interval = kpi(g.medianSameDay != null ? I.fmtSpan(g.medianSameDay) : '—', t('stat.interval'));
  let first;
  if (period === 'today') {
    const yAvg = ctx.weekAvg;
    first = kpi(yAvg != null ? I.fmtAvg(yAvg) : '—', `${t('hero.avgPerDay')} · ${t('period.hint.week')}`);
  } else {
    first = kpi(I.fmtAvg(st.avgPerDay), t('hero.avgPerDay'));
  }

  setHTML(el, html`
    <div class="hero-top">
      <div>
        <div class="hero-num"><span class="big">${st.total}</span><span class="unit">${t('sticksWord', { n: st.total })} ${t(`hero.${period}`)}</span>
        ${extraInt > 0 ? html`<span class="extra">${t('hero.interrupted', { n: extraInt })}</span>` : ''}</div>
        ${sub ? html`<div class="hero-sub">${sub}</div>` : ''}
      </div>
      ${cmp}
    </div>
    <div class="kpis">${first}${last}${interval}</div>
    ${st.noTime ? html`<p class="notice">${t('hero.noTime', { n: st.noTime })}</p>` : ''}`);
}

function seriesLabels(series, period) {
  const { bucket, keys } = series;
  if (bucket === 'hour') return { labels: keys.map(String), titles: keys.map((h, i) => `${String(h).padStart(2, '0')}:00 — ${t('sticks', { n: series.values[i] })}`) };
  const wd = t('weekdays.short');
  const lab = (k) => {
    if (bucket === 'day') return period === 'week' ? wd[(new Date(k).getDay() + 6) % 7] : String(new Date(k).getDate());
    if (bucket === 'week') return I.fmtDate(k);
    return I.fmtMonth(k);
  };
  const tit = (k, i) => {
    const n = t('sticks', { n: series.values[i] });
    if (bucket === 'day') return `${I.fmtWeekdayDate(k)} — ${n}`;
    if (bucket === 'week') return `${I.fmtDate(k)} … — ${n}`;
    return `${I.fmtMonthYear(k)} — ${n}`;
  };
  return { labels: keys.map(lab), titles: keys.map(tit) };
}

export function renderMainChart(ctx) {
  const el = $('chartMain');
  const { st, period, family } = ctx;
  const w = chartWidth(el);
  const s = st.series;
  const { labels, titles } = seriesLabels(s, period);
  const [m0, m1] = modeNames(family);
  if (period === 'today') {
    const items = st.sessions.map((r) => ({
      minute: minuteOfDay(r.real),
      kind: r.exit !== 0 ? 'interrupted' : r.mode === 1 ? 'boost' : 'standard',
      title: `${I.fmtTime(r.real)} · ${I.fmtSec(r.dur)} · ${r.exit === 0 ? (r.mode === 1 ? m1 : m0) : I.exitName(r.exit)}`,
    }));
    const tl = timeline({ items, width: w, nowMinute: minuteOfDay(st.now) });
    const bars = barChart({ values: s.values, labels: labels.map((l, i) => (i % 3 === 0 ? l : '')), titles, width: w, height: 104, highlight: s.current, aria: t('chart.byHourToday') });
    setHTML(el, html`${cardHead(t('chart.timeline'), t('sticks', { n: st.total }))}
      <div class="chart-wrap">${raw(tl)}</div>
      <div class="legend"><span><i class="sw-standard"></i>${m0}</span><span><i class="sw-boost"></i>${m1}</span><span><i class="sw-int"></i>${t('chart.legend.interrupted')}</span></div>
      <div class="chart-wrap"><p class="chart-cap">${t('chart.byHourToday')}</p>${raw(bars)}</div>`);
    return;
  }
  const title = s.bucket === 'day' ? t('chart.byDay') : s.bucket === 'week' ? t('chart.byWeek') : t('chart.byMonth');
  const k = s.bucket === 'day' ? 1 : s.bucket === 'week' ? 7 : 30.44;
  const avg = st.avgPerDay != null ? st.avgPerDay * k : null;
  const fmt = (v) => (Number.isInteger(v) ? String(v) : I.fmtAvg(v));
  const chart = barChart({ values: s.values, labels, titles, width: w, height: 170, highlight: s.current, avg, avgLabel: t('chart.avgLine'), fmt, aria: title });
  setHTML(el, html`${cardHead(title, t(`period.${period}`))}${raw(chart)}
    <div class="legend"><span><i class="sw-avg"></i>${t('chart.avgLine')}: ${avg != null ? I.fmtAvg(avg) : '—'}</span></div>`);
}

export function renderContextChart(ctx) {
  const el = $('chartContext');
  const { st, period, recs, countFrom, minInt } = ctx;
  if (period === 'today') {
    const dc = dailyCounts(recs, { now: st.now, days: 14, countFrom, minInterruptedSec: minInt });
    const first = st.dataStart != null ? startOfDay(st.dataStart) : st.now;
    const vals = dc.values.map((v, i) => (dc.keys[i] < first ? null : v));
    const full = vals.slice(0, -1).filter((v) => v != null);
    const avg = full.length ? full.reduce((a, b) => a + b, 0) / full.length : null;
    const wd = t('weekdays.short');
    const chart = barChart({
      values: vals, width: chartWidth(el), height: 130, highlight: 13, avg, avgLabel: t('chart.avgLine'), fmt: (v) => (Number.isInteger(v) ? String(v) : I.fmtAvg(v)),
      labels: dc.keys.map((k) => wd[(new Date(k).getDay() + 6) % 7]),
      titles: dc.keys.map((k, i) => `${I.fmtWeekdayDate(k)} — ${vals[i] == null ? t('hero.noData') : t('sticks', { n: vals[i] })}`),
      aria: t('chart.byDay'),
    });
    setHTML(el, html`${cardHead(t('chart.byDay'), I.t('days', { n: 14 }))}${raw(chart)}`);
    return;
  }
  const rows = [];
  const row = (l, v, sub) => html`<div class="row"><span>${l}</span><b>${v}${sub ? html`<small>${sub}</small>` : ''}</b></div>`;
  rows.push(row(t('stat.firstOfDay'), I.fmtMinuteOfDay(st.firstOfDay), t('stat.typical')));
  rows.push(row(t('stat.lastOfDay'), I.fmtMinuteOfDay(st.lastOfDay), t('stat.typical')));
  if (st.extremes) {
    rows.push(row(t('stat.minDay'), t('sticks', { n: st.extremes.min.n }), I.fmtWeekdayDate(st.extremes.min.day)));
    rows.push(row(t('stat.maxDay'), t('sticks', { n: st.extremes.max.n }), I.fmtWeekdayDate(st.extremes.max.day)));
  }
  rows.push(row(t('stat.avgDuration'), I.fmtSec(st.durations.avg), `${t('stat.median')} ${I.fmtSec(st.durations.median)}`));
  const heat = st.temps.heaterAvgMax != null ? html`<p class="fine">${t('stat.heater', { t: Math.round(st.temps.heaterAvgMax) })}</p>` : '';
  setHTML(el, html`${cardHead(t('chart.rhythm'), t(`period.${period}`))}<div class="rows">${rows}</div>${heat}`);
}

