/* Spektra Studio – struktura vzorku (OpenChemLib): kreslení, rozpoznání funkčních skupin,
   návrhy přiřazení pásů podle skupin v molekule a přiřazení pásu k atomům. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio, OCL = window.OCL;
  const S = ST.state, esc = ST.esc, fmt = ST.fmt;
  const $ = (id) => document.getElementById(id);

  // ======================= MOLEKULA VZORKU =======================
  const molCache = new Map();
  // '*' (napojení polymeru) by z molekuly udělal dotaz bez vodíků → zástupný atom Xe, kreslený jako *
  const STAR = 54;
  const isStar = (mol, i) => { const z = mol.getAtomicNo(i); return z === STAR || z === 0; };
  const fromSmi = (t) => OCL.Molecule.fromSmiles(String(t).replace(/\*/g, '[Xe]'));
  const toSmi = (mol) => mol.toSmiles().replace(/\[Xe\]/g, '*');
  const starLabels = (mol) => { for (let i = 0; i < mol.getAllAtoms(); i++) if (isStar(mol, i)) mol.setAtomCustomLabel(i, '*'); return mol; };
  /** OCL molekula vzorku (z molfile, jinak ze SMILES) nebo null. */
  function molOf(sample) {
    if (!OCL || !sample) return null;
    const src = sample.molfile || sample.smiles; if (!src) return null;
    let m = molCache.get(src);
    if (m === undefined) {
      try { m = sample.molfile ? OCL.Molecule.fromMolfile(sample.molfile) : fromSmi(sample.smiles); if (!m.getAllAtoms()) m = null; } catch (e) { m = null; }
      molCache.set(src, m);
    }
    return m ? m.getCompactCopy() : null;
  }
  ST.molOf = molOf;
  ST.molFromSmiles = fromSmi;
  ST.hasStructure = (sample) => !!molOf(sample);

  /** SVG struktury a polohy atomů. opt: {nums, highlight:[i], color}. '*' (napojení polymeru) se kreslí jako *. */
  function depict(sample, w, h, opt = {}) {
    const mol = molOf(sample); if (!mol) return null;
    for (let i = 0; i < mol.getAllAtoms(); i++) {
      if (isStar(mol, i)) { mol.setAtomicNo(i, 6); mol.setAtomCustomLabel(i, opt.nums ? '*' + (i + 1) : '*'); continue; }
      if (opt.nums) mol.setAtomCustomLabel(i, ']' + (i + 1));
    }
    const id = 'sm' + Math.random().toString(36).slice(2, 9);
    let svg = mol.toSVG(Math.round(w), Math.round(h), id, { suppressChiralText: true, noCarbonLabelWithCustomLabel: true, maxAVBL: Math.max(1, Math.round(opt.avbl || Math.max(w, h) / 5)) });
    const atoms = [];
    svg.replace(new RegExp(`id="${id}:Atom:(\\d+)"[^>]*cx="([\\d.\\-]+)" cy="([\\d.\\-]+)"`, 'g'), (s0, i, x, y) => { atoms[+i] = { x: +x, y: +y }; return s0; });
    svg = svg.replace(/<circle [^>]*class="event"[^>]*\/>\s*/g, '');
    if (opt.highlight && opt.highlight.length) {
      // poloměr podle skutečné délky vazby (nejbližší soused)
      const P = atoms.filter(Boolean); const nn = P.map((p) => Math.min(...P.filter((q) => q !== p).map((q) => Math.hypot(q.x - p.x, q.y - p.y)))).filter(Number.isFinite).sort((p, q) => p - q);
      const bl = nn.length ? nn[nn.length >> 1] : Math.min(w, h) / 6;
      const r = bl * 0.36, col = opt.color || '#d62728';
      const ring = opt.highlight.map((i) => atoms[i] && `<circle cx="${atoms[i].x}" cy="${atoms[i].y}" r="${r.toFixed(1)}" fill="${col}" fill-opacity="0.18" stroke="${col}" stroke-width="${Math.max(0.8, r * 0.22).toFixed(2)}"/>`).filter(Boolean).join('');
      svg = svg.replace(/<\/svg>\s*$/, ring + '</svg>');
    }
    if (opt.tags && opt.tags.length && (!opt.tagMinH || h >= opt.tagMinH)) {
      const fsT = opt.tagSize || Math.max(7, Math.min(w, h) * 0.07), col = opt.color || '#d62728';
      const cx0 = atoms.filter(Boolean).reduce((a, q, _, arr) => ({ x: a.x + q.x / arr.length, y: a.y + q.y / arr.length }), { x: 0, y: 0 });
      const txt = opt.tags.map((t) => {
        const pts = t.atoms.map((i) => atoms[i]).filter(Boolean); if (!pts.length) return '';
        const c = pts.reduce((a, q) => ({ x: a.x + q.x / pts.length, y: a.y + q.y / pts.length }), { x: 0, y: 0 });
        const dx = c.x - cx0.x, dy = c.y - cx0.y, L = Math.hypot(dx, dy) || 1; const off = fsT * 1.2;
        const x = c.x + dx / L * off, y = c.y + dy / L * off + fsT * 0.35;
        return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${fsT.toFixed(1)}" fill="${col}" text-anchor="middle" font-family="Arial, sans-serif">${String(t.text).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`;
      }).join('');
      svg = svg.replace(/<\/svg>\s*$/, txt + '</svg>');
    }
    return { svg, atoms, n: mol.getAllAtoms() };
  }
  ST.molDepict = depict;

  // ======================= FUNKČNÍ SKUPINY =======================
  /** Rozpozná skupiny v molekule. Vrací [{key, name, atoms}]. */
  function groups(sample) {
    const mol = molOf(sample); if (!mol) return [];
    mol.ensureHelperArrays(OCL.Molecule.cHelperRings);
    const n = mol.getAtoms(); const out = []; const add = (key, name, atoms) => { const g = out.find((q) => q.key === key); if (g) atoms.forEach((a) => { if (!g.atoms.includes(a)) g.atoms.push(a); }); else out.push({ key, name, atoms: atoms.slice() }); };
    const Z = (i) => mol.getAtomicNo(i), H = (i) => mol.getAllHydrogens(i);
    const nb = (i) => { const r = []; for (let j = 0; j < mol.getConnAtoms(i); j++) r.push({ a: mol.getConnAtom(i, j), o: mol.getConnBondOrder(i, j) }); return r; };
    const isC = (i) => Z(i) === 6 || isStar(mol, i); // * = polymer link (carbon chain)
    const carbonylC = (i) => Z(i) === 6 && nb(i).some((q) => Z(q.a) === 8 && q.o === 2);
    for (let i = 0; i < n; i++) {
      if (isStar(mol, i)) continue;
      const z = Z(i), ns = nb(i);
      if (z === 6) {
        const dO = ns.find((q) => Z(q.a) === 8 && q.o === 2);
        if (dO) {
          const sO = ns.filter((q) => Z(q.a) === 8 && q.o === 1), sN = ns.filter((q) => Z(q.a) === 7), hal = ns.filter((q) => [9, 17, 35, 53].includes(Z(q.a))), cs = ns.filter((q) => isC(q.a));
          const at = [i, dO.a];
          if (sO.length) {
            const o = sO[0].a; const oN = nb(o).filter((q) => q.a !== i);
            if (!oN.length && H(o) > 0) add('acid', __('carboxylic acid'), at.concat(o));
            else if (!oN.length) add('carboxylate', __('carboxylate'), at.concat(o));
            else if (oN.some((q) => carbonylC(q.a))) add('anhydride', 'anhydrid', at.concat(o));
            else add('ester', 'ester', at.concat(o));
          } else if (sN.length) add('amide', __('amide'), at.concat(sN.map((q) => q.a)));
          else if (hal.length) add('acylhalide', 'acylhalogenid', at.concat(hal[0].a));
          else if (H(i) > 0) add('aldehyde', 'aldehyd', at);
          else if (cs.length >= 2) add('ketone', 'keton', at);
        }
        if (mol.isAromaticAtom(i)) { add('aromatic', __('aromatic ring'), [i]); if (H(i) > 0) add('arCH', __('aromatic C–H'), [i]); }
        else {
          if (ns.some((q) => q.o === 2 && Z(q.a) === 6 && !mol.isAromaticAtom(q.a))) { add('alkene', 'C=C', [i]); }
          if (ns.some((q) => q.o === 3 && Z(q.a) === 6)) add('alkyne', 'C≡C', [i]);
          if (ns.every((q) => q.o === 1) && H(i) > 0) add('aliphatic', __('aliphatic C–H'), [i]);
        }
        if (ns.some((q) => q.o === 3 && Z(q.a) === 7)) add('nitrile', __('nitrile C≡N'), [i, ns.find((q) => q.o === 3 && Z(q.a) === 7).a]);
      }
      if (z === 8 && ns.every((q) => q.o === 1)) {
        const cs = ns.filter((q) => Z(q.a) !== 1);
        if (cs.length === 1 && H(i) > 0 && !carbonylC(cs[0].a)) add(mol.isAromaticAtom(cs[0].a) ? 'phenol' : 'alcohol', mol.isAromaticAtom(cs[0].a) ? 'fenol' : __('alcohol (O–H)'), [i, cs[0].a]);
        if (cs.length === 2 && cs.every((q) => isC(q.a) && !carbonylC(q.a))) add('ether', __('ether C–O–C'), [i, cs[0].a, cs[1].a]);
        if (cs.length === 2 && cs.some((q) => Z(q.a) === 14)) add('siloxane', 'Si–O', [i]);
      }
      if (z === 7) {
        const os = ns.filter((q) => Z(q.a) === 8);
        if (os.length >= 2) add('nitro', 'nitroskupina', [i].concat(os.map((q) => q.a)));
        else if (!ns.some((q) => carbonylC(q.a)) && ns.every((q) => q.o === 1) && !mol.isAromaticAtom(i)) add('amine', H(i) > 0 ? __('amine (N–H)') : __('tert. amine'), [i]);
        if (ns.some((q) => carbonylC(q.a)) && H(i) > 0) add('NH', 'N–H', [i]);
        if (H(i) > 0 && !ns.some((q) => carbonylC(q.a))) add('NH', 'N–H', [i]);
      }
      if (z === 16) { const os = ns.filter((q) => Z(q.a) === 8 && q.o === 2); if (os.length) add('sulfonyl', 'S=O', [i].concat(os.map((q) => q.a))); else if (H(i) > 0) add('thiol', 'S–H', [i]); }
      if (z === 15) add('phos', __('phosphorus (P=O, P–O)'), [i]);
      if (z === 14) add('si', __('silicon (Si–C, Si–O)'), [i]);
      if (z === 17) add('Cl', 'C–Cl', [i]);
      if (z === 35) add('Br', 'C–Br', [i]);
    }
    return out;
  }
  ST.molGroups = groups;

  // skupina z IR tabulky → které rozpoznané skupiny ji „povolují“
  const REQ = [
    [/anhydrid/, ['anhydride']], [/acylhalog/, ['acylhalide']], [/laktony|vinylest/, ['ester']], [/C=O estery|C–O esterů|aryletherů \/ esterů/, ['ester']], // i18n-ok: matches Czech SS.irTable
    [/aldehyd/, ['aldehyde']], [/kyseliny, ketony/, ['acid', 'ketone']], [/C=O konjugované/, ['ketone', 'acid', 'aldehyde', 'ester']], // i18n-ok: matches Czech SS.irTable
    [/O–H karboxyl|O–H def\.|O–H mimorovinné/, ['acid']], [/COO⁻/, ['carboxylate', 'acid']], // i18n-ok: matches Czech SS.irTable
    [/amid/, ['amide']], [/N–H valenční/, ['NH', 'amide', 'amine']], [/N–H deformační|aminy/, ['amine', 'NH']], [/C–N/, ['amine', 'amide']], // i18n-ok: matches Czech SS.irTable
    [/C≡N/, ['nitrile']], [/C≡C|≡C–H/, ['alkyne']], [/C=C valenční|trans-CH|=C–H mimorovinné/, ['alkene']], [/=C–H valenční/, ['alkene', 'arCH']], // i18n-ok: matches Czech SS.irTable
    [/aromatick|aromátu/, ['aromatic', 'arCH']], [/C–H alifatické|CH₂|CH₃/, ['aliphatic']], [/C–H aldehydu/, ['aldehyde']], // i18n-ok: matches Czech SS.irTable
    [/O–H volné|O–H vázané|C–O alkoholů/, ['alcohol', 'phenol', 'acid']], [/C–O–C ethery/, ['ether']], // i18n-ok: matches Czech SS.irTable
    [/NO₂/, ['nitro']], [/S=O/, ['sulfonyl']], [/S–H/, ['thiol']], [/P=O/, ['phos']], [/Si/, ['si', 'siloxane']], [/C–Cl/, ['Cl']], [/C–Br/, ['Br']], // i18n-ok: matches Czech SS.irTable
  ];
  const BACKGROUND = /CO₂|diamant|H–O–H|voda/;
  /** Návrhy přiřazení pásu x podle IR tabulky, seřazené podle shody se strukturou. Vrací [{group, note, fit:'yes'|'no'|'bg'|'?', atoms}]. */
  function suggest(x, sample) {
    const gs = groups(sample); const has = new Set(gs.map((g) => g.key));
    const hits = (SS.irAssign ? SS.irAssign(x, 12) : []).map((h) => {
      const rule = REQ.find(([re]) => re.test(h.group));
      let fit = '?', atoms = [];
      if (BACKGROUND.test(h.group)) fit = 'bg';
      else if (rule && gs.length) { const ok = rule[1].filter((k) => has.has(k)); fit = ok.length ? 'yes' : 'no'; atoms = gs.filter((g) => ok.includes(g.key)).flatMap((g) => g.atoms); }
      else if (!gs.length) fit = '?';
      return Object.assign({}, h, { fit, atoms, group: ST.irT(h.group), note: ST.irT(h.note) });
    });
    const rank = { yes: 0, '?': 1, bg: 2, no: 3 };
    return hits.sort((p, q) => rank[p.fit] - rank[q.fit] || (q.inside - p.inside) || (p.width - q.width));
  }
  ST.irSuggest = suggest;

  // ======================= DIALOG: EDITOR =======================
  let editor = null;
  const baseClose = ST.closeDialog;
  ST.closeDialog = () => { if (editor && !editor.isDestroyed) try { editor.destroy(); } catch (e) { /* nic */ } editor = null; document.querySelector('#dialog .dialog-card').classList.remove('wide'); baseClose(); };

  /** Kreslení/úprava struktury vzorku spektra s. */
  ST.editStructure = (s) => {
    if (!OCL) return ST.toast(__('The OpenChemLib library failed to load.'), 'err');
    const smp = s.sample || (s.sample = { name: s.name });
    document.querySelector('#dialog .dialog-card').classList.add('wide');
    $('dialogBody').innerHTML = `<h2>${__('Sample structure “')}${esc(smp.name || s.name)}“</h2>
      <div class="mol-ed-row"><div id="molEd" class="mol-ed"></div>
      <div class="mol-side" style="width:260px">
        <div class="field"><label>SMILES <span class="hint">${__('polymer: * at the ends')}</span></label><input type="text" id="meSmi" value="${esc(smp.smiles || '')}" style="width:100%"></div>
        <div class="row"><button id="meGo">${__('Load SMILES')}</button><button id="meFile">MOL/SDF…</button><button id="mePaste">${__('From clipboard')}</button></div>
        <p class="hint" id="meInfo" style="margin-top:10px"></p>
        <div id="meGroups" class="chips" style="margin-top:6px"></div>
        <p class="hint" style="margin-top:10px">${__('The structure is remembered by sample name and helps suggest band assignments.')}</p>
      </div></div>
      <div class="btns">${smp.smiles || smp.molfile ? `<button id="meDel">${__('Remove structure')}</button>` : ''}<button data-close>${__('Cancel')}</button><button class="primary" id="meOk">${__('Save')}</button></div>`;
    $('dialog').hidden = false;
    editor = new OCL.CanvasEditor($('molEd'), { initialMode: 'molecule' });
    const m0 = molOf(smp); if (m0) editor.setMolecule(starLabels(m0));
    const info = () => {
      const mol = editor.getMolecule(); const n = mol.getAllAtoms();
      if (!n) { $('meInfo').textContent = __('Draw a structure on the left or load SMILES.'); $('meGroups').innerHTML = ''; return; }
      // vzorec bez napojení * (u polymeru = opakující se jednotka)
      const cp = mol.getCompactCopy(); let stars = 0;
      for (let i = cp.getAllAtoms() - 1; i >= 0; i--) if (isStar(cp, i)) { cp.deleteAtom(i); stars++; }
      const f = cp.getAllAtoms() ? cp.getMolecularFormula() : null;
      $('meInfo').textContent = f ? `${f.formula} · M = ${f.relativeWeight.toFixed(2)} g/mol${stars ? __(' (repeating unit)') : ''}` : '';
      const gs = groups({ molfile: mol.toMolfile() });
      $('meGroups').innerHTML = gs.map((g) => `<span class="chip" style="padding-right:8px">${esc(g.name)}</span>`).join('') || `<span class="hint">${__('no recognized groups')}</span>`;
    };
    editor.setOnChangeListener(info); info();
    const load = (txt) => {
      txt = (txt || '').trim(); if (!txt) return;
      try { const mol = /M\s+END|V2000|V3000/.test(txt) ? OCL.Molecule.fromMolfile(txt) : fromSmi(txt); if (!mol.getAllAtoms()) throw new Error(__('empty structure')); editor.setMolecule(starLabels(mol)); info(); }
      catch (e) { ST.toast(__('Cannot load structure: ') + ST.errT(e.message), 'err'); }
    };
    $('meGo').addEventListener('click', () => load($('meSmi').value));
    $('meSmi').addEventListener('keydown', (e) => { if (e.key === 'Enter') load($('meSmi').value); });
    $('mePaste').addEventListener('click', async () => { try { load(await navigator.clipboard.readText()); } catch (e) { ST.toast(__('Cannot read the clipboard – paste the text into the SMILES field.'), 'err'); } });
    $('meFile').addEventListener('click', () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.mol,.sdf,.sd,.smi,.txt'; inp.addEventListener('change', async () => { const t = await inp.files[0].text(); load(/\$\$\$\$/.test(t) ? t.split('$$$$')[0] : t); }); inp.click(); });
    if ($('meDel')) $('meDel').addEventListener('click', () => { ST.pushUndo(__('Remove structure')); (ST.samplePeers ? ST.samplePeers(s) : [s]).concat([s]).forEach((q) => { if (q.sample) { delete q.sample.smiles; delete q.sample.molfile; } }); ST.closeDialog(); ST.emit('data'); });
    $('meOk').addEventListener('click', () => {
      const mol = editor.getMolecule(); if (!mol.getAllAtoms()) return ST.toast(__('The structure is empty.'), 'err');
      ST.pushUndo(__('Sample structure'));
      smp.molfile = mol.toMolfile(); try { smp.smiles = toSmi(mol); } catch (e) { /* ponechat */ }
      // the structure belongs to the sample: all spectra of the same sample get it
      (ST.samplePeers ? ST.samplePeers(s) : []).forEach((q) => { if (q === s) return; q.sample = q.sample || { name: smp.name }; q.sample.molfile = smp.molfile; if (smp.smiles) q.sample.smiles = smp.smiles; else delete q.sample.smiles; });
      ST.library.put(smp.name || s.name, { smiles: smp.smiles, molfile: smp.molfile });
      // stejný vzorek u dalších spekter (např. IR a Raman)
      const key = ST.library.key(smp.name || s.name);
      for (const q of S.spectra) if (q !== s && q.sample && ST.library.key(q.sample.name || q.name) === key) { q.sample.smiles = smp.smiles; q.sample.molfile = smp.molfile; }
      ST.closeDialog(); ST.emit('data'); ST.status(__('Structure saved.'));
    });
  };

  // ======================= DIALOG: PŘIŘAZENÍ PÁSU =======================
  /** Přiřazení pásu k diskusi d: atomy ve struktuře vzorku + popis (návrhy podle skupin). */
  ST.assignDialog = (d, specs) => {
    const tol = 15;
    const cands = (specs || S.spectra).filter((s) => ST.hasStructure(s.sample));
    if (!cands.length) {
      $('dialogBody').innerHTML = `<h2>${__('Band assignment')} ${fmt(d.x, 0)}</h2><p>${__('No spectrum in the set has a sample structure. Draw it in Preparation (Sample card → “Draw structure”).')}</p><div class="btns"><button class="primary" data-close>${__('Close')}</button></div>`;
      $('dialog').hidden = false; return;
    }
    let s = (d.sampleKey && cands.find((q) => ST.library.key(q.sample.name || q.name) === d.sampleKey)) || cands[0];
    let atoms = (d.atoms || []).slice(); let note = d.note || '';
    document.querySelector('#dialog .dialog-card').classList.add('wide');
    const W = 460, Hh = 300;
    const draw = () => {
      const dp = depict(s.sample, W, Hh, { highlight: atoms, avbl: 40 });
      const sg = suggest(d.x, s.sample);
      $('dialogBody').innerHTML = `<h2>${__('Band assignment')} ${fmt(d.x, 0)} cm⁻¹</h2>
        ${cands.length > 1 ? `<div class="row" style="margin-bottom:6px"><span class="hint">${__('sample')}</span><select id="asS">${cands.map((q) => `<option value="${q.id}" ${q === s ? 'selected' : ''}>${esc(q.sample.name || q.name)}</option>`).join('')}</select></div>` : ''}
        <div class="mol-ed-row"><div><div class="mol-prev big" id="asMol" style="height:${Hh}px">${dp ? dp.svg.replace('<svg ', '<svg class="mol-prev-svg" ') + dp.atoms.map((a, i) => (a ? `<span class="mol-at${atoms.includes(i) ? ' sel' : ''}" data-at="${i}" style="left:${a.x - 10}px;top:${a.y - 10}px"></span>` : '')).join('') : ''}</div>
          <p class="hint">${__('Click an atom = add/remove. Selected:')} ${atoms.length || __('nothing')}${atoms.length ? ` <button class="ghost sm" id="asClr">${__('clear selection')}</button>` : ''}</p></div>
        <div style="flex:1;min-width:240px"><div class="field"><label>${__('Assignment (label text)')}</label><input type="text" id="asNote" value="${esc(note)}" placeholder="${__('e.g. ν(C=O) of ester')}" style="width:100%"></div>
          <div class="hint" style="margin:8px 0 4px">${__('Suggestions from the IR table and groups in the structure:')}</div>
          <div id="asSug">${sg.map((h, k) => `<div class="sug-row ${h.fit}" data-k="${k}" title="${esc(h.note || '')}"><b>${esc(h.group)}</b> <span class="hint">${h.lo}–${h.hi}</span><span class="fit">${h.fit === 'yes' ? __('in structure ✓') : h.fit === 'no' ? __('group not in structure') : h.fit === 'bg' ? __('background / artifact') : ''}</span></div>`).join('') || `<p class="hint">${__('The table has no suggestion for this position.')}</p>`}</div>
          <p class="hint">${__('The table is indicative – always verify assignments.')}</p></div></div>
        <div class="btns">${d.atoms && d.atoms.length || d.note ? `<button id="asDel">${__('Clear assignment')}</button>` : ''}<button data-close>${__('Cancel')}</button><button class="primary" id="asOk">${__('Save')}</button></div>`;
      if ($('asS')) $('asS').addEventListener('change', (e) => { s = ST.get(e.target.value); atoms = []; draw(); });
      $('asMol').addEventListener('click', (e) => { const t = e.target.closest('[data-at]'); if (!t) return; const i = +t.dataset.at; atoms = atoms.includes(i) ? atoms.filter((a) => a !== i) : atoms.concat(i); note = $('asNote').value; draw(); });
      if ($('asClr')) $('asClr').addEventListener('click', () => { atoms = []; note = $('asNote').value; draw(); });
      $('asSug').addEventListener('click', (e) => { const r = e.target.closest('[data-k]'); if (!r) return; const h = sg[+r.dataset.k]; note = h.group; if (h.atoms.length) atoms = Array.from(new Set(h.atoms)); draw(); });
      if ($('asDel')) $('asDel').addEventListener('click', () => { ST.pushUndo(__('Remove assignment')); d.atoms = []; d.note = ''; delete d.sampleKey; ST.closeDialog(); ST.emit('analysis'); });
      $('asOk').addEventListener('click', () => { ST.pushUndo(__('Band assignment')); d.note = $('asNote').value.trim(); d.atoms = atoms.slice(); d.sampleKey = ST.library.key(s.sample.name || s.name); ST.closeDialog(); ST.emit('analysis'); ST.autosave(); });
    };
    $('dialog').hidden = false; draw();
  };
})();
