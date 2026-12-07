# Pafta

Android only. Expo SDK 58, Expo Router, React Native and strict TypeScript. Keep all user-facing copy in Turkish and drawing operations local. The project root is the Pafta repository.

On macOS set `JAVA_HOME=/opt/homebrew/opt/openjdk@17` and `ANDROID_HOME=$HOME/Library/Android/sdk`. Add `$JAVA_HOME/bin` and `$ANDROID_HOME/platform-tools` to PATH. Use `npm ci`, `npm run prebuild`, `npm run android`, `npm run typecheck`, and `npm run lint`. Build an APK with `(cd android && ./gradlew assembleRelease)` after refreshing assets with `npm run renderer`. Check Expo SDK 58 docs before changing Expo APIs.

Routes live in `src/app/`. The offline page, parser worker, geometry normalization and Canvas2D camera live in `renderer/`. `plugins/withCadDocuments.js` generates the manifest and copies assets. The Android Expo module in `modules/pafta-inbox/` resolves and copies incoming URIs. Apply native changes through those sources and regenerate `android/`.

Keep Git history on `main` with the configured author and no co-author trailers. See [notes.md](notes.md) for design decisions and [backlog.md](backlog.md) for gaps.
