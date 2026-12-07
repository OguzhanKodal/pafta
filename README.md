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

The existing Pafta source license is in [LICENSE](LICENSE). The bundled parser package [@mlightcad/libredwg-web 0.9.10](https://www.npmjs.com/package/@mlightcad/libredwg-web/v/0.9.10) declares **GPL-3.0** and uses [GNU LibreDWG](https://github.com/mlightcad/libredwg-web/blob/master/libredwg.spec) under **GPL-3.0-or-later**. Both DWG and DXF use this parser. The package has no npm runtime dependencies of its own. Its WASM build uses [Emscripten](https://github.com/emscripten-core/emscripten/blob/main/LICENSE) (MIT or University of Illinois/NCSA) and [zlib](https://zlib.net/zlib_license.html) (Zlib).

Google Play distribution may be possible with a GPL-compliant release. Plan to preserve the required notices and make complete corresponding source available to recipients under GPL-compatible terms if the APK is distributed as a combined work. Bundling the parser as WebAssembly in a worker does not establish that Pafta may remain closed source. Consider releasing full corresponding source or replacing the decoder with a commercially licensed option such as [ODA Drawings SDK](https://www.opendesign.com/products/drawings). No distribution decision has been made. [GNU GPL v3](https://www.gnu.org/licenses/gpl-3.0.html)

[Powered by Nüve Dijital](https://nuvedigital.com)
