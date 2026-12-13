/* Spektra – plovoucí lišta akcí pro vybraný úsek osy X (Alt+tažení v grafu, nebo „Akce pro výřez“).
   Princip „nejdřív označ, pak rozhodni“: po výběru úseku se u kurzoru nabídnou akce, které s úsekem dávají smysl. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, U = SS.ui;
  const { $, esc, fmt, app, S, plot, toast, msg } = U;
  let bar = null, prevPreview = null;

  function close() {
    if (!bar) return;
    bar.remove(); bar = null;
    if (app.preview && app.preview.selbar) { app.preview = prevPreview; plot.render(); }
    prevPreview = null;
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onKey, true);
  }
  const outside = (e) => { if (bar && !bar.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };

  /** Krátké statistiky aktivního spektra v úseku. */
  function stats(s, a, b) {
    let i0 = M.lowerBound ? M.lowerBound(s.x, a) : s.x.findIndex((v) => v >= a);
    if (i0 < 0) i0 = s.x.length;
    let iMax = -1, iMin = -1, n = 0;
    for (let i = i0; i < s.x.length && s.x[i] <= b; i++) { n++; if (iMax < 0 || s.y[i] > s.y[iMax]) iMax = i; if (iMin < 0 || s.y[i] < s.y[iMin]) iMin = i; }
    if (!n) return 'mimo data aktivního spektra';
    const dip = U.isDip ? U.isDip(s) : SS.isDipUnit(s.yUnit);
    const k = dip ? iMin : iMax;
    return `${n} b. · ${dip ? 'min' : 'max'} ${fmt(s.y[k], 4)} při ${fmt(s.x[k], 5)}`;
  }

  function rangeActions(x1, x2, cx, cy) {
    close();
    const a = Math.min(x1, x2), b = Math.max(x1, x2);
    if (!(b > a)) return;
    const s = app.activeSpectrum(); if (!s) return;
    const sel = app.selectedSpectra();
    const many = sel.length > 1 ? ` (${sel.length} vybraná)` : '';
    const u = (SS.units.x[s.xUnit] || {}).short || '';
    prevPreview = app.preview; app.preview = { specId: s.id, selbar: true, lines: [], band: [a, b] }; plot.render();
    const acts = [
      { g: 'Data', ic: '✂', t: 'Vystřihnout', tip: `Odstraní úsek (mezera v datech)${many}`, run: () => U.doStep(sel, { op: 'cut', p: { a, b } }) },
      { g: 'Data', ic: '⌒', t: 'Přemostit', tip: `Nahradí úsek přímkou${many}`, run: () => U.doStep(sel, { op: 'bridge', p: { a, b } }) },
      { g: 'Data', ic: '⊐⊏', t: 'Oříznout', tip: `Ponechá jen tento úsek${many}`, run: () => U.doStep(sel, { op: 'crop', p: { a, b } }, { autoscale: true }) },
      { g: 'Data', ic: '≈', t: 'Šum', tip: `Nahradí úsek přímkou mezi okraji + šumem ${Number.isFinite(parseFloat($('rgRefA').value)) ? `ze vzoru ${$('rgRefA').value}–${$('rgRefB').value}` : '(automaticky; vzor nastavíte akcí „Vzor šumu“)'}${many}`, run: () => U.doStep(sel, app.noiseStep(a, b)) },
      { g: 'Data', ic: '▭', t: 'Vzor šumu', tip: 'Tento úsek je „prázdné místo“ – použije se jako vzor šumu pro vyplňování', run: () => { app.xselTarget = 'noiseRef'; app.setRangeSel(a, b); } },
      { g: 'Data', ic: '0', t: 'Nula zde', tip: `Odečte průměr y v úseku – úsek bude na nule (jednoduchá baseline)${many}`, run: () => U.doStep(sel, { op: 'offset', p: { a, b } }) },
      { g: 'Data', ic: '1', t: 'Normalizovat', tip: `Maximum v úseku = 1${many}`, run: () => U.doStep(sel, { op: 'norm', p: { mode: 'maxRange', a, b } }, { autoscale: true }) },
      { g: 'Analýza', ic: '▲', t: 'Píky zde', tip: 'Najde píky jen v tomto úseku (aktivní spektrum)', run: () => {
        plot.setView(Object.assign({}, plot.view, { xmin: a - (b - a) * 0.05, xmax: b + (b - a) * 0.05 })); plot.autoscaleY && plot.autoscaleY();
        const c = $('pkInZoom'), was = c.checked; c.checked = true; $('pkFind').click(); c.checked = was; U.showTab('peaks');
      } },
      { g: 'Analýza', ic: '∫', t: 'Integrovat', tip: 'Přidá oblast integrace (plocha nad spojnicí okrajů)', run: () => { app.addIntegral(a, b); U.showTab('integ'); } },
      { g: 'Analýza', ic: '✨', t: 'Fit', tip: 'Automatický rozklad pásů v úseku', run: () => app.autoFitRegion(a, b) },
      { g: 'Analýza', ic: '📈', t: 'Pás pro sérii', tip: 'Použít úsek pro kalibraci / kinetiku na záložce Série', run: () => {
        if ($('srKind').value === 'at') $('srKind').value = 'height';
        $('srA').value = +a.toPrecision(6); $('srB').value = +b.toPrecision(6); U.showTab('series'); U.renderSeries();
      } },
      { g: 'Zobrazit', ic: '🔍', t: 'Přiblížit', tip: 'Zoom na úsek', run: () => { plot.setView(Object.assign({}, plot.view, { xmin: a, xmax: b })); if (plot.autoscaleY) plot.autoscaleY(); } },
      { g: 'Zobrazit', ic: '⋯', t: 'Do panelu', tip: 'Přenést rozsah do panelu Zpracování → Rozsah', run: () => app.setRangeSel(a, b) },
    ];
    bar = document.createElement('div');
    bar.className = 'selbar';
    bar.innerHTML = `<div class="sb-head"><b>${fmt(a, 5)} – ${fmt(b, 5)} ${esc(u)}</b><span>${esc(stats(s, a, b))}</span><button class="sb-x" title="Zavřít (Esc)">×</button></div><div class="sb-acts">`
      + acts.map((q, i) => `${i && acts[i - 1].g !== q.g ? '<span class="sb-sep"></span>' : ''}<button data-i="${i}" title="${esc(q.tip)}"><span class="ic">${q.ic}</span>${esc(q.t)}</button>`).join('') + '</div>';
    document.body.appendChild(bar);
    const r = bar.getBoundingClientRect();
    const x = Math.max(6, Math.min(innerWidth - r.width - 6, cx - r.width / 2));
    const y = cy - r.height - 14 > 6 ? cy - r.height - 14 : cy + 18;
    bar.style.left = x + 'px'; bar.style.top = y + 'px';
    bar.addEventListener('click', (e) => {
      if (e.target.closest('.sb-x')) return close();
      const btn = e.target.closest('[data-i]'); if (!btn) return;
      const q = acts[+btn.dataset.i]; close();
      try { q.run(); } catch (err) { toast(err.message, 'err'); }
    });
    setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', onKey, true); }, 0);
    msg('Vyberte akci pro označený úsek (Esc = zrušit).');
  }

  app.rangeActions = rangeActions;
  // výběr oblasti pro offset (příkaz Zpracování → Baseline → Offset)
  const prevSel = app.setRangeSel;
  app.setRangeSel = (a, b) => {
    if (app.xselTarget === 'offset') { app.xselTarget = null; app.setTool('zoom'); U.doStep(app.selectedSpectra(), { op: 'offset', p: { a: Math.min(a, b), b: Math.max(a, b) } }); return; }
    prevSel(a, b);
  };
  U.defCommands('Zpracování/Oblast', [
    { id: 'range.actions', label: 'Akce pro aktuální výřez…', hint: 'Alt+tažení', disabled: () => !app.activeSpectrum() || !plot.view, kw: 'výběr úsek oblast',
      run: () => { const c = $('plot').getBoundingClientRect(); rangeActions(plot.view.xmin, plot.view.xmax, c.left + c.width / 2, c.top + 60); } },
  ]);
  Object.assign(U, { rangeActions, closeSelbar: close });
})();
