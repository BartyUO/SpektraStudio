/* Spektra – readers for further instrument formats (own implementations, written from the file structure):
     SPECORD (Analytik Jena WinASPECT) .dat   UV-Vis: INI header + float32 x/y
     Biotage Isolera .result.xml              flash chromatography: UV traces (λ1, λ2, sum) vs. volume, fractions
     Shimadzu LabSolutions .lcd               HPLC-PDA: OLE2 file, delta-coded 3D data → max plot + UV spectra of peaks
     Wyatt ASTRA 6–8 .afe6/.afe7/.afe8        GPC-MALS: gzip → SQLite → light scattering + auxiliary (RI/UV) detectors
   Plugged in front of IO.loadBuffer, so the Studio, batch and workspace all read them. The classic page does not load
   this file and is unchanged. */
(function () {
  'use strict';
  const SS = window.SS, IO = SS.io || SS.IO;
  if (!IO || !IO.loadBuffer) return;

  /** Diode-array matrices (time or volume × wavelength) per chromatogram id, in memory only. */
  SS.pdaData = SS.pdaData || new Map();
  // extra units (additive)
  SS.units.x.mL = SS.units.x.mL || { cs: 'Objem (mL)', en: 'Volume (mL)', short: 'mL', reverse: false };
  SS.units.y.mAU = SS.units.y.mAU || { cs: 'Absorbance (mAU)', en: 'Absorbance (mAU)' };
  SS.units.y.V = SS.units.y.V || { cs: 'Signál (V)', en: 'Signal (V)' };
  SS.units.y.mV = SS.units.y.mV || { cs: 'Signál (mV)', en: 'Signal (mV)' };
  SS.units.y.MPa = SS.units.y.MPa || { cs: 'Tlak (MPa)', en: 'Pressure (MPa)' };
  SS.units.y.pctB = SS.units.y.pctB || { cs: 'Podíl B (%)', en: 'Solvent B (%)' };

  const ascii = (u8, a, b) => { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u8[i]); return s; };
  const base = (name) => String(name || '').replace(/^.*[\\/]/, '');
  const stem = (name) => base(name).replace(/\.result\.xml$/i, '').replace(/\.[^.]+$/, '');
  async function inflate(u8, kind) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Prohlížeč nepodporuje rozbalování (DecompressionStream).');
    const ds = new DecompressionStream(kind);
    const out = new Response(new Blob([u8]).stream().pipeThrough(ds));
    return new Uint8Array(await out.arrayBuffer());
  }
  /** Local maxima of y above frac·max, at least minDx apart, highest first. */
  function topPeaks(x, y, frac, minDx, max) {
    let hi = -Infinity; for (let i = 0; i < y.length; i++) if (y[i] > hi) hi = y[i];
    const c = [];
    for (let i = 2; i < y.length - 2; i++) if (y[i] >= frac * hi && y[i] >= y[i - 1] && y[i] > y[i + 1] && y[i] >= y[i - 2] && y[i] >= y[i + 2]) c.push(i);
    c.sort((a, b) => y[b] - y[a]);
    const out = [];
    for (const i of c) { if (out.every((j) => Math.abs(x[i] - x[j]) >= minDx)) out.push(i); if (out.length >= max) break; }
    return out;
  }

  // ---------- SPECORD (WinASPECT) .dat ----------
  function isSpecord(u8) { return ascii(u8, 0, 9) === '[GENERAL]' && ascii(u8, 0, Math.min(u8.length, 6000)).includes('XDATA='); }
  function specord(buf, name) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    const find = (s, from) => { const n = s.length; outer: for (let i = from || 0; i <= u8.length - n; i++) { for (let k = 0; k < n; k++) if (u8[i + k] !== s.charCodeAt(k)) continue outer; return i; } return -1; };
    const ix = find('XDATA=\r\n'), iy = find('YDATA=\r\n', ix + 1);
    if (ix < 0 || iy < 0) throw new Error('SPECORD: data nenalezena.');
    const head = ascii(u8, 0, ix), kv = {};
    head.split(/\r?\n/).forEach((l) => { const m = l.match(/^([^=\[]+)=(.*)$/); if (m && !(m[1] in kv)) kv[m[1].trim()] = m[2].trim(); });
    const n = parseInt(kv.NPOINTS, 10), cyc = Math.max(1, parseInt(kv.NCYCL, 10) || 1);
    if (!(n > 1)) throw new Error('SPECORD: neplatný počet bodů.');
    const x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = dv.getFloat32(ix + 8 + 4 * i, true);
    const xu = /nm/i.test(kv.XUNITS || 'nm') ? 'nm' : /cm/i.test(kv.XUNITS) ? 'cm-1' : 'arb';
    const yu = { A: 'A', '%T': '%T', T: 'T', '%R': '%R', R: 'R' }[kv.YUNITS] || 'au';
    let acq = null; const tm = (kv.TIME || '').match(/(\d+)\.(\d+)\.(\d{4})\s+(\d+):(\d+):?(\d+)?/);
    if (tm) acq = new Date(+tm[3], tm[2] - 1, +tm[1], +tm[4], +tm[5], +(tm[6] || 0)).getTime();
    const meta = { Technique: 'UV-Vis', Instrument: kv.ORIGIN || 'SPECORD', Format: 'SPECORD / WinASPECT (.dat)' };
    if (kv.Operator) meta.Operator = kv.Operator;
    const out = [];
    for (let c = 0; c < cyc; c++) {
      const o = iy + 8 + 4 * n * c; if (o + 4 * n > u8.length) break;
      const y = new Float64Array(n); for (let i = 0; i < n; i++) y[i] = dv.getFloat32(o + 4 * i, true);
      out.push(SS.makeSpectrum({ name: stem(name) + (cyc > 1 ? ` (${c + 1})` : ''), x, y, xUnit: xu, yUnit: yu, meta: Object.assign({}, meta), source: base(name), acqTime: acq }));
    }
    return out;
  }

  // ---------- Biotage Isolera .result.xml ----------
  function isBiotage(name, text) { return /\.result\.xml$/i.test(name) || (/<Execution>/.test(text.slice(0, 400)) && text.includes('uvCoordinates')); }
  function biotage(text, name) {
    const attr = (tag) => { const m = text.match(new RegExp('<' + tag + ' value="([^"]*)"')); return m ? m[1] : ''; };
    const sample = attr('sample') || stem(name).replace(/^.*-@-/, '');
    const l1 = attr('uvWaveLength1'), l2 = attr('uvWaveLength2'), s0 = attr('sumStartWavelength'), s1 = attr('sumEndWavelength');
    const fr = [];
    const fm = text.match(/<fractions>([\s\S]*?)<\/fractions>/);
    if (fm) { const re = /<startVolume value="(\d+)"\/>\s*<contentVolume value="(\d+)"\/>[\s\S]*?<toWaste value="(\w+)"\/>/g; let m; while ((m = re.exec(fm[1]))) if (m[3] !== 'true') fr.push([+m[1] / 1000, (+m[1] + +m[2]) / 1000]); }
    const t0 = +attr('startTime');
    const meta = { Technique: 'Flash', Instrument: 'Biotage Isolera', Method: attr('name'), Format: 'Biotage (.result.xml)' };
    const sol = [...text.matchAll(/<solventType\d>\s*<name value="([^"]*)"/g)].map((m) => m[1]); if (sol.length) meta.Solvents = sol.join(' / ');
    if (fr.length) meta.Fractions = fr.map((f, i) => `${i + 1}: ${f[0].toFixed(1)}–${f[1].toFixed(1)} mL`).join('; ');
    const out = [];
    const trace = (tag, label) => {
      const v = attr(tag); if (!v) return;
      const pts = v.split(';').map((p) => p.split(',').map(Number)).filter((p) => p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
      if (pts.length < 3 || !pts.some((p) => p[1] !== 0)) return;
      out.push(SS.makeSpectrum({ name: `${sample} – ${label}`, x: pts.map((p) => p[0] / 1000), y: pts.map((p) => p[1]), xUnit: 'mL', yUnit: 'mAU', meta: Object.assign({ Detection: label }, meta), source: base(name), acqTime: t0 > 1e11 ? t0 : null }));
    };
    trace('uvCoordinates1', `${l1} nm`); trace('uvCoordinates2', `${l2} nm`); trace('uvCoordinatesSum', `${s0}–${s1} nm`);
    out.forEach((s) => { s.sample = { name: sample }; });
    if (!out.length) throw new Error('Biotage: v souboru nejsou UV záznamy.');
    return out;
  }

  /** Biotage .result.spectrum: diode array – CSV rows "volume µL, 201 absorbances 200–800 nm (3 nm)", no header.
      → max plot vs. volume with the whole matrix behind it (UV spectrum at any volume in Analysis). */
  function isBiotageDAD(name, text) {
    if (/\.result\.spectrum$/i.test(name)) return true;
    const l = text.slice(0, 4000).split(/\r?\n/)[0].split(',');
    return /\.spectrum$/i.test(name) && l.length > 100 && l.every((v) => /^-?\d+(\.\d+)?$/.test(v.trim()));
  }
  function biotageDAD(text, name) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const nw = lines[0].split(',').length - 1;
    if (nw < 10) throw new Error('Biotage: neznámý formát souboru .spectrum.');
    const wl = new Float64Array(nw); for (let k = 0; k < nw; k++) wl[k] = 200 + (600 / (nw - 1)) * k;
    const t = [], rows = [];
    for (const l of lines) { const v = l.split(','); if (v.length !== nw + 1) continue; t.push(+v[0] / 1000); const r = new Float64Array(nw); for (let k = 0; k < nw; k++) r[k] = +v[k + 1]; rows.push(r); }
    const i0 = Math.max(0, Array.from(wl).findIndex((w) => w >= 210));
    const y = rows.map((r) => { let m = -Infinity; for (let k = i0; k < r.length; k++) if (r[k] > m) m = r[k]; return m; });
    const nm = stem(name).replace(/^.*-@-/, '').replace(/\.result$/i, '');
    const s = SS.makeSpectrum({ name: `${nm} – DAD max plot`, x: t, y, xUnit: 'mL', yUnit: 'mAU', meta: { Technique: 'Flash-PDA', Instrument: 'Biotage Isolera', Format: 'Biotage (.result.spectrum)', Wavelengths: `200–800 nm (${nw})`, Detection: `max plot ≥ ${Math.round(wl[i0])} nm` }, source: base(name) });
    s.sample = { name: nm };
    SS.pdaData.set(s.id, { t: Float64Array.from(t), wl, rows, scale: 1 });
    return [s];
  }

  // ---------- OLE2 (Compound File) ----------
  function cfb(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), END = 0xFFFFFFFA;
    const ss = 1 << dv.getUint16(30, true), mss = 1 << dv.getUint16(32, true);
    const nfat = dv.getUint32(44, true), cutoff = dv.getUint32(56, true);
    const difat = []; for (let i = 0; i < 109; i++) difat.push(dv.getUint32(76 + i * 4, true));
    let s = dv.getUint32(68, true);
    for (let k = 0, n = dv.getUint32(72, true); k < n && s < END; k++) { const o = (s + 1) * ss; for (let i = 0; i < ss / 4 - 1; i++) difat.push(dv.getUint32(o + i * 4, true)); s = dv.getUint32(o + ss - 4, true); }
    const fat = new Uint32Array(nfat * ss / 4); let p = 0;
    for (let f = 0; f < nfat; f++) { const o = (difat[f] + 1) * ss; for (let i = 0; i < ss / 4; i++) fat[p++] = dv.getUint32(o + i * 4, true); }
    const chainLen = (st) => { let n = 0, c = st; while (c < END && n < fat.length) { n++; c = fat[c]; } return n; };
    const chain = (st, size) => { const out = new Uint8Array(size); let w = 0, c = st, g = 0; while (c < END && w < size && g++ < fat.length) { const o = (c + 1) * ss, n = Math.min(ss, size - w); out.set(u8.subarray(o, o + n), w); w += n; c = fat[c]; } return out; };
    const dirStart = dv.getUint32(48, true), dir = chain(dirStart, chainLen(dirStart) * ss), dd = new DataView(dir.buffer);
    const E = [];
    for (let i = 0; i < dir.length / 128; i++) {
      const o = i * 128, nl = dd.getUint16(o + 64, true); let nm = '';
      for (let k = 0; k < Math.max(0, nl - 2); k += 2) nm += String.fromCharCode(dd.getUint16(o + k, true));
      E.push({ name: nm, type: dir[o + 66], left: dd.getUint32(o + 68, true), right: dd.getUint32(o + 72, true), child: dd.getUint32(o + 76, true), start: dd.getUint32(o + 116, true), size: dd.getUint32(o + 120, true) });
    }
    const mfs = dv.getUint32(60, true);
    const mf = dv.getUint32(64, true) ? chain(mfs, chainLen(mfs) * ss) : new Uint8Array(0), mfd = new DataView(mf.buffer);
    const mini = E[0] && E[0].start < END ? chain(E[0].start, chainLen(E[0].start) * ss) : new Uint8Array(0);
    const paths = new Map();
    const walk = (i, path, depth) => { if (i >= E.length || depth > 64) return; const e = E[i]; walk(e.left, path, depth + 1); const pth = path ? path + '/' + e.name : e.name; paths.set(pth, e); if (e.type === 1) walk(e.child, pth, depth + 1); walk(e.right, path, depth + 1); };
    if (E[0]) walk(E[0].child, '', 0);
    return {
      paths,
      read(path) {
        const e = paths.get(path); if (!e || e.type !== 2) return null;
        if (e.size < cutoff) { const out = new Uint8Array(e.size); let w = 0, c = e.start; while (c < END && w < e.size) { const n = Math.min(mss, e.size - w); out.set(mini.subarray(c * mss, c * mss + n), w); w += n; c = mfd.getUint32(c * 4, true); } return out; }
        return chain(e.start, e.size);
      },
    };
  }
  const isOLE = (u8) => u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0;

  // ---------- Shimadzu LabSolutions .lcd (PDA) ----------
  /** 3D data: blocks "RC" (24-byte header: int32 wavelength count at 8, int32 block length at 12), each with sub-blocks
      [int16 length][delta records][int16 length]. Record: high nibble h → (h>>1)+1 bytes, the value is the remaining
      bits (low nibble + following bytes), negative (two's complement) when h is odd; values add up within a sub-block. */
  function lcdMatrix(raw) {
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), rows = [];
    let o = 0;
    while (o + 24 <= raw.length && dv.getInt16(o, true) === 17234) {
      const nw = dv.getInt32(o + 8, true), len = dv.getInt32(o + 12, true); if (!(len > 24) || nw <= 0) break;
      const row = new Float64Array(nw); let p = o + 24, k = 0;
      while (p < o + len && k < nw) {
        const L = dv.getInt16(p, true); p += 2; const end = p + L; let acc = 0;
        while (p < end && k < nw) {
          const b = raw[p], h = b >> 4;
          if (b === 0x82 || b === 0x81) { p++; continue; } // separator bytes
          const m = (h >> 1) + 1; let v = b & 15;
          for (let i = 1; i < m; i++) v = v * 256 + raw[p + i];
          if (h & 1) v -= Math.pow(2, 8 * m - 4);
          p += m; acc += v; row[k++] = acc;
        }
        p = end + 2;
      }
      rows.push(row); o += len;
    }
    return rows;
  }
  // ---------- Shimadzu LabSolutions 2D channels (.lcd other detectors, pump pressure; .gcd GC) ----------
  /** Channel list from "LSS Raw Data/2D Data Item": [{ dt (52 chromatogram, 48 status log, 18 GC), cn, rate (ms), cf, dsid, units }] */
  function lssItems(c) {
    const raw = c.read('LSS Raw Data/2D Data Item'); if (!raw) return [];
    const t = ascii(raw, 0, raw.length), hexd = (h) => { if (!h || h.length !== 16) return NaN; const b = new Uint8Array(8); for (let i = 0; i < 8; i++) b[i] = parseInt(h.substr(2 * i, 2), 16); return new DataView(b.buffer).getFloat64(0, true); };
    return Array.from(t.matchAll(/<DII\b[\s\S]*?<\/DII>/g), (m) => {
      const g = (tag) => { const r = m[0].match(new RegExp(`<${tag}>([^<]*)</${tag}>`)); return r ? r[1] : ''; };
      return { dt: +g('DT'), cn: +g('CN'), rate: +g('Rate'), cf: hexd(g('CF')), dsid: g('DSID'), units: Array.from(m[0].matchAll(/<Unit>([^<]*)<\/Unit>/g), (u) => u[1]) };
    });
  }
  /** One 2D stream ("RC" blocks): float64 values (GC) or the delta code of the 3D data, block by block. */
  function lssStream(raw) {
    if (!raw || raw.length < 24) return null;
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    if (dv.getInt16(0, true) !== 17234) return null;
    const rate = dv.getInt32(4, true), n = dv.getInt32(8, true);
    let y;
    // GC: plain float64 values; LC: delta code as in the 3D data
    if (raw.length === 24 + 8 * n) { y = new Float64Array(n); for (let i = 0; i < n; i++) y[i] = dv.getFloat64(24 + 8 * i, true); }
    else { const rows = lcdMatrix(raw); let m = 0; rows.forEach((r) => { m += r.length; }); y = new Float64Array(m); let o = 0; rows.forEach((r) => { y.set(r, o); o += r.length; }); }
    return { rate, y };
  }
  /** Gradient (% B) from the LC method time program: command 5 = B concentration, linear between entries. */
  function lcGradient(c, tEnd) {
    const raw = c.read('GUMM_Information/ShimadzuLC.1/GUC.1.METHOD'); if (!raw) return null;
    const t = new TextDecoder('utf-16le').decode(raw);
    const f32 = (h) => { const b = new Uint8Array(4); for (let i = 0; i < 4; i++) b[i] = parseInt(h.substr(2 * i, 2), 16); return new DataView(b.buffer).getFloat32(0, true); };
    const prog = t.match(/PgN="[^"]*TIMEPROG"[\s\S]*?<\/TP>/); if (!prog) return null;
    const ev = Array.from(prog[0].matchAll(/TMPGtime"><Val>([0-9A-F]{8})<\/Val>[\s\S]*?TMPGcode"><Val>(\d+)<\/Val>[\s\S]*?TMPGdata"><Val>([0-9A-F]{8})?<\/Val>/g), (m) => ({ t: f32(m[1]), code: +m[2], v: m[3] ? f32(m[3]) : 0 }));
    const b = ev.filter((e) => e.code === 5); if (!b.length) return null;
    const stop = ev.find((e) => e.code === 97);
    const end = Math.max(stop ? stop.t : 0, tEnd || 0, b[b.length - 1].t);
    const init = (() => { const m = t.match(/ID="(?:BGE|LPGE|TGE|BGEx2)\$bconc"><Val>([0-9A-F]{8})/); return m ? f32(m[1]) : 0; })();
    const x = [0], y = [init];
    for (const e of b) { x.push(e.t); y.push(e.v); }
    x.push(end); y.push(b[b.length - 1].v);
    const flow = ev.filter((e) => e.code === 4);
    return { x, y, flow: flow.length ? flow[0].v : null };
  }
  /** Extra channels of a LabSolutions file → spectra (detector chromatograms, pump pressure, gradient). */
  function lssChannels(c, nm, opt = {}) {
    const out = [], items = lssItems(c);
    const label = (d) => { const m = d.dsid.match(/\.(DET|AD|RF|PDA|ELSD|CDD|RID)\.(\d+)\.CH#(\d+)/i) || d.dsid.match(/\.(DET)\.(\d+)\.(\w+)/i); if (!m) return d.dsid; const u = m[1].toUpperCase(); return u === 'AD' ? `AD${m[2]}${c.paths.has('GUMM_Information/GUM_ELSD.1/ELSD_MethodStream') ? ' (ELSD)' : ''}` : u === 'RF' ? 'RF (fluorescence)' : u === 'DET' ? (opt.gc ? 'FID / detector' : `detector ${String.fromCharCode(64 + +m[3])}`) : u; };
    for (const d of items) {
      const chrom = /CH#|DetCh/i.test(d.dsid), pres = /PUMP.*ST#/i.test(d.dsid) && d.units.includes('MPa');
      if (!chrom && !pres) continue;
      const st = lssStream(c.read(`LSS Raw Data/${chrom ? 'Chromatogram' : 'StatusLog'} Ch${d.cn}`)); if (!st || st.y.length < 2) continue;
      const rate = (st.rate > 0 ? st.rate : d.rate || 1000) / 60000, cf = Number.isFinite(d.cf) && d.cf ? d.cf : 1;
      const x = new Float64Array(st.y.length); for (let i = 0; i < x.length; i++) x[i] = i * rate;
      // chromatograms: raw × CF = µV → mV
      // chromatograms: raw × CF = µV → mV; pump pressure: raw × CF = kgf/cm² → MPa
      const y = Float64Array.from(st.y, (v) => (chrom ? v * cf / 1000 : v * cf / 10.19716));
      if (!chrom) { let lo = Infinity, hi = -Infinity; for (const v of y) { if (v < lo) lo = v; if (v > hi) hi = v; } if (hi - lo < 0.02 * Math.abs(hi) || hi > 200) continue; } // pump not connected / not logged
      const what = chrom ? label(d) : `pressure (pump ${/ST#(\d+)/.test(d.dsid) ? String.fromCharCode(64 + +d.dsid.match(/ST#(\d+)/)[1]) : ''})`;
      out.push(SS.makeSpectrum({ name: `${nm} – ${what}`, x, y, xUnit: 'min', yUnit: chrom ? 'mV' : 'MPa', meta: { Technique: opt.gc ? 'GC' : chrom ? 'HPLC' : 'HPLC (pump log)', Detector: what, Instrument: 'Shimadzu LabSolutions', Format: `Shimadzu (.${opt.gc ? 'gcd' : 'lcd'})`, Channel: d.dsid } }));
    }
    if (!opt.gc) {
      const tEnd = out.length ? out[0].x[out[0].x.length - 1] : opt.tEnd;
      const g = lcGradient(c, tEnd);
      if (g) out.push(SS.makeSpectrum({ name: `${nm} – gradient % B`, x: g.x, y: g.y, xUnit: 'min', yUnit: 'pctB', meta: { Technique: 'HPLC (method)', Detector: 'gradient', Instrument: 'Shimadzu LabSolutions', Format: 'Shimadzu (.lcd)', Origin: 'time program of the LC method (B concentration)', ...(g.flow != null ? { 'Flow (mL/min)': g.flow } : {}) } }));
    }
    out.forEach((s) => { s.sample = { name: nm }; s.source = opt.src; });
    return out;
  }
  function gcd(buf, name) {
    const c = cfb(buf), nm = stem(name);
    const out = lssChannels(c, nm, { gc: true, src: base(name) });
    if (!out.length) throw new Error('Shimadzu .gcd: soubor neobsahuje chromatogram.');
    return out;
  }

  function lcd(buf, name) {
    const c = cfb(buf);
    const raw = c.read('PDA 3D Raw Data/3D Raw Data');
    if (!raw || !raw.length) {
      const extra = lssChannels(c, stem(name), { src: base(name) });
      if (extra.some((s) => s.yUnit === 'mV')) return extra;
      throw new Error('Shimadzu .lcd: soubor neobsahuje data z detektorů, které umíme číst.');
    }
    const wt = c.read('PDA 3D Raw Data/Wavelength Table'), wd = new DataView(wt.buffer, wt.byteOffset, wt.byteLength);
    const nw = wd.getInt32(0, true), wl = new Float64Array(nw); for (let i = 0; i < nw; i++) wl[i] = wd.getInt32(4 + 4 * i, true) / 100;
    const mp = c.read('PDA 3D Raw Data/Max Plot'); const dtMs = mp && mp.length >= 8 ? new DataView(mp.buffer, mp.byteOffset, mp.byteLength).getInt32(4, true) : 0;
    const rows = lcdMatrix(raw); if (!rows.length) throw new Error('Shimadzu .lcd: data PDA nelze přečíst.');
    const dt = (dtMs > 0 ? dtMs : 1000) / 60000;
    const t = new Float64Array(rows.length), y = new Float64Array(rows.length);
    // max plot from 210 nm up (below, the solvent cut-off dominates)
    const i0 = Math.max(0, wl.findIndex((w) => w >= 210));
    rows.forEach((r, i) => { t[i] = i * dt; let m = -Infinity; for (let k = i0; k < r.length; k++) if (r[k] > m) m = r[k]; y[i] = m / 1000; });
    const nm = stem(name);
    const meta = { Technique: 'HPLC-PDA', Instrument: 'Shimadzu LabSolutions', Format: 'Shimadzu (.lcd)', Wavelengths: `${wl[0]}–${wl[nw - 1]} nm (${nw})`, Detection: `max plot ≥ ${wl[i0]} nm` };
    const out = [SS.makeSpectrum({ name: `${nm} – max plot`, x: t, y, xUnit: 'min', yUnit: 'mAU', meta, source: base(name) })];
    // UV spectra of the main peaks: at least 5 % of the highest one above the lowest point within ±0.3 min
    const prom = (i) => { let lo = Infinity; for (let k = 0; k < t.length; k++) if (Math.abs(t[k] - t[i]) <= 0.3 && y[k] < lo) lo = y[k]; return y[i] - lo; };
    let ymax = 0; for (const q of y) if (q > ymax) ymax = q;
    for (const i of topPeaks(t, y, 0.03, 0.15, 12).filter((i) => prom(i) >= 0.05 * ymax).slice(0, 5).sort((a, b) => a - b)) {
      const r = rows[i], sy = new Float64Array(nw); for (let k = 0; k < nw; k++) sy[k] = r[k] / 1000;
      out.push(SS.makeSpectrum({ name: `${nm} – UV ${t[i].toFixed(2)} min`, x: wl, y: sy, xUnit: 'nm', yUnit: 'mAU', meta: { Technique: 'UV-Vis', Instrument: 'Shimadzu PDA', Format: 'Shimadzu (.lcd)', 'Retention time': `${t[i].toFixed(3)} min` }, source: base(name) }));
    }
    out.forEach((s) => { s.sample = { name: nm }; });
    // the whole time × wavelength matrix stays in memory with the chromatogram (UV spectrum at any time, other wavelengths)
    SS.pdaData.set(out[0].id, { t, wl, rows, scale: 1 / 1000 });
    // other detectors (AD2 = ELSD, RF fluorescence…), pump pressure and the gradient from the method
    try { out.push(...lssChannels(c, nm, { src: base(name), tEnd: t[t.length - 1] })); } catch (e) { /* the PDA data stay */ }
    return out;
  }
  // ---------- SQLite (read-only, enough for table scans) ----------
  function sqlite(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let ps = dv.getUint16(16); if (ps === 1) ps = 65536;
    const U = ps - u8[20], td = new TextDecoder(dv.getUint32(56) === 1 || !dv.getUint32(56) ? 'utf-8' : 'utf-16le');
    const varint = (p) => { let v = 0; for (let i = 0; i < 8; i++) { const b = u8[p + i]; v = v * 128 + (b & 127); if (b < 128) return [v, p + i + 1]; } return [v * 256 + u8[p + 8], p + 9]; };
    const payload = (p, P) => {
      const X = U - 35;
      if (P <= X) return u8.subarray(p, p + P);
      const M = Math.floor((U - 12) * 32 / 255) - 23, K = M + ((P - M) % (U - 4)), loc = K <= X ? K : M;
      const out = new Uint8Array(P); out.set(u8.subarray(p, p + loc)); let w = loc, pg = dv.getUint32(p + loc), g = 0;
      while (pg && w < P && g++ < 1e6) { const o = (pg - 1) * ps; const n = Math.min(U - 4, P - w); out.set(u8.subarray(o + 4, o + 4 + n), w); w += n; pg = dv.getUint32(o); }
      return out;
    };
    const record = (b) => {
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      let [hs, p] = (() => { let x = 0, i = 0; for (; i < 9; i++) { const c = b[i]; x = x * 128 + (c & 127); if (c < 128) break; } return [x, i + 1]; })();
      const types = []; while (p < hs) { let x = 0; for (let i = 0; i < 9; i++) { const c = b[p++]; x = x * 128 + (c & 127); if (c < 128) break; } types.push(x); }
      let q = hs; const out = [];
      for (const t of types) {
        if (t === 0) out.push(null);
        else if (t <= 6) { const n = [0, 1, 2, 3, 4, 6, 8][t]; let x = 0; for (let i = 0; i < n; i++) x = x * 256 + b[q + i]; if (b[q] & 128) x -= Math.pow(2, 8 * n); out.push(x); q += n; }
        else if (t === 7) { out.push(v.getFloat64(q)); q += 8; }
        else if (t === 8 || t === 9) out.push(t - 8);
        else if (t >= 12) { const n = (t - (t & 1 ? 13 : 12)) / 2; const d = b.subarray(q, q + n); out.push(t & 1 ? td.decode(d) : d); q += n; }
        else out.push(null);
      }
      return out;
    };
    const scan = (root, cb) => {
      const stack = [root], seen = new Set();
      while (stack.length) {
        const pg = stack.pop(); if (seen.has(pg)) continue; seen.add(pg);
        const o0 = (pg - 1) * ps, h = pg === 1 ? o0 + 100 : o0, type = u8[h], n = dv.getUint16(h + 3);
        if (type === 0x05) { stack.push(dv.getUint32(h + 8)); for (let i = n - 1; i >= 0; i--) stack.push(dv.getUint32(o0 + dv.getUint16(h + 12 + 2 * i))); }
        else if (type === 0x0D) for (let i = 0; i < n; i++) { let p = o0 + dv.getUint16(h + 8 + 2 * i), P; [P, p] = varint(p); [, p] = varint(p); cb(record(payload(p, P))); }
      }
    };
    const tables = {};
    scan(1, (r) => { if (r[0] === 'table') tables[r[1]] = { root: r[3], sql: r[4] }; });
    const cols = (sql) => { const s = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')')); const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map((c) => c.trim().split(/\s+/)[0].replace(/^["`\[]|["`\]]$/g, '')).filter((c) => c && !/^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)$/i.test(c)); };
    return {
      tables: Object.keys(tables),
      rows(name) { const t = tables[name]; if (!t) return []; const c = cols(t.sql), out = []; scan(t.root, (r) => { const o = {}; c.forEach((k, i) => { o[k] = r[i]; }); out.push(o); }); return out; },
    };
  }

  // ---------- Wyatt ASTRA .afe6/7/8 ----------
  /** ASTRA array blob: u32 total length, u32 compressed length (0 = stored), u32 raw length ×2, then (zlib) float64 LE
      (float32 for values of records with m_bTrueDouble = 0). */
  async function astraArr(b, f32) {
    if (!b || b.length < 16) return null;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength); const cl = v.getUint32(4, true), rl = v.getUint32(8, true);
    let d = b.subarray(16); if (cl) d = await inflate(d, 'deflate');
    const w = f32 ? 4 : 8, n = Math.floor(Math.min(d.length, rl || d.length) / w); if (!n) return null;
    const dd = new DataView(d.buffer, d.byteOffset, d.byteLength), a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = f32 ? dd.getFloat32(i * 4, true) : dd.getFloat64(i * 8, true);
    return a;
  }
  async function astra(buf, name) {
    let u8 = new Uint8Array(buf);
    if (u8[0] === 0x1F && u8[1] === 0x8B) u8 = await inflate(u8, 'gzip');
    if (ascii(u8, 0, 15) !== 'SQLite format 3') throw new Error('ASTRA: neznámý obsah souboru (starší .vaf otevřete v ASTRA 6+ a uložte znovu).');
    const db = sqlite(u8);
    const mats = db.rows('WMatrixData');
    const nm = stem(name), out = [];
    // a detector with no signal: the trace rises less than 5 mV above its median (outside the first 0.5 min)
    const flat = (t, a) => { const s = Array.from(a).filter((_, i) => t[i] > 0.5).sort((p, q) => p - q); if (s.length < 10) return true; return s[Math.floor(s.length * 0.999)] - s[s.length >> 1] < 0.005; };
    // decode all matrices; a file may also carry copies of other injections (calibration / normalization standards):
    // keep the light scattering set recorded together with the auxiliary detectors (same time axis)
    const sets = [], seen = new Set();
    for (const m of mats) {
      const t = await astraArr(m.m_vIndex), ci = await astraArr(m.m_vColumnIndex), v = await astraArr(m.m_vvValue, m.m_bTrueDouble === 0);
      if (!t || !ci || !v || v.length < t.length * ci.length) continue;
      const sig = `${t.length}|${ci.length}|${v[0]}|${v[v.length >> 1]}|${v[v.length - 1]}`; if (seen.has(sig)) continue; seen.add(sig);
      sets.push({ m, t, c: ci.length, v });
    }
    const aux = sets.find((q) => q.c < 8);
    const main = sets.filter((q) => q.c < 8 || !aux || q.t.length === aux.t.length);
    const T = (main[0] || sets[0] || {}).t;
    let k = 0;
    for (const { m, t, c, v } of main) {
      const n = t.length; k++;
      const inst = String(m.m_sInstrumentClassName || '').replace(/^W|Profile$/g, '');
      const set = main.filter((q) => q.c >= 8).length > 1 && c >= 8 ? ` #${k}` : '';
      const col = (j) => { const y = new Float64Array(n); for (let i = 0; i < n; i++) y[i] = v[i * c + j]; return y; };
      const meta = { Technique: 'SEC/GPC', Instrument: `Wyatt ${inst}`, Format: 'Wyatt ASTRA (' + (base(name).match(/\.(\w+)$/) || [, ''])[1] + ')' };
      if (c >= 8) {
        // light scattering detectors: the middle one ≈ 90° (DAWN 18: detector 11, HELEOS 8: detector 5)
        const j = c === 18 ? 10 : c === 8 ? 4 : Math.floor(c / 2);
        out.push(SS.makeSpectrum({ name: `${nm} – LS det. ${j + 1}${set}`, x: t, y: col(j), xUnit: 'min', yUnit: 'V', meta: Object.assign({ Detector: 'MALS', Detection: `light scattering (MALS), detector ${j + 1} of ${c}` }, meta), source: base(name) }));
      } else {
        for (let j = 0; j < c; j++) {
          const y = col(j); if (flat(t, y)) continue;
          out.push(SS.makeSpectrum({ name: `${nm} – AUX ${j + 1}`, x: t, y, xUnit: 'min', yUnit: 'V', meta: Object.assign({ Detector: `AUX ${j + 1}`, Detection: `auxiliary input ${j + 1} (e.g. UV/PDA wavelength, RI)` }, meta), source: base(name) }));
        }
      }
    }
    // refractive index detector stored as its own record (Optilab): the one whose time axis ends closest to the main set
    let ri = null;
    for (const r of db.rows('WVectorData')) {
      if (!/NGO|Optilab/i.test(r.m_sInstrumentClassName || '') || r.m_nDataName !== 12025) continue;
      const t = await astraArr(r.m_vIndex), y = await astraArr(r.m_vValue, r.m_bTrueDouble === 0);
      if (!t || !y || y.length !== t.length) continue;
      let lo = Infinity, hi = -Infinity; for (const q of y) { if (q < lo) lo = q; if (q > hi) hi = q; }
      if (!(hi - lo > 1e-3 * Math.max(Math.abs(hi), 1e-12))) continue;
      const d = T ? Math.abs(t[t.length - 1] - T[T.length - 1]) : 0;
      if (!ri || d < ri.d) ri = { t, y, d };
    }
    if (ri) out.push(SS.makeSpectrum({ name: `${nm} – RI`, x: ri.t, y: ri.y, xUnit: 'min', yUnit: 'au', meta: { Technique: 'SEC/GPC', Detector: 'RI', Instrument: 'Wyatt Optilab (RI)', Detection: 'differential refractive index', Format: 'Wyatt ASTRA' }, source: base(name) }));
    if (!out.length) throw new Error('ASTRA: v souboru nejsou naměřená data.');
    out.forEach((s) => { s.sample = { name: nm }; });
    return out;
  }

  // ---------- hook ----------
  const orig = IO.loadBuffer;
  IO.loadBuffer = async (name, buffer) => {
    const u8 = new Uint8Array(buffer), ext = (String(name).match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
    if (/^afe\d$/.test(ext) || (u8[0] === 0x1F && u8[1] === 0x8B && /^af/.test(ext))) return astra(buffer, name);
    if (ext === 'dts') throw new Error('Malvern Zetasizer (.dts) zatím neumíme číst – v programu Zetasizer exportujte výsledky jako text (CSV).');
    if (ext === 'raw') throw new Error('Thermo Xcalibur (.raw) je uzavřený formát – převeďte soubor na mzML (MSConvert, ProteoWizard) nebo exportujte spektrum jako text.');
    if (ext === 'mnova') throw new Error('MestReNova (.mnova) je uzavřený formát – v MestReNova exportujte spektrum jako JCAMP-DX, nebo otevřete původní složku Bruker.');
    if (ext === 'opju') throw new Error('Origin (.opju) je uzavřený formát – v Originu exportujte data jako CSV nebo ASCII.');
    if (ext === 'ami') throw new Error('Spectral Instruments Imaging (.ami) jsou obrazová data (in vivo fluorescence/FLIM) – vyexportujte z Aura naměřené hodnoty oblastí (ROI) jako CSV.');
    if (ext === 'upp') throw new Error('Projekt SPR (.upp, ÚFE AV ČR) zatím neumíme číst – v programu přístroje exportujte senzorgramy nebo spektra jako text (CSV/TXT).');
    if (ext === 'cif') throw new Error('Soubor CIF je krystalová struktura, ne spektrum – simulovaný práškový difraktogram zatím nepočítáme.');
    if (ext === 'vaf') throw new Error('ASTRA 5 (.vaf) je databáze MS Access – otevřete soubor v ASTRA 6 nebo novější a uložte jako .afe.');
    if (isOLE(u8) && ext === 'lcd') return lcd(buffer, name);
    if (isOLE(u8) && ext === 'gcd') return gcd(buffer, name);
    if (isSpecord(u8)) return specord(buffer, name);
    if (ext === 'spectrum') { const text = IO.decodeText(buffer); if (isBiotageDAD(name, text)) return biotageDAD(text, name); }
    if (ext === 'xml' || (u8[0] === 0x3C && u8.length > 40)) {
      const text = IO.decodeText(buffer);
      if (isBiotage(name, text)) return biotage(text, name);
    }
    return orig(name, buffer);
  };
  SS.formats = { specord, biotage, biotageDAD, lcd, gcd, lssChannels, astra, cfb, sqlite, lcdMatrix };
})();
