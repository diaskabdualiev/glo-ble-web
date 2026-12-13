// Tiny SVG chart builders. They return markup strings; colours come from CSS classes.
// Pure module (no DOM), so it can be unit-tested in Node.

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r1 = (n) => Math.round(n * 10) / 10;

/** Nice upper bound for an axis: 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 × 10^k (little wasted headroom). */
export function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (v <= m * p) return m * p;
  return 10 * p;
}

/** Every k-th label so that labels of ~`charW` px each fit. */
export function labelStep(n, width, maxChars, charW = 6.2) {
  const per = width / Math.max(1, n);
  const need = maxChars * charW + 6;
  return Math.max(1, Math.ceil(need / per));
}

/**
 * Vertical bar chart.
 * opts: values[], labels[], width, height, highlight (index), avg (number|null), avgLabel,
 *       fmt (value → text), titles[] (tooltip per bar), classes[] (extra class per bar)
 */
export function barChart(opts) {
  const { values, labels = [], width = 320, height = 150, highlight = -1, avg = null, avgLabel = '', fmt = (v) => String(v), titles = [], classes = [] } = opts;
  const n = values.length;
  const top = 16;
  const bottom = 18;
  const plotH = height - top - bottom;
  const finite = values.filter((v) => v != null && Number.isFinite(v));
  const max = niceMax(Math.max(avg ?? 0, ...finite, 0));
  const slot = width / Math.max(1, n);
  const gap = slot > 14 ? Math.min(6, slot * 0.22) : Math.max(1, slot * 0.18);
  const bw = Math.max(1, slot - gap);
  const maxChars = Math.max(1, ...labels.map((l) => String(l ?? '').length));
  const step = labelStep(n, width, maxChars);
  const showVals = slot >= 18;
  const y = (v) => top + plotH - (plotH * v) / max;
  let s = `<svg class="chart" viewBox="0 0 ${r1(width)} ${height}" width="100%" height="${height}" role="img" aria-label="${esc(opts.aria || '')}">`;
  s += `<line class="axis" x1="0" y1="${top + plotH + 0.5}" x2="${r1(width)}" y2="${top + plotH + 0.5}"/>`;
  values.forEach((v, i) => {
    const x = i * slot + gap / 2;
    const val = v ?? 0;
    const h = Math.max(val > 0 ? 2 : 0, (plotH * val) / max);
    const cls = ['bar', i === highlight ? 'hl' : '', classes[i] || ''].filter(Boolean).join(' ');
    const title = titles[i] ?? `${labels[i] ?? ''}: ${fmt(val)}`;
    if (h > 0) {
      s += `<rect class="${cls}" x="${r1(x)}" y="${r1(top + plotH - h)}" width="${r1(bw)}" height="${r1(h)}" rx="${Math.min(4, bw / 3).toFixed(1)}"><title>${esc(title)}</title></rect>`;
    } else {
      s += `<rect class="bar zero" x="${r1(x)}" y="${r1(top + plotH - 1)}" width="${r1(bw)}" height="1"><title>${esc(title)}</title></rect>`;
    }
    if (val > 0 && (showVals || i === highlight)) {
      s += `<text class="val${i === highlight ? ' hl' : ''}" x="${r1(x + bw / 2)}" y="${r1(y(val) - 4)}" text-anchor="middle">${esc(fmt(val))}</text>`;
    }
    const lbl = labels[i];
    const isLast = i === n - 1;
    // regular labels every `step` bars; the last bar (usually "now") always gets its label,
    // and a regular label too close to it is dropped so the two never collide
    const regular = i % step === 0 && (isLast || n - 1 - i >= Math.max(1, step * 0.8));
    if (lbl != null && lbl !== '' && (regular || isLast)) {
      s += `<text class="lbl${i === highlight ? ' hl' : ''}" x="${r1(x + bw / 2)}" y="${height - 4}" text-anchor="middle">${esc(lbl)}</text>`;
    }
  });
  if (avg != null && avg > 0) {
    const ay = r1(y(avg));
    s += `<line class="avg" x1="0" y1="${ay}" x2="${r1(width)}" y2="${ay}"/>`;
    s += `<text class="avgtxt" x="${r1(width - 2)}" y="${r1(ay - 4)}" text-anchor="end">${esc(avgLabel)} ${esc(fmt(avg))}</text>`;
  }
  return s + '</svg>';
}

/**
 * 24-hour timeline with one dot per session.
 * items: [{minute (0..1440), kind: 'standard'|'boost'|'interrupted', title}]
 */
export function timeline({ items, width = 320, height = 58, nowMinute = null }) {
  const pad = 8;
  const w = width - pad * 2;
  const x = (m) => pad + (w * m) / 1440;
  const cy = 22;
  let s = `<svg class="chart timeline" viewBox="0 0 ${r1(width)} ${height}" width="100%" height="${height}" role="img">`;
  s += `<line class="track" x1="${pad}" y1="${cy}" x2="${r1(width - pad)}" y2="${cy}"/>`;
  if (nowMinute != null) {
    s += `<line class="track done" x1="${pad}" y1="${cy}" x2="${r1(x(nowMinute))}" y2="${cy}"/>`;
  }
  for (let h = 0; h <= 24; h += 3) {
    const xx = r1(x(h * 60));
    s += `<line class="tick" x1="${xx}" y1="${cy + 9}" x2="${xx}" y2="${cy + 13}"/>`;
    if (h % 6 === 0) s += `<text class="lbl" x="${xx}" y="${height - 6}" text-anchor="middle">${h}</text>`;
  }
  for (const it of items) {
    s += `<circle class="dot ${esc(it.kind)}" cx="${r1(x(it.minute))}" cy="${cy}" r="6.5"><title>${esc(it.title || '')}</title></circle>`;
  }
  if (nowMinute != null) {
    s += `<circle class="now" cx="${r1(x(nowMinute))}" cy="${cy}" r="3"/>`;
  }
  return s + '</svg>';
}

/** A ring gauge (battery). value 0..100. */
export function ring({ value, size = 64, stroke = 7, cls = '' }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value ?? 0));
  return `<svg class="ring ${esc(cls)}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">`
    + `<circle class="ring-bg" cx="${size / 2}" cy="${size / 2}" r="${r1(r)}" stroke-width="${stroke}" fill="none"/>`
    + `<circle class="ring-fg" cx="${size / 2}" cy="${size / 2}" r="${r1(r)}" stroke-width="${stroke}" fill="none" stroke-linecap="round"`
    + ` stroke-dasharray="${r1((c * v) / 100)} ${r1(c)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`
    + '</svg>';
}
