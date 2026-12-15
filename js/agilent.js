/* Spektra – Agilent ChemStation GC-MS / LC-MS (MSD) reader: <name>.D/DATA.MS (GC-MS) or MSD1.MS / MSD2.MS (LC-MS),
   plus LC detector files in the same .D folder: DAD signals *.ch (file type "130") and the diode-array matrix *.UV ("131").
   Big-endian binary: header (sample, date, method), scan directory at word 0x10A, scan count at 0x116.
   Each scan: [words, time ms (u32), 3 words, n pairs, base-peak m/z + abundance, n × (m/z·20, abundance code), 3 words, TIC (u32)].
   Abundance code: (c & 0x3FFF) · 8^(c >> 14). Gives the TIC chromatogram (time in min) and mass spectra per scan.
   RESULTS.CSV (ChemStation integration) is read when present. */
(function () {
  'use strict';
  const SS = window.SS = window.SS || {};
  const pstr = (b, o) => { const n = b[o]; let s = ''; for (let i = 0; i < n && o + 1 + i < b.length; i++) s += String.fromCharCode(b[o + 1 + i]); return s.trim(); };
  const ab = (c) => (c & 16383) * Math.pow(8, c >> 14);

  /** Parse DATA.MS → { times (min), tic, scans: [byte offsets], header, spectrum(i) → {mz, y} }. */
  function parseMS(buf) {
    const b = new Uint8Array(buf), dv = new DataView(buf);
    const type = pstr(b, 4);
    if (!/MS DATA FILE|MSD Spectral File/i.test(type)) throw new Error('Agilent: DATA.MS is not an MSD data file.');
    const n = dv.getUint32(0x116);
    let o = 2 * dv.getUint16(0x10A) - 2;
    const times = new Float64Array(n), tic = new Float64Array(n), offs = new Uint32Array(n);
    let k = 0;
    for (; k < n && o + 18 <= b.length; k++) {
      const words = dv.getUint16(o);
      if (!words) break;
      offs[k] = o;
      times[k] = dv.getUint32(o + 2) / 60000;
      tic[k] = dv.getUint32(o + 2 * words - 4);
      o += 2 * words;
    }
    const header = { type, sample: pstr(b, 0x18), misc: pstr(b, 0x5A), operator: pstr(b, 0x94), date: pstr(b, 0xB2), instrument: pstr(b, 0xD0), method: pstr(b, 0xE4) };
    const spectrum = (i) => {
      const p = offs[i], np = dv.getUint16(p + 12);
      const mz = new Float64Array(np), y = new Float64Array(np);
      for (let j = 0; j < np; j++) { mz[np - 1 - j] = dv.getUint16(p + 18 + 4 * j) / 20; y[np - 1 - j] = ab(dv.getUint16(p + 20 + 4 * j)); }
      return { mz, y, t: times[i] };
    };
    return { times: times.slice(0, k), tic: tic.slice(0, k), offs: offs.slice(0, k), header, spectrum, n: k };
  }

  /** ChemStation RESULTS.CSV → [{rt, height, area, pct}] */
  function results(text) {
    const out = [];
    for (const l of String(text || '').split(/\r?\n/)) {
      const m = l.match(/^\d+=,\s*\d+,\s*([\d.]+),\s*\d+,\s*(\d+),\s*\d+,"[^"]*",\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)/);
      if (m) out.push({ rt: +m[1], scan: +m[2], height: +m[3], area: +m[4], pctMax: +m[5], pctTotal: +m[6] });
    }
    return out;
  }

  /** Spectrum (TIC chromatogram) from DATA.MS contents. o: {ms: ArrayBuffer, name, results?: text, acqmeth?: text} */
  function chromatogram(o) {
    const d = parseMS(o.ms);
    const h = d.header;
    const meta = { Technique: 'GC-MS (TIC)' };
    if (h.sample) meta.Sample = h.sample;
    if (h.date) meta.Acquired = h.date;
    if (h.method) meta.Method = h.method;
    if (h.operator) meta.Operator = h.operator;
    if (h.misc) meta.Info = h.misc;
    meta.Scans = d.n;
    const peaks = results(o.results);
    const s = SS.makeSpectrum({
      name: (o.name || h.sample || 'GC-MS').replace(/\.D$/i, ''),
      x: d.times, y: d.tic, xUnit: 'min', yUnit: 'counts', meta, source: (o.name || '') + '/DATA.MS',
    });
    if (peaks.length) s.meta['Integrated peaks'] = peaks.length;
    return { spectrum: s, data: d, peaks };
  }

  // ---------- LC detector files (ChemStation "130" signal, "131" diode array) ----------
  /** Length-prefixed UTF-16LE string. */
  const wstr = (dv, o) => { const n = dv.getUint8(o); let t = ''; for (let i = 0; i < n && o + 2 + 2 * i < dv.byteLength; i++) t += String.fromCharCode(dv.getUint16(o + 1 + 2 * i, true)); return t.replace(/\0/g, '').trim(); };
  /** *.ch "130": header 4 kB+, data from block (word 0x10A − 1) × 512: records [0x10, n] + n big-endian int16 deltas
      (−32768 = next int32 is the absolute value); start/end time (ms) at 0x11A/0x11E, scale at 0x127C, unit 0x104C, signal 0x1075. */
  function parseCH(buf) {
    const dv = new DataView(buf), n = buf.byteLength;
    if (dv.getUint8(1) !== 0x31 || dv.getUint8(2) !== 0x33 || dv.getUint8(3) !== 0x30) throw new Error('Agilent: unknown .ch file type.');
    const t0 = dv.getInt32(0x11A) / 60000, t1 = dv.getInt32(0x11E) / 60000, k = dv.getFloat64(0x127C) || 1;
    const y = []; let acc = 0, o = (dv.getUint16(0x10A) - 1) * 512;
    while (o + 2 <= n) {
      const c = dv.getUint8(o + 1); o += 2; if (!c) break;
      for (let i = 0; i < c && o + 2 <= n; i++) { const d = dv.getInt16(o); o += 2; if (d === -32768) { acc = dv.getInt32(o); o += 4; } else acc += d; y.push(acc * k); }
    }
    const t = y.map((_, i) => t0 + (t1 - t0) * i / Math.max(1, y.length - 1));
    return { t: Float64Array.from(t), y: Float64Array.from(y), unit: wstr(dv, 0x104C), signal: wstr(dv, 0x1075) };
  }
  /** *.UV "131": scan count at 0x116, scale at 0xC0D, data from block (word 0x10A − 1) × 512; each scan: 22-byte
      little-endian header (record length at +2, time ms at +4, wavelength start/end/step ·20 at +8/+10/+12), then
      int16 deltas (−32768 = next int32 absolute). → { t (min), wl (nm), rows, scale } */
  function parseUV(buf) {
    const dv = new DataView(buf), N = buf.byteLength;
    if (dv.getUint8(1) !== 0x31 || dv.getUint8(2) !== 0x33 || dv.getUint8(3) !== 0x31) throw new Error('Agilent: unknown .UV file type.');
    const ns = dv.getUint32(0x116), k = dv.getFloat64(0xC0D);
    let o = (dv.getUint16(0x10A) - 1) * 512, wl = null; const t = [], rows = [];
    for (let i = 0; i < ns && o + 22 <= N; i++) {
      const len = dv.getUint16(o + 2, true), w0 = dv.getUint16(o + 8, true) / 20, w1 = dv.getUint16(o + 10, true) / 20, ws = dv.getUint16(o + 12, true) / 20;
      if (!len || !(ws > 0)) break;
      const nw = Math.round((w1 - w0) / ws) + 1;
      if (!wl) { wl = new Float64Array(nw); for (let j = 0; j < nw; j++) wl[j] = w0 + j * ws; }
      const r = new Float64Array(wl.length); let p = o + 22, acc = 0;
      for (let j = 0; j < nw && p + 2 <= N; j++) { const d = dv.getInt16(p, true); p += 2; if (d === -32768) { acc = dv.getInt32(p, true); p += 4; } else acc += d; if (j < r.length) r[j] = acc; }
      t.push(dv.getUint32(o + 4, true) / 60000); rows.push(r); o += len;
    }
    if (!rows.length) throw new Error('Agilent: the .UV file contains no spectra.');
    return { t: Float64Array.from(t), wl, rows, scale: Number.isFinite(k) && k > 0 && k < 1 ? k : 1000 / 2097152 };
  }

  /** Is the folder an Agilent .D data folder (MS data or LC detector files)? (folder abstraction as in bruker.js) */
  async function isDataFolder(d) {
    if (!/\.D$/i.test(d.name)) return false;
    const l = await d.list();
    return l.some((e) => e.kind === 'file' && (/^(data|msd\d)\.ms$/i.test(e.name) || /\.(ch|uv)$/i.test(e.name)));
  }
  const fileCI = async (d, name) => { const l = await d.list(); const e = l.find((x) => x.kind === 'file' && x.name.toLowerCase() === name.toLowerCase()); return e ? d.file(e.name) : null; };
  async function readFolder(d) {
    const ms = await fileCI(d, 'DATA.MS'); if (!ms) throw new Error('Agilent: DATA.MS not found.');
    const res = await fileCI(d, 'RESULTS.CSV');
    const r = chromatogram({ ms: await ms.arrayBuffer(), name: d.name, results: res ? await res.text() : '' });
    r.spectrum.srcFile = { name: d.name + '/', size: ms.size, mod: ms.lastModified, idx: 0, folder: 'agilent' };
    return r;
  }

  /** Everything in a .D folder → { spectra, ms: Map(spectrum id → MS data for the mass-spectrum tool) }.
      GC-MS: DATA.MS (TIC). LC: MSD1.MS / MSD2.MS (TIC, polarity from MSPARMS.txt), DAD signals *.ch, and the
      diode-array matrix *.UV as a max plot with the matrix in SS.pdaData (UV spectrum at any time). */
  async function readFolderAll(d) {
    const l = await d.list(), files = l.filter((e) => e.kind === 'file');
    const spectra = [], ms = new Map();
    if (files.some((e) => /^data\.ms$/i.test(e.name))) { const r = await readFolder(d); spectra.push(r.spectrum); ms.set(r.spectrum.id, r); return { spectra, ms }; }
    const base = d.name.replace(/\.D$/i, '');
    let sample = base;
    const sx = files.find((e) => /^sample\.xml$/i.test(e.name));
    if (sx) { try { const b = new Uint8Array(await (await d.file(sx.name)).arrayBuffer()); const tx = new TextDecoder(b[0] === 0xFF && b[1] === 0xFE ? 'utf-16le' : 'utf-8').decode(b); const m = tx.match(/<Name>([^<]+)<\/Name>/); if (m && m[1].trim()) sample = m[1].trim(); } catch (e) { /* keep folder name */ } }
    let ix = 0; const src = (f) => ({ name: d.name + '/', size: f.size, mod: f.lastModified, idx: ix++, folder: 'agilent', part: f.name });
    // polarity of MSD1 / MSD2 (order of the "MS parameters - Positive/Negative" sections)
    let pol = [];
    const mp = files.find((e) => /^msparms\.txt$/i.test(e.name));
    if (mp) { try { const b = new Uint8Array(await (await d.file(mp.name)).arrayBuffer()); const tx = new TextDecoder(b[0] === 0xFF && b[1] === 0xFE ? 'utf-16le' : 'utf-8').decode(b); pol = Array.from(tx.matchAll(/MS parameters\s*-\s*(Positive|Negative)/gi), (m) => (/^p/i.test(m[1]) ? '+' : '−')); } catch (e) { /* no polarity */ } }
    const uvF = files.find((e) => /\.uv$/i.test(e.name));
    if (uvF && SS.pdaData) {
      const f = await d.file(uvF.name), m = parseUV(await f.arrayBuffer());
      const i0 = Math.max(0, Array.from(m.wl).findIndex((w) => w >= 210));
      const y = m.rows.map((r) => { let mx = -Infinity; for (let k = i0; k < r.length; k++) if (r[k] > mx) mx = r[k]; return mx * m.scale; });
      const s = SS.makeSpectrum({ name: `${sample} – DAD max plot`, x: m.t, y, xUnit: 'min', yUnit: 'mAU', meta: { Technique: 'HPLC-PDA', Instrument: 'Agilent DAD', Format: 'Agilent ChemStation (.UV)', Wavelengths: `${m.wl[0]}–${m.wl[m.wl.length - 1]} nm (${m.wl.length})`, Detection: `max plot ≥ ${m.wl[i0]} nm` }, source: d.name + '/' + uvF.name });
      s.srcFile = src(f); spectra.push(s);
      SS.pdaData.set(s.id, { t: m.t, wl: m.wl, rows: m.rows, scale: m.scale });
    }
    for (const e of files.filter((x) => /\.ch$/i.test(x.name)).sort((a, b) => a.name.localeCompare(b.name))) {
      try {
        const f = await d.file(e.name), c = parseCH(await f.arrayBuffer()); if (c.y.length < 2) continue;
        const sig = c.signal.match(/Sig=([\d.]+),([\d.]+)/), det = (c.signal.split(',')[0] || e.name.replace(/\.ch$/i, '')).trim();
        const s = SS.makeSpectrum({ name: `${sample} – ${sig ? `${sig[1]} nm` : det}`, x: c.t, y: c.y, xUnit: 'min', yUnit: c.unit === 'mAU' ? 'mAU' : 'au', meta: { Technique: /^DAD|^MWD|^VWD/i.test(det) ? 'HPLC-UV' : 'HPLC', Detector: det, Detection: c.signal, Format: 'Agilent ChemStation (.ch)' }, source: d.name + '/' + e.name });
        s.srcFile = src(f); spectra.push(s);
      } catch (err) { /* other .ch layouts: skipped */ }
    }
    for (const e of files.filter((x) => /^msd\d\.ms$/i.test(x.name)).sort((a, b) => a.name.localeCompare(b.name))) {
      const f = await d.file(e.name), k = +e.name.match(/\d/)[0], r = chromatogram({ ms: await f.arrayBuffer(), name: d.name });
      const p = pol[k - 1];
      r.spectrum.name = `${sample} – MS TIC${p ? ' ' + p : ` (MSD${k})`}`;
      r.spectrum.meta.Technique = 'LC-MS (TIC)'; if (p) r.spectrum.meta.Polarity = p === '+' ? 'positive' : 'negative';
      r.spectrum.source = d.name + '/' + e.name; r.spectrum.srcFile = src(f);
      spectra.push(r.spectrum); ms.set(r.spectrum.id, r);
    }
    if (!spectra.length) throw new Error('Agilent: no readable data in the .D folder (DATA.MS, MSD*.MS, *.ch, *.UV).');
    spectra.forEach((s) => { s.sample = { name: sample }; s.meta.Sample = sample; });
    return { spectra, ms };
  }

  SS.agilent = { parseMS, results, chromatogram, isDataFolder, readFolder, readFolderAll, parseCH, parseUV };
})();
