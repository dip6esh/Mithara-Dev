const { contextBridge, ipcRenderer } = require("electron");

// The only thing the website can ask the desktop app to do: print a KOT.
contextBridge.exposeInMainWorld("mitharaDesktop", {
  printKot: (job) => ipcRenderer.invoke("print-kot", job),
});
