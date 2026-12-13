/* Spektra – panel fitu. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, IO = SS.io, U = SS.ui;
  const { $, $$, esc, fmt, localComma, cell, DEFAULTS, NO_SAVE, loadSettings, app, S, isDip, unitText, msg, toast, num, nextColor, download, safeName, setXY, cloneSpec, snapshot, restore, undo, redo, updateUndoButtons, applyTo, addSpectra, newSpectrum, copyText, plot } = U;

  // ======================= FIT =======================
  function startFit(silent) {
    const s = app.activeSpectrum();
    if (!s) { if (!silent) toast('Nejdřív načtěte a vyberte spektrum.', 'err'); return false; }
    let a = s.x[0], b = s.x[s.x.length - 1];
    if (plot.view) { a = Math.max(a, plot.view.xmin); b = Math.min(b, plot.view.xmax); }
    if (!(b > a)) { a = s.x[0]; b = s.x[s.x.length - 1]; }
    S.fit = { specId: s.id, model: { peaks: [], bg: { type: $('fitBg').value, b: [] }, range: [a, b], shareW: $('fitSameW').checked }, result: null, preview: null };
    initFitBg();
    updateFitPreview(); renderFitPanel();
    msg('Fit zahájen – klikem do grafu přidejte píky, nebo „Navrhnout píky“.');
    return true;
  }
  function cancelFit() { S.fit = null; renderFitPanel(); plot.render(); if (S.tool === 'fit') app.setTool('zoom'); }
  const fitSpec = () => (S.fit ? app.getSpectrum(S.fit.specId) : null);
  function initFitBg() {
    const f = S.fit, s = fitSpec(); if (!f || !s) return;
    const [a, b] = f.model.range;
    const avg = (xv) => { const i = M.nearestIndex(s.x, xv); let t = 0, n = 0; for (let k = Math.max(0, i - 2); k <= Math.min(s.x.length - 1, i + 2); k++) { t += s.y[k]; n++; } return t / n; };
    const ya = avg(a), yb = avg(b);
    const type = f.model.bg.type;
    const dips = isDip(s);
    if (type === 'none') f.model.bg.b = [];
    else if (type === 'const') f.model.bg.b = [dips ? Math.max(ya, yb) : Math.min(ya, yb)];
    else { const sl = (yb - ya) / ((b - a) || 1); f.model.bg.b = type === 'quad' ? [(ya + yb) / 2, sl, 0] : [(ya + yb) / 2, sl]; }
  }
  const fitBgAt = (x) => {
    const f = S.fit; if (!f || f.model.bg.type === 'none') return 0;
    const xc = (f.model.range[0] + f.model.range[1]) / 2, c = f.model.bg.b;
    let v = 0; for (let j = c.length - 1; j >= 0; j--) v = v * (x - xc) + (c[j] || 0); return v;
  };
  function updateFitPreview() {
    const f = S.fit, s = fitSpec();
    if (!f || !s) return;
    const [i0, i1] = M.rangeIdx(s.x, f.model.range[0], f.model.range[1]);
    const xs = s.x.slice(i0, i1);
    if (xs.length < 2) { f.preview = null; return; }
    f.model.shareW = $('fitSameW').checked;
    const c = F.curves(f.model, xs);
    f.preview = { x: xs, total: c.total, comps: c.comps, bg: c.bg };
    plot.render();
  }
  const fitChanged = () => { if (!S.fit) return; S.fit.result = null; updateFitPreview(); renderFitPanel(); };
  app.setFitRange = (a, b) => {
    if (!S.fit && !startFit()) return;
    const r = S.fit.model.range = [Math.min(a, b), Math.max(a, b)];
    S.fit.model.peaks = S.fit.model.peaks.filter((p) => p.c >= r[0] && p.c <= r[1]);
    initFitBg();
    // nová oblast bez píků → rovnou navrhnout píky (lze vypnout v panelu)
    if (!S.fit.model.peaks.length && $('fitAutoGuess').checked) { guessPeaks(true); return; }
    fitChanged();
    msg(`Oblast fitu ${fmt(r[0], 5)}–${fmt(r[1], 5)}. Klikem přidejte píky nebo „Navrhnout píky“.`);
  };
  function guessPeaks(quiet) {
    if (!S.fit && !startFit()) return;
    const f = S.fit, s = fitSpec();
    initFitBg();
    const pk = F.guess(s.x, s.y, f.model.range, { dips: isDip(s), shape: $('fitShape').value, bgLine: fitBgAt, max: 20 });
    if (!pk.length) { fitChanged(); if (quiet) msg('V oblasti nebyly nalezeny žádné píky – přidejte je klikem do grafu.'); else toast('V rozsahu nebyly nalezeny žádné píky – přidejte je klikem.', 'err'); return; }
    f.model.peaks = pk; fitChanged();
    msg(`Oblast ${fmt(f.model.range[0], 5)}–${fmt(f.model.range[1], 5)}: navrženo ${pk.length} píků (včetně ramen). Upravte je (tažení, klik = další pík, pravé tl. = smazat) a spusťte ▶ Fitovat.`);
  }
  app.addFitPeak = (x) => {
    if (!S.fit && !startFit()) return;
    const f = S.fit, s = fitSpec();
    if (x < f.model.range[0] || x > f.model.range[1]) { msg('Pík je mimo rozsah fitu – nejdřív tažením nastavte rozsah.'); return; }
    f.model.peaks.push(F.peakFromClick(s.x, s.y, x, f.model.range, $('fitShape').value, isDip(s), fitBgAt));
    fitChanged();
  };
  app.moveFitPeak = (k, x, yd) => {
    const f = S.fit, s = fitSpec(); if (!f || !s || !f.model.peaks[k]) return;
    const tr = plot.transformOf(s);
    const y = (yd - tr.b) / tr.a;
    const pk = f.model.peaks[k];
    if (!pk.fix || !pk.fix.c) pk.c = x;
    if (!pk.fix || !pk.fix.h) pk.h = y - fitBgAt(pk.c);
    f.result = null; updateFitPreview();
  };
  app.commitFitPeak = () => renderFitPanel();
  app.deleteFitPeak = (k) => { if (!S.fit) return; S.fit.model.peaks.splice(k, 1); fitChanged(); };
  function runFit() {
    const f = S.fit, s = fitSpec();
    if (!f || !s) return toast('Nejdřív zahajte fit.', 'err');
    if (!f.model.peaks.length) return toast('Přidejte alespoň jeden pík (klik do grafu nebo „Navrhnout píky“).', 'err');
    f.model.shareW = $('fitSameW').checked;
    const t0 = performance.now();
    msg('Fit běží…');
    setTimeout(() => {
    try {
      const res = F.run(f.model, { x: s.x, y: s.y, sigma: s.sigma }, { useWeights: $('fitWeights').checked, timeLimit: 6000 });
      f.result = res;
      res.peaks.forEach((p, k) => Object.assign(f.model.peaks[k], p.vals));
      f.model.bg.b = res.bgCoef.slice();
      renderFitPanel(); plot.render();
      const st = res.stats;
      msg(`Fit hotov za ${Math.round(performance.now() - t0)} ms · R² = ${st.R2.toFixed(5)} · ${st.converged ? 'konvergoval' : 'NEKONVERGOVAL'} (${st.iter} iterací)`);
      if (res.stopped) toast('Fit přerušen po 6 s (příliš mnoho píků nebo bodů). Zužte rozsah, ubírejte píky nebo použijte ✨ automatický fit úseku.', 'err', 8000);
      else if (!st.converged) toast('Fit nekonvergoval – zkuste lepší počáteční hodnoty nebo méně píků.', 'err');
    } catch (e) { toast('Fit selhal: ' + e.message, 'err', 7000); }
    }, 20);
  }
  /** Automatický fit: počet píků i profil podle BIC. */
  function runAutoFit() {
    if (!S.fit && !startFit()) return;
    const f = S.fit, s = fitSpec();
    f.model.shareW = $('fitSameW').checked;
    if (/^%?[TR]$/.test(s.yUnit)) toast('Fit v transmitanci/reflektanci zkresluje tvar pásů – výsledek může obsahovat falešné boční píky. Pro fit převeďte spektrum na absorbanci (Zpracování → Převody jednotek, nebo Asistent).', 'err', 9000);
    const t0 = performance.now();
    msg('Automatický fit běží…');
    setTimeout(() => {
      try {
        const r = F.autoFit(f.model, { x: s.x, y: s.y, sigma: s.sigma }, { useWeights: $('fitWeights').checked, dips: isDip(s), shapes: ['gauss', 'lorentz', 'pv'] });
        f.model = r.model; f.result = r.result;
        renderFitPanel(); plot.render();
        const st = r.result.stats;
        msg(`Automatický fit (${Math.round(performance.now() - t0)} ms): ${r.model.peaks.length} ${r.model.peaks.length === 1 ? 'pík' : r.model.peaks.length < 5 ? 'píky' : 'píků'}, profil ${F.shapes[r.shape] ? F.shapes[r.shape].label : r.shape}, R² = ${st.R2.toFixed(5)}${r.log.length ? ' · ' + r.log.join('; ') : ''}`);
        if (!st.converged) toast('Fit nekonvergoval – zkontrolujte píky.', 'err');
      } catch (e) { toast(e.message, 'err', 7000); msg(''); }
    }, 20);
  }
  app.autoFitRegion = (a, b) => {
    const lo = Math.min(a, b), hi = Math.max(a, b), pad = (hi - lo) * 0.25;
    plot.setView(Object.assign({}, plot.view, { xmin: lo - pad, xmax: hi + pad })); plot.autoscaleY();
    app.setTool('fit'); if (!S.fit && !startFit()) return;
    S.fit.model.peaks = []; S.fit.model.range = [lo, hi]; initFitBg(); runAutoFit();
  };

  function renderFitPanel() {
    const f = S.fit, s = fitSpec();
    $('fitSpecInfo').innerHTML = f && s ? `Spektrum: <b>${esc(s.name)}</b>` : 'Fit není zahájen. Vyberte spektrum a klikněte na „Fitovat aktivní spektrum“ nebo zvolte nástroj <b>Fit</b>.';
    $('fitWeights').disabled = !(s && s.sigma);
    $('fitWeights').parentElement.title = s && s.sigma ? 'Body s menší chybou mají větší váhu' : 'Spektrum nemá sloupec s chybou (σ)';
    if (!f) { $('fitTable').innerHTML = '<tr><td class="empty">–</td></tr>'; $('fitResBox').hidden = true; return; }
    $('fitA').value = +f.model.range[0].toPrecision(7); $('fitB').value = +f.model.range[1].toPrecision(7);
    $('fitBg').value = f.model.bg.type;
    const t = $('fitTable');
    if (!f.model.peaks.length) t.innerHTML = '<tr><td class="empty">Žádné píky – klikněte do grafu (nástroj Fit) nebo „Navrhnout píky“.</td></tr>';
    else {
      let h = '<tr><th>#</th><th>Profil</th><th>Poloha</th><th>Výška</th><th>FWHM</th><th>η / FWHM L</th><th></th></tr>';
      f.model.peaks.forEach((p, k) => {
        const lock = (key) => `<button class="lock${p.fix && p.fix[key] ? ' on' : ''}" data-k="${k}" data-lock="${key}" title="Zamknout (pevná hodnota)">🔒</button>`;
        const inp = (key) => `<input type="number" step="any" data-k="${k}" data-key="${key}" value="${Number.isFinite(p[key]) ? +p[key].toPrecision(6) : ''}">${lock(key)}`;
        const extra = p.shape === 'pv' ? inp('eta') : p.shape === 'voigt' ? inp('wL') : '';
        const wcell = f.model.shareW && k > 0 ? '<i title="sdílená šířka">= #1</i>' : inp('w');
        h += `<tr><td style="color:${SS.palette[(k + 2) % SS.palette.length]};font-weight:700">${k + 1}</td><td><select data-k="${k}" data-shape>${Object.entries(F.shapes).map(([key, v]) => `<option value="${key}"${p.shape === key ? ' selected' : ''}>${v.label}</option>`).join('')}</select></td><td>${inp('c')}</td><td>${inp('h')}</td><td>${wcell}</td><td>${extra}</td><td><button class="x" data-delpk="${k}">✕</button></td></tr>`;
      });
      t.innerHTML = h;
      $$('input[data-key]', t).forEach((el) => el.addEventListener('change', () => { const v = parseFloat(el.value.replace(',', '.')); if (Number.isFinite(v)) { f.model.peaks[+el.dataset.k][el.dataset.key] = v; fitChanged(); } }));
      $$('button[data-lock]', t).forEach((el) => el.addEventListener('click', () => { const p = f.model.peaks[+el.dataset.k]; p.fix = p.fix || {}; p.fix[el.dataset.lock] = !p.fix[el.dataset.lock]; el.classList.toggle('on', p.fix[el.dataset.lock]); f.result = null; renderFitPanel(); }));
      $$('select[data-shape]', t).forEach((el) => el.addEventListener('change', () => { setShape(f.model.peaks[+el.dataset.k], el.value); fitChanged(); }));
      $$('button[data-delpk]', t).forEach((el) => el.addEventListener('click', () => app.deleteFitPeak(+el.dataset.delpk)));
    }
    renderFitResults();
  }
  function setShape(p, shape) {
    if (p.shape === shape) return;
    if (shape === 'pv' && !Number.isFinite(p.eta)) p.eta = 0.5;
    if (shape === 'voigt' && !Number.isFinite(p.wL)) { p.wL = p.w * 0.5; p.w = p.w * 0.7; }
    if (p.shape === 'voigt' && shape !== 'voigt') p.w = F.fwhm('voigt', p);
    p.shape = shape;
  }
  function renderFitResults() {
    const f = S.fit, box = $('fitResBox');
    if (!f || !f.result) { box.hidden = true; return; }
    box.hidden = false;
    const r = f.result, st = r.stats, ci = $('fitErr').value === 'ci';
    const e = (p, key) => { const v = ci ? (p.se[key] * st.t95) : p.se[key]; return Number.isFinite(v) && v > 0 ? ' ± ' + fmt(v, 2) : ''; };
    $('fitStats').innerHTML = [
      ['R²', st.R2.toFixed(6)], ['R² adj.', st.adjR2.toFixed(6)], ['χ² red.', fmt(st.redchi, 4)], ['RMSE', fmt(st.rmse, 4)],
      ['AIC', st.aic.toFixed(1)], ['BIC', st.bic.toFixed(1)], ['bodů / param.', `${st.n} / ${st.nfree}`], ['iterace', `${st.iter} ${st.converged ? '✓' : '<span class="bad">✗</span>'}`],
    ].map(([k, v]) => `<span class="k">${k}</span><span>${v}</span>`).join('') + (st.weighted ? '<span class="k">váhy</span><span>σ ze souboru</span>' : '');
    let h = '<tr><th>#</th><th>Profil</th><th>Poloha</th><th>Výška</th><th>FWHM</th><th>Plocha</th><th>%</th><th>η / wL</th></tr>';
    r.peaks.forEach((p, k) => {
      const areaE = ci ? p.areaSE * st.t95 : p.areaSE, fwE = ci ? p.fwhmSE * st.t95 : p.fwhmSE;
      const extra = p.shape === 'pv' ? fmt(p.vals.eta, 3) + e(p, 'eta') : p.shape === 'voigt' ? fmt(p.vals.wL, 4) + e(p, 'wL') : '';
      h += `<tr><td style="color:${SS.palette[(k + 2) % SS.palette.length]};font-weight:700">${k + 1}</td><td>${F.shapes[p.shape].label}</td><td>${fmt(p.vals.c, 7)}${e(p, 'c')}</td><td>${fmt(p.vals.h, 5)}${e(p, 'h')}</td><td>${fmt(p.fwhm, 5)}${Number.isFinite(fwE) && fwE > 0 ? ' ± ' + fmt(fwE, 2) : ''}</td><td>${fmt(p.area, 5)}${Number.isFinite(areaE) && areaE > 0 ? ' ± ' + fmt(areaE, 2) : ''}</td><td>${p.areaPct.toFixed(1)}</td><td>${extra}</td></tr>`;
    });
    $('fitResTable').innerHTML = h;
  }
  const fitTSV = (sep) => {
    const f = S.fit; if (!f || !f.result) return '';
    const r = f.result, st = r.stats, s = fitSpec();
    const L = [];
    L.push(['Spektrum', s ? s.name : ''].join(sep));
    L.push(['Rozsah', cell(f.model.range[0], 8), cell(f.model.range[1], 8)].join(sep));
    L.push(['Pozadí', f.model.bg.type, ...r.bgCoef.map((v) => cell(v))].join(sep));
    L.push(['R²', cell(st.R2, 8), 'R² adj.', cell(st.adjR2, 8), 'χ² red.', cell(st.redchi), 'RMSE', cell(st.rmse), 'AIC', cell(st.aic), 'BIC', cell(st.bic), 'N', st.n, 'param.', st.nfree].join(sep));
    L.push('');
    L.push(['#', 'Profil', 'Poloha', 'SE', 'Výška', 'SE', 'FWHM', 'SE', 'Plocha', 'SE', 'Plocha %', 'η', 'SE', 'FWHM (L)', 'SE', 't(95%)'].join(sep));
    r.peaks.forEach((p, k) => L.push([k + 1, F.shapes[p.shape].label, cell(p.vals.c, 9), cell(p.se.c), cell(p.vals.h), cell(p.se.h), cell(p.fwhm), cell(p.fwhmSE), cell(p.area), cell(p.areaSE), cell(p.areaPct, 4), cell(p.vals.eta), cell(p.se.eta), cell(p.vals.wL), cell(p.se.wL), cell(st.t95, 4)].join(sep)));
    return L.join('\r\n');
  };
  function bindFit() {
    $('fitStart').addEventListener('click', () => { if (startFit()) app.setTool('fit'); });
    $('fitCancel').addEventListener('click', cancelFit);
    $('fitZoom').addEventListener('click', () => { if (plot.view) app.setFitRange(plot.view.xmin, plot.view.xmax); });
    ['fitA', 'fitB'].forEach((id) => $(id).addEventListener('change', () => { const a = num('fitA'), b = num('fitB'); if (Number.isFinite(a) && Number.isFinite(b) && a !== b) app.setFitRange(a, b); }));
    $('fitBg').addEventListener('change', () => { if (!S.fit) return; S.fit.model.bg.type = $('fitBg').value; initFitBg(); fitChanged(); });
    $('fitGuess').addEventListener('click', () => guessPeaks(false));
    $('fitClearPk').addEventListener('click', () => { if (S.fit) { S.fit.model.peaks = []; fitChanged(); } });
    $('fitAllShape').addEventListener('click', () => { if (S.fit) { S.fit.model.peaks.forEach((p) => setShape(p, $('fitShape').value)); fitChanged(); } });
    $('fitSameW').addEventListener('change', fitChanged);
    $('fitRun').addEventListener('click', runFit);
    $('fitAuto').addEventListener('click', runAutoFit);
    $('fitErr').addEventListener('change', renderFitResults);
    $('fitCopy').addEventListener('click', () => copyText(fitTSV('\t'), 'Výsledky fitu zkopírovány – vložte do Excelu.'));
    $('fitCsv').addEventListener('click', () => { const t = fitTSV(localComma ? ';' : ','); if (t) download('﻿' + t, `fit_${safeName(fitSpec() && fitSpec().name)}.csv`); });
    $('fitSave').addEventListener('click', () => {
      const f = S.fit, s = fitSpec(); if (!f || !f.result || !s) return;
      const r = f.result, out = [];
      const hasBg = f.model.bg.type !== 'none';
      out.push(newSpectrum(s, { name: `${s.name} – fit (součet)`, x: r.x.slice(), y: r.fitY.slice(), color: '#000000' }));
      r.comps.forEach((c, k) => out.push(newSpectrum(s, { name: `${s.name} – fit pík ${k + 1} (${fmt(r.peaks[k].vals.c, 6)})`, x: r.x.slice(), y: c.map((v, i) => v + (hasBg ? r.bg[i] : 0)), color: SS.palette[(k + 2) % SS.palette.length] })));
      if (hasBg) out.push(newSpectrum(s, { name: `${s.name} – fit pozadí`, x: r.x.slice(), y: r.bg.slice(), color: '#888888' }));
      out.push(newSpectrum(s, { name: `${s.name} – rezidua`, x: r.x.slice(), y: r.resid.slice(), color: '#555555', visible: false }));
      app.pushUndo('Uložení fitu');
      addSpectra(out, { autoscale: false, selectNew: false });
      S.activeId = s.id; U.refreshAll();
      toast(`Uloženo ${out.length} křivek jako nová spektra.`, 'ok');
    });
  }

  Object.assign(U, { runAutoFit, guessPeaks, startFit, cancelFit, fitSpec, initFitBg, fitBgAt, updateFitPreview, fitChanged, runFit, renderFitPanel, setShape, renderFitResults, fitTSV, bindFit });
})();
