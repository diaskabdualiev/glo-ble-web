// "My data": device name, mine flag, count-from date, stick threshold, export/import, remove.

import { $, html, setHTML, cardHead, download, toast, confirmDialog } from './dom.js';
import { t } from './i18n.js';
import * as I from './i18n.js';
import { toJSON, fromJSON, toCSV, fromCSV } from './store.js';
import { modeNames } from './protocol.js';
import { S, data, devicesList, recordsOf, saveDevice, mergeRecords, forgetDevice, render, savePrefs } from './state.js';
import { log } from './log.js';

const dateValue = (ms) => {
  if (ms == null) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const parseDate = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null;
};
const stamp = () => new Date().toISOString().slice(0, 10);

export function exportJSON() {
  const set = data();
  const devices = [...set.devices.values()];
  const records = devices.flatMap((d) => recordsOf(d.serial));
  download(`glo-stats-${stamp()}.json`, JSON.stringify(toJSON(devices, records), null, 1), 'application/json');
  log(`export JSON: ${devices.length} devices, ${records.length} records`);
}

export function exportCSV() {
  const set = data();
  const devices = [...set.devices.values()];
  const records = devices.flatMap((d) => recordsOf(d.serial));
  const names = Object.fromEntries(devices.map((d) => [d.serial, d.name]));
  const families = Object.fromEntries(devices.map((d) => [d.serial, d.family]));
  const csv = toCSV(records, { names, families, exitText: (c) => I.exitName(c), modeText: (m, f) => modeNames(f)[m] ?? String(m) });
  download(`glo-stats-${stamp()}.csv`, '﻿' + csv, 'text/csv;charset=utf-8');
  log(`export CSV: ${records.length} records`);
}

/** Import a JSON or CSV file the user picked. */
export async function importFile(file) {
  try {
    const text = await file.text();
    const parsed = /^\s*[[{]/.test(text) ? fromJSON(JSON.parse(text)) : fromCSV(text);
    const set = data();
    for (const d of parsed.devices) {
      const old = set.devices.get(d.serial);
      await saveDevice(old ? { ...d, ...old } : { mine: false, ...d, firstSeen: d.firstSeen ?? Date.now() });
    }
    const res = await mergeRecords(parsed.records);
    if (!S.current && parsed.devices[0]) S.current = parsed.devices[0].serial;
    toast(t('data.import.done', { d: parsed.devices.length, n: res.added }), 'ok');
    log(`import ${file.name}: ${parsed.devices.length} devices, ${res.added} new records, ${res.conflicts} conflicts`);
  } catch (e) {
    toast(t('data.import.failed', { msg: e.message }), 'err');
    log(`import failed: ${e.message}`, 'error');
  }
  render();
}

export async function dataAction(action, el, ctx) {
  const dev = ctx.dev;
  if (action === 'export-json') exportJSON();
  else if (action === 'export-csv') exportCSV();
  else if (action === 'import') $('fileImport').click();
  else if (action === 'threshold') {
    const v = Math.max(0, Math.min(600, Math.round(Number(el.value) || 0)));
    S.minInterruptedSec = v;
    savePrefs();
    render();
  } else if (!dev) {
    // the rest needs a device
  } else if (action === 'rename') {
    dev.name = el.value.trim().slice(0, 40) || dev.serial;
    await saveDevice(dev);
    render();
  } else if (action === 'mine') {
    dev.mine = el.checked;
    await saveDevice(dev);
    render();
  } else if (action === 'count-from') {
    dev.countFrom = parseDate(el.value);
    await saveDevice(dev);
    log(`count from ${el.value || '—'} for ${dev.name}`);
    render();
  } else if (action === 'forget') {
    const ok = await confirmDialog({ title: t('data.forget'), what: t('data.forget.confirm', { name: dev.name }), ok: t('data.forget.ok'), cancel: t('confirm.cancel'), danger: true });
    if (!ok) return;
    const link = S.links.get(dev.serial);
    if (link && !link.demo) link.disconnect();
    await forgetDevice(dev.serial);
    toast(t('data.forgot', { name: dev.name }));
    log(`removed from browser: ${dev.name}`);
    render();
  }
}

export function renderData(ctx) {
  const el = $('cardData');
  const dev = ctx.dev;
  const any = devicesList().length > 0;
  const parts = [html`<p class="fine">${t('data.note')}</p>`];
  if (dev) {
    parts.push(html`
      <label class="field"><span>${t('data.name')}</span><input type="text" maxlength="40" value="${dev.name || ''}" data-action="rename"></label>
      <label class="field check"><input type="checkbox" ${dev.mine ? 'checked' : ''} data-action="mine"><span><b>${t('data.mine')}</b><br><small class="muted">${t('data.mine.desc')}</small></span></label>
      <label class="field"><span>${t('data.countFrom')}</span><input type="date" value="${dateValue(dev.countFrom)}" data-action="count-from"><small>${t('data.countFrom.desc')}</small></label>`);
  }
  if (any) {
    parts.push(html`<label class="field"><span>${t('data.threshold')}</span>
      <span class="inl"><input type="number" min="0" max="600" step="10" value="${S.minInterruptedSec}" data-action="threshold"><small class="muted">${t('data.threshold.unit')}</small></span></label>`);
  }
  parts.push(html`<div class="btn-row">
    ${any ? html`<button type="button" class="btn small" data-action="export-json">${t('data.export.json')}</button>
    <button type="button" class="btn small" data-action="export-csv">${t('data.export.csv')}</button>` : ''}
    <button type="button" class="btn small" data-action="import" ${S.demo ? 'disabled' : ''}>${t('data.import')}</button></div>`);
  if (dev && !dev.demo) parts.push(html`<div class="btn-row"><button type="button" class="btn small danger" data-action="forget">${t('data.forget')}</button></div>`);
  setHTML(el, html`${cardHead(t('data.title'))}${parts}`);
}
