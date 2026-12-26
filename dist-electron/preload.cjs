// electron/preload.ts
var import_electron = require("electron");
import_electron.contextBridge.exposeInMainWorld("electron", {
  resizeWindow: (width, height) => {
    import_electron.ipcRenderer.send("resize-window", { width, height });
  },
  // Native window full screen (issue #135); the same state F11 toggles.
  toggleFullscreen: () => {
    import_electron.ipcRenderer.send("toggle-fullscreen");
  },
  isFullscreen: () => import_electron.ipcRenderer.invoke("get-fullscreen"),
  onFullscreenChange: (callback) => {
    const listener = (_event, value) => callback(!!value);
    import_electron.ipcRenderer.on("fullscreen-changed", listener);
    return () => {
      import_electron.ipcRenderer.removeListener("fullscreen-changed", listener);
    };
  },
  isElectron: true,
  onOutboundAudio: (callback) => {
    import_electron.ipcRenderer.on("outbound-audio-data", (_event, data) => {
      callback(new Uint8Array(data));
    });
  },
  saveTextFile: (content, defaultFilename) => {
    return import_electron.ipcRenderer.invoke("save-text-file", { content, defaultFilename });
  }
});
