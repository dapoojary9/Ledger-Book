const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'production';
process.env.LEDGER_EMBEDDED = 'true';

let mainWindow = null;
let serverHandle = null;
let localOrigin = null;

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function isOAuthOrAppUrl(targetUrl, originUrl) {
  if (!targetUrl || targetUrl === 'about:blank') return true;
  try {
    const parsed = new URL(targetUrl);
    if (originUrl && parsed.origin === originUrl) return true;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host.endsWith('.accounts.google.com') ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.web.app') ||
      host === 'apis.google.com' ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

ipcMain.handle('desktop:open-external-auth', async (_event, targetUrl) => {
  if (typeof targetUrl !== 'string' || !localOrigin) {
    throw new Error('Desktop server is not ready.');
  }
  const parsed = new URL(targetUrl);
  if (parsed.origin !== localOrigin || !parsed.searchParams.has('desktopAuthNonce')) {
    throw new Error('Refused to open untrusted desktop auth URL.');
  }
  await shell.openExternal(parsed.toString());
  return true;
});

ipcMain.handle('desktop:focus-window', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  return true;
});

async function createMainWindow() {
  const { startServer } = require(path.join(
    __dirname,
    '..',
    'dist-electron',
    'server.cjs'
  ));

  const dataDir = path.join(app.getPath('userData'), 'data');
  const resourcesDist = path.join(process.resourcesPath || '', 'dist');
  const distDir = fs.existsSync(resourcesDist)
    ? resourcesDist
    : path.join(__dirname, '..', 'dist');

  serverHandle = await startServer({
    port: Number(process.env.PORT || 38450),
    host: '0.0.0.0',
    dataDir,
    distDir,
    isProduction: true,
    allowPortFallback: true,
  });

  localOrigin = `http://localhost:${serverHandle.port}`;

  const windowIconPath = fs.existsSync(path.join(distDir, 'pwa-512x512.png'))
    ? path.join(distDir, 'pwa-512x512.png')
    : path.join(__dirname, '..', 'public', 'pwa-512x512.png');

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    title: 'LedgerSheet — Accounting & Inventory',
    icon: windowIconPath,
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Print Invoice / Page',
          accelerator: 'CmdOrCtrl+P',
          click: () => {
            if (mainWindow) mainWindow.webContents.print();
          },
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isOAuthOrAppUrl(url, localOrigin)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
        },
      };
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed external URLs
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(localOrigin);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  try {
    await createMainWindow();
  } catch (err) {
    console.error('Failed to start LedgerSheet desktop app:', err);
    app.quit();
  }

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (serverHandle) {
    try {
      serverHandle.wss.close();
      serverHandle.server.close();
    } catch {
      // Ignore cleanup errors on exit
    }
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
