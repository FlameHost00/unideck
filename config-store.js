// config-store.js
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');

const DEFAULT_PAGE = {
  id: 'page-1',
  name: 'Основная',
  cols: 4,
  rows: 3,
  buttons: []
};

const DEFAULT_CONFIG = {
  connection: { host: '127.0.0.1', port: 4455, password: '' },
  autoConnect: true,
  panel: {
    x: 100, y: 100, width: 420, height: 300,
    alwaysOnTop: true,
    locked: false,
    visible: true,
    startMinimized: false,
    showTooltips: true,
    appearance: {
      bgColor: '#1e1e1e',
      bgOpacity: 0.92,
      transparentBg: false,
      bgImage: '',
      borderRadius: 10,
      gap: 2,
      padding: 6,
      showDragHandle: true,
      borderColor: '#444444',
      borderWidth: 1
    }
  },
  deck: {
    activePage: 'page-1',
    pages: [DEFAULT_PAGE]
  }
};

function migratePage(p) {
  // Поддержка старых конфигов, где cols/rows были на уровне deck
  return {
    id: p.id,
    name: p.name || 'Страница',
    cols: p.cols || 4,
    rows: p.rows || 3,
    buttons: p.buttons || []
  };
}

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      const data = JSON.parse(raw);
      const deck = data.deck || {};
      // миграция: если у страниц нет cols/rows, берём из deck.gridCols/GridRows
      const legacyCols = deck.gridCols || 4;
      const legacyRows = deck.gridRows || 3;
      const pages = (deck.pages && deck.pages.length ? deck.pages : [DEFAULT_PAGE])
        .map(p => {
          const mp = migratePage(p);
          if (!p.cols) mp.cols = legacyCols;
          if (!p.rows) mp.rows = legacyRows;
          return mp;
        });
      return {
        ...DEFAULT_CONFIG, ...data,
        connection: { ...DEFAULT_CONFIG.connection, ...(data.connection || {}) },
        panel: {
          ...DEFAULT_CONFIG.panel, ...(data.panel || {}),
          appearance: {
            ...DEFAULT_CONFIG.panel.appearance,
            ...((data.panel && data.panel.appearance) || {})
          }
        },
        deck: {
          activePage: deck.activePage || pages[0].id,
          pages
        }
      };
    }
  } catch (err) {
    console.error('Ошибка чтения конфигурации:', err.message);
  }
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

function saveConfig(config) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Ошибка сохранения конфигурации:', err.message);
    return false;
  }
}

module.exports = { loadConfig, saveConfig, CONFIG_PATH };