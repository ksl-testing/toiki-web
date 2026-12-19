// Custom Controller — webtool first slice
// Static page: flash (.bin via WebSerial/esptool-js) + measure (M-02/M-03) + export (session CSV v2).
// No backend, no account, no CDN. Mock transport is required (WEB-TOOL.md §4) so the
// whole flow works with no hardware. Real paths are written against esptool-js 0.7.1
// (vendored) and the sketch-02 serial CSV format; they are untested on hardware.
import { ESPLoader, Transport } from "./vendor/esptool-js/bundle.js";

const $ = (id) => document.getElementById(id);
const SCHEMA_VERSION = 2;
const TEST_VERSIONS = { "M-02": "M-02 v1", "M-03": "M-03 v1" };
const REGISTRY_STARTERS = ["CFG-001", "CFG-002", "CFG-003"];

// ---------------------------------------------------------------- state
const session4 = () => crypto.randomUUID().slice(0, 4);
const state = {
  mode: "serial", // "mock" | "serial"
  sessionId: "",
  sessionSuffix: session4(),
  bin: null, // { name, size, data: Uint8Array, sha256, layout, offset }
  device: null, // { chip, mac, features, fwVersion }
  flash: { status: "idle", cancel: false, port: null, transport: null },
  measuring: false,
  measureTimer: null,
  trace: [], // { t_ms, raw_hPa, smoothed_hPa, delta_hPa, cc, tube_mm, vent_mm }
  traceBadRows: 0,
  stops: [], // completed stops: { test, verdict, measured, metrics, traceFile, startedAt }
  exportedOnce: false,
};

