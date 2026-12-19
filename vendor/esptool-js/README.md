# Vendored dependency — esptool-js

- **Package:** `esptool-js` (npm)
- **Pinned version:** 0.7.1
- **Files:** `bundle.js` (single self-contained ES-module bundle, no imports), `LICENSE`
- **SHA-256 of `bundle.js`:** `d6a4b0b7c9b747a7370cfa976164a962f56332d5faa7c3b45cdb95a2a8b1d456`
- **Source:** `https://registry.npmjs.org/esptool-js` (`npm install esptool-js@0.7.1`)
- **Upstream:** https://github.com/espressif/esptool-js

## Why vendored

The page must work with no network (WEB-TOOL.md §5: "vendor the files into `web/vendor/` so the tool works with no CDN"). The bundle is imported as an ES module:

```js
import { ESPLoader, Transport } from "./vendor/esptool-js/bundle.js";
```

API used (verified against 0.7.1 types): `new Transport(port)`, `new ESPLoader({ transport, baudrate, terminal })`, `loader.main()` → chip name (`main()` opens the transport itself via `openAndSync` → `transport.connect` → `port.open`; do not call `transport.connect()` or `port.open()` first or the second open throws `InvalidStateError`), `loader.writeFlash({ fileArray, flashSize, flashMode, flashFreq, eraseAll, compress, reportProgress })`, `loader.after("hard_reset")`, `transport.disconnect()` for cleanup.

## Update procedure

Pin the version; update only deliberately:

1. `npm install esptool-js@<new-version> --no-save`
2. Copy `node_modules/esptool-js/bundle.js` + `LICENSE` here.
3. Recompute the SHA-256 and record it above and in the build spec.
4. Re-run the page self-test (`?selftest=1`) and the real-device flash check (HIL) before shipping the new pin.
