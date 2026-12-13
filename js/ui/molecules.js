/* Spektra – struktury molekul v grafu (OpenChemLib): editor, značky u atomů, přiřazení píků k atomům. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, U = SS.ui;
  const { $, esc, fmt, app, S, plot, toast, msg } = U;
  const OCL = window.OCL;
  SS.plotInstance = plot;
  if (!S.molecules) S.molecules = [];

  // ---------- molekula: z uloženého molfile + značek ----------
  const SYMS = ['α', 'β', 'γ', 'δ', '*', '′', '″', 'a', 'b', 'c', '1', '2', '3'];
  /** Molekula se značkami u atomů; nums = připsat i čísla atomů (vlastní popisek, protože vestavěná čísla značky skryjí). */
  function molOf(m, nums) {
    const mol = OCL.Molecule.fromMolfile(m.molfile), lab = m.labels || {};
    for (let i = 0; i < mol.getAllAtoms(); i++) {
      const t = [nums ? String(i + 1) : '', lab[i] || ''].filter(Boolean).join(' ');
      if (t) mol.setAtomCustomLabel(i, ']' + t);
    }
    return mol;
  }
  const keyOf = (m, w, h, extra) => [m.id, m.rev || 0, w, h, m.showNums ? 1 : 0, JSON.stringify(m.labels || {}), extra || ''].join('|');
  /** SVG molekuly v pevné velikosti + polohy atomů (px v rámci SVG). */
  const svgCache = new Map();
  function depict(m, w, h, opts = {}) {
    const key = keyOf(m, w, h, opts.avbl || '');
    let r = svgCache.get(key);
    if (r) return r;
    const mol = molOf(m, m.showNums);
    const id = 'mol' + m.id.replace(/\W/g, '') + Math.random().toString(36).slice(2, 6);
    let svg = mol.toSVG(Math.round(w), Math.round(h), id, { suppressChiralText: true, noCarbonLabelWithCustomLabel: true, maxAVBL: opts.avbl || Math.max(w, h) });
    const atoms = [];
    svg.replace(new RegExp(`id="${id}:Atom:(\\d+)"[^>]*cx="([\\d.\\-]+)" cy="([\\d.\\-]+)"`, 'g'), (s0, i, x, y) => { atoms[+i] = { x: +x, y: +y }; return s0; });
    // neviditelné „event“ kroužky do obrázku nepatří
    svg = svg.replace(/<circle [^>]*class="event"[^>]*\/>\s*/g, '');
    r = { svg, key, atoms, n: mol.getAllAtoms() };
    if (svgCache.size > 80) svgCache.delete(svgCache.keys().next().value);
    svgCache.set(key, r);
    return r;
  }
  /** Obdélník molekuly v px grafu. */
  function rectOf(m, lay) {
    const w = Math.max(40, m.fw * lay.W), h = w * (m.aspect || 0.66);
    return { x: lay.L + m.fx * lay.W, y: lay.T + m.fy * lay.H, w, h };
  }

  // ---------- kreslení do grafu (volá plot.draw) ----------
  SS.drawMolecules = (P, be, lay, opt) => {
    const mols = S.molecules; if (!mols || !mols.length) return;
    const st = P.st;
    for (const m of mols) {
      const r = rectOf(m, lay);
      // rozlišení obrázku podle velikosti na obrazovce (ostré i při zvětšení)
      const W = Math.round(r.w * (opt.screen ? 2 : 3)), H = Math.round(r.h * (opt.screen ? 2 : 3));
      const d = depict(m, W, H);
      if (m.frame) be.rect(r.x, r.y, r.w, r.h, { fill: '#fff', stroke: '#c4ccd8', width: 0.8 });
      else if (opt.screen) be.rect(r.x, r.y, r.w, r.h, { fill: '#fff', alpha: 0.75 });
      be.image({ svg: d.svg, key: d.key }, r.x, r.y, r.w, r.h);
      const ax = (i) => d.atoms[i] && { x: r.x + d.atoms[i].x / W * r.w, y: r.y + d.atoms[i].y / H * r.h };
      // přiřazení píků → zvýraznění atomů a spojnice od popisku
      for (const s of S.spectra) {
        if (!s.visible || !s.peaks) continue;
        for (const p of s.peaks) {
          if (!p.atoms || p.mol !== m.id || !p.atoms.length) continue;
          const pts = p.atoms.map(ax).filter(Boolean); if (!pts.length) continue;
          const hot = P.hoverPeak === p;
          const col = hot ? '#e67e22' : (m.linkColor || '#d62728');
          for (const q of pts) be.circle(q.x, q.y, Math.max(5, r.w * 0.028), { stroke: col, width: hot ? 2.2 : 1.3 });
          if (m.links !== false && P.peakLabelEnds) {
            const e = P.peakLabelEnds.get(p);
            if (e) {
              const c = pts.reduce((a, q) => ({ x: a.x + q.x / pts.length, y: a.y + q.y / pts.length }), { x: 0, y: 0 });
              be.line(e.x, e.y, c.x, c.y, { stroke: col, width: hot ? 1.4 : 0.8, dash: 'dash', strokeAlpha: hot ? 1 : 0.7 });
            }
          }
        }
      }
      if (opt.screen && P.selMol === m) {
        be.rect(r.x - 2, r.y - 2, r.w + 4, r.h + 4, { stroke: '#4a90e2', width: 1, dash: 'dash' });
        be.rect(r.x + r.w - 5, r.y + r.h - 5, 10, 10, { fill: '#4a90e2' });
      }
    }
  };
  /** Zásah myší: {m, mode:'move'|'resize', atom?} nebo null. */
  SS.hitMolecule = (P, p) => {
    const lay = P.lay; if (!lay || !S.molecules) return null;
    for (let k = S.molecules.length - 1; k >= 0; k--) {
      const m = S.molecules[k], r = rectOf(m, lay);
      if (Math.abs(p.px - (r.x + r.w)) < 9 && Math.abs(p.py - (r.y + r.h)) < 9) return { m, mode: 'resize' };
      if (p.px >= r.x && p.px <= r.x + r.w && p.py >= r.y && p.py <= r.y + r.h) return { m, mode: 'move' };
    }
    return null;
  };
  app.moveMolecule = (m, dpx, dpy, start) => {
    const lay = plot.lay; if (!lay) return;
    m.fx = M.clamp(start.fx + dpx / lay.W, -0.2, 0.98); m.fy = M.clamp(start.fy + dpy / lay.H, -0.2, 0.98); plot.render();
  };
  app.resizeMolecule = (m, dpx, start) => { const lay = plot.lay; if (!lay) return; m.fw = M.clamp(start.fw + dpx / lay.W, 0.06, 1); plot.render(); };

  // ---------- editor ----------
  let editor = null;
  function closeEditor() { if (editor && !editor.isDestroyed) editor.destroy(); editor = null; $('modal').classList.remove('wide'); $('modal').hidden = true; }
  /** Otevře editor; m = existující molekula (úprava) nebo null (nová). */
  function openEditor(m) {
    if (!OCL) return toast('Knihovna OpenChemLib se nenačetla (lib/openchemlib/openchemlib.js).', 'err');
    const labels = Object.assign({}, m ? m.labels : {});
    $('modal').classList.add('wide');
    $('modalBody').innerHTML = `<h2>${m ? 'Upravit strukturu' : 'Vložit strukturu'}</h2>
      <div class="mol-ed-row">
        <div id="molEd" class="mol-ed"></div>
        <div class="mol-side">
          <label class="row">SMILES <input type="text" id="molSmi" placeholder="např. CC(=O)Oc1ccccc1C(=O)O"></label>
          <div class="btn-row"><button id="molSmiGo">Načíst SMILES</button><button id="molFile">Otevřít MOL/SDF…</button><button id="molPaste" title="Vloží molfile nebo SMILES ze schránky">Ze schránky</button></div>
          <div class="sub">Značky u atomů</div>
          <p class="hint">Klikněte na atom v náhledu níže a zvolte značku (α, β, *, …) nebo napište vlastní. Značky jsou pak u atomů v grafu.</p>
          <div id="molPrev" class="mol-prev"></div>
          <div class="mol-syms" id="molSyms">${SYMS.map((t) => `<button data-sym="${esc(t)}">${esc(t)}</button>`).join('')}<input type="text" id="molSymTxt" placeholder="vlastní" size="5"><button data-sym="">smazat</button></div>
          <label class="chk"><input type="checkbox" id="molNums" ${m && m.showNums ? 'checked' : ''}> Zobrazit čísla atomů</label>
          <label class="chk"><input type="checkbox" id="molFrame" ${m && m.frame ? 'checked' : ''}> Rámeček</label>
          <label class="chk"><input type="checkbox" id="molLinks" ${!m || m.links !== false ? 'checked' : ''}> Spojnice od popisků píků k atomům</label>
          <p class="hint" id="molFormula"></p>
        </div>
      </div>
      <div class="btn-row"><button id="molOk" class="primary">${m ? 'Uložit' : 'Vložit do grafu'}</button><button id="molCancel">Zrušit</button></div>`;
    $('modal').hidden = false;
    editor = new OCL.CanvasEditor($('molEd'), { initialMode: 'molecule' });
    if (m) editor.setMolecule(OCL.Molecule.fromMolfile(m.molfile));
    let selAtom = -1;
    const cur = () => editor.getMolecule();
    const tmp = () => ({ id: 'tmp', rev: Date.now(), molfile: cur().toMolfile(), labels, showNums: true });
    function preview() {
      const mol = cur(); const n = mol.getAllAtoms();
      for (const k of Object.keys(labels)) if (+k >= n) delete labels[k];
      const f = n ? mol.getMolecularFormula() : null;
      $('molFormula').textContent = f ? `${f.formula} · M = ${f.relativeWeight.toFixed(2)} g/mol · ${n} atomů` : 'Prázdná struktura – nakreslete ji vlevo nebo načtěte SMILES.';
      if (!n) { $('molPrev').innerHTML = ''; return; }
      const W = 300, H = 210, d = depict(tmp(), W, H, { avbl: 34 });
      $('molPrev').innerHTML = d.svg.replace('<svg ', '<svg class="mol-prev-svg" ') + d.atoms.map((a, i) => a ? `<span class="mol-at${i === selAtom ? ' sel' : ''}" data-at="${i}" style="left:${a.x - 9}px;top:${a.y - 9}px" title="atom ${i + 1}"></span>` : '').join('');
    }
    editor.setOnChangeListener(() => { selAtom = -1; preview(); });
    $('molPrev').addEventListener('click', (e) => { const t = e.target.closest('[data-at]'); if (!t) return; selAtom = +t.dataset.at; preview(); });
    $('molSyms').addEventListener('click', (e) => {
      const b = e.target.closest('[data-sym]'); if (!b) return;
      if (selAtom < 0) return toast('Nejdřív klikněte na atom v náhledu.', 'err');
      const t = b.dataset.sym || '';
      if (t) labels[selAtom] = t; else delete labels[selAtom];
      preview();
    });
    $('molSymTxt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && selAtom >= 0) { const t = e.target.value.trim(); if (t) labels[selAtom] = t; else delete labels[selAtom]; e.target.value = ''; preview(); } });
    const loadText = (txt) => {
      txt = (txt || '').trim(); if (!txt) return;
      try {
        const mol = /M\s+END|V2000|V3000/.test(txt) ? OCL.Molecule.fromMolfile(txt) : OCL.Molecule.fromSmiles(txt);
        if (!mol.getAllAtoms()) throw new Error('prázdná struktura');
        mol.inventCoordinates && mol.inventCoordinates();
        for (const k of Object.keys(labels)) delete labels[k];
        editor.setMolecule(mol); selAtom = -1; preview();
      } catch (er) { toast('Strukturu se nepodařilo načíst: ' + er.message, 'err'); }
    };
    $('molSmiGo').addEventListener('click', () => loadText($('molSmi').value));
    $('molSmi').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadText($('molSmi').value); });
    $('molPaste').addEventListener('click', async () => { try { loadText(await navigator.clipboard.readText()); } catch (er) { toast('Schránku nelze přečíst – vložte text do pole SMILES (Ctrl+V).', 'err'); } });
    $('molFile').addEventListener('click', () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.mol,.sdf,.sd,.smi,.txt';
      inp.addEventListener('change', async () => { const t = await inp.files[0].text(); loadText(/\$\$\$\$/.test(t) ? t.split('$$$$')[0] : t); });
      inp.click();
    });
    $('molCancel').addEventListener('click', closeEditor);
    $('molOk').addEventListener('click', () => {
      const mol = cur();
      if (!mol.getAllAtoms()) return toast('Struktura je prázdná.', 'err');
      const molfile = mol.toMolfile();
      const d0 = depict({ id: 'asp', rev: Date.now(), molfile, labels: {} }, 400, 400);
      const xs = d0.atoms.filter(Boolean).map((a) => a.x), ys = d0.atoms.filter(Boolean).map((a) => a.y);
      const aspect = xs.length > 1 ? M.clamp((Math.max(...ys) - Math.min(...ys) + 60) / (Math.max(...xs) - Math.min(...xs) + 60), 0.35, 1.6) : 0.7;
      app.pushUndo(m ? 'Úprava struktury' : 'Vložení struktury');
      const changed = m && m.molfile !== molfile;
      const t = m || { id: SS.uid(), fx: 0.62, fy: 0.05, fw: 0.3 };
      Object.assign(t, { molfile, labels, aspect, rev: (t.rev || 0) + 1, showNums: $('molNums').checked, frame: $('molFrame').checked, links: $('molLinks').checked, formula: mol.getMolecularFormula().formula });
      if (!m) S.molecules.push(t);
      if (changed) for (const s of S.spectra) for (const p of s.peaks || []) if (p.mol === t.id && p.atoms) p.atoms = p.atoms.filter((i) => i < mol.getAllAtoms());
      closeEditor(); plot.render();
      msg(m ? 'Struktura upravena.' : 'Struktura vložena – táhněte ji myší, roh = velikost, dvojklik = úprava, pravé tlačítko = další volby.');
    });
    preview();
  }
  app.editMolecule = (m) => openEditor(m);

  // ---------- přiřazení píku k atomům ----------
  function assignPeak(s, p) {
    if (!S.molecules.length) { toast('Nejdřív vložte strukturu (Vložit → Struktura molekuly).', 'err'); return openEditor(null); }
    let m = S.molecules.find((q) => q.id === p.mol) || S.molecules[0];
    const sel = new Set(p.mol === m.id ? (p.atoms || []) : []);
    const sug = s.xUnit === 'cm-1' && SS.irAssign ? SS.irAssign(p.x).map((q) => q.group) : [];
    const dec = s.xUnit === 'cm-1' || s.xUnit === 'raman' ? 0 : 1;
    $('modal').classList.add('wide');
    $('modalBody').innerHTML = `<h2>Přiřadit pík ${fmt(p.x, 6)}</h2>
      ${S.molecules.length > 1 ? `<label class="row">Struktura <select id="paMol">${S.molecules.map((q) => `<option value="${q.id}" ${q === m ? 'selected' : ''}>${esc(q.formula || q.id)}</option>`).join('')}</select></label>` : ''}
      <p class="hint">Klikněte na atomy, kterých se pás týká (vibrace skupiny). Klik znovu = odebrat.</p>
      <div id="paPrev" class="mol-prev big"></div>
      <label class="row">Popis u píku <input type="text" id="paNote" value="${esc(p.note || '')}" placeholder="např. ν(C=O)"></label>
      ${sug.length ? `<div class="btn-row">${sug.slice(0, 6).map((g) => `<button class="link" data-sug="${esc(g)}">${esc(g)}</button>`).join('')}</div><p class="hint">Návrhy podle korelační tabulky IR – orientační.</p>` : ''}
      <div class="btn-row"><button id="paOk" class="primary">Uložit</button><button id="paClear">Zrušit přiřazení</button><button id="paCancel">Zavřít</button></div>`;
    $('modal').hidden = false;
    const W = 460, H = Math.round(460 * Math.min(1, m.aspect || 0.7));
    function draw() {
      const d = depict(Object.assign({}, m, { showNums: true, rev: (m.rev || 0) + 0.5 }), W, H, { avbl: 44 });
      $('paPrev').style.height = H + 'px';
      $('paPrev').innerHTML = d.svg.replace('<svg ', '<svg class="mol-prev-svg" ') + d.atoms.map((a, i) => a ? `<span class="mol-at${sel.has(i) ? ' sel' : ''}" data-at="${i}" style="left:${a.x - 10}px;top:${a.y - 10}px" title="atom ${i + 1}"></span>` : '').join('');
    }
    draw();
    $('paPrev').addEventListener('click', (e) => { const t = e.target.closest('[data-at]'); if (!t) return; const i = +t.dataset.at; if (sel.has(i)) sel.delete(i); else sel.add(i); draw(); });
    if ($('paMol')) $('paMol').addEventListener('change', () => { m = S.molecules.find((q) => q.id === $('paMol').value); sel.clear(); draw(); });
    $('modalBody').querySelectorAll('[data-sug]').forEach((b) => b.addEventListener('click', () => { $('paNote').value = b.dataset.sug; }));
    const done = () => { $('modal').classList.remove('wide'); $('modal').hidden = true; plot.render(); U.renderPeakTable && U.renderPeakTable(); };
    $('paCancel').addEventListener('click', done);
    $('paClear').addEventListener('click', () => { app.pushUndo('Zrušení přiřazení píku'); delete p.atoms; delete p.mol; delete p.note; done(); });
    $('paOk').addEventListener('click', () => {
      app.pushUndo('Přiřazení píku');
      const note = $('paNote').value.trim();
      if (sel.size) { p.atoms = Array.from(sel).sort((a, b) => a - b); p.mol = m.id; } else { delete p.atoms; delete p.mol; }
      if (note) p.note = note; else delete p.note;
      done(); msg(`Pík ${fmt(p.x, 6)}: ${note || 'bez popisu'}${sel.size ? `, ${sel.size} ${sel.size === 1 ? 'atom' : sel.size < 5 ? 'atomy' : 'atomů'}` : ''}.`);
    });
    void dec;
  }
  app.assignPeak = assignPeak;
  /** Nejbližší pík aktivního spektra k x (do 1,5 % šířky výřezu). */
  app.peakNearX = (x) => {
    const s = app.activeSpectrum(); if (!s || !s.peaks || !s.peaks.length || !plot.view) return null;
    const tol = Math.abs(plot.view.xmax - plot.view.xmin) * 0.015;
    let best = null, bd = tol;
    for (const p of s.peaks) { const d = Math.abs(p.x - x); if (d <= bd) { bd = d; best = p; } }
    return best ? { s, p: best } : null;
  };

  // ---------- nabídka molekuly ----------
  app.moleculeMenu = (m, cx, cy) => {
    U.showMenu(cx, cy, [
      { title: `Struktura ${m.formula || ''}` },
      { label: 'Upravit strukturu a značky…', run: () => openEditor(m) },
      { label: 'Čísla atomů', check: () => !!m.showNums, run: () => { m.showNums = !m.showNums; m.rev = (m.rev || 0) + 1; plot.render(); } },
      { label: 'Rámeček', check: () => !!m.frame, run: () => { m.frame = !m.frame; plot.render(); } },
      { label: 'Spojnice k píkům', check: () => m.links !== false, run: () => { m.links = m.links === false; plot.render(); } },
      { sep: true },
      { label: 'Kopírovat SMILES', run: () => U.copyText(OCL.Molecule.fromMolfile(m.molfile).toSmiles(), 'SMILES zkopírováno.') },
      { label: 'Uložit jako MOL…', run: () => U.download(m.molfile, (m.formula || 'struktura') + '.mol', 'chemical/x-mdl-molfile') },
      { sep: true },
      { label: 'Odstranit strukturu', run: () => { app.pushUndo('Odstranění struktury'); S.molecules = S.molecules.filter((q) => q !== m); for (const s of S.spectra) for (const p of s.peaks || []) if (p.mol === m.id) { delete p.mol; delete p.atoms; } plot.selMol = null; plot.render(); } },
    ]);
  };

  // ---------- příkazy ----------
  U.defCommands('Analýza/Struktura molekuly', [
    { id: 'mol.add', label: 'Vložit strukturu molekuly…', run: () => openEditor(null), kw: 'molekula editor smiles mol vzorec kreslit chemie' },
    { id: 'mol.edit', label: 'Upravit strukturu…', disabled: () => !S.molecules.length, run: () => openEditor(plot.selMol || S.molecules[S.molecules.length - 1]) },
    { id: 'mol.assign', label: 'Přiřadit pík k atomům…', disabled: () => !(app.activeSpectrum() && app.activeSpectrum().peaks.length), run: () => {
      const s = app.activeSpectrum(); const v = plot.view; const c = v ? (v.xmin + v.xmax) / 2 : s.peaks[0].x;
      const p = s.peaks.reduce((a, q) => (Math.abs(q.x - c) < Math.abs(a.x - c) ? q : a));
      assignPeak(s, p);
    }, kw: 'popis pík atom skupina vibrace' },
  ]);
  Object.assign(U, { openMoleculeEditor: openEditor, depictMolecule: depict });
})();
