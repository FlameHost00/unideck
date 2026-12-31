// renderer/deck-editor.js
(function () {
  const $ = (id) => document.getElementById(id);

  let deck = null;
  let savedDeckJSON = '';
  let dirty = false;
  let obsScenes = [];
  let obsInputs = [];
  let obsProfiles = [];
  let obsSceneCollections = [];
  let obsAudioInputs = [];
  let builtinIcons = [];
  let selectedPageId = null;
  let selectedButtonId = null;

  // Кэш источников по сценам (sceneName -> [{id, name}])
  const sceneSourcesCache = {};

  // ===== Модальное окно =====
  function askText(title, defaultValue = '') {
    return new Promise((resolve) => {
      const backdrop = $('modalBackdrop');
      const titleEl = $('modalTitle');
      const input = $('modalInput');
      const okBtn = $('modalOk');
      const cancelBtn = $('modalCancel');
      titleEl.textContent = title;
      input.value = defaultValue;
      backdrop.classList.add('show');
      input.focus(); input.select();
      const cleanup = () => {
        backdrop.classList.remove('show');
        okBtn.onclick = null; cancelBtn.onclick = null; input.onkeydown = null;
      };
      okBtn.onclick = () => { const v = input.value.trim(); cleanup(); resolve(v || null); };
      cancelBtn.onclick = () => { cleanup(); resolve(null); };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') okBtn.click();
        else if (e.key === 'Escape') cancelBtn.click();
      };
    });
  }

  // ===== Проверка размера картинки =====
  function checkImageSize(path) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve({ ok: false });
      img.src = 'file:///' + path.replace(/\\/g, '/');
    });
  }
  async function pickImageChecked(maxSize = 256) {
    const res = await window.obsAPI.pickImage();
    if (!res.ok) return { ok: false, cancelled: true };
    const dim = await checkImageSize(res.path);
    if (!dim.ok) { alert('Не удалось открыть изображение.'); return { ok: false }; }
    if (dim.w > maxSize || dim.h > maxSize) {
      alert(`Размер картинки ${dim.w}×${dim.h} превышает допустимый максимум ${maxSize}×${maxSize}. Пожалуйста, выберите картинку меньшего размера.`);
      return { ok: false };
    }
    return { ok: true, path: res.path };
  }

  // ===== Грязный флаг =====
  function markDirty() { dirty = true; updateSaveUI(); }
  function markClean() { dirty = false; updateSaveUI(); }
  function updateSaveUI() {
    const btn = $('btnSaveDeck');
    const ind = $('saveIndicator');
    if (btn) btn.disabled = !dirty;
    if (ind) ind.style.display = dirty ? '' : 'none';
  }

  window.__deckHasUnsavedChanges = () => dirty;
  window.__deckSaveNow = async () => {
    if (!dirty) return;
    await window.obsAPI.deckSave(deck);
    savedDeckJSON = JSON.stringify(deck);
    markClean();
  };

  // ===== Загрузка данных OBS =====

  async function loadAudioInputs() {
    const kinds = [
      'wasapi_input_capture',      // микрофон (Windows)
      'wasapi_output_capture',     // системный звук (Windows)
      'wasapi_process_output_capture', // захват приложения (Windows)
      'pulse_input_capture',       // микрофон (Linux)
      'pulse_output_capture',      // системный звук (Linux)
      'alsa_input_capture',        // Linux
      'coreaudio_input_capture',   // macOS
      'coreaudio_output_capture'   // macOS
    ];
    const names = new Set();
    for (const kind of kinds) {
      const res = await window.obsAPI.sendRequest('GetInputList', { inputKind: kind });
      if (res.ok && res.data && res.data.inputs) {
        for (const inp of res.data.inputs) names.add(inp.inputName);
      }
    }
    // Специальные входы (Mic/Aux, Desktop Audio) — могут не попасть в GetInputList
    const sp = await window.obsAPI.sendRequest('GetSpecialInputs', {});
    if (sp.ok && sp.data) {
      for (const key of ['mic1', 'mic2', 'mic3', 'mic4', 'desktop1', 'desktop2']) {
        if (sp.data[key]) names.add(sp.data[key]);
      }
    }
    return [...names].sort();
  }

  async function loadObsData() {
    const scenesRes = await window.obsAPI.sendRequest('GetSceneList', {});
    if (scenesRes.ok) obsScenes = (scenesRes.data.scenes || []).map(s => s.sceneName);

    const audioNames = await loadAudioInputs();
    obsAudioInputs = audioNames.map(n => ({ name: n, kind: 'audio' }));

    const inputsRes = await window.obsAPI.sendRequest('GetInputList', {});
    if (inputsRes.ok) obsInputs = (inputsRes.data.inputs || []).map(i => ({ name: i.inputName, kind: i.inputKind }));

    const profilesRes = await window.obsAPI.sendRequest('GetProfileList', {});
    if (profilesRes.ok) obsProfiles = profilesRes.data.profiles || [];
    const collRes = await window.obsAPI.sendRequest('GetSceneCollectionList', {});
    if (collRes.ok) obsSceneCollections = collRes.data.sceneCollections || [];
  }

  async function loadSourcesForScene(sceneName) {
    if (!sceneName) return [];
    if (sceneSourcesCache[sceneName]) return sceneSourcesCache[sceneName];
    const res = await window.obsAPI.sendRequest('GetSceneItemList', { sceneName });
    if (!res.ok) return [];
    const list = (res.data.sceneItems || []).map(it => ({ id: it.sceneItemId, name: it.sourceName }));
    sceneSourcesCache[sceneName] = list;
    return list;
  }

  async function loadFiltersForSource(sourceName) {
    const res = await window.obsAPI.sendRequest('GetSourceFilterList', { sourceName });
    if (!res.ok) return [];
    return (res.data.filters || []).map(f => f.filterName);
  }

  async function loadBuiltinIcons() {
    builtinIcons = await window.obsAPI.listIcons() || [];
  }

  async function loadDeck() {
    deck = await window.obsAPI.deckLoad();
    if (!deck.pages || !deck.pages.length) {
      deck.pages = [{ id: 'page-' + Date.now(), name: 'Основная', cols: 4, rows: 3, buttons: [] }];
    }
    for (const p of deck.pages) {
      if (!p.cols) p.cols = 4;
      if (!p.rows) p.rows = 3;
      if (!p.buttons) p.buttons = [];
      for (const b of p.buttons) {
        if (!b.actions) b.actions = [];
      }
    }
    selectedPageId = deck.activePage || deck.pages[0].id;
    savedDeckJSON = JSON.stringify(deck);
    markClean();
    renderAll();
    updatePanelMinSizeForCurrentPage();
  }

  async function saveDeck() {
    deck.activePage = selectedPageId;
    markDirty();
    renderGrid();
    updatePresetHighlight();
    try { await window.obsAPI.deckPreview(deck); } catch {}
  }

  async function updatePanelMinSizeForCurrentPage() {
    const page = currentPage();
    if (!page) return;
    try { await window.obsAPI.updatePanelMinSize(page.cols, page.rows); } catch {}
  }

  function uid(prefix) { return prefix + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6); }
  function currentPage() { return deck.pages.find(p => p.id === selectedPageId) || deck.pages[0]; }
  function currentButton() { if (!selectedButtonId) return null; return currentPage().buttons.find(b => b.id === selectedButtonId) || null; }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  // ===== Рендер =====
  function renderAll() { renderPages(); renderGridSettings(); renderGrid(); renderEditor(); updateSaveUI(); }

  function renderPages() {
    const el = $('pageList'); el.innerHTML = '';
    for (const p of deck.pages) {
      const div = document.createElement('div');
      div.className = 'page-item' + (p.id === selectedPageId ? ' active' : '');
      div.innerHTML = `<span>${escapeHtml(p.name)}</span>`;
      const actions = document.createElement('div');
      const btnEdit = document.createElement('button');
      btnEdit.textContent = '✎'; btnEdit.title = 'Переименовать';
      btnEdit.onclick = async (e) => {
        e.stopPropagation();
        const name = await askText('Название страницы:', p.name);
        if (name && name.trim()) { p.name = name.trim(); saveDeck(); renderAll(); }
      };
      const btnDel = document.createElement('button');
      btnDel.textContent = '✕'; btnDel.title = 'Удалить';
      btnDel.onclick = (e) => {
        e.stopPropagation();
        if (deck.pages.length <= 1) { alert('Нельзя удалить единственную страницу'); return; }
        if (!confirm(`Удалить страницу "${p.name}"?`)) return;
        deck.pages = deck.pages.filter(x => x.id !== p.id);
        if (selectedPageId === p.id) selectedPageId = deck.pages[0].id;
        saveDeck(); renderAll();
      };
      actions.appendChild(btnEdit); actions.appendChild(btnDel);
      div.appendChild(actions);
      div.onclick = () => {
        selectedPageId = p.id; selectedButtonId = null;
        saveDeck(); renderAll(); updatePanelMinSizeForCurrentPage();
      };
      el.appendChild(div);
    }
  }

  function renderGridSettings() {
    const page = currentPage();
    $('gridCols').value = page.cols;
    $('gridRows').value = page.rows;
    updatePresetHighlight();
  }

  function updatePresetHighlight() {
    const page = currentPage();
    const presets = [
      { id: 'presetLarge', cols: 3, rows: 2 },
      { id: 'presetMedium', cols: 4, rows: 3 },
      { id: 'presetSmall', cols: 6, rows: 4 }
    ];
    for (const p of presets) {
      const b = $(p.id);
      if (!b) continue;
      if (page.cols === p.cols && page.rows === p.rows) b.classList.add('preset-active');
      else b.classList.remove('preset-active');
    }
  }

  function renderGrid() {
    const grid = $('editorGrid');
    const page = currentPage();
    const cols = page.cols, rows = page.rows;
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    grid.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    grid.innerHTML = '';

    const rowsMap = new Map();
    for (const btn of page.buttons) {
      const r = Math.floor(btn.slot / cols);
      if (r < 0 || r >= rows) continue;
      if (!rowsMap.has(r)) rowsMap.set(r, []);
      rowsMap.get(r).push(btn);
    }

    for (let r = 0; r < rows; r++) {
      const btns = rowsMap.get(r) || [];
      btns.sort((a, b) => (a.slot % cols) - (b.slot % cols));
      const occupiedCols = new Set(btns.map(b => b.slot % cols));
      const freeCols = [];
      for (let c = 0; c < cols; c++) if (!occupiedCols.has(c)) freeCols.push(c);

      const rowEl = document.createElement('div');
      rowEl.className = 'editor-row';
      rowEl.style.gridColumn = `1 / span ${cols}`;
      rowEl.style.gridRow = `${r + 1}`;

      for (const btn of btns) {
        const cell = document.createElement('div');
        cell.className = 'editor-cell has-button';
        cell.style.flex = '1 1 0';
        cell.style.minWidth = '0';
        cell.dataset.slot = btn.slot;
        cell.dataset.id = btn.id;
        if (btn.id === selectedButtonId) cell.classList.add('selected');
        cell.innerHTML = `<div class="cell-label">${escapeHtml(btn.name || '—')}</div>
          <div class="cell-action">${escapeHtml(actionLabel(btn))}</div>`;
        cell.onclick = () => { selectedButtonId = btn.id; renderAll(); };
        cell.draggable = true;
        cell.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', btn.id); e.dataTransfer.effectAllowed = 'move'; });
        cell.addEventListener('dragover', (e) => { e.preventDefault(); cell.classList.add('drag-over'); });
        cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
        cell.addEventListener('drop', (e) => {
          e.preventDefault(); cell.classList.remove('drag-over');
          const srcId = e.dataTransfer.getData('text/plain');
          if (!srcId) return;
          const srcBtn = page.buttons.find(b => b.id === srcId);
          if (!srcBtn) return;
          const srcSlot = srcBtn.slot;
          srcBtn.slot = btn.slot;
          btn.slot = srcSlot;
          saveDeck(); renderAll();
        });
        rowEl.appendChild(cell);
      }

      for (const c of freeCols) {
        const cell = document.createElement('div');
        cell.className = 'editor-cell';
        cell.style.flex = '1 1 0';
        cell.style.minWidth = '0';
        cell.innerHTML = `<div class="cell-empty">+</div>`;
        cell.onclick = () => {
          const newBtn = { id: uid('btn'), slot: r * cols + c, name: 'Кнопка', actions: [] };
          page.buttons.push(newBtn);
          selectedButtonId = newBtn.id;
          saveDeck(); renderAll();
        };
        cell.addEventListener('dragover', (e) => { e.preventDefault(); cell.classList.add('drag-over'); });
        cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
        cell.addEventListener('drop', (e) => {
          e.preventDefault(); cell.classList.remove('drag-over');
          const srcId = e.dataTransfer.getData('text/plain');
          if (!srcId) return;
          const srcBtn = page.buttons.find(b => b.id === srcId);
          if (!srcBtn) return;
          srcBtn.slot = r * cols + c;
          saveDeck(); renderAll();
        });
        rowEl.appendChild(cell);
      }

      grid.appendChild(rowEl);
    }
  }

  function actionLabel(btn) {
    if (!btn.actions || !btn.actions.length) return 'нет действий';
    const a = btn.actions[0];
    const map = {
      scene: 'Сцена', mic: 'Микрофон', source: 'Источник',
      record: 'Запись', stream: 'Трансляция', virtualCam: 'Вирт. камера',
      replayBuffer: 'Replay Buffer', profile: 'Профиль', sceneCollection: 'Коллекция сцен',
      previewScene: 'Превью сцена', filter: 'Фильтр'
    };
    let label = map[a.type] || a.type;
    if (a.target) label += ': ' + a.target;
    if (a.operation) label += ' (' + a.operation + ')';
    if (btn.actions.length > 1) label += ` +${btn.actions.length - 1}`;
    return label;
  }

  function resolveIconPath(ref) {
    if (!ref) return '';
    if (ref.startsWith('builtin:')) {
      const id = ref.slice('builtin:'.length);
      const ic = builtinIcons.find(x => x.id === id);
      return ic ? ic.path : '';
    }
    return ref;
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

  // ===== Редактор действий =====
  function createActionCard(action, idx, actionsArr) {
    const card = document.createElement('div');
    card.className = 'action-card';

    const typeOptions = [
      { v: 'scene', t: 'Переключить сцену' },
      { v: 'mic', t: 'Микрофон' },
      { v: 'source', t: 'Видимость источника' },
      { v: 'record', t: 'Запись' },
      { v: 'stream', t: 'Трансляция' },
      { v: 'virtualCam', t: 'Виртуальная камера' },
      { v: 'replayBuffer', t: 'Replay Buffer' },
      { v: 'profile', t: 'Сменить профиль' },
      { v: 'sceneCollection', t: 'Сменить коллекцию сцен' },
      { v: 'previewScene', t: 'Сцена предпросмотра' },
      { v: 'filter', t: 'Фильтр источника' }
    ];

    let html = `
      <div class="row">
        <label>Функция</label>
        <select class="a-type">
          ${typeOptions.map(o => `<option value="${o.v}"${action.type === o.v ? ' selected' : ''}>${o.t}</option>`).join('')}
        </select>
        <button class="action-del" title="Удалить">✕</button>
      </div>
      <div class="a-params"></div>
    `;
    card.innerHTML = html;

    const typeSel = card.querySelector('.a-type');
    const paramsEl = card.querySelector('.a-params');

    async function renderParams() {
      paramsEl.innerHTML = '';
      const t = action.type;
      if (t === 'scene' || t === 'previewScene') {
        paramsEl.innerHTML = `<div class="row"><label>Сцена</label><select class="p-target"></select></div>`;
        const sel = paramsEl.querySelector('.p-target');
        obsScenes.forEach(s => {
          const o = document.createElement('option'); o.value = s; o.textContent = s;
          if (action.target === s) o.selected = true;
          sel.appendChild(o);
        });
        sel.onchange = () => { action.target = sel.value; saveDeck(); renderGrid(); };
      } else if (t === 'mic') {
        paramsEl.innerHTML = `
          <div class="row"><label>Вход</label><select class="p-target"></select></div>
          <div class="row"><label>Операция</label><select class="p-op">
            <option value="toggle">Переключить</option>
            <option value="mute">Выключить</option>
            <option value="unmute">Включить</option>
          </select></div>`;
        const sel = paramsEl.querySelector('.p-target');
        obsAudioInputs.forEach(i => {
          const o = document.createElement('option'); o.value = i.name; o.textContent = i.name;
          if (action.target === i.name) o.selected = true;
          sel.appendChild(o);
        });
        const opSel = paramsEl.querySelector('.p-op');
        opSel.value = action.operation || 'toggle';
        // === НОВОЕ: выставить значения по умолчанию в action ===
        if (!action.target && obsAudioInputs.length) {
          action.target = obsAudioInputs[0].name;
          sel.value = action.target;
        }
        if (!action.operation) {
          action.operation = 'toggle';
        }
        sel.onchange = () => { action.target = sel.value; saveDeck(); renderGrid(); };
        opSel.onchange = () => { action.operation = opSel.value; saveDeck(); renderGrid(); };
      } else if (t === 'source') {
        paramsEl.innerHTML = `
          <div class="row"><label>Сцена</label><select class="p-scene"></select></div>
          <div class="row"><label>Источник</label><select class="p-source"></select></div>
          <div class="row"><label>Операция</label><select class="p-op">
            <option value="toggle">Переключить</option>
            <option value="show">Показать</option>
            <option value="hide">Скрыть</option>
          </select></div>`;
        const sceneSel = paramsEl.querySelector('.p-scene');
        const srcSel = paramsEl.querySelector('.p-source');
        const opSel = paramsEl.querySelector('.p-op');
        obsScenes.forEach(s => {
          const o = document.createElement('option'); o.value = s; o.textContent = s;
          if (action.sceneName === s) o.selected = true;
          sceneSel.appendChild(o);
        });
        if (!action.sceneName && obsScenes.length) action.sceneName = obsScenes[0];
        opSel.value = action.operation || 'toggle';
        async function fillSources() {
          srcSel.innerHTML = '';
          const list = await loadSourcesForScene(action.sceneName);
          list.forEach(it => {
            const o = document.createElement('option'); o.value = it.name; o.textContent = it.name;
            if (action.sourceName === it.name) o.selected = true;
            srcSel.appendChild(o);
          });
          if (!action.sourceName && list.length) action.sourceName = list[0].name;
        }
        fillSources();
        sceneSel.onchange = async () => { action.sceneName = sceneSel.value; action.sourceName = ''; await fillSources(); saveDeck(); renderGrid(); };
        srcSel.onchange = () => { action.sourceName = srcSel.value; saveDeck(); renderGrid(); };
        opSel.onchange = () => { action.operation = opSel.value; saveDeck(); renderGrid(); };
      } else if (t === 'record') {
        paramsEl.innerHTML = `
          <div class="row"><label>Операция</label><select class="p-op">
            <option value="start">Начать</option>
            <option value="stop">Остановить</option>
            <option value="toggle">Переключить</option>
            <option value="pause">Пауза</option>
            <option value="resume">Продолжить</option>
          </select></div>`;
        const opSel = paramsEl.querySelector('.p-op');
        opSel.value = action.operation || 'start';
        opSel.onchange = () => { action.operation = opSel.value; saveDeck(); renderGrid(); };
      } else if (t === 'stream') {
        paramsEl.innerHTML = `
          <div class="row"><label>Операция</label><select class="p-op">
            <option value="start">Начать</option>
            <option value="stop">Остановить</option>
            <option value="toggle">Переключить</option>
          </select></div>`;
        const opSel = paramsEl.querySelector('.p-op');
        opSel.value = action.operation || 'start';
        opSel.onchange = () => { action.operation = opSel.value; saveDeck(); renderGrid(); };
      } else if (t === 'virtualCam') {
        paramsEl.innerHTML = `
          <div class="row"><label>Операция</label><select class="p-op">
            <option value="start">Начать</option>
            <option value="stop">Остановить</option>
            <option value="toggle">Переключить</option>
          </select></div>`;
        const opSel = paramsEl.querySelector('.p-op');
        opSel.value = action.operation || 'start';
        opSel.onchange = () => { action.operation = opSel.value; saveDeck(); renderGrid(); };
      } else if (t === 'replayBuffer') {
        paramsEl.innerHTML = `
          <div class="row"><label>Операция</label><select class="p-op">
            <option value="start">Начать</option>
            <option value="stop">Остановить</option>
            <option value="toggle">Переключить</option>
            <option value="save">Сохранить</option>
          </select></div>`;
        const opSel = paramsEl.querySelector('.p-op');
        opSel.value = action.operation || 'start';
        opSel.onchange = () => { action.operation = opSel.value; saveDeck(); renderGrid(); };
      } else if (t === 'profile') {
        paramsEl.innerHTML = `<div class="row"><label>Профиль</label><select class="p-target"></select></div>`;
        const sel = paramsEl.querySelector('.p-target');
        obsProfiles.forEach(p => {
          const o = document.createElement('option'); o.value = p; o.textContent = p;
          if (action.target === p) o.selected = true;
          sel.appendChild(o);
        });
        sel.onchange = () => { action.target = sel.value; saveDeck(); renderGrid(); };
      } else if (t === 'sceneCollection') {
        paramsEl.innerHTML = `<div class="row"><label>Коллекция</label><select class="p-target"></select></div>`;
        const sel = paramsEl.querySelector('.p-target');
        obsSceneCollections.forEach(c => {
          const o = document.createElement('option'); o.value = c; o.textContent = c;
          if (action.target === c) o.selected = true;
          sel.appendChild(o);
        });
        sel.onchange = () => { action.target = sel.value; saveDeck(); renderGrid(); };
      } else if (t === 'filter') {
        paramsEl.innerHTML = `
          <div class="row"><label>Источник</label><select class="p-target"></select></div>
          <div class="row"><label>Фильтр</label><select class="p-filter"></select></div>
          <div class="row"><label>Операция</label><select class="p-op">
            <option value="toggle">Переключить</option>
            <option value="enable">Включить</option>
            <option value="disable">Выключить</option>
          </select></div>`;
        const srcSel = paramsEl.querySelector('.p-target');
        const fltSel = paramsEl.querySelector('.p-filter');
        const opSel = paramsEl.querySelector('.p-op');
        obsInputs.forEach(i => {
          const o = document.createElement('option'); o.value = i.name; o.textContent = i.name;
          if (action.target === i.name) o.selected = true;
          srcSel.appendChild(o);
        });
        if (!action.target && obsInputs.length) action.target = obsInputs[0].name;
        opSel.value = action.operation || 'toggle';
        async function fillFilters() {
          fltSel.innerHTML = '';
          const list = await loadFiltersForSource(action.target);
          list.forEach(f => {
            const o = document.createElement('option'); o.value = f; o.textContent = f;
            if (action.filterName === f) o.selected = true;
            fltSel.appendChild(o);
          });
          if (!action.filterName && list.length) action.filterName = list[0];
        }
        fillFilters();
        srcSel.onchange = async () => { action.target = srcSel.value; action.filterName = ''; await fillFilters(); saveDeck(); renderGrid(); };
        fltSel.onchange = () => { action.filterName = fltSel.value; saveDeck(); renderGrid(); };
        opSel.onchange = () => { action.operation = opSel.value; saveDeck(); renderGrid(); };
      }
    }

    typeSel.onchange = () => {
      action.type = typeSel.value;
      action.target = '';
      action.operation = '';
      action.sceneName = '';
      action.sourceName = '';
      action.filterName = '';
      renderParams();
      saveDeck(); renderGrid();
    };

    card.querySelector('.action-del').onclick = () => {
      const i = actionsArr.indexOf(action);
      if (i >= 0) actionsArr.splice(i, 1);
      saveDeck(); renderEditor();
    };

    renderParams();
    return card;
  }

  function updateCellLabel(btn) {
    const cell = document.querySelector(`.editor-cell[data-id="${btn.id}"]`);
    if (!cell) return;
    const labelEl = cell.querySelector('.cell-label');
    if (labelEl) labelEl.textContent = btn.name || '—';
  }

  function renderEditor() {
    const el = $('buttonEditor');
    const btn = currentButton();
    if (!btn) { el.innerHTML = '<em style="color:#666">Выберите кнопку или создайте новую</em>'; return; }
    migrateButton(btn);
    const ic = btn.icon, txt = btn.text, g = btn.glow, bg = btn.bgHighlight, bd = btn.borderHighlight, sh = btn.shape;
    const fonts = ['Segoe UI', 'Arial', 'Consolas', 'Impact', 'Georgia', 'Verdana', 'Tahoma'];

    el.innerHTML = `
      <div class="row">
        <label>Название</label>
        <input id="edName" type="text" value="${escapeHtml(btn.name || '')}" />
      </div>

      <h3>Действия кнопки</h3>
      <div id="actionsList"></div>
      <div class="row">
        <button id="btnAddAction" type="button">+ Добавить действие</button>
      </div>

      <h3>Форма кнопки</h3>
      <div class="row">
        <label>Режим</label>
        <select id="shMode">
          <option value="fill"${sh.mode === 'fill' ? ' selected' : ''}>Заполнять ячейку</option>
          <option value="square"${sh.mode === 'square' ? ' selected' : ''}>Квадратная</option>
          <option value="wide"${sh.mode === 'wide' ? ' selected' : ''}>Широкая (100% × 60%)</option>
          <option value="narrow"${sh.mode === 'narrow' ? ' selected' : ''}>Узкая (60% × 100%)</option>
          <option value="custom"${sh.mode === 'custom' ? ' selected' : ''}>Произвольная</option>
        </select>
      </div>
      <div id="shCustom" style="display:${sh.mode === 'custom' ? '' : 'none'}">
        <div class="row">
          <label>Ширина %</label>
          <input type="range" id="shWidth" min="20" max="100" step="5" value="${sh.width}" style="flex:1" />
          <span id="shWidthVal" style="min-width:36px;color:#aaa">${sh.width}%</span>
        </div>
        <div class="row">
          <label>Высота %</label>
          <input type="range" id="shHeight" min="20" max="100" step="5" value="${sh.height}" style="flex:1" />
          <span id="shHeightVal" style="min-width:36px;color:#aaa">${sh.height}%</span>
        </div>
      </div>

      <h3>Содержимое кнопки</h3>
      <div class="row">
        <label>Режим</label>
        <select id="icMode">
          <option value="icon"${ic.mode === 'icon' ? ' selected' : ''}>Иконка</option>
          <option value="label"${ic.mode === 'label' ? ' selected' : ''}>Текст</option>
          <option value="color"${ic.mode === 'color' ? ' selected' : ''}>Цвет</option>
        </select>
      </div>
      <div id="icHint" style="font-size:11px;color:#888;margin-top:4px"></div>
      <div id="icDetails" style="display:${ic.mode === 'icon' ? '' : 'none'}">
        <div class="row">
          <label>Иконка ON</label>
          <select id="icOn"></select>
          <button id="icPickOn" type="button">Своя…</button>
          <button id="icClearOn" type="button">✕</button>
          <img id="icOnPreview" class="icon-preview" alt="" />
        </div>
        <div class="row">
          <label>Иконка OFF</label>
          <select id="icOff"></select>
          <button id="icPickOff" type="button">Своя…</button>
          <button id="icClearOff" type="button">✕</button>
          <img id="icOffPreview" class="icon-preview" alt="" />
        </div>
      </div>

      <div id="textDetails" style="display:${(ic.mode === 'label' || ic.mode === 'icon' || ic.mode === 'color') ? '' : 'none'}">
        <h3>Текст</h3>
        <div id="txtHint" style="font-size:11px;color:#888;margin-bottom:4px"></div>
        <div class="row">
          <label>Текст ON</label>
          <input id="txtOn" type="text" value="${escapeHtml(txt.on || '')}" />
        </div>
        <div class="row">
          <label>Текст OFF</label>
          <input id="txtOff" type="text" value="${escapeHtml(txt.off || '')}" />
        </div>
        <div class="row">
          <label>Шрифт</label>
          <select id="txtFont">${fonts.map(f => `<option value="${f}"${txt.font === f ? ' selected' : ''}>${f}</option>`).join('')}</select>
          <span id="txtSizeWrap" style="display:${ic.mode === 'icon' ? 'none' : 'contents'}">
            <label style="min-width:auto">Размер</label>
            <input id="txtSize" type="number" min="8" max="48" value="${txt.size}" style="max-width:70px" />
          </span>
          <input type="color" id="txtColor" value="${txt.color}" title="Цвет текста" />
        </div>
        <div class="row">
          <label style="min-width:auto"><input type="checkbox" id="txtBold" ${txt.bold ? 'checked' : ''} /> Жирный</label>
          <label style="min-width:auto"><input type="checkbox" id="txtItalic" ${txt.italic ? 'checked' : ''} /> Курсив</label>
          <label style="min-width:auto">Положение</label>
          <select id="txtPos" style="max-width:140px">
            <option value="bottom"${txt.position === 'bottom' ? ' selected' : ''}>Снизу</option>
            <option value="top"${txt.position === 'top' ? ' selected' : ''}>Сверху</option>
          </select>
        </div>
      </div>

      <h3>Подсветка состояния (ON / OFF)</h3>
      <div class="row">
        <label style="min-width:auto"><input type="checkbox" id="glowEnabled" ${g.enabled ? 'checked' : ''} /> Свечение</label>
        <input type="color" id="glowOn" value="${g.onColor}" title="Цвет свечения ON" />
        <input type="color" id="glowOff" value="${g.offColor}" title="Цвет свечения OFF" />
        <input type="range" id="glowInt" min="0" max="1" step="0.1" value="${g.intensity}" style="flex:1" />
        <span id="glowIntVal" style="min-width:30px;color:#aaa">${g.intensity}</span>
      </div>
      <div class="row">
        <label style="min-width:auto"><input type="checkbox" id="bgEnabled" ${bg.enabled ? 'checked' : ''} /> Фон кнопки</label>
        <input type="color" id="bgOn" value="${bg.onColor}" title="Цвет фона ON" />
        <input type="color" id="bgOff" value="${bg.offColor}" title="Цвет фона OFF" />
      </div>
      <div class="row">
        <label style="min-width:auto"><input type="checkbox" id="bdEnabled" ${bd.enabled ? 'checked' : ''} /> Рамка</label>
        <input type="color" id="bdOn" value="${bd.onColor}" title="Цвет рамки ON" />
        <input type="color" id="bdOff" value="${bd.offColor}" title="Цвет рамки OFF" />
      </div>

      <div class="row" style="margin-top:10px;align-items:center">
        <button id="edDelete" class="danger">Удалить кнопку</button>
        <button id="btnSaveDeck" class="primary" disabled>Сохранить изменения</button>
        <span id="saveIndicator" style="color:#ffb300;font-size:13px;display:none">● Есть несохранённые изменения</span>
      </div>
    `;

    // ===== Действия =====
    const actionsList = $('actionsList');
    function renderActions() {
      actionsList.innerHTML = '';
      btn.actions.forEach((a, idx) => {
        actionsList.appendChild(createActionCard(a, idx, btn.actions));
      });
    }
    renderActions();
    $('btnAddAction').onclick = () => {
      btn.actions.push({ type: 'scene', target: '', operation: '' });
      saveDeck(); renderActions();
    };

    // ===== Название =====
    $('edName').oninput = (e) => { btn.name = e.target.value; saveDeck(); updateCellLabel(btn); };

    // ===== Форма =====
    $('shMode').onchange = (e) => {
      sh.mode = e.target.value;
      $('shCustom').style.display = sh.mode === 'custom' ? '' : 'none';
      saveDeck(); renderGrid();
    };
    $('shWidth').oninput = (e) => { sh.width = Number(e.target.value); $('shWidthVal').textContent = sh.width + '%'; saveDeck(); renderGrid(); };
    $('shHeight').oninput = (e) => { sh.height = Number(e.target.value); $('shHeightVal').textContent = sh.height + '%'; saveDeck(); renderGrid(); };

    // ===== Режим содержимого =====
    const icMode = $('icMode'), icDetails = $('icDetails'), textDetails = $('textDetails');
    const icOn = $('icOn'), icOff = $('icOff');

    function updateModeUI() {
      const m = ic.mode;
      icDetails.style.display = (m === 'icon') ? '' : 'none';
      textDetails.style.display = (m === 'label' || m === 'icon' || m === 'color') ? '' : 'none';
      const wrap = $('txtSizeWrap');
      if (wrap) wrap.style.display = (m === 'icon') ? 'none' : 'contents';
      const hint = $('icHint');
      if (hint) {
        if (m === 'icon') hint.textContent = 'Оставьте поля текста пустыми, чтобы показывать только иконку.';
        else if (m === 'color') hint.textContent = 'Оставьте поля текста пустыми, чтобы показывать только цвет.';
        else hint.textContent = '';
      }
      const txtHint = $('txtHint');
      if (txtHint) {
        if (m === 'label') txtHint.textContent = 'Текст, отображаемый на кнопке (для состояния ON и OFF).';
        else if (m === 'icon') txtHint.textContent = 'Необязательно: текст под иконкой. Оставьте пустым — будет только иконка.';
        else if (m === 'color') txtHint.textContent = 'Необязательно: текст поверх цвета. Оставьте пустым — будет только цвет.';
      }
    }

    icMode.onchange = () => {
      ic.mode = icMode.value;
      updateModeUI();
      saveDeck(); renderGrid();
    };
    updateModeUI();

    function fillIconSelect(selectEl, currentRef) {
      selectEl.innerHTML = '<option value="">— нет —</option>';
      for (const item of builtinIcons) {
        const opt = document.createElement('option'); opt.value = 'builtin:' + item.id; opt.textContent = item.name;
        if (currentRef === opt.value) opt.selected = true;
        selectEl.appendChild(opt);
      }
    }
    function updateIconPreview(imgEl, ref) {
      const p = resolveIconPath(ref);
      if (p) { imgEl.src = 'file:///' + p.replace(/\\/g, '/'); imgEl.style.display = ''; }
      else { imgEl.removeAttribute('src'); imgEl.style.display = 'none'; }
    }
    fillIconSelect(icOn, ic.on); fillIconSelect(icOff, ic.off);
    updateIconPreview($('icOnPreview'), ic.on); updateIconPreview($('icOffPreview'), ic.off);
    icOn.onchange = () => { ic.on = icOn.value; updateIconPreview($('icOnPreview'), ic.on); saveDeck(); renderGrid(); };
    icOff.onchange = () => { ic.off = icOff.value; updateIconPreview($('icOffPreview'), ic.off); saveDeck(); renderGrid(); };
    $('icPickOn').onclick = async () => {
      const res = await pickImageChecked(256);
      if (res.ok) { ic.on = res.path; icOn.value = ''; updateIconPreview($('icOnPreview'), ic.on); saveDeck(); renderGrid(); }
    };
    $('icClearOn').onclick = () => { ic.on = ''; icOn.value = ''; updateIconPreview($('icOnPreview'), ''); saveDeck(); renderGrid(); };
    $('icPickOff').onclick = async () => {
      const res = await pickImageChecked(256);
      if (res.ok) { ic.off = res.path; icOff.value = ''; updateIconPreview($('icOffPreview'), ic.off); saveDeck(); renderGrid(); }
    };
    $('icClearOff').onclick = () => { ic.off = ''; icOff.value = ''; updateIconPreview($('icOffPreview'), ''); saveDeck(); renderGrid(); };

    // ===== Текст =====
    $('txtFont').onchange = (e) => { txt.font = e.target.value; saveDeck(); renderGrid(); };
    $('txtOn').oninput = (e) => { txt.on = e.target.value; saveDeck(); };
    $('txtOff').oninput = (e) => { txt.off = e.target.value; saveDeck(); };
    $('txtSize').oninput = (e) => { txt.size = Math.max(8, Math.min(48, Number(e.target.value) || 12)); saveDeck(); renderGrid(); };
    $('txtColor').oninput = (e) => { txt.color = e.target.value; saveDeck(); renderGrid(); };
    $('txtBold').onchange = (e) => { txt.bold = e.target.checked; saveDeck(); renderGrid(); };
    $('txtItalic').onchange = (e) => { txt.italic = e.target.checked; saveDeck(); renderGrid(); };
    $('txtPos').onchange = (e) => { txt.position = e.target.value; saveDeck(); renderGrid(); };

    // ===== Подсветка =====
    $('glowEnabled').onchange = (e) => { g.enabled = e.target.checked; saveDeck(); renderGrid(); };
    $('glowOn').oninput = (e) => { g.onColor = e.target.value; saveDeck(); renderGrid(); };
    $('glowOff').oninput = (e) => { g.offColor = e.target.value; saveDeck(); renderGrid(); };
    $('glowInt').oninput = (e) => { g.intensity = Number(e.target.value); $('glowIntVal').textContent = g.intensity; saveDeck(); renderGrid(); };
    $('bgEnabled').onchange = (e) => { bg.enabled = e.target.checked; saveDeck(); renderGrid(); };
    $('bgOn').oninput = (e) => { bg.onColor = e.target.value; saveDeck(); renderGrid(); };
    $('bgOff').oninput = (e) => { bg.offColor = e.target.value; saveDeck(); renderGrid(); };
    $('bdEnabled').onchange = (e) => { bd.enabled = e.target.checked; saveDeck(); renderGrid(); };
    $('bdOn').oninput = (e) => { bd.onColor = e.target.value; saveDeck(); renderGrid(); };
    $('bdOff').oninput = (e) => { bd.offColor = e.target.value; saveDeck(); renderGrid(); };

    // ===== Удалить =====
    $('edDelete').onclick = () => {
      if (!confirm('Удалить кнопку?')) return;
      const page = currentPage();
      page.buttons = page.buttons.filter(b => b.id !== btn.id);
      selectedButtonId = null;
      saveDeck(); renderAll();
    };

    // ===== Сохранить =====
    const saveBtn = $('btnSaveDeck');
    if (saveBtn) {
      saveBtn.disabled = !dirty;
      saveBtn.onclick = async () => {
        await window.obsAPI.deckSave(deck);
        savedDeckJSON = JSON.stringify(deck);
        markClean();
        renderEditor();
      };
    }
    const ind = $('saveIndicator');
    if (ind) ind.style.display = dirty ? '' : 'none';
  }

  // ===== Настройки сетки =====
  function bindGridSettings() {
    $('gridCols').onchange = (e) => {
      const page = currentPage();
      page.cols = Math.max(1, Math.min(12, Number(e.target.value) || 1));
      saveDeck(); renderAll(); updatePanelMinSizeForCurrentPage();
    };
    $('gridRows').onchange = (e) => {
      const page = currentPage();
      page.rows = Math.max(1, Math.min(12, Number(e.target.value) || 1));
      saveDeck(); renderAll(); updatePanelMinSizeForCurrentPage();
    };
  }

  function bindPresets() {
    const setPreset = (cols, rows) => {
      const page = currentPage();
      page.cols = cols; page.rows = rows;
      saveDeck(); renderAll(); updatePanelMinSizeForCurrentPage();
    };
    $('presetLarge').onclick = () => setPreset(3, 2);
    $('presetMedium').onclick = () => setPreset(4, 3);
    $('presetSmall').onclick = () => setPreset(6, 4);
  }

  function bindPageControls() {
    $('btnAddPage').onclick = async () => {
      const name = await askText('Название новой страницы:', 'Страница ' + (deck.pages.length + 1));
      if (!name || !name.trim()) return;
      const p = { id: uid('page'), name: name.trim(), cols: 4, rows: 3, buttons: [] };
      deck.pages.push(p);
      selectedPageId = p.id;
      saveDeck(); renderAll(); updatePanelMinSizeForCurrentPage();
    };
  }

  function bindFitButton() {
    const btn = $('btnFitPanel');
    if (!btn) return;
    btn.onclick = async () => {
      const page = currentPage();
      const cellSize = Number($('fitCellSize').value) || 64;
      await window.obsAPI.fitPanel(page.cols, page.rows, cellSize);
    };
    const saveSize = () => {
      try { localStorage.setItem('fitCellSize', $('fitCellSize').value); } catch {}
    };
    const saved = (() => { try { return localStorage.getItem('fitCellSize'); } catch { return null; } })();
    if (saved) $('fitCellSize').value = saved;
    $('fitCellSize').onchange = saveSize;
  }

  // ===== Инициализация =====
  window.deckEditor = {
    async init() {
      await loadBuiltinIcons();
      await loadDeck();
      bindGridSettings();
      bindPresets();
      bindPageControls();
      bindFitButton();

      // Если уже подключено — загрузить справочники и перерисовать
      try {
        const st = await window.obsAPI.getStatus();
        if (st && st.status === 'connected') {
          await loadObsData();
          renderAll();
        }
      } catch {}

      window.obsAPI.onStatus(async ({ status }) => {
        if (status === 'connected') {
          await loadObsData();
          renderEditor();
        }
      });
    },
    async onObsConnected() {
      await loadObsData();
      renderEditor();
    }
  };
})();