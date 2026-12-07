# Pafta

Android only. Expo SDK 58, Expo Router, React Native and strict TypeScript. Keep UI text in Turkish and drawing operations offline. The bundled renderer, Canvas2D drawing code and LibreDWG worker live in `renderer/`.

On this Mac export `JAVA_HOME=/opt/homebrew/opt/openjdk@17` and `ANDROID_HOME=$HOME/Library/Android/sdk`. Use `npm run prebuild`, `npm run android`, `npm run typecheck` and `npm run lint`. Run `npm run renderer` and `(cd android && ./gradlew assembleRelease)` for an APK. Use Expo config plugins for native changes. See [AGENTS.md](AGENTS.md) for project conventions.
