// Custom Controller — webtool
// Static page: flash (.bin via WebSerial/esptool-js) + measure (M-02/M-03) + export (session CSV v3).
// No backend, no account, no CDN. Mock transport is required (WEB-TOOL.md §4) so the
// whole flow works with no hardware. Real paths are written against esptool-js 0.7.1
// (vendored) and the sketch-02 serial CSV format; they are untested on hardware.
//
// Port selection, getPorts() discovery and the navigator.serial connect/disconnect
// event pattern are adapted from GoogleChromeLabs/serial-terminal
// (https://github.com/GoogleChromeLabs/serial-terminal, Copyright 2019 Google LLC,
// Apache License 2.0). This file is a rewrite for one selected Feather device with a
// port state machine and auto-reconnect during a measurement; the upstream project
// is a multi-port terminal demo. No upstream file is copied verbatim.
import { ESPLoader, Transport } from "./vendor/esptool-js/bundle.js";

const $ = (id) => document.getElementById(id);
const SCHEMA_VERSION = 3;
const TEST_VERSIONS = { "M-02": "M-02 v1", "M-03": "M-03 v1" };
// Starter run lengths (seconds), editable in the Duration field. M-02 at-rest
// null uses 15 s (750 samples at 50 Hz) instead of 60 s: long enough to see the
// noise floor and drift, short enough to start a bench run quickly. M-03 keeps
// the ~10 s gentle-breath window the protocol was drafted around.
const DEFAULT_DURATION_S = { "M-02": 15, "M-03": 10 };
// Fixed SEN-01 firmware streams at about 100.0 Hz; the rate gate flags >10% off.
const DEFAULT_EXPECTED_RATE = 100;
// Boot banners the after-flash check accepts (each supported firmware prints one).
const SUPPORTED_BANNERS = [
  { name: "Custom Controller", re: /Custom Controller/i },
  { name: "SEN-01 bring-up", re: /SEN-01\s+bring-up/i },
];
const RAW_LINE_CAP = 6000;
const ESP_USB_VID = 0x303a;
const ESP_USB_PID = 0x1001;
const PORT_STATES = ["disconnected", "identified", "flashing", "measuring", "lost", "reconnecting", "stopped"];
const RECONNECT_BACKOFF_MS = [250, 500, 800, 1200, 1600, 2000];
const TRANSPORTS = ["USB serial", "BLE MIDI", "Wi-Fi LAN RTP", "Mock"];
const ENDPOINT_META = {
  "USB serial": { placeholder: "/dev/cu.usbmodem", help: "Endpoint for USB serial, for example /dev/cu.usbmodem… or USB 303a:1001. If left empty, the Port field is used; if that is also empty, endpoint is recorded as unreported." },
  "BLE MIDI": { placeholder: "BLE name or address", help: "BLE device name or address the firmware sends MIDI from (for example Toiki-01). Empty is recorded as unreported." },
  "Wi-Fi LAN RTP": { placeholder: "host:port", help: "Wi-Fi LAN RTP receiver address as host:port (for example 192.168.1.20:5000). Empty is recorded as unreported." },
  "Mock": { placeholder: "mock", help: "Mock transport always uses endpoint mock and never talks to hardware." },
};
const LEGACY_BUILD_MAP = {
  "CFG-001": ["A1", "A2"],
  "CFG-002": ["A1", "A2"],
  "CFG-003": ["A1", "A2"],
};
// Component list: source is custom-controller/BOM-2026-11-28.md. build-components.json
// is the source of truth at runtime; this copy is the fallback if the fetch fails.
const BUILD_COMPONENTS_FALLBACK = [
  { component_id: "A1", role: "mcu", name: "ESP32-S3 TFT Feather", part: "Adafruit 5483", phase: "", flash_mb: 4 },
  { component_id: "A2", role: "sensor", name: "BMP585", part: "Adafruit 6413", phase: "" },
  { component_id: "A3", role: "encoder", name: "STEMMA QT encoder", part: "Adafruit 5880", phase: "" },
  { component_id: "A4", role: "imu", name: "LSM6DSOW tilt IMU", part: "Adafruit 6573", phase: "" },
  { component_id: "A5", role: "hub", name: "5-port hub", part: "Adafruit 5625", phase: "" },
  { component_id: "A6", role: "power", name: "LiPo battery 1200mAh", part: "Adafruit 258", phase: "" },
];
let buildComponents = [];
async function loadBuildComponents() {
  try {
    const res = await fetch("build-components.json", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    const list = Array.isArray(data.components) ? data.components : [];
    const clean = list.map((c) => ({
      component_id: String(c.component_id ?? "").trim(),
      role: String(c.role ?? "").trim(),
      name: String(c.name ?? "").trim(),
      part: String(c.part ?? "").trim(),
      phase: String(c.phase ?? "").trim(),
      flash_mb: Number(c.flash_mb) || 0,
    })).filter((c) => c.component_id);
    if (!clean.length) throw new Error("no components in file");
    buildComponents = clean;
  } catch (e) {
    buildComponents = BUILD_COMPONENTS_FALLBACK.map((c) => ({ ...c }));
    log("Could not load build-components.json (" + (e?.message || e) + ") — using the built-in copy.");
  }
}

// ---------------------------------------------------------------- state
const session4 = () => crypto.randomUUID().slice(0, 4);
const state = {
  mode: "serial", // "mock" | "serial"
  sessionId: "",
  sessionSuffix: session4(),
  bin: null, // { name, size, data: Uint8Array, sha256, layout, offset }
  device: null, // active device snapshot { chip, mac, features, fwVersion, verify }
  devices: [], // connected rows: { id, kind, chip, mac, features, verify, fwVersion, port, transport, loader, identified, portLabel }
  activeDeviceId: null,
  flash: { status: "idle", cancel: false, op: "" },
  measuring: false,
  measureTimer: null,
  measureTimeout: null,
  measureClock: null,
  measureFinished: false,
  measureRequestedS: 0,
  measureTest: null,
  measureBadExamples: [],
  measureStartWall: 0,
  measureResetLogged: false,
  trace: [], // { t_ms, raw_hPa, smoothed_hPa, delta_hPa, cc, tube_mm, vent_mm }
  traceBadRows: 0,
  rawLines: [], // every serial line captured this page: { t, kind, text }
  rawDropped: 0,
  showRaw: false,
  logText: "",
  lastFlash: null, // { name, sha256, at } from the last completed flash
  metricsShownFor: null,
  stops: [], // completed stops: { test, verdict, measured, metrics, traceFile, startedAt }
  exportedOnce: false,
  // Pass 11: one owner at a time on the serial port and one selected device.
  portOwner: null, // null | connect | flash | backup | measure
  portState: "disconnected", // disconnected | identified | flashing | measuring | lost | reconnecting | stopped
  portIo: 0, // active open/close operations (serialized)
  portIoLabel: "",
  autoReconnect: true,
  link: { state: "idle", attempts: 0, needPick: false }, // idle | connected | reconnected | lost | reconnecting
  measureLinkLostCount: 0,
  measureReconnectCount: 0,
  measureLinkLostMs: 0,
  measureLostAt: 0,
  measureStopRequested: false,
  measureDone: null,
  measureDoneResolve: null,
  measureOnSerialConnect: null,
  measureOnSerialDisconnect: null,
  grantedPortsProvider: null, // test hook only; null uses navigator.serial.getPorts()
};

// ---------------------------------------------------------------- utils
function log(msg) {
  const el = $("log");
  if (!el) return;
  const t = new Date().toLocaleTimeString("en-GB", { hour12: false });
  state.logText += `[${t}] ${msg}\n`;
  if (!state.showRaw) {
    el.textContent = state.logText;
    el.scrollTop = el.scrollHeight;
  }
  const sr = $("srStatus");
  if (sr) sr.textContent = msg;
}
// Raw serial capture: every line from the board (boot, # diagnostics, bad and
// valid rows), capped, shown in the Debugging box by the Raw serial toggle.
function recordRawLine(line, parsed = null) {
  const raw = String(line ?? "").replace(/\r+$/, "");
  if (!raw.trim()) return;
  const p = parsed || classifySerialLine(raw);
  let kind = "row";
  if (p.type === "comment") kind = raw.trim().startsWith("#") ? "diag" : "blank";
  else if (p.type === "header") kind = "header";
  else if (p.type === "bad") kind = /^[A-Za-z]/.test(raw.trim()) || !/\d/.test(raw) ? "boot" : "bad";
  state.rawLines.push({ t: new Date().toLocaleTimeString("en-GB", { hour12: false }), kind, text: raw });
  if (state.rawLines.length > RAW_LINE_CAP) {
    state.rawDropped += state.rawLines.length - RAW_LINE_CAP;
    state.rawLines.splice(0, state.rawLines.length - RAW_LINE_CAP);
  }
  if (state.showRaw && !state.rawPending) {
    state.rawPending = true;
    const flush = () => { state.rawPending = false; if (state.showRaw) renderRawView(); };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(flush); else flush();
  }
}
function rawViewText() {
  const head = `Raw serial lines: ${state.rawLines.length}${state.rawDropped ? ` (+${state.rawDropped} older dropped)` : ""} — boot, # diagnostics, bad and valid rows. Click Raw serial again to return to the page log.`;
  const body = state.rawLines.length
    ? state.rawLines.map((l) => `[${l.t}] [${l.kind}] ${l.text}`).join("\n") + "\n"
    : "(no serial lines captured yet — flash or start a measurement to capture boot, diagnostic and data lines)\n";
  return head + "\n" + body;
}
function renderRawView() {
  const el = $("log");
  if (!el) return;
  el.textContent = rawViewText();
  el.scrollTop = el.scrollHeight;
}
function renderLog() {
  const el = $("log");
  if (!el) return;
  if (state.showRaw) renderRawView();
  else { el.textContent = state.logText; el.scrollTop = el.scrollHeight; }
}
function setRawView(on) {
  state.showRaw = !!on;
  const b = $("rawToggleBtn");
  if (b) { b.setAttribute("aria-pressed", state.showRaw ? "true" : "false"); b.classList.toggle("is-active", state.showRaw); }
  renderLog();
}
function setFlashStatus(text, kind = "info") {
  const el = $("flashStatus");
  if (!el) return;
  el.textContent = text || "";
  el.className = "status" + (kind !== "info" ? " status-" + kind : "");
  el.hidden = !text;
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
function transportValue() {
  const v = $("s-transport")?.value || "USB serial";
  return TRANSPORTS.includes(v) ? v : "USB serial";
}
function endpointValue() {
  const tr = transportValue();
  if (tr === "Mock") return "mock";
  const explicit = $("s-endpoint")?.value.trim() || "";
  if (explicit) return explicit;
  if (tr === "USB serial") return $("s-port").value.trim() || "unreported";
  return "unreported";
}
function syncTransportUi() {
  const tr = transportValue();
  const ep = $("s-endpoint");
  if (!ep) return;
  const meta = ENDPOINT_META[tr] || ENDPOINT_META["USB serial"];
  ep.placeholder = meta.placeholder;
  ep.dataset.help = meta.help;
  const epHelp = $("endpointHelp"); if (epHelp) epHelp.dataset.help = meta.help;
  ep.readOnly = tr === "Mock";
  if (tr === "Mock") ep.value = "mock";
  else if (ep.value === "mock") ep.value = "";
}
function updateSessionTransportText() {
  const t = $("sessionTransport"); if (t) t.textContent = transportValue();
  const e = $("sessionEndpoint"); if (e) e.textContent = endpointValue();
}
function sessionTimeHHmm(d = new Date()) {
  return String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0");
}
function computeSessionId() {
  const d = sessionDate();
  const t = sessionTimeHHmm();
  state.sessionId = `${d}_${t}_${state.sessionSuffix}`;
  $("sessionId").textContent = state.sessionId;
  $("sessionFile").textContent = sessionFileName();
  const jf = $("sessionJsonFile"); if (jf) jf.textContent = sessionJsonName();
  updateSessionTransportText();
}
function sessionFileName() {
  const mock = state.mode === "mock" ? "-mock" : "";
  return `${state.sessionId}${mock}.csv`;
}
function sessionJsonName() { return sessionFileName().replace(/\.csv$/, ".json"); }
function traceFileNameFor(test) {
  const mock = state.mode === "mock" ? "-mock" : "";
  return `${state.sessionId}-${test}-trace${mock}.csv`;
}
function runId() {
  const commit = $("s-commit").value.trim() ? $("s-commit").value.trim().slice(0, 7) : "unreported";
  return `${sessionDate()}_${commit}_${slug($("s-host").value.trim())}_${state.sessionSuffix}`;
}
function componentCheckboxes() {
  return [...document.querySelectorAll('input[name="hw-component"]')];
}
function partMeta(c) {
  const part = String(c.part || "").trim();
  const m = part.match(/^(.*?)\s*([0-9][\w-]*)$/);
  if (m) return { manufacturer: m[1] || "unknown", sku: m[2] };
  return { manufacturer: part || "unknown", sku: c.component_id };
}
function componentTitle(c) {
  const meta = partMeta(c);
  return `${c.name} — manufacturer ${meta.manufacturer}, SKU ${meta.sku} (${c.part || c.component_id})`;
}
function componentModel(c) { const m = String(c.part || "").match(/\d[\w-]*/); return m ? m[0] : (c.part || c.component_id); }
function sortedComponents(list) {
  return [...list].sort((a, b) => componentModel(a).localeCompare(componentModel(b), undefined, { numeric: true }) || a.name.localeCompare(b.name) || a.component_id.localeCompare(b.component_id));
}
function selectedComponents() {
  const checked = new Set(componentCheckboxes().filter((c) => c.checked).map((c) => c.value));
  return sortedComponents(buildComponents.filter((c) => checked.has(c.component_id)));
}
function selectedComponentIds() { return selectedComponents().map((c) => c.component_id); }
function componentsValue() { return selectedComponentIds().join(";"); }
function componentsExportValue() {
  return selectedComponents().map((c) => `${c.name} (${c.part || c.component_id})`).join("; ");
}
function canonicalStackId() {
  const parts = selectedComponents().map(componentModel);
  return parts.length ? "HW-" + parts.join("+") : "";
}
function buildAlias() { return $("s-build-custom")?.value.trim() || ""; }
function hardwareBuildId() { return canonicalStackId(); }
function selectedFlashMb() {
  const sizes = selectedComponents().map((c) => Number(c.flash_mb) || 0).filter((n) => n > 0);
  return sizes.length ? Math.max(...sizes) : 0;
}
function updateBackupLabel() {
  // The button stays a normal-sized "Backup"; the flash size lives in its help text.
  const label = $("backupLabel");
  if (label) label.textContent = "Backup";
}
function fuzzyMatch(query, text) {
  const q = String(query || "").toLowerCase().replace(/\s+/g, "");
  if (!q) return true;
  const t = String(text || "").toLowerCase();
  if (t.includes(q)) return true;
  let i = 0; for (const ch of t) { if (ch === q[i]) i++; if (i === q.length) return true; }
  return false;
}
function setSelectedComponents(ids) {
  const want = new Set(ids || []);
  componentCheckboxes().forEach((cb) => { cb.checked = want.has(cb.value); cb.closest(".component-row")?.classList.toggle("selected", cb.checked); });
}
function removeComponent(id) {
  setSelectedComponents(selectedComponentIds().filter((x) => x !== id));
  renderBuildPicker();
  refreshBuildPreview();
  refreshExportState();
  persistSession();
}
// Field column floor (round 4): the value column keeps at least the wider of the
// longest field label set and an estimated longest value set. The value estimate
// is characters times one measured ch of the field font, with a 7 px fallback.
// Below the floor, each field drops to two lines: label, then value.
const IDENTITY_LABELS = ["Date", "Host", "Port", "Transport", "Endpoint", "Commit", "PlatformIO core", "espressif32 platform"];
const IDENTITY_VALUES = { Date: 10, Host: 10, Port: 16, Transport: 12, Endpoint: 16, Commit: 7, "PlatformIO core": 6, "espressif32 platform": 6 };
// Round 5: Operator note moved out of Record into its own Session notes card;
// Record keeps the Build alias field and the populated lines.
const RECORD_LABELS = ["Build alias"];
const RECORD_VALUES = { "Build alias": 18 };
// Labels that carry an inline (?) help button need room for it in the label set.
const RECORD_LABEL_EXTRAS = {};
const CH_FALLBACK_PX = 7;
const VALUE_FALLBACK_CH = 16;
const FIELD_GAP_PX = 8;
const FIELD_FONTS = { label: "400 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", value: "400 12.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" };
function textWidthPx(text, font) {
  try {
    const c = document.createElement("canvas").getContext("2d");
    if (!c) return null;
    c.font = font;
    const w = c.measureText(String(text)).width;
    return Number.isFinite(w) && w > 0 ? w : null;
  } catch (_) { return null; }
}
function fieldFloor(labels, estimates, extras = {}) {
  const chPx = textWidthPx("0", FIELD_FONTS.value) || CH_FALLBACK_PX;
  let labelPx = 0, valuePx = 0;
  for (const label of labels) {
    const lw = textWidthPx(label, FIELD_FONTS.label);
    labelPx = Math.max(labelPx, (lw ?? label.length * chPx * 0.9) + 8 + (Number(extras[label]) || 0));
    const ch = Number(estimates?.[label]) || VALUE_FALLBACK_CH;
    valuePx = Math.max(valuePx, ch * chPx + 14);
  }
  labelPx = Math.ceil(labelPx); valuePx = Math.ceil(valuePx);
  return { label: labelPx, value: valuePx, floor: Math.max(labelPx, valuePx), gap: FIELD_GAP_PX };
}
function fieldsStacked(widthPx, floor) {
  return widthPx > 0 && widthPx < floor.label + floor.gap + floor.floor;
}
const FIELD_FLOORS = {
  identity: fieldFloor(IDENTITY_LABELS, IDENTITY_VALUES),
  record: fieldFloor(RECORD_LABELS, RECORD_VALUES, RECORD_LABEL_EXTRAS),
};
function layoutFields(el, floor) {
  if (!el || !floor) return;
  el.style.setProperty("--field-floor", floor.floor + "px");
  const w = el.getBoundingClientRect().width || el.clientWidth;
  el.classList.toggle("is-stacked", fieldsStacked(w, floor));
}
function updateFieldLayouts() {
  layoutFields($("identityFields"), FIELD_FLOORS.identity);
  layoutFields($("recordFields"), FIELD_FLOORS.record);
}
function renderBuildPicker() {
  const box = $("buildComponents");
  if (!box) return;
  const prev = new Set(componentCheckboxes().filter((c) => c.checked).map((c) => c.value));
  box.textContent = "";
  for (const c of sortedComponents(buildComponents)) {
    const tr = document.createElement("tr");
    tr.className = "component-row";
    tr.dataset.search = `${c.component_id} ${c.name} ${c.part} ${c.role} ${c.phase}`.toLowerCase();
    const tdCheck = document.createElement("td");
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.name = "hw-component"; cb.value = c.component_id; cb.checked = prev.has(c.component_id);
    cb.setAttribute("aria-label", "Select " + c.name);
    tdCheck.appendChild(cb);
    const tdName = document.createElement("td"); tdName.className = "component-name";
    tdName.textContent = c.name;
    if (c.phase) { const ph = document.createElement("span"); ph.className = "component-phase"; ph.textContent = " (" + c.phase + ")"; tdName.appendChild(ph); }
    const tdModel = document.createElement("td"); tdModel.className = "component-model";
    tdModel.textContent = c.part || c.component_id;
    const tdRole = document.createElement("td"); tdRole.className = "component-role"; tdRole.textContent = c.role;
    const sync = () => { tr.classList.toggle("selected", cb.checked); tr.setAttribute("aria-selected", cb.checked ? "true" : "false"); };
    cb.addEventListener("change", () => { sync(); refreshBuildPreview(); refreshExportState(); persistSession(); });
    tr.addEventListener("click", (e) => { if (e.target !== cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event("change")); } });
    sync();
    tr.append(tdCheck, tdName, tdModel, tdRole);
    box.appendChild(tr);
  }
  filterComponents();
}
function filterComponents() {
  const q = $("componentFilter")?.value || "";
  document.querySelectorAll(".component-row").forEach((tr) => { tr.hidden = !fuzzyMatch(q, tr.dataset.search); });
}
function refreshBuildPreview() {
  const build = hardwareBuildId();
  const alias = buildAlias();
  const sel = selectedComponents();
  const idEl = $("buildIdText"); if (idEl) idEl.textContent = build || "—";
  const aliasEl = $("buildAliasText"); if (aliasEl) aliasEl.textContent = alias || "—";
  const selEl = $("selectedComponents");
  const noneEl = $("selectedNone"); if (noneEl) noneEl.hidden = sel.length > 0;
  if (selEl) {
    selEl.textContent = "";
    for (const c of sel) {
      const chip = document.createElement("span");
      chip.className = "build-chip";
      chip.dataset.componentId = c.component_id;
      chip.title = componentTitle(c);
      const name = document.createElement("span"); name.className = "build-chip-name"; name.textContent = c.name;
      const part = document.createElement("span"); part.className = "build-chip-part"; part.textContent = c.part || c.component_id;
      const x = document.createElement("button");
      x.type = "button"; x.className = "chip-x"; x.textContent = "×";
      x.setAttribute("aria-label", "Remove " + c.name); x.title = "Remove " + c.name;
      x.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); removeComponent(c.component_id); });
      chip.append(name, part, x);
      selEl.appendChild(chip);
    }
  }
  const clear = $("clearComponentsBtn"); if (clear) clear.hidden = !sel.length;
  const preview = $("exportBuildPreview");
  if (!preview) return;
  preview.textContent = "";
  const line = document.createElement("div");
  line.textContent = "Canonical stack id: " + (build || "—") + (alias ? " · alias: " + alias : "");
  const line2 = document.createElement("div");
  line2.textContent = "Components: " + (sel.length ? componentsExportValue() : "none selected");
  preview.append(line, line2);
  updateBackupLabel();
  updateActionHelpers();
}
function restoreSession(saved) {
  if (!saved || typeof saved !== "object") return;
  const set = (id, v) => { const el = $(id); if (el && typeof v === "string") el.value = v; };
  // A saved mock host/port must never leak into the default Real mode.
  if (saved["s-host"] && saved["s-host"] !== "mock") set("s-host", saved["s-host"]);
  if (saved["s-port"] && saved["s-port"] !== "mock") set("s-port", saved["s-port"]);
  set("s-commit", saved["s-commit"]);
  set("s-pio", saved["s-pio"]);
  set("s-platform", saved["s-platform"]);
  set("s-note", saved["s-note"]);
  // A saved mock transport/endpoint must never leak into the default Real mode.
  if (saved["s-transport"] && saved["s-transport"] !== "Mock" && TRANSPORTS.includes(saved["s-transport"])) set("s-transport", saved["s-transport"]);
  if (saved["s-endpoint"] && saved["s-endpoint"] !== "mock") set("s-endpoint", saved["s-endpoint"]);
  let custom = typeof saved["s-build-custom"] === "string" ? saved["s-build-custom"] : "";
  let ids = Array.isArray(saved.buildComponents) ? saved.buildComponents : null;
  const legacy = typeof saved["s-hw"] === "string" ? saved["s-hw"] : "";
  if (legacy === "__custom") {
    if (!custom) custom = typeof saved["s-hw-custom"] === "string" ? saved["s-hw-custom"] : "";
  } else if (LEGACY_BUILD_MAP[legacy]) {
    if (!ids) ids = LEGACY_BUILD_MAP[legacy];
    if (!custom) custom = legacy;
  }
  setSelectedComponents(ids || []);
  set("s-build-custom", custom);
  syncTransportUi();
  refreshBuildPreview();
}
function persistSession() {
  const o = {};
  ["s-host", "s-port", "s-commit", "s-pio", "s-platform", "s-note", "s-build-custom", "s-transport", "s-endpoint"].forEach((i) => {
    const el = $(i); if (el) o[i] = el.value;
  });
  o.buildComponents = selectedComponentIds();
  try { localStorage.setItem("toiki-session", JSON.stringify(o)); } catch (_) {}
}
function setActionDisabled(el, disabled) {
  if (!el) return;
  el.setAttribute("aria-disabled", disabled ? "true" : "false");
  el.classList.toggle("is-disabled", !!disabled);
}
function actionDisabled(el) {
  return !!el && el.getAttribute("aria-disabled") === "true";
}
function refreshExportState() {
  // Export needs only a completed measurement. A missing .bin, build id or
  // other metadata is marked unreported in the files; it never hides the data.
  const missing = [];
  if (state.stops.length === 0) missing.push("a completed measurement");
  const ok = missing.length === 0;
  const reason = "Export is disabled until a measurement has completed (press Start measurement, then Stop or wait for the duration).";
  const helps = {
    dlCsvBtn: ok ? "Download the session CSV: schema v3, 24 columns, one row per metric with session identity on every row (transport + endpoint), an explicit unreported flag, verdict reasons, data-quality notes, and picked components as names + Adafruit model." : reason,
    dlTraceBtn: ok ? "Download the raw sample trace CSV for each completed measurement stop (all rows, including both segments after a board reset)." : reason,
    dlJsonBtn: ok ? "Download the structured session JSON: identity, transport + endpoint, unreported flag, json_file name, stops, metrics, data-quality notes, verdict reasons and trace file names." : reason,
    copyCsvBtn: ok ? "Copy the session CSV text to the clipboard." : reason,
  };
  for (const [id, help] of Object.entries(helps)) {
    const el = $(id);
    if (!el) continue;
    setActionDisabled(el, !ok);
    el.dataset.help = help;
  }
  const hint = $("exportHint");
  const un = identity().unreported_fields;
  if (hint) hint.textContent = ok
    ? "Ready: every export file carries the session identity." + (un.length ? ` Unreported fields marked: ${un.join(", ")}.` : "")
    : reason;
  setActionDisabled($("exportMenuBtn"), !ok);
  const eh = $("exportHelpBtn");
  if (eh) {
    if (!eh.dataset.helpBase) eh.dataset.helpBase = eh.dataset.help || "";
    eh.dataset.help = ok ? eh.dataset.helpBase : reason + " " + eh.dataset.helpBase;
  }
  updateUnreportedNote();
  refreshBuildPreview();
}
const UNREPORTED_HELP_TAIL = "Empty or unknown fields (including bin_sha256, hardware_build_id and components after a reload or with no .bin loaded) are written as unreported and listed in the CSV unreported column and the JSON unreported_fields list. Export stays allowed and the flag travels with the session. Firmware version stays unreported until the firmware answers hello (FW-08).";
function updateUnreportedNote() {
  const el = $("unreportedNote");
  if (!el) return;
  const un = identity().unreported_fields;
  el.hidden = un.length === 0;
  el.dataset.help = un.length ? `Unreported: ${un.join(", ")}. ${UNREPORTED_HELP_TAIL}` : "";
}

// ---------------------------------------------------------------- browser support
function checkBrowser() {
  const notice = $("browserNotice");
  const problems = [];
  if (!("serial" in navigator)) {
    problems.push("This browser cannot talk to the device: WebSerial works in Chrome, Edge, Firefox 151 desktop, and Chrome Android 148. Safari does not support it. Mock mode still works — pick a supported browser to flash real hardware.");
    log("No WebSerial in this browser (Safari or an old build). Mock mode only.");
  }
  if (!window.isSecureContext) {
    problems.push("Not a secure context: WebSerial needs https:// or http://localhost. Serve this folder with node serve.mjs (or python -m http.server) instead of opening the file directly.");
    log("Not a secure context — WebSerial unavailable.");
  }
  if (problems.length) {
    notice.hidden = false;
    notice.textContent = problems.join(" ");
  }
}

function updateConnectControl() {
  const btn = $("connectBtn");
  if (!btn) return;
  const label = btn.querySelector(".btn-label");
  const connecting = state.flash.status === "connecting";
  const text = connecting ? "Selecting…" : "Select";
  if (label) label.textContent = text; else btn.textContent = text;
  btn.dataset.help = state.mode === "mock"
    ? "Adds a simulated Feather ESP32-S3 so the full flash, measure and export flow can run without hardware. Files are marked -mock."
    : "Hold BOOT, tap RESET, release BOOT to put the Feather in download mode, then click Select and pick its USB serial port. Use × on a connected device row to release its port.";
}
function applyMode(mode, { logIt = true } = {}) {
  if (state.measuring && (mode === "mock" ? "mock" : "serial") !== state.mode) {
    log("Busy: stop the measurement before switching between Real and Mock.");
    return;
  }
  state.mode = mode === "mock" ? "mock" : "serial";
  const mb = $("mockBtn");
  if (mb) { mb.setAttribute("aria-pressed", state.mode === "mock" ? "true" : "false"); mb.classList.toggle("is-active", state.mode === "mock"); }
  const mn = $("mockNote"); if (mn) mn.hidden = state.mode !== "mock";
  if (state.mode === "mock") {
    $("s-host").value = "mock";
    if (!$("s-port").value.trim()) $("s-port").value = "mock";
  } else {
    if ($("s-host").value === "mock") $("s-host").value = "";
    if ($("s-port").value === "mock") $("s-port").value = "";
  }
  const trSel = $("s-transport");
  if (trSel) {
    if (state.mode === "mock") trSel.value = "Mock";
    else if (trSel.value === "Mock") trSel.value = "USB serial";
  }
  syncTransportUi();
  updateConnectControl();
  const infoMock = $("infoMockNote"); if (infoMock) infoMock.hidden = state.mode !== "mock";

  const preferred = state.mode === "mock"
    ? state.devices.find((d) => d.kind === "mock")
    : ((activeDevice()?.kind === "real" ? activeDevice() : state.devices.find((d) => d.kind === "real")));
  if (preferred && preferred.id !== state.activeDeviceId) setActiveDevice(preferred.id);
  else { renderDevices(); refreshFlashControls(); }
  computeSessionId();
  persistSession();
  refreshExportState();
  setFlashStatus("");
  if (logIt) log("Mode: " + state.mode + ".");
}

