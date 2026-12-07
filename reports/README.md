# Pafta release verification

## Pafta 1.1.0

[Pafta-1.1.0.apk](Pafta-1.1.0.apk), ARM64, versionCode 4, same signing. The owner's 19 MB R2007 drawing is shown in full (≈454k items, ≈3.0M points, 45 MB of typed geometry). Android 15 emulator (2.5 GB RAM): first view after 18.7 s, complete after 62 s while staying interactive; no ANR and no low-memory kills; app process PSS ≈298 MB, WebView renderer ≈275 MB. Chrome on the Mac: first view 3.2 s, complete 10.1 s. Corpus: identical statuses for all 163 files; the big real-world DWGs open 1.5–2.7× faster and none is partial any more (only the synthetic 30 MiB DXF stays limited). Node profile of the owner's drawing: geometry 10.8 s → 8.8 s with lean entity reading. Screenshots: `android-1.1.0-iksa-fit.png`, `android-1.1.0-iksa-zoom.png`, `android-1.1.0-iksa-detail.png`, `android-1.1.0-layers.png` (local only).

## Pafta 1.0.2

[Pafta-1.0.2.apk](Pafta-1.0.2.apk), ARM64, versionCode 3, same signing as 1.0.0/1.0.1. Lazy block conversion (see notes.md). On the Android 15 emulator (2.5 GB RAM) the owner's 19 MB R2007 drawing opened in 37 s instead of 45 s, and the low-memory killer no longer had to kill other processes during the load ([screenshot](android-1.0.2-iksa.png)). The drawing is still shown partially (65k-item geometry budget; the full drawing has ~454k items and ~3M points). The Chrome corpus kept the same result for every file ([stability-corpus.json](stability-corpus.json)).

## Pafta 1.0.1

[Pafta-1.0.1.apk](Pafta-1.0.1.apk) is the ARM64 local release, 40,204,852 bytes, with Android versionCode 2. The certificate matches Pafta 1.0.0 and the APK installed over the existing emulator install with `adb install -r`. The release omits `android.permission.INTERNET`.

See [stability.md](stability.md) for the Chrome corpus, memory measurements, and Android recovery checks. Fixture provenance is in [test-data/SOURCES.md](../test-data/SOURCES.md).

## Pafta 1.0.0 verification

### Offline Chrome

Playwright loaded the same asset page as the Android WebView directly from disk with its browser context offline. It verified parsing, non-background drawing pixels, and thumbnail creation for the four upstream LibreDWG DWG fixtures and the R2000 DXF fixture.

| Fixture | Version | Screenshot |
| --- | --- | --- |
| LibreDWG example_2000.dwg | R2000 (AC1015) | chrome-example_2000-dwg.png |
| LibreDWG example_2004.dwg | R2004 (AC1018) | chrome-example_2004-dwg.png |
| LibreDWG example_2007.dwg | R2007 (AC1021) | chrome-example_2007-dwg.png |
| LibreDWG example_2018.dwg | R2018 (AC1032) | chrome-example_2018-dwg.png |
| LibreDWG example_2000.dxf | R2000 (AC1015) | chrome-example_2000-dxf.png |
| Pafta plan fixture | R2007 DXF (AC1021) | chrome-pafta-plan-dxf.png |
| Pafta transfer fixture, 31,457,217 bytes | R2007 DXF (AC1021) | chrome-stress-30mib-dxf.png |

The transfer fixture adds DXF comments to the small plan to exercise byte volume. It is not a benchmark for dense geometry. Offline Chromium also verified pinch, pan, fit, double-tap and a two-point measurement. Machine-readable counts are in [renderer-results.json](renderer-results.json).

### Android and release

Tested with the fresh Pafta_Verification Android 35 ARM64 emulator in airplane mode, using system Android WebView 124. The provided biDaha_Pixel AVD reported its emulated storage as unmountable after a reboot, so the new AVD was used without resetting the existing AVD.

The R2000 DWG opened through the Android system picker. Files opened the R2018 DWG and the plan DXF through its Open with chooser. Android granted each provider URI. ADB reproduced ACTION_VIEW and ACTION_SEND with those already-granted URIs. The picker also loaded and rendered the 31,457,217-byte DXF transfer fixture. Toggling a layer hid its geometry, Android Back dismissed the sheet, and the viewer reported a two-point distance in millimeters. Viewer and home screenshots are saved as android-picker-dwg.png, android-intent-dwg.png, android-viewer-dark.png, android-viewer-light.png, android-layers.png, android-measure.png and android-home.png.

The release APK in this folder is Pafta-1.0.0.apk, 41,067,020 bytes, ARM64, signed with the Android debug key. The project also writes it to android/app/build/outputs/apk/release/app-release.apk. This local test build disables R8. The inspected APK omits android.permission.INTERNET.

Physical device performance and Gmail, WhatsApp, Telegram and Drive account-specific handoffs remain unverified.
