const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const { registerYoutubeIpc } = require('./youtube.cjs');
const { createAppServer } = require('./server.cjs');

let appServer;

async function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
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

app.on('before-quit', () => {
  appServer?.server.close();
});