// ---------------------------------------------------------------- bin handling
// Content-based layout detection. Filename alone is unsafe: PlatformIO's
// app image is literally named firmware.bin and must flash at 0x10000,
// while a merged image (bootloader+partitions+app) flashes at 0x0.
// Merged: partition-table magic 0xAA50 (bytes 50 AA) at offset 0x8000.
// App: ESP image magic 0xE9 at 0, no partition table at 0x8000.
// Unknown/ambiguous defaults to the safe app offset 0x10000 and requires
// explicit user confirmation before flashing — never silent 0x0.
const FLASH_SIZE_BYTES = 4 * 1024 * 1024; // fallback only; the selected board's flash_mb wins
function validateBin(data, name) {
  const errors = [], warnings = [];
  const n = (name || "").toLowerCase();
  const flashMb = selectedFlashMb();
  const limit = flashMb ? flashMb * 1024 * 1024 : FLASH_SIZE_BYTES;
  if (!data || data.length === 0) errors.push("file is empty");
  if (data && data.length > limit) errors.push(`file is ${data.length} bytes, larger than the ${flashMb ? flashMb + " MB" : "4 MB (default)"} flash`);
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
  const binPill = $("binPill");
  if (binPill) { binPill.textContent = v.ok ? "image loaded" : "rejected"; binPill.className = "pill " + (v.ok ? "pill-ok" : "pill-warn"); }
  const warn = $("binWarn");
  const commit = $("s-commit").value.trim();
  const msgs = [...v.errors.map((e) => "REJECTED: " + e), ...v.warnings];
  if (commit && !file.name.includes(commit.slice(0, 7))) msgs.push(`session commit is ${commit.slice(0, 7)} but the filename does not contain it — check this is the right .bin`);
  if (msgs.length) { warn.hidden = false; warn.textContent = msgs.join(" · "); } else warn.hidden = true;
  log(v.ok ? `Bin loaded: ${file.name}, ${file.size} bytes, ${v.layout}, offset 0x${v.offset.toString(16)}, sha256 ${hash.slice(0, 16)}…` : `Bin REJECTED: ${file.name} — ${v.errors.join("; ")}`);
  refreshFlashControls();
  refreshExportState();
}

