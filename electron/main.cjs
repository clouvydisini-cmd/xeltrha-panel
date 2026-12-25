const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const path = require('node:path');
const net = require('node:net');

let mainWindow = null;
let serverHandle = null;

function canListen(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => tester.close(() => resolve(true)));
    tester.listen(port, '127.0.0.1');
  });
}

async function findFreePort(startPort) {
  for (let port = startPort; port < startPort + 40; port += 1) {
    if (await canListen(port)) return port;
  }
  throw new Error('Tidak ada port lokal yang kosong untuk panel.');
}

async function createWindow() {
  const dataDir = path.join(app.getPath('userData'), 'data');
  const requestedPort = Number(process.env.XELTRHA_PORT) || 3987;

  const { startServer } = require('../dist-server/server/index.js');
  const port = await findFreePort(requestedPort);
  serverHandle = await startServer({
    port,
    host: '127.0.0.1',
    dataDir,
    quiet: true,
  });

  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Xeltrha Panel',
    backgroundColor: '#070b14',
    icon: iconPath,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}/`);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    try {
      await createWindow();
    } catch (error) {
      dialog.showErrorBox(
        'Xeltrha Panel gagal dimulai',
        error instanceof Error ? error.message : String(error),
      );
      app.quit();
    }

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        try {
          await createWindow();
        } catch (error) {
          dialog.showErrorBox('Xeltrha Panel gagal dimulai', String(error));
        }
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    if (serverHandle) {
      try {
        void serverHandle.close();
      } catch {
        // The process is exiting anyway.
      }
      serverHandle = null;
    }
  });
}
