// renderer/panel.js
const gridEl = document.getElementById('grid');
const pagerEl = document.getElementById('pager');
const dragZone = document.getElementById('drag-zone');
const panelEl = document.getElementById('panel');
const panelBgEl = document.getElementById('panel-bg');

let deck = null;
let scenes = [];
let currentScene = null;
let audioInputs = [];
let sceneSources = [];
let locked = false;
let builtinIconsMap = {};
let tooltipsEnabled = true;
let recordActive = false;
let streamActive = false;
let virtualCamActive = false;
let replayBufferActive = false;

// ===== Перетаскивание =====
let dragging = false;
let dragStartX = 0, dragStartY = 0;
let winStartX = 0, winStartY = 0;

dragZone.addEventListener('mousedown', async (e) => {
  if (locked || e.button !== 0) return;
  dragging = true;
  dragStartX = e.screenX; dragStartY = e.screenY;
  const pos = await window.panelAPI.getPosition();
  winStartX = pos.x; winStartY = pos.y;
  e.preventDefault();
});
document.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  window.panelAPI.setPosition(
    winStartX + (e.screenX - dragStartX),
    winStartY + (e.screenY - dragStartY)
  );
});
document.addEventListener('mouseup', () => {
  if (dragging) { dragging = false; window.panelAPI.saveBounds(); }
});

// ===== Контекстное меню =====
document.addEventListener('contextmenu', async (e) => {
  e.preventDefault();
  const action = await window.panelAPI.showContextMenu(locked);
  if (action === 'settings') window.panelAPI.openSettings();
  else if (action === 'quit') window.panelAPI.quitApp();
  else if (action === 'lock') { locked = !locked; await window.panelAPI.setLocked(locked); }
  else if (action === 'alwaysOnTop') { await window.panelAPI.toggleAlwaysOnTop(); }
});

// ===== Оформление =====
function applyAppearance(a) {
  if (!a) return;
  if (a.transparentBg) {
    panelEl.style.backgroundColor = 'transparent';
    panelEl.style.borderColor = 'transparent';
    panelEl.style.borderWidth = '0px';
    panelEl.style.borderStyle = 'none';
  } else {
    const hex = a.bgColor || '#1e1e1e';
    const op = a.bgOpacity != null ? a.bgOpacity : 0.92;
    const r = parseInt(hex.slice(1, 3), 16) || 30;
    const g = parseInt(hex.slice(3, 5), 16) || 30;
    const b = parseInt(hex.slice(5, 7), 16) || 30;
    panelEl.style.backgroundColor = `rgba(${r},${g},${b},${op})`;
    panelEl.style.borderColor = a.borderColor || '#444444';
    const bw = a.borderWidth != null ? a.borderWidth : 1;
    panelEl.style.borderWidth = bw + 'px';
    panelEl.style.borderStyle = bw === 0 ? 'none' : 'solid';
  }
  panelEl.style.borderRadius = (a.borderRadius != null ? a.borderRadius : 10) + 'px';
  const pad = a.padding != null ? a.padding : 6;
  panelEl.style.padding = `0 ${pad}px ${pad}px ${pad}px`;
  gridEl.style.gap = (a.gap != null ? a.gap : 2) + 'px';
  updateDragHandleVisibility();
  if (a.bgImage) {
    const url = 'file:///' + a.bgImage.replace(/\\/g, '/');
    panelBgEl.style.backgroundImage = `url("${url}")`;
  } else {
    panelBgEl.style.backgroundImage = '';
  }
}

function updateDragHandleVisibility() {
  if (!dragZone) return;
  const show = !locked;
  dragZone.classList.toggle('hidden', !show);
  gridEl.style.paddingTop = show ? '14px' : '0px';
}

window.panelAPI.onAppearance((a) => applyAppearance(a));
window.panelAPI.onTooltips((enabled) => { tooltipsEnabled = !!enabled; render(); });

// ===== Статус и события =====
window.panelAPI.onStatus(({ status }) => { if (status === 'connected') refreshAll(); });

