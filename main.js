// main.js
const { app, BrowserWindow, ipcMain, screen, Menu, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const ObsClient = require('./obs-client');
const { loadConfig, saveConfig, CONFIG_PATH } = require('./config-store');
const { initUpdater, registerUpdaterIpc } = require('./updater');

let mainWindow = null;
let panelWindow = null;
let isQuitting = false;
let pendingCloseResolve = null;
const obs = new ObsClient();

const ASSETS_DIR = path.join(__dirname, 'assets');
const BUILTIN_ICONS_DIR = path.join(ASSETS_DIR, 'builtin');

function sendToAll(channel, payload) {
  for (const w of [mainWindow, panelWindow]) {
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

obs.on('status', (status, detail) => sendToAll('obs:status', { status, detail }));
obs.on('event', (eventType, eventData) => sendToAll('obs:event', { eventType, eventData }));
obs.on('log', (message) => sendToAll('obs:log', message));

// ===== Окна =====

function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  mainWindow = new BrowserWindow({
    width: 720, height: 900,
    title: 'UniDeck — Настройки',
    backgroundColor: '#0a0e1a',
    icon: path.join(__dirname, 'assets', 'icon', 'icon-256.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  if (typeof initUpdater === 'function') {
    initUpdater(mainWindow, panelWindow);
  }

  mainWindow.on('close', async (e) => {
    if (isQuitting) return;
    e.preventDefault();
    let hasChanges = false;
    try {
      hasChanges = await mainWindow.webContents.executeJavaScript(
        'window.__deckHasUnsavedChanges ? window.__deckHasUnsavedChanges() : false'
      );
    } catch {}
    if (!hasChanges) { mainWindow.hide(); return; }

    // Показываем кастомное модальное окно в renderer
    const choice = await new Promise((resolve) => {
      pendingCloseResolve = resolve;
      mainWindow.webContents.send('settings:confirmClose');
    });
    if (choice === 'cancel') return;
    if (choice === 'save') {
      try {
        await mainWindow.webContents.executeJavaScript('window.__deckSaveNow ? window.__deckSaveNow() : null');
      } catch {}
    }
    mainWindow.hide();
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

ipcMain.handle('settings:closeChoice', async (_e, choice) => {
  if (pendingCloseResolve) {
    const r = pendingCloseResolve;
    pendingCloseResolve = null;
    r(choice);
  }
  return { ok: true };
});

function createPanelWindow() {
  const cfg = loadConfig();
  const p = cfg.panel;

  const displays = screen.getAllDisplays();
  const onScreen = displays.some(d => {
    const b = d.bounds;
    return p.x >= b.x - 50 && p.x < b.x + b.width - 50 &&
           p.y >= b.y - 50 && p.y < b.y + b.height - 50;
  });
  const x = onScreen ? p.x : 100;
  const y = onScreen ? p.y : 100;

  panelWindow = new BrowserWindow({
    x, y,
    width: p.width, height: p.height,
    minWidth: 120, minHeight: 80,
    frame: false,
    transparent: true,
    alwaysOnTop: !!p.alwaysOnTop,
    skipTaskbar: true,
    resizable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false
    }
  });
  panelWindow.setMenuBarVisibility(false);
  panelWindow.loadFile(path.join(__dirname, 'renderer', 'panel.html'));
  panelWindow.once('ready-to-show', () => panelWindow.show());
  panelWindow.on('closed', () => { panelWindow = null; });

  const persist = () => {
    if (!panelWindow || panelWindow.isDestroyed()) return;
    const b = panelWindow.getBounds();
    const cfg2 = loadConfig();
    cfg2.panel.x = b.x; cfg2.panel.y = b.y;
    cfg2.panel.width = b.width; cfg2.panel.height = b.height;
    saveConfig(cfg2);
  };
  panelWindow.on('moved', persist);
  panelWindow.on('resized', persist);
}

// ===== Запуск =====
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  createPanelWindow();
  const cfg = loadConfig();
  if (!cfg.panel.startMinimized) createMainWindow();
  initUpdater(mainWindow, panelWindow);
  registerUpdaterIpc(ipcMain);
  if (cfg.autoConnect) {
    setTimeout(() => {
      obs.connect(cfg.connection.host, Number(cfg.connection.port), cfg.connection.password || '');
    }, 1000);
  }
});

app.on('before-quit', () => { isQuitting = true; obs.disconnect(); });
app.on('window-all-closed', () => {
  if (!panelWindow) {
    obs.disconnect();
    if (process.platform !== 'darwin') app.quit();
  }
});

// ===== Конфиг =====
ipcMain.handle('config:load', async () => loadConfig());
ipcMain.handle('config:save', async (_e, c) => ({ ok: saveConfig(c) }));

// ===== OBS =====
ipcMain.handle('obs:connect', async (_e, { host, port, password }) => {
  const config = loadConfig();
  config.connection = { host, port, password };
  config.autoConnect = true;
  saveConfig(config);
  obs.connect(host, Number(port), password);
  return { ok: true };
});
ipcMain.handle('obs:disconnect', async () => { obs.disconnect(); return { ok: true }; });

ipcMain.handle('obs:test', async (_e, { host, port, password }) => {
  return new Promise((resolve) => {
    const test = new ObsClient();
    let done = false;
    const finish = (ok, message) => {
      if (done) return;
      done = true; test.disconnect(); resolve({ ok, message });
    };
    test.on('status', (s, d) => {
      if (s === 'connected') finish(true, 'Соединение установлено');
      else if (s === 'auth-failed') finish(false, 'Неверный пароль');
      else if (s === 'error') finish(false, 'Ошибка: ' + (d || ''));
    });
    setTimeout(() => finish(false, 'Таймаут (OBS не отвечает)'), 5000);
    test.connect(host, Number(port), password);
  });
});

ipcMain.handle('obs:request', async (_e, { type, data }) => {
  try { return { ok: true, data: await obs.sendRequest(type, data) }; }
  catch (err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('obs:getStatus', async () => {
  if (obs.identified) return { status: 'connected' };
  if (obs.connecting) return { status: 'connecting' };
  return { status: 'disconnected' };
});

// ===== Панель =====
ipcMain.handle('panel:setAlwaysOnTop', async (_e, v) => {
  if (panelWindow && !panelWindow.isDestroyed()) panelWindow.setAlwaysOnTop(!!v);
  const c = loadConfig(); c.panel.alwaysOnTop = !!v; saveConfig(c);
  return { ok: true };
});

ipcMain.handle('panel:setLocked', async (_e, v) => {
  const c = loadConfig(); c.panel.locked = !!v; saveConfig(c);
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.webContents.send('panel:state', { locked: !!v });
  }
  return { ok: true };
});

ipcMain.handle('panel:getPosition', async () => {
  if (!panelWindow || panelWindow.isDestroyed()) return { x: 0, y: 0 };
  const b = panelWindow.getBounds();
  return { x: b.x, y: b.y };
});

ipcMain.handle('panel:setPosition', async (_e, { x, y }) => {
  if (!panelWindow || panelWindow.isDestroyed()) return { ok: false };
  panelWindow.setPosition(Math.round(x), Math.round(y));
  return { ok: true };
});

ipcMain.handle('panel:saveBounds', async () => {
  if (!panelWindow || panelWindow.isDestroyed()) return { ok: false };
  const b = panelWindow.getBounds();
  const c = loadConfig();
  c.panel.x = b.x; c.panel.y = b.y; c.panel.width = b.width; c.panel.height = b.height;
  saveConfig(c);
  return { ok: true };
});

ipcMain.on('panel:ready', () => {
  if (panelWindow && !panelWindow.isDestroyed()) {
    const c = loadConfig();
    panelWindow.webContents.send('panel:state', { locked: !!c.panel.locked });
  }
  if (panelWindow && !panelWindow.isDestroyed() && obs.identified) {
    panelWindow.webContents.send('obs:status', { status: 'connected' });
  }
});

ipcMain.handle('panel:contextMenu', async (_e, locked) => {
  const cfg = loadConfig();
  return new Promise((resolve) => {
    let resolved = false;
    const done = (v) => { if (!resolved) { resolved = true; resolve(v); } };
    const menu = Menu.buildFromTemplate([
      { label: locked ? '🔓 Разблокировать положение' : '🔒 Закрепить положение', click: () => done('lock') },
      { label: cfg.panel.alwaysOnTop ? '📌 Снять поверх всех окон' : '📌 Поверх всех окон', click: () => done('alwaysOnTop') },
      { type: 'separator' },
      { label: '⚙ Настройки', click: () => done('settings') },
      { type: 'separator' },
      { label: '✕ Выход', click: () => done('quit') }
    ]);
    menu.popup({ window: panelWindow, callback: () => setTimeout(() => done(null), 100) });
  });
});

ipcMain.handle('panel:toggleAlwaysOnTop', async () => {
  const c = loadConfig();
  c.panel.alwaysOnTop = !c.panel.alwaysOnTop;
  saveConfig(c);
  if (panelWindow && !panelWindow.isDestroyed()) panelWindow.setAlwaysOnTop(c.panel.alwaysOnTop);
  return { ok: true, alwaysOnTop: c.panel.alwaysOnTop };
});

ipcMain.handle('panel:setStartMinimized', async (_e, v) => {
  const c = loadConfig(); c.panel.startMinimized = !!v; saveConfig(c);
  return { ok: true };
});

ipcMain.handle('panel:setShowTooltips', async (_e, v) => {
  const c = loadConfig(); c.panel.showTooltips = !!v; saveConfig(c);
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.webContents.send('panel:tooltips', !!v);
  }
  return { ok: true };
});

// ===== Оформление =====
ipcMain.handle('panel:setAppearance', async (_e, patch) => {
  const c = loadConfig();
  c.panel.appearance = { ...c.panel.appearance, ...patch };
  saveConfig(c);
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.webContents.send('panel:appearance', c.panel.appearance);
  }
  return { ok: true, appearance: c.panel.appearance };
});

ipcMain.handle('panel:getAppearance', async () => {
  const c = loadConfig();
  return c.panel.appearance;
});

ipcMain.handle('panel:pickBgImage', async () => {
  const result = await dialog.showOpenDialog(mainWindow || panelWindow, {
    title: 'Выбрать фоновое изображение',
    properties: ['openFile'],
    filters: [{ name: 'Изображения (включая GIF)', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }]
  });
  if (result.canceled || !result.filePaths.length) return { ok: false };
  return { ok: true, path: result.filePaths[0] };
});

ipcMain.handle('panel:fit', async (_e, { cols, rows, cellSize }) => {
  const c = loadConfig();
  const cell = cellSize || 64;
  const gap = c.panel.appearance.gap != null ? c.panel.appearance.gap : 2;
  const padding = c.panel.appearance.padding != null ? c.panel.appearance.padding : 6;
  const dragH = 14; // ручка всегда есть в разблокированном состоянии
  const w = cols * cell + gap * (cols - 1) + padding * 2;
  const h = rows * cell + gap * (rows - 1) + padding * 2 + dragH;
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.setSize(Math.round(w), Math.round(h));
  }
  c.panel.width = Math.round(w);
  c.panel.height = Math.round(h);
  saveConfig(c);
  return { ok: true };
});

ipcMain.handle('panel:updateMinSize', async (_e, { cols, rows }) => {
  if (!panelWindow || panelWindow.isDestroyed()) return { ok: true };
  const minCell = 32;
  const gap = 2;
  const padding = 6;
  const dragH = 14;
  const minW = Math.max(120, cols * minCell + gap * (cols - 1) + padding * 2);
  const minH = Math.max(80, rows * minCell + gap * (rows - 1) + padding * 2 + dragH);
  panelWindow.setMinimumSize(Math.round(minW), Math.round(minH));
  return { ok: true };
});

// ===== Настройки / выход =====
ipcMain.handle('app:openSettings', async () => { createMainWindow(); return { ok: true }; });
ipcMain.handle('app:quit', async () => {
  isQuitting = true; obs.disconnect(); app.quit();
  return { ok: true };
});

// ===== Колода =====
ipcMain.handle('deck:load', async () => loadConfig().deck);
ipcMain.handle('deck:save', async (_e, deck) => {
  const c = loadConfig(); c.deck = deck;
  const ok = saveConfig(c);
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.webContents.send('deck:update', deck);
  }
  return { ok };
});
ipcMain.handle('deck:preview', async (_e, deck) => {
  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.webContents.send('deck:update', deck);
  }
  return { ok: true };
});

// ===== Ассеты =====
ipcMain.handle('assets:pickImage', async () => {
  const result = await dialog.showOpenDialog(panelWindow || mainWindow, {
    title: 'Выбрать изображение',
    properties: ['openFile'],
    filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }]
  });
  if (result.canceled || !result.filePaths.length) return { ok: false };
  return { ok: true, path: result.filePaths[0] };
});

