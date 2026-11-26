const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopApp', {
  isElectron: true,
  platform: process.platform,
  openExternalAuth: (url) => ipcRenderer.invoke('desktop:open-external-auth', url),
  focusWindow: () => ipcRenderer.invoke('desktop:focus-window'),
});
