/* Spektra – seznam spekter, obnova UI, nástroje a záložky. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, IO = SS.io, U = SS.ui;
  const { $, $$, esc, fmt, localComma, cell, DEFAULTS, NO_SAVE, loadSettings, app, S, isDip, unitText, msg, toast, num, nextColor, download, safeName, setXY, cloneSpec, snapshot, restore, undo, redo, updateUndoButtons, applyTo, addSpectra, newSpectrum, copyText, plot } = U;

  // ======================= SEZNAM SPEKTER =======================
  function renderList() {
    const el = $('specList');
    el.innerHTML = '';
    S.spectra.forEach((s) => {
      const d = document.createElement('div');
      d.className = 'spec-item' + (S.selected.has(s.id) ? ' selected' : '') + (s.id === S.activeId ? ' active' : '');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = s.visible; cb.title = 'Zobrazit / skrýt';
      cb.addEventListener('click', (e) => { e.stopPropagation(); s.visible = cb.checked; plot.render(); });
      const col = document.createElement('input'); col.type = 'color'; col.value = s.color || '#1f4e9c'; col.title = 'Barva';
      col.addEventListener('click', (e) => e.stopPropagation());
      col.addEventListener('input', () => { s.color = col.value; plot.render(); });
      const nm = document.createElement('div'); nm.className = 'spec-name'; nm.textContent = s.name; nm.title = s.name + (s.source ? `\n${s.source}` : '');
      const meta = document.createElement('div'); meta.className = 'spec-meta';
      meta.textContent = `${unitText(s)} · ${s.x.length} b.${s.peaks.length ? ' · ' + s.peaks.length + ' píků' : ''}${(() => { const n = (s.steps || []).filter((q) => !q.off).length; return n ? ` · ${n} ${n === 1 ? 'krok' : n < 5 ? 'kroky' : 'kroků'}` : s.history.length ? ' · upraveno' : ''; })()}`;
      d.append(cb, col, nm, meta);
      d.addEventListener('click', (e) => selectSpec(s.id, e));
      nm.addEventListener('dblclick', (e) => { e.stopPropagation(); renameInline(s, nm); });
      el.appendChild(d);
    });
    $('listFoot').textContent = S.spectra.length ? `${S.spectra.length} spekter · vybráno ${S.selected.size} · Ctrl+klik = výběr více, dvojklik = přejmenovat` : 'Zatím žádná spektra.';
  }
  function renameInline(s, nm) {
    const inp = document.createElement('input'); inp.type = 'text'; inp.value = s.name; inp.className = 'spec-name-edit';
    nm.replaceWith(inp); inp.focus(); inp.select();
    const done = (save) => { if (save && inp.value.trim() && inp.value.trim() !== s.name) { app.pushUndo('Přejmenování'); s.name = inp.value.trim(); } renderList(); plot.render(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); e.stopPropagation(); });
    inp.addEventListener('blur', () => done(true));
    inp.addEventListener('click', (e) => e.stopPropagation());
  }
  app.selectSpec = (id) => selectSpec(id);
  function selectSpec(id, e) {
    const ids = S.spectra.map((s) => s.id);
    if (e && (e.ctrlKey || e.metaKey)) {
      if (S.selected.has(id) && S.selected.size > 1) { S.selected.delete(id); if (S.activeId === id) S.activeId = Array.from(S.selected)[0]; }
      else { S.selected.add(id); S.activeId = id; }
    } else if (e && e.shiftKey && S.activeId) {
      const a = ids.indexOf(S.activeId), b = ids.indexOf(id);
      S.selected = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
      S.activeId = id;
    } else { S.selected = new Set([id]); S.activeId = id; }
    onActiveChange();
  }
  let _lastUnitKey = '';
  /** Přizpůsobí volby baseline jednotce aktivního spektra (při změně spektra nebo jednotky). */
  function syncUnitDefaults() {
    const s = app.activeSpectrum(); if (!s) return;
    const key = s.id + '|' + s.yUnit;
    if (key === _lastUnitKey) return;
    _lastUnitKey = key;
    $('blAbove').checked = SS.isDipUnit(s.yUnit);
    $('blMode').value = SS.isDipUnit(s.yUnit) ? 'divide' : 'subtract';
  }
  function onActiveChange() { refreshAll(); }

  // ======================= OBNOVA UI =======================
  function refreshAll() {
    if (U.scheduleAutosave) U.scheduleAutosave();
    if (U.renderAssistant) setTimeout(U.renderAssistant, 0);
    if (U.renderRecipe) U.renderRecipe();
    if (U.updatePeakLevel) setTimeout(U.updatePeakLevel, 0);
    if (app.tab === 'series' && U.renderSeries) setTimeout(U.renderSeries, 0);
    if (S.activeId && !app.getSpectrum(S.activeId)) S.activeId = S.spectra.length ? S.spectra[0].id : null;
    if (!S.activeId && S.spectra.length) S.activeId = S.spectra[0].id;
    for (const id of Array.from(S.selected)) if (!app.getSpectrum(id)) S.selected.delete(id);
    if (!S.selected.size && S.activeId) S.selected.add(S.activeId);
    syncUnitDefaults();
    renderList();
    refreshUnitSelects();
    refreshArB();
    U.renderPeakTable();
    U.renderIntegrals();
    U.renderFitPanel();
    U.renderInfo();
    U.refreshPreview();
    $('emptyHint').style.display = S.spectra.length ? 'none' : 'flex';
    const a = app.activeSpectrum();
    $('stActive').textContent = a ? `Aktivní: ${a.name}` : '';
    const units = new Set(S.spectra.filter((q) => q.visible).map((q) => (q.xUnit === 'raman' ? 'cm-1' : q.xUnit)));
    if (units.size > 1) msg('Pozor: zobrazená spektra mají různé osy X (' + Array.from(units).map((u) => (SS.units.x[u] || {}).short || u).join(', ') + ') – skryjte některá nebo je převeďte.');
    updateUndoButtons();
  }
  app.refreshAll = refreshAll;

  function refreshUnitSelects() {
    const s = app.activeSpectrum();
    const cv = $('cvY'); cv.innerHTML = '';
    const opts = s ? (P.yConversions[s.yUnit] || []) : [];
    if (!opts.length) cv.innerHTML = '<option value="">(pro tuto jednotku není převod)</option>';
    for (const u of opts) cv.insertAdjacentHTML('beforeend', `<option value="${u}">${s.yUnit} → ${SS.units.y[u].cs}</option>`);
    const sx = $('cvSetX'), sy = $('cvSetY');
    if (!sx.options.length) {
      Object.entries(SS.units.x).forEach(([k, v]) => sx.insertAdjacentHTML('beforeend', `<option value="${k}">X: ${v.cs}</option>`));
      Object.entries(SS.units.y).forEach(([k, v]) => sy.insertAdjacentHTML('beforeend', `<option value="${k}">Y: ${v.cs}</option>`));
    }
    if (s) { sx.value = s.xUnit; sy.value = s.yUnit; }
  }
  function refreshArB() {
    const sel = $('arB'), cur = sel.value;
    sel.innerHTML = '<option value="">– vyberte –</option>';
    S.spectra.forEach((s) => { if (s.id !== S.activeId) sel.insertAdjacentHTML('beforeend', `<option value="${s.id}">${esc(s.name)}</option>`); });
    if (cur && app.getSpectrum(cur) && cur !== S.activeId) sel.value = cur;
    const showK = $('arBOp').value === 'sub' || $('arBOp').value === 'add';
    $$('.ar-k').forEach((e) => { e.style.display = showK ? '' : 'none'; });
  }

  // ======================= NÁSTROJE A ZÁLOŽKY =======================
  const toolNames = { xsel: 'Výběr oblasti – táhněte přes oblast, kterou chcete vystřihnout nebo oříznout', zoom: 'Lupa – táhněte pro zoom · Alt+tažení = akce pro úsek · kolečko = zoom X, Shift+kolečko = Y · podržet V = původní data', pan: 'Posun – táhněte graf', baseline: 'Baseline – klik přidá bod, tažení posune, pravé tl. smaže', peaks: 'Píky – klik poblíž píku přidá popisek, pravé tl. smaže', integrate: 'Integrace – tažením vyberte oblast', fit: 'Fit – tažení = rozsah, klik = nový pík, táhněte trojúhelníky', measure: 'Měření – táhněte mezi dvěma body', text: 'Text – klik vloží popisek' };
  app.setTool = (t) => {
    S.tool = t;
    $$('#tools button').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
    $('stTool').textContent = toolNames[t] || '';
    if (t === 'fit') { if (!S.fit) U.startFit(true); showTab('fit'); }
    if (t === 'baseline') { showTab('proc'); openSection('baseline'); if ($('blMethod').value !== 'anchors') { $('blMethod').value = 'anchors'; U.updateBlOpts(); } }
    if (t === 'peaks') showTab('peaks');
    if (t === 'integrate') showTab('integ');
    if (t !== 'measure') plot.measure = null;
    plot.updateCursor();
    U.refreshPreview();
  };
  function showTab(t) {
    app.tab = t;
    $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    $$('.tab-body').forEach((b) => { b.hidden = b.dataset.tab !== t; });
    if (t === 'graph') U.fillGraphPanel();
    if (t === 'assist' && U.renderAssistant) U.renderAssistant();
    if (t === 'series' && U.renderSeries) U.renderSeries();
    if (U.updatePeakLevel) U.updatePeakLevel();
    U.refreshPreview();
  }
  function openSection(sec) {
    $$('.tab-body[data-tab="proc"] details.acc').forEach((d) => { d.open = d.dataset.sec === sec; });
    app.openSec = sec;
  }

  Object.assign(U, { renderList, renameInline, selectSpec, syncUnitDefaults, onActiveChange, refreshAll, refreshUnitSelects, refreshArB, toolNames, showTab, openSection });
})();
