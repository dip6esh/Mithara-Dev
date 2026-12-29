const { contextBridge, ipcRenderer } = require("electron");

// The only things the website can ask the desktop app to do.
contextBridge.exposeInMainWorld("mitharaDesktop", {
  printKot: (job) => ipcRenderer.invoke("print-kot", job),
  openGoogleSignIn: (url) => ipcRenderer.invoke("google-signin", url),
});
