// preload.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('obsAPI', {
  connect: (host, port, password) => ipcRenderer.invoke('obs:connect', { host, port, password }),
  disconnect: () => ipcRenderer.invoke('obs:disconnect'),
  testConnection: (host, port, password) => ipcRenderer.invoke('obs:test', { host, port, password }),
  getStatus: () => ipcRenderer.invoke('obs:getStatus'),
  sendRequest: (type, data) => ipcRenderer.invoke('obs:request', { type, data }),
  loadConfig: () => ipcRenderer.invoke('config:load'),
  saveConfig: (config) => ipcRenderer.invoke('config:save', config),

  setAlwaysOnTop: (v) => ipcRenderer.invoke('panel:setAlwaysOnTop', v),
  setLocked: (v) => ipcRenderer.invoke('panel:setLocked', v),
  setStartMinimized: (v) => ipcRenderer.invoke('panel:setStartMinimized', v),
  setShowTooltips: (v) => ipcRenderer.invoke('panel:setShowTooltips', v),

  setPanelAppearance: (patch) => ipcRenderer.invoke('panel:setAppearance', patch),
  getPanelAppearance: () => ipcRenderer.invoke('panel:getAppearance'),
  pickBgImage: () => ipcRenderer.invoke('panel:pickBgImage'),

  fitPanel: (cols, rows, cellSize) => ipcRenderer.invoke('panel:fit', { cols, rows, cellSize }),
  updatePanelMinSize: (cols, rows) => ipcRenderer.invoke('panel:updateMinSize', { cols, rows }),
  updaterCheck: () => ipcRenderer.invoke('updater:check'),
  updaterDownload: () => ipcRenderer.invoke('updater:download'),
  updaterInstall: () => ipcRenderer.invoke('updater:install'),
  updaterGetVersion: () => ipcRenderer.invoke('updater:getVersion'),
  onUpdaterStatus: (cb) => ipcRenderer.on('updater:status', (_e, p) => cb(p)),

  deckLoad: () => ipcRenderer.invoke('deck:load'),
  deckSave: (deck) => ipcRenderer.invoke('deck:save', deck),
  deckPreview: (deck) => ipcRenderer.invoke('deck:preview', deck),

  pickImage: () => ipcRenderer.invoke('assets:pickImage'),
  listIcons: () => ipcRenderer.invoke('icons:list'),

  closeChoice: (choice) => ipcRenderer.invoke('settings:closeChoice', choice),

  onStatus: (cb) => ipcRenderer.on('obs:status', (_e, p) => cb(p)),
  onEvent: (cb) => ipcRenderer.on('obs:event', (_e, p) => cb(p)),
  onLog: (cb) => ipcRenderer.on('obs:log', (_e, m) => cb(m)),
  onDeckUpdate: (cb) => ipcRenderer.on('deck:update', (_e, d) => cb(d)),
  onConfirmClose: (cb) => ipcRenderer.on('settings:confirmClose', () => cb())
});

contextBridge.exposeInMainWorld('panelAPI', {
  getPosition: () => ipcRenderer.invoke('panel:getPosition'),
  setPosition: (x, y) => ipcRenderer.invoke('panel:setPosition', { x, y }),
  saveBounds: () => ipcRenderer.invoke('panel:saveBounds'),

  sendRequest: (type, data) => ipcRenderer.invoke('obs:request', { type, data }),
  ready: () => ipcRenderer.send('panel:ready'),

  deckLoad: () => ipcRenderer.invoke('deck:load'),
  deckSave: (deck) => ipcRenderer.invoke('deck:save', deck),
  loadConfig: () => ipcRenderer.invoke('config:load'),

  listIcons: () => ipcRenderer.invoke('icons:list'),
  getAppearance: () => ipcRenderer.invoke('panel:getAppearance'),

  openSettings: () => ipcRenderer.invoke('app:openSettings'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  showContextMenu: (locked) => ipcRenderer.invoke('panel:contextMenu', locked),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('panel:toggleAlwaysOnTop'),
  setLocked: (v) => ipcRenderer.invoke('panel:setLocked', v),

  onStatus: (cb) => ipcRenderer.on('obs:status', (_e, p) => cb(p)),
  onEvent: (cb) => ipcRenderer.on('obs:event', (_e, p) => cb(p)),
  onPanelState: (cb) => ipcRenderer.on('panel:state', (_e, s) => cb(s)),
  onDeckUpdate: (cb) => ipcRenderer.on('deck:update', (_e, d) => cb(d)),
  onAppearance: (cb) => ipcRenderer.on('panel:appearance', (_e, a) => cb(a)),
  onTooltips: (cb) => ipcRenderer.on('panel:tooltips', (_e, v) => cb(v))
});