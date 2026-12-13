/* Spektra – panel Série: kalibrace (Lambert–Beer), kinetika a trend z vybraných spekter. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, U = SS.ui, SR = SS.series;
  const { $, $$, esc, fmt, cell, app, S, plot, toast, msg, download, copyText, localComma } = U;

  const mode = () => $('srMode').value;
  const specs = () => S.spectra.filter((s) => S.selected.has(s.id));
  const mdef = () => ({ kind: $('srKind').value, a: parseFloat($('srA').value), b: parseFloat($('srB').value) });
  const tUnitDiv = { s: 1000, min: 60000, h: 3600000 };
  let last = null; // poslední výsledek pro export

  function compute() {
    const m = mdef(), list = specs(), md = mode();
    const rows = list.map((s, i) => {
      const r = Number.isFinite(m.a) && (m.kind === 'at' || Number.isFinite(m.b)) ? SR.measure(s, m) : { v: NaN };
      const xv = md === 'trend' ? i + 1 : s.seriesX;
      return { s, i, x: xv, y: r.v, px: r.x, use: s.seriesUse !== false };
    });
    const fitRows = rows.filter((r) => r.use && Number.isFinite(r.x) && Number.isFinite(r.y));
    let fit = null;
    if (md === 'calib') fit = fitRows.length >= 2 ? SR.linfit(fitRows.map((r) => r.x), fitRows.map((r) => r.y), { origin: $('srOrigin').checked }) : null;
    else fit = fitRows.length >= 2 ? SR.kinfit(fitRows.map((r) => r.x), fitRows.map((r) => r.y), $('srModel').value) : null;
    return { m, md, rows, fit };
  }

  function renderSeries() {
    if (app.tab !== 'series') return;
    const md = mode();
    $$('.sr-calib').forEach((e) => { e.hidden = md !== 'calib'; });
    $$('.sr-kin').forEach((e) => { e.hidden = md !== 'kin'; });
    $('srBLab').hidden = $('srKind').value === 'at';
    $('srALab').firstChild.textContent = $('srKind').value === 'at' ? 'x = ' : 'od ';
    const R = last = compute();
    const xu = md === 'calib' ? `c (${$('srUnit').value || '–'})` : md === 'kin' ? `t (${$('srTUnit').value})` : 'pořadí';
    const yLab = { at: 'y v bodě', max: 'maximum', height: 'výška píku', area: 'plocha' }[R.m.kind];
    // tabulka
    let h = `<tr><th></th><th>Spektrum</th><th>${esc(xu)}</th><th>${yLab}</th>${md === 'calib' && R.fit ? '<th>c vypočtená</th>' : ''}</tr>`;
    for (const r of R.rows) {
      let pred = '';
      if (md === 'calib' && R.fit) {
        if (!Number.isFinite(r.x) && Number.isFinite(r.y)) { const p = R.fit.predict(r.y); pred = `<td class="pred" title="95% interval">${fmt(p.x, 4)} ± ${fmt(p.ci, 2)}</td>`; }
        else pred = `<td class="muted">${Number.isFinite(r.y) && Number.isFinite(r.x) ? fmt(R.fit.predict(r.y).x, 4) : ''}</td>`;
      }
      h += `<tr class="${r.use ? '' : 'off'}"><td><input type="checkbox" data-use="${r.s.id}" ${r.use ? 'checked' : ''} title="Zahrnout do fitu"></td>`
        + `<td class="nm" title="${esc(r.s.name)}"><span class="dot" style="background:${r.s.color}"></span>${esc(r.s.name)}</td>`
        + `<td>${md === 'trend' ? r.x : `<input type="number" step="any" data-x="${r.s.id}" value="${Number.isFinite(r.s.seriesX) ? r.s.seriesX : ''}" placeholder="${md === 'calib' ? 'neznámý' : '?'}">`}</td>`
        + `<td>${Number.isFinite(r.y) ? fmt(r.y, 5) : '<span class="muted">mimo rozsah</span>'}</td>${pred}</tr>`;
    }
    $('srTable').innerHTML = R.rows.length ? h : '<tr><td class="empty">Vyberte v seznamu spektra série (Ctrl+klik, Shift+klik nebo Ctrl+A).</td></tr>';
    $$('#srTable input[data-x]').forEach((el) => el.addEventListener('change', () => { const s = app.getSpectrum(el.dataset.x); const v = parseFloat(el.value.replace(',', '.')); s.seriesX = Number.isFinite(v) ? v : null; app.dirty = true; renderSeries(); }));
    $$('#srTable input[data-use]').forEach((el) => el.addEventListener('change', () => { app.getSpectrum(el.dataset.use).seriesUse = el.checked; renderSeries(); }));
    // statistika
    const F = R.fit;
    let st = '';
    if (!Number.isFinite(R.m.a)) st = '<p class="hint">Zadejte rozsah nebo bod (např. „← z aktuálního výřezu“ nebo „⌖ nejsilnější pík“).</p>';
    else if (!F) st = `<p class="hint">Pro ${md === 'calib' ? 'kalibraci zadejte koncentrace alespoň dvou standardů' : 'fit zadejte časy alespoň čtyř spekter'} (nebo „Čísla z názvů“).</p>`;
    else if (md === 'calib') {
      const l = parseFloat($('srL').value), u = $('srUnit').value || '';
      const eps = Number.isFinite(l) && l > 0 && R.m.kind !== 'area' ? F.k / l : NaN;
      st = `<table class="tbl stats-t">
        <tr><td>Rovnice</td><td><b>y = ${fmt(F.k, 5)}·c${$('srOrigin').checked ? '' : ` ${F.q < 0 ? '−' : '+'} ${fmt(Math.abs(F.q), 4)}`}</b></td></tr>
        <tr><td>Směrnice k</td><td>${fmt(F.k, 5)} ± ${fmt(F.ciK, 2)} <span class="muted">(95 %)</span></td></tr>
        ${$('srOrigin').checked ? '' : `<tr><td>Úsek q</td><td>${fmt(F.q, 4)} ± ${fmt(F.ciQ, 2)}${Math.abs(F.q) < F.ciQ ? ' <span class="muted">– nevýznamný, lze fitovat přes počátek</span>' : ''}</td></tr>`}
        <tr><td>R² · n</td><td>${F.R2.toFixed(5)} · ${F.n} standardů</td></tr>
        <tr><td>s<sub>y</sub> (reziduální)</td><td>${fmt(F.sy, 3)}</td></tr>
        <tr><td>LOD / LOQ</td><td>${fmt(F.LOD, 3)} / ${fmt(F.LOQ, 3)} ${esc(u)}</td></tr>
        ${Number.isFinite(eps) ? `<tr><td>ε (při l = ${l} cm)</td><td>${fmt(eps, 4)} ${esc(u ? `(${u})⁻¹·cm⁻¹` : '')}${/mmol/i.test(u) ? ` = ${fmt(eps * 1000, 4)} L·mol⁻¹·cm⁻¹` : ''}</td></tr>` : ''}
      </table>${F.n < 5 ? '<p class="hint">Pro spolehlivou kalibraci doporučeno alespoň 5 standardů.</p>' : ''}`;
    } else {
      const tu = $('srTUnit').value;
      st = `<table class="tbl stats-t"><tr><td>Model</td><td>${esc(F.txt)}</td></tr>`
        + (F.model === 'zero' ? `<tr><td>Rychlost v</td><td>${fmt(F.k, 5)} ± ${fmt(F.sk, 2)} /${tu}</td></tr>`
          : F.model === 'first' ? `<tr><td>k</td><td><b>${fmt(F.k, 5)} ± ${fmt(F.sk, 2)} ${tu}⁻¹</b></td></tr><tr><td>Poločas</td><td>${fmt(F.half, 4)} ${tu}</td></tr><tr><td>y₀ → y∞</td><td>${fmt(F.y0, 4)} → ${fmt(F.yInf, 4)}</td></tr>`
            : `<tr><td>k₂</td><td><b>${fmt(F.k2, 5)} ± ${fmt(F.sk2, 2)}</b> (jednotky y⁻¹·${tu}⁻¹)</td></tr><tr><td>Poločas</td><td>${fmt(F.half, 4)} ${tu}</td></tr><tr><td>y₀ → y∞</td><td>${fmt(F.y0, 4)} → ${fmt(F.yInf, 4)}</td></tr>`)
        + `<tr><td>R²</td><td>${F.R2.toFixed(5)}</td></tr><tr><td>s<sub>y</sub></td><td>${fmt(F.sy, 3)}</td></tr></table>`;
    }
    $('srStats').innerHTML = st;
    drawChart(R, xu, yLab);
  }

  // ---------- malý graf ----------
  function drawChart(R, xu, yLab) {
    const cv = $('srChart'), dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth || 300, H = cv.clientHeight || 220;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const pts = R.rows.filter((r) => Number.isFinite(r.y));
    if (!pts.length) return;
    const known = pts.filter((r) => Number.isFinite(r.x));
    const unk = R.md === 'calib' && R.fit ? pts.filter((r) => !Number.isFinite(r.x)).map((r) => ({ r, x: R.fit.predict(r.y).x })) : [];
    const xs = known.map((r) => r.x).concat(unk.map((u) => u.x)), ys = pts.map((r) => r.y);
    if (R.md === 'calib' && R.fit) xs.push(0);
    if (!xs.length) return;
    let [x0, x1] = [Math.min(...xs), Math.max(...xs)], [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    if (R.md === 'calib' && R.fit) { y0 = Math.min(y0, R.fit.q); }
    const px = (x1 - x0) * 0.06 || 1, py = (y1 - y0) * 0.08 || 1; x0 -= px; x1 += px; y0 -= py; y1 += py;
    const L = 52, B = 34, T = 8, Rr = 10, w = W - L - Rr, hh = H - T - B;
    const sx = (v) => L + (v - x0) / (x1 - x0) * w, sy = (v) => T + hh - (v - y0) / (y1 - y0) * hh;
    g.font = '11px Segoe UI, Arial'; g.fillStyle = '#66707f'; g.strokeStyle = '#c4ccd8'; g.lineWidth = 1;
    g.strokeRect(L, T, w, hh);
    const xt = M.ticks(x0, x1, 5), yt = M.ticks(y0, y1, 5);
    g.textAlign = 'center'; for (const v of xt.ticks || xt) { const X = sx(v); g.fillText(fmt(v, 3), X, T + hh + 14); g.beginPath(); g.moveTo(X, T + hh); g.lineTo(X, T + hh + 3); g.stroke(); }
    g.textAlign = 'right'; for (const v of yt.ticks || yt) { const Y = sy(v); g.fillText(fmt(v, 3), L - 4, Y + 4); g.beginPath(); g.moveTo(L - 3, Y); g.lineTo(L, Y); g.stroke(); }
    g.textAlign = 'center'; g.fillText(xu, L + w / 2, H - 3);
    g.save(); g.translate(11, T + hh / 2); g.rotate(-Math.PI / 2); g.fillText(yLab, 0, 0); g.restore();
    g.save(); g.beginPath(); g.rect(L, T, w, hh); g.clip();
    if (R.fit) {
      g.strokeStyle = '#1f4e9c'; g.lineWidth = 1.5; g.beginPath();
      for (let k = 0; k <= 100; k++) { const xv = x0 + (x1 - x0) * k / 100; const yv = R.md === 'calib' ? R.fit.k * xv + R.fit.q : R.fit.f(xv); k ? g.lineTo(sx(xv), sy(yv)) : g.moveTo(sx(xv), sy(yv)); }
      g.stroke();
    }
    for (const u of unk) { g.strokeStyle = '#d62728'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(sx(x0), sy(u.r.y)); g.lineTo(sx(u.x), sy(u.r.y)); g.lineTo(sx(u.x), sy(y0)); g.stroke(); g.setLineDash([]); }
    g.restore();
    for (const r of known) { g.fillStyle = r.use ? (r.s.color || '#1f4e9c') : '#fff'; g.strokeStyle = r.s.color || '#1f4e9c'; g.beginPath(); g.arc(sx(r.x), sy(r.y), 4, 0, 7); g.fill(); g.stroke(); }
    for (const u of unk) { g.fillStyle = '#d62728'; g.beginPath(); g.rect(sx(u.x) - 4, sy(u.r.y) - 4, 8, 8); g.fill(); }
  }

  // ---------- export ----------
  function seriesTSV(sep) {
    const R = last || compute(); if (!R.rows.length) return '';
    const xh = R.md === 'calib' ? `c (${$('srUnit').value})` : R.md === 'kin' ? `t (${$('srTUnit').value})` : 'poradi';
    const out = [['Spektrum', xh, 'y', R.md === 'calib' ? 'c vypoctena' : 'y fit', R.md === 'calib' ? '95% interval' : 'reziduum', 'zahrnuto'].join(sep)];
    for (const r of R.rows) {
      let a = '', b = '';
      if (R.fit && Number.isFinite(r.y)) {
        if (R.md === 'calib') { const p = R.fit.predict(r.y); a = cell(p.x); b = cell(p.ci); }
        else if (Number.isFinite(r.x)) { const f = R.fit.f(r.x); a = cell(f); b = cell(r.y - f); }
      }
      out.push([r.s.name.replace(new RegExp(sep, 'g'), ' '), cell(r.x), cell(r.y), a, b, r.use ? 'ano' : 'ne'].join(sep));
    }
    if (R.fit) {
      out.push('');
      const F = R.fit;
      if (R.md === 'calib') out.push(['k', cell(F.k), '±95%', cell(F.ciK)].join(sep), ['q', cell(F.q), '±95%', cell(F.ciQ)].join(sep), ['R2', cell(F.R2)].join(sep), ['sy', cell(F.sy)].join(sep), ['LOD', cell(F.LOD)].join(sep), ['LOQ', cell(F.LOQ)].join(sep));
      else out.push(['model', F.txt].join(sep), ['k', cell(F.k), '±', cell(F.sk)].join(sep), ['R2', cell(F.R2)].join(sep));
    }
    return out.join('\r\n');
  }

  // ---------- ovládání ----------
  function bindSeries() {
    ['srMode', 'srKind', 'srA', 'srB', 'srOrigin', 'srUnit', 'srL', 'srModel', 'srTUnit'].forEach((id) => $(id).addEventListener(id === 'srA' || id === 'srB' || id === 'srUnit' || id === 'srL' ? 'input' : 'change', renderSeries));
    $('srZoom').addEventListener('click', () => {
      if (!plot.view) return;
      if ($('srKind').value === 'at') $('srA').value = +((plot.view.xmin + plot.view.xmax) / 2).toPrecision(6);
      else { $('srA').value = +Math.min(plot.view.xmin, plot.view.xmax).toPrecision(6); $('srB').value = +Math.max(plot.view.xmin, plot.view.xmax).toPrecision(6); }
      renderSeries();
    });
    $('srPick').addEventListener('click', () => { app.xselTarget = 'series'; app.setTool('xsel'); msg('Táhněte v grafu přes pás, který chcete vyhodnotit.'); });
    $('srPeak').addEventListener('click', () => {
      const s = app.activeSpectrum(); if (!s) return;
      const v = plot.view, dips = SS.isDipUnit(s.yUnit);
      const pk = SS.proc.findPeaks(s.x, s.y, { dips, minProm: 0.02, minSNR: 5, range: v ? [Math.min(v.xmin, v.xmax), Math.max(v.xmin, v.xmax)] : null });
      if (!pk.length) return toast('Ve výřezu nebyl nalezen pík.', 'err');
      const p = pk.reduce((a, q) => (q.prom > a.prom ? q : a));
      const w = Math.max(p.fwhm || 0, 4 * Math.abs(M.typicalStep(s.x)));
      if ($('srKind').value === 'at') $('srKind').value = 'height';
      $('srA').value = +(p.x - 1.5 * w).toPrecision(6); $('srB').value = +(p.x + 1.5 * w).toPrecision(6);
      msg(`Pás ${fmt(p.x, 5)}: rozsah ±1,5 FWHM.`); renderSeries();
    });
    $('srNames').addEventListener('click', () => {
      let k = 0; for (const s of specs()) { const v = SR.numberFromName(s.name, mode()); if (Number.isFinite(v)) { s.seriesX = v; k++; } else if (mode() === 'calib') s.seriesX = null; }
      msg(`Hodnoty z názvů: ${k} z ${specs().length}. Zkontrolujte je v tabulce.`); renderSeries();
    });
    $('srTime').addEventListener('click', () => {
      const list = specs().filter((s) => Number.isFinite(s.acqTime));
      if (!list.length) return toast('Vybraná spektra neobsahují čas měření (umí ho např. OMNIC SPA). Zadejte časy ručně nebo z názvů.', 'err', 7000);
      const t0 = Math.min(...list.map((s) => s.acqTime)), div = tUnitDiv[$('srTUnit').value] || 60000;
      list.forEach((s) => { s.seriesX = +((s.acqTime - t0) / div).toPrecision(6); });
      msg(`Čas od prvního měření (${list.length} spekter).`); renderSeries();
    });
    $('srClearX').addEventListener('click', () => { specs().forEach((s) => { s.seriesX = null; }); renderSeries(); });
    $('srCopy').addEventListener('click', () => copyText(seriesTSV('\t'), 'Tabulka série zkopírována.'));
    $('srCsv').addEventListener('click', () => download('﻿' + seriesTSV(localComma ? ';' : ','), mode() === 'calib' ? 'kalibrace.csv' : 'serie.csv'));
    $('srPng').addEventListener('click', () => { const a = document.createElement('a'); a.href = $('srChart').toDataURL('image/png'); a.download = mode() === 'calib' ? 'kalibrace.png' : 'serie.png'; a.click(); });
    // výběr oblasti tažením pro sérii
    const orig = app.setRangeSel;
    app.setRangeSel = (a, b) => {
      if (app.xselTarget === 'series') {
        app.xselTarget = null; app.setTool('zoom');
        if ($('srKind').value === 'at') $('srKind').value = 'height';
        $('srA').value = +Math.min(a, b).toPrecision(6); $('srB').value = +Math.max(a, b).toPrecision(6);
        U.showTab('series'); return;
      }
      orig(a, b);
    };
    let rT = null; new ResizeObserver(() => { clearTimeout(rT); rT = setTimeout(() => { if (app.tab === 'series') renderSeries(); }, 60); }).observe($('srChart'));
  }

  bindSeries();
  Object.assign(U, { renderSeries, seriesTSV });
})();
