const { app, BrowserWindow, screen } = require('electron');
const path = require('node:path');
const { registerYoutubeIpc } = require('./youtube.cjs');
const { createAppServer } = require('./server.cjs');
const { acquireSingleInstance } = require('./single-instance.cjs');

let appServer;
let appServerPromise;
let mainWindow;
let windowPromise;
let quitting = false;

async function createWindow() {
  // Fit inside the display work area. A fixed 1440x920 window on a 1366x768 screen
  // extends below the taskbar, which clips the fixed player bar at the bottom.
  const { workArea } = screen.getPrimaryDisplay();
  const width = Math.min(1440, workArea.width);
  const height = Math.min(920, workArea.height);

  mainWindow = new BrowserWindow({
    x: workArea.x,
    y: workArea.y,
    width,
    height,
    minWidth: Math.min(1100, workArea.width),
    minHeight: Math.min(720, workArea.height),
    title: 'Lyra',
    icon: path.join(__dirname, '../../assets/icons/lyra.png'),
    backgroundColor: '#0b0d10',
    webPreferences: {
      preload: path.join(__dirname, '../preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.LYRA_DEV_URL;
  mainWindow.loadURL(devUrl ?? appServer.url);
  return mainWindow;
}

function ensureWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return Promise.resolve(mainWindow);
  }

  if (!windowPromise) {
    windowPromise = (async () => {
      if (!process.env.LYRA_DEV_URL && !appServer) {
        appServerPromise ??= createAppServer();
        appServer = await appServerPromise;
      }

      return createWindow();
    })().finally(() => {
      windowPromise = null;
    });
  }

  return windowPromise;
}

const focusPendingInstance = acquireSingleInstance(
  app,
  () => mainWindow,
  () => {
    void ensureWindow();
  },
);

if (focusPendingInstance) {
  const {
    getStatus,
    registerBackendIpc,
    startIfEnabled,
    stop: stopBackend,
  } = require('./backend.cjs');

  app.whenReady().then(async () => {
    registerYoutubeIpc();
    registerBackendIpc();

    // Start the local stack without delaying the window; the renderer shows status in Settings.
    void startIfEnabled();

    await ensureWindow();
    focusPendingInstance();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void ensureWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    appServer?.server.close();

    const current = getStatus();
    const shouldStop = !quitting && current.hasContainers && !current.keepRunning;

    if (!shouldStop) {
      return;
    }

    event.preventDefault();
    quitting = true;
    void stopBackend().finally(() => app.quit());
  });
}
