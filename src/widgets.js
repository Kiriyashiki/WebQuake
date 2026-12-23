import {
  checkIsDesktop,
  desktopWidgetClose,
  desktopWidgetIsOpen,
  desktopWidgetOnClosed,
  desktopWidgetOpen,
  desktopWidgetUpdateLatestReport,
  desktopWidgetUpdateSettings,
} from "./desktopBridge.js";
import { getLatestReportPayload } from "./sidebarUI.js";
import { normalizeHexColor } from "./colorPresets.js";

export const WIDGET_DEFINITIONS = [
  {
    id: "latest-report",
    name: "Latest Report",
    nameJa: "最新地震情報",
    description: "Mirrors the latest earthquake report from the sidebar. • サイドバーの最新地震情報を表示します。",
    windowTitle: "KyoQuake — Latest Report",
    width: 337,
    height: 89,
    settings: [
      {
        key: "backgroundColor",
        type: "color",
        label: "Background Color",
        labelJa: "背景色",
        defaultValue: "#000000",
      },
    ],
  },
];

const STORAGE_PREFIX = "widget-settings-";
const _openStates = new Map();

export function getWidgetDefinition(id) {
  return WIDGET_DEFINITIONS.find((def) => def.id === id) || null;
}

export function getWidgetSettings(id) {
  const def = getWidgetDefinition(id);
  const defaults = {};
  for (const setting of def?.settings || []) {
    defaults[setting.key] = setting.defaultValue;
  }

  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${id}`);
    if (!raw) return defaults;
    const stored = JSON.parse(raw);
    if (!stored || typeof stored !== "object") return defaults;
    const merged = { ...defaults, ...stored };
    for (const setting of def?.settings || []) {
      if (setting.type === "color") {
        merged[setting.key] = normalizeHexColor(merged[setting.key], setting.defaultValue);
      }
    }
    return merged;
  } catch (err) {
    console.warn(`[widgets] Failed to read settings for ${id}:`, err);
    return defaults;
  }
}

function saveWidgetSettings(id, settings) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${id}`, JSON.stringify(settings));
  } catch (err) {
    console.warn(`[widgets] Failed to save settings for ${id}:`, err);
  }
}

function setWidgetOpenState(id, isOpen) {
  _openStates.set(id, isOpen);
  const button = document.getElementById(`widget-${id}-toggle-btn`);
  if (!button) return;

  button.textContent = isOpen ? "Close" : "Open";
  button.classList.toggle("is-open", isOpen);
  button.setAttribute("aria-pressed", isOpen ? "true" : "false");
  button.title = isOpen
    ? "Close widget • ウィジェットを閉じる"
    : "Open widget • ウィジェットを開く";
}

function createColorSetting(def, setting, settings) {
  const group = document.createElement("div");
  group.className = "dropdown-group widget-color-setting";

  const label = document.createElement("label");
  label.htmlFor = `widget-${def.id}-${setting.key}-picker`;
  label.textContent = `${setting.label} · ${setting.labelJa}`;

  const row = document.createElement("div");
  row.className = "widget-color-controls";

  const picker = document.createElement("input");
  picker.type = "color";
  picker.id = `widget-${def.id}-${setting.key}-picker`;
  picker.className = "preset-picker-input";
  picker.value = (settings[setting.key] || setting.defaultValue).toLowerCase();

  const hex = document.createElement("input");
  hex.type = "text";
  hex.id = `widget-${def.id}-${setting.key}-hex`;
  hex.className = "search-input widget-color-hex mono";
  hex.maxLength = 7;
  hex.value = (settings[setting.key] || setting.defaultValue).toUpperCase();

  const apply = (value) => {
    settings[setting.key] = normalizeHexColor(value, setting.defaultValue);
    saveWidgetSettings(def.id, settings);
    desktopWidgetUpdateSettings(def.id, settings).catch(() => {});
  };

  picker.addEventListener("input", (event) => {
    const value = event.target.value.toUpperCase();
    hex.value = value;
    hex.classList.remove("invalid");
    apply(value);
  });

  hex.addEventListener("input", (event) => {
    let value = event.target.value.trim();
    if (value && !value.startsWith("#")) value = `#${value}`;
    if (/^#[0-9A-Fa-f]{6}$/.test(value)) {
      picker.value = value.toLowerCase();
      hex.classList.remove("invalid");
      apply(value);
    } else {
      hex.classList.add("invalid");
    }
  });

  hex.addEventListener("blur", () => {
    let value = hex.value.trim();
    if (value && !value.startsWith("#")) value = `#${value}`;
    if (/^#[0-9A-Fa-f]{6}$/.test(value)) {
      hex.value = value.toUpperCase();
      picker.value = value.toLowerCase();
      hex.classList.remove("invalid");
      apply(value);
    } else {
      hex.value = picker.value.toUpperCase();
      hex.classList.remove("invalid");
    }
  });

  row.append(picker, hex);
  group.append(label, row);
  return group;
}

