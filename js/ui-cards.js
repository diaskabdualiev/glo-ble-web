// Statistic cards: hours, weekdays, durations, modes, breaks, interrupted sessions, session list.

import { $, html, raw, setHTML, cardHead } from './dom.js';
import * as I from './i18n.js';
import { t } from './i18n.js';
import { barChart } from './charts.js';
import { dayKey } from './stats.js';
import { modeNames, exitKind } from './protocol.js';
import { chartWidth } from './ui-stats.js';
import { S } from './state.js';

const row = (l, v, sub) => html`<div class="row"><span>${l}</span><b>${v}${sub ? html`<small>${sub}</small>` : ''}</b></div>`;
const empty = () => html`<p class="empty">${t('chart.empty')}</p>`;

export function renderHours(ctx) {
  const el = $('cardHours');
  const { st } = ctx;
  if (!st.total) { setHTML(el, html`${cardHead(t('chart.hours'))}${empty()}`); return; }
  const max = Math.max(...st.byHour);
  const peak = st.byHour.indexOf(max);
  const chart = barChart({
    values: st.byHour, width: chartWidth(el), height: 130, highlight: peak,
    labels: st.byHour.map((_, h) => (h % 3 === 0 ? String(h) : '')),
    titles: st.byHour.map((v, h) => `${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59 — ${t('sticks', { n: v })}`),
    aria: t('chart.hours'),
  });
  setHTML(el, html`${cardHead(t('chart.hours'), t('chart.hours.sub'))}${raw(chart)}`);
}

export function renderWeekdays(ctx) {
  const el = $('cardWeekdays');
  const { st } = ctx;
  const vals = st.byWeekdayAvg;
  if (ctx.period === 'today' || vals.every((v) => v == null)) {
    setHTML(el, html`${cardHead(t('chart.weekdays'), t('chart.weekdays.sub'))}<p class="empty">${ctx.period === 'today' ? t('chart.needDays') : t('chart.empty')}</p>`);
    return;
  }
  const wd = t('weekdays.short');
  const finite = vals.filter((v) => v != null);
  const maxV = Math.max(...finite);
  const chart = barChart({
    values: vals.map((v) => v ?? 0), labels: wd, width: chartWidth(el), height: 130,
    highlight: vals.indexOf(maxV), fmt: (v) => I.fmtAvg(v),
    titles: vals.map((v, i) => `${wd[i]} — ${v == null ? t('hero.noData') : I.fmtAvg(v)}`),
    aria: t('chart.weekdays'),
  });
  setHTML(el, html`${cardHead(t('chart.weekdays'), t('chart.weekdays.sub'))}${raw(chart)}`);
}

export function renderDurations(ctx) {
  const el = $('cardDurations');
  const { st } = ctx;
  const d = st.durations;
  if (!st.sessionsCount) { setHTML(el, html`${cardHead(t('chart.durations'))}${empty()}`); return; }
  const labels = ['<1', '1–2', '2–3', '3–4', '4–5', '5–6', '6+'];
  const peak = d.hist.indexOf(Math.max(...d.hist));
  const chart = barChart({
    values: d.hist, labels, width: chartWidth(el), height: 110, highlight: peak,
    titles: d.hist.map((v, i) => `${labels[i]} ${t('unit.min')} — ${v}`),
    aria: t('chart.durations'),
  });
  setHTML(el, html`${cardHead(t('chart.durations'), t('unit.minutes'))}
    <div class="bignum">${I.fmtSec(d.avg)}</div><p class="fine">${t('stat.avgDuration')} · ${t('stat.median')} ${I.fmtSec(d.median)}${d.min != null ? ` · ${t('stat.range', { min: I.fmtSec(d.min), max: I.fmtSec(d.max) })}` : ''}</p>
    ${raw(chart)}`);
}

