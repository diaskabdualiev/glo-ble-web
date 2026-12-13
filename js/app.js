// Entry point: wires state, Bluetooth, demo and all cards together.
// URL options: ?lang=en|ru picks the language; ?demo=1 loads synthetic sample data (screenshots and tests only, not in the UI).

import { $ } from './dom.js';
import * as I from './i18n.js';
import { openStore } from './store.js';
import { computeStats } from './stats.js';
import { generateDemo, FakeLink } from './demo.js';
import { S, ALL_MINE, data, loadPrefs, savePrefs, loadAll, devicesList, recordsOf, fixCurrent, setRenderer, render } from './state.js';
import { log, onLog, renderLog } from './log.js';
import { connectGlo, disconnect } from './sync.js';
import { renderTop, renderConnect, renderTabs, renderPeriods } from './ui-connect.js';
import { renderHero, renderMainChart, renderContextChart } from './ui-stats.js';
import { renderHours, renderWeekdays, renderDurations, renderModes, renderBreaks, renderInterrupted, renderSessions } from './ui-cards.js';
import { renderDevice } from './ui-device.js';
import { renderSettings, settingsAction } from './ui-settings.js';
import { renderData, dataAction, importFile } from './ui-data.js';

const STAT_CARDS = ['hero', 'chartMain', 'chartContext', 'cardHours', 'cardWeekdays', 'cardDurations', 'cardModes', 'cardBreaks', 'cardInterrupted', 'cardSessions'];

/** What is on screen: one device, or all "mine" devices added up. */
function context() {
  const set = data();
  const period = S.period;
  const minInt = S.minInterruptedSec;
  let dev = null;
  let recs = [];
  let countFrom = 0;
  let family = null;
  if (S.current === ALL_MINE) {
    const mine = devicesList().filter((d) => d.mine);
    for (const d of mine) recs.push(...recordsOf(d.serial).filter((r) => r.real != null && r.real >= (d.countFrom || 0)));
    family = mine[0]?.family ?? null;
  } else if (S.current && set.devices.has(S.current)) {
    dev = set.devices.get(S.current);
    recs = recordsOf(dev.serial);
    countFrom = dev.countFrom || 0;
    family = dev.family;
  }
  const st = computeStats(recs, { period, countFrom, minInterruptedSec: minInt });
  const weekAvg = period === 'today' ? computeStats(recs, { period: 'week', countFrom, minInterruptedSec: minInt }).avgPerDay : null;
  return { dev, recs, countFrom, family, period, minInt, st, weekAvg };
}

function renderAll() {
  fixCurrent();
  document.documentElement.lang = I.getLang();
  renderTop();
  renderConnect();
  renderTabs();
  const ctx = context();
  const hasData = ctx.recs.length > 0;
  renderPeriods(hasData);
  if (hasData) {
    renderHero(ctx);
    renderMainChart(ctx);
    renderContextChart(ctx);
    renderHours(ctx);
    renderWeekdays(ctx);
    renderDurations(ctx);
    renderModes(ctx);
    renderBreaks(ctx);
    renderInterrupted(ctx);
    renderSessions(ctx);
  } else {
    for (const id of STAT_CARDS) { const el = $(id); el._last = ''; el.innerHTML = ''; }
  }
  renderDevice(ctx);
  renderSettings(ctx);
  renderData(ctx);
  renderLog();
  lastCtx = ctx;
}
let lastCtx = null;

// ---------------------------------------------------------------- demo

let savedCurrent = null;
function enterDemo() {
  const g = generateDemo();
  S.demoData = { devices: new Map([[g.device.serial, g.device]]), records: new Map([[g.device.serial, new Map(g.records.map((r) => [r.id, { serial: g.device.serial, ...r }]))]]) };
  const link = new FakeLink(g.device.family);
  link.serial = g.device.serial;
  S.links.set(g.device.serial, link);
  S.live.set(g.device.serial, { ...g.live, clockSet: true, find: { alerting: false, seconds: 0 } });
  savedCurrent = S.current;
  S.demo = true;
  S.current = g.device.serial;
  S.sessionsShown = 30;
  log('demo mode on (synthetic data)');
}

function exitDemo() {
  for (const serial of S.demoData?.devices.keys() || []) { S.links.delete(serial); S.live.delete(serial); }
  S.demo = false;
  S.demoData = null;
  S.current = savedCurrent;
  log('demo mode off');
}

// ---------------------------------------------------------------- events

async function onAction(action, el) {
  switch (action) {
    case 'demo': S.demo ? exitDemo() : enterDemo(); break;
    case 'lang': S.lang = I.getLang() === 'ru' ? 'en' : 'ru'; I.setLang(S.lang); savePrefs(); break;
    case 'connect': await connectGlo(false); break;
    case 'connect-all': await connectGlo(true); break;
    case 'disconnect': if (S.current) disconnect(S.current); break;
    case 'tab': S.current = el.dataset.serial; S.sessionsShown = 30; savePrefs(); break;
    case 'period': S.period = el.dataset.period; S.sessionsShown = 30; savePrefs(); break;
    case 'more': S.sessionsShown += 50; break;
    case 'set-clock': case 'led-apply': case 'led-input': case 'flag': case 'heating-mode': case 'find': case 'lock':
      settingsAction(action, el, lastCtx || context()); return;
    default:
      await dataAction(action, el, lastCtx || context());
      return;
  }
  render();
}

const CHANGE_ACTIONS = new Set(['rename', 'mine', 'count-from', 'threshold']);

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || el.tagName === 'INPUT') return;
  onAction(el.dataset.action, el).catch((err) => log(`${el.dataset.action}: ${err.message}`, 'error'));
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-action]');
  if (el && CHANGE_ACTIONS.has(el.dataset.action)) onAction(el.dataset.action, el);
});
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-action="led-input"]');
  if (el) settingsAction('led-input', el, lastCtx || context());
});
$('fileImport').addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) importFile(f);
});

let resizeTimer = 0;
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(render, 150);
});
setInterval(render, 30e3); // "N min ago" and today's timeline move on

// ---------------------------------------------------------------- start

async function start() {
  loadPrefs();
  const params = new URLSearchParams(location.search);
  const urlLang = params.get('lang');
  I.setLang(I.detectLang(urlLang || S.lang, navigator.languages || [navigator.language]));
  S.store = await openStore();
  try { await loadAll(); } catch (e) { log(`storage: ${e.message}`, 'error'); }
  if (S.store.kind === 'memory') log('IndexedDB unavailable: data is kept only until the tab is closed', 'warn');
  if (params.get('demo') === '1') enterDemo();
  onLog(() => renderLog());
  setRenderer(renderAll);
  renderAll();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') && params.get('nosw') !== '1') {
    navigator.serviceWorker.register('sw.js').catch((e) => log(`service worker: ${e.message}`, 'warn'));
  }
}

start().catch((e) => { console.error(e); log(`start failed: ${e.message}`, 'error'); });
