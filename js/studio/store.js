/* Spektra Studio – stav projektu: spektra, výběr, kroky (z původních dat), zpět/znovu, ukládání.
   Výpočty bere ze sdílených modulů SS.math / SS.proc / SS.macro / SS.io (beze změny). */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, M = SS.math, P = SS.proc, MC = SS.macro, IO = SS.io;
  const ST = SS.studio = SS.studio || {};

  // ---------- doplňkové kroky (registrují se jen zde, klasické UI je nevidí v nabídce) ----------
  /** Normalizace na referenční pás: výška nad spojnicí okrajů pásu nebo jeho plocha = 1. */
  MC.OPS.normBand = {
    label: (p) => `${__('Normalization to band')} ${Math.round(Math.min(p.a, p.b))}–${Math.round(Math.max(p.a, p.b))}${p.mode === 'area' ? ' (' + __('area') + ')' : ''}`,
    run: (q, p) => {
      const v = ST.bandValue(q.x, q.y, p.a, p.b, p.mode);
      if (!Number.isFinite(v) || Math.abs(v) < 1e-12) throw new Error(__('reference band is zero in this spectrum'));
      q.y = q.y.map((y) => y / v);
      q.peaks.forEach((k) => { k.y /= v; });
    },
  };
  /** Výška pásu nad spojnicí okrajů (nebo plocha nad ní) v rozsahu a–b. */
  ST.bandValue = (x, y, a, b, mode) => {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const [i0, i1] = M.rangeIdx(x, lo, hi);
    if (i1 - i0 < 3) return NaN;
    const xa = x[i0], xb = x[i1 - 1], ya = y[i0], yb = y[i1 - 1];
    const line = (xv) => ya + (yb - ya) * (xv - xa) / ((xb - xa) || 1);
    if (mode === 'area') { let s = 0; for (let i = i0 + 1; i < i1; i++) s += 0.5 * ((y[i] - line(x[i])) + (y[i - 1] - line(x[i - 1]))) * (x[i] - x[i - 1]); return Math.abs(s); }
    let best = 0; for (let i = i0; i < i1; i++) { const h = y[i] - line(x[i]); if (Math.abs(h) > Math.abs(best)) best = h; }
    return best;
  };

  // ---------- stav ----------
  const S = ST.state = {
    spectra: [], selected: new Set(), activeId: null,
    module: 'prep', view: 'grid', // prep: 'grid' | 'detail'
    selStep: -1, // vybraný krok aktivního spektra (-1 = karta vzorku)
    figures: [], figId: null, // obrázky (modul Obrázek)
    discuss: [], // pásy k diskusi [{id, x, label, note}] – v Obrázku se z nich stanou popisky
    dirty: false,
  };
  const listeners = new Set();
  ST.on = (fn) => listeners.add(fn);
  ST.emit = (what) => { for (const fn of listeners) fn(what || 'all'); };
  ST.active = () => S.spectra.find((s) => s.id === S.activeId) || null;
  ST.get = (id) => S.spectra.find((s) => s.id === id) || null;
  ST.selected = () => S.spectra.filter((s) => S.selected.has(s.id));
  ST.unitX = (s) => (SS.units.x[s.xUnit] || SS.units.x.arb);
  ST.unitYLabel = (s) => ((SS.units.y && SS.units.y[s.yUnit]) ? ST.uName(SS.units.y[s.yUnit]) : s.yUnit);
  ST.isRaman = (s) => s.xUnit === 'raman' || /raman/i.test(s.name + ' ' + (s.source || '') + ' ' + JSON.stringify(s.meta || {}));
  ST.isIR = (s) => s.xUnit === 'cm-1' && !ST.isRaman(s);
  ST.isUV = (s) => (s.xUnit === 'nm' && !ST.isRaman(s) && s.x.length > 1 && Math.min(s.x[0], s.x[s.x.length - 1]) < 900 && Math.max(s.x[0], s.x[s.x.length - 1]) > 250) || /uv.?vis/i.test(ST.metaText(s));
  ST.isNMR = (s) => s.xUnit === 'ppm';
  /** Spectra shown in the left list (project tag filter; '\u0000' = untagged). */
  S.listQ = ''; S.listGroup = ''; S.listCollapsed = new Set();
  const listText = (s) => [s.name, s.sample && s.sample.name, ST.techLabel ? ST.techLabel(s) : '', (s.tags || []).join(' '), s.source].join(' ').toLowerCase();
  /** Spectra shown in the left list: project tag filter ('\u0000' = untagged) and the search box. */
  ST.visibleSpectra = () => {
    const q = (S.listQ || '').trim().toLowerCase();
    return S.spectra.filter((s) => (!S.tagFilter || (S.tagFilter === '\u0000' ? !(s.tags && s.tags.length) : (s.tags || []).includes(S.tagFilter)))
      && (!q || q.split(/\s+/).every((w) => listText(s).includes(w))));
  };
  /** Groups of the left list by sample / technique / tag ([{key:null}] when not grouped). */
  ST.listGroups = () => {
    const vis = ST.visibleSpectra(); const by = S.listGroup;
    if (!by) return vis.length ? [{ key: null, label: '', items: vis }] : [];
    const m = new Map();
    const put = (k, label, s) => { if (!m.has(k)) m.set(k, { key: k, label, items: [] }); m.get(k).items.push(s); };
    for (const s of vis) {
      if (by === 'sample') { const n = (s.sample && s.sample.name) || s.name; put(n, n, s); }
      else if (by === 'tech') { const t = ST.techLabel(s); put(t, t, s); }
      else if (by === 'tag') { if (s.tags && s.tags.length) s.tags.forEach((t) => put(t, t, s)); else put('\u0000', ST.t('untagged'), s); }
    }
    return [...m.values()].sort((a, b) => (a.key === '\u0000') - (b.key === '\u0000') || a.label.localeCompare(b.label, undefined, { numeric: true }));
  };
  /** Display order of the list (open groups only, each spectrum once) – for Shift+click ranges. */
  ST.listOrder = () => { const seen = new Set(), out = []; for (const g of ST.listGroups()) { if (g.key != null && S.listCollapsed.has(g.key)) continue; for (const s of g.items) if (!seen.has(s.id)) { seen.add(s.id); out.push(s); } } return out; };
  /** Decimals for band positions / smallest matching tolerance by x unit. */
  ST.xDec = (u) => (u === 'ppm' || u === 'min' ? 2 : u === 'nm' || u === 'eV' ? 1 : 0);
  ST.minTol = (u) => (u === 'ppm' ? 0.003 : u === 'min' ? 0.005 : u === 'eV' ? 0.005 : 2);
  ST.techLabel = (s) => (ST.isGCMS && ST.isGCMS(s) ? (/LC-MS/.test((s.meta && s.meta.Technique) || '') ? 'LC-MS' + (s.meta.Polarity ? (/^neg/i.test(s.meta.Polarity) ? ' −' : ' +') : '') : 'GC-MS') : ST.isNMR(s) ? 'NMR' + (s.meta && s.meta.Nucleus ? ' ' + (SS.bruker ? SS.bruker.nucPretty(s.meta.Nucleus) : s.meta.Nucleus) : '') : ST.isRaman(s) ? 'Raman' : ST.isIR(s) ? (ST.isATR(s) ? 'IR · ATR' : 'IR') : ST.isUV(s) ? 'UV-Vis' : (s.meta && s.meta.Technique ? s.meta.Technique + (s.meta.Detector ? ' · ' + s.meta.Detector : '') : s.xUnit));
  ST.metaText = (s) => [s.name, s.source, ...Object.entries(s.meta || {}).map(([k, v]) => k + ' ' + v)].join(' ');
  ST.isATR = (s) => /\bATR\b|diamond|diamant|smart ?itr|itr\b/i.test(ST.metaText(s));

  const PAL = ['#2f6fde', '#d0453a', '#1f9d6a', '#8b4fc7', '#d08a14', '#1497a8', '#d0569b', '#4b5563', '#6b8e23', '#a0522d'];
  ST.nextColor = () => { const used = new Set(S.spectra.map((s) => s.color)); return PAL.find((c) => !used.has(c)) || PAL[S.spectra.length % PAL.length]; };

  // ---------- přepočet z původních dat ----------
  /** Stav spektra po prvních `upto` zapnutých krocích (nové objekty, nic nemutuje). */
  ST.stateAt = (s, upto, steps) => {
    const o = s.original; steps = steps || s.steps;
    const t = { id: s.id, name: s.name, x: o.x.slice(), y: o.y.slice(), sigma: null, xUnit: o.xUnit, yUnit: o.yUnit, meta: s.meta, history: [], steps: [], peaks: [] };
    const n = upto == null ? steps.length : upto;
    for (let i = 0; i < n; i++) { const q = steps[i]; if (!q || q.off) continue; try { MC.run(t, q); } catch (e) { t.err = (t.err || []).concat(ST.stepLabel(q) + ': ' + ST.errT(e.message)); } }
    return t;
  };
  /** Nastaví kroky spektra a přepočítá data z originálu. Chybné kroky vypne. */
  ST.rebuild = (s, steps) => {
    const o = s.original;
    s.x = o.x.slice(); s.y = o.y.slice(); s.xUnit = o.xUnit; s.yUnit = o.yUnit; s.sigma = null;
    s.history = []; s.steps = []; s.peaks = []; s.errors = [];
    for (const q0 of steps) {
      const q = JSON.parse(JSON.stringify(q0));
      if (q.off) { s.steps.push(q); continue; }
      try { MC.run(s, q); s.steps[s.steps.length - 1].off = undefined; if (q.auto) s.steps[s.steps.length - 1].auto = q.auto; s.history.push(ST.stepLabel(q)); }
      catch (e) { s.errors.push(`${ST.stepLabel(q)}: ${ST.errT(e.message)}`); s.steps.push(Object.assign(q, { off: true, err: ST.errT(e.message) })); }
    }
    s.histBase = 0;
    s.rev = (s.rev || 0) + 1;
  };

  // ---------- zpět / znovu (snímky kroků; data se přepočítají z originálu) ----------
  const undoSt = [], redoSt = [];
  const snap = () => ({
    order: S.spectra.map((s) => s.id),
    byId: Object.fromEntries(S.spectra.map((s) => [s.id, { s, steps: JSON.parse(JSON.stringify(s.steps)), ready: !!s.ready, name: s.name, color: s.color, sample: JSON.parse(JSON.stringify(s.sample || {})), nmr: s.nmr ? JSON.parse(JSON.stringify(s.nmr)) : null, tags: s.tags ? s.tags.slice() : null }])),
    activeId: S.activeId, selected: Array.from(S.selected),
    discuss: JSON.parse(JSON.stringify(S.discuss)),
    figures: JSON.parse(JSON.stringify(S.figures)), figId: S.figId,
  });
  const restore = (sn) => {
    S.spectra = sn.order.map((id) => { const r = sn.byId[id]; const s = r.s; s.name = r.name; s.color = r.color; s.ready = r.ready; s.sample = r.sample; if ('nmr' in r) s.nmr = r.nmr || undefined; if ('tags' in r) s.tags = r.tags || undefined; ST.rebuild(s, r.steps); return s; });
    S.activeId = sn.activeId; S.selected = new Set(sn.selected.filter((id) => sn.byId[id]));
    S.discuss = sn.discuss || [];
    S.figures = sn.figures || []; S.figId = sn.figId;
  };
  ST.pushUndo = (label) => { undoSt.push({ label, sn: snap() }); if (undoSt.length > 80) undoSt.shift(); redoSt.length = 0; S.dirty = true; };
  ST.undo = () => { const u = undoSt.pop(); if (!u) return ST.toast(__('Nothing to undo.')); redoSt.push({ label: u.label, sn: snap() }); restore(u.sn); ST.emit('all'); ST.status(__('Undone: ') + u.label); };
  ST.redo = () => { const u = redoSt.pop(); if (!u) return; undoSt.push({ label: u.label, sn: snap() }); restore(u.sn); ST.emit('all'); ST.status(__('Redone: ') + u.label); };
  ST.canUndo = () => undoSt.length > 0;
  ST.clearUndo = () => { undoSt.length = 0; redoSt.length = 0; };

  /** Změna kroků jednoho nebo více spekter jako jedna operace pro Zpět. */
  ST.changeSteps = (specs, label, mut) => {
    ST.pushUndo(label);
    for (const s of specs) { const st = JSON.parse(JSON.stringify(s.steps)); mut(st, s); ST.rebuild(s, st); s.ready = s.ready && !s.errors.length; }
    ST.emit('data');
  };

  // ---------- přidání spekter ----------
  ST.addSpectra = (list, label) => {
    if (!list.length) return;
    ST.pushUndo(label || __('Loading spectra'));
    for (const s of list) {
      s.sample = s.sample || { name: s.name };
      const lib = ST.library.find(s.sample.name);
      if (!s.color) s.color = (lib && lib.color) || ST.nextColor();
      if (lib && lib.smiles && !s.sample.smiles && !s.sample.molfile) { s.sample.smiles = lib.smiles; if (lib.molfile) s.sample.molfile = lib.molfile; }
      if (s.steps && s.steps.length) ST.rebuild(s, s.steps);
      S.spectra.push(s);
    }
    S.activeId = list[0].id; S.selected = new Set(list.map((s) => s.id));
    S.view = 'grid'; S.selStep = -1;
    ST.emit('all');
  };
  ST.removeSpectra = (ids) => {
    ST.pushUndo(__('Removing spectra'));
    S.spectra = S.spectra.filter((s) => !ids.has(s.id));
    S.selected = new Set(Array.from(S.selected).filter((id) => !ids.has(id)));
    if (!ST.active()) S.activeId = S.spectra[0] ? S.spectra[0].id : null;
    ST.emit('all');
  };

  /** Dropped folders (drag & drop entries): Bruker NMR experiments / datasets. */
  ST.loadDirs = async (entries) => {
    const added = [], errs = [];
    for (const en of entries) {
      if (SS.agilent && /\.D$/i.test(en.name)) {
        try { const r = await SS.agilent.readFolderAll(SS.bruker.fromEntry(en)); if (ST.msData) r.ms.forEach((v, k) => ST.msData.set(k, v)); added.push(...r.spectra); } catch (e) { errs.push(`${en.name}: ${ST.errT(e.message)}`); }
        continue;
      }
      try { const r = await SS.bruker.readAny(SS.bruker.fromEntry(en)); added.push(...r.spectra); errs.push(...r.errors.map(ST.errT)); if (!r.spectra.length && !r.errors.length) errs.push(`${en.name}: ${__('no Bruker NMR or Agilent GC-MS data in the folder (use “Folder” for other spectrum files)')}`); } catch (e) { errs.push(`${en.name}: ${ST.errT(e.message)}`); }
    }
    if (added.length) { ST.addSpectra(added); ST.status(`${__('Loaded')} ${added.length} ${ST.tn(added.length, 'spectrum', 'spectra')}.`); }
    if (errs.length) ST.toast(errs.join('\n'), 'err', 9000);
    return added;
  };
  ST.loadFiles = async (files) => {
    const added = [], errs = [];
    for (const f of Array.from(files)) {
      try {
        const buf = await f.arrayBuffer();
        const r = await IO.loadBuffer(f.name, buf);
        if (r && r.project) { ST.openProject(r.project); continue; }
        added.push(...r);
      } catch (e) { errs.push(`${f.name}: ${ST.errT(e.message)}`); }
    }
    if (added.length) { ST.addSpectra(added); ST.status(`${__('Loaded')} ${added.length} ${ST.tn(added.length, 'spectrum', 'spectra')}.`); }
    if (errs.length) ST.toast(errs.join('\n'), 'err', 8000);
    return added;
  };

  // ---------- knihovna látek (jen u uživatele, localStorage) ----------
  const LIBK = 'spektraStudio.library';
  ST.library = {
    all: () => { try { return JSON.parse(localStorage.getItem(LIBK) || '{}'); } catch (e) { return {}; } },
    key: (name) => String(name || '').trim().toLowerCase().replace(/[_\s]+\d+$/, '').replace(/\s+/g, ' '),
    find: (name) => ST.library.all()[ST.library.key(name)] || null,
    put: (name, data) => { const a = ST.library.all(); const k = ST.library.key(name); a[k] = Object.assign({ name }, a[k] || {}, data); localStorage.setItem(LIBK, JSON.stringify(a)); },
  };

  // ---------- projekt: automatické uložení a soubor ----------
  const AUTOK = 'spektraStudio.autosave';
  /* Project data. The processed curve is not stored: it is rebuilt from the original + steps on opening.
     opt.lean: spectra read from a file of the working folder keep no data at all (reloaded from the file) – projects of large
     NMR / GC-MS folders stay small. opt.binary: arrays stay Float64Array (IndexedDB autosave, no JSON). */
  /** One spectrum → plain data (original + steps, not the processed curve). opt.binary: Float64Array; opt.lean: no data
      for spectra read from a working-folder file; opt.arr: custom array encoder (the spectral database uses base64). */
  const specData = (s, opt = {}) => {
    const arr = opt.arr || ((a) => (opt.binary ? Float64Array.from(a) : Array.from(a)));
    const o = {
      id: s.id, name: s.name, xUnit: s.xUnit, yUnit: s.yUnit, color: s.color, lineWidth: s.lineWidth, visible: s.visible, meta: s.meta,
      steps: s.steps || [], peaks: s.peaks, source: s.source, acqTime: s.acqTime ?? null, seriesX: s.seriesX ?? null,
      ready: !!s.ready, sample: s.sample || null, derived: s.derived || null, srcFile: s.srcFile || null,
      tags: s.tags && s.tags.length ? s.tags : undefined, catPath: s.catPath || undefined, nmr: s.nmr || undefined, dbId: s.dbId || undefined,
    };
    if (opt.lean && s.srcFile && !s.derived) o.lean = true;
    else if (s.original) o.original = { x: arr(s.original.x), y: arr(s.original.y), xUnit: s.original.xUnit, yUnit: s.original.yUnit };
    else { o.x = arr(s.x); o.y = arr(s.y); }
    return o;
  };
  /** Plain data → spectrum (rebuilt from the original and its steps). */
  const specFromData = (o) => {
    const s = IO.deserializeSpectrum(o.x ? o : Object.assign({}, o, { x: o.original.x, y: o.original.y }));
    if (o.original) s.original = { x: Float64Array.from(o.original.x), y: Float64Array.from(o.original.y), xUnit: o.original.xUnit, yUnit: o.original.yUnit };
    s.ready = !!o.ready; s.sample = o.sample || { name: s.name }; if (o.derived) s.derived = o.derived; if (o.srcFile) s.srcFile = o.srcFile; if (o.tags) s.tags = o.tags; if (o.catPath) s.catPath = o.catPath; if (o.nmr) s.nmr = o.nmr; if (o.dbId) s.dbId = o.dbId;
    ST.rebuild(s, o.steps || []);
    return s;
  };
  ST.specData = specData; ST.specFromData = specFromData;
  const projectData = (opt = {}) => ({
    format: 'spektra-studio', version: 2, saved: new Date().toISOString(),
    spectra: S.spectra.map((s) => specData(s, opt)),
    activeId: S.activeId, discuss: S.discuss, figures: S.figures, figId: S.figId,
    ui: { module: S.module, view: S.view, tool: ST.analysis ? ST.analysis.tool : null },
  });
  ST.projectData = projectData;
  ST.openProject = (p) => {
    // version 1 stored x/y of the processed curve too; version 2 only the original (+ lean entries hydrated by the workspace)
    const list = (p.spectra || []).filter((o) => o.original || o.x).map(specFromData);
    // Zpět po otevření vrátí předchozí práci (snímek před vyprázdněním)
    ST.pushUndo(__('Opening project'));
    S.spectra = []; S.discuss = []; S.figures = [];
    const keep = ST.pushUndo; ST.pushUndo = () => {}; try { ST.addSpectra(list, __('Opening project')); } finally { ST.pushUndo = keep; }
    if (p.activeId && ST.get(p.activeId)) S.activeId = p.activeId;
    S.discuss = Array.isArray(p.discuss) ? p.discuss : [];
    S.figures = Array.isArray(p.figures) ? p.figures : []; S.figId = p.figId || (S.figures[0] && S.figures[0].id) || null;
    if (p.ui) { if (ST.modules && ST.modules[p.ui.module]) S.module = p.ui.module; if (p.ui.view) S.view = p.ui.view; if (p.ui.tool && ST.analysis) ST.analysis.tool = p.ui.tool; }
    S.dirty = false; ST.emit('all');
  };
  ST.saveProject = () => {
    if (!S.spectra.length) return ST.toast(__('The project is empty.'), 'err');
    ST.download(JSON.stringify(projectData()), 'projekt.spektra.json', 'application/json');
    S.dirty = false; ST.status(__('Project saved.'));
  };
  // Automatické uložení: IndexedDB (bez limitu 5 MB, velké Ramanovy sady), záložně localStorage.
  let asT = null, asWarned = false;
  const idb = () => new Promise((res, rej) => { if (!window.indexedDB) return rej(new Error('bez IndexedDB')); const r = indexedDB.open('spektraStudio', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const idbPut = (k, v) => idb().then((db) => new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }));
  const idbGet = (k) => idb().then((db) => new Promise((res, rej) => { const t = db.transaction('kv', 'readonly'); const r = t.objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  ST.autosaveNow = () => {
    clearTimeout(asT);
    // IndexedDB keeps typed arrays directly (no JSON); localStorage only as a fallback for small sets
    const pts = S.spectra.reduce((n, s) => n + (s.original ? s.original.x.length : s.x.length), 0);
    let okLS = true;
    try {
      if (S.spectra.length && pts < 120000) localStorage.setItem(AUTOK, JSON.stringify(projectData()));
      else { localStorage.removeItem(AUTOK); okLS = !S.spectra.length; }
    } catch (e) { okLS = false; try { localStorage.removeItem(AUTOK); } catch (e2) { /* nic */ } }
    return idbPut(AUTOK, S.spectra.length ? projectData({ binary: true }) : '').catch(() => { if (!okLS && !asWarned) { asWarned = true; ST.toast(__('Autosave did not fit in the browser – save the project (Ctrl+S).'), 'err', 8000); } });
  };
  ST.autosave = () => { clearTimeout(asT); asT = setTimeout(ST.autosaveNow, 800); };
  ST.autoload = async () => {
    let t = null;
    try { t = await idbGet(AUTOK); } catch (e) { /* nic */ }
    if (!t) try { t = localStorage.getItem(AUTOK); } catch (e) { /* nic */ }
    if (!t) return false;
    // the user already loaded something while the autosave was being read: keep it, do not overwrite
    if (S.spectra.length) { ST.toast(__('Autosaved work was not restored because spectra were already loaded.'), '', 6000); return false; }
    try { ST.openProject(typeof t === 'string' ? JSON.parse(t) : t); ST.clearUndo(); S.dirty = false; return true; } catch (e) { return false; }
  };

  // ---------- předvolby postupů ----------
  const PREK = 'spektraStudio.presets';
  ST.presets = {
    all: () => { try { return JSON.parse(localStorage.getItem(PREK) || '[]'); } catch (e) { return []; } },
    save: (name, steps) => { const a = ST.presets.all().filter((p) => p.name !== name); a.push({ name, steps, created: new Date().toISOString() }); localStorage.setItem(PREK, JSON.stringify(a)); },
    remove: (name) => localStorage.setItem(PREK, JSON.stringify(ST.presets.all().filter((p) => p.name !== name))),
  };

  // ---------- drobnosti ----------
  /** Desetinná místa popisků osy tak, aby se krok nezaokrouhlil (0,25 → 2 místa). */
  ST.stepDec = (st) => { const t = String(+Math.abs(st).toPrecision(6)); const d = t.includes('e-') ? +t.split('e-')[1] : (t.split('.')[1] || '').length; return Math.min(6, Math.max(M.decimalsFor(st), d)); };
  ST.plural = (n, a, b, c) => (n === 1 ? a : n > 1 && n < 5 ? b : c);
  ST.esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  ST.fmt = (v, d) => (Number.isFinite(v) ? (d == null ? M.fmt(v, 4) : v.toFixed(d)) : '–');
  ST.download = (data, name, mime) => { const b = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  ST.status = (t) => { const el = document.getElementById('status'); if (el) el.textContent = t || ''; };
  ST.toast = (t, kind, ms) => {
    const box = document.getElementById('toasts'); if (!box) return;
    const d = document.createElement('div'); d.className = 'toast ' + (kind || ''); d.textContent = t; box.appendChild(d);
    setTimeout(() => d.remove(), ms || 3500);
  };

  // ---------- ukázková data (syntetická ATR-IR a Raman) ----------
  ST.demo = () => {
    const rnd = P.rng(7);
    const L = (v, c, h, w) => h / (1 + 4 * ((v - c) / w) ** 2);
    const G = (v, c, h, w) => h * Math.exp(-4 * Math.LN2 * ((v - c) / w) ** 2);
    const mk = (name, bands, extra = {}) => {
      const x = [], y = [];
      for (let v = 400; v <= 4000; v += 2) {
        let A = 0; for (const b of bands) A += (b[3] === 'g' ? G : L)(v, b[0], b[1], b[2]);
        A += 0.03 + 0.000012 * (4000 - v) + 0.025 * Math.exp(-(((v - 700) / 700) ** 2)); // šikmá a prohnutá baseline
        A += G(v, 2030, 0.018, 60) + G(v, 2160, 0.014, 50) - G(v, 2100, 0.01, 40); // zbytky diamantu
        A += (rnd() - 0.5) * 0.0025;
        x.push(v); y.push(A);
      }
      return SS.makeSpectrum(Object.assign({ name, x, y, xUnit: 'cm-1', yUnit: 'A', meta: { Technique: __('ATR (diamond)'), Instrument: __('demo') }, source: name + '.spa' }, extra));
    };
    const styr = [[3026, 0.05, 20], [2922, 0.12, 30], [2850, 0.06, 20], [1601, 0.08, 10], [1493, 0.2, 10], [1452, 0.18, 12], [1028, 0.06, 10], [757, 0.35, 14], [698, 0.6, 12], [540, 0.12, 20]];
    const s1 = mk('PS-ester', styr.concat([[1735, 0.62, 22], [1240, 0.35, 40], [1160, 0.3, 30]]));
    const s2 = mk('PS-kyselina', styr.concat([[1708, 0.5, 30], [3000, 0.15, 500, 'g'], [1260, 0.2, 40]]));
    const s3 = mk('PS-nitril', styr.concat([[2236, 0.09, 12], [1735, 0.1, 22]]));
    // struktury opakujících se jednotek (kopolymery styrenu)
    s1.sample = { name: 'PS-ester', smiles: '*CC(c1ccccc1)CC(C(=O)OC)*' };
    s2.sample = { name: 'PS-kyselina', smiles: '*CC(c1ccccc1)CC(C(=O)O)*' };
    s3.sample = { name: 'PS-nitril', smiles: '*CC(c1ccccc1)CC(C#N)*' };
    ST.addSpectra([s1, s2, s3], __('Sample spectra'));
    ST.status(__('Loaded 3 sample ATR-IR spectra (polystyrene series). The third has a nitrile band in the crystal region.'));
  };
})();
