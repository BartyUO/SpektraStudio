// Band detection (studio/bands.js): widths, overlaps, tolerance.
const path = require('path'); const JS = path.join(__dirname, '..', 'js');
for (const f of ['core', 'io', 'proc', 'fit']) require(path.join(JS, f + '.js'));
globalThis.window = globalThis; globalThis.SS.studio = globalThis.SS.studio || { t: (t) => String(t).replace(/#.*$/, ''), tn: (n, a, b) => (n === 1 ? a : b) };
require(path.join(JS, 'studio/bands.js'));
const SS = globalThis.SS, M = SS.math, P = SS.proc, B = SS.bands;
const lor = (x, c, w, h) => h / (1 + ((x - c) / (w / 2)) ** 2);
const fwhm = (x, y) => { let im = 0; for (let i = 0; i < y.length; i++) if (y[i] > y[im]) im = i; const h = y[im] / 2; let l = im, r = im; while (l > 0 && y[l] > h) l--; while (r < y.length - 1 && y[r] > h) r++; return Math.abs(x[r] - x[l]); };
// kalibrace: jeden Lorentz FWHM 16, k=2 → čekáme 8
const x = M.linspace(1500, 1800, 601);
for (const C of [1.0, 1.2, 1.27, 1.4, 1.6, 1.8]) {
  B.FSD_C = C;
  const y = x.map((v) => lor(v, 1650, 16, 1));
  const r = B.fsd(x, y, 1550, 1750, 16, 2);
  console.log('C', C, 'fwhm out', fwhm(r.x, r.y).toFixed(2));
}
B.FSD_C = 1.27;
// dva překryté pásy 1640 a 1655 (w 16) – FSD je má rozlišit
const rng = P.rng(3);
const y2 = x.map((v) => lor(v, 1640, 18, 1) + lor(v, 1656, 18, 0.7) + lor(v, 1680, 16, 0.3) + (rng() - 0.5) * 0.004);
const f = B.fsd(x, y2, 1580, 1720, 16, 2);
console.log('FSD positions', B.positions(f.x, f.y, 0.05, 8));
const d = B.secondDeriv(x, y2, 1580, 1720, 16);
console.log('2nd der positions', B.positions(d.x, d.raw, 0.05, 8));
// matching
const mk = (shift, extra) => { const xx = M.linspace(400, 4000, 1801); const yy = xx.map((v) => lor(v, 1730 + shift, 14, 1) + lor(v, 1600, 10, 0.5) + lor(v, 700, 10, 0.8) + (extra ? lor(v, 2236, 10, 0.4) : 0) + (rng() - 0.5) * 0.002); return { x: xx, y: yy }; };
const L = [mk(0), mk(-12), mk(-13, true)].map((s) => Object.assign(s, { peaks: B.peaks(s.x, s.y, {}) }));
const rows = B.match(L, 12).sort((a, b) => b.score - a.score);
console.log(rows.map((r) => `${r.x.toFixed(0)} ${r.kind} dx=${r.dx.toFixed(1)} [${r.cells.map((c) => (c ? (c.weak ? '(' + c.x.toFixed(0) + ')' : c.x.toFixed(0)) : '—')).join(' ')}]`).join('\n'));

// ---------- assertions ----------
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fails++; };
const near = (arr, v, tol) => arr.some((p) => Math.abs(p - v) <= tol);
const fp = B.positions(f.x, f.y, 0.05, 8), dp = B.positions(d.x, d.raw, 0.05, 8);
ok([1640, 1656, 1680].every((v) => near(fp, v, 2)), 'FSD resolves overlapped bands 1640 / 1656 / 1680');
ok([1640, 1656, 1680].every((v) => near(dp, v, 2)), '2nd derivative finds the same bands');
const kind = (v) => (rows.find((r) => Math.abs(r.x - v) < 15) || {}).kind;
ok(kind(2236) === 'new' && kind(1722) === 'shift' && kind(700) === 'same' && kind(1600) === 'same', 'band matching: new / shifted / unchanged');
console.log(fails ? fails + ' FAIL' : 'VŠE OK'); if (fails) process.exitCode = 1;
