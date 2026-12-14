/* Spektra – Bruker NMR (TopSpin / XWIN-NMR) reader.
   A Bruker dataset is a folder:  <name>/<expno>/acqus, fid (raw), pdata/<procno>/procs, 1r (processed real), title.
   1D processed spectra (pdata/N/1r) are read; a 1D experiment with only the raw fid is processed here (fromFid:
   digital-filter removal, exponential window, zero filling, FFT, phase from procs or automatic); 2D (2rr) is reported.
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
      Uses GRPDLY (digital filter delay), LB and phases PHC0/PHC1 from procs when present (same convention as TopSpin);
      without stored phases a zero-order phase is found automatically (largest positive absorption). */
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
    let phc0 = hasPh ? +P.PHC0 : 0; const phc1 = hasPh ? +P.PHC1 : 0;
    const real = (p0) => { const y = new Float64Array(N); for (let i = 0; i < N; i++) { const ph = (p0 + phc1 * i / N) * Math.PI / 180; y[i] = R[i] * Math.cos(ph) - I[i] * Math.sin(ph); } return y; };
    if (!hasPh) {
      // automatic zero-order phase: the angle that puts the strongest signal into positive absorption
      let k = 0; for (let i = 1; i < N; i++) if (R[i] * R[i] + I[i] * I[i] > R[k] * R[k] + I[k] * I[k]) k = i;
      phc0 = -Math.atan2(I[k], R[k]) * 180 / Math.PI;
    }
    const yy = real(phc0);
    const SF = +P.SF || BF1;
    const offPpm = Number.isFinite(+P.OFFSET) && P.SF ? +P.OFFSET : (SFO1 - SF) / SF * 1e6 + SWH / SF / 2;
    const dppm = SWH / SF / N;
    const x = new Float64Array(N), y = new Float64Array(N);
    for (let i = 0; i < N; i++) { x[N - 1 - i] = offPpm - i * dppm; y[N - 1 - i] = yy[i]; }
    const nuc = A.NUC1 || '';
    const title = (o.title || '').split(/\r?\n/).map((t) => t.trim()).filter(Boolean)[0] || '';
    const meta = { Nucleus: nuc, 'Frequency (MHz)': +(+BF1).toFixed(2) };
    if (A.SOLVENT) meta.Solvent = A.SOLVENT;
    if (A.PULPROG) meta['Pulse program'] = A.PULPROG;
    if (A.NS) meta.Scans = A.NS;
    if (A.TE) meta['Temperature (K)'] = A.TE;
    if (title) meta.Title = title;
    if (o.where) meta.Experiment = o.where;
    meta.Processing = `FID → FT here: LB ${LB} Hz, ${N} points, phase ${hasPh ? 'from TopSpin (procs)' : 'automatic'}`;
    const base = o.dataset ? `${o.dataset} ${o.expno || ''}`.trim() : (o.expno || 'NMR');
    return SS.makeSpectrum({
      name: title && title.length <= 60 ? `${title} (${o.expno || ''}${nuc ? ' · ' + nucPretty(nuc) : ''})` : `${base}${nuc ? ' · ' + nucPretty(nuc) : ''}`,
      x, y, xUnit: 'ppm', yUnit: 'au', meta,
      source: (o.where || base) + '/fid',
      acqTime: A.DATE ? A.DATE * 1000 : null,
    });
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
    return names.has('acqus') && (names.has('pdata') || names.has('fid') || names.has('ser'));
  }
  /** Is the folder a dataset (its subfolders are experiments)? Checks a few subfolders only. */
  async function isDataset(d) {
    const subs = (await d.list()).filter((e) => e.kind === 'directory' && /^\d+$/.test(e.name)).slice(0, 3);
    for (const s of subs) { const sd = await d.dir(s.name); if (sd && await isExperiment(sd)) return true; }
    return false;
  }

  /** Read one experiment folder → [spectrum] (first processed 1D procno). opt: {dataset} name for labels. */
  async function readExperiment(d, opt = {}) {
    const acqusF = await d.file('acqus');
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

  SS.bruker = { params, processed, fromFid, fft, fromHandle, fromEntry, isExperiment, isDataset, readExperiment, readAny, nucPretty };
})();