function createWidgetSettingItem(def) {
  const settings = getWidgetSettings(def.id);

  const item = document.createElement("div");
  item.className = "widget-setting-item";
  item.dataset.widgetId = def.id;

  const header = document.createElement("div");
  header.className = "widget-setting-header";

  const text = document.createElement("div");
  text.className = "widget-setting-text";

  const name = document.createElement("div");
  name.className = "widget-setting-name";
  name.textContent = `${def.name} · ${def.nameJa}`;

  const description = document.createElement("div");
  description.className = "widget-setting-desc";
  description.textContent = def.description;

  text.append(name, description);

  const button = document.createElement("button");
  button.type = "button";
  button.id = `widget-${def.id}-toggle-btn`;
  button.className = "preset-action-btn widget-toggle-btn";
  button.textContent = "Open";

  header.append(text, button);
  item.appendChild(header);

  if (def.settings.length > 0) {
    const options = document.createElement("div");
    options.className = "widget-setting-options";
    for (const setting of def.settings) {
      if (setting.type === "color") {
        options.appendChild(createColorSetting(def, setting, settings));
      }
    }
    item.appendChild(options);
  }

  return { item, button };
}

export async function initWidgetsUI() {
  const wrapper = document.getElementById("widgets-settings-wrapper");
  const list = document.getElementById("widgets-settings-list");
  if (!wrapper || !list) return;

  if (!checkIsDesktop()) {
    wrapper.classList.add("hidden");
    return;
  }

  wrapper.classList.remove("hidden");
  list.replaceChildren();

  for (const def of WIDGET_DEFINITIONS) {
    const { item, button } = createWidgetSettingItem(def);
    list.appendChild(item);

    desktopWidgetUpdateSettings(def.id, getWidgetSettings(def.id)).catch(() => {});
    setWidgetOpenState(def.id, false);

    button.addEventListener("click", async () => {
      const isOpen = _openStates.get(def.id) === true;
      try {
        if (isOpen) {
          await desktopWidgetClose(def.id);
          setWidgetOpenState(def.id, false);
        } else {
          const settings = getWidgetSettings(def.id);
          await desktopWidgetUpdateSettings(def.id, settings);
          const opened = await desktopWidgetOpen(
            def.id,
            { title: def.windowTitle, width: def.width, height: def.height },
            settings,
          );
          setWidgetOpenState(def.id, opened !== false);
        }
      } catch (err) {
        console.warn(`[widgets] Failed to toggle ${def.id}:`, err);
        const open = await desktopWidgetIsOpen(def.id).catch(() => false);
        setWidgetOpenState(def.id, Boolean(open));
      }
    });

    desktopWidgetIsOpen(def.id)
      .then((isOpen) => setWidgetOpenState(def.id, Boolean(isOpen)))
      .catch(() => {});
  }

  desktopWidgetOnClosed((kind) => {
    if (kind) setWidgetOpenState(kind, false);
  }).catch(() => {});

  desktopWidgetUpdateLatestReport(getLatestReportPayload()).catch(() => {});

  document.addEventListener("latest-report-changed", (event) => {
    desktopWidgetUpdateLatestReport(event.detail?.report ?? null).catch(() => {});
  });
}
