/* Spektra – píky a integrace. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, IO = SS.io, U = SS.ui;
  const { $, $$, esc, fmt, localComma, cell, DEFAULTS, NO_SAVE, loadSettings, app, S, isDip, unitText, msg, toast, num, nextColor, download, safeName, setXY, cloneSpec, snapshot, restore, undo, redo, updateUndoButtons, applyTo, addSpectra, newSpectrum, copyText, plot } = U;

  // ======================= PÍKY =======================
  // ---- hladina (práh) v grafu ----
  let lvlCache = { key: '', base: null };
  const lvlBase = (s) => {
    const dips = ($('pkMode') && $('pkMode').value !== 'auto') ? $('pkMode').value === 'min' : isDip(s);
    const key = s.id + '|' + s.y.length + '|' + s.y[0] + '|' + s.y[s.y.length >> 1] + '|' + dips;
    if (lvlCache.key !== key) lvlCache = { key, base: P.peakLevelBase(s.x, s.y, dips) };
    return lvlCache.base;
  };
  const lvlPct = (base) => { const v = parseFloat($('pkLvl').value); return Number.isFinite(v) ? v : P.autoPeakLevel(base); };
  function updatePeakLevel() {
    const s = app.activeSpectrum();
    const on = app.tab === 'peaks' && $('pkLvlOn').checked && s && s.visible && s.x.length > 10;
    $$('.pk-lvl').forEach((e) => { e.style.opacity = $('pkLvlOn').checked ? '' : '.45'; });
    if (!on) { if (app.peakLevel) { app.peakLevel = null; plot.render(); } return; }
    const base = lvlBase(s), pct = lvlPct(base), d = pct / 100 * base.hmax * (base.dips ? -1 : 1);
    app.peakLevel = { specId: s.id, x: s.x, y: base.bl.map((v) => v + d), pct, base, auto: !Number.isFinite(parseFloat($('pkLvl').value)) };
    $('pkLvlR').value = Math.min(50, pct);
    $('pkLvlInfo').textContent = `Hladina ${fmt(pct, 3)} %${app.peakLevel.auto ? ' (auto = 6× šum)' : ''} nejvyššího píku nad základní linií. V grafu oranžová čárkovaná čára – táhněte ji myší nahoru/dolů, píky se přepočítají.`;
    plot.render();
  }
  /** Tažení hladiny v grafu: y v datech (už bez posunu zobrazení). */
  app.dragPeakLevel = (xd, yd) => {
    const L = app.peakLevel; if (!L) return;
    const s = app.getSpectrum(L.specId); const i = M.nearestIndex(s.x, xd);
    const h = (L.base.dips ? L.base.bl[i] - yd : yd - L.base.bl[i]);
    $('pkLvl').value = +M.clamp(100 * h / (L.base.hmax || 1), 0, 100).toFixed(1);
    updatePeakLevel();
  };
  app.commitPeakLevel = () => { const s = app.activeSpectrum(); if (s) findPeaks([s], { replaceLast: true }); };

  app.addPeakLabel = (x, halfX) => {
    const s = app.activeSpectrum(); if (!s) return toast('Není aktivní spektrum.', 'err');
    if (!s.visible) return toast('Aktivní spektrum je skryté.', 'err');
    const pk = P.peakNear(s.x, s.y, x, halfX, isDip(s));
    if (s.peaks.some((p) => Math.abs(p.x - pk.x) < halfX * 0.3)) return;
    app.pushUndo('Popisek píku');
    s.peaks.push({ x: pk.x, y: pk.y }); s.peaks.sort((a, b) => a.x - b.x);
    renderPeakTable(); U.renderList(); plot.render();
    msg(`Pík ${fmt(pk.x, 6)} (y = ${fmt(pk.y, 4)})`);
  };
  app.deletePeakLabel = (i) => { const s = app.activeSpectrum(); if (!s) return; app.pushUndo('Smazání popisku'); s.peaks.splice(i, 1); renderPeakTable(); U.renderList(); plot.render(); };
  function findPeaks(specs, opts = {}) {
    const p = { minProm: num('pkProm', 0.5) / 100, minDist: num('pkDist', 0), minSNR: num('pkSNR', 0), smooth: Math.round(num('pkSmooth', 0)), shoulders: $('pkSh').checked };
    if ($('pkInZoom').checked && plot.view) p.range = [plot.view.xmin, plot.view.xmax];
    const mode = $('pkMode') ? $('pkMode').value : 'auto';
    p.dips = mode === 'auto' ? 'auto' : mode === 'min';
    if ($('pkLvlOn').checked) { const v = parseFloat($('pkLvl').value); p.level = Number.isFinite(v) ? v : 'auto'; }
    // opakované hledání (např. při tažení hladiny) nahradí předchozí krok, ať se recept nezahlcuje
    if (opts.replaceLast) for (const s of specs) { const st = s.steps || []; if (st.length && st[st.length - 1].op === 'peaks') { st.splice(st.length - 1, 1); s.history.splice(s.history.length - 1, 1); } }
    U.doStep(specs, { op: 'peaks', p });
    const s0 = specs[0];
    if (s0) { const n = s0.peaks.length, k = s0.peaks.filter((p) => p.sh).length; msg(`Nalezeno ${n - k} ${n - k === 1 ? 'pík' : n - k < 5 && n - k > 0 ? 'píky' : 'píků'}${k ? ` a ${k} ${k === 1 ? 'rameno' : k < 5 ? 'ramena' : 'ramen'} (sh)` : ''}. Pravým tlačítkem popisek smažete, nástrojem Píky přidáte.`); }
    plot.autoscaleY();
  }
  function peakRows(s) {
    const dips = isDip(s);
    return s.peaks.map((p, i) => { const inf = P.peakInfo(s.x, s.y, p.x, dips); return { i, x: p.x, y: p.y, sh: !!p.sh, prom: p.sh ? NaN : inf.prom, fwhm: p.sh ? NaN : inf.fwhm, note: p.note || '', atoms: p.atoms ? p.atoms.map((k) => k + 1).join(',') : '' }; });
  }
  function renderPeakTable() {
    const t = $('pkTable'), s = app.activeSpectrum();
    if (!s || !s.peaks.length) { t.innerHTML = '<tr><td class="empty">Žádné píky.</td></tr>'; return; }
    const xu = (SS.units.x[s.xUnit] || SS.units.x.arb).short;
    const ir = s.xUnit === 'cm-1' && SS.irAssign;
    let h = `<tr><th>#</th><th>Poloha${xu ? ' (' + xu + ')' : ''}</th><th>Intenzita</th><th>Prominence</th><th>FWHM</th>${ir ? '<th title="Typická přiřazení podle korelační tabulky – orientační, nutno ověřit">Možné přiřazení</th>' : ''}<th title="Váš popis a atomy struktury">Přiřazení</th><th></th></tr>`;
    for (const r of peakRows(s)) {
      let asg = '';
      if (ir) {
        const a = SS.irAssign(r.x);
        asg = `<td class="asg" title="${esc(a.map((q) => `${q.group} (${q.lo}–${q.hi})${q.note ? ': ' + q.note : ''}`).join('\n') || 'bez typického přiřazení')}">${esc(a.map((q) => q.group).join(' · ') || '–')}</td>`;
      }
      h += `<tr><td>${r.i + 1}</td><td>${fmt(r.x, 6)}${r.sh ? ' <span class="sh" title="rameno">sh</span>' : ''}</td><td>${fmt(r.y, 5)}</td><td>${fmt(r.prom, 4)}</td><td>${fmt(r.fwhm, 4)}</td>${asg}<td class="pk-asg"><button class="link" data-asg="${r.i}" title="Přiřadit k atomům struktury a popsat">${r.note || r.atoms ? esc(r.note || '') + (r.atoms ? ` <span class="hint">[${esc(r.atoms)}]</span>` : '') : '⚛ přiřadit'}</button></td><td><button class="x" data-del="${r.i}" title="Smazat">✕</button></td></tr>`;
    }
    t.innerHTML = h;
    $$('button[data-del]', t).forEach((b) => b.addEventListener('click', () => app.deletePeakLabel(+b.dataset.del)));
    $$('button[data-asg]', t).forEach((b) => b.addEventListener('click', () => app.assignPeak && app.assignPeak(s, s.peaks[+b.dataset.asg])));
  }
  const peakTSV = (sep) => {
    const out = [['Spektrum', 'Poloha', 'Typ', 'Intenzita', 'Prominence', 'FWHM', 'Možné přiřazení (IR, orientačně)', 'Přiřazení', 'Atomy'].join(sep)];
    for (const s of app.selectedSpectra()) for (const r of peakRows(s)) out.push([s.name, cell(r.x, 8), r.sh ? 'rameno' : 'pík', cell(r.y), cell(r.prom), cell(r.fwhm), s.xUnit === 'cm-1' ? SS.irAssign(r.x).map((q) => q.group).join(' / ').replace(new RegExp(sep, 'g'), ' ') : '', r.note.replace(new RegExp(sep, 'g'), ' '), r.atoms.replace(new RegExp(sep, 'g'), ' ')].join(sep));
    return out.join('\r\n');
  };

  // ======================= INTEGRACE =======================
  app.addIntegral = (a, b, specs) => {
    specs = specs || [app.activeSpectrum()].filter(Boolean);
    if (!specs.length) return;
    if (Math.abs(b - a) <= 0) return;
    app.pushUndo('Integrace');
    for (const s of specs) S.integrals.push({ id: SS.uid(), specId: s.id, a: Math.min(a, b), b: Math.max(a, b), baseline: $('igBase').value });
    renderIntegrals(); plot.render();
    const last = S.integrals[S.integrals.length - 1];
    const sp = app.getSpectrum(last.specId);
    const r = P.integrate(sp.x, sp.y, last.a, last.b, last.baseline);
    msg(`Plocha ${fmt(last.a, 6)}–${fmt(last.b, 6)}: ${fmt(r.area, 6)}`);
  };
  app.deleteIntegral = (i) => { app.pushUndo('Smazání integrálu'); S.integrals.splice(i, 1); renderIntegrals(); plot.render(); };
  function integralRows() {
    return S.integrals.map((ig, i) => {
      const s = app.getSpectrum(ig.specId); if (!s) return null;
      const r = P.integrate(s.x, s.y, ig.a, ig.b, ig.baseline);
      return { i, s, ig, r };
    }).filter(Boolean);
  }
  function renderIntegrals() {
    const t = $('igTable');
    const rows = integralRows();
    if (!rows.length) { t.innerHTML = '<tr><td class="empty">Žádné oblasti. Táhněte v grafu s nástrojem Integrace.</td></tr>'; return; }
    let h = '<tr><th>Spektrum</th><th>od</th><th>do</th><th>Plocha</th><th>Těžiště</th><th>Výška</th><th></th></tr>';
    for (const q of rows) h += `<tr><td title="${esc(q.s.name)}">${esc(q.s.name.length > 18 ? q.s.name.slice(0, 17) + '…' : q.s.name)}</td><td>${fmt(q.ig.a, 6)}</td><td>${fmt(q.ig.b, 6)}</td><td><b>${fmt(q.r.area, 5)}</b></td><td>${fmt(q.r.centroid, 6)}</td><td>${fmt(q.r.height, 4)}</td><td><button class="x" data-del="${q.i}">✕</button></td></tr>`;
    t.innerHTML = h;
    $$('button[data-del]', t).forEach((b) => b.addEventListener('click', () => app.deleteIntegral(+b.dataset.del)));
  }
  const integTSV = (sep) => {
    const out = [['Spektrum', 'Od', 'Do', 'Baseline', 'Plocha', 'Těžiště', 'Výška'].join(sep)];
    for (const q of integralRows()) out.push([q.s.name, cell(q.ig.a, 8), cell(q.ig.b, 8), q.ig.baseline === 'linear' ? 'lineární' : 'nula', cell(q.r.area), cell(q.r.centroid, 8), cell(q.r.height)].join(sep));
    return out.join('\r\n');
  };

  Object.assign(U, { updatePeakLevel });
  Object.assign(U, { findPeaks, peakRows, renderPeakTable, peakTSV, integralRows, renderIntegrals, integTSV });
})();