// ---------------------------------------------------------------- flash
function refreshFlashControls() {
  const status = state.flash.status || "idle";
  const busy = status !== "idle" || state.measuring || (!!state.portOwner && state.portOwner !== "flash" && state.portOwner !== "backup");
  const dev = activeDevice();
  const ready = state.mode === "mock" || !!(dev && dev.kind === "real" && dev.identified && dev.loader);
  setActionDisabled($("flashBtn"), busy || !state.bin || state.bin.valid === false || !ready);
  setActionDisabled($("backupBtn"), busy || !ready);
  const cancelBtn = $("cancelFlashBtn"); cancelBtn.disabled = status !== "flashing" || state.flash.op !== "flash"; cancelBtn.hidden = cancelBtn.disabled;
  $("connectBtn").disabled = status === "flashing" || status === "connecting" || state.measuring;
  const mb = $("mockBtn"); if (mb) mb.disabled = status === "flashing" || state.measuring;
  document.querySelectorAll(".x-btn, input[name='activeDevice']").forEach((el) => { el.disabled = status === "flashing" || state.measuring; });
  updateTargetLine();
  updateActionHelpers();
  renderLinkStatus();
}
function updateTargetLine() {
  const el = $("flashTarget");
  if (!el) return;
  const dev = activeDevice();
  if (dev && dev.identified) {
    const port = dev.kind === "mock" ? "mock" : (dev.portLabel || "USB serial");
    el.innerHTML = "Target: <strong></strong>";
    el.querySelector("strong").textContent = `${dev.chip}${dev.mac && dev.mac !== "—" ? " · MAC " + dev.mac : ""} · ${port}`;
    el.classList.remove("is-empty");
  } else {
    el.textContent = dev ? "Target: device not identified yet — press Select to identify it." : "Target: none — connect a device first.";
    el.classList.add("is-empty");
  }
}
function updateActionHelpers() {
  const status = state.flash.status || "idle";
  const dev = activeDevice();
  const ready = state.mode === "mock" || !!(dev && dev.kind === "real" && dev.identified && dev.loader);
  const busyText = "Busy — wait for the current operation to finish or cancel it.";
  const connectNeed = state.mode === "mock" ? "Press Select to add the mock device first." : "Put the Feather in download mode, then press Select and pick its USB serial port.";
  updateConnectControl();
  const backup = $("backupBtn");
  const flashMb = selectedFlashMb();
  const board = selectedComponents().find((c) => Number(c.flash_mb) > 0);
  const imageLabel = flashMb ? `full ${flashMb} MB flash` : "current full flash image";
  if (backup) backup.dataset.help = status !== "idle"
    ? busyText
    : !ready ? `${connectNeed} Backup holds the port for the read and saves the ${imageLabel} plus metadata JSON.`
    : flashMb ? `Reads the full ${flashMb} MB flash (${board ? board.name : "selected board"}) and downloads a .bin backup plus a metadata JSON. Read-only — nothing is written to the device.`
    : "Reads the current full flash image (flash size is unknown until a board part is selected) and downloads a .bin backup plus a metadata JSON. Read-only — nothing is written to the device.";
  const flash = $("flashBtn");
  if (flash) {
    const offset = Number($("binOffset")?.value || 0).toString(16);
    let text;
    if (status !== "idle") text = busyText;
    else if (!state.bin || state.bin.valid === false) {
      text = state.bin && state.bin.valid === false
        ? "The loaded .bin was rejected — drop a valid ESP32-S3 .bin in the Firmware image box first."
        : "Load a valid .bin in the Firmware image box first.";
      if (!ready) text += " " + connectNeed;
    } else if (!ready) text = connectNeed;
    else text = `Writes ${state.bin.name} at 0x${offset}. Nothing is written until you press Flash; the device is checked for a boot banner afterwards.`;
    flash.dataset.help = text;
  }
}
function setFlashState(status) {
  state.flash.status = status;
  if (status === "idle") $("flashProgress").hidden = true;
  refreshFlashControls();
}
function flashProgress(written, total) {
  const pct = total ? Math.round((written / total) * 100) : 0;
  const box = $("flashProgress");
  box.hidden = false;
  box.setAttribute("aria-valuenow", String(pct));
  $("flashBar").style.width = pct + "%";
  $("flashPct").textContent = `${pct}% (${written.toLocaleString()} / ${total.toLocaleString()} bytes)`;
}
function activeDevice() {
  return state.devices.find((d) => d.id === state.activeDeviceId) || null;
}
function deviceSnapshot(d) {
  return d ? { chip: d.chip, mac: d.mac, features: d.features, fwVersion: d.fwVersion || "unreported", verify: d.verify || "No flash yet" } : null;
}
function renderDevices() {
  const tbody = $("devRows");
  if (!tbody) return;
  tbody.textContent = "";
  const count = $("devCount");
  if (count) count.textContent = String(state.devices.length);
  const wrap = tbody.closest(".table-wrap");
  if (wrap) wrap.hidden = state.devices.length === 0;
  const empty = $("devEmpty");
  if (empty) {
    empty.hidden = state.devices.length > 0;
    empty.textContent = state.mode === "mock" ? "No mock device connected." : "No device connected.";
  }
  for (const d of state.devices) {
    const tr = document.createElement("tr");
    tr.classList.toggle("active", d.id === state.activeDeviceId);
    const tdUse = document.createElement("td");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "activeDevice";
    radio.checked = d.id === state.activeDeviceId;
    radio.setAttribute("aria-label", "Use " + d.chip + " for flash, backup and measurement");
    radio.addEventListener("change", () => { if (radio.checked) setActiveDevice(d.id); });
    tdUse.appendChild(radio);
    const tdDev = document.createElement("td");
    const nameLine = document.createElement("div");
    nameLine.className = "dev-name";
    const nm = document.createElement("strong"); nm.textContent = d.chip || "—"; nameLine.appendChild(nm);
    if (d.kind === "mock") { const p = document.createElement("span"); p.className = "pill pill-mock"; p.textContent = "MOCK"; nameLine.appendChild(p); }
    const feat = document.createElement("div"); feat.className = "dev-sub"; feat.textContent = d.features || "—";
    tdDev.appendChild(nameLine); tdDev.appendChild(feat);
    const mk = (txt, cls, label) => { const td = document.createElement("td"); if (cls) td.className = cls; td.dataset.label = label || ""; td.textContent = txt ?? "—"; return td; };
    tdUse.dataset.label = "Use";
    tdDev.dataset.label = "Device";
    const tdAct = document.createElement("td");
    tdAct.dataset.label = "Disconnect";
    const x = document.createElement("button");
    x.type = "button"; x.className = "x-btn"; x.textContent = "×";
    x.title = "Disconnect / release port";
    x.setAttribute("aria-label", "Disconnect " + d.chip);
    x.addEventListener("click", (e) => { e.stopPropagation(); disconnectDevice(d.id); });
    tdAct.appendChild(x);
    tr.append(tdUse, tdDev, mk(d.portLabel || "—", "", "Port"), mk(d.mac || "—", "mono", "Chip MAC"), mk(d.verify || "No flash yet", "", "Flash check"), tdAct);
    tbody.appendChild(tr);
  }
  document.querySelectorAll(".x-btn, input[name='activeDevice']").forEach((el) => { el.disabled = state.flash.status === "flashing" || state.measuring; });
}
function syncActiveDevice() {
  const d = activeDevice();
  state.device = deviceSnapshot(d);
  renderDevices();
  refreshFlashControls();
  const md = $("measureDevice"); if (md) md.textContent = sharedDeviceText();
}
function setActiveDevice(id) {
  state.activeDeviceId = state.devices.some((d) => d.id === id) ? id : null;
  syncActiveDevice();
  persistDevice();
}
function updateDevice(id, patch) {
  const d = state.devices.find((x) => x.id === id);
  if (!d) return;
  Object.assign(d, patch);
  if (d.id === state.activeDeviceId) { state.device = deviceSnapshot(d); if (d.kind === "real") persistDevice(); }
  renderDevices();
  refreshFlashControls();
}
function isPortOpen(port) {
  try { return !!(port && (port.readable || port.writable)); } catch (_) { return false; }
}
function portUsbInfo(port) {
  try { return port?.getInfo?.() || {}; } catch (_) { return {}; }
}
function hex4(n) { return Number(n || 0).toString(16).padStart(4, "0"); }
function portLabelFor(port) {
  const info = portUsbInfo(port);
  return info.usbVendorId ? `USB ${hex4(info.usbVendorId)}:${hex4(info.usbProductId)}` : "USB serial";
}
// Only Espressif USB-JTAG (VID 0x303a, PID 0x1001) drives EN/GPIO0 from RTS/DTR.
// Leaving RTS/DTR asserted while Windows closes the port can reset the board
// into the ROM bootloader.
function isEspressifJtagPort(port) {
  const info = portUsbInfo(port);
  return info.usbVendorId === ESP_USB_VID && info.usbProductId === ESP_USB_PID;
}
// ---------------------------------------------------------------- port state machine, lock, device identity
async function grantedPorts() {
  if (typeof state.grantedPortsProvider === "function") return await state.grantedPortsProvider();
  if (!("serial" in navigator) || typeof navigator.serial.getPorts !== "function") return [];
  try { return await navigator.serial.getPorts(); } catch (_) { return []; }
}
function portMatchesDevice(port, dev) {
  if (!port || !dev) return false;
  if (dev.port && port === dev.port) return true;
  const info = portUsbInfo(port);
  if (dev.usb && dev.usb.vendorId) return info.usbVendorId === dev.usb.vendorId && info.usbProductId === dev.usb.productId;
  return isFeatherPort(port);
}
function isFeatherPort(port) {
  const info = portUsbInfo(port);
  return info.usbVendorId === ESP_USB_VID && info.usbProductId === ESP_USB_PID;
}
// Re-open a port the browser already granted to this origin. Never prompts:
// the first pick stays manual.
async function findGrantedPortForDevice(dev) {
  const ports = await grantedPorts();
  if (dev?.port && ports.includes(dev.port)) return dev.port;
  const matches = ports.filter((p) => portMatchesDevice(p, dev));
  if (matches.length) return matches[0];
  return null;
}
function updateDeviceIdentityFromPort(dev, port) {
  const info = portUsbInfo(port);
  if (info.usbVendorId) {
    dev.usb = { vendorId: info.usbVendorId, productId: info.usbProductId ?? 0 };
    dev.portLabel = `USB ${hex4(info.usbVendorId)}:${hex4(info.usbProductId || 0)}`;
  }
}
// Persist the selected real device identity so a reload or Flash/Measure switch
// keeps the same row, chip/MAC and port label. The port itself is re-acquired
// from the browser's granted ports (getPorts) without a new pick.
function persistDevice() {
  const d = activeDevice();
  try {
    if (!d || d.kind !== "real") return;
    const info = portUsbInfo(d.port);
    const usb = info.usbVendorId ? { vendorId: info.usbVendorId, productId: info.usbProductId ?? 0 } : (d.usb || null);
    localStorage.setItem("toiki-device", JSON.stringify({
      chip: d.chip || "ESP32-S3", mac: d.mac || "—", features: d.features || "—",
      fwVersion: d.fwVersion || "unreported", verify: d.verify || "No flash yet",
      portLabel: d.portLabel || "USB serial", usb,
    }));
  } catch (_) {}
}
function restoreDevice() {
  if (state.mode === "mock" || state.devices.some((d) => d.kind === "real")) return;
  let o = null;
  try { o = JSON.parse(localStorage.getItem("toiki-device") || "null"); } catch (_) {}
  if (!o || typeof o !== "object" || !o.chip) return;
  const dev = {
    id: "saved-" + (o.mac && o.mac !== "—" ? o.mac : "device"), kind: "real",
    chip: o.chip, mac: o.mac || "—", features: o.features || "—",
    fwVersion: o.fwVersion || "unreported", verify: o.verify || "No flash yet",
    portLabel: o.portLabel || "USB serial", usb: o.usb || null,
    port: null, transport: null, loader: null, identified: false, needsIdentify: true,
  };
  state.devices.push(dev);
  state.activeDeviceId = dev.id;
  syncActiveDevice();
  log(`Restored the selected device from the last session: ${dev.chip}${dev.mac && dev.mac !== "—" ? " · MAC " + dev.mac : ""} · ${dev.portLabel}. Start measurement reuses its granted port; press Select to re-identify for flash/backup.`);
}
// Serialized port I/O: every open/close runs one at a time through this queue,
// so two operations can never open, close, read or write the same port at once.
let serialQueue = Promise.resolve();
function serialLocked(label, fn) {
  const run = serialQueue.then(async () => {
    state.portIo++;
    state.portIoLabel = label;
    renderLinkStatus();
    try { return await fn(); }
    finally {
      state.portIo = Math.max(0, state.portIo - 1);
      if (!state.portIo) state.portIoLabel = "";
      renderLinkStatus();
    }
  });
  serialQueue = run.catch(() => {});
  return run;
}
const PORT_OWNER_LABEL = { connect: "connecting/identifying", flash: "flashing", backup: "backup", measure: "measuring" };
// One owner at a time. Start, Stop, Flash, Backup, connect and reconnect all go
// through this claim so they cannot race.
function claimPort(owner) {
  if (state.measuring && owner !== "measure") {
    log(`Busy: a measurement is running and holds the serial port. Press Stop first, then try ${PORT_OWNER_LABEL[owner] || owner} again.`);
    return false;
  }
  if (state.portOwner && state.portOwner !== owner) {
    log(`Busy: ${PORT_OWNER_LABEL[state.portOwner] || state.portOwner} holds the serial port. Wait for it to finish${state.portOwner === "measure" ? " or press Stop" : ""}.`);
    return false;
  }
  if (state.flash.status !== "idle" && owner !== "flash" && owner !== "backup" && !(owner === "connect" && state.flash.status === "connecting")) {
    log(`Busy: the device is ${state.flash.status}. Wait for it to finish.`);
    return false;
  }
  state.portOwner = owner;
  renderLinkStatus();
  refreshFlashControls();
  return true;
}
function releasePortOwner(owner) {
  if (state.portOwner !== owner) return;
  state.portOwner = null;
  renderLinkStatus();
  refreshFlashControls();
}
function setPortState(s) {
  if (!PORT_STATES.includes(s)) return;
  state.portState = s;
  renderLinkStatus();
}
function renderLinkStatus() {
  const el = $("linkStatus");
  if (!el) return;
  const d = activeDevice();
  const mock = state.mode === "mock";
  let text = "link: no device selected — press Select in the Device card";
  let cls = "";
  const ls = state.link?.state || "idle";
  if (state.portOwner === "backup" || state.flash.op === "backup") { text = "link: busy — backing up"; cls = "warn"; }
  else if (state.portOwner === "flash" || state.flash.status === "flashing" || state.flash.op === "flash") { text = "link: busy — flashing"; cls = "warn"; }
  else if (state.portOwner === "connect" || state.flash.status === "connecting") { text = "link: busy — selecting and identifying"; cls = "warn"; }
  else if (state.measuring) {
    if (ls === "reconnecting") {
      text = `link lost — reconnecting...${state.link.attempts ? ` (attempt ${state.link.attempts})` : ""}${state.link.needPick ? " — needs a user pick in Device after Stop" : ""}`;
      cls = "warn";
    } else if (ls === "lost") {
      text = "link lost — auto-reconnect is off; finishing with the rows collected";
      cls = "warn";
    } else if (ls === "reconnected") {
      text = "link: reconnected — reading into the same run";
      cls = "ok";
    } else if (mock) { text = "link: mock device — reading"; }
    else { text = "link: connected — reading"; cls = "ok"; }
  }
  else if (state.portState === "stopped") { text = "link: stopped — port released; device kept for the next Start"; }
  else if (state.portState === "flashing") { text = "link: busy — flashing"; cls = "warn"; }
  else if (d) { text = mock ? "link: mock device" : `link: selected — ${d.chip}${d.port ? " · " + (d.portLabel || "USB serial") : " · port not open (Start reuses the granted port)"}`; }
  else if (state.portIo > 0) { text = `link: busy — ${state.portIoLabel || "port operation"}`; cls = "warn"; }
  el.textContent = text;
  el.dataset.state = ls;
  el.className = "link-status" + (cls ? " is-" + cls : "");
}
// navigator.serial connect/disconnect like serial-terminal: the event target is
// the SerialPort. Connect wakes a waiting reconnect; disconnect cancels the read
// so the run enters the reconnect path instead of ending on the first loss.
function initSerialEvents() {
  if (!("serial" in navigator) || typeof navigator.serial.addEventListener !== "function") return;
  navigator.serial.addEventListener("connect", (ev) => {
    const p = ev?.target || ev?.port || null;
    if (p) log(`Browser serial connect event: ${portLabelFor(p)}.`);
    if (p && state.measureOnSerialConnect) state.measureOnSerialConnect(p);
  });
  navigator.serial.addEventListener("disconnect", (ev) => {
    const p = ev?.target || ev?.port || null;
    if (p) log(`Browser serial disconnect event: ${portLabelFor(p)}.`);
    if (state.measureOnSerialDisconnect) state.measureOnSerialDisconnect(p);
  });
}
function persistSettings() {
  try { localStorage.setItem("toiki-settings", JSON.stringify({ autoReconnect: !!state.autoReconnect })); } catch (_) {}
}
function restoreSettings() {
  try {
    const o = JSON.parse(localStorage.getItem("toiki-settings") || "null");
    if (o && typeof o.autoReconnect === "boolean") state.autoReconnect = o.autoReconnect;
  } catch (_) {}
  const cb = $("autoReconnect");
  if (cb) cb.checked = state.autoReconnect;
  renderLinkStatus();
}
// Clear RTS (reset) then DTR (GPIO0) on Espressif USB-JTAG only. A guard so a
// platform without setSignals logs a warning and the close/open still goes on.
async function clearResetSignals(port, stage) {
  if (!isEspressifJtagPort(port) || typeof port.setSignals !== "function") return false;
  try {
    await port.setSignals({ requestToSend: false, dataTerminalReady: false });
    return true;
  } catch (e) {
    log(`Warning: could not clear RTS/DTR ${stage} (Espressif USB-JTAG) — continuing: ${e?.message || e}`);
    return false;
  }
}
// Close a WebSerial port and wait until it really reports closed. esptool's
// Transport.disconnect cancels its reader, waits for the lock, then closes; if
// that fails or a stale lock remains, retry close a few times. On Espressif
// USB-JTAG the reset lines are released before every close attempt.
async function closePortUnlocked(port, transport) {
  const race = (pr) => Promise.race([Promise.resolve(pr).catch(() => {}), sleep(1500)]);
  if (transport) {
    if (port && isPortOpen(port)) await clearResetSignals(port, "before closing the port");
    try { await race(transport.disconnect()); } catch (_) {}
  }
  if (!port) return true;
  for (let i = 0; i < 3; i++) {
    if (!isPortOpen(port)) return true;
    await clearResetSignals(port, "before closing the port");
    try { await race(port.close()); } catch (_) {}
    await sleep(80);
  }
  return !isPortOpen(port);
}
function closePort(port, transport) {
  return serialLocked("close", () => closePortUnlocked(port, transport));
}
// Open one port for the serial monitor / banner read. A stale open port (a
// Stop that has not finished closing, an esptool release, a second tab) is
// closed first and open is retried, so Start does not fail with "port is
// already open" and does not lose the device row. On Espressif USB-JTAG the
// reset lines are cleared right after open so the reopen does not assert reset.
async function openSerialPortUnlocked(port) {
  if (!port) throw new Error("no serial port");
  for (let attempt = 0; attempt < 3; attempt++) {
    if (isPortOpen(port)) await closePortUnlocked(port, null);
    try {
      await port.open({ baudRate: 115200 });
      await clearResetSignals(port, "after opening the port");
      return true;
    } catch (e) {
      if (e?.name === "InvalidStateError" && attempt < 2) {
        await closePortUnlocked(port, null);
        await sleep(200);
        continue;
      }
      throw e;
    }
  }
  throw new Error("port is still busy — press × on the device row to release it, then press Start again");
}
function openSerialPort(port) {
  return serialLocked("open", () => openSerialPortUnlocked(port));
}
async function disconnectDevice(id, { logIt = true } = {}) {
  const d = state.devices.find((x) => x.id === id);
  if (!d || d._disconnecting) return;
  d._disconnecting = true;
  if (state.measuring && d.kind === "real" && d.id === state.activeDeviceId) {
    log("Stopping the measurement before disconnecting the device…");
    stopMeasurement("disconnect");
    if (state.measureDone) await state.measureDone;
  }
  await closePort(d.port, d.transport);
  d.loader = null; d.transport = null; d.port = null; d.identified = false;
  const idx = state.devices.indexOf(d);
  if (idx >= 0) state.devices.splice(idx, 1);
  if (state.activeDeviceId === id) {
    const next = state.devices[state.devices.length - 1] || null;
    state.activeDeviceId = next ? next.id : null;
  }
  syncActiveDevice();
  if (!activeDevice()) {
    try { localStorage.removeItem("toiki-device"); } catch (_) {}
    setPortState("disconnected");
  } else {
    persistDevice();
    setPortState("identified");
  }
  renderLinkStatus();
  if (logIt) log(d.kind === "mock" ? `Disconnected ${d.chip}.` : `Disconnected ${d.chip} — port released.`);
}
async function releaseTransportKeepDevice(d) {
  // Shared-device model: one selected row in the Device card serves Flash +
  // Measure. Release the esptool loader transport and make sure the port is
  // really closed, keeping the device row and port for Measure (or a fresh identify).
  if (!d) return;
  await closePort(d.port, d.transport);
  d.transport = null; d.loader = null; d.needsIdentify = d.kind === "real";
  syncActiveDevice();
  persistDevice();
}
function sharedDeviceText() {
  const d = activeDevice();
  if (!d) return "Shared selected device: none — press Select in the Device card first (first pick stays manual). Start can then reuse that same row and port.";
  return `Shared selected device: ${d.chip}${d.mac && d.mac !== "—" ? " · MAC " + d.mac : ""} · ${d.kind === "mock" ? "MOCK" : (d.portLabel || "USB serial")}${d.needsIdentify ? (d.kind === "real" && !d.port ? " · port not open (Start reuses the granted port)" : " · reconnect + identify before flash/backup") : ""}. Device card and Monitor use this same row and port. Use × in the Device card to disconnect and release the port.`;
}
async function cleanupSerial() {
  for (const d of [...state.devices]) await disconnectDevice(d.id, { logIt: false });
}
async function connectAndIdentify() {
  if (state.mode === "mock") {
    const existing = state.devices.find((d) => d.kind === "mock");
    if (existing) { setActiveDevice(existing.id); log("Mock device already connected."); return true; }
    log("Mock connect: pretending to find a Feather ESP32-S3.");
    await sleep(300);
    const dev = { id: uuid(), kind: "mock", chip: "ESP32-S3 (mock)", mac: "24:6F:28:AA:BB:CC", features: "WiFi, BLE (mock)", fwVersion: "unreported", verify: "No flash yet", portLabel: "MOCK", port: null, transport: null, loader: null, identified: true };
    state.devices.push(dev);
    if (!$("s-port").value) { $("s-port").value = "mock"; $("s-port").dispatchEvent(new Event("input")); }
    setActiveDevice(dev.id);
    setPortState("identified");
    log("Mock device identified: ESP32-S3 (mock), MAC 24:6F:28:AA:BB:CC.");
    return true;
  }
  if (!("serial" in navigator)) { log("ERROR: no WebSerial in this browser."); return false; }
  let port = null, transport = null;
  try {
    state.pendingDevice = {};
    const shared = activeDevice();
    // Reuse the selected row's port (or its already-granted port) before asking
    // the user to pick again. First pick stays manual.
    if (shared && shared.kind === "real" && shared.port && shared.needsIdentify) port = shared.port;
    else if (shared && shared.kind === "real" && !shared.port) port = await findGrantedPortForDevice(shared);
    if (!port) port = await navigator.serial.requestPort();
    const duplicate = state.devices.find((d) => d.port === port && d.loader);
    if (duplicate) { setActiveDevice(duplicate.id); log("That port is already in the connected devices list — made its row active."); return true; }
    transport = new Transport(port, false);
    // loader.main() opens the port itself (openAndSync -> transport.connect -> port.open).
    // Opening it here first makes the second port.open() throw InvalidStateError.
    const terminal = {
      clean: () => {},
      writeLine: (d) => { log("[loader] " + d); parseLoaderLine(d); },
      write: (d) => { log("[loader] " + d); parseLoaderLine(d); },
    };
    const loader = new ESPLoader({ transport, baudrate: 115200, terminal });
    const chip = await loader.main();
    if (!chip.includes("ESP32-S3")) {
      log(`ERROR: detected chip is ${chip}, not ESP32-S3. Refusing to flash.`);
      await closePort(port, transport);
      return false;
    }
    const portLabel = portLabelFor(port);
    const info = portUsbInfo(port);
    // Reuse the selected real row when no other row owns this port, so Select
    // never adds a second undifferentiated device row.
    const existing = state.devices.find((d) => d.port === port) || (shared && shared.kind === "real" ? shared : null);
    const dev = existing || { id: uuid(), kind: "real", verify: "No flash yet" };
    Object.assign(dev, {
      chip, mac: state.pendingDevice?.mac || dev.mac || "—", features: state.pendingDevice?.features || dev.features || "—",
      fwVersion: dev.fwVersion || "unreported", portLabel, port, transport, loader, identified: true, needsIdentify: false,
      usb: info.usbVendorId ? { vendorId: info.usbVendorId, productId: info.usbProductId ?? 0 } : (dev.usb || null),
    });
    if (!existing) state.devices.push(dev);
    if (!$("s-port").value) { $("s-port").value = portLabel; $("s-port").dispatchEvent(new Event("input")); }
    setActiveDevice(dev.id);
    setPortState("identified");
    persistDevice();
    log(`Device identified: ${chip}, MAC ${dev.mac}. If that is not the board you connected, press × to release the port.`);
    return true;
  } catch (e) {
    log("ERROR connecting [" + (e?.name || "?") + "]: " + (e?.message || e) + (e?.name === "InvalidStateError" ? " — port already open in this browser profile; close other toiki tabs/pages, reload this page, then retry." : e?.name === "NetworkError" ? " — OS refused; another app/process holds the COM port." : ""));
    const partial = state.pendingDevice || {};
    if (partial.chip) log(`Loader saw ${partial.chip}${partial.mac ? " (MAC " + partial.mac + ")" : ""} before the connect failed.`);
    if (port) await closePort(port, transport);
    setPortState(activeDevice() ? "identified" : "disconnected");
    log("Port released. Fix the cause, then Connect again — no page reload needed.");
    return false;
  }
}
function parseLoaderLine(line) {
  // main() logs chip/MAC/features before returning; stash them first.
  state.pendingDevice = state.pendingDevice || {};
  const c = /Chip is\s*(.+)/.exec(line);
  if (c) state.pendingDevice.chip = c[1].trim();
  const m = /MAC:\s*([0-9A-Fa-f:]{17})/.exec(line);
  if (m) state.pendingDevice.mac = m[1];
  const f = /Features:\s*(.+)/.exec(line);
  if (f) state.pendingDevice.features = f[1].trim();
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
// In-page confirmation: native window.confirm can be auto-dismissed by
// browser dialog suppression / automation, silently cancelling a flash.
let confirmResolve = null;
function confirmInPage(title, lines, confirmLabel = "Confirm") {
  return new Promise((resolve) => {
    if (confirmResolve) confirmResolve(false);
    confirmResolve = resolve;
    $("confirmTitle").textContent = title;
    const body = $("confirmBody"); body.textContent = "";
    for (const line of lines) { const div = document.createElement("div"); div.textContent = line; body.appendChild(div); }
    $("confirmYesBtn").textContent = confirmLabel;
    $("confirmPanel").hidden = false;
    $("confirmYesBtn").focus();
  });
}
function settleConfirm(value) {
  $("confirmPanel").hidden = true;
  const r = confirmResolve; confirmResolve = null;
  if (r) r(value);
}

async function flashBin() {
  if (state.flash.status !== "idle") { log("Busy: a flash or backup is already running."); return; }
  if (!claimPort("flash")) return;
  try { await flashBinCore(); } finally { releasePortOwner("flash"); setPortState(activeDevice() ? "identified" : "disconnected"); }
}
async function flashBinCore() {
  if (!state.bin || state.bin.valid === false) { log("ERROR: no valid bin loaded."); return; }
  if (state.mode !== "mock") {
    const dev = activeDevice();
    if (!dev || dev.kind !== "real" || !dev.identified || !dev.loader || !dev.transport) { log("ERROR: connect + identify a device first."); return; }
  }
  const offset = Number($("binOffset").value);
  const dev = activeDevice();
  const target = state.mode === "mock"
    ? "the MOCK device (nothing real is written)"
    : dev ? `${dev.chip} · MAC ${dev.mac || "—"} · ${dev.portLabel || "USB serial"}` : "no device";
  const confirmLines = [];
  if (state.bin.needsConfirm) confirmLines.push(`Layout needs confirmation: ${state.bin.layout}.`);
  confirmLines.push(`Flash ${state.bin.name} (${state.bin.size.toLocaleString()} bytes) at 0x${offset.toString(16)} to ${target}?`);
  confirmLines.push("This overwrites the flash at that offset. Back up first if you have not.");
  if (!(await confirmInPage("Flash firmware?", confirmLines, "Flash"))) { log("Flash cancelled at confirmation."); setFlashStatus("Flash cancelled.", "info"); return; }
  state.flash.cancel = false;
  state.flash.op = "flash";
  setFlashState("flashing");
  setPortState("flashing");
  flashProgress(0, state.bin.size);
  setFlashStatus(`Flashing ${state.bin.name} at 0x${offset.toString(16)} — keep the board connected.`, "info");
  log(`Flashing ${state.bin.name} at 0x${offset.toString(16)} (${state.bin.size} bytes)…`);
  const targetId = activeDevice()?.id || null;
  try {
    if (state.mode === "mock") await mockFlash();
    else await realFlash();
    if (state.flash.cancel) throw new Error("Flash cancelled by user");
    // Release esptool's transport completely before the banner read so the
    // same port can be opened cleanly for the banner check and later Measure.
    if (targetId) await releaseTransportKeepDevice(state.devices.find((d) => d.id === targetId));
    recordLastFlash();
    setFlashState("idle");
    setFlashStatus("Flash written and verified. Checking for the boot banner…", "ok");
    const bannerSeen = await verifyAfterFlash(targetId);
    if (targetId) await releaseTransportKeepDevice(state.devices.find((d) => d.id === targetId));
    setFlashStatus(bannerSeen
      ? "Flash complete — boot banner seen. Select again before the next flash or backup; Start in Monitor reuses this port."
      : "Flash complete — bytes written and MD5-checked. No boot banner in 5 s (advisory: the port often re-enumerates after reset).", bannerSeen ? "ok" : "warn");
  } catch (e) {
    const cancelled = /cancel/i.test(e?.message || "");
    setFlashState("idle");
    log((cancelled ? "Flash cancelled: " : "ERROR flashing: ") + (e?.message || e));
    if (targetId) await releaseTransportKeepDevice(state.devices.find((d) => d.id === targetId));
    setFlashStatus(cancelled
      ? "Flash cancelled. Port released; device left in download mode."
      : `Flash failed: ${e?.message || e}. Port released; device left in download mode.`, cancelled ? "warn" : "bad");
    log("Port released; device left in download mode. Reconnect + identify before re-flashing — hold BOOT, tap RESET, release BOOT if the port is unresponsive.");
  } finally { state.flash.op = ""; }
  refreshExportState();
}
function recordLastFlash() {
  if (!state.bin || !state.bin.sha256) return;
  state.lastFlash = { name: state.bin.name, sha256: state.bin.sha256, at: new Date().toISOString() };
  try { localStorage.setItem("toiki-last-flash", JSON.stringify(state.lastFlash)); } catch (_) {}
  refreshExportState();
}
function detectBanner(text) {
  const s = String(text || "");
  for (const b of SUPPORTED_BANNERS) if (b.re.test(s)) return b.name;
  return null;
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
  const dev = activeDevice();
  const loader = dev?.loader;
  const transport = dev?.transport;
  if (!dev || dev.kind !== "real" || !loader || !transport || !dev.identified) throw new Error("Not identified — press Select first, chip must populate.");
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
async function verifyAfterFlash(targetId = state.activeDeviceId) {
  const dev = state.devices.find((d) => d.id === targetId) || null;
  if (state.mode === "mock") {
    await sleep(400);
    log("After-flash check (mock): boot banner seen — === Custom Controller — 02 BMP585 breath === (mock).");
    if (dev) updateDevice(dev.id, { verify: "Boot banner seen (mock)" });
    log("After-flash check OK (mock). Firmware version is unreported until the firmware answers hello (FW-08).");
    return true;
  }
  const port = dev?.port;
  if (!port) { log("After-flash check skipped: no port held."); return false; }
  try {
    await openSerialPort(port);
    const reader = port.readable.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    let pending = "";
    let banner = null;
    // Boot lines go to the Raw serial view as well as the banner check.
    const capture = (text, flush = false) => {
      pending += text;
      let i;
      while ((i = pending.indexOf("\n")) >= 0) {
        recordRawLine(pending.slice(0, i), null);
        pending = pending.slice(i + 1);
      }
      if (flush && pending.trim()) { recordRawLine(pending, null); pending = ""; }
    };
    const timer = setTimeout(() => reader.cancel().catch(() => {}), 5000);
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          buf += value;
          capture(value);
          banner = detectBanner(buf);
          if (banner) break;
        }
      }
    } finally {
      clearTimeout(timer);
      capture("", true);
      try { await reader.cancel(); } catch (_) {}
      try { reader.releaseLock(); } catch (_) {}
    }
    await closePort(port, null);
    if (banner) {
      log(`After-flash check: boot banner seen on CDC (${banner}).`);
      if (dev) updateDevice(dev.id, { verify: `Boot banner seen (${banner})` });
      return true;
    }
    log("After-flash check advisory: no supported boot banner on CDC within 5 s (accepted: " + SUPPORTED_BANNERS.map((b) => b.name).join(", ") + "). This is NOT proof the flash failed — the port often re-enumerates after reset. Check the device/screen, or use recovery steps.");
    if (dev) updateDevice(dev.id, { verify: "No banner in 5 s (advisory)" });
    return false;
  } catch (e) {
    log("After-flash check error: " + (e?.message || e));
    await closePort(port, null);
    if (dev) updateDevice(dev.id, { verify: "Check error — " + (e?.message || e) });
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
    const rawName = bytes.slice(off + 12, off + 28);
    const end = rawName.findIndex((b) => b === 0 || b === 0xff);
    const name = new TextDecoder().decode(rawName.slice(0, end < 0 ? rawName.length : end));
    parts.push({ type: bytes[off + 2], subtype: bytes[off + 3], offset: dv.getUint32(4, true), size: dv.getUint32(8, true), name });
  }
  return parts;
}
async function backupFlash() {
  if (state.flash.status !== "idle") { log("Busy: a flash or backup is already running."); return; }
  if (!claimPort("backup")) return;
  try { await backupFlashCore(); } finally { releasePortOwner("backup"); setPortState(activeDevice() ? "identified" : "disconnected"); }
}
async function backupFlashCore() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const flashMb = selectedFlashMb();
  const total = flashMb ? flashMb * 1024 * 1024 : FLASH_SIZE_BYTES;
  const imageLabel = flashMb ? `full ${flashMb} MB flash` : "current full flash image";
  if (!(await confirmInPage("Back up full flash?", [`Back up the ${imageLabel}? This is one continuous read; the device stays in download mode until done. Do not unplug.`], "Back up"))) { log("Backup cancelled."); setFlashStatus("Backup cancelled.", "info"); return; }
  if (state.mode === "mock") {
    const fake = new Uint8Array(4096).fill(0xe9);
    downloadBytes(`feather-full-flash-backup-${stamp}-mock.bin`, fake);
    setFlashStatus(`Mock backup downloaded (4 KiB stand-in; real backup is the ${imageLabel}).`, "ok");
    log(`Mock backup downloaded (4 KiB stand-in; real backup is the ${imageLabel}).`);
    return;
  }
  const dev = activeDevice();
  if (!dev || dev.kind !== "real" || !dev.identified || !dev.loader) { log("ERROR: press Select and identify a real device first (chip must populate), then backup."); setFlashStatus("Backup needs a connected + identified device.", "bad"); return; }
  const loader = dev.loader;
  try {
    state.flash.op = "backup";
    setFlashState("flashing");
    setPortState("flashing");
    setFlashStatus(`Backing up ${imageLabel} — do not unplug.`, "info");
    let got = 0;
    flashProgress(0, total);
    const t0 = performance.now();
    // Single readFlash only: esptool-js 0.7.1 leaves the stub 16-byte digest unread after each
    // read (issue #273), so a second read on the same connection can start with stale bytes.
    const dump = await loader.readFlash(0, total, (packet) => { got += packet.length; flashProgress(Math.min(got, total), total); });
    const dt = (performance.now() - t0) / 1000;
    const parts = parsePartitionTable(dump.subarray(0x8000, 0x9000));
    const ota0 = parts.find((p) => p.type === 0 && p.subtype === 0x10) || null;
    log(`Full read done in ${dt.toFixed(1)} s. Partitions: ` + parts.map((p) => `${p.name} @0x${p.offset.toString(16)} ${(p.size / 1024).toFixed(0)}KB`).join(", "));
    if (ota0) log(`ota_0 app partition: offset 0x${ota0.offset.toString(16)}, size ${ota0.size} bytes.`);
    else log("WARNING: no ota_0 app partition (type 0, subtype 0x10) found at 0x8000 — inspect the dump before flashing.");
    const hash = await sha256Hex(dump);
    downloadBytes(`feather-full-flash-backup-${stamp}.bin`, dump);
    download(`feather-full-flash-backup-${stamp}.json`, JSON.stringify({ date: new Date().toISOString(), chip: dev.chip || null, mac: dev.mac || null, size: dump.length, sha256: hash, read_seconds: Number(dt.toFixed(1)), partitions: parts, ota_0: ota0 }, null, 2), "application/json");
    log(`Backup done: ${dump.length} bytes, SHA-256 ${hash}. Metadata JSON downloaded; commit metadata only, never the binary.`);
    setFlashStatus("Backup complete: .bin and metadata JSON downloaded.", "ok");
    await loader.after("hard_reset").catch(() => {});
    await releaseTransportKeepDevice(dev);
    log("Hard-reset into app. Reconnect before flashing (fresh connection).");
  } catch (e) {
    log("ERROR backup: " + (e?.message || e));
    setFlashStatus(`Backup failed: ${e?.message || e}. Port released.`, "bad");
    await releaseTransportKeepDevice(dev);
    log("Port released. Reconnect + identify before retrying the backup.");
  } finally { state.flash.op = ""; setFlashState("idle"); }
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
// Accepted serial CSV shapes (the sketches print different widths):
//   t_ms,pa                                              SEN-01 bring-up, absolute Pa
//   t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc               sketch 03 (BLE MIDI)
//   t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc,tube_mm,vent_mm  sketch 02 (breath)
// SEN-01 has no filtering or re-zero, so the page derives the sketch-02 shape:
// first sample is the baseline, then the sketch-02 EMA/deadband/span constants.
const SKETCH_ALPHA = 0.30;
const SKETCH_DEADBAND_HPA = 0.20;
const SKETCH_SPAN_HPA = 37.0;
const MAX_SERIAL_LINE = 512;
function classifySerialLine(line) {
  const raw = String(line ?? "").trim();
  if (!raw) return { type: "comment" };
  if (raw.startsWith("#")) return { type: "comment" };
  if (raw.length > MAX_SERIAL_LINE) return { type: "bad", reason: "line too long" };
  const fields = raw.split(",").map((f) => f.trim());
  const first = fields[0].toLowerCase();
  if (first === "t_ms") {
    const names = fields.map((f) => f.toLowerCase());
    if (names.length === 2 && names[1] === "pa") return { type: "header", format: "pa" };
    if ((names.length === 5 || names.length === 7) &&
        names.slice(0, 5).join(",") === "t_ms,raw_hpa,smoothed_hpa,delta_hpa,cc") {
      return { type: "header", format: "sketch" };
    }
    return { type: "bad", reason: "unknown CSV header" };
  }
  const numeric = fields.every((f) => f !== "" && Number.isFinite(Number(f)));
  if (!numeric) return { type: "bad", reason: "non-numeric serial line" };
  const nums = fields.map(Number);
  if (nums.length === 2) return { type: "row", format: "pa", fields: nums };
  if (nums.length === 5 || nums.length === 7) return { type: "row", format: "sketch", fields: nums };
  return { type: "bad", reason: `${nums.length} columns (expected 2, 5 or 7)` };
}
class SerialTraceParser {
  constructor(tubeMm = 0, ventMm = 0) {
    this.tubeMm = tubeMm;
    this.ventMm = ventMm;
    this.format = null;
    this.zeroHpa = null;
    this.smoothedHpa = null;
  }
  parse(line) {
    const c = classifySerialLine(line);
    if (c.type === "comment") return c;
    if (c.type === "header") { this.format = c.format; return c; }
    if (c.type === "bad") return c;
    if (this.format && this.format !== c.format) {
      return { type: "bad", reason: `format changed from ${this.format} to ${c.format}` };
    }
    this.format = c.format;
    if (c.format === "sketch") {
      const [t_ms, raw_hPa, smoothed_hPa, delta_hPa, cc] = c.fields;
      return { type: "row", row: { t_ms, raw_hPa, smoothed_hPa, delta_hPa, cc,
        tube_mm: this.tubeMm, vent_mm: this.ventMm } };
    }
    const [t_ms, pa] = c.fields;
    const rawHpa = pa / 100;
    if (this.zeroHpa === null) {
      this.zeroHpa = rawHpa;
      this.smoothedHpa = rawHpa;
    } else {
      this.smoothedHpa += SKETCH_ALPHA * (rawHpa - this.smoothedHpa);
    }
    const deltaHpa = this.smoothedHpa - this.zeroHpa;
    const gated = Math.abs(deltaHpa) < SKETCH_DEADBAND_HPA ? 0 : deltaHpa;
    const frac = Math.max(0, Math.min(1, gated / SKETCH_SPAN_HPA));
    return { type: "row", row: { t_ms, raw_hPa: rawHpa, smoothed_hPa: this.smoothedHpa,
      delta_hPa: deltaHpa, cc: Math.round(frac * 127),
      tube_mm: this.tubeMm, vent_mm: this.ventMm } };
  }
}
function rateCheck(actualHz, expectedHz) {
  const expected = Number(expectedHz) || 0;
  if (!expected || !actualHz) return { expected_hz: expected, discrepancy_pct: null, flagged: false };
  const pct = ((actualHz - expected) / expected) * 100;
  return { expected_hz: expected, discrepancy_pct: pct, flagged: Math.abs(pct) > 10 };
}
// Timestamp timing across the trace. A board reset restarts millis(), so the
// last timestamp falls below the first: split the rows into segments at every
// backward jump, keep every row, and sum the covered span of each segment.
// Forward jumps over 2x the median interval count as data gaps.
function traceTiming(rows) {
  const t = rows.map((r) => Number(r.t_ms) || 0);
  const dts = [];
  let resets = 0;
  for (let i = 1; i < t.length; i++) {
    const dt = t[i] - t[i - 1];
    if (dt < 0) resets++;
    else dts.push(dt);
  }
  const medDt = median(dts);
  let gaps = 0, gapMaxMs = 0;
  if (medDt > 0) {
    for (const dt of dts) if (dt > 2 * medDt) { gaps++; if (dt > gapMaxMs) gapMaxMs = dt; }
  }
  let coveredMs = 0, segStart = 0;
  for (let i = 1; i <= t.length; i++) {
    const brk = i === t.length || t[i] < t[i - 1];
    if (!brk) continue;
    const n = i - segStart;
    coveredMs += (t[i - 1] - t[segStart]) + (n > 1 && medDt > 0 ? medDt : 0);
    segStart = i;
  }
  return { medDt, resets, gaps, gapMaxMs, coveredMs: Math.max(0, coveredMs), segments: resets + 1 };
}
function traceElapsedMs(rows) {
  return rows && rows.length > 1 ? traceTiming(rows).coveredMs : 0;
}
function computeMetrics(rows, badRows, expectedHz = 0, hostElapsedS = 0) {
  const n = rows.length;
  const out = {
    rows: n, bad_rows: badRows,
    duration_s: 0, covered_s: 0, host_elapsed_s: 0, coverage_pct: 0,
    rate_hz: 0, gaps: 0, resets: 0, gap_max_ms: 0, segments: 1,
    data_warning: "", quality: "",
    pa_min: 0, pa_max: 0, pa_mean: 0, pa_p2p: 0, pa_stdev: 0,
    rise_ms: null, fall_ms: null, cc_max: 0,
  };
  if (!n) return out;
  const d = rows.map((r) => r.delta_hPa * 100); // Pa
  const t = rows.map((r) => Number(r.t_ms) || 0);
  const cc = rows.map((r) => r.cc);
  const mean = d.reduce((a, b) => a + b, 0) / n;
  const stdev = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  const timing = traceTiming(rows);
  const { medDt, resets, gaps, gapMaxMs, coveredMs, segments } = timing;
  const lo = Math.min(...d), hi = Math.max(...d);
  const exc = Math.max(0, hi - lo);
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
    if (riseMs !== null && riseMs < 0) riseMs = null;
    if (fallMs !== null && fallMs < 0) fallMs = null;
  }
  const qnotes = [];
  if (resets) qnotes.push(`timestamp reset (board reset or millis() restart) x${resets}`);
  if (gaps) qnotes.push(`${gaps} data gap(s), longest ${gapMaxMs} ms`);
  const dropout = resets > 0 || gaps > 0;
  // Covered run length: sum over timestamp segments of (last - first + one sample interval).
  const coveredS = n > 1 && medDt > 0 ? coveredMs / 1000 : 0;
  // Host-time coverage: covered time divided by the host measurement window
  // (wall time from Start to finish), capped at 100%. A grading metric only;
  // it does not change the pass/fail gate.
  const hostS = Number(hostElapsedS) > 0 ? Number(hostElapsedS) : coveredS;
  const coveragePct = hostS > 0 ? Math.min(100, (coveredS / hostS) * 100) : 0;
  return {
    ...out,
    duration_s: coveredS,
    covered_s: coveredS, host_elapsed_s: hostS, coverage_pct: coveragePct,
    rate_hz: medDt > 0 ? 1000 / medDt : 0, gaps, resets, gap_max_ms: gapMaxMs, segments,
    data_warning: dropout ? "data dropout or board reset during run; possible cable, USB or power glitch" : "",
    quality: qnotes.join("; "),
    ...rateCheck(medDt > 0 ? 1000 / medDt : 0, expectedHz),
    pa_min: lo, pa_max: hi, pa_mean: mean, pa_p2p: exc, pa_stdev: stdev,
    rise_ms: riseMs, fall_ms: fallMs, cc_max: Math.max(...cc),
  };
}
// Verdict gates (round 3): a run can never PASS when
// - the measured sample rate differs from the expected rate by more than 10%;
// - the actual run duration is shorter than the selected protocol duration;
// - the trace has no usable timing, or the test limits fail.
// Round 9: a reset or data gap is a separate data-quality note AND a FAIL
// reason (do not auto-pass incomplete data). Bad/boot lines never fail a run.
function judgeMeasurement(test, m, rows, expectedS = null) {
  if (!m || !Number.isFinite(m.pa_p2p) || m.rows < 2 || !(m.duration_s > 0)) {
    const why = m && m.rows >= 2 ? "timestamps give no covered duration" : "no usable samples";
    return { verdict: "fail", reasons: [`${why} (${m?.rows ?? 0} rows, ${m?.bad_rows ?? 0} bad rows)`], quality: [] };
  }
  const reasons = [], quality = [];
  if (m.data_warning) {
    const q = m.data_warning + (m.quality ? ` (${m.quality})` : "");
    quality.push(q);
    reasons.push("data quality: " + q);
  }
  if (m.expected_hz && m.flagged) {
    reasons.push(`rate: measured ${fmt(m.rate_hz, 1)} Hz vs expected ${fmt(m.expected_hz, 1)} Hz (${m.discrepancy_pct >= 0 ? "+" : ""}${fmt(m.discrepancy_pct, 1)}%, over the 10% limit)`);
  }
  if (expectedS && m.duration_s + 1e-6 < expectedS) {
    reasons.push(`duration: measured ${fmt(m.duration_s, 1)} s, shorter than the selected ${expectedS} s`);
  }
  if (test === "M-02") {
    if (!(m.pa_p2p <= 11)) reasons.push(`M-02: peak-to-peak ${fmt(m.pa_p2p / 100)} hPa exceeds 0.11 hPa`);
  } else {
    // M-03: peak delta >= 1 hPa (100 Pa), CC max >= 10, return to <10% of peak
    const peak = m.pa_max;
    if (!Number.isFinite(peak) || !Number.isFinite(m.cc_max) || peak < 100 || m.cc_max < 10) {
      reasons.push(`M-03: peak ${fmt(peak / 100)} hPa / CC max ${m.cc_max} below pass limits (≥1 hPa, CC ≥10)`);
    } else {
      const tail = rows.slice(-50).map((r) => r.delta_hPa * 100);
      const tailMean = tail.reduce((a, b) => a + b, 0) / Math.max(1, tail.length);
      if (!(tailMean < 0.1 * peak)) reasons.push(`M-03: tail did not return below 10% of peak (tail mean ${fmt(tailMean / 100)} hPa)`);
    }
  }
  return { verdict: reasons.length ? "fail" : "pass", reasons, quality };
}
function verdictFor(test, m, rows, expectedS = null) {
  return judgeMeasurement(test, m, rows, expectedS).verdict;
}
function measuredText(test, m) {
  if (m.rows < 2) return `no usable samples (${m.rows} rows, ${m.bad_rows} bad rows)`;
  const q = (m.resets ? `, ${m.resets} reset(s)` : "") + (m.gaps ? `, ${m.gaps} gap(s)` : "");
  if (test === "M-02") return `p-p ${fmt(m.pa_p2p / 100)} hPa over ${fmt(m.duration_s, 1)} s, ${m.rows} rows, rate ${fmt(m.rate_hz, 1)} Hz${q}`;
  return `peak ${fmt(m.pa_max / 100)} hPa, CC max ${m.cc_max}, rise ${m.rise_ms ?? "—"} ms, fall ${m.fall_ms ?? "—"} ms${q}`;
}
const EMPTY_CHART_TITLE = "No samples yet";
const EMPTY_CHART_HINT = "Start a measurement to plot Δp (hPa) over time.";
const EMPTY_CHART_PROTOCOLS = "M-02 at-rest null · M-03 breath";
// The Monitor plot is drawn on a transparent canvas over the shared output-box
// background. Every colour comes from the active theme's CSS variables (dark,
// light, sepia, auto) with alpha, so the grid and the empty-state plate read in
// every theme and the canvas never paints an opaque dark rectangle over it.
function chartColors() {
  const cs = getComputedStyle($("traceChart"));
  const v = (n, fb) => cs.getPropertyValue(n).trim() || fb;
  const rgb = (h) => {
    let s = String(h || "").replace("#", "").trim();
    if (s.length === 3) s = s.split("").map((x) => x + x).join("");
    const n = parseInt(s.slice(0, 6), 16);
    return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [128, 128, 128];
  };
  const rgba = (h, a) => { const [r, g, b] = rgb(h); return `rgba(${r},${g},${b},${a})`; };
  return {
    border: v("--border", "#2a3340"), text: v("--text", "#d7dee8"), muted: v("--muted", "#8a94a6"),
    accent: v("--accent", "#d4a24c"), surface: v("--surface", "#161b22"), rgba,
    sans: getComputedStyle(document.body).fontFamily || "sans-serif",
  };
}
function drawChart() {
  const c = $("traceChart");
  const ctx = c.getContext("2d");
  // Draw in real CSS pixels (times device pixel ratio) so chart text stays legible
  // in any column width instead of being scaled down from the 860 px attribute.
  const cs = getComputedStyle(c);
  const insetX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
  const insetY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
  const rect = c.getBoundingClientRect();
  const W = Math.max(200, Math.round((rect.width - insetX) || 860));
  const H = Math.max(80, Math.round((rect.height - insetY) || 112));
  const dpr = window.devicePixelRatio || 1;
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const col = chartColors();
  const grid = 30; // same 30 px row grid as the field rows and the output-box text lines
  ctx.lineWidth = 1;
  ctx.strokeStyle = col.rgba(col.border, 0.55);
  ctx.beginPath();
  for (let gx = grid; gx < W; gx += grid) { const px = Math.round(gx) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, H); }
  for (let gy = grid; gy < H; gy += grid) { const py = Math.round(gy) + 0.5; ctx.moveTo(0, py); ctx.lineTo(W, py); }
  ctx.stroke();
  const rows = state.trace;
  if (rows.length < 2) {
    // Empty state: three text lines on three 30 px bands, centred in the plot on
    // a semi-transparent theme-surface plate that hides the grid behind the text.
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `600 13px ${col.sans}`;
    const titleW = ctx.measureText(EMPTY_CHART_TITLE).width;
    ctx.font = `12px ${col.sans}`;
    const maxTextW = Math.max(80, W - 36);
    const wrapText = (text) => {
      const out = []; let cur = "";
      for (const word of String(text).split(/\s+/)) {
        const next = cur ? cur + " " + word : word;
        if (!cur || ctx.measureText(next).width <= maxTextW) cur = next;
        else { out.push(cur); cur = word; }
      }
      if (cur) out.push(cur);
      return out;
    };
    // Wrap the hint and protocol lines to the plot width so no text is clipped at 900 px or 390 px.
    const textLines = [...wrapText(EMPTY_CHART_HINT), ...wrapText(EMPTY_CHART_PROTOCOLS)];
    const textW = Math.max(titleW, ...textLines.map((l) => ctx.measureText(l).width));
    const blockW = Math.min(Math.max(80, W - 8), Math.ceil(textW) + 28);
    const rowCount = 1 + textLines.length;
    // Use the 30 px grid when the lines fit the plot; in a short 112 px box with
    // wrapped lines, tighten the band height so every line stays inside the plot.
    const g = Math.max(18, Math.min(grid, Math.floor((H - 6) / rowCount)));
    const band = g * rowCount;
    const top = g === grid && band <= H - 6
      ? Math.max(0, Math.min(H - band, Math.round(((H - band) / 2) / grid) * grid))
      : Math.max(0, Math.round((H - band) / 2));
    const left = Math.round((W - blockW) / 2);
    ctx.fillStyle = col.rgba(col.surface, 0.9);
    ctx.strokeStyle = col.rgba(col.border, 0.9);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(left + 0.5, top + 0.5, blockW - 1, band - 1, 6);
    else ctx.rect(left + 0.5, top + 0.5, blockW - 1, band - 1);
    ctx.fill(); ctx.stroke();
    const cx = W / 2;
    ctx.fillStyle = col.text; ctx.font = `600 13px ${col.sans}`;
    ctx.fillText(EMPTY_CHART_TITLE, cx, top + g / 2);
    ctx.fillStyle = col.muted; ctx.font = `12px ${col.sans}`;
    textLines.forEach((l, i) => ctx.fillText(l, cx, top + g * (i + 1.5)));
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
    return;
  }
  const vals = rows.map((r) => r.delta_hPa);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 0.5) { hi += 0.25; lo -= 0.25; }
  const x = (i) => (i / Math.max(1, rows.length - 1)) * (W - 8) + 4;
  const y = (v) => H - 8 - ((v - lo) / (hi - lo)) * (H - 16);
  ctx.lineWidth = 1;
  ctx.strokeStyle = col.rgba(col.border, 0.9); ctx.beginPath();
  const y0 = y(0); ctx.moveTo(0, y0); ctx.lineTo(W, y0); ctx.stroke();
  ctx.strokeStyle = col.accent; ctx.lineWidth = 1.5; ctx.beginPath();
  rows.forEach((r, i) => { const px = x(i), py = y(r.delta_hPa); i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); });
  ctx.stroke();
  ctx.fillStyle = col.muted; ctx.font = `12px ${col.sans}`;
  ctx.textBaseline = "middle";
  ctx.fillText(`Δp ${fmt(hi)} … ${fmt(lo)} hPa`, 8, 15);
  ctx.textBaseline = "alphabetic";
}
function setMeasureState(s) {
  $("measureState").textContent = s;
  const active = s === "measuring" || s === "reconnecting" || s === "link lost" || s === "stopping";
  const warn = s === "reconnecting" || s === "link lost" || s === "stopping" || (s.startsWith("done") && s.endsWith("fail"));
  $("measureState").className = "pill " + (warn ? "pill-warn" : active ? "pill-ok" : s.startsWith("done") ? "pill-ok" : "pill-muted");
  $("startMeasureBtn").disabled = active;
  $("stopMeasureBtn").disabled = !active || s === "stopping";
}
function resolveMeasureDone() {
  const r = state.measureDoneResolve;
  state.measureDoneResolve = null;
  state.measureDone = null;
  if (r) r();
}
// Single Stop path used by the button, disconnect and tests. Stop releases the
// port reliably and keeps the selected device row for the next Start.
function stopMeasurement(reason = "user") {
  if (!state.measuring) return;
  if (state.mode === "mock") {
    clearInterval(state.measureTimer);
    clearTimeout(state.measureTimeout);
    finishMeasure(state.measureTest || $("m-test").value);
    return;
  }
  state.measureStopRequested = true;
  setMeasureState("stopping");
  if (state.measureCancel) state.measureCancel();
  log(reason === "disconnect" ? "Stop requested — releasing the serial port before disconnect…" : "Stop requested — releasing the serial port…");
}
function liveUpdate() {
  const last = state.trace[state.trace.length - 1];
  $("liveDelta").textContent = last ? fmt(last.delta_hPa) : "—";
  $("liveCc").textContent = last ? last.cc : "—";
  $("liveN").textContent = state.trace.length;
  // Elapsed is wall-clock run time clamped to the requested duration, so a
  // board reset (millis() restart) can never show a negative or countdown time.
  const wall = state.measureStartWall ? (Date.now() - state.measureStartWall) / 1000 : 0;
  const el = Math.max(0, state.measureRequestedS ? Math.min(wall, state.measureRequestedS) : wall);
  $("liveT").textContent = fmt(el, 1) + " s";
}
function persistRuns() {
  try {
    const stops = state.stops.slice(-12).map((s) => ({
      test: s.test, verdict: s.verdict, verdictReason: s.verdictReason || "", measured: s.measured,
      metrics: s.metrics, traceFile: s.traceFile, traceRows: s.traceRows || [],
      startedAt: s.startedAt, tubeMm: s.tubeMm, ventMm: s.ventMm,
      requestedS: s.requestedS ?? null, traceBadRows: s.traceBadRows ?? s.metrics?.bad_rows ?? 0,
      qualityNotes: s.qualityNotes || [],
    }));
    localStorage.setItem("toiki-runs", JSON.stringify({ v: 1, stops }));
  } catch (_) {
    log("Warning: could not save completed runs in this browser (storage full). Export before reloading the page.");
  }
}
function restoreRuns() {
  try {
    const o = JSON.parse(localStorage.getItem("toiki-runs") || "null");
    if (!o || !Array.isArray(o.stops) || !o.stops.length) return;
    state.stops = o.stops;
    const last = state.stops[state.stops.length - 1];
    log(`Restored ${state.stops.length} completed measurement(s) from the last session (${last.test}, ${String(last.verdict).toUpperCase()}). Export stays enabled without a .bin; missing metadata is marked unreported.`);
    if (last && last.metrics) { state.metricsShownFor = last; renderMetrics(last); }
  } catch (_) {}
}
function restoreLastFlash() {
  try {
    const o = JSON.parse(localStorage.getItem("toiki-last-flash") || "null");
    if (o && typeof o.sha256 === "string" && /^[0-9a-f]{64}$/i.test(o.sha256)) state.lastFlash = { name: o.name || "", sha256: o.sha256, at: o.at || "" };
  } catch (_) {}
}
function updateRateHelper(actualHz) {
  const exp = Number($("m-expected-rate")?.value) || 0;
  const re = $("rateExpected"); if (re) re.textContent = exp ? String(exp) : "—";
  if (actualHz !== undefined) {
    const rm = $("rateMeasured");
    if (rm) rm.textContent = actualHz === "" || actualHz === null ? "—" : fmt(actualHz, 1);
  }
}
function renderMetrics(stop) {
  const m = stop.metrics;
  $("metrics").hidden = false;
  $("mVerdict").textContent = String(stop.verdict).toUpperCase();
  const vrRow = $("mVerdictReasonRow");
  if (vrRow) vrRow.hidden = !stop.verdictReason;
  $("mVerdictReason").textContent = stop.verdictReason || "—";
  $("mP2p").textContent = m.rows < 2 ? "—" : `${fmt(m.pa_p2p / 100)} hPa (${fmt(m.pa_p2p, 1)} Pa)`;
  $("mMean").textContent = m.rows < 2 ? "—" : `${fmt(m.pa_mean / 100)} / ${fmt(m.pa_stdev / 100)} hPa`;
  $("mPeak").textContent = m.rows < 2 ? "—" : `${fmt(m.pa_max / 100)} hPa / CC ${m.cc_max}`;
  $("mRise").textContent = `${m.rise_ms ?? "—"} / ${m.fall_ms ?? "—"} ms`;
  $("mRate").textContent = `${fmt(m.rate_hz, 1)} Hz / ${m.gaps} gaps / ${m.resets ?? 0} resets / ${m.rows} rows`;
  $("mRateCheck").textContent = m.expected_hz
    ? `expected ${fmt(m.expected_hz, 1)} Hz, actual ${fmt(m.rate_hz, 1)} Hz (${m.discrepancy_pct >= 0 ? "+" : ""}${fmt(m.discrepancy_pct, 1)}%)${m.flagged ? " — ⚠ rate discrepancy >10%" : ""}`
    : "no expected rate set";
  const qRow = $("mQualityRow");
  if (qRow) {
    qRow.hidden = false;
    const q = $("mQuality");
    const cov = `coverage ${fmt(m.coverage_pct ?? 0, 1)}% (${fmt(m.covered_s ?? m.duration_s, 1)} s of ${fmt(m.host_elapsed_s ?? m.duration_s, 1)} s) · resets ${m.resets ?? 0} · longest gap ${m.gap_max_ms ?? 0} ms`;
    const linkNote = m.link_lost_count ? ` · link lost x${m.link_lost_count}${m.link_reconnected_count ? ` (reconnected x${m.link_reconnected_count})` : ""}${m.link_lost_ms ? `, ${fmt(m.link_lost_ms / 1000, 1)} s` : ""}` : "";
    if (q) q.textContent = m.data_warning
      ? `⚠ ${m.data_warning}${m.quality ? ` (${m.quality})` : ""} — ${cov}${linkNote}`
      : `${cov}${linkNote}${m.link_lost_count ? "" : " — OK"}`;
  }
  updateRateHelper(m.rows >= 2 ? m.rate_hz : "");
}
function finishMeasure(test) {
  if (state.measureFinished) return;
  state.measureFinished = true;
  state.measuring = false;
  clearInterval(state.measureTimer);
  clearTimeout(state.measureTimeout);
  state.measureTimer = null;
  state.measureTimeout = null;
  clearInterval(state.measureClock);
  state.measureClock = null;
  state.measureCancel = null;
  state.measureStopRequested = false;
  const rows = state.trace;
  const hostElapsedS = state.measureStartWall ? Math.max(0.001, (Date.now() - state.measureStartWall) / 1000) : 0;
  const m = computeMetrics(rows, state.traceBadRows, Number($("m-expected-rate")?.value) || 0, hostElapsedS);
  // Pass 11: link loss during the run is a data-quality note, not a new
  // verdict gate. The current verdict rule stays in judgeMeasurement.
  m.link_lost_count = state.measureLinkLostCount || 0;
  m.link_reconnected_count = state.measureReconnectCount || 0;
  m.link_lost_ms = Math.round(state.measureLinkLostMs || 0);
  if (m.link_lost_count > 0) {
    const ln = `link lost x${m.link_lost_count}${m.link_reconnected_count ? `, reconnected x${m.link_reconnected_count}` : ""}${m.link_lost_ms ? `, ${fmt(m.link_lost_ms / 1000, 1)} s` : ""}`;
    m.quality = m.quality ? `${m.quality}; ${ln}` : ln;
  }
  const judged = judgeMeasurement(test, m, rows, state.measureRequestedS);
  const verdict = judged.verdict;
  const verdictReason = judged.reasons.join("; ");
  const stop = {
    test, verdict, verdictReason, measured: measuredText(test, m), metrics: m,
    traceFile: traceFileNameFor(test), traceRows: rows.map((r) => ({ ...r })),
    startedAt: new Date().toISOString(),
    tubeMm: Number($("m-tube").value) || 0, ventMm: Number($("m-vent").value) || 0,
    requestedS: state.measureRequestedS, traceBadRows: state.traceBadRows,
    hostElapsedS, qualityNotes: judged.quality,
  };
  state.stops.push(stop);
  state.metricsShownFor = stop;
  renderMetrics(stop);
  if (m.flagged) log(`⚠ Sampling rate discrepancy: expected ${fmt(m.expected_hz, 1)} Hz, actual ${fmt(m.rate_hz, 1)} Hz (${fmt(m.discrepancy_pct, 1)}%). Check firmware ODR/oversampling settings.`);
  if (m.data_warning) log(`⚠ Data quality: ${m.data_warning}${m.quality ? ` (${m.quality})` : ""}. All ${m.rows} rows from both segments are kept in the trace and export.`);
  setMeasureState("done — " + verdict);
  log(`${test} done: ${stop.measured} → ${verdict}${verdictReason ? " (" + verdictReason + ")" : ""}.`);
  if (m.bad_rows > 0) {
    const ex = (state.measureBadExamples || []).slice(0, 3).join(" | ");
    log(`Ignored ${m.bad_rows} unrecognised serial line(s)${ex ? " — first: " + ex : ""}. All raw lines are in Debugging → Raw serial; bad/boot lines never fail a run by themselves.`);
  }
  if (m.rows < 2) {
    log("No usable samples: the board must be running SEN-01 or sketch 02/03 and printing CSV rows (not just boot logs). If it is still in download mode, tap RESET and retry.");
  }
  persistRuns();
  drawChart();
  refreshExportState();
  if (state.mode !== "mock") setPortState("stopped");
  renderLinkStatus();
  resolveMeasureDone();
}
// Changing Data Rate recomputes the last stop's verdict from its stored trace,
// so the shown verdict can never be stale against the field.
function recalcLastVerdict() {
  const stop = state.stops[state.stops.length - 1];
  if (!stop || !Array.isArray(stop.traceRows) || stop.traceRows.length < 2) return;
  const exp = Number($("m-expected-rate")?.value) || 0;
  const m = computeMetrics(stop.traceRows, stop.traceBadRows ?? stop.metrics?.bad_rows ?? 0, exp, stop.hostElapsedS || stop.metrics?.host_elapsed_s || 0);
  const judged = judgeMeasurement(stop.test, m, stop.traceRows, stop.requestedS ?? null);
  stop.metrics = m;
  stop.verdict = judged.verdict;
  stop.verdictReason = judged.reasons.join("; ");
  stop.measured = measuredText(stop.test, m);
  stop.qualityNotes = judged.quality;
  if (state.metricsShownFor === stop) renderMetrics(stop);
  log(`Data Rate changed to ${fmt(exp, 1)} Hz — verdict recomputed from the stored trace: ${stop.test} ${stop.verdict.toUpperCase()}${stop.verdictReason ? " (" + stop.verdictReason + ")" : ""}.`);
  persistRuns();
  refreshExportState();
}
async function startMeasure() {
  if (state.measuring) return;
  if (state.flash.status !== "idle") { log("Busy — wait for the flash or backup to finish before starting a measurement."); return; }
  const serialMode = state.mode !== "mock";
  if (serialMode && !claimPort("measure")) return;
  if (!serialMode && state.portOwner) { log("Busy: the serial port is in use. Wait for it to finish before starting a mock measurement."); return; }
  const test = $("m-test").value;
  const durationS = Math.max(2, Number($("m-duration").value) || DEFAULT_DURATION_S[test] || 15);
  const tubeMm = Number($("m-tube").value) || 0;
  const ventMm = Number($("m-vent").value) || 0;
  state.trace = [];
  state.traceBadRows = 0;
  state.measureBadExamples = [];
  state.measureFinished = false;
  state.measureRequestedS = durationS;
  state.measureTest = test;
  state.measureStartWall = Date.now();
  state.measureResetLogged = false;
  state.measureStopRequested = false;
  state.measureLinkLostCount = 0;
  state.measureReconnectCount = 0;
  state.measureLinkLostMs = 0;
  state.measureLostAt = 0;
  state.link = { state: "idle", attempts: 0, needPick: false };
  state.measureDone = new Promise((resolve) => { state.measureDoneResolve = resolve; });
  state.measuring = true;
  // Wall clock keeps ticking in the UI even when the serial link is lost.
  clearInterval(state.measureClock);
  state.measureClock = setInterval(() => { if (state.measuring) liveUpdate(); }, 250);
  setMeasureState("measuring");
  $("metrics").hidden = true;
  if ($("mVerdictReasonRow")) $("mVerdictReasonRow").hidden = true;
  updateRateHelper("");
  drawChart();
  log(`Starting ${test} (${TEST_VERSIONS[test]}), ${durationS} s, tube ${tubeMm} mm, vent ${ventMm} mm.`);
  try {
    if (state.mode === "mock") {
      const full = mockTrace(test, durationS, tubeMm, ventMm);
      let i = 0;
      state.measureTimer = setInterval(() => {
        if (!state.measuring || i >= full.length) { finishMeasure(test); return; }
        state.trace.push({ ...full[i++], host_ms: Date.now() - state.measureStartWall });
        liveUpdate();
        if (i % 5 === 0) drawChart();
      }, 20);
      state.measureTimeout = setTimeout(() => { if (state.measuring) finishMeasure(test); }, durationS * 1000 + 500);
    } else {
      await realMeasure(test, durationS, tubeMm, ventMm);
    }
  } catch (e) {
    log("ERROR starting measurement: " + (e?.message || e));
    setMeasureState("error — see log");
    state.measuring = false;
    state.measureFinished = true;
    resolveMeasureDone();
  } finally {
    if (!state.measuring) { clearInterval(state.measureClock); state.measureClock = null; }
    if (serialMode) {
      if (!state.measureFinished) { state.measuring = false; state.measureFinished = true; resolveMeasureDone(); }
      releasePortOwner("measure");
      renderLinkStatus();
    }
  }
}

