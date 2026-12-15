/* Spektra Studio – project tags and folder catalog.
   Tags live on spectra (s.tags) and, for files in an opened folder tree, in the catalog of the root folder:
   <root>/Spektra/katalog.json = { tags: { 'sub/dir/file.spa': ['Project A'] }, items: [...scan], scanned }.
   The catalog lists every spectrum file / NMR experiment / GC-MS .D folder in the whole tree, so files can be
   tagged, filtered and loaded across folders, or copied into a new folder per project. Originals are never moved. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio, S = ST.state, IO = SS.io;
  const $ = (id) => document.getElementById(id);
  const esc = ST.esc;
  const OUT = 'Spektra', FILE = 'katalog.json';
  const C = ST.cat = { root: null, tags: {}, items: [], scanned: null, loaded: false };

  // ---------- tags on spectra ----------
  ST.tagsOf = (s) => s.tags || [];
  ST.allTags = () => {
    const n = new Map();
    const add = (t) => n.set(t, (n.get(t) || 0) + 1);
    S.spectra.forEach((s) => ST.tagsOf(s).forEach(add));
    Object.values(C.tags).forEach((l) => l.forEach((t) => { if (!n.has(t)) n.set(t, 0); }));
    return [...n.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  };
  /** Stable colour of a tag. */
  ST.tagColor = (t) => { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 55% 42%)`; };
  ST.tagChips = (tags) => tags.map((t) => `<span class="tag" style="--tc:${ST.tagColor(t)}">${esc(t)}</span>`).join('');
  const clean = (t) => String(t || '').replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

  /** Change tags of spectra (undoable); mirrored into the catalog for files of the folder tree. */
  ST.changeTags = (specs, fn, label) => {
    if (!specs.length) return;
    ST.pushUndo(label || __('Tags'));
    for (const s of specs) {
      const t = fn(ST.tagsOf(s).slice()).map(clean).filter(Boolean);
      s.tags = [...new Set(t)];
      if (s.catPath && C.root) { if (s.tags.length) C.tags[s.catPath] = s.tags; else delete C.tags[s.catPath]; }
    }
    if (C.root) catSave();
    S.dirty = true; ST.emit('data');
  };
  ST.addTag = (specs, tag) => { tag = clean(tag); if (tag) ST.changeTags(specs, (l) => l.concat(tag), `${__('Tag')} ${tag}`); };
  ST.removeTag = (specs, tag) => ST.changeTags(specs, (l) => l.filter((x) => x !== tag), `${__('Remove tag')} ${tag}`);

  /** Tag menu for the selected spectra (left panel, palette). */
  ST.tagMenu = (anchor) => {
    const sel = ST.selected(); if (!sel.length) return ST.toast(__('Select a spectrum first.'));
    const all = ST.allTags().map(([t]) => t);
    const on = new Set(sel.flatMap(ST.tagsOf));
    ST.menu(anchor, [
      { label: __('New tag…'), run: () => ST.prompt(__('Tag selected spectra'), __('Project / tag'), '', (v) => ST.addTag(sel, v)) },
      ...all.filter((t) => !sel.every((s) => ST.tagsOf(s).includes(t))).map((t) => ({ label: `+ ${t}`, run: () => ST.addTag(sel, t) })),
      ...(on.size ? [{ sep: true }] : []),
      ...[...on].map((t) => ({ label: `− ${t}`, run: () => ST.removeTag(sel, t) })),
    ]);
  };

  // ---------- catalog file ----------
  /** Root of the opened folder tree and the path of the current folder inside it. */
  const wsRoot = () => { const W = ST.ws; return W && W.dir ? (W.stack[0] || W.dir) : null; };
  const wsRel = () => { const W = ST.ws; if (!W || !W.dir || !W.stack.length) return ''; return W.stack.slice(1).map((h) => h.name).concat(W.dir.name).join('/') + '/'; };
  async function catLoad(root) {
    if (C.root && root && C.root.isSameEntry && await C.root.isSameEntry(root) && C.loaded) return C;
    Object.assign(C, { root, tags: {}, items: [], scanned: null, loaded: true });
    try {
      const o = await root.getDirectoryHandle(OUT); const fh = await o.getFileHandle(FILE);
      const j = JSON.parse(await (await fh.getFile()).text());
      C.tags = j.tags || {}; C.items = j.items || []; C.scanned = j.scanned || null;
    } catch (e) { /* no catalog yet */ }
    return C;
  }
  let saveT = null;
  function catSave() {
    clearTimeout(saveT);
    saveT = setTimeout(async () => {
      if (!C.root) return;
      try {
        const o = await C.root.getDirectoryHandle(OUT, { create: true });
        const w = await (await o.getFileHandle(FILE, { create: true })).createWritable();
        await w.write(JSON.stringify({ format: 'spektra-catalog', version: 1, note: __('Project tags of the files in this folder tree (Spektra Studio). Files are not modified.'), scanned: C.scanned, tags: C.tags, items: C.items }, null, 1));
        await w.close();
      } catch (e) { ST.toast(__('Catalog not saved: ') + ST.errT(e.message), 'err'); }
    }, 600);
  }
  ST.catSaveNow = catSave;

  /** Called by the workspace after a folder is opened: give spectra their catalog path and tags. */
  ST.catAttach = async () => {
    const root = wsRoot(); if (!root) return;
    await catLoad(root);
    const rel = wsRel();
    for (const s of S.spectra) {
      if (!s.srcFile) continue;
      s.catPath = rel + s.srcFile.name;
      const t = C.tags[s.catPath];
      if (t && t.length) s.tags = t.slice();
      else if (s.tags && s.tags.length) C.tags[s.catPath] = s.tags.slice(); // tags from the folder project → catalog
    }
  };

  // ---------- scan ----------
  const KIND = (name) => (/\.(spa|spg)$/i.test(name) ? 'IR/Raman (Thermo)' : /\.(jdx|dx|jcamp)$/i.test(name) ? 'JCAMP' : /\.(spc)$/i.test(name) ? 'SPC' : /\.\d$/.test(name) ? 'OPUS' : 'text');
  async function scan(root, progress) {
    const items = []; let dirs = 0;
    async function walk(dh, rel, depth) {
      dirs++; if (progress && dirs % 20 === 0) progress(items.length, dirs);
      const entries = []; for await (const h of dh.values()) entries.push(h);
      for (const h of entries) {
        if (h.kind === 'directory') {
          if (h.name === OUT || h.name.startsWith('.')) continue;
          const fd = SS.bruker.fromHandle(h);
          if (await SS.bruker.isExperiment(fd)) { items.push({ path: rel + h.name + '/', kind: 'NMR', dir: true }); continue; }
          if (SS.agilent && await SS.agilent.isDataFolder(fd)) { items.push({ path: rel + h.name + '/', kind: 'GC-MS', dir: true }); continue; }
          if (depth < 14) await walk(h, rel + h.name + '/', depth + 1);
        } else if (ST.SPEC_RE.test(h.name) && !/\.spektra\.json$/i.test(h.name)) {
          let f = null; try { f = await h.getFile(); } catch (e) { /* offline file */ }
          items.push({ path: rel + h.name, kind: KIND(h.name), size: f ? f.size : 0, mod: f ? f.lastModified : 0 });
        }
      }
    }
    await walk(root, '', 0);
    return items;
  }
  ST.catScan = async () => {
    const root = wsRoot(); if (!root) return ST.toast(__('Open a folder first – the catalog covers that folder and all its subfolders.'), 'err', 6000);
    await catLoad(root);
    ST.status(`${__('Scanning')} ${root.name}…`);
    try {
      C.items = await scan(root, (n, d) => ST.status(`${__('Scanning')} ${root.name}… ${n} ${__('files')} / ${d} ${__('folders')}`));
    } catch (e) { return ST.toast(__('Scan failed: ') + ST.errT(e.message), 'err'); }
    C.scanned = new Date().toISOString(); catSave();
    ST.status(`${__('Catalog')}: ${C.items.length} ${__('files')}.`);
  };

  // ---------- resolve, load, copy ----------
  async function resolve(path) {
    const parts = path.replace(/\/$/, '').split('/'); const last = parts.pop();
    let d = C.root; for (const p of parts) d = await d.getDirectoryHandle(p);
    return { parent: d, parentName: parts.length ? parts[parts.length - 1] : C.root.name, name: last, dir: /\/$/.test(path) };
  }
  async function loadItem(it) {
    const r = await resolve(it.path);
    let list;
    if (it.kind === 'NMR') list = await SS.bruker.readExperiment(SS.bruker.fromHandle(await r.parent.getDirectoryHandle(r.name)), { dataset: r.parentName });
    else if (it.kind === 'GC-MS') { const g = await SS.agilent.readFolderAll(SS.bruker.fromHandle(await r.parent.getDirectoryHandle(r.name))); g.ms.forEach((v, k) => ST.msData.set(k, v)); list = g.spectra; } else {
      const f = await (await r.parent.getFileHandle(r.name)).getFile();
      list = await IO.loadBuffer(f.name, await f.arrayBuffer()); if (!Array.isArray(list)) list = [];
    }
    list.forEach((s) => { delete s.srcFile; s.catPath = it.path; s.meta = Object.assign({}, s.meta, { Path: it.path }); if (C.tags[it.path]) s.tags = C.tags[it.path].slice(); });
    return list;
  }
  async function copyItem(it, target) {
    const r = await resolve(it.path);
    const parts = it.path.replace(/\/$/, '').split('/'); parts.pop();
    let d = target; for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
    const copyFile = async (fh, into) => { const f = await fh.getFile(); const w = await (await into.getFileHandle(f.name, { create: true })).createWritable(); await w.write(await f.arrayBuffer()); await w.close(); };
    const copyDir = async (src, into) => { const nd = await into.getDirectoryHandle(src.name, { create: true }); for await (const h of src.values()) { if (h.kind === 'directory') await copyDir(h, nd); else await copyFile(h, nd); } };
    if (r.dir) await copyDir(await r.parent.getDirectoryHandle(r.name), d); else await copyFile(await r.parent.getFileHandle(r.name), d);
  }

  // ---------- dialog ----------
  const F = { tag: '', kind: '', q: '', sel: new Set() };
  const tagsAt = (p) => C.tags[p] || [];
  function filtered() {
    const q = F.q.toLowerCase();
    return C.items.filter((it) => (!F.kind || it.kind === F.kind)
      && (!F.tag || (F.tag === '\u0000' ? !tagsAt(it.path).length : tagsAt(it.path).includes(F.tag)))
      && (!q || it.path.toLowerCase().includes(q)));
  }
  function catTagCounts() { const m = new Map(); Object.values(C.tags).forEach((l) => l.forEach((t) => m.set(t, (m.get(t) || 0) + 1))); return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })); }

  ST.catDialog = async () => {
    const root = wsRoot(); if (!root) return ST.toast(__('Open a folder first – the catalog covers that folder and all its subfolders.'), 'err', 6000);
    await catLoad(root);
    if (!C.items.length) await ST.catScan();
    document.querySelector('#dialog .dialog-card').classList.add('wide');
    $('dialog').hidden = false;
    render();
  };
  function render() {
    const list = filtered(); const MAX = 600;
    const kinds = [...new Set(C.items.map((i) => i.kind))].sort();
    const tc = catTagCounts(); const untagged = C.items.filter((i) => !tagsAt(i.path).length).length;
    const nSel = list.filter((i) => F.sel.has(i.path)).length; // actions apply to selected rows that are shown
    $('dialogBody').innerHTML = `<h2>${__('Project catalog')} – ${esc(C.root.name)}</h2>
      <p class="muted">${C.items.length} ${__('files')} · ${__('scanned')} ${C.scanned ? new Date(C.scanned).toLocaleString() : '–'} <button class="ghost sm" id="ctRescan">${__('Rescan')}</button></p>
      <div class="row" style="flex-wrap:wrap;gap:6px">
        <select id="ctTag"><option value="">${__('all tags')}</option><option value="\u0000" ${F.tag === '\u0000' ? 'selected' : ''}>${__('untagged')} (${untagged})</option>${tc.map(([t, n]) => `<option value="${esc(t)}" ${F.tag === t ? 'selected' : ''}>${esc(t)} (${n})</option>`).join('')}</select>
        <select id="ctKind"><option value="">${__('all types')}</option>${kinds.map((k) => `<option ${F.kind === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
        <input type="search" id="ctQ" placeholder="${__('search in path…')}" value="${esc(F.q)}" style="flex:1;min-width:160px">
      </div>
      <div class="row" style="margin-top:6px;gap:6px;flex-wrap:wrap"><span class="hint">${__('Selected')}: <b>${nSel}</b></span>
        <button id="ctTagAdd" ${nSel ? '' : 'disabled'}>🏷 ${__('Tag…')}</button><button id="ctTagRm" ${nSel ? '' : 'disabled'}>${__('Remove tag…')}</button>
        <button id="ctLoad" class="primary" ${nSel ? '' : 'disabled'}>${__('Load into set')}</button><button id="ctCopy" ${nSel ? '' : 'disabled'} title="${__('Copies the selected files (with their subfolders) into a folder you choose – e.g. one folder per project. Originals stay where they are.')}">${__('Copy to folder…')}</button></div>
      <div style="max-height:52vh;overflow:auto;margin-top:6px"><table class="ftable cat"><thead><tr><th><input type="checkbox" id="ctAll" title="${__('select all shown')}"></th><th class="l">${__('File')}</th><th class="l">${__('Type')}</th><th>${__('Date')}</th><th class="l">${__('Tags')}</th></tr></thead><tbody>
      ${list.slice(0, MAX).map((it) => { const i = it.path.replace(/\/$/, '').lastIndexOf('/'); return `<tr data-p="${esc(it.path)}"><td><input type="checkbox" ${F.sel.has(it.path) ? 'checked' : ''}></td><td class="l"><span class="hint">${esc(it.path.slice(0, i + 1))}</span>${esc(it.path.slice(i + 1))}</td><td class="l">${esc(it.kind)}</td><td>${it.mod ? new Date(it.mod).toLocaleDateString() : ''}</td><td class="l">${ST.tagChips(tagsAt(it.path))}</td></tr>`; }).join('')}
      </tbody></table>${list.length > MAX ? `<p class="hint">${__('Showing the first')} ${MAX} ${__('of')} ${list.length} – ${__('narrow the filter.')}</p>` : ''}${!list.length ? `<p class="hint">${__('Nothing found.')}</p>` : ''}</div>
      <p class="hint">${__('The catalog is saved in Spektra/katalog.json of this folder, so the tags are shared by all its subfolders. Spectrum files are never moved or changed.')}</p>
      <div class="btns"><button class="primary" data-close>${__('Close')}</button></div>`;
    $('ctTag').onchange = (e) => { F.tag = e.target.value; render(); };
    $('ctKind').onchange = (e) => { F.kind = e.target.value; render(); };
    $('ctQ').oninput = (e) => { F.q = e.target.value; clearTimeout(render.t); render.t = setTimeout(() => { render(); const q = $('ctQ'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250); };
    $('ctRescan').onclick = async () => { await ST.catScan(); render(); };
    $('ctAll').onchange = (e) => { list.forEach((it) => (e.target.checked ? F.sel.add(it.path) : F.sel.delete(it.path))); render(); };
    document.querySelectorAll('.cat tbody tr').forEach((tr) => tr.addEventListener('click', (e) => {
      const p = tr.dataset.p; const cb = tr.querySelector('input');
      if (e.target !== cb) cb.checked = !cb.checked;
      if (cb.checked) F.sel.add(p); else F.sel.delete(p);
      render();
    }));
    const sel = () => filtered().filter((i) => F.sel.has(i.path));
    const retag = (fn) => { sel().forEach((it) => { const t = [...new Set(fn(tagsAt(it.path).slice()).map(clean).filter(Boolean))]; if (t.length) C.tags[it.path] = t; else delete C.tags[it.path]; S.spectra.filter((s) => s.catPath === it.path).forEach((s) => { s.tags = t.slice(); }); }); catSave(); ST.emit('data'); render(); };
    $('ctTagAdd').onclick = (e) => ST.menu(e.currentTarget, [
      { label: __('New tag…'), run: () => ST.prompt(__('Tag selected files'), __('Project / tag'), F.tag && F.tag !== '\u0000' ? F.tag : '', (v) => { ST.catDialog(); retag((l) => l.concat(v)); }) },
      ...tc.map(([t]) => ({ label: `+ ${t}`, run: () => retag((l) => l.concat(t)) })),
    ]);
    $('ctTagRm').onclick = (e) => { const on = [...new Set(sel().flatMap((i) => tagsAt(i.path)))]; if (!on.length) return; ST.menu(e.currentTarget, on.map((t) => ({ label: `− ${t}`, run: () => retag((l) => l.filter((x) => x !== t)) }))); };
    $('ctLoad').onclick = async () => {
      const its = sel(); const added = [], errs = [];
      ST.status(`${__('Loading')} ${its.length}…`);
      for (const it of its) { try { added.push(...await loadItem(it)); } catch (e) { errs.push(`${it.path}: ${ST.errT(e.message)}`); } }
      ST.closeDialog();
      if (added.length) { ST.addSpectra(added, __('Loading from catalog')); ST.status(`${__('Loaded')} ${added.length} ${ST.tn(added.length, 'spectrum', 'spectra')}.`); }
      if (errs.length) ST.toast(errs.join('\n'), 'err', 9000);
    };
    $('ctCopy').onclick = async () => {
      if (!window.showDirectoryPicker) return ST.toast(__('Working with folders requires Chrome or Edge. In other browsers use “Open”.'), 'err');
      let target; try { target = await window.showDirectoryPicker({ mode: 'readwrite', id: 'spektra-copy' }); } catch (e) { return; }
      const its = sel(); let ok = 0; const errs = [];
      for (const it of its) { try { await copyItem(it, target); ok++; ST.status(`${__('Copying')} ${ok}/${its.length}…`); } catch (e) { errs.push(`${it.path}: ${ST.errT(e.message)}`); } }
      ST.status(`${__('Copied')} ${ok} ${__('of')} ${its.length} ${__('to')} ${target.name}.`);
      if (errs.length) ST.toast(errs.join('\n'), 'err', 9000); else ST.toast(`${__('Copied')} ${ok} → ${target.name}`, 'ok');
    };
  }
})();