window.panelAPI.onEvent(({ eventType, eventData }) => {
  if (eventType === 'CurrentProgramSceneChanged') {
    currentScene = eventData.sceneName;
    render(); refreshSources();
  } else if (eventType === 'InputMuteStateChanged') {
    const item = audioInputs.find(a => a.name === eventData.inputName);
    if (item) { item.muted = eventData.inputMuted; render(); }
  } else if (eventType === 'SceneItemEnableStateChanged') {
    const item = sceneSources.find(s => s.id === eventData.sceneItemId);
    if (item) { item.enabled = eventData.sceneItemEnabled; render(); }
  }
   else if (eventType === 'RecordStateChanged') {
    recordActive = !!eventData.outputActive;
    render();
  } else if (eventType === 'StreamStateChanged') {
    streamActive = !!eventData.outputActive;
    render();
  } else if (eventType === 'VirtualCamStateChanged') {
    virtualCamActive = !!eventData.outputActive;
    render();
  } else if (eventType === 'ReplayBufferStateChanged') {
    replayBufferActive = !!eventData.outputActive;
    render();
  }
});

// ===== Загрузка данных OBS =====
async function refreshAll() {
  await refreshScenes();
  await refreshAudio();
  await refreshSources();
  await refreshOutputStatuses();
}

async function refreshOutputStatuses() {
  try {
    const r = await window.panelAPI.sendRequest('GetRecordStatus', {});
    if (r.ok) recordActive = !!r.data.outputActive;
    const s = await window.panelAPI.sendRequest('GetStreamStatus', {});
    if (s.ok) streamActive = !!s.data.outputActive;
    const v = await window.panelAPI.sendRequest('GetVirtualCamStatus', {});
    if (v.ok) virtualCamActive = !!v.data.outputActive;
    const rb = await window.panelAPI.sendRequest('GetReplayBufferStatus', {});
    if (rb.ok) replayBufferActive = !!rb.data.outputActive;
  } catch {}
  render();
}

async function refreshScenes() {
  const res = await window.panelAPI.sendRequest('GetSceneList', {});
  if (!res.ok) return;
  scenes = res.data.scenes || [];
  currentScene = res.data.currentProgramSceneName || currentScene;
  render();
}
async function refreshAudio() {
  const kinds = ['wasapi_input_capture','wasapi_output_capture','wasapi_process_output_capture','pulse_input_capture','pulse_output_capture','alsa_input_capture','coreaudio_input_capture','coreaudio_output_capture'];
  const names = new Set();
  for (const kind of kinds) {
    const res = await window.panelAPI.sendRequest('GetInputList', { inputKind: kind });
    if (res.ok && res.data && res.data.inputs) for (const inp of res.data.inputs) names.add(inp.inputName);
  }
  const sp = await window.panelAPI.sendRequest('GetSpecialInputs', {});
  if (sp.ok && sp.data) for (const key of ['mic1','mic2','mic3','mic4','desktop1','desktop2']) if (sp.data[key]) names.add(sp.data[key]);
  const list = [];
  for (const name of [...names].sort()) {
    const muteRes = await window.panelAPI.sendRequest('GetInputMute', { inputName: name });
    list.push({ name, muted: muteRes.ok ? !!muteRes.data.inputMuted : false });
  }
  audioInputs = list;
  render();
}
async function refreshSources() {
  if (!currentScene) { sceneSources = []; render(); return; }
  const res = await window.panelAPI.sendRequest('GetSceneItemList', { sceneName: currentScene });
  if (!res.ok) return;
  sceneSources = (res.data.sceneItems || []).map(it => ({
    id: it.sceneItemId, name: it.sourceName, enabled: !!it.sceneItemEnabled
  }));
  render();
}

// ===== Иконки =====
async function loadBuiltinIcons() {
  const list = await window.panelAPI.listIcons() || [];
  builtinIconsMap = {};
  for (const ic of list) builtinIconsMap['builtin:' + ic.id] = ic.path;
}
function resolveIconUrl(ref) {
  if (!ref) return '';
  if (ref.startsWith('builtin:')) {
    const p = builtinIconsMap[ref];
    return p ? 'file:///' + p.replace(/\\/g, '/') : '';
  }
  return 'file:///' + ref.replace(/\\/g, '/');
}

// ===== Рендер =====
function currentPage() {
  if (!deck || !deck.pages || !deck.pages.length) return null;
  return deck.pages.find(p => p.id === deck.activePage) || deck.pages[0];
}

