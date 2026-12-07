# Pafta 1.0.1 stability

Corpus: 162 files (LibreDWG test-data R2.6–R2018, 15 large real-world DWGs up to 25 MB, adversarial fixtures). Offline headless Chrome with the same renderer bundle as the APK. Sources: [test-data/SOURCES.md](../test-data/SOURCES.md). Raw rows: [stability-corpus.json](stability-corpus.json).

**Zero hangs:** every file ended in a drawing or a clear error inside the deadline (20 s + 2 s/MiB).

| Result | Files |
|---|---|
| ok — açıldı | 115 |
| empty — boş (yalnız desteklenmeyen tek nesne) | 34 |
| unsupported — desteklenmeyen sürüm (R13 öncesi) | 12 |
| corrupt — bozuk dosya | 1 |

Empty results are single-entity fixtures whose only entity is not drawn yet (POINT, XLINE, RAY, MLINE, HELIX, 3DSOLID, underlay). R13-and-older DWGs (AC1009 and earlier) get the 'desteklenmeyen sürüm' message.

## Slowest files (Chrome, Mac)

| File | Size | Total ms | Parse ms | Peak renderer MiB | Limited |
|---|---|---|---|---|---|
| real-world/Wellington-Gaps.dwg | 25.2 MB | 6965 | 1091 | 660.9 | yes |
| real-world/municipality.dwg | 7.0 MB | 5962 | 634 | 539.1 | yes |
| real-world/Wellington-Takapu-Valley.dwg | 19.2 MB | 5755 | 849 | 651.8 | yes |
| real-world/Wellington-Ngauranga.dwg | 19.0 MB | 4817 | 795 | 682.5 | yes |
| real-world/SD-state.dwg | 11.1 MB | 3422 | 511 | 504.4 | yes |
| real-world/SD-open-band.dwg | 7.8 MB | 3019 | 358 | 473 | no |
| libredwg/test-data/2018/Dynblocks.dwg | 2.2 MB | 1723 | 302 | 444.1 | no |
| real-world/Topo.dwg | 6.6 MB | 1723 | 304 | 526.6 | no |

## Fault injection

- WASM out-of-memory → `memory` error state ([stability-fault-memory.json](stability-fault-memory.json)).
- Parser stall → `timeout` after 20 s ([stability-fault-timeout.json](stability-fault-timeout.json)).
- Broken WASM → `unknown` error with detail ([stability-fault-wasm.json](stability-fault-wasm.json)).

## Memory (1.0.0 → 1.0.1)

- The 1.0.0 bundle kept the WASM as base64 inside a JSON string inside the page, then decoded it in the worker, and moved the drawing over the bridge in base64 chunks. 1.0.1 streams the `.wasm` and the drawing from an intercepted same-origin URL; no base64 copies remain.
- App process on Topo (Android, dumpsys): PSS 179 MB → 114–135 MB ([1.0.0](android-1.0.0-topo-meminfo.log), [1.0.1](android-1.0.1-topo-meminfo.log)).
- Renderer at ready state in Chrome: ~252 MiB → ~211 MiB ([baseline](stability-baseline.json), [after](stability-memory.json)).

## Android 15 emulator (2.5 GB RAM, airplane mode), release APK

- Wellington-Gaps.dwg (25.2 MB, R14) via system picker: opened in 27.4 s with the partial-drawing label, no ANR ([screenshot](android-1.0.1-wellington.png)).
- Topo.dwg (6.6 MB, R2013) via picker: opened in 7.0 s; pan, double-tap and fit, no ANR ([screenshot](android-1.0.1-topo-fit.png)).
- Unsupported version: error card with Tekrar dene / Geri / Ayrıntılar + Kopyala ([screenshot](android-1.0.1-error.png)).
- An ANR reproduced before WebView software compositing was enabled ([log](android-stability-anr.log)); none after.
- Note: `adb am start SEND` with a MediaStore URI is rejected by Android (the shell cannot grant that URI), so it shows 'Dosya okunamadı'. This is a test-harness limit, not an app bug; real share sheets grant the permission.

## Not verified

- Owner's physical phone and his original file (not available).
- Shares from signed-in Gmail/WhatsApp/Telegram/Drive.
