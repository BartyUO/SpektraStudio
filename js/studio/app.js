/* Spektra Studio – kostra aplikace: horní lišta a moduly, seznam spekter, načítání souborů,
   klávesy, drobné ovládací prvky (nabídka, dotaz). */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio;
  const S = ST.state, esc = ST.esc;
  const $ = (id) => document.getElementById(id);

  // ---------- výběr ----------
  ST.select = (id, add, range) => {
    if (range && S.activeId) {
      const ids = ST.listOrder().map((s) => s.id); const a = ids.indexOf(S.activeId), b = ids.indexOf(id);
      ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((k) => S.selected.add(k));
    } else if (add) { if (S.selected.has(id) && S.selected.size > 1) S.selected.delete(id); else S.selected.add(id); }
    else S.selected = new Set([id]);
    S.activeId = id; S.selStep = -1;
    ST.emit('select');
  };
  ST.navSpectrum = (d) => {
    const i = S.spectra.findIndex((s) => s.id === S.activeId); if (i < 0) return;
    const n = S.spectra[(i + d + S.spectra.length) % S.spectra.length];
    S.activeId = n.id; if (!S.selected.has(n.id)) S.selected = new Set([n.id]); S.selStep = -1; ST.emit('view');
  };

  // ---------- vykreslení ----------
  const mod = () => ST.modules[S.module];
  function renderList() {
    const el = $('specList');
    $('listTools').hidden = S.spectra.length < 2;
    if (!S.spectra.length) { el.innerHTML = ST.restoring ? `<div class="empty-left">${__('Restoring your last work…')}</div>` : `<div class="empty-left">${__('No spectra yet.')}<br>${__('Drag files into the window.')}</div>`; $('leftFoot').innerHTML = ''; return; }
    $('listTools').hidden = S.spectra.length < 2;
    // tag filter options (the search box is not re-rendered, so typing keeps focus)
    const tags = ST.allTags ? ST.allTags().filter(([, n]) => n > 0) : [];
    if (S.tagFilter && !tags.some(([t]) => t === S.tagFilter) && S.tagFilter !== '\u0000') S.tagFilter = '';
    const tf = $('tagFilter');
    tf.hidden = !tags.length;
    tf.innerHTML = `<option value="">${__('all tags')}</option><option value="\u0000">${__('untagged')}</option>${tags.map(([t, n]) => `<option value="${esc(t)}">${esc(t)} (${n})</option>`).join('')}`;
    tf.value = S.tagFilter || '';
    const row = (s) => `<div class="spec${S.selected.has(s.id) ? ' sel' : ''}${s.id === S.activeId ? ' act' : ''}" data-id="${s.id}" title="${esc(s.source || s.name)}">
      <span class="sw" style="background:${s.color}"></span><span class="nm">${esc(s.name)}<small>${esc(ST.techLabel(s))}${((n) => (n ? ` · ${n} ${ST.tn(n, 'step', 'steps')}` : ''))(s.steps.filter((q) => !q.off).length)}${s.sample && (s.sample.smiles || s.sample.molfile) ? ' · ⌬' : ''}${s.srcChanged ? ` · <b style="color:var(--warn)" title="${__('The file changed on disk')}">${__('⚠ changed')}</b>` : s.srcMissing ? ` · <span style="color:var(--bad)" title="${__('The file is no longer in the folder')}">${__('file missing')}</span>` : ''}${s.tags && s.tags.length ? `<span class="tags">${ST.tagChips(s.tags)}</span>` : ''}</small></span>${ST.badge(s)}</div>`;
    const groups = ST.listGroups();
    if (!groups.length) el.innerHTML = `<div class="empty-left">${__('Nothing matches the search.')}</div>`;
    else if (groups.length === 1 && groups[0].key == null) el.innerHTML = groups[0].items.map(row).join('');
    else el.innerHTML = groups.map((g) => { const closed = S.listCollapsed.has(g.key); return `<div class="grp-h${closed ? ' closed' : ''}" data-grp="${esc(g.key)}"><span class="tw">${closed ? '▸' : '▾'}</span><span class="gn">${esc(g.label)}</span><small>${g.items.length}</small><button class="ghost sm" data-gsel="${esc(g.key)}" title="${__('Select the whole group')}">${__('select')}</button></div>${closed ? '' : g.items.map(row).join('')}`; }).join('');
    const sel = ST.selected().length;
    $('leftFoot').innerHTML = `<div class="row"><span class="hint">${sel} ${__('of')} ${S.spectra.length} ${__('selected')}</span><span class="sp"></span><button class="ghost sm" data-cmd="selAll" title="${__('Select all (Ctrl+A)')}">${__('all')}</button><button class="ghost sm" data-cmd="tags" title="${__('Project tags of the selected spectra')}">🏷</button><button class="ghost sm" data-cmd="remove" title="${__('Remove selected from the list')}">${__('remove')}</button></div>`;
    const n = S.spectra.filter((s) => s.ready).length;
    $('modPrepCount').textContent = S.spectra.length ? `${n}/${S.spectra.length}` : '';
  }
  let lastModule = null;
  function renderAll() {
    // leaving a module: let it release its charts (they keep large spectra in memory)
    if (lastModule && lastModule !== S.module && ST.modules[lastModule] && ST.modules[lastModule].leave) ST.modules[lastModule].leave();
    lastModule = S.module;
    document.querySelectorAll('#modules button').forEach((b) => b.classList.toggle('on', b.dataset.mod === S.module));
    renderList();
    const m = mod();
    m.workbar($('workbar')); m.work($('work')); m.right($('right'));
  }
  ST.on((what) => {
    const m = mod();
    if (what === 'panel') { m.right($('right')); return; }
    if (what === 'thumbs') { renderList(); return; }
    if (what === 'data' || what === 'select') {
      renderList(); m.workbar($('workbar'));
      // v detailu jen překreslit graf (zachová zoom); jinak celé
      if (S.module === 'prep' && S.view === 'detail' && ST.prepChart && what === 'data') m.redraw();
      else if (m.update) m.update(what); else m.work($('work'));
      m.right($('right'));
    } else if (what === 'analysis' || what === 'figure') { renderList(); if (m.update) m.update(what); m.right($('right')); }
    else renderAll();
    ST.autosave();
  });

  // ---------- příkazy ----------
  const CMD = {
    open: () => $('fileInput').click(),
    openDir: () => ST.pickWorkspace(),
    openDirOld: async () => {
      if (!window.showDirectoryPicker) return ST.toast(__('Opening a folder works in Chrome and Edge. Use “Open” and select files.'), 'err', 6000);
      try {
        const dir = await window.showDirectoryPicker();
        const files = [];
        for await (const h of dir.values()) if (h.kind === 'file' && /\.(spa|spg|jdx|dx|jcamp|csv|txt|dpt|prn|spc|xy)$/i.test(h.name)) files.push(await h.getFile());
        if (!files.length) return ST.toast(__('The folder contains no spectrum files.'), 'err');
        await ST.loadFiles(files.sort((a, b) => a.name.localeCompare(b.name, 'cs', { numeric: true })));
      } catch (e) { if (e.name !== 'AbortError') ST.toast(__('Cannot open folder: ') + ST.errT(e.message), 'err'); }
    },
    save: () => ST.saveProject(),
    undo: () => ST.undo(), redo: () => ST.redo(),
    demo: () => ST.demo(),
    palette: () => ST.palette(),
    db: () => ST.dbDialog(),
    dbAdd: () => ST.dbAdd(ST.selected()),
    collapseLeft: () => { document.querySelector('.shell').classList.toggle('left-col'); setTimeout(() => window.dispatchEvent(new Event('resize')), 0); },
    selAll: () => { S.selected = new Set(ST.visibleSpectra().map((s) => s.id)); ST.emit('select'); },
    tags: () => ST.tagMenu(document.querySelector('[data-cmd=tags]')),
    catalog: () => ST.catDialog(),
    charText: () => ST.charDialog(),
    remove: () => { const ids = new Set(S.selected); if (!ids.size) return; ST.confirm(`${__('Remove')} ${ids.size} ${ST.tn(ids.size, 'spectrum', 'spectra')} ${__('from the list?')}`, __('Files on disk stay. Can be undone with Undo.'), () => ST.removeSpectra(ids)); },
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]'); if (b && CMD[b.dataset.cmd]) { e.preventDefault(); CMD[b.dataset.cmd](); return; }
    const mb = e.target.closest('#modules [data-mod]'); if (mb) { S.module = mb.dataset.mod; ST.emit('all'); return; }
    const sp = e.target.closest('#specList .spec'); if (sp) ST.select(sp.dataset.id, e.ctrlKey || e.metaKey, e.shiftKey);
  });
  // list tools: search, grouping, tag filter
  $('listQ').addEventListener('input', (e) => { S.listQ = e.target.value; renderList(); });
  $('listGroup').addEventListener('change', (e) => { S.listGroup = e.target.value; S.listCollapsed = new Set(); renderList(); });
  $('tagFilter').addEventListener('change', (e) => { S.tagFilter = e.target.value; const vis = new Set(ST.visibleSpectra().map((s) => s.id)); S.selected = new Set([...S.selected].filter((id) => vis.has(id))); ST.emit('select'); });
  $('specList').addEventListener('click', (e) => {
    const gs = e.target.closest('[data-gsel]');
    if (gs) { const g = ST.listGroups().find((q) => String(q.key) === gs.dataset.gsel); if (g) { S.selected = new Set(g.items.map((s) => s.id)); S.activeId = g.items[0].id; ST.emit('select'); } return; }
    const h = e.target.closest('.grp-h'); if (!h) return;
    const k = h.dataset.grp; if (S.listCollapsed.has(k)) S.listCollapsed.delete(k); else S.listCollapsed.add(k); renderList();
  });
  $('specList').addEventListener('dblclick', (e) => { const sp = e.target.closest('.spec'); if (!sp) return; S.activeId = sp.dataset.id; S.module = 'prep'; S.view = 'detail'; S.selStep = -1; ST.emit('all'); });
  $('fileInput').addEventListener('change', (e) => { ST.loadFiles(e.target.files); e.target.value = ''; });

  // ---------- přetažení souborů ----------
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) { dragDepth++; $('dropHint').classList.add('on'); } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('dropHint').classList.remove('on'); });
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault(); dragDepth = 0; $('dropHint').classList.remove('on');
    // folders (Bruker NMR experiments / datasets) come as entries; plain files as before
    const ents = Array.from(e.dataTransfer.items || []).map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null));
    const dirs = ents.filter((en) => en && en.isDirectory);
    if (dirs.length && SS.bruker) {
      const files = Array.from(e.dataTransfer.files).filter((f, i) => !(ents[i] && ents[i].isDirectory));
      ST.loadDirs(dirs); if (files.length) ST.loadFiles(files);
    } else ST.loadFiles(e.dataTransfer.files);
  });

  // ---------- panel widths: drag the edge of the spectrum list / the right panel (kept in the browser) ----------
  (function resizers() {
    const shell = document.querySelector('.shell'); if (!shell) return;
    const KEY = 'spektraStudio.panes', saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } })();
    const apply = (k, v) => shell.style.setProperty(k, v + 'px');
    if (saved.left) apply('--leftw', saved.left); if (saved.right) apply('--rightw', saved.right);
    for (const [id, k, sign, lo, hi] of [['left', '--leftw', 1, 170, 620], ['right', '--rightw', -1, 260, 640]]) {
      const pane = document.getElementById(id); if (!pane) continue;
      const h = document.createElement('div'); h.className = 'pane-resize'; h.title = ST.t('Drag to resize, double-click = default width'); pane.appendChild(h);
      h.addEventListener('pointerdown', (e) => {
        e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add('on');
        const x0 = e.clientX, w0 = pane.getBoundingClientRect().width;
        const move = (ev) => { const w = Math.round(Math.max(lo, Math.min(hi, w0 + sign * (ev.clientX - x0)))); apply(k, w); saved[id] = w; window.dispatchEvent(new Event('resize')); };
        const up = () => { h.classList.remove('on'); h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (err) { /* private mode */ } };
        h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
      });
      // the panel content is re-rendered with innerHTML: put the handle back each time
      new MutationObserver(() => { if (h.parentNode !== pane) pane.appendChild(h); }).observe(pane, { childList: true });
      h.addEventListener('dblclick', () => { shell.style.removeProperty(k); delete saved[id]; try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (err) { /* */ } window.dispatchEvent(new Event('resize')); });
    }
  })();

  // ---------- klávesy ----------
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
  document.addEventListener('keydown', (e) => {
    if (!$('dialog').hidden) { if (e.key === 'Escape') ST.closeDialog(); return; }
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !typing(e)) { e.preventDefault(); return e.shiftKey ? ST.redo() : ST.undo(); }
      if (k === 'y' && !typing(e)) { e.preventDefault(); return ST.redo(); }
      if (k === 's') { e.preventDefault(); return ST.saveProject(); }
      if (k === 'o') { e.preventDefault(); return CMD.open(); }
      if (k === 'a' && !typing(e)) { e.preventDefault(); return CMD.selAll(); }
      if (k === 'k') { e.preventDefault(); return ST.palette(); }
      return;
    }
    if (typing(e) || e.repeat) return;
    if (e.key === '?' || e.key === 'F1') { e.preventDefault(); return ST.shortcuts(); }
    if (mod().key && mod().key(e, true)) { e.preventDefault(); return; }
    if (e.key === 'PageDown') { e.preventDefault(); ST.navSpectrum(1); }
    if (e.key === 'PageUp') { e.preventDefault(); ST.navSpectrum(-1); }
    if (e.key === 'Escape' && closeMenu()) return;
    if (e.key === '1' || e.key === '2' || e.key === '3') { S.module = ['prep', 'analysis', 'figure'][+e.key - 1]; ST.emit('all'); }
  });
  document.addEventListener('keyup', (e) => { if (!typing(e) && mod().key) mod().key(e, false); });

  // ---------- nabídka, dotaz, potvrzení ----------
  let menuEl = null;
  function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; return true; } return false; }
  ST.menu = (anchor, items) => {
    closeMenu();
    const r = anchor.getBoundingClientRect();
    menuEl = document.createElement('div');
    menuEl.style.cssText = `position:fixed;left:${Math.min(r.left, window.innerWidth - 300)}px;top:${r.bottom + 4}px;background:#fff;border:1px solid #cfd4dc;border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.15);padding:4px;z-index:70;min-width:220px;max-width:340px`;
    menuEl.innerHTML = items.map((it, k) => (it.sep ? '<div style="height:1px;background:#e3e6eb;margin:4px 0"></div>' : `<button data-k="${k}" style="display:block;width:100%;text-align:left;border:none;background:none;padding:6px 10px;border-radius:6px${it.hint ? ';color:#8a93a3' : ''}">${esc(it.label)}</button>`)).join('');
    menuEl.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (!b) return; const it = items[+b.dataset.k]; closeMenu(); it.run(); });
    menuEl.addEventListener('mouseover', (e) => { const b = e.target.closest('[data-k]'); menuEl.querySelectorAll('[data-k]').forEach((x) => { x.style.background = x === b ? '#eef0f3' : 'none'; }); });
    document.body.appendChild(menuEl);
    setTimeout(() => document.addEventListener('pointerdown', function h(ev) { if (menuEl && !menuEl.contains(ev.target)) { closeMenu(); } document.removeEventListener('pointerdown', h, true); }, true), 0);
  };
  ST.closeDialog = () => { $('dialog').hidden = true; $('dialogBody').innerHTML = ''; };
  $('dialog').addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === $('dialog')) ST.closeDialog(); });
  ST.prompt = (title, label, def, cb) => {
    $('dialogBody').innerHTML = `<h2>${esc(title)}</h2><div class="field"><label>${esc(label)}</label><input type="text" id="dlgIn" value="${esc(def || '')}" style="width:100%"></div><div class="btns"><button data-close>${__('Cancel')}</button><button class="primary" id="dlgOk">${__('Save')}</button></div>`;
    $('dialog').hidden = false; const inp = $('dlgIn'); inp.focus(); inp.select();
    const ok = () => { const v = inp.value.trim(); if (!v) { inp.style.borderColor = 'var(--bad)'; return; } ST.closeDialog(); cb(v); };
    $('dlgOk').addEventListener('click', ok); inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
  };
  ST.confirm = (title, text, cb) => {
    $('dialogBody').innerHTML = `<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="btns"><button data-close>${__('Cancel')}</button><button class="primary" id="dlgOk">${__('Continue')}</button></div>`;
    $('dialog').hidden = false; $('dlgOk').addEventListener('click', () => { ST.closeDialog(); cb(); });
  };

  // ---------- přehled kláves ----------
  ST.shortcuts = () => {
    const K = [
      [__('Everywhere'), [['Ctrl+K', __('search for a command')], ['Ctrl+O', __('open files')], ['Ctrl+S', __('save project')], ['Ctrl+Z / Ctrl+Y', __('undo / redo')], ['Ctrl+A', __('select all spectra')], ['1 · 2 · 3', __('Preparation · Analysis · Figure')], ['PageUp / PageDown', __('previous / next spectrum')], [__('Ctrl+click, Shift+click'), __('add to selection / range')], [__('double-click a spectrum'), __('detail in Preparation')], ['?', __('this overview')]]],
      [__('Preparation'), [[__('hold V'), __('compare with original data')], ['Esc', __('cancel region selection')]]],
      [__('Analysis'), [['D', __('band under cursor to discussion')], [__('wheel / drag'), __('zoom / pan chart')], [__('double-click in chart'), __('full range')], ['Esc', __('cancel region selection')]]],
      [__('Figure'), [[__('click on a band'), __('label (Shift = arrow to shoulder)')], [__('drag a label'), __('move label')], ['Delete', __('delete selected label')], ['Esc', __('clear selection')]]],
    ];
    $('dialogBody').innerHTML = `<h2>${__('Keyboard shortcuts')}</h2>` + K.map(([h, rows]) => `<div class="sub" style="margin-top:10px">${h}</div><table class="ftable">${rows.map(([k, t]) => `<tr><td style="width:170px"><b>${esc(k)}</b></td><td>${esc(t)}</td></tr>`).join('')}</table>`).join('') + `<div class="btns"><button class="primary" data-close>${__('Close')}</button></div>`;
    $('dialog').hidden = false;
  };

  // ---------- hledání funkcí (Ctrl+K) ----------
  function commands() {
    const go = (mod, extra) => () => { S.module = mod; if (extra) extra(); ST.emit('all'); };
    const tool = (t) => go('analysis', () => { ST.analysis.tool = t; });
    const prep = (fn) => () => { if (S.module !== 'prep') { S.module = 'prep'; S.view = 'detail'; ST.emit('all'); } setTimeout(fn, 40); };
    return [
      [__('Module'), __('Preparation – set overview'), go('prep', () => { S.view = 'grid'; })],
      [__('Module'), __('Preparation – spectrum detail'), go('prep', () => { S.view = 'detail'; })],
      [__('Analysis'), __('Comparison and band table'), tool('compare')],
      [__('Analysis'), __('Spectrum subtraction (A − k·B)'), tool('subtract')],
      [__('Analysis'), __('Decomposition of overlapping bands (FSD, 2nd derivative, fit)'), tool('deconv')],
      [__('Analysis'), __('Band measurement across samples (area, height)'), tool('measure')],
      [__('Analysis'), __('Calibration (LOD, LOQ, unknown samples)'), tool('measure')],
      [__('Analysis'), __('Kinetics (0th, 1st, 2nd order)'), tool('measure')],
      [__('Figure'), __('Publication figure'), go('figure')],
      [__('Figure'), __('Export figure PNG 600 dpi'), () => ST.figExport('png')],
      [__('Figure'), __('Export figure SVG'), () => ST.figExport('svg')],
      [__('Figure'), __('Copy figure to clipboard'), () => ST.figExport('copy')],
      [__('Preparation'), __('Cut out a region (ATR crystal…)'), prep(() => ST.prepAdd('cut'))],
      [__('Preparation'), __('Baseline (adaptive, ALS, arPLS, rubberband, polynomial)'), prep(() => ST.prepAdd('baseline'))],
      [__('Preparation'), __('Normalization (maximum, reference band)'), prep(() => ST.prepAdd('norm'))],
      [__('Preparation'), __('Remove cosmic rays'), prep(() => ST.prepAdd('despike'))],
      [__('Preparation'), __('More steps: crop, offset, smoothing, unit conversions, Raman from nm'), prep(() => ST.prepAdd('more'))],
      [__('Preparation'), __('Suggest steps for selected'), () => ST.prepAcceptAll(ST.selected().length ? ST.selected() : S.spectra, false)],
      [__('Preparation'), __('Average of selected spectra'), prep(() => ST.prepAction('average'))],
      [__('Preparation'), __('Save steps as preset'), prep(() => ST.prepAction('presetSave'))],
      [__('Preparation'), __('Batch processing of a folder / set (one recipe for many spectra)'), () => ST.batchDialog()],
      ['Data', __('Export data CSV / JCAMP'), prep(() => ST.prepAction('dataExport'))],
      [__('File'), __('Open files'), CMD.open], [__('File'), __('Open instrument folder'), CMD.openDir],
      [__('File'), __('Save project'), CMD.save], [__('Database'), __('Spectral database – search and load'), CMD.db], [__('Database'), __('Save selected spectra to database'), CMD.dbAdd], [__('File'), __('Sample data'), CMD.demo],
      [__('Help'), __('Keyboard shortcuts'), () => ST.shortcuts()],
      [__('Edit'), __('Undo'), CMD.undo], [__('Edit'), __('Redo'), CMD.redo], [__('Edit'), __('Select all spectra'), CMD.selAll], [__('File'), __('Project catalog – tag and sort files of the whole folder tree'), CMD.catalog], [__('Edit'), __('Tag selected spectra'), CMD.tags], [__('Analysis'), __('Characterization text of the selected spectra (NMR, IR, MS)'), CMD.charText], [__('Analysis'), __('NMR: integrals, multiplets, referencing'), () => { S.module = 'analysis'; ST.analysis.tool = 'nmr'; ST.emit('all'); }],
    ];
  }
  const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  ST.palette = () => {
    const all = commands();
    $('dialogBody').innerHTML = `<input type="text" id="cpIn" placeholder="${__('Search commands… (e.g. baseline, calibration, export)')}" style="width:100%;font-size:15px;padding:8px"><div id="cpList" style="max-height:52vh;overflow:auto;margin-top:8px"></div>`;
    $('dialog').hidden = false; const inp = $('cpIn'); inp.focus();
    let cur = 0, shown = all;
    const draw = () => {
      const q = norm(inp.value.trim()).split(/\s+/).filter(Boolean);
      shown = all.filter((c) => { const t = norm(c[0] + ' ' + c[1]); return q.every((w) => t.includes(w)); });
      cur = Math.min(cur, Math.max(0, shown.length - 1));
      $('cpList').innerHTML = shown.map((c, i) => `<div data-i="${i}" style="padding:6px 10px;border-radius:6px;cursor:pointer;${i === cur ? 'background:#eef3fb' : ''}"><span class="hint" style="display:inline-block;width:80px">${esc(c[0])}</span>${esc(c[1])}</div>`).join('') || `<p class="hint">${__('Nothing found.')}</p>`;
    };
    const run = (i) => { const c = shown[i]; if (!c) return; ST.closeDialog(); c[2](); };
    inp.addEventListener('input', () => { cur = 0; draw(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { cur = Math.min(shown.length - 1, cur + 1); draw(); e.preventDefault(); }
      if (e.key === 'ArrowUp') { cur = Math.max(0, cur - 1); draw(); e.preventDefault(); }
      if (e.key === 'Enter') run(cur);
    });
    $('cpList').addEventListener('click', (e) => { const d = e.target.closest('[data-i]'); if (d) run(+d.dataset.i); });
    draw();
  };

  window.addEventListener('beforeunload', () => { if (S.spectra.length) ST.autosaveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && S.spectra.length) ST.autosaveNow(); });

  // ---------- start ----------
  renderAll();
  // large sets take a moment to restore: say so, and keep the empty-list hint away meanwhile
  ST.restoring = true; ST.status(__('Restoring your last work…'));
  { const el = $('specList'); if (el && !S.spectra.length) el.innerHTML = `<div class="empty-left">${__('Restoring your last work…')}</div>`; }
  ST.autoload().then((ok) => { ST.restoring = false; ST.status(ok ? __('Restored your last work (autosaved).') : ''); if (!ok) ST.emit('all'); });
  window.spektraStudio = ST;
})();