function render() {
  pagerEl.innerHTML = '';
  if (deck && deck.pages && deck.pages.length > 1) {
    pagerEl.classList.add('visible');
    for (const p of deck.pages) {
      const dot = document.createElement('button');
      if (p.id === deck.activePage) dot.classList.add('active');
      dot.title = p.name;
      dot.onclick = async () => { deck.activePage = p.id; await window.panelAPI.deckSave(deck); render(); };
      pagerEl.appendChild(dot);
    }
  } else { pagerEl.classList.remove('visible'); }

  gridEl.innerHTML = '';
  const page = currentPage();
  if (!page) {
    gridEl.innerHTML = '<em style="color:#666;padding:8px;text-align:center;width:100%">Правый клик → Настройки</em>';
    return;
  }
  const cols = page.cols || 4;
  const rows = page.rows || 3;
  gridEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  gridEl.style.gridTemplateRows = `repeat(${rows}, 1fr)`;

  const rowsMap = new Map();
  for (const btn of page.buttons) {
    const r = Math.floor(btn.slot / cols);
    if (r < 0 || r >= rows) continue;
    if (!rowsMap.has(r)) rowsMap.set(r, []);
    rowsMap.get(r).push(btn);
  }

  for (let r = 0; r < rows; r++) {
    const btns = rowsMap.get(r) || [];
    if (!btns.length) continue;
    btns.sort((a, b) => (a.slot % cols) - (b.slot % cols));
    const rowEl = document.createElement('div');
    rowEl.className = 'row';
    rowEl.style.gridColumn = `1 / span ${cols}`;
    rowEl.style.gridRow = `${r + 1}`;
    rowEl.style.display = 'flex';
    rowEl.style.height = '100%';
    rowEl.style.minHeight = '0';
    rowEl.style.alignItems = 'stretch';
    rowEl.style.gap = getComputedStyle(gridEl).gap;
    rowEl.style.minWidth = '0';
    rowEl.style.overflow = 'visible';

    for (const btn of btns) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.style.flex = `1 1 0`;
      cell.style.minWidth = '0';
      cell.style.minHeight = '0';

      const el = document.createElement('button');
      el.className = 'btn';
      el.dataset.id = btn.id;
      applyShape(el, btn);
      const state = getButtonState(btn);
      renderButtonContent(el, btn, state);
      el.onclick = () => executeActions(btn);
      cell.appendChild(el);
      rowEl.appendChild(cell);
    }
    gridEl.appendChild(rowEl);
  }
  scheduleRefit();
}

function applyShape(el, btn) {
  const sh = btn.shape || { mode: 'fill', width: 100, height: 100 };
  el.style.width = '100%';
  el.style.height = '100%';
  el.style.aspectRatio = '';
  el.style.maxWidth = '';
  el.style.maxHeight = '';
  if (sh.mode === 'square') {
    el.style.width = 'auto';
    el.style.height = '100%';
    el.style.aspectRatio = '1 / 1';
    el.style.maxWidth = '100%';
  } else if (sh.mode === 'wide') {
    el.style.width = '100%';
    el.style.height = '60%';
  } else if (sh.mode === 'narrow') {
    el.style.width = '60%';
    el.style.height = '100%';
  } else if (sh.mode === 'custom') {
    el.style.width = (sh.width || 100) + '%';
    el.style.height = (sh.height || 100) + '%';
  }
}

function migrateButton(btn) {
  if (!btn.glow) btn.glow = { enabled: true, onColor: '#00b894', offColor: '#ff6b6b', intensity: 0.8 };
  if (btn.glow.onColor === '#4caf50') btn.glow.onColor = '#00b894';
  if (btn.glow.offColor === '#e53935') btn.glow.offColor = '#ff6b6b';
  if (!btn.bgHighlight) btn.bgHighlight = { enabled: false, onColor: '#00b894', offColor: '#ff6b6b' };
  if (!btn.borderHighlight) btn.borderHighlight = { enabled: false, onColor: '#00b894', offColor: '#ff6b6b' };
  if (!btn.icon) btn.icon = { mode: 'icon', on: '', off: '' };
  if (btn.icon.mode === 'label+icon') btn.icon.mode = 'icon';
  if (!btn.text) btn.text = { font: 'Segoe UI', size: 12, color: '#ffffff', bold: false, italic: false, position: 'bottom', on: '', off: '' };
  if (btn.text.on == null) btn.text.on = '';
  if (btn.text.off == null) btn.text.off = '';
  if (!btn.name) btn.name = '';
  if (!btn.shape) btn.shape = { mode: 'fill', width: 100, height: 100 };
  if (!btn.actions) btn.actions = [];
  if (btn.opacity != null) delete btn.opacity;
}

