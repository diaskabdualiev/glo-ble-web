// glo BLE protocol: UUIDs, decoders and the few encoders this site is allowed to use.
// Pure module: no DOM, no Bluetooth calls. Works in browsers and in Node (tests).
// The byte layouts are documented in docs/PROTOCOL.md.

export const UUID_PREFIX = '6cd6c8b5-e378-';
export const UUID_SUFFIX = '-1b9740683449';

/** Build a glo UUID: family code (e.g. '0205') + 4-hex service/characteristic code. */
export const uuid = (family, code) => `${UUID_PREFIX}${family}-${code}${UUID_SUFFIX}`;

/** Parse a glo UUID back into {family, code}; null for anything else. */
export function parseUuid(u) {
  const m = /^6cd6c8b5-e378-([0-9a-f]{4})-([0-9a-f]{4})-1b9740683449$/.exec(String(u).toLowerCase());
  return m ? { family: m[1], code: m[2] } : null;
}

// Device families. `pieces: 2` = pen + charging case (APEX plus / Hilo Plus).
export const FAMILIES = {
  '0204': { id: 'boreas', label: 'Boreas', pieces: 1, recordSize: 20, batchVersions: [4], wideCount: true },
  '0205': { id: 'adonis1p', label: 'Adonis 1P', pieces: 1, recordSize: 19, batchVersions: null, wideCount: false },
  '0206': { id: 'adonis2p', label: 'Adonis 2P', pieces: 2, recordSize: 19, batchVersions: null, wideCount: false },
  '0207': { id: 'adonis1pus', label: 'Adonis 1P (US)', pieces: 1, recordSize: 19, batchVersions: null, wideCount: false },
  '0208': { id: 'adonis2pus', label: 'Adonis 2P (US)', pieces: 2, recordSize: 19, batchVersions: null, wideCount: false },
  '0209': { id: 'adonis1p15', label: 'Adonis 1P v1.5', pieces: 1, recordSize: 19, batchVersions: [3, 5], wideCount: true },
  '020a': { id: 'adonis2p15', label: 'Adonis 2P v1.5', pieces: 2, recordSize: 19, batchVersions: [3, 5], wideCount: false },
};
export const FAMILY_CODES = Object.keys(FAMILIES);

// Services this site asks the browser for. OTA, age verification and device
// management (payload/challenge) are deliberately NOT requested, so the page
// cannot reach them even by mistake.
export const SERVICE = { session: '000a', debug: '000b' };

export const CHAR = {
  deviceInfo: '010a',
  time: '020a',
  battery: '030a',
  lock: '040a',
  records: '060a',
  status: '070a',
  find: '090a',
  led: '0a0a',
  reset: '0b0a', // never written by this site
  heating: '0c0a',
  haptic: '0d0a',
  buzzer: '0e0a',
  error: '010b', // lives in the debug service
};

/** Characteristic code → service code. */
export const serviceOf = (charCode) => (charCode.endsWith('0b') ? SERVICE.debug : SERVICE.session);

/** Records with a timestamp below this (2024-01-01 UTC) were made before the glo clock was set. */
export const TIME_THRESHOLD_S = 1704067200;

export const SOF_MARK = 0xfffffffe; // start of record transfer (+ u32 expected count)
export const EOF_MARK = 0xfffffffd; // end of record transfer. Writing this value would ERASE records — never written.

const SIMPLE_LOCK = new Set(['0204', '0205', '0206', '0209', '020a']);
const EOS_FAMILIES = new Set(['0205', '0206', '0207', '0208', '0209', '020a']);
const AUTO_FAMILIES = new Set(['0204', '0209', '020a']);

/**
 * What the site may change on each family. Only settings the official app writes,
 * and only where the byte format and the read-back are unambiguous.
 * Vibration (haptic) and sound (buzzer) are shown read-only: myglo 1.25.2 never writes them.
 * Session length (heating profile) is not offered: the profile catalogue comes from BAT's servers.
 */
export function capabilities(family) {
  if (!FAMILIES[family]) return { clock: false, led: false, find: false, lock: false, eos: false, autoStart: false, autoStop: false, heatingMode: false };
  return {
    clock: true,
    led: true,
    find: true,
    lock: SIMPLE_LOCK.has(family),
    eos: EOS_FAMILIES.has(family),
    autoStart: AUTO_FAMILIES.has(family),
    autoStop: AUTO_FAMILIES.has(family),
    heatingMode: family === '0204',
  };
}

export const LED_MIN = 20; // the official app's brightness slider: 20…100, step 1
export const LED_MAX = 100;
export const FIND_SECONDS = 60; // the official app rings for 60 s

