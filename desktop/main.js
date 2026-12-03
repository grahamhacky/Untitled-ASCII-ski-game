// SENJE Freestyle desktop app.
//
// The game is the self-contained build in game/index.html. Electron ships its
// own copy of the rendering engine, so the game runs entirely from the
// install folder: no browser, no web server and no internet. All network
// requests are blocked outright.

const { app, BrowserWindow, Menu, ipcMain, session } = require('electron');
const fs = require('fs');
const path = require('path');

app.setName('SENJE Freestyle');
// a game wants the GPU even on drivers Chromium is wary of, and keeps running
// at full rate when the window is in the background
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const single = app.requestSingleInstanceLock();
if (!single) app.quit();

const stateFile = () => path.join(app.getPath('userData'), 'window.json');

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    // first run: fullscreen, like most games
    return { fullscreen: true, width: 1600, height: 900 };
  }
}

function saveState(win) {
  try {
    const b = win.getNormalBounds();
    const s = { fullscreen: win.isFullScreen(), maximized: win.isMaximized(), x: b.x, y: b.y, width: b.width, height: b.height };
    fs.writeFileSync(stateFile(), JSON.stringify(s));
  } catch {
    // not worth failing over
  }
}

let win = null;

function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    title: 'SENJE Freestyle',
    x: st.x,
    y: st.y,
    width: st.width || 1600,
    height: st.height || 900,
    minWidth: 960,
    minHeight: 540,
    fullscreen: !!st.fullscreen,
    show: false,
    backgroundColor: '#0e1013',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false,
      devTools: !app.isPackaged || process.argv.includes('--devtools'),
    },
  });
  if (st.maximized && !st.fullscreen) win.maximize();
  win.once('ready-to-show', () => win.show());

  // F11 or Alt+Enter toggles fullscreen (the game's own F key works too)
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11' || (input.alt && input.key === 'Enter')) {
      win.setFullScreen(!win.isFullScreen());
      e.preventDefault();
    }
  });

  // the game never leaves its own page or opens other windows
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // recover from a GPU or renderer crash instead of leaving a dead window
  win.webContents.on('render-process-gone', (e, details) => {
    if (details.reason !== 'clean-exit' && win && !win.isDestroyed()) win.reload();
  });

  win.on('close', () => saveState(win));
  win.on('closed', () => {
    win = null;
  });
  win.loadFile(path.join(__dirname, 'game', 'index.html'));
}

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  if (!single) return;
  Menu.setApplicationMenu(null);
  // offline by design: nothing leaves this machine
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => cb({ cancel: true }));
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'fullscreen' || perm === 'pointerLock'));
  ipcMain.on('senje:quit', () => app.quit());
  createWindow();
});

app.on('window-all-closed', () => app.quit());
