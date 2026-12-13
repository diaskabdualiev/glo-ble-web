// Web Bluetooth link to one glo. Every write goes through protocol.assertSafeWrite().
import * as P from './protocol.js';

export const bluetoothAvailable = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;

/** Session + debug services of every family; nothing else is requested from the browser. */
export const OPTIONAL_SERVICES = P.FAMILY_CODES.flatMap((f) => [P.uuid(f, P.SERVICE.session), P.uuid(f, P.SERVICE.debug)]);

export function requestOptions(all = false) {
  if (all) return { acceptAllDevices: true, optionalServices: OPTIONAL_SERVICES };
  return {
    filters: [...P.FAMILY_CODES.map((f) => ({ services: [P.uuid(f, P.SERVICE.session)] })), { namePrefix: 'glo' }],
    optionalServices: OPTIONAL_SERVICES,
  };
}

/** Opens the browser's device chooser. Resolves null if the user cancels. */
export async function chooseDevice(all = false) {
  try {
    return await navigator.bluetooth.requestDevice(requestOptions(all));
  } catch (e) {
    if (e && e.name === 'NotFoundError') return null; // chooser closed
    throw e;
  }
}

/** Devices this origin was allowed to use before (Chrome with the permissions backend). */
export async function knownDevices() {
  try {
    return navigator.bluetooth.getDevices ? await navigator.bluetooth.getDevices() : [];
  } catch {
    return [];
  }
}

export class NotGloError extends Error {
  constructor(name) { super(`${name}: no glo session service`); this.name = 'NotGloError'; }
}

export class GloLink {
  constructor(device, { log = () => {}, onDisconnect = () => {} } = {}) {
    this.device = device;
    this.log = log;
    this.family = null;
    this.services = {};
    this.chars = new Map();
    this.listeners = new Map();
    this.queue = Promise.resolve();
    this.demo = false;
    this._onDisc = () => onDisconnect(this);
    device.addEventListener('gattserverdisconnected', this._onDisc);
  }

  get connected() { return !!this.device.gatt?.connected; }
  get name() { return this.device.name || 'glo'; }

  /** GATT operations must not overlap in Web Bluetooth: run them one by one. */
  op(fn) {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }

  async connect() {
    const gatt = await this.device.gatt.connect();
    this.chars.clear();
    this.services = {};
    const services = await gatt.getPrimaryServices();
    for (const s of services) {
      const u = P.parseUuid(s.uuid);
      if (!u) continue;
      if (u.code === P.SERVICE.session && P.FAMILIES[u.family]) { this.family = u.family; this.services.session = s; }
    }
    if (!this.services.session) {
      gatt.disconnect();
      throw new NotGloError(this.name);
    }
    for (const s of services) {
      const u = P.parseUuid(s.uuid);
      if (u && u.family === this.family && u.code === P.SERVICE.debug) this.services.debug = s;
    }
    return { family: this.family };
  }

  async char(code) {
    if (this.chars.has(code)) return this.chars.get(code);
    const svc = P.serviceOf(code) === P.SERVICE.debug ? this.services.debug : this.services.session;
    let c = null;
    if (svc) {
      try { c = await svc.getCharacteristic(P.uuid(this.family, code)); } catch { c = null; }
    }
    this.chars.set(code, c);
    return c;
  }

  async has(code) { return !!(await this.char(code)); }

  /** Read a characteristic; null if the glo does not have it. */
  read(code) {
    return this.op(async () => {
      const c = await this.char(code);
      if (!c) return null;
      return c.readValue();
    });
  }

  /** Write bytes that passed the safety check. */
  write(code, bytes) {
    P.assertSafeWrite(this.family, code, bytes);
    return this.op(async () => {
      const c = await this.char(code);
      if (!c) throw new Error(`characteristic ${code} not found`);
      const data = Uint8Array.from(bytes);
      if (c.properties.write && c.writeValueWithResponse) await c.writeValueWithResponse(data);
      else if (c.properties.writeWithoutResponse && c.writeValueWithoutResponse) await c.writeValueWithoutResponse(data);
      else await c.writeValue(data);
    });
  }

  /** Enable notifications; handler(DataView). Returns false if not possible. */
  subscribe(code, handler) {
    return this.op(async () => {
      const c = await this.char(code);
      if (!c || !(c.properties.notify || c.properties.indicate)) return false;
      const prev = this.listeners.get(code);
      if (prev) c.removeEventListener('characteristicvaluechanged', prev);
      const fn = (e) => handler(e.target.value);
      this.listeners.set(code, fn);
      c.addEventListener('characteristicvaluechanged', fn);
      await c.startNotifications();
      return true;
    });
  }

  isSubscribed(code) { return this.listeners.has(code); }

  disconnect() {
    try { this.device.gatt?.disconnect(); } catch { /* already gone */ }
  }

  dispose() {
    this.device.removeEventListener('gattserverdisconnected', this._onDisc);
  }
}