// ---------------------------------------------------------------- byte helpers

/** Accept DataView | ArrayBuffer | TypedArray | number[] and return a Uint8Array view. */
export function toBytes(v) {
  if (v instanceof Uint8Array) return v;
  if (v instanceof DataView) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v)) return Uint8Array.from(v);
  throw new TypeError('expected bytes');
}

export const hex = (v) => Array.from(toBytes(v), (b) => b.toString(16).padStart(2, '0')).join('');

export function fromHex(s) {
  const clean = String(s).replace(/[^0-9a-f]/gi, '');
  if (clean.length % 2) throw new Error('odd hex length');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const s16 = (b, o) => { const v = u16(b, o); return v & 0x8000 ? v - 0x10000 : v; };
const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];

export class ProtocolError extends Error {
  constructor(message, bytes) {
    super(bytes ? `${message} (${toBytes(bytes).length} B: ${hex(bytes)})` : message);
    this.name = 'ProtocolError';
  }
}

/** ASCII serial; if any byte is not printable, fall back to hex (as the official SDK does). */
export function decodeAscii(bytes) {
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 0x20)) end--;
  const part = bytes.subarray(0, end);
  for (const c of part) if (c < 32 || c > 125 || c === 36) return hex(bytes);
  return String.fromCharCode(...part);
}

// ---------------------------------------------------------------- decoders

/** Device info (010A). */
export function decodeDeviceInfo(value, family) {
  const b = toBytes(value);
  const ver = (o, serialLen = 16) => ({
    fwMajor: b[o],
    fwMinor: b[o + 1],
    swRevision: u16(b, o + 2),
    board: u16(b, o + 4),
    serial: decodeAscii(b.subarray(o + 6, o + 6 + serialLen)),
  });
  const fwText = (v) => `${v.fwMajor}.${v.fwMinor}.${v.swRevision}`;
  if (family === '0204') {
    if (b.length !== 28) throw new ProtocolError('device info: unexpected length for Boreas', b);
    const v = ver(0, 14);
    return { ...v, fw: fwText(v), bootloader: u32(b, 20), ble: `${b[24]}.${b[25]}.${u16(b, 26)}` };
  }
  if ((family === '0206' || family === '0208') && b.length === 47 || family === '020a' && b.length === 51) {
    const c = ver(0);
    const p = ver(23);
    return {
      ...c,
      fw: fwText(c),
      bootloader: b[22],
      ble: family === '020a' ? `${b[47]}.${b[48]}.${u16(b, 49)}` : null,
      pen: { ...p, fw: fwText(p), bootloader: b[45] },
      penColor: b[46],
    };
  }
  if (b.length === 23 || b.length === 27) {
    const v = ver(0);
    return { ...v, fw: fwText(v), bootloader: b[22], ble: b.length === 27 ? `${b[23]}.${b[24]}.${u16(b, 25)}` : null };
  }
  throw new ProtocolError('device info: unexpected length', b);
}

/** Device clock (020A): u32 big-endian seconds. Unix time once set, seconds since power-up before that. */
export function decodeTime(value) {
  const b = toBytes(value);
  if (b.length < 4) throw new ProtocolError('time: too short', b);
  return u32(b, 0);
}

export const CHARGING = ['none', 'charging', 'fast', 'wireless', 'unknown'];

function battery1(b) {
  return {
    level: b[0],
    charging: CHARGING[b[1]] ?? 'unknown',
    sticksLeft: b[2],
    authentic: b.length === 4 ? b[3] === 0 : null,
  };
}

/** Battery (030A): [level %, charging state, sticks left on this charge, (authentic)]. Two-piece devices: case half, then pen half. */
export function decodeBattery(value) {
  const b = toBytes(value);
  if (b.length === 3 || b.length === 4) return battery1(b);
  if (b.length === 6 || b.length === 8) {
    const h = b.length / 2;
    return { case: battery1(b.subarray(0, h)), pen: battery1(b.subarray(h)) };
  }
  throw new ProtocolError('battery: unexpected length', b);
}

