# Decisions

- Pafta is an Android-only, 2D model-space CAD viewer. Its canvas opens in near-black with a mint accent. Home and sheets follow the system theme.
- One pinned npm package supplies the DWG and DXF parser. esbuild bundles its Emscripten glue and embeds its WASM bytes in the worker source. The app instantiates directly from bytes to sidestep local asset MIME, fetch and CORS behavior. The worker terminates as soon as it returns geometry.
- The main renderer caches Canvas2D paths after normalization and culls paths outside the current viewport. Bounds exclude initially hidden layers when fitting. Drawing sources are copied into app-private storage and cached thumbnails come from the same canvas geometry.
- The file bridge acknowledges each 192 KiB chunk before reading the next one. Android's inbox copies provider streams off the UI thread with a 30 MiB limit. The file signature is checked before bringing a file into the library.
- Android cannot filter the URI in an ACTION_SEND extra. Pafta accepts common CAD and generic binary SEND MIME types, then checks the file signature. For generic binary ACTION_VIEW, Android can match only a suffix visible in the provider URI. Providers that omit the filename from that URI need a CAD MIME type, the system picker or SEND.
- The release manifest removes INTERNET. Debug restores it for Metro. WebView file-to-file and universal cross-origin access stay disabled. The embedded Emscripten bindings require evaluation of their generated wrappers, and the asset page's content policy disables remote sources.
- The GPL dependency remains as requested. The APK uses the Android debug key for local installation.
