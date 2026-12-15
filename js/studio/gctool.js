/* Spektra Studio – Analysis / GC-MS: TIC chromatogram with peaks on top, mass spectrum of the selected
   retention time in the lower panel (click a peak or a table row), background subtraction, copy as text / table. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio;
  const $ = (id) => document.getElementById(id);
  const esc = ST.esc, fmt = ST.fmt;
  const G = ST.gcState = { t: null, bg: true, id: null };

  function data(s, ctx) {
    const r = ST.msData && ST.msData.get(s.id);
    if (r) return r;
    // one attempt per spectrum (msOf reads the .D folder again; it may be unavailable)
    if (ST.msOf && !G.loading && G.tried !== s.id) { G.loading = true; G.tried = s.id; const done = () => { G.loading = false; ctx.refresh(); }; ST.msOf(s).then(done, done); }
    return null;
  }

  function draw(ctx, reset) {
    const s = ST.active();
    if (!s || !ST.isGCMS(s)) { ctx.main.set({ series: s ? [{ x: s.x, y: s.y, color: s.color, width: 1 }] : [], regions: [], marks: [], dots: [], xUnit: s ? s.xUnit : 'min', keepView: !reset }); lowerHtml(null); return; }
    if (G.id !== s.id) { G.id = s.id; G.t = null; }
    const r = data(s, ctx);
    const L = ST.msLib;
    const peaks = r ? L.mainPeaks(s, r) : [];
    if (G.t == null && peaks.length) G.t = peaks.reduce((a, b) => (b.h > a.h ? b : a)).t;
    const marks = peaks.slice().sort((a, b) => b.h - a.h).slice(0, 15).map((p) => ({ x: p.t, color: '#9aa3b2', label: fmt(p.t, 2) }));
    if (G.t != null) marks.push({ x: G.t, color: '#2f6fde', label: `${fmt(G.t, 3)} min` });
    ctx.main.set({ series: [{ x: s.x, y: s.y, color: s.color, width: 1.1 }], regions: [], marks, dots: [], xUnit: 'min', yLabel: ST.unitYLabel(s), keepView: !reset, zero: false, xRange: null });
    lowerHtml(s, r, peaks);
  }

  function lowerHtml(s, r, peaks) {
    const el = $('anLower'); if (!el) return;
    if (!s) { el.innerHTML = `<div class="placeholder" style="padding:16px"><span class="hint">${__('Select a GC-MS chromatogram (Agilent .D folder).')}</span></div>`; return; }
    if (!r) { el.innerHTML = `<div class="placeholder" style="padding:16px"><span class="hint">${G.loading ? __('Loading MS data…') : __('The MS data are not loaded – open the folder with the .D data again.')}</span></div>`; return; }
    if (G.t == null) { el.innerHTML = `<div class="placeholder" style="padding:16px"><span class="hint">${__('Click in the chromatogram to show the mass spectrum at that time.')}</span></div>`; return; }
    const sp = ST.msLib.spectrumAt(r.data, G.t, G.bg); G.sp = sp;
    el.innerHTML = `<div class="ms-lower"><div class="lower-head">${__('Mass spectrum')} · ${__('Scan')} ${sp.scan + 1} · t = ${fmt(sp.t, 3)} min${G.bg ? ' · ' + __('background subtracted') : ''}</div>${ST.msLib.svgOf(sp)}</div>`;
  }

  function click(p, ctx) { const s = ST.active(); if (!s || !ST.isGCMS(s)) return; G.t = p.x; ctx.refresh(); }

  function msText(sp) {
    const top = Math.max(...sp.pairs.map((q) => q[1]));
    const t = SS.nmr.textMS(sp.pairs.map(([mz, v]) => ({ mz, rel: v / top * 100 })).filter((q) => q.rel >= 5).sort((a, b) => b.rel - a.rel).slice(0, 12));
    return { html: `${t.html.replace(/\.$/, '')} (<i>t</i><sub>R</sub> = ${fmt(sp.t, 2)} min).`, text: `${t.text.replace(/\.$/, '')} (t_R = ${fmt(sp.t, 2)} min).` };
  }

  function right(el, ctx) {
    const s = ST.active();
    if (!s || !ST.isGCMS(s)) { el.innerHTML = `<div class="sec"><h3>GC-MS</h3><p class="hint">${__('Select a GC-MS chromatogram (Agilent .D folder).')}</p></div>`; return; }
    const r = ST.msData && ST.msData.get(s.id);
    const peaks = r ? ST.msLib.mainPeaks(s, r) : [];
    const m = s.meta || {};
    let h = `<div class="sec"><h3>${esc(s.name)}</h3><div class="kv">${[['Sample', __('Sample')], ['Acquired', __('Acquired')], ['Method', __('Method')], ['Scans', __('Scans')]].filter(([k]) => m[k] != null).map(([k, lb]) => `<span>${lb}</span><span>${esc(m[k])}</span>`).join('')}</div></div>`;
    h += `<div class="sec"><h3>${__('Peaks')}</h3>${peaks.length ? `<table class="ftable gcp"><thead><tr><th>t (min)</th><th>${r && r.peaks && r.peaks.length ? __('area %') : __('height')}</th></tr></thead><tbody>${peaks.map((p) => `<tr data-t="${p.t}" class="${G.t != null && Math.abs(p.t - G.t) < 0.005 ? 'sel' : ''}"><td>${fmt(p.t, 3)}</td><td>${p.pct != null ? fmt(p.pct, 1) : fmt(p.h, 0)}</td></tr>`).join('')}</tbody></table>` : `<p class="hint">${r ? __('No peaks found.') : __('Loading MS data…')}</p>`}
      <p class="hint">${__('Peaks: from the ChemStation integration (RESULTS.CSV) when present, otherwise the largest maxima of the TIC. Identify compounds by comparing with a library (NIST).')}</p></div>`;
    h += `<div class="sec"><h3>${__('Mass spectrum')}</h3><label class="chk"><input type="checkbox" id="gcBg" ${G.bg ? 'checked' : ''}> ${__('subtract background (scans before the peak)')}</label>
      <div class="row" style="margin-top:6px;gap:4px"><button class="primary" id="gcText" ${G.sp ? '' : 'disabled'}>${__('Copy as text')}</button><button id="gcTable" ${G.sp ? '' : 'disabled'}>${__('Copy table')}</button></div></div>`;
    el.innerHTML = h;
    el.querySelectorAll('tr[data-t]').forEach((tr) => tr.addEventListener('click', () => { G.t = +tr.dataset.t; ctx.refresh(); }));
    $('gcBg').addEventListener('change', (e) => { G.bg = e.target.checked; ctx.refresh(); });
    $('gcText').addEventListener('click', () => { if (G.sp) { const t = msText(G.sp); ST.copyRich(t.html, t.text); } });
    $('gcTable').addEventListener('click', () => { if (G.sp) navigator.clipboard.writeText(['m/z\t' + __('abundance')].concat(G.sp.pairs.map((p) => p[0] + '\t' + Math.round(p[1]))).join('\n')).then(() => ST.toast(__('Table copied.'), 'ok')); });
  }

  ST.gcTool = { draw, right, click };
})();
