/* Spektra – asistent: zkontroluje aktivní spektrum a navrhne konkrétní kroky zpracování. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, U = SS.ui;
  const { $, esc, fmt, app, S, toast, msg, applyTo, plot } = U;

  const odd = (v) => { v = Math.round(v); return v % 2 ? v : v + 1; };
  const autoLambda = (n) => M.clamp(1e6 * Math.pow(n / 1000, 4), 1e3, 1e13);

  // ---------- akce (každá je samostatný krok s undo) ----------
  const act = {
    cut: (s, a, b) => U.doStep([s], { op: 'cut', p: { a, b } }),
    bridge: (s, a, b) => U.doStep([s], { op: 'bridge', p: { a, b } }),
    crop: (s, a, b) => U.doStep([s], { op: 'crop', p: { a, b } }, { autoscale: true }),
    toA: (s) => U.doStep([s], { op: 'toY', p: { to: 'A' } }, { autoscale: true }),
    baseline: (s) => U.doStep([s], { op: 'baseline', p: { method: 'als', lambda: 'auto', p: 0.01, above: 'auto', mode: 'auto' } }, { autoscale: true }),
    despike: (s) => U.doStep([s], { op: 'despike', p: {} }),
    smooth: (s, w) => U.doStep([s], { op: 'smooth', p: { method: 'sg', w, ord: 2 } }),
    peaks: (s) => U.doStep([s], { op: 'peaks', p: { minProm: 0.005, minSNR: 5, shoulders: true } }, { noHistory: true }),
    previewBaseline: (s) => {
      const dip = SS.isDipUnit(s.yUnit);
      U.showTab('proc'); U.openSection('baseline');
      $('blMethod').value = 'als'; $('blLam').value = Math.log10(autoLambda(s.x.length)).toFixed(1); $('blP').value = 0.01;
      $('blAbove').checked = dip; $('blMode').value = dip && /^%?[TR]$/.test(s.yUnit) ? 'divide' : 'subtract';
      U.updateBlOpts();
      msg('Červená čárkovaná čára = navržená baseline. Upravte λ (tuhost) a klikněte „Použít na aktivní“.');
    },
    atrCorr: (s) => U.doStep([s], { op: 'atr', p: {} }, { autoscale: true }),
    manualBaseline: (s) => {
      U.showTab('proc'); U.openSection('baseline');
      $('blMethod').value = 'anchors'; U.updateBlOpts();
      $('blSuggest').click();
    },
  };

  // ---------- analýza ----------
  function analyze(s) {
    const x = s.x, y = s.y, n = x.length;
    const out = { checks: [], info: {} };
    if (n < 10) return out;
    const dip = SS.isDipUnit(s.yUnit);
    const kind = s.xUnit === 'cm-1' ? 'IR' : s.xUnit === 'raman' ? 'Raman' : (s.xUnit === 'nm' && x[0] < 450 && x[n - 1] <= 1300) ? 'UV-Vis' : 'jiné';
    const nz = P.noiseProfile(y);
    const noise = M.median(Array.from(nz)) || 1e-12;
    const [mn, mx] = M.minmax(y);
    const rng = (mx - mn) || 1;
    const snr = rng / noise;
    const step = M.typicalStep(x);
    const gaps = [];
    for (let i = 1; i < n; i++) if (x[i] - x[i - 1] > 4 * step) gaps.push([x[i - 1], x[i]]);
    const inGap = (a, b) => gaps.some((g) => g[0] <= a && g[1] >= b);
    const covers = (a, b) => x[0] <= a && x[n - 1] >= b && !inGap(a + (b - a) * 0.25, b - (b - a) * 0.25);
    const metaText = [s.name, s.source, ...Object.entries(s.meta || {}).map(([k, v]) => k + ' ' + v)].join(' ');
    const isATR = /\bATR\b/i.test(metaText);
    const done = (id) => (s.history || []).some((h) => h.indexOf(id) >= 0);
    out.info = { kind, n, step, snr, noise, rng, dip, gaps, isATR };
    const add = (c) => out.checks.push(c);

    // 1) ATR krystal / CO₂
    if (kind === 'IR' && covers(1900, 2400)) {
      if (isATR) {
        add({ id: 'atr', level: 'tip', auto: true, title: 'Oblast ATR krystalu 1900–2400 cm⁻¹',
          text: 'Diamantový krystal zde silně absorbuje a kompenzace pozadí bývá nedokonalá. V metadatech je ATR, doporučuji oblast vystřihnout – v grafu zůstane mezera.',
          actions: [{ label: '✂ Vystřihnout 1900–2400', run: () => act.cut(s, 1900, 2400) }] });
      } else {
        const ya = M.interpAt(x, y, 2270), yb = M.interpAt(x, y, 2410);
        const [i0, i1] = M.rangeIdx(x, 2280, 2400);
        let dev = 0; for (let i = i0; i < i1; i++) dev = Math.max(dev, Math.abs(y[i] - (ya + (yb - ya) * (x[i] - 2270) / 140)));
        if (dev > 8 * noise && dev > 0.01 * rng) {
          add({ id: 'co2', level: 'warn', auto: true, title: 'Pravděpodobně atmosférický CO₂ (2280–2400 cm⁻¹)',
            text: `Odchylka ${fmt(dev, 3)} oproti hladkému průběhu. Jde o artefakt pozadí, ne o vzorek.`,
            actions: [{ label: 'Přemostit přímkou', run: () => act.bridge(s, 2280, 2400) }, { label: '✂ Vystřihnout', run: () => act.cut(s, 2280, 2400) }] });
        }
        add({ id: 'atrq', level: 'info', title: 'Měřeno na diamantovém ATR?',
          text: 'Pokud ano, oblast 1900–2400 cm⁻¹ je zatížená absorpcí krystalu a je lepší ji vystřihnout.',
          actions: [{ label: '✂ Vystřihnout 1900–2400', run: () => act.cut(s, 1900, 2400) }] });
      }
    }
    // 2) %T → A
    if ((kind === 'IR' || kind === 'UV-Vis') && (s.yUnit === '%T' || s.yUnit === 'T')) {
      add({ id: 'toA', level: 'tip', auto: true, title: 'Převést na absorbanci',
        text: 'Absorbance je úměrná koncentraci (Lambert–Beer), takže fit píků, plochy a odečítání spekter mají v A fyzikální smysl. V %T jsou tvary pásů zkreslené.',
        actions: [{ label: '%T → A', run: () => act.toA(s) }] });
    }
    // 2b) ATR korekce intenzit
    if (kind === 'IR' && isATR && s.yUnit === 'A' && !done('ATR korekce')) {
      add({ id: 'atrcorr', level: 'info', title: 'ATR korekce intenzit',
        text: 'Hloubka průniku u ATR roste s vlnovou délkou, takže pásy při nízkých vlnočtech jsou relativně silnější než v transmisním spektru. Pro srovnání s transmisními knihovnami použijte korekci (A·ν/1000 cm⁻¹). Polohy pásů se nemění.',
        actions: [{ label: 'Použít ATR korekci', run: () => act.atrCorr(s) }] });
    }
    // 3) saturace
    if (s.yUnit === 'A' && mx > 2.5) {
      const xs = []; for (let i = 0; i < n; i++) if (y[i] > 2.5) xs.push(x[i]);
      add({ id: 'sat', level: 'warn', title: `Vysoká absorbance (max ${fmt(mx, 3)})`,
        text: `Nad A ≈ 2,5 (${fmt(xs[0], 5)}–${fmt(xs[xs.length - 1], 5)}) prochází méně než 0,3 % světla – odezva je nelineární a šum velký. Pro kvantifikaci zřeďte vzorek nebo zkraťte dráhu.` });
    } else if (s.yUnit === '%T' && mn < 1) {
      add({ id: 'sat', level: 'warn', title: 'Transmitance klesá pod 1 %', text: 'Silné pásy jsou saturované – jejich tvar a intenzita nejsou spolehlivé.' });
    }
    const spikes = P.artifactSpikes(x, y, s.xUnit);
    if (spikes.length && !done('Odstranění špiček')) {
      const pos = spikes.map((g) => fmt(x[g[0]], 4)).slice(0, 8).join(', ');
      const lamp = s.xUnit === 'nm' && spikes.some((g) => Math.abs(x[g[0]] - 486) < 4 || Math.abs(x[g[0]] - 656) < 4);
      add({ id: 'spikes', level: 'warn', auto: true, title: `Ostré špičky – artefakt (${spikes.length}×)`,
        text: `U ${pos}${spikes.length > 8 ? '…' : ''}. ` + (s.xUnit === 'raman' ? 'Jednobodové špičky jsou typicky kosmické paprsky.' : lamp ? 'Poloha 486/656 nm odpovídá emisním čarám deuteriové lampy (nedokonalá kompenzace referencí).' : 'Pásy v roztoku nejsou tak úzké – jde o artefakt přístroje (přepnutí mřížky, filtru nebo lampy).') + ' Nahradí se interpolací ze sousedních bodů.',
        actions: [{ label: 'Odstranit špičky', run: () => act.despike(s, spikes) }], autoRun: () => act.despike(s, spikes) });
    }
    const pkAll = P.findPeaks(x, y, { dips: dip, minProm: 0.005, minSNR: 5, shoulders: true, spikes });
    const pk = pkAll.filter((p) => !p.sh), shAll = pkAll.filter((p) => p.sh);
    out.peaks = pk;
    // 4) zašuměné okraje (nikdy neusekne nalezený pík)
    const edge = (fromStart) => {
      let k = 0;
      const lim = Math.max(5 * noise, 0.01 * rng);
      for (let j = 0; j < n * 0.3; j++) { const i = fromStart ? j : n - 1 - j; if (nz[i] > lim) k = j + 1; else if (j - k > 3) break; }
      return k;
    };
    let e0 = edge(true), e1 = edge(false);
    if (pk.length) {
      const f = pk[0], l = pk[pk.length - 1];
      const lim0 = M.lowerBound(x, f.x - 1.5 * (f.fwhm || 3 * step)), lim1 = M.lowerBound(x, l.x + 1.5 * (l.fwhm || 3 * step));
      e0 = Math.min(e0, lim0); e1 = Math.min(e1, n - 1 - lim1);
    }
    if (e0 > 3 || e1 > 3) {
      const a = e0 > 3 ? x[e0] : x[0], b = e1 > 3 ? x[n - 1 - e1] : x[n - 1];
      add({ id: 'edge', level: 'warn', title: 'Zašuměný okraj spektra',
        text: `${e0 > 3 ? `Začátek ${fmt(x[0], 4)}–${fmt(a, 4)}` : ''}${e0 > 3 && e1 > 3 ? ' a ' : ''}${e1 > 3 ? `konec ${fmt(b, 4)}–${fmt(x[n - 1], 4)}` : ''} má výrazně vyšší šum než zbytek (přes 1 % rozsahu signálu – okraj detektoru, absorpce rozpouštědla nebo kyvety). Píky tam nejsou spolehlivé.`,
        actions: [{ label: `Oříznout na ${fmt(a, 4)}–${fmt(b, 4)}`, run: () => act.crop(s, a, b) }] });
    }
    // 5) vodní pára
    if (kind === 'IR' && covers(1400, 1900)) {
      const [i0, i1] = M.rangeIdx(x, 1400, 1900);
      const r = (M.median(Array.from(nz.subarray(i0, i1))) || 0) / noise;
      if (r > 3) add({ id: 'h2o', level: 'warn', title: 'Ostré čáry vodní páry (1400–1900 cm⁻¹)',
        text: `Šum v této oblasti je ${r.toFixed(1)}× vyšší než jinde – typicky rotační čáry vodní páry. Pomůže lepší profouknutí nebo nové pozadí, případně odečtení spektra páry (Aritmetika).` });
    }
    // 6) baseline
    if (n > 30) {
      const b = P.computeBaseline(x, y, { method: 'als', lambda: autoLambda(n), p: 0.01, above: dip });
      // kolísání baseline ve vnitřních 90 % (okraje často nesou skutečné široké pásy)
      const [bmn, bmx] = M.minmax(b, Math.floor(n * 0.05), Math.ceil(n * 0.95));
      const v = (bmx - bmn) / rng;
      if (v > 0.05 && !done('Baseline')) {
        const sure = /^%?[TR]$/.test((s.original && s.original.yUnit) || s.yUnit);
        add({ id: 'baseline', level: 'tip', auto: sure, autoRun: () => act.baseline(s), title: `Baseline není rovná (kolísá o ${Math.round(v * 100)} % rozsahu)`,
          text: 'Šikmé nebo zvlněné pozadí zkresluje intenzity, plochy i fit. Nejdřív si prohlédněte návrh – automatická korekce (ALS) nesmí ubírat skutečné široké pásy (např. O–H nebo mřížkové vibrace pod 600 cm⁻¹). Pro plnou kontrolu použijte ruční body.',
          actions: [{ label: 'Zobrazit návrh (ALS)', run: () => act.previewBaseline(s) }, { label: 'Použít ALS hned', run: () => act.baseline(s) }, { label: 'Ručně – navrhnout body', run: () => act.manualBaseline(s) }] });
      }
    }
    // 7) šum a vyhlazení
    if (snr < 300 && pk.length) {
      const fw = pk.map((p) => p.fwhm / step).filter((v) => Number.isFinite(v) && v > 0);
      const narrow = fw.length ? Math.min(...fw) : 0;
      if (narrow >= 8 && !done('Vyhlazení')) {
        const w = odd(M.clamp(narrow * 0.6, 5, 31));
        add({ id: 'smooth', level: snr < 60 ? 'tip' : 'info', auto: snr < 60, title: `Šum: odstup signálu ≈ ${Math.round(snr)} : 1`,
          text: `Nejužší pík má ~${Math.round(narrow)} bodů, takže vyhlazení Savitzky–Golay s oknem ${w} bodů sníží šum bez znatelného zkreslení píků.`,
          actions: [{ label: `Vyhladit (SG, ${w} b.)`, run: () => act.smooth(s, w) }] });
      } else if (narrow > 0 && narrow < 8 && snr < 60) {
        add({ id: 'smooth', level: 'info', title: `Šum: odstup signálu ≈ ${Math.round(snr)} : 1`, text: 'Píky jsou úzké (méně než 8 bodů), vyhlazení by je deformovalo. Lepší je delší akumulace (víc skenů).' });
      }
    }
    // 8) píky
    if (pk.length && !s.peaks.length) {
      add({ id: 'peaks', level: 'tip', auto: true, title: `Nalezeno ${pk.length} ${pk.length === 1 ? 'pík' : pk.length < 5 ? 'píky' : 'píků'}${shAll.length ? ` a ${shAll.length} ${shAll.length === 1 ? 'rameno' : shAll.length < 5 ? 'ramena' : 'ramen'}` : ''} (S/N ≥ 5)`,
        text: 'Popíše polohy píků v grafu a vyplní tabulku (záložka Píky).' + (kind === 'IR' ? ' U IR doplní i možná přiřazení.' : ''),
        actions: [{ label: 'Popsat píky', run: () => act.peaks(s) }] });
    }
    // 9) ramena → fit
    if (pk.length) {
      const sh = shAll;
      const regions = [];
      for (const q of sh.slice(0, 6)) {
        const near = pk.reduce((a, p) => (Math.abs(p.x - q.x) < Math.abs(a.x - q.x) ? p : a), pk[0]);
        const w = Math.max(near.fwhm || 0, 6 * step);
        const a = Math.min(q.x, near.x) - 1.5 * w, b = Math.max(q.x, near.x) + 1.5 * w;
        if (!regions.some((r) => a < r.b && b > r.a)) regions.push({ a, b, sx: q.x, px: near.x });
      }
      if (regions.length) {
        add({ id: 'overlap', level: 'tip', title: `Překrývající se pásy (${regions.length}×)`,
          text: 'Rameno (inflexe ve 2. derivaci) ukazuje skrytý pás. Automatický fit ho rozloží na složky s polohami, plochami a chybami.',
          actions: regions.slice(0, 4).map((r) => ({ label: `Fit ${fmt(r.a, 4)}–${fmt(r.b, 4)} (rameno ~${fmt(r.sx, 4)})`, run: () => app.autoFitRegion(Math.max(x[0], r.a), Math.min(x[n - 1], r.b)) })) });
      }
    }
    // 10) mezery
    if (gaps.length) add({ id: 'gaps', level: 'info', title: 'Vystřižené oblasti', text: gaps.map((g) => `${fmt(g[0], 5)}–${fmt(g[1], 5)}`).join(', ') + ' (v grafu přerušená křivka).' });
    return out;
  }

  // ---------- zobrazení ----------
  const LV = { warn: ['⚠', 'warn'], tip: ['💡', 'tip'], info: ['ℹ', 'info'] };
  let _actions = [];
  function renderAssistant() {
    const box = $('assistBox'); if (!box) return;
    if (app.tab !== 'assist') return;
    const s = app.activeSpectrum();
    if (!s) { box.innerHTML = '<p class="hint">Načtěte spektrum – asistent ho zkontroluje a navrhne, jak z dat dostat maximum.</p>'; return; }
    let res;
    try { res = analyze(s); } catch (e) { box.innerHTML = `<p class="hint">Analýza selhala: ${esc(e.message)}</p>`; return; }
    const I = res.info;
    _actions = [];
    const xu = (SS.units.x[s.xUnit] || {}).short || s.xUnit, yu = (SS.units.y[s.yUnit] || {}).cs || s.yUnit;
    let h = `<div class="as-head"><b>${esc(s.name)}</b><br><span>${I.kind} · ${xu} / ${esc(yu)} · ${I.n} bodů · krok ${fmt(I.step, 3)} · S/N ≈ ${Math.round(I.snr)}</span></div>`;
    const autos = res.checks.filter((c) => c.auto && (c.actions || c.autoRun));
    if (autos.length) h += `<div class="btn-row"><button class="primary" id="asAll" title="Provede postupně: ${esc(autos.map((c) => c.title).join(' → '))}. Každý krok lze vrátit Ctrl+Z.">✨ Provést doporučené (${autos.length})</button></div>`;
    if (!res.checks.length) h += '<p class="hint">Žádné problémy jsem nenašel.</p>';
    for (const c of res.checks) {
      const [ic, cls] = LV[c.level] || LV.info;
      h += `<div class="as-card ${cls}"><div class="as-title">${ic} ${esc(c.title)}</div><div class="as-text">${esc(c.text || '')}</div>`;
      if (c.actions && c.actions.length) {
        h += '<div class="btn-row">' + c.actions.map((a) => { _actions.push(a.run); return `<button data-as="${_actions.length - 1}">${esc(a.label)}</button>`; }).join('') + '</div>';
      }
      h += '</div>';
    }
    // přiřazení IR pásů
    if (I.kind === 'IR' && SS.irAssign) {
      const list = (s.peaks.length ? s.peaks.map((p) => ({ x: p.x, y: p.y })) : res.peaks || []).slice();
      if (list.length) {
        const sgn = I.dip ? -1 : 1;
        list.sort((a, b) => sgn * (b.y - a.y));
        h += '<div class="as-card info"><div class="as-title">🔎 Hlavní pásy a možná přiřazení</div><table class="tbl as-tbl">';
        for (const p of list.slice(0, 12).sort((a, b) => b.x - a.x)) {
          const a = SS.irAssign(p.x, 2);
          h += `<tr><td><b>${fmt(p.x, 5)}</b></td><td title="${esc(a.map((q) => `${q.group} (${q.lo}–${q.hi})${q.note ? ': ' + q.note : ''}`).join('\n'))}">${esc(a.map((q) => q.group).join(' · ') || '–')}</td></tr>`;
        }
        h += '</table><div class="as-text hint">Orientační podle korelační tabulky – ověřte s literaturou nebo referenčním spektrem.</div></div>';
      }
    }
    box.innerHTML = h;
    box.querySelectorAll('button[data-as]').forEach((b) => b.addEventListener('click', () => { const f = _actions[+b.dataset.as]; if (f) f(); renderAssistant(); }));
    const all = $('asAll');
    if (all) all.addEventListener('click', runAll);
  }
  function runAll() {
    const s = app.activeSpectrum(); if (!s) return;
    const doneIds = new Set(), steps = [];
    for (let k = 0; k < 10; k++) {
      const c = analyze(s).checks.find((q) => q.auto && (q.actions || q.autoRun) && !doneIds.has(q.id));
      if (!c) break;
      doneIds.add(c.id);
      const ok = (c.autoRun || c.actions[0].run)();
      if (ok !== 0) steps.push(c.autoRun ? c.title.replace(/ \(.*$/, '') : c.actions[0].label);
    }
    plot.autoscale();
    renderAssistant();
    if (steps.length) { toast('Provedeno: ' + steps.join(' → '), 'ok', 7000); msg('Asistent: ' + steps.join(' → ') + ' (každý krok lze vrátit Ctrl+Z)'); }
  }

  Object.assign(U, { analyze, renderAssistant, runAssistantAll: runAll });
})();
