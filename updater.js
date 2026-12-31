// updater.js
const { app, BrowserWindow } = require('electron');
const { autoUpdater } = require('electron-updater');

let mainWindowRef = null;
let panelWindowRef = null;

function send(channel, payload) {
  const wins = [mainWindowRef, panelWindowRef];
  for (const w of wins) {
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

function initUpdater(mainWindow, panelWindow) {
  mainWindowRef = mainWindow;
  panelWindowRef = panelWindow;

  // Не скачиваем автоматически — пользователь решает
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    send('updater:status', { state: 'checking' });
  });

  autoUpdater.on('update-available', (info) => {
    send('updater:status', {
      state: 'available',
      version: info.version,
      releaseNotes: info.releaseNotes || '',
      releaseDate: info.releaseDate || ''
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    send('updater:status', { state: 'not-available', version: info.version });
  });

  autoUpdater.on('error', (err) => {
    send('updater:status', { state: 'error', message: err ? err.message : 'Unknown error' });
  });

  autoUpdater.on('download-progress', (progress) => {
    send('updater:status', {
      state: 'downloading',
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    send('updater:status', { state: 'downloaded', version: info.version });
  });

  // Проверка при запуске — только в собранном приложении
  if (app.isPackaged) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 5000);
  }
}

function registerUpdaterIpc(ipcMain) {
  ipcMain.handle('updater:check', async () => {
    if (!app.isPackaged) return { ok: false, error: 'not-packaged' };
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('updater:download', async () => {
    if (!app.isPackaged) return { ok: false, error: 'not-packaged' };
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('updater:install', async () => {
    if (!app.isPackaged) return { ok: false, error: 'not-packaged' };
    autoUpdater.quitAndInstall();
    return { ok: true };
  });

  ipcMain.handle('updater:getVersion', async () => ({ version: app.getVersion() }));
}

module.exports = { initUpdater, registerUpdaterIpc };