async function realMeasure(test, durationS, tubeMm, ventMm) {
  const abortStart = (msg, stateText = "error — see log") => {
    log(msg);
    setMeasureState(stateText);
    state.measuring = false;
    state.measureFinished = true;
    setPortState(activeDevice() ? "identified" : "disconnected");
    resolveMeasureDone();
  };
  if (!("serial" in navigator) && typeof state.grantedPortsProvider !== "function") {
    abortStart("ERROR: no WebSerial — switch to Mock mode.", "idle");
    return;
  }
  // Shared single device: release the loader transport, keep the row and port.
  const shared = activeDevice();
  if (shared && shared.kind === "real" && (shared.loader || shared.transport)) {
    log("Releasing the flash/identify transport; the selected device stays connected for Measure…");
    await releaseTransportKeepDevice(shared);
  }
  // One selected device row. If none exists yet, first pick stays manual.
  let dev = activeDevice();
  if (!dev || dev.kind !== "real") {
    log("No device selected yet — pick the Feather in the browser dialog once; that row is used for Measure.");
    const connected = await connectAndIdentify();
    dev = activeDevice();
    if (!connected || !dev || dev.kind !== "real") {
      abortStart("No serial port selected — measurement stopped.", "idle");
      return;
    }
  }
  // Reuse the selected row's port, else a port the browser already granted for
  // this device (getPorts). Only when neither exists ask for a manual pick.
  let port = null;
  if (dev.port) port = dev.port;
  if (!port) port = await findGrantedPortForDevice(dev);
  if (!port) {
    try {
      if (!navigator.serial || typeof navigator.serial.requestPort !== "function") throw new Error("requestPort unavailable");
      log("No granted port for the selected device — pick the Feather's USB serial port in the browser dialog (first pick stays manual).");
      port = await navigator.serial.requestPort();
    } catch (e) {
      abortStart(e?.name === "NotFoundError" ? "No serial port selected — measurement stopped." : "ERROR: could not get a serial port for the selected device: " + (e?.message || e), e?.name === "NotFoundError" ? "idle" : "error — see log");
      return;
    }
  }
  dev.port = port;
  updateDeviceIdentityFromPort(dev, port);
  dev.needsIdentify = true; // a later flash/backup needs a fresh identify
  if (!dev.chip || dev.chip === "—") dev.chip = "ESP32-S3 (serial)";
  syncActiveDevice();
  persistDevice();

  const parser = new SerialTraceParser(tubeMm, ventMm);
  const runStartWall = state.measureStartWall;
  const stopAt = runStartWall + durationS * 1000;
  let buf = "";
  let firstSampleLogged = false;
  let reader = null;
  let activePort = null;
  let connectHint = null;
  let wakeReconnect = null;

  const processChunk = (value) => {
    buf += value;
    if (buf.length > 65536) {
      state.traceBadRows++;
      if (state.measureBadExamples.length < 3) state.measureBadExamples.push("serial buffer overflow without newline");
      recordRawLine("(serial buffer overflow without newline)", { type: "bad" });
      buf = "";
    }
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      const parsed = parser.parse(line);
      recordRawLine(line, parsed);
      if (parsed.type === "comment" || parsed.type === "header") continue;
      if (parsed.type === "bad") {
        state.traceBadRows++;
        if (state.measureBadExamples.length < 3) {
          state.measureBadExamples.push(`${parsed.reason || "bad line"}: ${line.slice(0, 80)}`);
        }
        continue;
      }
      if (state.trace.length === 0 && !firstSampleLogged) {
        firstSampleLogged = true;
        log(parser.format === "pa"
          ? "First sample: SEN-01 t_ms,pa raw pressure (Pa) — baseline = first sample; EMA 0.30, deadband 0.20 hPa, span 37 hPa mirror sketch 02."
          : "First sample: sketch CSV (t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc…).");
      }
      const prev = state.trace[state.trace.length - 1];
      if (prev && parsed.row.t_ms < prev.t_ms && !state.measureResetLogged) {
        state.measureResetLogged = true;
        log("Timestamp went backward during the run (board reset or millis() restart) — keeping all rows from both segments.");
      }
      // Host arrival time: wall time from Start to this row's arrival. Kept on
      // every row, so rows before and after a lost link share one clock.
      parsed.row.host_ms = Math.max(0, Date.now() - runStartWall);
      state.trace.push(parsed.row);
      liveUpdate();
    }
    drawChart();
  };

  const releaseReader = async () => {
    if (reader) {
      try { await reader.cancel(); } catch (_) {}
      try { reader.releaseLock(); } catch (_) {}
      reader = null;
    }
    if (activePort) {
      const closing = activePort;
      activePort = null;
      state.measurePort = null;
      const closed = await closePort(closing, null);
      if (!closed) log("Warning: the serial port did not confirm close — press × on the device row to release it before the next Start.");
    }
  };

  const markLost = (reason) => {
    if (state.measureFinished || state.measureStopRequested) return;
    if (state.link.state !== "reconnecting" && state.link.state !== "lost") {
      state.measureLinkLostCount++;
      state.measureLostAt = Date.now();
      log(`Link lost during the run${reason ? " (" + reason + ")" : ""} — keeping ${state.trace.length} rows and the wall clock running.`);
    }
    state.link.state = state.autoReconnect ? "reconnecting" : "lost";
    state.link.attempts = 0;
    state.link.needPick = false;
    setPortState(state.autoReconnect ? "reconnecting" : "lost");
    renderLinkStatus();
    setMeasureState(state.autoReconnect ? "reconnecting" : "link lost");
    if (!state.autoReconnect) {
      log("Auto-reconnect is off — finishing with the rows collected so far.");
      state.measureStopRequested = true;
      if (wakeReconnect) wakeReconnect();
    }
  };

  const waitReconnect = (ms) => new Promise((resolve) => {
    if (state.measureStopRequested || !state.measuring || Date.now() >= stopAt || !state.autoReconnect) { resolve(); return; }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (wakeReconnect === finish) wakeReconnect = null;
      resolve();
    };
    const timer = setTimeout(finish, Math.max(0, Math.min(ms, stopAt - Date.now())));
    wakeReconnect = finish;
  });

  const abortRead = () => {
    try { reader?.cancel().catch(() => {}); } catch (_) {}
    if (wakeReconnect) wakeReconnect();
  };
  state.measureCancel = abortRead;
  // Wake the blocked read/wait at the wall-clock duration limit and on Stop.
  state.measureTimeout = setTimeout(abortRead, Math.max(0, stopAt - Date.now()));
  state.measureWake = () => { if (wakeReconnect) wakeReconnect(); };
  // navigator.serial events: connect wakes reconnect and offers the port;
  // disconnect cancels the read so the run enters the reconnect path.
  state.measureOnSerialConnect = (evPort) => {
    if (!state.measuring) return;
    if (evPort && !portMatchesDevice(evPort, dev) && !isFeatherPort(evPort)) return;
    if (evPort) connectHint = evPort;
    if (state.link.state === "reconnecting" && wakeReconnect) wakeReconnect();
  };
  state.measureOnSerialDisconnect = (evPort) => {
    if (!state.measuring) return;
    if (evPort && activePort && evPort !== activePort && !portMatchesDevice(evPort, dev)) return;
    try { reader?.cancel().catch(() => {}); } catch (_) {}
  };

  try {
    log("Measuring on the shared selected device (same row and port, no new port pick).");
    activePort = port;
    await openSerialPort(activePort);
    state.measurePort = activePort;
    try {
      const writer = activePort.writable.getWriter();
      await writer.write(new TextEncoder().encode("z\n")); // re-zero (sketch 02/03; SEN-01 ignores)
      writer.releaseLock();
      log("Sent re-zero (z) over serial (sketch 02/03; SEN-01 ignores it). Reading CSV lines…");
    } catch (e) {
      log("Warning: could not send re-zero, continuing: " + (e?.message || e));
    }
    reader = activePort.readable.pipeThrough(new TextDecoderStream()).getReader();
    setPortState("measuring");
    state.link.state = "connected";
    state.link.attempts = 0;
    renderLinkStatus();
    setMeasureState("measuring");

    while (state.measuring && !state.measureStopRequested && Date.now() < stopAt) {
      let lossReason = null;
      try {
        while (state.measuring && !state.measureStopRequested && Date.now() < stopAt) {
          const { value, done } = await reader.read();
          if (done) { lossReason = "stream closed"; break; }
          if (!value) continue;
          processChunk(value);
        }
      } catch (e) {
        lossReason = e?.message || e?.name || "read error";
      }
      if (state.measureStopRequested || !state.measuring || Date.now() >= stopAt) break;
      if (!lossReason) break;
      // Stream ended or failed before the selected duration: release, mark lost,
      // keep the wall clock running and retry the granted port with backoff.
      await releaseReader();
      markLost(lossReason);
      if (!state.autoReconnect || state.measureStopRequested || !state.measuring) break;
      let reopened = false;
      let delayIdx = 0;
      while (state.measuring && !state.measureStopRequested && state.autoReconnect && Date.now() < stopAt) {
        state.link.attempts++;
        renderLinkStatus();
        log(`Reconnect attempt ${state.link.attempts}: looking for the granted Feather port (VID 303a / PID 1001)…`);
        let candidate = null;
        if (connectHint) { candidate = connectHint; connectHint = null; }
        if (!candidate) { try { candidate = await findGrantedPortForDevice(dev); } catch (_) {} }
        if (!candidate) {
          if (!state.link.needPick) {
            state.link.needPick = true;
            log("Port not available to reopen automatically. If the board re-enumerated into a new port, stop this run, then press Select in the Device card and pick the Feather again. The run keeps its rows and finishes at the selected duration. The BMP585 sensor is firmware-owned — host reconnect cannot re-initialise it.");
          }
          renderLinkStatus();
        } else {
          try {
            activePort = candidate;
            dev.port = candidate;
            updateDeviceIdentityFromPort(dev, candidate);
            await openSerialPort(activePort);
            state.measurePort = activePort;
            reader = activePort.readable.pipeThrough(new TextDecoderStream()).getReader();
            state.link.state = "reconnected";
            state.link.needPick = false;
            state.measureReconnectCount++;
            const lostFor = state.measureLostAt ? Math.max(0, Date.now() - state.measureLostAt) : 0;
            state.measureLinkLostMs += lostFor;
            state.measureLostAt = 0;
            setPortState("measuring");
            renderLinkStatus();
            setMeasureState("measuring");
            syncActiveDevice();
            persistDevice();
            log(`Reconnected on attempt ${state.link.attempts} — reading into the same run (${state.trace.length} rows kept).`);
            reopened = true;
            break;
          } catch (e) {
            try { await closePort(activePort, null); } catch (_) {}
            activePort = null; state.measurePort = null; reader = null; dev.port = null;
            const nm = e?.name || "Error";
            if (nm === "NotAllowedError" || nm === "SecurityError" || nm === "NotFoundError") {
              state.link.needPick = true;
              log(`Reconnect refused by the browser (${nm}): this port needs a new user pick. Stop this run, then press Select in the Device card and choose the Feather; collected rows are kept and export stays available.`);
              renderLinkStatus();
            } else {
              log(`Reconnect attempt ${state.link.attempts} failed (${nm}: ${e?.message || e}).`);
            }
          }
        }
        if (reopened) break;
        await waitReconnect(RECONNECT_BACKOFF_MS[Math.min(delayIdx++, RECONNECT_BACKOFF_MS.length - 1)]);
      }
      if (!reopened) break;
    }
    if (state.link.state === "reconnecting" || state.link.state === "lost") {
      const lostFor = state.measureLostAt ? Math.max(0, Date.now() - state.measureLostAt) : 0;
      state.measureLinkLostMs += lostFor;
      state.measureLostAt = 0;
    }
    await releaseReader();
    if (state.measureStopRequested) log("Stop requested — serial port released; rows kept and the selected device row kept for the next Start.");
    else if (Date.now() >= stopAt) log("Selected duration reached — serial port released; rows kept.");
    setPortState("stopped");
    finishMeasure(test);
  } catch (e) {
    if (state.trace.length > 0 || state.measureFinished === false && state.measureStopRequested) {
      log("ERROR measuring: " + (e?.message || e) + " — finishing with the rows collected.");
      await releaseReader();
      setPortState("stopped");
      finishMeasure(test);
    } else {
      log(e?.name === "NotFoundError"
        ? "No serial port selected — measurement stopped."
        : e?.name === "InvalidStateError" && /open/i.test(e?.message || "")
          ? "ERROR starting measurement: the serial port is already open (another toiki tab, an unfinished close, or another program). Press × on the device row to release it, then Start again. Device kept."
          : "ERROR measuring: " + (e?.message || e));
      await releaseReader();
      setMeasureState(e?.name === "NotFoundError" ? "idle" : "error — see log");
      state.measuring = false;
      state.measureFinished = true;
      setPortState(activeDevice() ? "identified" : "disconnected");
      resolveMeasureDone();
    }
  } finally {
    clearTimeout(state.measureTimeout);
    state.measureTimeout = null;
    state.measureCancel = null;
    state.measureWake = null;
    state.measureOnSerialConnect = null;
    state.measureOnSerialDisconnect = null;
    state.measurePort = null;
    if (wakeReconnect) wakeReconnect();
    state.link.state = "idle";
    state.link.attempts = 0;
    state.link.needPick = false;
    if (!state.measureFinished) { state.measuring = false; state.measureFinished = true; resolveMeasureDone(); }
    renderLinkStatus();
  }
}

