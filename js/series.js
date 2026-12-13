/* Spektra – série spekter: měřená veličina, kalibrace (Lambert–Beer) a kinetika. */
(function (root) {
  'use strict';
  const SS = root.SS, M = SS.math, P = SS.proc;

  /** Studentovo t (oboustranné 95 %) pro df stupňů volnosti. */
  const t95 = (df) => {
    const T = [0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086];
    if (df < 1) return NaN; if (df <= 20) return T[df]; if (df <= 30) return 2.042 + (30 - df) * 0.0044; return 1.96 + 2.4 / df;
  };

  /**
   * Měřená veličina ze spektra.
   * m = {kind: 'at' | 'max' | 'height' | 'area', a, b, dips}
   *  at     – hodnota v bodě a (interpolace)
   *  max    – extrém v rozsahu a–b (maximum, u %T minimum)
   *  height – výška extrému nad spojnicí okrajů a–b (lokální baseline)
   *  area   – plocha v a–b nad spojnicí okrajů
   */
  const measure = (s, m) => {
    const x = s.x, y = s.y, n = x.length;
    const lo = Math.min(m.a, m.b ?? m.a), hi = Math.max(m.a, m.b ?? m.a);
    if (m.kind === 'at') { if (m.a < x[0] || m.a > x[n - 1]) return { v: NaN }; return { v: M.interpAt(x, y, m.a), x: m.a }; }
    if (lo < x[0] - 1e-9 || hi > x[n - 1] + 1e-9) return { v: NaN };
    const dips = m.dips != null ? m.dips : SS.isDipUnit(s.yUnit);
    const [i0, i1] = M.rangeIdx(x, lo, hi);
    if (i1 - i0 < 1) return { v: NaN };
    if (m.kind === 'area') return { v: P.integrate(x, y, lo, hi, m.base || 'linear').area };
    let bi = i0;
    for (let i = i0; i < i1; i++) if (dips ? y[i] < y[bi] : y[i] > y[bi]) bi = i;
    const r = P.refinePeak(x, dips ? y.map((v) => -v) : y, bi);
    const ye = dips ? -r.y : r.y;
    if (m.kind === 'max') return { v: ye, x: r.x };
    const ya = M.interpAt(x, y, lo), yb = M.interpAt(x, y, hi);
    const base = ya + (yb - ya) * (r.x - lo) / (hi - lo || 1);
    return { v: dips ? base - ye : ye - base, x: r.x };
  };

  /** Lineární regrese y = k·x + q (origin: q = 0). Vrací parametry, chyby, R², s_y, LOD/LOQ. */
  const linfit = (xs, ys, opt = {}) => {
    const n = xs.length; if (n < (opt.origin ? 1 : 2)) return null;
    let k, q = 0, sk, sq = 0, df;
    const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    if (opt.origin) {
      const sxx = xs.reduce((a, x) => a + x * x, 0), sxy = xs.reduce((a, x, i) => a + x * ys[i], 0);
      k = sxy / sxx; df = n - 1;
    } else {
      let sxx = 0, sxy = 0; for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
      k = sxy / sxx; q = my - k * mx; df = n - 2;
    }
    const res = ys.map((y, i) => y - (k * xs[i] + q));
    const sse = res.reduce((a, r) => a + r * r, 0);
    const sy = df > 0 ? Math.sqrt(sse / df) : NaN;
    const sxxc = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    if (opt.origin) { sk = sy / Math.sqrt(xs.reduce((a, x) => a + x * x, 0)); }
    else { sk = sy / Math.sqrt(sxxc); sq = sy * Math.sqrt(1 / n + mx * mx / sxxc); }
    const sst = opt.origin ? ys.reduce((a, y) => a + y * y, 0) : ys.reduce((a, y) => a + (y - my) ** 2, 0);
    const R2 = 1 - sse / sst;
    const t = t95(df);
    return {
      k, q, sk, sq, n, df, sy, R2, res, mx, my, sxx: sxxc, t,
      ciK: t * sk, ciQ: t * sq,
      LOD: 3.3 * sy / Math.abs(k), LOQ: 10 * sy / Math.abs(k),
      /** Inverzní predikce x z naměřeného y (m opakování), s 95% intervalem. */
      predict(yv, m = 1) {
        const x0 = (yv - q) / k;
        const sx0 = (sy / Math.abs(k)) * Math.sqrt(1 / m + (opt.origin ? 0 : 1 / n) + ((yv - my) ** 2) / (k * k * (opt.origin ? xs.reduce((a, x) => a + x * x, 0) : sxxc)));
        return { x: x0, s: sx0, ci: t * sx0 };
      },
    };
  };

  /**
   * Kinetika: model 'first' y = y∞ + (y0 − y∞)·e^(−k t), 'zero' y = y0 + v t,
   * 'second' (pro úbytek A: 1/(y − y∞) lineární v t) → y = y∞ + Δ/(1 + Δ·k·t).
   * Nelineární modely: pro dané k je model lineární v (y∞, Δ) → 1D hledání k na log škále.
   */
  const kinfit = (ts, ys, model) => {
    const n = ts.length;
    if (model === 'zero') {
      const r = linfit(ts, ys); if (!r) return null;
      return { model, k: r.k, sk: r.sk, y0: r.q, R2: r.R2, sy: r.sy, f: (t) => r.q + r.k * t, txt: `y = y₀ + v·t` };
    }
    if (n < 4) return null;
    const basis = (k, t) => (model === 'first' ? Math.exp(-k * t) : 1 / (1 + k * t));
    // pro dané k: y = a + c·g(t) → lineární MNČ
    const solve = (k) => {
      const g = ts.map((t) => basis(k, t));
      const r = linfit(g, ys); if (!r) return null;
      const sse = r.res.reduce((a, e) => a + e * e, 0);
      return { k, inf: r.q, amp: r.k, sse };
    };
    const tspan = Math.max(...ts) - Math.min(...ts) || 1;
    let best = null;
    for (let e = -4; e <= 3; e += 0.05) {
      const k = Math.pow(10, e) / tspan;
      const r = solve(k); if (r && Number.isFinite(r.sse) && (!best || r.sse < best.sse)) best = r;
    }
    if (!best) return null;
    // zpřesnění zlatým řezem kolem minima
    let a = Math.log(best.k) - 0.12, b = Math.log(best.k) + 0.12;
    const gr = (Math.sqrt(5) - 1) / 2;
    for (let it = 0; it < 60; it++) {
      const c = b - gr * (b - a), d = a + gr * (b - a);
      if (solve(Math.exp(c)).sse < solve(Math.exp(d)).sse) b = d; else a = c;
    }
    best = solve(Math.exp((a + b) / 2));
    const df = n - 3, s2 = best.sse / Math.max(1, df);
    // chyba k z křivosti SSE (d²SSE/dk² ≈ 2·J'J)
    const h = best.k * 1e-3;
    const d2 = (solve(best.k + h).sse - 2 * best.sse + solve(best.k - h).sse) / (h * h);
    const sk = d2 > 0 ? Math.sqrt(2 * s2 / d2) : NaN;
    const my = ys.reduce((p, y) => p + y, 0) / n;
    const sst = ys.reduce((p, y) => p + (y - my) ** 2, 0);
    // druhý řád: y = y∞ + Δ/(1 + k' t), k' = k₂·Δ → k₂ = k'/Δ
    const out = { model, k: best.k, sk, yInf: best.inf, y0: best.inf + best.amp, R2: 1 - best.sse / sst, sy: Math.sqrt(s2), f: (t) => best.inf + best.amp * basis(best.k, t) };
    if (model === 'first') { out.half = Math.LN2 / best.k; out.txt = 'y = y∞ + (y₀ − y∞)·e^(−k·t)'; }
    else { out.k2 = best.k / best.amp; out.sk2 = sk / Math.abs(best.amp); out.half = 1 / best.k; out.txt = 'y = y∞ + Δ/(1 + k′·t),  k₂ = k′/Δ'; }
    return out;
  };

  /** Číslo z názvu spektra (koncentrace, čas): preferuje číslo s jednotkou. */
  const numberFromName = (name, mode) => {
    const s = String(name).replace(/(\d),(\d)/g, '$1.$2');
    const units = mode === 'kin' ? '(?:min|s|sec|h|hod)\\b' : mode === 'calib' ? '(?:mmol|µmol|umol|mol|mM|µM|uM|nM|M|mg|µg|ug|g\\/l|ppm|ppb|%)(?![a-z])' : '(?:mmol|µmol|umol|mol|mM|µM|uM|nM|M|mg|µg|ug|g\\/l|ppm|ppb|%|min|s|sec|h|hod)(?![a-z])';
    const withUnit = s.match(new RegExp('(\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?)\\s*' + units, 'i'));
    if (withUnit) return parseFloat(withUnit[1]);
    // „t=15“, „c = 0.2“, „std 0.5“, „kal 3“ – číslo za klíčovým slovem
    const kw = mode === 'kin' ? '(?:t|čas|time)' : '(?:c|conc|std|standard|kal|cal|st)';
    const k = s.match(new RegExp('(?:^|[^a-z])' + kw + '\\s*[=_:\\-]?\\s*(\\d+(?:\\.\\d+)?)', 'i'));
    if (k) return parseFloat(k[1]);
    // vzorky / neznámé nikdy nebrat
    if (/vzor|sample|unk|nezn|blank|slep/i.test(s)) return NaN;
    if (mode) return NaN;
    const all = s.match(/\d+(?:\.\d+)?/g);
    return all ? parseFloat(all[all.length - 1]) : NaN;
  };

  SS.series = { measure, linfit, kinfit, numberFromName, t95 };
})(typeof window !== 'undefined' ? window : globalThis);
