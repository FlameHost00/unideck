// renderer/settings.js
const $ = (id) => document.getElementById(id);
const statusEl = $('status');
const logEl = $('log');

function log(msg) {
  const time = new Date().toLocaleTimeString();
  logEl.textContent += `[${time}] ${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
}

function setStatus(status, detail) {
  const labels = {
    'disconnected': 'Не подключено',
    'connecting': 'Подключение…',
    'connected': 'Подключено',
    'reconnecting': 'Переподключение…',
    'error': 'Ошибка: ' + (detail || ''),
    'auth-failed': 'Ошибка: ' + (detail || 'Неверный пароль')
  };
  statusEl.className = 'status ' + status;
  statusEl.textContent = 'Статус: ' + (labels[status] || status);
  const connected = status === 'connected';
  $('btnConnect').disabled = connected;
  $('btnDisconnect').disabled = !connected;
}

// ===== Сворачиваемые секции =====

function initSections() {
  const headers = document.querySelectorAll('.section-header');
  headers.forEach(h => {
    const key = 'section.' + h.dataset.section;
    const section = h.closest('.section');
    // Восстановить состояние
    const saved = localStorage.getItem(key);
    if (saved === 'open') section.classList.add('open');
    else if (saved === 'closed') section.classList.remove('open');
    // По умолчанию: connection и deck открыты, остальные свёрнуты
    else if (h.dataset.section === 'connection' || h.dataset.section === 'deck') {
      section.classList.add('open');
    }
    h.onclick = () => {
      section.classList.toggle('open');
      localStorage.setItem(key, section.classList.contains('open') ? 'open' : 'closed');
    };
  });
}

// ===== Подключение =====

$('btnConnect').onclick = async () => {
  const host = $('host').value.trim();
  const port = Number($('port').value.trim());
  const password = $('password').value;
  if (!host || !port) { log('Укажите IP и порт'); return; }
  log(`Подключение к ${host}:${port}…`);
  setStatus('connecting');
  await window.obsAPI.connect(host, port, password);
};

$('btnDisconnect').onclick = async () => {
  log('Отключение…');
  await window.obsAPI.disconnect();
  setStatus('disconnected');
};

$('btnTest').onclick = async () => {
  const host = $('host').value.trim();
  const port = Number($('port').value.trim());
  const password = $('password').value;
  log('Проверка соединения…');
  const res = await window.obsAPI.testConnection(host, port, password);
  log(res.ok ? '✓ ' + res.message : '✗ ' + res.message);
};

// ===== Статус и события =====

window.obsAPI.onStatus(({ status, detail }) => {
  setStatus(status, detail);
  log(`Статус: ${status}${detail ? ' (' + detail + ')' : ''}`);
});

window.obsAPI.onLog((message) => log(message));

// ===== Загрузка сохранённых параметров =====

(async () => {
  const config = await window.obsAPI.loadConfig();
  if (config && config.connection) {
    $('host').value = config.connection.host || '127.0.0.1';
    $('port').value = config.connection.port || 4455;
    $('password').value = config.connection.password || '';
  }
  if (config && config.panel) {
    $('chkAlwaysOnTop').checked = !!config.panel.alwaysOnTop;
    $('chkLocked').checked = !!config.panel.locked;
    $('chkStartMinimized').checked = !!config.panel.startMinimized;
    $('chkShowTooltips').checked = config.panel.showTooltips !== false;
  }
  log('Параметры подключения загружены из конфигурации.');
})();

// ===== Запрос текущего статуса при старте =====

(async () => {
  try {
    const st = await window.obsAPI.getStatus();
    if (st && st.status === 'connected') setStatus('connected');
    else if (st && st.status === 'connecting') setStatus('connecting');
  } catch {}
})();

// ===== Оформление панели =====

async function applyAppearanceToUI(a) {
  if (!a) return;
  $('apBgColor').value = a.bgColor || '#1e1e1e';
  $('apBgOpacity').value = a.bgOpacity != null ? a.bgOpacity : 0.92;
  $('apBgOpacityVal').textContent = Number($('apBgOpacity').value).toFixed(2);
  $('apTransparentBg').checked = !!a.transparentBg;
  $('apBgImage').value = a.bgImage || '';
  $('apBorderRadius').value = a.borderRadius != null ? a.borderRadius : 10;
  $('apBorderRadiusVal').textContent = $('apBorderRadius').value + 'px';
  $('apGap').value = a.gap != null ? a.gap : 2;
  $('apGapVal').textContent = $('apGap').value + 'px';
  $('apPadding').value = a.padding != null ? a.padding : 6;
  $('apPaddingVal').textContent = $('apPadding').value + 'px';
  $('apBorderColor').value = a.borderColor || '#444444';
  $('apBorderWidth').value = a.borderWidth != null ? a.borderWidth : 1;
  $('apBorderWidthVal').textContent = $('apBorderWidth').value + 'px';
}

async function pushAppearancePatch(patch) {
  await window.obsAPI.setPanelAppearance(patch);
}

(async () => {
  try {
    const a = await window.obsAPI.getPanelAppearance();
    await applyAppearanceToUI(a);
  } catch {}
})();

$('apBgColor').oninput = (e) => pushAppearancePatch({ bgColor: e.target.value });
$('apBgOpacity').oninput = (e) => {
  $('apBgOpacityVal').textContent = Number(e.target.value).toFixed(2);
  pushAppearancePatch({ bgOpacity: Number(e.target.value) });
};
$('apTransparentBg').onchange = (e) => pushAppearancePatch({ transparentBg: e.target.checked });
$('apBorderRadius').oninput = (e) => {
  $('apBorderRadiusVal').textContent = e.target.value + 'px';
  pushAppearancePatch({ borderRadius: Number(e.target.value) });
};
$('apGap').oninput = (e) => {
  $('apGapVal').textContent = e.target.value + 'px';
  pushAppearancePatch({ gap: Number(e.target.value) });
};
$('apPadding').oninput = (e) => {
  $('apPaddingVal').textContent = e.target.value + 'px';
  pushAppearancePatch({ padding: Number(e.target.value) });
};
$('apBorderColor').oninput = (e) => pushAppearancePatch({ borderColor: e.target.value });
$('apBorderWidth').oninput = (e) => {
  $('apBorderWidthVal').textContent = e.target.value + 'px';
  pushAppearancePatch({ borderWidth: Number(e.target.value) });
};

$('apPickBg').onclick = async () => {
  const res = await window.obsAPI.pickBgImage();
  if (res.ok) {
    $('apBgImage').value = res.path;
    await pushAppearancePatch({ bgImage: res.path });
  }
};
$('apClearBg').onclick = async () => {
  $('apBgImage').value = '';
  await pushAppearancePatch({ bgImage: '' });
};

// ===== Плавающая панель =====

$('chkAlwaysOnTop').onchange = (e) => window.obsAPI.setAlwaysOnTop(e.target.checked);
$('chkLocked').onchange = (e) => window.obsAPI.setLocked(e.target.checked);
$('chkStartMinimized').onchange = (e) => window.obsAPI.setStartMinimized(e.target.checked);
$('chkShowTooltips').onchange = (e) => window.obsAPI.setShowTooltips(e.target.checked);

// ===== Инициализация =====
initSections();
setStatus('disconnected');
log('OBS Deck готов. Укажите параметры подключения и нажмите «Подключиться».');

// ===== Кастомное подтверждение закрытия с несохранёнными изменениями =====
window.obsAPI.onConfirmClose(() => {
  const modal = document.getElementById('confirmCloseModal');
  if (!modal) return;
  modal.classList.add('show');
  const finish = async (choice) => {
    modal.classList.remove('show');
    await window.obsAPI.closeChoice(choice);
  };
  document.getElementById('closeCancel').onclick = () => finish('cancel');
  document.getElementById('closeDiscard').onclick = () => finish('discard');
  document.getElementById('closeSave').onclick = () => finish('save');
});

// ===== Автообновление =====

async function initUpdaterUI() {
  try {
    const { version } = await window.obsAPI.updaterGetVersion();
    $('updCurrentVersion').textContent = version || '—';
  } catch {}

  window.obsAPI.onUpdaterStatus((payload) => {
    const statusEl = $('updStatus');
    const availEl = $('updAvailable');
    const progWrap = $('updProgressWrap');
    const progBar = $('updProgressBar');
    const progText = $('updProgressText');
    const downloadedEl = $('updDownloaded');

    const s = payload.state;
    if (s === 'checking') {
      statusEl.textContent = 'Проверка обновлений…';
      availEl.style.display = 'none';
      progWrap.style.display = 'none';
      downloadedEl.style.display = 'none';
    } else if (s === 'available') {
      statusEl.textContent = 'Найдено обновление.';
      availEl.style.display = '';
      progWrap.style.display = 'none';
      downloadedEl.style.display = 'none';
      $('updNewVersion').textContent = payload.version || '';
      $('updReleaseNotes').textContent = payload.releaseNotes || '';
      $('updModalVersion').textContent = payload.version || '';
      $('updModalNotes').textContent = payload.releaseNotes || '';
      document.getElementById('updateModal').classList.add('show');
    } else if (s === 'not-available') {
      statusEl.textContent = 'Установлена последняя версия.';
      availEl.style.display = 'none';
      progWrap.style.display = 'none';
      downloadedEl.style.display = 'none';
    } else if (s === 'error') {
      statusEl.textContent = 'Ошибка проверки: ' + (payload.message || '');
      availEl.style.display = 'none';
    } else if (s === 'downloading') {
      statusEl.textContent = 'Загрузка обновления…';
      availEl.style.display = 'none';
      progWrap.style.display = '';
      const p = Math.round(payload.percent || 0);
      progBar.style.width = p + '%';
      progText.textContent = p + '%';
    } else if (s === 'downloaded') {
      statusEl.textContent = 'Обновление готово к установке.';
      availEl.style.display = 'none';
      progWrap.style.display = 'none';
      downloadedEl.style.display = '';
    }
  });

  $('updCheckBtn').onclick = async () => {
    await window.obsAPI.updaterCheck();
  };
  $('updDownloadBtn').onclick = async () => {
    await window.obsAPI.updaterDownload();
  };
  $('updLaterBtn').onclick = () => {
    $('updAvailable').style.display = 'none';
  };
  $('updInstallBtn').onclick = async () => {
    await window.obsAPI.updaterInstall();
  };

    // ===== Модальное окно обновления =====
  document.getElementById('updModalLater').onclick = () => {
    document.getElementById('updateModal').classList.remove('show');
  };
  document.getElementById('updModalDownload').onclick = async () => {
    document.getElementById('updateModal').classList.remove('show');
    await window.obsAPI.updaterDownload();
  };
}

initUpdaterUI();