/* Spektra – vyskakovací nabídky: obecný renderer, nabídka grafu a seznamu spekter. */
(function () {
  'use strict';
  const SS = window.SS, U = SS.ui;
  const { $, fmt, esc, app, S, plot, toast } = U;

  // ---------- obecná vyskakovací nabídka ----------
  // položka: { label, run, hint, key, check, disabled, sep, items (podnabídka – pole nebo funkce) }
  const open = [];
  const closeFrom = (lvl) => { while (open.length > lvl) open.pop().remove(); };
  const closeAll = () => closeFrom(0);
  document.addEventListener('pointerdown', (e) => { if (open.length && !open.some((b) => b.contains(e.target)) && !e.target.closest('.mb-top')) closeAll(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open.length) { e.stopPropagation(); closeAll(); U.menubarClose && U.menubarClose(); } }, true);
  window.addEventListener('blur', () => { closeAll(); U.menubarClose && U.menubarClose(); });
  window.addEventListener('resize', closeAll);

  const resolve = (items) => (typeof items === 'function' ? items() : items) || [];
  /** Zobrazí nabídku na (x, y). anchor: {right, top} pro podnabídky. lvl = úroveň zanoření. */
  function showMenu(x, y, items, lvl = 0, anchor = null) {
    closeFrom(lvl);
    const list = resolve(items).filter((it) => it && !it.hidden);
    // odstranit zdvojené / krajní oddělovače
    const clean = list.filter((it, i) => !(it.sep && (i === 0 || i === list.length - 1 || list[i - 1].sep)));
    const box = document.createElement('div');
    box.className = 'ctx-menu' + (lvl ? ' sub' : '');
    let hoverT = null;
    for (const it of clean) {
      if (it.sep) { box.appendChild(document.createElement('hr')); continue; }
      if (it.title) { const t = document.createElement('div'); t.className = 'cm-title'; t.textContent = it.title; box.appendChild(t); continue; }
      const b = document.createElement('button');
      const dis = typeof it.disabled === 'function' ? it.disabled() : it.disabled;
      const chk = typeof it.check === 'function' ? it.check() : it.check;
      b.disabled = !!dis;
      b.innerHTML = `<span class="cm-chk">${chk === true ? '✓' : chk === 'radio' ? '●' : ''}</span><span class="cm-lbl">${esc(it.label)}</span>`
        + `<span class="cm-key">${it.items ? '›' : esc(it.key || it.hint || '')}</span>`;
      if (it.hint && it.key) b.title = it.hint; else if (it.tip) b.title = it.tip;
      if (it.hint && !it.key) b.querySelector('.cm-key').classList.add('hint');
      if (it.items) {
        b.classList.add('has-sub');
        const openSub = () => { const r = b.getBoundingClientRect(); showMenu(r.right - 2, r.top - 5, it.items, lvl + 1, { left: r.left }); box.querySelectorAll('.has-sub').forEach((q) => q.classList.toggle('sub-open', q === b)); };
        b.addEventListener('mouseenter', () => { clearTimeout(hoverT); hoverT = setTimeout(openSub, 120); });
        b.addEventListener('click', openSub);
      } else {
        b.addEventListener('mouseenter', () => { clearTimeout(hoverT); hoverT = setTimeout(() => { closeFrom(lvl + 1); box.querySelectorAll('.has-sub').forEach((q) => q.classList.remove('sub-open')); }, 150); });
        b.addEventListener('click', () => {
          closeAll(); U.menubarClose && U.menubarClose();
          try { it.run(); } catch (e) { toast(e.message, 'err'); console.error(e); }
        });
      }
      box.appendChild(b);
    }
    if (!box.children.length) return null;
    document.body.appendChild(box);
    open.push(box);
    const r = box.getBoundingClientRect();
    let left = x;
    if (left + r.width > innerWidth - 4) left = anchor ? anchor.left - r.width + 2 : innerWidth - r.width - 4;
    box.style.left = Math.max(4, left) + 'px';
    box.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
    return box;
  }

  // ---------- nabídka grafu (pravé tlačítko na volném místě) ----------
  app.contextMenu = (cx, cy, d, curve) => {
    const s = app.activeSpectrum(), v = plot.view;
    const span = v ? Math.abs(v.xmax - v.xmin) : 1;
    const C = U.cmd;
    showMenu(cx, cy, [
      curve && curve.id !== S.activeId && { label: `Vybrat křivku „${curve.name}“`, run: () => app.selectSpec(curve.id) },
      s && { label: `Popsat pík u ${fmt(d.x, 5)}`, hint: 'přichytí se k vrcholu', run: () => app.addPeakLabel(d.x, span * 0.015) },
      (() => { const h = s && app.peakNearX && app.peakNearX(d.x); return h && { label: `Přiřadit pík ${fmt(h.p.x, 5)} k atomům…`, run: () => app.assignPeak(h.s, h.p) }; })(),
      C('mol.add'),
      s && C('peaks.findView'), s && C('fit.autoView'), s && C('integ.view'),
      s && { sep: true },
      s && C('range.pick'), s && C('bl.anchorsTool'),
      { sep: true },
      C('view.back'), C('view.all'), C('view.autoY'),
      curve && { label: `Skrýt „${curve.name}“`, run: () => { curve.visible = false; U.renderList(); plot.render(); } },
      { sep: true },
      { label: 'Vzhled grafu', items: () => U.menuItems('Graf') },
      C('exp.clip'), C('exp.png'),
    ].filter(Boolean));
  };

  // ---------- nabídka seznamu spekter ----------
  function specMenu(s, cx, cy) {
    if (!S.selected.has(s.id) || S.activeId !== s.id) { S.activeId = s.id; if (!S.selected.has(s.id)) S.selected = new Set([s.id]); U.onActiveChange && U.onActiveChange(); U.renderList(); plot.render(); }
    const multi = S.selected.size > 1;
    const C = U.cmd;
    showMenu(cx, cy, [
      { title: multi ? `Vybráno ${S.selected.size} spekter` : s.name },
      C('edit.rename'), { label: 'Změnit barvu…', run: () => { const el = [...document.querySelectorAll('#specList .spec-item')][S.spectra.indexOf(s)]; el && el.querySelector('input[type=color]').click(); } },
      C('edit.dup'),
      { sep: true },
      { label: s.visible ? 'Skrýt' : 'Zobrazit', run: () => { s.visible = !s.visible; U.renderList(); plot.render(); } },
      C('edit.showOnly'), C('edit.showAll'),
      { sep: true },
      { label: 'Odečíst od jiného spektra…', tip: 'Toto spektrum se nastaví jako B (např. rozpouštědlo, pozadí) a zvolíte, od kterého se odečte', items: () => S.spectra.filter((q) => q !== s).map((q) => ({ label: q.name, run: () => U.startSubtract(q, s) })), disabled: S.spectra.length < 2 },
      multi && C('arith.avg'), multi && C('arith.sum'),
      { label: 'Zpracování', items: () => U.menuItems('Zpracování') },
      { label: 'Analýza', items: () => U.menuItems('Analýza') },
      { sep: true },
      C('exp.csv'), multi && C('exp.csvsel'), C('exp.jdx'),
      { sep: true },
      C('edit.reset'), C('analysis.info'),
      { sep: true },
      C('edit.delete'),
    ].filter(Boolean));
  }
  $('specList').addEventListener('contextmenu', (e) => {
    const it = e.target.closest('.spec-item'); if (!it) return;
    e.preventDefault();
    const i = [...$('specList').children].indexOf(it);
    if (S.spectra[i]) specMenu(S.spectra[i], e.clientX, e.clientY);
  });

  Object.assign(U, { showMenu, closeMenus: closeAll });
})();