/** Session status (070A). Layout depends on the family. */
export function decodeStatus(value, family) {
  const b = toBytes(value);
  if (b.length < 2) throw new ProtocolError('status: too short', b);
  const s = { session: b[0], device: b[1] };
  const flag = (i) => b[i] === 1;
  if ((family === '0205' || family === '0207') && b.length === 3) return { ...s, eos: flag(2) };
  if ((family === '0206' || family === '0208') && b.length === 4) return { ...s, pen: flag(2), eos: flag(3) };
  if (family === '0204' && (b.length === 5 || b.length === 9)) return { ...s, autoStart: flag(2), autoStop: flag(3), stick: b[4] };
  if (family === '0209' && b.length === 6) return { ...s, eos: flag(2), autoStart: flag(3), autoStop: flag(4), stick: b[5] };
  if (family === '020a' && b.length === 7) return { ...s, pen: flag(2), eos: flag(3), autoStart: flag(4), autoStop: flag(5), stick: b[6] };
  throw new ProtocolError('status: unexpected length for family ' + family, b);
}

/** Lock (040A). Simple families: one byte 0/1. US families: [auto-lock, lock status, timeout u16]. */
export function decodeLock(value, family) {
  const b = toBytes(value);
  if (SIMPLE_LOCK.has(family)) {
    if (b.length !== 1 || b[0] > 1) throw new ProtocolError('lock: unexpected value', b);
    return { locked: b[0] === 1 };
  }
  if (b.length === 4) return { autoLock: b[0] === 1, status: b[1], timeout: u16(b, 2) };
  throw new ProtocolError('lock: unexpected value', b);
}

/** One-byte level: LED brightness (0A0A), haptic (0D0A), buzzer pattern (0E0A). */
export function decodeLevel(value) {
  const b = toBytes(value);
  if (b.length < 1) throw new ProtocolError('level: empty', b);
  return b[0];
}

/** Find my glo (090A): [alerting 0/1, seconds]. */
export function decodeFind(value) {
  const b = toBytes(value);
  if (b.length !== 2 || b[0] > 1) throw new ProtocolError('find: unexpected value', b);
  return { alerting: b[0] === 1, seconds: b[1] };
}

/** Last error (010B): [time u32, code u16]; two-piece devices send case + pen (12 bytes). */
export function decodeError(value) {
  const b = toBytes(value);
  const one = (o) => ({ ts: u32(b, o), code: u16(b, o + 4) });
  if (b.length === 6) return one(0);
  if (b.length === 12) return { case: one(0), pen: one(6) };
  throw new ProtocolError('error record: unexpected length', b);
}

/** Boreas heating mode (0C0A): one byte, 1 = Boost by default. */
export function decodeHeatingMode(value) {
  const b = toBytes(value);
  if (b.length !== 1) throw new ProtocolError('heating mode: unexpected length', b);
  return { boost: b[0] === 1 };
}

/** One session record (19 bytes Adonis, 20 bytes Boreas). */
export function decodeRecord(value, family) {
  const b = toBytes(value);
  const base = {
    id: u32(b, 0),
    ts: u32(b, 4),
    dur: u16(b, 8),
    exit: u16(b, 10),
    mode: b[12],
  };
  if (b.length === 20 && family === '0204') {
    return { ...base, profile: null, z1: s16(b, 13), z2: s16(b, 15), bat: s16(b, 17), trusted: b[19] === 0, raw: hex(b) };
  }
  if (b.length === 19) {
    return { ...base, profile: b[13], z1: s16(b, 14), z2: null, bat: s16(b, 16), trusted: b[18] === 0, raw: hex(b) };
  }
  throw new ProtocolError('record: unexpected length', b);
}

/**
 * One notification from the session-records characteristic (060A).
 * Returns {type: 'count'|'sof'|'eof'|'records'|'unknown', ...}.
 * Lenient on purpose: a batch from a family that "should" send single records is still decoded.
 */
export function decodeRecordsPacket(value, family) {
  const b = toBytes(value);
  const n = b.length;
  const fam = FAMILIES[family];
  if (n === 2) return { type: 'count', count: u16(b, 0) };
  if (n === 8 && u32(b, 0) === SOF_MARK) return { type: 'sof', expected: u32(b, 4) };
  if (n === 4) {
    const v = u32(b, 0);
    if (v === EOF_MARK) return { type: 'eof' };
    if (v === SOF_MARK) return { type: 'sof', expected: null };
    if (fam && fam.wideCount) return { type: 'count', count: v };
    return { type: 'eof', odd: hex(b) }; // the official SDK treats other 4-byte values as end of transfer
  }
  const size = fam ? fam.recordSize : 19;
  if (n === size) return { type: 'records', records: [decodeRecord(b, family)] };
  if (n > size && (n - 1) % size === 0) {
    const records = [];
    for (let o = 1; o < n; o += size) records.push(decodeRecord(b.subarray(o, o + size), family));
    return { type: 'records', version: b[0], records };
  }
  return { type: 'unknown', raw: hex(b) };
}

// ---------------------------------------------------------------- time correction

