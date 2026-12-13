import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as P from '../js/protocol.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/adonis1p-sync.json', import.meta.url)));
const bytes = (h) => P.fromHex(h);

test('uuid helpers round-trip', () => {
  const u = P.uuid('0205', '060a');
  assert.equal(u, '6cd6c8b5-e378-0205-060a-1b9740683449');
  assert.deepEqual(P.parseUuid(u.toUpperCase()), { family: '0205', code: '060a' });
  assert.equal(P.parseUuid('ae5d1e47-5c13-43a0-8635-82ad38a1381f'), null);
  assert.equal(P.serviceOf(P.CHAR.error), '000b');
  assert.equal(P.serviceOf(P.CHAR.records), '000a');
});

test('all seven families are known, with the right record sizes', () => {
  assert.deepEqual(P.FAMILY_CODES, ['0204', '0205', '0206', '0207', '0208', '0209', '020a']);
  assert.equal(P.FAMILIES['0204'].recordSize, 20);
  for (const f of P.FAMILY_CODES.filter((c) => c !== '0204')) assert.equal(P.FAMILIES[f].recordSize, 19);
  assert.equal(P.FAMILIES['0206'].pieces, 2);
  assert.equal(P.FAMILIES['020a'].pieces, 2);
});

test('a full Adonis 1P transfer: start marker, 4 records, end marker', () => {
  const [sof, ...rest] = fx.notifications.map((h) => P.decodeRecordsPacket(bytes(h), fx.family));
  const eof = rest.pop();
  assert.deepEqual(sof, { type: 'sof', expected: 4 });
  assert.equal(eof.type, 'eof');
  const recs = rest.flatMap((p) => p.records);
  assert.equal(recs.length, 4);
  assert.deepEqual(
    { ...recs[0], raw: undefined },
    { id: 1, ts: 15000, dur: 290, exit: 0, mode: 0, profile: 0, z1: 299, z2: null, bat: 31, trusted: false, raw: undefined },
  );
  assert.equal(recs[1].mode, 1);
  assert.equal(recs[1].dur, 246);
  assert.equal(recs[3].exit, 1);
  assert.equal(recs[3].dur, 33);
  assert.equal(recs[0].raw, '0000000100003a98012200000000012b001f01');
});

test('record count read (2 bytes) and wide count for 1.5 / Boreas', () => {
  assert.deepEqual(P.decodeRecordsPacket(bytes(fx.countRead), '0205'), { type: 'count', count: 4 });
  assert.deepEqual(P.decodeRecordsPacket(bytes('00000105'), '0209'), { type: 'count', count: 261 });
  assert.equal(P.decodeRecordsPacket(bytes('00000105'), '0205').type, 'eof');
});

test('batch of records (version byte + N x 19) for Adonis 1.5', () => {
  const r = '00000001 00003a98 0122 0000 00 00 012b 001f 01'.replace(/ /g, '');
  const r2 = '00000002 66000000 0120 0002 01 03 013a 0023 00'.replace(/ /g, '');
  const p = P.decodeRecordsPacket(bytes('03' + r + r2), '0209');
  assert.equal(p.type, 'records');
  assert.equal(p.version, 3);
  assert.equal(p.records.length, 2);
  assert.equal(p.records[1].exit, 2);
  assert.equal(p.records[1].profile, 3);
  assert.equal(p.records[1].trusted, true);
});

test('Boreas 20-byte record has a second heater zone and no profile byte', () => {
  const b = bytes('0000002a 67000000 0110 0000 01 0136 0130 ffe2 00');
  const r = P.decodeRecord(b, '0204');
  assert.equal(r.id, 42);
  assert.equal(r.mode, 1);
  assert.equal(r.profile, null);
  assert.equal(r.z1, 310);
  assert.equal(r.z2, 304);
  assert.equal(r.bat, -30, 'battery temperature is signed');
  assert.equal(r.trusted, true);
  const batch = P.decodeRecordsPacket(bytes('04' + hexOf(b) + hexOf(b)), '0204');
  assert.equal(batch.records.length, 2);
});
const hexOf = (b) => P.hex(b);

test('device info: firmware, serial, bootloader', () => {
  const d = P.decodeDeviceInfo(bytes(fx.deviceInfo), '0205');
  assert.equal(d.fw, '5.0.2');
  assert.equal(d.board, 6);
  assert.equal(d.serial, 'TEST0000000000AB');
  assert.equal(d.bootloader, 4);
  assert.equal(d.ble, null);
  // non-printable serial falls back to hex
  const odd = P.decodeDeviceInfo(bytes('0500000200060102' + '00'.repeat(14) + '04'), '0205');
  assert.match(odd.serial, /^0102/);
});

test('device info for a two-piece device has case and pen', () => {
  const v = (sn) => '0601000300' + '07' + Buffer.from(sn).toString('hex') + '02';
  const d = P.decodeDeviceInfo(bytes(v('CASE000000000001') + v('PEN0000000000002') + '05'), '0206');
  assert.equal(d.serial, 'CASE000000000001');
  assert.equal(d.pen.serial, 'PEN0000000000002');
  assert.equal(d.penColor, 5);
  assert.equal(d.fw, '6.1.3');
});

