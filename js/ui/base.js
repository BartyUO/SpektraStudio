/* Spektra – základ – stav aplikace, pomocné funkce, undo, aplikace operací na spektra. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, IO = SS.io;
  const U = SS.ui = SS.ui || {};

  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmt = M.fmt;
  const localComma = /^(cs|sk|de|fr|pl|hu|it|es|pt|ru|nl)/i.test(navigator.language || '');
  const cell = (v, digits = 6) => { if (v === null || v === undefined || Number.isNaN(v)) return ''; if (typeof v !== 'number') return String(v); let s = Number(v.toPrecision(digits)).toString(); return localComma ? s.replace('.', ',') : s; };

  const DEFAULTS = {
    fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 11, lineWidth: 1.5, axisWidth: 1.2,
    grid: false, frame: true, minorTicks: true, ticksInside: false, mirrorTicks: false, reverseX: 'auto',
    showXLabel: true, showYLabel: true, showXTickLabels: true, showYTickLabels: true,
    title: '', xLabel: '', yLabel: '', lang: 'cs', decimalComma: false,
    legend: 'tr', legendBox: true, legendFontSize: 9, legendFit: true,
    viewMode: 'overlay', stackGap: 0.3, stackReverse: false, normDisplay: false,
    highlightActive: false, crosshair: true, showSigma: false, autoY: false,
    showPeakLabels: true, peakDecimals: -1, peakVertical: true, peakFontSize: 9, peakLabelColor: 'spectrum',
    showIntegralLabels: true, showResidual: true, fitShowComps: true, fitFillComps: true,
    exportW: 16, exportH: 10, exportDpi: 300,
  };
  const NO_SAVE = ['title', 'xLabel', 'yLabel'];
  const loadSettings = () => { try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('spektra.settings') || '{}')); } catch (e) { return Object.assign({}, DEFAULTS); } };

  const app = window.spektra = {
    state: { spectra: [], activeId: null, selected: new Set(), settings: loadSettings(), annotations: [], integrals: [], molecules: [], fit: null, tool: 'zoom' },
    undoStack: [], redoStack: [], preview: null, anchors: {}, tab: 'proc', openSec: 'baseline', dirty: false,
  };
  const S = app.state;

  // ======================= POMOCNÉ =======================
  app.getSpectrum = (id) => S.spectra.find((s) => s.id === id) || null;
  app.activeSpectrum = () => app.getSpectrum(S.activeId);
  app.selectedSpectra = () => {
    const sel = S.spectra.filter((s) => S.selected.has(s.id));
    if (sel.length) return sel;
    const a = app.activeSpectrum(); return a ? [a] : [];
  };
  const isDip = (s) => {
    const m = $('pkMode') ? $('pkMode').value : 'auto';
    if (m === 'max') return false; if (m === 'min') return true;
    return SS.isDipUnit(s.yUnit);
  };
  const unitText = (s) => `${(SS.units.x[s.xUnit] || SS.units.x.arb).short || 'x'} / ${s.yUnit === 'au' ? 'a.u.' : s.yUnit}`;
  const msg = (t) => { $('stMsg').textContent = t || ''; };
  const toast = (t, type = '', ms = 4200) => {
    const d = document.createElement('div'); d.className = 'toast ' + type; d.textContent = t;
    $('toasts').appendChild(d);
    setTimeout(() => { d.style.opacity = '0'; d.style.transition = 'opacity .3s'; setTimeout(() => d.remove(), 300); }, ms);
  };
  app.toast = toast;
  const num = (id, def = NaN) => { const v = parseFloat(String($(id).value).replace(',', '.')); return Number.isFinite(v) ? v : def; };
  const nextColor = () => {
    const used = new Set(S.spectra.map((s) => s.color));
    for (const c of SS.palette) if (!used.has(c)) return c;
    return SS.palette[S.spectra.length % SS.palette.length];
  };
  const download = (data, name, mime) => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };
  const safeName = (s) => String(s || 'spektrum').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
  const setXY = (s, x, y, sigma) => {
    const r = M.sortXY(x, y, sigma || null);
    s.x = r.x; s.y = r.y; s.sigma = sigma ? r.e : null;
  };

  // ======================= UNDO =======================
  const cloneSpec = (s) => Object.assign({}, s, {
    x: s.x.slice(), y: s.y.slice(), sigma: s.sigma ? s.sigma.slice() : null,
    peaks: s.peaks.map((p) => Object.assign({}, p)), meta: Object.assign({}, s.meta), history: s.history.slice(), steps: (s.steps || []).map((q) => JSON.parse(JSON.stringify(q))),
  });
  const snapshot = () => ({
    spectra: S.spectra.map(cloneSpec), annotations: S.annotations.map((a) => Object.assign({}, a)),
    integrals: S.integrals.map((a) => Object.assign({}, a)), activeId: S.activeId, selected: Array.from(S.selected),
    molecules: (S.molecules || []).map((m) => Object.assign({}, m, { labels: Object.assign({}, m.labels) })),
  });
  const restore = (sn) => {
    S.spectra = sn.spectra; S.annotations = sn.annotations; S.integrals = sn.integrals;
    if (sn.molecules) S.molecules = sn.molecules;
    S.activeId = sn.activeId; S.selected = new Set(sn.selected);
    if (S.fit && !app.getSpectrum(S.fit.specId)) S.fit = null;
    if (S.fit) { S.fit.result = null; U.updateFitPreview(); }
  };
  app.pushUndo = (label) => {
    app.undoStack.push({ label, snap: snapshot() });
    if (app.undoStack.length > 40) app.undoStack.shift();
    app.redoStack = []; app.dirty = true; updateUndoButtons();
    if (U.scheduleAutosave) U.scheduleAutosave();
  };
  const undo = () => {
    const u = app.undoStack.pop(); if (!u) return;
    app.redoStack.push({ label: u.label, snap: snapshot() });
    restore(u.snap); U.refreshAll(); msg('Zpět: ' + u.label); updateUndoButtons();
  };
  const redo = () => {
    const r = app.redoStack.pop(); if (!r) return;
    app.undoStack.push({ label: r.label, snap: snapshot() });
    restore(r.snap); U.refreshAll(); msg('Znovu: ' + r.label); updateUndoButtons();
  };
  function updateUndoButtons() {
    $('btnUndo').disabled = !app.undoStack.length; $('btnRedo').disabled = !app.redoStack.length;
    $('btnUndo').title = app.undoStack.length ? `Zpět: ${app.undoStack[app.undoStack.length - 1].label} (Ctrl+Z)` : 'Zpět (Ctrl+Z)';
    $('btnRedo').title = app.redoStack.length ? `Znovu: ${app.redoStack[app.redoStack.length - 1].label} (Ctrl+Y)` : 'Znovu (Ctrl+Y)';
  }

  /** Provede operaci na spektrech s undo a ošetřením chyb. */
  const applyTo = (specs, label, fn, opts = {}) => {
    if (!specs.length) { toast('Není vybráno žádné spektrum.', 'err'); return 0; }
    app.pushUndo(label);
    let ok = 0;
    for (const s of specs) {
      try { fn(s); if (!opts.noHistory) s.history.push(label); ok++; } catch (e) { toast(`${s.name}: ${e.message}`, 'err', 6000); }
    }
    if (!ok) { app.undoStack.pop(); updateUndoButtons(); }
    U.refreshAll();
    if (ok) msg(`${label} – ${ok} ${ok === 1 ? 'spektrum' : ok < 5 ? 'spektra' : 'spekter'}`);
    if (opts.autoscale) plot.autoscale();
    return ok;
  };
  /** Provede přehratelný krok (SS.macro) na spektrech – zapíše se do historie i do s.steps pro makra. */
  const doStep = (specs, step, opts = {}) => applyTo(specs, opts.label || SS.macro.label(step), (s) => SS.macro.run(s, step), opts);
  const addSpectra = (list, opts = {}) => {
    // zobrazit jen spektra se stejnou osou X jako první nově načtené (jinak by graf míchal např. cm⁻¹ a nm)
    const ux = (q) => (q.xUnit === 'raman' ? 'cm-1' : q.xUnit);
    const ref = list.find((q) => q.visible);
    let hidden = 0;
    for (const s of list) { if (!s.color) s.color = nextColor(); S.spectra.push(s); }
    if (ref) for (const q of S.spectra) if (q.visible && ux(q) !== ux(ref)) { q.visible = false; hidden++; }
    if (hidden) setTimeout(() => toast(`Skryto ${hidden} ${hidden === 1 ? 'spektrum' : hidden < 5 ? 'spektra' : 'spekter'} s jinou osou X než ${(SS.units.x[ux(ref)] || {}).short || ux(ref)} – zobrazíte je zaškrtnutím v seznamu.`, '', 7000), 50);
    if (list.length) {
      S.activeId = list[0].id;
      if (opts.selectNew !== false) S.selected = new Set(list.map((s) => s.id));
    }
    app.dirty = true;
    U.refreshAll();
    if (opts.autoscale !== false) plot.autoscale();
  };
  const newSpectrum = (base, o) => SS.makeSpectrum(Object.assign({
    xUnit: base ? base.xUnit : 'arb', yUnit: base ? base.yUnit : 'au', meta: base ? Object.assign({}, base.meta) : {},
    history: base ? base.history.slice() : [], source: base ? base.source : '',
  }, o));

  async function copyText(t, okMsg) {
    if (!t) return toast('Není co kopírovat.', 'err');
    try { await navigator.clipboard.writeText(t); toast(okMsg || 'Zkopírováno.', 'ok'); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg || 'Zkopírováno.', 'ok'); } catch (er) { toast('Kopírování selhalo.', 'err'); }
      ta.remove();
    }
  }

  const plot = new SS.Plot($('plot'), app);
  app.plot = plot;

  Object.assign(U, { doStep, $, $$, esc, fmt, localComma, cell, DEFAULTS, NO_SAVE, loadSettings, app, S, isDip, unitText, msg, toast, num, nextColor, download, safeName, setXY, cloneSpec, snapshot, restore, undo, redo, updateUndoButtons, applyTo, addSpectra, newSpectrum, copyText, plot });
})();
