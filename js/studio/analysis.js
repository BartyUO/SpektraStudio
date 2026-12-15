/* Spektra Studio – modul Analýza: porovnávací stůl.
   Nástroje: Porovnání (překryv, píky každého spektra, tabulka odpovídajících pásů, pásy k diskusi),
   Odečet (A − k·B živě, ponechat jako spektrum), Rozklad pásů (FSD / 2. derivace → polohy → fit → tabulka). */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, B = SS.bands, ST = SS.studio;
  const S = ST.state, esc = ST.esc, fmt = ST.fmt;
  const $ = (id) => document.getElementById(id);

  const A = {
    tool: 'compare', stack: false, showPeaks: true, level: null, shoulders: false, tol: null, sort: 'change', onlyChanges: false,
    hoverX: null, rowHover: null,
    sub: { aId: null, bId: null, k: 1, range: null },
    dec: { id: null, range: null, aux: 'fsd', gamma: 16, K: 2, positions: [], shape: 'gauss', hold: 4, result: null, lower: 'aux', auto: true, bl: 'linear' },
  };
  ST.analysis = A;
  let main = null, lower = null, rows = [], hoverInfo = null;
  const specsOf = () => { const sel = ST.selected(); return sel.length ? sel : S.spectra; };
  /** Kind of data under analysis (active spectrum, else the first selected): tools are offered accordingly. */
  const kindOf = () => { const a = ST.active(); const s = a && specsOf().includes(a) ? a : specsOf()[0]; return !s ? 'spec' : ST.isGCMS && ST.isGCMS(s) ? 'gcms' : ST.isPDA && ST.isPDA(s) ? 'pda' : ST.isNMR(s) ? 'nmr' : 'spec'; };
  const TOOLS = () => ({
    spec: [['compare', __('Comparison')], ['subtract', __('Subtraction')], ['deconv', __('Band decomposition')], ['measure', __('Measurement & series')]],
    nmr: [['nmr', __('Signals & integrals')], ['compare', __('Comparison')], ['measure', __('Measurement & series')]],
    gcms: [['gcms', __('Chromatogram & MS')], ['compare', __('Comparison')]],
    pda: [['pda', __('Chromatogram & UV')], ['compare', __('Comparison')]],
  });
  /** Keep the tool valid for the data kind; switching kind opens its main tool. */
  function fitTool() {
    const k = kindOf(), list = TOOLS()[k], before = A.tool;
    if (A.kind !== k) { A.kind = k; if (k !== 'spec' || !list.some(([t]) => t === A.tool)) A.tool = list[0][0]; }
    else if (!list.some(([t]) => t === A.tool)) A.tool = list[0][0];
    if (A.tool !== before) A.toolChanged = true;
  }
  const xUnitOf = (list) => (list[0] ? list[0].xUnit : 'cm-1');
  const ux = (u) => (SS.units.x[u] || {}).short || '';
  const sync = (from) => (v) => { const o = from === 'main' ? lower : main; if (o && o.setView) o.setView(v); };

  // ---------- píky s mezipamětí (podle revize spektra a nastavení) ----------
  // Large spectra (NMR: 32–65 k points, ~150 ms each) are processed in the background one per tick, so the window
  // stays responsive; the chart and table are redrawn when the queue is done (status shows progress).
  const pkCache = new Map();
  const BIG = 20000;
  const pkKey = (s) => `${s.id}|${s.rev || 0}|${s.x.length}|${A.level}|${A.shoulders}`;
  const calcPeaks = (s) => { try { return B.peaks(s.x, s.y, { level: A.level, shoulders: A.shoulders, xUnit: s.xUnit }); } catch (e) { return []; } };
  const pkQueue = new Map(); let pkTimer = null, pkTotal = 0;
  function pkWork() {
    pkTimer = null;
    const t0 = performance.now();
    while (pkQueue.size && performance.now() - t0 < 40) {
      const [id, s] = pkQueue.entries().next().value; pkQueue.delete(id);
      if (ST.get(id) !== s) continue;
      pkCache.set(id, { key: pkKey(s), pk: calcPeaks(s) });
    }
    if (pkQueue.size) { ST.status(`${__('Finding peaks…')} ${pkTotal - pkQueue.size}/${pkTotal}`); pkTimer = setTimeout(pkWork, 0); return; }
    pkTotal = 0; ST.status(''); matchCache = null;
    if (S.module === 'analysis') refresh(false);
  }
  /** Peaks of a spectrum (cached). Big spectra not yet computed return [] and are queued (see peaksPending). */
  function peaksOf(s) {
    const key = pkKey(s);
    const r = pkCache.get(s.id);
    if (r && r.key === key) return r.pk;
    if (s.x.length < BIG) { const pk = calcPeaks(s); pkCache.set(s.id, { key, pk }); return pk; }
    if (!pkQueue.has(s.id)) { pkQueue.set(s.id, s); pkTotal++; if (!pkTimer) pkTimer = setTimeout(pkWork, 0); }
    return [];
  }
  const peaksPending = (list) => list.some((s) => { const r = pkCache.get(s.id); return !(r && r.key === pkKey(s)); });
  let matchCache = null;
  const tolOf = (list) => { const u = xUnitOf(list); return A.tolBy && A.tolBy[u] != null ? A.tolBy[u] : B.defaultTol(u); }; // per x unit (12 cm⁻¹ ≠ 12 min)

  // ---------- pásy k diskusi ----------
  // discussion bands belong to an x unit: bands marked in IR (cm⁻¹) do not show up on chromatograms (min) and back
  const discU = () => xUnitOf(specsOf());
  const discVis = () => { const u = discU(); return S.discuss.filter((d) => (d.u || 'cm-1') === u); };
  const discAt = (x, tol) => discVis().find((d) => Math.abs(d.x - x) <= tol);
  function toggleDiscuss(x, note) {
    const tol = Math.max(ST.minTol(xUnitOf(specsOf())), tolOf(specsOf()) / 2); const d = discAt(x, tol);
    ST.pushUndo(d ? __('Remove band from discussion') : __('Add band to discussion'));
    if (d) S.discuss = S.discuss.filter((q) => q !== d);
    else { S.discuss.push({ id: SS.uid(), u: discU(), x: Math.round(x * 1000) / 1000, label: ST.fmt(x, ST.xDec(xUnitOf(specsOf()))), note: note || '' }); S.discuss.sort((p, q) => q.x - p.x); }
    ST.emit('analysis');
  }
  ST.toggleDiscuss = toggleDiscuss;

  // ======================= KRESLENÍ =======================
  function offsets(list) {
    if (!A.stack || list.length < 2) return list.map(() => 0);
    let span = 0; for (const s of list) { const [a, b] = M.minmax(s.y); if (b - a > span) span = b - a; }
    return list.map((s, i) => (list.length - 1 - i) * span * 0.75);
  }
  const discMarks = () => discVis().map((d) => ({ x: d.x, color: '#b7791f', label: d.label, strong: true, alpha: 0.7 }));

  function drawCompare(reset) {
    const list = specsOf(); const off = offsets(list);
    const series = list.map((s, i) => ({ x: s.x, y: off[i] ? s.y.map((v) => v + off[i]) : s.y, color: s.color, width: 1.3 }));
    const dots = [];
    if (A.showPeaks) list.forEach((s, i) => peaksOf(s).forEach((p) => dots.push({ x: p.x, y: p.y + off[i], color: s.color, shape: p.sh ? 'ring' : 'tri', size: 3.5 })));
    const regions = [];
    if (A.rowHover != null && rows[A.rowHover]) { const t = tolOf(list) / 2, x = rows[A.rowHover].x; regions.push({ a: x - t, b: x + t, fill: 'rgba(208,138,20,.16)' }); }
    main.set({ series, dots, regions, marks: discMarks(), xUnit: xUnitOf(list), yLabel: list[0] ? ST.unitYLabel(list[0]) : '', keepView: !reset, zero: false, xRange: null });
    const lg = $('anLegend'); if (lg) lg.innerHTML = list.length > 8 ? '' : list.map((s) => `<div><i style="background:${s.color}"></i>${esc(s.name)}</div>`).join('');
  }

  // ---------- tabulka pásů ----------
  function computeRows() {
    const list = specsOf();
    list.forEach(peaksOf);
    if (peaksPending(list)) { rows = []; rows.pending = true; return; }
    // matching is cached until a spectrum, the selection or a setting changes
    const mk = list.map(pkKey).join(',') + '|' + tolOf(list);
    if (!matchCache || matchCache.key !== mk) matchCache = { key: mk, rows: list.length ? B.match(list.map((s) => ({ x: s.x, y: s.y, peaks: peaksOf(s) })), tolOf(list)) : [] };
    rows = matchCache.rows.slice();
    if (A.sort === 'change') rows.sort((p, q) => q.score - p.score || q.maxRel - p.maxRel); else rows.sort((p, q) => q.x - p.x);
    if (A.onlyChanges) rows = rows.filter((r) => r.kind !== 'same');
  }
  function kindLabel(r) {
    if (r.kind === 'shift') return `<span class="kind shift">${__('shift')} ${fmt(r.dx, 0)}</span>`;
    const miss = r.cells.filter((c) => c === null).length;
    if (r.kind === 'new') return `<span class="kind new" title="${__('missing in the reference (first spectrum)')}">${__('new')}</span>`;
    if (r.kind === 'gone') return `<span class="kind gone" title="${__('band is in the reference but missing in')} ${miss} ${ST.tn(miss, 'spectrum#in', 'spectra#in')}">${__('missing in')} ${miss}</span>`;
    if (r.kind === 'int') return `<span class="kind int">${__('intensity ×')}${fmt(r.ratio, 1)}</span>`;
    return '';
  }
  function renderTable() {
    const el = $('anLower'); if (!el) return;
    const list = specsOf(); computeRows();
    if (rows.pending) { el.innerHTML = `<div class="placeholder" style="padding:16px"><span class="hint">${__('Finding peaks in large spectra… the table appears in a moment.')}</span></div>`; return; }
    if (!rows.length) { el.innerHTML = `<div class="placeholder" style="padding:16px"><span class="hint">${__('No bands – lower the peak threshold on the right.')}</span></div>`; return; }
    const tol = Math.max(ST.minTol(xUnitOf(list)), tolOf(list) / 2);
    const dec = ST.xDec(xUnitOf(list));
    let h = `<table class="btable"><thead><tr><th class="l"></th><th class="sort" data-sort="x" title="${__('Sort by position')}">${__('Band')} ${ux(xUnitOf(list))}${A.sort === 'x' ? ' ▾' : ''}</th><th class="sort l" data-sort="change" title="${__('Sort by size of change. Reference = first spectrum in the list.')}">${__('Change')}${A.sort === 'change' ? ' ▾' : ''}</th>`;
    h += list.map((s) => `<th title="${esc(s.name)}"><i style="background:${s.color}"></i>${esc(s.name.length > 14 ? s.name.slice(0, 13) + '…' : s.name)}</th>`).join('') + '</tr></thead><tbody>';
    rows.forEach((r, i) => {
      const d = discAt(r.x, tol);
      h += `<tr data-r="${i}" class="${d ? 'disc' : ''}"><td class="l"><button class="star" data-star="${i}" title="${d ? __('Remove from discussion') : __('Add band to discussion (label in Figure)')}">${d ? '★' : '☆'}</button></td><td><b>${fmt(r.x, dec)}</b></td><td class="l">${kindLabel(r)}</td>`;
      h += r.cells.map((c) => (c && c.out ? `<td class="miss" title="${__('outside the spectrum range')}">·</td>` : !c ? `<td class="miss" title="${__('band not present here')}">—</td>` : c.weak ? `<td class="weak" title="${__('weak signal only')}">(${fmt(c.x, dec)})</td>` : `<td title="${__('relative height')} ${Math.round(c.rel * 100)} %${c.sh ? ', ' + __('shoulder') : ''}">${fmt(c.x, dec)}${c.sh ? ' <span class="hint">r</span>' : ''}</td>`)).join('');
      h += '</tr>';
    });
    el.innerHTML = h + '</tbody></table>';
    const tb = el.querySelector('table');
    tb.addEventListener('mouseover', (e) => { const tr = e.target.closest('tr[data-r]'); const i = tr ? +tr.dataset.r : null; if (i !== A.rowHover) { A.rowHover = i; drawCompare(false); } });
    tb.addEventListener('mouseleave', () => { A.rowHover = null; drawCompare(false); });
    tb.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-sort]'); if (th) { A.sort = th.dataset.sort; renderTable(); return; }
      const st = e.target.closest('[data-star]'); if (st) { toggleDiscuss(rows[+st.dataset.star].x); return; }
      const tr = e.target.closest('tr[data-r]'); if (tr) { const r = rows[+tr.dataset.r]; const w = Math.max(3 * tolOf(list), (Math.abs(main.dataRange()[1] - main.dataRange()[0])) * 0.04); main.zoomTo(r.x - w, r.x + w, 0); }
    });
  }
  function flashRow(x) {
    let bi = -1, bd = Infinity; rows.forEach((r, i) => { const d = Math.abs(r.x - x); if (d < bd) { bd = d; bi = i; } });
    if (bi < 0 || bd > tolOf(specsOf())) return;
    const tr = document.querySelector(`#anLower tr[data-r="${bi}"]`); if (!tr) return;
    tr.scrollIntoView({ block: 'nearest' }); tr.classList.add('flash'); setTimeout(() => tr.classList.remove('flash'), 900);
  }

  // ---------- čtení u kurzoru ----------
  function readout(h) {
    const box = $('anRead'); if (!box) return;
    if (!h) { box.innerHTML = `<span class="hint">${__('Hover over a band. Key')} <b>D</b> ${__('= add band to discussion.')}</span>`; return; }
    const list = specsOf(); const tol = tolOf(list);
    const r = list.map((s) => {
      if (h.x < s.x[0] || h.x > s.x[s.x.length - 1]) return null;
      const pk = peaksOf(s); let best = null, bd = Infinity;
      for (const p of pk) { const d = Math.abs(p.x - h.x); if (d < bd) { bd = d; best = p; } }
      return { s, p: best && bd <= tol ? best : null };
    }).filter(Boolean);
    const ref = (r.find((q) => q.p) || {}).p;
    hoverInfo = { x: h.x, ref: ref ? ref.x : h.x };
    box.innerHTML = r.slice(0, 15).map((q) => `<div><span><i style="background:${q.s.color}"></i>${esc(q.s.name)}</span><b>${q.p ? fmt(q.p.x, 1) + (ref && q.p !== ref ? ` <span class="hint">Δ ${q.p.x - ref.x >= 0 ? '+' : ''}${fmt(q.p.x - ref.x, 1)}</span>` : '') : '<span class="hint">—</span>'}</b></div>`).join('');
    $('cursorRead').textContent = h.snap ? `x = ${fmt(h.snap.x, 2)}  y = ${M.fmt(h.snap.y, 4)}` : `x = ${fmt(h.x, 1)}`;
  }

  // ======================= ODEČET =======================
  function subPair() {
    const list = specsOf().length > 1 ? specsOf() : S.spectra;
    let a = ST.get(A.sub.aId), b = ST.get(A.sub.bId);
    if (!a || !list.includes(a)) a = ST.active() && list.includes(ST.active()) ? ST.active() : list[list.length - 1];
    if (!b || b === a || !list.includes(b)) b = list.find((s) => s !== a);
    A.sub.aId = a && a.id; A.sub.bId = b && b.id;
    return { a, b, list };
  }
  function drawSubtract(reset) {
    const { a, b } = subPair(); if (!a || !b) return;
    const k = A.sub.k, c0 = A.sub.c || 0;
    const bk = { x: b.x, y: b.y.map((v) => v * k + c0) };
    const regions = A.sub.range ? [{ a: A.sub.range[0], b: A.sub.range[1], fill: 'rgba(47,111,222,.08)', label: __('range for auto k') }] : [];
    main.set({ series: [{ x: a.x, y: a.y, color: a.color, width: 1.4 }, { x: bk.x, y: bk.y, color: b.color, width: 1.2, dash: true }], dots: [], regions, marks: discMarks(), xUnit: a.xUnit, yLabel: ST.unitYLabel(a), keepView: !reset, zero: false, xRange: null });
    let d = null; try { d = B.difference(a, b, k); if (c0) d.y = d.y.map((v) => v - c0); } catch (e) { d = null; }
    if (lower && d) lower.set({ xTitle: null, series: [{ x: d.x, y: d.y, color: '#1d2330', width: 1.3 }], dots: [], marks: discMarks(), xUnit: a.xUnit, yLabel: __('difference'), keepView: true, zero: true, xRange: null });
    if (lower && main.view) lower.setView(main.view); else if (lower) lower.setView(null);
    const lg = $('anLegend'); if (lg) lg.innerHTML = `<div><i style="background:${a.color}"></i>A: ${esc(a.name)}</div><div><i style="background:${b.color};opacity:.7"></i>${fmt(k, 3)} × B${c0 ? ` ${c0 > 0 ? '+' : '−'} ${M.fmt(Math.abs(c0), 3)}` : ''}: ${esc(b.name)}</div>`;
  }
  function keepDifference() {
    const { a, b } = subPair(); if (!a || !b) return;
    const d = B.difference(a, b, A.sub.k); const c0 = A.sub.c || 0; if (c0) d.y = d.y.map((v) => v - c0);
    const xs = [], ys = []; for (let i = 0; i < d.x.length; i++) if (Number.isFinite(d.y[i])) { xs.push(d.x[i]); ys.push(d.y[i]); }
    const kk = fmt(A.sub.k, 3);
    const s = SS.makeSpectrum({ name: `${a.name} − ${kk === '1' ? '' : kk + '·'}${b.name}`, x: xs, y: ys, xUnit: a.xUnit, yUnit: a.yUnit, source: __('difference spectrum'), meta: { Origin: `${a.name} − (${kk} × ${b.name}${c0 ? ` ${c0 > 0 ? '+' : '−'} ${M.fmt(Math.abs(c0), 4)}` : ''})` } });
    s.derived = { op: 'sub', a: a.name, b: b.name, k: A.sub.k, c: c0 || undefined }; s.ready = true;
    s.sample = { name: s.name };
    const prev = Array.from(S.selected);
    ST.addSpectra([s], __('Difference spectrum'));
    S.selected = new Set(prev.concat(s.id)); S.activeId = a.id; S.module = 'analysis';
    ST.emit('all');
    ST.toast(`${__('Difference spectrum “')}${s.name}${__('” added to the set.')}`, 'ok');
  }

  // ======================= ROZKLAD PÁSŮ =======================
  const COMP = ['#2f6fde', '#d0452f', '#1f9d6a', '#b7791f', '#7a4fd0', '#0f8ca8', '#c2417f', '#5b6475', '#6b8e23', '#8b5a2b'];
  function decSpec() {
    let s = ST.get(A.dec.id);
    if (!s) s = ST.active() || specsOf()[0];
    A.dec.id = s && s.id; return s;
  }
  function auxCurve(s) {
    const d = A.dec; if (!d.range) return null;
    try { return d.aux === 'fsd' ? B.fsd(s.x, s.y, d.range[0], d.range[1], d.gamma, d.K) : B.secondDeriv(s.x, s.y, d.range[0], d.range[1], d.gamma); } catch (e) { return null; }
  }
  function findPositions(s) {
    const d = A.dec, c = auxCurve(s); if (!c) return;
    const yy = d.aux === 'fsd' ? c.y.map((v, i) => v - (c.y[0] + (c.y[c.y.length - 1] - c.y[0]) * i / (c.y.length - 1))) : c.y;
    d.positions = B.positions(c.x, yy, 0.05, d.gamma * 0.4);
    d.result = null;
  }
  function edgeLine(s, a, b) {
    const ya = M.interpAt(s.x, s.y, a), yb = M.interpAt(s.x, s.y, b);
    return (x) => ya + (yb - ya) * (x - a) / (b - a);
  }
  function buildModel(s, positions, range) {
    const d = A.dec; const [a, b] = range; const zero = d.bl === 'zero'; const line = zero ? () => 0 : edgeLine(s, a, b); // zero: components sit on y = 0 (absorbance), not on a line between the range ends
    const step = Math.abs(M.typicalStep(s.x)) || 1;
    const peaks = positions.map((c) => {
      const pk = F.peakFromClick(s.x, s.y, c, range, d.shape, false, line);
      if (!(pk.h > 0)) pk.h = Math.max(1e-6, M.interpAt(s.x, s.y, c) - line(c));
      pk.w = M.clamp(pk.w, 3 * step, (b - a) / 3);
      pk.bounds = { w: [2 * step, (b - a) / 2] };
      if (d.hold > 0) pk.bounds.c = [c - d.hold, c + d.hold]; else pk.fix = { c: true };
      return pk;
    });
    const xc = (a + b) / 2;
    return { peaks, bg: zero ? { type: 'none', b: [] } : { type: 'linear', b: [line(xc), (line(b) - line(a)) / (b - a)] }, range: [a, b] };
  }
  function runFit(s, positions) {
    const d = A.dec; if (!d.range || !positions.length) return null;
    const model = buildModel(s, positions, d.range);
    const r = F.run(model, { x: s.x, y: s.y }, { maxIter: 300 });
    r.rev = s.rev; r.sid = s.id; r.range = d.range.slice();
    return r;
  }
  function fitTableHTML(r, amide) {
    const ord = r.peaks.map((p, k) => k).sort((p, q) => r.peaks[q].vals.c - r.peaks[p].vals.c);
    let h = `<table class="ftable"><thead><tr><th></th><th>${__('position')}</th><th>FWHM</th><th>${__('share')}</th>${amide ? `<th class="l">${__('assignment')}</th>` : ''}</tr></thead><tbody>`;
    for (const k of ord) {
      const p = r.peaks[k];
      h += `<tr><td class="l"><i style="background:${COMP[k % COMP.length]}"></i></td><td title="± ${fmt(p.se.c, 1)}">${fmt(p.vals.c, 1)}</td><td>${fmt(p.fwhm, 1)}</td><td><b>${fmt(p.areaPct, 1)} %</b></td>${amide ? `<td class="l hint">${esc(B.amideI(p.vals.c))}</td>` : ''}</tr>`;
    }
    return h + `</tbody></table><div class="hint" style="margin-top:4px">R² ${fmt(r.stats.R2, 4)} · RMSE ${M.fmt(r.stats.rmse, 3)} · ${r.peaks.length} ${__('components')}</div>`;
  }
  function fitTSV(r, name) {
    const ord = r.peaks.map((p, k) => k).sort((p, q) => r.peaks[q].vals.c - r.peaks[p].vals.c);
    const amide = B.isAmideRegion(r.range[0], r.range[1]);
    return [`${__('Sample\tPosition\t±\tFWHM\tArea\tShare %')}${amide ? __('\tAssignment') : ''}`].concat(ord.map((k) => { const p = r.peaks[k]; return [name, fmt(p.vals.c, 1), fmt(p.se.c, 1), fmt(p.fwhm, 1), M.fmt(p.area, 4), fmt(p.areaPct, 1)].concat(amide ? [B.amideI(p.vals.c)] : []).join('\t'); })).join('\n');
  }
  function drawDeconv(reset) {
    const s = decSpec(); if (!s) return; const d = A.dec;
    const series = [{ x: s.x, y: s.y, color: s.color, width: 1.5 }];
    const r = d.result && d.result.sid === s.id ? d.result : null;
    if (r) {
      r.comps.forEach((c, k) => series.push({ x: r.x, y: c.map((v, i) => v + r.bg[i]), fillTo: r.bg, fill: COMP[k % COMP.length] + '33', color: COMP[k % COMP.length], width: 1 }));
      series.push({ x: r.x, y: r.fitY, color: '#1d2330', width: 1.2, dash: true });
      series.push({ x: r.x, y: r.bg, color: '#9aa3b2', width: 1, dash: true });
    }
    const marks = d.positions.map((c) => ({ x: c, color: '#7a4fd0', label: fmt(c, 0), alpha: 0.8 }));
    const regions = d.range ? [] : [];
    main.set({ series, dots: [], regions, marks, xUnit: s.xUnit, yLabel: ST.unitYLabel(s), keepView: !reset, zero: false, xRange: d.range ? [d.range[0] - (d.range[1] - d.range[0]) * 0.08, d.range[1] + (d.range[1] - d.range[0]) * 0.08] : null });
    if (reset && d.range) main.setView(null);
    if (!lower) return;
    if (d.lower === 'resid' && r) {
      lower.set({ series: [{ x: r.x, y: r.resid, color: '#d0452f', width: 1.1 }], marks, dots: [], xUnit: s.xUnit, yLabel: __('residuals'), zero: true, keepView: true, xRange: main.xFixed });
      $('anLowerHead').textContent = __('Fit residuals');
    } else {
      const c = auxCurve(s);
      lower.set({ series: c ? [{ x: c.x, y: c.y, color: '#7a4fd0', width: 1.3 }] : [], marks, dots: [], xUnit: s.xUnit, yLabel: d.aux === 'fsd' ? 'FSD' : __('−2nd derivative'), zero: false, keepView: true, xRange: main.xFixed });
      $('anLowerHead').textContent = d.aux === 'fsd' ? `FSD (γ ${d.gamma}, k ${d.K}) – ${__('positions only, not quantities')}` : __('−2nd derivative – positions only, not quantities');
    }
    lower.setView(main.view);
    const lg = $('anLegend'); if (lg) lg.innerHTML = `<div><i style="background:${s.color}"></i>${esc(s.name)}</div>`;
  }

  // ======================= PRAVÝ PANEL =======================
  function rightCompare(el) {
    const list = specsOf();
    const lvlAuto = A.level == null;
    let h = `<div class="sec"><h3>${__('At cursor')}</h3><div class="readout" id="anRead"></div></div>
      <div class="sec"><h3>${__('Peaks')}</h3>
        <div class="field"><label>${__('Threshold')} <b id="lvV">${lvlAuto ? 'auto' : A.level + ' %'}</b></label><input type="range" id="lv" min="1" max="40" step="1" value="${lvlAuto ? 5 : A.level}"></div>
        <div class="row"><label><input type="checkbox" id="lvA" ${lvlAuto ? 'checked' : ''}> ${__('automatic (6× noise)')}</label><label><input type="checkbox" id="shC" ${A.shoulders ? 'checked' : ''}> ${__('shoulders')}</label></div>
        <div class="field"><label>${__('Matching tolerance')} <b id="tlV">${+tolOf(list).toPrecision(2)} ${ux(xUnitOf(list))}</b></label><input type="range" id="tl" min="${B.defaultTol(xUnitOf(list)) / 6}" max="${B.defaultTol(xUnitOf(list)) * 2.5}" step="${B.defaultTol(xUnitOf(list)) / 12}" value="${tolOf(list)}"></div>
        <div class="row"><label><input type="checkbox" id="ocC" ${A.onlyChanges ? 'checked' : ''}> ${__('changes only in table')}</label><button id="btCopy" title="${__('Band table to clipboard (Excel, Word)')}">${__('Copy table')}</button></div>
      </div>`;
    h += discSection();
    el.innerHTML = h; readout(null);
    $('lv').addEventListener('input', (e) => { A.level = +e.target.value; $('lvA').checked = false; $('lvV').textContent = A.level + ' %'; refresh(); });
    $('lvA').addEventListener('change', (e) => { A.level = e.target.checked ? null : +$('lv').value; $('lvV').textContent = A.level == null ? 'auto' : A.level + ' %'; refresh(); });
    $('shC').addEventListener('change', (e) => { A.shoulders = e.target.checked; refresh(); });
    $('tl').addEventListener('input', (e) => { const u = xUnitOf(list); (A.tolBy = A.tolBy || {})[u] = +e.target.value; $('tlV').textContent = `${+A.tolBy[u].toPrecision(2)} ${ux(u)}`; refresh(); });
    $('ocC').addEventListener('change', (e) => { A.onlyChanges = e.target.checked; renderTable(); });
    $('btCopy').addEventListener('click', () => {
      computeRows();
      const kindTxt = (r) => ({ shift: __('shift') + ' ' + fmt(r.dx, 1), new: __('new'), gone: __('missing'), int: __('intensity ×') + fmt(r.ratio, 2), same: '' })[r.kind];
      const head = [__('Band'), __('Change')].concat(list.map((s) => s.name)).join('\t');
      const lines = rows.map((r) => [fmt(r.x, 1), kindTxt(r)].concat(r.cells.map((c) => (!c || c.out ? '' : c.weak ? '(' + fmt(c.x, 1) + ')' : fmt(c.x, 1)))).join('\t'));
      navigator.clipboard.writeText([head].concat(lines).join('\n')).then(() => ST.toast(__('Band table copied.'), 'ok'));
    });
    bindDisc(el);
  }
  function discSection() {
    let h = `<div class="sec"><h3>${__('Bands for discussion')}<span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">${discVis().length || ''}</span></h3>`;
    if (!discVis().length) h += `<p class="hint">${__('Star in the table or key')} <b>D</b> ${__('over a band. In Figure they become labels.')}</p>`;
    else h += discVis().map((d) => `<div class="disc-item" data-id="${d.id}"><input data-f="label" value="${esc(d.label)}" title="${__('Label')} (${__('position')} ${fmt(d.x, 1)})"><input data-f="note" value="${esc(d.note || '')}" placeholder="${__('assignment, e.g. ν(C=O)')}"><button class="ghost icon sm asg${d.atoms && d.atoms.length ? ' on' : ''}" data-asg="${d.id}" title="${d.atoms && d.atoms.length ? __('Assigned to ') + d.atoms.length + __(' atoms – edit') : __('Assign to atoms in the structure (suggestions by group)')}">⚛${d.atoms && d.atoms.length ? d.atoms.length : ''}</button><button class="ghost icon sm" data-del="${d.id}" title="${__('Remove')}">✕</button></div>`).join('')
      + `<div class="row" style="margin-top:6px"><button id="discCopy">${__('Copy table')}</button></div>`;
    return h + '</div>';
  }
  function bindDisc(el) {
    el.querySelectorAll('.disc-item input').forEach((inp) => inp.addEventListener('change', () => {
      const d = S.discuss.find((q) => q.id === inp.closest('.disc-item').dataset.id); if (!d) return;
      ST.pushUndo(__('Edit discussion band')); d[inp.dataset.f] = inp.value; ST.autosave(); redrawMain();
    }));
    // assignment to atoms of the structure: vibrational spectra only (IR, Raman)
    if (!specsOf().some((q) => ST.isIR(q) || ST.isRaman(q))) el.querySelectorAll('[data-asg]').forEach((b) => b.remove());
    el.querySelectorAll('[data-asg]').forEach((b) => b.addEventListener('click', () => { const d = S.discuss.find((q) => q.id === b.dataset.asg); if (d) ST.assignDialog(d, specsOf()); }));
    el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { ST.pushUndo(__('Remove band from discussion')); S.discuss = S.discuss.filter((q) => q.id !== b.dataset.del); ST.emit('analysis'); }));
    const cp = $('discCopy'); if (cp) cp.addEventListener('click', () => {
      const list = specsOf(); const tol = tolOf(list);
      const head = [__('Band'), __('Label'), __('Assignment')].concat(list.map((s) => s.name)).join('\t');
      const lines = discVis().map((d) => [fmt(d.x, 1), d.label, d.note || ''].concat(list.map((s) => { const p = peaksOf(s).reduce((b, q) => (Math.abs(q.x - d.x) < (b ? Math.abs(b.x - d.x) : tol + 1e-9) ? q : b), null); return p ? fmt(p.x, 1) : ''; })).join('\t'));
      navigator.clipboard.writeText([head].concat(lines).join('\n')).then(() => ST.toast(__('Table copied – paste into Word or Excel.'), 'ok'));
    });
  }
  function rightSubtract(el) {
    const { a, b, list } = subPair();
    if (!a || !b) { el.innerHTML = `<div class="sec"><h3>${__('Subtraction')}</h3><p class="hint">${__('You need at least two spectra.')}</p></div>`; return; }
    const opts = (sel) => list.map((s) => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
    const kmax = Math.max(2, Math.ceil(A.sub.k * 2 * 10) / 10);
    let bmax = 0; for (const v of b.y) if (Number.isFinite(v) && Math.abs(v) > bmax) bmax = Math.abs(v);
    const cMax = +(bmax || 1).toPrecision(2), cStep = +(cMax / 500).toPrecision(1);
    el.innerHTML = `<div class="sec"><h3>${__('Subtraction A − (k · B + c)')}</h3>
      <div class="field"><label>${__('A (e.g. after reaction)')}</label><select id="sbA" style="width:100%">${opts(a.id)}</select></div>
      <div class="field"><label>${__('B (e.g. before reaction)')}</label><select id="sbB" style="width:100%">${opts(b.id)}</select></div>
      <div class="row"><button id="sbSw">${__('⇅ Swap')}</button></div>
      <div class="field"><label>${__('Factor k')} <b><input type="number" id="sbKn" value="${(+A.sub.k).toFixed(4)}" step="0.001" style="width:80px"></b></label><input type="range" id="sbK" min="0" max="${kmax}" step="0.001" value="${A.sub.k}"></div>
      <div class="field"><label title="${__('Shifts B up or down without scaling: A − (k·B + c)')}">${__('Offset c')} <b><input type="number" id="sbCn" value="${+(A.sub.c || 0).toPrecision(4)}" step="${cStep}" style="width:80px"></b></label><input type="range" id="sbC" min="${-cMax}" max="${cMax}" step="${cStep}" value="${A.sub.c || 0}"></div>
      <div class="row"><button id="sbAuto" title="${__('Least squares over the whole overlap')}">Auto</button><button id="sbAutoR" title="${__('Least squares only in a range where nothing changes')}">${__('Auto in range…')}</button><button id="sbNull" title="${__('k such that the chosen band of B vanishes in the difference')}">${__('Null a band…')}</button></div>
      ${A.sub.range ? `<p class="hint">${__('Auto from range')} ${fmt(A.sub.range[0], 0)}–${fmt(A.sub.range[1], 0)} <button class="ghost sm" id="sbRx">${__('clear')}</button></p>` : ''}
      <div class="row" style="margin-top:10px"><button class="primary" id="sbKeep">${__('Keep as spectrum')}</button></div>
      <p class="hint">${__('The difference is shown below, live. Positive bands appeared in A, negative ones disappeared.')}</p></div>` + discSection();
    $('sbA').addEventListener('change', (e) => { A.sub.aId = e.target.value; refresh(true); });
    $('sbB').addEventListener('change', (e) => { A.sub.bId = e.target.value; refresh(true); });
    $('sbSw').addEventListener('click', () => { const t = A.sub.aId; A.sub.aId = A.sub.bId; A.sub.bId = t; refresh(true); });
    const setK = (k, rerender) => { A.sub.k = k; $('sbKn').value = (+k).toFixed(4); drawSubtract(false); if (rerender) rightSubtract(el); };
    $('sbK').addEventListener('input', (e) => setK(+e.target.value));
    $('sbC').addEventListener('input', (e) => { A.sub.c = +e.target.value; $('sbCn').value = +A.sub.c.toPrecision(4); drawSubtract(false); });
    $('sbCn').addEventListener('change', (e) => { A.sub.c = +e.target.value || 0; $('sbC').value = A.sub.c; drawSubtract(false); });
    $('sbKn').addEventListener('change', (e) => setK(+e.target.value || 0, true));
    $('sbAuto').addEventListener('click', () => { A.sub.range = null; setK(B.subFactor(a, b, null), true); });
    $('sbAutoR').addEventListener('click', () => main.pickRange(__('Drag over a range where the spectra should not differ'), (x0, x1) => { A.sub.range = [x0, x1]; setK(B.subFactor(a, b, [x0, x1]), true); }));
    $('sbNull').addEventListener('click', () => main.pickRange(__('Drag over the band that should vanish in the difference'), (x0, x1) => {
      const ha = ST.bandValue(a.x, a.y, x0, x1, 'height'), hb = ST.bandValue(b.x, b.y, x0, x1, 'height');
      if (!(hb > 0)) return ST.toast(__('No band of B here.'), 'err');
      setK(ha / hb, true);
    }));
    if ($('sbRx')) $('sbRx').addEventListener('click', () => { A.sub.range = null; rightSubtract(el); drawSubtract(false); });
    $('sbKeep').addEventListener('click', keepDifference);
    bindDisc(el);
  }
  function rightDeconv(el) {
    const s = decSpec(); const d = A.dec;
    if (!s) { el.innerHTML = `<div class="sec"><p class="hint">${__('No spectrum.')}</p></div>`; return; }
    const isIR = ST.isIR(s);
    const r = d.result && d.result.sid === s.id ? d.result : null;
    const stale = r && r.rev !== s.rev;
    const amide = d.range && B.isAmideRegion(d.range[0], d.range[1]);
    let h = `<div class="sec"><h3>${__('1 · Region')}</h3>
      <div class="field"><select id="dcS" style="width:100%">${specsOf().map((q) => `<option value="${q.id}" ${q.id === s.id ? 'selected' : ''}>${esc(q.name)}</option>`).join('')}</select></div>
      <div class="row"><input type="number" id="dcA" value="${d.range ? Math.round(d.range[0]) : ''}" style="width:70px" placeholder="${__('from')}"> – <input type="number" id="dcB" value="${d.range ? Math.round(d.range[1]) : ''}" style="width:70px" placeholder="${__('to')}"><button id="dcPick">${__('select in chart')}</button></div>
      ${isIR ? '<div class="row" style="margin-top:6px"><button class="ghost sm" data-pr="1600,1700">' + __('amide I') + '</button><button class="ghost sm" data-pr="1500,1580">' + __('amide II') + '</button><button class="ghost sm" data-pr="1680,1800">C=O</button><button class="ghost sm" data-pr="2800,3020">C–H</button></div>' : ''}
    </div>`;
    if (d.range) {
      h += `<div class="sec"><h3>${__('2 · Band positions')}</h3>
        <div class="seg" style="margin-bottom:6px"><button data-aux="fsd" class="${d.aux === 'fsd' ? 'on' : ''}">FSD</button><button data-aux="d2" class="${d.aux === 'd2' ? 'on' : ''}">${__('2nd derivative')}</button></div>
        <div class="field"><label>${__('Band width γ')} <b id="gmV">${d.gamma}</b></label><input type="range" id="gm" min="4" max="40" step="1" value="${d.gamma}"></div>
        ${d.aux === 'fsd' ? `<div class="field"><label>${__('Narrowing k')} <b id="kkV">${d.K}</b></label><input type="range" id="kk" min="1.2" max="3.5" step="0.1" value="${d.K}"></div>` : ''}
        <div class="chips" id="dcPos">${d.positions.map((c, i) => `<span class="chip">${fmt(c, 1)}<button data-rm="${i}" title="${__('Remove')}">✕</button></span>`).join('') || `<span class="hint">${__('none')}</span>`}</div>
        <p class="hint">${__('Click in the upper chart to add a position. The helper curve only serves to find positions, not for quantities.')}</p>
        <div class="row"><button id="dcFind">${__('Find again')}</button></div></div>`;
      h += `<div class="sec"><h3>3 · Fit</h3>
        <div class="row"><select id="dcSh">${[['gauss', 'Gauss'], ['lorentz', 'Lorentz'], ['pv', 'pseudo-Voigt']].map(([k, l]) => `<option value="${k}" ${d.shape === k ? 'selected' : ''}>${l}</option>`).join('')}</select><select id="dcBl" title="${__('Baseline under the components')}"><option value="linear" ${d.bl !== 'zero' ? 'selected' : ''}>${__('baseline: line between range ends')}</option><option value="zero" ${d.bl === 'zero' ? 'selected' : ''}>${__('baseline: zero (y = 0)')}</option></select>
          <span class="hint">${__('positions ±')}</span><input type="number" id="dcH" value="${d.hold}" min="0" step="1" style="width:50px"><span class="hint">${ux(s.xUnit)}</span></div>
        <div class="row" style="margin-top:6px"><button class="primary" id="dcFit" ${d.positions.length ? '' : 'disabled'}>${__('Fit')} (${d.positions.length})</button><button id="dcAuto" title="${__('Adds and removes components automatically based on residuals and the BIC criterion')}">${__('Number of components automatically')}</button></div>
        ${stale ? `<div class="note warn">${__('Data changed in Preparation – the fit is outdated, run it again.')}</div>` : ''}
        ${r ? fitTableHTML(r, amide) : ''}
        ${r && amide ? `<p class="hint">${__('The amide I assignment is indicative (H₂O; in D₂O positions are lower).')}</p>` : ''}
        ${r ? `<div class="seg" style="margin-top:6px"><button data-low="aux" class="${d.lower !== 'resid' ? 'on' : ''}">${__('below: helper curve')}</button><button data-low="resid" class="${d.lower === 'resid' ? 'on' : ''}">${__('below: residuals')}</button></div>` : ''}
      </div>`;
      if (r) h += `<div class="sec"><h3>${__('4 · Use')}</h3><div class="row"><button id="dcCopy">${__('Copy table')}</button><button id="dcDisc">${__('Positions → discussion')}</button></div>
        ${specsOf().length > 1 ? `<div class="row" style="margin-top:6px"><button id="dcAll">${__('Same decomposition on all')} ${specsOf().length}</button></div>` : ''}</div>`;
    } else h += `<div class="sec"><p class="hint">${__('Choose a region with overlapping bands – by dragging in the chart or a preset. Typically amide I in proteins.')}</p></div>`;
    el.innerHTML = h;
    // vazby
    $('dcS').addEventListener('change', (e) => { A.dec.id = e.target.value; A.dec.result = null; if (A.dec.range && A.dec.auto) findPositions(decSpec()); refresh(true); });
    const setRange = (a, b) => { A.dec.range = [Math.min(a, b), Math.max(a, b)]; findPositions(s); refresh(true); };
    $('dcPick').addEventListener('click', () => { main.set({ xRange: null }); main.pickRange(__('Drag over a region with overlapping bands'), setRange); });
    const ab = () => { const a = +$('dcA').value, b = +$('dcB').value; if (a && b && a !== b) setRange(a, b); };
    $('dcA').addEventListener('change', ab); $('dcB').addEventListener('change', ab);
    el.querySelectorAll('[data-pr]').forEach((b) => b.addEventListener('click', () => { const [a, c] = b.dataset.pr.split(',').map(Number); setRange(a, c); }));
    if (!d.range) return;
    el.querySelectorAll('[data-aux]').forEach((b) => b.addEventListener('click', () => { A.dec.aux = b.dataset.aux; A.dec.lower = 'aux'; findPositions(s); refresh(); }));
    $('gm').addEventListener('input', (e) => { A.dec.gamma = +e.target.value; $('gmV').textContent = A.dec.gamma; findPositions(s); drawDeconv(false); updChips(el, s); });
    $('gm').addEventListener('change', () => rightDeconv(el));
    if ($('kk')) { $('kk').addEventListener('input', (e) => { A.dec.K = +e.target.value; $('kkV').textContent = A.dec.K; findPositions(s); drawDeconv(false); updChips(el, s); }); $('kk').addEventListener('change', () => rightDeconv(el)); }
    $('dcPos').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (!b) return; A.dec.positions.splice(+b.dataset.rm, 1); A.dec.result = null; refresh(); });
    $('dcFind').addEventListener('click', () => { findPositions(s); refresh(); });
    $('dcSh').addEventListener('change', (e) => { A.dec.shape = e.target.value; });
    $('dcBl').addEventListener('change', (e) => { A.dec.bl = e.target.value; A.dec.result = null; refresh(); });
    $('dcH').addEventListener('change', (e) => { A.dec.hold = Math.max(0, +e.target.value || 0); });
    $('dcFit').addEventListener('click', () => {
      try { A.dec.result = runFit(s, A.dec.positions); A.dec.lower = 'aux'; ST.status(`Fit: ${A.dec.result.peaks.length} ${__('components, R²')} ${fmt(A.dec.result.stats.R2, 4)}.`); }
      catch (e) { ST.toast(__('Fit failed: ') + ST.errT(e.message), 'err'); }
      refresh();
    });
    $('dcAuto').addEventListener('click', () => {
      try {
        const start = d.positions.length ? d.positions : [(d.range[0] + d.range[1]) / 2];
        const m0 = buildModel(s, start, d.range);
        const best = F.autoFit(m0, { x: s.x, y: s.y }, { maxIter: 200 });
        const pos = best.model.peaks.map((p) => Math.round(p.c * 10) / 10).sort((a, b) => a - b);
        A.dec.positions = pos; A.dec.result = runFit(s, pos); A.dec.lower = 'resid';
        ST.status(`${__('Automatic:')} ${pos.length} ${__('components, R²')} ${fmt(A.dec.result.stats.R2, 4)}.`);
      } catch (e) { ST.toast(__('Automatic fit failed: ') + ST.errT(e.message), 'err'); }
      refresh();
    });
    el.querySelectorAll('[data-low]').forEach((b) => b.addEventListener('click', () => { A.dec.lower = b.dataset.low; refresh(); }));
    if ($('dcCopy')) $('dcCopy').addEventListener('click', () => navigator.clipboard.writeText(fitTSV(r, s.name)).then(() => ST.toast(__('Table copied.'), 'ok')));
    if ($('dcDisc')) $('dcDisc').addEventListener('click', () => {
      ST.pushUndo(__('Fit positions to discussion'));
      for (const p of r.peaks) { const c = p.vals.c; if (!discAt(c, 2)) S.discuss.push({ id: SS.uid(), u: discU(), x: Math.round(c * 10) / 10, label: String(Math.round(c)), note: amideNote(c) }); }
      S.discuss.sort((p, q) => q.x - p.x); ST.emit('analysis');
    });
    if ($('dcAll')) $('dcAll').addEventListener('click', () => fitAll(r));
  }
  const amideNote = (c) => (A.dec.range && B.isAmideRegion(A.dec.range[0], A.dec.range[1]) ? B.amideI(c) : '');
  function updChips(el, s) { const ch = $('dcPos'); if (ch) ch.innerHTML = A.dec.positions.map((c, i) => `<span class="chip">${fmt(c, 1)}<button data-rm="${i}">✕</button></span>`).join('') || `<span class="hint">${__('none')}</span>`; }
  function fitAll(r0) {
    const pos = r0.peaks.map((p) => p.vals.c).sort((a, b) => b - a);
    const res = [];
    for (const s of specsOf()) { try { res.push({ s, r: runFit(s, pos) }); } catch (e) { res.push({ s, err: ST.errT(e.message) }); } }
    const amide = B.isAmideRegion(r0.range[0], r0.range[1]);
    const head = `<tr><th class="l">${__('sample')}</th>${pos.map((c) => `<th>${fmt(c, 0)}${amide ? `<br><span class="hint">${esc(B.amideI(c))}</span>` : ''}</th>`).join('')}<th>R²</th></tr>`;
    const near = (r, c) => r.peaks.reduce((b, p) => (!b || Math.abs(p.vals.c - c) < Math.abs(b.vals.c - c) ? p : b), null);
    const body = res.map(({ s, r, err }) => `<tr><td class="l"><i style="background:${s.color}"></i> ${esc(s.name)}</td>${err ? `<td colspan="${pos.length + 1}" class="l" style="color:var(--bad)">${esc(err)}</td>` : pos.map((c) => { const p = near(r, c); return `<td title="${__('position')} ${fmt(p.vals.c, 1)}">${fmt(p.areaPct, 1)} %</td>`; }).join('') + `<td>${fmt(r.stats.R2, 3)}</td>`}</tr>`).join('');
    const tsv = [__('Sample\t') + pos.map((c) => fmt(c, 0)).join('\t') + '\tR²'].concat(res.filter((q) => q.r).map(({ s, r }) => [s.name].concat(pos.map((c) => fmt(near(r, c).areaPct, 1)), [fmt(r.stats.R2, 4)]).join('\t'))).join('\n');
    $('dialogBody').innerHTML = `<h2>${__('Decomposition on all samples – area shares')}</h2><p class="muted">${__('Same starting positions (±')}${A.dec.hold} ${ux(xUnitOf(specsOf()))}), ${__('shape')} ${A.dec.shape}, ${__('region')} ${fmt(r0.range[0], 0)}–${fmt(r0.range[1], 0)}.</p><div style="overflow:auto;max-height:55vh"><table class="ftable">${head}${body}</table></div><div class="btns"><button id="faCopy">${__('Copy table')}</button><button class="primary" data-close>${__('Close')}</button></div>`;
    $('dialog').hidden = false;
    $('faCopy').addEventListener('click', () => navigator.clipboard.writeText(tsv).then(() => ST.toast(__('Table copied.'), 'ok')));
  }

  // ======================= MODUL =======================
  function redrawMain(reset) {
    if (!main) return;
    if (A.tool === 'compare') drawCompare(reset); else if (A.tool === 'subtract') drawSubtract(reset); else if (A.tool === 'measure') ST.measureTool.draw(mctx(), reset); else if (A.tool === 'nmr') ST.nmrTool.draw(mctx(), reset); else if (A.tool === 'gcms') ST.gcTool.draw(mctx(), reset); else if (A.tool === 'pda') ST.pdaTool.draw(mctx(), reset); else drawDeconv(reset);
  }
  const mctx = () => ({ main, lower, specsOf, refresh });
  function refresh(reset) {
    redrawMain(reset);
    if (A.tool === 'compare') renderTable();
    const r = $('right'); if (r) ST.modules.analysis.right(r);
  }
  function setupWork(el) {
    if (main) { main.destroy(); main = null; } if (lower) { lower.destroy(); lower = null; }
    if (!S.spectra.length) { el.innerHTML = `<div class="empty-work"><h2>${__('Analysis')}</h2><div>${__('Load and prepare spectra in the Preparation module first.')}</div><div class="btns"><button data-cmd="demo">${__('Sample data')}</button></div></div>`; return; }
    fitTool(); A.toolChanged = false;
    const tbl = A.tool === 'compare' || A.tool === 'gcms' || A.tool === 'pda'; // lower panel is HTML (table / mass spectrum), not a chart
    el.innerHTML = `<div class="an-wrap"><div class="an-main"><div id="anChart"></div><div class="chart-legend" id="anLegend"></div></div><div class="an-lower${tbl ? ' tbl' : ''}" id="anLower">${tbl ? '' : '<div class="lower-head" id="anLowerHead"></div><div id="anLowerChart"></div>'}</div></div>`;
    main = new ST.Chart($('anChart'), {
      onHover: (h) => { if (A.tool === 'compare') readout(h); else $('cursorRead').textContent = h ? `x = ${h.snap ? fmt(h.snap.x, 2) : fmt(h.x, 1)}  y = ${M.fmt(h.snap ? h.snap.y : h.y, 4)}` : ''; A.hoverX = h ? h.x : null; },
      onClick: (p) => {
        if (A.tool === 'compare') flashRow(p.x);
        if (A.tool === 'nmr') ST.nmrTool.click(p, mctx());
        if (A.tool === 'gcms') ST.gcTool.click(p, mctx());
        if (A.tool === 'pda') ST.pdaTool.click(p, mctx());
        if (A.tool === 'deconv' && A.dec.range && p.x > A.dec.range[0] && p.x < A.dec.range[1]) { A.dec.positions.push(Math.round(p.x * 10) / 10); A.dec.positions.sort((a, b) => a - b); A.dec.result = null; refresh(); }
      },
      onView: sync('main'),
    });
    ST.anChart = main;
    if (!tbl) lower = new ST.Chart($('anLowerChart'), { onView: sync('lower'), onHover: (h) => { $('cursorRead').textContent = h ? `x = ${h.snap ? fmt(h.snap.x, 2) : fmt(h.x, 1)}  y = ${M.fmt(h.snap ? h.snap.y : h.y, 4)}` : ''; } });
    if (A.tool === 'deconv') { const s = decSpec(); if (s && A.dec.range && !A.dec.positions.length) findPositions(s); }
    redrawMain(true);
    if (A.tool === 'compare') renderTable();
  }

  ST.modules = ST.modules || {};
  ST.modules.analysis = {
    workbar(el) {
      fitTool();
      const n = specsOf().length;
      el.innerHTML = `<span class="title">${__('Analysis')}</span><div class="seg">${TOOLS()[A.kind].map(([k, l]) => `<button data-tool="${k}" class="${A.tool === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${A.tool === 'compare' ? `<div class="seg"><button data-st="0" class="${A.stack ? '' : 'on'}">${__('Overlay')}</button><button data-st="1" class="${A.stack ? 'on' : ''}">${__('Stacked')}</button></div><label class="hint"><input type="checkbox" id="pkT" ${A.showPeaks ? 'checked' : ''}> ${__('peak markers')}</label>` : ''}
        <span class="sp"></span><span class="hint">${n} ${ST.tn(n, 'spectrum', 'spectra')} ${__('· selection on the left (Ctrl+click)')}</span>`;
      el.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => { A.tool = b.dataset.tool; ST.emit('all'); }));
      el.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => { A.stack = b.dataset.st === '1'; ST.modules.analysis.workbar(el); redrawMain(true); }));
      const pk = $('pkT'); if (pk) pk.addEventListener('change', (e) => { A.showPeaks = e.target.checked; redrawMain(false); });
    },
    work: setupWork,
    leave() { if (main) { main.destroy(); main = null; } if (lower) { lower.destroy(); lower = null; } ST.anChart = null; },
    /** Změna dat nebo výběru: překreslit bez ztráty přiblížení. */
    update(what) {
      if (!main) return setupWork($('work'));
      fitTool();
      if (A.toolChanged) { ST.modules.analysis.workbar($('workbar')); return setupWork($('work')); }
      if (what === 'select' && A.tool === 'deconv') { A.dec.id = S.activeId; A.dec.result = null; if (A.dec.range) findPositions(decSpec()); }
      redrawMain(false); if (A.tool === 'compare') renderTable();
    },
    right(el) { if (A.tool === 'compare') rightCompare(el); else if (A.tool === 'subtract') rightSubtract(el); else if (A.tool === 'measure') ST.measureTool.right(el, mctx()); else if (A.tool === 'nmr') ST.nmrTool.right(el, mctx()); else if (A.tool === 'gcms') ST.gcTool.right(el, mctx()); else if (A.tool === 'pda') ST.pdaTool.right(el, mctx()); else rightDeconv(el); },
    redraw() { redrawMain(false); },
    key(e, down) {
      if (!down) return false;
      if (e.key === 'Escape' && main && main.pick) { main.cancelPick(); return true; }
      if ((e.key === 'd' || e.key === 'D') && A.hoverX != null) {
        const list = specsOf(); const tol = tolOf(list);
        // nejbližší pík kteréhokoli spektra u kurzoru
        let best = null, bd = Infinity;
        for (const s of list) for (const p of peaksOf(s)) { const d = Math.abs(p.x - A.hoverX); if (d < bd) { bd = d; best = p; } }
        toggleDiscuss(best && bd <= tol ? best.x : A.hoverX); return true;
      }
      return false;
    },
  };

})();