// ---------------------------------------------------------------- utils
function log(msg) {
  const el = $("log");
  const t = new Date().toLocaleTimeString("en-GB", { hour12: false });
  el.textContent += `[${t}] ${msg}\n`;
  el.scrollTop = el.scrollHeight;
}
function sha256Hex(buf) {
  return crypto.subtle.digest("SHA-256", buf).then((h) =>
    [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join(""));
}
function uuid() { return crypto.randomUUID(); }
function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function download(filename, text, mime = "text/plain") {
  const blob = new Blob([text], { type: mime + ";charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function downloadBytes(filename, bytes, mime = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const el = document.createElement("a"); el.href = url; el.download = filename; el.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function gauss() { // Box-Muller, mean 0, stdev 1
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function slug(s) { return (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nohost"; }
function fmt(n, digits = 2) {
  if (n === null || n === undefined || Number.isNaN(n)) return "";
  return Number(n).toFixed(digits);
}

// ---------------------------------------------------------------- session
function sessionDate() { return $("s-date").value || new Date().toISOString().slice(0, 10); }
function sessionTimeHHmm(d = new Date()) {
  return String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0");
}
function computeSessionId() {
  const d = sessionDate();
  const t = sessionTimeHHmm();
  state.sessionId = `${d}_${t}_${state.sessionSuffix}`;
  $("sessionId").textContent = state.sessionId;
  $("sessionFile").textContent = sessionFileName();
}
function sessionFileName() {
  const mock = state.mode === "mock" ? "-mock" : "";
  return `${state.sessionId}${mock}.csv`;
}
function traceFileNameFor(test) {
  const mock = state.mode === "mock" ? "-mock" : "";
  return `${state.sessionId}-${test}-trace${mock}.csv`;
}
function runId() {
  const commit = ($("s-commit").value.trim() || "nocommit").slice(0, 7);
  return `${sessionDate()}_${commit}_${slug($("s-host").value.trim())}_${state.sessionSuffix}`;
}
function hardwareBuildId() {
  const sel = $("s-hw").value;
  if (sel === "__custom") return $("s-hw-custom").value.trim();
  return sel;
}
function refreshExportState() {
  const missing = [];
  if (!state.bin) missing.push("a .bin (flash panel)");
  if (!hardwareBuildId()) missing.push("hardware build id (session panel)");
  if (state.stops.length === 0) missing.push("at least one completed measurement");
  const ok = missing.length === 0;
  for (const id of ["dlCsvBtn", "dlTraceBtn", "dlJsonBtn", "copyCsvBtn"]) $(id).disabled = !ok;
  const w = $("exportWarn");
  if (!ok) {
    w.hidden = false;
    w.textContent = "Export is disabled until: " + missing.join("; ") + ".";
  } else {
    w.hidden = true;
  }
}

// ---------------------------------------------------------------- browser support
function checkBrowser() {
  const pill = $("serialSupport");
  const notice = $("browserNotice");
  if ("serial" in navigator) {
    pill.textContent = "WebSerial available";
    pill.className = "pill pill-ok";
  } else {
    pill.textContent = "no WebSerial in this browser";
    pill.className = "pill pill-warn";
    notice.hidden = false;
    notice.textContent = "This browser cannot talk to the device: WebSerial works in Chrome, Edge, Firefox 151 desktop, and Chrome Android 148. Safari does not support it. Mock mode still works — pick a browser above to flash real hardware.";
    log("No WebSerial in this browser (Safari or an old build). Mock mode only.");
  }
  if (!window.isSecureContext) {
    notice.hidden = false;
    notice.textContent = "Not a secure context: WebSerial needs https:// or http://localhost. Serve this folder with python3 -m http.server instead of opening the file directly.";
    log("Not a secure context — WebSerial unavailable.");
  }
}

// ---------------------------------------------------------------- bin handling
// Content-based layout detection. Filename alone is unsafe: PlatformIO's
// app image is literally named firmware.bin and must flash at 0x10000,
// while a merged image (bootloader+partitions+app) flashes at 0x0.
// Merged: partition-table magic 0xAA50 (bytes 50 AA) at offset 0x8000.
// App: ESP image magic 0xE9 at 0, no partition table at 0x8000.
// Unknown/ambiguous defaults to the safe app offset 0x10000 and requires
// explicit user confirmation before flashing — never silent 0x0.
const FLASH_SIZE_BYTES = 4 * 1024 * 1024;
function validateBin(data, name) {
  const errors = [], warnings = [];
  const n = (name || "").toLowerCase();
  if (!data || data.length === 0) errors.push("file is empty");
  if (data && data.length > FLASH_SIZE_BYTES) errors.push(`file is ${data.length} bytes, larger than the 4 MB flash`);
  if (data && data.length > 0 && data[0] !== 0xe9) {
    errors.push(`first byte 0x${data[0].toString(16)} is not the ESP image magic 0xE9 — not a flashable ESP32 image (partition-table-only and renamed non-bin files are rejected)`);
  }
  // Extended image header: chip_id is uint16 LE at offset 12. ESP32-S3 = 9.
  let chipId = null;
  if (data && data.length >= 14 && data[0] === 0xe9) {
    chipId = data[12] | (data[13] << 8);
    if (chipId !== 9) errors.push(`image chip_id ${chipId} is not ESP32-S3 (9) — wrong target, refusing`);
  }
  const hasPartitionTable = !!(data && data.length > 0x8001 && data[0x8000] === 0x50 && data[0x8001] === 0xaa);
  let layout, offset, needsConfirm = false;
  if (hasPartitionTable) {
    layout = "merged image (partition table at 0x8000)"; offset = 0x0;
    if (n.includes("app") && !n.includes("merged")) { warnings.push("filename suggests app image but content is merged — content wins, offset 0x0"); needsConfirm = true; }
  } else if (data && data.length > 0x8001) {
    layout = "app image (no partition table at 0x8000)"; offset = 0x10000;
    if (n.includes("merged")) { warnings.push("filename says merged but content has no partition table — treating as app image at 0x10000"); needsConfirm = true; }
  } else {
    layout = "unknown layout (too small to check partition table) — defaulting to app offset"; offset = 0x10000; needsConfirm = true;
    warnings.push("layout ambiguous — defaulted to safe app offset 0x10000; confirm before flashing");
  }
  return { ok: errors.length === 0, errors, warnings, layout, offset, needsConfirm, chipId };
}
// Synchronous MD5 (esptool-js calculateMD5Hash callback is sync; WebCrypto
// digest is async and cannot serve it). Compact RFC 1321 implementation.
function md5Hex(bytes) {
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const K = []; for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const msg = Array.from(bytes); const bitLen = bytes.length * 8;
  msg.push(0x80); while (msg.length % 64 !== 56) msg.push(0);
  for (let i = 0; i < 4; i++) msg.push((bitLen >>> (8 * i)) & 0xff);
  for (let i = 0; i < 4; i++) msg.push(0);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const rol = (x, c) => (x << c) | (x >>> (32 - c));
  for (let off = 0; off < msg.length; off += 64) {
    const M = []; for (let i = 0; i < 16; i++) M[i] = msg[off + 4*i] | (msg[off + 4*i + 1] << 8) | (msg[off + 4*i + 2] << 16) | (msg[off + 4*i + 3] << 24);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5*i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3*i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7*i) % 16; }
      F = (F + A + K[i] + M[g]) | 0; A = D; D = C; C = B; B = (B + rol(F, S[i])) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  return [a0, b0, c0, d0].map((w) => [0,1,2,3].map((i) => ((w >>> (8*i)) & 0xff).toString(16).padStart(2, "0")).join("")).join("");
}
async function setBin(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const hash = await sha256Hex(data);
  const v = validateBin(data, file.name);
  state.bin = { name: file.name, size: file.size, data, sha256: hash, layout: v.layout, offset: v.offset, needsConfirm: v.needsConfirm, valid: v.ok };
  $("binInfo").hidden = false;
  $("binName").textContent = file.name;
  $("binSize").textContent = `${file.size.toLocaleString()} bytes`;
  $("binHash").textContent = hash;
  $("binLayout").textContent = v.layout;
  $("binOffset").value = String(v.offset);
  $("flashBtn").disabled = !v.ok;
  const warn = $("binWarn");
  const commit = $("s-commit").value.trim();
  const msgs = [...v.errors.map((e) => "REJECTED: " + e), ...v.warnings];
  if (commit && !file.name.includes(commit.slice(0, 7))) msgs.push(`session commit is ${commit.slice(0, 7)} but the filename does not contain it — check this is the right .bin`);
  if (msgs.length) { warn.hidden = false; warn.textContent = msgs.join(" · "); } else warn.hidden = true;
  log(v.ok ? `Bin loaded: ${file.name}, ${file.size} bytes, ${v.layout}, offset 0x${v.offset.toString(16)}, sha256 ${hash.slice(0, 16)}…` : `Bin REJECTED: ${file.name} — ${v.errors.join("; ")}`);
  refreshExportState();
}

// ---------------------------------------------------------------- flash
function setFlashState(status) {
  state.flash.status = status;
  $("flashBtn").disabled = status !== "idle" || !state.bin;
  $("cancelFlashBtn").disabled = !(status === "flashing");
  $("connectBtn").disabled = status === "flashing" || status === "connecting";
}
function flashProgress(written, total) {
  const pct = total ? Math.round((written / total) * 100) : 0;
  $("flashProgress").hidden = false;
  $("flashBar").style.width = pct + "%";
  $("flashPct").textContent = `${pct}% (${written.toLocaleString()} / ${total.toLocaleString()} bytes)`;
}
function showDevice(dev) {
  state.device = dev;
  $("devInfo").hidden = false;
  $("devChip").textContent = dev.chip;
  $("devMac").textContent = dev.mac || "—";
  $("devFeatures").textContent = dev.features || "—";
  $("devVerify").textContent = dev.verify || "not verified yet";
}

async function cleanupSerial() {
  const race = (pr) => Promise.race([pr, sleep(1500)]);
  try { await race(state.flash.transport?.disconnect() || Promise.resolve()); } catch (_) {}
  try { await race(state.flash.port?.close() || Promise.resolve()); } catch (_) {}
  state.flash.loader = null; state.flash.transport = null; state.flash.port = null;
  state.flash.identified = false;
}
async function connectAndIdentify() {
  if (state.mode === "mock") {
    log("Mock connect: pretending to find a Feather ESP32-S3.");
    await sleep(300);
    showDevice({ chip: "ESP32-S3 (mock)", mac: "24:6F:28:AA:BB:CC", features: "WiFi, BLE (mock)", fwVersion: "unreported" });
    log("Mock device identified: ESP32-S3 (mock), MAC 24:6F:28:AA:BB:CC.");
    return true;
  }
  if (!("serial" in navigator)) { log("ERROR: no WebSerial in this browser."); return false; }
  try {
    const port = await navigator.serial.requestPort();
    const transport = new Transport(port, false);
    state.flash.port = port;
    state.flash.transport = transport;
    await transport.connect(115200);
    const terminal = {
      clean: () => {},
      writeLine: (d) => { log("[loader] " + d); parseLoaderLine(d); },
      write: (d) => { log("[loader] " + d); parseLoaderLine(d); },
    };
    const loader = new ESPLoader({ transport, baudrate: 115200, terminal });
    state.flash.loader = loader;
    const chip = await loader.main();
    if (!chip.includes("ESP32-S3")) {
      log(`ERROR: detected chip is ${chip}, not ESP32-S3. Refusing to flash.`);
      await cleanupSerial();
      return false;
    }
    state.flash.identified = true;
    try { const info = port.getInfo?.() || {};
      if (info.usbVendorId && !$("s-port").value)
        $("s-port").value = `USB ${info.usbVendorId.toString(16)}:${(info.usbProductId||0).toString(16)}`;
      $("s-port").dispatchEvent(new Event("input"));
    } catch (_) {}
    showDevice({ chip, mac: state.pendingDevice?.mac || "—", features: state.pendingDevice?.features || "—", fwVersion: "unreported" });
    log(`Device identified: ${chip}. Check the chip and MAC above before flashing.`);
    return true;
  } catch (e) {
    log("ERROR connecting [" + (e?.name || "?") + "]: " + (e?.message || e) + (e?.name === "InvalidStateError" ? " — port already open in this browser; close other toiki tabs, refresh, retry." : e?.name === "NetworkError" ? " — OS refused; another app/process holds the COM port." : ""));
    await cleanupSerial();
    log("Port released. Fix the cause, then Connect again — no page reload needed.");
    return false;
  }
}
function parseLoaderLine(line) {
  // main() logs MAC/features before showDevice() runs, so stash them first.
  state.pendingDevice = state.pendingDevice || {};
  const m = /MAC:\s*([0-9A-Fa-f:]{17})/.exec(line);
  if (m) {
    state.pendingDevice.mac = m[1];
    if (state.device) { state.device.mac = m[1]; $("devMac").textContent = m[1]; }
  }
  const f = /Features:\s*(.+)/.exec(line);
  if (f) {
    state.pendingDevice.features = f[1].trim();
    if (state.device) { state.device.features = f[1].trim(); $("devFeatures").textContent = f[1].trim(); }
  }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function flashBin() {
  if (!state.bin || state.bin.valid === false) { log("ERROR: no valid bin loaded."); return; }
  if (state.bin.needsConfirm && !window.confirm(`Layout needs confirmation: ${state.bin.layout}. Flash ${state.bin.name} at 0x${Number($("binOffset").value).toString(16)}?`)) { log("Flash cancelled at layout confirmation."); return; }
  state.flash.cancel = false;
  setFlashState("flashing");
  $("flashProgress").hidden = false;
  flashProgress(0, state.bin.size);
  log(`Flashing ${state.bin.name} at 0x${Number($("binOffset").value).toString(16)} (${state.bin.size} bytes)…`);
  try {
    if (state.mode === "mock") {
      await mockFlash();
    } else {
      await realFlash();
    }
    if (state.flash.cancel) throw new Error("Flash cancelled by user");
    setFlashState("idle");
    await verifyAfterFlash();
  } catch (e) {
    setFlashState("idle");
    log("ERROR flashing: " + (e?.message || e));
    log("Device left in download mode (or mock). Re-flash when ready — hold BOOT, tap RESET, release BOOT if the port is unresponsive.");
    showDevice({ ...(state.device || { chip: "?", mac: "—" }), verify: "advisory: flash error — " + (e?.message || e) });
  }
  refreshExportState();
}
async function mockFlash() {
  const total = state.bin.size;
  const steps = 20;
  for (let i = 1; i <= steps; i++) {
    if (state.flash.cancel) throw new Error("Flash cancelled by user");
    await sleep(90);
    flashProgress(Math.round((total * i) / steps), total);
  }
  log("Mock flash complete (simulated write + MD5 check).");
}
async function realFlash() {
  const loader = state.flash.loader;
  const transport = state.flash.transport;
  if (!loader || !transport || !state.flash.identified) throw new Error("Not identified — press Connect + identify first, chip must populate.");
  await loader.writeFlash({
    fileArray: [{ data: state.bin.data, address: Number($("binOffset").value) }],
    flashSize: "keep",
    flashMode: "keep",
    flashFreq: "keep",
    eraseAll: false,
    compress: true,
    calculateMD5Hash: (image) => md5Hex(image),
    reportProgress: (fileIndex, written, total) => {
      if (state.flash.cancel) throw new Error("Flash cancelled by user");
      flashProgress(written, total);
    },
  });
  log("Write done. Hard-resetting into the app…");
  await loader.after("hard_reset");
  await transport.disconnect().catch(() => {});
}
async function verifyAfterFlash() {
  if (state.mode === "mock") {
    await sleep(400);
    log("Mock verify: boot banner seen — === Custom Controller — 02 BMP585 breath === (mock).");
    showDevice({ ...(state.device || {}), verify: "OK — boot banner seen (mock); fw version unreported" });
    log("Verify OK (mock). Firmware version is unreported until the firmware answers hello (FW-08).");
    return true;
  }
  const port = state.flash.port;
  if (!port) { log("Verify skipped: no port held."); return false; }
  try {
    await port.open({ baudRate: 115200 });
    const reader = port.readable.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    let ok = false;
    const timer = setTimeout(() => reader.cancel().catch(() => {}), 5000);
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          buf += value;
          if (/Custom Controller/i.test(buf)) { ok = true; break; }
        }
      }
    } finally {
      clearTimeout(timer);
      try { reader.cancel(); } catch (_) {}
      try { reader.releaseLock(); } catch (_) {}
    }
    await port.close().catch(() => {});
    if (ok) {
      log("Verify OK: boot banner seen on CDC after flash.");
      showDevice({ ...(state.device || {}), verify: "OK — boot banner seen; fw version unreported" });
      return true;
    }
    log("Verify advisory: no boot banner on CDC within 5 s. This is NOT proof the flash failed — the port often re-enumerates after reset. Check the device/screen, or use recovery steps.");
    showDevice({ ...(state.device || {}), verify: "advisory: no boot banner in 5 s (port may have re-enumerated; flash state unknown)" });
    return false;
  } catch (e) {
    log("Verify error: " + (e?.message || e));
    return false;
  }
}


// ---------------------------------------------------------------- backup
// Full 4 MB dump is the default backup: app-only cannot undo a merged flash
// (misses TinyUF2, partition table, NVS, CIRCUITPY files). Partition bounds
// are parsed from the device table at 0x8000 — ota_0 size differs between
// stock CircuitPython (2816 KB) and the PlatformIO table (1408 KB), so no
// fixed size is assumed. Read is read-only; device sits in download mode
// until hard reset. No same-connection read-after-write (esptool-js 0.7.1
// issue #273); writeFlash MD5 + boot check remain the post-flash verify.
function parsePartitionTable(bytes) {
  const parts = [];
  for (let off = 0; off + 32 <= bytes.length; off += 32) {
    const magic = bytes[off] | (bytes[off + 1] << 8);
    if (magic === 0xffff) break;
    if (magic !== 0xaa50) continue;
    const dv = new DataView(bytes.buffer, bytes.byteOffset + off, 32);
    const name = new TextDecoder().decode(bytes.slice(off + 12, off + 28)).replace(/\0.*$/, "");
    parts.push({ type: bytes[off + 2], subtype: bytes[off + 3], offset: dv.getUint32(4, true), size: dv.getUint32(8, true), name });
  }
  return parts;
}
async function backupFlash() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  if (state.mode === "mock") {
    const fake = new Uint8Array(4096).fill(0xe9);
    downloadBytes(`feather-full-flash-backup-${stamp}-mock.bin`, fake);
    log("Mock backup downloaded (4 KiB stand-in; real backup is full 4 MB).");
    return;
  }
  const loader = state.flash.loader;
  if (!loader || !state.flash.identified) { log("ERROR: connect + identify first (chip must populate), then backup."); return; }
  try {
    setFlashState("flashing");
    const table = await loader.readFlash(0x8000, 0x1000);
    const parts = parsePartitionTable(table);
    const ota0 = parts.find((p) => p.type === 0 && p.subtype === 0x10);
    log("Partitions: " + parts.map((p) => `${p.name} @0x${p.offset.toString(16)} ${(p.size / 1024).toFixed(0)}KB`).join(", "));
    if (ota0) log(`ota_0 app partition: offset 0x${ota0.offset.toString(16)}, size ${ota0.size} bytes.`);
    const t0 = performance.now();
    await loader.readFlash(0, 65536);
    const dt = (performance.now() - t0) / 1000;
    const est = dt * (FLASH_SIZE_BYTES / 65536);
    log(`Timing read: 64 KiB in ${dt.toFixed(2)} s; full 4 MB estimate ~${est.toFixed(0)} s.`);
    if (!window.confirm(`Back up full 4 MB flash? Estimated ~${est.toFixed(0)} s. Device stays in download mode until done.`)) { log("Backup cancelled."); setFlashState("idle"); return; }
    let got = 0;
    flashProgress(0, FLASH_SIZE_BYTES);
    const dump = await loader.readFlash(0, FLASH_SIZE_BYTES, (packet) => { got += packet.length; flashProgress(Math.min(got, FLASH_SIZE_BYTES), FLASH_SIZE_BYTES); });
    const hash = await sha256Hex(dump);
    downloadBytes(`feather-full-flash-backup-${stamp}.bin`, dump);
    download(`feather-full-flash-backup-${stamp}.json`, JSON.stringify({ date: new Date().toISOString(), chip: state.device?.chip || null, mac: state.device?.mac || null, size: dump.length, sha256: hash, partitions: parts }, null, 2), "application/json");
    log(`Backup done: ${dump.length} bytes, SHA-256 ${hash}. Metadata JSON downloaded; commit metadata only, never the binary.`);
    await loader.after("hard_reset");
    await state.flash.transport.disconnect().catch(() => {});
    log("Hard-reset into app. Reconnect before flashing (fresh connection).");
  } catch (e) {
    log("ERROR backup: " + (e?.message || e));
  } finally { setFlashState("idle"); }
}

// ---------------------------------------------------------------- measure
function mockTrace(test, durationS, tubeMm, ventMm) {
  const rate = 50; // Hz, matches sketch 02 ODR
  const n = Math.round(durationS * rate);
  const zero = 1013.25;
  const rows = [];
  let smoothed = 0;
  for (let i = 0; i < n; i++) {
    const t = i * 1000 / rate;
    let delta;
    if (test === "M-03") {
      // gentle breath: 3 s rest, 1 s ramp to 8 hPa, 2 s hold, 1 s release, rest
      const s = t / 1000;
      if (s < 3) delta = 0;
      else if (s < 4) delta = 8 * (s - 3);
      else if (s < 6) delta = 8;
      else if (s < 7) delta = 8 * (1 - (s - 6));
      else delta = 0;
      delta += gauss() * 0.01;
    } else {
      delta = gauss() * 0.01; // rest noise, sigma 0.01 hPa
    }
    smoothed = 0.7 * smoothed + 0.3 * delta;
    const raw = zero + delta;
    const cc = Math.max(0, Math.min(127, Math.round((smoothed / 37) * 127)));
    rows.push({ t_ms: t, raw_hPa: raw, smoothed_hPa: zero + smoothed, delta_hPa: smoothed, cc, tube_mm: tubeMm, vent_mm: ventMm });
  }
  return rows;
}
function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}
function computeMetrics(rows, badRows) {
  const d = rows.map((r) => r.delta_hPa * 100); // Pa
  const t = rows.map((r) => r.t_ms);
  const cc = rows.map((r) => r.cc);
  const n = rows.length;
  const mean = d.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const stdev = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n));
  const dts = [];
  for (let i = 1; i < t.length; i++) dts.push(t[i] - t[i - 1]);
  const medDt = median(dts) || 20;
  const gaps = dts.filter((x) => x > 2 * medDt).length;
  const lo = Math.min(...d), hi = Math.max(...d);
  const exc = hi - lo;
  let riseMs = null, fallMs = null;
  if (exc > 0) {
    const l10 = lo + 0.1 * exc, l90 = lo + 0.9 * exc;
    const i10 = d.findIndex((v) => v >= l10);
    const i90 = i10 >= 0 ? d.findIndex((v, i) => i > i10 && v >= l90) : -1;
    if (i10 >= 0 && i90 > i10) riseMs = t[i90] - t[i10];
    const iPeak = d.indexOf(hi);
    const j90 = d.findIndex((v, i) => i > iPeak && v <= l90);
    const j10 = j90 >= 0 ? d.findIndex((v, i) => i > j90 && v <= l10) : -1;
    if (j90 >= 0 && j10 > j90) fallMs = t[j10] - t[j90];
  }
  return {
    rows: n, bad_rows: badRows,
    duration_s: n > 1 ? (t[n - 1] - t[0]) / 1000 : 0,
    rate_hz: medDt ? 1000 / medDt : 0, gaps,
    pa_min: lo, pa_max: hi, pa_mean: mean, pa_p2p: exc, pa_stdev: stdev,
    rise_ms: riseMs, fall_ms: fallMs, cc_max: Math.max(...cc, 0),
  };
}
function verdictFor(test, m, rows) {
  if (test === "M-02") return m.pa_p2p <= 11 ? "pass" : "fail"; // 0.11 hPa = 11 Pa
  // M-03: peak delta >= 1 hPa (100 Pa), CC max >= 10, return to <10% of peak
  const peak = m.pa_max;
  if (peak < 100 || m.cc_max < 10) return "fail";
  const tail = rows.slice(-50).map((r) => r.delta_hPa * 100);
  const tailMean = tail.reduce((a, b) => a + b, 0) / Math.max(1, tail.length);
  return tailMean < 0.1 * peak ? "pass" : "fail";
}
function measuredText(test, m) {
  if (test === "M-02") return `p-p ${fmt(m.pa_p2p / 100)} hPa over ${fmt(m.duration_s, 1)} s, ${m.rows} rows, rate ${fmt(m.rate_hz, 1)} Hz`;
  return `peak ${fmt(m.pa_max / 100)} hPa, CC max ${m.cc_max}, rise ${m.rise_ms ?? "—"} ms, fall ${m.fall_ms ?? "—"} ms`;
}
function drawChart() {
  const c = $("traceChart");
  const ctx = c.getContext("2d");
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#0d1014"; ctx.fillRect(0, 0, W, H);
  const rows = state.trace;
  if (rows.length < 2) { ctx.fillStyle = "#8a94a6"; ctx.font = "13px sans-serif"; ctx.fillText("No samples yet — start a measurement.", 12, 24); return; }
  const vals = rows.map((r) => r.delta_hPa);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 0.5) { hi += 0.25; lo -= 0.25; }
  const x = (i) => (i / Math.max(1, rows.length - 1)) * (W - 8) + 4;
  const y = (v) => H - 8 - ((v - lo) / (hi - lo)) * (H - 16);
  ctx.strokeStyle = "#2a3340"; ctx.beginPath();
  const y0 = y(0); ctx.moveTo(0, y0); ctx.lineTo(W, y0); ctx.stroke();
  ctx.strokeStyle = "#d4a24c"; ctx.lineWidth = 1.5; ctx.beginPath();
  rows.forEach((r, i) => { const px = x(i), py = y(r.delta_hPa); i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); });
  ctx.stroke();
  ctx.fillStyle = "#8a94a6"; ctx.font = "12px sans-serif";
  ctx.fillText(`Δp ${fmt(hi)} … ${fmt(lo)} hPa`, 8, 16);
}
function setMeasureState(s) {
  $("measureState").textContent = s;
  $("measureState").className = "pill " + (s === "measuring" ? "pill-ok" : s === "done" ? "pill-ok" : "pill-muted");
  $("startMeasureBtn").disabled = s === "measuring";
  $("stopMeasureBtn").disabled = s !== "measuring";
}
function liveUpdate() {
  const last = state.trace[state.trace.length - 1];
  $("liveDelta").textContent = last ? fmt(last.delta_hPa) : "—";
  $("liveCc").textContent = last ? last.cc : "—";
  $("liveN").textContent = state.trace.length;
  const el = state.trace.length > 1 ? (state.trace[state.trace.length - 1].t_ms - state.trace[0].t_ms) / 1000 : 0;
  $("liveT").textContent = fmt(el, 1) + " s";
}
function finishMeasure(test) {
  clearInterval(state.measureTimer);
  state.measuring = false;
  const rows = state.trace;
  const m = computeMetrics(rows, state.traceBadRows);
  const verdict = verdictFor(test, m, rows);
  const stop = {
    test, verdict, measured: measuredText(test, m), metrics: m,
    traceFile: traceFileNameFor(test), traceRows: rows.map((r) => ({ ...r })),
    startedAt: new Date().toISOString(),
    tubeMm: Number($("m-tube").value) || 0, ventMm: Number($("m-vent").value) || 0,
  };
  state.stops.push(stop);
  $("metrics").hidden = false;
  $("mVerdict").textContent = verdict.toUpperCase();
  $("mP2p").textContent = `${fmt(m.pa_p2p / 100)} hPa (${fmt(m.pa_p2p, 1)} Pa)`;
  $("mMean").textContent = `${fmt(m.pa_mean / 100)} / ${fmt(m.pa_stdev / 100)} hPa`;
  $("mPeak").textContent = `${fmt(m.pa_max / 100)} hPa / CC ${m.cc_max}`;
  $("mRise").textContent = `${m.rise_ms ?? "—"} / ${m.fall_ms ?? "—"} ms`;
  $("mRate").textContent = `${fmt(m.rate_hz, 1)} Hz / ${m.gaps} gaps / ${m.rows} rows`;
  setMeasureState("done — " + verdict);
  log(`${test} done: ${stop.measured} → ${verdict}.`);
  drawChart();
  refreshExportState();
}
async function startMeasure() {
  if (state.measuring) return;
  const test = $("m-test").value;
  const durationS = Math.max(2, Number($("m-duration").value) || 60);
  const tubeMm = Number($("m-tube").value) || 0;
  const ventMm = Number($("m-vent").value) || 0;
  state.trace = [];
  state.traceBadRows = 0;
  state.measuring = true;
  setMeasureState("measuring");
  $("metrics").hidden = true;
  drawChart();
  log(`Starting ${test} (${TEST_VERSIONS[test]}), ${durationS} s, tube ${tubeMm} mm, vent ${ventMm} mm. Re-zero first.`);
  if (state.mode === "mock") {
    const full = mockTrace(test, durationS, tubeMm, ventMm);
    let i = 0;
    state.measureTimer = setInterval(() => {
      if (!state.measuring || i >= full.length) { finishMeasure(test); return; }
      state.trace.push(full[i++]);
      liveUpdate();
      if (i % 5 === 0) drawChart();
    }, 20);
    setTimeout(() => { if (state.measuring) finishMeasure(test); }, durationS * 1000 + 500);
  } else {
    await realMeasure(test, durationS, tubeMm, ventMm);
  }
}
async function realMeasure(test, durationS, tubeMm, ventMm) {
  if (!("serial" in navigator)) { log("ERROR: no WebSerial — switch to Mock mode."); setMeasureState("idle"); state.measuring = false; return; }
  try {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    state.measurePort = port;
    const writer = port.writable.getWriter();
    await writer.write(new TextEncoder().encode("z\n")); // re-zero
    writer.releaseLock();
    log("Sent re-zero (z) over serial. Reading CSV lines…");
    const reader = port.readable.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    const t0 = Date.now();
    const stopAt = t0 + durationS * 1000;
    let cancel = false;
    state.measureCancel = () => { cancel = true; reader.cancel().catch(() => {}); };
    try {
      while (state.measuring && Date.now() < stopAt && !cancel) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        buf += value;
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          if (line.startsWith("#")) continue; // comment, e.g. re-zero notes
          const f = line.split(",");
          if (f.length !== 6 || f.some((x) => x === "" || Number.isNaN(Number(x)))) { state.traceBadRows++; continue; }
          const [t_ms, raw_hPa, smoothed_hPa, delta_hPa, cc] = f.map(Number);
          state.trace.push({ t_ms, raw_hPa, smoothed_hPa, delta_hPa, cc, tube_mm: tubeMm, vent_mm: ventMm });
          liveUpdate();
        }
        drawChart();
      }
    } finally {
      try { reader.cancel(); } catch (_) {}
      try { reader.releaseLock(); } catch (_) {}
      await port.close().catch(() => {});
    }
    finishMeasure(test);
  } catch (e) {
    log("ERROR measuring: " + (e?.message || e));
    setMeasureState("idle");
    state.measuring = false;
  }
}

