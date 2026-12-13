/* Spektra – nedestruktivní „recept“: lišta kroků zpracování aktivního spektra pod grafem.
   Krok lze vypnout, smazat, upravit jeho parametry nebo přesunout; spektrum se přepočítá z původních dat.
   Najetí myší na krok ukáže v grafu stav PŘED tímto krokem (šedě čárkovaně). */
(function () {
  'use strict';
  const SS = window.SS, U = SS.ui, MC = SS.macro;
  const { $, esc, app, S, plot, toast, msg, applyTo } = U;
  const LS = 'spektra.recipeBar';
  let shown = localStorage.getItem(LS) !== '0';
  let ghostOn = false;

  const replayable = (s) => s && s.original && Number.isInteger(s.histBase)
    && s.history.length === s.histBase + (s.steps || []).filter((q) => !q.off).length;

  /** Stav spektra po prvních `upto` krocích (zapnutých), počítaný z původních dat; null při chybě. */
  function stateAt(s, upto) {
    const o = s.original;
    const t = { id: s.id, name: s.name, x: o.x.slice(), y: o.y.slice(), sigma: null, xUnit: o.xUnit, yUnit: o.yUnit, meta: s.meta, history: [], steps: [], peaks: [] };
    for (let i = 0; i < upto; i++) { const q = s.steps[i]; if (q.off) continue; try { MC.run(t, q); } catch (e) { /* krok nejde provést – přeskočit */ } }
    return t;
  }

  /** Přepočítá spektrum z původních dat podle seznamu kroků (kroky s off se jen ponechají). */
  function rebuild(s, steps) {
    const keepPeaks = steps.some((q) => !q.off && q.op === 'peaks') ? null : s.peaks;
    const o = s.original;
    s.x = o.x.slice(); s.y = o.y.slice(); s.xUnit = o.xUnit; s.yUnit = o.yUnit; s.sigma = null;
    s.history = s.history.slice(0, s.histBase); s.steps = []; s.peaks = [];
    const errs = [];
    for (const q of steps) {
      if (q.off) { s.steps.push(JSON.parse(JSON.stringify(q))); continue; }
      try { MC.run(s, q); s.history.push(MC.label(q)); }
      catch (e) { errs.push(`${MC.label(q)}: ${e.message}`); s.steps.push(Object.assign(JSON.parse(JSON.stringify(q)), { off: true })); }
    }
    if (keepPeaks) {
      const lo = s.x[0], hi = s.x[s.x.length - 1];
      s.peaks = keepPeaks.filter((p) => p.x >= lo && p.x <= hi).map((p) => Object.assign({}, p, { y: SS.math.interpAt(s.x, s.y, p.x) }));
    }
    if (errs.length) toast('Některé kroky nešly provést a byly vypnuty:\n' + errs.join('\n'), 'err', 8000);
  }
  function change(label, mut) {
    const s = app.activeSpectrum(); if (!s) return;
    const steps = s.steps.map((q) => JSON.parse(JSON.stringify(q)));
    mut(steps);
    clearGhost();
    applyTo([s], 'Recept: ' + label, (q) => rebuild(q, steps), { noHistory: true });
  }

  // ---------- náhled stavu před krokem ----------
  const UNIT_OPS = new Set(['toY', 'toX', 'raman', 'setUnits']);
  let gKey = '', gState = null;
  function ghost(s, upto, title) {
    const key = s.id + '|' + upto + '|' + JSON.stringify(s.steps) + '|' + s.y.length;
    if (key !== gKey) {
      // stav před krokem; pozdější převody jednotek se na něj aplikují, aby šel překrýt s aktuálním spektrem
      const t = stateAt(s, upto);
      for (let j = upto; j < s.steps.length; j++) { const q = s.steps[j]; if (!q.off && UNIT_OPS.has(q.op)) { try { MC.run(t, q); } catch (e) { /* nic */ } } }
      gKey = key; gState = t;
    }
    const t = gState;
    if (ghostOn && app.ghost && app.ghost.key === key) return;
    if (t.xUnit !== s.xUnit || t.yUnit !== s.yUnit) {
      msg(`${title}: data byla v jiných jednotkách (${t.yUnit}) – v grafu je nelze překrýt.`);
      return;
    }
    app.ghost = { specId: s.id, key, x: t.x, y: t.y };
    ghostOn = true; plot.render();
    msg(`${title} – šedá čárkovaná křivka.`);
  }
  function clearGhost() { if (app.ghost) { app.ghost = null; plot.render(); } ghostOn = false; }

  // ---------- úprava parametrů kroku ----------
  const PNAMES = { coarse: 'hrubost', coarseUnit: 'jednotka hrubosti (pct / pts / x)', offset: 'posun baseline', w: 'okno (body)', ord: 'řád polynomu', x0: 'x', c: 'konstanta', d: 'posun', lambda: 'λ (tuhost)', p: 'asymetrie p', above: 'jen nad křivkou', mode: 'režim', method: 'metoda', window: 'okno', order: 'řád', a: 'od', b: 'do', to: 'na', value: 'hodnota', thr: 'práh', minProm: 'min. prominence', minSNR: 'min. S/N', minDist: 'min. vzdálenost', shoulders: 'ramena', smooth: 'vyhlazení', dips: 'minima', step: 'krok', n: 'počet bodů', iters: 'iterace', snap: 'přichytit ke křivce' };
  function editStep(i) {
    const s = app.activeSpectrum(); const q = s.steps[i]; const p = q.p || {};
    const BL = { als: ['lambda', 'p'], arpls: ['lambda'], poly: ['deg'], rolling: ['radius'], adaptive: ['coarse', 'coarseUnit', 'offset'], anchors: ['interp', 'snap'], rubber: [], const: [] };
    const rel = q.op === 'baseline' && BL[p.method] ? new Set(BL[p.method].concat(['above', 'mode'])) : null;
    const keys = Object.keys(p).filter((k) => (p[k] === null || ['number', 'string', 'boolean'].includes(typeof p[k])) && k !== 'method' && (!rel || rel.has(k)));
    if (!keys.length) return toast('Tento krok nemá upravitelné parametry.', '');
    $('modalBody').innerHTML = `<h2>Upravit krok: ${esc(MC.label(q))}</h2><div class="rc-form">`
      + keys.map((k) => typeof p[k] === 'boolean'
        ? `<label class="chk"><input type="checkbox" data-k="${k}" ${p[k] ? 'checked' : ''}> ${esc(PNAMES[k] || k)}</label>`
        : `<label class="row">${esc(PNAMES[k] || k)} <input type="text" data-k="${k}" value="${esc(p[k] == null ? '' : String(p[k]))}"></label>`).join('')
      + `</div><p class="hint">Hodnotu „auto“ program určí sám. Spektrum se přepočítá z původních dat se všemi kroky.</p><div class="btn-row"><button id="rcOk" class="primary">Použít</button><button id="rcCancel">Zrušit</button></div>`;
    $('modal').hidden = false;
    $('rcCancel').addEventListener('click', () => { $('modal').hidden = true; });
    $('rcOk').addEventListener('click', () => {
      const np = Object.assign({}, p);
      $('modalBody').querySelectorAll('[data-k]').forEach((el) => {
        const k = el.dataset.k;
        if (el.type === 'checkbox') np[k] = el.checked;
        else { const v = el.value.trim().replace(',', '.'); np[k] = v === '' ? null : (Number.isFinite(+v) && typeof p[k] !== 'string' ? +v : (Number.isFinite(+v) && v !== '' && p[k] === 'auto' ? +v : el.value.trim())); }
      });
      $('modal').hidden = true;
      change('úprava kroku', (st) => { st[i].p = np; delete st[i].off; });
    });
  }

  // ---------- vykreslení ----------
  function renderRecipe() {
    const bar = $('recipe'); const s = app.activeSpectrum();
    const steps = s ? (s.steps || []) : [];
    if (!shown || !s || !steps.length) { bar.hidden = true; return; }
    bar.hidden = false;
    const ok = replayable(s);
    const on = steps.filter((q) => !q.off).length;
    let h = `<span class="rc-title" title="Recept = zaznamenané kroky zpracování. Najetím myší uvidíte stav před krokem; klik = vypnout/zapnout, dvojklik = upravit parametry, × = odstranit. Spektrum se vždy přepočítá z původních dat.">Recept</span>`
      + `<button class="rc-chip rc-orig" data-i="-1" title="Najetím zobrazíte původní data">původní</button>`;
    steps.forEach((q, i) => {
      h += `<span class="rc-arrow">›</span><span class="rc-chip${q.off ? ' off' : ''}" data-i="${i}" draggable="${ok}" title="${esc(MC.label(q))}${ok ? '\nklik = ' + (q.off ? 'zapnout' : 'vypnout') + ' · dvojklik = parametry · táhnout = pořadí' : ''}">`
        + `<span class="rc-lab">${esc(MC.label(q))}</span>${ok ? `<button class="rc-x" data-del="${i}" title="Odstranit krok">×</button>` : ''}</span>`;
    });
    h += '<span class="rc-sp"></span><span class="rc-tools">';
    if (!ok) h += '<span class="rc-note" title="Spektrum obsahuje starší úpravy, které nejsou zaznamenané jako kroky. Recept lze použít jako makro, ale ne přepočítat.">jen ke čtení</span>';
    if (app.selectedSpectra().length > 1) h += `<button class="rc-btn" data-act="apply" title="Provede zapnuté kroky na ostatních vybraných spektrech">▶ na vybraná (${app.selectedSpectra().length - 1})</button>`;
    h += `<button class="rc-btn" data-act="save" title="Uložit recept jako makro">💾 makro</button><button class="rc-btn" data-act="hide" title="Skrýt lištu (Zobrazit → Lišta receptu)">▾</button></span>`;
    bar.innerHTML = h;
    bar.dataset.count = `${on}/${steps.length}`;
  }

  // ---------- události (delegace) ----------
  function bind() {
    const bar = $('recipe');
    let clickT = null, dragI = -1;
    bar.addEventListener('mouseover', (e) => {
      const c = e.target.closest('.rc-chip'); if (!c) return;
      const s = app.activeSpectrum(); if (!s || !s.original) return;
      const i = +c.dataset.i;
      if (i < 0) ghost(s, 0, 'Původní data');
      else ghost(s, i, `Stav před krokem „${MC.label(s.steps[i])}“`);
    });
    bar.addEventListener('mouseleave', clearGhost);
    bar.addEventListener('mouseout', (e) => { if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest('.rc-chip')) clearGhost(); });
    bar.addEventListener('click', (e) => {
      const s = app.activeSpectrum(); if (!s) return;
      const del = e.target.closest('[data-del]');
      if (del) { e.stopPropagation(); const i = +del.dataset.del; return change(`odstranění „${MC.label(s.steps[i])}“`, (st) => st.splice(i, 1)); }
      const act = e.target.closest('[data-act]');
      if (act) {
        if (act.dataset.act === 'hide') return setShown(false);
        if (act.dataset.act === 'save') return U.cmd('mac.save').run();
        if (act.dataset.act === 'apply') return U.cmd('mac.repeat').run();
      }
      const c = e.target.closest('.rc-chip'); if (!c || +c.dataset.i < 0 || !replayable(s)) return;
      const i = +c.dataset.i;
      clearTimeout(clickT);
      clickT = setTimeout(() => change(s.steps[i].off ? 'zapnutí kroku' : 'vypnutí kroku', (st) => { st[i].off = !st[i].off; if (!st[i].off) delete st[i].off; }), 230);
    });
    bar.addEventListener('dblclick', (e) => {
      clearTimeout(clickT);
      const c = e.target.closest('.rc-chip'); const s = app.activeSpectrum();
      if (!c || +c.dataset.i < 0 || !replayable(s)) return;
      editStep(+c.dataset.i);
    });
    bar.addEventListener('dragstart', (e) => { const c = e.target.closest('.rc-chip'); dragI = c ? +c.dataset.i : -1; e.dataTransfer.effectAllowed = 'move'; });
    bar.addEventListener('dragover', (e) => { if (dragI >= 0 && e.target.closest('.rc-chip')) { e.preventDefault(); } });
    bar.addEventListener('drop', (e) => {
      const c = e.target.closest('.rc-chip'); if (dragI < 0 || !c) return;
      e.preventDefault(); const to = Math.max(0, +c.dataset.i); const from = dragI; dragI = -1;
      if (to === from) return;
      change('změna pořadí kroků', (st) => { const [q] = st.splice(from, 1); st.splice(to, 0, q); });
    });
  }
  function setShown(v) { shown = v; localStorage.setItem(LS, v ? '1' : '0'); if (!v) clearGhost(); renderRecipe(); if (!v) msg('Lišta receptu skryta – zapnete ji v Zobrazit → Lišta receptu.'); }

  bind();
  // podržení V = porovnání s původními daty (před/po)
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'v' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    const s = app.activeSpectrum(); if (!s || !s.original || !(s.steps || []).length) return;
    ghost(s, 0, 'Původní data (pusťte V)');
  });
  document.addEventListener('keyup', (e) => { if (e.key === 'v') clearGhost(); });
  U.defCommands('Zobrazit', [
    { id: 'view.recipe', label: 'Lišta receptu (kroky zpracování)', check: () => shown, run: () => setShown(!shown), kw: 'historie kroky nedestruktivní' },
  ]);
  U.defCommands('Zpracování/Makra a dávky', [
    { id: 'rc.offLast', label: 'Vypnout poslední krok receptu', disabled: () => !replayable(app.activeSpectrum()) || !app.activeSpectrum().steps.length, run: () => { const s = app.activeSpectrum(); change('vypnutí kroku', (st) => { st[st.length - 1].off = true; }); return s; } },
  ]);
  Object.assign(U, { renderRecipe, recipeRebuild: rebuild, recipeReplayable: replayable });
})();
