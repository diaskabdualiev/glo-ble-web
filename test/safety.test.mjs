// The site must never be able to erase records, reset, flash or touch payload/age services.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as P from '../js/protocol.js';

const B = (...a) => Uint8Array.from(a);

test('writes to session records (060A) are always refused — including the erase command', () => {
  for (const f of P.FAMILY_CODES) {
    assert.throws(() => P.assertSafeWrite(f, P.CHAR.records, B(0xff, 0xff, 0xff, 0xfd)), /refused/);
    assert.throws(() => P.assertSafeWrite(f, P.CHAR.records, B(0x00, 0x04)), /refused/);
  }
});

test('reset, OTA-like and unknown characteristics are refused', () => {
  for (const f of P.FAMILY_CODES) {
    assert.throws(() => P.assertSafeWrite(f, P.CHAR.reset, B(1)));
    assert.throws(() => P.assertSafeWrite(f, '020c', B(1)));
    assert.throws(() => P.assertSafeWrite(f, '010d', B(1)));
    assert.throws(() => P.assertSafeWrite(f, P.CHAR.haptic, B(50)), 'haptic is read-only here');
    assert.throws(() => P.assertSafeWrite(f, P.CHAR.buzzer, B(1)), 'buzzer is read-only here');
    assert.throws(() => P.assertSafeWrite(f, P.CHAR.heating, B(3, 0, 1)), 'heating profiles are not assigned');
  }
});

test('only the documented byte patterns pass', () => {
  assert.ok(P.assertSafeWrite('0205', P.CHAR.time, P.encodeTime(1767225600)));
  assert.throws(() => P.assertSafeWrite('0205', P.CHAR.time, B(0xff, 0xff, 0xff, 0xfd)));
  assert.throws(() => P.assertSafeWrite('0205', P.CHAR.time, B(0, 0, 0, 1)));
  assert.ok(P.assertSafeWrite('0205', P.CHAR.led, P.encodeLed(55)));
  assert.throws(() => P.assertSafeWrite('0205', P.CHAR.led, B(0)));
  assert.ok(P.assertSafeWrite('0205', P.CHAR.find, P.encodeFind(true)));
  assert.throws(() => P.assertSafeWrite('0205', P.CHAR.find, B(1, 255)));
  assert.ok(P.assertSafeWrite('0205', P.CHAR.lock, P.encodeLock(true)));
  assert.throws(() => P.assertSafeWrite('0207', P.CHAR.lock, P.encodeLock(true)), 'US lock not offered');
  assert.ok(P.assertSafeWrite('0205', P.CHAR.status, P.encodeStatusFlag('eos', false)));
  assert.throws(() => P.assertSafeWrite('0205', P.CHAR.status, P.encodeStatusFlag('autoStart', true)), '1P has no auto-start');
  assert.throws(() => P.assertSafeWrite('0204', P.CHAR.status, B(5, 0)), 'cleaning-reminder reset is not offered');
  assert.ok(P.assertSafeWrite('0209', P.CHAR.status, P.encodeStatusFlag('autoStop', true)));
  assert.ok(P.assertSafeWrite('0204', P.CHAR.heating, P.encodeHeatingMode(true)));
  assert.throws(() => P.assertSafeWrite('0205', P.CHAR.heating, P.encodeHeatingMode(true)));
});

test('the browser is only asked for the session and debug services', () => {
  const src = readFileSync(new URL('../js/ble.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /ae5d1e47/i, 'no OTA service');
  assert.doesNotMatch(src, /'000c'|'000d'/, 'no device-management or age-verification service');
});

test('no source file writes outside assertSafeWrite-guarded paths', () => {
  const dir = new URL('../js/', import.meta.url);
  for (const name of readdirSync(dir)) {
    const src = readFileSync(new URL(name, dir), 'utf8');
    const writes = src.match(/writeValue\w*\(/g) || [];
    if (name === 'ble.js') {
      assert.ok(writes.length > 0);
      assert.match(src, /assertSafeWrite\(/, 'ble.js must guard its writes');
    } else {
      assert.equal(writes.length, 0, `${name} must not call writeValue directly`);
    }
  }
});
