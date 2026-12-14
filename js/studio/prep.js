/* Spektra Studio – modul Příprava: ze surového spektra čisté.
   Přehled sady (mřížka) → detail spektra; vpravo seznam úprav (krok = vypnout, smazat, přesunout, upravit),
   návrhy jako čárkované kroky, nastavení vybraného kroku (baseline s náhledy variant, normalizace na pás). */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, M = SS.math, P = SS.proc, MC = SS.macro, ST = SS.studio;
  const S = ST.state, esc = ST.esc, fmt = ST.fmt;
  const $ = (id) => document.getElementById(id);

  // ======================= NÁVRHY =======================
  const RANK = { phase: -1, setUnits: 0, toY: 1, toX: 1, cut: 2, crop: 2, despike: 3, smooth: 4, baseline: 5, offset: 6, norm: 7, normBand: 7 };
  const CRYSTAL = [1900, 2400];
  const hasOp = (s, ops) => s.steps.some((q) => ops.includes(q.op) && !q.off);
  const allOps = (s, ops) => s.steps.some((q) => ops.includes(q.op));

  /** Úzké pásy (skutečný signál) v oblasti a–b: lokální maxima s prominencí > 8σ šumu a FWHM < 45 cm⁻¹. */
  function bandsIn(x, y, a, b) {
    const sig = P.noiseSigma(y) || 1e-9; const [i0, i1] = M.rangeIdx(x, a, b); const out = [];
    const [, gmax] = M.minmax(y); const [gmin] = M.minmax(y); const rng = (gmax - gmin) || 1;
    for (let i = Math.max(2, i0); i < Math.min(x.length - 2, i1); i++) {
      if (!(y[i] >= y[i - 1] && y[i] >= y[i + 1] && y[i] >= y[i - 2] && y[i] >= y[i + 2])) continue;
      const inf = P.peakInfo(x, y, x[i], false);
      if (inf.prom > 8 * sig && inf.prom > 0.02 * rng && inf.fwhm > 0 && inf.fwhm < 45) out.push({ x: x[i], prom: inf.prom });
    }
    return out.sort((p, q) => q.prom - p.prom);
  }
  ST.bandsIn = bandsIn;

  /** Návrhy kroků pro spektrum (nepamatují se, počítají se z dat). */
  function suggestions(s) {
    const out = [], dis = new Set(s.dismissed || []);
    const add = (o) => { if (!dis.has(o.id)) out.push(o); };
    if (/^%?T$/.test(s.yUnit) && !allOps(s, ['toY'])) add({ id: 'toA', step: { op: 'toY', p: { to: 'A' } }, title: __('Convert to absorbance'), why: __('Data are in transmittance. Absorbance is better for comparison and baseline.') });
    if (ST.isIR(s) && s.x[0] < CRYSTAL[0] && s.x[s.x.length - 1] > CRYSTAL[1] && !allOps(s, ['cut', 'crop', 'fillNoise', 'bridge'])) {
      const bands = bandsIn(s.x, s.y, CRYSTAL[0] + 30, CRYSTAL[1] - 30);
      if (bands.length) add({ id: 'crystal', warn: true, step: { op: 'cut', p: { a: CRYSTAL[0], b: CRYSTAL[1] } }, title: `${__('Crystal region: band at')} ${Math.round(bands[0].x)}`, why: `${__('In the region')} ${CRYSTAL[0]}–${CRYSTAL[1]} ${__('cm⁻¹ there is a narrow band (')}${bands.map((b) => Math.round(b.x)).join(', ')} ${__('cm⁻¹) – most likely a real signal (nitrile, azide, alkyne, metal carbonyl). So the region is not cut out; you can cut it out manually.')}` });
      else add({ id: 'crystal', step: { op: 'cut', p: { a: CRYSTAL[0], b: CRYSTAL[1] } }, title: `${__('Cut out crystal region')} ${CRYSTAL[0]}–${CRYSTAL[1]}`, why: __('Diamond absorbs here and background compensation is often imperfect. There is no narrow band in the region.') });
    }
    if (ST.isRaman(s) && !allOps(s, ['despike'])) {
      const g = P.findSpikes(s.y, 10).filter((r) => r[1] - r[0] <= 2);
      if (g.length) add({ id: 'spikes', step: { op: 'despike', p: {} }, title: `${__('Remove cosmic rays (')}${g.length})`, why: __('Sharp single-point spikes – these are not Raman bands.') });
    }
    if (ST.isUV(s)) {
      // UV-Vis: oříznout zašuměné okraje (absorpce rozpouštědla/kyvety pod ~220 nm, přechod detektoru), baseline nenavrhovat – široké pásy by ukousla
      const r = cleanRange(s);
      if (r && !allOps(s, ['crop', 'cut'])) add({ id: 'uvEdges', step: { op: 'crop', p: { a: r.a, b: r.b } }, title: `${__('Crop to')} ${Math.round(r.a)}–${Math.round(r.b)} nm`, why: `${__('Noise at the edges')} ${r.why} ${__('(data outside the reliable range – solvent, cuvette, detector changeover).')}` });
      const sat = (() => { let m = -Infinity; for (let i = 0; i < s.y.length; i++) if ((!r || (s.x[i] >= r.a && s.x[i] <= r.b)) && s.y[i] > m) m = s.y[i]; return m; })();
      if (s.yUnit === 'A' && sat > 2.5) add({ id: 'uvSat', warn: true, step: { op: 'crop', p: { a: r ? r.a : s.x[0], b: r ? r.b : s.x[s.x.length - 1] } }, title: `${__('Absorbance up to')} ${fmt(sat, 2)} ${__('– outside the linear range')}`, why: __('Above A ≈ 2.5 less than 0.3 % of the light passes the cuvette; values are unreliable. Dilute the sample or do not evaluate this region.') });
      return out;
    }
    if (ST.isNMR(s) || (ST.isChrom && ST.isChrom(s))) return out; // NMR: processed in TopSpin, IR-style baseline/normalization would distort integrals
    if (!allOps(s, ['baseline'])) add({ id: 'baseline', step: { op: 'baseline', p: { method: 'adaptive', coarse: 15, coarseUnit: 'pct', offset: 0, above: 'auto', mode: 'subtract' } }, title: __('Baseline – adaptive, coarseness 15 %'), why: __('Flattens sloped and curved backgrounds. Fine-tune the coarseness using the previews.') });
    if (!allOps(s, ['norm', 'normBand'])) add({ id: 'norm', step: { op: 'norm', p: { mode: 'max' } }, title: __('Normalize to maximum'), why: __('For comparing samples. In a series where one component changes, choose a reference band in the settings.') });
    return out;
  }
  ST.suggestions = suggestions;
  /** Spolehlivý rozsah (bez zašuměných okrajů): podle směrodatné odchylky z přístroje, jinak podle lokálního šumu. */
  function cleanRange(s) {
    const n = s.x.length; if (n < 30) return null;
    let noise;
    if (s.sigma && s.sigma.length === n) noise = Array.from(s.sigma, Math.abs);
    else { noise = new Array(n).fill(NaN); for (let i = 1; i < n - 1; i++) noise[i] = Math.abs(s.y[i - 1] - 2 * s.y[i] + s.y[i + 1]); noise[0] = noise[1]; noise[n - 1] = noise[n - 2]; }
    // šum absorbance roste ~10^A (méně světla na detektoru) – posuzuje se šum relativní k očekávanému
    if (s.yUnit === 'A') noise = noise.map((v, i) => v / Math.pow(10, M.clamp(s.y[i], 0, 3)));
    const sm = noise.map((_, i) => { const w = []; for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) if (Number.isFinite(noise[k])) w.push(noise[k]); w.sort((p, q) => p - q); return w.length ? w[w.length >> 1] : NaN; });
    const med = sm.filter(Number.isFinite).sort((p, q) => p - q)[Math.floor(n / 2)] || 0;
    const [, ymax] = M.minmax(s.y);
    const thr = Math.max(10 * med, s.yUnit === 'A' ? 0 : 0.002 * Math.abs(ymax || 1));
    let i0 = 0; while (i0 < n / 3 && !(sm[i0] < thr)) i0++;
    let i1 = n - 1; while (i1 > n * 2 / 3 && !(sm[i1] < thr)) i1--;
    if (i0 < 2 && i1 > n - 3) return null;
    const a = Math.min(s.x[i0], s.x[i1]), b = Math.max(s.x[i0], s.x[i1]);
    const parts = []; if (i0 >= 2) parts.push(`${__('below')} ${Math.round(Math.min(s.x[i0], s.x[0] > s.x[n - 1] ? 1e9 : s.x[i0]))} nm`); if (i1 <= n - 3) parts.push(`${__('above')} ${Math.round(s.x[i1])} nm`);
    return { a, b, why: parts.join(' a ') };
  }
  const insertIndex = (steps, op) => { const r = RANK[op] ?? 5; const i = steps.findIndex((q) => (RANK[q.op] ?? 5) > r); return i < 0 ? steps.length : i; };
  function acceptSuggestion(specs, sid) {
    const targets = specs.map((s) => ({ s, sg: suggestions(s).find((g) => g.id === sid) })).filter((t) => t.sg);
    if (!targets.length) return;
    ST.changeSteps(targets.map((t) => t.s), __('Suggestion: ') + targets[0].sg.title, (st, s) => {
      const g = targets.find((t) => t.s === s).sg; st.splice(insertIndex(st, g.step.op), 0, JSON.parse(JSON.stringify(g.step)));
    });
  }
  function acceptAll(specs, includeWarn) {
    const work = specs.map((s) => ({ s, gs: suggestions(s).filter((g) => includeWarn || !g.warn) })).filter((t) => t.gs.length);
    if (!work.length) return ST.status(__('No suggestions to accept.'));
    ST.changeSteps(work.map((t) => t.s), __('Suggested steps'), (st, s) => {
      for (const g of work.find((t) => t.s === s).gs) st.splice(insertIndex(st, g.step.op), 0, JSON.parse(JSON.stringify(g.step)));
    });
    ST.status(`${__('Suggested steps applied to')} ${work.length} ${ST.tn(work.length, 'spectrum', 'spectra')}.`);
  }
  function dismiss(s, sid) { s.dismissed = (s.dismissed || []).concat(sid); ST.emit('data'); }
  ST.prepNotes = (s) => {
    const g = suggestions(s);
    const n = [];
    if (s.errors && s.errors.length) n.push('⚠ ' + s.errors[0]);
    const w = g.find((q) => q.warn); if (w) n.push('⚠ ' + w.title);
    if (!s.ready && g.length) n.push(`${g.length} ${ST.tn(g.length, 'suggestion', 'suggestions')}`);
    return n;
  };

  // ======================= BASELINE: VARIANTY =======================
  const COARSE = [8, 12, 15, 20, 25, 35];
  /** Varianty hrubosti adaptivní baseline pro krok i. Každá dostane hodnocení:
      keep = kolik plochy pásů zůstane oproti nezávislému odhadu (ALS) – málo = baseline „ukusuje“ pásy;
      resid = nerovnost dolní obálky po korekci – hodně = pozadí zůstalo nedorovnané. */
  function baselineVariants(s, i) {
    const before = ST.stateAt(s, i);
    const q = s.steps[i];
    const step = Math.abs(M.typicalStep(before.x)) || 1;
    const area = (x, y) => { let a = 0; for (let k = 1; k < x.length; k++) if (x[k] - x[k - 1] < 10 * step) a += 0.5 * (Math.max(0, y[k]) + Math.max(0, y[k - 1])) * (x[k] - x[k - 1]); return a; };
    let refArea = 0, quiet = null;
    try {
      const r = P.peakLevelBase(before.x, before.y, false); refArea = area(before.x, r.h);
      quiet = Array.from(r.h, (v) => v < 0.03 * r.hmax); // místa bez pásů podle nezávislého odhadu
    } catch (e) { /* bez reference */ }
    return COARSE.map((c) => {
      const t = { x: before.x.slice(), y: before.y.slice(), xUnit: before.xUnit, yUnit: before.yUnit, sigma: null, peaks: [], steps: [], history: [] };
      try { MC.run(t, { op: 'baseline', p: Object.assign({}, q.p, { method: 'adaptive', coarse: c, coarseUnit: 'pct' }) }); } catch (e) { return null; }
      const keep = refArea > 0 ? area(t.x, t.y) / refArea : 1;
      const seg = 20, n = t.y.length, mins = [];
      for (let k = 0; k < seg; k++) { let m = Infinity; for (let j = Math.floor(k * n / seg); j < Math.floor((k + 1) * n / seg); j++) if ((!quiet || quiet[j]) && Number.isFinite(t.y[j]) && t.y[j] < m) m = t.y[j]; if (Number.isFinite(m)) mins.push(m); }
      const [, ymax] = M.minmax(t.y);
      const resid = mins.length ? (Math.max(...mins) - Math.min(...mins)) / (Math.abs(ymax) || 1) : 0;
      let verdict = __('fine'), cls = '';
      if (keep < 0.85) { verdict = `${__('eats into bands (−')}${Math.round((1 - keep) * 100)} %)`; cls = keep < 0.7 ? 'bad' : 'mid'; }
      else if (resid > 0.04) { verdict = __('background not flat'); cls = resid > 0.1 ? 'bad' : 'mid'; }
      return { c, x: t.x, y: t.y, keep, resid, verdict, cls };
    }).filter(Boolean);
  }

  // ======================= REFERENČNÍ PÁS =======================
  /** Najde pásy, které se v sadě nejméně mění (vhodné jako vnitřní standard). Vrací [{a,b,x,score}]. */
  function invariantBands(specs, normIdxOf) {
    const states = specs.map((s) => ST.stateAt(s, normIdxOf(s)));
    if (states.length < 2) return [];
    const lo = Math.max(...states.map((t) => t.x[0])), hi = Math.min(...states.map((t) => t.x[t.x.length - 1]));
    if (!(hi > lo)) return [];
    const N = 700, grid = M.linspace(lo, hi, N);
    const Y = states.map((t) => M.interpLinear(t.x, t.y, grid, false));
    // kandidáti: píky prvního spektra s rozumnou prominencí
    const t0 = states[0]; const [mn, mx] = M.minmax(t0.y); const rng = (mx - mn) || 1;
    const cands = [];
    for (let i = 3; i < t0.x.length - 3; i++) {
      if (!(t0.y[i] > t0.y[i - 1] && t0.y[i] >= t0.y[i + 1] && t0.y[i] >= t0.y[i - 3] && t0.y[i] >= t0.y[i + 3])) continue;
      const inf = P.peakInfo(t0.x, t0.y, t0.x[i], false);
      if (inf.prom < 0.04 * rng || !(inf.fwhm > 0)) continue;
      const w = M.clamp(inf.fwhm * 0.9, 6, 40); cands.push({ x: t0.x[i], a: t0.x[i] - w, b: t0.x[i] + w, prom: inf.prom });
    }
    const scored = [];
    for (const cd of cands) {
      const h = states.map((t) => ST.bandValue(t.x, t.y, cd.a, cd.b, 'height'));
      if (h.some((v) => !(v > 0))) continue;
      // pás musí být ve všech spektrech „stejný“ – poloha vrcholu ±4 cm⁻¹
      const pos = states.map((t) => P.peakNear(t.x, t.y, cd.x, (cd.b - cd.a) / 2, false).x);
      if (Math.max(...pos) - Math.min(...pos) > 6) continue;
      // rozptyl mezi spektry po normalizaci na tento pás – medián přes body se signálem
      // (medián: složky, které se v sérii opravdu mění, nesmí přehlušit společný skelet)
      const ms = [], ds = []; let top = 0;
      for (let k = 0; k < N; k++) {
        let s1 = 0, s2 = 0, c = 0;
        for (let j = 0; j < Y.length; j++) { const v = Y[j][k] / h[j]; if (Number.isFinite(v)) { s1 += v; s2 += v * v; c++; } }
        if (c > 1) { const m = s1 / c; ms.push(m); ds.push(Math.sqrt(Math.max(0, s2 / c - m * m))); top = Math.max(top, Math.abs(m)); }
      }
      const rel = []; for (let k = 0; k < ms.length; k++) if (Math.abs(ms[k]) > 0.08 * top) rel.push(ds[k] / Math.abs(ms[k]));
      rel.sort((p, q) => p - q);
      scored.push(Object.assign(cd, { score: rel.length ? rel[Math.floor(rel.length / 2)] : Infinity }));
    }
    return scored.sort((p, q) => p.score - q.score).slice(0, 3);
  }

  // ======================= PŘEHLED (MŘÍŽKA) =======================
  function renderGrid(work) {
    if (!S.spectra.length) return emptyWork(work);
    work.innerHTML = '<div class="grid" id="prepGrid"></div>';
    const g = $('prepGrid');
    for (const s of S.spectra) {
      const notes = ST.prepNotes(s);
      const d = document.createElement('div');
      d.className = 'card' + (S.selected.has(s.id) ? ' sel' : '');
      d.dataset.id = s.id;
      d.innerHTML = `<canvas></canvas><div class="cap"><span class="sw" style="width:12px;height:4px;border-radius:2px;background:${s.color}"></span><span class="nm" title="${esc(s.name)}">${esc(s.name)}</span>${badge(s)}</div>${notes.length ? `<div class="notes">${notes.map(esc).join(' · ')}</div>` : ''}`;
      g.appendChild(d);
      requestAnimationFrame(() => ST.thumb(d.querySelector('canvas'), [{ x: s.x, y: s.y, color: s.color, width: 1.1 }], { reverse: ST.unitX(s).reverse }));
    }
    g.addEventListener('click', (e) => {
      const c = e.target.closest('.card'); if (!c) return;
      ST.select(c.dataset.id, e.ctrlKey || e.metaKey, e.shiftKey);
    });
    g.addEventListener('dblclick', (e) => { const c = e.target.closest('.card'); if (!c) return; S.activeId = c.dataset.id; S.view = 'detail'; S.selStep = -1; ST.emit('view'); });
  }
  const badge = (s) => (s.errors && s.errors.length ? '<span class="badge warn">chyba</span>' : s.ready ? `<span class="badge ready">${__('ready')}</span>` : `<span class="badge raw">${__('raw')}</span>`);
  ST.badge = badge;
  const FORMATS = ['Thermo SPA/SPG', 'Bruker OPUS', 'Bruker NMR', 'Agilent GC-MS (.D)', 'Shimadzu HPLC-PDA (.lcd)', 'SPECORD UV-Vis', 'Biotage flash', 'Wyatt ASTRA (GPC)', 'JCAMP-DX', 'CSV / TXT', 'PerkinElmer'];
  function emptyWork(work) {
    work.innerHTML = `<div class="empty-work"><h2>${__('Start by loading spectra')}</h2><div>${__('Drop files here or open the folder with the instrument data.')}</div>
      <div class="start-formats">${FORMATS.map((f) => `<span>${f}</span>`).join('')}</div>
      <p class="hint">${__('Bruker NMR and Agilent .D data are folders: drag the whole folder here, or use Open folder.')}</p>
      <div class="btns"><button class="primary" data-cmd="openDir" title="${__('Spectra in the folder are shown; files are never modified, edits are saved alongside in the Spektra subfolder')}">${__('Open folder')}</button><button data-cmd="open">${__('Open files')}</button><button data-cmd="demo">${__('Try sample data')}</button></div>
      <div class="start-recent" id="startRecent" hidden></div>
      <p class="hint" style="margin-top:14px">${__('Original files in the folder are never overwritten. Edits, figures and processed spectra (CSV) are saved to the subfolder')} <b>Spektra</b> ${__('and restored the next time you open it.')}</p></div>`;
    if (!ST.wsRecent) return;
    ST.wsRecent().then((list) => {
      const el = document.getElementById('startRecent'); if (!el || !list.length) return;
      el.hidden = false;
      el.innerHTML = `<h3>${__('Recent folders')}</h3>${list.map((d, i) => `<div class="row" style="gap:4px"><button class="ghost" data-rec="${i}" title="${__('Open the folder (the browser asks for permission)')}">📁 ${esc(d.name)}</button>${i === 0 ? `<button class="ghost sm" data-reccat title="${__('Open the folder and its catalog: all spectra in all subfolders, with tags')}">${__('Catalog…')}</button>` : ''}</div>`).join('')}`;
      el.querySelectorAll('[data-rec]').forEach((b) => b.addEventListener('click', () => ST.resumeWorkspace(+b.dataset.rec)));
      const c = el.querySelector('[data-reccat]'); if (c) c.addEventListener('click', async () => { await ST.resumeWorkspace(0); if (ST.wsOpen()) ST.catDialog(); });
    });
  }

  // ======================= DETAIL (GRAF) =======================
  let chart = null, ghostIdx = null, showOrig = false;
  function renderDetail(work) {
    const s = ST.active(); if (!s) { S.view = 'grid'; return renderGrid(work); }
    work.innerHTML = '<div id="prepChart"></div>';
    if (chart) chart.destroy();
    chart = new ST.Chart($('prepChart'), {
      onHover: (h) => { const a = ST.active(); const g = a && ST.isGCMS && ST.isGCMS(a); $('cursorRead').textContent = h ? `x = ${fmt(h.snap ? h.snap.x : h.x, g ? 3 : 2)}  y = ${M.fmt(h.snap ? h.snap.y : h.y, 4)}${g ? '  · ' + __('click = mass spectrum') : ''}` : ''; },
      // GC-MS: a click on the chromatogram opens the mass spectrum at that retention time
      onClick: (p) => { const a = ST.active(); if (a && ST.isGCMS && ST.isGCMS(a) && ST.msDialog) ST.msDialog(a, p.x); },
    });
    ST.prepChart = chart;
    drawDetail(true);
  }
  function drawDetail(reset) {
    const s = ST.active(); if (!chart || !s) return;
    const series = [];
    if (showOrig || ghostIdx != null) {
      const t = showOrig ? { x: s.original.x, y: s.original.y } : ST.stateAt(s, ghostIdx);
      series.push({ x: t.x, y: t.y, color: '#8a93a3', width: 1, dash: true, ghost: true });
    }
    series.push({ x: s.x, y: s.y, color: s.color, width: 1.4 });
    const regions = [];
    s.steps.forEach((q, i) => {
      if (q.off) return;
      if (q.op === 'cut') regions.push({ a: q.p.a, b: q.p.b, fill: 'rgba(138,147,163,.13)', label: __('cut out') });
      if (q.op === 'normBand') regions.push({ a: q.p.a, b: q.p.b, fill: 'rgba(31,157,106,.14)', label: __('ref. band'), ink: '#1f9d6a' });
      if (i === S.selStep && q.op === 'crop') regions.push({ a: q.p.a, b: q.p.b, fill: 'rgba(47,111,222,.08)' });
    });
    const sg = suggestions(s).find((g) => g.id === 'crystal');
    if (sg) regions.push({ a: CRYSTAL[0], b: CRYSTAL[1], fill: sg.warn ? 'rgba(208,138,20,.12)' : 'rgba(47,111,222,.07)', label: sg.warn ? __('crystal – band here!') : __('crystal region'), ink: sg.warn ? '#b7791f' : '#5b6475' });
    chart.set({ series, regions, xUnit: s.xUnit, yLabel: ST.unitYLabel(s), keepView: !reset });
    chart.message(showOrig ? __('Original data (release V)') : ghostIdx != null ? (ghostIdx === 0 ? __('Grey: original data') : __('Grey: state before this step')) : null);
  }
  ST.prepRedraw = () => drawDetail(false);

  // ======================= PRAVÝ PANEL =======================
  function renderRight(el) {
    const s = ST.active();
    if (!s) { el.innerHTML = `<div class="sec"><h3>${__('Steps')}</h3><p class="hint">${__('Load spectra. Each edit is recorded here as a step that can be switched off, edited, moved or deleted.')}</p></div>`; return; }
    const sel = ST.selected(); const multi = sel.length > 1;
    const sugs = suggestions(s);
    let h = `<div class="sec"><h3>${__('Steps ·')} ${esc(s.name)}<span class="sp"></span>${badge(s)}</h3><div class="steps" id="stepList">`;
    h += `<div class="step orig${S.selStep === -1 ? ' sel' : ''}" data-i="-1"><span class="n">○</span><span class="lb">${__('Original data')}<small>${s.original.x.length} ${__('points ·')} ${esc(s.original.yUnit)}</small></span></div>`;
    s.steps.forEach((q, i) => {
      h += `<div class="step${q.off ? ' off' : ''}${i === S.selStep ? ' sel' : ''}" data-i="${i}" draggable="true"><span class="n">${i + 1}</span><span class="lb">${esc(ST.stepLabel(q))}${q.err ? `<small style="color:var(--bad)">${esc(q.err)}</small>` : ''}</span><span class="acts"><button data-act="toggle" title="${q.off ? __('Enable') : __('Disable')}">${q.off ? '◌' : '◉'}</button><button data-act="del" title="${__('Delete step')}">✕</button></span></div>`;
    });
    for (const g of sugs) h += `<div class="step sug${g.warn ? ' warn' : ''}" data-sug="${g.id}" title="${esc(g.why)}"><span class="n">+</span><span class="lb">${esc(g.title)}<small>${g.warn ? __('not added – ') : __('suggestion · click = add')}</small></span><span class="acts" style="opacity:1"><button data-act="dismiss" title="${__('Dismiss suggestion')}">✕</button></span></div>`;
    h += '</div>';
    const safe = sugs.filter((g) => !g.warn).length;
    if (safe) h += `<div class="row" style="margin-top:8px"><button class="primary" data-act="acceptAll">${__('Accept suggestions (')}${safe})</button>${multi ? `<button data-act="acceptAllSel" title="${__('Suggestions for each selected spectrum')}">${__('…for all')} ${sel.length}</button>` : ''}</div>`;
    h += `<div class="add-row">${ST.isNMR(s) && SS.bruker && !s.steps.some((q) => q.op === 'phase') ? `<button data-add="phase" title="${__('Zero- and first-order phase correction (set automatically, then fine-tune)')}">${__('+ Phase')}</button>` : ''}<button data-add="cut">${__('+ Cut out')}</button><button data-add="baseline">+ Baseline</button><button data-add="norm">${__('+ Normalize')}</button><button data-add="despike">${__('+ Spikes')}</button><button data-add="more">${__('+ more…')}</button></div></div>`;
    h += `<div class="sec" id="stepSettings"></div>`;
    h += `<div class="sec"><h3>${__('Set')}</h3><div class="row">
      <button data-act="ready">${s.ready ? __('✓ Ready') : __('Mark as ready')}</button>
      ${multi ? `<button data-act="copyToSel" title="${__('Copies the active spectrum’s steps to the other selected ones')}">${__('Steps to selected (')}${sel.length - 1})</button>` : ''}
    </div><div class="row" style="margin-top:6px"><button data-act="presetSave">${__('Save as preset')}</button><button data-act="presets">${__('Presets ▾')}</button></div>
    <div class="row" style="margin-top:6px"><button data-act="batch" title="${__('One recipe for many spectra – from the set or a folder; results to a folder or a summary CSV')}">${__('Batch processing…')}</button></div>
    <div class="row" style="margin-top:6px"><button data-act="export">${__('Export steps')}</button><button data-act="import">${__('Load steps')}</button></div>
    <div class="row" style="margin-top:6px"><button data-act="dataExport">${__('Export data ▾')}</button>${multi ? `<button data-act="average" title="${__('Average of selected spectra as a new spectrum (with standard deviation)')}">${__('Average of selected (')}${sel.length})</button>` : ''}</div>
    <p class="hint" style="margin-top:8px">${__('The spectrum is always recomputed from the original data. Hold')} <b>V</b> ${__('= compare with original data.')}</p></div>`;
    el.innerHTML = h;
    renderSettings($('stepSettings'), s);
    bindRight(el, s);
  }

  function bindRight(el, s) {
    const list = $('stepList');
    list.addEventListener('mouseover', (e) => {
      const r = e.target.closest('.step[data-i]'); if (!r || S.view !== 'detail') return;
      const i = +r.dataset.i; const ng = i < 0 ? 0 : i;
      if (ghostIdx !== ng) { ghostIdx = ng; drawDetail(false); }
    });
    list.addEventListener('mouseleave', () => { if (ghostIdx != null) { ghostIdx = null; drawDetail(false); } });
    list.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      const r = e.target.closest('.step');
      if (!r) return;
      if (r.dataset.sug) {
        if (act && act.dataset.act === 'dismiss') return dismiss(s, r.dataset.sug);
        return acceptSuggestion([s], r.dataset.sug);
      }
      const i = +r.dataset.i;
      if (act && act.dataset.act === 'del') { ST.changeSteps([s], __('Step deletion'), (st) => st.splice(i, 1)); S.selStep = -1; return; }
      if (act && act.dataset.act === 'toggle') return ST.changeSteps([s], __('Step on/off'), (st) => { st[i].off = !st[i].off; if (!st[i].off) { delete st[i].off; delete st[i].err; } });
      S.selStep = i; if (S.view !== 'detail') { S.view = 'detail'; ST.emit('view'); } else ST.emit('panel');
    });
    // přetažení = pořadí
    let dragI = -1;
    list.addEventListener('dragstart', (e) => { const r = e.target.closest('.step[data-i]'); dragI = r ? +r.dataset.i : -1; });
    list.addEventListener('dragover', (e) => { if (dragI >= 0 && e.target.closest('.step[data-i]')) e.preventDefault(); });
    list.addEventListener('drop', (e) => {
      const r = e.target.closest('.step[data-i]'); if (dragI < 0 || !r) return; e.preventDefault();
      const to = Math.max(0, +r.dataset.i), from = dragI; dragI = -1; if (to === from) return;
      ST.changeSteps([s], __('Step reorder'), (st) => { const [q] = st.splice(from, 1); st.splice(to, 0, q); });
      S.selStep = to;
    });
    el.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => addStep(s, b.dataset.add, b)));
    el.querySelectorAll('.sec [data-act]').forEach((b) => {
      if (b.closest('#stepList') || b.closest('#stepSettings')) return;
      b.addEventListener('click', () => setAction(s, b.dataset.act, b));
    });
  }

  function addStep(s, kind, btn) {
    const ins = (step, label) => { let idx = 0; ST.changeSteps([s], label, (st) => { idx = insertIndex(st, step.op); st.splice(idx, 0, step); }); S.selStep = idx; S.view = 'detail'; ST.emit('view'); };
    if (kind === 'cut') {
      if (S.view !== 'detail') { S.view = 'detail'; ST.emit('view'); }
      return setTimeout(() => ST.prepChart && ST.prepChart.pickRange(__('Drag over the region to cut out'), (a, b) => ins({ op: 'cut', p: { a: Math.round(a), b: Math.round(b) } }, __('Cut-out'))), 30);
    }
    if (kind === 'phase') {
      const o = s.original, ap = SS.bruker.autoPhase(o.x, o.y, SS.bruker.hilbertImag(o.y));
      return ins({ op: 'phase', p: ap }, __('Phase correction'));
    }
    if (kind === 'baseline') return ins({ op: 'baseline', p: { method: 'adaptive', coarse: 15, coarseUnit: 'pct', offset: 0, above: 'auto', mode: 'subtract' } }, 'Baseline');
    if (kind === 'norm') return ins({ op: 'norm', p: { mode: 'max' } }, __('Normalization'));
    if (kind === 'despike') return ins({ op: 'despike', p: {} }, __('Spike removal'));
    if (kind === 'more') {
      return ST.menu(btn, [
        { label: __('Convert %T → absorbance'), run: () => ins({ op: 'toY', p: { to: 'A' } }, __('Convert to A')) },
        { label: __('Crop to range…'), run: () => { S.view = 'detail'; ST.emit('view'); setTimeout(() => ST.prepChart.pickRange(__('Drag over the range to keep'), (a, b) => ins({ op: 'crop', p: { a: Math.round(a), b: Math.round(b) } }, __('Crop'))), 30); } },
        { label: __('Zero in a region (offset)…'), run: () => { S.view = 'detail'; ST.emit('view'); setTimeout(() => ST.prepChart.pickRange(__('Drag over a region without bands'), (a, b) => ins({ op: 'offset', p: { a: Math.round(a), b: Math.round(b) } }, 'Offset')), 30); } },
        { label: __('Smoothing (loses information)'), hint: true, run: () => ins({ op: 'smooth', p: { method: 'sg', w: 9, ord: 2 } }, __('Smoothing')) },
        { sep: true },
        ...['nm', 'cm-1', 'eV'].filter((u) => u !== s.xUnit && s.xUnit !== 'raman').map((u) => ({ label: `${__('Convert X axis →')} ${SS.units.x[u].short}`, run: () => ins({ op: 'toX', p: { to: u } }, __('X axis conversion')) })),
        ...(s.xUnit === 'nm' ? [{ label: __('Raman shift from wavelength…'), run: () => ST.prompt(__('Raman shift'), __('Laser wavelength (nm)'), '785', (v) => { const l = parseFloat(String(v).replace(',', '.')); if (l > 0) ins({ op: 'raman', p: { laser: l } }, __('Raman shift')); }) }] : []),
        ...(/^%?T$|^A$/.test(s.yUnit) ? [{ label: s.yUnit === 'A' ? __('Convert A → %T') : __('Convert %T → A'), run: () => ins({ op: 'toY', p: { to: s.yUnit === 'A' ? '%T' : 'A' } }, __('Y axis conversion')) }] : []),
      ]);
    }
  }

  function setAction(s, act, btn) {
    const sel = ST.selected();
    if (act === 'acceptAll') return acceptAll([s], false);
    if (act === 'acceptAllSel') return acceptAll(sel, false);
    if (act === 'ready') { ST.pushUndo(__('Ready state')); const v = !s.ready; for (const q of (sel.length > 1 && sel.includes(s) ? sel : [s])) q.ready = v; return ST.emit('data'); }
    if (act === 'copyToSel') {
      const others = sel.filter((q) => q !== s); const steps = s.steps.filter((q) => !q.off);
      ST.changeSteps(others, `${__('Steps from “')}${s.name}“`, (st) => { st.length = 0; steps.forEach((q) => st.push(JSON.parse(JSON.stringify(q)))); });
      const bad = others.filter((q) => q.errors.length);
      return ST.status(`${__('Steps')} (${steps.length} ${__('steps) copied to')} ${others.length} ${ST.tn(others.length, 'spectrum', 'spectra')}${bad.length ? ` – ${__('some steps could not be applied')} (${bad.length})` : ''}.`);
    }
    if (act === 'presetSave') {
      const steps = s.steps.filter((q) => !q.off); if (!steps.length) return ST.toast(__('The recipe is empty.'), 'err');
      return ST.prompt(__('Save steps as preset'), __('Name'), ST.isRaman(s) ? __('Raman – basic') : __('ATR IR – basic'), (name) => { ST.presets.save(name, steps); ST.toast(`${__('Preset “')}${name}${__('” saved.')}`, 'ok'); });
    }
    if (act === 'presets') {
      const list = ST.presets.all();
      if (!list.length) return ST.toast(__('No presets yet. Edit a spectrum and choose “Save as preset”.'));
      const targets = sel.length ? sel : [s];
      return ST.menu(btn, list.map((p) => ({ label: `${p.name} (${p.steps.length} ${__('steps) →')} ${targets.length > 1 ? targets.length + ' ' + ST.tn(targets.length, 'spectrum', 'spectra') : __('active')}`, run: () => ST.changeSteps(targets, `${__('Preset')} ${p.name}`, (st) => { st.length = 0; p.steps.forEach((q) => st.push(JSON.parse(JSON.stringify(q)))); }) }))
        .concat([{ sep: true }], list.map((p) => ({ label: `${__('Delete “')}${p.name}“`, run: () => { ST.presets.remove(p.name); ST.toast(__('Preset deleted.')); } }))));
    }
    if (act === 'dataExport') {
      const targets = sel.length ? sel : [s]; const base = (targets.length === 1 ? targets[0].name : 'spektra').replace(/[^\w\-]+/g, '_');
      return ST.menu(btn, [
        { label: `CSV – ${targets.length} ${ST.tn(targets.length, 'spectrum', 'spectra')} ${__('(decimal dot, comma)')}`, run: () => ST.download(SS.io.exportCSV(targets), base + '.csv', 'text/csv') },
        { label: __('CSV for European Excel (decimal comma, semicolon)'), run: () => ST.download('\ufeff' + SS.io.exportCSV(targets, { dec: ',' }), base + '.csv', 'text/csv') },
        { label: `JCAMP-DX – ${targets.length > 1 ? __('each separately') : __('active')}`, run: () => targets.forEach((q, i) => setTimeout(() => ST.download(SS.io.exportJCAMP(q), q.name.replace(/[^\w\-]+/g, '_') + '.jdx', 'chemical/x-jcamp-dx'), i * 300)) },
      ]);
    }
    if (act === 'batch') return ST.batchDialog();
    if (act === 'average') {
      try {
        const r = P.average(sel);
        const n = SS.makeSpectrum({ name: `${__('Average (')}${sel.length})`, x: r.x, y: r.y, sigma: r.sd, xUnit: sel[0].xUnit, yUnit: sel[0].yUnit, source: __('average'), meta: { Origin: sel.map((q) => q.name).join(', ') } });
        n.derived = { op: 'avg', of: sel.map((q) => q.name) }; n.ready = true;
        ST.addSpectra([n], __('Average of spectra')); ST.toast(__('Average added to the set.'), 'ok');
      } catch (e) { ST.toast(ST.errT(e.message), 'err'); }
      return;
    }
    if (act === 'export') {
      const steps = s.steps.filter((q) => !q.off); if (!steps.length) return ST.toast(__('The recipe is empty.'), 'err');
      return ST.download(JSON.stringify({ format: 'spektra-postup', version: 1, name: s.name, steps }, null, 1), (s.name || 'postup').replace(/[^\w\-]+/g, '_') + '.postup.json', 'application/json');
    }
    if (act === 'import') {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json';
      inp.addEventListener('change', async () => {
        try {
          const d = JSON.parse(await inp.files[0].text());
          const steps = d.steps || (d.macros && d.macros[0] && d.macros[0].steps);
          if (!Array.isArray(steps)) throw new Error(__('file contains no recipe'));
          const targets = sel.length ? sel : [s];
          ST.changeSteps(targets, __('Loaded recipe'), (st) => { st.length = 0; steps.forEach((q) => st.push(q)); });
          ST.status(`${__('Steps')} (${steps.length} ${__('steps) applied to')} ${targets.length} ${ST.tn(targets.length, 'spectrum', 'spectra')}.`);
        } catch (e) { ST.toast(__('Cannot load recipe: ') + ST.errT(e.message), 'err'); }
      });
      return inp.click();
    }
  }

  // ======================= NASTAVENÍ KROKU =======================
  let liveUndo = false;
  /** Živá změna parametru kroku (bez zápisu do Zpět při každém pohybu posuvníku). */
  function live(s, i, mut, done) {
    if (!liveUndo) { ST.pushUndo(__('Edit step')); liveUndo = true; }
    const st = JSON.parse(JSON.stringify(s.steps)); mut(st[i].p, st[i]); ST.rebuild(s, st);
    drawDetail(false); ST.emit('thumbs');
    if (done) { liveUndo = false; ST.emit('panel'); }
  }
  function renderSettings(el, s) {
    const i = S.selStep;
    if (i < 0 || !s.steps[i]) return renderSample(el, s);
    const q = s.steps[i]; const p = q.p || {};
    let h = `<h3>${__('Step settings')} ${i + 1}</h3>`;
    if (q.op === 'baseline') {
      if (p.method === 'adaptive') {
        h += `<div class="hint">${__('Pick the preview that flattens the background without eating into bands. The rating compares the band area with an independent baseline estimate and checks that the background stays flat.')}</div><div class="variants" id="blVars"></div>
          <div class="field"><label>${__('Coarseness')} <b id="blCv">${p.coarse} %</b></label><input type="range" id="blC" min="2" max="50" step="1" value="${p.coarse}"></div>
          <div class="field"><label>${__('Baseline offset')} <b id="blOv">${fmt(+p.offset || 0, 4)}</b></label><input type="range" id="blO" min="-0.05" max="0.05" step="0.0005" value="${+p.offset || 0}"></div>`;
      } else h += `<div class="note info">${__('Method:')} ${esc(p.method)}.</div>`;
      h += `<div class="row"><span class="hint">${__('Method')}</span><select id="blM">${[['adaptive', __('adaptive (coarseness)')], ['als', 'ALS'], ['arpls', 'arPLS'], ['rubber', 'rubberband'], ['poly', __('polynomial')]].map(([k, l]) => `<option value="${k}" ${p.method === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
    } else if (q.op === 'cut' || q.op === 'crop' || q.op === 'offset') {
      const bands = q.op === 'cut' ? bandsIn(ST.stateAt(s, i).x, ST.stateAt(s, i).y, Math.min(p.a, p.b), Math.max(p.a, p.b)) : [];
      h += `<div class="row"><input type="number" id="rA" value="${p.a}" style="width:90px"> – <input type="number" id="rB" value="${p.b}" style="width:90px"> <button id="rPick">${__('select in chart')}</button></div>`;
      if (bands.length) h += `<div class="note warn">${__('There is a narrow band in the region at')} ${bands.map((b) => Math.round(b.x)).join(', ')} ${__('– cutting it out loses signal.')}</div>`;
    } else if (q.op === 'norm' || q.op === 'normBand') {
      const band = q.op === 'normBand';
      h += `<div class="seg" style="margin-bottom:8px"><button id="nMax" class="${band ? '' : 'on'}">${__('To maximum')}</button><button id="nBand" class="${band ? 'on' : ''}">${__('To reference band')}</button></div>`;
      if (band) {
        h += `<div class="row"><input type="number" id="nA" value="${Math.round(p.a)}" style="width:80px"> – <input type="number" id="nB" value="${Math.round(p.b)}" style="width:80px"> <button id="nPick">${__('select in chart')}</button></div>
          <div class="row" style="margin-top:6px"><span class="hint">${__('Measure')}</span><div class="seg"><button id="nH" class="${p.mode !== 'area' ? 'on' : ''}">${__('height')}</button><button id="nAr" class="${p.mode === 'area' ? 'on' : ''}">${__('area#acc')}</button></div></div>`;
      } else h += `<div class="hint">${__('Highest band = 1. In a series where one component changes (e.g. the ester), a reference band of the common backbone (e.g. styrene) is fairer.')}</div>`;
      h += `<div class="row" style="margin-top:8px"><button id="nSug">${__('Suggest a band that does not change in the set')}</button></div><div id="nSugOut"></div>`;
      if (band && ST.selected().length > 1) h += `<div class="row" style="margin-top:6px"><button id="nAll">${__('Same band on all')} ${ST.selected().length} ${__('selected#all')}</button></div>`;
    } else if (q.op === 'phase') {
      const n0 = (v) => (+v || 0).toFixed(1);
      h += `<div class="hint">${__('PH0 turns all signals equally; PH1 grows with the distance from the pivot. Set PH0 on the pivot signal, then PH1 on a signal far from it.')}</div>
        <div class="field"><label>PH0 <b><input type="number" id="phP0n" value="${n0(p.p0)}" step="0.5" style="width:70px">°</b></label><input type="range" id="phP0" min="-180" max="180" step="0.5" value="${+p.p0 || 0}"></div>
        <div class="field"><label>PH1 <b><input type="number" id="phP1n" value="${n0(p.p1)}" step="1" style="width:70px">°</b></label><input type="range" id="phP1" min="${Math.min(-720, Math.floor((+p.p1 || 0) - 360))}" max="${Math.max(720, Math.ceil((+p.p1 || 0) + 360))}" step="1" value="${+p.p1 || 0}"></div>
        <div class="row"><span class="hint">${__('Pivot')}</span> <b>${fmt(+p.pivot || 0, 2)} ppm</b> <button id="phPiv" title="${__('Drag over a signal: its maximum becomes the pivot')}">${__('select in chart')}</button></div>
        <div class="row" style="margin-top:6px"><button id="phAuto">${__('Auto phase')}</button><button id="phZero">${__('Reset to 0')}</button></div>`;
    } else if (q.op === 'despike') {
      h += `<div class="hint">${__('Sharp single-point spikes (cosmic rays) are replaced by a line between neighbouring points.')}</div>`;
    } else if (q.op === 'smooth') {
      h += `<div class="note warn">${__('Smoothing loses information (flattens narrow bands). Use it only if necessary.')}</div><div class="field"><label>${__('Window')} <b id="smWv">${p.w} b.</b></label><input type="range" id="smW" min="5" max="41" step="2" value="${p.w}"></div>`;
    } else {
      h += `<div class="hint">${esc(ST.stepLabel(q))} ${__('– no further settings.')}</div>`;
    }
    el.innerHTML = h;
    // --- vazby ---
    if (q.op === 'baseline' && p.method === 'adaptive') {
      const vars = baselineVariants(s, i); const box = $('blVars');
      box.innerHTML = vars.map((v) => `<div class="var${v.c === p.coarse ? ' on' : ''}" data-c="${v.c}"><canvas></canvas>${v.c} %<span class="loss ${v.cls}">${v.verdict}</span></div>`).join('');
      box.querySelectorAll('.var').forEach((d, k) => requestAnimationFrame(() => ST.thumb(d.querySelector('canvas'), [{ x: vars[k].x, y: vars[k].y, color: s.color }], { reverse: ST.unitX(s).reverse, zero: true })));
      box.addEventListener('click', (e) => { const d = e.target.closest('.var'); if (!d) return; ST.changeSteps([s], __('Baseline coarseness'), (st) => { st[i].p.coarse = +d.dataset.c; }); });
      $('blC').addEventListener('input', (e) => { $('blCv').textContent = e.target.value + ' %'; live(s, i, (pp) => { pp.coarse = +e.target.value; }); });
      $('blC').addEventListener('change', () => { liveUndo = false; ST.emit('panel'); });
      $('blO').addEventListener('input', (e) => { $('blOv').textContent = fmt(+e.target.value, 4); live(s, i, (pp) => { pp.offset = +e.target.value; }); });
      $('blO').addEventListener('change', () => { liveUndo = false; });
    }
    if (q.op === 'baseline') $('blM').addEventListener('change', (e) => ST.changeSteps([s], __('Baseline method'), (st) => {
      const m = e.target.value; st[i].p = Object.assign({ above: 'auto', mode: 'subtract' }, m === 'adaptive' ? { method: m, coarse: 15, coarseUnit: 'pct', offset: 0 } : m === 'poly' ? { method: m, deg: 3 } : m === 'rubber' ? { method: m } : { method: m, lambda: 'auto', p: 0.01 });
    }));
    if (q.op === 'cut' || q.op === 'crop' || q.op === 'offset') {
      const upd = () => ST.changeSteps([s], __('Range edit'), (st) => { st[i].p.a = +$('rA').value; st[i].p.b = +$('rB').value; });
      $('rA').addEventListener('change', upd); $('rB').addEventListener('change', upd);
      $('rPick').addEventListener('click', () => { if (S.view !== 'detail') { S.view = 'detail'; ST.emit('view'); } setTimeout(() => ST.prepChart.pickRange(__('Drag over the new region'), (a, b) => ST.changeSteps([s], __('Range edit'), (st) => { st[i].p.a = Math.round(a); st[i].p.b = Math.round(b); })), 30); });
    }
    if (q.op === 'norm' || q.op === 'normBand') {
      const setBand = (a, b, specs) => ST.changeSteps(specs || [s], __('Normalization to band'), (st, sp) => {
        let k = sp === s ? i : st.findIndex((z) => z.op === 'norm' || z.op === 'normBand');
        const step = { op: 'normBand', p: { a: Math.round(a), b: Math.round(b), mode: (q.op === 'normBand' && p.mode) || 'height' } };
        if (k < 0) { k = insertIndex(st, 'normBand'); st.splice(k, 0, step); } else st[k] = step;
      });
      $('nMax').addEventListener('click', () => ST.changeSteps([s], __('Normalization to maximum'), (st) => { st[i] = { op: 'norm', p: { mode: 'max' } }; }));
      $('nBand').addEventListener('click', () => { if (q.op === 'normBand') return; if (S.view !== 'detail') { S.view = 'detail'; ST.emit('view'); } setTimeout(() => ST.prepChart.pickRange(__('Drag over the reference band'), (a, b) => setBand(a, b)), 30); });
      if ($('nPick')) $('nPick').addEventListener('click', () => ST.prepChart.pickRange(__('Drag over the reference band'), (a, b) => setBand(a, b)));
      if ($('nA')) { const u = () => setBand(+$('nA').value, +$('nB').value); $('nA').addEventListener('change', u); $('nB').addEventListener('change', u); }
      if ($('nH')) { $('nH').addEventListener('click', () => ST.changeSteps([s], __('Normalization – height'), (st) => { st[i].p.mode = 'height'; })); $('nAr').addEventListener('click', () => ST.changeSteps([s], __('Normalization – area'), (st) => { st[i].p.mode = 'area'; })); }
      if ($('nAll')) $('nAll').addEventListener('click', () => setBand(p.a, p.b, ST.selected()));
      $('nSug').addEventListener('click', () => {
        const specs = ST.selected().length > 1 ? ST.selected() : S.spectra;
        if (specs.length < 2) { $('nSugOut').innerHTML = `<div class="note info">${__('A suggestion needs at least 2 spectra in the set (select them in the list).')}</div>`; return; }
        const nIdx = (sp) => { const k = sp.steps.findIndex((z) => z.op === 'norm' || z.op === 'normBand'); return k < 0 ? sp.steps.length : k; };
        const r = invariantBands(specs, nIdx);
        if (!r.length) { $('nSugOut').innerHTML = `<div class="note info">${__('No band found at the same place in all spectra.')}</div>`; return; }
        $('nSugOut').innerHTML = `<div class="note ok">${__('Least changing (')}${specs.length} ${ST.tn(specs.length, 'spectrum', 'spectra')}):</div>` + r.map((b, k) => `<div class="row" style="margin:3px 0"><button data-b="${k}">${Math.round(b.x)} cm⁻¹ (${Math.round(b.a)}–${Math.round(b.b)})</button><span class="hint">${__('spread')} ${Math.round(b.score * 100)} %</span></div>`).join('');
        $('nSugOut').querySelectorAll('[data-b]').forEach((bt) => bt.addEventListener('click', () => { const b = r[+bt.dataset.b]; setBand(b.a, b.b, specs); ST.status(`${__('Normalization to band')} ${Math.round(b.x)} ${__('cm⁻¹ applied to')} ${specs.length} ${ST.tn(specs.length, 'spectrum', 'spectra')}.`); }));
      });
    }
    if (q.op === 'phase') {
      const wrap = (v) => ((v + 540) % 360) - 180;
      const bind = (id, key, norm) => {
        const sl = $(id), nb = $(id + 'n');
        sl.addEventListener('input', () => { nb.value = (+sl.value).toFixed(1); live(s, i, (pp) => { pp[key] = +sl.value; }); });
        sl.addEventListener('change', () => { liveUndo = false; ST.emit('panel'); });
        nb.addEventListener('change', () => { const v = norm(+nb.value || 0); ST.changeSteps([s], __('Phase correction'), (st) => { st[i].p[key] = v; }); });
      };
      bind('phP0', 'p0', wrap); bind('phP1', 'p1', (v) => v);
      $('phAuto').addEventListener('click', () => {
        const t = ST.stateAt(s, i), ap = SS.bruker.autoPhase(t.x, t.y, SS.bruker.hilbertImag(t.y), { pivot: p.pivot });
        ST.changeSteps([s], __('Auto phase'), (st) => { st[i].p = ap; });
      });
      $('phZero').addEventListener('click', () => ST.changeSteps([s], __('Phase correction'), (st) => { st[i].p = { p0: 0, p1: 0, pivot: p.pivot }; }));
      $('phPiv').addEventListener('click', () => { if (S.view !== 'detail') { S.view = 'detail'; ST.emit('view'); } setTimeout(() => ST.prepChart.pickRange(__('Drag over the signal to use as the pivot'), (a, b) => {
        // the pivot only moves the reference point; PH0 is recomputed so the spectrum stays the same
        const lo = Math.min(a, b), hi = Math.max(a, b); let k = -1;
        for (let j = 0; j < s.x.length; j++) if (s.x[j] >= lo && s.x[j] <= hi && (k < 0 || Math.abs(s.y[j]) > Math.abs(s.y[k]))) k = j;
        if (k < 0) return;
        const xs = s.x, xmax = Math.max(xs[0], xs[xs.length - 1]), w = Math.abs(xs[xs.length - 1] - xs[0]) || 1, nv = +xs[k].toFixed(3);
        const p0 = wrap((+p.p0 || 0) + (+p.p1 || 0) * ((xmax - nv) / w - (xmax - (+p.pivot || 0)) / w));
        ST.changeSteps([s], __('Phase pivot'), (st) => { st[i].p = { p0: +p0.toFixed(1), p1: +p.p1 || 0, pivot: nv }; });
      }), 30); });
    }
    if (q.op === 'smooth') {
      $('smW').addEventListener('input', (e) => { $('smWv').textContent = e.target.value + ' b.'; live(s, i, (pp) => { pp.w = +e.target.value; }); });
      $('smW').addEventListener('change', () => { liveUndo = false; ST.emit('panel'); });
    }
  }

  // ---------- short sample card (no step selected); the full page is the Sample module ----------
  function renderSample(el, s) {
    const smp = s.sample || (s.sample = { name: s.name });
    const xr = `${fmt(s.original.x[0], 0)}–${fmt(s.original.x[s.original.x.length - 1], 0)} ${ST.unitX(s).short}`;
    const warn = s.srcChanged ? `<div class="note warn">${__('File')} ${esc(s.srcFile.name)} ${__('changed on disk.')} <button id="smpReload">${__('Reload')}</button></div>` : s.srcMissing ? `<div class="note warn">${__('File')} ${esc(s.srcFile.name)} ${__('is no longer in the folder – the spectrum stays from saved data.')}</div>` : '';
    const peers = ST.samplePeers(s);
    const d = smp.smiles || smp.molfile ? ST.molDepict && ST.molDepict(smp, 240, 130, { avbl: 24 }) : null;
    el.innerHTML = warn + `<h3>${__('Spectrum')}</h3>
      <div class="field"><label>${__('Name')}</label><input type="text" id="smpName" value="${esc(s.name)}" style="width:100%"></div>
      <div class="kv"><span>${__('Sample')}</span><span><b>${esc(ST.sampleKey(s))}</b>${peers.length > 1 ? ` · ${peers.length} ${ST.tn(peers.length, 'spectrum', 'spectra')}` : ''}</span><span>${__('File')}</span><span title="${__('Path inside the open folder (the browser does not reveal the full disk path)')}">${esc(s.srcFile && ST.ws && ST.ws.dir ? (ST.ws.stack || []).map((d) => d.name).concat(ST.ws.name).join('/') + '/' + s.srcFile.name.replace(/\/$/, '') : s.source || '–')}</span><span>${__('Range')}</span><span>${esc(xr)}</span><span>${__('Points')}</span><span>${s.original.x.length}</span><span>${__('Technique')}</span><span>${esc(ST.techLabel(s))}</span></div>
      ${d ? `<div class="mol-box" id="smpMol" style="cursor:pointer" title="${__('Open the sample page')}">${d.svg}</div>` : ''}
      ${(s.tags || []).length ? `<div class="row" style="flex-wrap:wrap;gap:4px;margin-top:6px">${ST.tagChips(s.tags)}</div>` : ''}
      <div class="row" style="margin-top:8px;flex-wrap:wrap;gap:4px"><button class="primary" id="smpOpen" title="${__('Structure, all spectra of the sample, tags, notes and characterization text')}">${__('Sample page →')}</button>${d ? '' : `<button id="smpDraw">${__('Draw structure…')}</button>`}${ST.isGCMS && ST.isGCMS(s) ? `<button id="smpMS">${__('Mass spectrum…')}</button>` : ''}</div>`;
    const open = () => { S.module = 'sample'; ST.emit('all'); };
    $('smpOpen').addEventListener('click', open);
    if ($('smpMol')) $('smpMol').addEventListener('click', open);
    if ($('smpDraw')) $('smpDraw').addEventListener('click', () => ST.editStructure(s));
    if ($('smpMS')) $('smpMS').addEventListener('click', () => ST.msDialog(s));
    if ($('smpReload')) $('smpReload').addEventListener('click', () => ST.reloadFromDisk(s));
    $('smpName').addEventListener('change', (e) => { ST.pushUndo(__('Renaming')); const old = ST.sampleKey(s); s.name = e.target.value.trim() || s.name; if (smp.name === old && peers.length === 1) smp.name = s.name; ST.emit('data'); });
  }

  // ======================= MODUL =======================
  ST.modules = ST.modules || {};
  ST.modules.prep = {
    workbar(el) {
      const s = ST.active(); const sel = ST.selected();
      const ready = S.spectra.filter((q) => q.ready).length;
      el.innerHTML = `<span class="title">${__('Preparation')}</span><div class="seg"><button data-v="grid" class="${S.view === 'grid' ? 'on' : ''}">${__('Set overview')}</button><button data-v="detail" class="${S.view === 'detail' ? 'on' : ''}">${__('Detail')}${s ? ': ' + esc(s.name) : ''}</button></div>
        ${S.view === 'detail' && S.spectra.length > 1 ? `<button class="ghost icon" data-nav="-1" title="${__('Previous spectrum (PgUp)')}">‹</button><button class="ghost icon" data-nav="1" title="${__('Next spectrum (PgDn)')}">›</button>` : ''}
        <span class="sp"></span>${S.spectra.length ? `<span class="hint">${ready}/${S.spectra.length} ${__('ready')}</span>` : ''}
        ${sel.length ? `<button data-act="sugSel" title="${__('Accepts safe suggestions for all selected spectra')}">${__('Suggest steps for selected (')}${sel.length})</button>` : ''}`;
      el.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { S.view = b.dataset.v; ST.emit('view'); }));
      el.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => ST.navSpectrum(+b.dataset.nav)));
      const sg = el.querySelector('[data-act=sugSel]'); if (sg) sg.addEventListener('click', () => acceptAll(sel, false));
    },
    work(el) { if (S.view === 'detail' && ST.active()) renderDetail(el); else { if (chart) { chart.destroy(); chart = null; ST.prepChart = null; } renderGrid(el); } },
    right: renderRight,
    redraw() { if (S.view === 'detail') drawDetail(false); },
    key(e, down) {
      if (e.key === 'v' || e.key === 'V') { if (showOrig !== down) { showOrig = down; drawDetail(false); } return true; }
      if (e.key === 'Escape' && ST.prepChart && ST.prepChart.pick) { ST.prepChart.cancelPick(); return true; }
      return false;
    },
  };
  ST.prepAcceptAll = acceptAll;
  ST.prepAdd = (kind) => { const s = ST.active(); if (!s) return ST.toast(__('Select a spectrum first.'), 'err'); addStep(s, kind, document.querySelector('[data-add="more"]') || document.body); };
  ST.prepAction = (act) => { const s = ST.active(); if (!s) return ST.toast(__('Select a spectrum first.'), 'err'); setAction(s, act, document.querySelector(`[data-act="${act}"]`) || document.querySelector('#right .sec:last-child button') || document.body); };
  ST.invariantBands = invariantBands;
})();
