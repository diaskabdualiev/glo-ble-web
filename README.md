# glo stats — your own numbers from a glo, over Web Bluetooth

A static web page that connects to a **glo** heated tobacco device straight from the
browser, reads the session records stored on it and turns them into statistics:
sticks per day, hours of the day, weekdays, session length, Standard vs Boost,
breaks, interrupted sessions — plus the device's battery, status and the few settings
the official app can change.

No app, no account, no server. Everything stays in your browser.

**Open it:** https://diaskabdualiev.github.io/glo-ble-web/ — the **Demo** button shows it with made-up data.

[Русская версия ниже](#по-русски)

| Phone | Statistics | Device and settings |
|---|---|---|
| ![Today and the timeline](docs/screenshots/phone-en-hero.png) | ![Statistic cards](docs/screenshots/phone-en-stats.png) | ![Device card and settings](docs/screenshots/phone-en-device.png) |

![Desktop, week view](docs/screenshots/desktop-en.png)

*All screenshots use the built-in demo: synthetic data, no real person.*

## Why

The official myglo app is not available in many countries. Without it, a Bluetooth glo
keeps a detailed history of every session that its owner has no way to see. This page
reads that history so you can know your own numbers — how many, when, how long — without
installing anything or giving your data to anyone.

## How to use

1. Open the page in a supported browser (below).
2. **First time:** press the glo button **5 times quickly** — a Bluetooth icon appears and
   the device stays discoverable for about 3 minutes. Careful: **3 quick presses lock** the glo
   (3 more unlock it).
3. Tap **Connect glo** and pick the device. If it is not in the list, use
   *Show all devices*.
4. The records arrive by themselves; the page shows progress, then the statistics.
5. Optional, in *My data*: mark the device as yours, set a **Count from** date
   (e.g. the purchase date, to hide the shop test), export JSON or CSV.

**APEX plus / Hilo Plus (pen + case):** records come through only while the pen is in the case.

Several devices are kept apart by serial number, each in its own tab; "All mine"
adds up the devices you marked as yours.

## Supported devices

The page recognises all families listed in the official app's Bluetooth vocabulary:

| Family | Devices | Status |
|---|---|---|
| Adonis 1P (`0205`) | glo APEX / Hilo (one piece) | **records read on real devices** |
| Adonis 2P (`0206`) | APEX plus / Hilo Plus (pen + case) | implemented, not tested on hardware |
| Adonis 1P / 2P US (`0207`, `0208`) | US versions | implemented, not tested |
| Adonis 1P / 2P v1.5 (`0209`, `020a`) | newer revisions | implemented, not tested |
| Boreas (`0204`) | — | implemented, not tested |

Reading records was tested on two single-piece APEX devices (one of them with about
210 days of history). Everything else follows the protocol as the official app uses it
and is covered by unit tests, but has not been seen on real hardware. Reports are welcome.

## Browsers

| Platform | Works |
|---|---|
| Android — Chrome, Edge, other Chromium browsers | yes |
| Windows, macOS, Linux — Chrome, Edge | yes |
| iPhone / iPad | only in the **Bluefy** browser (Safari has no Web Bluetooth) |
| Safari, Firefox (any platform) | no Web Bluetooth |

The demo works everywhere. The page can be installed as an app (PWA) and works offline.

## Privacy

- Records are stored only in this browser (IndexedDB). Remove a device in *My data* to delete them.
- No server, no analytics, no cookies, no third-party requests. The Content Security Policy
  of the page only allows its own files.
- Nothing is erased on the glo: the full history is read again on every sync.

## Settings

Only what the official app changes, and only where the byte format is unambiguous:
set the clock, screen brightness (20–100 %), *find my glo*, lock / unlock,
end-of-session warning, auto-start / auto-stop and the default mode (where the family has them).
Vibration and sound levels are shown read-only — the app does not change them either.

Every write: a confirmation dialog with the exact bytes → write → read back → compare → log entry.
**These settings follow the official app's format and are covered by tests, but have not
been tried on a real glo yet.**

## Safety — what this site deliberately does not do

| Not done | Why |
|---|---|
| Firmware update (OTA) | A heater with a lithium battery is the wrong place to experiment; a bad image can brick or damage it. The OTA service is not even requested from the browser. |
| Custom screen images ("payload") | They require a signature from the manufacturer's server tied to a user account. Not ours to forge. |
| Age verification | A legal control in some markets. Not touched, not bypassed. |
| Factory reset | Irreversible, and nobody needs it to see statistics. |
| Erasing records | The official app erases them after uploading to its servers; this site never writes to the records characteristic. |
| Session length / heating profiles | The profile catalogue comes from the manufacturer's servers. |

All writes go through one guard (`assertSafeWrite` in `js/protocol.js`) that accepts only
the byte patterns listed in [docs/PROTOCOL.md](docs/PROTOCOL.md); `test/safety.test.mjs` checks it.

## Limitations

- A new glo's clock is not set; record times are corrected from the phone's time during the
  connection (±1 minute). Records from an earlier power-up can stay "time unknown".
- How many records a glo keeps and what it does when full is unknown.
- Web Bluetooth only works over HTTPS or on localhost.

## For developers

```
node --test test/                 # unit tests, no dependencies (Node 22+)
python3 -m http.server 8099       # any static server
node tools/smoke.mjs http://127.0.0.1:8099/ docs/screenshots   # headless Chrome smoke test + screenshots
```

Plain ES modules, no build step, no dependencies. Protocol notes: [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Disclaimer

Unofficial project. Not affiliated with, endorsed or supported by BAT; glo and myglo are
trademarks of their owners. For **adult users of nicotine products** only. This is a personal
tracking tool, not an encouragement to smoke or use tobacco — if anything, it is there to
help you see the numbers. Use at your own risk; the MIT license applies.

---

## По-русски

**glo stats** — статическая страница: подключается к glo по Bluetooth прямо из браузера,
читает записи сессий с устройства и показывает статистику — сколько стиков за день,
в какие часы и дни недели, длительность сессий, Standard / Boost, перерывы, прерванные
сессии; а ещё заряд, статус и те немногие настройки, что меняет официальное приложение.

Без приложения, аккаунта и сервера. Данные остаются в браузере.

**Зачем.** Приложения myglo нет во многих странах (например, в Казахстане), а glo при этом
хранит подробную историю каждой сессии. Эта страница позволяет знать свои цифры без установки
приложений и без передачи данных кому-либо.

**Как пользоваться.**
1. Открыть страницу в Chrome или Edge (Android, Windows, macOS, Linux); на iPhone — в браузере
   **Bluefy**. Safari и Firefox Web Bluetooth не умеют.
2. Первый раз: быстро нажать кнопку glo **5 раз** — появится значок Bluetooth, режим сопряжения
   держится около 3 минут. Осторожно: **3 нажатия блокируют** glo (ещё 3 — разблокируют).
3. «Подключить glo» → выбрать устройство. Записи придут сами.
4. В «Моих данных» можно отметить своё glo, задать дату «учитывать с» (например, дату покупки,
   чтобы не считать магазинную проверку), выгрузить JSON или CSV.

У **APEX plus / Hilo Plus** записи приходят, только когда ручка вставлена в кейс.

**Что проверено.** Чтение записей — на двух обычных APEX (Adonis 1P), у одного около 210 дней
истории. APEX plus, версии 1.5, US и Boreas сделаны по протоколу официального приложения
и покрыты тестами, но на железе не проверялись. **Настройки устройства на живом glo тоже
пока не испытывались** — только по коду и тестам.

**Приватность.** Записи хранятся только в этом браузере (IndexedDB). Сервера, аналитики и
cookies нет. На glo ничего не стирается.

**Чего сайт сознательно не делает:** прошивку (OTA), картинки на экране (нужна подпись сервера
производителя), проверку возраста, сброс к заводским, удаление записей, смену длительности
сессии. Все записи в устройство проходят одну проверку `assertSafeWrite` — только перечисленные
в [docs/PROTOCOL.md](docs/PROTOCOL.md) байты; перед каждой — подтверждение с байтами, после —
обратное чтение и сверка.

**Дисклеймер.** Неофициальный проект, не связан с BAT и не одобрен ею. Только для
совершеннолетних пользователей никотиновых продуктов. Это инструмент личного учёта, а не
пропаганда курения. Используйте на свой риск; лицензия MIT.
