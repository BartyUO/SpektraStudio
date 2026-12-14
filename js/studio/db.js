/* Spektra Studio – spectral database: an archive of processed spectra in a folder the user picks (e.g. on OneDrive).
   Layout:  <folder>/spektra-databaze.json        index (one small record per spectrum: name, sample, technique, tags,
                                                  structure, peaks, thumbnail) – searched without opening the data
            <folder>/spektra-data/<id>.json       the spectrum: original data (base64 float64) + processing steps,
                                                  sample, structure, tags, notes, NMR signals → reopens fully editable
   The same spectrum saved again (same database id, or the same original data) updates its record. No server needed;
   the index is re-read before every write, so two people adding to a shared folder do not overwrite each other. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio, S = ST.state;
  const $ = (id) => document.getElementById(id);
  const esc = ST.esc;
  const INDEX = 'spektra-databaze.json', DATA = 'spektra-data';
  const D = ST.db = { dir: null, name: '', entries: [], loaded: false };

  // ---------- remembered folder (IndexedDB keeps folder handles) ----------
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('spektraStudioDb', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const kvPut = (k, v) => idb().then((db) => new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; })).catch(() => {});
  const kvGet = (k) => idb().then((db) => new Promise((res) => { const t = db.transaction('kv').objectStore('kv').get(k); t.onsuccess = () => res(t.result); t.onerror = () => res(null); })).catch(() => null);

  // ---------- encoding ----------
  /** Float64 array ↔ base64 (8 bytes per value, ~3× smaller than JSON numbers); an evenly spaced axis is kept
      as start + step only (NMR: halves the file). */
  function b64(a) {
    const n = a.length;
    if (n > 2) {
      const a0 = a[0], d = (a[n - 1] - a0) / (n - 1), tol = 1e-9 * Math.abs(d);
      let lin = d !== 0;
      for (let i = 1; lin && i < n; i++) if (Math.abs(a[i] - (a0 + i * d)) > tol) lin = false;
      if (lin) return { lin: [a0, d, n] };
    }
    const u = new Uint8Array(Float64Array.from(a).buffer); let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return { b64: btoa(s) };
  }
  function unb64(o) {
    if (o && Array.isArray(o.lin)) { const [a0, d, n] = o.lin, a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = a0 + i * d; return a; }
    if (!o || typeof o.b64 !== 'string') return o;
    const s = atob(o.b64), u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return new Float64Array(u.buffer);
  }
  /** Fingerprint of the original data: finds the same measurement saved before. */
  function fingerprint(s) {
    const o = s.original || s; let a = 0, b = 0;
    for (let i = 0; i < o.y.length; i += Math.max(1, o.y.length >> 9)) { a += o.y[i] * (i % 7 + 1); b += o.x[i]; }
    return `${o.x.length}|${o.x[0]}|${o.x[o.x.length - 1]}|${a.toPrecision(10)}|${b.toPrecision(10)}`;
  }
  /** 80-point thumbnail of the processed curve in display order (IR, NMR: high values on the left), scaled 0–1. */
  function thumb(s) {
    const n = 80, out = []; const x = s.x, y = s.y, L = x.length;
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < L; i++) { if (y[i] < lo) lo = y[i]; if (y[i] > hi) hi = y[i]; }
    for (let k = 0; k < n; k++) {
      const a = Math.floor(k * L / n), b = Math.max(a + 1, Math.floor((k + 1) * L / n));
      let m = y[a], mx = y[a]; for (let i = a; i < b; i++) { if (y[i] > mx) mx = y[i]; if (y[i] < m) m = y[i]; }
      const v = Math.abs(mx - (lo + hi) / 2) >= Math.abs(m - (lo + hi) / 2) ? mx : m;
      out.push(hi > lo ? Math.round((v - lo) / (hi - lo) * 1000) / 1000 : 0);
    }
    return ST.unitX(s).reverse ? out.reverse() : out;
  }
  /** Strongest peak positions for searching by band / shift. */
  function peakList(s) {
    if (ST.isNMR(s) && s.nmr && s.nmr.signals && s.nmr.signals.length) return s.nmr.signals.map((g) => Math.round((g.a + g.b) / 2 * 1000) / 1000);
    try {
      const pk = SS.bands.peaks(s.x, s.y, { xUnit: s.xUnit });
      const dec = ST.xDec(s.xUnit);
      return pk.filter((p) => p.rel >= 0.05).sort((p, q) => q.rel - p.rel).slice(0, 25).map((p) => +p.x.toFixed(dec)).sort((p, q) => q - p);
    } catch (e) { return []; }
  }
  function indexRecord(s, id, old) {
    const smp = s.sample || {};
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < s.x.length; i++) { if (s.x[i] < lo) lo = s.x[i]; if (s.x[i] > hi) hi = s.x[i]; }
    const now = new Date().toISOString();
    return {
      id, name: s.name, sample: smp.name || s.name, smiles: smp.smiles || undefined, hasMol: !!(smp.smiles || smp.molfile) || undefined,
      tech: ST.techLabel(s), nucleus: s.meta && s.meta.Nucleus || undefined, xUnit: s.xUnit, yUnit: s.yUnit,
      range: [+lo.toPrecision(6), +hi.toPrecision(6)], rev: ST.unitX(s).reverse ? true : undefined, n: s.x.length, steps: (s.steps || []).filter((q) => !q.off).length,
      tags: s.tags && s.tags.length ? s.tags.slice() : undefined, note: smp.note || undefined, source: s.source || undefined,
      project: ST.ws && ST.ws.name ? ST.ws.name : undefined, acqTime: s.acqTime || undefined,
      added: old ? old.added : now, updated: now, fp: fingerprint(s), peaks: peakList(s), thumb: thumb(s),
    };
  }

  // ---------- folder access ----------
  async function canWrite(dir, ask) {
    if (!dir.queryPermission) return true;
    const o = { mode: 'readwrite' };
    if ((await dir.queryPermission(o)) === 'granted') return true;
    return ask ? (await dir.requestPermission(o)) === 'granted' : false;
  }
  async function readIndex() {
    try { const f = await (await D.dir.getFileHandle(INDEX)).getFile(); const j = JSON.parse(await f.text()); return Array.isArray(j.entries) ? j.entries : []; } catch (e) { return []; }
  }
  async function writeFile(dir, name, text) { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close(); }
  async function writeIndex(entries) {
    await writeFile(D.dir, INDEX, JSON.stringify({ format: 'spektra-db', version: 1, updated: new Date().toISOString(), entries }));
  }
  /** Connect a database folder (handle) – asks for permission when called from a click. */
  async function connect(dir, ask) {
    if (!(await canWrite(dir, ask))) return false;
    D.dir = dir; D.name = dir.name; D.entries = await readIndex(); D.loaded = true;
    kvPut('dbDir', dir);
    return true;
  }
  ST.dbConnect = (dir) => connect(dir, false); // an already permitted folder handle (also used by tests)
  ST.dbPick = async () => {
    if (!window.showDirectoryPicker) { ST.toast(__('This browser cannot write to folders – use Chrome or Edge.'), 'err', 7000); return false; }
    let dir; try { dir = await window.showDirectoryPicker({ id: 'spektraDb', mode: 'readwrite' }); } catch (e) { return false; }
    const ok = await connect(dir, true);
    if (ok) ST.status(`${__('Spectral database')}: ${dir.name} (${D.entries.length})`);
    return ok;
  };
  /** Make sure a database is connected (remembered folder or a new pick). */
  async function ensure() {
    if (D.dir && await canWrite(D.dir, true)) return true;
    const last = await kvGet('dbDir');
    if (last) { try { if (await connect(last, true)) return true; } catch (e) { /* folder gone */ } }
    return false;
  }

  // ---------- add / load / remove ----------
  /** Save spectra to the database (new record, or update of the same spectrum). */
  ST.dbAdd = async (specs) => {
    specs = (specs || []).filter((s) => s && (s.original || s.x));
    if (!specs.length) return ST.toast(__('Select spectra to save first.'), 'err');
    if (!(await ensure())) { ST.dbDialog(); return; }
    let data; try { data = await D.dir.getDirectoryHandle(DATA, { create: true }); } catch (e) { return ST.toast(__('Cannot write to the database folder: ') + e.message, 'err'); }
    ST.status(__('Saving to the database…'));
    const entries = await readIndex(); // fresh: someone else may have added meanwhile
    let added = 0, updated = 0;
    for (const s of specs) {
      const fp = fingerprint(s);
      const old = (s.dbId && entries.find((e) => e.id === s.dbId)) || entries.find((e) => e.fp === fp);
      const id = old ? old.id : 'db' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const body = ST.specData(s, { arr: b64 }); body.dbId = id;
      try { await writeFile(data, id + '.json', JSON.stringify({ format: 'spektra-db-entry', version: 1, spectrum: body })); } catch (e) { ST.toast(`${esc(s.name)}: ${e.message}`, 'err'); continue; }
      const rec = indexRecord(s, id, old);
      if (old) { entries[entries.indexOf(old)] = rec; updated++; } else { entries.push(rec); added++; }
      s.dbId = id;
    }
    try { await writeIndex(entries); } catch (e) { return ST.toast(__('Cannot write to the database folder: ') + e.message, 'err'); }
    D.entries = entries;
    const msg = [`${__('Database')} ${D.name}:`];
    if (added) msg.push(`${added} ${ST.tn(added, 'new spectrum', 'new spectra')}`);
    if (updated) msg.push(`${updated} ${__('updated')}`);
    ST.toast(msg.join(' '), 'ok'); ST.status(msg.join(' '));
    ST.autosave();
    if (!$('dialog').hidden && $('dbTable')) render();
  };
  async function loadEntries(ids) {
    const data = await D.dir.getDirectoryHandle(DATA);
    const out = [];
    for (const id of ids) {
      try {
        const j = JSON.parse(await (await (await data.getFileHandle(id + '.json')).getFile()).text());
        const o = j.spectrum;
        if (o.original) { o.original.x = unb64(o.original.x); o.original.y = unb64(o.original.y); }
        if (o.x) { o.x = unb64(o.x); o.y = unb64(o.y); }
        if (ST.get(o.id)) o.id = SS.uid();
        const s = ST.specFromData(o); s.dbId = id; delete s.srcFile; // data now come from the database, not a folder file
        out.push(s);
      } catch (e) { ST.toast(`${id}: ${__('record cannot be read')} (${e.message})`, 'err'); }
    }
    return out;
  }

  // ---------- search ----------
  const F = { q: '', tech: '', tag: '', peak: '', tol: '', sub: '', sort: 'updated' };
  let sel = new Set(), cur = null, subQ = null;
  function substructure(q) {
    // OpenChemLib substructure search: query compiled once, each record's SMILES tested
    if (!q || !window.OCL) return null;
    try { const frag = ST.molFromSmiles(q); frag.setFragment(true); const ss = new window.OCL.SSSearcher(); ss.setFragment(frag); return ss; } catch (e) { return 'bad'; }
  }
  function filtered() {
    const words = F.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const pk = parseFloat(String(F.peak).replace(',', '.'));
    if (F.sub ? !subQ || subQ.q !== F.sub : subQ) subQ = F.sub ? { q: F.sub, ss: substructure(F.sub), cache: new Map() } : null;
    const list = D.entries.filter((e) => {
      if (F.tech && e.tech !== F.tech) return false;
      if (F.tag && !(e.tags || []).includes(F.tag)) return false;
      if (words.length) { const t = [e.name, e.sample, e.tech, (e.tags || []).join(' '), e.note, e.source, e.project, e.smiles].join(' ').toLowerCase(); if (!words.every((w) => t.includes(w))) return false; }
      if (Number.isFinite(pk)) {
        const tol = parseFloat(String(F.tol).replace(',', '.')) || (e.xUnit === 'ppm' ? 0.05 : e.xUnit === 'nm' ? 3 : e.xUnit === 'min' ? 0.05 : 8);
        if (!(e.peaks || []).some((p) => Math.abs(p - pk) <= tol)) return false;
      }
      if (subQ && subQ.ss) {
        if (subQ.ss === 'bad' || !e.smiles) return false;
        if (!subQ.cache.has(e.id)) { let hit = false; try { const m = ST.molFromSmiles(e.smiles); subQ.ss.setMolecule(m); hit = subQ.ss.isFragmentInMolecule(); } catch (x) { hit = false; } subQ.cache.set(e.id, hit); }
        if (!subQ.cache.get(e.id)) return false;
      }
      return true;
    });
    const by = { updated: (a, b) => String(b.updated).localeCompare(String(a.updated)), name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }), sample: (a, b) => String(a.sample).localeCompare(String(b.sample), undefined, { numeric: true }) || a.name.localeCompare(b.name) };
    return list.sort(by[F.sort] || by.updated);
  }
  const spark = (t, w, h, color) => (t && t.length ? `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="${color || '#2f6fde'}" stroke-width="1" points="${t.map((v, i) => `${(i / (t.length - 1) * w).toFixed(1)},${(h - 1 - v * (h - 2)).toFixed(1)}`).join(' ')}"/></svg>` : '');
  const day = (d) => (d ? new Date(d).toLocaleDateString() : '');

  function render() {
    const list = filtered();
    sel = new Set([...sel].filter((id) => D.entries.some((e) => e.id === id)));
    const techs = [...new Set(D.entries.map((e) => e.tech))].sort();
    const tags = [...new Set(D.entries.flatMap((e) => e.tags || []))].sort();
    $('dbFilters').innerHTML = `<input type="search" id="dbQ" placeholder="${__('Search: name, sample, tag, note…')}" value="${esc(F.q)}" style="flex:2;min-width:180px">
      <select id="dbTech"><option value="">${__('all techniques')}</option>${techs.map((t) => `<option ${F.tech === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <select id="dbTag"><option value="">${__('all tags')}</option>${tags.map((t) => `<option ${F.tag === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <input type="text" id="dbPeak" placeholder="${__('band / shift')}" value="${esc(F.peak)}" title="${__('Spectra with a peak at this position (cm⁻¹, ppm, nm…); ± tolerance next to it')}" style="width:90px">
      <input type="text" id="dbTol" placeholder="±" value="${esc(F.tol)}" style="width:44px">
      <input type="text" id="dbSub" placeholder="${__('substructure SMILES')}" value="${esc(F.sub)}" title="${__('Spectra of samples whose structure contains this fragment, e.g. C(=O)O or c1ccccc1')}" style="width:150px">
      <select id="dbSort"><option value="updated" ${F.sort === 'updated' ? 'selected' : ''}>${__('newest first')}</option><option value="name" ${F.sort === 'name' ? 'selected' : ''}>${__('by name')}</option><option value="sample" ${F.sort === 'sample' ? 'selected' : ''}>${__('by sample')}</option></select>`;
    const badSub = subQ && subQ.ss === 'bad';
    $('dbTable').innerHTML = !D.entries.length ? `<div class="placeholder" style="padding:24px"><span class="hint">${__('The database is empty. Select spectra in the list and click “Save selected to database”.')}</span></div>`
      : `<table class="cat db"><thead><tr><th><input type="checkbox" id="dbAll" ${list.length && list.every((e) => sel.has(e.id)) ? 'checked' : ''}></th><th></th><th>${__('Name')}</th><th>${__('Sample')}</th><th>${__('Technique')}</th><th>${__('Tags')}</th><th>${__('Saved')}</th></tr></thead><tbody>${list.map((e) => `<tr data-id="${e.id}" class="${cur === e.id ? 'cur' : ''}"><td><input type="checkbox" data-sel="${e.id}" ${sel.has(e.id) ? 'checked' : ''}></td><td>${spark(e.thumb, 90, 26)}</td><td><b>${esc(e.name)}</b>${e.steps ? ` <span class="hint">· ${e.steps} ${ST.tn(e.steps, 'step', 'steps')}</span>` : ''}</td><td>${esc(e.sample || '')}${e.hasMol ? ' ⌬' : ''}</td><td>${esc(e.tech)}</td><td>${e.tags ? ST.tagChips(e.tags) : ''}</td><td class="hint">${day(e.updated)}</td></tr>`).join('')}</tbody></table>`
        + (list.length ? '' : `<div class="placeholder" style="padding:16px"><span class="hint">${badSub ? __('Cannot read the substructure SMILES.') : __('Nothing matches the search.')}</span></div>`);
    $('dbCount').textContent = `${list.length} / ${D.entries.length}${sel.size ? ` · ${__('selected')} ${sel.size}` : ''}`;
    $('dbLoad').disabled = !sel.size; $('dbDel').disabled = !sel.size;
    preview();
    // events
    const set = (id, k, ev) => { const el = $(id); el.addEventListener(ev || 'change', () => { F[k] = el.value; render(); if (ev === 'input') { const q = $(id); q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }); };
    set('dbQ', 'q', 'input'); set('dbTech', 'tech'); set('dbTag', 'tag'); set('dbPeak', 'peak'); set('dbTol', 'tol'); set('dbSub', 'sub'); set('dbSort', 'sort');
    if ($('dbAll')) $('dbAll').addEventListener('change', (ev) => { list.forEach((e) => (ev.target.checked ? sel.add(e.id) : sel.delete(e.id))); render(); });
    $('dbTable').querySelectorAll('[data-sel]').forEach((c) => c.addEventListener('change', () => { if (c.checked) sel.add(c.dataset.sel); else sel.delete(c.dataset.sel); render(); }));
    $('dbTable').querySelectorAll('tr[data-id]').forEach((tr) => {
      tr.addEventListener('click', (ev) => { if (ev.target.closest('input')) return; cur = tr.dataset.id; $('dbTable').querySelectorAll('tr.cur').forEach((r) => r.classList.remove('cur')); tr.classList.add('cur'); preview(); });
      tr.addEventListener('dblclick', () => load([tr.dataset.id]));
    });
  }
  function preview() {
    const e = D.entries.find((q) => q.id === cur); const el = $('dbPrev'); if (!el) return;
    if (!e) { el.innerHTML = `<p class="hint">${__('Click a row to see the record; double-click loads it into the set.')}</p>`; return; }
    const mol = e.smiles && ST.molDepict ? ST.molDepict({ smiles: e.smiles }, 240, 140, { avbl: 24 }) : null;
    const dec = ST.xDec(e.xUnit);
    el.innerHTML = `<h3>${esc(e.name)}</h3>${spark(e.thumb, 260, 90)}
      <div class="hint" style="display:flex;justify-content:space-between"><span>${ST.fmt(e.range[e.rev ? 1 : 0], dec)}</span><span>${esc((SS.units.x[e.xUnit] || {}).short || e.xUnit)}</span><span>${ST.fmt(e.range[e.rev ? 0 : 1], dec)}</span></div>
      ${mol ? `<div class="mol-box">${mol.svg}</div>` : ''}
      <div class="kv" style="margin-top:6px"><span>${__('Sample')}</span><span>${esc(e.sample || '')}</span><span>${__('Technique')}</span><span>${esc(e.tech)}</span>${e.project ? `<span>${__('Project')}</span><span>${esc(e.project)}</span>` : ''}<span>${__('Points')}</span><span>${e.n}</span><span>${__('Saved')}</span><span>${new Date(e.updated).toLocaleString()}</span>${e.source ? `<span>${__('File')}</span><span>${esc(e.source)}</span>` : ''}</div>
      ${e.tags ? `<div style="margin-top:6px">${ST.tagChips(e.tags)}</div>` : ''}
      ${e.note ? `<p style="margin-top:6px;white-space:pre-wrap">${esc(e.note)}</p>` : ''}
      ${e.peaks && e.peaks.length ? `<p class="hint" style="margin-top:6px">${__('Peaks')}: ${e.peaks.slice(0, 20).map((p) => ST.fmt(p, dec)).join(', ')}</p>` : ''}`;
  }
  async function load(ids) {
    const specs = await loadEntries(ids);
    if (!specs.length) return;
    ST.addSpectra(specs, __('Load from database'));
    ST.closeDialog();
    ST.status(`${specs.length} ${ST.tn(specs.length, 'spectrum', 'spectra')} ${__('loaded from the database')} ${D.name}.`);
  }
  async function remove(ids) {
    ST.confirm(__('Remove from database'), `${__('Records to remove from the database:')} ${ids.length}. ${__('The spectra in your set and the original files are not touched.')}`, async () => {
      const entries = await readIndex();
      const keep = entries.filter((e) => !ids.includes(e.id));
      try {
        await writeIndex(keep);
        const data = await D.dir.getDirectoryHandle(DATA);
        for (const id of ids) { try { await data.removeEntry(id + '.json'); } catch (e) { /* already gone */ } }
      } catch (e) { return ST.toast(__('Cannot write to the database folder: ') + e.message, 'err'); }
      D.entries = keep; sel = new Set(); cur = null;
      S.spectra.forEach((s) => { if (ids.includes(s.dbId)) delete s.dbId; });
      ST.dbDialog();
    });
  }

  // ---------- window ----------
  ST.dbDialog = async () => {
    const card = document.querySelector('#dialog .dialog-card'); card.classList.add('wide');
    if (!D.dir) { const last = await kvGet('dbDir'); if (last) { try { if (await canWrite(last, false)) await connect(last, false); else D.pending = last; } catch (e) { /* gone */ } } }
    if (!D.dir) {
      $('dialogBody').innerHTML = `<h2>${__('Spectral database')}</h2>
        <p>${__('An archive of your processed spectra: original data, processing steps, sample, structure, tags and notes. Search across all projects by name, technique, tag, band position or substructure, and load spectra back – still editable.')}</p>
        <p class="hint">${__('The database is a folder you choose – e.g. on OneDrive or a shared drive, so it is backed up and the group can use it. Inside: spektra-databaze.json (index) and spektra-data/ (one file per spectrum).')}</p>
        <div class="btns">${D.pending ? `<button class="primary" id="dbReconnect">📚 ${__('Connect')} ${esc(D.pending.name)}</button>` : ''}<button ${D.pending ? '' : 'class="primary"'} id="dbChoose">${__('Choose or create database folder…')}</button><button data-close>${__('Close')}</button></div>`;
      $('dialog').hidden = false;
      $('dbChoose').addEventListener('click', async () => { if (await ST.dbPick()) ST.dbDialog(); });
      if ($('dbReconnect')) $('dbReconnect').addEventListener('click', async () => { try { if (await connect(D.pending, true)) { D.pending = null; ST.dbDialog(); } } catch (e) { ST.toast(__('The folder is no longer available.'), 'err'); } });
      return;
    }
    D.entries = await readIndex();
    const nSel = ST.selected().length;
    $('dialogBody').innerHTML = `<div class="row" style="align-items:baseline;gap:10px"><h2 style="margin:0">📚 ${__('Spectral database')}</h2><span class="hint">${esc(D.name)} · <span id="dbCount"></span></span><span class="sp"></span>
        <button class="primary" id="dbAddSel" ${nSel ? '' : 'disabled'}>${__('Save selected to database')} (${nSel})</button><button class="ghost sm" id="dbOther">${__('Other database…')}</button></div>
      <div class="row db-filters" id="dbFilters"></div>
      <div class="db-wrap"><div class="db-list" id="dbTable"></div><div class="db-prev" id="dbPrev"></div></div>
      <div class="btns"><button id="dbDel" disabled>${__('Remove from database')}</button><span class="sp"></span><button data-close>${__('Close')}</button><button class="primary" id="dbLoad" disabled>${__('Load into set')}</button></div>`;
    $('dialog').hidden = false;
    $('dbAddSel').addEventListener('click', () => ST.dbAdd(ST.selected()));
    $('dbOther').addEventListener('click', async () => { if (await ST.dbPick()) { sel = new Set(); cur = null; ST.dbDialog(); } });
    $('dbLoad').addEventListener('click', () => load([...sel]));
    $('dbDel').addEventListener('click', () => remove([...sel]));
    render();
  };
})();
