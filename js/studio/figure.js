/* Spektra Studio – modul Obrázek: publikační figura živě napojená na data.
   Stoh spekter s automatickým rozestupem, jména u základní linie, přerušená osa X (sama tam, kde nejsou pásy),
   popisky pásů (vázané na data, vyhýbají se křivkám), šipky k ramenům, minimalistické osy, šablony, export PNG/SVG. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, M = SS.math, B = SS.bands, ST = SS.studio;
  const S = ST.state, esc = ST.esc, fmt = ST.fmt;
  const $ = (id) => document.getElementById(id);
  const PT = 72 / 2.54; // bodů na cm

  const FORMATS = {
    article: { label: __('Article – 1 column'), w: 8.5, h: null, fs: 8, lw: 0.8 },
    double: { label: __('Article – 2 columns'), w: 17, h: null, fs: 9, lw: 0.9 },
    slide: { label: __('Presentation 16:9'), w: 25.4, h: 14.3, fs: 18, lw: 1.8 },
    square: { label: __('Square'), w: 12, h: 12, fs: 12, lw: 1.2 },
    poster: { label: 'Poster', w: 30, h: 20, fs: 24, lw: 2.2 },
  };
  const STYLE_KEYS = ['format', 'w', 'h', 'fs', 'lw', 'font', 'spacing', 'namePos', 'nameBold', 'axis', 'yTitle', 'colorMode', 'labelRot', 'lang', 'structs', 'structAssign', 'yNums', 'stack', 'breaksAuto'];
  const autoH = (fmtKey, n) => (FORMATS[fmtKey].h || M.clamp(3.2 + 1.15 * n, 5.5, 16));

  function newFigure(specs) {
    const f = FORMATS.article;
    const fig = {
      id: SS.uid(), name: 'Obr. ' + (S.figures.length + 1), format: 'article', w: f.w, h: autoH('article', specs.length), fs: f.fs, lw: f.lw,
      font: 'Arial', specIds: specs.map((s) => s.id), names: {}, spacing: 0.08, stack: true,
      namePos: 'inside', nameBold: true, axis: 'minimal', yTitle: false, colorMode: 'own', labelRot: true, lang: 'en', structs: false,
      breaksAuto: true, segments: null, labels: [], highlight: null, yNums: false,
    };
    // UV-Vis: hodnoty absorbance jsou podstatné → překryv, osa Y s čísly, rámeček
    if (specs.length && specs.every((s) => ST.isUV(s))) Object.assign(fig, { stack: false, yNums: true, yTitle: true, axis: 'box' });
    labelsFromDiscuss(fig);
    return fig;
  }
  const figOf = () => S.figures.find((f) => f.id === S.figId) || S.figures[0] || null;
  const specsOfFig = (fig) => fig.specIds.map((id) => ST.get(id)).filter(Boolean);

  // ---------- píky (s rameny) pro popisky a přerušení ----------
  const pkCache = new Map();
  function peaksOf(s) {
    const key = `${s.id}|${s.rev || 0}|${s.x.length}`;
    let r = pkCache.get(s.id);
    if (!r || r.key !== key) { let pk = []; try { pk = B.peaks(s.x, s.y, { shoulders: true, xUnit: s.xUnit }); } catch (e) { pk = []; } r = { key, pk }; pkCache.set(s.id, r); }
    return r.pk;
  }
  const tolOf = (s) => B.defaultTol(s ? s.xUnit : 'cm-1');
  function nearestPeak(s, x, tol) { let b = null, bd = Infinity; for (const p of peaksOf(s)) { const d = Math.abs(p.x - x); if (d < bd) { bd = d; b = p; } } return b && bd <= tol ? b : null; }

  /** Popisky z „pásů k diskusi“: v každém spektru jeho vlastní poloha (1740 → 1728). */
  function labelsFromDiscuss(fig) {
    let n = 0;
    for (const s of specsOfFig(fig)) {
      for (const d of S.discuss) {
        const p = nearestPeak(s, d.x, tolOf(s) * 1.5); if (!p) continue;
        if (fig.labels.some((l) => l.specId === s.id && Math.abs(l.x - p.x) < tolOf(s) / 2)) continue;
        fig.labels.push({ id: SS.uid(), specId: s.id, x: p.x, text: null, kind: p.sh ? 'arrow' : 'band' }); n++;
      }
    }
    return n;
  }

  // ---------- data na mřížce (s mezerami tam, kde data chybí) ----------
  function valuesAt(s, xs) {
    const out = new Float64Array(xs.length); const step = Math.abs(M.typicalStep(s.x)) || 1; const n = s.x.length;
    for (let k = 0; k < xs.length; k++) {
      const v = xs[k];
      if (v < s.x[0] || v > s.x[n - 1]) { out[k] = NaN; continue; }
      let i = M.lowerBound(s.x, v); if (i <= 0) i = 1; if (i >= n) i = n - 1;
      const x0 = s.x[i - 1], x1 = s.x[i];
      if (x1 - x0 > 4 * step) { out[k] = NaN; continue; }
      out[k] = s.y[i - 1] + (v - x0) / ((x1 - x0) || 1) * (s.y[i] - s.y[i - 1]);
    }
    return out;
  }

  // ---------- automatické přerušení osy ----------
  /** Úseky osy X: vynechá místa, kde v žádném spektru nejsou pásy (a kde chybí data, např. vystřižený krystal). */
  function autoSegments(specs, fig) {
    let lo = Infinity, hi = -Infinity;
    for (const s of specs) { lo = Math.min(lo, s.x[0]); hi = Math.max(hi, s.x[s.x.length - 1]); }
    if (!(hi > lo)) return [[0, 1]];
    const span = hi - lo, N = 1500, g = span / N;
    const ix = (v) => M.clamp(Math.round((v - lo) / g), 0, N);
    const occ = new Uint8Array(N + 1), has = new Uint8Array(N + 1);
    for (const s of specs) {
      const step = Math.abs(M.typicalStep(s.x)) || 1;
      for (let i = 0; i < s.x.length - 1; i++) if (s.x[i + 1] - s.x[i] <= 4 * step) for (let k = ix(s.x[i]); k <= ix(s.x[i + 1]); k++) has[k] = 1;
      for (const p of peaksOf(s)) {
        if (p.rel < 0.02 && !p.sh) continue;
        const r = Math.max(0.012 * span, 1.6 * (p.fwhm || 0));
        for (let k = ix(p.x - r); k <= ix(p.x + r); k++) occ[k] = 1;
      }
    }
    for (const l of fig.labels) for (let k = ix(l.x - 0.015 * span); k <= ix(l.x + 0.015 * span); k++) occ[k] = 1;
    let k0 = 0; while (k0 < N && !occ[k0]) k0++;
    let k1 = N; while (k1 > 0 && !occ[k1]) k1--;
    if (k0 >= k1) return [[lo, hi]];
    const a0 = Math.max(lo, lo + k0 * g - 0.04 * span), b0 = Math.min(hi, lo + k1 * g + 0.04 * span);
    const runs = [];
    for (let k = k0; k <= k1;) {
      if (occ[k] && has[k]) { k++; continue; }
      let e = k; while (e <= k1 && !(occ[e] && has[e])) e++;
      const len = (e - k) * g; const gapOnly = !Array.from(has.slice(k, e)).some(Boolean);
      const m = gapOnly ? 0 : 0.025 * span;
      if (len >= (gapOnly ? 0.03 : 0.11) * span && len - 2 * m > 0.02 * span) runs.push({ a: lo + k * g + m, b: lo + e * g - m, len });
      k = e;
    }
    runs.sort((p, q) => q.len - p.len);
    const cut = runs.slice(0, 3).sort((p, q) => p.a - q.a);
    const segs = []; let st = a0;
    for (const r of cut) { if (r.a > st) segs.push([st, r.a]); st = r.b; }
    if (b0 > st) segs.push([st, b0]);
    return segs.filter((q) => q[1] - q[0] > 0.01 * span);
  }

  // ---------- text ----------
  const mctx = document.createElement('canvas').getContext('2d');
  const plain = (t) => String(t).replace(/\*/g, '');
  const measure = (t, fs, bold, fam) => { mctx.font = `${bold ? 'bold ' : ''}${fs}px ${fam}`; return mctx.measureText(plain(t)).width; };
  const xmlEsc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  /** *kurzíva* → tspan */
  const rich = (t) => String(t).split('*').map((p, i) => (i % 2 ? `<tspan font-style="italic">${xmlEsc(p)}</tspan>` : xmlEsc(p))).join('');
  /** Desetinná místa tak, aby se krok popisků nezaokrouhlil (0,25 → 2 místa). */
  const stepDec = ST.stepDec;
  const numTxt = (v, dec, lang) => { const t = v.toFixed(dec); return lang === 'cs' ? t.replace('.', ',') : t; };
  const molSVG = (smiles, w, h, id) => {
    try {
      const m = window.OCL.Molecule.fromSmiles(smiles);
      for (let i = 0; i < m.getAllAtoms(); i++) if (m.getAtomicNo(i) === 0) m.setAtomCustomLabel(i, ']*');
      return m.toSVG(Math.round(w), Math.round(h), id, { suppressChiralText: true, noCarbonLabelWithCustomLabel: true, maxAVBL: Math.max(w, h) / 6 });
    } catch (e) { return ''; }
  };

  // ======================= SESTAVENÍ FIGURY =======================
  /** Vrací {svg, lay}: SVG v bodech (rozměr v cm) a rozložení pro klikání. */
  function buildPanel(fig, specs, W, H, pal) {
    const fs = fig.fs, fam = fig.font === 'Times' ? "'Times New Roman', Times, serif" : 'Arial, Helvetica, sans-serif';
    const famM = fig.font === 'Times' ? 'Times New Roman' : 'Arial';
    const lang = fig.lang || 'en';
    const out = [];
    const lay = { W, H, specs: [], labels: [], names: [], segs: [] };
    const xu = specs[0].xUnit; const rev = !!(SS.units.x[xu] || {}).reverse;
    // úseky
    let segs = (!fig.breaksAuto && Array.isArray(fig.segments) && fig.segments.length) ? fig.segments.map((q) => [Math.min(q[0], q[1]), Math.max(q[0], q[1])]) : autoSegments(specs, fig);
    segs = segs.filter((q) => q[1] > q[0]).sort((p, q) => p[0] - q[0]);
    if (!segs.length) segs = [[specs[0].x[0], specs[0].x[specs[0].x.length - 1]]];
    lay.autoSegs = segs.map((q) => q.slice());
    if (rev) segs = segs.slice().reverse();
    // okraje
    const names = specs.map((s) => fig.names[s.id] || (s.sample && s.sample.name) || s.name);
    const nameW = Math.max(...names.map((n) => measure(n, fs, fig.nameBold, famM)));
    const yT = fig.yTitle ? fs * 1.5 : 0;
    const yNums = fig.yNums && !fig.stack;
    const yNW = yNums ? measure('−0.00', fs, false, famM) + 6 : 0;
    const L = (fig.namePos === 'margin' && fig.stack ? nameW + fs * 0.7 : fs * 0.9) + yT + yNW;
    const R = fs * 1.0, T = 3, Bm = 3 + 2 + fs * 1.05 + 3 + fs * 1.2 + 2;
    const pw = W - L - R, ph = H - T - Bm;
    // šířky úseků podle obsahu (dlouhé prázdné úseky se zúží)
    const gap = segs.length > 1 ? Math.max(fs * 0.7, 6) : 0;
    const wts = segs.map((q) => Math.pow(q[1] - q[0], 0.6)); const wsum = wts.reduce((a, b) => a + b, 0);
    let X0 = L; const segL = segs.map((q, k) => { const w = (pw - gap * (segs.length - 1)) * wts[k] / wsum; const o = { a: q[0], b: q[1], x0: X0, w }; X0 += w + gap; return o; });
    lay.segs = segL; lay.rev = rev;
    const sxIn = (o, x) => o.x0 + (rev ? (o.b - x) : (x - o.a)) / (o.b - o.a) * o.w;
    const segFor = (x) => segL.find((o) => x >= o.a && x <= o.b);
    const sx = (x) => { const o = segFor(x); return o ? sxIn(o, x) : NaN; };
    lay.ix = (X) => { const o = segL.find((q) => X >= q.x0 - 1 && X <= q.x0 + q.w + 1); if (!o) return NaN; const t = (X - o.x0) / o.w; return rev ? o.b - t * (o.b - o.a) : o.a + t * (o.b - o.a); };
    // mřížka (1 bod ≈ 1 pt)
    const gx = [], gX = [];
    for (const o of segL) { const n = Math.max(20, Math.round(o.w)); for (let i = 0; i <= n; i++) { const x = o.a + (o.b - o.a) * i / n; gx.push(x); gX.push(sxIn(o, x)); } }
    const vals = specs.map((s) => valuesAt(s, gx));
    // popisky: text a velikost
    const labs = fig.labels.filter((l) => specs.some((s) => s.id === l.specId)).map((l) => {
      const s = ST.get(l.specId); const dec = s.xUnit === 'ppm' ? 2 : s.xUnit === 'nm' || s.xUnit === 'cm-1' || s.xUnit === 'raman' ? 0 : 1;
      const text = l.text != null && l.text !== '' ? l.text : numTxt(l.x, dec, lang);
      const tw = measure(text, fs * 0.9, false, famM);
      const arrowLen = l.kind === 'arrow' ? fs * 1.3 : 0;
      return { l, s, si: specs.indexOf(s), text, tw, ext: (fig.labelRot ? tw : fs * 0.95) + 4 + arrowLen, half: fig.labelRot ? fs * 0.55 : tw / 2 + 1, X: sx(l.x) };
    }).filter((q) => Number.isFinite(q.X));
    // rozestup bez překryvu (zespodu nahoru), s místem pro popisky
    const amps = vals.map((v) => { let a = Infinity, b = -Infinity; for (const y of v) if (Number.isFinite(y)) { if (y < a) a = y; if (y > b) b = y; } return Number.isFinite(a) ? b - a : 0; });
    const refAmp = amps.slice().sort((p, q) => p - q)[amps.length >> 1] || 1;
    const n = specs.length; let off = new Array(n).fill(0), scale = null, ymin = 0, ymax = 1;
    const structWin = [];
    for (let it = 0; it < 3; it++) {
      // horní obálka každého spektra včetně popisků: popisek stojí nad nejvyšším bodem pod sebou (i nad úzkým pásem)
      const env = vals.map((v) => Float64Array.from(v));
      if (scale) for (const q of labs) {
        const pk = M.interpAt(q.s.x, q.s.y, q.l.x); let vm = Number.isFinite(pk) ? pk : -Infinity;
        const near = []; for (let g = 0; g < gx.length; g++) if (Math.abs(gX[g] - q.X) <= q.half + 1) { near.push(g); if (Number.isFinite(vals[q.si][g])) vm = Math.max(vm, vals[q.si][g]); }
        if (!Number.isFinite(vm)) continue;
        for (const g of near) env[q.si][g] = Math.max(Number.isFinite(env[q.si][g]) ? env[q.si][g] : -Infinity, vm + q.ext / scale);
      }
      // jméno u křivky stojí nad křivkou ve své šířce – také zabírá místo
      if (scale && fig.stack && fig.namePos !== 'margin') specs.forEach((s, i) => {
        const x1 = L + 2 + measure(names[i], fs, fig.nameBold, famM) + 2; let vm = -Infinity; const near = [];
        for (let g = 0; g < gx.length; g++) if (gX[g] <= x1) { near.push(g); if (Number.isFinite(vals[i][g])) vm = Math.max(vm, vals[i][g]); }
        if (Number.isFinite(vm)) for (const g of near) env[i][g] = Math.max(Number.isFinite(env[i][g]) ? env[i][g] : -Infinity, vm + fs * 1.25 / scale);
      });
      // struktura nad křivkou: místo s nejnižší křivkou v šířce struktury (mimo jméno) se rezervuje
      if (scale && fig.stack && fig.structs) specs.forEach((s, i) => {
        if (!s.sample || !ST.hasStructure || !ST.hasStructure(s.sample)) return;
        const hS0 = M.clamp(ph / n * 0.9, fs * 2.6, Math.min(fs * 6.5, 2.8 * PT)), wS0 = hS0 * 1.45;
        const xn = fig.namePos !== 'margin' ? L + 2 + measure(names[i], fs, fig.nameBold, famM) + fs * 0.6 : L + 2;
        let best = null;
        for (let k = 0; k <= 50; k++) {
          const x0 = xn + (W - R - xn - wS0) * k / 50; if (x0 + wS0 > W - R + 0.1) break;
          let vm = -Infinity; for (let g = 0; g < gx.length; g++) if (gX[g] >= x0 && gX[g] <= x0 + wS0 && Number.isFinite(env[i][g])) vm = Math.max(vm, env[i][g]);
          if (Number.isFinite(vm) && (!best || vm < best.vm)) best = { x0, vm };
        }
        if (!best) return;
        structWin[i] = { x0: best.x0, w: wS0, h: hS0 };
        for (let g = 0; g < gx.length; g++) if (gX[g] >= best.x0 && gX[g] <= best.x0 + wS0) env[i][g] = Math.max(Number.isFinite(env[i][g]) ? env[i][g] : -Infinity, best.vm + (hS0 + 2) / scale);
      });
      off = new Array(n).fill(0);
      if (fig.stack) {
        for (let i = n - 2; i >= 0; i--) {
          const j = i + 1; let m = -Infinity;
          for (let g = 0; g < gx.length; g++) { const a = env[j][g] + off[j], b = vals[i][g]; if (Number.isFinite(a) && Number.isFinite(b)) m = Math.max(m, a - b); }
          off[i] = (Number.isFinite(m) ? m : refAmp) + fig.spacing * refAmp;
        }
      }
      ymin = Infinity; ymax = -Infinity;
      for (let i = 0; i < n; i++) for (let g = 0; g < gx.length; g++) { const v = vals[i][g]; if (Number.isFinite(v)) ymin = Math.min(ymin, v + off[i]); const e = env[i][g]; if (Number.isFinite(e)) ymax = Math.max(ymax, e + off[i]); }
      // úzké pásy mezi body mřížky: vrcholy píků s popisky
      for (const q of labs) { const pk = M.interpAt(q.s.x, q.s.y, q.l.x); if (Number.isFinite(pk)) ymax = Math.max(ymax, pk + off[q.si]); }
      if (!Number.isFinite(ymin)) { ymin = 0; ymax = 1; }
      if (!fig.stack) { // překryv: skutečná maxima (úzké pásy mezi body mřížky) + rezerva nahoře
        for (const s of specs) for (const o of segL) { const [i0, i1] = M.rangeIdx(s.x, Math.min(o.a, o.b), Math.max(o.a, o.b)); for (let k = i0; k < i1; k++) if (Number.isFinite(s.y[k]) && s.y[k] > ymax) ymax = s.y[k]; }
        ymax += 0.05 * (ymax - ymin);
      }
      scale = ph / ((ymax - ymin) || 1);
    }
    const Y = (v) => T + ph - (v - ymin) * scale;
    lay.Y = Y; lay.off = off; lay.dbg = { ymin, ymax, scale, labs: labs.map((q) => [q.si, q.X, q.ext]) };
    // --- SVG ---
    const colorOf = (s) => (fig.colorMode === 'black' ? '#000' : (pal && pal[s.id]) || s.color);
    // křivky (decimace min/max na bod, mezery v datech = přerušení čáry)
    specs.forEach((s, i) => {
      const step = Math.abs(M.typicalStep(s.x)) || 1;
      const op = fig.highlight && fig.highlight !== s.id ? 0.35 : 1; const lw = fig.highlight === s.id ? fig.lw * 1.6 : fig.lw;
      let d = '';
      const pts = [];
      for (const o of segL) {
        const [i0, i1] = M.rangeIdx(s.x, o.a, o.b); let pen = false, bucket = null, lastX = NaN;
        const flush = () => { if (!bucket) return; const ys = bucket.mn === bucket.mx ? [bucket.mn] : (bucket.first < bucket.last ? [bucket.mn, bucket.mx] : [bucket.mx, bucket.mn]); for (const yy of ys) { d += (pen ? 'L' : 'M') + bucket.X.toFixed(2) + ' ' + Y(yy + off[i]).toFixed(2); pen = true; } bucket = null; };
        for (let k = i0; k < i1; k++) {
          const y = s.y[k]; if (!Number.isFinite(y)) { flush(); pen = false; continue; }
          if (k > i0 && s.x[k] - s.x[k - 1] > 4 * step) { flush(); pen = false; }
          const X = sxIn(o, s.x[k]); const Xr = Math.round(X * 2) / 2;
          if (bucket && bucket.X !== Xr) flush();
          if (!bucket) bucket = { X: Xr, mn: y, mx: y, first: k, last: k, iMn: k, iMx: k };
          else { if (y < bucket.mn) { bucket.mn = y; bucket.iMn = k; } if (y > bucket.mx) { bucket.mx = y; bucket.iMx = k; } bucket.first = bucket.iMn; bucket.last = bucket.iMx; }
          pts.push([X, Y(y + off[i])]); lastX = X;
        }
        flush();
      }
      out.push(`<path d="${d}" fill="none" stroke="${colorOf(s)}" stroke-width="${lw}" stroke-linejoin="round" stroke-linecap="round" opacity="${op}"/>`);
      lay.specs.push({ id: s.id, pts, i });
    });
    const topAt = (si, X0, X1) => { let m = Infinity; for (const p of lay.specs[si].pts) if (p[0] >= X0 && p[0] <= X1 && p[1] < m) m = p[1]; return m; };
    // jména a struktury
    specs.forEach((s, i) => {
      const v = vals[i]; let base = NaN; const k0 = rev ? 0 : 0;
      { const arr = []; for (let g = k0; g < Math.min(v.length, 40); g++) if (Number.isFinite(v[g])) arr.push(v[g]); arr.sort((p, q) => p - q); base = arr.length ? arr[arr.length >> 1] : 0; }
      const Yb = Y(base + off[i]); const nm = names[i];
      const op = fig.highlight && fig.highlight !== s.id ? 0.45 : 1;
      if (!fig.stack) return;
      const wN = measure(nm, fs, fig.nameBold, famM);
      let nx, ny, anchor;
      if (fig.namePos === 'margin') { nx = L - fs * 0.4 - yT * 0; anchor = 'end'; ny = Yb + fs * 0.33; }
      else { nx = L + 2; anchor = 'start'; ny = Math.min(Yb - fs * 0.35, topAt(i, L, L + 4 + wN) - fs * 0.3); }
      out.push(`<text x="${nx.toFixed(2)}" y="${ny.toFixed(2)}" font-size="${fs}" ${fig.nameBold ? 'font-weight="bold"' : ''} text-anchor="${anchor}" fill="${colorOf(s)}" opacity="${op}">${rich(nm)}</text>`);
      const bx = anchor === 'end' ? nx - wN : nx;
      lay.names.push({ id: s.id, x0: bx, x1: bx + wN, y0: ny - fs, y1: ny + 2 });
      if (fig.structs && s.sample && ST.hasStructure && ST.hasStructure(s.sample)) {
        const track = i < n - 1 ? (Y(off[i + 1]) - Y(off[i])) : ph * 0.3;
        let hS = M.clamp(Math.abs(track) * 0.9, fs * 3, 2.4 * PT), wS = hS * 1.4;
        let place = null;
        const sw = structWin[i];
        if (sw) { const bottom = Math.min(Yb, topAt(i, sw.x0, sw.x0 + sw.w)) - 1; hS = sw.h; wS = sw.w; place = { x0: sw.x0, bottom }; }
        // přiřazené pásy: zvýraznit atomy a připsat polohu pásu
        const key = ST.library.key(s.sample.name || s.name);
        const asg = fig.structAssign === false ? [] : S.discuss.filter((d) => d.atoms && d.atoms.length && d.sampleKey === key);
        const dm = ST.molDepict(s.sample, wS, hS, { avbl: Math.max(wS, hS) / 6, highlight: asg.flatMap((d) => d.atoms), color: colorOf(s), tags: asg.map((d) => ({ atoms: d.atoms, text: numTxt(d.x, 0, fig.lang) })), tagSize: fs * 0.75, tagMinH: fs * 5.5 });
        const svgM = dm ? dm.svg : '';
        const sxp = place ? place.x0 : (fig.namePos === 'margin' ? L + 2 : nx + wN + fs * 0.4);
        const syp = place ? place.bottom - hS : Yb - hS - 1;
        if (svgM) out.push(`<g transform="translate(${sxp.toFixed(2)},${syp.toFixed(2)})">${svgM.replace(/<svg /, `<svg x="0" y="0" `)}</g>`);
      }
    });
    if (!fig.stack) {
      // legenda vlevo nahoře
      // legenda do horního rohu, kde jsou křivky nejníž
      const wLg = Math.max(...names.map((t) => measure(t, fs, fig.nameBold, famM))) + fs * 2.4, hLg = fs * (0.6 + 1.25 * specs.length);
      const topAll = (X0, X1) => Math.min(...specs.map((_, si) => topAt(si, X0, X1)));
      const xl = topAll(W - R - wLg - 4, W - R) > topAll(L, L + wLg + 4) ? W - R - wLg - 2 : L + 4;
      void hLg;
      specs.forEach((s, i) => { const y = T + fs * (1.2 + i * 1.25); out.push(`<line x1="${xl}" y1="${y - fs * 0.33}" x2="${xl + fs * 1.6}" y2="${y - fs * 0.33}" stroke="${colorOf(s)}" stroke-width="${fig.lw * 1.3}"/><text x="${xl + 2 + fs * 1.9}" y="${y}" font-size="${fs}" ${fig.nameBold ? 'font-weight="bold"' : ''}>${rich(names[i])}</text>`); });
    }
    // popisky (po spektrech; rozestup proti sobě, nad křivkou)
    const lfs = fs * 0.9;
    for (let si = 0; si < n; si++) {
      const mine = labs.filter((q) => q.si === si).sort((p, q) => p.X - q.X);
      for (const q of mine) q.Xl = q.X;
      for (let it = 0; it < 30; it++) {
        let moved = false;
        for (let k = 1; k < mine.length; k++) {
          const need = mine[k - 1].half + mine[k].half + 0.5, d = mine[k].Xl - mine[k - 1].Xl;
          if (d < need) { const sh = (need - d) / 2; mine[k - 1].Xl -= sh; mine[k].Xl += sh; moved = true; }
        }
        if (!moved) break;
      }
      for (const q of mine) {
        const yv = M.interpAt(q.s.x, q.s.y, q.l.x); const Ya = Y(yv + off[si]);
        const x0 = Math.min(q.X, q.Xl) - q.half, x1 = Math.max(q.X, q.Xl) + q.half;
        let top = Math.min(topAt(si, x0, x1), Ya);
        const col = fig.colorMode === 'black' ? '#000' : '#000';
        const op = fig.highlight && fig.highlight !== q.s.id ? 0.45 : 1;
        let baseY = top - 2.5;
        if (q.l.kind === 'arrow') {
          const tip = Ya - 2, tail = Math.min(tip - fs * 1.2, top - fs * 1.2);
          out.push(`<g opacity="${op}"><line x1="${q.X.toFixed(2)}" y1="${tail.toFixed(2)}" x2="${q.X.toFixed(2)}" y2="${(tip - fs * 0.35).toFixed(2)}" stroke="${col}" stroke-width="${Math.max(0.5, fig.lw * 0.8)}"/><path d="M${(q.X - fs * 0.22).toFixed(2)} ${(tip - fs * 0.42).toFixed(2)} L${(q.X + fs * 0.22).toFixed(2)} ${(tip - fs * 0.42).toFixed(2)} L${q.X.toFixed(2)} ${tip.toFixed(2)} Z" fill="${col}"/></g>`);
          baseY = tail - 2;
        } else if (Math.abs(q.Xl - q.X) > 1) {
          out.push(`<line x1="${q.X.toFixed(2)}" y1="${(Ya - 1.5).toFixed(2)}" x2="${q.Xl.toFixed(2)}" y2="${(baseY + 1).toFixed(2)}" stroke="#666" stroke-width="0.4" opacity="${op}"/>`);
          baseY -= 1.5;
        }
        let lx = q.l.kind === 'arrow' ? q.X : q.Xl;
        if (q.l.dx || q.l.dy) {
          lx += q.l.dx || 0; baseY += q.l.dy || 0;
          if (q.l.kind !== 'arrow' && Math.hypot(q.l.dx || 0, q.l.dy || 0) > 3) out.push(`<line x1="${q.X.toFixed(2)}" y1="${(Ya - 1.5).toFixed(2)}" x2="${lx.toFixed(2)}" y2="${(baseY + 1).toFixed(2)}" stroke="#666" stroke-width="0.4" opacity="${op}"/>`);
        }
        if (fig.labelRot) out.push(`<text transform="translate(${(lx + lfs * 0.34).toFixed(2)},${baseY.toFixed(2)}) rotate(-90)" font-size="${lfs.toFixed(2)}" fill="${col}" opacity="${op}">${rich(q.text)}</text>`);
        else out.push(`<text x="${lx.toFixed(2)}" y="${baseY.toFixed(2)}" font-size="${lfs.toFixed(2)}" text-anchor="middle" fill="${col}" opacity="${op}">${rich(q.text)}</text>`);
        const bb = fig.labelRot ? { x0: lx - lfs * 0.6, x1: lx + lfs * 0.6, y0: baseY - q.tw - 2, y1: (q.l.kind === 'arrow' ? Ya : baseY + 2) } : { x0: lx - q.tw / 2 - 2, x1: lx + q.tw / 2 + 2, y0: baseY - lfs, y1: baseY + 2 };
        lay.labels.push(Object.assign(bb, { id: q.l.id }));
      }
    }
    // osa X
    const axY = T + ph + 2, axW = Math.max(0.5, fig.lw * 0.8);
    const tickFont = fs;
    for (const o of segL) {
      out.push(`<line x1="${o.x0.toFixed(2)}" y1="${axY}" x2="${(o.x0 + o.w).toFixed(2)}" y2="${axY}" stroke="#000" stroke-width="${axW}"/>`);
      if (fig.axis === 'box') out.push(`<line x1="${o.x0.toFixed(2)}" y1="${T}" x2="${(o.x0 + o.w).toFixed(2)}" y2="${T}" stroke="#000" stroke-width="${axW}"/>`);
      const tk = M.ticks(o.a, o.b, Math.max(1, Math.floor(o.w / (tickFont * 3.2))));
      const dec = stepDec(tk.step);
      for (const t of tk.ticks) {
        const X = sxIn(o, t); if (X < o.x0 - 0.5 || X > o.x0 + o.w + 0.5) continue;
        out.push(`<line x1="${X.toFixed(2)}" y1="${axY}" x2="${X.toFixed(2)}" y2="${axY + 3}" stroke="#000" stroke-width="${axW}"/>`);
        if (fig.axis === 'box') out.push(`<line x1="${X.toFixed(2)}" y1="${T}" x2="${X.toFixed(2)}" y2="${T + 3}" stroke="#000" stroke-width="${axW}"/>`);
        out.push(`<text x="${X.toFixed(2)}" y="${(axY + 4 + fs * 0.95).toFixed(2)}" font-size="${tickFont}" text-anchor="middle">${numTxt(t, dec, lang)}</text>`);
      }
      for (const t of tk.minor || []) { const X = sxIn(o, t); if (X < o.x0 || X > o.x0 + o.w) continue; out.push(`<line x1="${X.toFixed(2)}" y1="${axY}" x2="${X.toFixed(2)}" y2="${axY + 1.6}" stroke="#000" stroke-width="${axW * 0.8}"/>`); }
    }
    if (fig.axis === 'box') {
      out.push(`<line x1="${segL[0].x0}" y1="${T}" x2="${segL[0].x0}" y2="${axY}" stroke="#000" stroke-width="${axW}"/>`);
      const lo = segL[segL.length - 1]; out.push(`<line x1="${lo.x0 + lo.w}" y1="${T}" x2="${lo.x0 + lo.w}" y2="${axY}" stroke="#000" stroke-width="${axW}"/>`);
    }
    // značky přerušení //
    for (let k = 0; k < segL.length - 1; k++) {
      const xm = (segL[k].x0 + segL[k].w + segL[k + 1].x0) / 2, h = fs * 0.45;
      for (const yy of fig.axis === 'box' ? [axY, T] : [axY]) for (const dx of [-1.4, 1.4]) out.push(`<line x1="${(xm + dx - h * 0.35).toFixed(2)}" y1="${(yy + h).toFixed(2)}" x2="${(xm + dx + h * 0.35).toFixed(2)}" y2="${(yy - h).toFixed(2)}" stroke="#000" stroke-width="${axW}"/>`);
    }
    const ut = SS.units.x[xu] || {}; const xt = lang === 'cs' ? ut.cs : ut.en;
    out.push(`<text x="${(L + pw / 2).toFixed(2)}" y="${(H - 3).toFixed(2)}" font-size="${fs}" text-anchor="middle">${xmlEsc(xt || '')}</text>`);
    if (yNums) {
      // osa Y s hodnotami (překryv)
      const X0 = segL[0].x0, tk = M.ticks(ymin, ymax, Math.max(2, Math.floor(ph / (fs * 2.6)))); const dec = stepDec(tk.step);
      if (fig.axis !== 'box') out.push(`<line x1="${X0}" y1="${T}" x2="${X0}" y2="${axY}" stroke="#000" stroke-width="${axW}"/>`);
      for (const t of tk.ticks) {
        const yy = Y(t); if (yy < T - 0.5 || yy > T + ph + 0.5) continue;
        out.push(`<line x1="${X0}" y1="${yy.toFixed(2)}" x2="${(X0 + 3).toFixed(2)}" y2="${yy.toFixed(2)}" stroke="#000" stroke-width="${axW}"/><text x="${(X0 - 2).toFixed(2)}" y="${(yy + fs * 0.35).toFixed(2)}" font-size="${fs}" text-anchor="end">${numTxt(t, dec, lang).replace('-', '−')}</text>`);
      }
    }
    if (fig.yTitle) {
      const yu = specs[0].yUnit; const normd = specs.some((s) => s.steps.some((q) => !q.off && /^norm/.test(q.op)));
      const yl = yu === 'A' ? (normd || !yNums ? (lang === 'cs' ? 'Absorbance (rel.)' : 'Absorbance (a.u.)') : 'Absorbance') : (lang === 'cs' ? 'Intenzita (rel.)' : 'Intensity (a.u.)');
      out.push(`<text transform="translate(${(fs * 1.0).toFixed(2)},${(T + ph / 2).toFixed(2)}) rotate(-90)" font-size="${fs}" text-anchor="middle">${yl}</text>`);
    }
    return { parts: out.join(''), lay };
  }

  /** Skupina pro panel: IR a Raman zvlášť (stejný vzorek = stejná barva a jméno). */
  const groupKey = (s) => (ST.isRaman(s) ? 'raman' : s.xUnit);
  function build(fig) {
    const specs = specsOfFig(fig);
    const W = fig.w * PT, H = fig.h * PT, fs = fig.fs, fam = fig.font === 'Times' ? "'Times New Roman', Times, serif" : 'Arial, Helvetica, sans-serif';
    const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${fig.w}cm" height="${fig.h}cm" viewBox="0 0 ${W.toFixed(2)} ${H.toFixed(2)}" font-family="${fam}"><rect width="100%" height="100%" fill="#fff"/>`;
    const lay = { W, H, panels: [], labels: [], names: [], autoSegs: [] };
    if (!specs.length) return { svg: head + `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="${fs}" fill="#888">${fig.lang === 'cs' ? 'Žádná spektra' : 'No spectra'}</text></svg>`, lay }; // i18n-ok: figure language
    const groups = new Map();
    for (const s of specs) { const k = groupKey(s); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
    // barva podle vzorku: první spektrum vzorku určuje barvu i v dalších panelech
    const pal = {}; const bySample = {};
    for (const s of specs) { const k = ST.library.key((s.sample && s.sample.name) || s.name); if (bySample[k]) pal[s.id] = bySample[k]; else bySample[k] = s.color; }
    const gl = Array.from(groups.entries());
    const tot = specs.length; let y0 = 0; const out = [head];
    gl.forEach(([k, g], gi) => {
      const h = gl.length === 1 ? H : Math.max(H * 0.3, H * g.length / tot);
      const hh = gi === gl.length - 1 ? H - y0 : h;
      const r = buildPanel(fig, g, W, hh, pal);
      out.push(`<g transform="translate(0,${y0.toFixed(2)})">${r.parts}</g>`);
      if (gl.length > 1) out.push(`<text x="${(W - 3).toFixed(2)}" y="${(y0 + fs * 1.1).toFixed(2)}" font-size="${fs}" font-weight="bold" text-anchor="end">${k === 'raman' ? 'Raman' : k === 'cm-1' ? 'IR' : k === 'nm' ? 'UV-Vis' : k === 'ppm' ? 'NMR' : xmlEsc(k)}</text>`);
      lay.panels.push({ y0, h: hh, lay: r.lay, key: k });
      for (const b of r.lay.labels) lay.labels.push(Object.assign({}, b, { y0: b.y0 + y0, y1: b.y1 + y0 }));
      for (const b of r.lay.names) lay.names.push(Object.assign({}, b, { y0: b.y0 + y0, y1: b.y1 + y0 }));
      if (gi === 0) lay.autoSegs = r.lay.autoSegs;
      y0 += hh;
    });
    out.push('</svg>');
    return { svg: out.join(''), lay };
  }
  ST.buildFigure = build;

  // ======================= EXPORT =======================
  const fileBase = (fig) => (fig.name || 'obrazek').replace(/[^\w\-.]+/g, '_');
  function svgText(fig) { return '<?xml version="1.0" encoding="UTF-8"?>\n' + build(fig).svg; }
  function toPNG(fig, dpi) {
    return new Promise((res, rej) => {
      const svg = build(fig).svg;
      const img = new Image();
      img.onload = () => {
        const cv = document.createElement('canvas'); cv.width = Math.round(fig.w / 2.54 * dpi); cv.height = Math.round(fig.h / 2.54 * dpi);
        const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(img, 0, 0, cv.width, cv.height);
        cv.toBlob((b) => (b ? res(b) : rej(new Error(__('Could not create PNG')))), 'image/png');
      };
      img.onerror = () => rej(new Error(__('Cannot render SVG')));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
  }
  ST.figureToPNG = toPNG;
  async function exportPNG(fig, dpi) { try { const b = await toPNG(fig, dpi); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = fileBase(fig) + '.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); } catch (e) { ST.toast(ST.errT(e.message), 'err'); } }
  async function copyPNG(fig) {
    try {
      const b = await toPNG(fig, 300);
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': b })]);
      ST.toast(__('Figure copied – paste into PowerPoint or Word (Ctrl+V).'), 'ok');
    } catch (e) { ST.toast(__('The browser did not allow copying the figure – use Export PNG.'), 'err', 6000); }
  }

  // ======================= ŠABLONY =======================
  const TPLK = 'spektraStudio.figTemplates';
  const templates = {
    all: () => { try { return JSON.parse(localStorage.getItem(TPLK) || '[]'); } catch (e) { return []; } },
    save: (name, fig) => { const a = templates.all().filter((t) => t.name !== name); const st = {}; STYLE_KEYS.forEach((k) => { st[k] = fig[k]; }); a.push({ name, style: st }); localStorage.setItem(TPLK, JSON.stringify(a)); },
    remove: (name) => localStorage.setItem(TPLK, JSON.stringify(templates.all().filter((t) => t.name !== name))),
  };

  // ======================= UI =======================
  let sel = null; // {type:'spec'|'label', id}
  let lastLay = null, liveUndo = false;
  function change(label, mut, opt = {}) {
    const fig = figOf(); if (!fig) return;
    if (opt.live) { if (!liveUndo) { ST.pushUndo(label); liveUndo = true; } } else { ST.pushUndo(label); liveUndo = false; }
    mut(fig); S.dirty = true;
    if (opt.live) { renderPage(); ST.autosave(); } else ST.emit('figure');
  }
  const endLive = () => { liveUndo = false; ST.emit('figure'); };

  function renderPage() {
    const fig = figOf(); const host = $('figPage'); if (!fig || !host) return;
    const r = build(fig); lastLay = r.lay;
    host.innerHTML = r.svg;
    const svg = host.querySelector('svg');
    // velikost na obrazovce: vejít se do plochy (bez zvětšení nad 2×)
    const st = $('figStage'); const sw = st.clientWidth - 48, sh = st.clientHeight - 48;
    const k = Math.min(sw / r.lay.W, sh / r.lay.H, 2.6);
    svg.style.width = (r.lay.W * k) + 'px'; svg.style.height = (r.lay.H * k) + 'px';
    // zvýraznění výběru
    if (sel) {
      const ov = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      let bb = null;
      if (sel.type === 'label') bb = r.lay.labels.find((q) => q.id === sel.id);
      if (sel.type === 'spec') bb = r.lay.names.find((q) => q.id === sel.id);
      if (bb) { ov.innerHTML = `<rect x="${bb.x0 - 1}" y="${bb.y0 - 1}" width="${bb.x1 - bb.x0 + 2}" height="${bb.y1 - bb.y0 + 2}" fill="none" stroke="#2f6fde" stroke-width="0.8" stroke-dasharray="2 1.5"/>`; svg.appendChild(ov); }
    }
    $('figInfo').textContent = `${fmt(fig.w, 1)} × ${fmt(fig.h, 1)} ${__('cm · font')} ${fig.fs} pt`;
  }
  function svgPoint(e) {
    const svg = $('figPage').querySelector('svg'); if (!svg) return null;
    const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
    const m = svg.getScreenCTM(); if (!m) return null; const q = p.matrixTransform(m.inverse()); return { x: q.x, y: q.y };
  }
  // tažení popisku myší (posun se uloží k popisku a jde s ním při změně rozměru)
  let drag = null, dragged = false;
  function onPageDown(e) {
    const fig = figOf(); const p = svgPoint(e); if (!fig || !p || !lastLay || e.button !== 0) return;
    const lb = lastLay.labels.find((b) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1); if (!lb) return;
    const l = fig.labels.find((q) => q.id === lb.id); if (!l) return;
    drag = { id: l.id, p, dx: l.dx || 0, dy: l.dy || 0, moved: false }; dragged = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPageMove(e) {
    if (!drag) return; const p = svgPoint(e); if (!p) return;
    const ddx = p.x - drag.p.x, ddy = p.y - drag.p.y;
    if (!drag.moved && Math.hypot(ddx, ddy) < 2) return;
    drag.moved = true;
    change(__('Move label'), (f) => { const l = f.labels.find((q) => q.id === drag.id); if (l) { l.dx = Math.round((drag.dx + ddx) * 10) / 10; l.dy = Math.round((drag.dy + ddy) * 10) / 10; } }, { live: true });
  }
  function onPageUp() { if (drag && drag.moved) { dragged = true; sel = { type: 'label', id: drag.id }; endLive(); } drag = null; }
  function onPageClick(e) {
    if (dragged) { dragged = false; return; }
    const fig = figOf(); const p = svgPoint(e); if (!fig || !p || !lastLay) return;
    const inBox = (b) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
    const lb = lastLay.labels.find(inBox); if (lb) { sel = { type: 'label', id: lb.id }; ST.emit('figure'); return; }
    const nm = lastLay.names.find(inBox); if (nm) { sel = { type: 'spec', id: nm.id }; ST.emit('figure'); return; }
    // panel pod kurzorem a nejbližší křivka svisle (souřadnice panelu)
    const pn = lastLay.panels.find((q) => p.y >= q.y0 && p.y < q.y0 + q.h); if (!pn) return;
    const PL = pn.lay, py = p.y - pn.y0;
    let best = null, bd = Infinity;
    for (const sp of PL.specs) for (const q of sp.pts) { if (Math.abs(q[0] - p.x) > 1.2) continue; const d = Math.abs(q[1] - py); if (d < bd) { bd = d; best = sp; } }
    const fs = fig.fs;
    if (!best || bd > Math.max(6, fs * 0.9)) { sel = null; ST.emit('figure'); return; }
    const s = ST.get(best.id); const x = PL.ix(p.x);
    // tolerance kliknutí v jednotkách x (≈ 1 písmeno)
    const tolX = Math.abs(PL.ix(p.x + fs) - x) || tolOf(s);
    const pk = nearestPeak(s, x, Math.max(tolX, 3));
    if (pk || e.shiftKey) {
      const kind = e.shiftKey || (pk && pk.sh) ? 'arrow' : 'band';
      const xx = pk ? pk.x : Math.round(x);
      if (fig.labels.some((l) => l.specId === s.id && Math.abs(l.x - xx) < 0.5)) { sel = { type: 'label', id: fig.labels.find((l) => l.specId === s.id && Math.abs(l.x - xx) < 0.5).id }; ST.emit('figure'); return; }
      const id = SS.uid();
      change(kind === 'arrow' ? __('Arrow to shoulder') : __('Band label'), (f) => f.labels.push({ id, specId: s.id, x: xx, text: null, kind }));
      sel = { type: 'label', id }; ST.emit('figure');
      // nabídka: stejný pás v ostatních spektrech
      return;
    }
    sel = { type: 'spec', id: s.id }; ST.emit('figure');
  }

  // ---------- pravý panel ----------
  const PALETTE = ['#000000', '#d62728', '#1f4fd6', '#2ca02c', '#ff7f0e', '#9467bd', '#8c564b', '#e377c2', '#17becf', '#7f7f7f', '#b8860b', '#004d40'];
  function rightPanel(el) {
    const fig = figOf(); if (!fig) { el.innerHTML = ''; return; }
    if (sel && sel.type === 'label') { const l = fig.labels.find((q) => q.id === sel.id); if (l) return rightLabel(el, fig, l); sel = null; }
    if (sel && sel.type === 'spec') { const s = ST.get(sel.id); if (s && fig.specIds.includes(s.id)) return rightSpec(el, fig, s); sel = null; }
    const all = S.spectra; const inFig = new Set(fig.specIds);
    const order = fig.specIds.map((id) => ST.get(id)).filter(Boolean).concat(all.filter((s) => !inFig.has(s.id)));
    const tpl = templates.all();
    let h = `<div class="sec"><h3>${__('Spectra in figure')}<span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">${fig.specIds.length}${fig.specIds.length > 6 ? __(' – at most 6 recommended') : ''}</span></h3><div id="figSpecs">`;
    h += order.map((s) => { const on = inFig.has(s.id); return `<div class="fig-spec${on ? '' : ' off'}" data-id="${s.id}"><input type="checkbox" ${on ? 'checked' : ''} data-inc="${s.id}"><span class="sw" style="background:${s.color}"></span><span class="nm">${esc(fig.names[s.id] || (s.sample && s.sample.name) || s.name)}</span>${on ? `<button class="ghost icon sm" data-up="${s.id}" title="${__('Up')}">↑</button><button class="ghost icon sm" data-dn="${s.id}" title="${__('Down')}">↓</button>` : ''}</div>`; }).join('');
    h += `</div><p class="hint">${__('Click a name or curve in the figure = color and highlight.')}</p></div>`;
    h += `<div class="sec"><h3>${__('Format')}</h3><div class="row"><select id="fgFmt">${Object.entries(FORMATS).map(([k, f]) => `<option value="${k}" ${fig.format === k ? 'selected' : ''}>${f.label}</option>`).join('')}</select></div>
      <div class="row" style="margin-top:6px"><input type="number" id="fgW" value="${fig.w}" step="0.1" min="3" style="width:64px"> × <input type="number" id="fgH" value="${fig.h}" step="0.1" min="3" style="width:64px"> cm</div>
      <div class="row" style="margin-top:6px"><span class="hint">${__('font')}</span><input type="number" id="fgFs" value="${fig.fs}" step="0.5" min="4" style="width:56px"><span class="hint">pt</span><select id="fgFont"><option value="Arial" ${fig.font !== 'Times' ? 'selected' : ''}>Arial</option><option value="Times" ${fig.font === 'Times' ? 'selected' : ''}>Times</option></select><span class="hint">${__('line')}</span><input type="number" id="fgLw" value="${fig.lw}" step="0.1" min="0.2" style="width:52px"></div>
      <div class="row" style="margin-top:6px"><div class="seg"><button data-lang="en" class="${fig.lang !== 'cs' ? 'on' : ''}">English</button><button data-lang="cs" class="${fig.lang === 'cs' ? 'on' : ''}">Česky</button></div></div></div>`; // i18n-ok: figure language name
    h += `<div class="sec"><h3>${__('Layout')}</h3>
      <div class="row"><div class="seg"><button data-stack="1" class="${fig.stack ? 'on' : ''}">${__('Stacked')}</button><button data-stack="0" class="${fig.stack ? '' : 'on'}">${__('Overlay')}</button></div></div>
      ${fig.stack ? `<div class="field"><label>${__('Spacing')} <b id="fgSpV">${Math.round(fig.spacing * 100)} %</b></label><input type="range" id="fgSp" min="0" max="0.6" step="0.01" value="${fig.spacing}"></div>` : ''}
      <div class="row"><span class="hint">${__('names')}</span><div class="seg"><button data-np="inside" class="${fig.namePos !== 'margin' ? 'on' : ''}">${__('at curve')}</button><button data-np="margin" class="${fig.namePos === 'margin' ? 'on' : ''}">${__('left margin')}</button></div><label><input type="checkbox" id="fgNB" ${fig.nameBold ? 'checked' : ''}> ${__('bold')}</label></div>
      <div class="row" style="margin-top:6px"><span class="hint">${__('axes')}</span><div class="seg"><button data-ax="minimal" class="${fig.axis !== 'box' ? 'on' : ''}">${__('bottom only')}</button><button data-ax="box" class="${fig.axis === 'box' ? 'on' : ''}">${__('box')}</button></div><label><input type="checkbox" id="fgYT" ${fig.yTitle ? 'checked' : ''}> ${__('Y axis title')}</label>${fig.stack ? '' : `<label><input type="checkbox" id="fgYN" ${fig.yNums ? 'checked' : ''}> ${__('Y values')}</label>`}</div>
      <div class="row" style="margin-top:6px"><span class="hint">${__('colors')}</span><div class="seg"><button data-cm="own" class="${fig.colorMode !== 'black' ? 'on' : ''}">${__('custom')}</button><button data-cm="black" class="${fig.colorMode === 'black' ? 'on' : ''}">${__('black')}</button></div><label><input type="checkbox" id="fgSt" ${fig.structs ? 'checked' : ''}> ${__('structures')}</label>${fig.structs ? `<label title="${__('Highlight atoms assigned to bands (Analysis → Bands for discussion → ⚛)')}"><input type="checkbox" id="fgSA" ${fig.structAssign !== false ? 'checked' : ''}> ${__('assignment')}</label>` : ''}</div></div>`;
    const segs = fig.breaksAuto ? (lastLay && lastLay.autoSegs) || [] : fig.segments || [];
    h += `<div class="sec"><h3>${__('X axis breaks')}</h3><div class="row"><label><input type="checkbox" id="fgBA" ${fig.breaksAuto ? 'checked' : ''}> ${__('automatic (where there are no bands)')}</label></div>
      <div id="fgSegs">${segs.map((q, k) => `<div class="row" style="margin:3px 0"><input type="number" data-sa="${k}" value="${Math.round(q[0])}" style="width:70px" ${fig.breaksAuto ? 'disabled' : ''}> – <input type="number" data-sb="${k}" value="${Math.round(q[1])}" style="width:70px" ${fig.breaksAuto ? 'disabled' : ''}>${fig.breaksAuto ? '' : `<button class="ghost icon sm" data-sd="${k}" title="${__('Remove segment')}">✕</button>`}</div>`).join('')}</div>
      ${fig.breaksAuto ? `<p class="hint">${__('Edit manually: untick “automatic” – segments stay and can be changed.')}</p>` : `<div class="row"><button id="fgSegAdd">${__('+ segment')}</button></div>`}</div>`;
    h += `<div class="sec"><h3>${__('Band labels')}<span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">${fig.labels.length || ''}</span></h3>
      <p class="hint">${__('Click a band in the figure = label (number filled in). Shift+click = arrow to shoulder. Click a label = edit.')}</p>
      <div class="row"><label><input type="checkbox" id="fgLR" ${fig.labelRot ? 'checked' : ''}> ${__('vertical')}</label><button id="fgLD" ${S.discuss.length ? '' : 'disabled'} title="${__('Labels from bands marked in Analysis')}">${__('From discussion bands (')}${S.discuss.length})</button>${fig.labels.length ? `<button id="fgLX">${__('Delete all')}</button>` : ''}</div></div>`;
    h += `<div class="sec"><h3>${__('Style template')}</h3><div class="row"><button id="fgTS">${__('Save style…')}</button>${tpl.length ? `<button id="fgTA">${__('Apply ▾')}</button>` : ''}</div><p class="hint">${__('Size, font, lines, axes, breaks and spacing. New data just “pour” into it.')}</p></div>`;
    h += `<div class="sec"><h3>Export</h3><div class="row"><button class="primary" id="fgPNG">PNG 600 dpi</button><button id="fgSVG">SVG</button><button id="fgCopy" title="${__('To clipboard – paste into PowerPoint/Word')}">${__('Copy')}</button></div><p class="hint">${__('SVG can be edited further in Inkscape or Illustrator. PDF: print the SVG to PDF.')}</p></div>`;
    el.innerHTML = h;
    // vazby
    el.querySelectorAll('[data-inc]').forEach((c) => c.addEventListener('change', () => change(__('Spectra in figure'), (f) => { const id = c.dataset.inc; if (c.checked) { if (!f.specIds.includes(id)) f.specIds.push(id); } else f.specIds = f.specIds.filter((q) => q !== id);
      // výška článkových formátů roste s počtem spekter a panelů (IR + Raman)
      if (!FORMATS[f.format].h) { const sp = specsOfFig(f); const ng = new Set(sp.map(groupKey)).size; f.h = Math.round((autoH(f.format, sp.length) + (ng - 1) * 2.2) * 10) / 10; } })));
    el.querySelectorAll('[data-up],[data-dn]').forEach((b) => b.addEventListener('click', () => change(__('Spectrum order'), (f) => { const id = b.dataset.up || b.dataset.dn; const i = f.specIds.indexOf(id); const j = i + (b.dataset.up ? -1 : 1); if (j < 0 || j >= f.specIds.length) return; [f.specIds[i], f.specIds[j]] = [f.specIds[j], f.specIds[i]]; })));
    $('fgFmt').addEventListener('change', (e) => change(__('Format'), (f) => { const F = FORMATS[e.target.value]; f.format = e.target.value; f.w = F.w; f.h = Math.round(autoH(e.target.value, f.specIds.length) * 10) / 10; f.fs = F.fs; f.lw = F.lw; }));
    const num = (id, key, lab, min) => $(id).addEventListener('change', (e) => { const v = +e.target.value; if (v >= min) change(lab, (f) => { f[key] = v; }); });
    num('fgW', 'w', __('Width'), 3); num('fgH', 'h', __('Height'), 3); num('fgFs', 'fs', __('Font'), 4); num('fgLw', 'lw', __('Line width'), 0.1);
    $('fgFont').addEventListener('change', (e) => change(__('Font'), (f) => { f.font = e.target.value; }));
    const seg = (attr, key, lab, conv) => el.querySelectorAll(`[data-${attr}]`).forEach((b) => b.addEventListener('click', () => change(lab, (f) => { f[key] = conv ? conv(b.dataset[attr]) : b.dataset[attr]; })));
    seg('lang', 'lang', __('Language')); seg('stack', 'stack', __('Layout'), (v) => v === '1'); seg('np', 'namePos', __('Names')); seg('ax', 'axis', __('Axes')); seg('cm', 'colorMode', __('Colors'));
    if ($('fgSp')) { $('fgSp').addEventListener('input', (e) => { $('fgSpV').textContent = Math.round(e.target.value * 100) + ' %'; change(__('Spacing'), (f) => { f.spacing = +e.target.value; }, { live: true }); }); $('fgSp').addEventListener('change', endLive); }
    const chk = (id, key, lab) => $(id).addEventListener('change', (e) => change(lab, (f) => { f[key] = e.target.checked; }));
    chk('fgNB', 'nameBold', __('Bold names')); chk('fgYT', 'yTitle', __('Y-axis title')); if ($('fgYN')) chk('fgYN', 'yNums', __('Values on Y axis')); chk('fgSt', 'structs', __('Structures')); if ($('fgSA')) $('fgSA').addEventListener('change', (e) => change(__('Assignments in structure'), (f) => { f.structAssign = e.target.checked; })); chk('fgLR', 'labelRot', __('Vertical labels'));
    $('fgBA').addEventListener('change', (e) => change(__('Axis break'), (f) => { f.breaksAuto = e.target.checked; if (!f.breaksAuto) f.segments = ((lastLay && lastLay.autoSegs) || []).map((q) => [Math.round(q[0]), Math.round(q[1])]); }));
    el.querySelectorAll('[data-sa],[data-sb]').forEach((inp) => inp.addEventListener('change', () => change(__('Axis segment'), (f) => { const k = +(inp.dataset.sa ?? inp.dataset.sb); f.segments[k][inp.dataset.sa != null ? 0 : 1] = +inp.value; })));
    el.querySelectorAll('[data-sd]').forEach((b) => b.addEventListener('click', () => change(__('Segment removal'), (f) => { f.segments.splice(+b.dataset.sd, 1); })));
    if ($('fgSegAdd')) $('fgSegAdd').addEventListener('click', () => change(__('Segment added'), (f) => { const sp = specsOfFig(f)[0]; const a = sp ? sp.x[0] : 0, b = sp ? sp.x[sp.x.length - 1] : 1; f.segments.push([Math.round(a), Math.round(b)]); }));
    $('fgLD').addEventListener('click', () => { let n = 0; change(__('Labels from discussion bands'), (f) => { n = labelsFromDiscuss(f); }); ST.status(`${__('Added')} ${n} ${ST.tn(n, 'label', 'labels')}.`); });
    if ($('fgLX')) $('fgLX').addEventListener('click', () => change(__('Delete labels'), (f) => { f.labels = []; }));
    $('fgTS').addEventListener('click', () => ST.prompt(__('Save figure style as template'), __('Name'), fig.format === 'article' ? __('Article – IR stack') : __('Presentation'), (name) => { templates.save(name, fig); ST.toast(`${__('Template “')}${name}${__('” saved.')}`, 'ok'); ST.emit('figure'); }));
    if ($('fgTA')) $('fgTA').addEventListener('click', (e) => ST.menu(e.currentTarget, templates.all().map((t) => ({ label: t.name, run: () => change(`${__('Template')} ${t.name}`, (f) => { Object.assign(f, JSON.parse(JSON.stringify(t.style))); if (!f.breaksAuto && !Array.isArray(f.segments)) f.breaksAuto = true; }) })).concat([{ sep: true }], templates.all().map((t) => ({ label: `${__('Delete “')}${t.name}“`, run: () => { templates.remove(t.name); ST.emit('figure'); } })))));
    $('fgPNG').addEventListener('click', () => exportPNG(fig, 600));
    $('fgSVG').addEventListener('click', () => ST.download(svgText(fig), fileBase(fig) + '.svg', 'image/svg+xml'));
    $('fgCopy').addEventListener('click', () => copyPNG(fig));
  }
  function rightSpec(el, fig, s) {
    const nm = fig.names[s.id] || (s.sample && s.sample.name) || s.name;
    el.innerHTML = `<div class="sec"><h3>${__('Curve')}<span class="sp"></span><button class="ghost sm" id="fsBack">${__('← back')}</button></h3>
      <div class="field"><label>${__('Name in figure')} <span class="hint">${__('*italic*')}</span></label><input type="text" id="fsName" value="${esc(nm)}" style="width:100%"></div>
      <div class="field"><label>${__('Color')} <span class="hint">${__('remembered per sample')}</span></label><div class="chips">${PALETTE.map((c) => `<button class="swb${c.toLowerCase() === String(s.color).toLowerCase() ? ' on' : ''}" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('')}<input type="color" id="fsCol" value="${/^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#000000'}"></div></div>
      <div class="row"><label><input type="checkbox" id="fsHi" ${fig.highlight === s.id ? 'checked' : ''}> ${__('highlight (dim others)')}</label></div>
      <div class="row" style="margin-top:8px"><button id="fsLab">${__('Labels from the same bands of other spectra')}</button></div>
      <p class="hint">${__('Labels on this curve:')} ${fig.labels.filter((l) => l.specId === s.id).length}</p></div>`;
    $('fsBack').addEventListener('click', () => { sel = null; ST.emit('figure'); });
    $('fsName').addEventListener('change', (e) => change(__('Name in figure'), (f) => { f.names[s.id] = e.target.value; }));
    const setCol = (c) => { ST.pushUndo(__('Curve color')); s.color = c; ST.library.put((s.sample && s.sample.name) || s.name, { color: c }); ST.emit('figure'); ST.emit('thumbs'); };
    el.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', () => setCol(b.dataset.c)));
    $('fsCol').addEventListener('change', (e) => setCol(e.target.value));
    $('fsHi').addEventListener('change', (e) => change(__('Highlight'), (f) => { f.highlight = e.target.checked ? s.id : null; }));
    $('fsLab').addEventListener('click', () => {
      // pásy, které mají popisek v jiném spektru → u tohoto jeho vlastní poloha
      let n = 0;
      change(__('Labels as on others'), (f) => {
        for (const l of f.labels.filter((q) => q.specId !== s.id)) {
          const p = nearestPeak(s, l.x, tolOf(s) * 1.5); if (!p) continue;
          if (f.labels.some((q) => q.specId === s.id && Math.abs(q.x - p.x) < tolOf(s) / 2)) continue;
          f.labels.push({ id: SS.uid(), specId: s.id, x: p.x, text: null, kind: p.sh ? 'arrow' : 'band' }); n++;
        }
      });
      ST.status(`${__('Added')} ${n} ${ST.tn(n, 'label', 'labels')}.`);
    });
  }
  function rightLabel(el, fig, l) {
    const s = ST.get(l.specId);
    const others = specsOfFig(fig).filter((q) => q !== s).map((q) => ({ q, p: nearestPeak(q, l.x, tolOf(q) * 1.5) })).filter((o) => o.p && !fig.labels.some((z) => z.specId === o.q.id && Math.abs(z.x - o.p.x) < 1));
    el.innerHTML = `<div class="sec"><h3>${__('Label')}<span class="sp"></span><button class="ghost sm" id="flBack">${__('← back')}</button></h3>
      <p class="hint">${esc(s ? s.name : '')} ${__('· band')} ${fmt(l.x, 1)}</p>
      <div class="field"><label>Text <span class="hint">${__('empty = position')}</span></label><input type="text" id="flText" value="${esc(l.text || '')}" placeholder="${Math.round(l.x)}" style="width:100%"></div>
      <div class="row"><div class="seg"><button data-k="band" class="${l.kind !== 'arrow' ? 'on' : ''}">${__('Number above band')}</button><button data-k="arrow" class="${l.kind === 'arrow' ? 'on' : ''}">${__('Arrow (shoulder)')}</button></div></div>
      ${others.length ? `<div class="row" style="margin-top:8px"><button id="flOthers" title="${others.map((o) => `${o.q.name}: ${fmt(o.p.x, 0)}`).join(', ')}">${__('Same band in the others too (')}${others.map((o) => fmt(o.p.x, 0)).join(', ')})</button></div>` : ''}
      <div class="row" style="margin-top:8px">${l.dx || l.dy ? `<button id="flReset">${__('Reset position')}</button>` : `<span class="hint">${__('The label can be dragged with the mouse.')}</span>`}<button id="flDel">${__('Delete label')}</button></div></div>`;
    $('flBack').addEventListener('click', () => { sel = null; ST.emit('figure'); });
    $('flText').addEventListener('change', (e) => change(__('Label text'), (f) => { const q = f.labels.find((z) => z.id === l.id); if (q) q.text = e.target.value.trim() || null; }));
    el.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => change(__('Label type'), (f) => { const q = f.labels.find((z) => z.id === l.id); if (q) q.kind = b.dataset.k; })));
    if ($('flOthers')) $('flOthers').addEventListener('click', () => change(__('Labels in others'), (f) => { for (const o of others) f.labels.push({ id: SS.uid(), specId: o.q.id, x: o.p.x, text: null, kind: o.p.sh ? 'arrow' : l.kind }); }));
    if ($('flReset')) $('flReset').addEventListener('click', () => change(__('Label reset'), (f) => { const q = f.labels.find((z) => z.id === l.id); if (q) { delete q.dx; delete q.dy; } }));
    $('flDel').addEventListener('click', () => { change(__('Label deletion'), (f) => { f.labels = f.labels.filter((z) => z.id !== l.id); }); sel = null; ST.emit('figure'); });
  }

  // ---------- modul ----------
  function ensureFigure() {
    if (figOf()) { if (!S.figId) S.figId = figOf().id; return figOf(); }
    if (!S.spectra.length) return null;
    const sel0 = ST.selected(); let base = (sel0.length > 1 ? sel0 : S.spectra.filter((s) => s.ready)); if (base.length < 1) base = S.spectra;
    const fig = newFigure(base.slice(0, 6));
    S.figures.push(fig); S.figId = fig.id; return fig;
  }
  ST.modules.figure = {
    workbar(el) {
      const fig = figOf();
      el.innerHTML = `<span class="title">${__('Figure')}</span>${S.figures.length ? `<select id="fgSel">${S.figures.map((f) => `<option value="${f.id}" ${fig && f.id === fig.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select><button class="ghost sm" id="fgRen" title="${__('Rename')}">✎</button><button class="ghost sm" id="fgNew" title="${__('New figure from selected spectra')}">${__('+ new')}</button><button class="ghost sm" id="fgDup" title="${__('Duplicate figure')}">${__('copy')}</button>${S.figures.length > 1 ? `<button class="ghost sm" id="fgDel" title="${__('Delete figure')}">${__('delete')}</button>` : ''}` : ''}<span class="sp"></span><span class="hint" id="figInfo"></span>`;
      if (!S.figures.length) return;
      $('fgSel').addEventListener('change', (e) => { S.figId = e.target.value; sel = null; ST.emit('all'); });
      $('fgRen').addEventListener('click', () => ST.prompt(__('Rename figure'), __('Name'), fig.name, (v) => change(__('Figure rename'), (f) => { f.name = v; })));
      $('fgNew').addEventListener('click', () => { ST.pushUndo(__('New figure')); const sl = ST.selected(); const f = newFigure((sl.length ? sl : S.spectra).slice(0, 6)); S.figures.push(f); S.figId = f.id; sel = null; ST.emit('all'); });
      $('fgDup').addEventListener('click', () => { ST.pushUndo(__('Duplicate figure')); const f = JSON.parse(JSON.stringify(fig)); f.id = SS.uid(); f.name = fig.name + ' (' + __('copy') + ')'; f.labels.forEach((l) => { l.id = SS.uid(); }); S.figures.push(f); S.figId = f.id; ST.emit('all'); });
      if ($('fgDel')) $('fgDel').addEventListener('click', () => ST.confirm(`${__('Delete “')}${fig.name}“?`, __('The data stay, only the figure is deleted. Can be undone with Undo.'), () => { ST.pushUndo(__('Figure deletion')); S.figures = S.figures.filter((f) => f !== fig); S.figId = S.figures[0] && S.figures[0].id; sel = null; ST.emit('all'); }));
    },
    work(el) {
      if (!S.spectra.length) { el.innerHTML = `<div class="empty-work"><h2>${__('Figure')}</h2><div>${__('Load spectra first.')}</div><div class="btns"><button data-cmd="demo">${__('Sample data')}</button></div></div>`; return; }
      const had = !!figOf(); ensureFigure();
      el.innerHTML = '<div class="fig-stage" id="figStage"><div class="fig-page" id="figPage"></div></div>';
      const pg = $('figPage');
      pg.addEventListener('click', onPageClick); pg.addEventListener('pointerdown', onPageDown); pg.addEventListener('pointermove', onPageMove); pg.addEventListener('pointerup', onPageUp);
      renderPage();
      if (!had) { ST.modules.figure.workbar($('workbar')); ST.autosave(); }
    },
    update() { if (!$('figPage')) return ST.modules.figure.work($('work')); renderPage(); },
    right: rightPanel,
    redraw() { renderPage(); },
    key(e, down) {
      if (!down) return false;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel && sel.type === 'label') { const id = sel.id; sel = null; change(__('Label deletion'), (f) => { f.labels = f.labels.filter((z) => z.id !== id); }); return true; }
      if (e.key === 'Escape' && sel) { sel = null; ST.emit('figure'); return true; }
      return false;
    },
  };
  window.addEventListener('resize', () => { if (S.module === 'figure') renderPage(); });
  ST.figureFormats = FORMATS;
  ST.figExport = (kind) => { const f = figOf(); if (!f) return ST.toast(__('No figure.'), 'err'); if (kind === 'png') exportPNG(f, 600); else if (kind === 'svg') ST.download(svgText(f), fileBase(f) + '.svg', 'image/svg+xml'); else copyPNG(f); };
})();
