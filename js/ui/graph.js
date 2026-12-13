/* Spektra – anotace, měření, kurzor a nastavení vzhledu grafu. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, IO = SS.io, U = SS.ui;
  const { $, $$, esc, fmt, localComma, cell, DEFAULTS, NO_SAVE, loadSettings, app, S, isDip, unitText, msg, toast, num, nextColor, download, safeName, setXY, cloneSpec, snapshot, restore, undo, redo, updateUndoButtons, applyTo, addSpectra, newSpectrum, copyText, plot } = U;

  // ======================= ANOTACE / MĚŘENÍ / KURZOR =======================
  app.addAnnotation = (x, y) => {
    const t = prompt('Text popisku:');
    if (!t) return;
    app.pushUndo('Textový popisek');
    S.annotations.push({ id: SS.uid(), x, y, text: t, size: S.settings.fontSize });
    plot.render();
  };
  app.editAnnotation = (an) => {
    const t = prompt('Upravit text (prázdné = smazat):', an.text);
    if (t === null) return;
    app.pushUndo('Úprava popisku');
    if (!t.trim()) S.annotations = S.annotations.filter((a) => a !== an); else an.text = t;
    plot.render();
  };
  app.deleteAnnotation = (an) => { app.pushUndo('Smazání popisku'); S.annotations = S.annotations.filter((a) => a !== an); plot.render(); };
  app.commitAnnotations = () => { app.dirty = true; };
  app.onMeasure = (m) => { if (m) msg(`Měření: Δx = ${fmt(m.x2 - m.x1, 6)}, Δy = ${fmt(m.y2 - m.y1, 5)}  (z [${fmt(m.x1, 6)}; ${fmt(m.y1, 5)}] do [${fmt(m.x2, 6)}; ${fmt(m.y2, 5)}])`); };
  app.onHover = (h) => {
    if (!h) { $('stCursor').textContent = 'x: –  y: –'; return; }
    let t = `x: ${fmt(h.x, 6)}   y: ${fmt(h.y, 5)}`;
    const s = app.activeSpectrum();
    if (h.snap && s) t += `   │ ${s.name.length > 22 ? s.name.slice(0, 21) + '…' : s.name}: [${fmt(h.snap.x, 6)}; ${fmt(h.snap.y, 5)}]`;
    $('stCursor').textContent = t;
  };

  // ======================= GRAF – NASTAVENÍ =======================
  const gBind = [
    ['gTitle', 'title', 'text'], ['gXLabel', 'xLabel', 'text'], ['gYLabel', 'yLabel', 'text'], ['gLang', 'lang', 'sel'], ['gDecComma', 'decimalComma', 'bool'],
    ['gFont', 'fontFamily', 'sel'], ['gFs', 'fontSize', 'num'], ['gLegFs', 'legendFontSize', 'num'], ['gLw', 'lineWidth', 'num'], ['gAw', 'axisWidth', 'num'],
    ['gRev', 'reverseX', 'sel'], ['gFrame', 'frame', 'bool'], ['gGrid', 'grid', 'bool'], ['gMinor', 'minorTicks', 'bool'], ['gInside', 'ticksInside', 'bool'],
    ['gMirror', 'mirrorTicks', 'bool'], ['gYTicks', 'showYTickLabels', 'bool'], ['gCross', 'crosshair', 'bool'], ['gSigma', 'showSigma', 'bool'], ['gHi', 'highlightActive', 'bool'], ['gAutoY', 'autoY', 'bool'],
    ['gMode', 'viewMode', 'sel'], ['gGap', 'stackGap', 'num'], ['gStackRev', 'stackReverse', 'bool'], ['gNorm', 'normDisplay', 'bool'], ['gLegend', 'legend', 'sel'], ['gLegBox', 'legendBox', 'bool'],
    ['eW', 'exportW', 'num'], ['eH', 'exportH', 'num'], ['eDpi', 'exportDpi', 'num'],
    ['pkShow', 'showPeakLabels', 'bool'], ['pkVert', 'peakVertical', 'bool'], ['pkDec', 'peakDecimals', 'num'], ['pkColor', 'peakLabelColor', 'sel'], ['pkFs', 'peakFontSize', 'num'],
    ['igLabels', 'showIntegralLabels', 'bool'], ['fitComps', 'fitShowComps', 'bool'], ['fitFill', 'fitFillComps', 'bool'], ['fitRes', 'showResidual', 'bool'],
  ];
  const rescaleKeys = new Set(['viewMode', 'stackGap', 'stackReverse', 'normDisplay']);
  function fillGraphPanel() {
    for (const [id, key, type] of gBind) {
      const el = $(id), v = S.settings[key];
      if (type === 'bool') el.checked = !!v; else el.value = v;
    }
    if (plot.view) { $('gX0').value = +plot.view.xmin.toPrecision(6); $('gX1').value = +plot.view.xmax.toPrecision(6); $('gY0').value = +plot.view.ymin.toPrecision(5); $('gY1').value = +plot.view.ymax.toPrecision(5); }
  }
  function bindGraph() {
    for (const [id, key, type] of gBind) {
      const el = $(id);
      el.addEventListener(type === 'text' || type === 'num' ? 'input' : 'change', () => {
        let v = type === 'bool' ? el.checked : type === 'num' ? parseFloat(el.value) : el.value;
        if (type === 'num' && !Number.isFinite(v)) return;
        S.settings[key] = v;
        if (rescaleKeys.has(key)) plot.autoscale(false); else plot.render();
        if (key === 'peakDecimals' || key === 'showPeakLabels') U.renderPeakTable();
      });
    }
    $('gRangeApply').addEventListener('click', () => {
      const v = { xmin: num('gX0'), xmax: num('gX1'), ymin: num('gY0'), ymax: num('gY1') };
      if (![v.xmin, v.xmax, v.ymin, v.ymax].every(Number.isFinite) || v.xmin === v.xmax || v.ymin === v.ymax) return toast('Vyplňte všechny čtyři meze.', 'err');
      if (v.xmin > v.xmax) [v.xmin, v.xmax] = [v.xmax, v.xmin];
      if (v.ymin > v.ymax) [v.ymin, v.ymax] = [v.ymax, v.ymin];
      plot.setView(v);
    });
    $('gRangeGet').addEventListener('click', fillGraphPanel);
    $('gSaveDef').addEventListener('click', () => {
      const o = {}; for (const k of Object.keys(DEFAULTS)) if (!NO_SAVE.includes(k)) o[k] = S.settings[k];
      localStorage.setItem('spektra.settings', JSON.stringify(o)); toast('Vzhled uložen jako výchozí.', 'ok');
    });
    $('gResetDef').addEventListener('click', () => {
      localStorage.removeItem('spektra.settings');
      const keep = { title: S.settings.title, xLabel: S.settings.xLabel, yLabel: S.settings.yLabel };
      S.settings = Object.assign({}, DEFAULTS, keep); app.state.settings = S.settings;
      fillGraphPanel(); plot.autoscale(false); U.renderPeakTable();
    });
  }

  Object.assign(U, { gBind, rescaleKeys, fillGraphPanel, bindGraph });
})();