export function renderModes(ctx) {
  const el = $('cardModes');
  const { st, family } = ctx;
  const [m0, m1] = modeNames(family);
  const m = st.modes;
  const total = m.standard + m.boost + m.other;
  if (!total) { setHTML(el, html`${cardHead(t('chart.modes'))}${empty()}`); return; }
  const pct = (v) => Math.round((100 * v) / total);
  setHTML(el, html`${cardHead(t('chart.modes'), t('sticks', { n: total }))}
    <div class="split" data-role="split"><i class="s0"></i><i class="s1"></i><i class="s2"></i></div>
    <div class="rows">
      ${row(html`<i class="sw sw-standard"></i>${m0}`, `${m.standard}`, `${pct(m.standard)}%`)}
      ${row(html`<i class="sw sw-boost"></i>${m1}`, `${m.boost}`, `${pct(m.boost)}%`)}
      ${m.other ? row(t('mode.other'), `${m.other}`, `${pct(m.other)}%`) : ''}
    </div>
    ${st.temps.heaterAvgMax != null ? html`<p class="fine">${t('stat.heater', { t: Math.round(st.temps.heaterAvgMax) })}</p>` : ''}`);
  const parts = el.querySelectorAll('[data-role="split"] > i');
  [m.standard, m.boost, m.other].forEach((v, i) => { parts[i].style.width = `${(100 * v) / total}%`; });
}

export function renderBreaks(ctx) {
  const el = $('cardBreaks');
  const { st } = ctx;
  const g = st.gaps;
  if (!st.total) { setHTML(el, html`${cardHead(t('chart.breaks'))}${empty()}`); return; }
  const L = g.longest;
  const span = L ? (L.ongoing ? t('stat.longest.ongoing', { from: I.fmtDateTime(L.from) }) : t('stat.longest.span', { from: I.fmtDateTime(L.from), to: I.fmtDateTime(L.to) })) : '';
  setHTML(el, html`${cardHead(t('chart.breaks'))}
    <div class="bignum">${L ? I.fmtSpan(L.ms) : '—'}</div><p class="fine">${t('stat.longest')}${span ? ` · ${span}` : ''}</p>
    <div class="rows">
      ${row(t('stat.interval'), g.medianSameDay != null ? I.fmtSpan(g.medianSameDay) : '—', t('stat.interval.sub'))}
      ${row(t('stat.sinceLast'), g.sinceLast != null ? I.fmtSpan(g.sinceLast) : '—', g.lastStick != null ? I.fmtDateTime(g.lastStick) : '')}
    </div>`);
}

export function renderInterrupted(ctx) {
  const el = $('cardInterrupted');
  const { st } = ctx;
  const head = cardHead(t('chart.interrupted'), st.sessionsCount ? `${st.interruptedCount} / ${st.sessionsCount}` : '');
  if (!st.interruptedCount) { setHTML(el, html`${head}<p class="empty">${t('stat.noInterrupted')}</p>`); return; }
  const items = st.exits.map((e) => html`<li><span class="${exitKind(e.code) === 'fault' ? 'fault' : ''}">${I.exitName(e.code)}<span class="code">${e.code}</span></span><b>${e.count}</b></li>`);
  const note = S.minInterruptedSec > 0 ? t('stat.threshold', { n: S.minInterruptedSec }) : t('stat.thresholdOff');
  setHTML(el, html`${head}<ul class="ilist">${items}</ul><p class="fine">${note}</p>`);
}

export function renderSessions(ctx) {
  const el = $('cardSessions');
  const { st, family } = ctx;
  const [m0, m1] = modeNames(family);
  const list = [...st.sessions].reverse();
  if (!list.length) { setHTML(el, html`${cardHead(t('sessions.title'))}<p class="empty">${t('sessions.none')}</p>`); return; }
  const shown = list.slice(0, S.sessionsShown);
  const out = [];
  let lastDay = null;
  const multiDay = ctx.period !== 'today';
  for (const r of shown) {
    const dk = dayKey(r.real);
    if (multiDay && dk !== lastDay) { out.push(html`<li class="day">${I.fmtWeekdayDate(r.real)}</li>`); lastDay = dk; }
    const badge = r.exit !== 0 ? html`<span class="badge x">${t('chart.legend.interrupted')}</span>`
      : html`<span class="badge m${r.mode === 1 ? 1 : 0}">${r.mode === 1 ? m1 : m0}</span>`;
    const what = r.exit !== 0 ? I.exitName(r.exit) : r.timeSource === 'offset' ? t('sessions.estimated') : '';
    out.push(html`<li><span class="when">${I.fmtTime(r.real)}<small>#${r.id}</small></span><span>${I.fmtSec(r.dur)}</span><span class="what">${badge}<span>${what}</span></span></li>`);
  }
  const more = list.length > shown.length ? html`<button type="button" class="btn small wide" data-action="more">${t('sessions.more')} (${list.length - shown.length})</button>` : '';
  setHTML(el, html`${cardHead(t('sessions.title'), t('sessions.count', { n: list.length }))}<ul class="slist">${out}</ul>${more}`);
}
