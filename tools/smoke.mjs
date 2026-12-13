// Browser smoke test + screenshots via headless Chrome and the DevTools protocol.
// No dependencies: Node 22+ (global WebSocket). Not part of the site.
//
//   node tools/smoke.mjs <baseUrl> [outDir]
// Opens the page (empty state and demo, ru and en, phone and desktop widths),
// fails on console errors / exceptions / CSP violations, checks that charts exist,
// and writes screenshots when outDir is given.

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:8099/';
const outDir = process.argv[3] || null;
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'glo-smoke-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--no-first-run', '--lang=en-US', 'about:blank'], { stdio: 'ignore' });

async function targetWs() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('chrome did not start');
}

const ws = new WebSocket(await targetWs());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pending = new Map();
const problems = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') problems.push(`exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
    problems.push(`console.${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  }
  // POST /log is only attempted on localhost (developer log server); a plain static server answers 501.
  if (m.method === 'Log.entryAdded' && /\/log$/.test(m.params.entry.url || '')) return;
  if (m.method === 'Log.entryAdded' && (m.params.entry.level === 'error' || /Content Security Policy/.test(m.params.entry.text))) {
    problems.push(`log: ${m.params.entry.text} ${m.params.entry.url || ''}`);
  }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

async function open(url, width, height = 900, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send('Page.navigate', { url });
  for (let i = 0; i < 50; i++) {
    await sleep(150);
    if (await evaluate("document.readyState === 'complete' && !!document.querySelector('#connectCard').innerHTML")) break;
  }
  await sleep(600);
}

async function shot(name, { full = false, clipSel = null } = {}) {
  if (!outDir) return;
  let params = { format: 'png' };
  if (full || clipSel) {
    const box = await evaluate(clipSel
      ? `(() => { const els = ${JSON.stringify(clipSel)}.map((s) => document.querySelector(s)).filter(Boolean);
          const top = Math.min(...els.map((e) => e.getBoundingClientRect().top + scrollY)) - 8;
          const bottom = Math.max(...els.map((e) => e.getBoundingClientRect().bottom + scrollY)) + 8;
          return { x: 0, y: Math.max(0, top), width: document.documentElement.clientWidth, height: bottom - Math.max(0, top) }; })()`
      : '({ x: 0, y: 0, width: document.documentElement.clientWidth, height: document.documentElement.scrollHeight })');
    params = { format: 'png', captureBeyondViewport: true, clip: { ...box, scale: 1 } };
  }
  const { data } = await send('Page.captureScreenshot', params);
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
  console.log(`  screenshot ${name}.png`);
}

const checks = [];
const expect = (ok, msg) => { checks.push([ok, msg]); console.log(`${ok ? '  ok ' : '  FAIL'} ${msg}`); };
if (outDir) mkdirSync(outDir, { recursive: true });

try {
  // 1. empty state
  await open(`${base}?nosw=1&lang=en`, 412, 900, true);
  expect(await evaluate("!!document.querySelector('#connectCard .btn')"), 'empty state shows the connect card');
  expect(await evaluate("document.querySelector('#hero').innerHTML === ''"), 'no stats without data');

  for (const lang of ['en', 'ru']) {
    // 2. demo on a phone
    await open(`${base}?nosw=1&demo=1&lang=${lang}`, 412, 900, true);
    expect(await evaluate("document.querySelectorAll('svg.chart').length >= 5"), `[${lang}] demo draws charts`);
    expect(await evaluate("+document.querySelector('#hero .big').textContent >= 0"), `[${lang}] hero has a number`);
    expect(await evaluate("!!document.querySelector('#cardSettings .switch, #cardSettings [data-action=\"set-clock\"]')"), `[${lang}] settings are offered in demo`);
    expect(await evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `[${lang}] no horizontal overflow at 412 px`);
    await shot(`phone-${lang}-hero`, { clipSel: ['.top', '#connectCard', '#periods', '#hero', '#chartMain'] });
    await shot(`phone-${lang}-full`, { full: true });
    if (lang === 'en') {
      await evaluate("document.querySelector('[data-period=\"month\"]').click()");
      await sleep(500);
      await shot('phone-en-month', { clipSel: ['#periods', '#hero', '#chartMain', '#chartContext'] });
      await shot('phone-en-stats', { clipSel: ['#cardHours', '#cardWeekdays', '#cardDurations', '#cardModes', '#cardBreaks', '#cardInterrupted'] });
      await shot('phone-en-device', { clipSel: ['#cardDevice', '#cardSettings'] });
      // a settings write in demo: confirm dialog opens, OK writes, read-back verifies
      await evaluate("document.querySelector('#cardSettings [data-action=\"set-clock\"]').click()");
      await sleep(300);
      expect(await evaluate("document.querySelector('#confirmDlg').open && /020A/.test(document.querySelector('#confirmBytes').textContent)"), 'confirm dialog shows the bytes');
      await shot('phone-en-confirm');
      await evaluate("document.querySelector('#confirmOk').click()");
      await sleep(1200);
      expect(await evaluate("/verified/.test(document.querySelector('#cardLog pre').textContent)"), 'demo write is verified by read-back');
    }
    // 3. desktop
    await open(`${base}?nosw=1&demo=1&lang=${lang}`, 1280, 900, false);
    await evaluate("document.querySelector('[data-period=\"week\"]').click()");
    await sleep(500);
    expect(await evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `[${lang}] no horizontal overflow at 1280 px`);
    await shot(`desktop-${lang}`);
    await shot(`desktop-${lang}-full`, { full: true });
  }
} finally {
  for (const p of problems) console.log(`  PROBLEM ${p}`);
  expect(problems.length === 0, 'no console errors, exceptions or CSP violations');
  ws.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
const failed = checks.filter(([ok]) => !ok).length;
console.log(failed ? `${failed} check(s) failed` : 'all smoke checks passed');
process.exit(failed ? 1 : 0);
