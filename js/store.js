// Local storage: IndexedDB (devices + records), with an in-memory fallback.
// Plus pure helpers for merging, JSON and CSV export/import (tested in Node).

export const FORMAT = 'glo-ble-web';
export const FORMAT_VERSION = 1;

export const recordKey = (serial, id) => `${serial}#${id}`;

/**
 * Merge an incoming record into what we already have (deduplicated by serial + id).
 * The device sends the same bytes for the same record every time, so:
 * - same bytes: keep the stored copy; only fill in a time we did not know before;
 * - different bytes under the same id (e.g. the glo was reset): keep the stored copy, report a conflict.
 */
export function mergeRecord(old, inc) {
  if (!old) return { record: inc, added: true, changed: true, conflict: false };
  if (old.raw && inc.raw && old.raw !== inc.raw) return { record: old, added: false, changed: false, conflict: true };
  if (old.real == null && inc.real != null) {
    return { record: { ...old, real: inc.real, timeSource: inc.timeSource }, added: false, changed: true, conflict: false };
  }
  return { record: old, added: false, changed: false, conflict: false };
}

// ---------------------------------------------------------------- JSON

const DEVICE_FIELDS = ['serial', 'name', 'family', 'fw', 'board', 'bootloader', 'ble', 'penSerial', 'mine', 'countFrom', 'storedCount', 'firstSeen', 'lastSeen', 'relOffsetMs'];
const RECORD_FIELDS = ['serial', 'id', 'ts', 'real', 'timeSource', 'dur', 'exit', 'mode', 'profile', 'z1', 'z2', 'bat', 'trusted', 'raw'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

export function toJSON(devices, records, now = Date.now()) {
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    exportedAt: new Date(now).toISOString(),
    devices: devices.map((d) => pick(d, DEVICE_FIELDS)),
    records: records.map((r) => pick(r, RECORD_FIELDS)),
  };
}

const num = (v) => (v == null || v === '' ? null : Number(v));

function normRecord(r, serial) {
  const id = num(r.id);
  if (!Number.isInteger(id) || id < 0) throw new Error('record without a valid id');
  const real = r.real == null ? null : Number(r.real);
  return {
    serial: String(serial ?? r.serial),
    id,
    ts: num(r.ts),
    real: Number.isFinite(real) ? real : null,
    timeSource: r.timeSource ?? (real != null ? 'imported' : null),
    dur: num(r.dur) ?? 0,
    exit: num(r.exit) ?? 0,
    mode: num(r.mode) ?? 0,
    profile: num(r.profile ?? r.prof),
    z1: num(r.z1),
    z2: num(r.z2),
    bat: num(r.bat),
    trusted: r.trusted === true || r.trusted === 'true' || r.trusted === 1,
    raw: r.raw ? String(r.raw).toLowerCase() : null,
  };
}

/**
 * Parse an export. Accepts this site's format and the older single-page format
 * ({serial: {name, fam, since, records: {id: {...}}}}).
 * Returns {devices, records}.
 */
export function fromJSON(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('not a JSON object');
  if (obj.format === FORMAT) {
    if (!Array.isArray(obj.devices) || !Array.isArray(obj.records)) throw new Error('devices/records missing');
    const devices = obj.devices.filter((d) => d && d.serial).map((d) => ({ ...pick(d, DEVICE_FIELDS), serial: String(d.serial) }));
    const records = obj.records.map((r) => normRecord(r));
    return { devices, records };
  }
  // legacy page export
  const devices = [];
  const records = [];
  for (const [serial, d] of Object.entries(obj)) {
    if (!d || typeof d !== 'object' || typeof d.records !== 'object') throw new Error('unknown JSON format');
    devices.push({ serial, name: d.name || serial, family: d.fam || null, fw: d.fw || null, countFrom: d.since || null, storedCount: d.stored ?? null, mine: false });
    for (const r of Object.values(d.records)) records.push(normRecord(r, serial));
  }
  return { devices, records };
}

// ---------------------------------------------------------------- CSV

export const CSV_COLUMNS = ['serial', 'device', 'id', 'start_local', 'start_utc', 'time_source', 'duration_s', 'mode', 'exit_code', 'exit_text', 'profile', 'heater_max_c', 'heater2_max_c', 'battery_max_c', 'trusted', 'raw'];

