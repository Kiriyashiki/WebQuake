const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("__ELECTRON__", true);
contextBridge.exposeInMainWorld("__ELECTRON_API__", {
  fetch: (url, options) => ipcRenderer.invoke("desktop:fetch", url, options),
  log: (level, message) => ipcRenderer.invoke("desktop:log", level, message),
  debugLog: (message) => ipcRenderer.invoke("desktop:debugLog", message),
  clearDebugLog: () => ipcRenderer.invoke("desktop:clearDebugLog"),
  getAudioDirPath: () => ipcRenderer.invoke("desktop:getAudioDirPath"),
  listAudioFiles: () => ipcRenderer.invoke("desktop:listAudioFiles"),
  readAudioFile: (fileName) => ipcRenderer.invoke("desktop:readAudioFile", fileName),
  openUrl: (url) => ipcRenderer.invoke("desktop:openUrl", url),
  widgetOpen: (kind, options, settings) => ipcRenderer.invoke("widget:open", kind, options, settings),
  widgetClose: (kind) => ipcRenderer.invoke("widget:close", kind),
  widgetIsOpen: (kind) => ipcRenderer.invoke("widget:isOpen", kind),
  widgetGetState: (kind) => ipcRenderer.invoke("widget:getState", kind),
  widgetUpdateSettings: (kind, settings) => ipcRenderer.invoke("widget:updateSettings", kind, settings),
  widgetUpdateLatestReport: (report) => ipcRenderer.invoke("widget:updateLatestReport", report),
  widgetOnUpdate: (callback) => {
    ipcRenderer.on("widget:update", (_event, payload) => callback(payload));
  },
  widgetOnClosed: (callback) => {
    ipcRenderer.on("widget:closed", (_event, kind) => callback(kind));
  },
});
