/* Spektra Studio – dávkové zpracování: jeden postup na mnoho spekter (ze sady nebo ze složky),
   výsledky do složky / souhrnného CSV / do sady, s přehledem chyb. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio, IO = SS.io;
  const S = ST.state, esc = ST.esc;
  const $ = (id) => document.getElementById(id);
  const safe = (t) => String(t || 'spektrum').replace(/[^\w\-.]+/g, '_').replace(/^_+|_+$/g, '') || 'spektrum';
  const SPEC_RE = /\.(spa|spg|jdx|dx|jcamp|csv|txt|dpt|prn|spc|xy|asc|dat|tsv|lcd|afe[678])$|\.result\.(xml|spectrum)$/i;

  /** Postupy k výběru: aktivní spektrum, předvolby, automatické návrhy. */
  const kr = (n) => `${n} ${ST.tn(n, 'step', 'steps')}`;
  function recipes() {
    const out = [];
    const a = ST.active();
    if (a && a.steps.some((q) => !q.off)) out.push({ id: 'active', label: `${__('Steps of spectrum “')}${a.name}“ (${kr(a.steps.filter((q) => !q.off).length)})`, steps: a.steps.filter((q) => !q.off) });
    for (const p of ST.presets.all()) out.push({ id: 'preset:' + p.name, label: `${__('Preset “')}${p.name}“ (${kr(p.steps.length)})`, steps: p.steps });
    out.push({ id: 'auto', label: __('Automatic – suggestions for each spectrum separately (no warnings)'), auto: true });
    return out;
  }
  /** Kroky pro spektrum s podle postupu r. */
  function stepsFor(r, s) {
    if (!r.auto) return JSON.parse(JSON.stringify(r.steps));
    const rank = { phase: -1, setUnits: 0, toY: 1, toX: 1, cut: 2, crop: 2, despike: 3, smooth: 4, baseline: 5, offset: 6, norm: 7, normBand: 7 };
    const o = s.original || s; // návrhy z původních dat
    return ST.suggestions(Object.assign({}, s, { x: o.x, y: o.y, xUnit: o.xUnit, yUnit: o.yUnit, steps: [], dismissed: [] })).filter((g) => !g.warn).map((g) => JSON.parse(JSON.stringify(g.step))).sort((p, q) => (rank[p.op] ?? 5) - (rank[q.op] ?? 5));
  }

  ST.batchDialog = () => {
    const rs = recipes(); const sel = ST.selected();
    const canDir = !!window.showDirectoryPicker;
    $('dialogBody').innerHTML = `<h2>${__('Batch processing')}</h2>
      <p class="muted">${__('One recipe for many spectra. Each spectrum is computed from its original data; when a step cannot be applied to one, it is skipped and you will see it in the summary.')}</p>
      <div class="field"><label>${__('Recipe')}</label><select id="bRec" style="width:100%">${rs.map((r, i) => `<option value="${i}">${esc(r.label)}</option>`).join('')}</select></div>
      <div class="field"><label>${__('Spectra')}</label>
        <label class="chk"><input type="radio" name="bSrc" value="sel" ${sel.length ? 'checked' : ''} ${sel.length ? '' : 'disabled'}> ${__('selected in the set (')}${sel.length})</label>
        <label class="chk"><input type="radio" name="bSrc" value="all" ${sel.length ? '' : 'checked'}> ${__('whole set (')}${S.spectra.length})</label>
        <label class="chk"><input type="radio" name="bSrc" value="files"> ${__('files from disk…')} <span class="hint">${__('(not added to the set, only processed)')}</span></label></div>
      <div class="field"><label>${__('Output')}</label>
        <label class="chk"><input type="checkbox" id="bApply" checked> ${__('apply steps to spectra in the set')}</label>
        <label class="chk"><input type="checkbox" id="bDir" ${canDir ? '' : 'disabled'}> ${__('save each spectrum to a folder')} ${canDir ? '' : `<span class="hint">${__('(Chrome and Edge only)')}</span>`}</label>
        <div class="row" style="margin-left:22px"><select id="bFmt"><option value="csv">${__('CSV (decimal dot)')}</option><option value="csvcz">${__('CSV for European Excel')}</option><option value="jdx">JCAMP-DX</option></select></div>
        <label class="chk"><input type="checkbox" id="bSum"> ${__('summary CSV (all spectra in one file)')}</label></div>
      <div id="bOut"></div>
      <div class="btns"><button data-close>${__('Close')}</button><button class="primary" id="bGo">${__('Process')}</button></div>`;
    $('dialog').hidden = false;
    const upd = () => { const src = document.querySelector('[name=bSrc]:checked').value; $('bApply').disabled = src === 'files'; if (src === 'files') { $('bApply').checked = false; if (!$('bSum').checked && !$('bDir').checked) $('bSum').checked = true; } };
    document.querySelectorAll('[name=bSrc]').forEach((r) => r.addEventListener('change', upd));
    $('bGo').addEventListener('click', async () => {
      const r = rs[+$('bRec').value]; const src = document.querySelector('[name=bSrc]:checked').value;
      const opt = { apply: $('bApply').checked, dir: $('bDir').checked, fmt: $('bFmt').value, sum: $('bSum').checked };
      if (!opt.apply && !opt.dir && !opt.sum) return ST.toast(__('Choose what to do with the result.'), 'err');
      let dirH = null;
      if (opt.dir) { try { dirH = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { return; } }
      let specs;
      if (src === 'files') {
        const files = await pickFiles(); if (!files || !files.length) return;
        specs = []; const errs = [];
        for (const f of files) { try { const res = await IO.loadBuffer(f.name, await f.arrayBuffer()); if (Array.isArray(res)) specs.push(...res); } catch (e) { errs.push(`${f.name}: ${ST.errT(e.message)}`); } }
        if (errs.length) ST.toast(errs.join('\n'), 'err', 8000);
      } else specs = src === 'sel' ? ST.selected() : S.spectra.slice();
      if (!specs.length) return ST.toast(__('No spectra to process.'), 'err');
      await run(r, specs, src !== 'files', opt, dirH);
    });
  };

  async function pickFiles() {
    if (window.showDirectoryPicker) {
      try {
        const dir = await window.showDirectoryPicker(); const files = [];
        for await (const h of dir.values()) if (h.kind === 'file' && SPEC_RE.test(h.name)) files.push(await h.getFile());
        return files.sort((a, b) => a.name.localeCompare(b.name, 'cs', { numeric: true }));
      } catch (e) { if (e.name === 'AbortError') return null; }
    }
    return new Promise((res) => { const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true; inp.accept = IO.acceptList; inp.addEventListener('change', () => res(Array.from(inp.files))); inp.click(); });
  }

  /** Zpracování; inSet = spektra jsou v sadě (lze použít „apply“ s Zpět). */
  async function run(r, specs, inSet, opt, dirH) {
    const rows = []; const done = [];
    const out = $('bOut'); if (out) out.innerHTML = `<p class="hint">${__('Processing…')}</p>`;
    if (inSet && opt.apply) ST.pushUndo(__('Batch: ') + r.label);
    for (let i = 0; i < specs.length; i++) {
      const s0 = specs[i];
      const steps = stepsFor(r, s0);
      // práce na kopii, ať se spektrum v sadě nezmění, když se postup nemá použít
      const s = inSet && opt.apply ? s0 : Object.assign(Object.create(Object.getPrototypeOf(s0)), s0, { original: s0.original || { x: s0.x.slice(), y: s0.y.slice(), xUnit: s0.xUnit, yUnit: s0.yUnit } });
      ST.rebuild(s, steps);
      if (inSet && opt.apply) s.ready = !s.errors.length;
      rows.push({ name: s.name, n: steps.length, err: s.errors.slice() });
      done.push(s);
      if (dirH) {
        try {
          const ext = opt.fmt === 'jdx' ? '.jdx' : '.csv';
          const txt = opt.fmt === 'jdx' ? IO.exportJCAMP(s) : opt.fmt === 'csvcz' ? '﻿' + IO.exportCSV([s], { dec: ',' }) : IO.exportCSV([s]);
          const fh = await dirH.getFileHandle(safe(s.name) + '_upraveno' + ext, { create: true });
          const w = await fh.createWritable(); await w.write(txt); await w.close();
        } catch (e) { rows[rows.length - 1].err.push(__('save: ') + ST.errT(e.message)); }
      }
      if (i % 5 === 4) await new Promise((res) => setTimeout(res, 0));
    }
    if (opt.sum) {
      const txt = opt.fmt === 'csvcz' ? '﻿' + IO.exportCSV(done, { dec: ',' }) : IO.exportCSV(done);
      if (dirH) { try { const fh = await dirH.getFileHandle('souhrn_upraveno.csv', { create: true }); const w = await fh.createWritable(); await w.write(txt); await w.close(); } catch (e) { ST.toast(__('Cannot save summary: ') + ST.errT(e.message), 'err'); } }
      else ST.download(txt, 'souhrn_upraveno.csv', 'text/csv');
    }
    if (inSet && opt.apply) ST.emit('data');
    const bad = rows.filter((q) => q.err.length);
    const html = `<div class="sub" style="margin-top:10px">${__('Done:')} ${rows.length} ${ST.tn(rows.length, 'spectrum', 'spectra')}${bad.length ? `, <b style="color:var(--bad)">${bad.length} ${__('with problems')}</b>` : ' ' + __('without errors')}${dirH ? __(' · saved to folder') : ''}</div>
      <div style="max-height:30vh;overflow:auto"><table class="ftable"><tr><th>${__('Spectrum')}</th><th>${__('Steps')}</th><th>${__('Status')}</th></tr>${rows.map((q) => `<tr><td>${esc(q.name)}</td><td>${q.n}</td><td>${q.err.length ? `<span style="color:var(--bad)">${esc(q.err.join('; '))}</span>` : '✓'}</td></tr>`).join('')}</table></div>`;
    if ($('bOut')) $('bOut').innerHTML = html;
    ST.status(`${__('Batch:')} ${rows.length} ${__('processed')}${bad.length ? `, ${bad.length} ${__('with problems')}` : ''}.`);
    return rows;
  }
  ST.batchRun = run; ST.batchRecipes = recipes;
})();
