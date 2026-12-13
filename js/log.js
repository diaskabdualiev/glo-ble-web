// In-page log of everything the site does with the glo (reads, writes, sync).
// Kept in memory only. On localhost (developer setup) it is also POSTed to /log
// of the local server; on any other host nothing is sent.

import { $, html, setHTML, copyText, toast } from './dom.js';
import { t } from './i18n.js';

const MAX = 600;
const entries = [];
let listener = () => {};

export const onLog = (fn) => { listener = fn; };
export const logEntries = () => entries;

const stamp = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;

export function log(msg, level = 'info') {
  entries.push({ at: Date.now(), level, msg: String(msg) });
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
  if (level === 'error') console.warn('[glo]', msg);
  listener();
  scheduleUpload();
}

export const logText = () => entries.map((e) => `${stamp(new Date(e.at))} ${e.level === 'info' ? '' : e.level.toUpperCase() + ' '}${e.msg}`).join('\n');

/** True only for a page served from this machine (the developer's local server). */
export const localUploadAllowed = (hostname = typeof location !== 'undefined' ? location.hostname : '') =>
  hostname === '127.0.0.1' || hostname === 'localhost';

let uploadTimer = 0;
function scheduleUpload() {
  if (!localUploadAllowed()) return;
  clearTimeout(uploadTimer);
  uploadTimer = setTimeout(() => {
    fetch('/log', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ at: new Date().toISOString(), ua: navigator.userAgent, entries }),
    }).catch(() => { /* no local log server: fine */ });
  }, 1500);
}

export function renderLog() {
  const el = $('cardLog');
  if (!el) return;
  const wasOpen = el.querySelector('details')?.open ?? false;
  const body = entries.length ? logText() : '—';
  if (!el.querySelector('details')) {
    setHTML(el, html`<div class="log"><details><summary><h2>${t('log.title')}</h2><span class="fine" data-role="count"></span></summary>
      <pre data-role="pre"></pre>
      <div class="btn-row"><button type="button" class="btn small" data-role="copy">${t('log.copy')}</button></div></details></div>`);
    el.querySelector('[data-role="copy"]').addEventListener('click', async () => {
      toast((await copyText(logText())) ? t('log.copied') : 'Copy failed', 'ok');
    });
  }
  el.querySelector('details').open = wasOpen;
  el.querySelector('summary h2').textContent = t('log.title');
  el.querySelector('[data-role="copy"]').textContent = t('log.copy');
  el.querySelector('[data-role="count"]').textContent = String(entries.length);
  const pre = el.querySelector('[data-role="pre"]');
  const atBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 8;
  pre.textContent = body;
  if (atBottom) pre.scrollTop = pre.scrollHeight;
}
