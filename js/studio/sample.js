/* Spektra Studio – module Sample: one page per sample (spectra grouped by sample name): structure, all its spectra
   (IR, NMR, MS…), project tags, notes and the characterization text for the experimental part.
   The sample is identified by s.sample.name (falls back to the spectrum name); "Add spectrum" assigns another
   spectrum to the sample by giving it the same sample name and structure. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio, S = ST.state;
  const $ = (id) => document.getElementById(id);
  const esc = ST.esc;

  ST.sampleKey = (s) => ((s.sample && s.sample.name) || s.name || '').trim();
  /** Spectra of the same sample as s (s included). */
  ST.samplePeers = (s) => { const k = ST.sampleKey(s); return S.spectra.filter((q) => ST.sampleKey(q) === k); };
  /** All samples: [{name, specs}] in list order. */
  ST.samples = () => { const m = new Map(); for (const s of ST.visibleSpectra()) { const k = ST.sampleKey(s); if (!m.has(k)) m.set(k, []); m.get(k).push(s); } return [...m].map(([name, specs]) => ({ name, specs })); };

  const cur = () => { const a = ST.active(); return a ? { name: ST.sampleKey(a), specs: ST.samplePeers(a) } : null; };
  const smpOf = (specs) => { const w = specs.find((q) => q.sample && (q.sample.smiles || q.sample.molfile)) || specs[0]; return w.sample || (w.sample = { name: w.name }); };
  const order = (s) => (ST.isNMR(s) ? ((s.meta && s.meta.Nucleus) === '1H' ? 0 : (s.meta && s.meta.Nucleus) === '13C' ? 1 : 2) : s.xUnit === 'cm-1' ? 3 : ST.isGCMS && ST.isGCMS(s) ? 4 : 5);
  /** Write a sample field to all its spectra. */
  function setAll(specs, fn) { for (const q of specs) { q.sample = q.sample || { name: ST.sampleKey(q) }; fn(q.sample, q); } }

  let textSeq = 0;
  function work(el) {
    const c = cur();
    if (!c) { el.innerHTML = `<div class="empty-work"><h2>${__('No sample')}</h2><div>${__('Load spectra first – a sample groups all spectra with the same sample name (IR, NMR, MS…).')}</div></div>`; return; }
    const specs = c.specs.slice().sort((p, q) => order(p) - order(q));
    const smp = smpOf(specs);
    const d = smp.smiles || smp.molfile ? ST.molDepict && ST.molDepict(smp, 340, 220, { avbl: 32 }) : null;
    const tags = [...new Set(specs.flatMap((q) => q.tags || []))];
    const others = S.spectra.filter((q) => ST.sampleKey(q) !== c.name);
    el.innerHTML = `<div class="smp-page">
      <div class="smp-head"><input type="text" id="spName" class="smp-name" value="${esc(c.name)}" title="${__('Sample name – renames it in all its spectra')}">
        <span class="hint">${specs.length} ${ST.tn(specs.length, 'spectrum', 'spectra')}: ${[...new Set(specs.map(ST.techLabel))].map(esc).join(', ')}</span></div>
      <div class="smp-grid">
        <div class="smp-col">
          <div class="smp-card"><h3>${__('Structure')}</h3>
            <div class="mol-box smp-mol">${d ? d.svg : `<span class="hint">${__('No structure yet.')}</span>`}</div>
            <div class="chips" style="margin-top:6px">${d ? ST.molGroups(smp).map((g) => `<span class="chip" style="padding-right:8px">${esc(g.name)}</span>`).join('') : ''}</div>
            <div class="row" style="margin-top:6px"><button id="spDraw">${d ? __('Edit structure…') : __('Draw structure…')}</button></div></div>
          <div class="smp-card"><h3>${__('Project tags')}</h3><div class="row" style="flex-wrap:wrap;gap:4px">${tags.map((t) => `<span class="tag" style="--tc:${ST.tagColor(t)}">${esc(t)} <button class="ghost icon sm" data-untag="${esc(t)}" title="${__('Remove tag')}">×</button></span>`).join('')}<button class="ghost sm" id="spTag">🏷 ${__('Tag…')}</button></div></div>
          <div class="smp-card"><h3>${__('Database')}</h3><div class="row" style="gap:6px;flex-wrap:wrap"><button id="spDb">📚 ${__('Save sample to database')}</button><span class="hint">${specs.filter((q) => q.dbId).length ? `${specs.filter((q) => q.dbId).length}/${specs.length} ${__('already in the database – saving again updates them')}` : __('all its spectra, structure, tags and notes')}</span></div></div>
          <div class="smp-card"><h3>${__('Notes')}</h3><textarea id="spNote" rows="5" placeholder="${__('Synthesis, yield, appearance, melting point…')}">${esc(smp.note || '')}</textarea></div>
        </div>
        <div class="smp-col wide">
          <div class="smp-card"><h3>${__('Spectra')}</h3><div class="smp-specs">${specs.map((q) => `<div class="smp-spec" data-id="${q.id}" title="${__('Open in Preparation')}"><canvas></canvas><div class="nm"><i style="background:${q.color}"></i>${esc(q.name)}</div><div class="hint">${esc(ST.techLabel(q))} ${ST.badge(q)}</div>
              <div class="row">${ST.isNMR(q) ? `<button class="ghost sm" data-go="nmr" data-id="${q.id}">${__('Signals')}</button>` : ''}${ST.isGCMS && ST.isGCMS(q) ? `<button class="ghost sm" data-go="gcms" data-id="${q.id}">${__('Chromatogram & MS')}</button>` : ''}${specs.length > 1 ? `<button class="ghost sm" data-detach="${q.id}" title="${__('Remove from this sample (the spectrum stays in the set)')}">${__('detach')}</button>` : ''}</div></div>`).join('')}</div>
            ${others.length ? `<div class="row" style="margin-top:8px"><select id="spAdd"><option value="">${__('Add a spectrum to this sample…')}</option>${others.map((q) => `<option value="${q.id}">${esc(q.name)} · ${esc(ST.techLabel(q))}</option>`).join('')}</select></div>` : ''}</div>
          <div class="smp-card"><h3>${__('Characterization text')}</h3><div id="spText" class="char-text" contenteditable="true"><span class="hint">${__('Composing…')}</span></div>
            <div class="row" style="margin-top:6px"><button class="primary" id="spCopy">${__('Copy')}</button><span class="hint">${__('NMR from the NMR tool (check signals there), IR from detected bands, GC-MS from the strongest peak. Edit before copying if needed.')}</span></div></div>
        </div>
      </div></div>`;
    el.querySelectorAll('.smp-spec').forEach((box) => { const q = ST.get(box.dataset.id); requestAnimationFrame(() => ST.thumb(box.querySelector('canvas'), [{ x: q.x, y: q.y, color: q.color, width: 1.1 }], { reverse: ST.unitX(q).reverse })); });
    el.querySelectorAll('.smp-spec').forEach((box) => box.addEventListener('click', (e) => { if (e.target.closest('button')) return; S.activeId = box.dataset.id; S.module = 'prep'; S.view = 'detail'; S.selStep = -1; ST.emit('all'); }));
    el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { S.activeId = b.dataset.id; S.selected = new Set([b.dataset.id]); S.module = 'analysis'; ST.analysis.tool = b.dataset.go; ST.emit('all'); }));
    el.querySelectorAll('[data-detach]').forEach((b) => b.addEventListener('click', () => { const q = ST.get(b.dataset.detach); ST.pushUndo(__('Detach from sample')); q.sample = { name: q.name === c.name ? q.name + ' (2)' : q.name }; if (q.name === c.name) q.name = q.sample.name; ST.emit('data'); }));
    if ($('spAdd')) $('spAdd').addEventListener('change', (e) => { const q = ST.get(e.target.value); if (!q) return; ST.pushUndo(__('Add to sample')); q.sample = Object.assign({}, smp, { name: c.name }); ST.emit('data'); ST.status(`${esc(q.name)} → ${c.name}`); });
    $('spDraw').addEventListener('click', () => ST.editStructure(specs.find((q) => q.sample === smp) || specs[0]));
    $('spName').addEventListener('change', (e) => { const n = e.target.value.trim(); if (!n || n === c.name) return; ST.pushUndo(__('Renaming')); setAll(specs, (sm, q) => { if (q.name === c.name) q.name = n; sm.name = n; }); ST.emit('data'); });
    $('spNote').addEventListener('change', (e) => { ST.pushUndo(__('Sample notes')); const v = e.target.value; setAll(specs, (sm) => { if (v) sm.note = v; else delete sm.note; }); ST.autosave(); });
    $('spDb').addEventListener('click', async () => { await ST.dbAdd(specs); work(el); });
    $('spTag').addEventListener('click', (e) => { const keep = S.selected; S.selected = new Set(specs.map((q) => q.id)); ST.tagMenu(e.currentTarget); S.selected = keep; });
    el.querySelectorAll('[data-untag]').forEach((b) => b.addEventListener('click', () => ST.removeTag(specs, b.dataset.untag)));
    $('spCopy').addEventListener('click', () => ST.copyRich($('spText').innerHTML, $('spText').innerText));
    // characterization text (async: IR peak search, GC-MS file read)
    const seq = ++textSeq;
    (async () => {
      const parts = [], miss = [];
      for (const q of specs) { let t = null; try { t = await ST.charTextOf(q); } catch (e) { /* skip */ } if (t) parts.push(t.html); else if (ST.isNMR(q)) miss.push(q); }
      if (seq !== textSeq || !$('spText')) return;
      $('spText').innerHTML = parts.join(' ') || `<span class="hint">${__('None of the spectra gives a text (NMR, IR in cm⁻¹ or GC-MS).')}</span>`;
      // NMR without signals: say where to set them (the text is not part of the copied paragraph)
      if (miss.length) $('spText').insertAdjacentHTML('afterend', `<div class="note info" style="margin-top:6px">${miss.map((q) => `${esc(q.name)}: ${__('no NMR signals yet –')} <button class="ghost sm" data-go2="${q.id}">${__('set them in Signals')}</button>`).join('<br>')}</div>`);
      document.querySelectorAll('[data-go2]').forEach((b) => b.addEventListener('click', () => { S.activeId = b.dataset.go2; S.selected = new Set([b.dataset.go2]); S.module = 'analysis'; ST.analysis.tool = 'nmr'; ST.emit('all'); }));
    })();
  }

  function right(el) {
    const list = ST.samples(); const c = cur();
    el.innerHTML = `<div class="sec"><h3>${__('Samples')} (${list.length})</h3><div class="smp-list">${list.map((g) => { const smp = smpOf(g.specs); return `<div class="smp-li${c && c.name === g.name ? ' on' : ''}" data-s="${g.specs[0].id}"><b>${esc(g.name)}</b><small>${[...new Set(g.specs.map(ST.techLabel))].map(esc).join(' · ')}${smp.smiles || smp.molfile ? ' · ⌬' : ''}</small></div>`; }).join('')}</div>
      <p class="hint">${__('A sample groups spectra with the same sample name. Use “Add a spectrum to this sample” to join e.g. the IR and NMR of one compound.')}</p></div>`;
    el.querySelectorAll('[data-s]').forEach((d) => d.addEventListener('click', () => { S.activeId = d.dataset.s; S.selected = new Set(ST.samplePeers(ST.get(d.dataset.s)).map((q) => q.id)); ST.emit('all'); }));
  }

  function workbar(el) {
    const list = ST.samples(); const c = cur(); const i = c ? list.findIndex((g) => g.name === c.name) : -1;
    el.innerHTML = `<span class="title">${__('Sample')}</span>${list.length > 1 ? `<button class="ghost icon" data-nav="-1" title="${__('Previous sample')}">‹</button><span class="hint">${i + 1}/${list.length}</span><button class="ghost icon" data-nav="1" title="${__('Next sample')}">›</button>` : ''}<span class="sp"></span>`;
    el.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => { const g = list[(i + +b.dataset.nav + list.length) % list.length]; S.activeId = g.specs[0].id; S.selected = new Set(g.specs.map((q) => q.id)); ST.emit('all'); }));
  }

  ST.modules = ST.modules || {};
  ST.modules.sample = { workbar, work, right, update() { work($('work')); } };
})();
