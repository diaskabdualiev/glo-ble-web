// Shared application state, preferences and the render loop.
// Real data lives in IndexedDB (store.js); demo data only in memory.

import { mergeRecord } from './store.js';

const PREFS_KEY = 'glo-ble-web.prefs';

export const S = {
  store: null,              // persistent store (IndexedDB or memory)
  real: { devices: new Map(), records: new Map() }, // serial → device / serial → Map(id → record)
  demoData: null,           // same shape, in memory, while demo mode is on
  demo: false,
  current: null,            // serial, or ALL_MINE
  period: 'today',
  minInterruptedSec: 60,
  lang: null,
  links: new Map(),         // serial → GloLink | FakeLink
  live: new Map(),          // serial → live readings {battery, status, lock, led, ...}
  sync: null,               // {serial, got, total, phase}
  connecting: null,         // device name while connecting
  sessionsShown: 30,
};

export const ALL_MINE = '*mine';

/** The data set on screen: demo or real. */
export const data = () => (S.demo ? S.demoData : S.real);

export function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    if (p.period) S.period = p.period;
    if (Number.isFinite(p.minInterruptedSec)) S.minInterruptedSec = p.minInterruptedSec;
    if (p.current) S.current = p.current;
    if (p.lang) S.lang = p.lang;
  } catch { /* private mode or corrupt prefs: defaults */ }
}

export function savePrefs() {
  if (S.demo) return; // demo choices do not overwrite the real ones
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ period: S.period, minInterruptedSec: S.minInterruptedSec, current: S.current, lang: S.lang }));
  } catch { /* ignore */ }
}

/** Load everything from the store into memory. */
export async function loadAll() {
  const devices = await S.store.getDevices();
  const records = await S.store.getRecords();
  S.real.devices = new Map(devices.map((d) => [d.serial, d]));
  S.real.records = new Map();
  for (const r of records) {
    if (!S.real.records.has(r.serial)) S.real.records.set(r.serial, new Map());
    const { key, ...rest } = r;
    S.real.records.get(r.serial).set(r.id, rest);
  }
}

export async function saveDevice(d) {
  const set = data();
  set.devices.set(d.serial, d);
  if (!S.demo && !d.demo) await S.store.putDevice(d);
}

/** Merge records into memory (+ store). Returns {added, changed, conflicts}. */
export async function mergeRecords(list, { persist = !S.demo } = {}) {
  const set = data();
  const toSave = [];
  let added = 0;
  let conflicts = 0;
  for (const r of list) {
    if (!set.records.has(r.serial)) set.records.set(r.serial, new Map());
    const m = set.records.get(r.serial);
    const res = mergeRecord(m.get(r.id), r);
    if (res.conflict) conflicts++;
    if (res.changed) { m.set(r.id, res.record); toSave.push(res.record); }
    if (res.added) added++;
  }
  if (persist && toSave.length) await S.store.putRecords(toSave);
  return { added, changed: toSave.length, conflicts };
}

export async function forgetDevice(serial) {
  const set = data();
  set.devices.delete(serial);
  set.records.delete(serial);
  if (!S.demo) await S.store.deleteDevice(serial);
  if (S.current === serial) S.current = null;
}

export const devicesList = () => [...data().devices.values()]
  .sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || (b.lastSeen || 0) - (a.lastSeen || 0));

export const recordsOf = (serial) => [...(data().records.get(serial)?.values() || [])];

/** Pick a sensible current view if the saved one is gone. */
export function fixCurrent() {
  const list = devicesList();
  const mine = list.filter((d) => d.mine);
  if (S.current === ALL_MINE && mine.length >= 2) return;
  if (S.current && data().devices.has(S.current)) return;
  S.current = list[0]?.serial ?? null;
}

// ---------------------------------------------------------------- render loop

let renderFn = () => {};
let queued = false;
export const setRenderer = (fn) => { renderFn = fn; };

/** Schedule a re-render on the next frame (many BLE events collapse into one). */
export function render() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    try { renderFn(); } catch (e) { console.error(e); }
  });
}
