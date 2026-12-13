/* Spektra – zpracování spekter.
 * Všechny funkce pracují s poli x (vzestupně) a y a vrací nová pole – vstupy nemění. */
(function (G) {
  'use strict';
  const SS = G.SS = G.SS || {};
  const M = SS.math;
  const P = SS.proc = {};

  // ======================= BASELINE =======================

  /** Průměr y kolem nejbližšího bodu (přichycení kotevního bodu ke křivce). */
  P.snapY = (x, y, xv, half = 2) => {
    const i = M.nearestIndex(x, xv);
    if (i < 0) return NaN;
    let s = 0, n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(x.length - 1, i + half); k++) { s += y[k]; n++; }
    return s / n;
  };

  /** Baseline z ručních kotevních bodů [{x,y}]; interp: 'linear' | 'spline' | 'pchip'. */
  P.baselineAnchors = (x, anchors, interp = 'pchip') => {
    const pts = anchors.filter((a) => Number.isFinite(a.x) && Number.isFinite(a.y)).slice().sort((a, b) => a.x - b.x);
    if (pts.length === 0) return null;
    if (pts.length === 1) return new Float64Array(x.length).fill(pts[0].y);
    const ax = pts.map((p) => p.x), ay = pts.map((p) => p.y);
    const method = pts.length < 3 ? 'linear' : interp;
    return M.interpolator(ax, ay, method)(x);
  };

  /** Asymmetric Least Squares (Eilers & Boelens 2005). */
  P.baselineALS = (y, lambda = 1e5, p = 0.01, niter = 10) => {
    const n = y.length;
    if (n < 5) return y.slice();
    const w = new Float64Array(n).fill(1);
    const d0 = new Float64Array(n), d1 = new Float64Array(n), d2 = new Float64Array(n);
    let z = y.slice();
    for (let it = 0; it < niter; it++) {
      buildDTD(n, lambda, d0, d1, d2, w);
      const r = new Float64Array(n);
      for (let i = 0; i < n; i++) r[i] = w[i] * y[i];
      z = M.solvePenta(d0, d1, d2, r);
      let changed = false;
      for (let i = 0; i < n; i++) { const nw = y[i] > z[i] ? p : 1 - p; if (nw !== w[i]) changed = true; w[i] = nw; }
      if (!changed) break;
    }
    return z;
  };
  /** arPLS (Baek et al. 2015) – asymetrické přeuspořádané penalizované nejmenší čtverce. */
  P.baselineArPLS = (y, lambda = 1e5, ratio = 1e-6, niter = 100) => {
    const n = y.length;
    if (n < 5) return y.slice();
    let w = new Float64Array(n).fill(1);
    const d0 = new Float64Array(n), d1 = new Float64Array(n), d2 = new Float64Array(n);
    let z = y.slice();
    for (let it = 0; it < niter; it++) {
      buildDTD(n, lambda, d0, d1, d2, w);
      const r = new Float64Array(n);
      for (let i = 0; i < n; i++) r[i] = w[i] * y[i];
      z = M.solvePenta(d0, d1, d2, r);
      let sm = 0, cnt = 0;
      for (let i = 0; i < n; i++) { const d = y[i] - z[i]; if (d < 0) { sm += d; cnt++; } }
      if (cnt < 2) break;
      const m = sm / cnt;
      let sv = 0;
      for (let i = 0; i < n; i++) { const d = y[i] - z[i]; if (d < 0) sv += (d - m) ** 2; }
      const s = Math.sqrt(sv / (cnt - 1)) || 1e-12;
      const wt = new Float64Array(n);
      let num = 0, den = 0;
      for (let i = 0; i < n; i++) {
        const d = y[i] - z[i];
        const e = 2 * (d - (2 * s - m)) / s;
        wt[i] = e > 50 ? 0 : 1 / (1 + Math.exp(e));
        num += (w[i] - wt[i]) ** 2; den += w[i] ** 2;
      }
      w = wt;
      if (Math.sqrt(num / den) < ratio) break;
    }
    return z;
  };
  function buildDTD(n, lambda, d0, d1, d2, w) {
    // D'D pro 2. diference: diag [1,5,6..6,5,1], off1 [-2,-4..-4,-2], off2 [1..1]
    for (let i = 0; i < n; i++) {
      let a = 6; if (i === 0 || i === n - 1) a = 1; else if (i === 1 || i === n - 2) a = 5;
      d0[i] = lambda * a + w[i];
      if (i < n - 1) d1[i] = lambda * ((i === 0 || i === n - 2) ? -2 : -4);
      if (i < n - 2) d2[i] = lambda;
    }
  }

  /** Rubberband – dolní konvexní obal; vrací {baseline, hull: indexy vrcholů}. */
  P.baselineRubberband = (x, y) => {
    const n = x.length, hull = [];
    for (let i = 0; i < n; i++) {
      while (hull.length >= 2) {
        const a = hull[hull.length - 2], b = hull[hull.length - 1];
        const cross = (x[b] - x[a]) * (y[i] - y[a]) - (y[b] - y[a]) * (x[i] - x[a]);
        if (cross <= 0) hull.pop(); else break;
      }
      hull.push(i);
    }
    const hx = hull.map((i) => x[i]), hy = hull.map((i) => y[i]);
    return { baseline: M.interpLinear(hx, hy, x), hull };
  };

  /** Iterativní (modifikovaný) polynom – Lieber & Mahadevan-Jansen. */
  P.baselineModPoly = (x, y, deg = 3, niter = 100) => {
    let yy = y.slice(), base = null;
    for (let it = 0; it < niter; it++) {
      base = M.polyfit(x, yy, deg)(x);
      let change = 0, norm = 0;
      for (let i = 0; i < yy.length; i++) {
        const v = Math.min(yy[i], base[i]);
        change += (yy[i] - v) ** 2; norm += yy[i] ** 2; yy[i] = v;
      }
      if (Math.sqrt(change / (norm || 1)) < 1e-6) break;
    }
    return base;
  };

  /** Rolling ball (morfologické otevření + vyhlazení), radius v bodech. */
  P.baselineRollingBall = (y, radius = 50) => {
    const n = y.length, r = Math.max(1, Math.round(radius));
    const ero = minFilter(y, r), open = maxFilter(ero, r);
    return P.smoothMA(open, Math.max(3, Math.round(r / 2) * 2 + 1));
  };
  /** Adaptivní baseline: klouzavé minimum (0% percentil) a pak klouzavý průměr, obojí se stejným oknem (body).
      Jednoprůchodová, bez iterací – hodí se na široké pozadí (fluorescence u Ramanu, zakřivená IR baseline). */
  P.baselineAdaptive = (y, window = 15) => {
    const w = Math.max(3, Math.round(window)), r = Math.floor(w / 2);
    return P.smoothMA(minFilter(y, r), 2 * r + 1);
  };
  /** Okno adaptivní baseline v bodech z hrubosti a jednotky ('pts' | 'x' | 'pct'). */
  P.adaptiveWindow = (x, coarse, unit) => {
    const n = x.length, c = Math.max(0, +coarse || 0);
    if (unit === 'x') { const st = Math.abs(x[n - 1] - x[0]) / Math.max(1, n - 1) || 1; return Math.max(3, Math.round(c / st)); }
    if (unit === 'pct') return Math.max(3, Math.round(c / 100 * n));
    return Math.max(3, Math.round(c));
  };
  function minFilter(y, r) { // O(n) – monotónní fronta
    const n = y.length, out = new Float64Array(n), dq = [];
    let head = 0;
    for (let i = 0; i < n + r; i++) {
      if (i < n) { while (dq.length > head && y[dq[dq.length - 1]] >= y[i]) dq.pop(); dq.push(i); }
      const c = i - r;
      if (c >= 0) { while (dq[head] < c - r) head++; out[c] = y[dq[head]]; }
    }
    return out;
  }
  function maxFilter(y, r) { const neg = y.map((v) => -v); return minFilter(neg, r).map((v) => -v); }

  /** Jednotné rozhraní. opts: {method, lambda, p, deg, radius, anchors, interp, above}. */
  P.computeBaseline = (x, y, opts) => {
    const sgn = opts.above ? -1 : 1;
    const yy = sgn === 1 ? y : y.map((v) => -v);
    let b;
    switch (opts.method) {
      case 'anchors': {
        b = P.baselineAnchors(x, opts.anchors || [], opts.interp || 'pchip');
        return b; // kotvy jsou už v souřadnicích dat
      }
      case 'als': b = P.baselineALS(yy, opts.lambda, opts.p, 20); break;
      case 'arpls': b = P.baselineArPLS(yy, opts.lambda); break;
      case 'rubber': b = P.baselineRubberband(x, yy).baseline; break;
      case 'poly': b = P.baselineModPoly(x, yy, opts.deg); break;
      case 'rolling': b = P.baselineRollingBall(yy, opts.radius); break;
      case 'const': { const v = M.minmax(yy)[0]; b = new Float64Array(x.length).fill(v); break; }
      case 'adaptive': b = P.baselineAdaptive(yy, P.adaptiveWindow(x, opts.coarse ?? 15, opts.coarseUnit || 'pct')); break;
      default: return null;
    }
    const off = +opts.offset || 0; // posun baseline nahoru (+) / dolů (−) v jednotkách y
    return sgn === 1 ? (off ? b.map((v) => v + off) : b) : b.map((v) => -v + off);
  };

  /** Navrhne kotevní body (vrcholy dolního konvexního obalu, zředěné). */
  P.suggestAnchors = (x, y, above, maxPts = 25) => {
    const n = x.length;
    const yy = above ? y.map((v) => -v) : y;
    const sm = P.smoothSG(yy, Math.min(15, (Math.floor(n / 20) * 2 + 1) || 5), 2);
    // pomocná automatická baseline (ALS, tuhost úměrná počtu bodů)
    const lam = M.clamp(1e6 * Math.pow(n / 1000, 4), 1e3, 1e13);
    const b = P.baselineALS(sm, lam, 0.005, 20);
    const [mn, mx] = M.minmax(sm);
    const tol = 0.02 * ((mx - mn) || 1);
    // rozdělit na úseky a v každém vybrat bod nejblíže baseline (oblast bez signálu)
    const seg = Math.max(4, maxPts);
    const idx = [];
    for (let k = 0; k < seg; k++) {
      const i0 = Math.floor(k * n / seg), i1 = Math.max(i0 + 1, Math.floor((k + 1) * n / seg));
      let best = -1, bd = Infinity;
      for (let i = i0; i < i1; i++) { const d = Math.abs(sm[i] - b[i]); if (d < bd) { bd = d; best = i; } }
      if (best >= 0 && bd < tol) idx.push(best);
    }
    if (!idx.length || idx[0] > n * 0.02) idx.unshift(0);
    if (idx[idx.length - 1] < n - 1 - n * 0.02) idx.push(n - 1);
    return Array.from(new Set(idx)).map((i) => ({ x: x[i], y: P.snapY(x, y, x[i], 2) }));
  };

  /** Aplikace baseline: 'subtract' | 'divide' (u %T násobí 100). */
  P.applyBaseline = (y, b, mode, yUnit) => {
    const out = new Float64Array(y.length);
    if (mode === 'divide') {
      const k = (yUnit === '%T' || yUnit === '%R') ? 100 : 1;
      for (let i = 0; i < y.length; i++) out[i] = b[i] !== 0 ? (y[i] / b[i]) * k : NaN;
    } else {
      for (let i = 0; i < y.length; i++) out[i] = y[i] - b[i];
    }
    return out;
  };

  // ======================= VYHLAZENÍ =======================
  const sgCache = {};
  /** Matice C = (JᵀJ)⁻¹Jᵀ pro Savitzky–Golay. */
  function sgMatrix(m, order) {
    const key = m + '_' + order;
    if (sgCache[key]) return sgCache[key];
    const h = (m - 1) / 2, k = order + 1;
    const JtJ = Array.from({ length: k }, () => new Float64Array(k));
    for (let t = -h; t <= h; t++) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) JtJ[a][b] += Math.pow(t, a + b);
    const inv = M.invert(JtJ.map((r) => Array.from(r)));
    const C = Array.from({ length: k }, () => new Float64Array(m));
    for (let a = 0; a < k; a++) for (let j = 0; j < m; j++) {
      const t = j - h; let s = 0;
      for (let b = 0; b < k; b++) s += inv[a][b] * Math.pow(t, b);
      C[a][j] = s;
    }
    sgCache[key] = C;
    return C;
  }
  /** Váhy pro vyhodnocení polynomu (nebo jeho derivace) v bodě t0. */
  function sgWeights(C, t0, deriv) {
    const k = C.length, m = C[0].length, w = new Float64Array(m);
    for (let a = deriv; a < k; a++) {
      let f = 1; for (let q = 0; q < deriv; q++) f *= (a - q);
      const coef = f * Math.pow(t0, a - deriv);
      if (!coef) continue;
      for (let j = 0; j < m; j++) w[j] += coef * C[a][j];
    }
    return w;
  }
  /** Savitzky–Golay; okraje řešeny polynomem přes první/poslední okno. */
  P.smoothSG = (y, window = 11, order = 2, deriv = 0, dx = 1) => {
    const n = y.length;
    let m = Math.max(3, Math.round(window)); if (m % 2 === 0) m++;
    if (m > n) { m = n % 2 ? n : n - 1; }
    if (m < 3) return y.slice();
    order = Math.min(order, m - 1);
    const h = (m - 1) / 2, C = sgMatrix(m, order);
    const out = new Float64Array(n);
    const wc = sgWeights(C, 0, deriv);
    for (let i = h; i < n - h; i++) { let s = 0; for (let j = 0; j < m; j++) s += wc[j] * y[i - h + j]; out[i] = s; }
    for (let i = 0; i < h; i++) {
      const w1 = sgWeights(C, i - h, deriv); let s = 0;
      for (let j = 0; j < m; j++) s += w1[j] * y[j];
      out[i] = s;
      const w2 = sgWeights(C, h - i, deriv); s = 0;
      for (let j = 0; j < m; j++) s += w2[j] * y[n - m + j];
      out[n - 1 - i] = s;
    }
    if (deriv) { const f = Math.pow(dx, deriv); for (let i = 0; i < n; i++) out[i] /= f; }
    return out;
  };
  P.smoothMA = (y, window = 5) => {
    const n = y.length, h = Math.max(0, Math.floor(window / 2)), out = new Float64Array(n);
    const cs = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + y[i];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - h), b = Math.min(n, i + h + 1); out[i] = (cs[b] - cs[a]) / (b - a); }
    return out;
  };
  P.smoothGauss = (y, sigma = 2) => {
    const n = y.length, r = Math.ceil(3 * sigma), k = new Float64Array(2 * r + 1);
    for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-0.5 * (i / sigma) ** 2);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, ws = 0;
      for (let j = -r; j <= r; j++) { const q = i + j; if (q < 0 || q >= n) continue; s += k[j + r] * y[q]; ws += k[j + r]; }
      out[i] = s / ws;
    }
    return out;
  };
  P.smoothMedian = (y, window = 5) => {
    const n = y.length, h = Math.floor(window / 2), out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - h), b = Math.min(n, i + h + 1);
      const s = Array.from(y.subarray(a, b)).sort((p, q) => p - q);
      out[i] = s.length % 2 ? s[s.length >> 1] : 0.5 * (s[s.length / 2 - 1] + s[s.length / 2]);
    }
    return out;
  };
  P.meanStep = (x) => (x.length > 1 ? (x[x.length - 1] - x[0]) / (x.length - 1) : 1);
  /** Derivace (Savitzky–Golay) – pro nerovnoměrný krok se nejdřív převzorkuje. */
  P.derivative = (x, y, order = 1, window = 11, poly = 3) => {
    const dx = P.meanStep(x);
    return P.smoothSG(y, window, Math.max(poly, order + 1), order, dx);
  };

  // ======================= NORMALIZACE =======================
  P.trapz = (x, y, i0 = 0, i1 = x.length) => { let s = 0; for (let i = i0 + 1; i < i1; i++) s += 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]); return s; };
  P.normalize = (x, y, mode, opt = {}) => {
    const n = y.length, out = new Float64Array(n);
    let a = 1, b = 0;
    switch (mode) {
      case 'max': { const [mn, mx] = M.minmax(y); a = Math.abs(mx) >= Math.abs(mn) ? mx : mn; break; }
      case 'maxRange': {
        const [i0, i1] = M.rangeIdx(x, opt.a, opt.b);
        if (i1 <= i0) throw new Error('Rozsah neobsahuje žádné body.');
        const [mn, mx] = M.minmax(y, i0, i1); a = Math.abs(mx) >= Math.abs(mn) ? mx : mn; break;
      }
      case 'atX': a = M.interpAt(x, y, opt.x0); break;
      case 'area': a = Math.abs(P.trapz(x, y)); break;
      case 'minmax': { const [mn, mx] = M.minmax(y); b = mn; a = mx - mn; break; }
      case 'vector': { let s = 0; for (let i = 0; i < n; i++) s += y[i] * y[i]; a = Math.sqrt(s); break; }
      case 'snv': b = M.mean(y); a = M.std(y); break;
      case 'zeroMin': b = M.minmax(y)[0]; a = 1; break;
      default: throw new Error('Neznámá normalizace');
    }
    if (!a || !Number.isFinite(a)) throw new Error('Normalizace: dělení nulou.');
    for (let i = 0; i < n; i++) out[i] = (y[i] - b) / a;
    return out;
  };

  // ======================= PŘEVODY =======================
  /** Převod osy Y. Vrací {y, unit}. */
  P.convertY = (y, from, to) => {
    const n = y.length, out = new Float64Array(n);
    const T = (v) => (from === '%T' ? v / 100 : v);
    if (to === '%T' && from === 'A') for (let i = 0; i < n; i++) out[i] = 100 * Math.pow(10, -y[i]);
    else if (to === 'T' && from === 'A') for (let i = 0; i < n; i++) out[i] = Math.pow(10, -y[i]);
    else if (to === 'A' && (from === '%T' || from === 'T')) for (let i = 0; i < n; i++) { const t = T(y[i]); out[i] = t > 0 ? -Math.log10(t) : NaN; }
    else if (to === '%T' && from === 'T') for (let i = 0; i < n; i++) out[i] = y[i] * 100;
    else if (to === 'T' && from === '%T') for (let i = 0; i < n; i++) out[i] = y[i] / 100;
    else if (to === '%R' && from === 'R') for (let i = 0; i < n; i++) out[i] = y[i] * 100;
    else if (to === 'R' && from === '%R') for (let i = 0; i < n; i++) out[i] = y[i] / 100;
    else if (to === 'KM' && (from === '%R' || from === 'R')) for (let i = 0; i < n; i++) { const r = from === '%R' ? y[i] / 100 : y[i]; out[i] = r > 0 ? (1 - r) ** 2 / (2 * r) : NaN; }
    else if (to === 'logR' && (from === '%R' || from === 'R')) for (let i = 0; i < n; i++) { const r = from === '%R' ? y[i] / 100 : y[i]; out[i] = r > 0 ? -Math.log10(r) : NaN; }
    else throw new Error(`Převod ${from} → ${to} není definován.`);
    return out;
  };
  P.yConversions = { A: ['%T', 'T'], '%T': ['A', 'T'], T: ['A', '%T'], '%R': ['KM', 'logR', 'R'], R: ['KM', 'logR', '%R'] };

  const toWN = (v, u, laser) => {
    switch (u) {
      case 'cm-1': case 'raman': return v;
      case 'nm': return 1e7 / v;
      case 'um': return 1e4 / v;
      case 'eV': return v * 8065.54393734921;
      default: throw new Error('Tuto osu X nelze převádět.');
    }
  };
  const fromWN = (v, u) => {
    switch (u) {
      case 'cm-1': case 'raman': return v;
      case 'nm': return 1e7 / v;
      case 'um': return 1e4 / v;
      case 'eV': return v / 8065.54393734921;
      default: throw new Error('Tuto osu X nelze převádět.');
    }
  };
  /** Převod osy X mezi cm⁻¹, nm, µm, eV (nelineární – data se přeřadí). */
  P.convertX = (x, from, to) => {
    const out = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) out[i] = fromWN(toWN(x[i], from), to);
    return out;
  };
  /** Absolutní vlnová délka (nm) → Ramanův posun (cm⁻¹) pro laser λ0 (nm). */
  P.toRamanShift = (xnm, laser) => { const out = new Float64Array(xnm.length); for (let i = 0; i < xnm.length; i++) out[i] = 1e7 / laser - 1e7 / xnm[i]; return out; };

  // ======================= ARITMETIKA =======================
  /** Operace mezi spektry: B se interpoluje na mřížku A (jen v překryvu). */
  P.binary = (A, B, op, k = 1) => {
    const lo = Math.max(A.x[0], B.x[0]), hi = Math.min(A.x[A.x.length - 1], B.x[B.x.length - 1]);
    if (!(hi > lo)) throw new Error('Spektra se v ose X nepřekrývají.');
    const [i0, i1] = M.rangeIdx(A.x, lo, hi);
    const x = A.x.slice(i0, i1);
    const yb = M.interpLinear(B.x, B.y, x);
    const y = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) {
      const a = A.y[i0 + i], b = yb[i];
      y[i] = op === 'sub' ? a - k * b : op === 'add' ? a + k * b : op === 'div' ? (b !== 0 ? a / b : NaN) : a * b;
    }
    return { x, y };
  };
  /** Průměr spekter (mřížka prvního, jen v překryvu); vrací i směrodatnou odchylku. */
  P.average = (specs, sum = false) => {
    let lo = -Infinity, hi = Infinity;
    specs.forEach((s) => { lo = Math.max(lo, s.x[0]); hi = Math.min(hi, s.x[s.x.length - 1]); });
    if (!(hi > lo)) throw new Error('Spektra se v ose X nepřekrývají.');
    const [i0, i1] = M.rangeIdx(specs[0].x, lo, hi);
    const x = specs[0].x.slice(i0, i1);
    const cols = specs.map((s) => M.interpLinear(s.x, s.y, x));
    const y = new Float64Array(x.length), sd = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) {
      let s = 0; for (const c of cols) s += c[i];
      const m = s / cols.length;
      let v = 0; for (const c of cols) v += (c[i] - m) ** 2;
      y[i] = sum ? s : m; sd[i] = cols.length > 1 ? Math.sqrt(v / (cols.length - 1)) : 0;
    }
    return { x, y, sd };
  };
  P.constOp = (y, op, c) => y.map((v) => (op === 'add' ? v + c : op === 'sub' ? v - c : op === 'mul' ? v * c : v / c));

  // ======================= ÚPRAVY OSY =======================
  P.crop = (x, y, a, b, sigma) => {
    const [i0, i1] = M.rangeIdx(x, a, b);
    return { x: x.slice(i0, i1), y: y.slice(i0, i1), sigma: sigma ? sigma.slice(i0, i1) : null };
  };
  /** Vymaže oblast a nahradí ji lineární spojnicí (např. CO₂ pás). */
  /** Hladina pro hledání píků: základní linie (ALS, automatická tuhost) a výška nejvyššího píku nad ní.
      Vrací {bl, hmax, h(i), sigma}; h(i) = výška bodu nad základní linií (u minim „hloubka“ pod ní). */
  P.peakLevelBase = (x, y, dips) => {
    const n = y.length, yy = dips ? y.map((v) => -v) : y;
    const lam = M.clamp(1e6 * Math.pow(n / 1000, 4), 1e3, 1e13);
    const b = P.baselineALS(yy, lam, 0.01, 20);
    const h = new Float64Array(n); let hmax = 0;
    for (let i = 0; i < n; i++) { h[i] = yy[i] - b[i]; if (Number.isFinite(h[i]) && h[i] > hmax) hmax = h[i]; }
    const bl = dips ? b.map((v) => -v) : b;
    return { bl, h, hmax, sigma: P.noiseSigma(y), dips };
  };
  /** Automatická hladina v % nejvyššího píku: 6× šum, ale v mezích 1–30 %. */
  P.autoPeakLevel = (base) => (base.hmax > 0 ? M.clamp(100 * 6 * base.sigma / base.hmax, 1, 30) : 5);

  /** Deterministický generátor náhodných čísel (mulberry32) – aby šlo krok receptu přehrát se stejným šumem. */
  P.rng = (seed) => { let t = (seed >>> 0) || 1; return () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; };
  /** Odhad šumu (σ) z druhých diferencí – robustní, nevadí mu pásy ani sklon. */
  P.noiseSigma = (y) => {
    const d = []; for (let i = 1; i < y.length - 1; i++) { const v = y[i - 1] - 2 * y[i] + y[i + 1]; if (Number.isFinite(v)) d.push(Math.abs(v)); }
    return d.length ? M.median(d) / 0.6745 / Math.sqrt(6) : 0;
  };
  /** Vyplní oblast [a, b] „prázdným“ spektrem: přímka mezi průměry okrajů + šum.
      opt.refA/refB = vzorové prázdné místo: z něj se vezme skutečný šum (odchylky od přímky) po blocích,
      takže sedí velikost i charakter (zrnitost) šumu. Bez vzoru se použije bílý šum o σ odhadnuté z celého spektra.
      Je-li oblast vystřižená (mezera), doplní body s typickým krokem. Vrací {x, y, info}. */
  P.fillNoise = (x, y, a, b, opt = {}) => {
    const lo = Math.min(a, b), hi = Math.max(a, b), n = x.length;
    const step = Math.abs(M.typicalStep(x)) || 1;
    const rnd = P.rng(opt.seed || 12345);
    // okraje: průměr nejbližších bodů na každé straně
    const K = Math.max(3, Math.min(15, Math.round(n / 200)));
    const left = [], right = [];
    for (let i = n - 1; i >= 0 && left.length < K; i--) if (x[i] < lo && Number.isFinite(y[i])) left.push(i);
    for (let i = 0; i < n && right.length < K; i++) if (x[i] > hi && Number.isFinite(y[i])) right.push(i);
    if (!left.length && !right.length) throw new Error('oblast pokrývá celé spektrum');
    const mean = (ids, arr) => ids.reduce((s, i) => s + arr[i], 0) / ids.length;
    let xL, yL, xR, yR;
    if (left.length) { xL = mean(left, x); yL = mean(left, y); }
    if (right.length) { xR = mean(right, x); yR = mean(right, y); }
    if (!left.length) { xL = xR - 1; yL = yR; }
    if (!right.length) { xR = xL + 1; yR = yL; }
    const base = (v) => yL + (v - xL) / ((xR - xL) || 1) * (yR - yL);
    // body uvnitř: stávající, nebo nové s typickým krokem (když je oblast vystřižená)
    const inside = []; for (let i = 0; i < n; i++) if (x[i] >= lo && x[i] <= hi) inside.push(i);
    let X = Array.from(x), Y = Array.from(y);
    const expected = Math.floor((hi - lo) / step);
    if (inside.length < expected * 0.5) {
      const keepX = [], keepY = [];
      for (let i = 0; i < n; i++) if (x[i] < lo || x[i] > hi) { keepX.push(x[i]); keepY.push(y[i]); }
      const xa = left.length ? x[left[0]] + step : lo, xb = right.length ? x[right[0]] - step / 2 : hi;
      for (let v = xa; v <= xb; v += step) { keepX.push(v); keepY.push(NaN); }
      const ord = keepX.map((v, i) => i).sort((p, q) => keepX[p] - keepX[q]);
      X = ord.map((i) => keepX[i]); Y = ord.map((i) => keepY[i]);
    }
    const idx = []; for (let i = 0; i < X.length; i++) if (X[i] >= lo && X[i] <= hi && (X[i] > (left.length ? x[left[0]] : -Infinity)) && (X[i] < (right.length ? x[right[0]] : Infinity))) idx.push(i);
    // šum: bloky odchylek ze vzorového místa, nebo bílý šum
    let noise = null, info;
    if (Number.isFinite(opt.refA) && Number.isFinite(opt.refB)) {
      const rl = Math.min(opt.refA, opt.refB), rh = Math.max(opt.refA, opt.refB);
      const rx = [], ry = [];
      for (let i = 0; i < n; i++) if (x[i] >= rl && x[i] <= rh && Number.isFinite(y[i]) && (x[i] < lo || x[i] > hi)) { rx.push(x[i]); ry.push(y[i]); }
      if (rx.length < 8) throw new Error('vzorové místo má málo bodů (potřeba aspoň 8)');
      // odchylky od přímky (lineární regrese) – zbyde jen šum
      const mx = rx.reduce((s, v) => s + v, 0) / rx.length, my = ry.reduce((s, v) => s + v, 0) / ry.length;
      let sxy = 0, sxx = 0; for (let i = 0; i < rx.length; i++) { sxy += (rx[i] - mx) * (ry[i] - my); sxx += (rx[i] - mx) ** 2; }
      const k = sxx ? sxy / sxx : 0;
      const lin = rx.map((v, i) => ry[i] - (my + k * (v - mx)));
      // odstranit i pomalé zakřivení vzoru (jinak by bloky dělaly schody) – zůstane jen šum
      const L = Math.max(4, Math.min(32, Math.round(lin.length / 6)));
      const slow = P.smoothSG(lin, Math.min(2 * L + 1, (Math.floor(lin.length / 2) * 2) - 1), 2);
      // okraje vzoru vynechat – tam vyhlazení nesedí a vznikaly by hrboly
      const res = lin.map((v, i) => v - slow[i]).slice(L, lin.length - L);
      if (res.length < 8) throw new Error('vzorové místo je příliš krátké – vyberte širší');
      noise = []; while (noise.length < idx.length) { const st = Math.floor(rnd() * Math.max(1, res.length - L)); for (let j = 0; j < L && noise.length < idx.length; j++) noise.push(res[st + j]); }
      const sd = Math.sqrt(res.reduce((s, v) => s + v * v, 0) / res.length);
      info = { mode: 'ref', sigma: sd, n: rx.length };
    } else {
      const ok = []; for (let i = 0; i < n; i++) if (x[i] < lo || x[i] > hi) ok.push(y[i]);
      const sg = P.noiseSigma(ok);
      noise = idx.map(() => { const u = Math.max(1e-12, rnd()), v = rnd(); return sg * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); });
      info = { mode: 'auto', sigma: sg };
    }
    idx.forEach((i, j) => { Y[i] = base(X[i]) + noise[j]; });
    return { x: Float64Array.from(X), y: Float64Array.from(Y), info };
  };
  P.cutInterpolate = (x, y, a, b) => {
    const [i0, i1] = M.rangeIdx(x, a, b);
    const out = y.slice();
    if (i1 <= i0) return out;
    const L = Math.max(0, i0 - 1), R = Math.min(x.length - 1, i1);
    for (let i = i0; i < i1; i++) {
      const t = (x[i] - x[L]) / ((x[R] - x[L]) || 1);
      out[i] = y[L] + t * (y[R] - y[L]);
    }
    return out;
  };
  P.deleteRange = (x, y, a, b, sigma) => {
    const [i0, i1] = M.rangeIdx(x, a, b);
    const keep = (arr) => { if (!arr) return null; const o = new Float64Array(arr.length - (i1 - i0)); o.set(arr.subarray(0, i0)); o.set(arr.subarray(i1), i0); return o; };
    return { x: keep(x), y: keep(y), sigma: keep(sigma) };
  };
  /** Převzorkování na rovnoměrný krok. */
  P.resample = (x, y, step, method = 'linear') => {
    if (!(step > 0)) throw new Error('Krok musí být kladný.');
    const n = Math.floor((x[x.length - 1] - x[0]) / step + 1e-9) + 1;
    if (n > 2e6) throw new Error('Příliš malý krok.');
    const xn = new Float64Array(n);
    for (let i = 0; i < n; i++) xn[i] = x[0] + i * step;
    const f = method === 'spline' ? M.naturalSpline(x, y) : (q) => M.interpLinear(x, y, q);
    return { x: xn, y: f(xn) };
  };

  // ======================= PÍKY =======================
  /** Parabolické zpřesnění polohy maxima ve 3 bodech. */
  P.refinePeak = (x, y, i) => {
    if (i <= 0 || i >= x.length - 1) return { x: x[i], y: y[i] };
    const x0 = x[i - 1], x1 = x[i], x2 = x[i + 1], y0 = y[i - 1], y1 = y[i], y2 = y[i + 1];
    const den = (x0 - x1) * (x0 - x2) * (x1 - x2);
    if (!den) return { x: x1, y: y1 };
    const A = (x2 * (y1 - y0) + x1 * (y0 - y2) + x0 * (y2 - y1)) / den;
    const B = (x2 * x2 * (y0 - y1) + x1 * x1 * (y2 - y0) + x0 * x0 * (y1 - y2)) / den;
    const C = (x1 * x2 * (x1 - x2) * y0 + x2 * x0 * (x2 - x0) * y1 + x0 * x1 * (x0 - x1) * y2) / den;
    if (!A) return { x: x1, y: y1 };
    const xv = -B / (2 * A);
    if (xv < x0 || xv > x2) return { x: x1, y: y1 };
    return { x: xv, y: A * xv * xv + B * xv + C };
  };

  /** Šířka v polovině prominence (lineární interpolace); s = orientovaná data (píky nahoru). */
  function widthAt(x, s, i, level) {
    let l = i; while (l > 0 && s[l] > level) l--;
    let r = i; while (r < s.length - 1 && s[r] > level) r++;
    if (s[l] > level || s[r] > level) return NaN;
    const xl = x[l] + (level - s[l]) * (x[l + 1] - x[l]) / ((s[l + 1] - s[l]) || 1);
    const xr = x[r - 1] + (level - s[r - 1]) * (x[r] - x[r - 1]) / ((s[r] - s[r - 1]) || 1);
    return Math.abs(xr - xl);
  }
  function prominence(s, i) {
    const n = s.length, h = s[i];
    let lmin = h, k = i - 1;
    while (k >= 0 && s[k] <= h) { if (s[k] < lmin) lmin = s[k]; k--; }
    let rmin = h; k = i + 1;
    while (k < n && s[k] <= h) { if (s[k] < rmin) rmin = s[k]; k++; }
    return h - Math.max(lmin, rmin);
  }

  /** Automatická detekce píků.
   * opt: {dips, minProm (podíl rozsahu 0–1), minDist (v jednotkách x), smooth (okno), range:[a,b], maxPeaks} */
  /**
   * Odhad šumu v každém bodě: robustní (MAD) směrodatná odchylka z 2. diferencí v okně ±half bodů.
   * Hladké pásy šum téměř nezvyšují (medián je ignoruje), ostré zubaté oblasti ano.
   */
  P.noiseProfile = (y, half = 15) => {
    const n = y.length, d = new Float64Array(n);
    if (n < 9) { const v = M.std(Array.from(y)) || 0; return new Float64Array(n).fill(v); }
    // reziduum po lokálním kubickém proložení (SG 7 bodů): hladké zakřivení pásů se odečte, zůstane šum
    const sm = P.smoothSG(y, 7, 3);
    for (let i = 0; i < n; i++) d[i] = Math.abs(y[i] - sm[i]);
    const k = 1 / (0.6745 * Math.sqrt(1 - 1 / 3));
    const glob = M.median(Array.from(d)) * k;
    const out = new Float64Array(n);
    const step = Math.max(1, Math.floor(half / 3));
    let last = -1, val = 0;
    for (let i = 0; i < n; i++) {
      if (last < 0 || i - last >= step) {
        const a = Math.max(0, i - half), b = Math.min(n, i + half + 1);
        val = M.median(Array.from(d.subarray(a, b))) * k; last = i;
      }
      out[i] = Math.max(val, glob * 0.5);
    }
    return out;
  };

  P.findPeaks = (x, y, opt = {}) => {
    const n = x.length;
    let [i0, i1] = opt.range ? M.rangeIdx(x, opt.range[0], opt.range[1]) : [0, n];
    i0 = Math.max(1, i0); i1 = Math.min(n - 1, i1);
    const sgn = opt.dips ? -1 : 1;
    let s = sgn === 1 ? y : y.map((v) => -v);
    if (opt.smooth && opt.smooth >= 5) s = P.smoothSG(s, opt.smooth, 3);
    const [mn, mx] = M.minmax(s, Math.max(0, i0 - 1), Math.min(n, i1 + 1));
    const promAbs = (opt.minProm != null ? opt.minProm : 0.02) * ((mx - mn) || 1);
    const cand = [];
    for (let i = i0; i < i1; i++) {
      if (s[i] > s[i - 1] && s[i] >= s[i + 1]) {
        let j = i; while (j < i1 && s[j + 1] === s[i]) j++; // plató
        const c = (i + j) >> 1;
        const pr = prominence(s, c);
        if (pr >= promAbs) cand.push({ i: c, prom: pr });
        i = j;
      }
    }
    if (opt.minSNR > 0 && cand.length) {
      const nz = P.noiseProfile(s);
      for (const c of cand) c.snr = c.prom / (nz[c.i] || 1e-300);
      for (let q = cand.length - 1; q >= 0; q--) if (cand[q].snr < opt.minSNR) cand.splice(q, 1);
    }
    cand.sort((a, b) => b.prom - a.prom);
    const kept = [];
    const md = opt.minDist || 0;
    for (const c of cand) {
      if (md > 0 && kept.some((k) => Math.abs(x[k.i] - x[c.i]) < md)) continue;
      kept.push(c);
      if (opt.maxPeaks && kept.length >= opt.maxPeaks) break;
    }
    const yo = sgn === 1 ? y : y.map((v) => -v);
    const res = kept.map((c) => {
      const r = P.refinePeak(x, yo, c.i);
      const fw = widthAt(x, s, c.i, s[c.i] - c.prom / 2);
      return { x: r.x, y: sgn * r.y, prom: c.prom, fwhm: fw, i: c.i, snr: c.snr };
    });
    // artefaktové špičky (kosmické paprsky, čáry lampy) nejsou pásy
    if (opt.spikes && opt.spikes.length) {
      for (let q = res.length - 1; q >= 0; q--) if (opt.spikes.some((g) => res[q].i >= g[0] - 2 && res[q].i <= g[1] + 2)) res.splice(q, 1);
    }
    if (opt.shoulders) {
      for (const q of P.findShoulders(x, y, { dips: opt.dips, range: opt.range, peaks: res, minSNR: opt.minSNR || 5 })) {
        if (md > 0 && res.some((k) => Math.abs(k.x - q.x) < md)) continue;
        res.push(q);
      }
    }
    return res.sort((a, b) => a.x - b.x);
  };

  /**
   * Ramena (shoulders): místa, kde je signál výrazně konkávní (minimum 2. derivace), ale nemá vlastní maximum –
   * typicky slabší pás „schovaný“ na boku silnějšího. peaks = už nalezené píky (s fwhm), aby se nehlásily znovu.
   * Významnost se posuzuje vůči šumu 2. derivace (šum signálu × norma derivačního filtru).
   */
  P.findShoulders = (x, y, opt = {}) => {
    const n = x.length;
    if (n < 15) return [];
    let [i0, i1] = opt.range ? M.rangeIdx(x, opt.range[0], opt.range[1]) : [0, n];
    const sgn = opt.dips ? -1 : 1;
    const s = sgn === 1 ? y : y.map((v) => -v);
    const peaks = opt.peaks || [];
    const step = Math.abs(M.typicalStep(x)) || 1;
    const nz = P.noiseProfile(s);
    // 2. derivace je citlivější na artefakty než samotný signál → přísnější práh
    const thr = Math.max(10, 2 * (opt.minSNR > 0 ? opt.minSNR : 4));
    const [gmn, gmx] = M.minmax(s, i0, i1);
    // více měřítek: úzké pásy potřebují krátké okno derivace, široké dlouhé
    const scales = [9, 17, 31, 51].filter((w) => w <= n / 4);
    const all = [];
    for (const w of scales) {
      const c = P.smoothSG(s, w, 3, 2, step).map((v) => -v);
      const imp = new Float64Array(4 * w + 1); imp[2 * w] = 1;
      const hr = P.smoothSG(imp, w, 3, 2, step);
      let hn = 0; for (let k = w; k <= 3 * w; k++) hn += hr[k] * hr[k]; hn = Math.sqrt(hn);
      const half = (w - 1) / 2;
      const j0 = Math.max(half + 1, i0), j1 = Math.min(n - half - 1, i1);
      for (let i = j0; i < j1; i++) {
        if (!(c[i] > 0 && c[i] >= c[i - 1] && c[i] > c[i + 1])) continue;
        const snr = c[i] / (nz[i] * hn);
        if (snr < thr) continue;
        const xi = x[i];
        if (peaks.some((p) => Math.abs(p.x - xi) < Math.max(0.6 * (p.fwhm || 0), (half + 1) * step))) continue;
        // rodičovský pík: rameno leží na jeho boku (do 2,5 FWHM, bez údolí mezi nimi), měřítko odpovídá jeho šířce
        let par = null, pd = Infinity;
        for (const p of peaks) { const f = p.fwhm || 10 * step, d = Math.abs(p.x - xi) / f; if (d < pd) { pd = d; par = p; } }
        if (!par || pd > 2.5 || w * step > 1.6 * (par.fwhm || 0) || s[i] >= s[par.i]) continue;
        let vmin = Infinity; for (let k = Math.min(i, par.i); k <= Math.max(i, par.i); k++) if (s[k] < vmin) vmin = s[k];
        if (vmin < s[i] - 2 * nz[i]) continue;
        // rameno musí být podstatné vůči sousednímu silnému pásu a nad místním pozadím
        const span = 4 * w;
        const a = Math.max(0, i - span), b = Math.min(n, i + span + 1);
        let cmax = 0, smin = Infinity, smax = -Infinity;
        for (let k = a; k < b; k++) { if (c[k] > cmax) cmax = c[k]; if (s[k] < smin) smin = s[k]; if (s[k] > smax) smax = s[k]; }
        if (c[i] < 0.12 * cmax) continue;
        if (s[i] - smin < Math.max(thr * nz[i], 0.15 * (smax - smin), 0.03 * (gmx - gmn))) continue;
        all.push({ i, snr, w });
      }
    }
    // sloučit nálezy z různých měřítek (blízké = jedno rameno, ponechá se nejprůkaznější)
    all.sort((p, q) => q.snr - p.snr);
    const out = [];
    for (const q of all) if (!out.some((o) => Math.abs(o.i - q.i) < 0.75 * Math.max(o.w, q.w))) out.push(q);
    return out.map((q) => ({ x: x[q.i], y: y[q.i], i: q.i, sh: true, snr: q.snr }));
  };

  /**
   * Ostré špičky (1–3 body): kosmické paprsky u Ramanu, emisní čáry/přepnutí lampy u UV-Vis (D₂ 486 a 656 nm).
   * Bod je špička, když se od mediánu okolí (±3 body) liší o víc než thr × místní šum. Vrací skupiny [a, b] indexů.
   */
  P.findSpikes = (y, thr = 10, strict = true) => {
    const n = y.length; if (n < 9) return [];
    const r = new Float64Array(n), buf = [];
    for (let i = 0; i < n; i++) {
      buf.length = 0; for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) if (k !== i) buf.push(y[k]);
      buf.sort((a, b) => a - b); const h = buf.length >> 1; r[i] = y[i] - (buf.length % 2 ? buf[h] : (buf[h - 1] + buf[h]) / 2);
    }
    const nz = P.noiseProfile(y);
    const bad = []; for (let i = 0; i < n; i++) if (Math.abs(r[i]) > thr * nz[i]) bad.push(i);
    const groups = [];
    for (const i of bad) { const g = groups[groups.length - 1]; if (g && i - g[1] <= 2) g[1] = i; else groups.push([i, i]); }
    // skutečná špička vyskočí z plochého okolí; úzký pás má naopak strmé boky už u sousedních bodů
    return groups.filter(([a, b]) => {
      if (b - a > 4) return false;
      if (!strict || a < 2 || b > n - 3) return true;
      let m = 0; for (let k = a; k <= b; k++) m += y[k]; m /= (b - a + 1);
      const jump = Math.abs(m - (y[a - 1] + y[b + 1]) / 2);
      const edge = Math.max(Math.abs(y[a - 1] - y[a - 2]), Math.abs(y[b + 1] - y[b + 2]), Math.abs(y[a - 1] - y[b + 1]));
      return jump > 3 * edge;
    });
  };
  /**
   * Špičky, které jsou s jistotou artefakt: u Ramanu kosmické paprsky (1–2 body), u UV-Vis nad 340 nm
   * (v roztoku tam nejsou pásy široké 1–3 nm – typicky čáry D₂ lampy 486/656 nm nebo přepnutí mřížky/filtru).
   * U IR se nehledají (ostré pásy plynů a krystalů jsou skutečné).
   */
  P.artifactSpikes = (x, y, xUnit) => {
    if (xUnit === 'raman') return P.findSpikes(y, 10).filter((g) => g[1] - g[0] <= 1);
    if (xUnit === 'nm') return P.findSpikes(y, 10, false).filter((g) => x[g[0]] > 340 && Math.abs(x[g[1]] - x[g[0]]) <= 4);
    return [];
  };
  /** Odstraní špičky lineární interpolací mezi sousedními body. Vrací {y, groups}. */
  P.despike = (y, thr = 10, groups) => {
    groups = groups || P.findSpikes(y, thr); const out = Float64Array.from(y), n = y.length;
    for (const [a0, b0] of groups) {
      const a = Math.max(0, a0 - 1), b = Math.min(n - 1, b0 + 1);
      for (let i = a + 1; i < b; i++) out[i] = out[a] + (out[b] - out[a]) * (i - a) / (b - a);
      if (a0 === 0) out[0] = out[b]; if (b0 === n - 1) out[n - 1] = out[a];
    }
    return { y: out, groups };
  };

  /** Nejbližší lokální extrém v okně ±halfX kolem xv. */
  P.peakNear = (x, y, xv, halfX, dips) => {
    const [i0, i1] = M.rangeIdx(x, xv - halfX, xv + halfX);
    if (i1 <= i0) { const i = M.nearestIndex(x, xv); return { x: x[i], y: y[i], i }; }
    let bi = i0;
    for (let i = i0; i < i1; i++) if (dips ? y[i] < y[bi] : y[i] > y[bi]) bi = i;
    const yo = dips ? y.map((v) => -v) : y;
    const r = P.refinePeak(x, yo, bi);
    return { x: r.x, y: dips ? -r.y : r.y, i: bi };
  };

  /** Charakteristiky píku v daném bodě: výška, prominence, FWHM. */
  P.peakInfo = (x, y, xv, dips) => {
    const s = dips ? y.map((v) => -v) : y;
    const i = M.nearestIndex(x, xv);
    const pr = prominence(s, i);
    return { prom: pr, fwhm: widthAt(x, s, i, s[i] - pr / 2) };
  };

  /** Píky včetně ramen (minima 2. derivace) – pro návrh fitu. */
  P.findPeaksWithShoulders = (x, y, range, dips, minProm = 0.03) => {
    const [i0, i1] = M.rangeIdx(x, range[0], range[1]);
    const xs = x.slice(i0, i1), ys0 = y.slice(i0, i1);
    if (xs.length < 7) return [];
    const ys = dips ? ys0.map((v) => -v) : ys0;
    const w = Math.max(5, Math.min(31, (Math.floor(xs.length / 25) * 2 + 1)));
    const d2 = P.smoothSG(ys, w, 3, 2, P.meanStep(xs));
    const neg = d2.map((v) => -v);
    const pk = P.findPeaks(xs, neg, { minProm: minProm, smooth: 0 });
    const maxNeg = M.minmax(neg)[1];
    return pk.filter((p) => {
      // jen skutečně konkávní oblasti (záporná 2. derivace), ne sedla mezi píky
      if (!(p.y > 0.08 * maxNeg)) return false;
      const yy = M.interpAt(xs, ys, p.x);
      const [mn, mx] = M.minmax(ys);
      return yy - mn > 0.05 * (mx - mn);
    }).map((p) => ({ x: p.x }));
  };

  // ======================= INTEGRACE =======================
  /** Plocha v <a,b>; baseline: 'none' | 'linear' (spojnice krajních bodů) | 'zero'. */
  P.integrate = (x, y, a, b, baseline = 'linear') => {
    if (a > b) [a, b] = [b, a];
    const ya = M.interpAt(x, y, a), yb = M.interpAt(x, y, b);
    const [i0, i1] = M.rangeIdx(x, a, b);
    const xs = [a], ys = [ya];
    for (let i = i0; i < i1; i++) if (x[i] > a && x[i] < b) { xs.push(x[i]); ys.push(y[i]); }
    xs.push(b); ys.push(yb);
    const base = (xv) => (baseline === 'linear' ? ya + (yb - ya) * (xv - a) / ((b - a) || 1) : 0);
    let area = 0, m1 = 0, hmax = -Infinity, hx = a;
    for (let i = 1; i < xs.length; i++) {
      const v0 = ys[i - 1] - base(xs[i - 1]), v1 = ys[i] - base(xs[i]);
      const dA = 0.5 * (v0 + v1) * (xs[i] - xs[i - 1]);
      area += dA; m1 += dA * 0.5 * (xs[i] + xs[i - 1]);
    }
    for (let i = 0; i < xs.length; i++) { const v = ys[i] - base(xs[i]); if (Math.abs(v) > Math.abs(hmax) || hmax === -Infinity) { hmax = v; hx = xs[i]; } }
    return { area, centroid: area ? m1 / area : NaN, height: hmax, heightX: hx, ya, yb };
  };
})(typeof window !== 'undefined' ? window : globalThis);
