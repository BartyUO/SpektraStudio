/* Spektra – NMR evaluation (pure functions, no UI): integrals, first-order multiplet analysis, solvent referencing,
   automatic signal regions, 13C peak list and characterization text in the usual journal format
   ("¹H NMR (400 MHz, CDCl₃) δ 7.26 (d, J = 8.0 Hz, 2H)…"). x arrays may be ascending or descending (ppm). */
(function (g) {
  'use strict';
  const SS = g.SS = g.SS || {};

  // ---------- solvents: residual 1H / 13C signals (Fulmer et al., Organometallics 2010) ----------
  const SOLV = {
    CDCl3: { name: 'CDCl₃', h: 7.26, c: [77.16], water: 1.56 },
    'DMSO-d6': { name: 'DMSO-d₆', h: 2.50, c: [39.52], water: 3.33 },
    CD3OD: { name: 'CD₃OD', h: 3.31, c: [49.00], water: 4.87 },
    D2O: { name: 'D₂O', h: 4.79, c: [], water: null },
    'acetone-d6': { name: 'acetone-d₆', h: 2.05, c: [29.84, 206.26], water: 2.84 },
    C6D6: { name: 'C₆D₆', h: 7.16, c: [128.06], water: 0.40 },
    CD3CN: { name: 'CD₃CN', h: 1.94, c: [1.32, 118.26], water: 2.13 },
    CD2Cl2: { name: 'CD₂Cl₂', h: 5.32, c: [53.84], water: 1.52 },
    'THF-d8': { name: 'THF-d₈', h: 3.58, c: [67.21, 25.31], water: 2.46 },
    'toluene-d8': { name: 'toluene-d₈', h: 2.08, c: [20.43], water: 0.43 },
  };
  /** Bruker / free-text solvent name → key of SOLV (or null). */
  function solvent(name) {
    const n = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!n) return null;
    if (/cdcl3|chloroform/.test(n)) return 'CDCl3';
    if (/dmso/.test(n)) return 'DMSO-d6';
    if (/meod|cd3od|methanol/.test(n)) return 'CD3OD';
    if (/^d2o|h2od2o|water/.test(n)) return 'D2O';
    if (/acetone|acetoned6/.test(n)) return 'acetone-d6';
    if (/c6d6|benzene/.test(n)) return 'C6D6';
    if (/cd3cn|acetonitril|acn/.test(n)) return 'CD3CN';
    if (/cd2cl2|dichloromethane|dcm/.test(n)) return 'CD2Cl2';
    if (/thf/.test(n)) return 'THF-d8';
    if (/tol/.test(n)) return 'toluene-d8';
    return null;
  }

  // ---------- helpers ----------
  const lo = (a, b) => Math.min(a, b), hi = (a, b) => Math.max(a, b);
  /** Indices of x inside [a, b] (any order of x). */
  function idxIn(x, a, b) { const out = []; const A = lo(a, b), B = hi(a, b); for (let i = 0; i < x.length; i++) if (x[i] >= A && x[i] <= B) out.push(i); return out; }

  /** Area of the signal between a and b above the straight line joining the edges (|Δx| based, always ≥ 0 for peaks up). */
  function integrate(x, y, a, b) {
    const ix = idxIn(x, a, b); if (ix.length < 2) return 0;
    ix.sort((p, q) => x[p] - x[q]);
    const i0 = ix[0], i1 = ix[ix.length - 1];
    const base = (xx) => y[i0] + (y[i1] - y[i0]) * (xx - x[i0]) / ((x[i1] - x[i0]) || 1);
    let s = 0;
    for (let k = 1; k < ix.length; k++) { const p = ix[k - 1], q = ix[k]; s += ((y[p] - base(x[p])) + (y[q] - base(x[q]))) / 2 * (x[q] - x[p]); }
    return s;
  }
  /** Running integral (for drawing the integral curve), x sorted ascending inside [a, b]. */
  function integralCurve(x, y, a, b) {
    const ix = idxIn(x, a, b).sort((p, q) => x[p] - x[q]); const xs = [], ys = []; let s = 0;
    for (let k = 0; k < ix.length; k++) { if (k) { const p = ix[k - 1], q = ix[k]; s += (y[p] + y[q]) / 2 * (x[q] - x[p]); } xs.push(x[ix[k]]); ys.push(s); }
    return { x: xs, y: ys };
  }

  /** Noise estimate: robust SD of the first difference over the whole spectrum. */
  function noise(y) {
    const d = []; for (let i = 1; i < y.length; i++) d.push(Math.abs(y[i] - y[i - 1]));
    d.sort((p, q) => p - q); return (d[Math.floor(d.length / 2)] || 0) / 0.954; // MAD → σ of diff, /√2·… ≈ σ
  }

  /** Line positions (ppm) inside [a, b]: local maxima above `rel` of the range maximum, sub-point parabolic interpolation. */
  function lines(x, y, a, b, opt = {}) {
    const ix = idxIn(x, a, b).sort((p, q) => x[p] - x[q]); if (ix.length < 3) return [];
    let ymax = -Infinity; for (const i of ix) ymax = hi(ymax, y[i]);
    const nz = opt.noise != null ? opt.noise : 0;
    const thr = hi((opt.rel != null ? opt.rel : 0.06) * ymax, 4 * nz);
    const out = [];
    for (let k = 1; k < ix.length - 1; k++) {
      const i = ix[k], p = ix[k - 1], q = ix[k + 1];
      if (!(y[i] > thr && y[i] >= y[p] && y[i] > y[q])) continue;
      const den = y[p] - 2 * y[i] + y[q]; const d = den ? 0.5 * (y[p] - y[q]) / den : 0;
      const step = (x[q] - x[p]) / 2;
      out.push({ x: x[i] + d * step, h: y[i] - 0.25 * (y[p] - y[q]) * d });
    }
    // merge lines closer than minSep (ppm)
    const sep = opt.minSep || 0;
    const m = [];
    for (const l of out) { const last = m[m.length - 1]; if (last && l.x - last.x < sep) { if (l.h > last.h) m[m.length - 1] = l; } else m.push(l); }
    return m;
  }

  // ---------- first-order multiplets ----------
  const NAME = { 1: 's', 2: 'd', 3: 't', 4: 'q', 5: 'p', 6: 'sext', 7: 'sept' };
  const binom = (n) => { let r = [1]; for (let k = 1; k < n; k++) { const t = [1]; for (let j = 1; j < r.length; j++) t.push(r[j - 1] + r[j]); t.push(1); r = t; } return r; };
  /** Lines (Hz, relative) of a coupling tree: couplings = [{J, n}] where n = number of lines of that splitting (2 = d, 3 = t…). */
  function tree(couplings) {
    let L = [{ f: 0, i: 1 }];
    for (const c of couplings) {
      const w = binom(c.n), off = (c.n - 1) / 2;
      const nl = []; for (const l of L) w.forEach((wi, k) => nl.push({ f: l.f + (k - off) * c.J, i: l.i * wi }));
      L = nl;
    }
    L.sort((p, q) => p.f - q.f);
    const m = []; for (const l of L) { const last = m[m.length - 1]; if (last && Math.abs(l.f - last.f) < 0.05) last.i += l.i; else m.push({ f: l.f, i: l.i }); }
    return m;
  }

  /**
   * Multiplet from observed lines (ppm) and spectrometer frequency (MHz).
   * Tries s, d, t, q, p, sext, sept and two/three-coupling trees (dd, dt, td, tt, dq, qd, ddd, ddt, dtd, tdd) with J from line spacings;
   * the simplest pattern that reproduces the line count, positions (tol Hz) and rough intensities wins; otherwise 'm'.
   * Returns { mult, J: [Hz, …] (descending), center (ppm), range: [lo, hi] }.
   */
  function multiplet(ls, mhz, opt = {}) {
    const tol = opt.tol || 0.6; // Hz
    if (!ls.length) return { mult: 'm', J: [], center: NaN, range: [NaN, NaN] };
    const L = ls.slice().sort((p, q) => p.x - q.x);
    const f = L.map((l) => (l.x - L[0].x) * mhz);
    const hmax = Math.max(...L.map((l) => l.h));
    const range = [L[0].x, L[L.length - 1].x];
    const center = (range[0] + range[1]) / 2;
    if (L.length === 1) return { mult: 's', J: [], center: L[0].x, range };
    const n = L.length;
    const span = f[n - 1];
    // candidate J values: spacings between lines
    const cand = new Set();
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const d = f[j] - f[i]; if (d > 0.5 && d < 25) cand.add(Math.round(d * 10) / 10); }
    const Js = [...cand].sort((p, q) => p - q);
    const fits = (pat) => {
      if (pat.length !== n) return Infinity;
      const off = (pat[0].f + pat[pat.length - 1].f) / 2, c0 = span / 2;
      let e = 0; for (let k = 0; k < n; k++) { const d = Math.abs((pat[k].f - off) - (f[k] - c0)); if (d > tol) return Infinity; e += d * d; }
      // intensities: ratio pattern vs observed must agree within a factor ~2.2 (real spectra lean / roof effect)
      const pm = Math.max(...pat.map((p) => p.i));
      for (let k = 0; k < n; k++) { const r = (L[k].h / hmax) / (pat[k].i / pm); if (r < 0.45 || r > 2.2) return Infinity; }
      return Math.sqrt(e / n);
    };
    let best = null;
    const tryPat = (cs, name) => { const e = fits(tree(cs)); if (e < Infinity && (!best || cs.length < best.cs.length || (cs.length === best.cs.length && e < best.e - 0.05))) best = { cs, name, e }; };
    // single coupling: n lines of equal spacing
    if (NAME[n]) tryPat([{ J: span / (n - 1), n }], NAME[n]);
    if (!best) {
      const kinds = [2, 3, 4];
      for (const J1 of Js) for (const J2 of Js) {
        if (J2 > J1) continue;
        for (const n1 of kinds) for (const n2 of kinds) { if (n1 === 4 && n2 === 4) continue; tryPat([{ J: J1, n: n1 }, { J: J2, n: n2 }]); }
      }
    }
    if (!best && n <= 12) {
      for (const J1 of Js) for (const J2 of Js) for (const J3 of Js) {
        if (J2 > J1 || J3 > J2) continue;
        for (const n1 of [2, 3]) for (const n2 of [2, 3]) for (const n3 of [2, 3]) { if (n1 + n2 + n3 > 7) continue; tryPat([{ J: J1, n: n1 }, { J: J2, n: n2 }, { J: J3, n: n3 }]); }
      }
    }
    if (!best) return { mult: 'm', J: [], center, range };
    const cs = best.cs.slice().sort((p, q) => q.J - p.J);
    const mult = best.name || cs.map((c) => NAME[c.n]).join('');
    // refine J from the line positions: J of the largest coupling = mean spacing of matching sub-patterns (keep rounded candidate)
    return { mult, J: cs.map((c) => Math.round(c.J * 10) / 10), center, range };
  }

  /** Half-height width (Hz) of the strongest line inside [a, b] (for "br s"). */
  function widthHz(x, y, a, b, mhz) {
    const ix = idxIn(x, a, b).sort((p, q) => x[p] - x[q]); if (ix.length < 3) return 0;
    let k = 0; for (let j = 1; j < ix.length; j++) if (y[ix[j]] > y[ix[k]]) k = j;
    const h = y[ix[k]] / 2; let l = k, r = k;
    while (l > 0 && y[ix[l]] > h) l--; while (r < ix.length - 1 && y[ix[r]] > h) r++;
    return Math.abs(x[ix[r]] - x[ix[l]]) * mhz;
  }

  /** Full evaluation of one signal region. */
  function signal(x, y, a, b, mhz, opt = {}) {
    const nz = opt.noise != null ? opt.noise : noise(y);
    const ls = lines(x, y, a, b, { noise: nz, rel: opt.rel, minSep: 0.25 / mhz });
    const m = multiplet(ls, mhz, opt);
    if (m.mult === 's' && widthHz(x, y, a, b, mhz) > (opt.broad || 6)) m.mult = 'br s';
    return Object.assign(m, { area: integrate(x, y, a, b), lines: ls.map((l) => l.x) });
  }

  /** Automatic signal regions for 1H: runs above the noise threshold, widened to the foot, close runs merged. */
  function autoRegions(x, y, mhz, opt = {}) {
    const n = x.length; if (n < 10) return [];
    const asc = x[n - 1] > x[0];
    const nz = noise(y); let ymax = -Infinity; for (let i = 0; i < n; i++) ymax = hi(ymax, y[i]);
    if (!(ymax > 15 * nz)) return []; // nothing above the noise (empty spectrum, only the baseline)
    const thr = hi(opt.k != null ? opt.k * nz : 12 * nz, (opt.rel != null ? opt.rel : 0.004) * ymax);
    const foot = hi(3 * nz, 0.25 * thr);
    const runs = [];
    let i = 0;
    while (i < n) {
      if (y[i] <= thr) { i++; continue; }
      let l = i, r = i; while (r < n - 1 && y[r + 1] > thr) r++;
      while (l > 0 && y[l - 1] > foot && y[l - 1] <= y[l] * 1.02) l--;
      while (r < n - 1 && y[r + 1] > foot && y[r + 1] <= y[r] * 1.02) r++;
      runs.push([l, r]); i = r + 1;
    }
    const gap = (opt.gapHz || 6) / mhz;
    const merged = [];
    for (const [l, r] of runs) {
      const a = x[l], b = x[r]; const A = lo(a, b), B = hi(a, b);
      const last = merged[merged.length - 1];
      if (last && (asc ? A - last.b : last.a - B) < gap) { last.a = lo(last.a, A); last.b = hi(last.b, B); } else merged.push({ a: A, b: B });
    }
    // small margin and discard tiny areas (< 0.5 % of the largest)
    const pad = 1.5 / mhz;
    const out = merged.map((r) => ({ a: r.a - pad, b: r.b + pad })).map((r) => Object.assign(r, { area: integrate(x, y, r.a, r.b) }));
    const amax = Math.max(0, ...out.map((r) => r.area));
    return out.filter((r) => r.area > (opt.minArea != null ? opt.minArea : 0.005) * amax).sort((p, q) => q.a - p.a);
  }

  /** 13C (or any non-integrated) peak list: maxima above k·noise, merged within `minSep` ppm, sorted descending. */
  function peakList(x, y, opt = {}) {
    const nz = noise(y); let ymax = -Infinity; for (let i = 0; i < y.length; i++) ymax = hi(ymax, y[i]);
    if (!(ymax > 15 * nz)) return [];
    const ls = lines(x, y, -Infinity, Infinity, { noise: nz, rel: opt.rel != null ? opt.rel : 0.02, minSep: opt.minSep != null ? opt.minSep : 0.05 });
    return ls.filter((l) => l.h > (opt.k || 6) * nz).map((l) => ({ x: l.x, h: l.h / ymax })).sort((p, q) => q.x - p.x);
  }

  /** Is ppm value at a solvent / water / TMS position? */
  function isSolventPeak(ppm, nuc, sk, tol) {
    const s = SOLV[sk]; if (!s) return false;
    if (nuc === '13C') return s.c.some((c) => Math.abs(ppm - c) < (tol || 0.6));
    return Math.abs(ppm - s.h) < (tol || (sk === 'D2O' ? 0.15 : 0.02)) || (s.water != null && Math.abs(ppm - s.water) < (tol || 0.04)) || Math.abs(ppm) < (tol || 0.02);
  }

  /** Observed position of the solvent signal near its nominal value (for referencing): returns shift to add (ppm) or null.
      Takes the line *closest* to the nominal value (not the strongest – aromatic signals often overlap CHCl₃),
      within ±0.08 ppm (1H) / ±0.5 ppm (13C); for multiplet solvents (CDCl₃ in 13C) the middle line. */
  function referenceShift(x, y, sk, nuc) {
    const s = SOLV[sk]; if (!s) return null;
    const target = nuc === '13C' ? s.c[0] : s.h; if (target == null) return null;
    const w = nuc === '13C' ? 0.5 : sk === 'D2O' ? 0.15 : 0.08; // HDO moves with temperature (≈ 4.6–4.8 ppm)
    const ls = lines(x, y, target - w, target + w, { rel: 0.05 });
    if (!ls.length) return null;
    const obs = ls.reduce((p, q) => (Math.abs(q.x - target) < Math.abs(p.x - target) ? q : p)).x;
    return Math.round((target - obs) * 10000) / 10000;
  }

  // ---------- characterization text ----------
  const NUC = { '1H': '¹H', '13C': '¹³C', '19F': '¹⁹F', '31P': '³¹P', '11B': '¹¹B', '29Si': '²⁹Si', '15N': '¹⁵N' };
  const nucPretty = (n) => NUC[n] || n;
  const f2 = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : '?');
  /** One-line text. sig: [{center, range, mult, J, nH}] already sorted / filtered. Returns {text, html}. */
  function textNMR(o) {
    const nuc = o.nucleus || '1H', mhz = Math.round(o.mhz || 0), sv = SOLV[o.solvent];
    const head = `${nucPretty(nuc)} NMR (${mhz ? mhz + ' MHz' : '? MHz'}${sv ? ', ' + sv.name : o.solventText ? ', ' + o.solventText : ''}) δ `;
    const dec = nuc === '1H' ? 2 : 1;
    let parts, partsH;
    if (o.signals) {
      const items = o.signals.slice().sort((p, q) => q.center - p.center).map((s) => {
        const pos = s.mult === 'm' ? `${f2(Math.max(...s.range), dec)}–${f2(Math.min(...s.range), dec)}` : f2(s.center, dec);
        const j = s.J && s.J.length ? `, J = ${s.J.map((v) => v.toFixed(1)).join(', ')} Hz` : '';
        const h = s.nH ? `, ${s.nH}H` : '';
        return { t: `${pos} (${s.mult}${j}${h})`, h: `${pos} (${s.mult}${j.replace('J =', '<i>J</i> =')}${h})` };
      });
      parts = items.map((i) => i.t); partsH = items.map((i) => i.h);
    } else {
      // peak list (13C …): one decimal, two when needed to keep neighbours distinct
      const v = o.peaks.slice().sort((p, q) => q - p);
      parts = v.map((p, k) => { const a = p.toFixed(1); const clash = (k > 0 && v[k - 1].toFixed(1) === a) || (k < v.length - 1 && v[k + 1].toFixed(1) === a); return clash ? p.toFixed(2) : a; });
      partsH = parts;
    }
    return { text: head + parts.join(', ') + '.', html: head.replace('δ', '<i>δ</i>') + partsH.join(', ') + '.' };
  }
  /** IR: [{x, rel (0..1 depth)}] → "IR (ATR) ν̃ = 3300 (br), 1720 (s) … cm⁻¹." */
  function textIR(bands, opt = {}) {
    const v = bands.slice().sort((p, q) => q.x - p.x).map((b) => `${Math.round(b.x)}${opt.intensity === false ? '' : ` (${b.rel >= 0.6 ? 's' : b.rel >= 0.3 ? 'm' : 'w'}${b.broad ? ', br' : ''})`}`);
    const head = `IR (${opt.mode || 'ATR'}) ν̃ = `;
    return { text: head + v.join(', ') + ' cm⁻¹.', html: `IR (${opt.mode || 'ATR'}) <i>ν̃</i> = ` + v.join(', ') + ' cm<sup>−1</sup>.' };
  }
  /** MS: [{mz, rel (0..100)}] → "MS (EI) m/z (%): 154 (45) [M⁺], 91 (100) …" */
  function textMS(ions, opt = {}) {
    const v = ions.slice().sort((p, q) => q.mz - p.mz).map((i) => `${Math.round(i.mz)} (${Math.round(i.rel)})`);
    const head = `MS (${opt.mode || 'EI, 70 eV'}) m/z (%): `;
    return { text: head + v.join(', ') + '.', html: `MS (${opt.mode || 'EI, 70 eV'}) <i>m</i>/<i>z</i> (%): ` + v.join(', ') + '.' };
  }

  SS.nmr = { SOLV, solvent, integrate, integralCurve, noise, lines, tree, multiplet, widthHz, signal, autoRegions, peakList, isSolventPeak, referenceShift, textNMR, textIR, textMS, nucPretty };
})(typeof window !== 'undefined' ? window : globalThis);
