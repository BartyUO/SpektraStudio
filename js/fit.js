/* Spektra – fitování píků.
 * Profily: Gauss, Lorentz, pseudo-Voigt, Voigt (Faddeeva, Humlíček W4).
 * Vícepíkový fit s polynomiálním pozadím, Levenberg–Marquardt s mezemi,
 * kovarianční matice, směrodatné chyby, 95% intervaly spolehlivosti, plochy a jejich chyby. */
(function (G) {
  'use strict';
  const SS = G.SS = G.SS || {};
  const M = SS.math;
  const F = SS.fit = {};
  const LN2 = Math.LN2, SQ = Math.sqrt;
  const G_AREA = SQ(Math.PI / (4 * LN2)); // plocha Gausse = h·w·G_AREA

  // ---------- Faddeeva w(z), Im z ≥ 0 – Humlíček (1982) W4 ----------
  function cmul(a, b, c, d) { return [a * c - b * d, a * d + b * c]; }
  function cdiv(a, b, c, d) { const den = c * c + d * d; return [(a * c + b * d) / den, (b * c - a * d) / den]; }
  /** Vrací reálnou část w(x + i y). */
  F.faddeevaRe = (x, y) => {
    const tr = y, ti = -x; // t = y - i x
    const s = Math.abs(x) + y;
    if (s >= 15) {
      // w = t·0.5641896/(0.5 + t²)
      const [t2r, t2i] = cmul(tr, ti, tr, ti);
      const [nr, ni] = [tr * 0.5641896, ti * 0.5641896];
      return cdiv(nr, ni, 0.5 + t2r, t2i)[0];
    }
    if (s >= 5.5) {
      const [ur, ui] = cmul(tr, ti, tr, ti);
      const [ar, ai] = cmul(tr, ti, 1.410474 + ur * 0.5641896, ui * 0.5641896);
      const [b1r, b1i] = [3 + ur, ui];
      const [b2r, b2i] = cmul(ur, ui, b1r, b1i);
      return cdiv(ar, ai, 0.75 + b2r, b2i)[0];
    }
    if (y >= 0.195 * Math.abs(x) - 0.176) {
      // racionální aproximace
      let nr = 0.5642236, ni = 0;
      for (const c of [3.778987, 11.96482, 20.20933, 16.4955]) { [nr, ni] = cmul(nr, ni, tr, ti); nr += c; }
      let dr = 1, di = 0;
      for (const c of [6.699398, 21.69274, 39.27121, 38.82363, 16.4955]) { [dr, di] = cmul(dr, di, tr, ti); dr += c; }
      return cdiv(nr, ni, dr, di)[0];
    }
    const [ur, ui] = cmul(tr, ti, tr, ti);
    // čitatel: 36183.31 - u(3321.9905 - u(1540.787 - u(219.0313 - u(35.76683 - u(1.320522 - u·0.56419)))))
    let pr = 0.56419, pi = 0;
    for (const c of [1.320522, 35.76683, 219.0313, 1540.787, 3321.9905, 36183.31]) { const [mr, mi] = cmul(ur, ui, pr, pi); pr = c - mr; pi = -mi; }
    let qr = 1, qi = 0;
    for (const c of [1.841439, 61.57037, 364.2191, 2186.181, 9022.228, 24322.84, 32066.6]) { const [mr, mi] = cmul(ur, ui, qr, qi); qr = c - mr; qi = -mi; }
    const [fr, fi] = cmul(tr, ti, ...cdiv(pr, pi, qr, qi));
    const e = Math.exp(ur);
    return e * Math.cos(ui) - fr;
  };

  // ---------- profily (parametrizace: střed c, výška h, FWHM w) ----------
  F.shapes = {
    gauss: { label: 'Gauss', params: ['c', 'h', 'w'] },
    lorentz: { label: 'Lorentz', params: ['c', 'h', 'w'] },
    pv: { label: 'Pseudo-Voigt', params: ['c', 'h', 'w', 'eta'] },
    voigt: { label: 'Voigt', params: ['c', 'h', 'w', 'wL'] }, // w = Gaussova FWHM, wL = Lorentzova FWHM
  };
  F.paramLabels = { c: 'Poloha', h: 'Výška', w: 'FWHM', eta: 'η (podíl L)', wL: 'FWHM (L)' };

  /** Vyhodnotí jeden pík do pole out (přičítá). */
  F.addPeak = (shape, p, x, out, sign = 1) => {
    const n = x.length;
    const c = p.c, h = p.h, w = Math.max(p.w, 1e-12);
    if (shape === 'gauss') {
      const k = 4 * LN2 / (w * w);
      for (let i = 0; i < n; i++) { const d = x[i] - c; out[i] += sign * h * Math.exp(-k * d * d); }
    } else if (shape === 'lorentz') {
      const k = 4 / (w * w);
      for (let i = 0; i < n; i++) { const d = x[i] - c; out[i] += sign * h / (1 + k * d * d); }
    } else if (shape === 'pv') {
      const eta = M.clamp(p.eta, 0, 1), kg = 4 * LN2 / (w * w), kl = 4 / (w * w);
      for (let i = 0; i < n; i++) { const d = x[i] - c, d2 = d * d; out[i] += sign * h * (eta / (1 + kl * d2) + (1 - eta) * Math.exp(-kg * d2)); }
    } else if (shape === 'voigt') {
      const sig = w / (2 * SQ(2 * LN2)), gam = Math.max(p.wL, 1e-12) / 2;
      const s2 = sig * SQ(2), yv = gam / s2;
      const norm = F.faddeevaRe(0, yv);
      for (let i = 0; i < n; i++) out[i] += sign * h * F.faddeevaRe((x[i] - c) / s2, yv) / norm;
    }
    return out;
  };
  /** FWHM píku (u Voigtu aproximace Olivero–Longbothum). */
  F.fwhm = (shape, p) => {
    if (shape === 'voigt') { const fl = p.wL, fg = p.w; return 0.5346 * fl + SQ(0.2166 * fl * fl + fg * fg); }
    return p.w;
  };
  /** Plocha píku. */
  F.area = (shape, p) => {
    const h = p.h, w = p.w;
    if (shape === 'gauss') return h * w * G_AREA;
    if (shape === 'lorentz') return h * Math.PI * w / 2;
    if (shape === 'pv') { const e = M.clamp(p.eta, 0, 1); return h * (e * Math.PI * w / 2 + (1 - e) * w * G_AREA); }
    if (shape === 'voigt') {
      const sig = w / (2 * SQ(2 * LN2)), gam = Math.max(p.wL, 1e-12) / 2;
      return h * sig * SQ(2 * Math.PI) / F.faddeevaRe(0, gam / (sig * SQ(2)));
    }
    return NaN;
  };

  // ---------- model ----------
  /** Sestaví seznam parametrů z modelu.
   * model: { peaks: [{shape, c, h, w, eta, wL, fix:{c,h,w,eta,wL}}], bg: {type:'none'|'const'|'linear'|'quad', b:[...], fix:[...]}, range:[a,b] } */
  F.buildParams = (model, x) => {
    const params = [];
    const [a, b] = model.range;
    const span = Math.abs(b - a) || 1;
    const dx = x.length > 1 ? Math.abs(x[x.length - 1] - x[0]) / (x.length - 1) : span / 100;
    model.peaks.forEach((pk, k) => {
      const names = F.shapes[pk.shape].params;
      for (const nm of names) {
        if (model.shareW && k > 0 && nm === 'w') continue; // sdílená šířka
        let lo = -Infinity, hi = Infinity;
        if (nm === 'c') { lo = Math.min(a, b) - 0.1 * span; hi = Math.max(a, b) + 0.1 * span; }
        if (nm === 'h') { if (pk.h >= 0) lo = 0; else hi = 0; }
        if (nm === 'w' || nm === 'wL') { lo = nm === 'wL' ? 1e-6 * dx : 0.3 * dx; hi = 1.2 * span; }
        if (nm === 'eta') { lo = 0; hi = 1; }
        if (pk.bounds && pk.bounds[nm]) { if (Number.isFinite(pk.bounds[nm][0])) lo = pk.bounds[nm][0]; if (Number.isFinite(pk.bounds[nm][1])) hi = pk.bounds[nm][1]; }
        let v = pk[nm];
        if (!Number.isFinite(v)) v = nm === 'eta' ? 0.5 : nm === 'wL' ? pk.w * 0.5 : 0;
        v = M.clamp(v, lo, hi);
        params.push({ peak: k, key: nm, value: v, fixed: !!(pk.fix && pk.fix[nm]), lo, hi });
      }
    });
    const nb = { none: 0, const: 1, linear: 2, quad: 3 }[model.bg.type] || 0;
    for (let j = 0; j < nb; j++) params.push({ peak: -1, key: 'b' + j, value: (model.bg.b && Number.isFinite(model.bg.b[j])) ? model.bg.b[j] : 0, fixed: !!(model.bg.fix && model.bg.fix[j]), lo: -Infinity, hi: Infinity });
    return params;
  };

  /** Vyhodnotí model pro hodnoty parametrů. Vrací {total, comps[], bg}. */
  F.evaluate = (model, params, values, x, withComps = false) => {
    const n = x.length;
    const total = new Float64Array(n), bg = new Float64Array(n);
    const xc = (model.range[0] + model.range[1]) / 2;
    const comps = [];
    const pk = model.peaks.map(() => ({}));
    params.forEach((p, i) => { if (p.peak >= 0) pk[p.peak][p.key] = values[i]; });
    if (model.shareW) for (let k = 1; k < pk.length; k++) pk[k].w = pk[0].w;
    const bcoef = [];
    params.forEach((p, i) => { if (p.peak < 0) bcoef[+p.key.slice(1)] = values[i]; });
    if (bcoef.length) for (let i = 0; i < n; i++) { const t = x[i] - xc; let v = 0; for (let j = bcoef.length - 1; j >= 0; j--) v = v * t + bcoef[j]; bg[i] = v; total[i] = v; }
    model.peaks.forEach((m, k) => {
      if (withComps) { const c = new Float64Array(n); F.addPeak(m.shape, pk[k], x, c); comps.push(c); for (let i = 0; i < n; i++) total[i] += c[i]; }
      else F.addPeak(m.shape, pk[k], x, total);
    });
    return { total, comps, bg, peakVals: pk, bcoef };
  };

  // ---------- Levenberg–Marquardt ----------
  /** Provede fit. data: {x, y, sigma?}; opt: {maxIter, useWeights}. Vrací výsledek se statistikou. */
  F.run = (model, data, opt = {}) => {
    const [a, b] = model.range;
    const [i0, i1] = M.rangeIdx(data.x, a, b);
    const x = data.x.slice(i0, i1), y = data.y.slice(i0, i1);
    const n = x.length;
    const params = F.buildParams(model, x);
    const free = params.map((p, i) => (p.fixed ? -1 : i)).filter((i) => i >= 0);
    const np = free.length;
    if (n <= np) throw new Error(`Málo bodů (${n}) pro ${np} volných parametrů – rozšiřte rozsah nebo ubírejte píky.`);
    let wts = null;
    if (opt.useWeights && data.sigma) {
      const s = data.sigma.slice(i0, i1);
      const med = M.median(s.filter((v) => v > 0)) || 1;
      wts = s.map((v) => (Number.isFinite(v) && v > 0 ? 1 / (v * v) : 1 / (med * med)));
    }
    const vals = params.map((p) => p.value);
    const resid = (v) => { const m = F.evaluate(model, params, v, x).total; const r = new Float64Array(n); for (let i = 0; i < n; i++) r[i] = (y[i] - m[i]) * (wts ? Math.sqrt(wts[i]) : 1); return r; };
    const ss = (r) => { let s = 0; for (let i = 0; i < n; i++) s += r[i] * r[i]; return s; };
    const clampV = (v) => { params.forEach((p, i) => { v[i] = M.clamp(v[i], p.lo, p.hi); }); return v; };
    const [ymin, ymax] = M.minmax(y);
    const yscale = (ymax - ymin) || 1, xscale = Math.abs(b - a) || 1;
    const stepFor = (i) => {
      const p = params[i];
      const typ = p.key === 'c' || p.key === 'w' || p.key === 'wL' ? xscale * 1e-3 : p.key === 'h' || p.key === 'b0' ? yscale * 1e-3 : p.key === 'eta' ? 1e-3 : Math.max(1e-8, Math.abs(p.value) * 1e-3 + 1e-9);
      return Math.max(Math.abs(vals[i]) * 1e-6, typ * 1e-3);
    };
    const jacobian = (v, r0) => {
      const J = Array.from({ length: np }, () => new Float64Array(n));
      for (let k = 0; k < np; k++) {
        const i = free[k];
        const h = stepFor(i);
        const vp = v.slice(), vm = v.slice();
        vp[i] = v[i] + h; vm[i] = v[i] - h;
        // u mezí jednostranná diference
        let rp, rm, den;
        if (vm[i] < params[i].lo) { rp = resid(vp); rm = r0; den = h; }
        else if (vp[i] > params[i].hi) { rp = r0; rm = resid(vm); den = h; }
        else { rp = resid(vp); rm = resid(vm); den = 2 * h; }
        for (let q = 0; q < n; q++) J[k][q] = -(rp[q] - rm[q]) / den; // derivace modelu (r = y - f)
      }
      return J;
    };
    let r = resid(vals), chi2 = ss(r);
    let lambda = 1e-3, iter = 0, converged = false;
    const maxIter = opt.maxIter || 300;
    const tStart = Date.now(); let stopped = false;
    let J;
    for (; iter < maxIter; iter++) {
      if (opt.timeLimit && Date.now() - tStart > opt.timeLimit) { stopped = true; break; }
      J = jacobian(vals, r);
      const A = Array.from({ length: np }, () => new Float64Array(np)), g = new Float64Array(np);
      for (let p = 0; p < np; p++) {
        for (let q = 0; q < n; q++) g[p] += J[p][q] * r[q];
        for (let s = p; s < np; s++) { let t = 0; const Jp = J[p], Js = J[s]; for (let q = 0; q < n; q++) t += Jp[q] * Js[q]; A[p][s] = t; A[s][p] = t; }
      }
      let improved = false;
      for (let tries = 0; tries < 30; tries++) {
        const Aa = A.map((row, p) => { const rr = Array.from(row); rr[p] += lambda * (row[p] || 1e-12) + 1e-15; return rr; });
        const d = M.solve(Aa, g);
        if (!d) { lambda *= 10; continue; }
        const nv = vals.slice();
        for (let k = 0; k < np; k++) nv[free[k]] += d[k];
        clampV(nv);
        const nr = resid(nv), nchi = ss(nr);
        if (Number.isFinite(nchi) && nchi < chi2) {
          const rel = (chi2 - nchi) / (chi2 || 1);
          let maxStep = 0;
          for (let k = 0; k < np; k++) { const i = free[k]; maxStep = Math.max(maxStep, Math.abs(nv[i] - vals[i]) / (Math.abs(vals[i]) + stepFor(i) * 1e3)); }
          for (let i = 0; i < vals.length; i++) vals[i] = nv[i];
          r = nr; chi2 = nchi; lambda = Math.max(lambda / 7, 1e-12); improved = true;
          if (rel < 1e-10 || maxStep < 1e-9) converged = true;
          break;
        }
        lambda *= 8;
        if (lambda > 1e14) break;
      }
      if (!improved) { converged = true; break; }
      if (converged) break;
    }
    // ---- statistika ----
    J = jacobian(vals, r);
    const A = Array.from({ length: np }, () => new Array(np).fill(0));
    for (let p = 0; p < np; p++) for (let s = p; s < np; s++) { let t = 0; for (let q = 0; q < n; q++) t += J[p][q] * J[s][q]; A[p][s] = t; A[s][p] = t; }
    const dof = n - np;
    const redchi = chi2 / dof;
    const inv = M.invert(A);
    const cov = inv ? inv.map((row) => row.map((v) => v * redchi)) : null;
    const tval = M.tInv(0.975, dof);
    const ev = F.evaluate(model, params, vals, x, true);
    let ssr = 0, sst = 0; const ym = M.mean(y);
    for (let i = 0; i < n; i++) { ssr += (y[i] - ev.total[i]) ** 2; sst += (y[i] - ym) ** 2; }
    const R2 = sst > 0 ? 1 - ssr / sst : NaN;
    const out = { stopped,
      x, y, fitY: ev.total, comps: ev.comps, bg: ev.bg, resid: y.map((v, i) => v - ev.total[i]),
      params: params.map((p, i) => {
        const k = free.indexOf(i);
        const se = cov && k >= 0 && cov[k][k] >= 0 ? SQ(cov[k][k]) : (k >= 0 ? NaN : 0);
        return Object.assign({}, p, { value: vals[i], se, ci: Number.isFinite(se) ? tval * se : NaN });
      }),
      stats: {
        n, nfree: np, dof, chi2, redchi, R2, adjR2: 1 - (1 - R2) * (n - 1) / Math.max(1, dof - 0),
        rmse: SQ(ssr / n), aic: n * Math.log(chi2 / n) + 2 * np, bic: n * Math.log(chi2 / n) + np * Math.log(n),
        iter, converged, weighted: !!wts, t95: tval,
      },
      model: JSON.parse(JSON.stringify(model)),
    };
    // odvozené veličiny pro každý pík (plocha, FWHM) s chybou přes gradient
    const derived = (k, fn) => {
      const base = fn(ev.peakVals[k]);
      if (!cov) return { v: base, se: NaN };
      const g = new Float64Array(np);
      for (let q = 0; q < np; q++) {
        const i = free[q];
        if (params[i].peak !== k && !(model.shareW && params[i].key === 'w' && params[i].peak === 0)) continue;
        const h = stepFor(i);
        const pv = Object.assign({}, ev.peakVals[k]); pv[params[i].key] += h;
        const pm = Object.assign({}, ev.peakVals[k]); pm[params[i].key] -= h;
        g[q] = (fn(pv) - fn(pm)) / (2 * h);
      }
      let v = 0; for (let p = 0; p < np; p++) for (let s = 0; s < np; s++) v += g[p] * cov[p][s] * g[s];
      return { v: base, se: SQ(Math.max(0, v)) };
    };
    let totArea = 0;
    out.peaks = model.peaks.map((m, k) => {
      const ar = derived(k, (p) => F.area(m.shape, p));
      const fw = derived(k, (p) => F.fwhm(m.shape, p));
      totArea += Math.abs(ar.v);
      const pp = {}; const se = {};
      out.params.filter((p) => p.peak === k).forEach((p) => { pp[p.key] = p.value; se[p.key] = p.se; });
      if (model.shareW && k > 0) { const w0 = out.params.find((p) => p.peak === 0 && p.key === 'w'); if (w0) { pp.w = w0.value; se.w = w0.se; } }
      return { shape: m.shape, vals: pp, se, area: ar.v, areaSE: ar.se, fwhm: fw.v, fwhmSE: fw.se };
    });
    out.peaks.forEach((p) => { p.areaPct = totArea ? 100 * Math.abs(p.area) / totArea : NaN; });
    out.bgCoef = ev.bcoef;
    return out;
  };

  /**
   * Automatický fit: začne odhadnutými píky, pak opakovaně přidává pík tam, kde zbývá
   * největší strukturované reziduum, a ponechá ho jen pokud se zlepší BIC (penalizace za parametry).
   * Píky, jejichž výška není průkazná (|h| < 2·SE), odebere. Volitelně zkusí více profilů a vybere nejlepší.
   */
  F.autoFit = (model0, data, opt = {}) => {
    const P = SS.proc;
    const clone = (m) => JSON.parse(JSON.stringify(m));
    const writeBack = (m, r) => { r.peaks.forEach((p, k) => Object.assign(m.peaks[k], p.vals)); m.bg.b = r.bgCoef.slice(); return m; };
    const tryRun = (m, full) => { try { const r = F.run(m, data, full ? opt : Object.assign({}, opt, { maxIter: 60 })); return Number.isFinite(r.stats.bic) ? r : null; } catch (e) { return null; } };
    const dips = !!opt.dips;
    const sgn = dips ? -1 : 1;
    const [i0, i1] = M.rangeIdx(data.x, model0.range[0], model0.range[1]);
    const span = Math.abs(model0.range[1] - model0.range[0]) || 1;
    const dxs = Math.abs(M.typicalStep(data.x)) || span / 1000;
    /** Meze pro pík (jen pokud je nezadal uživatel): poloha ±2 šířky od místa nálezu, šířka 0,2–4× výchozí a max. ½ oblasti.
        Zabrání tomu, aby pík „ujel“ na místo jiného nebo se rozplizl v bouli přes celou oblast. */
    const guard = (pk) => {
      if (pk.bounds && pk.bounds.c && pk.bounds.w) return pk;
      const w0 = Math.max(Number.isFinite(pk.w) && pk.w > 0 ? pk.w : span / 10, 3 * dxs);
      pk.bounds = Object.assign({ c: [pk.c - Math.max(2 * w0, 4 * dxs), pk.c + Math.max(2 * w0, 4 * dxs)], w: [Math.max(0.2 * w0, 0.5 * dxs), Math.min(4 * w0, 0.5 * span)] }, pk.bounds || {});
      return pk;
    };
    const guardAll = (m) => { if (opt.guard !== false) m.peaks.forEach(guard); return m; };
    /** Boule = pík širší než 45 % oblasti, nebo (při ≥3 pících) víc než 5× širší než medián ostatních. */
    const humps = (res, m) => {
      const fw = res.peaks.map((p) => p.fwhm);
      return fw.map((f, k) => {
        if (!Number.isFinite(f) || (m && m.peaks[k] && m.peaks[k].broad)) return false;
        if (f > 0.45 * span) return true;
        const others = fw.filter((v, j) => j !== k && Number.isFinite(v) && v > 0);
        return others.length >= 2 && f > 5 * M.median(others);
      });
    };
    const nz = P.noiseProfile(data.y);
    const noise = M.median(Array.from(nz.subarray(i0, i1))) || 1e-12;
    let shapes = opt.shapes && opt.shapes.length ? opt.shapes : [null];
    const setShape = (m, shape) => { if (shape) m.peaks.forEach((p) => { if (p.shape !== shape) { if (shape === 'pv') p.eta = 0.5; if (shape === 'voigt') { p.wL = p.w * 0.5; p.w *= 0.7; } p.shape = shape; } }); return m; };
    if (shapes.length > 1) {
      // rychlý výběr profilu: jeden fit výchozích píků pro každý profil, dál pokračuje jen nejlepší
      let base = clone(model0);
      if (!base.peaks.length) base.peaks = F.guess(data.x, data.y, base.range, { dips, shape: 'gauss', max: 12 });
      if (base.peaks.length) {
        const sc = [];
        for (const sh of shapes) { const r = tryRun(setShape(clone(base), sh)); if (r) sc.push({ sh, bic: r.stats.bic }); }
        sc.sort((p, q) => p.bic - q.bic);
        if (sc.length) { shapes = sc.slice(0, 2).map((q) => q.sh); model0 = base; }
      }
    }
    let bestAll = null;
    for (const shape of shapes) {
      const log = [];
      let m = setShape(clone(model0), shape);
      if (!m.peaks.length) {
        const g = F.guess(data.x, data.y, m.range, { dips, shape: shape || 'gauss', max: 12 });
        if (!g.length) continue;
        m.peaks = g;
      }
      guardAll(m);
      let res = tryRun(m);
      if (!res) continue;
      m = writeBack(m, res);
      // prohnuté pozadí: zkusit vyšší stupeň pozadí dřív, než se začnou přidávat píky (jinak by pozadí „dolepovaly“ falešné široké píky)
      if (opt.autoBg !== false) {
        // kandidáti: vyšší stupeň pozadí, nebo jeden široký pás pod ostatními – vybere se ten s nejlepším BIC
        const order = { none: 0, const: 1, linear: 2, quad: 3 };
        const cands = [];
        for (const bt of ['linear', 'quad']) {
          if ((order[m.bg.type] || 0) >= order[bt]) continue;
          const m2 = clone(m); m2.bg = { type: bt, b: (m.bg.b || []).concat([0, 0, 0]).slice(0, order[bt]), fix: {} };
          cands.push({ m: m2, txt: `pozadí: ${bt === 'quad' ? 'parabola' : 'přímka'}` });
        }
        // široký pás: ze spodní obálky dat (ALS) – úzké píky v ní nejsou, široký pás ano
        {
          const xr = Array.from(data.x.slice(i0, i1)), yr = Array.from(data.y.slice(i0, i1)), nn = xr.length;
          if (nn > 20) {
            const yy = dips ? yr.map((v) => -v) : yr;
            const env = P.baselineALS(yy, M.clamp(1e5 * Math.pow(nn / 400, 4), 1e2, 1e12), 0.01, 20);
            // pozadí pod pásem: přímka mezi konci, nebo parabola proložená jen okraji (15 % z každé strany) – vezme se ta, pod kterou vyjde výraznější hrb
            const lineH = env.map((v, i) => v - (env[0] + (env[nn - 1] - env[0]) * i / (nn - 1)));
            let quadH = null;
            {
              const ed = Math.max(3, Math.round(nn * 0.15)), ids = [];
              for (let i = 0; i < nn; i++) if (i < ed || i >= nn - ed) ids.push(i);
              const t = (i) => (i - (nn - 1) / 2) / nn;
              // normální rovnice pro a + b·t + c·t²
              const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], R = [0, 0, 0];
              for (const i of ids) { const v = [1, t(i), t(i) * t(i)]; for (let r = 0; r < 3; r++) { R[r] += v[r] * env[i]; for (let c = 0; c < 3; c++) S[r][c] += v[r] * v[c]; } }
              const co = M.solve(S, R);
              if (co) quadH = env.map((v, i) => v - (co[0] + co[1] * t(i) + co[2] * t(i) * t(i)));
            }
            const peakOf = (h) => { let bi = -1, bv = 0; const e = Math.round(nn * 0.1); for (let i = e; i < nn - e; i++) if (h[i] > bv) { bv = h[i]; bi = i; } return { bi, bv }; };
            const pl = peakOf(lineH), pq = quadH ? peakOf(quadH) : { bi: -1, bv: 0 };
            const hump = pq.bv > pl.bv ? quadH : lineH;
            let bi = -1, bv = 0; const e = Math.round(nn * 0.1);
            for (let i = e; i < nn - e; i++) if (hump[i] > bv) { bv = hump[i]; bi = i; }
            if (opt.debug) console.log('broad?', bi, bv, 6 * noise);
            if (bi >= 0 && bv > 6 * noise) {
              let il = bi, ir = bi; while (il > 0 && hump[il] > bv / 2) il--; while (ir < nn - 1 && hump[ir] > bv / 2) ir++;
              const wb = Math.abs(xr[ir] - xr[il]);
              const mw = M.median(res.peaks.map((q) => q.fwhm).filter((v) => v > 0)) || span / 10;
              if (opt.debug) console.log('wb', wb, mw);
              if (wb > Math.max(0.1 * span, 2.5 * mw)) {
                const sh = shape || (m.peaks[0] && m.peaks[0].shape) || 'gauss';
                const np = { shape: sh, c: xr[bi], h: sgn * bv, w: wb, broad: true, fix: {}, bounds: { c: [xr[bi] - wb / 2, xr[bi] + wb / 2], w: [0.5 * wb, 1.2 * span] } };
                if (sh === 'pv') np.eta = 0.5;
                if (sh === 'voigt') { np.wL = np.w * 0.5; np.w *= 0.7; }
                const m2 = clone(m); m2.peaks.push(np);
                cands.push({ m: m2, txt: `široký pás u ${M.fmt(np.c, 5)} (šířka ~${M.fmt(wb, 3)})` });
                // i kombinace široký pás + parabola
                if ((order[m.bg.type] || 0) < 3) { const m3 = clone(m2); m3.bg = { type: 'quad', b: (m.bg.b || []).concat([0, 0, 0]).slice(0, 3), fix: {} }; cands.push({ m: m3, txt: `široký pás u ${M.fmt(np.c, 5)} + pozadí parabola` }); }
              }
            }
          }
        }
        let best = null;
        for (const c of cands) { const r2 = tryRun(c.m); if (opt.debug) console.log("cand", c.txt, r2 && r2.stats.bic, res.stats.bic); if (r2 && r2.stats.bic < res.stats.bic - 10 && (!best || r2.stats.bic < best.r.stats.bic)) best = { c, r: r2 }; }
        if (best) { log.push(best.c.txt); m = writeBack(best.c.m, best.r); res = best.r; }
      }
      const maxAdd = opt.maxAdd != null ? opt.maxAdd : 6;
      for (let it = 0; it < maxAdd; it++) {
        // vyhlazené reziduum – hledáme systematickou strukturu, ne šum
        const rx = res.x, rr = Float64Array.from(res.resid);
        const ws = Math.max(5, Math.min(31, (Math.round(rx.length / 40) | 1)));
        const rs = rx.length > ws + 2 ? P.smoothSG(rr, ws, 2) : rr;
        // okraje oblasti vynechat – struktura na okraji je obvykle pozadí nebo useknutý pás, ne nový pík
        const edge = Math.max(3, Math.round(rs.length * 0.04));
        let bi = -1, bv = 0;
        for (let i = edge; i < rs.length - edge; i++) if (sgn * rs[i] > bv) { bv = sgn * rs[i]; bi = i; }
        if (bi < 0 || bv < 4 * noise / Math.sqrt(ws / 2)) break;
        // šířka nového píku z tvaru rezidua (pokles na polovinu), ne z mediánu ostatních – jinak by široký pás nešel zachytit
        let il = bi, ir = bi;
        while (il > 0 && sgn * rs[il] > bv / 2) il--;
        while (ir < rs.length - 1 && sgn * rs[ir] > bv / 2) ir++;
        const wEst = Math.abs(rx[ir] - rx[il]);
        const widths = res.peaks.map((p) => p.fwhm).filter((v) => Number.isFinite(v) && v > 0);
        const w = wEst > 0 ? wEst : (widths.length ? M.median(widths) : Math.abs(m.range[1] - m.range[0]) / 10);
        const sh = shape || (m.peaks[0] && m.peaks[0].shape) || 'gauss';
        const np = { shape: sh, c: rx[bi], h: rs[bi], w: Math.min(w, Math.abs(m.range[1] - m.range[0]) / 3), fix: {} };
        if (sh === 'pv') np.eta = 0.5;
        if (sh === 'voigt') { np.wL = np.w * 0.5; np.w *= 0.7; }
        const m2 = clone(m); m2.peaks.push(guard(np));
        const r2 = tryRun(m2);
        if (!r2 || !(r2.stats.bic < res.stats.bic - 6)) break;
        log.push(`přidán pík u ${M.fmt(np.c, 5)} (ΔBIC ${(r2.stats.bic - res.stats.bic).toFixed(0)})`);
        m = writeBack(m2, r2); res = r2;
      }
      // odebrání neprůkazných píků
      for (let it = 0; it < 4 && m.peaks.length > 1; it++) {
        let worst = -1, wz = Infinity;
        res.peaks.forEach((p, k) => { const z = Math.abs(p.vals.h) / (p.se.h || Infinity); if (Number.isFinite(p.se.h) && z < wz) { wz = z; worst = k; } });
        if (worst < 0 || wz >= 2) break;
        const m2 = clone(m); m2.peaks.splice(worst, 1);
        const r2 = tryRun(m2);
        if (!r2 || r2.stats.bic > res.stats.bic + 2) break;
        log.push(`odebrán neprůkazný pík u ${M.fmt(m.peaks[worst].c, 5)}`);
        m = writeBack(m2, r2); res = r2;
      }
      // hlídání boulí: pík, který se rozplizl přes oblast, odebrat (nebo zúžit) a fit zopakovat
      for (let it = 0; it < 3; it++) {
        const hb = humps(res, m); const k = hb.indexOf(true);
        if (k < 0 || m.peaks.length < 2) break;
        const wide = res.peaks[k].fwhm;
        const m2 = clone(m); m2.peaks.splice(k, 1);
        const r2 = tryRun(m2);
        if (r2 && r2.stats.bic < res.stats.bic + 10) { log.push(`odstraněna boule u ${M.fmt(m.peaks[k].c, 5)} (šířka ${M.fmt(wide, 3)})`); m = writeBack(m2, r2); res = r2; continue; }
        // bez ní je fit výrazně horší → ponechat, ale zúžit na rozumnou šířku
        const m3 = clone(m); const others = res.peaks.filter((p, j) => j !== k).map((p) => p.fwhm).filter((v) => v > 0);
        const wm = Math.min(0.3 * span, 3 * (M.median(others) || span / 10));
        m3.peaks[k].w = wm; m3.peaks[k].bounds = Object.assign({}, m3.peaks[k].bounds, { w: [0.2 * wm, wm] });
        const r3 = tryRun(m3);
        if (r3) { log.push(`zúžena boule u ${M.fmt(m.peaks[k].c, 5)}`); m = writeBack(m3, r3); res = r3; } else break;
      }
      if (m.peaks.some((p, k) => k && p.c < m.peaks[k - 1].c)) {
        const ms = clone(m); ms.peaks.sort((p, q) => p.c - q.c);
        const rs = tryRun(ms); if (rs) { m = writeBack(ms, rs); res = rs; }
      }
      const cand = { model: m, result: res, shape: shape || (m.peaks[0] && m.peaks[0].shape), log };
      if (!bestAll || res.stats.bic < bestAll.result.stats.bic) bestAll = cand;
    }
    if (!bestAll) throw new Error('Automatický fit se nepodařil – v oblasti nejsou rozpoznatelné píky.');
    // závěrečné doladění s plným počtem iterací
    const fin = tryRun(clone(bestAll.model), true);
    if (fin) { bestAll.result = fin; writeBack(bestAll.model, fin); }
    return bestAll;
  };

  /** Křivky modelu na libovolné mřížce (pro vykreslení a uložení komponent). */
  F.curves = (model, x) => {
    const params = F.buildParams(model, x);
    return F.evaluate(model, params, params.map((p) => p.value), x, true);
  };

  /** Odhad počátečních hodnot píků v rozsahu. */
  F.guess = (x, y, range, opts = {}) => {
    const dips = !!opts.dips;
    const P = SS.proc;
    const main = P.findPeaks(x, y, { range, dips, minProm: opts.minProm || 0.03, minSNR: 5, smooth: opts.smooth || 0 });
    let pos = main.map((p) => p.x);
    if (opts.shoulders !== false) {
      const span = Math.abs(range[1] - range[0]);
      let sh = P.findShoulders(x, y, { range, dips, peaks: main, minSNR: 5 });
      if (!sh.length) sh = P.findPeaksWithShoulders(x, y, range, dips, 0.05);
      sh.forEach((s) => { if (!pos.some((p) => Math.abs(p - s.x) < span * 0.015)) pos.push(s.x); });
    }
    pos.sort((a, b) => a - b);
    if (opts.max && pos.length > opts.max) pos = pos.slice(0, opts.max);
    return pos.map((c) => F.peakFromClick(x, y, c, range, opts.shape || 'gauss', dips, opts.bgLine));
  };
  /** Pík z kliknutí: výška nad lokálním pozadím, šířka z poloviny výšky. */
  F.peakFromClick = (x, y, c, range, shape, dips, bgLine) => {
    const P = SS.proc;
    const yc = M.interpAt(x, y, c);
    let base;
    if (bgLine) base = bgLine(c);
    else { const [i0, i1] = M.rangeIdx(x, range[0], range[1]); const [mn, mx] = M.minmax(y, i0, i1); base = dips ? mx : mn; }
    const h = yc - base;
    const info = P.peakInfo(x, y, c, dips);
    const span = Math.abs(range[1] - range[0]);
    let w = Number.isFinite(info.fwhm) && info.fwhm > 0 ? Math.min(info.fwhm, span / 2) : span / 10;
    w = Math.max(w, 2 * P.meanStep(x));
    const pk = { shape, c, h: h || (dips ? -1e-3 : 1e-3), w, fix: {} };
    if (shape === 'pv') pk.eta = 0.5;
    if (shape === 'voigt') { pk.w = w * 0.7; pk.wL = w * 0.5; }
    return pk;
  };
})(typeof window !== 'undefined' ? window : globalThis);
