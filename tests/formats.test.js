// Readers in js/formats.js on synthetic data (no real measurements in the repository): SPECORD .dat, Biotage .result.xml,
// the Shimadzu PDA delta coding, and a Wyatt ASTRA file (gzip + SQLite, built with node:sqlite when available).
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), zlib = require('zlib');
const JS = path.join(__dirname, '..', 'js');
const ctx = { console, Math, Float64Array, Float32Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, DataView, ArrayBuffer, TextDecoder, Error, Map, Set, Promise, JSON, Number, String, Array, Object, RegExp, isFinite, parseFloat, parseInt, Date, Blob, Response, DecompressionStream };
ctx.window = ctx; ctx.self = ctx; vm.createContext(ctx);
for (const f of ['core.js', 'io.js', 'formats.js']) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), ctx, { filename: f });
const { io: IO, formats: F } = ctx.SS;

let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fails++; };
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);

(async () => {
  // ---------- SPECORD ----------
  {
    const n = 101, head = `[GENERAL]\r\nTitle=\r\nTIME=16.10.2026 9:36:03\r\nXUNITS=nm\r\nYUNITS=A\r\nNPOINTS=${n}\r\nNCYCL=1\r\n[MESS]\r\nORIGIN=SPECORD 210 PLUS\r\n[DATA]\r\n`;
    const x = Buffer.alloc(4 * n), y = Buffer.alloc(4 * n);
    for (let i = 0; i < n; i++) { x.writeFloatLE(300 + 2 * i, 4 * i); y.writeFloatLE(Math.exp(-(((300 + 2 * i) - 420) ** 2) / 200), 4 * i); }
    const b = Buffer.concat([Buffer.from(head + 'XDATA=\r\n', 'latin1'), x, Buffer.from('YDATA=\r\n', 'latin1'), y, Buffer.from('OrgXData=\r\n', 'latin1')]);
    const r = await IO.loadBuffer('vzorek 1.dat', ab(b));
    const s = r[0]; let im = 0; for (let i = 0; i < n; i++) if (s.y[i] > s.y[im]) im = i;
    ok(r.length === 1 && s.xUnit === 'nm' && s.yUnit === 'A' && s.x.length === n, 'SPECORD: one spectrum, nm / A, all points');
    ok(Math.abs(s.x[im] - 420) < 1e-6 && s.meta.Technique === 'UV-Vis' && s.acqTime === new Date(2026, 9, 16, 9, 36, 3).getTime(), 'SPECORD: maximum at 420 nm, measurement time read');
    // an ordinary text .dat still goes to the delimited reader
    const t = await IO.loadBuffer('xy.dat', ab(Buffer.from('1 2\n2 3\n3 5\n4 4\n')));
    ok(t.length === 1 && t[0].x.length === 4, 'plain .dat text still read as columns');
  }
  // ---------- Biotage ----------
  {
    const pts = (f) => Array.from({ length: 50 }, (_, i) => `${i * 1000},${Math.round(f(i))}`).join(';');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<Execution>\n  <name value="C18"/>\n  <sample value="lah-1"/>\n  <startTime value="1787661987030"/>\n  <uvCoordinates1 value="${pts((i) => 1000 * Math.exp(-((i - 20) ** 2) / 4))}"/>\n  <uvCoordinates2 value="${pts(() => 0)}"/>\n  <uvCoordinatesSum value="${pts((i) => 500 * Math.exp(-((i - 20) ** 2) / 4))}"/>\n  <fractions><item><startVolume value="18000"/><contentVolume value="4000"/><toWaste value="false"/></item></fractions>\n  <uvWaveLength1 value="254"/><uvWaveLength2 value="280"/><sumStartWavelength value="200"/><sumEndWavelength value="400"/>\n</Execution>\n`;
    const r = await IO.loadBuffer('System-@-lah-1.result.xml', ab(Buffer.from(xml)));
    ok(r.length === 2 && r[0].name === 'lah-1 – 254 nm' && r[1].name === 'lah-1 – 200–400 nm', 'Biotage: λ1 and sum traces, empty λ2 skipped');
    let im = 0; for (let i = 0; i < r[0].y.length; i++) if (r[0].y[i] > r[0].y[im]) im = i;
    ok(r[0].xUnit === 'mL' && Math.abs(r[0].x[im] - 20) < 1e-9 && /18\.0–22\.0 mL/.test(r[0].meta.Fractions), 'Biotage: volume in mL, peak at 20 mL, fraction listed');
  }
  // ---------- Biotage diode array (.result.spectrum) ----------
  {
    const rows = Array.from({ length: 60 }, (_, i) => [i * 500].concat(Array.from({ length: 201 }, (_, k) => Math.round(800 * Math.exp(-((i - 30) ** 2) / 20) * Math.exp(-(((200 + 3 * k) - 260) ** 2) / 400)))).join(','));
    const r = await IO.loadBuffer('System-@-lah-2.result.spectrum', ab(Buffer.from(rows.join('\r\n'))));
    const s = r[0], m = ctx.SS.pdaData.get(s.id); let im = 0; for (let i = 0; i < s.y.length; i++) if (s.y[i] > s.y[im]) im = i;
    ok(r.length === 1 && s.xUnit === 'mL' && Math.abs(s.x[im] - 15) < 1e-9 && m && m.rows.length === 60 && m.wl.length === 201 && m.wl[200] === 800, 'Biotage DAD: max plot vs. volume (peak at 15 mL), 60 × 201 matrix 200–800 nm kept');
  }
  // ---------- Shimadzu PDA delta coding ----------
  {
    // one time point, 6 wavelengths: 5, +3, −2, +300, −1000, +70000 → 5, 8, 6, 306, −694, 69306
    const rec = [0x05, 0x03, 0x1E, 0x21, 0x2C, 0x3C, 0x18, 0x41, 0x11, 0x70];
    // 0x05 = +5 | 0x03 = +3 | 0x1E = −2 (4 bits) | 0x21 0x2C = +300 (12 bits) | 0x3C 0x18 = −1000 | 0x41 0x11 0x70 = +70000 (20 bits)
    const sub = Buffer.alloc(2 + rec.length + 2); sub.writeInt16LE(rec.length, 0); Buffer.from(rec).copy(sub, 2); sub.writeInt16LE(rec.length, 2 + rec.length);
    const head = Buffer.alloc(24); head.writeInt16LE(17234, 0); head.writeInt32LE(1, 4); head.writeInt32LE(6, 8); head.writeInt32LE(24 + sub.length, 12);
    const rows = F.lcdMatrix(new Uint8Array(Buffer.concat([head, sub, head, sub])));
    ok(rows.length === 2 && Array.from(rows[0]).join() === '5,8,6,306,-694,69306', 'Shimadzu PDA: delta records decoded (1–3 bytes, both signs), two blocks');
  }
  // ---------- Wyatt ASTRA ----------
  let sqlite = null; try { sqlite = require('node:sqlite'); } catch (e) { /* older Node */ }
  if (!sqlite) console.log('OK   ASTRA test skipped (node:sqlite not available)');
  else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spektra-astra-'));
    try {
      const db = new sqlite.DatabaseSync(path.join(tmp, 'a.db'));
      db.exec('CREATE TABLE WMatrixData (groupID TEXT, m_nDataName INTEGER, m_sInstrumentClassName TEXT, m_bTrueDouble INTEGER, m_vIndex BLOB, m_vColumnIndex BLOB, m_vvValue BLOB)');
      db.exec('CREATE TABLE WVectorData (groupID TEXT, m_nDataName INTEGER, m_sInstrumentClassName TEXT, m_bTrueDouble INTEGER, m_vIndex BLOB, m_vValue BLOB)');
      const arr = (a, f32, zip) => { const raw = Buffer.alloc(a.length * (f32 ? 4 : 8)); a.forEach((v, i) => (f32 ? raw.writeFloatLE(v, 4 * i) : raw.writeDoubleLE(v, 8 * i))); const d = zip ? zlib.deflateSync(raw) : raw; const h = Buffer.alloc(16); h.writeUInt32LE(16 + d.length, 0); h.writeUInt32LE(zip ? d.length : 0, 4); h.writeUInt32LE(raw.length, 8); h.writeUInt32LE(raw.length, 12); return Buffer.concat([h, d]); };
      const n = 600, t = Array.from({ length: n }, (_, i) => i * 0.025), g = (i, c, w) => Math.exp(-(((t[i] - c) / w) ** 2));
      const ls = []; for (let i = 0; i < n; i++) for (let j = 0; j < 8; j++) ls.push(0.01 + 0.05 * g(i, 8, 0.4) * (1 - j * 0.05));
      const aux = []; for (let i = 0; i < n; i++) aux.push(0.2 + 0.5 * g(i, 8.3, 0.5), 0.0050);
      const ins = db.prepare('INSERT INTO WMatrixData VALUES (?,?,?,?,?,?,?)');
      ins.run('g', 12022, 'WHeleos8Profile', 1, arr(t, false, true), arr([1, 2, 3, 4, 5, 6, 7, 8]), arr(ls, false, true));
      ins.run('g', 12021, 'WHeleos8Profile', 0, arr(t, false, true), arr([1, 2]), arr(aux, true, true));
      db.prepare('INSERT INTO WVectorData VALUES (?,?,?,?,?,?)').run('g', 12025, 'WNGOInstrumentProfile', 1, arr(t, false, true), arr(t.map((_, i) => 1e-5 * g(i, 8.4, 0.5)), false, true));
      for (let i = 0; i < 300; i++) db.prepare('INSERT INTO WVectorData VALUES (?,?,?,?,?,?)').run('g', 1, 'WOther', 1, Buffer.alloc(16), Buffer.alloc(600)); // more pages + overflow
      db.close();
      const gz = zlib.gzipSync(fs.readFileSync(path.join(tmp, 'a.db')));
      const r = await IO.loadBuffer('LV-1.afe8', ab(gz));
      const names = r.map((s) => s.name.replace(/^.* – /, ''));
      ok(names.join() === 'LS det. 5,AUX 1,RI', 'ASTRA: LS (detector 5 of 8), auxiliary channel with signal, RI; flat channel skipped – ' + names.join(', '));
      const pk = (s) => { let im = 0; for (let i = 0; i < s.y.length; i++) if (s.y[i] > s.y[im]) im = i; return s.x[im]; };
      ok(Math.abs(pk(r[0]) - 8) < 0.03 && Math.abs(pk(r[1]) - 8.3) < 0.03 && Math.abs(pk(r[2]) - 8.4) < 0.03, 'ASTRA: row-major matrices, float32 values, peaks at the right times');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  console.log(fails ? `${fails} failed` : 'formats: all OK');
  process.exitCode = fails ? 1 : 0;
})().catch((e) => { console.log('FAIL ' + e.stack); process.exitCode = 1; });
