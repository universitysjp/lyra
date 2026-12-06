const { app, BrowserWindow, screen } = require('electron');
const path = require('node:path');
const { registerYoutubeIpc } = require('./youtube.cjs');
const { createAppServer } = require('./server.cjs');
const {
  getStatus,
  registerBackendIpc,
  startIfEnabled,
  stop: stopBackend,
} = require('./backend.cjs');

let appServer;
let quitting = false;

async function createWindow() {
  // Fit inside the display work area. A fixed 1440x920 window on a 1366x768 screen
  // extends below the taskbar, which clips the fixed player bar at the bottom.
  const { workArea } = screen.getPrimaryDisplay();
  const width = Math.min(1440, workArea.width);
  const height = Math.min(920, workArea.height);

  const window = new BrowserWindow({
    x: workArea.x,
    y: workArea.y,
    width,
    height,
    minWidth: Math.min(1100, workArea.width),
    minHeight: Math.min(720, workArea.height),
    title: 'Lyra',
    backgroundColor: '#0b0d10',
    webPreferences: {
      preload: path.join(__dirname, '../preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.LYRA_DEV_URL;
  window.loadURL(devUrl ?? appServer.url);
}

app.whenReady().then(async () => {
  registerYoutubeIpc();
  registerBackendIpc();

  // Start the local stack without delaying the window; the renderer shows status in Settings.
  void startIfEnabled();

  if (!process.env.LYRA_DEV_URL) {
    appServer = await createAppServer();
  }

  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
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
  const shouldStop =
    !quitting && current.state === 'running' && !current.keepRunning;

  if (!shouldStop) {
    return;
  }

  event.preventDefault();
  quitting = true;
  void stopBackend().finally(() => app.quit());
});