/**
 * Turn a record's device timestamp into epoch milliseconds.
 * - ts at/after 2024: the glo clock was set → use as is.
 * - ts before 2024: seconds since power-up → add the offset `now − device clock` measured
 *   while the clock was still running from power-up (this connection or an earlier one).
 * Returns null when the time cannot be known (e.g. clock was set since and no offset was saved).
 */
export function resolveRecordTime(ts, { offsetMs = null, nowMs = Date.now() } = {}) {
  if (ts >= TIME_THRESHOLD_S) {
    const ms = ts * 1000;
    return ms > nowMs + 864e5 ? null : ms;
  }
  if (offsetMs == null) return null;
  const ms = ts * 1000 + offsetMs;
  if (ms > nowMs + 10 * 60e3) return null; // offset from a different power-up: refuse to guess
  return ms;
}

/** Offset to apply to "seconds since power-up" timestamps, or null if the clock already holds real time. */
export function clockOffset(deviceSeconds, nowMs = Date.now()) {
  return deviceSeconds >= TIME_THRESHOLD_S ? null : nowMs - deviceSeconds * 1000;
}

// ---------------------------------------------------------------- encoders (the only writes)

export function encodeTime(unixSeconds) {
  const s = Math.floor(unixSeconds);
  if (!(s >= TIME_THRESHOLD_S && s < 0xffffffff)) throw new RangeError('time out of range');
  return Uint8Array.of((s >>> 24) & 255, (s >>> 16) & 255, (s >>> 8) & 255, s & 255);
}

export function encodeLed(level) {
  const v = Math.round(level);
  if (!(v >= LED_MIN && v <= LED_MAX)) throw new RangeError(`brightness must be ${LED_MIN}…${LED_MAX}`);
  return Uint8Array.of(v);
}

export const encodeFind = (on) => (on ? Uint8Array.of(1, FIND_SECONDS) : Uint8Array.of(0, 0));

export const encodeLock = (locked) => Uint8Array.of(locked ? 1 : 0);

const STATUS_OP = { eos: 1, autoStart: 2, autoStop: 3 };
export function encodeStatusFlag(kind, on) {
  const op = STATUS_OP[kind];
  if (!op) throw new RangeError('unknown status flag ' + kind);
  return Uint8Array.of(op, on ? 1 : 0);
}

export const encodeHeatingMode = (boost) => Uint8Array.of(boost ? 1 : 0);

/**
 * Last line of defence before any GATT write: only the exact byte patterns produced by
 * the encoders above, only on the characteristics they belong to, only where the family
 * supports the setting. Session records (060A), reset (0B0A) and everything else are refused.
 */
export function assertSafeWrite(family, charCode, value) {
  const b = toBytes(value);
  const cap = capabilities(family);
  const ok = (() => {
    switch (charCode) {
      case CHAR.time: return cap.clock && b.length === 4 && u32(b, 0) >= TIME_THRESHOLD_S && u32(b, 0) < EOF_MARK;
      case CHAR.led: return cap.led && b.length === 1 && b[0] >= LED_MIN && b[0] <= LED_MAX;
      case CHAR.find: return cap.find && b.length === 2 && ((b[0] === 1 && b[1] === FIND_SECONDS) || (b[0] === 0 && b[1] === 0));
      case CHAR.lock: return cap.lock && b.length === 1 && b[0] <= 1;
      case CHAR.status:
        return b.length === 2 && b[1] <= 1 && (
          (b[0] === 1 && cap.eos) || (b[0] === 2 && cap.autoStart) || (b[0] === 3 && cap.autoStop));
      case CHAR.heating: return cap.heatingMode && b.length === 1 && b[0] <= 1;
      default: return false;
    }
  })();
  if (!ok) throw new ProtocolError(`refused write to ${charCode} on family ${family}`, b);
  return true;
}

// ---------------------------------------------------------------- code tables

/** Session exit codes → category. Human names live in i18n (`exit.<code>`). */
const EXIT_KIND = { 0: 'ok', 1: 'stopped', 2: 'removed' };
export const EXIT_CODES = [0, 1, 2, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 201, 301, 302, 303, 304, 305, 306];
export const exitKind = (code) => EXIT_KIND[code] ?? 'fault';

/** Error table used by the family: single-body devices and Boreas share one numbering, two-piece another. */
export const errorTable = (family) => (FAMILIES[family]?.pieces === 2 ? '2p' : '1p');

/** Mode names: the v1.5 families call the two modes Smooth / Intense. */
export const modeNames = (family) => (family === '0209' || family === '020a' ? ['Smooth', 'Intense'] : ['Standard', 'Boost']);
