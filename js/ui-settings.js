// Device settings. Only what the official app writes; every write: confirm → write → read back → compare → log.
// The bytes come from protocol.js encoders and pass assertSafeWrite() again inside the link.

import { $, html, setHTML, cardHead, confirmDialog, toast } from './dom.js';
import { t } from './i18n.js';
import * as I from './i18n.js';
import * as P from './protocol.js';
import { S, render, saveDevice } from './state.js';
import { log } from './log.js';

let busy = false;
let ledDraft = null; // slider value not yet applied

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const live = (serial) => S.live.get(serial) || {};

/**
 * One guarded write.
 * spec: {setting, value (text), code, bytes, check(decoded) → bool, decode(view), show(decoded) → text, note, danger}
 */
async function guardedWrite(link, dev, spec) {
  if (busy) { toast(t('write.busy')); return; }
  try { P.assertSafeWrite(link.family, spec.code, spec.bytes); } catch (e) { toast(e.message, 'err'); return; }
  const ok = await confirmDialog({
    title: t('confirm.title'),
    what: t('confirm.what', { setting: spec.setting, value: spec.value }),
    bytes: t('confirm.bytes', { char: spec.code.toUpperCase(), hex: P.hex(spec.bytes).replace(/(..)(?!$)/g, '$1 ') }),
    note: spec.note || '',
    ok: t('confirm.ok'),
    cancel: t('confirm.cancel'),
    danger: spec.danger,
  });
  if (!ok) { log(`write cancelled: ${spec.setting}`); return; }
  busy = true;
  render();
  try {
    log(`write ${spec.code} ${P.hex(spec.bytes)} (${spec.setting}: ${spec.value})`);
    await link.write(spec.code, spec.bytes);
    await sleep(350);
    const back = await link.read(spec.code);
    const decoded = back ? spec.decode(back) : null;
    log(`read back ${spec.code}: ${back ? P.hex(back) : '—'}`);
    if (decoded != null && spec.check(decoded)) {
      spec.apply?.(decoded);
      toast(t('write.ok', { setting: spec.setting, value: spec.show(decoded) }), 'ok');
      log(`verified: ${spec.setting}`);
    } else {
      if (decoded != null) spec.apply?.(decoded);
      toast(t('write.mismatch', { setting: spec.setting, got: decoded != null ? spec.show(decoded) : '—' }), 'err');
      log(`mismatch after write: ${spec.setting}`, 'warn');
    }
    if (spec.after) await spec.after();
  } catch (e) {
    toast(t('write.failed', { setting: spec.setting, msg: e.message }), 'err');
    log(`write failed: ${spec.setting}: ${e.message}`, 'error');
  } finally {
    busy = false;
    render();
  }
}

// ---------------------------------------------------------------- actions (called from app.js)

export function settingsAction(action, el, ctx) {
  const dev = ctx.dev;
  const link = dev && S.links.get(dev.serial);
  if (!link?.connected) return;
  const L = live(dev.serial);
  const fam = link.family;
  const onOff = (v) => (v ? t('settings.on') : t('settings.off'));

  if (action === 'set-clock') {
    const now = Math.floor(Date.now() / 1000);
    guardedWrite(link, dev, {
      setting: t('settings.clock'), value: I.fmtDateTime(now * 1000), code: P.CHAR.time, bytes: P.encodeTime(now),
      note: t('settings.clock.note'),
      decode: P.decodeTime, show: (s) => I.fmtDateTime(s * 1000),
      check: (s) => Math.abs(s - Math.floor(Date.now() / 1000)) <= 5,
      apply: (s) => { L.clockSet = s >= P.TIME_THRESHOLD_S; L.clockDriftS = s - Math.round(Date.now() / 1000); },
      after: () => saveDevice(dev),
    });
  } else if (action === 'led-input') {
    ledDraft = Number(el.value);
    const out = el.closest('.set').querySelector('[data-role="ledval"]');
    if (out) out.textContent = `${ledDraft}%`;
  } else if (action === 'led-apply') {
    const v = ledDraft ?? L.led ?? P.LED_MAX;
    guardedWrite(link, dev, {
      setting: t('settings.led'), value: `${v}%`, code: P.CHAR.led, bytes: P.encodeLed(v),
      decode: P.decodeLevel, show: (x) => `${x}%`, check: (x) => x === v,
      apply: (x) => { L.led = x; ledDraft = null; },
    });
  } else if (action === 'flag') {
    const kind = el.dataset.flag;
    const cur = !!L.status?.[kind];
    guardedWrite(link, dev, {
      setting: t(`settings.${kind}`), value: onOff(!cur), code: P.CHAR.status, bytes: P.encodeStatusFlag(kind, !cur),
      decode: (v) => P.decodeStatus(v, fam), show: (s) => onOff(s[kind]), check: (s) => s[kind] === !cur,
      apply: (s) => { L.status = s; },
    });
  } else if (action === 'heating-mode') {
    const cur = !!L.heatingMode?.boost;
    const [m0, m1] = P.modeNames(fam);
    guardedWrite(link, dev, {
      setting: t('settings.heatingMode'), value: cur ? m0 : m1, code: P.CHAR.heating, bytes: P.encodeHeatingMode(!cur),
      decode: P.decodeHeatingMode, show: (h) => (h.boost ? m1 : m0), check: (h) => h.boost === !cur,
      apply: (h) => { L.heatingMode = h; },
    });
  } else if (action === 'find') {
    const on = !(L.find?.alerting);
    guardedWrite(link, dev, {
      setting: t('settings.find'), value: on ? t('settings.find.start') : t('settings.find.stop'), code: P.CHAR.find, bytes: P.encodeFind(on),
      decode: P.decodeFind, show: (f) => (f.alerting ? `${t('settings.on')}, ${f.seconds} s` : t('settings.off')), check: (f) => f.alerting === on,
      apply: (f) => { L.find = f; },
    });
  } else if (action === 'lock') {
    const on = !L.lock?.locked;
    guardedWrite(link, dev, {
      setting: t('settings.lock'), value: on ? t('settings.lock.on') : t('settings.lock.off'), code: P.CHAR.lock, bytes: P.encodeLock(on),
      note: on ? t('settings.lock.desc') : '', danger: on,
      decode: (v) => P.decodeLock(v, fam), show: (l) => (l.locked ? t('device.locked') : t('device.unlocked')), check: (l) => l.locked === on,
      apply: (l) => { L.lock = l; },
    });
  }
}

