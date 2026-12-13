// i18n completeness, chart helpers, log upload rule, demo device safety.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as I from '../js/i18n.js';
import { niceMax, barChart } from '../js/charts.js';
import { localUploadAllowed } from '../js/log.js';
import { FakeLink, generateDemo } from '../js/demo.js';
import * as P from '../js/protocol.js';

const jsDir = new URL('../js/', import.meta.url);
const sources = readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(new URL(f, jsDir), 'utf8')]);

test('ru and en have exactly the same keys and the same value shapes', () => {
  const ru = Object.keys(I.DICTS.ru).sort();
  const en = Object.keys(I.DICTS.en).sort();
  assert.deepEqual(ru, en);
  for (const k of ru) {
    const a = I.DICTS.ru[k];
    const b = I.DICTS.en[k];
    assert.equal(Array.isArray(a), Array.isArray(b), k);
    assert.equal(typeof a, typeof b, k);
    if (typeof a === 'string') {
      const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
      assert.equal(ph(a), ph(b), `placeholders differ for ${k}`);
    }
  }
});

test('every literal key used in the code exists', () => {
  for (const [name, src] of sources) {
    for (const m of src.matchAll(/\bt\(\s*'([^'$]+)'/g)) {
      assert.ok(m[1] in I.DICTS.en && m[1] in I.DICTS.ru, `${name}: missing key ${m[1]}`);
    }
    for (const m of src.matchAll(/data-i18n="([^"]+)"/g)) assert.ok(m[1] in I.DICTS.en, `${name}: ${m[1]}`);
  }
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const m of html.matchAll(/data-i18n="([^"]+)"/g)) assert.ok(m[1] in I.DICTS.en && m[1] in I.DICTS.ru, `index.html: ${m[1]}`);
});

test('templated keys: periods, exit codes, session states, settings flags', () => {
  for (const p of ['today', 'week', 'month', 'all']) for (const pre of ['period.', 'hero.']) assert.ok(I.DICTS.ru[pre + p] && I.DICTS.en[pre + p], pre + p);
  for (const c of P.EXIT_CODES) assert.ok(I.DICTS.ru[`exit.${c}`] && I.DICTS.en[`exit.${c}`], `exit.${c}`);
  for (const n of [0, 1, 2, 3]) assert.ok(`state.session.${n}` in I.DICTS.en && `state.device.${n}` in I.DICTS.en);
  for (const k of ['eos', 'autoStart', 'autoStop']) assert.ok(`settings.${k}.desc` in I.DICTS.ru);
});

test('plural forms and formatting', () => {
  I.setLang('ru');
  assert.equal(I.t('sticks', { n: 1 }), '1 стик');
  assert.equal(I.t('sticks', { n: 3 }), '3 стика');
  assert.equal(I.t('sticks', { n: 11 }), '11 стиков');
  assert.equal(I.t('sticks', { n: 21 }), '21 стик');
  I.setLang('en');
  assert.equal(I.t('sticks', { n: 1 }), '1 stick');
  assert.equal(I.t('sticks', { n: 5 }), '5 sticks');
  assert.equal(I.t('no.such.key'), 'no.such.key');
  assert.equal(I.fmtSec(305), '5:05');
  assert.equal(I.fmtSpan(90 * 60e3), '1 h 30 min');
  assert.equal(I.fmtPercent(-0.104), '−10%');
  assert.equal(I.detectLang(null, ['kk-KZ']), 'ru');
  assert.equal(I.detectLang(null, ['de-DE']), 'en');
  assert.equal(I.detectLang('en', ['ru-RU']), 'en');
});

test('chart helpers: tight axis, last label never collides with a neighbour', () => {
  assert.equal(niceMax(13), 15);
  assert.equal(niceMax(0), 1);
  assert.equal(niceMax(100), 100);
  const labels = Array.from({ length: 30 }, (_, i) => String(i + 1));
  const svg = barChart({ values: labels.map(() => 5), labels, width: 300, highlight: 29 });
  const xs = [...svg.matchAll(/<text class="lbl[^"]*" x="([\d.]+)"/g)].map((m) => +m[1]);
  assert.ok(xs.length > 3);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 14, `labels too close: ${xs[i - 1]} / ${xs[i]}`);
  assert.match(svg, />30<\/text>/, 'the current (last) bar is labelled');
  assert.doesNotMatch(svg, /style=/, 'no inline styles (CSP)');
});

test('the log is uploaded only to a local developer server', () => {
  assert.equal(localUploadAllowed('127.0.0.1'), true);
  assert.equal(localUploadAllowed('localhost'), true);
  assert.equal(localUploadAllowed('diaskabdualiev.github.io'), false);
  assert.equal(localUploadAllowed('192.168.1.5'), false);
  assert.equal(localUploadAllowed(''), false);
});

test('no inline styles or inline handlers anywhere in markup the code produces', () => {
  for (const [name, src] of sources) {
    assert.doesNotMatch(src, /\sstyle="/, `${name}: style attribute`);
    assert.doesNotMatch(src, /setAttribute\(\s*'style'/, `${name}: setAttribute style`);
    assert.doesNotMatch(src, /\son(click|change|input|load)="/, `${name}: inline handler`);
  }
});

test('demo: synthetic data and an imaginary glo that obeys the same write rules', async () => {
  const g = generateDemo({ now: Date.UTC(2026, 5, 1, 12) });
  assert.ok(g.records.length > 1000);
  assert.ok(g.records.every((r) => r.real <= Date.UTC(2026, 5, 1, 12)));
  assert.match(g.device.serial, /^SAMPLE/);
  const link = new FakeLink('0205');
  await assert.rejects(link.write(P.CHAR.records, Uint8Array.of(0xff, 0xff, 0xff, 0xfd)), /refused/);
  await assert.rejects(link.write(P.CHAR.reset, Uint8Array.of(1)), /refused/);
  await link.write(P.CHAR.led, P.encodeLed(40));
  assert.equal(P.decodeLevel(await link.read(P.CHAR.led)), 40);
  await link.write(P.CHAR.status, P.encodeStatusFlag('eos', false));
  assert.equal(P.decodeStatus(await link.read(P.CHAR.status), '0205').eos, false);
});
