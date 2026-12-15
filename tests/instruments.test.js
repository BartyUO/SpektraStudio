// Instrument readers on synthetic data written to a temporary folder (no real measurements in the repository):
// Bruker NMR (1r int32 little endian, float64 big endian, raw FID only → processed here, 2D → error) and Agilent GC-MS DATA.MS + RESULTS.CSV.
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const JS = path.join(__dirname, '..', 'js');
const ctx = { console, Math, Float64Array, Float32Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, DataView, ArrayBuffer, TextDecoder, Error, Map, Set, Promise, JSON, Number, String, Array, Object, RegExp, isFinite, parseFloat, parseInt };
ctx.window = ctx; ctx.self = ctx; vm.createContext(ctx);
for (const f of ['core.js', 'bruker.js', 'agilent.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), ctx, { filename: f });
const { bruker: B, agilent: A } = ctx.SS; ctx.SS.pdaData = ctx.SS.pdaData || new Map(); // set up by formats.js in the app

let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fails++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spektra-test-'));
const fromFs = (p) => ({
  name: path.basename(p),
  async file(n) { const q = path.join(p, n); if (!fs.existsSync(q) || !fs.statSync(q).isFile()) return null; const b = fs.readFileSync(q); return { name: n, size: b.length, lastModified: fs.statSync(q).mtimeMs, async arrayBuffer() { return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }, async text() { return b.toString('latin1'); } }; },
  async dir(n) { const q = path.join(p, n); return fs.existsSync(q) && fs.statSync(q).isDirectory() ? fromFs(q) : null; },
  async list() { return fs.readdirSync(p, { withFileTypes: true }).map((d) => ({ name: d.name, kind: d.isDirectory() ? 'directory' : 'file' })); },
});
const put = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };

// ---------- Bruker ----------
function brukerExp(dir, o) {
  const SI = o.si, SF = 400.13, SW = 20 * SF, OFFSET = 16;
  const TD = 8192, SWppm = 20;
  put(path.join(dir, 'acqus'), `##TITLE= test\n##$NUC1= <1H>\n##$SFO1= 400.132\n##$BF1= 400.13\n##$SOLVENT= <CDCl3>\n##$PULPROG= <zg30>\n##$NS= 16\n##$TE= 298\n##$TD= ${TD}\n##$SW= ${SWppm}\n##$DTYPA= 0\n##$BYTORDA= 0\n##END=\n`);
  if (o.fidOnly) {
    // raw FID of one line at 3.00 ppm (spectrum centre = (SFO1 − BF1)/BF1 = 5 ppm), T2* decay, phase 40°
    const SWH = SWppm * 400.132, f = (3.0 - (400.132 - 400.13) / 400.13 * 1e6) * 400.13, b = Buffer.alloc(TD * 4);
    for (let k = 0; k < TD / 2; k++) { const t = k / SWH, a = 1e6 * Math.exp(-t * 3), ph = 2 * Math.PI * f * t + 0.7; b.writeInt32LE(Math.round(a * Math.cos(ph)), 8 * k); b.writeInt32LE(Math.round(a * Math.sin(ph)), 8 * k + 4); }
    put(path.join(dir, 'fid'), b); return;
  }
  const pd = path.join(dir, 'pdata', '1');
  put(path.join(pd, 'procs'), `##$SI= ${SI}\n##$SF= ${SF}\n##$SW_p= ${SW}\n##$OFFSET= ${OFFSET}\n##$BYTORDP= ${o.be ? 1 : 0}\n##$DTYPP= ${o.f64 ? 2 : 0}\n##$NC_proc= ${o.nc || 0}\n##$AXNUC= <1H>\n##END=\n`);
  put(path.join(pd, 'title'), o.title || '');
  const peak = (ppm) => { let v = new Float64Array(SI); for (let i = 0; i < SI; i++) { const x = OFFSET - i * SW / SF / SI; v[i] = 1e6 / (1 + ((x - ppm) / 0.01) ** 2); } return v; };
  const y = peak(7.26);
  const buf = Buffer.alloc(SI * (o.f64 ? 8 : 4));
  for (let i = 0; i < SI; i++) {
    const v = y[i] / 2 ** (o.nc || 0);
    if (o.f64) (o.be ? buf.writeDoubleBE(v, i * 8) : buf.writeDoubleLE(v, i * 8));
    else (o.be ? buf.writeInt32BE(Math.round(v), i * 4) : buf.writeInt32LE(Math.round(v), i * 4));
  }
  put(path.join(pd, o.twoD ? '2rr' : '1r'), buf);
}
const apex = (s) => { let im = 0; for (let i = 1; i < s.y.length; i++) if (s.y[i] > s.y[im]) im = i; return s.x[im]; };

// ---------- Agilent DATA.MS ----------
function dataMS(file, scans) {
  const start = 0x200; // data start: 2 * u16@0x10A − 2
  const parts = scans.map((sc) => {
    const n = sc.ions.length, words = 7 + 2 + 2 * n + 4;
    const b = Buffer.alloc(words * 2);
    b.writeUInt16BE(words, 0); b.writeUInt32BE(Math.round(sc.t * 60000), 2); b.writeUInt16BE(n, 12);
    const top = sc.ions.reduce((a, q) => (q[1] > a[1] ? q : a));
    b.writeUInt16BE(top[0] * 20, 14); b.writeUInt16BE(Math.min(top[1], 16383), 16);
    sc.ions.slice().sort((p, q) => q[0] - p[0]).forEach(([mz, ab], j) => { b.writeUInt16BE(mz * 20, 18 + 4 * j); b.writeUInt16BE(Math.min(ab, 16383), 20 + 4 * j); });
    b.writeUInt32BE(sc.ions.reduce((a, q) => a + Math.min(q[1], 16383), 0), words * 2 - 4);
    return b;
  });
  const head = Buffer.alloc(start);
  const pstr = (o, s) => { head[o] = s.length; head.write(s, o + 1, 'latin1'); };
  pstr(4, 'GC / MS DATA FILE'); pstr(0x18, 'vzorek-1'); pstr(0xB2, '20 Oct 15 10:51 am'); pstr(0xE4, 'METODA-TEST');
  head.writeUInt16BE(start / 2 + 1, 0x10A); head.writeUInt32BE(scans.length, 0x116);
  put(file, Buffer.concat([head, ...parts]));
}

(async () => {
  try {
    brukerExp(path.join(tmp, 'nmr', 'vz', '1'), { si: 4096, nc: 2, title: 'chloroform' });
    brukerExp(path.join(tmp, 'nmr', 'vz', '2'), { si: 2048, f64: true, be: true });
    brukerExp(path.join(tmp, 'nmr', 'vz', '3'), { fidOnly: true });
    brukerExp(path.join(tmp, 'nmr', 'vz', '4'), { si: 256, twoD: true });
    const r = await B.readAny(fromFs(path.join(tmp, 'nmr', 'vz')));
    const s1 = r.spectra.find((s) => s.name.startsWith('chloroform')), s2 = r.spectra.find((s) => / 2 /.test(s.name) || /\b2\b/.test(s.name) && s !== s1);
    const s3 = r.spectra.find((s) => s.source && /\/fid$/.test(s.source));
    ok(s3 && Math.abs(apex(s3) - 3.0) < 0.01 && Math.max(...s3.y) > -Math.min(...s3.y) * 5, `Bruker raw FID: Fourier transform, axis and automatic phase (peak at ${s3 && apex(s3).toFixed(3)} ppm, positive)`);
    ok(r.spectra.length === 3, `Bruker: 3 spectra read (${r.spectra.map((s) => s.name).join(' | ')})`);
    ok(s1 && s1.xUnit === 'ppm' && s1.x.length === 4096 && Math.abs(apex(s1) - 7.26) < 0.01, 'Bruker int32 LE + NC_proc: ppm axis, peak at 7.26');
    ok(s1 && s1.meta.Solvent === 'CDCl3' && s1.meta.Scans === 16, 'Bruker: metadata (solvent, scans)');
    ok(s2 && s2.x.length === 2048 && Math.abs(apex(s2) - 7.26) < 0.02, 'Bruker float64 BE');
    ok(r.errors.length === 1 && /2D|2rr/i.test(r.errors[0]), 'Bruker: 2D gives a clear error');

    // phase: dephase a synthetic spectrum (PH0 50°, PH1 −120°), auto phase must bring it back
    {
      const n = 8192, x = new Float64Array(n), y = new Float64Array(n);
      for (let i = 0; i < n; i++) { x[i] = i / (n - 1) * 10; for (const [c, h] of [[1.2, 1], [3.4, 0.6], [7.26, 0.8], [8.9, 0.4]]) y[i] += h * 0.004 ** 2 / ((x[i] - c) ** 2 + 0.004 ** 2); }
      const bad = B.phaseApply(x, y, B.hilbertImag(y), 50, -120, 5);
      const ap = B.autoPhase(x, bad, B.hilbertImag(bad));
      const fix = B.phaseApply(x, bad, B.hilbertImag(bad), ap.p0, ap.p1, ap.pivot);
      let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += fix[i] * y[i]; da += fix[i] ** 2; db += y[i] ** 2; }
      const r = num / Math.sqrt(da * db), rb = (() => { let a = 0, b2 = 0; for (let i = 0; i < n; i++) { a += bad[i] * y[i]; b2 += bad[i] ** 2; } return a / Math.sqrt(b2 * db); })();
      ok(r > 0.99 && rb < 0.8, `NMR phase: Hilbert + auto phase (0th and 1st order) restore a dephased spectrum (r ${rb.toFixed(2)} → ${r.toFixed(3)}; PH0 ${ap.p0}°, PH1 ${ap.p1}°)`);
    }

    const scans = [];
    for (let i = 0; i < 300; i++) {
      const t = 2 + i * 0.01, g = Math.exp(-(((t - 3.5) / 0.03) ** 2));
      scans.push({ t, ions: [[44, 200], [91, 100 + Math.round(9000 * g)], [65, 50 + Math.round(3000 * g)], [92, 20 + Math.round(5000 * g)]] });
    }
    const D = path.join(tmp, 'gc', 'JB999.D');
    dataMS(path.join(D, 'DATA.MS'), scans);
    put(path.join(D, 'RESULTS.CSV'), '[Int Results]\nNumOfPeaks=1\nHeader=, Peak,R.T., First, Max, Last,PK  TY,  Height,  Area, Pct Max, Pct Total\n001=,  1,  3.500,  140,  151,  160,"BB",  17000,  99999, 100.00, 100.000\n');
    const fd = fromFs(D);
    ok(await A.isDataFolder(fd), 'Agilent: .D folder with DATA.MS recognised');
    const g = await A.readFolder(fd);
    ok(g.spectrum.xUnit === 'min' && g.data.n === 300 && Math.abs(apex(g.spectrum) - 3.5) < 0.011, `Agilent: TIC in minutes, apex ${apex(g.spectrum).toFixed(3)} min`);
    ok(g.spectrum.meta.Sample === 'vzorek-1' && g.spectrum.meta.Method === 'METODA-TEST', 'Agilent: header (sample, method)');
    const sp = g.data.spectrum(150);
    ok(Array.from(sp.mz).join(',') === '44,65,91,92' && sp.y[2] === 9100, 'Agilent: mass spectrum of a scan (m/z ascending, abundances)');
    ok(g.peaks.length === 1 && g.peaks[0].rt === 3.5 && g.peaks[0].height === 17000, 'Agilent: RESULTS.CSV integration');
    let bad = null; try { A.parseMS(new ArrayBuffer(1024)); } catch (e) { bad = e.message; }
    ok(/not an MSD/.test(bad || ''), 'Agilent: foreign file rejected');

    // ---------- Agilent LC: DAD .ch ("130", big endian) and .UV ("131", little-endian scans) ----------
    const LC = path.join(tmp, 'lc', 'RUN1.D'), npt = 600, k = 1000 / 2097152;
    const peak = (i) => Math.round(Math.exp(-(((i - 300) / 12) ** 2)) * 2e6);
    { const b = Buffer.alloc(0x1400 + npt * 6 + 64); b[1] = 0x31; b[2] = 0x33; b[3] = 0x30; b.writeUInt16BE(0x1400 / 512 + 1, 0x10A); b.writeInt32BE(0, 0x11A); b.writeInt32BE(600000, 0x11E); b.writeDoubleBE(k, 0x127C);
      const u = 'mAU'; b[0x104C] = u.length; b.write(u, 0x104D, 'utf16le'); const sg = 'DAD1 C, Sig=254,4 Ref=off'; b[0x1075] = sg.length; b.write(sg, 0x1076, 'utf16le');
      let o = 0x1400, prev = 0; const out = []; for (let i = 0; i < npt; i++) out.push(peak(i));
      for (let i = 0; i < npt; i += 255) { const m = Math.min(255, npt - i); b[o] = 0x10; b[o + 1] = m; o += 2; for (let j = 0; j < m; j++) { const v = out[i + j]; if (Math.abs(v - prev) > 32000) { b.writeInt16BE(-32768, o); b.writeInt32BE(v, o + 2); o += 6; } else { b.writeInt16BE(v - prev, o); o += 2; } prev = v; } }
      put(path.join(LC, 'DAD1C.ch'), b.subarray(0, o + 2)); }
    { const nw = 51, ns = 100, b = Buffer.alloc(0x1000 + ns * (22 + nw * 6)); b[1] = 0x31; b[2] = 0x33; b[3] = 0x31; b.writeUInt16BE(0x1000 / 512 + 1, 0x10A); b.writeUInt32BE(ns, 0x116); b.writeDoubleBE(k, 0xC0D);
      let o = 0x1000; for (let i = 0; i < ns; i++) { const st = o; b.writeUInt32LE(Math.round(i * 6000), o + 4); b.writeUInt16LE(200 * 20, o + 8); b.writeUInt16LE(400 * 20, o + 10); b.writeUInt16LE(4 * 20, o + 12); o += 22; let prev = 0;
        for (let j = 0; j < nw; j++) { const v = Math.round(Math.exp(-(((i - 50) / 5) ** 2)) * Math.exp(-(((j - 20) / 6) ** 2)) * 2e6); if (Math.abs(v - prev) > 32000) { b.writeInt16LE(-32768, o); b.writeInt32LE(v, o + 2); o += 6; } else { b.writeInt16LE(v - prev, o); o += 2; } prev = v; }
        b.writeUInt16LE(o - st, st + 2); }
      put(path.join(LC, 'DAD1.UV'), b.subarray(0, o)); }
    const lf = fromFs(LC); ok(await A.isDataFolder(lf), 'Agilent LC: .D folder with .ch / .UV recognised');
    const la = await A.readFolderAll(lf), ch = la.spectra.find((q) => /254/.test(q.name)), uv = la.spectra.find((q) => /max plot/.test(q.name));
    ok(ch && ch.x.length === npt && Math.abs(apex(ch) - 5.0) < 0.02 && Math.abs(Math.max(...ch.y) - 2e6 * k) < 0.01, `Agilent .ch: signal 254 nm, apex ${ch ? apex(ch).toFixed(3) : '?'} min, height in mAU`);
    ok(uv && uv.x.length === 100 && Math.abs(apex(uv) - 5.0) < 0.11, `Agilent .UV: DAD max plot (100 scans, apex ${uv ? apex(uv).toFixed(2) : '?'} min)`);
    const pu = A.parseUV(fs.readFileSync(path.join(LC, 'DAD1.UV')).buffer.slice(0));
    ok(pu.wl.length === 51 && pu.wl[20] === 280 && pu.rows[50][20] === 2e6, 'Agilent .UV: wavelength axis 200–400 nm and spectrum values');

    // ---------- Bruker ParaVision 1D spectrum (MRS) ----------
    const PV = path.join(tmp, 'mri', 'scan'), n31 = 512;
    for (const e of ['1', '2']) {
      const ed = path.join(PV, e);
      put(path.join(ed, 'acqp'), '##TITLE=x\n##END=\n');
      put(path.join(ed, 'method'), `##$Method=<Bruker:${e === '1' ? 'FLASH' : 'SINGLEPULSE'}>\n##$PVM_FrqWorkPpm=( 8 )\n0 0 0 0 0 0 0 0\n##$PVM_SpecOffsetppm=0\n##$PVM_NAverages=30\n##END=\n`);
      put(path.join(ed, 'pdata', '1', 'visu_pars'), e === '1' ? '##$VisuCoreDim=2\n##$VisuCoreDimDesc=( 2 )\nspatial spatial\n##END=\n'
        : `##$VisuCoreDim=1\n##$VisuCoreSize=( 1 )\n${n31}\n##$VisuCoreDimDesc=( 1 )\nspectroscopic\n##$VisuCoreExtent=( 1 )\n100\n##$VisuCoreWordType=_16BIT_SGN_INT\n##$VisuCoreByteOrder=littleEndian\n##$VisuCoreDataSlope=( 1 )\n2\n##$VisuAcqImagedNucleus=( 8 )\n<31P>\n##$VisuAcqImagingFrequency=121.56\n##END=\n`);
      const b = Buffer.alloc(n31 * 2); for (let i = 0; i < n31; i++) b.writeInt16LE(Math.round(10000 * Math.exp(-(((i - 128) / 3) ** 2))), 2 * i);
      put(path.join(ed, 'pdata', '1', '2dseq'), b);
    }
    const pv = fromFs(PV);
    ok(await B.isDataset(pv) && !(await B.isExperiment(fromFs(path.join(PV, '1')))), 'ParaVision: spectroscopic scan recognised, image scan left out');
    const pr = await B.readAny(pv), p31 = pr.spectra[0];
    // point 128 of 512 over 100 ppm centred on 0, axis descending in the file → +25 ppm
    ok(pr.spectra.length === 1 && p31.xUnit === 'ppm' && Math.abs(apex(p31) - 25) < 0.3 && Math.max(...p31.y) === 20000 && p31.meta.Nucleus === '31P', `ParaVision: ³¹P spectrum, peak ${apex(p31).toFixed(2)} ppm, slope applied`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(fails ? fails + ' FAIL' : 'VŠE OK'); if (fails) process.exitCode = 1;
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
