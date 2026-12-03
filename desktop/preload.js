// The only bridge between the game page and the app: a way to quit.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('senjeDesktop', {
  quit: () => ipcRenderer.send('senje:quit'),
  platform: process.platform,
});
