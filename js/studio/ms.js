/* Spektra Studio – GC-MS: TIC chromatograms (Agilent .D) and mass spectra at a retention time. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio, S = ST.state;
  const $ = (id) => document.getElementById(id);
  const esc = ST.esc, fmt = ST.fmt;

  ST.isChrom = (s) => s.xUnit === 'min' || s.xUnit === 's';
  ST.isGCMS = (s) => ST.isChrom(s) && /GC-MS|MS \(TIC\)/i.test(JSON.stringify(s.meta || {}));
  /** Raw MS data per spectrum id (kept in memory only; reloaded from the folder when needed). */
  ST.msData = ST.msData || new Map();

  ST.msOf = async (s) => {
    if (ST.msData.has(s.id)) return ST.msData.get(s.id);
    const W = ST.ws;
    if (W && W.dir && s.srcFile && s.srcFile.folder === 'agilent') {
      const d = SS.bruker.fromHandle(await ST.wsDirAt(s.srcFile.name));
      const g = await SS.agilent.readFolderAll(d);
      const n = g.spectra.find((q) => g.ms.has(q.id) && (!s.srcFile.part || (q.srcFile && q.srcFile.part === s.srcFile.part)));
      const r = n ? g.ms.get(n.id) : null; if (r) ST.msData.set(s.id, r); return r;
    }
    return null;
  };

  /** Retention times of the main peaks: ChemStation integration if present, else local maxima of the TIC. */
  function mainPeaks(s, r) {
    if (r && r.peaks && r.peaks.length) return r.peaks.map((p) => ({ t: p.rt, h: p.height, pct: p.pctTotal }));
    const x = s.original.x, y = s.original.y, out = [];
    const sorted = Array.from(y).sort((a, b) => a - b); const base = sorted[Math.floor(sorted.length * 0.5)];
    const ymax = sorted[sorted.length - 1];
    for (let i = 3; i < y.length - 3; i++) {
      if (y[i] - base < 0.03 * (ymax - base)) continue;
      let top = true; for (let k = -3; k <= 3; k++) if (y[i + k] > y[i]) { top = false; break; }
      if (top) out.push({ t: x[i], h: y[i] - base });
    }
    return out.sort((p, q) => q.h - p.h).slice(0, 25).sort((p, q) => p.t - q.t);
  }

  /** Mass spectrum at time t: apex scan, background-subtracted with the average of scans 10–20 before (optional). */
  function spectrumAt(d, t, bg) {
    let i = 0; for (let k = 0; k < d.times.length; k++) if (Math.abs(d.times[k] - t) < Math.abs(d.times[i] - t)) i = k;
    const sp = d.spectrum(i);
    const m = new Map();
    for (let j = 0; j < sp.mz.length; j++) { const k = Math.round(sp.mz[j]); m.set(k, (m.get(k) || 0) + sp.y[j]); }
    if (bg) {
      const n0 = Math.max(0, i - 20), n1 = Math.max(0, i - 10), cnt = n1 - n0;
      for (let q = n0; q < n1; q++) { const b = d.spectrum(q); for (let j = 0; j < b.mz.length; j++) { const k = Math.round(b.mz[j]); if (m.has(k)) m.set(k, m.get(k) - b.y[j] / cnt); } }
    }
    const pairs = [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => a[0] - b[0]);
    return { scan: i, t: d.times[i], pairs };
  }

  function svgOf(sp) {
    const W = 640, H = 260, L = 46, B = 28, T = 14;
    if (!sp.pairs.length) return `<p class="hint">${__('No ions in this scan.')}</p>`;
    const mz0 = Math.max(0, Math.floor(sp.pairs[0][0] / 10) * 10 - 10), mz1 = Math.ceil(sp.pairs[sp.pairs.length - 1][0] / 10) * 10 + 10;
    const ymax = Math.max(...sp.pairs.map((p) => p[1]));
    const X = (m) => L + (m - mz0) / (mz1 - mz0) * (W - L - 8), Y = (v) => H - B - v / ymax * (H - B - T);
    const top = [...sp.pairs].sort((a, b) => b[1] - a[1]).slice(0, 10).map((p) => p[0]);
    let g = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;font:11px system-ui,sans-serif">`;
    g += `<line x1="${L}" y1="${H - B}" x2="${W - 8}" y2="${H - B}" stroke="#333"/><line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="#333"/>`;
    const step = (mz1 - mz0) > 400 ? 100 : (mz1 - mz0) > 150 ? 50 : 20;
    for (let m = Math.ceil(mz0 / step) * step; m <= mz1; m += step) g += `<line x1="${X(m)}" y1="${H - B}" x2="${X(m)}" y2="${H - B + 4}" stroke="#333"/><text x="${X(m)}" y="${H - B + 16}" text-anchor="middle">${m}</text>`;
    for (const v of [0, 50, 100]) g += `<text x="${L - 5}" y="${Y(v / 100 * ymax) + 4}" text-anchor="end">${v}</text>`;
    for (const [m, v] of sp.pairs) g += `<line x1="${X(m).toFixed(1)}" y1="${H - B}" x2="${X(m).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#2f6fde" stroke-width="1.6"/>`;
    for (const m of top) { const v = sp.pairs.find((p) => p[0] === m)[1]; g += `<text x="${X(m)}" y="${Y(v) - 3}" text-anchor="middle" fill="#123">${m}</text>`; }
    g += `<text x="${(L + W) / 2}" y="${H - 1}" text-anchor="middle">m/z</text><text transform="translate(11 ${(H - B) / 2}) rotate(-90)" text-anchor="middle">${__('rel. abundance (%)')}</text></svg>`;
    return g;
  }

  /** Dialog: peaks of the chromatogram → mass spectrum of the selected one. */
  ST.msLib = { mainPeaks, spectrumAt, svgOf };
  ST.msDialog = async (s, t0) => {
    let r;
    try { r = await ST.msOf(s); } catch (e) { return ST.toast(ST.errT(e.message), 'err'); }
    if (!r) return ST.toast(__('The MS data are not loaded – open the folder with the .D data again.'), 'err', 6000);
    const peaks = mainPeaks(s, r);
    let t = t0 != null ? t0 : peaks.length ? peaks.reduce((a, b) => (b.h > a.h ? b : a)).t : r.data.times[0];
    let bg = true;
    const card = document.querySelector('#dialog .dialog-card'); card.classList.add('wide');
    const draw = () => {
      const sp = spectrumAt(r.data, t, bg);
      $('msOut').innerHTML = `<div class="hint">${__('Scan')} ${sp.scan + 1} · t = ${fmt(sp.t, 3)} min</div>${svgOf(sp)}`;
      $('msT').value = fmt(sp.t, 3);
      $('msText').onclick = () => {
        const top = Math.max(...sp.pairs.map((p) => p[1]));
        const t = SS.nmr.textMS(sp.pairs.map(([mz, v]) => ({ mz, rel: v / top * 100 })).filter((q) => q.rel >= 5).sort((p, q) => q.rel - p.rel).slice(0, 12));
        ST.copyRich(`${t.html.replace(/\.$/, '')} (<i>t</i><sub>R</sub> = ${fmt(sp.t, 2)} min).`, `${t.text.replace(/\.$/, '')} (t_R = ${fmt(sp.t, 2)} min).`);
      };
      $('msCopy').onclick = () => navigator.clipboard.writeText(['m/z\t' + __('abundance')].concat(sp.pairs.map((p) => p[0] + '\t' + Math.round(p[1]))).join('\n')).then(() => ST.toast(__('Table copied.'), 'ok'));
      document.querySelectorAll('#msPeaks [data-t]').forEach((b) => b.classList.toggle('on', Math.abs(+b.dataset.t - sp.t) < 0.01));
    };
    $('dialogBody').innerHTML = `<h2>${__('Mass spectrum')} – ${esc(s.name)}</h2>
      <div class="row" id="msPeaks" style="flex-wrap:wrap;gap:4px;margin-bottom:6px">${peaks.map((p) => `<button class="ghost sm" data-t="${p.t}">${fmt(p.t, 2)}${p.pct != null ? ` <span class="hint">${fmt(p.pct, 1)} %</span>` : ''}</button>`).join('') || `<span class="hint">${__('No peaks found.')}</span>`}</div>
      <div class="row"><label>${__('Time (min)')} <input type="number" id="msT" step="0.001" style="width:90px"></label><label class="chk"><input type="checkbox" id="msBg" checked> ${__('subtract background (scans before the peak)')}</label></div>
      <div id="msOut" style="margin-top:8px"></div>
      <p class="hint">${__('Peaks: from the ChemStation integration (RESULTS.CSV) when present, otherwise the largest maxima of the TIC. Identify compounds by comparing with a library (NIST).')}</p>
      <div class="btns"><button id="msText" title="${__('MS (EI) m/z (%) – ions above 5 % of the base peak')}">${__('Copy as text')}</button><button id="msCopy">${__('Copy table')}</button><button class="primary" data-close>${__('Close')}</button></div>`;
    $('dialog').hidden = false;
    $('msPeaks').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { t = +b.dataset.t; draw(); } });
    $('msT').addEventListener('change', (e) => { const v = parseFloat(String(e.target.value).replace(',', '.')); if (Number.isFinite(v)) { t = v; draw(); } });
    $('msBg').addEventListener('change', (e) => { bg = e.target.checked; draw(); });
    draw();
  };
})();
