/* Spektra – registr příkazů: hlavní menu, hledání příkazů (Ctrl+K) a klávesové zkratky.
 * Každá funkce programu je jeden příkaz s id, názvem, umístěním v menu a případnou zkratkou.
 * Menu, vyhledávání i kontextové nabídky se skládají z tohoto registru, takže nic nezůstane schované. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, U = SS.ui;
  const { $, $$, esc, fmt, app, S, plot, toast, msg, applyTo, DEFAULTS } = U;

  // ---------------- pomocníci ----------------
  const act = () => app.activeSpectrum();
  const noSpec = () => !act();
  const fewSel = () => app.selectedSpectra().length < 2;
  const click = (id) => () => $(id).click();
  const setVal = (id, v) => { const el = $(id); el.value = v; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); };
  const flash = (el) => { if (!el) return; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
  /** Otevře pravý panel na záložce (a sekci) a zvýrazní ji. */
  const panel = (tab, sec, focusId) => () => {
    U.togglePanel('right', false);
    U.showTab(tab);
    if (sec) U.openSection(sec);
    const el = sec ? document.querySelector(`.tab-body[data-tab="${tab}"] details[data-sec="${sec}"]`) : document.querySelector(`.tab-body[data-tab="${tab}"]`);
    flash(el);
    if (focusId) setTimeout(() => { const f = $(focusId); f && f.focus(); }, 50);
  };
  const setting = (key, val) => {
    S.settings[key] = val;
    if (U.rescaleKeys.has(key)) plot.autoscale(false); else plot.render();
    if (app.tab === 'graph') U.fillGraphPanel();
    if (key === 'showPeakLabels' || key === 'peakDecimals') U.renderPeakTable();
  };
  const toggle = (key) => ({ check: () => !!S.settings[key], run: () => setting(key, !S.settings[key]) });
  const radio = (key, val) => ({ check: () => (S.settings[key] === val ? 'radio' : false), run: () => setting(key, val) });
  const blMethod = (m) => () => { panel('proc', 'baseline')(); setVal('blMethod', m); U.updateBlOpts(); U.refreshPreview(); if (m === 'anchors') app.setTool('baseline'); };
  const view = () => plot.view || { xmin: 0, xmax: 1 };

  // ---------------- registr ----------------
  const REG = new Map();
  const ORDER = [];
  /** Registrace: path = 'Menu/Podmenu', položka {id, label, run, key, hint, check, disabled, group} */
  function def(path, items) {
    for (const it of items) {
      if (it === '-') { ORDER.push({ path, sep: true }); continue; }
      it.path = path; REG.set(it.id, it); ORDER.push({ path, id: it.id });
    }
  }
  /** Položka registru jako položka nabídky (pro kontextové nabídky). */
  U.cmd = (id) => { const c = REG.get(id); if (!c) { console.warn('neznámý příkaz', id); return null; } return c; };
  const TOP = ['Soubor', 'Úpravy', 'Zobrazit', 'Zpracování', 'Analýza', 'Graf', 'Nápověda'];
  /** Strom nabídky pro dané menu (podnabídky podle cesty). */
  U.menuItems = (top) => {
    const root = [];
    const subs = new Map();
    const holder = (path) => {
      if (path === top) return root;
      if (subs.has(path)) return subs.get(path).items;
      const parent = holder(path.slice(0, path.lastIndexOf('/')));
      const node = { label: path.slice(path.lastIndexOf('/') + 1), items: [] };
      parent.push(node); subs.set(path, node);
      return node.items;
    };
    for (const o of ORDER) {
      if (o.path !== top && !o.path.startsWith(top + '/')) continue;
      const h = holder(o.path);
      h.push(o.sep ? { sep: true } : REG.get(o.id));
    }
    // dynamické podnabídky (funkce) – uložené jako příkaz s items
    return root;
  };

  // ============ SOUBOR ============
  def('Soubor', [
    { id: 'file.open', label: 'Otevřít…', key: 'Ctrl+O', run: () => $('fileInput').click(), kw: 'načíst import soubor spa csv jcamp' },
    { id: 'file.paste', label: 'Vložit data ze schránky', key: 'Ctrl+V', run: () => toast('Zkopírujte dva sloupce (např. z Excelu) a v okně stiskněte Ctrl+V.'), kw: 'excel sloupce' },
    { id: 'file.demo', label: 'Ukázková spektra', run: U.demo },
    '-',
    { id: 'file.save', label: 'Uložit projekt…', key: 'Ctrl+S', run: U.saveProject, kw: 'projekt json uložit' },
    { id: 'file.restore', label: 'Obnovit poslední relaci', hint: 'automaticky uložená', run: () => { const b = $('btnRestore'); if (b && !b.hidden) b.click(); else toast('Uložená relace není k dispozici (obnovit lze jen při prázdném okně).'); } },
    '-',
  ]);
  def('Soubor/Export obrázku', [
    { id: 'exp.png', label: 'PNG…', hint: 'rozměr a DPI z panelu Graf', run: () => U.exportImage('png') },
    { id: 'exp.svg', label: 'SVG (vektor)…', run: () => U.exportImage('svg') },
    { id: 'exp.pdf', label: 'PDF (přes tisk)…', run: () => U.exportImage('pdf') },
    { id: 'exp.clip', label: 'Kopírovat obrázek grafu', key: 'Ctrl+Shift+C', run: () => U.exportImage('clip') },
    '-',
    { id: 'exp.size', label: 'Rozměr a rozlišení…', run: panel('graph', null, 'eW') },
  ]);
  def('Soubor/Export dat', [
    { id: 'exp.csv', label: 'CSV – aktivní spektrum', run: () => U.exportData('csv'), disabled: noSpec },
    { id: 'exp.csvsel', label: 'CSV – vybraná spektra', run: () => U.exportData('csvsel'), disabled: noSpec },
    { id: 'exp.csvcz', label: 'CSV česky (středník, čárka) – vybraná', run: () => U.exportData('csvcz'), disabled: noSpec },
    { id: 'exp.jdx', label: 'JCAMP-DX – aktivní spektrum', run: () => U.exportData('jdx'), disabled: noSpec },
  ]);
  def('Soubor/Export tabulek', [
    { id: 'exp.peaks', label: 'Tabulka píků (CSV)', run: click('pkCsv') },
    { id: 'exp.peaksClip', label: 'Tabulka píků do schránky', run: click('pkCopy') },
    { id: 'exp.fit', label: 'Výsledky fitu (CSV)', run: click('fitCsv'), disabled: () => !(S.fit && S.fit.result) },
    { id: 'exp.integ', label: 'Integrály (CSV)', run: click('igCsv'), disabled: () => !S.integrals.length },
  ]);

  // ============ ÚPRAVY ============
  def('Úpravy', [
    { id: 'edit.undo', label: 'Zpět', key: 'Ctrl+Z', run: U.undo, disabled: () => !app.undoStack.length },
    { id: 'edit.redo', label: 'Znovu', key: 'Ctrl+Y', run: U.redo, disabled: () => !app.redoStack.length },
    '-',
    { id: 'edit.rename', label: 'Přejmenovat…', key: 'F2', disabled: noSpec, run: () => { const s = act(); const el = [...$$('#specList .spec-item')][S.spectra.indexOf(s)]; if (el) U.renameInline(s, el.querySelector('.spec-name')); } },
    { id: 'edit.dup', label: 'Duplikovat', key: 'Ctrl+D', disabled: noSpec, run: click('btnDup') },
    { id: 'edit.delete', label: 'Odstranit vybraná', key: 'Delete', disabled: noSpec, run: () => U.deleteSelected() },
    '-',
    { id: 'edit.selAll', label: 'Vybrat všechna spektra', key: 'Ctrl+A', run: () => { S.selected = new Set(S.spectra.map((s) => s.id)); U.renderList(); msg(`Vybráno ${S.selected.size} spekter.`); } },
    { id: 'edit.selVisible', label: 'Vybrat zobrazená', run: () => { S.selected = new Set(S.spectra.filter((s) => s.visible).map((s) => s.id)); U.renderList(); } },
    { id: 'edit.showAll', label: 'Zobrazit všechna', run: () => { S.spectra.forEach((s) => { s.visible = true; }); U.renderList(); plot.autoscale(false); } },
    { id: 'edit.showOnly', label: 'Zobrazit jen aktivní', key: 'O', disabled: noSpec, run: () => { S.spectra.forEach((s) => { s.visible = s.id === S.activeId; }); U.renderList(); plot.autoscale(false); } },
    { id: 'edit.up', label: 'Posunout v seznamu nahoru', run: click('btnUp'), disabled: noSpec },
    { id: 'edit.down', label: 'Posunout v seznamu dolů', run: click('btnDown'), disabled: noSpec },
    '-',
    { id: 'edit.reset', label: 'Vrátit na původní data', disabled: noSpec, run: click('btnReset'), kw: 'reset obnovit původní' },
    { id: 'edit.history', label: 'Historie úprav spektra', disabled: noSpec, run: panel('info') },
  ]);

  // ============ ZOBRAZIT ============
  def('Zobrazit', [
    { id: 'view.all', label: 'Celé spektrum', key: 'A', run: () => plot.autoscale() },
    { id: 'view.autoY', label: 'Přizpůsobit osu Y', key: 'Y', run: () => plot.autoscaleY() },
    { id: 'view.back', label: 'Předchozí zoom', key: 'Backspace', run: () => plot.zoomBack() },
    { id: 'view.range', label: 'Zadat rozsah os…', run: panel('graph', null, 'gX0') },
    '-',
    { id: 'view.overlay', label: 'Spektra přes sebe', ...radio('viewMode', 'overlay') },
    { id: 'view.stack', label: 'Spektra pod sebou (offset)', ...radio('viewMode', 'stack') },
    { id: 'view.norm', label: 'Normalizované zobrazení', hint: 'jen vzhled', ...toggle('normDisplay') },
    { id: 'view.hi', label: 'Zvýraznit aktivní spektrum', ...toggle('highlightActive') },
    '-',
    { id: 'view.grid', label: 'Mřížka', key: 'G', ...toggle('grid') },
    { id: 'view.cross', label: 'Kurzorový kříž', ...toggle('crosshair') },
    { id: 'view.peaks', label: 'Popisky píků', ...toggle('showPeakLabels') },
    { id: 'view.integ', label: 'Hodnoty integrálů', ...toggle('showIntegralLabels') },
    { id: 'view.sigma', label: 'Pás chyby σ', ...toggle('showSigma') },
    { id: 'view.resid', label: 'Graf reziduí fitu', ...toggle('showResidual') },
  ]);
  def('Zobrazit/Legenda', [
    ...[['tr', 'vpravo nahoře'], ['tl', 'vlevo nahoře'], ['br', 'vpravo dole'], ['bl', 'vlevo dole'], ['off', 'skrýt']].map(([v, l]) => ({ id: 'view.leg.' + v, label: l, ...radio('legend', v) })),
  ]);
  def('Zobrazit/Osa X', [
    { id: 'view.rev.auto', label: 'Směr automaticky (IR zprava doleva)', ...radio('reverseX', 'auto') },
    { id: 'view.rev.on', label: 'Obrácená', ...radio('reverseX', 'on') },
    { id: 'view.rev.off', label: 'Normální', ...radio('reverseX', 'off') },
  ]);
  def('Zobrazit', [
    '-',
    { id: 'view.left', label: 'Panel se seznamem spekter', key: '[', check: () => !document.querySelector('.layout').classList.contains('no-left'), run: () => U.togglePanel('left') },
    { id: 'view.right', label: 'Panel nástrojů', key: ']', check: () => !document.querySelector('.layout').classList.contains('no-right'), run: () => U.togglePanel('right') },
    { id: 'view.full', label: 'Celá obrazovka', key: 'F11', check: () => !!document.fullscreenElement, run: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()) },
  ]);

  // ============ ZPRACOVÁNÍ ============
  def('Zpracování/Baseline', [
    { id: 'bl.anchorsTool', label: 'Ruční body (klikání do grafu)', key: 'B', run: blMethod('anchors'), kw: 'body spline pchip' },
    { id: 'bl.suggest', label: 'Navrhnout body automaticky', disabled: noSpec, run: () => { blMethod('anchors')(); $('blSuggest').click(); } },
    '-',
    { id: 'bl.als', label: 'ALS – automatická…', run: blMethod('als') },
    { id: 'bl.arpls', label: 'arPLS – automatická…', run: blMethod('arpls') },
    { id: 'bl.rubber', label: 'Rubberband (konvexní obal)…', run: blMethod('rubber') },
    { id: 'bl.poly', label: 'Polynom…', run: blMethod('poly') },
    { id: 'bl.adaptive', label: 'Adaptivní – hrubost (minimum + průměr)…', run: blMethod('adaptive'), kw: 'coarseness hrubost fluorescence pozadí percentil' },
    { id: 'bl.offset', label: 'Offset: nula v oblasti (tažením)…', disabled: noSpec, run: () => { app.xselTarget = 'offset'; app.setTool('xsel'); U.msg('Táhněte v grafu přes oblast, která má být nulová (bez píků). Průměr y v ní se odečte od vybraných spekter.'); }, kw: 'posun nula jednoduchá baseline offset' },
    { id: 'bl.rolling', label: 'Rolling ball…', run: blMethod('rolling') },
    { id: 'bl.const', label: 'Konstanta (posun minima na 0)…', run: blMethod('const') },
  ]);
  def('Zpracování', [
    { id: 'proc.smooth', label: 'Vyhlazení…', run: panel('proc', 'smooth'), kw: 'savitzky golay šum filtr' },
    { id: 'proc.despike', label: 'Odstranit ostré špičky', disabled: noSpec, kw: 'kosmické paprsky spike artefakt lampa', run: () => {
      const s = act(); let g = P.artifactSpikes(s.x, s.y, s.xUnit); if (!g.length && s.xUnit !== 'nm' && s.xUnit !== 'cm-1') g = P.findSpikes(s.y, 10, true);
      if (!g.length) return toast('Žádné ostré artefaktové špičky nenalezeny.');
      U.doStep([s], { op: 'despike', p: {} });
      msg(`Odstraněno ${g.length} špiček: ${g.slice(0, 8).map((q) => fmt(s.x[q[0]], 4)).join(', ')}${g.length > 8 ? '…' : ''}`);
    } },
  ]);
  def('Zpracování/Normalizace', [
    { id: 'norm.max', label: 'Maximum = 1', disabled: noSpec, run: () => { setVal('nmMode', 'max'); $('nmApply').click(); } },
    { id: 'norm.maxSel', label: 'Maximum = 1 (všechna vybraná)', disabled: noSpec, run: () => { setVal('nmMode', 'max'); $('nmApplySel').click(); } },
    { id: 'norm.range', label: 'Maximum v rozsahu = 1…', run: () => { panel('proc', 'norm')(); setVal('nmMode', 'maxRange'); } },
    { id: 'norm.atX', label: 'Hodnota v bodě x = 1…', run: () => { panel('proc', 'norm')(); setVal('nmMode', 'atX'); } },
  ]);
  def('Zpracování/Derivace', [
    { id: 'deriv.1', label: '1. derivace (nové spektrum)', disabled: noSpec, run: () => { setVal('dvOrd', '1'); $('dvApply').click(); } },
    { id: 'deriv.2', label: '2. derivace (nové spektrum)', disabled: noSpec, kw: 'ramena překryv', run: () => { setVal('dvOrd', '2'); $('dvApply').click(); } },
    { id: 'deriv.opt', label: 'Nastavení derivace…', run: panel('proc', 'deriv') },
  ]);
  def('Zpracování/Aritmetika', [
    { id: 'arith.sub', label: 'Odečíst spektrum (rozpouštědlo, pozadí)…', disabled: () => S.spectra.length < 2, run: () => { panel('proc', 'arith')(); setVal('arBOp', 'sub'); U.refreshArB(); }, kw: 'odečtení rozpouštědlo voda pára' },
    { id: 'arith.ratio', label: 'Poměr spekter A ÷ B…', disabled: () => S.spectra.length < 2, run: () => { panel('proc', 'arith')(); setVal('arBOp', 'div'); U.refreshArB(); } },
    { id: 'arith.const', label: 'Operace s konstantou…', run: panel('proc', 'arith', 'arC') },
    '-',
    { id: 'arith.avg', label: 'Průměr vybraných', disabled: fewSel, run: click('arAvg') },
    { id: 'arith.sum', label: 'Součet vybraných', disabled: fewSel, run: click('arSum') },
  ]);
  const yConv = () => { const s = act(); return s ? (P.yConversions[s.yUnit] || []) : []; };
  def('Zpracování/Převody jednotek', [
    { id: 'conv.y', label: 'Osa Y', items: () => { const s = act(); const o = yConv(); if (!o.length) return [{ label: '(pro tuto jednotku není převod)', disabled: true, run() {} }]; return o.map((u) => ({ label: `${s.yUnit} → ${SS.units.y[u].cs}`, run: () => { U.refreshUnitSelects(); $('cvY').value = u; $('cvYApply').click(); } })); }, disabled: noSpec, kw: 'absorbance transmitance %T' },
    { id: 'conv.x', label: 'Osa X (vybraná spektra)', items: () => [['cm-1', 'Vlnočet (cm⁻¹)'], ['nm', 'Vlnová délka (nm)'], ['um', 'Vlnová délka (µm)'], ['eV', 'Energie (eV)']].map(([u, l]) => ({ label: l, run: () => { $('cvX').value = u; $('cvXApply').click(); } })), disabled: noSpec, kw: 'nm cm-1 vlnočet' },
    { id: 'conv.raman', label: 'Ramanův posun z nm…', run: panel('proc', 'conv', 'cvLaser') },
    { id: 'conv.set', label: 'Jen přeznačit jednotky…', run: panel('proc', 'conv', 'cvSetX') },
    '-',
    { id: 'conv.atr', label: 'ATR korekce intenzit (A·ν/1000)', disabled: () => { const s = act(); return !s || s.xUnit !== 'cm-1' || s.yUnit !== 'A'; }, kw: 'atr hloubka průniku', run: () => U.doStep([act()], { op: 'atr', p: {} }, { autoscale: true }) },
  ]);
  def('Zpracování/Oblast', [
    { id: 'range.pick', label: 'Vybrat oblast tažením v grafu', key: 'X', run: () => { app.setTool('xsel'); panel('proc', 'range')(); toast('Táhněte myší přes oblast v grafu.'); } },
    { id: 'range.atr', label: 'Vystřihnout ATR diamant 1900–2400 cm⁻¹', disabled: noSpec, run: () => { app.setRangeSel(1900, 2400); $('rgDel').click(); } },
    { id: 'range.atrNoise', label: 'Nahradit ATR 1900–2400 cm⁻¹ šumem', disabled: noSpec, kw: 'diamant šum vyplnit', run: () => { app.setRangeSel(1900, 2400); $('rgNoise').click(); } },
    { id: 'range.noise', label: 'Vyplnit oblast šumem…', disabled: noSpec, kw: 'šum vzor prázdné místo', run: () => { panel('proc', 'range')(); $('rgNoise').scrollIntoView({ block: 'center' }); } },
    { id: 'range.co2', label: 'Vystřihnout CO₂ 2280–2400 cm⁻¹', disabled: noSpec, run: () => { app.setRangeSel(2280, 2400); $('rgDel').click(); } },
    { id: 'range.crop', label: 'Oříznout na aktuální výřez', disabled: noSpec, run: () => { $('rgZoom').click(); $('rgCrop').click(); } },
    { id: 'range.panel', label: 'Vystřihnout / přemostit / oříznout…', run: panel('proc', 'range') },
    '-',
    { id: 'range.shift', label: 'Posun os, převzorkování…', run: panel('proc', 'range', 'shX') },
  ]);
  def('Zpracování', [
    '-',
    { id: 'proc.assist', label: '✨ Provést doporučené (Asistent)', disabled: noSpec, run: () => { panel('assist')(); U.runAssistantAll && U.runAssistantAll(); } },
  ]);

  // ============ ANALÝZA ============
  def('Analýza', [
    { id: 'an.assist', label: '✨ Asistent – kontrola spektra', run: panel('assist') },
    '-',
  ]);
  def('Analýza/Píky', [
    { id: 'peaks.find', label: 'Najít píky a ramena', key: 'Ctrl+F', disabled: noSpec, run: () => { const z = $('pkInZoom'), o = z.checked; z.checked = false; U.findPeaks([act()]); z.checked = o; panel('peaks')(); } },
    { id: 'peaks.findView', label: 'Najít píky a ramena ve výřezu', disabled: noSpec, run: () => { const z = $('pkInZoom'), o = z.checked; z.checked = true; U.findPeaks([act()]); z.checked = o; panel('peaks')(); } },
    { id: 'peaks.findSel', label: 'Najít píky ve všech vybraných', disabled: noSpec, run: click('pkFindSel') },
    { id: 'peaks.tool', label: 'Popisovat ručně (klikání)', key: 'P', run: () => app.setTool('peaks') },
    { id: 'peaks.clear', label: 'Smazat píky', disabled: noSpec, run: click('pkClear') },
    '-',
    { id: 'peaks.sens', label: 'Citlivost a nastavení…', run: panel('peaks', null, 'pkSens') },
    { id: 'peaks.table', label: 'Tabulka píků', run: panel('peaks') },
  ]);
  def('Analýza/Fit (dekonvoluce)', [
    { id: 'fit.autoView', label: '✨ Automatický fit výřezu', disabled: noSpec, kw: 'dekonvoluce rozklad píků', run: () => app.autoFitRegion(view().xmin, view().xmax) },
    { id: 'fit.tool', label: 'Fit – vybrat oblast tažením', key: 'F', run: () => app.setTool('fit') },
    { id: 'fit.guess', label: 'Navrhnout píky', disabled: () => !S.fit, run: click('fitGuess') },
    { id: 'fit.run', label: '▶ Fitovat', key: 'Ctrl+Enter', disabled: () => !S.fit, run: click('fitRun') },
    { id: 'fit.save', label: 'Uložit křivky fitu jako spektra', disabled: () => !(S.fit && S.fit.result), run: click('fitSave') },
    { id: 'fit.end', label: 'Ukončit fit', disabled: () => !S.fit, run: click('fitCancel') },
  ]);
  def('Analýza/Integrace', [
    { id: 'integ.view', label: 'Integrovat aktuální výřez', disabled: noSpec, run: () => { app.addIntegral(view().xmin, view().xmax); panel('integ')(); } },
    { id: 'integ.tool', label: 'Integrovat oblast tažením', key: 'I', run: () => app.setTool('integrate') },
    { id: 'integ.table', label: 'Tabulka integrálů…', run: panel('integ') },
    { id: 'integ.clear', label: 'Smazat integrály', disabled: () => !S.integrals.length, run: click('igClear') },
  ]);
  def('Analýza', [
    { id: 'an.measure', label: 'Měření Δx, Δy', key: 'M', run: () => app.setTool('measure') },
    { id: 'an.text', label: 'Textový popisek do grafu', key: 'T', run: () => app.setTool('text') },
    '-',
    { id: 'an.irtable', label: 'IR korelační tabulka', kw: 'přiřazení skupiny pásy', run: () => showIrTable() },
    { id: 'analysis.info', label: 'Informace o spektru (metadata)', disabled: noSpec, run: panel('info') },
  ]);

  // ============ GRAF ============
  const PRESETS = {
    screen: { name: 'Obrazovka (výchozí)', v: { fontFamily: DEFAULTS.fontFamily, fontSize: 11, lineWidth: 1.5, axisWidth: 1.2, legendFontSize: 9, peakFontSize: 9, grid: false, frame: true, minorTicks: true, ticksInside: false, mirrorTicks: false, legendBox: true, peakLabelColor: 'spectrum', exportW: 16, exportH: 10, exportDpi: 300 } },
    pub1: { name: 'Článek – 1 sloupec (8,5 cm)', v: { fontFamily: DEFAULTS.fontFamily, fontSize: 8, lineWidth: 1, axisWidth: 0.8, legendFontSize: 7, peakFontSize: 6.5, grid: false, frame: true, minorTicks: true, ticksInside: true, mirrorTicks: true, legendBox: false, peakLabelColor: 'black', exportW: 8.5, exportH: 6.5, exportDpi: 600 } },
    pub2: { name: 'Článek – 2 sloupce (17 cm)', v: { fontFamily: DEFAULTS.fontFamily, fontSize: 9, lineWidth: 1.2, axisWidth: 1, legendFontSize: 8, peakFontSize: 7.5, grid: false, frame: true, minorTicks: true, ticksInside: true, mirrorTicks: true, legendBox: false, peakLabelColor: 'black', exportW: 17, exportH: 9, exportDpi: 600 } },
    thesis: { name: 'Diplomka / protokol (Times)', v: { fontFamily: "'Times New Roman', Times, serif", fontSize: 11, lineWidth: 1.2, axisWidth: 1, legendFontSize: 10, peakFontSize: 9, grid: false, frame: true, minorTicks: true, ticksInside: true, mirrorTicks: false, legendBox: false, peakLabelColor: 'black', exportW: 15, exportH: 9, exportDpi: 300 } },
    talk: { name: 'Prezentace (velké písmo)', v: { fontFamily: "Calibri, Carlito, sans-serif", fontSize: 18, lineWidth: 2.5, axisWidth: 1.8, legendFontSize: 15, peakFontSize: 14, grid: false, frame: false, minorTicks: false, ticksInside: false, mirrorTicks: false, legendBox: false, peakLabelColor: 'spectrum', exportW: 24, exportH: 13.5, exportDpi: 150 } },
  };
  const applyPreset = (k) => { Object.assign(S.settings, PRESETS[k].v); plot.autoscale(false); U.fillGraphPanel(); U.renderPeakTable(); msg(`Vzhled: ${PRESETS[k].name}. Export: ${PRESETS[k].v.exportW} × ${PRESETS[k].v.exportH} cm, ${PRESETS[k].v.exportDpi} DPI.`); };
  def('Graf', [
    { id: 'g.panel', label: 'Vzhled grafu…', run: panel('graph') },
    { id: 'g.title', label: 'Titulek a popisky os…', run: panel('graph', null, 'gTitle') },
  ]);
  def('Graf/Předvolby vzhledu', Object.keys(PRESETS).map((k) => ({ id: 'g.preset.' + k, label: PRESETS[k].name, run: () => applyPreset(k), kw: 'šablona styl publikace článek' })));
  def('Graf', [
    '-',
    { id: 'g.lang.cs', label: 'Popisky os česky', ...radio('lang', 'cs') },
    { id: 'g.lang.en', label: 'Popisky os anglicky', ...radio('lang', 'en') },
    { id: 'g.comma', label: 'Desetinná čárka na osách', ...toggle('decimalComma') },
    { id: 'g.frame', label: 'Rámeček', ...toggle('frame') },
    { id: 'g.minor', label: 'Vedlejší dílky', ...toggle('minorTicks') },
    { id: 'g.inside', label: 'Dílky dovnitř', ...toggle('ticksInside') },
    { id: 'g.yticks', label: 'Čísla na ose Y', ...toggle('showYTickLabels') },
    '-',
    { id: 'g.saveDef', label: 'Uložit vzhled jako výchozí', run: click('gSaveDef') },
    { id: 'g.reset', label: 'Tovární vzhled', run: click('gResetDef') },
  ]);

  // ============ NÁPOVĚDA ============
  def('Nápověda', [
    { id: 'help.help', label: 'Rychlá nápověda', key: 'F1', run: U.help },
    { id: 'help.keys', label: 'Klávesové zkratky', run: () => showKeys() },
    { id: 'help.cmd', label: 'Hledat příkaz…', key: 'Ctrl+K', run: () => palette() },
    '-',
    { id: 'help.about', label: 'O programu', run: () => { $('modalBody').innerHTML = '<h2>Spektra</h2><p>Zpracování IR, Raman a UV-Vis spekter přímo v prohlížeči. Žádná instalace, data neopouštějí počítač.</p><p>Formáty: OMNIC SPA, SPC, OPUS, JCAMP-DX, CSV/TXT, XLSX.</p>'; $('modal').hidden = false; } },
  ]);

  // ---------------- dialogy ----------------
  function showIrTable() {
    const rows = (SS.irTable || []).slice().sort((a, b) => b.hi - a.hi);
    $('modalBody').innerHTML = `<h2>IR korelační tabulka</h2><p class="hint">Orientační přiřazení pásů. Hledat: <input type="text" id="irQ" placeholder="např. C=O nebo 1700"></p>
      <div class="tbl-wrap tall"><table class="tbl" id="irT"></table></div>`;
    const draw = () => {
      const q = $('irQ').value.trim().toLowerCase(), n = parseFloat(q);
      $('irT').innerHTML = '<tr><th>Oblast (cm⁻¹)</th><th>Skupina</th><th>Poznámka</th></tr>' + rows.filter((r) => !q || (Number.isFinite(n) ? n >= r.lo && n <= r.hi : (r.group + ' ' + (r.note || '')).toLowerCase().includes(q)))
        .map((r) => `<tr><td>${r.lo}–${r.hi}</td><td>${esc(r.group)}</td><td>${esc(r.note || '')}</td></tr>`).join('');
    };
    $('modal').hidden = false; draw(); $('irQ').addEventListener('input', draw); $('irQ').focus();
  }
  function showKeys() {
    const list = [...REG.values()].filter((c) => c && c.key).sort((a, b) => a.path.localeCompare(b.path));
    $('modalBody').innerHTML = '<h2>Klávesové zkratky</h2><table class="tbl keys">' + list.map((c) => `<tr><td><kbd>${esc(c.key)}</kbd></td><td>${esc(c.label)}</td><td class="muted">${esc(c.path.replace(/\//g, ' › '))}</td></tr>`).join('')
      + '<tr><td><kbd>Kolečko</kbd> / <kbd>Shift</kbd>+kolečko</td><td>Zoom osy X / Y</td><td class="muted">Graf</td></tr><tr><td><kbd>Mezerník</kbd>+tažení</td><td>Posun grafu</td><td class="muted">Graf</td></tr><tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>Předchozí / další spektrum</td><td class="muted">Seznam</td></tr><tr><td>Pravé tlačítko</td><td>Nabídka v grafu a v seznamu spekter</td><td class="muted"></td></tr><tr><td><kbd>Alt</kbd>+tažení</td><td>Označit úsek X a nabídnout akce (vystřihnout, píky, integrace, fit, pás pro sérii…)</td><td class="muted">Graf</td></tr><tr><td>Podržet <kbd>V</kbd></td><td>Porovnat s původními daty (před/po)</td><td class="muted">Graf</td></tr></table>';
    $('modal').hidden = false;
  }

  // ---------------- hlavní menu ----------------
  let openTop = null;
  function buildMenubar() {
    const host = $('menus');
    host.innerHTML = '';
    for (const t of TOP) {
      const b = document.createElement('button');
      b.className = 'mb-top'; b.textContent = t;
      const show = () => {
        U.closeMenus(); openTop = b;
        $$('.mb-top').forEach((q) => q.classList.toggle('open', q === b));
        const r = b.getBoundingClientRect();
        U.showMenu(r.left, r.bottom + 1, U.menuItems(t));
      };
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (openTop === b) { U.closeMenus(); menubarClose(); } else show(); });
      b.addEventListener('mouseenter', () => { if (openTop && openTop !== b) show(); });
      host.appendChild(b);
    }
  }
  function menubarClose() { openTop = null; $$('.mb-top').forEach((q) => q.classList.remove('open')); }
  U.menubarClose = menubarClose;

  // ---------------- hledání příkazů ----------------
  const norm = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  function leafCommands() {
    const out = [];
    for (const c of REG.values()) {
      if (!c) continue;
      if (c.items) { for (const sub of c.items()) if (sub.run && !sub.disabled) out.push({ label: c.label + ' › ' + sub.label, path: c.path, run: sub.run, kw: c.kw }); continue; }
      out.push(c);
    }
    return out;
  }
  function palette() {
    U.closeMenus(); menubarClose();
    let box = $('cmdPal');
    if (box) box.remove();
    box = document.createElement('div'); box.id = 'cmdPal'; box.className = 'cmd-pal';
    box.innerHTML = '<div class="cmd-card"><input type="text" id="cmdQ" placeholder="Co chcete udělat? (např. baseline, odečíst, nm, píky, export)" autocomplete="off"><div id="cmdList" class="cmd-list"></div><div class="cmd-foot">↑↓ výběr · Enter spustit · Esc zavřít</div></div>';
    document.body.appendChild(box);
    const all = leafCommands();
    let sel = 0, shown = [];
    const draw = () => {
      const words = norm($('cmdQ').value).split(/\s+/).filter(Boolean);
      shown = all.filter((c) => { const h = norm(c.label + ' ' + c.path + ' ' + (c.kw || '')); return words.every((w) => h.includes(w)); })
        .sort((a, b) => (words.length ? norm(b.label).startsWith(words[0]) - norm(a.label).startsWith(words[0]) : 0)).slice(0, 60);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      $('cmdList').innerHTML = shown.length ? shown.map((c, i) => {
        const dis = typeof c.disabled === 'function' ? c.disabled() : c.disabled;
        return `<div class="cmd-it${i === sel ? ' sel' : ''}${dis ? ' dis' : ''}" data-i="${i}"><span>${esc(c.label)}</span><span class="cmd-path">${esc(c.path.replace(/\//g, ' › '))}${c.key ? ` <kbd>${esc(c.key)}</kbd>` : ''}</span></div>`;
      }).join('') : '<div class="cmd-empty">Nic nenalezeno.</div>';
      const e = $('cmdList').querySelector('.sel'); e && e.scrollIntoView({ block: 'nearest' });
    };
    const close = () => box.remove();
    const run = (i) => { const c = shown[i]; if (!c) return; const dis = typeof c.disabled === 'function' ? c.disabled() : c.disabled; if (dis) return toast('Teď nelze – nejdřív načtěte nebo vyberte spektrum.', 'err'); close(); try { c.run(); } catch (e) { toast(e.message, 'err'); } };
    $('cmdQ').addEventListener('input', () => { sel = 0; draw(); });
    $('cmdQ').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    $('cmdList').addEventListener('click', (e) => { const it = e.target.closest('.cmd-it'); if (it) run(+it.dataset.i); });
    box.addEventListener('pointerdown', (e) => { if (e.target === box) close(); });
    draw(); $('cmdQ').focus();
  }
  U.palette = palette;

  // ---------------- nové zkratky (ostatní řeší main.js) ----------------
  window.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    const run = (id) => { e.preventDefault(); e.stopImmediatePropagation(); const c = REG.get(id); if (!(typeof c.disabled === 'function' ? c.disabled() : c.disabled)) c.run(); };
    if (ctrl && (k === 'k' || (e.shiftKey && k === 'p'))) return run('help.cmd');
    if (typing || e.altKey) return;
    if (ctrl && e.shiftKey && k === 'c') return run('exp.clip');
    if (ctrl && !e.shiftKey && k === 'a') return run('edit.selAll');
    if (ctrl && !e.shiftKey && k === 'd') return run('edit.dup');
    if (ctrl && !e.shiftKey && k === 'f') return run('peaks.find');
    if (ctrl && e.key === 'Enter') return run('fit.run');
    if (ctrl) return;
    if (e.key === 'F2') return run('edit.rename');
    if (e.key === 'F11') return run('view.full');
    if (k === 'g' && !e.shiftKey) return run('view.grid');
    if (k === 'o' && !e.shiftKey) return run('edit.showOnly');
    if (k === 'x' && !e.shiftKey) return run('range.pick');
  }, true);

  // odečtení: B = spektrum k odečtení, A = od kterého
  U.startSubtract = (A, B) => { app.selectSpec(A.id); panel('proc', 'arith')(); setVal('arBOp', 'sub'); U.refreshArB(); setVal('arB', B.id); U.refreshPreview(); msg(`Odečítání: ${A.name} − k·${B.name}. Posuvníkem k nalaďte, až zmizí pásy „${B.name}“, pak Vytvořit výsledek.`); };

  buildMenubar();
  $('btnCmd').addEventListener('click', palette);
  Object.assign(U, { REG, PRESETS, applyPreset, showIrTable, showKeys, defCommands: def, panel });
})();
