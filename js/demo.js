// Synthetic, reproducible demo data: a made-up glo with ~5 months of history.
// Nothing here comes from a real person.

import { startOfDay, shiftDays } from './stats.js';
import * as P from './protocol.js';

/** Small seeded PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const gauss = (r) => {
  let u = 0;
  for (let i = 0; i < 6; i++) u += r();
  return u - 3; // ~N(0, 0.7)
};

export const DEMO_SERIAL = 'DEMO000000000001';

/**
 * Generate sessions ending at `now`.
 * Story for screenshots: weekday/weekend rhythm, a slow downward trend,
 * a few interrupted sessions and rare device faults.
 */
export function generateDemo({ now = Date.now(), days = 150, seed = 20261212 } = {}) {
  const r = rng(seed);
  const records = [];
  let id = 1;
  const today = startOfDay(now);
  for (let d = days - 1; d >= 0; d--) {
    const day = shiftDays(today, -d);
    const wd = new Date(day).getDay(); // 0 = Sunday
    const weekend = wd === 0 || wd === 6;
    const progress = 1 - d / days; // 0 → 1 over the history
    const target = (weekend ? 10.5 : 13.5) * (1.12 - 0.3 * progress) + gauss(r) * 2;
    let t = day + (weekend ? 9.5 : 7.4) * 36e5 + gauss(r) * 40 * 60e3; // first stick of the day
    const end = day + (23.4 + gauss(r) * 0.6) * 36e5;
    const meanGap = (end - t) / Math.max(4, target);
    while (t < end) {
      if (t > now) break;
      const boost = r() < (weekend ? 0.35 : 0.22);
      const roll = r();
      let exit = 0;
      let dur = boost ? 252 + Math.round(gauss(r) * 6) : 302 + Math.round(gauss(r) * 7);
      if (roll < 0.045) { exit = 1; dur = 8 + Math.round(r() * 170); }
      else if (roll < 0.07) { exit = 2; dur = 70 + Math.round(r() * 200); }
      else if (roll < 0.074) { exit = 103; dur = 20 + Math.round(r() * 60); }
      else if (roll < 0.0755) { exit = 302; dur = 120 + Math.round(r() * 100); }
      records.push({
        id: id++,
        ts: Math.floor(t / 1000),
        real: Math.floor(t / 1000) * 1000,
        dur,
        exit,
        mode: boost ? 1 : 0,
        profile: 0,
        z1: (boost ? 318 : 296) + Math.round(gauss(r) * 3),
        z2: null,
        bat: 29 + Math.round(r() * 9),
        trusted: true,
        timeSource: 'device',
      });
      // breaks: longer after lunch and in the evening, shorter in the morning
      const hour = new Date(t).getHours();
      const k = hour < 11 ? 0.8 : hour < 15 ? 1.05 : 1.15;
      t += Math.max(18 * 60e3, meanGap * k * (0.55 + r() * 0.9));
    }
  }
  const lastErrorAt = records.filter((x) => x.exit === 103).at(-1)?.real ?? now - 5 * 864e5;
  const device = {
    serial: DEMO_SERIAL,
    name: 'glo Hilo DEMO',
    family: '0205',
    fw: '5.0.2',
    board: 6,
    bootloader: 4,
    mine: true,
    countFrom: null,
    storedCount: records.length,
    demo: true,
    firstSeen: records[0]?.real ?? now,
    lastSeen: now,
  };
  const live = {
    connected: true,
    battery: { level: 76, charging: 'none', sticksLeft: 9, authentic: null },
    status: { session: 0, device: 0, eos: true },
    lock: { locked: false },
    led: 100,
    haptic: 100,
    buzzer: 1,
    error: { ts: Math.floor(lastErrorAt / 1000), code: 103, real: lastErrorAt },
    clockOffsetMs: null,
    clockDriftS: 1,
  };
  return { device, records, live };
}

/**
 * An imaginary glo for the demo: same read/write interface as GloLink, same safety
 * check on writes, values kept in memory. Lets people try the settings without a device.
 */
export class FakeLink {
  constructor(family = '0205') {
    this.family = family;
    this.demo = true;
    this.name = 'glo Hilo DEMO';
    this.s = { clockOffset: 0, led: 100, haptic: 100, buzzer: 1, locked: 0, eos: 1, findUntil: 0 };
  }

  get connected() { return true; }

  async read(code) {
    await new Promise((r) => setTimeout(r, 120));
    const s = this.s;
    const now = Math.floor(Date.now() / 1000) + s.clockOffset;
    const bytes = {
      [P.CHAR.time]: [(now >>> 24) & 255, (now >>> 16) & 255, (now >>> 8) & 255, now & 255],
      [P.CHAR.led]: [s.led],
      [P.CHAR.haptic]: [s.haptic],
      [P.CHAR.buzzer]: [s.buzzer],
      [P.CHAR.lock]: [s.locked],
      [P.CHAR.status]: [0, 0, s.eos],
      [P.CHAR.find]: Date.now() < s.findUntil ? [1, Math.ceil((s.findUntil - Date.now()) / 1000)] : [0, 0],
      [P.CHAR.battery]: [76, 0, 9],
    }[code];
    return bytes ? new DataView(Uint8Array.from(bytes).buffer) : null;
  }

  async write(code, value) {
    P.assertSafeWrite(this.family, code, value);
    await new Promise((r) => setTimeout(r, 180));
    const b = P.toBytes(value);
    const s = this.s;
    if (code === P.CHAR.time) s.clockOffset = P.decodeTime(b) - Math.floor(Date.now() / 1000);
    else if (code === P.CHAR.led) s.led = b[0];
    else if (code === P.CHAR.lock) s.locked = b[0];
    else if (code === P.CHAR.status && b[0] === 1) s.eos = b[1];
    else if (code === P.CHAR.find) s.findUntil = b[0] ? Date.now() + b[1] * 1000 : 0;
  }

  async has(code) { return code !== P.CHAR.heating; }
  subscribe() { return Promise.resolve(false); }
  isSubscribed() { return false; }
  disconnect() {}
  dispose() {}
}
