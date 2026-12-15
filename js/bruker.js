/* Spektra – Bruker NMR (TopSpin / XWIN-NMR) reader.
   A Bruker dataset is a folder:  <name>/<expno>/acqus, fid (raw), pdata/<procno>/procs, 1r (processed real), title.
   1D processed spectra (pdata/N/1r) are read; a 1D experiment with only the raw fid is processed here (fromFid:
   digital-filter removal, exponential window, zero filling, FFT, automatic phase); 2D (2rr) is reported.
   Works on an abstract folder: { name, file(name) → File|null, dir(name) → folder|null, list() → [{name, kind}] },
   with adapters for the File System Access API (dirHandle) and drag & drop entries (webkitGetAsEntry). */
(function () {
  'use strict';
  const SS = window.SS = window.SS || {};

  /** JCAMP-like Bruker parameter file (acqus, procs) → { NAME: value } (numbers as numbers, <strings> unwrapped). */
  function params(text) {
    const o = {};
    const re = /^##\$?([^=]+)=\s*(.*)$/gm;
    let m;
    while ((m = re.exec(text))) {
      const k = m[1].trim(); let v = m[2].trim();
      if (/^\(.*\)$/.test(v) || /^\(\s*\d+\s*\.\.\s*\d+\s*\)/.test(v)) {
        // array: values on following lines up to the next ##
        const end = text.indexOf('\n##', re.lastIndex);
        const body = text.slice(re.lastIndex, end < 0 ? text.length : end).trim();
        o[k] = body.split(/\s+/).filter(Boolean).map((t) => (/^[-+0-9.eE]+$/.test(t) ? +t : t.replace(/^<|>$/g, '')));
        continue;
      }
      if (/^<.*>$/.test(v)) v = v.slice(1, -1);
      else if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v)) v = +v;
      o[k] = v;
    }
    return o;
  }

  /** Nucleus label '1H' → '¹H'. */
  const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
  const nucPretty = (n) => String(n || '').replace(/^(\d+)/, (d) => d.split('').map((c) => SUP[c]).join(''));

  /** Processed 1D spectrum from file contents. */
  function processed(o) {
    const P = params(o.procs), A = o.acqus ? params(o.acqus) : {};
    const SI = +P.SI, SW = +P.SW_p, SF = +P.SF, OFF = +P.OFFSET;
    if (!(SI > 0 && SW > 0 && SF > 0 && Number.isFinite(OFF))) throw new Error('Bruker: procs has no SI / SW_p / SF / OFFSET.');
    const dtype = +P.DTYPP || 0, big = +P.BYTORDP === 1, nc = +P.NC_proc || 0;
    const dv = new DataView(o.r);
    const bytes = dtype === 2 ? 8 : 4;
    const n = Math.min(SI, Math.floor(o.r.byteLength / bytes));
    if (!n) throw new Error('Bruker: 1r contains no data.');
    const scale = Math.pow(2, nc);
    const x = new Float64Array(n), y = new Float64Array(n);
    const dppm = SW / SF / SI;
    for (let i = 0; i < n; i++) {
      const v = dtype === 2 ? dv.getFloat64(i * 8, !big) : dv.getInt32(i * 4, !big);
      // file runs from high ppm (left) to low; store ascending
      x[n - 1 - i] = OFF - i * dppm;
      y[n - 1 - i] = v * scale;
    }
    const nuc = (P.AXNUC && P.AXNUC !== 'off' ? P.AXNUC : A.NUC1) || '';
    const title = (o.title || '').split(/\r?\n/).map((t) => t.trim()).filter(Boolean)[0] || '';
    const meta = {};
    if (nuc) meta.Nucleus = nuc;
    if (SF) meta['Frequency (MHz)'] = +(+(A.BF1 || A.SFO1 || SF)).toFixed(2);
    if (A.SOLVENT) meta.Solvent = A.SOLVENT;
    if (A.PULPROG) meta['Pulse program'] = A.PULPROG;
    if (A.NS) meta.Scans = A.NS;
    if (A.TE) meta['Temperature (K)'] = A.TE;
    if (title) meta.Title = title;
    if (o.where) meta.Experiment = o.where;
    const base = o.dataset ? `${o.dataset} ${o.expno || ''}`.trim() : (o.expno || 'NMR');
    return SS.makeSpectrum({
      name: title && title.length <= 60 ? `${title} (${o.expno || ''}${nuc ? ' · ' + nucPretty(nuc) : ''})`.replace('( · ', '(') : `${base}${nuc ? ' · ' + nucPretty(nuc) : ''}`,
      x, y, xUnit: 'ppm', yUnit: 'au', meta,
      source: (o.where || base) + '/pdata/' + (o.procno || 1) + '/1r',
      acqTime: A.DATE ? A.DATE * 1000 : null,
    });
  }

  /** In-place radix-2 complex FFT (length a power of two). */
  function fft(re, im) {
    const N = re.length;
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= N; len <<= 1) {
      const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), h = len >> 1;
      for (let i = 0; i < N; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < h; k++) {
          const p = i + k, q = p + h;
          const vr = re[q] * cr - im[q] * ci, vi = re[q] * ci + im[q] * cr;
          re[q] = re[p] - vr; im[q] = im[p] - vi; re[p] += vr; im[p] += vi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }

  /** Spectrum from the raw 1D FID (no 1r in pdata). o: {acqus, procs?, fid: ArrayBuffer, title, expno, dataset, where}.
      Uses GRPDLY (digital filter delay) and LB from procs; the phase (zero and first order) is found automatically. */
  function fromFid(o) {
    const A = params(o.acqus || ''), P = o.procs ? params(o.procs) : {};
    const TD = +A.TD, SW = +A.SW, SFO1 = +A.SFO1, BF1 = +A.BF1 || SFO1;
    if (!(TD > 0 && SW > 0 && SFO1 > 0)) throw new Error('Bruker: acqus has no TD / SW / SFO1.');
    if (A.PARMODE && +A.PARMODE > 0) throw new Error('Bruker: 2D spectra (2rr) are not supported yet.');
    const dbl = +A.DTYPA === 2, big = +A.BYTORDA === 1, bytes = dbl ? 8 : 4;
    const dv = new DataView(o.fid);
    const n = Math.min(Math.floor(TD / 2), Math.floor(o.fid.byteLength / (2 * bytes)));
    if (n < 16) throw new Error('Bruker: the fid file is empty.');
    const SWH = SW * SFO1;
    const grp = +A.GRPDLY > 0 ? +A.GRPDLY : 0;
    const LB = Number.isFinite(+P.LB) && +P.WDW === 1 ? +P.LB : (/^1H$/.test(A.NUC1) ? 0.3 : 1);
    let N = 1; while (N < n) N <<= 1;
    N = Math.min(Math.max(N, +P.SI || 0), 1 << 18);
    const re = new Float64Array(N), im = new Float64Array(N);
    const m = Math.min(n, N);
    for (let k = 0; k < m; k++) {
      const w = Math.exp(-Math.PI * LB * k / SWH);
      re[k] = (dbl ? dv.getFloat64(16 * k, !big) : dv.getInt32(8 * k, !big)) * w;
      im[k] = (dbl ? dv.getFloat64(16 * k + 8, !big) : dv.getInt32(8 * k + 4, !big)) * w;
    }
    re[0] *= 0.5; im[0] *= 0.5; // first point: avoids a baseline offset
    fft(re, im);
    // reorder: index i from the left edge (highest ppm) to the right; remove the digital filter delay (linear phase)
    const R = new Float64Array(N), I = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const src = (N - 1 - i + N / 2) % N, f = (N - 1 - i) - N / 2;
      const ph = -2 * Math.PI * grp * f / N, c = Math.cos(ph), s = Math.sin(ph);
      R[i] = re[src] * c - im[src] * s; I[i] = re[src] * s + im[src] * c;
    }
    const hasPh = Number.isFinite(+P.PHC0) && Number.isFinite(+P.PHC1) && (+P.PHC0 !== 0 || +P.PHC1 !== 0);
    const SF = +P.SF || BF1;
    const offPpm = Number.isFinite(+P.OFFSET) && P.SF ? +P.OFFSET : (SFO1 - SF) / SF * 1e6 + SWH / SF / 2;
    const dppm = SWH / SF / N;
    const x = new Float64Array(N), yr = new Float64Array(N), yi = new Float64Array(N);
    for (let i = 0; i < N; i++) { x[N - 1 - i] = offPpm - i * dppm; yr[N - 1 - i] = R[i]; yi[N - 1 - i] = I[i]; }
    // automatic phase, zero and first order (the PHC0/PHC1 stored by TopSpin belong to its own processing chain
    // and do not carry over reliably); fine-tune with the Phase step in Preparation
    const ap = autoPhase(x, yr, yi);
    const y = phaseApply(x, yr, yi, ap.p0, ap.p1, ap.pivot);
    const nuc = A.NUC1 || '';
    const title = (o.title || '').split(/\r?\n/).map((t) => t.trim()).filter(Boolean)[0] || '';
    const meta = { Nucleus: nuc, 'Frequency (MHz)': +(+BF1).toFixed(2) };
    if (A.SOLVENT) meta.Solvent = A.SOLVENT;
    if (A.PULPROG) meta['Pulse program'] = A.PULPROG;
    if (A.NS) meta.Scans = A.NS;
    if (A.TE) meta['Temperature (K)'] = A.TE;
    if (title) meta.Title = title;
    if (o.where) meta.Experiment = o.where;
    meta.Processing = `FID → FT here: LB ${LB} Hz, ${N} points, automatic phase PH0 ${ap.p0}°, PH1 ${ap.p1}° (pivot ${ap.pivot} ppm)${hasPh ? `; TopSpin procs PHC0 ${+P.PHC0}, PHC1 ${+P.PHC1}` : ''}`;
    const base = o.dataset ? `${o.dataset} ${o.expno || ''}`.trim() : (o.expno || 'NMR');
    return SS.makeSpectrum({
      name: title && title.length <= 60 ? `${title} (${o.expno || ''}${nuc ? ' · ' + nucPretty(nuc) : ''})` : `${base}${nuc ? ' · ' + nucPretty(nuc) : ''}`,
      x, y, xUnit: 'ppm', yUnit: 'au', meta,
      source: (o.where || base) + '/fid',
      acqTime: A.DATE ? A.DATE * 1000 : null,
    });
  }

  // ---------- phase correction (works on any real NMR spectrum: the imaginary part comes from the Hilbert transform) ----------
  /** Imaginary part belonging to a real spectrum y (x ascending), by the Hilbert transform (FFT, zero-padded ×2). */
  function hilbertImag(y) {
    const n = y.length; let N = 1; while (N < 2 * n) N <<= 1;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < n; i++) re[i] = y[i];
    fft(re, im);
    // analytic signal: keep positive frequencies (×2), drop negative ones
    for (let k = 1; k < N / 2; k++) { re[k] *= 2; im[k] *= 2; }
    for (let k = N / 2 + 1; k < N; k++) { re[k] = 0; im[k] = 0; }
    // inverse FFT via conjugation
    for (let k = 0; k < N; k++) im[k] = -im[k];
    fft(re, im);
    const out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = HSIGN * im[i] / N;
    return out;
  }
  const HSIGN = 1; // with x ascending, so that y·cos φ − yi·sin φ turns the phase the same way as for FID data
  /** Phase φ(x) = p0 + p1·(f(x) − f(pivot)) in degrees, f = fraction of the width from the left (high ppm) edge, as in TopSpin. */
  function phaseApply(x, y, yi, p0, p1, pivot) {
    const n = y.length, hi = Math.max(x[0], x[n - 1]), lo = Math.min(x[0], x[n - 1]), w = hi - lo || 1;
    const fp = pivot == null ? 0 : (hi - pivot) / w, out = new Float64Array(n);
    for (let i = 0; i < n; i++) { const ph = (p0 + p1 * ((hi - x[i]) / w - fp)) * Math.PI / 180; out[i] = y[i] * Math.cos(ph) - yi[i] * Math.sin(ph); }
    return out;
  }
  /** Automatic phase (zero and first order): minimum entropy of the derivative + penalty for negative signal
      (ACME, Chen et al. 2002), judged on the sharp signals only, on a block-averaged copy (≤ 8k points),
      so it stays fast. → { p0, p1, pivot } */
  function autoPhase(x, y, yi, opt = {}) {
    const n = y.length;
    // copy at block size B: complex block means (keeps the phase), minus a broad background
    // (e.g. the probe's fluoropolymer in 19F, a rolling baseline); subtracting a moving average is linear, so the phase is kept
    const level = (B) => {
      const m = Math.floor(n / B), xr = new Float64Array(m), R = new Float64Array(m), I = new Float64Array(m);
      for (let j = 0; j < m; j++) { let a = 0, b = 0, c = 0; for (let k = j * B; k < (j + 1) * B; k++) { a += x[k]; b += y[k]; c += yi[k]; } xr[j] = a / B; R[j] = b / B; I[j] = c / B; }
      if (opt.highpass !== false && m > 200) {
        const W = Math.max(5, Math.round(m / 80)), cr = new Float64Array(m + 1), ci = new Float64Array(m + 1);
        for (let j = 0; j < m; j++) { cr[j + 1] = cr[j] + R[j]; ci[j + 1] = ci[j] + I[j]; }
        for (let j = 0; j < m; j++) { const a = Math.max(0, j - W), b = Math.min(m, j + W + 1); R[j] -= (cr[b] - cr[a]) / (b - a); I[j] -= (ci[b] - ci[a]) / (b - a); }
      }
      return { m, xr, R, I };
    };
    const C = level(Math.max(1, Math.ceil(n / 8192)));
    // pivot = strongest signal (magnitude), so p1 changes the rest without moving it
    let kmax = 0, mmax = 0; for (let j = 0; j < C.m; j++) { const v = C.R[j] * C.R[j] + C.I[j] * C.I[j]; if (v > mmax) { mmax = v; kmax = j; } }
    const pivot = opt.pivot != null ? opt.pivot : C.xr[kmax];
    const costOf = (L) => {
      const { m, xr, R, I } = L;
      let mm = 0; for (let j = 0; j < m; j++) mm = Math.max(mm, R[j] * R[j] + I[j] * I[j]);
      const sc = 1 / Math.sqrt(mm || 1), hi = Math.max(xr[0], xr[m - 1]), lo = Math.min(xr[0], xr[m - 1]), w = hi - lo || 1, fp = (hi - pivot) / w;
      const fr = Float64Array.from(xr, (v) => (hi - v) / w - fp), yy = new Float64Array(m);
      const f0 = fr[0], df = m > 1 ? (fr[m - 1] - fr[0]) / (m - 1) : 0, D2R = Math.PI / 180;
      return (p0, p1) => {
        // phase is linear in j: rotate by complex multiplication instead of cos/sin at every point
        const a = (p0 + p1 * f0) * D2R, b = p1 * df * D2R, cb = Math.cos(b), sb = Math.sin(b);
        let c = Math.cos(a), sn = Math.sin(a);
        for (let j = 0; j < m; j++) {
          yy[j] = (R[j] * c - I[j] * sn) * sc;
          const t = c * cb - sn * sb; sn = sn * cb + c * sb; c = t;
          if ((j & 1023) === 1023) { const q = 1 / Math.hypot(c, sn); c *= q; sn *= q; }
        }
        let sh = 0; for (let j = 1; j < m; j++) sh += Math.abs(yy[j] - yy[j - 1]);
        let H = 0, pen = 0;
        for (let j = 1; j < m; j++) { const q = Math.abs(yy[j] - yy[j - 1]) / (sh || 1); if (q > 0) H -= q * Math.log(q); }
        for (let j = 0; j < m; j++) if (yy[j] < 0) pen += yy[j] * yy[j];
        return H + 1000 * pen / m;
      };
    };
    // Nelder–Mead in (p0, p1)
    const nm = (cost, s0, d0, d1, iters) => {
      let P = [s0, [s0[0] + d0, s0[1]], [s0[0], s0[1] + d1]].map((v) => ({ v, f: cost(v[0], v[1]) }));
      const mid = (a, b) => { const v = [(a.v[0] + b.v[0]) / 2, (a.v[1] + b.v[1]) / 2]; return { v, f: cost(v[0], v[1]) }; };
      for (let it = 0; it < iters; it++) {
        P.sort((a, b) => a.f - b.f);
        const c = [(P[0].v[0] + P[1].v[0]) / 2, (P[0].v[1] + P[1].v[1]) / 2], wv = P[2].v;
        const at = (t) => { const v = [c[0] + t * (wv[0] - c[0]), c[1] + t * (wv[1] - c[1])]; return { v, f: cost(v[0], v[1]) }; };
        const r = at(-1);
        if (r.f < P[0].f) { const e = at(-2); P[2] = e.f < r.f ? e : r; } else if (r.f < P[1].f) P[2] = r;
        else { const k = at(0.5); if (k.f < P[2].f) P[2] = k; else { P[1] = mid(P[0], P[1]); P[2] = mid(P[0], P[2]); } }
        if (Math.abs(P[2].f - P[0].f) < 1e-10) break;
      }
      P.sort((a, b) => a.f - b.f); return P[0];
    };
    const coarse = costOf(C);
    // starting zero-order phase: the one that makes the strongest point positive absorption
    const z = -Math.atan2(C.I[kmax], C.R[kmax]) * 180 / Math.PI;
    let best = null; for (const d of [0, 90, 180, 270]) for (const p1 of [0, -360, 360]) { const r = nm(coarse, [z + d, p1], 30, 60, 160); if (!best || r.f < best.f) best = r; }
    const p0 = ((best.v[0] % 360) + 540) % 360 - 180;
    return { p0: +p0.toFixed(1), p1: +best.v[1].toFixed(1), pivot: +pivot.toFixed(3) };
  }

  // phase as a recorded processing step (Preparation): recomputed from the original real spectrum each time
  if (SS.macro && SS.macro.OPS && !SS.macro.OPS.phase) {
    SS.macro.OPS.phase = {
      label: (p) => `Fáze PH0 ${(+p.p0 || 0).toFixed(1)}°, PH1 ${(+p.p1 || 0).toFixed(1)}°`,
      run: (q, p) => { const yi = hilbertImag(q.y); q.y = phaseApply(q.x, q.y, yi, +p.p0 || 0, +p.p1 || 0, p.pivot); q.sigma = null; },
    };
  }

  // ---------- folder adapters ----------
  /** File System Access API directory handle → abstract folder. */
  function fromHandle(h) {
    return {
      name: h.name,
      handle: h,
      async file(n) { try { return await (await h.getFileHandle(n)).getFile(); } catch (e) { return null; } },
      async dir(n) { try { return fromHandle(await h.getDirectoryHandle(n)); } catch (e) { return null; } },
      async list() { const out = []; for await (const e of h.values()) out.push({ name: e.name, kind: e.kind }); return out; },
    };
  }
  /** Drag & drop FileSystemDirectoryEntry → abstract folder. */
  function fromEntry(en) {
    const kids = () => new Promise((res) => {
      const r = en.createReader(); const all = [];
      const step = () => r.readEntries((b) => { if (!b.length) res(all); else { all.push(...b); step(); } }, () => res(all));
      step();
    });
    let cache = null;
    const find = async (n) => { cache = cache || await kids(); return cache.find((c) => c.name === n) || null; };
    return {
      name: en.name,
      entry: en,
      async file(n) { const c = await find(n); return c && c.isFile ? new Promise((res) => c.file(res, () => res(null))) : null; },
      async dir(n) { const c = await find(n); return c && c.isDirectory ? fromEntry(c) : null; },
      async list() { cache = cache || await kids(); return cache.map((c) => ({ name: c.name, kind: c.isDirectory ? 'directory' : 'file' })); },
    };
  }

  /** Is the folder one Bruker experiment (has acqus + pdata or fid/ser)? */
  async function isExperiment(d) {
    const l = await d.list(); const names = new Set(l.map((e) => e.name));
    if (names.has('acqus')) return names.has('pdata') || names.has('fid') || names.has('ser');
    // ParaVision (MRI/MRS): method + acqp; only 1D spectroscopic scans count, images are left out
    return names.has('method') && names.has('acqp') && names.has('pdata') && !!(await pvVisu(d));
  }
  /** ParaVision: visu_pars of pdata/1 when it is a 1D spectrum, else null. */
  async function pvVisu(d) {
    try {
      const p = await d.dir('pdata'), p1 = p && await p.dir('1'), f = p1 && await p1.file('visu_pars'); if (!f) return null;
      const v = params(await f.text());
      const dim = +v.VisuCoreDim, desc = [].concat(v.VisuCoreDimDesc || []).join(' ');
      return dim === 1 && /spectroscopic/i.test(desc) ? { v, p1 } : null;
    } catch (e) { return null; }
  }
  /** ParaVision 1D spectrum (MRS, e.g. 31P single pulse): pdata/1/2dseq (VisuCoreWordType, slope/offset, byte order),
      axis from VisuCoreExtent (ppm width) around the working frequency (PVM_FrqWorkPpm + PVM_SpecOffsetppm). */
  async function readPV(d, opt = {}) {
    const pv = await pvVisu(d); if (!pv) throw new Error('Bruker ParaVision: not a 1D spectrum (image data are not read).');
    const v = pv.v, mf = await d.file('method'), M = mf ? params(await mf.text()) : {};
    const sq = await pv.p1.file('2dseq'); if (!sq) throw new Error('Bruker ParaVision: 2dseq missing.');
    const buf = await sq.arrayBuffer(), dv = new DataView(buf);
    const n = +[].concat(v.VisuCoreSize)[0], le = !/big/i.test(v.VisuCoreByteOrder || ''), wt = String(v.VisuCoreWordType || '_16BIT_SGN_INT');
    const bytes = /32BIT/.test(wt) ? 4 : /8BIT/.test(wt) ? 1 : 2;
    const get = (i) => (/FLOAT/.test(wt) ? dv.getFloat32(i * 4, le) : bytes === 4 ? dv.getInt32(i * 4, le) : bytes === 1 ? dv.getUint8(i) : /UNSGN/.test(wt) ? dv.getUint16(i * 2, le) : dv.getInt16(i * 2, le));
    const slope = +[].concat(v.VisuCoreDataSlope || [1])[0] || 1, offs = +[].concat(v.VisuCoreDataOffs || [0])[0] || 0;
    const m = Math.min(n, Math.floor(buf.byteLength / bytes)); if (!(m > 8)) throw new Error('Bruker ParaVision: 2dseq is empty.');
    const sw = +[].concat(v.VisuCoreExtent)[0], c0 = (+[].concat(M.PVM_FrqWorkPpm || [0])[0] || 0) + (+M.PVM_SpecOffsetppm || 0);
    const x = new Float64Array(m), y = new Float64Array(m);
    for (let i = 0; i < m; i++) { x[m - 1 - i] = c0 + sw / 2 - sw * i / m; y[m - 1 - i] = get(i) * slope + offs; }
    const nuc = String([].concat(v.VisuAcqImagedNucleus || M.PVM_Nucleus1 || [''])[0]).replace(/[<>]/g, '');
    const date = String(v.VisuAcqDate || '').replace(/[<>]/g, ''), tm = date.match(/T(\d\d:\d\d)/);
    const meta = { Technique: 'NMR (MRS)', Nucleus: nuc, 'Frequency (MHz)': +(+(v.VisuAcqImagingFrequency || [].concat(M.PVM_FrqWork || [0])[0])).toFixed(2), Instrument: 'Bruker ParaVision', Method: String(M.Method || '').replace(/^.*:/, ''), Protocol: String([].concat(v.VisuAcquisitionProtocol || [''])[0]).replace(/[<>]/g, ''), Data: /MAGNITUDE/i.test([].concat(v.VisuCoreFrameType || []).join(' ')) ? 'magnitude spectrum' : 'real spectrum' };
    if (M.PVM_NAverages) meta.Scans = M.PVM_NAverages;
    if (date) meta.Acquired = date.replace('T', ' ').replace(/,\d+/, '');
    const base = opt.dataset ? `${opt.dataset} ${d.name}` : d.name;
    const s = SS.makeSpectrum({ name: `${d.name} · ${nucPretty(nuc)}${tm ? ' · ' + tm[1] : ''}`, x, y, xUnit: 'ppm', yUnit: 'au', meta, source: base + '/pdata/1/2dseq', acqTime: date ? Date.parse(date.replace(/,(\d+)/, '.$1').replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) || null : null });
    s.srcFile = { name: d.name + '/', size: sq.size, mod: sq.lastModified, idx: 0, bruker: true, pv: true };
    if (opt.dataset) s.sample = { name: opt.dataset };
    return [s];
  }
  /** Is the folder a dataset (its subfolders are experiments)? Checks a few subfolders only. */
  async function isDataset(d) {
    const subs = (await d.list()).filter((e) => e.kind === 'directory' && /^\d+$/.test(e.name)).slice(0, 6);
    for (const s of subs) { const sd = await d.dir(s.name); if (sd && await isExperiment(sd)) return true; }
    return false;
  }

  /** Read one experiment folder → [spectrum] (first processed 1D procno). opt: {dataset} name for labels. */
  async function readExperiment(d, opt = {}) {
    const acqusF = await d.file('acqus');
    if (!acqusF && await d.file('method')) return readPV(d, opt);
    const acqus = acqusF ? await acqusF.text() : '';
    const pdata = await d.dir('pdata');
    const procnos = pdata ? (await pdata.list()).filter((e) => e.kind === 'directory' && /^\d+$/.test(e.name)).map((e) => e.name).sort((a, b) => a - b) : [];
    let twoD = false;
    for (const pn of procnos) {
      const p = await pdata.dir(pn);
      const r = await p.file('1r');
      if (!r) { if (await p.file('2rr')) twoD = true; continue; }
      const procsF = await p.file('procs'); if (!procsF) continue;
      const titleF = await p.file('title');
      const s = processed({ procs: await procsF.text(), r: await r.arrayBuffer(), acqus, title: titleF ? await titleF.text() : '', expno: d.name, procno: pn, dataset: opt.dataset, where: (opt.dataset ? opt.dataset + '/' : '') + d.name });
      s.srcFile = { name: d.name + '/', size: r.size, mod: r.lastModified, idx: 0, bruker: true, procno: pn };
      if (opt.dataset) s.sample = { name: opt.dataset }; // experiments of one dataset folder = one sample
      return [s];
    }
    if (twoD) throw new Error('Bruker: 2D spectra (2rr) are not supported yet.');
    if (await d.file('ser')) throw new Error('Bruker: 2D spectra (2rr) are not supported yet.');
    const fidF = await d.file('fid');
    if (fidF) {
      // raw FID only: process it here (procs of the first procno gives LB, phases, SI)
      let procs = '', titleT = '', pn = procnos[0] || '1';
      const p = pdata && procnos.length ? await pdata.dir(pn) : null;
      if (p) { const f = await p.file('procs'); if (f) procs = await f.text(); const t = await p.file('title'); if (t) titleT = await t.text(); }
      const s = fromFid({ acqus, procs, fid: await fidF.arrayBuffer(), title: titleT, expno: d.name, dataset: opt.dataset, where: (opt.dataset ? opt.dataset + '/' : '') + d.name });
      s.srcFile = { name: d.name + '/', size: fidF.size, mod: fidF.lastModified, idx: 0, bruker: true, fid: true };
      if (opt.dataset) s.sample = { name: opt.dataset }; // experiments of one dataset folder = one sample
      return [s];
    }
    throw new Error('Bruker: no processed spectrum (pdata/N/1r).');
  }

  /** Read whatever Bruker folder was given: experiment, dataset (all experiments) → { spectra, errors }. */
  async function readAny(d, opt = {}) {
    const spectra = [], errors = [];
    if (await isExperiment(d)) {
      try { spectra.push(...await readExperiment(d, opt)); } catch (e) { errors.push(`${d.name}: ${e.message}`); }
      return { spectra, errors };
    }
    const subs = (await d.list()).filter((e) => e.kind === 'directory').map((e) => e.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const n of subs) {
      const sd = await d.dir(n); if (!sd || !await isExperiment(sd)) continue;
      try { spectra.push(...await readExperiment(sd, { dataset: d.name })); } catch (e) { errors.push(`${d.name}/${n}: ${e.message}`); }
    }
    return { spectra, errors };
  }

  SS.bruker = { params, processed, fromFid, fft, hilbertImag, phaseApply, autoPhase, fromHandle, fromEntry, isExperiment, isDataset, readExperiment, readPV, readAny, nucPretty };
})();
