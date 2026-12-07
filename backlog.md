# Backlog

- Retest on the owner’s physical phone with the original DWG when available. Capture the copied Pafta diagnostic or the `Pafta` logcat entry and benchmark first-frame latency on mid-range Android hardware.
- Profile LibreDWG’s linear-memory demand on physical Android devices and evaluate an upstream build with a lower initial memory size if startup remains a problem.
- Add endpoint snapping and improve alignment, wrapping, and SHX font fidelity.
- Extend model-space support to paper-space layouts, external references, proxy objects, linetypes, lineweights, and patterned hatch fill. Add spatial indexing if very dense drawings require it.
- Test sharing from signed-in Gmail, WhatsApp, Telegram and Drive against their current MIME/URI behavior.
- Decide the distribution license and signing strategy before distributing through Google Play.
- Speed up the first view on phones: on the emulator ~11 s of the 19 s is reading (WASM startup + LibreDWG decode). Consider caching the compiled WASM module, and reading model-space entities straight from the native heap instead of the JS converter.
- Order streaming by what is on screen (or by sheet) instead of by entity order.
