/* Spektra – jádro: matematika, interpolace, lineární algebra, statistika, jednotky.
 * Bez externích závislostí. Funguje v prohlížeči i v Node (pro testy). */
(function (G) {
  'use strict';
  const SS = G.SS = G.SS || {};
  const M = SS.math = {};

  // ---------- obecné ----------
  M.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  M.linspace = (a, b, n) => {
    const out = new Float64Array(n);
    if (n === 1) { out[0] = a; return out; }
    const d = (b - a) / (n - 1);
    for (let i = 0; i < n; i++) out[i] = a + i * d;
    out[n - 1] = b;
    return out;
  };
  M.minmax = (arr, i0 = 0, i1 = arr.length) => {
    let mn = Infinity, mx = -Infinity;
    for (let i = i0; i < i1; i++) { const v = arr[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    return [mn, mx];
  };
  M.mean = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; };
  /** Typický (mediánový) krok osy x; výsledek se ukládá k poli, aby se nepočítal při každém kreslení. */
  const _stepCache = new WeakMap();
  M.typicalStep = (x) => {
    if (!x || x.length < 2) return Infinity;
    const c = _stepCache.get(x); if (c !== undefined && c.n === x.length) return c.v;
    const n = x.length, k = Math.max(1, Math.floor(n / 400)), d = [];
    for (let i = 1; i < n; i += k) d.push(Math.abs(x[i] - x[i - 1]));
    d.sort((p, q) => p - q);
    const v = d[d.length >> 1] || Infinity;
    _stepCache.set(x, { v, n });
    return v;
  };
  M.median = (a) => {
    const s = Array.from(a).filter(Number.isFinite).sort((p, q) => p - q);
    if (!s.length) return NaN;
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
  };
  M.std = (a) => { const m = M.mean(a); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2; return Math.sqrt(s / Math.max(1, a.length - 1)); };

  /** Index prvního prvku >= v (x vzestupně). */
  M.lowerBound = (xs, v) => {
    let lo = 0, hi = xs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (xs[mid] < v) lo = mid + 1; else hi = mid; }
    return lo;
  };
  /** Index nejbližšího bodu k v (x vzestupně). */
  M.nearestIndex = (xs, v) => {
    const n = xs.length; if (!n) return -1;
    let i = M.lowerBound(xs, v);
    if (i >= n) return n - 1;
    if (i > 0 && Math.abs(xs[i - 1] - v) <= Math.abs(xs[i] - v)) i--;
    return i;
  };
  /** Rozsah indexů [i0, i1) pro x v <a, b>. */
  M.rangeIdx = (xs, a, b) => {
    if (a > b) [a, b] = [b, a];
    return [M.lowerBound(xs, a), M.lowerBound(xs, b + 1e-12 * Math.max(1, Math.abs(b)))];
  };

  /** Seřadí x vzestupně (a k nim y a případné další pole), odstraní NaN a duplicity x. */
  M.sortXY = (x, y, extra) => {
    const idx = [];
    for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]) && Number.isFinite(y[i])) idx.push(i);
    idx.sort((a, b) => x[a] - x[b]);
    const keep = [];
    for (let k = 0; k < idx.length; k++) {
      if (keep.length && x[idx[k]] === x[keep[keep.length - 1]]) continue;
      keep.push(idx[k]);
    }
    const X = new Float64Array(keep.length), Y = new Float64Array(keep.length);
    const E = extra ? new Float64Array(keep.length) : null;
    keep.forEach((i, k) => { X[k] = x[i]; Y[k] = y[i]; if (E) E[k] = extra[i]; });
    return { x: X, y: Y, e: E };
  };

  // ---------- interpolace ----------
  /** Lineární interpolace; mimo rozsah drží krajní hodnotu (nebo NaN, když extrap=false). */
  M.interpLinear = (xs, ys, xq, extrap = true) => {
    const n = xs.length, out = new Float64Array(xq.length);
    for (let k = 0; k < xq.length; k++) {
      const v = xq[k];
      if (v <= xs[0]) { out[k] = (extrap || v === xs[0]) ? ys[0] : NaN; continue; }
      if (v >= xs[n - 1]) { out[k] = (extrap || v === xs[n - 1]) ? ys[n - 1] : NaN; continue; }
      const i = M.lowerBound(xs, v);
      const t = (v - xs[i - 1]) / (xs[i] - xs[i - 1]);
      out[k] = ys[i - 1] + t * (ys[i] - ys[i - 1]);
    }
    return out;
  };
  M.interpAt = (xs, ys, v) => M.interpLinear(xs, ys, [v])[0];

  /** Přirozený kubický spline – vrací funkci f(xqArray). */
  M.naturalSpline = (xs, ys) => {
    const n = xs.length;
    if (n < 3) return (xq) => M.interpLinear(xs, ys, xq);
    const h = new Float64Array(n - 1), al = new Float64Array(n), l = new Float64Array(n), mu = new Float64Array(n), z = new Float64Array(n);
    const c = new Float64Array(n), b = new Float64Array(n), d = new Float64Array(n);
    for (let i = 0; i < n - 1; i++) h[i] = xs[i + 1] - xs[i];
    for (let i = 1; i < n - 1; i++) al[i] = 3 / h[i] * (ys[i + 1] - ys[i]) - 3 / h[i - 1] * (ys[i] - ys[i - 1]);
    l[0] = 1;
    for (let i = 1; i < n - 1; i++) {
      l[i] = 2 * (xs[i + 1] - xs[i - 1]) - h[i - 1] * mu[i - 1];
      mu[i] = h[i] / l[i];
      z[i] = (al[i] - h[i - 1] * z[i - 1]) / l[i];
    }
    l[n - 1] = 1;
    for (let j = n - 2; j >= 0; j--) {
      c[j] = z[j] - mu[j] * c[j + 1];
      b[j] = (ys[j + 1] - ys[j]) / h[j] - h[j] * (c[j + 1] + 2 * c[j]) / 3;
      d[j] = (c[j + 1] - c[j]) / (3 * h[j]);
    }
    return (xq) => {
      const out = new Float64Array(xq.length);
      for (let k = 0; k < xq.length; k++) {
        const v = xq[k];
        let i;
        if (v <= xs[0]) { // lineární extrapolace
          out[k] = ys[0] + b[0] * (v - xs[0]); continue;
        }
        if (v >= xs[n - 1]) {
          const hh = h[n - 2];
          const slope = b[n - 2] + 2 * c[n - 2] * hh + 3 * d[n - 2] * hh * hh;
          out[k] = ys[n - 1] + slope * (v - xs[n - 1]); continue;
        }
        i = M.lowerBound(xs, v) - 1;
        const t = v - xs[i];
        out[k] = ys[i] + b[i] * t + c[i] * t * t + d[i] * t * t * t;
      }
      return out;
    };
  };

  /** PCHIP (Fritsch–Carlson) – monotónní kubická interpolace bez překmitů. */
  M.pchip = (xs, ys) => {
    const n = xs.length;
    if (n < 3) return (xq) => M.interpLinear(xs, ys, xq);
    const h = new Float64Array(n - 1), del = new Float64Array(n - 1), m = new Float64Array(n);
    for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; del[i] = (ys[i + 1] - ys[i]) / h[i]; }
    for (let i = 1; i < n - 1; i++) {
      if (del[i - 1] * del[i] <= 0) m[i] = 0;
      else {
        const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
        m[i] = (w1 + w2) / (w1 / del[i - 1] + w2 / del[i]);
      }
    }
    const endSlope = (h0, h1, d0, d1) => {
      let s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
      if (Math.sign(s) !== Math.sign(d0)) s = 0;
      else if (Math.sign(d0) !== Math.sign(d1) && Math.abs(s) > Math.abs(3 * d0)) s = 3 * d0;
      return s;
    };
    m[0] = endSlope(h[0], h[1], del[0], del[1]);
    m[n - 1] = endSlope(h[n - 2], h[n - 3], del[n - 2], del[n - 3]);
    return (xq) => {
      const out = new Float64Array(xq.length);
      for (let k = 0; k < xq.length; k++) {
        const v = xq[k];
        if (v <= xs[0]) { out[k] = ys[0] + m[0] * (v - xs[0]); continue; }
        if (v >= xs[n - 1]) { out[k] = ys[n - 1] + m[n - 1] * (v - xs[n - 1]); continue; }
        const i = M.lowerBound(xs, v) - 1;
        const t = (v - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
        out[k] = (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
      }
      return out;
    };
  };

  /** Interpolace kotevními body danou metodou: 'linear' | 'spline' | 'pchip'. */
  M.interpolator = (xs, ys, method) => {
    if (method === 'spline') return M.naturalSpline(xs, ys);
    if (method === 'pchip') return M.pchip(xs, ys);
    return (xq) => M.interpLinear(xs, ys, xq);
  };

  // ---------- lineární algebra ----------
  /** Řeší A x = b (A: pole řádků), Gaussova eliminace s částečnou pivotací. Vrací null při singularitě. */
  M.solve = (A, b) => {
    const n = b.length;
    const a = A.map((r) => Float64Array.from(r)), x = Float64Array.from(b);
    for (let c = 0; c < n; c++) {
      let p = c, best = Math.abs(a[c][c]);
      for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > best) { best = Math.abs(a[r][c]); p = r; }
      if (best < 1e-300) return null;
      if (p !== c) { [a[p], a[c]] = [a[c], a[p]]; [x[p], x[c]] = [x[c], x[p]]; }
      for (let r = c + 1; r < n; r++) {
        const f = a[r][c] / a[c][c];
        if (f === 0) continue;
        for (let k = c; k < n; k++) a[r][k] -= f * a[c][k];
        x[r] -= f * x[c];
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      let s = x[r];
      for (let k = r + 1; k < n; k++) s -= a[r][k] * x[k];
      x[r] = s / a[r][r];
    }
    return x;
  };
  /** Inverze matice (Gauss–Jordan). null při singularitě. */
  M.invert = (A) => {
    const n = A.length;
    const a = A.map((r, i) => { const row = new Float64Array(2 * n); row.set(r); row[n + i] = 1; return row; });
    for (let c = 0; c < n; c++) {
      let p = c, best = Math.abs(a[c][c]);
      for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > best) { best = Math.abs(a[r][c]); p = r; }
      if (best < 1e-300) return null;
      [a[p], a[c]] = [a[c], a[p]];
      const piv = a[c][c];
      for (let k = 0; k < 2 * n; k++) a[c][k] /= piv;
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = a[r][c];
        if (f === 0) continue;
        for (let k = 0; k < 2 * n; k++) a[r][k] -= f * a[c][k];
      }
    }
    return a.map((row) => Array.from(row.subarray(n)));
  };

  /** Polynomiální regrese (vážená). Vrací funkci f(xq). x se škáluje na <-1,1> kvůli stabilitě. */
  M.polyfit = (x, y, deg, w) => {
    const n = x.length;
    const [mn, mx] = M.minmax(x);
    const c0 = (mx + mn) / 2, s0 = (mx - mn) / 2 || 1;
    const m = deg + 1;
    const ATA = Array.from({ length: m }, () => new Float64Array(m)), ATb = new Float64Array(m);
    const pw = new Float64Array(m);
    for (let i = 0; i < n; i++) {
      const t = (x[i] - c0) / s0, wi = w ? w[i] : 1;
      if (!wi) continue;
      pw[0] = 1; for (let k = 1; k < m; k++) pw[k] = pw[k - 1] * t;
      for (let r = 0; r < m; r++) {
        ATb[r] += wi * pw[r] * y[i];
        for (let c = r; c < m; c++) ATA[r][c] += wi * pw[r] * pw[c];
      }
    }
    for (let r = 0; r < m; r++) for (let c = 0; c < r; c++) ATA[r][c] = ATA[c][r];
    const coef = M.solve(ATA, ATb) || new Float64Array(m);
    return (xq) => {
      const out = new Float64Array(xq.length);
      for (let i = 0; i < xq.length; i++) {
        const t = (xq[i] - c0) / s0;
        let v = 0; for (let k = m - 1; k >= 0; k--) v = v * t + coef[k];
        out[i] = v;
      }
      return out;
    };
  };

  /** Řešič symetrické pětidiagonální soustavy (diag a, 1. vedlejší b, 2. vedlejší c) – banded Cholesky. */
  M.solvePenta = (a, b, c, r) => {
    const n = a.length;
    const l0 = new Float64Array(n), l1 = new Float64Array(n), l2 = new Float64Array(n), z = new Float64Array(n), x = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = a[i];
      if (i >= 1) s -= l1[i - 1] * l1[i - 1];
      if (i >= 2) s -= l2[i - 2] * l2[i - 2];
      l0[i] = Math.sqrt(Math.max(s, 1e-300));
      if (i + 1 < n) l1[i] = (b[i] - (i >= 1 ? l2[i - 1] * l1[i - 1] : 0)) / l0[i];
      if (i + 2 < n) l2[i] = c[i] / l0[i];
    }
    for (let i = 0; i < n; i++) {
      let s = r[i];
      if (i >= 1) s -= l1[i - 1] * z[i - 1];
      if (i >= 2) s -= l2[i - 2] * z[i - 2];
      z[i] = s / l0[i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = z[i];
      if (i + 1 < n) s -= l1[i] * x[i + 1];
      if (i + 2 < n) s -= l2[i] * x[i + 2];
      x[i] = s / l0[i];
    }
    return x;
  };

  // ---------- statistika ----------
  M.lnGamma = (z) => {
    const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let x = z, y = z, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (let j = 0; j < 6; j++) ser += g[j] / ++y;
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  };
  const betacf = (a, b, x) => {
    const MAXIT = 300, EPS = 3e-14, FPMIN = 1e-300;
    let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d; let h = d;
    for (let m = 1; m <= MAXIT; m++) {
      const m2 = 2 * m;
      let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; const del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  };
  M.incBeta = (a, b, x) => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    const bt = Math.exp(M.lnGamma(a + b) - M.lnGamma(a) - M.lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
  };
  /** Distribuční funkce Studentova t. */
  M.tCDF = (t, df) => {
    const x = df / (df + t * t);
    const p = 0.5 * M.incBeta(df / 2, 0.5, x);
    return t >= 0 ? 1 - p : p;
  };
  /** Kvantil Studentova t (bisekce). */
  M.tInv = (p, df) => {
    if (!(df > 0)) return NaN;
    let lo = -1e3, hi = 1e3;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (M.tCDF(mid, df) < p) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  };

  // ---------- osa a formátování ----------
  M.niceStep = (range, target) => {
    const raw = range / Math.max(1, target);
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    const nf = f < 1.5 ? 1 : f < 2.25 ? 2 : f < 3.5 ? 2.5 : f < 7.5 ? 5 : 10;
    return nf * p;
  };
  M.ticks = (a, b, target) => {
    if (!(b > a)) return { ticks: [a], step: 1, minor: [] };
    const step = M.niceStep(b - a, target);
    const start = Math.ceil(a / step - 1e-9) * step;
    const ticks = [];
    for (let v = start; v <= b + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    // vedlejší dílky
    const m = String(step / Math.pow(10, Math.floor(Math.log10(step)))).startsWith('2') && !String(step).includes('.5') ? 4 : 5;
    const mstep = step / m;
    const minor = [];
    const ms = Math.ceil(a / mstep - 1e-9) * mstep;
    for (let v = ms; v <= b + mstep * 1e-9; v += mstep) minor.push(v);
    return { ticks, step, minor };
  };
  M.decimalsFor = (step) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + (String(step).includes('2.5') ? 1 : 0));
  /** Rozumné formátování čísla. */
  M.fmt = (v, digits = 4) => {
    if (v === null || v === undefined || Number.isNaN(v)) return '–';
    if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
    const a = Math.abs(v);
    if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(Math.max(1, digits - 1));
    return Number(v.toPrecision(digits)).toString();
  };
  M.fmtFixed = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : '–');

  // ---------- jednotky ----------
  SS.units = {
    x: {
      'cm-1': { cs: 'Vlnočet (cm⁻¹)', en: 'Wavenumber (cm⁻¹)', short: 'cm⁻¹', reverse: true },
      'raman': { cs: 'Ramanův posun (cm⁻¹)', en: 'Raman shift (cm⁻¹)', short: 'cm⁻¹', reverse: false },
      'nm': { cs: 'Vlnová délka (nm)', en: 'Wavelength (nm)', short: 'nm', reverse: false },
      'um': { cs: 'Vlnová délka (µm)', en: 'Wavelength (µm)', short: 'µm', reverse: false },
      'eV': { cs: 'Energie (eV)', en: 'Energy (eV)', short: 'eV', reverse: false },
      '2theta': { cs: '2θ (°)', en: '2θ (°)', short: '°', reverse: false },
      'ppm': { cs: 'Chemický posun (ppm)', en: 'Chemical shift (ppm)', short: 'ppm', reverse: true },
      's': { cs: 'Čas (s)', en: 'Time (s)', short: 's', reverse: false },
      'min': { cs: 'Čas (min)', en: 'Time (min)', short: 'min', reverse: false },
      'arb': { cs: 'x', en: 'x', short: '', reverse: false },
    },
    y: {
      'A': { cs: 'Absorbance', en: 'Absorbance' },
      'T': { cs: 'Transmitance', en: 'Transmittance' },
      '%T': { cs: 'Transmitance (%)', en: 'Transmittance (%)' },
      'R': { cs: 'Reflektance', en: 'Reflectance' },
      '%R': { cs: 'Reflektance (%)', en: 'Reflectance (%)' },
      'KM': { cs: 'Kubelka–Munk', en: 'Kubelka–Munk' },
      'logR': { cs: 'log(1/R)', en: 'log(1/R)' },
      'counts': { cs: 'Intenzita (counts)', en: 'Intensity (counts)' },
      'au': { cs: 'Intenzita (a.u.)', en: 'Intensity (a.u.)' },
      'eps': { cs: 'ε (l·mol⁻¹·cm⁻¹)', en: 'ε (L·mol⁻¹·cm⁻¹)' },
      'deriv': { cs: 'Derivace', en: 'Derivative' },
    },
  };
  /** Je jednotka typu „píky dolů“ (transmitance)? */
  SS.isDipUnit = (yu) => yu === 'T' || yu === '%T' || yu === 'R' || yu === '%R';

  SS.palette = ['#1f4e9c', '#c0392b', '#2e8b57', '#8e44ad', '#d68910', '#17a2b8', '#e67e22', '#34495e', '#d63384', '#6c757d', '#2c7a2c', '#7b3f00'];

  let _id = 1;
  SS.uid = () => 'id' + (Date.now().toString(36)) + (_id++).toString(36);

  /** Vytvoří objekt spektra. */
  SS.makeSpectrum = (o) => {
    const s = {
      id: o.id || SS.uid(),
      name: o.name || 'Spektrum',
      x: o.x instanceof Float64Array ? o.x : Float64Array.from(o.x),
      y: o.y instanceof Float64Array ? o.y : Float64Array.from(o.y),
      sigma: o.sigma ? (o.sigma instanceof Float64Array ? o.sigma : Float64Array.from(o.sigma)) : null,
      xUnit: o.xUnit || 'arb',
      yUnit: o.yUnit || 'au',
      color: o.color || null,
      lineWidth: o.lineWidth || null,
      visible: o.visible !== false,
      meta: o.meta || {},
      history: o.history || [],
      steps: o.steps || [],
      // počet položek historie, které nejsou přehratelnými kroky (např. zděděné od zdrojového spektra); null = recept nelze přehrát
      histBase: Number.isInteger(o.histBase) ? o.histBase : (!o.original ? (o.history || []).length : ((o.history || []).length === (o.steps || []).filter((q) => !q.off).length ? 0 : null)),
      peaks: o.peaks || [],
      source: o.source || '',
      acqTime: o.acqTime ?? null, // čas měření (ms od 1970), pokud ho soubor obsahuje
      seriesX: o.seriesX ?? null, // hodnota pro sérii (koncentrace / čas)
    };
    // vždy vzestupně podle x
    let sorted = true;
    for (let i = 1; i < s.x.length; i++) if (!(s.x[i] > s.x[i - 1])) { sorted = false; break; }
    if (!sorted) {
      const r = M.sortXY(s.x, s.y, s.sigma);
      s.x = r.x; s.y = r.y; if (s.sigma) s.sigma = r.e;
    }
    if (!o.original) s.original = { x: s.x.slice(), y: s.y.slice(), xUnit: s.xUnit, yUnit: s.yUnit };
    else s.original = o.original;
    return s;
  };
})(typeof window !== 'undefined' ? window : globalThis);
