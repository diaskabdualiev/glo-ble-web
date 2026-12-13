// Device card: battery, live session status, firmware, clock, last error.

import { $, html, raw, setHTML, cardHead } from './dom.js';
import * as I from './i18n.js';
import { t } from './i18n.js';
import { ring } from './charts.js';
import * as P from './protocol.js';
import { S, recordsOf, devicesList } from './state.js';

const row = (l, v, sub) => html`<div class="row"><span>${l}</span><b>${v}${sub ? html`<small>${sub}</small>` : ''}</b></div>`;

function batteryBlock(b, label) {
  if (!b) return '';
  const lvl = b.level;
  const cls = lvl < 20 ? 'low' : lvl < 45 ? 'mid' : '';
  const charging = t(`device.charging.${b.charging}`);
  return html`<div class="dev-top">
    <div class="ring-box">${raw(ring({ value: lvl, cls }))}<b>${lvl}%</b></div>
    <div class="dev-bat"><b>${label || t('device.battery')}</b>
      ${b.sticksLeft != null ? html`<p class="fine">${t('device.sticksLeft', { sticks: t('sticks', { n: b.sticksLeft }) })}</p>` : ''}
      ${charging ? html`<p class="fine good">${charging}</p>` : ''}
      ${b.authentic === false ? html`<p class="fine bad">${t('device.notAuthentic')}</p>` : ''}
    </div></div>`;
}

export function statusText(st, family) {
  if (!st) return null;
  const [m0, m1] = P.modeNames(family);
  const k = (key, n) => (I.has(`${key}.${n}`) ? t(`${key}.${n}`, { m0, m1 }) : t('state.unknown', { n }));
  const parts = [k('state.session', st.session)];
  if (st.session !== 0 || st.device !== 0) parts.push(k('state.device', st.device));
  if (st.pen != null) parts.push(t(st.pen ? 'state.pen.in' : 'state.pen.out'));
  if (st.stick != null) parts.push(k('state.stick', st.stick));
  return { text: parts.join(' · '), active: st.session !== 0 };
}

function errorText(err, family, offsetMs) {
  const one = (e) => {
    if (!e || e.code === 0) return null;
    const desc = I.errorName(e.code, P.errorTable(family));
    const ms = e.real ?? P.resolveRecordTime(e.ts, { offsetMs });
    return { desc: `${desc} (${e.code})`, when: ms != null ? I.fmtDateTime(ms) : '' };
  };
  if (!err) return null;
  if (err.case || err.pen) return [one(err.case), one(err.pen)].filter(Boolean);
  return [one(err)].filter(Boolean);
}

export function renderDevice(ctx) {
  const el = $('cardDevice');
  const dev = ctx.dev;
  if (!dev) {
    const n = devicesList().filter((d) => d.mine).length;
    setHTML(el, n ? html`${cardHead(t('device.title'))}<p class="fine">${t('device.pickOne')}</p>` : '');
    return;
  }
  const L = S.live.get(dev.serial) || {};
  const link = S.links.get(dev.serial);
  const connected = !!link?.connected;
  const fam = P.FAMILIES[dev.family];
  const parts = [];

  if (connected && L.battery) {
    if (L.battery.case) parts.push(html`<div class="dev-two">${batteryBlock(L.battery.case, t('device.case'))}${batteryBlock(L.battery.pen, t('device.pen'))}</div>`);
    else parts.push(batteryBlock(L.battery));
  }
  if (connected) {
    const s = statusText(L.status, dev.family);
    if (s) parts.push(html`<p><span class="status-pill ${s.active ? 'active' : ''}">${t('device.status')}: ${s.text}</span></p>`);
  } else {
    parts.push(html`<p class="fine">${t('device.connectForLive')}</p>`);
  }

  const rows = [];
  rows.push(row(t('device.family'), fam ? fam.label : dev.family || '—', dev.family ? `0x${dev.family}` : ''));
  if (dev.fw) rows.push(row(t('device.firmware'), dev.fw, dev.ble ? `${t('device.ble')} ${dev.ble}` : ''));
  rows.push(row(t('device.serial'), html`<span class="mono">${dev.serial}</span>`));
  if (dev.penSerial) rows.push(row(t('device.penSerial'), html`<span class="mono">${dev.penSerial}</span>`));
  rows.push(row(t('device.stored'), `${dev.storedCount ?? '—'} / ${recordsOf(dev.serial).length}`));
  if (connected) {
    const clock = L.clockSet == null ? t('device.clock.unknown') : L.clockSet ? t('device.clock.ok', { s: Math.abs(L.clockDriftS ?? 0) }) : t('device.clock.unset');
    rows.push(row(t('device.clock'), clock));
    if (L.lock) rows.push(row(t('device.lock'), L.lock.locked || L.lock.status === 1 ? t('device.locked') : t('device.unlocked')));
    if (L.led != null) rows.push(row(t('device.led'), `${L.led}%`));
    if (L.haptic != null) rows.push(row(t('device.haptic'), `${L.haptic}`, t('device.readOnly')));
    if (L.buzzer != null) rows.push(row(t('device.buzzer'), `${L.buzzer}`, t('device.readOnly')));
    const errs = errorText(L.error, dev.family, L.offsetMs ?? dev.relOffsetMs);
    if (errs) {
      rows.push(errs.length
        ? errs.map((e) => row(t('device.lastError'), e.desc, e.when))
        : row(t('device.lastError'), t('device.noError')));
    }
  } else if (dev.lastSeen) {
    rows.push(row(t('device.lastSeenL'), I.fmtDateTime(dev.lastSeen)));
  }
  setHTML(el, html`${cardHead(dev.name || t('device.title'), connected ? t('connect.connected') : '')}${parts}<div class="rows">${rows}</div>`);
}