// ===== Состояние кнопки — по первому действию, поддерживающему состояние =====
function getButtonState(btn) {
  if (!btn.actions || !btn.actions.length) return null;
  for (const a of btn.actions) {
    if (a.type === 'scene' && a.target) {
      return a.target === currentScene;
    }
    if (a.type === 'previewScene' && a.target) {
      // для сцены предпросмотра — можно не отслеживать, пропускаем
      continue;
    }
    if (a.type === 'mic' && a.target) {
      const m = audioInputs.find(x => x.name === a.target);
      if (m) return !m.muted;
    }
    if (a.type === 'source' && a.sourceName) {
      const s = sceneSources.find(x => x.name === a.sourceName);
      if (s) return s.enabled;
    }
    if (a.type === 'record') return recordActive;
    if (a.type === 'stream') return streamActive;
    if (a.type === 'virtualCam') return virtualCamActive;
    if (a.type === 'replayBuffer') return replayBufferActive;
  }
  return null;
}

function renderButtonContent(el, btn, state) {
  migrateButton(btn);
  const ic = btn.icon;
  const txt = btn.text;
  const isOn = state === true;

  el.innerHTML = '';
  el.classList.remove('stack', 'with-container');
  el.style.backgroundColor = '';
  el.style.boxShadow = '';

  const mode = ic.mode || 'icon';

  let stateColor = null;
  if (btn.glow.enabled && state !== null) {
    stateColor = isOn ? btn.glow.onColor : btn.glow.offColor;
  }

  const visibleText = state === null
    ? (txt.on || txt.off || '')
    : (isOn ? (txt.on || '') : (txt.off || ''));

  const makeTextSpan = (text) => {
    const span = document.createElement('span');
    span.className = 'label';
    span.textContent = text || '';
    span.style.fontFamily = `'${txt.font}', sans-serif`;
    span.style.fontSize = txt.size + 'px';
    span.style.color = txt.color;
    span.style.fontWeight = txt.bold ? '700' : '400';
    span.style.fontStyle = txt.italic ? 'italic' : 'normal';
    return span;
  };

  const applyGlowTo = (node) => {
    if (!stateColor) return;
    node.style.filter = `drop-shadow(0 0 ${btn.glow.intensity * 10}px ${stateColor}) drop-shadow(0 0 ${btn.glow.intensity * 4}px ${stateColor})`;
  };

  // ===== Цвет =====
  if (mode === 'color') {
    const inner = document.createElement('div');
    inner.className = 'btn-inner';
    const group = document.createElement('div');
    group.className = 'btn-group color-block' + (visibleText ? '' : ' no-text');

    let bg;
    if (state !== null) {
      // Есть состояние ON/OFF — используем цвета из bgHighlight (вне зависимости от галочки)
      bg = isOn ? btn.bgHighlight.onColor : btn.bgHighlight.offColor;
    } else {
      // Состояние не определяется (например, профиль/коллекция) — показываем onColor как базовый
      bg = btn.bgHighlight.onColor || '#6c5ce7';
    }
    group.style.backgroundColor = bg;

    if (btn.borderHighlight.enabled && state !== null) {
      const c = isOn ? btn.borderHighlight.onColor : btn.borderHighlight.offColor;
      group.style.boxShadow = `inset 0 0 0 2px ${c}`;
    }
    if (stateColor) {
      group.style.filter = `drop-shadow(0 0 ${btn.glow.intensity * 10}px ${stateColor}) drop-shadow(0 0 ${btn.glow.intensity * 4}px ${stateColor})`;
    }
    if (visibleText) {
      const span = makeTextSpan(visibleText);
      span.style.textShadow = '0 1px 3px rgba(0,0,0,0.9), 0 0 4px rgba(0,0,0,0.7)';
      group.appendChild(span);
    }
    inner.appendChild(group);
    el.appendChild(inner);
    if (visibleText) fitText(el, group.querySelector('.label'), txt.size, null, group);
    setTooltip(el, btn, !!visibleText);
    return;
  }

  // ===== Текст =====
  if (mode === 'label') {
    const inner = document.createElement('div');
    inner.className = 'btn-inner';
    const group = document.createElement('div');
    group.className = 'btn-group color-block' + (visibleText ? '' : ' no-text');

    if (btn.bgHighlight.enabled && state !== null) {
      group.style.backgroundColor = isOn ? btn.bgHighlight.onColor : btn.bgHighlight.offColor;
    } else {
      group.style.backgroundColor = 'transparent';
    }
    if (btn.borderHighlight.enabled && state !== null) {
      const c = isOn ? btn.borderHighlight.onColor : btn.borderHighlight.offColor;
      group.style.boxShadow = `inset 0 0 0 2px ${c}`;
    }
    if (stateColor) {
      group.style.filter = `drop-shadow(0 0 ${btn.glow.intensity * 10}px ${stateColor}) drop-shadow(0 0 ${btn.glow.intensity * 4}px ${stateColor})`;
    }
    const span = makeTextSpan(visibleText || '');
    if (visibleText) span.style.textShadow = '0 1px 3px rgba(0,0,0,0.9), 0 0 4px rgba(0,0,0,0.7)';
    group.appendChild(span);
    inner.appendChild(group);
    el.appendChild(inner);
    if (visibleText) fitText(el, span, txt.size, null, group);
    setTooltip(el, btn, !!visibleText);
    return;
  }

  // ===== Иконка (и опционально текст) =====
  const imgRef = state === null ? ic.on : (isOn ? ic.on : (ic.off || ic.on));
  const iconUrl = resolveIconUrl(imgRef);

  if (mode === 'icon' && iconUrl) {
    if (btn.bgHighlight.enabled && state !== null) {
      el.style.backgroundColor = isOn ? btn.bgHighlight.onColor : btn.bgHighlight.offColor;
    }
    if (btn.borderHighlight.enabled && state !== null) {
      el.style.boxShadow = `inset 0 0 0 2px ${isOn ? btn.borderHighlight.onColor : btn.borderHighlight.offColor}`;
    }

    const hasText = !!visibleText;
    el.classList.add('stack');
    const inner = document.createElement('div');
    inner.className = 'btn-inner';
    const group = document.createElement('div');
    group.className = 'btn-group' + (hasText ? '' : ' no-text');
    const img = document.createElement('img');
    img.src = iconUrl; img.className = 'btn-img';
    applyGlowTo(group);
    group.appendChild(img);

    if (hasText) {
      const span = makeTextSpan(visibleText);
      group.appendChild(span);
      inner.appendChild(group);
      el.appendChild(inner);
      if (txt.position === 'top') group.style.flexDirection = 'column-reverse';
      fitText(el, span, txt.size, img, group);
    } else {
      inner.appendChild(group);
      el.appendChild(inner);
    }

    const fill = document.createElement('div');
    fill.className = 'btn-glowfill';
    fill.style.setProperty('--fill-color', stateColor ? hexToRgba(stateColor, 0.18) : 'rgba(255,255,255,0.05)');
    el.appendChild(fill);
    setTooltip(el, btn, hasText);
    return;
  }

  // Fallback
  const span = makeTextSpan(visibleText || '');
  el.appendChild(span);
  if (visibleText) fitText(el, span, txt.size);
  setTooltip(el, btn, !!visibleText);
}

