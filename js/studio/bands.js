/* Spektra Studio – výpočty pro Analýzu (bez UI, testovatelné v Node):
   spolehlivé píky spektra, párování pásů napříč sadou, Fourierova self-dekonvoluce (FSD),
   2. derivace pro hledání překrytých pásů, faktor odečtu, orientační přiřazení amidu I. */
(function (g) {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = g.SS, M = SS.math, P = SS.proc;
  const B = SS.bands = {};

  // ======================= PÍKY SPEKTRA =======================
  /** Píky, které nejsou šum: prominence nad S/N a výška nad hladinou (% nejvyššího pásu nad pozadím).
      level = null → automaticky (6× šum). Vrací [{x, y, h, rel, fwhm, sh}] seřazené podle x. */
  B.peaks = (x, y, opt = {}) => {
    if (!x || x.length < 15) return [];
    // chromatograms (time, volume) with many points: single-point noise spikes are not peaks – search a smoothed
    // trace (moving average over ~0.25 % of the run) and keep peaks wider than the smoothing window
    if (/^(min|s|mL)$/.test(opt.xUnit || '') && x.length > 800 && !opt._sm) {
      const n = y.length, w = Math.max(3, Math.round(n / 400)) | 1, h = w >> 1, ys = new Float64Array(n);
      let acc = 0; for (let i = 0; i < Math.min(n, h + 1); i++) acc += y[i];
      for (let i = 0; i < n; i++) { const lo = Math.max(0, i - h), hi = Math.min(n - 1, i + h); ys[i] = acc / (hi - lo + 1); if (i + h + 1 < n) acc += y[i + h + 1]; if (i - h >= 0) acc -= y[i - h]; }
      const dx = Math.abs(x[n - 1] - x[0]) / (n - 1);
      return B.peaks(x, ys, Object.assign({}, opt, { _sm: true })).filter((p) => !(p.fwhm > 0) || p.fwhm >= 2 * w * dx).map((p) => { let i = 0, b = Infinity; for (let k = 0; k < n; k++) { const d = Math.abs(x[k] - p.x); if (d < b) { b = d; i = k; } } return Object.assign(p, { y: y[i] }); });
    }
    const base = P.peakLevelBase(x, y, false);
    const level = opt.level != null ? opt.level : P.autoPeakLevel(base);
    const thr = level / 100 * base.hmax;
    const spikes = P.artifactSpikes(x, y, opt.xUnit || 'cm-1');
    const pk = P.findPeaks(x, y, { minProm: 0.004, minSNR: opt.minSNR || 5, spikes, shoulders: !!opt.shoulders, range: opt.range });
    return pk.filter((p) => base.h[p.i] >= thr).map((p) => ({ x: p.x, y: p.y, h: base.h[p.i], rel: base.h[p.i] / (base.hmax || 1), fwhm: p.fwhm, sh: !!p.sh }));
  };

  /** Výchozí tolerance párování: posun, který je ještě „stejný pás“ (cm⁻¹ 12, nm 4). */
  B.defaultTol = (xUnit) => (xUnit === 'nm' ? 4 : xUnit === 'eV' ? 0.03 : xUnit === 'ppm' ? 0.02 : xUnit === 'min' ? 0.03 : 12);

  // ======================= PÁROVÁNÍ PÁSŮ =======================
  /**
   * Spáruje pásy napříč sadou. list = [{x, y, peaks}] (peaks z B.peaks).
   * Silné pásy se párují první; každé spektrum přispěje do skupiny nejvýš jedním pásem.
   * U spektra bez nalezeného pásu se ověří, zda tam není aspoň slabý signál (weak) – aby „zmizel“ znamenalo opravdu zmizel.
   * Vrací řádky [{x, cells:[{x, rel, weak}|null], dx, ratio, kind:'shift'|'new'|'gone'|'int'|'same', score}].
   */
  B.match = (list, tol) => {
    const all = [];
    list.forEach((s, si) => s.peaks.forEach((p) => all.push(Object.assign({ si }, p))));
    all.sort((a, b) => b.rel - a.rel);
    const groups = [];
    for (const p of all) {
      let best = null, bd = Infinity;
      for (const gr of groups) { const d = Math.abs(gr.x - p.x); if (d <= tol && !gr.by[p.si] && d < bd) { bd = d; best = gr; } }
      if (!best) { best = { x: p.x, by: {} }; groups.push(best); }
      best.by[p.si] = p;
      const xs = Object.values(best.by).map((q) => q.x); best.x = xs.reduce((a, b) => a + b, 0) / xs.length;
    }
    // skupiny, které se doplňují (žádné spektrum v obou) a leží blízko, jsou jeden posunutý pás
    for (;;) {
      let best = null, bd = Infinity;
      for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
        const gi = groups[i], gj = groups[j], d = Math.abs(gi.x - gj.x);
        if (d > 2 * tol || d >= bd) continue;
        if (Object.keys(gi.by).some((k) => gj.by[k])) continue;
        best = [i, j]; bd = d;
      }
      if (!best) break;
      const [i, j] = best; Object.assign(groups[i].by, groups[j].by);
      const xs = Object.values(groups[i].by).map((q) => q.x); groups[i].x = xs.reduce((a, b) => a + b, 0) / xs.length;
      groups.splice(j, 1);
    }
    const n = list.length;
    const sigmas = list.map(() => null); // noise of each spectrum, computed once (was per band × spectrum)
    const sigmaOf = (si) => (sigmas[si] != null ? sigmas[si] : (sigmas[si] = P.noiseSigma(list[si].y) || 0));
    const rows = groups.map((gr) => {
      const cells = list.map((s, si) => {
        const p = gr.by[si];
        if (p) return { x: p.x, rel: p.rel, sh: p.sh };
        if (gr.x < Math.min(s.x[0], s.x[s.x.length - 1]) || gr.x > Math.max(s.x[0], s.x[s.x.length - 1])) return { out: true };
        // slabý signál v toleranci?
        const q = P.peakNear(s.x, s.y, gr.x, tol, false);
        const inf = P.peakInfo(s.x, s.y, q.x, false);
        const sig = sigmaOf(si);
        if (inf.prom > 4 * sig && Math.abs(q.x - gr.x) < tol) return { x: q.x, rel: null, weak: true };
        return null;
      });
      const pres = cells.filter((c) => c && !c.out && !c.weak);
      const any = cells.filter((c) => c && !c.out && c.x != null);
      const xs = any.map((c) => c.x);
      const dx = xs.length > 1 ? Math.max(...xs) - Math.min(...xs) : 0;
      const rels = pres.map((c) => c.rel).filter((v) => v > 0);
      const ratio = rels.length > 1 ? Math.max(...rels) / Math.min(...rels) : 1;
      const missing = cells.filter((c) => c === null).length;
      let kind = 'same', score = 0;
      if (missing && missing < n) {
        // pás chybí v části spekter: v prvním chybí → nový, v posledním chybí → zmizel
        kind = cells[0] === null ? 'new' : 'gone'; score = 100 + Math.max(...pres.map((c) => c.rel), 0) * 50;
      } else if (dx >= Math.max(2, tol / 4)) { kind = 'shift'; score = 50 + dx; }
      else if (ratio >= 1.5) { kind = 'int'; score = 20 + ratio; }
      return { x: gr.x, cells, dx, ratio, kind, score, maxRel: Math.max(0, ...pres.map((c) => c.rel)) };
    });
    return rows.filter((r) => n === 1 || r.cells.filter((c) => c && !c.out).length >= 1);
  };

  // ======================= FFT =======================
  /** Komplexní FFT na místě (re, im délky 2^k); inv = inverzní (bez dělení N). */
  B.fft = (re, im, inv) => {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (inv ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  };

  /** Úsek spektra na rovnoměrné mřížce (vzestupně), s odečtenou přímkou mezi okraji. */
  function regionUniform(x, y, a, b) {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const step = Math.abs(M.typicalStep(x)) || 1;
    const n = Math.max(8, Math.round((hi - lo) / step) + 1);
    const gx = M.linspace(lo, hi, n);
    const gy = M.interpLinear(x, y, gx, false);
    const e = Math.max(2, Math.round(n * 0.02));
    let y0 = 0, y1 = 0; for (let i = 0; i < e; i++) { y0 += gy[i]; y1 += gy[n - 1 - i]; } y0 /= e; y1 /= e;
    const line = new Float64Array(n);
    for (let i = 0; i < n; i++) { line[i] = y0 + (y1 - y0) * i / (n - 1); gy[i] -= line[i]; }
    return { x: gx, y: gy, line, dx: (hi - lo) / (n - 1) };
  }
  B.regionUniform = regionUniform;

  // ======================= FSD =======================
  // Kalibrace: šířka čáry po apodizaci (1-|t|/T)² je FWHM = FSD_C / T (odvozeno numericky, viz test).
  B.FSD_C = 1.27;
  /**
   * Fourierova self-dekonvoluce úseku a–b. gamma = FWHM Lorentzova profilu, který se odstraní (v jednotkách x);
   * k = zúžení (výsledná šířka ≈ gamma / k). Vrací {x, y} – pouze pro hledání poloh, ne pro kvantitu.
   */
  B.fsd = (x, y, a, b, gamma = 16, k = 2) => {
    const r = regionUniform(x, y, a, b);
    const n = r.x.length; let N = 1; while (N < 2 * n) N <<= 1;
    // zrcadlení (symetrické prodloužení) potlačí skok na okrajích
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < n; i++) re[i] = r.y[i];
    for (let i = n; i < N; i++) { const t = (i - n) / Math.max(1, N - n); re[i] = r.y[n - 1] * (1 - t) + r.y[0] * t; }
    B.fft(re, im, false);
    const T = B.FSD_C * k / gamma;
    for (let i = 0; i < N; i++) {
      const t = Math.min(i, N - i) / (N * r.dx);
      const ap = t < T ? (1 - t / T) ** 2 : 0;
      const f = ap * Math.exp(Math.PI * gamma * t);
      re[i] *= f; im[i] *= f;
    }
    B.fft(re, im, true);
    const out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = re[i] / N;
    // měřítko: stejné maximum jako původní úsek (amplitudy FSD nemají fyzikální význam)
    const [, m0] = M.minmax(r.y); const [, m1] = M.minmax(out);
    const sc = m1 > 0 ? m0 / m1 : 1;
    for (let i = 0; i < n; i++) out[i] = out[i] * sc + r.line[i];
    return { x: r.x, y: out };
  };

  /** −2. derivace úseku (Savitzky–Golay, okno podle šířky pásu), přeškálovaná na maximum úseku. */
  B.secondDeriv = (x, y, a, b, gamma = 16) => {
    const r = regionUniform(x, y, a, b);
    let w = Math.round(0.8 * gamma / r.dx); if (w % 2 === 0) w++; w = M.clamp(w, 7, Math.max(7, (r.x.length >> 1) * 2 - 1));
    const d = P.smoothSG(r.y, w, 3, 2, r.dx).map((v) => -v);
    const [, m0] = M.minmax(r.y); const [, m1] = M.minmax(d);
    const sc = m1 > 0 ? m0 / m1 : 1;
    return { x: r.x, y: d.map((v, i) => v * sc + r.line[i]), raw: d };
  };

  /** Polohy pásů z pomocné křivky (lokální maxima nad podílem frac rozsahu, mimo okraje). */
  B.positions = (cx, cy, frac = 0.06, edge = 0) => {
    const [mn, mx] = M.minmax(cy); const thr = frac * ((mx - mn) || 1);
    const out = [];
    const lo = cx[0] + edge, hi = cx[cx.length - 1] - edge;
    for (let i = 2; i < cx.length - 2; i++) {
      if (!(cy[i] > cy[i - 1] && cy[i] >= cy[i + 1] && cy[i] >= cy[i - 2] && cy[i] >= cy[i + 2])) continue;
      if (cx[i] < lo || cx[i] > hi) continue;
      // prominence vůči nižšímu ze sousedních minim
      let l = i, r = i; while (l > 0 && cy[l - 1] <= cy[l]) l--; while (r < cy.length - 1 && cy[r + 1] <= cy[r]) r++;
      if (cy[i] - Math.max(cy[l], cy[r]) < thr) continue;
      const ref = P.refinePeak(cx, cy, i);
      out.push(Math.round(ref.x * 10) / 10);
    }
    return out;
  };

  // ======================= ODEČET =======================
  /** Faktor k pro A − k·B nejmenšími čtverci v úseku (null = celý překryv). */
  B.subFactor = (A, Bs, range) => {
    const lo = Math.max(A.x[0], Bs.x[0], range ? Math.min(...range) : -Infinity), hi = Math.min(A.x[A.x.length - 1], Bs.x[Bs.x.length - 1], range ? Math.max(...range) : Infinity);
    if (!(hi > lo)) return 1;
    const [i0, i1] = M.rangeIdx(A.x, lo, hi);
    const xb = A.x.slice(i0, i1), yb = M.interpLinear(Bs.x, Bs.y, xb);
    let ab = 0, bb = 0;
    for (let i = 0; i < xb.length; i++) { const a = A.y[i0 + i], b = yb[i]; if (Number.isFinite(a) && Number.isFinite(b)) { ab += a * b; bb += b * b; } }
    return bb > 0 ? ab / bb : 1;
  };
  /** Rozdíl A − k·B na mřížce A (jen překryv; mezery v A zůstanou mezerami). */
  B.difference = (A, Bs, k) => {
    const d = P.binary({ x: A.x, y: A.y }, { x: Bs.x, y: Bs.y }, 'sub', k);
    // body A, které padnou do vystřižené mezery B, nemají smysl
    const stepB = Math.abs(M.typicalStep(Bs.x)) || 1;
    for (let i = 0; i < d.x.length; i++) {
      const j = M.nearestIndex(Bs.x, d.x[i]);
      if (Math.abs(Bs.x[j] - d.x[i]) > 3 * stepB) d.y[i] = NaN;
    }
    return d;
  };

  // ======================= PŘIŘAZENÍ =======================
  /** Orientační přiřazení složek amidu I (proteiny/peptidy, H₂O; v D₂O jsou polohy nižší). */
  B.AMIDE_I = [
    [1610, 1628, __('aggregates / intermolecular β')],
    [1628, 1640, 'β-list'],
    [1640, 1649, __('random coil')],
    [1649, 1660, __('α-helix')],
    [1660, 1685, __('turns (β-turn)')],
    [1685, 1700, __('antiparallel β / turns')],
  ];
  B.amideI = (c) => { const r = B.AMIDE_I.find(([a, b]) => c >= a && c < b); return r ? r[2] : ''; };
  B.isAmideRegion = (a, b) => Math.min(a, b) > 1560 && Math.max(a, b) < 1740 && Math.max(a, b) - Math.min(a, b) > 40;
})(typeof window !== 'undefined' ? window : globalThis);