// ---------------------------------------------------------------- export (schema v2)
const HEADER_V2 = "schema,session_date,run_id,host,commit,pio,platform,stop,test_id,metric,kind,value,unit,verdict,evidence,source,bin_sha256,fw_version,hardware_build_id,result_id";
function identity() {
  return {
    schema: String(SCHEMA_VERSION),
    session_date: sessionDate(),
    run_id: runId(),
    host: $("s-host").value.trim() || "mock",
    commit: $("s-commit").value.trim() || "nocommit",
    pio: $("s-pio").value.trim(),
    platform: $("s-platform").value.trim(),
    bin_sha256: state.bin ? state.bin.sha256 : "nofile",
    fw_version: state.device?.fwVersion || "unreported",
    hardware_build_id: hardwareBuildId(),
  };
}
function buildSessionRows() {
  const id = identity();
  const rows = [];
  state.stops.forEach((stop, si) => {
    const m = stop.metrics;
    const ev = stop.traceFile;
    const base = { ...id, stop: String(si), test_id: stop.test, evidence: ev };
    const push = (metric, kind, value, unit, verdict = "", source = "record") =>
      rows.push({ ...base, metric, kind, value: String(value), unit, verdict, source, result_id: uuid() });
    push("stop.verdict", "verdict", stop.verdict, "", stop.verdict);
    push("stop.measured", "text", stop.measured, "");
    push("stop.evidence", "text", ev, "");
    push("test.version", "text", TEST_VERSIONS[stop.test], "");
    const tn = (k, v, u) => push(k, "number", v, u, "", "trace");
    tn("trace.rows", m.rows, "count");
    tn("trace.bad_rows", m.bad_rows, "count");
    tn("trace.duration_s", fmt(m.duration_s, 3), "s");
    tn("trace.rate_hz", fmt(m.rate_hz, 2), "Hz");
    tn("trace.gaps", m.gaps, "count");
    tn("trace.pa_min", fmt(m.pa_min, 3), "Pa");
    tn("trace.pa_max", fmt(m.pa_max, 3), "Pa");
    tn("trace.pa_mean", fmt(m.pa_mean, 3), "Pa");
    tn("trace.pa_p2p", fmt(m.pa_p2p, 3), "Pa");
    tn("trace.pa_stdev", fmt(m.pa_stdev, 3), "Pa");
    if (m.rise_ms !== null) tn("trace.rise_ms", m.rise_ms, "ms");
    if (m.fall_ms !== null) tn("trace.fall_ms", m.fall_ms, "ms");
    tn("trace.cc_max", m.cc_max, "count");
  });
  return rows;
}
function sessionCsv() {
  const rows = buildSessionRows();
  const lines = [HEADER_V2];
  for (const r of rows) {
    lines.push([
      r.schema, r.session_date, r.run_id, r.host, r.commit, r.pio, r.platform,
      r.stop, r.test_id, r.metric, r.kind, r.value, r.unit, r.verdict, r.evidence,
      r.source, r.bin_sha256, r.fw_version, r.hardware_build_id, r.result_id,
    ].map(csvEscape).join(","));
  }
  return { text: lines.join("\n") + "\n", rows };
}
function parseCsvLine(line) {
  // Minimal RFC 4180 parser (quoted fields may contain commas/quotes).
  const out = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}
