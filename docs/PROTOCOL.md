# glo Bluetooth protocol — notes

What this site knows about the Bluetooth Low Energy interface of glo heated tobacco
devices, written up in our own words. It is the result of watching a real device
(an APEX / Hilo, family `0205`) and reading how the official Android app talks to it.
No code or text from the official app is reproduced here.

Status of each part is marked: **seen** = observed on a real device,
**inferred** = derived from how the official app behaves, not yet observed.

## UUIDs

All glo UUIDs share one pattern:

```
6cd6c8b5-e378-FFFF-CCCC-1b9740683449
              ^^^^ ^^^^
              |    service or characteristic code
              device family
```

| Family | Name used here | Pieces | Record size |
|---|---|---|---|
| `0204` | Boreas | 1 | 20 bytes |
| `0205` | Adonis 1P (APEX / Hilo) — **seen** | 1 | 19 bytes |
| `0206` | Adonis 2P (APEX plus / Hilo Plus: pen + case) | 2 | 19 bytes |
| `0207` | Adonis 1P, US | 1 | 19 bytes |
| `0208` | Adonis 2P, US | 2 | 19 bytes |
| `0209` | Adonis 1P v1.5 | 1 | 19 bytes |
| `020a` | Adonis 2P v1.5 | 2 | 19 bytes |

Services (the code goes into the `CCCC` slot):

| Code | Service | Used by this site |
|---|---|---|
| `000a` | session (records, battery, settings) | yes |
| `000b` | debug (last error) | read only |
| `000c` | device management (signed screen images) | **no — not even requested** |
| `000d` | age verification | **no — not even requested** |
| separate UUID | firmware update (OTA) | **no — not even requested** |

The family `0205` device we tested had no age-verification service at all.

## Characteristics of the session service

All multi-byte numbers are **big-endian**.

| Code | What | Layout | Site |
|---|---|---|---|
| `010a` | device info | fw major u8, fw minor u8, revision u16, board u16, serial (16 ASCII), bootloader u8, [BLE version 4 bytes]. Two-piece: case block, pen block, pen colour, [BLE]. Boreas: 14-char serial, u32 bootloader, BLE version | read |
| `020a` | clock | u32 seconds | read, write (set time) |
| `030a` | battery | level %, charging state (0 none, 1 charging, 2 fast, 3 wireless), sticks left on this charge, [authenticity flag]. Two-piece: case half then pen half | read, notify |
| `040a` | lock | 1 byte 0/1 (US families use a longer structure) | read, write 0/1 |
| `060a` | session records | see below | read count, notify. **Never written** |
| `070a` | session status | session state, heater mode, then family-specific flags (see below) | read, notify, write flags |
| `090a` | find my glo | alerting 0/1, seconds | write `01 3c` / `00 00` |
| `0a0a` | screen brightness | 1 byte % | write 20…100 |
| `0b0a` | factory reset | — | **never touched** |
| `0c0a` | heating profile / mode | Boreas: 1 byte default mode; others: profile catalogue operations | Boreas mode only |
| `0d0a` | vibration level | 1 byte | read only |
| `0e0a` | buzzer pattern | 1 byte | read only |
| `010b` (debug service) | last error | time u32 + code u16; two-piece: case then pen (12 bytes) | read |

### Session status (`070a`)

Byte 0 is the session state (0 idle, 1 heating up, 2 in session, 3 ending soon),
byte 1 the heater mode (0 standby, 1 standard, 2 boost, 3 self-cleaning).
What follows depends on the family:

| Family | Extra bytes |
|---|---|
| `0205`, `0207` | end-of-session warning |
| `0206`, `0208` | pen in case, end-of-session warning |
| `0204` | auto-start, auto-stop, stick state |
| `0209` | end-of-session warning, auto-start, auto-stop, stick state |
| `020a` | pen in case, end-of-session warning, auto-start, auto-stop, stick state |

