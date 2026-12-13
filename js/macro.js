/* Spektra – přehratelné kroky zpracování (makra).
 * Každá úprava spektra je krok {op, p}. Kroky se ukládají ke spektru (s.steps), dají se uložit jako
 * pojmenované makro a přehrát na jiných spektrech nebo na dávce souborů. */
(function (root) {
  'use strict';
  const SS = root.SS, M = SS.math, P = SS.proc;
  const f = (v) => (Number.isFinite(v) ? +(+v).toPrecision(6) : v);
  const autoLambda = (n) => Math.min(1e13, Math.max(1e3, 1e6 * Math.pow(n / 1000, 4)));
  const reY = (q) => q.peaks.forEach((p) => { p.y = M.interpAt(q.x, q.y, p.x); });
  const DIP = (u) => SS.isDipUnit(u);

  const OPS = {
    cut: {
      label: (p) => `Vystřiženo ${f(p.a)}–${f(p.b)}`,
      run: (q, p) => {
        const o = P.deleteRange(q.x, q.y, p.a, p.b, q.sigma);
        if (o.x.length === q.x.length) throw new Error('v oblasti nejsou žádné body');
        q.x = o.x; q.y = o.y; q.sigma = o.sigma; q.peaks = q.peaks.filter((k) => k.x < p.a || k.x > p.b);
      },
    },
    fillNoise: {
      label: (p) => `Šum místo ${f(p.a)}–${f(p.b)}${Number.isFinite(p.refA) ? ` (vzor ${f(p.refA)}–${f(p.refB)})` : ''}`,
      run: (q, p) => {
        const o = P.fillNoise(q.x, q.y, p.a, p.b, { refA: p.refA, refB: p.refB, seed: p.seed });
        q.x = o.x; q.y = o.y; q.sigma = null; q.peaks = q.peaks.filter((k) => k.x < Math.min(p.a, p.b) || k.x > Math.max(p.a, p.b));
        return o.info;
      },
    },
    bridge: { label: (p) => `Přemostění ${f(p.a)}–${f(p.b)}`, run: (q, p) => { q.y = P.cutInterpolate(q.x, q.y, p.a, p.b); } },
    crop: {
      label: (p) => `Oříznutí ${f(p.a)}–${f(p.b)}`,
      run: (q, p) => {
        const o = P.crop(q.x, q.y, p.a, p.b, q.sigma); if (o.x.length < 2) throw new Error('v rozsahu nejsou data');
        q.x = o.x; q.y = o.y; q.sigma = o.sigma; q.peaks = q.peaks.filter((k) => k.x >= p.a && k.x <= p.b);
      },
    },
    toY: {
      label: (p) => `Převod Y → ${p.to}`,
      run: (q, p) => {
        if (q.yUnit === p.to) return;
        if (!(P.yConversions[q.yUnit] || []).includes(p.to)) throw new Error(`převod ${q.yUnit} → ${p.to} není možný`);
        q.y = P.convertY(q.y, q.yUnit, p.to); q.yUnit = p.to; q.sigma = null; reY(q);
      },
    },
    toX: {
      label: (p) => `Převod X → ${p.to}`,
      run: (q, p) => {
        if (q.xUnit === p.to || (q.xUnit === 'raman' && p.to === 'cm-1')) return;
        const x = P.convertX(q.x, q.xUnit, p.to);
        const r = M.sortXY(x, q.y, q.sigma); q.x = r.x; q.y = r.y; q.sigma = q.sigma ? r.e : null;
        q.peaks.forEach((k) => { k.x = P.convertX([k.x], q.xUnit, p.to)[0]; });
        q.xUnit = p.to;
      },
    },
    raman: {
      label: (p) => `Ramanův posun (laser ${p.laser} nm)`,
      run: (q, p) => {
        if (q.xUnit !== 'nm') throw new Error('osa X musí být v nm (absolutní vlnová délka)');
        const r = M.sortXY(P.toRamanShift(q.x, p.laser), q.y, q.sigma); q.x = r.x; q.y = r.y; q.sigma = q.sigma ? r.e : null; q.xUnit = 'raman'; q.peaks = [];
      },
    },
    setUnits: { label: (p) => `Jednotky ${p.x} / ${p.y}`, run: (q, p) => { q.xUnit = p.x; q.yUnit = p.y; } },
    baseline: {
      label: (p) => `Baseline (${{ anchors: 'ruční body', als: 'ALS', arpls: 'arPLS', rubber: 'rubberband', poly: 'polynom', rolling: 'rolling ball', const: 'konstanta', adaptive: 'adaptivní' }[p.method] || p.method}${p.method === 'adaptive' ? `, hrubost ${p.coarse ?? 15}${{ x: ' x', pts: ' b.' }[p.coarseUnit] || ' %'}${+p.offset ? `, posun ${f(p.offset)}` : ''}` : ''}${p.lambda === 'auto' ? ', automaticky' : ''})`,
      run: (q, p) => {
        const dip = p.above === 'auto' ? DIP(q.yUnit) : !!p.above;
        const o = Object.assign({}, p, { above: dip, lambda: p.lambda === 'auto' ? autoLambda(q.x.length) : p.lambda });
        if (p.method === 'anchors') {
          if (!p.anchorsX || !p.anchorsX.length) throw new Error('makro nemá body baseline');
          o.anchors = p.anchorsX.filter((x) => x >= q.x[0] && x <= q.x[q.x.length - 1]).map((x) => ({ x, y: p.snap !== false ? P.snapY(q.x, q.y, x, 2) : M.interpAt(q.x, q.y, x) }));
          if (o.anchors.length < 1) throw new Error('body baseline leží mimo rozsah spektra');
        }
        const b = P.computeBaseline(q.x, q.y, o);
        if (!b) throw new Error('baseline se nepodařilo spočítat');
        const mode = p.mode === 'auto' ? (dip && /^%?[TR]$/.test(q.yUnit) ? 'divide' : 'subtract') : p.mode;
        q.y = P.applyBaseline(q.y, b, mode, q.yUnit); if (mode === 'divide') q.sigma = null;
        reY(q);
        return b;
      },
    },
    offset: {
      label: (p) => `Offset: nula v oblasti ${f(p.a)}–${f(p.b)}`,
      run: (q, p) => {
        const a = Math.min(p.a, p.b), b = Math.max(p.a, p.b);
        let sm = 0, k = 0; for (let i = 0; i < q.x.length; i++) if (q.x[i] >= a && q.x[i] <= b && Number.isFinite(q.y[i])) { sm += q.y[i]; k++; }
        if (!k) throw new Error('oblast leží mimo data spektra');
        const m = sm / k; q.y = q.y.map((v) => v - m); reY(q);
      },
    },
    smooth: {
      label: (p) => `Vyhlazení (${{ sg: 'Savitzky–Golay', ma: 'klouzavý průměr', gauss: 'Gauss', median: 'medián' }[p.method] || p.method}, ${p.w} b.)`,
      run: (q, p) => {
        const w = Math.max(3, Math.round(p.w));
        q.y = p.method === 'sg' ? P.smoothSG(q.y, w, Math.round(p.ord || 2)) : p.method === 'ma' ? P.smoothMA(q.y, w) : p.method === 'gauss' ? P.smoothGauss(q.y, w / 4) : P.smoothMedian(q.y, w);
      },
    },
    norm: {
      label: (p) => `Normalizace (${{ max: 'maximum = 1', maxRange: `max. v ${f(p.a)}–${f(p.b)} = 1`, atX: `y(${f(p.x0)}) = 1` }[p.mode] || p.mode})`,
      run: (q, p) => {
        const old = q.y;
        q.y = P.normalize(q.x, q.y, p.mode, { a: p.a, b: p.b, x0: p.x0 });
        if (q.sigma) {
          let kb = 0; for (let i = 1; i < old.length; i++) if (Math.abs(old[i] - old[0]) > Math.abs(old[kb] - old[0])) kb = i;
          const ratio = kb ? (q.y[kb] - q.y[0]) / (old[kb] - old[0]) : 1;
          q.sigma = q.sigma.map((v) => v * Math.abs(ratio));
        }
        reY(q);
      },
    },
    const: {
      label: (p) => `${{ add: '+', sub: '−', mul: '×', div: '÷' }[p.op]} ${p.c}`,
      run: (q, p) => {
        if (p.op === 'div' && p.c === 0) throw new Error('dělení nulou');
        q.y = P.constOp(q.y, p.op, p.c);
        if (q.sigma && (p.op === 'mul' || p.op === 'div')) q.sigma = q.sigma.map((v) => (p.op === 'mul' ? v * Math.abs(p.c) : v / Math.abs(p.c)));
        reY(q);
      },
    },
    shiftX: { label: (p) => `Posun X o ${p.d}`, run: (q, p) => { q.x = q.x.map((v) => v + p.d); q.peaks.forEach((k) => { k.x += p.d; }); } },
    shiftY: { label: (p) => `Posun Y o ${p.d}`, run: (q, p) => { q.y = q.y.map((v) => v + p.d); q.peaks.forEach((k) => { k.y += p.d; }); } },
    resample: { label: (p) => `Převzorkování (krok ${p.step})`, run: (q, p) => { const o = P.resample(q.x, q.y, p.step); q.x = o.x; q.y = o.y; q.sigma = null; reY(q); } },
    despike: {
      label: () => 'Odstranění ostrých špiček',
      run: (q) => {
        let g = P.artifactSpikes(q.x, q.y, q.xUnit); if (!g.length && q.xUnit !== 'nm' && q.xUnit !== 'cm-1') g = P.findSpikes(q.y, 10, true);
        if (!g.length) return;
        const st = 2 * Math.abs(M.typicalStep(q.x));
        q.y = P.despike(q.y, 10, g).y;
        q.peaks = q.peaks.filter((k) => !g.some((r) => k.x >= Math.min(q.x[r[0]], q.x[r[1]]) - st && k.x <= Math.max(q.x[r[0]], q.x[r[1]]) + st));
      },
    },
    atr: {
      label: () => 'ATR korekce (A·ν/1000)',
      run: (q) => {
        if (q.xUnit !== 'cm-1' || q.yUnit !== 'A') throw new Error('ATR korekce potřebuje osu v cm⁻¹ a absorbanci');
        q.y = Float64Array.from(q.y, (v, i) => v * q.x[i] / 1000); reY(q);
      },
    },
    peaks: {
      label: (p) => `Hledání píků${p.shoulders ? ' a ramen' : ''}${p.range ? ` ${f(p.range[0])}–${f(p.range[1])}` : ''}${p.level != null ? `, hladina ${p.level === 'auto' ? 'auto' : f(p.level) + ' %'}` : ''}`,
      run: (q, p) => {
        const opt = Object.assign({}, p, { dips: p.dips === 'auto' || p.dips == null ? DIP(q.yUnit) : p.dips, spikes: P.artifactSpikes(q.x, q.y, q.xUnit) });
        let res = P.findPeaks(q.x, q.y, opt);
        if (p.level != null) {
          // hladina: pík musí být aspoň level % nejvyššího píku nad základní linií
          const base = P.peakLevelBase(q.x, q.y, opt.dips);
          const lv = p.level === 'auto' ? P.autoPeakLevel(base) : +p.level;
          const thr = lv / 100 * base.hmax;
          res = res.filter((k) => { return base.h[M.nearestIndex(q.x, k.x)] >= thr; });
        }
        const keep = p.range ? q.peaks.filter((k) => k.x < p.range[0] || k.x > p.range[1]) : [];
        // přiřazení k atomům / popis převzít od dřívějšího píku na (skoro) stejném místě
        const old = q.peaks.filter((k) => k.atoms || k.note);
        const tolX = q.x.length > 1 ? 3 * Math.abs(q.x[q.x.length - 1] - q.x[0]) / (q.x.length - 1) : 0;
        const carry = (k) => {
          const o = old.reduce((b, c) => (Math.abs(c.x - k.x) < (b ? Math.abs(b.x - k.x) : tolX + 1e-12) ? c : b), null);
          if (o && Math.abs(o.x - k.x) <= tolX) { if (o.atoms) { k.atoms = o.atoms.slice(); k.mol = o.mol; } if (o.note) k.note = o.note; }
          return k;
        };
        q.peaks = keep.concat(res.map((k) => carry(k.sh ? { x: k.x, y: k.y, sh: true } : { x: k.x, y: k.y }))).sort((a, b) => a.x - b.x);
      },
    },
  };

  /** Provede krok na spektru (mutuje ho) a zapíše ho do s.steps. */
  const run = (s, step) => {
    const op = OPS[step.op]; if (!op) throw new Error('neznámý krok ' + step.op);
    const r = op.run(s, step.p || {});
    (s.steps = s.steps || []).push({ op: step.op, p: JSON.parse(JSON.stringify(step.p || {})) });
    return r;
  };
  const label = (step) => { const op = OPS[step.op]; return op ? op.label(step.p || {}) : step.op; };
  /** Přehraje seznam kroků; vrátí {ok, errors:[{step, msg}]}. */
  const replay = (s, steps) => {
    const errors = [];
    for (const st of steps) { if (st.off) continue; try { run(s, st); s.history.push(label(st)); } catch (e) { errors.push({ step: label(st), msg: e.message }); } }
    return { ok: steps.length - errors.length, errors };
  };

  SS.macro = { OPS, run, label, replay, autoLambda };
})(typeof window !== 'undefined' ? window : globalThis);