function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16) || 255;
  const g = parseInt(hex.slice(3, 5), 16) || 255;
  const b = parseInt(hex.slice(5, 7), 16) || 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function setTooltip(el, btn, hasVisibleText) {
  if (!tooltipsEnabled) { el.removeAttribute('title'); return; }
  if (hasVisibleText) { el.removeAttribute('title'); return; }
  if (btn.name) el.title = btn.name;
  else el.removeAttribute('title');
}

// ===== Автокомпоновка =====
function adjustGroupLayout() {
  document.querySelectorAll('.btn-group').forEach(group => {
    const btnEl = group.closest('.btn');
    if (!btnEl) return;
    const rect = btnEl.getBoundingClientRect();
    if (rect.height > 0 && rect.width / rect.height > 1.3) group.classList.add('horizontal');
    else group.classList.remove('horizontal');
  });
}

function fitText(btnEl, spanEl, baseSize, imgEl, groupEl) {
  const minSize = 6;
  const maxSize = Math.max(baseSize * 3, 48);
  const horizontal = groupEl && groupEl.classList.contains('horizontal');
  let iconH = 0;
  if (imgEl) {
    const imgRect = imgEl.getBoundingClientRect();
    iconH = imgRect.height || 0;
  }
  let size = baseSize;
  if (iconH > 0) {
    const coef = (groupEl && groupEl.classList.contains('no-text')) ? 0.28 : 0.22;
    size = Math.min(maxSize, Math.max(minSize, Math.round(iconH * coef)));
  }
  spanEl.style.fontSize = size + 'px';

  const fits = () => {
    if (!spanEl.isConnected) return true;
    const btnRect = btnEl.getBoundingClientRect();
    const spanRect = spanEl.getBoundingClientRect();
    if (horizontal) {
      const imgRect = imgEl.getBoundingClientRect();
      if (imgRect.width + 6 + spanRect.width > btnRect.width + 1) return false;
      if (spanRect.height > btnRect.height + 1) return false;
    } else if (imgEl && groupEl) {
      const imgRect = imgEl.getBoundingClientRect();
      const totalH = imgRect.height + 3 + spanRect.height;
      if (totalH > btnRect.height + 1) return false;
      if (spanRect.width > btnRect.width + 1) return false;
    } else {
      if (spanRect.width > btnRect.width + 1) return false;
      if (spanRect.height > btnRect.height + 1) return false;
    }
    return true;
  };

  while (!fits() && size > minSize) {
    size -= 1;
    spanEl.style.fontSize = size + 'px';
  }

  if (!fits() && imgEl && groupEl) {
    let imgH = horizontal ? 80 : 72;
    while (!fits() && imgH > 30) {
      imgH -= 5;
      imgEl.style.maxHeight = imgH + '%';
      imgEl.style.height = imgH + '%';
      const newIconH = imgEl.getBoundingClientRect().height || 0;
      if (newIconH > 0) {
        size = Math.min(maxSize, Math.max(minSize, Math.round(newIconH * 0.22)));
        spanEl.style.fontSize = size + 'px';
      }
    }
  }
}