// ---------------------------------------------------------------- view

const sw = (on, attrs, disabled) => html`<button type="button" class="switch" role="switch" aria-checked="${on ? 'true' : 'false'}" ${attrs} ${disabled ? 'disabled' : ''}></button>`;

export function renderSettings(ctx) {
  const el = $('cardSettings');
  const dev = ctx.dev;
  if (!dev) { setHTML(el, ''); return; }
  const link = S.links.get(dev.serial);
  const head = cardHead(t('settings.title'));
  const notOffered = html`<p class="notoffered">${t('settings.notOffered')}</p>`;
  if (!link?.connected) {
    setHTML(el, html`${head}<p class="fine">${t('settings.connectFirst')}</p>${notOffered}`);
    return;
  }
  const cap = P.capabilities(link.family);
  const L = live(dev.serial);
  const dis = busy;
  const items = [];
  const item = (title, desc, control, cls = '') => html`<div class="set ${cls}"><div class="set-l"><b>${title}</b>${desc ? html`<small>${desc}</small>` : ''}</div><div class="set-c">${control}</div></div>`;

  if (cap.clock) items.push(item(t('settings.clock'), t('settings.clock.desc'), html`<button type="button" class="btn small" data-action="set-clock" ${dis ? 'disabled' : ''}>${t('settings.clock.btn')}</button>`));
  if (cap.led && L.led != null) {
    const v = Math.min(P.LED_MAX, Math.max(P.LED_MIN, L.led));
    items.push(item(t('settings.led'), t('settings.led.desc', { min: P.LED_MIN, max: P.LED_MAX }), html`
      <input type="range" class="range" min="${P.LED_MIN}" max="${P.LED_MAX}" step="1" value="${v}" data-action="led-input" aria-label="${t('settings.led')}">
      <span class="range-val" data-role="ledval">${v}%</span>
      <button type="button" class="btn small" data-action="led-apply" ${dis ? 'disabled' : ''}>${t('settings.led.btn')}</button>`, 'col'));
  }
  const st = L.status || {};
  for (const kind of ['eos', 'autoStart', 'autoStop']) {
    if (cap[kind] && st[kind] != null) items.push(item(t(`settings.${kind}`), t(`settings.${kind}.desc`), sw(st[kind], html`data-action="flag" data-flag="${kind}" aria-label="${t(`settings.${kind}`)}"`, dis)));
  }
  if (cap.heatingMode && L.heatingMode) {
    const [m0, m1] = P.modeNames(link.family);
    items.push(item(t('settings.heatingMode'), `${m0} / ${m1}`, html`<button type="button" class="btn small" data-action="heating-mode" ${dis ? 'disabled' : ''}>${L.heatingMode.boost ? m1 : m0}</button>`));
  }
  if (cap.find && L.find) {
    items.push(item(t('settings.find'), t('settings.find.desc'), html`<button type="button" class="btn small" data-action="find" ${dis ? 'disabled' : ''}>${L.find.alerting ? t('settings.find.stop') : t('settings.find.start')}</button>`));
  }
  if (cap.lock && L.lock && L.lock.locked != null) {
    items.push(item(t('settings.lock'), html`<span class="lock-note">${t('settings.lock.desc')}</span>`, html`<button type="button" class="btn small ${L.lock.locked ? '' : 'danger'}" data-action="lock" ${dis ? 'disabled' : ''}>${L.lock.locked ? t('settings.lock.off') : t('settings.lock.on')}</button>`));
  }
  setHTML(el, html`${head}<p class="fine">${t('settings.note')}</p>${items}${notOffered}
    ${link.demo ? '' : html`<p class="notoffered">${t('settings.untested')}</p>`}`);
  const range = el.querySelector('input[data-action="led-input"]');
  if (range && ledDraft != null) {
    range.value = String(ledDraft);
    el.querySelector('[data-role="ledval"]').textContent = `${ledDraft}%`;
  }
}