// ---------------------------------------------------------------- export (schema v3)
const HEADER_V3 = "schema,session_date,run_id,host,transport,endpoint,commit,pio,platform,unreported,stop,test_id,metric,kind,value,unit,verdict,evidence,source,bin_sha256,fw_version,hardware_build_id,result_id,components";
// Bin SHA for export: the last completed flash if one is known (kept across a
// page reload), else the valid .bin loaded in this tab, else marked unreported.
function binShaForExport() {
  if (state.lastFlash && state.lastFlash.sha256) return state.lastFlash.sha256;
  if (state.bin && state.bin.valid !== false && state.bin.sha256) return state.bin.sha256;
  return "";
}
function identity() {
  const commit = $("s-commit").value.trim();
  const pio = $("s-pio").value.trim();
  const platform = $("s-platform").value.trim();
  const fw = state.device?.fwVersion && state.device.fwVersion !== "unreported" ? state.device.fwVersion : "";
  const host = state.mode === "mock" ? "mock" : ($("s-host").value.trim() || "");
  const transport = transportValue();
  const endpoint = endpointValue();
  const binSha = binShaForExport();
  const build = hardwareBuildId();
  const comps = componentsExportValue();
  const unreported = [];
  if (!commit) unreported.push("commit");
  if (!pio) unreported.push("pio");
  if (!platform) unreported.push("platform");
  if (!binSha) unreported.push("bin_sha256");
  if (!fw) unreported.push("fw_version");
  if (!build) unreported.push("hardware_build_id");
  if (!comps) unreported.push("components");
  if (!host) unreported.push("host");
  if (endpoint === "unreported") unreported.push("endpoint");
  return {
    schema: String(SCHEMA_VERSION),
    session_date: sessionDate(),
    run_id: runId(),
    host: host || "unreported",
    transport,
    endpoint,
    commit: commit || "unreported",
    pio: pio || "unreported",
    platform: platform || "unreported",
    unreported: unreported.join(";"),
    unreported_fields: unreported,
    bin_sha256: binSha || "unreported",
    fw_version: fw || "unreported",
    hardware_build_id: build || "unreported",
    build_alias: buildAlias(),
    components: comps || "unreported",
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
    push("stop.verdict_reason", "text", stop.verdictReason || "", "");
    push("stop.measured", "text", stop.measured, "");
    push("stop.evidence", "text", ev, "");
    push("test.version", "text", TEST_VERSIONS[stop.test], "");
    const tn = (k, v, u) => push(k, "number", v, u, "", "trace");
    tn("trace.rows", m.rows, "count");
    tn("trace.bad_rows", m.bad_rows, "count");
    tn("trace.duration_s", fmt(m.duration_s, 3), "s");
    tn("trace.covered_s", fmt(m.covered_s ?? m.duration_s, 3), "s");
    tn("trace.host_elapsed_s", fmt(m.host_elapsed_s ?? m.duration_s, 3), "s");
    tn("trace.coverage_pct", fmt(m.coverage_pct ?? 0, 2), "%");
    tn("trace.rate_hz", fmt(m.rate_hz, 2), "Hz");
    if (m.expected_hz) { tn("trace.expected_rate_hz", fmt(m.expected_hz, 2), "Hz"); tn("trace.rate_discrepancy_pct", fmt(m.discrepancy_pct, 2), "%"); }
    tn("trace.gaps", m.gaps, "count");
    tn("trace.resets", m.resets ?? 0, "count");
    tn("trace.gap_max_ms", m.gap_max_ms ?? 0, "ms");
    tn("trace.link_lost", m.link_lost_count ?? 0, "count");
    tn("trace.link_reconnected", m.link_reconnected_count ?? 0, "count");
    tn("trace.link_lost_ms", m.link_lost_ms ?? 0, "ms");
    push("trace.quality", "text", m.data_warning ? `${m.data_warning}${m.quality ? ` (${m.quality})` : ""}` : (m.quality || "ok — no data gaps or timestamp resets"), "");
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
  const lines = [HEADER_V3];
  for (const r of rows) {
    lines.push([
      r.schema, r.session_date, r.run_id, r.host, r.transport, r.endpoint, r.commit, r.pio, r.platform, r.unreported,
      r.stop, r.test_id, r.metric, r.kind, r.value, r.unit, r.verdict, r.evidence,
      r.source, r.bin_sha256, r.fw_version, r.hardware_build_id, r.result_id, r.components,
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
  if (lines[0] !== HEADER_V3) problems.push("header does not match schema v3");
  const ids = new Set();
  for (let i = 1; i < lines.length; i++) {
    const f = parseCsvLine(lines[i]);
    if (f.length !== 24) { problems.push(`line ${i + 1}: ${f.length} fields, expected 24`); continue; }
    if (f[0] !== "3") problems.push(`line ${i + 1}: schema is ${f[0]}, expected 3`);
    if (!f[3]) problems.push(`line ${i + 1}: host missing`);
    if (!f[4] || !TRANSPORTS.includes(f[4])) problems.push(`line ${i + 1}: transport missing or unknown`);
    if (!f[5]) problems.push(`line ${i + 1}: endpoint missing`);
    if (!f[6]) problems.push(`line ${i + 1}: commit missing`);
    if (!f[7]) problems.push(`line ${i + 1}: pio missing`);
    if (!f[8]) problems.push(`line ${i + 1}: platform missing`);
    if (!f[19] || f[19] === "nofile") problems.push(`line ${i + 1}: bin_sha256 missing (use unreported)`);
    if (!f[20]) problems.push(`line ${i + 1}: fw_version missing`);
    if (!f[21]) problems.push(`line ${i + 1}: hardware_build_id missing (use unreported)`);
    if (!f[22]) problems.push(`line ${i + 1}: result_id missing`);
    if (!f[23] || (f[23] !== "unreported" && /^[A-Z]\d+(;[A-Z]\d+)*$/.test(f[23]))) problems.push(`line ${i + 1}: components missing or bare codes (use unreported)`);
    if (ids.has(f[22])) problems.push(`line ${i + 1}: duplicate result_id`);
    ids.add(f[22]);
  }
  return problems;
}
function traceCsv(stop) {
  const rows = stop ? stop.traceRows : state.trace;
  // host_ms is the host arrival time from Start to that row; it is added by
  // pass 11 and stays empty for rows recorded before it existed.
  const lines = ["t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc,tube_mm,vent_mm,host_ms"];
  for (const r of rows) {
    lines.push([r.t_ms, fmt(r.raw_hPa, 3), fmt(r.smoothed_hPa, 3), fmt(r.delta_hPa, 3), r.cc, r.tube_mm, r.vent_mm, r.host_ms ?? ""].join(","));
  }
  return lines.join("\n") + "\n";
}
function sessionJson() {
  const id = identity();
  const csvFile = sessionFileName();
  const jsonFile = sessionJsonName();
  return JSON.stringify({
    schema: SCHEMA_VERSION,
    session_id: state.sessionId,
    csv_file: csvFile,
    json_file: jsonFile,
    session: {
      ...id,
      note: $("s-note").value.trim(),
      mode: state.mode,
      unreported_fields: id.unreported_fields,
      files: { csv: csvFile, json: jsonFile, trace: state.stops.map((s) => s.traceFile) },
    },
    stops: state.stops.map((s) => ({
      test: s.test, version: TEST_VERSIONS[s.test], verdict: s.verdict,
      verdict_reason: s.verdictReason || "", measured: s.measured, metrics: s.metrics,
      quality_notes: s.qualityNotes || (s.metrics?.data_warning ? [s.metrics.data_warning + (s.metrics.quality ? ` (${s.metrics.quality})` : "")] : []),
      requested_duration_s: s.requestedS ?? null,
      trace_file: s.traceFile, tube_mm: s.tubeMm, vent_mm: s.ventMm, started_at: s.startedAt,
    })),
  }, null, 2);
}
function doExport(kind) {
  if (state.stops.length === 0) {
    log("ERROR: export needs at least one completed measurement.");
    return;
  }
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
  if (kind === "json") { download(sessionJsonName(), sessionJson(), "application/json"); log(`Exported ${sessionJsonName()} (JSON session record).`); }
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
  const cssHasRule = (re) => { try { return [...document.styleSheets].some((ss) => { try { return [...ss.cssRules].some((r) => re.test(r.selectorText || r.cssText || "")); } catch (_) { return false; } }); } catch (_) { return false; } };
  window.addEventListener("error", (e) => out.push("FAIL window error: " + e.message));
  try {
    ok("Real is the default mode (no Real/Mock slide)", state.mode === "serial" && !$("modeSwitch") && $("mockBtn").getAttribute("aria-pressed") === "false" && $("mockBtn").textContent.trim() === "Mock");
    $("s-host").value = ""; $("s-port").value = "";
    restoreSession({ "s-host": "mock", "s-port": "mock" });
    ok("saved mock host/port ignored in Real mode", $("s-host").value === "" && $("s-port").value === "", `host "${$("s-host").value}" port "${$("s-port").value}"`);
    restoreSession({ "s-hw": "CFG-001" });
    ok("legacy CFG-001 loads as A1;A2 alias, canonical id separate", componentsValue() === "A1;A2" && buildAlias() === "CFG-001" && hardwareBuildId() === "HW-5483+6413", `build ${hardwareBuildId()}, components ${componentsValue()}`);
    // serial CSV parser: all three sketch formats, headers, comments and bad lines
    const p2 = new SerialTraceParser(150, 0);
    ok("serial header t_ms,pa recognised", p2.parse("t_ms,pa").type === "header" && p2.format === "pa");
    const paRows = [];
    ["0,101325.00", "20,101325.20", "40,101328.00", "60,101325.00"].forEach((l) => {
      const r = p2.parse(l);
      if (r.type === "row") paRows.push(r.row);
    });
    ok("SEN-01 2-column rows parsed and converted to hPa",
      paRows.length === 4 && Math.abs(paRows[2].raw_hPa - 1013.28) < 1e-6 && paRows[2].delta_hPa > 0,
      `rows ${paRows.length}, delta ${fmt(paRows[2]?.delta_hPa)} hPa`);
    const p3 = new SerialTraceParser(150, 0);
    ok("sketch 5-column header recognised",
      p3.parse("t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc").type === "header" && p3.format === "sketch");
    const r5 = p3.parse("100,1013.25,1013.25,0.01,1");
    ok("sketch 03 5-column row parsed", r5.type === "row" && r5.row.cc === 1 && r5.row.t_ms === 100);
    const p7 = new SerialTraceParser(150, 0);
    const r7 = p7.parse("100,1013.25,1013.25,0.01,1,150,0");
    ok("sketch 02 7-column row parsed", r7.type === "row" && r7.row.t_ms === 100 && r7.row.tube_mm === 150);
    const pBad = new SerialTraceParser(150, 0);
    ok("6-column line and banner are rejected, not silently dropped",
      pBad.parse("100,1,2,3,4,5").type === "bad" && pBad.parse("SEN-01 bring-up").type === "bad");
    ok("comments and blank lines ignored",
      pBad.parse("# zero = 1013.25 hPa").type === "comment" && pBad.parse("   ").type === "comment");
    const mEmpty = computeMetrics([], 0);
    const oneRow = { t_ms: 0, raw_hPa: 1013.25, smoothed_hPa: 1013.25, delta_hPa: 0, cc: 0, tube_mm: 150, vent_mm: 0 };
    const mOne = computeMetrics([oneRow], 0);
    ok("empty/1-row M-02 trace is a FAIL, never a pass",
      verdictFor("M-02", mEmpty, [], DEFAULT_DURATION_S["M-02"]) === "fail" && verdictFor("M-02", mOne, [oneRow], DEFAULT_DURATION_S["M-02"]) === "fail");
    ok("empty M-03 trace is a FAIL", verdictFor("M-03", mEmpty, [], 10) === "fail");
    applyMode("mock", { logIt: false });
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
    setSelectedComponents(["A1", "A2", "A3"]);
    $("s-build-custom").value = "";
    refreshBuildPreview();
    ok("component selection builds canonical sorted stack id", hardwareBuildId() === "HW-5483+5880+6413" && componentsValue() === "A1;A3;A2", `${hardwareBuildId()} / ${componentsValue()}`);
    const chipEls = () => [...$("selectedComponents").querySelectorAll(".build-chip")];
    const chipTitles = chipEls().map((c) => c.title).join(" | ");
    const chipBefore = chipEls().map((c) => c.dataset.componentId).join(";");
    const chipX = chipEls().find((c) => c.dataset.componentId === "A2")?.querySelector(".chip-x");
    if (chipX) chipX.click();
    const afterRemove = componentsValue();
    const chipShapeOk = chipEls().every((c) => /manufacturer Adafruit, SKU \d+/.test(c.title) && !!c.querySelector(".build-chip-part") && c.querySelector(".chip-x")?.getAttribute("aria-label")?.startsWith("Remove "));
    ok("selected parts show as clearable chips; × removes only that part and titles show manufacturer + SKU", chipX && chipEls().length === 2 && afterRemove === "A1;A3" && hardwareBuildId() === "HW-5483+5880" && /Adafruit/.test(chipTitles) && /SKU 6413/.test(chipTitles) && chipShapeOk && !$("clearComponentsBtn").hidden, `chips ${chipBefore} → ${afterRemove} / ${chipTitles}`);
    setSelectedComponents(["A1", "A2", "A3"]); refreshBuildPreview();
    const chipTops3 = chipEls().map((c) => c.getBoundingClientRect().top).sort((a, b) => a - b);
    ok("chips sit in the selected block right after the table, one row each; Selected: none hides while chips exist", $("selectedComponents").closest(".hardware-stack") === document.querySelector(".hardware-stack") && $("selectedComponents").closest(".selected-block")?.previousElementSibling === document.querySelector(".component-table-wrap") && $("selectedComponents").closest(".selected-block")?.querySelector(".selected-line") === $("selectedComponents").closest(".selected-block")?.lastElementChild && !!$("componentFilter") && document.querySelectorAll('input[name="hw-component"]').length === 6 && chipEls().length === 3 && chipTops3.every((t, i) => i === 0 || t - chipTops3[i - 1] >= 25) && $("selectedNone").hidden && !$("clearComponentsBtn").hidden, `${chipEls().length} chips, tops ${chipTops3.map((t) => Math.round(t)).join("/")}`);
    ok("Backup button is normal-sized and carries no hardcoded 4 MB; the flash size sits in its underlined help", $("backupLabel").textContent === "Backup" && !/MB/.test($("backupBtn").textContent) && $("backupBtn").classList.contains("btn") && /4 MB/.test($("backupBtn").dataset.help) && /ESP32-S3 TFT Feather/.test($("backupBtn").dataset.help), $("backupBtn").dataset.help);
    setSelectedComponents([]); refreshBuildPreview();
    ok("backup help invents no size without hardware", $("backupLabel").textContent === "Backup" && !/MB/.test($("backupBtn").textContent) && !/\d+ MB/.test($("backupBtn").dataset.help), $("backupBtn").dataset.help);
    setSelectedComponents(["A1", "A2", "A3"]); refreshBuildPreview();
    ok("Backup/Flash and Select/Mock are normal-sized buttons inside their cards; the target box is embedded in the Firmware card", !$("backupBtn").closest(".flash-action-pair") && !$("flashBtn").closest(".flash-action-pair") && $("backupBtn").closest(".actions") === $("flashBtn").closest(".actions") && $("backupBtn").closest(".board-block") === $("dropzone").closest(".board-block") && $("flashTarget").closest(".board-block") === $("dropzone").closest(".board-block") && $("dropzone").closest(".board-block").querySelector(".board-title").textContent === "Firmware" && $("flashTarget").textContent.trim() === "Target: none — connect a device first." && ["backupBtn", "flashBtn", "connectBtn", "mockBtn"].every((id) => $(id).classList.contains("btn") && !$(id).closest(".flash-action-pair")), `target: ${$("flashTarget").textContent.trim()}`);
    computeSessionId();
    await mockFlash();
    ok("mock flash completes", true);
    const m02S = DEFAULT_DURATION_S["M-02"];
    state.trace = mockTrace("M-02", m02S, 150, 0);
    state.traceBadRows = 0;
    const m02 = computeMetrics(state.trace, 0);
    const v02 = verdictFor("M-02", m02, state.trace, m02S);
    state.stops.push({ test: "M-02", verdict: v02, measured: measuredText("M-02", m02), metrics: m02, traceFile: traceFileNameFor("M-02"), traceRows: state.trace.map((r) => ({ ...r })), startedAt: new Date().toISOString(), tubeMm: 150, ventMm: 0 });
    ok("M-02 verdict is pass", v02 === "pass", `p-p ${fmt(m02.pa_p2p / 100)} hPa`);
    ok("M-02 rate ~50 Hz", m02.rate_hz > 45 && m02.rate_hz < 55, `${fmt(m02.rate_hz, 1)} Hz`);
    const shortTrace = mockTrace("M-02", 12, 150, 0);
    const mShort = computeMetrics(shortTrace, 0);
    ok("M-02 stopped before the requested length fails", verdictFor("M-02", mShort, shortTrace, m02S) === "fail", `duration ${fmt(mShort.duration_s, 1)} s of ${m02S} s`);
    state.trace = mockTrace("M-03", 10, 150, 0);
    const m03 = computeMetrics(state.trace, 0);
    const v03 = verdictFor("M-03", m03, state.trace, 10);
    state.stops.push({ test: "M-03", verdict: v03, measured: measuredText("M-03", m03), metrics: m03, traceFile: traceFileNameFor("M-03"), traceRows: state.trace.map((r) => ({ ...r })), startedAt: new Date().toISOString(), tubeMm: 150, ventMm: 0 });
    ok("M-03 verdict is pass", v03 === "pass", `peak ${fmt(m03.pa_max / 100)} hPa, CC max ${m03.cc_max}`);
    ok("M-03 rise/fall computed", m03.rise_ms !== null && m03.fall_ms !== null, `rise ${m03.rise_ms} ms, fall ${m03.fall_ms} ms`);
    $("s-pio").value = "6.2.0"; $("s-platform").value = "9.0.0";
    refreshExportState();
    ok("unreported flag is explicit; fw_version stays listed until hello read-back", identity().commit === "abc1234" && identity().pio === "6.2.0" && identity().platform === "9.0.0" && identity().unreported_fields.join(";") === "fw_version" && !$("unreportedNote").hidden && /fw_version/.test($("unreportedNote").dataset.help || "") && /Export stays allowed/.test($("unreportedNote").dataset.help || "") && /Unreported fields marked: fw_version/.test($("exportHint").textContent), identity().unreported);
    $("s-commit").value = ""; $("s-pio").value = ""; $("s-platform").value = "";
    refreshExportState();
    ok("empty Commit/PlatformIO/platform are marked unreported, not hidden", identity().commit === "unreported" && identity().pio === "unreported" && identity().platform === "unreported" && ["commit", "pio", "platform", "fw_version"].every((f) => identity().unreported_fields.includes(f)) && /commit/.test($("unreportedNote").dataset.help || "") && /pio/.test($("unreportedNote").dataset.help || "") && /platform/.test($("unreportedNote").dataset.help || ""), identity().unreported);
    const warnProbe = document.createElement("span"); warnProbe.style.color = "var(--warn)"; document.body.appendChild(warnProbe);
    const warnColor = getComputedStyle(warnProbe).color; warnProbe.remove();
    ok("unreported flag is an amber warning control beside the Record heading, not a note under it", $("unreportedNote").tagName === "BUTTON" && $("unreportedNote").classList.contains("warn-help") && $("unreportedNote").closest("h3")?.textContent.includes("Record") && $("unreportedNote").closest(".area-record") === $("recordFields").closest(".area-record") && !!$("unreportedNote").querySelector("svg") && getComputedStyle($("unreportedNote")).color === warnColor && !document.querySelector(".unreported-note") && !$("unreportedNote").closest(".operator-note") && !actionDisabled($("dlCsvBtn")) === true, `icon color ${getComputedStyle($("unreportedNote")).color} = ${warnColor}, export allowed`);
    $("s-commit").value = "abc1234"; $("s-pio").value = "6.2.0"; $("s-platform").value = "9.0.0";
    refreshExportState();
    const { text, rows } = sessionCsv();
    const problems = validateCsv(text);
    ok("session CSV validates (v3, 24 cols, identity complete)", problems.length === 0, problems.slice(0, 3).join("; "));
    const csvCols = parseCsvLine(text.split("\n")[0]);
    ok("session CSV has readable components, transport, endpoint and unreported columns", csvCols.length === 24 && csvCols[4] === "transport" && csvCols[5] === "endpoint" && csvCols[9] === "unreported" && csvCols[23] === "components" && rows.every((r) => r.components === "ESP32-S3 TFT Feather (Adafruit 5483); STEMMA QT encoder (Adafruit 5880); BMP585 (Adafruit 6413)") && rows.every((r) => r.transport === "Mock" && r.endpoint === "mock" && r.unreported === "fw_version"), `cols ${csvCols.length}, components ${rows[0]?.components}`);
    ok("session CSV has rows for both stops", rows.length > 20, `${rows.length} rows`);
    const tc02 = traceCsv(state.stops[0]);
    const tc03 = traceCsv(state.stops[1]);
    ok("trace CSVs have header + samples (per stop)", tc02.split("\n").length > 300 && tc03.split("\n").length > 100, `M-02: ${tc02.split("\n").length - 2} samples, M-03: ${tc03.split("\n").length - 2} samples`);
    ok("each stop points at its own trace file", state.stops[0].traceFile !== state.stops[1].traceFile, `${state.stops[0].traceFile} vs ${state.stops[1].traceFile}`);
    $("s-note").value = "bench note";
    const j = JSON.parse(sessionJson());
    $("s-note").value = "";
    ok("session JSON parses, schema 3, logs its own JSON filename and carries the Session notes textarea value", j.schema === 3 && j.stops.length === 2 && j.json_file === j.session.files.json && /-mock\.json$/.test(j.json_file) && j.csv_file === j.session.files.csv && /-mock\.csv$/.test(j.csv_file) && j.session.note === "bench note", `csv ${j.csv_file} / json ${j.json_file} / note ${JSON.stringify(j.session.note)}`);
    ok("session JSON includes transport, endpoint, unreported flag and readable components", j.session.transport === "Mock" && j.session.endpoint === "mock" && j.session.unreported === "fw_version" && j.session.components === "ESP32-S3 TFT Feather (Adafruit 5483); STEMMA QT encoder (Adafruit 5880); BMP585 (Adafruit 6413)" && j.session.hardware_build_id === "HW-5483+5880+6413", `${j.session.hardware_build_id} / ${j.session.components}`);
    // in-page confirm: cancel then accept, no native dialog
    const cancelP = confirmInPage("Test?", ["line"], "Go");
    $("confirmNoBtn").click();
    ok("in-page confirm cancel resolves false", (await cancelP) === false && $("confirmPanel").hidden);
    const acceptP = confirmInPage("Test?", ["line"], "Go");
    $("confirmYesBtn").click();
    ok("in-page confirm accept resolves true", (await acceptP) === true && $("confirmPanel").hidden);
    ok("fuzzy filter matches subsequence", fuzzyMatch("bmp585", "a2 bmp585 adafruit 6413 sensor") && fuzzyMatch("feather", "esp32-s3 tft feather") && !fuzzyMatch("xyz", "bmp585"));
    $("componentFilter").value = "bmp5"; filterComponents();
    const visibleRows = [...document.querySelectorAll(".component-row")].filter((tr) => !tr.hidden);
    ok("component filter narrows table", visibleRows.length === 1 && visibleRows[0].textContent.includes("BMP585"), `${visibleRows.length} visible`);
    $("componentFilter").value = ""; filterComponents();
    setSelectedComponents(["A2", "A1"]); $("s-build-custom").value = "my alias"; refreshBuildPreview();
    ok("alias never overwrites canonical stack id", hardwareBuildId() === "HW-5483+6413" && buildAlias() === "my alias" && componentsValue() === "A1;A2", `${hardwareBuildId()} / ${buildAlias()}`);
    $("s-build-custom").value = "";
    const rc = rateCheck(50, 80);
    ok("rate discrepancy flagged >10%", rc.flagged && Math.abs(rc.discrepancy_pct + 37.5) < 0.01, `${fmt(rc.discrepancy_pct, 1)}%`);
    ok("rate within 10% not flagged", !rateCheck(76, 80).flagged);
    const mRate = computeMetrics(mockTrace("M-02", 10, 150, 0), 0, 80);
    ok("metrics carry expected vs actual rate", mRate.expected_hz === 80 && mRate.flagged, `actual ${fmt(mRate.rate_hz, 1)} Hz vs expected 80`);
    // Round 3 verdict gates: rate >10% off, short duration, gate reason in export.
    const trace15 = mockTrace("M-02", 15, 150, 0);
    const jRateOk = judgeMeasurement("M-02", computeMetrics(trace15, 0, 50), trace15, 15);
    const jRateBad = judgeMeasurement("M-02", computeMetrics(trace15, 0, 80), trace15, 15);
    ok("rate gate: 50 Hz measured vs 50 expected passes; vs 80 expected FAILs with reason", jRateOk.verdict === "pass" && jRateBad.verdict === "fail" && jRateBad.reasons.some((r) => /^rate:/.test(r) && /10% limit/.test(r)), `${jRateOk.verdict} / ${jRateBad.verdict}: ${jRateBad.reasons[0]}`);
    const j11pct = judgeMeasurement("M-02", computeMetrics(trace15, 0, 45), trace15, 15);
    ok("rate gate trips just over 10% (50 vs 45 Hz)", j11pct.verdict === "fail" && j11pct.reasons.some((r) => /^rate:/.test(r)), j11pct.reasons[0] || "");
    const trace12s = mockTrace("M-02", 12, 150, 0);
    const jShortGate = judgeMeasurement("M-02", computeMetrics(trace12s, 0, 50), trace12s, 15);
    ok("duration gate: 12 s of selected 15 s FAILs (no 80% shortcut) with reason", jShortGate.verdict === "fail" && jShortGate.reasons.some((r) => /^duration:/.test(r) && /15 s/.test(r)), jShortGate.reasons[0] || "");
    const trace14s = mockTrace("M-02", 14, 150, 0);
    const jShortOne = judgeMeasurement("M-02", computeMetrics(trace14s, 0, 50), trace14s, 15);
    ok("duration gate: 14 s of selected 15 s FAILs", jShortOne.verdict === "fail" && jShortOne.reasons.some((r) => /^duration:/.test(r)), jShortOne.reasons[0] || "");
    const mGate = computeMetrics(trace15, 0, 80);
    const jGate = judgeMeasurement("M-02", mGate, trace15, 15);
    state.stops.push({ test: "M-02", verdict: jGate.verdict, verdictReason: jGate.reasons.join("; "), measured: measuredText("M-02", mGate), metrics: mGate, traceFile: "gate-trace.csv", traceRows: [], startedAt: new Date().toISOString(), tubeMm: 150, ventMm: 0 });
    const gateExport = sessionCsv();
    state.stops.pop();
    const gv = gateExport.rows.find((r) => r.stop === "2" && r.metric === "stop.verdict");
    const gr = gateExport.rows.find((r) => r.stop === "2" && r.metric === "stop.verdict_reason");
    ok("gate FAIL shows FAIL + reason in the export", !!gv && gv.value === "fail" && !!gr && /^rate:/.test(gr.value) && /10% limit/.test(gr.value), gr?.value || "missing");
    const pickerRows = [...document.querySelectorAll(".component-row")];
    ok("picker lists the six owned BOM parts only (no 4503/4692/SDP, no accessories)", buildComponents.length === 6 && buildComponents.map((c) => c.component_id).join(";") === "A1;A2;A3;A4;A5;A6" && buildComponents.map((c) => c.part).join("|") === "Adafruit 5483|Adafruit 6413|Adafruit 5880|Adafruit 6573|Adafruit 5625|Adafruit 258" && pickerRows.length === 6 && !/4503|4692|SDP3|Sensirion/i.test(pickerRows.map((r) => r.textContent).join(" ")) && !/knob|cable/i.test(pickerRows.map((r) => r.textContent).join(" ")) && /LSM6DSOW/.test(pickerRows.map((r) => r.textContent).join(" ")), buildComponents.map((c) => c.component_id).join(";"));
    ok("major section headings are Device/Session/Data; Device cards are Firmware/Device/Setup Help", ["flash", "session", "data"].map((id) => $(id).querySelector(":scope > summary .panel-title").textContent.trim()).join("/") === "Device/Session/Data" && [...document.querySelectorAll("#firmwareGrid .board-title")].map((e) => e.textContent.trim()).join("/") === "Firmware/Device/Setup Help" && ["measure", "export", "logPanel"].map((id) => $(id).querySelector(":scope > summary .panel-title").textContent.trim()).join("/") === "Monitor/Export/Debugging", ["flash", "session", "data"].map((id) => $(id).querySelector(":scope > summary .panel-title").textContent.trim()).join("/"));
    ok("Select and Mock are normal buttons in the Device card; no separate Mode row", $("connectBtn").closest(".board-block") === $("devEmpty").closest(".board-block") && $("mockBtn").closest(".board-block") === $("devEmpty").closest(".board-block") && !document.querySelector(".mode-row") && !$("connectPrep") && !!$("setupHelpBtn") && $("setupHelpBtn").textContent.trim() === "?" && $("connectBtn").textContent.trim() === "Select" && $("mockBtn").textContent.trim() === "Mock" && $("connectBtn").classList.contains("btn"));
    const gridIds = ["firmwareGrid", "sessionGrid", "dataGrid"];
    const gridCols = gridIds.map((id) => getComputedStyle($(id)).gridTemplateColumns);
    const gridSel = { firmwareGrid: [".area-image", ".area-devices", ".area-info"], sessionGrid: [".area-hardware", ".area-identity", ".area-record"], dataGrid: [".area-monitor", ".area-export", ".area-debug"] };
    const colRects = (i) => gridIds.map((id) => { const r = $(id).querySelector(gridSel[id][i]).getBoundingClientRect(); return { l: +r.left.toFixed(1), w: +r.width.toFixed(1) }; });
    const cols3 = [0, 1, 2].map(colRects);
    const trackN = gridCols[0].split(" ").length;
    const sharedRule = (() => { for (const ss of document.styleSheets) { try { for (const r of ss.cssRules) if (r.selectorText === ".group-grid" && /1\.2fr/.test(r.style.gridTemplateColumns || "")) return true; } catch (_) {} } return false; })();
    const sharedTracks = sharedRule && gridCols.every((s) => s === gridCols[0]);
    const sameEdges = cols3.every((c) => c.every((r) => Math.abs(r.l - c[0].l) <= 0.6 && Math.abs(r.w - c[0].w) <= 0.6));
    const threeUpOk = innerWidth < 900 || (trackN === 3 && sameEdges && cols3[1][0].w > cols3[0][0].w && Math.abs(cols3[0][0].w - cols3[2][0].w) <= 0.6);
    ok("all three sections share one column template and line up on the same vertical column edges (3 columns at 900 px)", sharedTracks && threeUpOk, `${innerWidth}px: ${gridCols[0]} | left ${cols3[0].map((r) => Math.round(r.l)).join("/")} | widths ${cols3.map((c) => c.map((r) => Math.round(r.w)).join("+")).join(" | ")}`);
    const setupInfo = $("firmwareGrid").querySelector(".area-info");
    const setupParas = [...setupInfo.querySelectorAll(".mode-info-text")];
    ok("Setup Help starts with the Steps line, then Download mode, with the transport (?) in its header", setupInfo.querySelector(".board-title").textContent.trim() === "Setup Help" && /^Steps: put the board in download mode, press Select, then pick a \.bin and flash\.$/.test(setupParas[0].textContent.trim().replace(/\s+/g, " ")) && /^Download mode:/.test(setupParas[1].textContent.trim()) && /To update the device's image/.test(setupInfo.textContent) && !!setupInfo.querySelector("kbd") && setupInfo.querySelectorAll(".board-head .help").length === 1 && !document.querySelector(".prep, #connectPrep, #prepMock"), setupParas.map((p) => p.textContent.trim().slice(0, 22)).join(" | "));
    ok("Session cards are Hardware build, Identity and Record in one grid; Session notes moved to Export", [...$("sessionGrid").children].map((d) => ["area-hardware", "area-identity", "area-record"].find((a) => d.classList.contains(a))).join("/") === "area-hardware/area-identity/area-record" && ["hardware", "identity", "record"].every((a) => getComputedStyle($("sessionGrid")).gridTemplateAreas.includes(a)) && !/notes/.test(getComputedStyle($("sessionGrid")).gridTemplateAreas) && !document.querySelector(".area-notes"), getComputedStyle($("sessionGrid")).gridTemplateAreas);
    const recLines = [...$("recordFields").querySelectorAll(".record-line")];
    const expSubs = [...$("export").querySelectorAll(".export-body > .sub-block")];
    ok("Record puts each populated field on its own line; Session notes is the first Export sub-block, Export output the second", recLines.length === 7 && ["Canonical:", "Alias:", "Session id:", "File:", "JSON:", "Transport:", "Endpoint:"].every((t, i) => recLines[i].textContent.trim().startsWith(t)) && $("s-note").tagName === "TEXTAREA" && !!$("s-note").closest(".notes-block") && !$("session").contains($("s-note")) && expSubs.length === 2 && expSubs[0].classList.contains("notes-block") && expSubs[1].classList.contains("output-block") && expSubs[0].contains($("s-note")) && expSubs[1].contains($("exportBuildPreview")) && expSubs[0].querySelector(".sub-title").textContent.trim() === "Session notes" && expSubs[1].querySelector(".sub-title").textContent.trim() === "Export output" && /Endpoint:/.test($("recordFields").querySelector(".record-populated")?.lastElementChild.textContent || ""), `${recLines.length} lines, subs ${expSubs.length}`);
    ok("Firmware group is Firmware (1), Device (2), Setup Help (3) with no helper strip above the cards", (() => {
      const g = $("firmwareGrid"); const kids = [...g.children];
      const areas = getComputedStyle(g).gridTemplateAreas;
      return $("flash").compareDocumentPosition($("session")) & Node.DOCUMENT_POSITION_FOLLOWING && !document.querySelector(".prep, #connectPrep, #prepMock") && g.querySelectorAll(":scope > .board-block").length === 3 && kids.length === 3 && kids[0].classList.contains("area-image") && kids[1].classList.contains("area-devices") && kids[2].classList.contains("area-info") && ($("dropzone").compareDocumentPosition($("connectBtn")) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && /^Steps:/.test(kids[2].querySelector(".mode-info-text").textContent.trim()) && /Download mode:/.test(kids[2].textContent) && !!kids[2].querySelector("kbd") && ["image", "devices", "help"].every((a) => areas.includes(a));
    })(), getComputedStyle($("firmwareGrid")).gridTemplateAreas);
    ok("Data group order is Monitor, Export, Debugging in one grid with named areas", [...$("dataGrid").children].map((d) => d.id).join("/") === "measure/export/logPanel" && ["monitor", "export", "debug"].every((a) => getComputedStyle($("dataGrid")).gridTemplateAreas.includes(a)) && !document.querySelector(".bottom-grid, .side-stack"), getComputedStyle($("dataGrid")).gridTemplateAreas);
    const dataSums = ["measure", "export", "logPanel"].map((id) => $(id).querySelector(":scope > summary"));
    const dataBodies = ["measure", "export", "logPanel"].map((id) => $(id).querySelector(":scope > .panel-body"));
    ok("Data cards share one header height and body padding", dataSums.every((s) => Math.abs(s.getBoundingClientRect().height - dataSums[0].getBoundingClientRect().height) <= 1) && dataBodies.every((b) => getComputedStyle(b).padding === getComputedStyle(dataBodies[0]).padding), `header ${dataSums.map((s) => Math.round(s.getBoundingClientRect().height)).join("/")}px`);
    const mediaRuleSelectors = (cond) => {
      const sels = [];
      for (const ss of document.styleSheets) {
        try {
          for (const r of ss.cssRules) {
            if (r.type === CSSRule.MEDIA_RULE && r.conditionText.replace(/\s+/g, " ") === cond) {
              for (const x of r.cssRules) if (x.selectorText) x.selectorText.split(",").forEach((s) => sels.push(s.trim()));
            }
          }
        } catch (_) {}
      }
      return sels;
    };
    const mediaCss = (cond) => {
      let s = "";
      for (const ss of document.styleSheets) {
        try {
          for (const r of ss.cssRules) {
            if (r.type === CSSRule.MEDIA_RULE && r.conditionText.replace(/\s+/g, " ") === cond) s += r.cssText + "\n";
          }
        } catch (_) {}
      }
      return s;
    };
    const wideSel = mediaRuleSelectors("(max-width: 899px)"), narrowSel = mediaRuleSelectors("(max-width: 699px)");
    const wideCss = mediaCss("(max-width: 899px)");
    const interimOk = /image devices/.test(wideCss) && /help help/.test(wideCss) && /hardware identity/.test(wideCss) && /record record/.test(wideCss) && /monitor export/.test(wideCss) && /debug debug/.test(wideCss) && /\.group-grid\s*\{[^}]*grid-template-columns/.test(wideCss);
    const hasContainerRule = [...document.styleSheets].some((ss) => { try { return [...ss.cssRules].some((r) => /@container/.test(r.cssText)); } catch (_) { return false; } });
    ok("all three groups collapse at the same page-width triggers (3 columns at 900 px; interim 700-899 px; 1 column below 700 px) with no container queries", [".firmware-grid", ".session-grid", ".data-grid"].every((s) => wideSel.includes(s) && narrowSel.includes(s)) && cssHasRule(/grid-template-areas/) && !hasContainerRule && interimOk && (innerWidth < 900 || trackN === 3), `interim: ${interimOk} | 899: ${wideSel.filter((s) => /grid$/.test(s)).join(" ")} | 699: ${narrowSel.filter((s) => /grid$/.test(s)).join(" ")}`);
    ok("cancel hidden until flashing", $("cancelFlashBtn").hidden);
    ok("section hints are hover helpers, not inline", !document.querySelector(".panel-hint") && document.querySelectorAll(".panel-title[data-help]").length === 6);
    ok("Monitor notes moved into a (?) helper", !$("measure").querySelector("details.field-note") && /Re-zero/.test($("measureNotesHelp").dataset.help || ""));
    ok("monitor fields use min-content labels with padding (Data Rate)", ["Duration (s)", "Tube (mm)", "Vent", "Data Rate"].every((t) => [...document.querySelectorAll("#measure .monitor-fields .field > span")].some((s) => s.textContent.trim() === t)) && !/Sample-polling rate/.test($("measure").textContent) && [...document.querySelectorAll("#measure .monitor-fields .field")].every((f) => getComputedStyle(f).display === "grid" && getComputedStyle(f).gridTemplateColumns.split(" ").length === 2));
    const mfNoOverlap = [...document.querySelectorAll("#measure .monitor-fields .field")].every((f) => {
      const sp = f.querySelector(":scope > span"); const ctl = f.querySelector("input, select");
      if (!sp || !ctl) return false;
      const sr = sp.getBoundingClientRect(), cr = ctl.getBoundingClientRect();
      return sp.scrollWidth <= sp.clientWidth + 1 && sr.right <= cr.left + 0.5;
    });
    ok("monitor labels and fields do not overlap or truncate", mfNoOverlap);
    ok("exactly one interactive Test select", document.querySelectorAll("select#m-test").length === 1 && document.querySelectorAll(".monitor-fields .test-field").length === 1 && $("m-test").tagName === "SELECT" && $("m-test").options.length === 2);
    const testSel = $("m-test");
    const starterDurOk = DEFAULT_DURATION_S["M-02"] === 15 && DEFAULT_DURATION_S["M-03"] === 10 && testSel.options[0].textContent.includes("(15 s)") && !/60 s/.test(testSel.options[0].textContent) && $("m-duration").min === "2" && $("m-duration").max === "300";
    testSel.value = "M-03"; testSel.dispatchEvent(new Event("change"));
    const testChanged = $("m-duration").value === "10";
    testSel.value = "M-02"; testSel.dispatchEvent(new Event("change"));
    const m02Default = $("m-duration").value;
    $("m-duration").value = "42";
    testSel.value = "M-03"; testSel.dispatchEvent(new Event("change"));
    testSel.value = "M-02"; testSel.dispatchEvent(new Event("change"));
    ok("Test select sets the starter duration: M-02 at-rest null 15 s (was 60 s), M-03 10 s; the field stays editable", starterDurOk && testChanged && m02Default === "15" && $("m-duration").value === "15", `M-02 starter ${m02Default} s, M-03 10 s`);
    updateRateHelper(50);
    ok("rate helper shows expected and measured Hz", $("rateExpected").textContent === "100" && $("rateMeasured").textContent === "50.0", `expected ${$("rateExpected").textContent} Hz, measured ${$("rateMeasured").textContent} Hz`);
    // ---- Round 9: banner, 100 Hz default, timestamp reset/gaps, raw lines, export without a bin, port handoff
    ok("after-flash banner check accepts SEN-01 bring-up and Custom Controller",
      detectBanner("=== Custom Controller — 02 BMP585 breath ===") === "Custom Controller" &&
      detectBanner("ESP-ROM:esp32s3\nI (312) boot: SEN-01 bring-up v1.0\n# zero = 1013.00 hPa") === "SEN-01 bring-up" &&
      detectBanner("some unknown text") === null && SUPPORTED_BANNERS.length === 2,
      SUPPORTED_BANNERS.map((b) => b.name).join(", "));
    ok("Data Rate defaults to 100 Hz (fixed SEN-01 rate) and stays editable",
      DEFAULT_EXPECTED_RATE === 100 && $("m-expected-rate").value === "100" && $("rateExpected").textContent === "100" && !$("m-expected-rate").disabled && $("m-expected-rate").type === "number",
      `value ${$("m-expected-rate").value}`);
    const rows100 = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ t_ms: from + i * 10, raw_hPa: 1013.25, smoothed_hPa: 1013.25, delta_hPa: 0.005 * Math.sin(i), cc: 0, tube_mm: 150, vent_mm: 0 }));
    const clean100 = rows100(1501);
    const mClean = computeMetrics(clean100, 0, 100);
    const jClean = judgeMeasurement("M-02", mClean, clean100, 15);
    ok("100 Hz 15 s M-02 trace passes at expected 100 Hz; bad rows alone do not fail a run",
      jClean.verdict === "pass" && Math.abs(mClean.duration_s - 15.01) < 0.02 && Math.abs(mClean.rate_hz - 100) < 0.01 && mClean.resets === 0 && mClean.gaps === 0 && judgeMeasurement("M-02", computeMetrics(clean100, 7, 100), clean100, 15).verdict === "pass",
      `${jClean.verdict}, ${mClean.rows} rows, ${fmt(mClean.duration_s, 2)} s, ${fmt(mClean.rate_hz, 1)} Hz`);
    const resetRows = [...rows100(750), ...rows100(750)]; // millis() restarts at 0 mid-run (board reset)
    const mReset = computeMetrics(resetRows, 0, 100);
    const jReset = judgeMeasurement("M-02", mReset, resetRows, 15);
    const rReset = jReset.reasons.join("; ");
    ok("timestamp reset keeps both segments: positive covered duration, rate 100, reset noted separately and FAIL with data-quality warning (never 'no usable samples')",
      resetRows.length === 1500 && mReset.resets === 1 && mReset.segments === 2 && Math.abs(mReset.duration_s - 15.0) < 0.02 && Math.abs(mReset.rate_hz - 100) < 0.01 && mReset.data_warning.includes("data dropout or board reset during run; possible cable, USB or power glitch") && jReset.verdict === "fail" && /^data quality:/.test(jReset.reasons[0]) && !/no usable samples/.test(rReset) && !/no usable samples/.test(measuredText("M-02", mReset)) && jReset.quality.length === 1 && /reset .*x1/.test(mReset.quality),
      `${jReset.verdict}: ${rReset.slice(0, 110)}`);
    const gapRows = [...rows100(100), ...rows100(100, 2000)];
    const mGap = computeMetrics(gapRows, 0, 100);
    const jGap = judgeMeasurement("M-02", mGap, gapRows, 15);
    ok("data gap inside a segment is counted (longest gap ms) and FAILs with the data-quality warning",
      mGap.resets === 0 && mGap.gaps === 1 && mGap.gap_max_ms === 1010 && jGap.verdict === "fail" && jGap.reasons.some((r) => /^data quality:/.test(r) && /longest 1010 ms/.test(r)),
      `gaps ${mGap.gaps}, max ${mGap.gap_max_ms} ms, ${jGap.reasons[0]}`);
    const mCov = computeMetrics(resetRows, 0, 100, 15.1);
    const mCovClean = computeMetrics(clean100, 0, 100, 15.0);
    ok("host-time coverage grades completeness without changing the verdict: reset run 15.0 s covered of 15.1 s host time ≈ 99.3% (still FAIL), clean 15 s run ≈ 100%",
      Math.abs(mCov.covered_s - 15.0) < 0.02 && mCov.host_elapsed_s === 15.1 && Math.abs(mCov.coverage_pct - 99.34) < 0.02 && mCov.coverage_pct < 100 && judgeMeasurement("M-02", mCov, resetRows, 15).verdict === "fail" && mCov.resets === 1 && mCov.gap_max_ms === 0 && mCovClean.coverage_pct >= 99.9 && mCovClean.coverage_pct <= 100 && judgeMeasurement("M-02", mCovClean, clean100, 15).verdict === "pass",
      `reset coverage ${fmt(mCov.coverage_pct, 2)}% (${fmt(mCov.covered_s, 2)} of ${mCov.host_elapsed_s} s), clean ${fmt(mCovClean.coverage_pct, 2)}%`);
    const liveTraceBak = state.trace, liveWallBak = state.measureStartWall, liveReqBak = state.measureRequestedS;
    state.trace = resetRows; state.measureStartWall = Date.now() - 5000; state.measureRequestedS = 15;
    liveUpdate();
    const liveTText = $("liveT").textContent;
    state.trace = liveTraceBak; state.measureStartWall = liveWallBak; state.measureRequestedS = liveReqBak;
    liveUpdate();
    ok("elapsed timer never goes negative after a timestamp reset (wall clock, clamped 0..duration)",
      parseFloat(liveTText) >= 4.8 && parseFloat(liveTText) <= 5.2 && !/-/.test(liveTText), liveTText);
    // Changing Data Rate recomputes the last verdict from the stored trace (no stale verdict).
    const staleTrace = rows100(1501);
    rateBak: {
      const rateEl = $("m-expected-rate");
      const rateBakVal = rateEl.value;
      const stopsBak = state.stops.length;
      const mStale = computeMetrics(staleTrace, 0, 200);
      const jStale = judgeMeasurement("M-02", mStale, staleTrace, 15);
      state.stops.push({ test: "M-02", verdict: jStale.verdict, verdictReason: jStale.reasons.join("; "), measured: measuredText("M-02", mStale), metrics: mStale, traceFile: "rate-test.csv", traceRows: staleTrace, startedAt: new Date().toISOString(), tubeMm: 150, ventMm: 0, requestedS: 15, traceBadRows: 0 });
      liveshownBak: {
        const shownBak = state.metricsShownFor; state.metricsShownFor = state.stops[state.stops.length - 1];
        const before = state.stops[state.stops.length - 1].verdict;
        rateEl.value = "100"; rateEl.dispatchEvent(new Event("input"));
        const after100 = state.stops[state.stops.length - 1].verdict === "pass" && state.stops[state.stops.length - 1].verdictReason === "" && $("mVerdict").textContent === "PASS";
        rateEl.value = "200"; rateEl.dispatchEvent(new Event("input"));
        const back200 = state.stops[state.stops.length - 1].verdict === "fail" && /^rate:/.test(state.stops[state.stops.length - 1].verdictReason) && $("mVerdict").textContent === "FAIL";
        ok("changing Data Rate recomputes the last verdict from the stored trace (200 fails, 100 passes at 100 Hz, back to 200 fails)", before === "fail" && after100 && back200, `${before} → ${after100} → ${back200}`);
        state.stops.splice(stopsBak);
        state.metricsShownFor = shownBak;
        state.trace = staleTrace; state.measureRequestedS = 15; renderMetrics(state.stops[stopsBak - 1] || state.stops[state.stops.length - 1]);
        rateEl.value = rateBakVal; updateRateHelper();
      }
    }
    // Raw serial view: boot, # diagnostics, bad lines and valid rows, all kept.
    const rawBak = state.rawLines, rawDropBak = state.rawDropped, logBak = state.logText, showBak = state.showRaw;
    state.rawLines = []; state.rawDropped = 0;
    recordRawLine("ESP-ROM:esp32s3-20210327");
    recordRawLine("# no sample for 2 s");
    recordRawLine("254");
    recordRawLine("100,1,2,3,4,5");
    recordRawLine("0,101325.00");
    const rawKinds = state.rawLines.map((l) => l.kind).join(",");
    $("rawToggleBtn").click();
    const rawShown = state.showRaw && $("rawToggleBtn").getAttribute("aria-pressed") === "true" && ["ESP-ROM:esp32s3-20210327", "# no sample for 2 s", "254", "100,1,2,3,4,5", "0,101325.00"].every((s) => $("log").textContent.includes(s)) && /Raw serial lines: 5/.test($("log").textContent) && /\[diag\] # no sample for 2 s/.test($("log").textContent);
    $("rawToggleBtn").click();
    const rawHidden = !state.showRaw && $("log").textContent === state.logText;
    state.rawLines = rawBak; state.rawDropped = rawDropBak; state.showRaw = showBak; state.logText = logBak; renderLog();
    ok("Raw serial toggle shows boot, # diagnostic and bad lines plus rows (not just the first 3 bad lines), and toggles back to the page log",
      rawKinds === "boot,diag,bad,bad,row" && rawShown && rawHidden, `kinds ${rawKinds}, shown ${rawShown}, back ${rawHidden}`);
    // Port handoff / Stop state with a fake WebSerial port.
    class FakePort {
      constructor() { this.readable = null; this.writable = null; this.opens = 0; this.closes = 0; this.failNext = false; }
      async open() {
        if (this.failNext) { this.failNext = false; const e = new Error("The port is already open."); e.name = "InvalidStateError"; throw e; }
        if (this.readable || this.writable) { const e = new Error("The port is already open."); e.name = "InvalidStateError"; throw e; }
        this.opens++; this.readable = { locked: false }; this.writable = { locked: false };
      }
      async close() { this.closes++; this.readable = null; this.writable = null; }
    }
    const fp = new FakePort();
    fp.readable = { locked: false }; fp.writable = { locked: false }; // stale open port left by a loader release / Stop
    const fpOpen1 = await openSerialPort(fp);
    const fpOk1 = fpOpen1 && isPortOpen(fp) && fp.opens === 1;
    const fpClosed1 = await closePort(fp, null);
    const fpOk2 = fpClosed1 && !isPortOpen(fp);
    fp.failNext = true;
    const fpOpen2 = await openSerialPort(fp);
    const fpOk3 = fpOpen2 && isPortOpen(fp) && fp.opens === 2 && !fp.failNext;
    const fpClosed2 = await closePort(fp, null);
    const fpOpen3 = await openSerialPort(fp);
    const fpOk4 = fpClosed2 && fpOpen3 && isPortOpen(fp) && fp.opens === 3;
    await closePort(fp, null);
    ok("port handoff: a stale open port is closed before open, Stop close releases it, the next Start opens cleanly, and 'already open' is retried",
      fpOk1 && fpOk2 && fpOk3 && fpOk4 && !isPortOpen(fp), `opens ${fp.opens}, closes ${fp.closes}`);
    // Pass 10: Espressif USB-JTAG reset lines cleared right after open and before close; guarded.
    const sigEvents = [];
    class JtagPort extends FakePort {
      constructor() { super(); this.throwSignals = false; }
      getInfo() { return { usbVendorId: 0x303a, usbProductId: 0x1001 }; }
      async open(...a) { const r = await super.open(...a); sigEvents.push("open"); return r; }
      async close() { sigEvents.push("close"); return super.close(); }
      async setSignals(s) { sigEvents.push(`signals:rts=${s.requestToSend},dtr=${s.dataTerminalReady}`); if (this.throwSignals) throw new Error("setSignals failed"); }
    }
    const jp = new JtagPort();
    await openSerialPort(jp);
    const jOpenSig = sigEvents.join("|") === "open|signals:rts=false,dtr=false";
    sigEvents.length = 0;
    await closePort(jp, null);
    const jCloseSig = sigEvents.join("|") === "signals:rts=false,dtr=false|close" && !isPortOpen(jp);
    const other = new FakePort(); other.getInfo = () => ({ usbVendorId: 0x303a, usbProductId: 0x1000 });
    let otherSig = 0; other.setSignals = async () => { otherSig++; };
    await openSerialPort(other); await closePort(other, null);
    const jp2 = new JtagPort(); jp2.throwSignals = true; jp2.readable = { locked: false }; jp2.writable = { locked: false };
    const warnBefore = state.logText.length;
    const jpClosed = await closePort(jp2, null);
    const jpWarn = /could not clear RTS\/DTR before closing the port/.test(state.logText.slice(warnBefore)) && jpClosed && !isPortOpen(jp2);
    ok("Espressif USB-JTAG (303a:1001): RTS then DTR cleared right after open and before close; other USB IDs untouched; a setSignals error is logged and close continues",
      jOpenSig && jCloseSig && otherSig === 0 && jpWarn, `open ${jOpenSig}, close ${jCloseSig}, other signals ${otherSig}, guard ${jpWarn}`);
    // Export after reload without a .bin or build id: partial/failed run stays exportable, missing metadata marked.
    const runsBak = localStorage.getItem("toiki-runs"), lastFlashBak = localStorage.getItem("toiki-last-flash");
    const svBin = state.bin, svLast = state.lastFlash, svIds = selectedComponentIds(), svCommit = $("s-commit").value, svPio = $("s-pio").value, svPlat = $("s-platform").value, svHost = $("s-host").value;
    const stopsBakR9 = state.stops.length;
    state.lastFlash = { name: "firmware-abc1234-merged.bin", sha256: "a".repeat(64), at: "" };
    state.bin = null;
    refreshExportState();
    const carrySha = identity().bin_sha256 === "a".repeat(64) && !identity().unreported_fields.includes("bin_sha256");
    state.lastFlash = null; state.bin = null; setSelectedComponents([]); refreshBuildPreview();
    $("s-commit").value = ""; $("s-pio").value = ""; $("s-platform").value = ""; $("s-host").value = "";
    const jCov = judgeMeasurement("M-02", mCov, resetRows, 15);
    const partialStop = { test: "M-02", verdict: jCov.verdict, verdictReason: jCov.reasons.join("; "), measured: measuredText("M-02", mCov), metrics: mCov, traceFile: traceFileNameFor("M-02"), traceRows: resetRows, startedAt: new Date().toISOString(), tubeMm: 150, ventMm: 0, requestedS: 15, traceBadRows: 0, hostElapsedS: 15.1, qualityNotes: jCov.quality };
    state.stops.push(partialStop); state.metricsShownFor = partialStop; renderMetrics(partialStop);
    const partQualityText = $("mQuality").textContent;
    refreshExportState();
    const expEnabled = !actionDisabled($("dlCsvBtn")) && !actionDisabled($("dlTraceBtn")) && !actionDisabled($("dlJsonBtn")) && !actionDisabled($("copyCsvBtn")) && !actionDisabled($("exportMenuBtn"));
    const partId = identity();
    const partCsv = sessionCsv();
    const partProblems = validateCsv(partCsv.text);
    const partStopId = String(stopsBakR9);
    const partRow = (metric) => partCsv.rows.find((r) => r.stop === partStopId && r.metric === metric);
    const partCovOk = /coverage 99\.3% \(15\.0 s of 15\.1 s\)/.test(partQualityText) && /resets 1/.test(partQualityText) && /longest gap 0 ms/.test(partQualityText) && /data dropout or board reset/.test(partQualityText) && partRow("trace.covered_s")?.value === "15.000" && partRow("trace.covered_s")?.unit === "s" && partRow("trace.host_elapsed_s")?.value === "15.100" && partRow("trace.coverage_pct")?.value === "99.34" && partRow("trace.coverage_pct")?.unit === "%";
    const partOk = expEnabled && carrySha && partProblems.length === 0 && partCovOk && partId.bin_sha256 === "unreported" && partId.hardware_build_id === "unreported" && partId.components === "unreported" && ["bin_sha256", "hardware_build_id", "components"].every((f) => partId.unreported_fields.includes(f)) && partCsv.rows.every((r) => r.bin_sha256 === "unreported" && r.hardware_build_id === "unreported" && r.components === "unreported") && partRow("stop.verdict")?.value === "fail" && /data dropout or board reset/.test(partRow("trace.quality")?.value || "") && partRow("trace.resets")?.value === "1" && traceCsv(partialStop).split("\n").length - 2 === resetRows.length;
    const partJson = JSON.parse(sessionJson());
    const partJsonStop = partJson.stops[partJson.stops.length - 1];
    const partJsonOk = partJsonStop.quality_notes.some((q) => /data dropout or board reset/.test(q)) && partJsonStop.verdict === "fail" && partJson.session.bin_sha256 === "unreported" && partJsonStop.metrics.covered_s === 15 && partJsonStop.metrics.coverage_pct > 99.3 && partJsonStop.metrics.coverage_pct < 99.4 && partJsonStop.metrics.host_elapsed_s === 15.1;
    persistRuns();
    state.stops = []; state.metricsShownFor = null;
    restoreRuns(); // same as a page reload without a .bin
    refreshExportState();
    const reloadOk = state.stops.length === stopsBakR9 + 1 && !actionDisabled($("dlCsvBtn")) && !actionDisabled($("dlTraceBtn")) && !actionDisabled($("dlJsonBtn")) && !actionDisabled($("copyCsvBtn")) && state.stops[state.stops.length - 1].verdict === "fail" && validateCsv(sessionCsv().text).length === 0;
    ok("partial/failed run stays exportable with no .bin and no build id (reload included): coverage shown and exported, bin SHA carried or unreported, schema v3 valid, dropout noted and failing",
      partOk && partJsonOk && reloadOk, `enabled ${expEnabled}, carrySha ${carrySha}, problems ${partProblems.length}, reload ${reloadOk}, quality "${partQualityText.slice(0, 90)}"`);
    state.stops.splice(stopsBakR9); state.metricsShownFor = null;
    state.bin = svBin; state.lastFlash = svLast; setSelectedComponents(svIds); refreshBuildPreview();
    $("s-commit").value = svCommit; $("s-pio").value = svPio; $("s-platform").value = svPlat; $("s-host").value = svHost;
    try { if (runsBak === null) localStorage.removeItem("toiki-runs"); else localStorage.setItem("toiki-runs", runsBak); } catch (_) {}
    try { if (lastFlashBak === null) localStorage.removeItem("toiki-last-flash"); else localStorage.setItem("toiki-last-flash", lastFlashBak); } catch (_) {}
    refreshExportState();
    // ---- Round 11: single selected device, port state machine lock, auto-reconnect during a run
    ok("auto-reconnect toggle defaults on and the compact link status line sits in Monitor",
      !!$("autoReconnect") && $("autoReconnect").checked === true && state.autoReconnect === true &&
      $("autoReconnect").closest(".link-row")?.parentElement === $("measure").querySelector(":scope > .panel-body") &&
      !!$("linkStatus") && !!$("linkHelpBtn") && /BMP585/.test($("linkHelpBtn").dataset.help || "") && /cannot re-initialise/.test($("linkHelpBtn").dataset.help || ""),
      `checked ${$("autoReconnect")?.checked}`);
    const lockBak = { owner: state.portOwner, measuring: state.measuring, flash: state.flash.status };
    state.measuring = false; state.portOwner = null; state.flash.status = "idle";
    const lcFlash = claimPort("flash");
    const lcMeasure = claimPort("measure");
    const lcOwner = state.portOwner;
    const lcFlashAgain = claimPort("flash");
    releasePortOwner("flash");
    const lcMeasureOk = claimPort("measure");
    releasePortOwner("measure");
    const ioOrder = [];
    const [ioA, ioB] = await Promise.all([
      serialLocked("io-a", async () => { ioOrder.push("a-start"); await sleep(25); ioOrder.push("a-end"); return 1; }),
      serialLocked("io-b", async () => { ioOrder.push("b-start"); await sleep(5); ioOrder.push("b-end"); return 2; }),
    ]);
    state.portOwner = "measure"; state.measuring = true;
    const lcFlashWhile = claimPort("flash");
    const lcConnectWhile = claimPort("connect");
    const lcOwnerWhile = state.portOwner;
    state.measuring = false; state.portOwner = null; state.flash.status = lockBak.flash;
    ok("port state machine lock: one owner at a time (Start/Flash/connect/reconnect); concurrent open/close calls run one at a time and never interleave",
      lcFlash && !lcMeasure && lcOwner === "flash" && lcFlashAgain && lcMeasureOk && ioA === 1 && ioB === 2 && ioOrder.join(",") === "a-start,a-end,b-start,b-end" && !lcFlashWhile && !lcConnectWhile && lcOwnerWhile === "measure",
      `owner ${lcOwner}, flash during measure ${lcFlashWhile}, connect during measure ${lcConnectWhile}, io ${ioOrder.join(">")}`);
    const pdSessLS = localStorage.getItem("toiki-session");
    const pdMode = state.mode;
    const pdComponents = selectedComponentIds(), pdAlias = $("s-build-custom").value;
    state.mode = "serial";
    const pdPort = { getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }) };
    const pdDev = { id: uuid(), kind: "real", chip: "ESP32-S3", mac: "AA:BB:CC:DD:EE:FF", features: "WiFi, BLE", fwVersion: "unreported", verify: "Boot banner seen (SEN-01 bring-up)", portLabel: "USB 303a:1001", usb: { vendorId: 0x303a, productId: 0x1001 }, port: pdPort, transport: null, loader: null, identified: true, needsIdentify: false };
    state.devices = [pdDev]; state.activeDeviceId = pdDev.id; state.device = deviceSnapshot(pdDev);
    persistDevice();
    state.devices = []; state.activeDeviceId = null; state.device = null;
    restoreDevice();
    restoreDevice(); // a second load must not add a second row
    const pdRestored = activeDevice();
    setSelectedComponents(["A1", "A2"]); $("s-build-custom").value = "bench rig"; persistSession();
    setSelectedComponents([]); $("s-build-custom").value = "";
    restoreSession(JSON.parse(localStorage.getItem("toiki-session") || "{}"));
    const pdBuildOk = hardwareBuildId() === "HW-5483+6413" && buildAlias() === "bench rig" && componentsValue() === "A1;A2";
    const pdRowOk = state.devices.filter((d) => d.kind === "real").length === 1 && pdRestored && pdRestored.id === state.activeDeviceId && pdRestored.chip === "ESP32-S3" && pdRestored.mac === "AA:BB:CC:DD:EE:FF" && pdRestored.portLabel === "USB 303a:1001" && pdRestored.port === null && $("measureDevice").textContent.includes("ESP32-S3") && $("measureDevice").textContent.includes("same row");
    ok("one selected device: identity and hardware build/components survive a reload as one row reused by Device card and Monitor (no second undifferentiated row)",
      pdRowOk && pdBuildOk, `rows ${state.devices.length}, active ${pdRestored?.chip}/${pdRestored?.mac}, build ${hardwareBuildId()} alias ${buildAlias()}`);
    setSelectedComponents(pdComponents); $("s-build-custom").value = pdAlias; restoreSession(JSON.parse(pdSessLS || "{}"));
    state.mode = pdMode; state.devices = []; state.activeDeviceId = null; state.device = null; try { localStorage.removeItem("toiki-device"); } catch (_) {}
    renderDevices(); refreshBuildPreview();
    class FakePipeReadable {
      constructor() { this.queue = []; this.pending = null; this.error = null; this.ended = false; this.cancelled = false; }
      push(text) { this.queue.push(text); this._wake(); }
      fail(err) { this.error = err instanceof Error ? err : new Error(String(err || "device lost")); this._wake(); }
      end() { this.ended = true; this._wake(); }
      cancel() { this.cancelled = true; this._wake(); }
      _wake() { if (this.pending) { const p = this.pending; this.pending = null; p(); } }
      async read() {
        while (true) {
          if (this.cancelled) return { value: undefined, done: true };
          if (this.queue.length) return { value: this.queue.shift(), done: false };
          if (this.error) { const e = this.error; this.error = null; throw e; }
          if (this.ended) return { value: undefined, done: true };
          await new Promise((r) => { this.pending = r; });
        }
      }
      pipeThrough() { const self = this; return { getReader: () => ({ read: () => self.read(), cancel: async () => { self.cancel(); }, releaseLock: () => {} }) }; }
    }
    class FakeStreamPort {
      constructor(info) { this.info = info || { usbVendorId: 0x303a, usbProductId: 0x1001 }; this.readable = null; this.writable = null; this.stream = null; this.opens = 0; this.closes = 0; this.signals = []; }
      getInfo() { return this.info; }
      async setSignals(s) { this.signals.push(s); }
      async open() {
        if (this.readable) { const e = new Error("The port is already open."); e.name = "InvalidStateError"; throw e; }
        this.opens++;
        this.stream = new FakePipeReadable();
        this.readable = this.stream;
        this.writable = { locked: false, getWriter: () => ({ write: async () => {}, releaseLock: () => {} }) };
      }
      async close() { this.closes++; this.readable = null; this.writable = null; }
      push(text) { if (this.stream) this.stream.push(text); }
      fail(err) { if (this.stream) this.stream.fail(err); }
    }
    const pollUntil = async (cond, ms = 1500) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(8); } return cond(); };
    const rcBak = {
      mode: state.mode, devices: state.devices, active: state.activeDeviceId, device: state.device,
      portOwner: state.portOwner, portState: state.portState, autoReconnect: state.autoReconnect, link: state.link,
      granted: state.grantedPortsProvider, trace: state.trace, traceBadRows: state.traceBadRows, badEx: state.measureBadExamples,
      stopsLen: state.stops.length, shown: state.metricsShownFor, measuring: state.measuring, finished: state.measureFinished,
      done: state.measureDone, doneResolve: state.measureDoneResolve, startWall: state.measureStartWall, reqS: state.measureRequestedS,
      test: state.measureTest, resetLogged: state.measureResetLogged, lostCount: state.measureLinkLostCount, reconCount: state.measureReconnectCount,
      lostMs: state.measureLinkLostMs, lostAt: state.measureLostAt, stopReq: state.measureStopRequested, measureCancel: state.measureCancel,
      measureWake: state.measureWake, measurePort: state.measurePort, measureOnSerialConnect: state.measureOnSerialConnect, measureOnSerialDisconnect: state.measureOnSerialDisconnect,
      deviceLS: localStorage.getItem("toiki-device"), settingsLS: localStorage.getItem("toiki-settings"), metricsHidden: $("metrics").hidden,
    };
    const makeFakeDev = (port) => ({ id: uuid(), kind: "real", chip: "ESP32-S3", mac: "AA:BB:CC:DD:EE:FF", features: "WiFi, BLE", fwVersion: "unreported", verify: "No flash yet", portLabel: portLabelFor(port), usb: { vendorId: 0x303a, productId: 0x1001 }, port, transport: null, loader: null, identified: false, needsIdentify: true });
    const prepMeasure = (dev, durationS) => {
      state.mode = "serial"; state.devices = [dev]; state.activeDeviceId = dev.id; state.device = deviceSnapshot(dev);
      state.measuring = true; state.measureFinished = false; state.trace = []; state.traceBadRows = 0; state.measureBadExamples = [];
      state.measureRequestedS = durationS; state.measureTest = "M-02"; state.measureStartWall = Date.now(); state.measureResetLogged = false;
      state.measureStopRequested = false; state.measureLinkLostCount = 0; state.measureReconnectCount = 0; state.measureLinkLostMs = 0; state.measureLostAt = 0;
      state.link = { state: "idle", attempts: 0, needPick: false };
      state.measureDone = new Promise((resolve) => { state.measureDoneResolve = resolve; });
      state.portOwner = "measure"; state.portState = "measuring"; state.autoReconnect = true; $("autoReconnect").checked = true;
      state.flash.status = "idle";
      renderLinkStatus();
    };
    // Auto-reconnect during a run: link lost -> retry -> browser connect event -> reopen -> same run.
    const rp1 = new FakeStreamPort(), rp2 = new FakeStreamPort();
    const devR = makeFakeDev(rp1);
    let granted = [];
    state.grantedPortsProvider = async () => granted.slice();
    prepMeasure(devR, 0.5);
    const runR = realMeasure("M-02", 0.5, 150, 0);
    setTimeout(() => rp1.push("t_ms,pa\n0,101325.00\n10,101325.10\n20,101325.20\n"), 25);
    setTimeout(() => rp1.fail(new Error("device lost")), 45);
    const lostTextOk = await pollUntil(() => /link lost — reconnecting\.\.\./.test($("linkStatus").textContent), 700);
    granted = [rp2];
    if (state.measureOnSerialConnect) state.measureOnSerialConnect(rp2);
    const reconnectedOk = await pollUntil(() => state.measureReconnectCount === 1 && /reconnected/.test($("linkStatus").textContent), 900);
    const pushP2 = setInterval(() => { if (rp2.readable) { clearInterval(pushP2); rp2.push("30,101325.30\n40,101325.40\n50,101325.50\n60,101325.60\n"); } }, 8);
    await runR;
    clearInterval(pushP2);
    releasePortOwner("measure");
    const stopR = state.stops[state.stops.length - 1];
    const hostRowsOk = state.trace.length >= 6 && state.trace.every((r) => Number.isFinite(r.host_ms) && r.host_ms >= 0) && state.trace.every((r, i) => i === 0 || r.host_ms >= state.trace[i - 1].host_ms);
    const traceR = traceCsv(stopR).trim().split("\n");
    const csvR = sessionCsv();
    const stopIdR = String(state.stops.length - 1);
    const linkCsvOk = csvR.rows.find((r) => r.stop === stopIdR && r.metric === "trace.link_lost")?.value === "1" && csvR.rows.find((r) => r.stop === stopIdR && r.metric === "trace.link_reconnected")?.value === "1";
    ok("auto-reconnect during a run: stream loss marks the link lost, keeps rows and host arrival times, reopens on the connect event into the same run, and replaces the row's port",
      lostTextOk && reconnectedOk && hostRowsOk && devR.port === rp2 && state.devices.length === 1 && stopR.metrics.link_lost_count === 1 && stopR.metrics.link_reconnected_count === 1 && /link lost x1/.test($("mQuality").textContent) && /reconnected x1/.test($("mQuality").textContent) && !/— OK/.test($("mQuality").textContent) && traceR[0].includes("host_ms") && traceR.length - 1 >= 6 && linkCsvOk && stopR.verdict === "fail" && !actionDisabled($("dlCsvBtn")) && parseFloat($("liveT").textContent) >= 0 && !/-/.test($("liveT").textContent),
      `lost ${lostTextOk}, reconnected ${reconnectedOk}, rows ${state.trace.length}, quality "${$("mQuality").textContent.slice(0, 80)}"`);
    // Reconnect failure: port never returns before the wall-clock duration; partial run kept and exportable.
    const pf = new FakeStreamPort();
    const devF = makeFakeDev(pf);
    granted = [];
    prepMeasure(devF, 0.4);
    const logStartF = state.logText.length;
    const runF = realMeasure("M-02", 0.4, 150, 0);
    setTimeout(() => pf.push("t_ms,pa\n0,101325.00\n10,101325.10\n20,101325.20\n"), 25);
    setTimeout(() => pf.fail(new Error("device lost")), 45);
    const failReconnectMsg = await pollUntil(() => state.link.needPick === true && /press Select in the Device card/i.test(state.logText.slice(logStartF)), 700);
    await runF;
    releasePortOwner("measure");
    const stopF = state.stops[state.stops.length - 1];
    ok("reconnect failure at duration end: no port picked by the browser -> useful Select message, partial rows kept, coverage and quality note, export stays enabled, never auto-passes",
      failReconnectMsg && state.trace.length === 3 && stopF.verdict === "fail" && stopF.metrics.link_lost_count === 1 && stopF.metrics.link_reconnected_count === 0 && /link lost x1/.test($("mQuality").textContent) && !/— OK/.test($("mQuality").textContent) && !actionDisabled($("dlCsvBtn")) && !actionDisabled($("dlTraceBtn")) && state.devices.length === 1 && state.devices[0] === devF && !isPortOpen(pf),
      `msg ${failReconnectMsg}, rows ${state.trace.length}, verdict ${stopF?.verdict}, quality "${$("mQuality").textContent.slice(0, 90)}"`);
    // Stop during reconnect: cancels the retry wait, closes the port, finishes the partial run.
    const ps = new FakeStreamPort();
    const devS = makeFakeDev(ps);
    granted = [];
    prepMeasure(devS, 2.0);
    const runS = realMeasure("M-02", 2.0, 150, 0);
    setTimeout(() => ps.push("t_ms,pa\n0,101325.00\n10,101325.10\n"), 20);
    setTimeout(() => ps.fail(new Error("device lost")), 40);
    const stopLostOk = await pollUntil(() => state.link.state === "reconnecting" && /link lost — reconnecting/.test($("linkStatus").textContent), 700);
    const tStop = Date.now();
    stopMeasurement("user");
    const stopDoneFast = await pollUntil(() => state.measureFinished === true, 900);
    await runS;
    releasePortOwner("measure");
    const stopS = state.stops[state.stops.length - 1];
    ok("Stop during reconnect: cancels the wait and releases the port reliably, finishes the partial run, keeps the selected device row for the next Start",
      stopLostOk && stopDoneFast && (Date.now() - tStop) < 800 && state.trace.length === 2 && stopS.verdict === "fail" && stopS.metrics.link_lost_count === 1 && !isPortOpen(ps) && state.devices.includes(devS) && state.activeDeviceId === devS.id && !actionDisabled($("dlCsvBtn")) && parseFloat($("liveT").textContent) >= 0 && !/-/.test($("liveT").textContent),
      `seen ${stopLostOk}, done ${stopDoneFast} in ${Date.now() - tStop} ms, rows ${state.trace.length}, row kept ${state.devices.includes(devS)}`);
    // Auto-reconnect off: first loss finishes the run with the partial rows.
    const po = new FakeStreamPort();
    const devO = makeFakeDev(po);
    granted = [];
    prepMeasure(devO, 2.0);
    state.autoReconnect = false; $("autoReconnect").checked = false;
    const tOff = Date.now();
    const runO = realMeasure("M-02", 2.0, 150, 0);
    setTimeout(() => po.push("t_ms,pa\n0,101325.00\n10,101325.10\n"), 20);
    setTimeout(() => po.fail(new Error("device lost")), 40);
    const offLinkOk = await pollUntil(() => /link lost — auto-reconnect is off/.test($("linkStatus").textContent) || state.measureFinished, 700);
    await runO;
    releasePortOwner("measure");
    const stopO = state.stops[state.stops.length - 1];
    ok("auto-reconnect off: first loss finishes at once with the partial rows, link lost note and export available (no retry)",
      offLinkOk && (Date.now() - tOff) < 900 && state.trace.length === 2 && stopO.verdict === "fail" && stopO.metrics.link_lost_count === 1 && stopO.metrics.link_reconnected_count === 0 && /link lost x1/.test($("mQuality").textContent) && !actionDisabled($("dlCsvBtn")),
      `elapsed ${Date.now() - tOff} ms, rows ${state.trace.length}, quality "${$("mQuality").textContent.slice(0, 70)}"`);
    state.autoReconnect = true; $("autoReconnect").checked = true;
    // Coverage across a lost-link gap: grading only, no new verdict gate.
    const mGapHost = computeMetrics(clean100, 0, 100, 17.0);
    const gapResumeRows = [...rows100(100), ...rows100(100, 3000)];
    const mGapResume = computeMetrics(gapResumeRows, 0, 100, 5.0);
    ok("host coverage across a lost-link gap drops (15.01 s covered of 17 s host ≈ 88.3%; board span 4 s of 5 s host = 80% with a counted gap) without adding a verdict gate; the board gap still FAILs via data quality",
      Math.abs(mGapHost.coverage_pct - (15.01 / 17) * 100) < 0.02 && Math.abs(mGapHost.covered_s - 15.0) < 0.02 && mGapHost.host_elapsed_s === 17 && verdictFor("M-02", mGapHost, clean100, 15) === "pass" && mGapResume.gaps === 1 && Math.abs(mGapResume.coverage_pct - 80) < 0.1 && verdictFor("M-02", mGapResume, gapResumeRows, 15) === "fail",
      `host ${fmt(mGapHost.coverage_pct, 1)}%, resume ${fmt(mGapResume.coverage_pct, 1)}%`);
    try { if (rcBak.deviceLS === null) localStorage.removeItem("toiki-device"); else localStorage.setItem("toiki-device", rcBak.deviceLS); } catch (_) {}
    try { if (rcBak.settingsLS === null) localStorage.removeItem("toiki-settings"); else localStorage.setItem("toiki-settings", rcBak.settingsLS); } catch (_) {}
    state.mode = rcBak.mode; state.devices = rcBak.devices; state.activeDeviceId = rcBak.active; state.device = rcBak.device;
    state.portOwner = rcBak.portOwner; state.portState = rcBak.portState; state.autoReconnect = rcBak.autoReconnect; $("autoReconnect").checked = rcBak.autoReconnect;
    state.link = rcBak.link; state.grantedPortsProvider = rcBak.granted;
    state.trace = rcBak.trace; state.traceBadRows = rcBak.traceBadRows; state.measureBadExamples = rcBak.badEx;
    state.stops.splice(rcBak.stopsLen);
    state.metricsShownFor = rcBak.shown;
    state.measuring = rcBak.measuring; state.measureFinished = rcBak.finished; state.measureDone = rcBak.done; state.measureDoneResolve = rcBak.doneResolve;
    state.measureStartWall = rcBak.startWall; state.measureRequestedS = rcBak.reqS; state.measureTest = rcBak.test; state.measureResetLogged = rcBak.resetLogged;
    state.measureLinkLostCount = rcBak.lostCount; state.measureReconnectCount = rcBak.reconCount; state.measureLinkLostMs = rcBak.lostMs; state.measureLostAt = rcBak.lostAt;
    state.measureStopRequested = rcBak.stopReq; state.measureCancel = rcBak.measureCancel; state.measureWake = rcBak.measureWake; state.measurePort = rcBak.measurePort;
    state.measureOnSerialConnect = rcBak.measureOnSerialConnect; state.measureOnSerialDisconnect = rcBak.measureOnSerialDisconnect;
    $("metrics").hidden = rcBak.metricsHidden;
    renderDevices(); refreshFlashControls(); refreshExportState(); renderLinkStatus(); drawChart();
    const modeBefore = state.mode;
    $("mockBtn").click();
    const mockToggled = state.mode !== modeBefore && $("mockBtn").getAttribute("aria-pressed") === (state.mode === "mock" ? "true" : "false");
    $("mockBtn").click();
    ok("separate Mock button toggles mode and back", mockToggled && state.mode === modeBefore && $("mockBtn").getAttribute("aria-pressed") === (state.mode === "mock" ? "true" : "false"), `mode ${state.mode}`);
    ok("no no-.bin bubble on Firmware image", !$("binPill"));
    ok("merged/app hint is one short line", $("flash").querySelector(".drop-hint").textContent.trim() === "Merged → 0x0 · app → 0x10000");
    const hdrA = getComputedStyle($("export").querySelector(".panel-title"));
    const hdrB = getComputedStyle($("logPanel").querySelector(".panel-title"));
    ok("Export and Debugging headers use the same typography", hdrA.fontFamily === hdrB.fontFamily && hdrA.fontSize === hdrB.fontSize && hdrA.fontWeight === hdrB.fontWeight && hdrA.letterSpacing === hdrB.letterSpacing, `${hdrA.fontSize}/${hdrA.fontWeight} vs ${hdrB.fontSize}/${hdrB.fontWeight}`);
    const headingEls = [document.querySelector(".area-image .board-title"), document.querySelector(".area-info .board-title"), document.querySelector(".area-hardware .subsection-title"), document.querySelector(".area-identity .subsection-title"), document.querySelector(".area-record .subsection-title"), $("measure").querySelector(":scope > summary .panel-title"), $("export").querySelector(":scope > summary .panel-title"), $("logPanel").querySelector(":scope > summary .panel-title"), ...document.querySelectorAll("#export .sub-title")];
    const headingSty = headingEls.map((el) => getComputedStyle(el));
    ok("every card and sub-block heading uses one font family, size, weight and case", headingEls.length === 10 && headingEls.every(Boolean) && headingSty.every((s) => s.fontFamily === headingSty[0].fontFamily && s.fontSize === headingSty[0].fontSize && s.fontWeight === headingSty[0].fontWeight && s.textTransform === "none" && (s.letterSpacing === "normal" || s.letterSpacing === "0px") && s.color === headingSty[0].color), `${headingSty[0].fontFamily.split(",")[0]} ${headingSty[0].fontSize}/${headingSty[0].fontWeight}, ${headingEls.length} headings`);
    const toolsAfter = (box, tools) => (box.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    ok("copy/clear sit in the tools row AFTER each box (Session notes, Export output, Debugging log), not in card headers and not above the box", !$("copyCsvBtn").closest("summary") && !$("copyLogBtn").closest("summary") && !$("clearLogBtn").closest("summary") && !$("copyNoteBtn").closest("summary") && !$("clearNoteBtn").closest("summary") && $("copyCsvBtn").closest(".output-wrap")?.querySelector("#exportBuildPreview") === $("exportBuildPreview") && $("copyLogBtn").closest(".output-wrap")?.querySelector("#log") === $("log") && $("copyNoteBtn").closest(".output-wrap")?.querySelector("#s-note") === $("s-note") && $("copyLogBtn").parentElement === $("clearLogBtn").parentElement && $("copyNoteBtn").parentElement === $("clearNoteBtn").parentElement && toolsAfter($("exportBuildPreview"), $("copyCsvBtn").closest(".output-tools")) && toolsAfter($("log"), $("copyLogBtn").closest(".output-tools")) && toolsAfter($("s-note"), $("copyNoteBtn").closest(".output-tools")));
    ok("topbar is pinned (sticky)", getComputedStyle(document.querySelector(".topbar")).position === "sticky");
    ok("mobile section chevron nav exists", !!$("sectionNav") && !!$("sectionPrev") && !!$("sectionNext") && $("sectionPrev").getAttribute("aria-label") === "Previous section" && $("sectionNext").getAttribute("aria-label") === "Next section");
    const themeMenu = $("themeOpts"), themeToggle = $("themeDrawerToggle");
    const themeStartClosed = themeMenu.hidden && themeToggle.getAttribute("aria-expanded") === "false";
    themeToggle.click();
    const themeOpened = !themeMenu.hidden && themeToggle.getAttribute("aria-expanded") === "true";
    const prevTheme = document.documentElement.dataset.theme || "auto";
    document.querySelector('.theme-opt[data-theme-value="dark"]').click();
    const themePickedClosed = themeMenu.hidden && document.documentElement.dataset.theme === "dark";
    document.querySelector(`.theme-opt[data-theme-value="${prevTheme}"]`).click();
    ok("appearance menu starts collapsed and auto-collapses after a pick", themeStartClosed && themeOpened && themePickedClosed && themeMenu.hidden && document.documentElement.dataset.theme === prevTheme);
    ok("design tokens only, no Tailwind CDN", !document.querySelector('script[src*="tailwind"], link[href*="tailwind"]') && getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().length > 0);
    const hwWrap = document.querySelector(".component-table-wrap");
    const hwTable = document.querySelector(".component-table");
    const expectNameCh = Math.max(...buildComponents.map((c) => c.name.length)) + 2;
    const expectModelCh = Math.max(...buildComponents.map((c) => (c.part || c.component_id).length)) + 2;
    ok("hardware table has no horizontal scrollbar", hwWrap.scrollWidth <= hwWrap.clientWidth + 1, `${hwWrap.scrollWidth}px content / ${hwWrap.clientWidth}px wrap`);
    const hwNames = [...document.querySelectorAll(".component-name")];
    const hwRight = hwWrap.getBoundingClientRect().right;
    const hwWrapSt = getComputedStyle(hwWrap);
    const wsBarRule = (() => { for (const ss of document.styleSheets) { try { for (const r of ss.cssRules) if (r.selectorText === ".component-table-wrap::-webkit-scrollbar" && r.style.width === "12px") return true; } catch (_) {} } return false; })();
    const hwCard = hwWrap.closest(".board-block");
    const hwStackSt = getComputedStyle(document.querySelector(".hardware-stack"));
    const hwCardsAt = () => [".area-hardware", ".area-identity", ".area-record"].map((s) => $("sessionGrid").querySelector(s).getBoundingClientRect());
    const hwSelLine = () => document.querySelector(".hardware-stack .selected-line");
    const chipRects = () => [...$("selectedComponents").querySelectorAll(".build-chip")].map((c) => c.getBoundingClientRect());
    const hwSelBefore = selectedComponentIds();
    setSelectedComponents([]); refreshBuildPreview();
    const hwEmptyH = hwWrap.offsetHeight, hwEmptyScroll = [hwWrap.scrollHeight, hwWrap.clientHeight], hwEmptyCards = hwCardsAt();
    const hwEmptyGap = hwCard.getBoundingClientRect().bottom - hwSelLine().getBoundingClientRect().bottom;
    const hwNoneOk = !$("selectedNone").hidden && $("clearComponentsBtn").hidden;
    $("componentFilter").value = "bmp5"; filterComponents();
    const hwOneH = hwWrap.offsetHeight;
    $("componentFilter").value = ""; filterComponents();
    const hwRowMin = Math.min(...pickerRows.map((r) => r.getBoundingClientRect().height));
    const hwCap = parseFloat(hwWrapSt.maxHeight);
    const hwFitOk = hwWrapSt.flexGrow === "0" && hwWrapSt.minHeight === "auto" && hwCap > 100 && hwEmptyScroll[0] <= hwEmptyScroll[1] + 1 && hwEmptyH <= hwCap + 1 && hwEmptyH < 224;
    const hwFilterOk = hwOneH < hwEmptyH && Math.abs(hwOneH - (hwRowMin + 2)) <= 4;
    const hwWidthOk = hwStackSt.maxWidth === "336px" && hwWrap.getBoundingClientRect().width <= 320.5 && hwTable.getBoundingClientRect().right <= hwWrap.getBoundingClientRect().right + 1;
    setSelectedComponents(["A1", "A2", "A3"]); refreshBuildPreview();
    const chips3 = chipRects();
    const sel3Top = Math.min(...chips3.map((r) => r.top));
    const selBlockW = $("selectedComponents").getBoundingClientRect().width;
    const line3R = hwSelLine().getBoundingClientRect();
    const card3R = hwCard.getBoundingClientRect();
    const gap3 = card3R.bottom - line3R.bottom;
    setSelectedComponents(["A1"]); refreshBuildPreview();
    const sel1Top = chipRects()[0].top;
    const card1R = hwCard.getBoundingClientRect();
    const gap1 = card1R.bottom - hwSelLine().getBoundingClientRect().bottom;
    setSelectedComponents(hwSelBefore); refreshBuildPreview();
    // Where the Session row has height to spare (one bubble does not grow the
    // row) one bubble sits lower than three: bubbles are anchored at the card
    // bottom and fill upward. Where the wrapped list leaves no spare height, the
    // Session row grows equally for all three cards instead of clipping.
    const oneFitsRow = card1R.height <= hwEmptyCards[0].height + 1;
    const stackMode = oneFitsRow ? "upward" : "grow";
    const chipStackOk = chips3.length === 3 && chips3.every((r) => Math.abs(r.width - selBlockW) <= 1 && r.top >= hwWrap.getBoundingClientRect().bottom - 0.5) && chips3[0].bottom <= line3R.top + 0.5 && gap3 >= 0 && gap3 <= 9 && gap1 >= 0 && gap1 <= 9 && (oneFitsRow ? sel1Top > sel3Top + 2 : sel1Top <= sel3Top + 0.5);
    ok("hardware item names show in full; the list is only as tall as its visible entries (filtered or all), capped by max-height, and is width-capped at 320 px instead of filling the card", hwNames.length === 6 && hwNames.every((td) => td.scrollWidth <= td.clientWidth + 1 && td.getBoundingClientRect().right <= hwRight + 1 && !/…/.test(td.textContent)) && hwWrapSt.overflowX === "hidden" && hwWrapSt.overflowY === "auto" && hwFitOk && hwFilterOk && hwWidthOk && hwWrapSt.scrollbarWidth === "auto" && hwWrap.tabIndex === 0 && cssHasRule(/\.component-table-wrap::-webkit-scrollbar/) && wsBarRule, `height ${hwEmptyH} of ${hwCap} cap, scroll ${hwEmptyScroll[0]}/${hwEmptyScroll[1]}, filtered 1 row ${hwOneH} (row ${Math.round(hwRowMin)}), width ${Math.round(hwWrap.getBoundingClientRect().width)} of max ${hwStackSt.maxWidth}, flex ${hwWrapSt.flexGrow}`);
    ok("Selected bubbles stack one per row, sit below the table with Selected at the card bottom, and fill upward where the row has spare height (wide); coarser tall lists grow the row equally instead of clipping", hwNoneOk && chipStackOk, `${stackMode}: one-chip top ${Math.round(sel1Top)}, three-chip top ${Math.round(sel3Top)}, card heights ${card1R.height.toFixed(1)}/${card3R.height.toFixed(1)}, card bottom gaps ${gap1.toFixed(1)}/${gap3.toFixed(1)}, width ${Math.round(selBlockW)}`);
    ok("Session row cards stay equal height (3 columns / interim rows) and Selected sits at the card bottom when no part is selected", (innerWidth < 700 || hwEmptyCards.every((r) => Math.abs(r.height - hwEmptyCards[0].height) <= 1)) && hwEmptyGap >= 0 && hwEmptyGap <= 9, `cards ${hwEmptyCards.map((r) => Math.round(r.height)).join("/")}, sel gap ${hwEmptyGap.toFixed(1)}`);
    const hwChecks = [...document.querySelectorAll('input[name="hw-component"]')];
    const lastCheck = hwChecks[hwChecks.length - 1];
    const hwCapBackup = hwWrap.style.maxHeight;
    hwWrap.style.maxHeight = "48px";
    hwWrap.scrollTop = 0; lastCheck.focus();
    const wrapR = hwWrap.getBoundingClientRect(), lastR = lastCheck.getBoundingClientRect();
    const kbReach = lastR.top >= wrapR.top - 1 && lastR.bottom <= wrapR.bottom + 1 && hwWrap.scrollTop > 0;
    lastCheck.blur();
    hwWrap.scrollTop = hwWrap.scrollHeight;
    const mouseReach = Math.abs(hwWrap.scrollTop + hwWrap.clientHeight - hwWrap.scrollHeight) <= 1 && hwWrap.scrollTop > 0;
    hwWrap.scrollTop = 0; hwWrap.style.maxHeight = hwCapBackup;
    ok("when the list exceeds its cap (or is deliberately capped here at 48 px), hardware rows are reachable with keyboard focus and mouse scroll", kbReach && mouseReach, `keyboard ${kbReach}, mouse ${mouseReach}`);
    ok("hardware table uses fixed shared columns (check, name, model) and hides the role column while role stays searchable", getComputedStyle(hwTable).tableLayout === "fixed" && getComputedStyle(document.querySelector(".component-role")).display === "none" && pickerRows.every((r) => /sensor|mcu|encoder|imu|hub|power/.test(r.dataset.search || "")) && hwTable.getBoundingClientRect().right <= hwRight + 1 && [...document.querySelectorAll(".component-model")].every((td) => td.scrollWidth <= td.clientWidth + 1 && td.getBoundingClientRect().right <= hwRight + 1), `layout ${getComputedStyle(hwTable).tableLayout}`);
    const rowHs = pickerRows.map((r) => r.getBoundingClientRect().height);
    const firstRowH = rowHs[0] || 0;
    const searchH = $("componentFilter").getBoundingClientRect().height;
    ok("search icon and field sized to one table row line (rows may wrap in narrow 3-column cards)", $("componentFilter").placeholder === "Search name, model, role" && searchH > 0 && Math.min(...rowHs) >= searchH - 4 && Math.max(...rowHs) <= searchH + 24 && !!document.querySelector("#session .search-icon"), `field ${Math.round(searchH)}px, rows ${Math.round(Math.min(...rowHs))}–${Math.round(Math.max(...rowHs))}px`);
    const copyIds = ["copyCsvBtn", "copyLogBtn", "copyNoteBtn"], clearIds = ["clearLogBtn", "clearNoteBtn"];
    const toolIds = [...copyIds, ...clearIds];
    const copySts = toolIds.map((id) => getComputedStyle($(id)));
    const copyCsvSt = copySts[0];
    const copyConds = {
      labels: copyIds.every((id) => $(id).textContent.trim() === "Copy") && clearIds.every((id) => $(id).textContent.trim() === "Clear"),
      aria: $("copyCsvBtn").getAttribute("aria-label") === "Copy session CSV" && $("copyLogBtn").getAttribute("aria-label") === "Copy log" && $("copyNoteBtn").getAttribute("aria-label") === "Copy session notes" && $("clearLogBtn").getAttribute("aria-label") === "Clear log" && $("clearNoteBtn").getAttribute("aria-label") === "Clear session notes",
      icons: copyIds.every((id) => !!$(id).querySelector("svg.copy-icon")) && clearIds.every((id) => !$(id).querySelector("svg")),
      sameStyle: copySts.every((s) => ["paddingTop", "paddingBottom", "paddingLeft", "paddingRight", "fontSize", "fontFamily", "fontWeight", "borderTopWidth", "borderTopStyle", "borderRadius", "lineHeight", "minHeight"].every((k) => s[k] === copyCsvSt[k])) && toolIds.every((id) => Math.abs($(id).getBoundingClientRect().height - $("copyCsvBtn").getBoundingClientRect().height) <= 0.6),
      visibleLabels: [...copyIds, ...clearIds].every((id) => getComputedStyle($(id).querySelector(".btn-label") || $(id)).opacity === "1") && copyIds.every((id) => getComputedStyle($(id).querySelector(".btn-label")).maxWidth === "none"),
      belowBox: $("copyCsvBtn").getBoundingClientRect().top >= $("exportBuildPreview").getBoundingClientRect().bottom - 0.5 && $("copyLogBtn").getBoundingClientRect().top >= $("log").getBoundingClientRect().bottom - 0.5 && $("clearLogBtn").getBoundingClientRect().top >= $("log").getBoundingClientRect().bottom - 0.5 && $("copyNoteBtn").getBoundingClientRect().top >= $("s-note").getBoundingClientRect().bottom - 0.5 && $("clearNoteBtn").getBoundingClientRect().top >= $("s-note").getBoundingClientRect().bottom - 0.5,
      staticTools: copySts.every((s) => s.position === "static") && toolIds.every((id) => getComputedStyle($(id).closest(".output-tools")).position === "static") && toolIds.every((id) => $(id).closest(".output-tools").getBoundingClientRect().top >= $(id).closest(".output-wrap").firstElementChild.getBoundingClientRect().bottom - 0.5),
      noOldLabel: !/Copy CSV|Copy log/.test(document.body.textContent),
      expWording: /Copy/.test($("exportHelpBtn").dataset.help || "") && !/hover over it/.test($("exportHelpBtn").dataset.help || ""),
      logWording: /Copy/.test($("logPanel").querySelector("summary .panel-title").dataset.help || "") && !/hover over it/.test($("logPanel").querySelector("summary .panel-title").dataset.help || ""),
    };
    ok("Copy and Clear are labelled buttons in a static row BELOW each box (Session notes, Export output, Debugging log), same size, icon, label and style, never covering text", Object.values(copyConds).every(Boolean), JSON.stringify(copyConds));
    const dlSt = getComputedStyle($("dlCsvBtn").querySelector(".btn-label"));
    ok("download help underline is obvious (2 px underline)", dlSt.textDecorationLine.includes("underline") && dlSt.textDecorationThickness === "2px", `${dlSt.textDecorationLine} / ${dlSt.textDecorationThickness}`);
    const idFloor = FIELD_FLOORS.identity, recFloor = FIELD_FLOORS.record;
    const longestIdLabel = IDENTITY_LABELS.reduce((a, b) => (b.length > a.length ? b : a), "");
    ok("identity value column floor = max(label set, estimated value set)", idFloor.floor === Math.max(idFloor.label, idFloor.value) && idFloor.label >= (textWidthPx(longestIdLabel, FIELD_FONTS.label) || 0) && idFloor.floor > 0 && recFloor.floor === Math.max(recFloor.label, recFloor.value) && $("identityFields").style.getPropertyValue("--field-floor") === idFloor.floor + "px" && $("recordFields").style.getPropertyValue("--field-floor") === recFloor.floor + "px" && longestIdLabel === "espressif32 platform", `${longestIdLabel}: label ${idFloor.label}px, value ${idFloor.value}px, floor ${idFloor.floor}px`);
    ok("fields drop to two lines below the floor (label line, value line)", fieldsStacked(120, idFloor) === true && fieldsStacked(idFloor.label + idFloor.gap + idFloor.floor, idFloor) === false && fieldsStacked(2000, idFloor) === false && CH_FALLBACK_PX > 0 && VALUE_FALLBACK_CH > 0 && cssHasRule(/\.session-fields\.is-stacked label/), `floor needs ${idFloor.label + idFloor.gap + idFloor.floor}px`);
    const trSelPre = $("s-transport");
    if (state.mode === "mock" || trSelPre.value === "Mock") { trSelPre.value = "USB serial"; trSelPre.dispatchEvent(new Event("change")); }
    const phFit = (el) => {
      const cs = getComputedStyle(el);
      const avail = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const w = textWidthPx(el.placeholder, `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`);
      return { ok: w > 0 && w <= avail + 0.5, w: +w.toFixed(1), avail: +avail.toFixed(1) };
    };
    const epFit = phFit($("s-endpoint")), noteFit = phFit($("s-note"));
    const epHelpBtn = $("endpointHelp"), noteHelpBtn = $("s-note").closest(".notes-block").querySelector(".help");
    ok("Endpoint and Operator note placeholders fit their fields; the full examples are in the (?) help", epFit.ok && noteFit.ok && $("s-endpoint").placeholder === "/dev/cu.usbmodem" && !/303a/.test($("s-endpoint").placeholder) && !!epHelpBtn && epHelpBtn.dataset.help === ENDPOINT_META["USB serial"].help && /\/dev\/cu\.usbmodem…/.test(epHelpBtn.dataset.help) && /USB 303a:1001/.test(epHelpBtn.dataset.help) && $("s-note").placeholder === "Optional session note" && !!noteHelpBtn && /anything you want to record/.test(noteHelpBtn.dataset.help), `endpoint ${epFit.w}/${epFit.avail}px, note ${noteFit.w}/${noteFit.avail}px`);
    ok("Transport select has exactly the four options in order", [...$("s-transport").options].map((o) => o.textContent.trim()).join("|") === "USB serial|BLE MIDI|Wi-Fi LAN RTP|Mock");
    const trSel = $("s-transport"), epIn = $("s-endpoint");
    trSel.value = "BLE MIDI"; trSel.dispatchEvent(new Event("change"));
    const bleState = state.mode === "serial" && trSel.value === "BLE MIDI" && !epIn.readOnly && /BLE/.test(epIn.placeholder) && !/-mock\.csv$/.test(sessionFileName());
    epIn.value = "Toiki-01"; epIn.dispatchEvent(new Event("input"));
    const bleIdentity = identity().transport === "BLE MIDI" && identity().endpoint === "Toiki-01" && !identity().unreported_fields.includes("endpoint");
    trSel.value = "Wi-Fi LAN RTP"; trSel.dispatchEvent(new Event("change"));
    const rtpState = state.mode === "serial" && trSel.value === "Wi-Fi LAN RTP" && /host:port/.test(epIn.placeholder);
    trSel.value = "Mock"; trSel.dispatchEvent(new Event("change"));
    const backMock = state.mode === "mock" && trSel.value === "Mock" && epIn.readOnly && epIn.value === "mock" && identity().transport === "Mock" && identity().endpoint === "mock" && /-mock\.csv$/.test(sessionFileName()) && /-mock\.json$/.test(sessionJsonName());
    ok("Transport/Endpoint drive mode, endpoint UI, session files and identity", bleState && bleIdentity && rtpState && backMock, `${bleState}/${bleIdentity}/${rtpState}/${backMock}`);
    refreshExportState();
    ok("download dropdown disabled state matches download", actionDisabled($("exportMenuBtn")) === actionDisabled($("dlCsvBtn")));
    $("exportMenuBtn").click();
    ok("export split menu expands trace/JSON", !$("exportMenu").hidden && !!$("dlTraceBtn") && !!$("dlJsonBtn"));
    $("exportMenuBtn").click();
    state.trace = [];
    drawChart();
    const chartC = $("traceChart");
    const chartR = chartC.getBoundingClientRect();
    const chartCs = getComputedStyle(chartC);
    const chartInsetX = parseFloat(chartCs.paddingLeft) + parseFloat(chartCs.paddingRight) + parseFloat(chartCs.borderLeftWidth) + parseFloat(chartCs.borderRightWidth);
    const chartInsetY = parseFloat(chartCs.paddingTop) + parseFloat(chartCs.paddingBottom) + parseFloat(chartCs.borderTopWidth) + parseFloat(chartCs.borderBottomWidth);
    const chartCW = chartR.width - chartInsetX, chartCH = chartR.height - chartInsetY;
    const dprNow = window.devicePixelRatio || 1;
    ok("empty Monitor chart shows a useful hint at the real canvas size", /Start a measurement/.test(EMPTY_CHART_HINT) && /M-02/.test(EMPTY_CHART_PROTOCOLS) && Math.abs(chartC.width - Math.round(chartCW * dprNow)) <= 1 && Math.abs(chartC.height - Math.round(chartCH * dprNow)) <= 1, `${chartC.width}x${chartC.height} for ${Math.round(chartCW)}x${Math.round(chartCH)} css px`);
    drawChart();
    const boxEls = ["traceChart", "exportBuildPreview", "log"].map((id) => $(id));
    const boxSt = boxEls.map((el) => getComputedStyle(el));
    const boxSame = ["borderTopWidth", "borderTopColor", "borderTopLeftRadius", "backgroundColor", "paddingTop", "paddingLeft", "paddingRight", "paddingBottom", "minHeight"].every((k) => boxSt.every((s) => s[k] === boxSt[0][k])) && boxSt.every((s) => s.minHeight === "112px");
    const boxFill = boxEls.every((el) => { const r = el.getBoundingClientRect(), p = el.closest(".panel").getBoundingClientRect(); return r.left >= p.left + 5 && r.right <= p.right - 5; });
    const dataCardR = ["measure", "export", "logPanel"].map((id) => $(id).getBoundingClientRect());
    const dataEqual = dataCardR.every((r) => Math.abs(r.height - dataCardR[0].height) <= 1);
    const dataEqualOk = innerWidth < 700 ? true : innerWidth < 900 ? Math.abs(dataCardR[0].height - dataCardR[1].height) <= 1 : dataEqual;
    const expActionsR = document.querySelector(".export-actions").getBoundingClientRect(), expPanelR = $("export").getBoundingClientRect();
    const actionsBottom = expActionsR.bottom >= expPanelR.bottom - 12 && expActionsR.bottom <= expPanelR.bottom;
    ok("Monitor plot, Export output and Debugging log share one box rule and fill their cards; Export actions sit at the card bottom", boxSame && boxFill && dataEqualOk && actionsBottom && boxEls[1].offsetHeight >= 112 && boxEls[2].offsetHeight >= 112, `same ${boxSame} (${boxSt[0].minHeight}, pad ${boxSt[0].paddingTop}/${boxSt[0].paddingLeft}, radius ${boxSt[0].borderTopLeftRadius}), box heights ${boxEls.map((el) => Math.round(el.getBoundingClientRect().height)).join("/")}, cards ${dataCardR.map((r) => Math.round(r.height)).join("/")}, actions gap ${(expPanelR.bottom - expActionsR.bottom).toFixed(1)}`);
    // Round 8: one 30 px row grid across the Data cards and a themed, transparent chart.
    const logLine = parseFloat(getComputedStyle($("log")).lineHeight);
    const previewLine = parseFloat(getComputedStyle($("exportBuildPreview")).lineHeight);
    const firstField = document.querySelector("#measure .monitor-fields .field").getBoundingClientRect();
    const firstSub = document.querySelector("#export .sub-head").getBoundingClientRect();
    const logCs = getComputedStyle($("log")), logC = $("log").getBoundingClientRect();
    const logFirstCenter = logC.top + parseFloat(logCs.borderTopWidth) + parseFloat(logCs.paddingTop) + logLine / 2;
    const fieldCenter = firstField.top + firstField.height / 2, subCenter = firstSub.top + firstSub.height / 2;
    const fieldRows = [...document.querySelectorAll("#measure .monitor-fields .field")].map((f) => f.getBoundingClientRect().top);
    const bodyTop = (id) => $(id).querySelector(":scope > .panel-body").getBoundingClientRect().top;
    const fRel = fieldCenter - bodyTop("measure"), sRel = subCenter - bodyTop("export"), lRel = logFirstCenter - bodyTop("logPanel");
    ok("Monitor, Export and Debugging first rows line up on one 30 px row grid; output-box text lines share the same 30 px line height", logLine === 30 && previewLine === 30 && Math.abs(fRel - sRel) <= 1.5 && Math.abs(lRel - fRel) <= 2 && Math.abs(fieldRows[1] - fieldRows[0] - 30) <= 1, `row offsets from card body top: field ${fRel.toFixed(1)}, export head ${sRel.toFixed(1)}, log line ${lRel.toFixed(1)}; row step ${(fieldRows[1] - fieldRows[0]).toFixed(1)}; line ${logLine}/${previewLine}px`);
    const alphaOf = (s) => { let m = String(s).match(/\/\s*([\d.]+)\s*\)/); if (m) return parseFloat(m[1]); m = String(s).match(/rgba?\([^)]*[,/]\s*([\d.]+)\s*\)/); return m ? parseFloat(m[1]) : 1; };
    const chartPx = chartC.getContext("2d").getImageData(Math.round(2 * dprNow), Math.round(2 * dprNow), 1, 1).data;
    const obBg = getComputedStyle(chartC).backgroundColor;
    const thBefore = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark"; const colD = chartColors();
    document.documentElement.dataset.theme = "light"; const colL = chartColors();
    document.documentElement.dataset.theme = "sepia"; const colS = chartColors();
    document.documentElement.dataset.theme = thBefore || "auto";
    drawChart();
    ok("Monitor plot is a transparent gridded canvas over a semi-transparent theme background; its colours follow dark, light and sepia", chartPx[3] === 0 && alphaOf(obBg) > 0.2 && alphaOf(obBg) < 1 && colD.text !== colL.text && colL.text !== colS.text && colD.surface !== colL.surface, `corner alpha ${chartPx[3]}, box bg ${obBg}, text ${colD.text} / ${colL.text} / ${colS.text}`);
    const sansFam = getComputedStyle(document.body).fontFamily;
    const fontSels = [".rate-helper", "#measureDevice", ".area-hardware .selected-label", ".component-table", ".build-chip", ".record-line", ".live", ".live strong", ".output-tools .btn", "#log", "#exportBuildPreview", "#componentFilter"];
    const fontInfo = fontSels.map((s) => { const el = document.querySelector(s); return el ? { s, cs: getComputedStyle(el) } : null; });
    const fontOk = fontInfo.every(Boolean) && fontInfo.every((f) => (f.s === "#log" ? /mono/i.test(f.cs.fontFamily) : f.cs.fontFamily === sansFam) && f.cs.fontSize === "12px") && getComputedStyle(document.querySelector(".live strong")).fontWeight === "600";
    const ctlIds = ["m-duration", "s-host", "s-note"];
    const ctlOk = ctlIds.every((id) => { const cs = getComputedStyle($(id)); return cs.fontFamily === sansFam && cs.fontSize === "12.5px"; }) && getComputedStyle($("m-duration")).height === "26px" && getComputedStyle($("s-host")).height === "26px";
    ok("font audit: labels, values, helpers, chips, output text and small buttons are one sans family at 12 px (mono only for code/log); controls are 12.5 px sans on 26 px rows; emphasis is 600", fontOk && ctlOk, fontInfo.map((f) => f ? `${f.s} ${f.cs.fontSize}${f.cs.fontWeight}` : "missing").join(", "));
    const popOk = [];
    for (const trig of [$("exportHelpBtn"), $("measureNotesHelp"), $("endpointHelp"), $("setupHelpBtn"), $("s-note").closest(".notes-block").querySelector(".help")]) {
      trig.click();
      const pop = $("helpPop");
      if (!pop || pop.hidden) { popOk.push(false); continue; }
      const pr = pop.getBoundingClientRect(), panel = trig.closest(".panel").getBoundingClientRect();
      const inView = pr.left >= 0 && pr.top >= 0 && pr.right <= innerWidth + 0.5 && pr.bottom <= innerHeight + 0.5;
      const panelSeen = panel.top >= 0 && panel.bottom <= innerHeight;
      const inCard = (pr.width > panel.width || (pr.left >= panel.left - 0.5 && pr.right <= panel.right + 0.5)) && (!panelSeen || pr.height > panel.height || (pr.top >= panel.top - 0.5 && pr.bottom <= panel.bottom + 0.5));
      popOk.push(inView && inCard);
      trig.click();
    }
    ok("(?) help panels stay inside their card or the viewport, no clipping", popOk.length === 5 && popOk.every(Boolean), popOk.join("/"));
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
  $("s-host").value = "";
  $("s-port").value = "";
  renderBuildPicker();
  try { restoreSession(JSON.parse(localStorage.getItem("toiki-session") || "{}")); } catch (_) {}
  restoreLastFlash();
  restoreRuns();
  restoreSettings();
  syncTransportUi();
  computeSessionId();
  checkBrowser();
  drawChart();
  restoreDevice();
  initSerialEvents();
  renderLinkStatus();
  renderDevices();
  refreshFlashControls();
  refreshBuildPreview();
  refreshExportState();
  updateFieldLayouts();
  window.addEventListener("resize", updateFieldLayouts);
  if ("ResizeObserver" in window) {
    const ro = new ResizeObserver(() => { updateFieldLayouts(); drawChart(); });
    if ($("sessionGrid")) ro.observe($("sessionGrid"));
    if ($("traceChart")) ro.observe($("traceChart"));
  }
  log("Loaded. Mode: real device.");

  $("mockBtn").addEventListener("click", () => {
    if (state.measuring) { log("Busy: stop the measurement before switching between Real and Mock."); return; }
    applyMode(state.mode === "mock" ? "serial" : "mock");
  });
  $("autoReconnect")?.addEventListener("change", () => {
    state.autoReconnect = !!$("autoReconnect").checked;
    persistSettings();
    log(`Auto-reconnect ${state.autoReconnect ? "on" : "off"} (host Feather USB serial link only; the BMP585 sensor is firmware-owned and host reconnect cannot re-initialise it).`);
    renderLinkStatus();
    if (!state.autoReconnect && state.measuring && state.link.state === "reconnecting") {
      state.link.state = "lost";
      state.measureStopRequested = true;
      setMeasureState("link lost");
      if (typeof state.measureWake === "function") state.measureWake();
    }
  });
  const onRateChange = () => { updateRateHelper(); recalcLastVerdict(); };
  $("m-expected-rate")?.addEventListener("input", onRateChange);
  $("m-expected-rate")?.addEventListener("change", onRateChange);
  ["s-date", "s-host", "s-port", "s-commit", "s-pio", "s-platform", "s-build-custom", "s-note", "s-endpoint"].forEach((id) =>
    $(id).addEventListener("input", () => { computeSessionId(); refreshBuildPreview(); refreshExportState(); persistSession(); }));
  $("s-transport").addEventListener("change", () => {
    const tr = $("s-transport").value;
    if (tr === "Mock") { if (state.mode !== "mock") { applyMode("mock"); return; } }
    else if (state.mode === "mock") { applyMode("serial"); $("s-transport").value = tr; }
    syncTransportUi();
    computeSessionId();
    refreshExportState();
    persistSession();
  });
  $("s-commit").addEventListener("input", () => { if (state.bin) setBin(new File([state.bin.data], state.bin.name)); });
  window.addEventListener("beforeunload", () => { cleanupSerial(); });
  if ("serial" in navigator && typeof navigator.serial.getPorts === "function") navigator.serial.getPorts().then(async (ports) => {
    for (const pt of ports) { if (pt.readable) { try { await pt.close(); log("Closed a previously-open granted port on load."); } catch (_) {} } }
  }).catch(() => {});
  $("confirmYesBtn").addEventListener("click", () => settleConfirm(true));
  $("confirmNoBtn").addEventListener("click", () => settleConfirm(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && confirmResolve) settleConfirm(false); });
  $("componentFilter").addEventListener("input", filterComponents);
  $("clearComponentsBtn").addEventListener("click", () => { setSelectedComponents([]); renderBuildPicker(); refreshBuildPreview(); refreshExportState(); persistSession(); });
  $("m-test").addEventListener("change", () => {
    $("m-duration").value = DEFAULT_DURATION_S[$("m-test").value] ?? 10;
  });

  const dz = $("dropzone");
  const pick = () => $("binFile").click();
  $("browseBin").addEventListener("click", pick);
  dz.addEventListener("click", (e) => { if (e.target === dz) pick(); });
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault(); dz.classList.remove("drag");
    const f = e.dataTransfer.files?.[0];
    if (f) setBin(f);
  });
  $("binFile").addEventListener("change", () => { const f = $("binFile").files?.[0]; if (f) setBin(f); });

  $("connectBtn").addEventListener("click", async () => {
    if (!claimPort("connect")) return;
    try {
      setFlashStatus(state.mode === "mock" ? "Connecting mock device…" : "Connecting — pick the USB serial port in the browser dialog.", "info");
      setFlashState("connecting");
      const ok = await connectAndIdentify();
      setFlashState("idle");
      const d = activeDevice();
      if (ok && d) setFlashStatus(`Connected: ${d.chip}${d.mac && d.mac !== "—" ? " · MAC " + d.mac : ""}${d.kind === "mock" ? " (mock)" : " · " + (d.portLabel || "USB serial")}.`, "ok");
      else if (!ok) { log("Connect failed — see log above."); setFlashStatus("Connect failed. See the log for the reason, fix it, then press Select again.", "bad"); }
    } finally { releasePortOwner("connect"); }
  });
  $("binOffset").addEventListener("change", refreshFlashControls);
  $("flashBtn").addEventListener("click", () => { if (actionDisabled($("flashBtn"))) return; flashBin(); });
  $("backupBtn").addEventListener("click", () => { if (actionDisabled($("backupBtn"))) return; backupFlash(); });
  $("cancelFlashBtn").addEventListener("click", () => {
    state.flash.cancel = true;
    $("cancelFlashBtn").disabled = true;
    setFlashStatus("Cancelling flash…", "warn");
    log("Cancel requested — aborting flash…");
  });
  $("startMeasureBtn").addEventListener("click", startMeasure);
  $("stopMeasureBtn").addEventListener("click", () => stopMeasurement("user"));
  $("dlCsvBtn").addEventListener("click", () => { if (actionDisabled($("dlCsvBtn"))) return; doExport("csv"); });
  $("dlTraceBtn").addEventListener("click", () => { if (actionDisabled($("dlTraceBtn"))) return; doExport("trace"); });
  $("dlJsonBtn").addEventListener("click", () => { if (actionDisabled($("dlJsonBtn"))) return; doExport("json"); });
  $("copyCsvBtn").addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); if (actionDisabled($("copyCsvBtn"))) return; doExport("copy"); });
  $("copyLogBtn")?.addEventListener("click", async (e) => { e.preventDefault(); e.stopPropagation(); try { await navigator.clipboard.writeText($("log").textContent); log("Log copied to clipboard."); } catch (_) { log("Copy failed — select log text manually."); } });
  $("clearLogBtn").addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (state.showRaw) { state.rawLines = []; state.rawDropped = 0; renderRawView(); }
    else { state.logText = ""; $("log").textContent = ""; }
  });
  $("rawToggleBtn")?.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    setRawView(!state.showRaw);
  });
  $("copyNoteBtn")?.addEventListener("click", async (e) => { e.preventDefault(); e.stopPropagation(); try { await navigator.clipboard.writeText($("s-note").value); log("Session note copied to clipboard."); } catch (_) { log("Copy failed — select the note text manually."); } });
  $("clearNoteBtn")?.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); $("s-note").value = ""; persistSession(); });

  $("exportMenuBtn")?.addEventListener("click", () => {
    if (actionDisabled($("exportMenuBtn"))) return;
    const menu = $("exportMenu"); const open = menu.hidden;
    menu.hidden = !open; $("exportMenuBtn").setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("click", (e) => {
    const menu = $("exportMenu");
    if (menu && !menu.hidden && !e.target.closest(".split-download")) { menu.hidden = true; $("exportMenuBtn")?.setAttribute("aria-expanded", "false"); }
  });
  $("railToggle")?.addEventListener("click", () => {
    const rail = document.querySelector(".rail"); const open = rail.classList.toggle("expanded");
    $("railToggle").setAttribute("aria-expanded", open ? "true" : "false");
    $("railToggle").textContent = open ? "«" : "»";
  });
  if (new URLSearchParams(location.search).has("selftest")) selfTest();
}
// ---------------------------------------------------------------- theme + hover help
function initTheme() {
  const wrap = $("themeSwitch");
  if (!wrap) return;
  const opts = [...wrap.querySelectorAll(".theme-opt")];
  const valid = opts.map((o) => o.dataset.themeValue);
  const apply = (v) => {
    if (!valid.includes(v)) v = "auto";
    document.documentElement.dataset.theme = v;
    opts.forEach((o) => o.setAttribute("aria-pressed", o.dataset.themeValue === v ? "true" : "false"));
    try { localStorage.setItem("toiki-theme", v); } catch (_) {}
    // The chart reads theme colours from CSS variables, so redraw on a theme change.
    if ($("traceChart")) drawChart();
  };
  let saved = "auto";
  try { saved = localStorage.getItem("toiki-theme") || "auto"; } catch (_) {}
  apply(saved);
  const toggle = $("themeDrawerToggle");
  const menu = $("themeOpts");
  const setOpen = (open) => {
    if (menu) menu.hidden = !open;
    wrap.classList.toggle("open", open);
    toggle?.setAttribute("aria-expanded", open ? "true" : "false");
  };
  setOpen(false);
  toggle?.addEventListener("click", (e) => { e.stopPropagation(); setOpen(!!menu && menu.hidden); });
  document.addEventListener("click", (e) => { if (!wrap.contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setOpen(false); });
  opts.forEach((o) => o.addEventListener("click", () => { apply(o.dataset.themeValue); setOpen(false); }));
}

// Mobile/touch section navigation: chevrons jump between the five panels.
function initSectionNav() {
  const nav = $("sectionNav");
  if (!nav) return;
  const items = [["flash", "Device"], ["session", "Session"], ["data", "Data"]];
  let idx = 0;
  const label = (i) => { const el = $("sectionNow"); if (el) el.textContent = items[i][1]; };
  const go = (i) => {
    idx = (i + items.length) % items.length;
    label(idx);
    const el = $(items[idx][0]);
    if (!el) return;
    if (el.tagName === "DETAILS") el.open = true;
    el.scrollIntoView({ block: "start" });
  };
  $("sectionPrev")?.addEventListener("click", () => go(idx - 1));
  $("sectionNext")?.addEventListener("click", () => go(idx + 1));
  const syncOnScroll = () => {
    const top = document.querySelector(".topbar")?.getBoundingClientRect().bottom || 0;
    let next = 0;
    items.forEach(([id], i) => { const el = $(id); if (el && el.getBoundingClientRect().top <= top + 24) next = i; });
    if (next !== idx) { idx = next; label(idx); }
  };
  window.addEventListener("scroll", syncOnScroll, { passive: true });
}

function initHelpPopover() {
  let pop = null;
  let pinned = null;
  let visible = null;
  let showTimer = 0;
  let hideTimer = 0;
  const ensurePop = () => {
    if (pop) return pop;
    pop = document.createElement("div");
    pop.className = "help-pop";
    pop.id = "helpPop";
    pop.setAttribute("role", "tooltip");
    pop.hidden = true;
    document.body.appendChild(pop);
    pop.addEventListener("pointerenter", () => { clearTimeout(hideTimer); });
    pop.addEventListener("pointerleave", () => { if (!pinned) hideTimer = setTimeout(hide, 260); });
    return pop;
  };
  const position = (trigger) => {
    const p = ensurePop();
    const r = trigger.getBoundingClientRect();
    const card = trigger.closest(".panel");
    // Narrow the panel to the card width so it never runs off the card edge.
    const baseMax = Math.min(340, Math.max(160, window.innerWidth - 16));
    p.style.maxWidth = card ? Math.min(baseMax, Math.max(160, card.getBoundingClientRect().width - 8)) + "px" : baseMax + "px";
    p.style.left = "8px";
    p.style.top = "8px";
    const pr = p.getBoundingClientRect();
    const gap = 8;
    // Keep the panel inside the trigger's card when it fits, else only inside the viewport.
    let minL = 8, maxL = window.innerWidth - pr.width - 8;
    let minT = 8, maxT = window.innerHeight - pr.height - 8;
    if (card) {
      const cr = card.getBoundingClientRect();
      if (cr.width >= pr.width + 8) { minL = Math.max(minL, cr.left + 4); maxL = Math.min(maxL, cr.right - 4 - pr.width); }
      if (cr.height >= pr.height + 8) { minT = Math.max(minT, cr.top + 4); maxT = Math.min(maxT, cr.bottom - 4 - pr.height); }
    }
    if (minL > maxL) { minL = 8; maxL = Math.max(8, window.innerWidth - pr.width - 8); }
    if (minT > maxT) { minT = 8; maxT = Math.max(8, window.innerHeight - pr.height - 8); }
    let left = r.left + r.width / 2 - pr.width / 2;
    left = Math.max(minL, Math.min(left, maxL));
    let top;
    if (trigger.closest(".output-tools")) {
      // Copy / Clear now sit BELOW the box, so their help opens below the tool
      // row (never over the log, note or output text). Only when the viewport
      // has no room below does it move above the row, and only if that clears
      // the box; otherwise it clamps to the viewport bottom.
      const wrap = trigger.closest(".output-wrap");
      const box = wrap ? wrap.firstElementChild : null;
      const boxBottom = box ? box.getBoundingClientRect().bottom : -Infinity;
      top = r.bottom + gap;
      if (top + pr.height > window.innerHeight - 8) {
        const above = r.top - pr.height - gap;
        top = above >= boxBottom ? above : Math.max(8, window.innerHeight - pr.height - 8);
      }
      top = Math.max(8, top);
    } else {
      top = r.bottom + gap;
      if (top + pr.height > maxT) top = Math.max(minT, r.top - pr.height - gap);
      top = Math.max(minT, Math.min(top, maxT));
    }
    p.style.left = Math.round(left) + "px";
    p.style.top = Math.round(top) + "px";
  };
  const hide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (visible) visible.removeAttribute("aria-describedby");
    if (pop) pop.hidden = true;
    visible = null;
  };
  const show = (trigger) => {
    const text = (trigger.dataset.help || "").trim();
    if (!text) return;
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    const p = ensurePop();
    if (visible && visible !== trigger) visible.removeAttribute("aria-describedby");
    p.textContent = text;
    p.hidden = false;
    visible = trigger;
    trigger.setAttribute("aria-describedby", "helpPop");
    position(trigger);
  };
  const triggerFor = (target) => {
    if (!(target instanceof Element)) return null;
    return target.closest(".help, [data-help]");
  };
  const scheduleHide = () => {
    if (pinned) return;
    hideTimer = setTimeout(hide, 260);
  };
  document.addEventListener("pointerover", (e) => {
    const trigger = triggerFor(e.target);
    if (trigger) {
      if (e.relatedTarget && trigger.contains(e.relatedTarget)) return;
      clearTimeout(hideTimer);
      if (pinned) return;
      if (visible === trigger) return;
      clearTimeout(showTimer);
      showTimer = setTimeout(() => show(trigger), 350);
      return;
    }
    if (pop && pop.contains(e.target)) clearTimeout(hideTimer);
  });
  document.addEventListener("pointerout", (e) => {
    const trigger = triggerFor(e.target);
    if (!trigger) return;
    const to = e.relatedTarget;
    if (to && (trigger.contains(to) || (pop && pop.contains(to)))) return;
    clearTimeout(showTimer);
    scheduleHide();
  });
  document.addEventListener("focusin", (e) => {
    const trigger = triggerFor(e.target);
    if (!trigger) return;
    let keyboard = false;
    try { keyboard = trigger.matches(":focus-visible"); } catch (_) {}
    if (keyboard) show(trigger);
  });
  document.addEventListener("focusout", (e) => {
    const trigger = triggerFor(e.target);
    if (trigger && pinned !== trigger) scheduleHide();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && visible) { pinned = null; hide(); }
  });
  document.addEventListener("click", (e) => {
    const trigger = triggerFor(e.target);
    if (trigger && (trigger.classList.contains("help") || trigger.getAttribute("aria-disabled") === "true")) {
      e.preventDefault();
      e.stopPropagation();
      if (pinned === trigger) {
        pinned = null;
        hide();
      } else {
        pinned = trigger;
        show(trigger);
      }
      return;
    }
    pinned = null;
    hide();
  }, true);
  window.addEventListener("scroll", () => { if (visible && pop && !pop.hidden) position(visible); }, true);
  window.addEventListener("resize", () => { if (visible && pop && !pop.hidden) position(visible); });
}

initHelpPopover();
initTheme();
initSectionNav();
loadBuildComponents().finally(init);
