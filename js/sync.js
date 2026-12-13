// Connecting to a glo and receiving its session records. No DOM here.
// Order: device info → clock → battery/status/lock/levels/error → record count →
// notifications on 060A (the glo then sends: start marker + count, records, end marker).
// Nothing is ever written during sync.

import * as P from './protocol.js';
import { GloLink, chooseDevice, NotGloError } from './ble.js';
import { S, data, saveDevice, mergeRecords, render, ALL_MINE } from './state.js';
import { log } from './log.js';
import { t } from './i18n.js';
import { toast } from './dom.js';

const live = (serial) => {
  if (!S.live.has(serial)) S.live.set(serial, { connected: false });
  return S.live.get(serial);
};

async function readDecoded(link, code, decode, label) {
  try {
    const v = await link.read(code);
    if (!v) return null;
    const out = decode(v);
    log(`read ${label} (${code}): ${P.hex(v)}`);
    return out;
  } catch (e) {
    log(`read ${label} (${code}) failed: ${e.message}`, 'warn');
    return null;
  }
}

/** Read everything that is shown live on the device card. */
export async function readLive(link, serial) {
  const L = live(serial);
  const fam = link.family;
  L.battery = await readDecoded(link, P.CHAR.battery, P.decodeBattery, 'battery') ?? L.battery;
  L.status = await readDecoded(link, P.CHAR.status, (v) => P.decodeStatus(v, fam), 'status') ?? L.status;
  L.lock = await readDecoded(link, P.CHAR.lock, (v) => P.decodeLock(v, fam), 'lock') ?? L.lock;
  L.led = await readDecoded(link, P.CHAR.led, P.decodeLevel, 'brightness') ?? L.led;
  L.haptic = await readDecoded(link, P.CHAR.haptic, P.decodeLevel, 'vibration') ?? L.haptic;
  L.buzzer = await readDecoded(link, P.CHAR.buzzer, P.decodeLevel, 'sound') ?? L.buzzer;
  L.find = await readDecoded(link, P.CHAR.find, P.decodeFind, 'find') ?? L.find;
  if (P.capabilities(fam).heatingMode) L.heatingMode = await readDecoded(link, P.CHAR.heating, P.decodeHeatingMode, 'heating mode') ?? L.heatingMode;
  const err = await readDecoded(link, P.CHAR.error, P.decodeError, 'last error');
  if (err) L.error = err;
  render();
}

/** Read the glo clock and work out how to date its records. */
export async function readClock(link, dev) {
  const L = live(dev.serial);
  const secs = await readDecoded(link, P.CHAR.time, P.decodeTime, 'clock');
  if (secs == null) return;
  const off = P.clockOffset(secs);
  L.clockSet = off == null;
  if (off == null) {
    L.clockDriftS = secs - Math.round(Date.now() / 1000);
    L.offsetMs = dev.relOffsetMs ?? null; // records made before the clock was set still use the saved offset
  } else {
    L.offsetMs = off;
    L.clockDriftS = null;
    dev.relOffsetMs = off;
    log(`glo clock is not set: ${secs} s since power-up; records are dated with the offset`);
  }
}

function toRecord(rec, serial, offsetMs) {
  const real = P.resolveRecordTime(rec.ts, { offsetMs });
  const timeSource = real == null ? null : rec.ts >= P.TIME_THRESHOLD_S ? 'device' : 'offset';
  return { serial, ...rec, real, timeSource };
}

/** Subscribe to 060A and merge whatever the glo sends. */
async function startRecords(link, dev) {
  const serial = dev.serial;
  const L = live(serial);
  let batch = [];
  let flushing = Promise.resolve();
  let newCount = 0;
  const flush = () => {
    const list = batch;
    batch = [];
    if (!list.length) return flushing;
    flushing = flushing.then(() => mergeRecords(list)).then((r) => {
      newCount += r.added;
      if (r.conflicts) log(`${r.conflicts} record(s) differ from the stored copy with the same id — kept the stored copy`, 'warn');
      render();
    });
    return flushing;
  };
  const ok = await link.subscribe(P.CHAR.records, (value) => {
    let pkt;
    try { pkt = P.decodeRecordsPacket(value, link.family); } catch (e) { log(`records: ${e.message}`, 'warn'); return; }
    if (pkt.type === 'sof') {
      newCount = 0;
      S.sync = { serial, got: 0, total: pkt.expected, phase: 'records' };
      log(`records: start, ${pkt.expected ?? '?'} expected`);
      if (pkt.expected != null) { dev.storedCount = pkt.expected; }
    } else if (pkt.type === 'records') {
      for (const r of pkt.records) batch.push(toRecord(r, serial, L.offsetMs));
      if (!S.sync) S.sync = { serial, got: 0, total: dev.storedCount ?? null, phase: 'records' };
      S.sync.got += pkt.records.length;
      if (batch.length >= 50) flush();
    } else if (pkt.type === 'eof') {
      log(`records: end${pkt.odd ? ` (${pkt.odd})` : ''}`);
      flush().then(async () => {
        S.sync = null;
        dev.lastSync = Date.now();
        await saveDevice(dev);
        toast(t('sync.done', { n: newCount }), 'ok');
        log(`sync done: ${newCount} new`);
        render();
      });
    } else if (pkt.type === 'count') {
      dev.storedCount = pkt.count;
      log(`records stored on glo: ${pkt.count}`);
    } else {
      log(`records: unknown packet ${pkt.raw}`, 'warn');
    }
    render();
  });
  if (!ok) log('records characteristic has no notifications', 'warn');
}