function validateCsv(text) {
  const problems = [];
  const lines = text.trim().split("\n");
  if (lines[0] !== HEADER_V2) problems.push("header does not match schema v2");
  const ids = new Set();
  for (let i = 1; i < lines.length; i++) {
    const f = parseCsvLine(lines[i]);
    if (f.length !== 20) { problems.push(`line ${i + 1}: ${f.length} fields, expected 20`); continue; }
    if (f[0] !== "2") problems.push(`line ${i + 1}: schema is ${f[0]}, expected 2`);
    if (!f[16] || f[16] === "nofile") problems.push(`line ${i + 1}: bin_sha256 missing`);
    if (!f[17]) problems.push(`line ${i + 1}: fw_version missing`);
    if (!f[18]) problems.push(`line ${i + 1}: hardware_build_id missing`);
    if (!f[19]) problems.push(`line ${i + 1}: result_id missing`);
    if (ids.has(f[19])) problems.push(`line ${i + 1}: duplicate result_id`);
    ids.add(f[19]);
  }
  return problems;
}
function traceCsv(stop) {
  const rows = stop ? stop.traceRows : state.trace;
  const lines = ["t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc,tube_mm,vent_mm"];
  for (const r of rows) {
    lines.push([r.t_ms, fmt(r.raw_hPa, 3), fmt(r.smoothed_hPa, 3), fmt(r.delta_hPa, 3), r.cc, r.tube_mm, r.vent_mm].join(","));
  }
  return lines.join("\n") + "\n";
}
function sessionJson() {
  return JSON.stringify({
    schema: SCHEMA_VERSION,
    session_id: state.sessionId,
    session: { ...identity(), note: $("s-note").value.trim(), mode: state.mode },
    stops: state.stops.map((s) => ({
      test: s.test, version: TEST_VERSIONS[s.test], verdict: s.verdict,
      measured: s.measured, metrics: s.metrics, trace_file: s.traceFile,
      tube_mm: s.tubeMm, vent_mm: s.ventMm, started_at: s.startedAt,
    })),
  }, null, 2);
}
function doExport(kind) {
  const { text, rows } = sessionCsv();
  const problems = validateCsv(text);
  if (problems.length) {
    log("ERROR: session CSV failed validation: " + problems.slice(0, 5).join("; "));
    return;
  }
  if (kind === "csv") { download(sessionFileName(), text, "text/csv"); log(`Exported ${sessionFileName()} (${rows.length} rows).`); }
  if (kind === "trace") {
    for (const s of state.stops) {
      download(s.traceFile, traceCsv(s), "text/csv");
      log(`Exported ${s.traceFile} (${s.traceRows.length} samples).`);
    }
  }
  if (kind === "json") { download(sessionFileName().replace(/\.csv$/, ".json"), sessionJson(), "application/json"); log("Exported session JSON."); }
  if (kind === "copy") {
    navigator.clipboard.writeText(text).then(
      () => log(`Copied session CSV (${rows.length} rows) to clipboard.`),
      () => log("ERROR: clipboard copy failed (browser permission). Use Download instead."));
  }
  state.exportedOnce = true;
}