test('clock, battery, status, lock, levels, find, error', () => {
  assert.equal(P.decodeTime(bytes(fx.clock)), 172978);
  assert.deepEqual(P.decodeBattery(bytes(fx.battery)), { level: 58, charging: 'none', sticksLeft: 9, authentic: null });
  assert.deepEqual(P.decodeBattery(bytes('5a0114' + '2a0003')), {
    case: { level: 90, charging: 'charging', sticksLeft: 20, authentic: null },
    pen: { level: 42, charging: 'none', sticksLeft: 3, authentic: null },
  });
  assert.deepEqual(P.decodeStatus(bytes(fx.status), '0205'), { session: 0, device: 0, eos: true });
  assert.deepEqual(P.decodeStatus(bytes('02020100'), '0206'), { session: 2, device: 2, pen: true, eos: false });
  assert.deepEqual(P.decodeStatus(bytes('000001000101'), '0209'), { session: 0, device: 0, eos: true, autoStart: false, autoStop: true, stick: 1 });
  assert.deepEqual(P.decodeStatus(bytes('00000101010100'), '020a'), { session: 0, device: 0, pen: true, eos: true, autoStart: true, autoStop: true, stick: 0 });
  assert.deepEqual(P.decodeStatus(bytes('0100010002'), '0204'), { session: 1, device: 0, autoStart: true, autoStop: false, stick: 2 });
  assert.throws(() => P.decodeStatus(bytes('000001'), '0209'));
  assert.deepEqual(P.decodeLock(bytes(fx.lock), '0205'), { locked: false });
  assert.deepEqual(P.decodeLock(bytes('01010384'), '0207'), { autoLock: true, status: 1, timeout: 900 });
  assert.equal(P.decodeLevel(bytes('64')), 100);
  assert.deepEqual(P.decodeFind(bytes('013c')), { alerting: true, seconds: 60 });
  assert.deepEqual(P.decodeError(bytes('000163000067')), { ts: 90880, code: 103 });
  assert.equal(P.decodeError(bytes('000163000067' + '000163100321')).pen.code, 801);
});

test('time correction: power-up clock vs. real clock', () => {
  const now = Date.UTC(2026, 0, 15, 12, 0, 0);
  const clock = P.decodeTime(bytes(fx.clock));
  const off = P.clockOffset(clock, now);
  assert.equal(off, now - 172978e3);
  // record made 172978-15000 s before now
  assert.equal(P.resolveRecordTime(15000, { offsetMs: off, nowMs: now }), now - (172978 - 15000) * 1000);
  // real unix time is used as is
  assert.equal(P.resolveRecordTime(1767225600, { offsetMs: off, nowMs: now }), 1767225600e3);
  assert.equal(P.clockOffset(1767225600, now), null);
  // relative time without any offset → unknown, never 1970
  assert.equal(P.resolveRecordTime(15000, { offsetMs: null, nowMs: now }), null);
  // a record newer than the uptime means the glo restarted since → refuse to guess
  assert.equal(P.resolveRecordTime(180000, { offsetMs: off, nowMs: now }), null);
});

test('encoders produce the exact bytes of the official app', () => {
  assert.equal(P.hex(P.encodeTime(1767225600)), '6955b900'); // 2026-01-01T00:00:00Z, big-endian
  assert.equal(P.hex(P.encodeTime(0x69000000)), '69000000');
  assert.equal(P.hex(P.encodeLed(100)), '64');
  assert.equal(P.hex(P.encodeLed(20)), '14');
  assert.throws(() => P.encodeLed(10));
  assert.throws(() => P.encodeLed(101));
  assert.equal(P.hex(P.encodeFind(true)), '013c');
  assert.equal(P.hex(P.encodeFind(false)), '0000');
  assert.equal(P.hex(P.encodeLock(true)), '01');
  assert.equal(P.hex(P.encodeStatusFlag('eos', true)), '0101');
  assert.equal(P.hex(P.encodeStatusFlag('autoStart', false)), '0200');
  assert.equal(P.hex(P.encodeStatusFlag('autoStop', true)), '0301');
  assert.throws(() => P.encodeStatusFlag('cleaning', true));
  assert.throws(() => P.encodeTime(1000), 'clock can only be set to a real date');
});

test('capabilities follow the family', () => {
  const c = (f) => P.capabilities(f);
  assert.equal(c('0205').lock, true);
  assert.equal(c('0207').lock, false, 'US lock format is not offered');
  assert.equal(c('0205').eos, true);
  assert.equal(c('0204').eos, false, 'Boreas has no end-of-session warning');
  assert.equal(c('0205').autoStart, false);
  assert.equal(c('0209').autoStart, true);
  assert.equal(c('0204').heatingMode, true);
  assert.equal(c('0205').heatingMode, false);
  assert.equal(c('ffff').clock, false);
});

test('mode names and error tables', () => {
  assert.deepEqual(P.modeNames('0205'), ['Standard', 'Boost']);
  assert.deepEqual(P.modeNames('0209'), ['Smooth', 'Intense']);
  assert.equal(P.errorTable('0205'), '1p');
  assert.equal(P.errorTable('0204'), '1p');
  assert.equal(P.errorTable('0206'), '2p');
  assert.equal(P.exitKind(0), 'ok');
  assert.equal(P.exitKind(2), 'removed');
  assert.equal(P.exitKind(103), 'fault');
});
