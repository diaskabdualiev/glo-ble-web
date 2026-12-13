// Header buttons, demo banner, connect card, device tabs and the period switch.

import { $, html, raw, setHTML } from './dom.js';
import { t, getLang } from './i18n.js';
import { bluetoothAvailable } from './ble.js';
import * as P from './protocol.js';
import { S, devicesList, ALL_MINE, recordsOf } from './state.js';
import { PERIODS } from './stats.js';

export function renderTop() {
  const demo = $('btnDemo');
  demo.textContent = S.demo ? t('menu.demoExit') : t('menu.demo');
  demo.classList.toggle('on', S.demo);
  $('btnLang').textContent = t('lang.switch');
  $('btnLang').setAttribute('aria-label', getLang() === 'ru' ? 'Switch to English' : 'Переключить на русский');
  const banner = $('demoBanner');
  banner.hidden = !S.demo;
  if (S.demo) setHTML(banner, html`<span>${t('demo.banner')}</span><button type="button" class="btn small" data-action="demo">${t('menu.demoExit')}</button>`);
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $('footPrivacy').textContent = t('footer.privacy');
  $('footDisclaimer').textContent = t('footer.disclaimer');
  $('lnkSource').textContent = t('footer.source');
  $('lnkProtocol').textContent = t('footer.protocol');
}

const secure = () => typeof isSecureContext === 'undefined' || isSecureContext;

export function renderConnect() {
  const el = $('connectCard');
  const cur = S.current && S.current !== ALL_MINE ? S.current : null;
  const link = cur ? S.links.get(cur) : null;
  const dev = cur ? (S.demo ? S.demoData : S.real).devices.get(cur) : null;
  const connected = !!link?.connected;
  const busy = !!S.connecting;
  let state;
  if (busy) state = html`<span class="dot busy"></span><span>${t('connect.connecting', { name: S.connecting })}</span>`;
  else if (connected) state = html`<span class="dot on"></span><b>${dev?.name || link.name}</b><span class="fine">${t('connect.connected')}</span>`;
  else state = html`<span class="dot"></span><span class="muted">${t('connect.disconnected')}</span>`;

  const canBle = bluetoothAvailable() && secure() && !S.demo;
  const actions = [];
  if (S.demo) {
    actions.push(html`<button type="button" class="btn" data-action="demo">${t('menu.demoExit')}</button>`);
  } else if (connected && !link.demo) {
    actions.push(html`<button type="button" class="btn" data-action="disconnect">${t('connect.disconnect')}</button>`);
    actions.push(html`<button type="button" class="btn" data-action="connect" ${canBle ? '' : 'disabled'}>${t('connect.another')}</button>`);
  } else {
    actions.push(html`<button type="button" class="btn primary" data-action="connect" ${canBle && !busy ? '' : 'disabled'}>${devicesList().length ? t('connect.again') : t('connect.button')}</button>`);
  }

  const hints = [];
  if (!S.demo) {
    if (!bluetoothAvailable()) hints.push(html`<div class="hint warn">${t('connect.unsupported')}</div>`);
    else if (!secure()) hints.push(html`<div class="hint warn">${t('connect.insecure')}</div>`);
    if (!connected && canBle) {
      hints.push(html`<div class="hint">${raw(t('connect.howto'))}</div>`);
      hints.push(html`<div class="hint warn">${raw(t('connect.lockWarn'))}</div>`);
      hints.push(html`<div><button type="button" class="btn link" data-action="connect-all">${t('connect.showAll')}</button></div>`);
    }
    if (connected && P.FAMILIES[link.family]?.pieces === 2) {
      const pen = S.live.get(cur)?.status?.pen;
      if (pen === false || S.sync == null) hints.push(html`<div class="hint info">${pen ? t('connect.penIn') : t('connect.penHint')}</div>`);
    }
    if (!devicesList().length && !connected && !busy) hints.push(html`<div class="hint info">${t('connect.empty')}</div>`);
  }

  let progress = '';
  if (S.sync && S.sync.serial === cur) {
    const { got, total } = S.sync;
    progress = html`<p class="fine">${t('sync.progress', { got, total: total ?? '?' })}</p><div class="progress"><i data-role="bar"></i></div>`;
  } else if (connected && dev?.storedCount != null) {
    progress = html`<p class="fine">${t('sync.onDevice', { n: dev.storedCount })} · ${t('records', { n: recordsOf(cur).length })}</p>`;
  }

  setHTML(el, html`<div class="connect-row"><div class="connect-state">${state}</div><div class="connect-actions">${actions}</div></div>
    ${hints.length ? html`<div class="hints">${hints}</div>` : ''}${progress}`);
  const bar = el.querySelector('[data-role="bar"]');
  if (bar && S.sync) bar.style.width = `${S.sync.total ? Math.min(100, (100 * S.sync.got) / S.sync.total) : 30}%`;
}

export function renderTabs() {
  const el = $('tabs');
  const list = devicesList();
  const mine = list.filter((d) => d.mine);
  if (list.length < 2) { setHTML(el, ''); return; }
  const tabs = [];
  if (mine.length >= 2) {
    const n = mine.reduce((a, d) => a + recordsOf(d.serial).length, 0);
    tabs.push(html`<button type="button" class="tab" role="tab" data-action="tab" data-serial="${ALL_MINE}" aria-selected="${S.current === ALL_MINE}"><span>${t('data.allMine')}</span><small>${t('records', { n })}</small></button>`);
  }
  for (const d of list) {
    const on = !!S.links.get(d.serial)?.connected;
    tabs.push(html`<button type="button" class="tab" role="tab" data-action="tab" data-serial="${d.serial}" aria-selected="${S.current === d.serial}"><span>${d.name || d.serial}${on ? html`<i class="live"></i>` : ''}</span><small>${P.FAMILIES[d.family]?.label || ''} · ${t('records', { n: recordsOf(d.serial).length })}</small></button>`);
  }
  setHTML(el, html`${tabs}`);
}

export function renderPeriods(hasData) {
  const el = $('periods');
  if (!hasData) { setHTML(el, ''); return; }
  setHTML(el, html`${PERIODS.map((p) => html`<button type="button" role="tab" data-action="period" data-period="${p}" aria-selected="${S.period === p}">${t(`period.${p}`)}</button>`)}`);
}