To change a flag the app writes two bytes: an operation number and 0/1 —
`01` end-of-session warning, `02` auto-start, `03` auto-stop. The site offers
exactly these, only on families that report the flag.

## Session records (`060a`)

### One record

| Offset | Size | Field |
|---|---|---|
| 0 | u32 | record id (counts up from 1 on each device) |
| 4 | u32 | start time, device clock seconds |
| 8 | u16 | duration, seconds |
| 10 | u16 | exit code (0 completed, 1 stopped with the button, 2 stick removed early, 1xx/2xx/3xx faults) |
| 12 | u8 | mode (0 standard / smooth, 1 boost / intense) |
| 13 | u8 | heating profile (Adonis) |
| 14 | s16 | max heater temperature, °C |
| 16 | s16 | max battery temperature, °C |
| 18 | u8 | "trusted" flag (0 = yes) |

Boreas records are 20 bytes: no profile byte, two heater zones (offsets 13 and 15),
battery at 17, flag at 19. Some families send several records in one notification:
one version byte followed by N records.

### The transfer — **seen** on family `0205`

1. Reading `060a` returns the number of stored records (2 bytes; 4 bytes on v1.5 and Boreas).
2. As soon as notifications on `060a` are enabled, a single-body glo starts sending by itself:
   - `ff ff ff fe` + u32 count — start of transfer;
   - the records, oldest first;
   - `ff ff ff fd` — end of transfer.
3. Nothing has to be written to get the records.

Writing `ff ff ff fd` **to** the device would erase its records (the official app does
this after it has uploaded them to its servers). This site never writes to `060a`;
a test makes sure such a write is refused. Because nothing is erased, every sync
sends the whole history again, and the site deduplicates by `serial + record id`.

**Two-piece devices (APEX plus / Hilo Plus)** — **inferred**: the records live in the
pen and only come through while the pen sits in the case. The page shows a hint and
waits; the status flag "pen in case" tells when it is inserted.

## Time

The clock (`020a`) is **not set** on a new device (**seen**): it counts seconds since
power-up, so records carry small numbers like `0x0001_63e4`. The official app sets the
clock on every connection and dates older records with the offset
`phone time − device clock`.

This site does the same correction without writing anything:

- a timestamp at or after 2024-01-01 is taken as a real Unix time;
- a smaller one gets `offset = now − device clock` measured during the connection;
  the offset is saved per device, so records keep their dates after the clock is set;
- if neither works, the record is kept but marked "time unknown" and left out of the charts.

The very first record on a new device is often the shop test, made before purchase.
The "count from" date in *My data* hides such records from the statistics.

## Pairing

The glo is only visible while in pairing mode: press the button **5 times** quickly,
a Bluetooth icon appears for about 3 minutes. Three quick presses lock the device
(three more unlock it). Reading the device we tested needed no account, no server and
no age verification.

## What this site writes, exactly

| Setting | Characteristic | Bytes |
|---|---|---|
| set clock | `020a` | current Unix time, u32 BE |
| brightness | `0a0a` | one byte, 20…100 |
| find my glo | `090a` | `01 3c` (ring 60 s) / `00 00` (stop) |
| lock / unlock | `040a` | `01` / `00` (single-body and v1.5 families) |
| end-of-session warning | `070a` | `01 01` on / `01 00` off (not on Boreas) |
| auto-start | `070a` | `02 01` on / `02 00` off (Boreas, v1.5) |
| auto-stop | `070a` | `03 01` on / `03 00` off (Boreas, v1.5) |
| default mode | `0c0a` | `00` / `01` (Boreas only) |

Every write passes `assertSafeWrite()` in `js/protocol.js`, which accepts only these exact
patterns on these exact characteristics for families that support them, and refuses
everything else. Each write is confirmed by the user, then the value is read back and compared.

These writes follow the official app's format but **have not been tried on a real glo yet**.
