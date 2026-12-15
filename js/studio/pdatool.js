/* Spektra Studio – Analysis / HPLC-PDA: chromatogram (max plot) on top, UV spectrum at the selected time below
   (click in the chromatogram or a peak in the table), background subtraction, λmax, add the spectrum to the set,
   chromatogram at a chosen wavelength. The time × wavelength matrix comes from the .lcd reader (SS.pdaData). */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio;
  const $ = (id) => document.getElementById(id);
  const esc = ST.esc, fmt = ST.fmt;
  const P = ST.pdaState = { t: null, bg: false, id: null, lam: 254, bw: 4, view: 'uv' };

  ST.isPDA = (s) => !!s && (ST.isChrom(s) || s.xUnit === 'mL') && /PDA/i.test((s.meta && s.meta.Technique) || '');
  // time (min) for HPLC, volume (mL) for flash chromatography
  const vol = (s) => s && s.xUnit === 'mL';
  const at = (s, v, d) => (vol(s) ? `V = ${fmt(v, d)} mL` : `t = ${fmt(v, d)} min`);
  const unitOf = (s) => (vol(s) ? 'mL' : 'min');
  const span = (s) => Math.abs(s.x[s.x.length - 1] - s.x[0]) || 1;

  /** Matrix of the chromatogram: in memory, or read again from its file in the open folder (one try per spectrum). */
  function data(s, ctx) {
    const d = SS.pdaData && SS.pdaData.get(s.id);
    if (d) return d;
    const W = ST.ws;
    if (W && W.dir && s.srcFile && !P.loading && P.tried !== s.id) {
      P.loading = true; P.tried = s.id;
      (async () => {
        try {
          let r;
          if (s.srcFile.folder === 'agilent') r = (await SS.agilent.readFolderAll(SS.bruker.fromHandle(await ST.wsDirAt(s.srcFile.name)))).spectra;
          else { const f = await (await W.dir.getFileHandle(s.srcFile.name)).getFile(); r = await SS.io.loadBuffer(f.name, await f.arrayBuffer()); }
          const q = (r || []).find((x) => SS.pdaData.has(x.id)), m = q && SS.pdaData.get(q.id);
          if (m) { SS.pdaData.set(s.id, m); (r || []).forEach((x) => SS.pdaData.delete(x.id)); }
        } catch (e) { /* file not in this folder */ }
        P.loading = false; ctx.refresh();
      })();
    }
    return null;
  }
  /** Peaks of the chromatogram: maxima rising at least 3 % of the highest one above the higher of the two minima
      within ±0.5 min (prominence), at least 0.1 min apart. */
  function peaksOf(s) {
    const x = s.x, y = s.y, n = y.length; let hi = -Infinity, lo = Infinity;
    const win = vol(s) ? span(s) * 0.03 : 0.5, sep = vol(s) ? span(s) * 0.006 : 0.1;
    for (let i = 0; i < n; i++) { if (y[i] > hi) hi = y[i]; if (y[i] < lo) lo = y[i]; }
    const c = [];
    for (let i = 1; i < n - 1; i++) {
      if (!(y[i] >= y[i - 1] && y[i] > y[i + 1])) continue;
      let l = y[i], r = y[i];
      for (let k = i - 1; k >= 0 && x[i] - x[k] <= win; k--) { if (y[k] > y[i]) { l = Infinity; break; } if (y[k] < l) l = y[k]; }
      for (let k = i + 1; k < n && x[k] - x[i] <= win; k++) { if (y[k] > y[i]) { r = Infinity; break; } if (y[k] < r) r = y[k]; }
      const prom = y[i] - Math.max(l, r);
      if (Number.isFinite(prom) && prom >= 0.03 * (hi - lo)) c.push({ t: x[i], h: y[i], prom });
    }
    const out = [];
    for (const p of c.sort((a, b) => b.h - a.h)) if (out.every((q) => Math.abs(q.t - p.t) >= sep)) out.push(p);
    return out.slice(0, 25).sort((a, b) => a.t - b.t);
  }
  const near = (d, t) => { let i = 0; for (let k = 0; k < d.t.length; k++) if (Math.abs(d.t[k] - t) < Math.abs(d.t[i] - t)) i = k; return i; };

  /** UV spectrum at time t (nearest point); with background: minus the spectrum at the lowest point of the chromatogram
      within 0.5 min before (the start of the peak). */
  function uvAt(s, d, t, bg) {
    const i = near(d, t), r = d.rows[i], y = new Float64Array(d.wl.length);
    for (let k = 0; k < y.length; k++) y[k] = r[k] * d.scale;
    let ref = null;
    if (bg) {
      let j = -1; for (let k = 0; k < i; k++) if (d.t[i] - d.t[k] <= (vol(s) ? span(s) * 0.03 : 0.5) && (j < 0 || s.original.y[k] < s.original.y[j])) j = k;
      if (j >= 0 && j < i) { ref = d.t[j]; for (let k = 0; k < y.length; k++) y[k] -= d.rows[j][k] * d.scale; }
    }
    return { i, t: d.t[i], x: d.wl, y, ref };
  }
  /** Absorption maxima above 205 nm (≥ 10 % of the largest one there). */
  function lmax(sp) {
    const x = sp.x, y = sp.y, out = []; let hi = 0;
    for (let k = 0; k < y.length; k++) if (x[k] >= 205 && y[k] > hi) hi = y[k];
    if (!(hi > 0)) return out;
    for (let k = 4; k < y.length - 4; k++) {
      if (x[k] < 205 || y[k] < 0.1 * hi) continue;
      let top = true; for (let q = -4; q <= 4; q++) if (y[k + q] > y[k]) { top = false; break; }
      if (top && !out.some((o) => Math.abs(o.x - x[k]) < 8)) out.push({ x: x[k], y: y[k] });
    }
    return out;
  }
  function svgOf(sp, mx) {
    const W = 640, H = 230, L = 50, B = 28, T = 16;
    const x0 = sp.x[0], x1 = sp.x[sp.x.length - 1];
    let lo = 0, hi = 0; for (let k = 0; k < sp.y.length; k++) { if (sp.x[k] < 200) continue; if (sp.y[k] > hi) hi = sp.y[k]; if (sp.y[k] < lo) lo = sp.y[k]; }
    if (!(hi > lo)) hi = lo + 1; hi *= 1.08;
    const X = (v) => L + (v - x0) / (x1 - x0) * (W - L - 8), Y = (v) => H - B - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * (H - B - T);
    let g = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;font:11px system-ui,sans-serif">`;
    g += `<line x1="${L}" y1="${H - B}" x2="${W - 8}" y2="${H - B}" stroke="#333"/><line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="#333"/>`;
    for (let v = Math.ceil(x0 / 100) * 100; v <= x1; v += 100) g += `<line x1="${X(v)}" y1="${H - B}" x2="${X(v)}" y2="${H - B + 4}" stroke="#333"/><text x="${X(v)}" y="${H - B + 16}" text-anchor="middle">${v}</text>`;
    for (const v of [lo, (lo + hi) / 2, hi]) g += `<text x="${L - 5}" y="${Y(v) + 4}" text-anchor="end">${fmt(v, Math.abs(hi) < 10 ? 2 : 0)}</text>`;
    if (lo < 0) g += `<line x1="${L}" y1="${Y(0)}" x2="${W - 8}" y2="${Y(0)}" stroke="#ccc" stroke-dasharray="3 3"/>`;
    g += `<polyline fill="none" stroke="#2f6fde" stroke-width="1.4" points="${Array.from(sp.y, (v, k) => `${X(sp.x[k]).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}"/>`;
    for (const m of mx) g += `<line x1="${X(m.x)}" y1="${Y(m.y) - 2}" x2="${X(m.x)}" y2="${Y(m.y) - 10}" stroke="#c0392b"/><text x="${X(m.x)}" y="${Y(m.y) - 13}" text-anchor="middle" fill="#c0392b">${Math.round(m.x)}</text>`;
    g += `<text x="${(L + W) / 2}" y="${H - 1}" text-anchor="middle">λ (nm)</text><text transform="translate(11 ${(H - B) / 2}) rotate(-90)" text-anchor="middle">mAU</text></svg>`;
    return g;
  }

  function draw(ctx, reset) {
    const s = ST.active();
    if (!ST.isPDA(s)) { ctx.main.set({ series: s ? [{ x: s.x, y: s.y, color: s.color, width: 1 }] : [], regions: [], marks: [], dots: [], xUnit: s ? s.xUnit : 'min', keepView: !reset }); lower(null); return; }
    if (P.id !== s.id) { P.id = s.id; P.t = null; }
    const d = data(s, ctx);
    const peaks = peaksOf(s);
    if (P.t == null && peaks.length) P.t = peaks.reduce((a, b) => (b.h > a.h ? b : a)).t;
    const marks = peaks.slice().sort((a, b) => b.h - a.h).slice(0, 15).map((p) => ({ x: p.t, color: '#9aa3b2', label: fmt(p.t, 2) }));
    if (P.t != null) marks.push({ x: P.t, color: '#2f6fde', label: `${fmt(P.t, vol(s) ? 1 : 3)} ${unitOf(s)}` });
    ctx.main.set({ series: [{ x: s.x, y: s.y, color: s.color, width: 1.1 }], regions: [], marks, dots: [], xUnit: s.xUnit, yLabel: ST.unitYLabel(s), keepView: !reset, zero: false, xRange: null });
    lower(s, d, ctx);
  }
  function lower(s, d, ctx) {
    const el = $('anLower'); if (!el) return;
    P.sp = null;
    const ph = (t) => `<div class="placeholder" style="padding:16px"><span class="hint">${t}</span></div>`;
    if (!s) { el.innerHTML = ph(__('Select a chromatogram with diode-array data (Shimadzu .lcd, Agilent .UV, Biotage .result.spectrum).')); return; }
    if (!d) { el.innerHTML = ph(P.loading ? __('Loading PDA data…') : __('The PDA data are not in memory – open the folder with the .lcd file again.')); return; }
    const tabs = `<span class="seg sm pda-tabs"><button data-pv="uv" class="${P.view === 'uv' ? 'on' : ''}">${__('UV spectrum')}</button><button data-pv="map" class="${P.view === 'map' ? 'on' : ''}">${__('3D map')}</button></span> `;
    const wire = () => el.querySelectorAll('[data-pv]').forEach((b) => b.addEventListener('click', () => { P.view = b.dataset.pv; ctx.refresh(); }));
    if (P.view === 'map') { if (P.t != null) { P.sp = uvAt(s, d, P.t, P.bg); P.mx = lmax(P.sp); } mapView(el, s, d, ctx, tabs); wire(); return; }
    if (P.t == null) { el.innerHTML = tabs + ph(__('Click in the chromatogram to show the UV spectrum at that time.')); wire(); return; }
    const sp = P.sp = uvAt(s, d, P.t, P.bg), mx = P.mx = lmax(sp);
    el.innerHTML = `<div class="ms-lower"><div class="lower-head">${tabs}${__('UV spectrum')} · ${at(s, sp.t, vol(s) ? 1 : 3)}${sp.ref != null ? ` · ${__('minus spectrum at')} ${fmt(sp.ref, 2)} ${unitOf(s)}` : ''}${mx.length ? ` · λ<sub>max</sub> ${mx.map((m) => Math.round(m.x)).join(', ')} nm` : ''}</div>${svgOf(sp, mx)}</div>`;
    wire();
  }
  /** Colour scale as in instrument software (blue → cyan → green → yellow → red). */
  function jet(v) {
    const r = Math.max(0, Math.min(1, 1.5 - Math.abs(4 * v - 3))), g = Math.max(0, Math.min(1, 1.5 - Math.abs(4 * v - 2))), b = Math.max(0, Math.min(1, 1.5 - Math.abs(4 * v - 1)));
    return [r * 255, g * 255, b * 255];
  }
  /** 3D map: time / volume across, wavelength up, absorbance as colour. Click = UV spectrum there + that wavelength
      for "Chromatogram at wavelength". */
  function mapView(el, s, d, ctx, tabs) {
    el.innerHTML = `<div class="ms-lower pda-map"><div class="lower-head">${tabs}<span id="pdaMapRead" class="hint">${__('Click the map: UV spectrum at that time, wavelength for the chromatogram.')}</span></div><canvas id="pdaMap"></canvas></div>`;
    const cv = $('pdaMap'), box = el.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const W = Math.max(200, Math.floor(el.clientWidth - 28)), H = Math.max(120, Math.floor(el.clientHeight - 52));
    cv.style.width = W + 'px'; cv.style.height = H + 'px'; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const L = 44, B = 22, T = 6, R = 8, pw = W - L - R, ph = H - T - B;
    const t = d.t, wl = d.wl, nt = t.length, nw = wl.length;
    const w0 = Math.max(0, wl.findIndex((w) => w >= 200));
    // up to the longest wavelength that still absorbs somewhere (+ 40 nm), so the map is not mostly empty
    const colMax = new Float64Array(nw); for (let i = 0; i < nt; i += Math.max(1, nt >> 9)) { const r = d.rows[i]; for (let k = 0; k < nw; k++) if (r[k] > colMax[k]) colMax[k] = r[k]; }
    let top = 0; for (let k = w0; k < nw; k++) if (colMax[k] > top) top = colMax[k];
    let w1 = nw - 1; while (w1 > w0 + 10 && colMax[w1] < 0.03 * top) w1--;
    w1 = Math.min(nw - 1, wl.findIndex((w) => w >= wl[w1] + 40) < 0 ? nw - 1 : wl.findIndex((w) => w >= wl[w1] + 40));
    // colour range: 0 … 99.5th percentile of the matrix (a few saturated points do not wash out the rest)
    const sample = []; for (let i = 0; i < nt; i += Math.max(1, nt >> 8)) for (let k = w0; k <= w1; k += 4) sample.push(d.rows[i][k]);
    sample.sort((a, b) => a - b); const hi = sample[Math.floor(sample.length * 0.995)] || 1, lo = 0; // below zero (baseline drift) = deepest blue
    const img = c.createImageData(Math.round(pw * dpr), Math.round(ph * dpr)), IW = img.width, IH = img.height;
    for (let px = 0; px < IW; px++) {
      const i = Math.min(nt - 1, Math.floor(px / IW * nt)), row = d.rows[i];
      for (let py = 0; py < IH; py++) {
        const k = Math.min(w1, w0 + Math.floor((1 - (py + 0.5) / IH) * (w1 - w0 + 1)));
        const v = Math.sqrt(Math.max(0, Math.min(1, (row[k] - lo) / (hi - lo)))), [r, g, b] = jet(v), o = (py * IW + px) * 4;
        img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
      }
    }
    c.putImageData(img, Math.round(L * dpr), Math.round(T * dpr));
    c.font = '11px Segoe UI, system-ui, sans-serif'; c.fillStyle = '#5b6475'; c.strokeStyle = '#cfd4dc';
    c.strokeRect(L + 0.5, T + 0.5, pw, ph);
    const X = (v) => L + (v - t[0]) / (t[nt - 1] - t[0]) * pw, Y = (w) => T + (1 - (w - wl[w0]) / (wl[w1] - wl[w0])) * ph;
    c.textAlign = 'center'; c.textBaseline = 'top';
    for (const v of SS.math.ticks(t[0], t[nt - 1], Math.max(3, Math.round(pw / 90))).ticks) c.fillText(fmt(v, 0), X(v), T + ph + 4);
    c.textAlign = 'right'; c.textBaseline = 'middle';
    const wStep = wl[w1] - wl[w0] > 300 ? 100 : 50; for (let w = Math.ceil(wl[w0] / wStep) * wStep; w <= wl[w1]; w += wStep) c.fillText(w, L - 4, Y(w));
    c.save(); c.translate(10, T + ph / 2); c.rotate(-Math.PI / 2); c.textAlign = 'center'; c.fillText('λ (nm)', 0, 0); c.restore();
    if (P.t != null) { c.strokeStyle = '#fff'; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(X(P.t), T); c.lineTo(X(P.t), T + ph); c.stroke(); c.setLineDash([]); }
    if (P.lam) { c.strokeStyle = 'rgba(255,255,255,.8)'; c.setLineDash([2, 3]); c.beginPath(); c.moveTo(L, Y(P.lam)); c.lineTo(L + pw, Y(P.lam)); c.stroke(); c.setLineDash([]); }
    const inv = (e) => { const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; if (px < L || px > L + pw || py < T || py > T + ph) return null; const tv = t[0] + (px - L) / pw * (t[nt - 1] - t[0]), w = wl[w0] + (1 - (py - T) / ph) * (wl[w1] - wl[w0]); return { t: tv, w }; };
    cv.addEventListener('mousemove', (e) => {
      const q = inv(e), out = $('pdaMapRead'); if (!out) return; if (!q) { out.textContent = ''; return; }
      let i = 0; for (let k = 0; k < nt; k++) if (Math.abs(t[k] - q.t) < Math.abs(t[i] - q.t)) i = k;
      let kk = 0; for (let k = 0; k < nw; k++) if (Math.abs(wl[k] - q.w) < Math.abs(wl[kk] - q.w)) kk = k;
      out.textContent = `${at(s, t[i], vol(s) ? 1 : 3)} · λ = ${fmt(wl[kk], 0)} nm · ${fmt(d.rows[i][kk] * d.scale, 1)} mAU`;
    });
    cv.addEventListener('click', (e) => { const q = inv(e); if (!q) return; P.t = q.t; P.lam = Math.round(q.w); ctx.refresh(); });
  }
  function click(p, ctx) { const s = ST.active(); if (!ST.isPDA(s)) return; P.t = p.x; ctx.refresh(); }

  /** Chromatogram at λ ± bw/2 (average over the band) as a new spectrum. */
  function chromAt(s, d, lam, bw) {
    const ks = []; d.wl.forEach((w, k) => { if (Math.abs(w - lam) <= bw / 2) ks.push(k); });
    if (!ks.length) { let k0 = 0; d.wl.forEach((w, k) => { if (Math.abs(w - lam) < Math.abs(d.wl[k0] - lam)) k0 = k; }); ks.push(k0); }
    const y = d.rows.map((r) => ks.reduce((a, k) => a + r[k], 0) / ks.length * d.scale);
    const smp = (s.sample && s.sample.name) || s.name;
    return SS.makeSpectrum({ name: `${smp} – ${Math.round(lam)} nm`, x: d.t, y, xUnit: s.xUnit, yUnit: 'mAU', meta: Object.assign({}, s.meta, { Detection: `${Math.round(lam)} nm${ks.length > 1 ? ` (± ${bw / 2} nm)` : ''}` }), source: s.source });
  }

  function right(el, ctx) {
    const s = ST.active();
    if (!ST.isPDA(s)) { el.innerHTML = `<div class="sec"><h3>HPLC-PDA</h3><p class="hint">${__('Select a chromatogram with diode-array data (Shimadzu .lcd, Agilent .UV, Biotage .result.spectrum).')}</p></div>`; return; }
    const d = SS.pdaData && SS.pdaData.get(s.id);
    const peaks = peaksOf(s);
    const m = s.meta || {};
    let h = `<div class="sec"><h3>${esc(s.name)}</h3><div class="kv">${[['Wavelengths', __('Wavelengths')], ['Detection', __('Detection')]].filter(([k]) => m[k] != null).map(([k, lb]) => `<span>${lb}</span><span>${esc(m[k])}</span>`).join('')}</div></div>`;
    h += `<div class="sec"><h3>${__('Peaks')}</h3>${peaks.length ? `<table class="ftable gcp"><thead><tr><th>${vol(s) ? 'V (mL)' : 't (min)'}</th><th>${__('height')} (mAU)</th></tr></thead><tbody>${peaks.map((p) => `<tr data-t="${p.t}" class="${P.t != null && Math.abs(p.t - P.t) < 0.005 ? 'sel' : ''}"><td>${fmt(p.t, vol(s) ? 1 : 3)}</td><td>${fmt(p.h, 0)}</td></tr>`).join('')}</tbody></table>` : `<p class="hint">${__('No peaks found.')}</p>`}</div>`;
    h += `<div class="sec"><h3>${__('UV spectrum')}</h3><label class="chk"><input type="checkbox" id="pdaBg" ${P.bg ? 'checked' : ''}> ${__('subtract background (spectrum at the start of the peak)')}</label>
      <div class="row" style="margin-top:6px;gap:4px;flex-wrap:wrap"><button class="primary" id="pdaAdd" ${P.sp ? '' : 'disabled'}>${__('Add UV spectrum to set')}</button><button id="pdaText" ${P.mx && P.mx.length ? '' : 'disabled'}>${__('Copy λmax')}</button></div></div>`;
    h += `<div class="sec"><h3>${__('Chromatogram at wavelength')}</h3><div class="row" style="gap:4px;align-items:center">λ <input type="number" id="pdaLam" value="${P.lam}" min="190" max="800" style="width:70px"> nm ± <input type="number" id="pdaBw" value="${P.bw / 2}" min="0" max="50" style="width:50px"> <button id="pdaChrom" ${d ? '' : 'disabled'}>${__('Add')}</button></div>
      <p class="hint">${__('Adds the chromatogram at this wavelength (averaged over the band) to the set.')}</p></div>`;
    el.innerHTML = h;
    el.querySelectorAll('tr[data-t]').forEach((tr) => tr.addEventListener('click', () => { P.t = +tr.dataset.t; ctx.refresh(); }));
    $('pdaBg').addEventListener('change', (e) => { P.bg = e.target.checked; ctx.refresh(); });
    $('pdaAdd').addEventListener('click', () => {
      const sp = P.sp; if (!sp) return;
      const smp = (s.sample && s.sample.name) || s.name;
      const n = SS.makeSpectrum({ name: `${smp} – UV ${fmt(sp.t, vol(s) ? 1 : 2)} ${unitOf(s)}`, x: sp.x, y: sp.y, xUnit: 'nm', yUnit: 'mAU', meta: { Technique: 'UV-Vis', Instrument: m.Instrument || 'PDA', [vol(s) ? 'Elution volume' : 'Retention time']: `${fmt(sp.t, 3)} ${unitOf(s)}`, ...(sp.ref != null ? { Background: `${fmt(sp.ref, 3)} ${unitOf(s)}` } : {}) }, source: s.source });
      n.sample = Object.assign({}, s.sample || { name: smp });
      addKeep([n], __('UV spectrum from chromatogram'), s);
      ST.toast(`${__('Added')}: ${n.name}`, 'ok');
    });
    $('pdaText').addEventListener('click', () => {
      const sp = P.sp, mx = P.mx; if (!sp || !mx.length) return;
      const l = mx.map((q) => Math.round(q.x)).join(', ');
      ST.copyRich(vol(s) ? `UV (<i>V</i> = ${fmt(sp.t, 1)} mL): λ<sub>max</sub> = ${l} nm.` : `UV (<i>t</i><sub>R</sub> = ${fmt(sp.t, 2)} min): λ<sub>max</sub> = ${l} nm.`, vol(s) ? `UV (V = ${fmt(sp.t, 1)} mL): λmax = ${l} nm.` : `UV (t_R = ${fmt(sp.t, 2)} min): λmax = ${l} nm.`);
    });
    $('pdaChrom').addEventListener('click', () => {
      const lam = parseFloat($('pdaLam').value), half = Math.max(0, parseFloat($('pdaBw').value) || 0);
      if (!d || !Number.isFinite(lam)) return;
      P.lam = lam; P.bw = 2 * half;
      const c = chromAt(s, d, lam, 2 * half); c.sample = Object.assign({}, s.sample || {});
      SS.pdaData.set(c.id, d); // the new trace has the same matrix behind it
      addKeep([c], __('Chromatogram at wavelength'), s); ST.toast(`${__('Added')}: ${c.name}`, 'ok');
    });
  }

  /** Add to the set but stay on the chromatogram in this tool. */
  function addKeep(list, label, s) {
    const sel = new Set(S().selected), view = S().view;
    ST.addSpectra(list, label);
    S().activeId = s.id; S().selected = sel; S().view = view;
    ST.emit('select');
  }
  const S = () => ST.state;

  ST.pdaTool = { draw, right, click, uvAt, lmax, chromAt };
})();