ipcMain.handle('icons:list', async () => {
  const dir = BUILTIN_ICONS_DIR;
  let list = [];
  try {
    const iconsPath = path.join(dir, 'icons.json');
    if (fs.existsSync(iconsPath)) {
      const raw = fs.readFileSync(iconsPath, 'utf8');
      list = JSON.parse(raw);
    }
  } catch (err) { console.error('Ошибка чтения icons.json:', err.message); }

  if (!Array.isArray(list) || !list.length) {
    try {
      const files = fs.readdirSync(dir)
        .filter(f => /\.(png|jpg|jpeg|gif|webp)$/i.test(f))
        .sort();
      list = files.map(f => ({
        id: f.replace(/\.(png|jpg|jpeg|gif|webp)$/i, ''),
        name: f.replace(/\.(png|jpg|jpeg|gif|webp)$/i, ''),
        file: f
      }));
    } catch (err) { console.error('Ошибка чтения папки иконок:', err.message); return []; }
  }

  return list
    .filter(i => i && i.file)
    .map(i => {
      const fullPath = path.join(dir, i.file);
      return {
        id: i.id || i.file.replace(/\.[^.]+$/, ''),
        name: i.name || i.id || i.file,
        path: fullPath,
        exists: fs.existsSync(fullPath)
      };
    })
    .filter(i => i.exists);
});