// Export / import round trips and record merging. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toJSON, fromJSON, toCSV, fromCSV, parseCSV, mergeRecord, memoryStore, FORMAT } from '../js/store.js';

const dev = { serial: 'TEST0000000000AB', name: 'Test, "quoted" glo', family: '0205', fw: '5.0.2', mine: true, countFrom: Date.UTC(2026, 0, 2), firstSeen: 1, lastSeen: 2, relOffsetMs: 123 };
const rec = (id, extra = {}) => ({
  serial: dev.serial, id, ts: 1767300000 + id * 600, real: (1767300000 + id * 600) * 1000, timeSource: 'device',
  dur: 300 + id, exit: id === 3 ? 1 : 0, mode: id % 2, profile: 0, z1: 296, z2: null, bat: 31, trusted: true, raw: `00${id}`.padEnd(38, '0'), ...extra,
});
const records = [rec(1), rec(2), rec(3)];

test('JSON export → import keeps devices and records', () => {
  const out = toJSON([dev], records, Date.UTC(2026, 0, 3));
  assert.equal(out.format, FORMAT);
  assert.equal(out.exportedAt, '2026-01-03T00:00:00.000Z');
  const back = fromJSON(JSON.parse(JSON.stringify(out)));
  assert.equal(back.devices.length, 1);
  assert.deepEqual(back.devices[0], dev);
  assert.equal(back.records.length, 3);
  for (const [i, r] of back.records.entries()) {
    assert.equal(r.id, records[i].id);
    assert.equal(r.real, records[i].real);
    assert.equal(r.dur, records[i].dur);
    assert.equal(r.exit, records[i].exit);
    assert.equal(r.mode, records[i].mode);
    assert.equal(r.raw, records[i].raw);
  }
});

test('JSON import rejects junk and accepts the older single-page format', () => {
  assert.throws(() => fromJSON(null));
  assert.throws(() => fromJSON({ format: FORMAT, devices: 'x' }));
  assert.throws(() => fromJSON({ some: { thing: 1 } }), /unknown JSON format/);
  assert.throws(() => fromJSON({ format: FORMAT, devices: [], records: [{ id: -1 }] }), /valid id/);
  const legacy = { TESTLEGACY000001: { name: 'old', fam: '0205', since: 5, records: { 7: { id: 7, real: 1767300000000, dur: 290, exit: 0, mode: 1, prof: 0 } } } };
  const back = fromJSON(legacy);
  assert.equal(back.devices[0].serial, 'TESTLEGACY000001');
  assert.equal(back.devices[0].countFrom, 5);
  assert.equal(back.records[0].serial, 'TESTLEGACY000001');
  assert.equal(back.records[0].mode, 1);
  assert.equal(back.records[0].timeSource, 'imported');
});

test('CSV export escapes cells and imports back', () => {
  const csv = toCSV(records, { names: { [dev.serial]: dev.name }, exitText: (c) => (c ? 'stopped, early' : 'ok'), modeText: (m) => (m ? 'Boost' : 'Standard') });
  const rows = parseCSV(csv);
  assert.equal(rows.length, 4);
  assert.equal(rows[1][1], dev.name, 'quotes and comma survive');
  assert.equal(rows[3][9], 'stopped, early');
  const back = fromCSV(csv);
  assert.equal(back.devices.length, 1);
  assert.equal(back.devices[0].name, dev.name);
  assert.equal(back.records.length, 3);
  assert.equal(back.records[1].mode, 0, 'mode text maps back: id 2 → Standard');
  assert.equal(back.records[0].mode, 1);
  assert.equal(back.records[2].exit, 1);
  assert.equal(back.records[0].real, records[0].real);
  assert.equal(back.records[0].trusted, true);
});

test('CSV import: BOM, CRLF, missing columns', () => {
  const back = fromCSV('﻿serial,id,duration_s\r\nS1,5,280\r\n');
  assert.equal(back.records[0].serial, 'S1');
  assert.equal(back.records[0].dur, 280);
  assert.equal(back.records[0].real, null);
  assert.throws(() => fromCSV('a,b\n1,2\n'), /serial/);
  assert.throws(() => fromCSV(''), /empty/);
});

test('merging: duplicates ignored, time filled in later, conflicts kept apart', () => {
  const a = rec(1);
  assert.equal(mergeRecord(undefined, a).added, true);
  assert.equal(mergeRecord(a, { ...a }).changed, false);
  const noTime = { ...a, real: null, timeSource: null };
  const filled = mergeRecord(noTime, a);
  assert.equal(filled.changed, true);
  assert.equal(filled.record.real, a.real);
  const other = mergeRecord(a, { ...a, raw: 'ff'.repeat(19) });
  assert.equal(other.conflict, true);
  assert.equal(other.record, a);
});

test('memory store: put, query by serial, delete device with its records', async () => {
  const s = memoryStore();
  await s.putDevice(dev);
  await s.putRecords([...records, { ...rec(1), serial: 'OTHER' }]);
  assert.equal((await s.getRecords(dev.serial)).length, 3);
  assert.equal((await s.getRecords()).length, 4);
  await s.deleteDevice(dev.serial);
  assert.equal((await s.getDevices()).length, 0);
  assert.equal((await s.getRecords()).length, 1);
});
