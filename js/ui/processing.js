/* Spektra – náhledy a úpravy (baseline, vyhlazení, normalizace, derivace, aritmetika, převody, rozsah). */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, IO = SS.io, U = SS.ui;
  const { $, $$, esc, fmt, localComma, cell, DEFAULTS, NO_SAVE, loadSettings, app, S, isDip, unitText, msg, toast, num, nextColor, download, safeName, setXY, cloneSpec, snapshot, restore, undo, redo, updateUndoButtons, applyTo, addSpectra, newSpectrum, copyText, plot } = U;

  // ======================= NÁHLEDY =======================
  const blOpts = () => ({
    method: $('blMethod').value, lambda: Math.pow(10, +$('blLam').value), p: num('blP', 0.01), deg: Math.round(num('blDeg', 3)),
    radius: num('blRad', 60), interp: $('blInterp').value, above: $('blAbove').checked,
    coarse: num('blCoarse', 15), coarseUnit: $('blCoarseU').value || 'pct', offset: num('blOff', 0),
  });
  const anchorsOf = (s) => (app.anchors[s.id] = app.anchors[s.id] || []);
  const smoothY = (s) => {
    const m = $('smMethod').value, w = Math.max(3, Math.round(num('smWin', 11)));
    if (m === 'sg') return P.smoothSG(s.y, w, Math.round(num('smOrd', 2)));
    if (m === 'ma') return P.smoothMA(s.y, w);
    if (m === 'gauss') return P.smoothGauss(s.y, w / 4);
    return P.smoothMedian(s.y, w);
  };
  let _pvTimer = null;
  function refreshPreview() {
    clearTimeout(_pvTimer);
    _pvTimer = setTimeout(computePreview, 15);
  }
  function computePreview() {
    const s = app.activeSpectrum();
    app.preview = null;
    if (!s) { plot.render(); return; }
    const sec = app.tab === 'proc' ? app.openSec : null;
    try {
      if (sec === 'baseline' || S.tool === 'baseline') {
        const o = blOpts();
        const pv = { specId: s.id, lines: [] };
        if (o.method === 'anchors') { o.anchors = anchorsOf(s); pv.anchors = o.anchors; }
        const b = P.computeBaseline(s.x, s.y, o);
        if (b) pv.lines.push({ specId: s.id, x: s.x, y: b, color: '#d62728', dash: 'dash', width: 1.6 });
        app.preview = pv;
      } else if (sec === 'smooth') {
        app.preview = { specId: s.id, lines: [{ specId: s.id, x: s.x, y: smoothY(s), color: '#d62728', width: 1.2 }] };
      } else if (sec === 'range') {
        const a = num('rgA'), b = num('rgB');
        if (Number.isFinite(a) && Number.isFinite(b) && a !== b) {
          app.preview = { specId: s.id, lines: [], band: [Math.min(a, b), Math.max(a, b)] };
          const ra = num('rgRefA'), rb = num('rgRefB');
          if (Number.isFinite(ra) && Number.isFinite(rb) && ra !== rb) app.preview.band2 = [Math.min(ra, rb), Math.max(ra, rb)];
          try { const o = P.fillNoise(s.x, s.y, a, b, { refA: ra, refB: rb, seed: 1 }); app.preview.lines.push({ specId: s.id, x: o.x, y: o.y, color: '#d62728', width: 1 }); } catch (e) { /* náhled jen když jde spočítat */ }
        }
      } else if (sec === 'arith') {
        const B = app.getSpectrum($('arB').value);
        if (B) {
          const r = P.binary(s, B, $('arBOp').value, num('arK', 1));
          app.preview = { specId: s.id, lines: [{ specId: s.id, x: r.x, y: r.y, color: '#d62728', width: 1.2, raw: $('arBOp').value === 'div' || $('arBOp').value === 'mul' }] };
        }
      }
    } catch (e) { msg('Náhled: ' + e.message); }
    plot.render();
  }
  app.refreshPreview = refreshPreview;

  // ======================= BASELINE =======================
  /** Ukáže, jak široké je okno adaptivní baseline v bodech i v jednotkách x. */
  function adaptiveInfo() {
    const el = $('blCoarseInfo'), s = app.activeSpectrum(); if (!el) return;
    if (!s || s.x.length < 3) { el.textContent = ''; return; }
    const w = P.adaptiveWindow(s.x, num('blCoarse', 15), $('blCoarseU').value);
    const st = Math.abs(s.x[s.x.length - 1] - s.x[0]) / (s.x.length - 1);
    const u = (SS.units.x[s.xUnit] || {}).short || '';
    el.textContent = `okno ${w} b. ≈ ${fmt(w * st, 3)} ${u} (${fmt(100 * w / s.x.length, 2)} % spektra)`;
  }
  function updateBlOpts() {
    const m = $('blMethod').value;
    $$('.bl-opt').forEach((e) => { e.style.display = e.dataset.m.split(' ').includes(m) ? '' : 'none'; });
    $('blLamVal').textContent = '10^' + (+$('blLam').value).toFixed(1).replace('.0', '');
    adaptiveInfo();
    if (m !== 'anchors' && S.tool === 'baseline') app.setTool('zoom');
    refreshPreview();
  }
  app.addAnchor = (x, yd) => {
    const s = app.activeSpectrum(); if (!s) return;
    if ($('blMethod').value !== 'anchors') { $('blMethod').value = 'anchors'; updateBlOpts(); }
    const tr = plot.transformOf(s);
    const y = $('blSnap').checked ? P.snapY(s.x, s.y, x, 2) : (yd - tr.b) / tr.a;
    const a = anchorsOf(s); a.push({ x, y }); a.sort((p, q) => p.x - q.x);
    refreshPreview();
  };
  app.moveAnchor = (i, x, yd, tr) => {
    const s = app.getSpectrum(app.preview.specId); if (!s) return;
    const a = anchorsOf(s); if (!a[i]) return;
    a[i].x = x; a[i].y = $('blSnap').checked ? P.snapY(s.x, s.y, x, 2) : (yd - tr.b) / tr.a;
    computePreview();
  };
  app.commitAnchors = () => { const s = app.activeSpectrum(); if (s) anchorsOf(s).sort((p, q) => p.x - q.x); refreshPreview(); };
  app.deleteAnchor = (i) => { const s = app.activeSpectrum(); if (!s) return; anchorsOf(s).splice(i, 1); refreshPreview(); };
  function applyBaseline(specs) {
    const o = blOpts(), mode = $('blMode').value, keep = $('blKeep').checked;
    const act = app.activeSpectrum();
    if (o.method === 'anchors' && (!act || anchorsOf(act).length < 1)) { toast('Nejdřív klikáním do grafu přidejte body baseline (nebo „Navrhnout body“).', 'err'); return; }
    const created = [];
    const step = { op: 'baseline', p: { method: o.method, lambda: o.lambda, p: o.p, deg: o.deg, radius: o.radius, interp: o.interp, above: o.above, mode } };
    if (o.method === 'adaptive') Object.assign(step.p, { coarse: o.coarse, coarseUnit: o.coarseUnit, offset: o.offset });
    if (o.method === 'anchors') { step.p.anchorsX = anchorsOf(act).map((a) => a.x); step.p.snap = $('blSnap').checked; }
    const n = applyTo(specs, SS.macro.label(step), (s) => {
      let b;
      if (o.method === 'anchors' && s === act) {
        // aktivní spektrum: body přesně tak, jak je uživatel umístil (i mimo křivku)
        b = P.computeBaseline(s.x, s.y, Object.assign({}, o, { anchors: anchorsOf(act) }));
        if (!b) throw new Error('Baseline se nepodařilo spočítat.');
        const yb = s.y; s.y = P.applyBaseline(s.y, b, mode, s.yUnit); if (s.sigma && mode === 'divide') s.sigma = null;
        s.peaks.forEach((p) => { p.y = M.interpAt(s.x, s.y, p.x); });
        (s.steps = s.steps || []).push(JSON.parse(JSON.stringify(step)));
        if (keep) created.push(newSpectrum(s, { name: s.name + ' – baseline', x: s.x.slice(), y: b, color: '#999999' }));
        return yb;
      }
      const y0 = s.y;
      b = SS.macro.run(s, step);
      if (keep) created.push(newSpectrum(s, { name: s.name + ' – baseline', x: s.x.slice(), y: b, color: '#999999' }));
      return y0;
    });
    if (n && o.method === 'anchors') specs.forEach((s) => { app.anchors[s.id] = []; });
    if (created.length) { created.forEach((c) => { c.color = nextColor(); S.spectra.push(c); }); U.refreshAll(); }
    if (n) plot.autoscaleY();
  }

  // ======================= OSTATNÍ ÚPRAVY =======================
  function bindProcessing() {
    $('blMethod').addEventListener('change', updateBlOpts);
    $('blCoarseR').addEventListener('input', () => { $('blCoarse').value = $('blCoarseR').value; adaptiveInfo(); refreshPreview(); });
    $('blCoarseU').addEventListener('change', () => { const r = $('blCoarseR'), m = { pct: [1, 50, 0.5], pts: [3, 400, 1], x: [1, 1000, 1] }[$('blCoarseU').value]; r.min = m[0]; r.max = m[1]; r.step = m[2]; });
    ['blCoarse', 'blCoarseU'].forEach((id) => $(id).addEventListener('input', () => { const v = num('blCoarse', 15); if (v <= +$('blCoarseR').max) $('blCoarseR').value = v; adaptiveInfo(); }));
    ['blInterp', 'blSnap', 'blP', 'blDeg', 'blRad', 'blAbove', 'blCoarse', 'blCoarseU', 'blOff'].forEach((id) => $(id).addEventListener('input', refreshPreview));
    $('blLam').addEventListener('input', () => { $('blLamVal').textContent = '10^' + (+$('blLam').value).toFixed(1).replace('.0', ''); refreshPreview(); });
    $('blSuggest').addEventListener('click', () => {
      const s = app.activeSpectrum(); if (!s) return;
      const v = plot.view;
      let x = s.x, y = s.y;
      app.anchors[s.id] = P.suggestAnchors(x, y, $('blAbove').checked, 25);
      if ($('blMethod').value !== 'anchors') { $('blMethod').value = 'anchors'; updateBlOpts(); }
      app.setTool('baseline');
      msg(`Navrženo ${app.anchors[s.id].length} bodů – upravte je tažením, pravým tlačítkem smažete.`);
      refreshPreview();
      void v;
    });
    $('blClear').addEventListener('click', () => { const s = app.activeSpectrum(); if (s) { app.anchors[s.id] = []; refreshPreview(); } });
    $('blApply').addEventListener('click', () => { const a = app.activeSpectrum(); if (a) applyBaseline([a]); });
    $('blApplySel').addEventListener('click', () => applyBaseline(app.selectedSpectra()));

    // vyhlazení
    ['smMethod', 'smWin', 'smOrd'].forEach((id) => $(id).addEventListener('input', () => { $$('.sm-opt').forEach((e) => { e.style.display = $('smMethod').value === 'sg' ? '' : 'none'; }); refreshPreview(); }));
    const doSmooth = (specs) => U.doStep(specs, { op: 'smooth', p: { method: $('smMethod').value, w: Math.max(3, Math.round(num('smWin', 11))), ord: Math.round(num('smOrd', 2)) } });
    $('smApply').addEventListener('click', () => doSmooth([app.activeSpectrum()].filter(Boolean)));
    $('smApplySel').addEventListener('click', () => doSmooth(app.selectedSpectra()));

    // normalizace
    const nmUpd = () => $$('.nm-opt').forEach((e) => { e.style.display = e.dataset.m === $('nmMode').value ? '' : 'none'; });
    $('nmMode').addEventListener('change', nmUpd); nmUpd();
    $('nmZoom').addEventListener('click', () => { if (plot.view) { $('nmA').value = +plot.view.xmin.toPrecision(6); $('nmB').value = +plot.view.xmax.toPrecision(6); } });
    const doNorm = (specs) => U.doStep(specs, { op: 'norm', p: { mode: $('nmMode').value, a: num('nmA'), b: num('nmB'), x0: num('nmX') } }, { autoscale: true });
    $('nmApply').addEventListener('click', () => doNorm([app.activeSpectrum()].filter(Boolean)));
    $('nmApplySel').addEventListener('click', () => doNorm(app.selectedSpectra()));

    // derivace
    $('dvApply').addEventListener('click', () => {
      const s = app.activeSpectrum(); if (!s) return;
      const ord = +$('dvOrd').value;
      try {
        const y = P.derivative(s.x, s.y, ord, Math.round(num('dvWin', 11)), Math.round(num('dvPoly', 3)));
        app.pushUndo('Derivace');
        addSpectra([newSpectrum(s, { name: `${s.name} – ${ord}. derivace`, x: s.x.slice(), y, yUnit: 'deriv', history: s.history.concat([`${ord}. derivace`]) })], { autoscale: true });
      } catch (e) { toast(e.message, 'err'); }
    });

    // aritmetika
    const doConst = (specs) => {
      const op = $('arOp').value, c = num('arC');
      if (!Number.isFinite(c)) return toast('Zadejte číslo.', 'err');
      if (op === 'div' && c === 0) return toast('Dělení nulou.', 'err');
      U.doStep(specs, { op: 'const', p: { op, c } }, { autoscale: true });
    };
    $('arApply').addEventListener('click', () => doConst([app.activeSpectrum()].filter(Boolean)));
    $('arApplySel').addEventListener('click', () => doConst(app.selectedSpectra()));
    $('arB').addEventListener('change', refreshPreview);
    $('arBOp').addEventListener('change', () => { U.refreshArB(); refreshPreview(); });
    $('arK').addEventListener('input', () => { $('arKs').value = num('arK', 1); refreshPreview(); });
    $('arKs').addEventListener('input', () => { $('arK').value = (+$('arKs').value).toFixed(3); refreshPreview(); });
    $('arBApply').addEventListener('click', () => {
      const A = app.activeSpectrum(), B = app.getSpectrum($('arB').value);
      if (!A || !B) return toast('Vyberte spektrum B.', 'err');
      try {
        const op = $('arBOp').value, k = num('arK', 1);
        const r = P.binary(A, B, op, k);
        const sym = { sub: `− ${k}·`, add: `+ ${k}·`, div: '÷', mul: '×' }[op];
        app.pushUndo('Aritmetika spekter');
        addSpectra([newSpectrum(A, { name: `${A.name} ${sym} ${B.name}`, x: r.x, y: r.y, yUnit: op === 'div' || op === 'mul' ? 'au' : A.yUnit, history: A.history.concat([`${sym} ${B.name}`]) })], { autoscale: true });
      } catch (e) { toast(e.message, 'err'); }
    });
    const doAvg = (sum) => {
      const specs = app.selectedSpectra();
      if (specs.length < 2) return toast('Vyberte alespoň 2 spektra (Ctrl+klik v seznamu).', 'err');
      try {
        const r = P.average(specs, sum);
        app.pushUndo(sum ? 'Součet' : 'Průměr');
        addSpectra([newSpectrum(specs[0], { name: `${sum ? 'Součet' : 'Průměr'} (${specs.length})`, x: r.x, y: r.y, sigma: sum ? null : r.sd, history: [`${sum ? 'součet' : 'průměr'} ${specs.map((s) => s.name).join(', ')}`] })], { autoscale: false });
        plot.render();
      } catch (e) { toast(e.message, 'err'); }
    };
    $('arAvg').addEventListener('click', () => doAvg(false));
    $('arSum').addEventListener('click', () => doAvg(true));

    // převody
    const doConvY = (specs) => {
      const to = $('cvY').value; if (!to) return toast('Pro tuto jednotku není převod k dispozici.', 'err');
      U.doStep(specs, { op: 'toY', p: { to } }, { autoscale: true });
    };
    $('cvYApply').addEventListener('click', () => doConvY([app.activeSpectrum()].filter(Boolean)));
    $('cvYApplySel').addEventListener('click', () => doConvY(app.selectedSpectra()));
    $('cvXApply').addEventListener('click', () => {
      const to = $('cvX').value;
      U.doStep(app.selectedSpectra(), { op: 'toX', p: { to } }, { autoscale: true });
      S.integrals = []; if (S.fit) U.cancelFit();
    });
    $('cvRaman').addEventListener('click', () => {
      const L = num('cvLaser'); if (!(L > 0)) return toast('Zadejte vlnovou délku laseru.', 'err');
      U.doStep(app.selectedSpectra(), { op: 'raman', p: { laser: L } }, { autoscale: true });
    });
    $('cvSet').addEventListener('click', () => U.doStep(app.selectedSpectra(), { op: 'setUnits', p: { x: $('cvSetX').value, y: $('cvSetY').value } }, { autoscale: true }));

    // rozsah
    app.setRangeSel = (a, b) => {
      if (app.xselTarget === 'noiseRef') {
        app.xselTarget = null; app.setTool('zoom');
        $('rgRefA').value = +Math.min(a, b).toPrecision(6); $('rgRefB').value = +Math.max(a, b).toPrecision(6);
        U.showTab('proc'); U.openSection('range'); refreshPreview();
        msg(`Vzor šumu ${fmt(Math.min(a, b), 5)}–${fmt(Math.max(a, b), 5)}. Teď nastavte oblast od–do a „≈ Vyplnit šumem“.`); return;
      }
      $('rgA').value = +Math.min(a, b).toPrecision(6); $('rgB').value = +Math.max(a, b).toPrecision(6);
      U.showTab('proc'); U.openSection('range'); refreshPreview();
      msg(`Vybráno ${fmt(Math.min(a, b), 5)}–${fmt(Math.max(a, b), 5)} – teď zvolte „Vystřihnout“, „Přemostit“ nebo „Oříznout“.`);
    };
    $('rgPick').addEventListener('click', () => app.setTool('xsel'));
    $('rgPresetATR').addEventListener('click', () => app.setRangeSel(1900, 2400));
    $('rgPresetCO2').addEventListener('click', () => app.setRangeSel(2280, 2400));
    ['rgA', 'rgB'].forEach((id) => $(id).addEventListener('input', refreshPreview));
    $('rgZoom').addEventListener('click', () => { if (plot.view) { $('rgA').value = +plot.view.xmin.toPrecision(6); $('rgB').value = +plot.view.xmax.toPrecision(6); } });
    const rgSpecs = () => ($('rgAll').checked ? app.selectedSpectra() : [app.activeSpectrum()].filter(Boolean));
    const rgAB = () => { const a = num('rgA'), b = num('rgB'); if (!Number.isFinite(a) || !Number.isFinite(b)) { toast('Zadejte rozsah od–do (nebo „vzít z aktuálního zoomu“).', 'err'); return null; } return [Math.min(a, b), Math.max(a, b)]; };
    const noiseStep = (a, b) => { const ra = num('rgRefA'), rb = num('rgRefB'); const p = { a, b, seed: Math.floor(Math.random() * 1e9) }; if (Number.isFinite(ra) && Number.isFinite(rb) && ra !== rb) { p.refA = Math.min(ra, rb); p.refB = Math.max(ra, rb); } return { op: 'fillNoise', p }; };
    app.noiseStep = noiseStep;
    $('rgNoise').addEventListener('click', () => { const r = rgAB(); if (r) U.doStep(rgSpecs(), noiseStep(r[0], r[1])); });
    $('rgRefPick').addEventListener('click', () => { app.xselTarget = 'noiseRef'; app.setTool('xsel'); msg('Táhněte v grafu přes místo, kde nic není – jen baseline a šum.'); });
    $('rgRefClear').addEventListener('click', () => { $('rgRefA').value = ''; $('rgRefB').value = ''; refreshPreview(); msg('Vzor šumu: automaticky (bílý šum o velikosti odhadnuté ze spektra).'); });
    ['rgRefA', 'rgRefB'].forEach((id) => $(id).addEventListener('input', refreshPreview));
    $('rgCrop').addEventListener('click', () => { const r = rgAB(); if (r) U.doStep(rgSpecs(), { op: 'crop', p: { a: r[0], b: r[1] } }, { autoscale: true }); });
    $('rgCut').addEventListener('click', () => { const r = rgAB(); if (r) U.doStep(rgSpecs(), { op: 'bridge', p: { a: r[0], b: r[1] } }); });
    $('rgDel').addEventListener('click', () => { const r = rgAB(); if (r) U.doStep(rgSpecs(), { op: 'cut', p: { a: r[0], b: r[1] } }); if (S.tool === 'xsel') app.setTool('zoom'); });
    $('shXApply').addEventListener('click', () => { const d = num('shX', 0); if (d) U.doStep(rgSpecs(), { op: 'shiftX', p: { d } }); });
    $('shYApply').addEventListener('click', () => { const d = num('shY', 0); if (d) U.doStep(rgSpecs(), { op: 'shiftY', p: { d } }, { autoscale: true }); });
    $('rsApply').addEventListener('click', () => { const st = num('rsStep'); U.doStep(rgSpecs(), { op: 'resample', p: { step: st } }); });
    $('btnReset').addEventListener('click', () => {
      const s = app.activeSpectrum(); if (!s || !s.original) return;
      applyTo([s], 'Obnovení původních dat', (q) => { q.x = q.original.x.slice(); q.y = q.original.y.slice(); q.xUnit = q.original.xUnit; q.yUnit = q.original.yUnit; q.history = []; q.steps = []; q.histBase = 0; q.peaks = []; }, { noHistory: true, autoscale: true });
    });

    // exkluzivní akordeon
    $$('.tab-body[data-tab="proc"] details.acc').forEach((d) => {
      d.addEventListener('toggle', () => {
        if (d.open) {
          app.openSec = d.dataset.sec;
          $$('.tab-body[data-tab="proc"] details.acc').forEach((o) => { if (o !== d) o.open = false; });
        } else if (app.openSec === d.dataset.sec) app.openSec = null;
        if (app.openSec !== 'baseline' && S.tool === 'baseline') app.setTool('zoom');
        refreshPreview();
      });
    });
  }

  Object.assign(U, { blOpts, anchorsOf, smoothY, refreshPreview, computePreview, updateBlOpts, applyBaseline, bindProcessing });
})();
