/* Spektra – Agilent ChemStation GC-MS / LC-MS (MSD) reader: <name>.D/DATA.MS.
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
    if (!/MS DATA FILE/i.test(type)) throw new Error('Agilent: DATA.MS is not an MSD data file.');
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

  /** Is the folder an Agilent .D data folder with DATA.MS? (folder abstraction as in bruker.js) */
  async function isDataFolder(d) {
    if (!/\.D$/i.test(d.name)) return false;
    const l = await d.list();
    return l.some((e) => e.kind === 'file' && /^data\.ms$/i.test(e.name));
  }
  const fileCI = async (d, name) => { const l = await d.list(); const e = l.find((x) => x.kind === 'file' && x.name.toLowerCase() === name.toLowerCase()); return e ? d.file(e.name) : null; };
  async function readFolder(d) {
    const ms = await fileCI(d, 'DATA.MS'); if (!ms) throw new Error('Agilent: DATA.MS not found.');
    const res = await fileCI(d, 'RESULTS.CSV');
    const r = chromatogram({ ms: await ms.arrayBuffer(), name: d.name, results: res ? await res.text() : '' });
    r.spectrum.srcFile = { name: d.name + '/', size: ms.size, mod: ms.lastModified, idx: 0, folder: 'agilent' };
    return r;
  }

  SS.agilent = { parseMS, results, chromatogram, isDataFolder, readFolder };
})();
