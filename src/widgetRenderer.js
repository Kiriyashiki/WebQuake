import "../styles/widget.css";
import { createStaticReportItem } from "./sidebarUI.js";
import {
  applyColorPreset,
  getActivePresetName,
  normalizeHexColor,
  STORAGE_KEY_ACTIVE_PRESET,
  STORAGE_KEY_CUSTOM_PRESETS,
} from "./colorPresets.js";
import {
  desktopWidgetGetState,
  desktopWidgetOnUpdate,
  getCurrentWidgetKind,
} from "./desktopBridge.js";

const DEFAULT_BACKGROUND = "#000000";
const kind = getCurrentWidgetKind() || "latest-report";

let currentSettings = { backgroundColor: DEFAULT_BACKGROUND };
let currentReport = null;
let initialized = false;
const pendingUpdates = [];

function applySettings(settings) {
  const value = settings?.backgroundColor;
  currentSettings.backgroundColor = normalizeHexColor(value, DEFAULT_BACKGROUND);
  document.documentElement.style.setProperty("--widget-bg", currentSettings.backgroundColor);
  document.body.style.backgroundColor = currentSettings.backgroundColor;
}

function createPlaceholder() {
  const item = document.createElement("li");
  item.className = "eq-item placeholder widget-eq-item";
  const label = document.createElement("span");
  label.className = "mono muted";
  label.textContent = "No earthquake events";
  item.appendChild(label);
  return item;
}

function renderReport() {
  const root = document.getElementById("widget-root");
  if (!root) return;
  root.replaceChildren(currentReport ? createStaticReportItem(currentReport) : createPlaceholder());
}

function handleUpdate(payload) {
  if (!initialized) {
    pendingUpdates.push(payload);
    return;
  }
  if (!payload || typeof payload !== "object") return;

  if (payload.type === "settings" && payload.settings) {
    applySettings(payload.settings);
  } else if (payload.type === "latestReport") {
    currentReport = payload.report || null;
    renderReport();
  }
}

applyColorPreset(getActivePresetName());
applySettings(currentSettings);
renderReport();

window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY_ACTIVE_PRESET || event.key === STORAGE_KEY_CUSTOM_PRESETS) {
    applyColorPreset(getActivePresetName());
    renderReport();
  }
});

try {
  await desktopWidgetOnUpdate(handleUpdate);
  const state = await desktopWidgetGetState(kind);
  if (state?.settings) {
    applySettings(state.settings);
  }
  currentReport = state?.latestReport || null;
  renderReport();
} catch (err) {
  console.warn("[widget] Failed to load widget state:", err);
}

initialized = true;
for (const update of pendingUpdates.splice(0)) {
  handleUpdate(update);
}