// ---------------------------------------------------------------- self-test (?selftest=1)
async function selfTest() {
  const out = [];
  const ok = (name, cond, extra = "") => out.push(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  const box = $("selftest");
  box.hidden = false;
  window.addEventListener("error", (e) => out.push("FAIL window error: " + e.message));
  try {
    state.mode = "mock";
    document.querySelector('input[name="mode"][value="mock"]').checked = true;
    // synthetic bin, no file picker needed
    const fake = new Uint8Array(131072).map((_, i) => (i * 7 + 3) & 0xff);
    fake[0] = 0xe9; fake[12] = 9; fake[13] = 0; fake[0x8000] = 0x50; fake[0x8001] = 0xaa;
    const fv = validateBin(fake, "firmware-abc1234-merged.bin");
    ok("merged content detected at 0x0", fv.ok && fv.offset === 0x0, fv.layout);
    const appFake = new Uint8Array(131072); appFake[0] = 0xe9; appFake[12] = 9;
    const av = validateBin(appFake, "firmware.bin");
    ok("PlatformIO firmware.bin app image at 0x10000", av.ok && av.offset === 0x10000, av.layout);
    ok("non-image rejected", !validateBin(new Uint8Array([1,2,3]), "x.bin").ok);
    const pt = new Uint8Array(96).fill(0xff);
    const putPart = (i, type, subtype, off, size, name) => { const o = i * 32; pt[o] = 0x50; pt[o+1] = 0xaa; pt[o+2] = type; pt[o+3] = subtype; const dv = new DataView(pt.buffer); dv.setUint32(o+4, off, true); dv.setUint32(o+8, size, true); pt.set(new TextEncoder().encode(name), o+12); };
    putPart(0, 0, 0x10, 0x10000, 0x2c0000, "ota_0"); putPart(1, 1, 0x81, 0x310000, 0xf0000, "ffat");
    const parts = parsePartitionTable(pt);
    ok("partition table parse ota_0 bounds", parts.length === 2 && parts[0].offset === 0x10000 && parts[0].size === 0x2c0000 && parts[0].name === "ota_0");
    ok("md5 empty vector", md5Hex(new Uint8Array(0)) === "d41d8cd98f00b204e9800998ecf8427e");
    state.bin = { name: "firmware-abc1234-merged.bin", size: fake.length, data: fake, sha256: await sha256Hex(fake), layout: fv.layout, offset: fv.offset, valid: true };
    $("s-commit").value = "abc1234";
    $("s-host").value = "mock";
    $("s-hw").value = "CFG-001";
    computeSessionId();
    await mockFlash();
    ok("mock flash completes", true);
    state.trace = mockTrace("M-02", 60, 150, 0);
    state.traceBadRows = 0;
    const m02 = computeMetrics(state.trace, 0);
    const v02 = verdictFor("M-02", m02, state.trace);
    state.stops.push({ test: "M-02", verdict: v02, measured: measuredText("M-02", m02), metrics: m02, traceFile: traceFileNameFor("M-02"), traceRows: state.trace.map((r) => ({ ...r })), startedAt: new Date().toISOString(), tubeMm: 150, ventMm: 0 });
    ok("M-02 verdict is pass", v02 === "pass", `p-p ${fmt(m02.pa_p2p / 100)} hPa`);
    ok("M-02 rate ~50 Hz", m02.rate_hz > 45 && m02.rate_hz < 55, `${fmt(m02.rate_hz, 1)} Hz`);
    state.trace = mockTrace("M-03", 10, 150, 0);
    const m03 = computeMetrics(state.trace, 0);
    const v03 = verdictFor("M-03", m03, state.trace);
    state.stops.push({ test: "M-03", verdict: v03, measured: measuredText("M-03", m03), metrics: m03, traceFile: traceFileNameFor("M-03"), traceRows: state.trace.map((r) => ({ ...r })), startedAt: new Date().toISOString(), tubeMm: 150, ventMm: 0 });
    ok("M-03 verdict is pass", v03 === "pass", `peak ${fmt(m03.pa_max / 100)} hPa, CC max ${m03.cc_max}`);
    ok("M-03 rise/fall computed", m03.rise_ms !== null && m03.fall_ms !== null, `rise ${m03.rise_ms} ms, fall ${m03.fall_ms} ms`);
    const { text, rows } = sessionCsv();
    const problems = validateCsv(text);
    ok("session CSV validates (v2, 20 cols, identity complete)", problems.length === 0, problems.slice(0, 3).join("; "));
    ok("session CSV has rows for both stops", rows.length > 20, `${rows.length} rows`);
    const tc02 = traceCsv(state.stops[0]);
    const tc03 = traceCsv(state.stops[1]);
    ok("trace CSVs have header + samples (per stop)", tc02.split("\n").length > 1000 && tc03.split("\n").length > 100, `M-02: ${tc02.split("\n").length - 2} samples, M-03: ${tc03.split("\n").length - 2} samples`);
    ok("each stop points at its own trace file", state.stops[0].traceFile !== state.stops[1].traceFile, `${state.stops[0].traceFile} vs ${state.stops[1].traceFile}`);
    const j = JSON.parse(sessionJson());
    ok("session JSON parses, schema 2", j.schema === 2 && j.stops.length === 2);
    drawChart();
  } catch (e) {
    out.push("FAIL exception: " + (e?.message || e));
  }
  const failed = out.some((l) => l.startsWith("FAIL"));
  box.innerHTML = "<h2>Self-test</h2><pre>" + out.map((l) => l.replace(/&/g, "&amp;").replace(/</g, "&lt;")).join("\n") + "</pre>";
  document.title = failed ? "SELFTEST FAIL" : "SELFTEST PASS";
  log("Self-test: " + (failed ? "FAIL" : "PASS"));
}

// ---------------------------------------------------------------- wiring + init
function init() {
  const today = new Date();
  $("s-date").value = today.toISOString().slice(0, 10);
  $("s-host").value = "mock";
  computeSessionId();
  checkBrowser();
  drawChart();
  refreshExportState();
  log("Loaded. Mode: real device.");

  document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", () => {
    state.mode = r.value;
    const badge = $("modeBadge");
    if (state.mode === "mock") { badge.textContent = "MOCK — no hardware"; badge.className = "pill pill-mock"; $("s-host").value = "mock"; }
    else { badge.textContent = "REAL DEVICE — WebSerial"; badge.className = "pill pill-ok"; $("s-host").value = ""; }
    computeSessionId();
    refreshExportState();
    log("Mode: " + state.mode + ".");
  }));
  $("s-hw").addEventListener("change", () => {
    $("s-hw-custom-wrap").hidden = $("s-hw").value !== "__custom";
    refreshExportState();
  });
  ["s-date", "s-host", "s-commit", "s-hw-custom", "s-note"].forEach((id) =>
    $(id).addEventListener("input", () => { computeSessionId(); refreshExportState(); }));
  $("s-commit").addEventListener("input", () => { if (state.bin) setBin(new File([state.bin.data], state.bin.name)); });
  const persistIds = ["s-host","s-port","s-commit","s-pio","s-platform","s-hw","s-hw-custom","s-note"];
  try { const saved = JSON.parse(localStorage.getItem("toiki-session") || "{}");
    persistIds.forEach((id) => { if (saved[id]) $(id).value = saved[id]; });
    if ($("s-hw").value === "__custom") $("s-hw-custom-wrap").hidden = false;
  } catch (_) {}
  persistIds.forEach((id) => $(id).addEventListener("input", () => {
    const o = {}; persistIds.forEach((i) => o[i] = $(i).value);
    try { localStorage.setItem("toiki-session", JSON.stringify(o)); } catch (_) {}
  }));
  window.addEventListener("beforeunload", () => { cleanupSerial(); });
  if ("serial" in navigator) navigator.serial.getPorts().then(async (ports) => {
    for (const pt of ports) { if (pt.readable) { try { await pt.close(); log("Closed a previously-open granted port on load."); } catch (_) {} } }
  }).catch(() => {});
  $("m-test").addEventListener("change", () => {
    $("m-duration").value = $("m-test").value === "M-02" ? 60 : 10;
  });

  const dz = $("dropzone");
  const pick = () => $("binFile").click();
  $("browseBin").addEventListener("click", pick);
  dz.addEventListener("click", (e) => { if (e.target === dz) pick(); });
  dz.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault(); dz.classList.remove("drag");
    const f = e.dataTransfer.files?.[0];
    if (f) setBin(f);
  });
  $("binFile").addEventListener("change", () => { const f = $("binFile").files?.[0]; if (f) setBin(f); });

  $("connectBtn").addEventListener("click", async () => {
    setFlashState("connecting");
    const ok = await connectAndIdentify();
    setFlashState("idle");
    if (!ok) log("Connect failed — see log above.");
  });
  $("disconnectBtn")?.addEventListener("click", async () => { await cleanupSerial(); showDevice({ chip: "?", mac: "—", features: "—", verify: "disconnected — port released" }); log("Disconnected. Port released; session values kept."); });
  $("flashBtn").addEventListener("click", flashBin);
  $("backupBtn").addEventListener("click", backupFlash);
  $("cancelFlashBtn").addEventListener("click", () => {
    state.flash.cancel = true;
    log("Cancel requested — aborting flash…");
  });
  $("startMeasureBtn").addEventListener("click", startMeasure);
  $("stopMeasureBtn").addEventListener("click", () => {
    if (state.measuring) {
      state.measuring = false;
      if (state.measureCancel) state.measureCancel();
      clearInterval(state.measureTimer);
      finishMeasure($("m-test").value);
    }
  });
  $("dlCsvBtn").addEventListener("click", () => doExport("csv"));
  $("dlTraceBtn").addEventListener("click", () => doExport("trace"));
  $("dlJsonBtn").addEventListener("click", () => doExport("json"));
  $("copyCsvBtn").addEventListener("click", () => doExport("copy"));
  $("copyLogBtn")?.addEventListener("click", async () => { try { await navigator.clipboard.writeText($("log").textContent); log("Log copied to clipboard."); } catch (_) { log("Copy failed — select log text manually."); } });
  $("clearLogBtn").addEventListener("click", () => { $("log").textContent = ""; });

  if (new URLSearchParams(location.search).has("selftest")) selfTest();
}
(function(){const t=document.getElementById("themeSel");if(!t)return;
 const apply=v=>{document.documentElement.dataset.theme=v;try{localStorage.setItem("toiki-theme",v)}catch(_){}};
 try{t.value=localStorage.getItem("toiki-theme")||"auto"}catch(_){t.value="auto"}
 apply(t.value);t.addEventListener("change",()=>apply(t.value));
 document.querySelectorAll(".help").forEach(b=>b.addEventListener("click",e=>{e.stopPropagation();
   document.querySelectorAll(".help-pop").forEach(p=>p.remove());
   const p=document.createElement("div");p.className="help-pop";p.textContent=b.dataset.help;
   b.parentElement.style.position="relative";b.parentElement.appendChild(p);}));
 document.addEventListener("click",()=>document.querySelectorAll(".help-pop").forEach(p=>p.remove()));
})();
init();
