/* Spektra – Bruker NMR (TopSpin / XWIN-NMR) reader.
   A Bruker dataset is a folder:  <name>/<expno>/acqus, fid (raw), pdata/<procno>/procs, 1r (processed real), title.
   1D processed spectra (pdata/N/1r) are read; raw-only experiments (fid without 1r) and 2D (2rr) are reported.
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
      return [s];
    }
    if (twoD) throw new Error('Bruker: 2D spectra (2rr) are not supported yet.');
    if (await d.file('fid') || await d.file('ser')) throw new Error('Bruker: only the raw FID is here – process the spectrum in TopSpin (ft, phase, baseline) so that pdata/1/1r exists.');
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

  SS.bruker = { params, processed, fromHandle, fromEntry, isExperiment, isDataset, readExperiment, readAny, nucPretty };
})();
