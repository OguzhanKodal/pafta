# Pafta

Pafta is a Turkish-language, offline DWG and DXF viewer for Android. Open a drawing through the Android picker or an app that shares CAD documents. Pafta keeps a local copy and preview in **Son açılanlar**. Long-press a recent file to remove its copy.

The 2D model-space viewer provides pinch zoom, pan, double-tap zoom, fit, layer visibility, dark and light canvas backgrounds, and two-point distance in drawing units. The maximum input size is 30 MiB. The Android release requires no INTERNET permission. The About link opens the system browser.

## Build on Android

Use Node.js 22, JDK 17 and the Android SDK. Run these commands on this Mac.

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

npm ci
npm run prebuild
npm run android
```

Set these paths to your SDK/JDK locations on other machines. Start an emulator or connect a USB-debugging device before running the last command. On this Mac the emulator is `"$ANDROID_HOME/emulator/emulator" -avd biDaha_Pixel`.

To build and sideload the debug-signed local release:

```sh
npm run renderer
(cd android && ./gradlew assembleRelease)
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

The on-device test APK uses an ARM64 release build with `-PreactNativeArchitectures=arm64-v8a -Pandroid.enableMinifyInReleaseBuilds=false`. The command above uses the project’s default ABI and optimizer settings.

The renderer is built into Android assets by the config plugin on prebuild. Run `npm run renderer` before a Gradle rebuild if you changed renderer code. An Android WebView with Canvas2D, dedicated workers and WebAssembly support is required.

## Verify

```sh
npm run typecheck
npm run lint
npm run test:renderer
```

Download the optional fixtures listed in [test-data/SOURCES.md](test-data/SOURCES.md) before running the full corpus. The test serves the production renderer and fixtures on loopback with the same MIME types as Android. It records each result, parse time and sampled renderer RSS in `reports/stability-corpus.json`. Run `npm run test:renderer -- --smoke pafta-plan.dxf` for drawing pixels, thumbnail and measurement checks with the tracked fixture. Set `PAFTA_BROWSER` to a Playwright Chromium channel if needed.

## License

Copyright (C) 2026 Oguzhan Kodal. Pafta is free software released under the [GNU General Public License v3.0](LICENSE).

DWG and DXF parsing uses [@mlightcad/libredwg-web 0.9.10](https://www.npmjs.com/package/@mlightcad/libredwg-web/v/0.9.10) (**GPL-3.0**), built on [GNU LibreDWG](https://www.gnu.org/software/libredwg/) (**GPL-3.0-or-later**). Its WASM build uses [Emscripten](https://github.com/emscripten-core/emscripten/blob/main/LICENSE) (MIT or University of Illinois/NCSA) and [zlib](https://zlib.net/zlib_license.html) (Zlib).

---

Powered by [Nüve Dijital](https://nuvedigital.com)