function liveSubscriptions(link, serial) {
  const L = live(serial);
  link.subscribe(P.CHAR.battery, (v) => { try { L.battery = P.decodeBattery(v); render(); } catch { /* ignore */ } }).catch(() => {});
  link.subscribe(P.CHAR.status, (v) => {
    try {
      const prev = L.status;
      L.status = P.decodeStatus(v, link.family);
      if (L.status.pen && prev && prev.pen === false) toast(t('connect.penIn'));
      render();
    } catch { /* ignore */ }
  }).catch(() => {});
}

/** Full connect flow for a real glo. `all` = show every BLE device in the chooser. */
export async function connectGlo(all = false) {
  const device = await chooseDevice(all);
  if (!device) return null;
  S.connecting = device.name || 'glo';
  render();
  const link = new GloLink(device, { log, onDisconnect: onLost });
  try {
    log(`connecting to ${link.name}`);
    const { family } = await link.connect();
    const fam = P.FAMILIES[family];
    log(`family ${family} (${fam.label})`);
    const info = await readDecoded(link, P.CHAR.deviceInfo, (v) => P.decodeDeviceInfo(v, family), 'device info');
    const serial = info?.serial || `ble-${device.id}`;
    const set = data();
    const now = Date.now();
    const dev = set.devices.get(serial) || { serial, name: link.name, mine: set.devices.size === 0, countFrom: null, firstSeen: now };
    Object.assign(dev, {
      family,
      fw: info?.fw ?? dev.fw ?? null,
      board: info?.board ?? dev.board ?? null,
      bootloader: info?.bootloader ?? dev.bootloader ?? null,
      ble: info?.ble ?? dev.ble ?? null,
      penSerial: info?.pen?.serial ?? dev.penSerial ?? null,
      lastSeen: now,
    });
    if (!dev.name || dev.name === serial) dev.name = link.name;
    link.serial = serial;
    S.links.set(serial, link);
    live(serial).connected = true;
    await readClock(link, dev);
    await saveDevice(dev);
    S.current = serial;
    S.connecting = null;
    render();
    await readLive(link, serial);
    try {
      const c = await link.read(P.CHAR.records);
      if (c) {
        const pkt = P.decodeRecordsPacket(c, family);
        log(`read record count (060A): ${P.hex(c)}`);
        if (pkt.type === 'count') dev.storedCount = pkt.count;
      }
    } catch (e) { log(`record count: ${e.message}`, 'warn'); }
    liveSubscriptions(link, serial);
    await startRecords(link, dev);
    await saveDevice(dev);
    render();
    return serial;
  } catch (e) {
    S.connecting = null;
    link.dispose();
    link.disconnect();
    if (e instanceof NotGloError) toast(t('connect.notGlo', { name: link.name }), 'err');
    else toast(t('connect.failed', { msg: e.message }), 'err');
    log(`connect failed: ${e.message}`, 'error');
    render();
    return null;
  }
}

function onLost(link) {
  const serial = link.serial;
  if (!serial || S.links.get(serial) !== link) return;
  S.links.delete(serial);
  live(serial).connected = false;
  if (S.sync?.serial === serial) S.sync = null;
  link.dispose();
  log(`disconnected: ${link.name}`);
  toast(t('connect.lost', { name: link.name }));
  render();
}

export function disconnect(serial) {
  const link = S.links.get(serial);
  if (link) link.disconnect();
}

export const currentLink = () => (S.current && S.current !== ALL_MINE ? S.links.get(S.current) : null);
