// NMR evaluation (js/nmr.js): integrals, first-order multiplets, auto regions, referencing, characterization text.
const path = require('path');
require(path.join(__dirname, '..', 'js', 'core.js'));
require(path.join(__dirname, '..', 'js', 'nmr.js'));
const N = globalThis.SS.nmr;
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fails++; };

const MHZ = 400.13, n = 65536, x = new Float64Array(n), y = new Float64Array(n);
for (let i = 0; i < n; i++) x[i] = -1 + i * 12 / (n - 1); // ascending ppm, ~0.07 Hz/point
const lor = (c, w, h) => { for (let i = 0; i < n; i++) y[i] += h / (1 + ((x[i] - c) / (w / 2)) ** 2); };
/** add a first-order multiplet: couplings [{J, n}], nH protons, line width 0.8 Hz */
function mult(center, cs, nH) {
  const t = N.tree(cs); const tot = t.reduce((a, l) => a + l.i, 0);
  for (const l of t) lor(center + l.f / MHZ, 0.8 / MHZ, nH * l.i / tot * 1000);
}
mult(7.80, [{ J: 8.2, n: 2 }], 2);                 // d 8.2, 2H
mult(7.26, [], 1);                                  // CHCl3 residual (solvent)
mult(6.90, [{ J: 8.4, n: 2 }, { J: 2.4, n: 2 }], 1); // dd 8.4, 2.4
mult(4.12, [{ J: 7.1, n: 4 }], 2);                 // q 7.1, 2H
mult(3.65, [], 3);                                  // s, 3H
mult(2.55, [{ J: 7.5, n: 3 }, { J: 1.2, n: 2 }], 2); // td 7.5, 1.2
mult(1.25, [{ J: 7.1, n: 3 }], 3);                 // t 7.1, 3H
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
for (let i = 0; i < n; i++) y[i] += rnd() * 0.3;

const regs = N.autoRegions(x, y, MHZ);
ok(regs.length === 7, `auto regions: ${regs.length} (${regs.map((r) => ((r.a + r.b) / 2).toFixed(2)).join(', ')})`);
const sig = regs.map((r) => N.signal(x, y, r.a, r.b, MHZ));
const at = (c) => sig.find((s) => Math.abs(s.center - c) < 0.05);
const chk = (c, m, J) => { const s = at(c); ok(s && s.mult === m && J.every((j, k) => Math.abs(s.J[k] - j) < 0.25), `${c}: ${s ? s.mult + ' ' + s.J.join(', ') : 'missing'} (expected ${m} ${J.join(', ')})`); };
chk(7.80, 'd', [8.2]); chk(6.90, 'dd', [8.4, 2.4]); chk(4.12, 'q', [7.1]); chk(3.65, 's', []); chk(2.55, 'td', [7.5, 1.2]); chk(1.25, 't', [7.1]);
const ref = at(3.65).area / 3;
const H = (c) => Math.round(at(c).area / ref);
ok(H(7.80) === 2 && H(6.90) === 1 && H(4.12) === 2 && H(2.55) === 2 && H(1.25) === 3, `integrals → 2H, 1H, 2H, 2H, 3H (got ${[7.8, 6.9, 4.12, 2.55, 1.25].map(H).join(', ')})`);
ok(N.isSolventPeak(7.262, '1H', 'CDCl3') && !N.isSolventPeak(7.80, '1H', 'CDCl3'), 'solvent residual recognised');
ok(N.solvent('CDCl3') === 'CDCl3' && N.solvent('DMSO') === 'DMSO-d6' && N.solvent('MeOD') === 'CD3OD' && N.solvent('Acetone') === 'acetone-d6', 'Bruker solvent names');

// referencing: shift spectrum by +0.03 ppm → reference shift ≈ −0.03
const xs = x.map((v) => v + 0.03);
const d = N.referenceShift(xs, y, 'CDCl3', '1H');
ok(Math.abs(d + 0.03) < 0.002, `reference shift ${d}`);

const list = sig.filter((s) => !N.isSolventPeak(s.center, '1H', 'CDCl3')).map((s) => Object.assign(s, { nH: Math.round(s.area / ref) }));
const t = N.textNMR({ nucleus: '1H', mhz: MHZ, solvent: 'CDCl3', signals: list });
ok(t.text === '¹H NMR (400 MHz, CDCl₃) δ 7.80 (d, J = 8.2 Hz, 2H), 6.90 (dd, J = 8.4, 2.4 Hz, 1H), 4.12 (q, J = 7.1 Hz, 2H), 3.65 (s, 3H), 2.55 (td, J = 7.5, 1.2 Hz, 2H), 1.25 (t, J = 7.1 Hz, 3H).', t.text);
ok(/<i>J<\/i>/.test(t.html) && /<i>δ<\/i>/.test(t.html), 'HTML text with italic J and δ');
const c = N.textNMR({ nucleus: '13C', mhz: 100.6, solvent: 'CDCl3', peaks: [170.12, 128.31, 128.34, 60.4, 14.2] });
ok(c.text === '¹³C NMR (101 MHz, CDCl₃) δ 170.1, 128.34, 128.31, 60.4, 14.2.', c.text);
ok(N.textIR([{ x: 1720.4, rel: 1 }, { x: 2950, rel: 0.35 }, { x: 3300, rel: 0.2, broad: true }]).text === 'IR (ATR) ν̃ = 3300 (w, br), 2950 (m), 1720 (s) cm⁻¹.', 'IR text');
ok(N.textMS([{ mz: 91, rel: 100 }, { mz: 92, rel: 55.2 }, { mz: 65, rel: 12 }]).text === 'MS (EI, 70 eV) m/z (%): 92 (55), 91 (100), 65 (12).', 'MS text');
console.log(fails ? fails + ' FAIL' : 'VŠE OK'); if (fails) process.exitCode = 1;