const csvCell = (v) => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const localIso = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** CSV of records; `names` maps serial → device name, `exitText(code)` and `modeText(mode, family)` localise. */
export function toCSV(records, { names = {}, families = {}, exitText = String, modeText = String } = {}) {
  const rows = [CSV_COLUMNS.join(',')];
  const sorted = [...records].sort((a, b) => (a.serial < b.serial ? -1 : a.serial > b.serial ? 1 : 0) || a.id - b.id);
  for (const r of sorted) {
    rows.push([
      r.serial, names[r.serial] ?? '', r.id,
      r.real != null ? localIso(r.real) : '', r.real != null ? new Date(r.real).toISOString() : '',
      r.timeSource ?? '', r.dur, modeText(r.mode, families[r.serial]), r.exit, exitText(r.exit),
      r.profile, r.z1, r.z2, r.bat, r.trusted ? 'true' : 'false', r.raw,
    ].map(csvCell).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

/** Minimal RFC 4180 parser. */
export function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

export function fromCSV(text) {
  const rows = parseCSV(text.replace(/^﻿/, ''));
  if (!rows.length) throw new Error('empty CSV');
  const head = rows[0].map((h) => h.trim());
  const col = (name) => head.indexOf(name);
  for (const need of ['serial', 'id']) if (col(need) < 0) throw new Error(`column "${need}" missing`);
  const get = (r, name) => (col(name) >= 0 ? r[col(name)] : undefined);
  const devices = new Map();
  const records = [];
  for (const r of rows.slice(1)) {
    const serial = get(r, 'serial');
    if (!serial) continue;
    if (!devices.has(serial)) devices.set(serial, { serial, name: get(r, 'device') || serial, mine: false });
    const utc = get(r, 'start_utc');
    const real = utc ? Date.parse(utc) : null;
    const mode = get(r, 'mode');
    records.push(normRecord({
      serial,
      id: get(r, 'id'),
      real: Number.isFinite(real) ? real : null,
      timeSource: get(r, 'time_source') || null,
      dur: get(r, 'duration_s'),
      exit: get(r, 'exit_code'),
      mode: /^\d+$/.test(mode ?? '') ? mode : /boost|intense/i.test(mode ?? '') ? 1 : 0,
      profile: get(r, 'profile'),
      z1: get(r, 'heater_max_c'),
      z2: get(r, 'heater2_max_c'),
      bat: get(r, 'battery_max_c'),
      trusted: get(r, 'trusted'),
      raw: get(r, 'raw'),
    }));
  }
  return { devices: [...devices.values()], records };
}

// ---------------------------------------------------------------- IndexedDB (browser only)

const DB_NAME = 'glo-ble-web';
const DB_VERSION = 1;

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

class MemoryStore {
  constructor() { this.devices = new Map(); this.records = new Map(); this.kind = 'memory'; }
  async getDevices() { return [...this.devices.values()]; }
  async putDevice(d) { this.devices.set(d.serial, { ...d }); }
  async deleteDevice(serial) {
    this.devices.delete(serial);
    for (const k of [...this.records.keys()]) if (k.startsWith(serial + '#')) this.records.delete(k);
  }
  async getRecords(serial) { return [...this.records.values()].filter((r) => serial == null || r.serial === serial); }
  async putRecords(list) { for (const r of list) this.records.set(recordKey(r.serial, r.id), { ...r }); }
}

class IdbStore {
  constructor(db) { this.db = db; this.kind = 'indexeddb'; }
  tx(stores, mode = 'readonly') { return this.db.transaction(stores, mode); }
  async getDevices() { return req(this.tx(['devices']).objectStore('devices').getAll()); }
  async putDevice(d) {
    const tx = this.tx(['devices'], 'readwrite');
    tx.objectStore('devices').put(d);
    return done(tx);
  }
  async deleteDevice(serial) {
    const tx = this.tx(['devices', 'records'], 'readwrite');
    tx.objectStore('devices').delete(serial);
    const idx = tx.objectStore('records').index('serial');
    const keys = await req(idx.getAllKeys(serial));
    for (const k of keys) tx.objectStore('records').delete(k);
    return done(tx);
  }
  async getRecords(serial) {
    const os = this.tx(['records']).objectStore('records');
    return req(serial == null ? os.getAll() : os.index('serial').getAll(serial));
  }
  async putRecords(list) {
    if (!list.length) return;
    const tx = this.tx(['records'], 'readwrite');
    const os = tx.objectStore('records');
    for (const r of list) os.put({ ...r, key: recordKey(r.serial, r.id) });
    return done(tx);
  }
}

const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
});

/** Open the persistent store; falls back to memory when IndexedDB is unavailable. */
export async function openStore() {
  if (typeof indexedDB === 'undefined') return new MemoryStore();
  try {
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('devices')) db.createObjectStore('devices', { keyPath: 'serial' });
      if (!db.objectStoreNames.contains('records')) {
        const rs = db.createObjectStore('records', { keyPath: 'key' });
        rs.createIndex('serial', 'serial');
      }
    };
    const db = await req(open);
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    return new IdbStore(db);
  } catch (e) {
    return new MemoryStore();
  }
}

export const memoryStore = () => new MemoryStore();
