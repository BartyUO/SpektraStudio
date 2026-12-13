/* Spektra Studio – Analýza / Měření a série: plocha, výška nebo poloha pásu napříč vzorky,
   kalibrace (přímka, LOD/LOQ, neznámé vzorky s intervalem) a kinetika (0., 1., 2. řád). */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, M = SS.math, SR = SS.series, ST = SS.studio;
  const S = ST.state, esc = ST.esc, fmt = ST.fmt;
  const $ = (id) => document.getElementById(id);

  const MS = { kind: 'area', a: null, b: null, mode: 'table', origin: false, model: 'first', unit: 'mg/ml', tunit: 'min' };
  ST.measureState = MS;
  const KIND = { area: __('area'), height: __('band height'), max: 'maximum', at: __('value at a point') };

  function compute(list) {
    const ok = Number.isFinite(MS.a) && (MS.kind === 'at' || Number.isFinite(MS.b));
    const rows = list.map((s, i) => {
      const r = ok ? SR.measure(s, { kind: MS.kind, a: MS.a, b: MS.b }) : { v: NaN };
      return { s, i, x: MS.mode === 'table' ? i + 1 : s.seriesX, y: r.v, px: r.x, use: s.seriesUse !== false };
    });
    const fr = rows.filter((r) => r.use && Number.isFinite(r.x) && Number.isFinite(r.y));
    let fit = null;
    try {
      if (MS.mode === 'calib' && fr.length >= 2) fit = SR.linfit(fr.map((r) => r.x), fr.map((r) => r.y), { origin: MS.origin });
      if (MS.mode === 'kin' && fr.length >= (MS.model === 'zero' ? 2 : 4)) fit = SR.kinfit(fr.map((r) => r.x), fr.map((r) => r.y), MS.model);
    } catch (e) { fit = null; }
    return { rows, fit, ok };
  }

  /** Horní graf: spektra s vyznačenou oblastí; dolní: body série s fitem. */
  function draw(ctx, reset) {
    const list = ctx.specsOf();
    const regions = Number.isFinite(MS.a) ? [MS.kind === 'at' ? { a: MS.a - 1, b: MS.a + 1, fill: 'rgba(47,111,222,.5)' } : { a: Math.min(MS.a, MS.b), b: Math.max(MS.a, MS.b), fill: 'rgba(47,111,222,.12)', label: KIND[MS.kind] }] : [];
    ctx.main.set({ series: list.map((s) => ({ x: s.x, y: s.y, color: s.color, width: 1.2 })), dots: [], regions, marks: [], xUnit: list[0] ? list[0].xUnit : 'cm-1', yLabel: list[0] ? ST.unitYLabel(list[0]) : '', keepView: !reset, zero: false, xRange: null });
    if (!ctx.lower) return;
    const R = compute(list);
    const pts = R.rows.filter((r) => Number.isFinite(r.x) && Number.isFinite(r.y));
    const series = [];
    if (R.fit && pts.length) {
      let x0 = Math.min(...pts.map((r) => r.x)), x1 = Math.max(...pts.map((r) => r.x));
      if (MS.mode === 'calib') { x0 = Math.min(0, x0); }
      const xs = M.linspace(x0, x1, 120);
      series.push({ x: xs, y: xs.map((t) => (MS.mode === 'calib' ? R.fit.k * t + R.fit.q : R.fit.f(t))), color: '#1d2330', width: 1.2, dash: true });
    }
    // série bodů (aby graf znal rozsah) – neviditelná čára přes body
    const sorted = pts.slice().sort((p, q) => p.x - q.x);
    if (sorted.length) series.push({ x: sorted.map((r) => r.x), y: sorted.map((r) => r.y), color: 'rgba(0,0,0,0)', width: 0.1 });
    ctx.lower.set({ series, dots: pts.map((r) => ({ x: r.x, y: r.y, color: r.use ? r.s.color : '#9aa3b2', shape: 'ring' })), marks: [], regions: [], xUnit: 'arb', xTitle: MS.mode === 'calib' ? `c (${MS.unit})` : MS.mode === 'kin' ? `t (${MS.tunit})` : __('order'), yLabel: KIND[MS.kind], keepView: false, zero: false, xRange: null });

    $('anLowerHead').textContent = MS.mode === 'calib' ? `${__('Calibration:')} ${KIND[MS.kind]} vs. c (${MS.unit})` : MS.mode === 'kin' ? `${__('Kinetics:')} ${KIND[MS.kind]} vs. t (${MS.tunit})` : `${KIND[MS.kind]} ${__('by order')}`;
  }

  function right(el, ctx) {
    const list = ctx.specsOf(); const R = compute(list);
    const xu = MS.mode === 'calib' ? `c (${MS.unit})` : MS.mode === 'kin' ? `t (${MS.tunit})` : '#';
    let h = `<div class="sec"><h3>${__('What to measure')}</h3>
      <div class="row"><select id="msK">${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${MS.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select><button id="msPick">${__('select in chart')}</button></div>
      <div class="row" style="margin-top:6px"><input type="number" id="msA" value="${Number.isFinite(MS.a) ? Math.round(MS.a * 10) / 10 : ''}" placeholder="${MS.kind === 'at' ? 'x' : __('from')}" style="width:76px">${MS.kind === 'at' ? '' : ` – <input type="number" id="msB" value="${Number.isFinite(MS.b) ? Math.round(MS.b * 10) / 10 : ''}" placeholder="${__('to')}" style="width:76px">`}</div>
      <p class="hint">${__('Area and height are measured above the line between the range edges.')}</p></div>
      <div class="sec"><h3>${__('Evaluation')}</h3><div class="seg">${[['table', __('Table')], ['calib', __('Calibration')], ['kin', __('Kinetics')]].map(([k, l]) => `<button data-md="${k}" class="${MS.mode === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    if (MS.mode === 'calib') h += `<div class="row" style="margin-top:6px"><span class="hint">${__('unit')}</span><input type="text" id="msU" value="${esc(MS.unit)}" style="width:70px"><label><input type="checkbox" id="msO" ${MS.origin ? 'checked' : ''}> ${__('through origin')}</label></div>`;
    if (MS.mode === 'kin') h += `<div class="row" style="margin-top:6px"><select id="msM">${[['zero', __('0th order')], ['first', __('1st order')], ['second', __('2nd order')]].map(([k, l]) => `<option value="${k}" ${MS.model === k ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="hint">${__('time in')}</span><input type="text" id="msT" value="${esc(MS.tunit)}" style="width:50px"></div>`;
    if (MS.mode !== 'table') h += `<div class="row" style="margin-top:6px"><button id="msNum" title="${__('Concentrations or times from spectrum names (e.g. “std 0.5 mg”, “t=15 min”)')}">${__('Numbers from names')}</button></div>`;
    h += '</div>';
    // tabulka
    h += `<div class="sec"><h3>${__('Samples')}</h3><table class="ftable"><thead><tr><th></th><th class="l">${__('spectrum')}</th>${MS.mode === 'table' ? '' : `<th>${esc(xu)}</th>`}<th>${KIND[MS.kind]}</th>${MS.mode === 'calib' && R.fit ? `<th>${__('c calc.')}</th>` : ''}</tr></thead><tbody>`;
    for (const r of R.rows) {
      let pred = '';
      if (MS.mode === 'calib' && R.fit && Number.isFinite(r.y)) { const p = R.fit.predict(r.y); pred = `<td title="95% interval ±${fmt(p.ci, 3)}" ${Number.isFinite(r.x) ? 'class="hint"' : ''}>${fmt(p.x, 4)}${Number.isFinite(r.x) ? '' : ` ±${fmt(p.ci, 2)}`}</td>`; } else if (MS.mode === 'calib' && R.fit) pred = '<td></td>';
      h += `<tr${r.use ? '' : ' style="opacity:.5"'}><td><input type="checkbox" data-use="${r.s.id}" ${r.use ? 'checked' : ''} title="${__('Include in fit')}"></td><td class="l"><i style="background:${r.s.color}"></i> ${esc(r.s.name)}</td>${MS.mode === 'table' ? '' : `<td><input type="number" step="any" data-x="${r.s.id}" value="${Number.isFinite(r.s.seriesX) ? r.s.seriesX : ''}" placeholder="${MS.mode === 'calib' ? __('unknown') : '?'}" style="width:62px"></td>`}<td>${Number.isFinite(r.y) ? M.fmt(r.y, 4) : '<span class="hint">—</span>'}</td>${pred}</tr>`;
    }
    h += '</tbody></table>';
    if (!R.ok) h += `<p class="hint">${__('Select a range in the chart (button above).')}</p>`;
    h += `<div class="row" style="margin-top:6px"><button id="msCopy">${__('Copy table')}</button></div></div>`;
    // statistika
    const F = R.fit;
    if (F && MS.mode === 'calib') h += `<div class="sec"><h3>${__('Calibration line')}</h3><div class="kv"><span>${__('slope')}</span><span>${fmt(F.k, 5)} ± ${fmt(F.ciK, 2)}</span>${MS.origin ? '' : `<span>${__('intercept')}</span><span>${fmt(F.q, 5)} ± ${fmt(F.ciQ, 2)}</span>`}<span>R² · n</span><span>${F.R2.toFixed(5)} · ${F.n}</span><span>s<sub>y</sub></span><span>${fmt(F.sy, 3)}</span><span>LOD / LOQ</span><span>${fmt(F.LOD, 3)} / ${fmt(F.LOQ, 3)} ${esc(MS.unit)}</span></div><p class="hint">${__('Unknown samples = no concentration; calculated c with 95% interval.')}</p></div>`;
    if (F && MS.mode === 'kin') {
      const half = MS.model === 'first' ? Math.LN2 / F.k : NaN;
      h += `<div class="sec"><h3>${__('Kinetics')}</h3><div class="kv"><span>${__('model')}</span><span>${esc(F.txt || MS.model)}</span><span>${MS.model === 'zero' ? 'v' : 'k'}</span><span><b>${fmt(F.k, 5)} ± ${fmt(F.sk, 2)}</b> ${MS.model === 'zero' ? '/' + esc(MS.tunit) : esc(MS.tunit) + '⁻¹'}</span>${Number.isFinite(half) ? `<span>${__('half-life')}</span><span>${fmt(half, 4)} ${esc(MS.tunit)}</span>` : ''}<span>R²</span><span>${F.R2.toFixed(5)}</span></div></div>`;
    }
    el.innerHTML = h;
    const set = (mut, all) => { mut(); ctx.refresh(all); };
    $('msK').addEventListener('change', (e) => set(() => { MS.kind = e.target.value; if (MS.kind === 'at') MS.b = null; }));
    $('msPick').addEventListener('click', () => ctx.main.pickRange(MS.kind === 'at' ? __('Click/drag at the measuring point') : __('Drag over the band'), (a, b) => set(() => { if (MS.kind === 'at') { MS.a = (a + b) / 2; } else { MS.a = a; MS.b = b; } })));
    $('msA').addEventListener('change', (e) => set(() => { MS.a = parseFloat(e.target.value); }));
    if ($('msB')) $('msB').addEventListener('change', (e) => set(() => { MS.b = parseFloat(e.target.value); }));
    el.querySelectorAll('[data-md]').forEach((b) => b.addEventListener('click', () => set(() => { MS.mode = b.dataset.md; })));
    if ($('msU')) { $('msU').addEventListener('change', (e) => set(() => { MS.unit = e.target.value; })); $('msO').addEventListener('change', (e) => set(() => { MS.origin = e.target.checked; })); }
    if ($('msM')) { $('msM').addEventListener('change', (e) => set(() => { MS.model = e.target.value; })); $('msT').addEventListener('change', (e) => set(() => { MS.tunit = e.target.value; })); }
    if ($('msNum')) $('msNum').addEventListener('click', () => { ST.pushUndo(__('Numbers from names')); let n = 0; for (const s of list) { const v = SR.numberFromName(s.name, MS.mode); if (Number.isFinite(v)) { s.seriesX = v; n++; } } ST.status(`${__('Filled in')} ${n} z ${list.length}.`); ST.autosave(); ctx.refresh(); });
    el.querySelectorAll('[data-x]').forEach((inp) => inp.addEventListener('change', () => { const s = ST.get(inp.dataset.x); const v = parseFloat(String(inp.value).replace(',', '.')); ST.pushUndo(__('Series value')); s.seriesX = Number.isFinite(v) ? v : null; ST.autosave(); ctx.refresh(); }));
    el.querySelectorAll('[data-use]').forEach((c) => c.addEventListener('change', () => { ST.get(c.dataset.use).seriesUse = c.checked; ctx.refresh(); }));
    $('msCopy').addEventListener('click', () => {
      const head = [__('Spectrum')].concat(MS.mode === 'table' ? [] : [xu], [KIND[MS.kind]], MS.mode === 'calib' && R.fit ? [__('c calculated'), '±95 %'] : []).join('\t');
      const lines = R.rows.map((r) => [r.s.name].concat(MS.mode === 'table' ? [] : [Number.isFinite(r.x) ? r.x : ''], [Number.isFinite(r.y) ? r.y : ''], MS.mode === 'calib' && R.fit && Number.isFinite(r.y) ? [R.fit.predict(r.y).x, R.fit.predict(r.y).ci] : []).join('\t'));
      navigator.clipboard.writeText([head].concat(lines).join('\n')).then(() => ST.toast(__('Table copied.'), 'ok'));
    });
  }
  ST.measureTool = { draw, right };
})();