let fitTimer = null;
function scheduleRefit() {
  if (fitTimer) cancelAnimationFrame(fitTimer);
  fitTimer = requestAnimationFrame(() => {
    adjustGroupLayout();
    document.querySelectorAll('.btn').forEach(btnEl => {
      if (btnEl.classList.contains('empty')) return;
      const span = btnEl.querySelector('.label');
      const img = btnEl.querySelector('.btn-img');
      const group = btnEl.querySelector('.btn-group');
      if (span) {
        const btnData = findButtonByElement(btnEl);
        const base = btnData && btnData.text ? btnData.text.size : 12;
        fitText(btnEl, span, base, img, group);
      }
    });
  });
}

function findButtonByElement(el) {
  if (!el.dataset || !el.dataset.id) return null;
  const page = currentPage();
  if (!page) return null;
  return page.buttons.find(b => b.id === el.dataset.id) || null;
}

// ===== Выполнение действий =====
async function executeSingleAction(a) {
  if (!a || !a.type) return;
  const send = (type, data) => window.panelAPI.sendRequest(type, data);

  if (a.type === 'scene') {
    await send('SetCurrentProgramScene', { sceneName: a.target });
  } else if (a.type === 'previewScene') {
    await send('SetCurrentPreviewScene', { sceneName: a.target });
  } else if (a.type === 'mic') {
    if (!a.target) return; // защита
    const op = a.operation || 'toggle';
    if (op === 'toggle') {
      const r = await send('GetInputMute', { inputName: a.target });
      const cur = r.ok ? !!r.data.inputMuted : false;
      await send('SetInputMute', { inputName: a.target, inputMuted: !cur });
    } else {
      await send('SetInputMute', { inputName: a.target, inputMuted: op === 'mute' });
    }
  } else if (a.type === 'source') {
    const op = a.operation || 'toggle';
    // Найти sceneItemId по имени источника
    const listRes = await send('GetSceneItemList', { sceneName: a.sceneName });
    if (!listRes.ok) return;
    const item = (listRes.data.sceneItems || []).find(it => it.sourceName === a.sourceName);
    if (!item) return;
    let enable;
    if (op === 'toggle') enable = !item.sceneItemEnabled;
    else if (op === 'show') enable = true;
    else enable = false;
    await send('SetSceneItemEnabled', {
      sceneName: a.sceneName, sceneItemId: item.sceneItemId, sceneItemEnabled: enable
    });
  } else if (a.type === 'record') {
    const op = a.operation || 'start';
    if (op === 'start') await send('StartRecord', {});
    else if (op === 'stop') await send('StopRecord', {});
    else if (op === 'pause') await send('PauseRecord', {});
    else if (op === 'resume') await send('ResumeRecord', {});
    else if (op === 'toggle') {
      const r = await send('GetRecordStatus', {});
      const active = r.ok && r.data.outputActive;
      if (active) await send('StopRecord', {});
      else await send('StartRecord', {});
    }
  } else if (a.type === 'stream') {
    const op = a.operation || 'start';
    if (op === 'start') await send('StartStream', {});
    else if (op === 'stop') await send('StopStream', {});
    else if (op === 'toggle') {
      const r = await send('GetStreamStatus', {});
      const active = r.ok && r.data.outputActive;
      if (active) await send('StopStream', {});
      else await send('StartStream', {});
    }
  } else if (a.type === 'virtualCam') {
    const op = a.operation || 'start';
    if (op === 'start') await send('StartVirtualCam', {});
    else if (op === 'stop') await send('StopVirtualCam', {});
    else if (op === 'toggle') {
      const r = await send('GetVirtualCamStatus', {});
      const active = r.ok && r.data.outputActive;
      if (active) await send('StopVirtualCam', {});
      else await send('StartVirtualCam', {});
    }
  } else if (a.type === 'replayBuffer') {
    const op = a.operation || 'start';
    if (op === 'start') await send('StartReplayBuffer', {});
    else if (op === 'stop') await send('StopReplayBuffer', {});
    else if (op === 'save') await send('SaveReplayBuffer', {});
    else if (op === 'toggle') {
      const r = await send('GetReplayBufferStatus', {});
      const active = r.ok && r.data.outputActive;
      if (active) await send('StopReplayBuffer', {});
      else await send('StartReplayBuffer', {});
    }
  } else if (a.type === 'profile') {
    await send('SetCurrentProfile', { profileName: a.target });
  } else if (a.type === 'sceneCollection') {
    await send('SetCurrentSceneCollection', { sceneCollectionName: a.target });
  } else if (a.type === 'filter') {
    const op = a.operation || 'toggle';
    if (op === 'toggle') {
      const r = await send('GetSourceFilter', { sourceName: a.target, filterName: a.filterName });
      const cur = r.ok ? !!r.data.filterEnabled : false;
      await send('SetSourceFilterEnabled', {
        sourceName: a.target, filterName: a.filterName, filterEnabled: !cur
      });
    } else {
      await send('SetSourceFilterEnabled', {
        sourceName: a.target, filterName: a.filterName, filterEnabled: op === 'enable'
      });
    }
  }
}

async function executeActions(btn) {
  migrateButton(btn);
  const actions = btn.actions || [];
  for (const a of actions) {
    try {
      await executeSingleAction(a);
    } catch (e) {
      console.error('Ошибка действия', a, e);
    }
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ===== Состояние =====
window.panelAPI.onPanelState((state) => {
  locked = !!state.locked;
  updateDragHandleVisibility();
});
window.panelAPI.onDeckUpdate((newDeck) => { deck = newDeck; render(); });
window.addEventListener('resize', scheduleRefit);

// ===== Старт =====
(async () => {
  await loadBuiltinIcons();
  deck = await window.panelAPI.deckLoad();
  const appearance = await window.panelAPI.getAppearance();
  applyAppearance(appearance);
  try {
    const cfg = await window.panelAPI.loadConfig();
    if (cfg && cfg.panel && cfg.panel.showTooltips === false) tooltipsEnabled = false;
  } catch {}
  render();
  window.panelAPI.ready();
})();