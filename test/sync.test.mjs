// The whole connect → sync path against a fake Web Bluetooth glo (synthetic fixture).
// Checks that records arrive, get dated from the power-up clock, and that nothing is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as P from '../js/protocol.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/adonis1p-sync.json', import.meta.url)));
const dv = (h) => { const b = P.fromHex(h); return new DataView(b.buffer); };

function fakeGlo() {
  const writes = [];
  const values = {
    [P.CHAR.deviceInfo]: fx.deviceInfo, [P.CHAR.time]: fx.clock, [P.CHAR.battery]: fx.battery,
    [P.CHAR.status]: fx.status, [P.CHAR.lock]: fx.lock, [P.CHAR.records]: fx.countRead,
    [P.CHAR.led]: '64', [P.CHAR.haptic]: '64', [P.CHAR.buzzer]: '01', [P.CHAR.find]: '0000', [P.CHAR.error]: '000000000000',
  };
  const char = (code) => {
    const listeners = new Set();
    const c = {
      uuid: P.uuid(fx.family, code),
      properties: { read: true, write: true, notify: true },
      readValue: async () => dv(values[code]),
      addEventListener: (_, fn) => listeners.add(fn),
      removeEventListener: (_, fn) => listeners.delete(fn),
      startNotifications: async () => {
        if (code === P.CHAR.records) {
          setTimeout(async () => {
            for (const n of fx.notifications) {
              for (const fn of listeners) fn({ target: { value: dv(n) } });
              await new Promise((r) => setTimeout(r, 2));
            }
          }, 5);
        }
        return c;
      },
      writeValue: async (v) => writes.push([code, v]),
      writeValueWithResponse: async (v) => writes.push([code, v]),
      writeValueWithoutResponse: async (v) => writes.push([code, v]),
    };
    return c;
  };
  const service = (svcCode) => ({
    uuid: P.uuid(fx.family, svcCode),
    getCharacteristic: async (u) => {
      const { code } = P.parseUuid(u);
      if (!(code in values) || P.serviceOf(code) !== svcCode) throw new Error('NotFoundError');
      return char(code);
    },
  });
  const device = {
    id: 'fake', name: 'glo TEST',
    addEventListener() {}, removeEventListener() {},
    gatt: {
      connected: false,
      async connect() { this.connected = true; return this; },
      async getPrimaryServices() { return [service(P.SERVICE.session), service(P.SERVICE.debug)]; },
      disconnect() { this.connected = false; },
    },
  };
  return { device, writes };
}

test('connect + sync against a fake glo: 4 records, dated by offset, zero writes', async () => {
  const glo = fakeGlo();
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.document = { getElementById: () => null };
  Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: { requestDevice: async () => glo.device } }, configurable: true });

  const { S, data, recordsOf } = await import('../js/state.js');
  const { memoryStore } = await import('../js/store.js');
  const { connectGlo } = await import('../js/sync.js');
  S.store = memoryStore();

  const before = Date.now();
  const serial = await connectGlo(false);
  assert.equal(serial, 'TEST0000000000AB');
  for (let i = 0; i < 100 && (S.sync || recordsOf(serial).length < 4); i++) await new Promise((r) => setTimeout(r, 10));

  const dev = data().devices.get(serial);
  const recs = recordsOf(serial).sort((a, b) => a.id - b.id);
  assert.equal(recs.length, 4);
  assert.equal(dev.family, '0205');
  assert.equal(dev.fw, '5.0.2');
  assert.equal(dev.storedCount, 4);
  assert.equal(dev.mine, true, 'the first device becomes "mine"');
  assert.ok(dev.relOffsetMs != null, 'power-up offset saved');
  const clock = P.decodeTime(P.fromHex(fx.clock));
  for (const r of recs) {
    assert.equal(r.timeSource, 'offset');
    const expected = before - (clock - r.ts) * 1000;
    assert.ok(Math.abs(r.real - expected) < 5000, `record ${r.id} dated from the offset`);
  }
  assert.equal(S.live.get(serial).battery.level, 58);
  assert.equal(S.live.get(serial).clockSet, false);
  assert.deepEqual(glo.writes, [], 'sync never writes to the glo');
  assert.equal((await S.store.getRecords(serial)).length, 4, 'records persisted');
});
