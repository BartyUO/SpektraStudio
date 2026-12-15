/* Spektra Studio – pracovní složka.
   Otevřená složka = pracovní prostor. Soubory z přístroje se NIKDY nepřepisují: úpravy, obrázky a diskuse
   se ukládají vedle do podsložky „Spektra“:
     Spektra/projekt.spektra.json   – celý stav (postupy, vzorky, obrázky, pásy k diskusi)
     Spektra/upravena/<název>.csv   – upravená spektra (CSV s hlavičkou: zdroj, postup) pro jiné programy
   Při dalším otevření se stav obnoví, nové soubory ve složce se přidají a změněné/chybějící označí. */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio, IO = SS.io;
  const S = ST.state, esc = ST.esc;
  const $ = (id) => document.getElementById(id);
  const OUT = 'Spektra', SUB = 'upravena', PROJ = 'projekt.spektra.json';
  const SPEC_RE = ST.SPEC_RE = /\.(spa|spg|jdx|dx|jcamp|csv|txt|dpt|prn|spc|xy|asc|dat|tsv|lcd|gcd|afe[678]|vaf|dts|raw|mnova|opju|ami|upp|cif|0|1|2|3|4|5|6|7|8|9)$|\.result\.(xml|spectrum)$/i;
  const safe = (t) => String(t || 'spektrum').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'spektrum';

  const W = ST.ws = { dir: null, name: '', stack: [], subdirs: [], files: [], savedAt: null, saving: false, err: null, written: new Map() };

  // ---------- poslední složka (IndexedDB umí uložit „handle“ složky) ----------
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('spektraStudioWs', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const kvPut = (k, v) => idb().then((db) => new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; })).catch(() => {});
  const kvGet = (k) => idb().then((db) => new Promise((res) => { const t = db.transaction('kv').objectStore('kv').get(k); t.onsuccess = () => res(t.result); t.onerror = () => res(null); })).catch(() => null);
  ST.wsLast = () => kvGet('lastDir');
  ST.wsOpen = () => !!W.dir;
  /** Recently opened folders (handles, newest first, max 6). */
  ST.wsRecent = async () => { const r = await kvGet('recentDirs'); if (Array.isArray(r) && r.length) return r; const d = await kvGet('lastDir'); return d ? [d] : []; };
  async function remember(dir) {
    kvPut('lastDir', dir);
    const old = await ST.wsRecent(), out = [dir];
    for (const d of old) { let same = false; try { same = await d.isSameEntry(dir); } catch (e) { /* stale handle */ } if (!same && out.length < 6) out.push(d); }
    kvPut('recentDirs', out);
  }

  async function canWrite(dir, ask) {
    if (!dir.queryPermission) return true; // OPFS a starší API
    const o = { mode: 'readwrite' };
    if ((await dir.queryPermission(o)) === 'granted') return true;
    if (!ask) return false;
    return (await dir.requestPermission(o)) === 'granted';
  }

  /** Spektrum ↔ soubor: klíč „název souboru#pořadí“ (soubor SPG může mít víc spekter). */
  const srcKey = (s) => (s.srcFile ? s.srcFile.name + '#' + (s.srcFile.idx || 0) : null);

  async function listDir(dir) {
    const files = [], subdirs = [];
    for await (const h of dir.values()) {
      if (h.kind === 'directory') {
        if (h.name === OUT || h.name.startsWith('.')) continue;
        // Bruker NMR experiment folder (acqus + pdata) = one spectrum, not a subfolder
        const fd = SS.bruker && SS.bruker.fromHandle(h);
        if (fd && await SS.bruker.isExperiment(fd)) files.push(brukerEntry(h, dir.name));
        // Agilent ChemStation <name>.D folder with DATA.MS = one GC-MS chromatogram
        else if (fd && SS.agilent && await SS.agilent.isDataFolder(fd)) files.push(agilentEntry(h));
        // Bruker dataset (<name>/<expno>/acqus): its experiments are spectra right here, named "<name> <expno>"
        else if (fd && await SS.bruker.isDataset(fd)) {
          const exps = [];
          for await (const e of h.values()) if (e.kind === 'directory' && /^\d+$/.test(e.name) && await SS.bruker.isExperiment(SS.bruker.fromHandle(e))) exps.push(e);
          exps.sort((a, b) => a.name - b.name).forEach((e) => files.push(brukerEntry(e, h.name, h.name + '/' + e.name + '/')));
          if (!exps.length) subdirs.push(h.name);
        }
        else subdirs.push(h.name);
      }
      else if (SPEC_RE.test(h.name) && !/\.spektra\.json$/i.test(h.name)) files.push(h);
    }
    // Biotage: the .result.xml is left out when the diode-array .result.spectrum of the same run is there
    const names = new Set(files.map((f) => f.name.toLowerCase()));
    for (let i = files.length - 1; i >= 0; i--) if (/\.result\.xml$/i.test(files[i].name) && names.has(files[i].name.toLowerCase().replace(/\.xml$/, '.spectrum'))) files.splice(i, 1);
    const cmp = (a, b) => a.localeCompare(b, 'cs', { numeric: true });
    files.sort((a, b) => cmp(a.name, b.name)); subdirs.sort(cmp);
    return { files, subdirs };
  }
  async function readProject(dir) {
    try { const o = await dir.getDirectoryHandle(OUT); const fh = await o.getFileHandle(PROJ); return JSON.parse(await (await fh.getFile()).text()); } catch (e) { return null; }
  }
  /** Bruker experiment as a file-like entry: name 'expno/' (or 'dataset/expno/' one level deeper), getFile() → the
      processed 1r, or the raw fid (size/date for change detection). */
  function brukerEntry(h, dataset, name) {
    const d = SS.bruker.fromHandle(h); name = name || h.name + '/';
    return {
      name, bruker: true, handle: h,
      async getFile() {
        const p = await d.dir('pdata'); const pn = p ? (await p.list()).filter((e) => e.kind === 'directory' && /^\d+$/.test(e.name)).map((e) => e.name).sort((a, b) => a - b) : [];
        for (const n of pn) { const f = await (await p.dir(n)).file('1r'); if (f) return { name, size: f.size, lastModified: f.lastModified }; }
        const f = await d.file('fid');
        return { name, size: f ? f.size : 0, lastModified: f ? f.lastModified : 0 };
      },
      load: async () => { const r = await SS.bruker.readExperiment(d, { dataset }); r.forEach((s) => { s.srcFile.name = name; }); return r; },
    };
  }
  /** Folder handle at a path relative to the working folder ('a/b/' or 'a'). */
  ST.wsDirAt = async (path) => { let d = W.dir; for (const p of String(path).split('/').filter(Boolean)) d = await d.getDirectoryHandle(p); return d; };
  function agilentEntry(h) {
    const d = SS.bruker.fromHandle(h);
    return {
      name: h.name + '/', folder: 'agilent', handle: h,
      async getFile() { const l = await d.list(); const e = l.find((x) => /^data\.ms$/i.test(x.name)) || l.find((x) => /^msd\d\.ms$|\.uv$|\.ch$/i.test(x.name)); const f = e ? await d.file(e.name) : null; return { name: h.name + '/', size: f ? f.size : 0, lastModified: f ? f.lastModified : 0 }; },
      load: async () => { const r = await SS.agilent.readFolderAll(d); if (ST.msData) r.ms.forEach((v, k) => ST.msData.set(k, v)); return r.spectra; },
    };
  }
  async function loadFile(fh) {
    if (fh.folder === 'agilent') return fh.load();
    if (fh.bruker) return fh.load();
    const f = await fh.getFile();
    const r = await IO.loadBuffer(f.name, await f.arrayBuffer());
    if (!Array.isArray(r)) return [];
    r.forEach((s, i) => { s.srcFile = { name: f.name, size: f.size, mod: f.lastModified, idx: i }; });
    return r;
  }

  /** Otevře složku jako pracovní prostor. opt.push = jde o podsložku (zpět nahoru). */
  ST.openWorkspace = async (dir, opt = {}) => {
    if (W.dir) await ST.wsSaveNow();
    ST.status(`${__('Opening folder')} ${dir.name}…`);
    let list;
    try { list = await listDir(dir); } catch (e) { return ST.toast(__('Cannot read folder: ') + ST.errT(e.message), 'err'); }
    const proj = await readProject(dir);
    const errs = []; let added = 0, changed = 0, missing = 0;
    // lean project: spectra without data get it back from their files (edits = steps are kept in the project)
    const orphans = [];
    if (proj && proj.spectra && proj.spectra.some((o) => o.lean)) {
      const byName = new Map(list.files.map((fh) => [fh.name, fh]));
      const cache = new Map();
      for (const o of proj.spectra) {
        if (!o.lean) continue;
        const fh = byName.get(o.srcFile.name);
        try {
          if (!fh) throw new Error(__('file not in the folder'));
          if (!cache.has(fh.name)) cache.set(fh.name, await loadFile(fh));
          const r = cache.get(fh.name)[o.srcFile.idx || 0];
          if (!r) throw new Error(__('spectrum not found in the file'));
          o.original = { x: r.original ? r.original.x : r.x, y: r.original ? r.original.y : r.y, xUnit: r.original ? r.original.xUnit : r.xUnit, yUnit: r.original ? r.original.yUnit : r.yUnit };
          if (ST.msData && ST.msData.has(r.id)) { ST.msData.set(o.id, ST.msData.get(r.id)); ST.msData.delete(r.id); }
        } catch (e) { orphans.push(o); errs.push(`${o.srcFile.name}: ${ST.errT(e.message)} – ${__('edits kept in the project')}`); }
      }
    }
    const hide = ST.pushUndo; ST.pushUndo = () => {};
    try {
      if (proj) ST.openProject(proj);
      else { S.spectra = []; S.discuss = []; S.figures = []; S.figId = null; S.selected = new Set(); S.activeId = null; }
      const have = new Map(S.spectra.filter((s) => s.srcFile).map((s) => [srcKey(s), s]));
      const seen = new Set(); const fresh = [];
      for (const fh of list.files) {
        const f = await fh.getFile();
        const mine = S.spectra.filter((s) => s.srcFile && s.srcFile.name === f.name);
        if (mine.length) {
          mine.forEach((s) => { seen.add(srcKey(s)); s.srcChanged = s.srcFile.size !== f.size || s.srcFile.mod !== f.lastModified; if (s.srcChanged) changed++; });
          continue;
        }
        try { const r = await loadFile(fh); r.forEach((s) => { seen.add(srcKey(s)); fresh.push(s); }); } catch (e) { errs.push(`${f.name}: ${ST.errT(e.message)}`); }
      }
      for (const [k, s] of have) if (!seen.has(k)) { s.srcMissing = true; missing++; }
      if (fresh.length) { const keepSel = S.spectra.length; ST.addSpectra(fresh, __('New files in folder')); added = fresh.length; if (keepSel) S.view = 'grid'; }
    } finally { ST.pushUndo = hide; }
    if (!opt.push && !opt.keepStack) W.stack = [];
    if (opt.push && W.dir) W.stack.push(W.dir);
    Object.assign(W, { orphans, dir, name: dir.name, subdirs: list.subdirs, files: list.files.map((h) => h.name), err: null, savedAt: proj ? new Date(proj.saved || Date.now()) : null, written: new Map() });
    // co už je v upravena/ zapsané, znovu nepsat (dokud se spektrum nezmění)
    for (const s of S.spectra) W.written.set(s.id, s.rev);
    ST.clearUndo(); S.dirty = false;
    if (!S.activeId && S.spectra[0]) S.activeId = S.spectra[0].id;
    if (!S.selected.size) S.selected = new Set(S.spectra.map((s) => s.id));
    if (ST.catAttach) { try { await ST.catAttach(); } catch (e) { /* catalog is optional */ } }
    await remember(dir);
    ST.emit('all');
    const msg = [`${__('Folder')} ${dir.name}: ${S.spectra.length} ${ST.tn(S.spectra.length, 'spectrum', 'spectra')}`];
    if (proj) msg.push(__('edits restored'));
    if (proj && added) msg.push(`${added} ${ST.tn(added, 'new file', 'new files')}`);
    if (changed) msg.push(`${changed} ${ST.tn(changed, 'changed', 'changed')}`);
    if (missing) msg.push(`${missing} ${ST.tn(missing, 'missing', 'missing')}`);
    ST.status(msg.join(' · ') + '.');
    if (changed) ST.toast(`${changed} ${ST.tn(changed, 'file changed on disk since the last edits.', 'files changed on disk since the last edits.')} ${__('Edits still use the old data – reload them (on the right, per spectrum).')}`, 'err', 9000);
    if (errs.length) ST.toast(errs.join('\n'), 'err', 8000);
    if (!list.files.length && list.subdirs.length) ST.toast(__('The folder has only subfolders, no spectra – pick one at the top left.'), '', 6000);
  };

  ST.pickWorkspace = async () => {
    if (!window.showDirectoryPicker) return ST.toast(__('Working with folders requires Chrome or Edge. In other browsers use “Open”.'), 'err', 7000);
    let dir;
    try { dir = await window.showDirectoryPicker({ mode: 'readwrite', id: 'spektra' }); } catch (e) { if (e.name !== 'AbortError') ST.toast(__('Cannot open folder: ') + ST.errT(e.message), 'err'); return; }
    if (S.spectra.length && !W.dir && S.dirty) {
      return ST.confirm(__('Open folder?'), __('The current set will close (it stays in autosave until new work overwrites it). To be safe, save it as a project first.'), () => ST.openWorkspace(dir));
    }
    return ST.openWorkspace(dir);
  };
  ST.resumeWorkspace = async (i) => {
    const dir = typeof i === 'number' ? (await ST.wsRecent())[i] : await ST.wsLast(); if (!dir) return;
    try { if (!(await canWrite(dir, true))) return ST.toast(__('Without write permission, edits will not be saved to the folder – allow access.'), 'err'); } catch (e) { return ST.toast(__('The folder is no longer available.'), 'err'); }
    return ST.openWorkspace(dir);
  };
  ST.openSubdir = async (name) => {
    if (!W.dir) return;
    try { const d = await W.dir.getDirectoryHandle(name); await ST.openWorkspace(d, { push: true }); } catch (e) { ST.toast(__('Cannot open subfolder: ') + ST.errT(e.message), 'err'); }
  };
  ST.upDir = async () => { const d = W.stack.pop(); if (d) await ST.openWorkspace(d, { keepStack: true }); };
  ST.closeWorkspace = async () => { await ST.wsSaveNow(); Object.assign(W, { dir: null, name: '', stack: [], subdirs: [], files: [] }); ST.emit('all'); ST.status(__('Folder closed – further work is saved only in the browser.')); };

  /** Znovu načíst spektrum ze souboru (když se na disku změnilo); postup zůstane. */
  ST.reloadFromDisk = async (s) => {
    if (!W.dir || !s.srcFile) return;
    try {
      const nested = s.srcFile.name.replace(/\/$/, '').split('/');
      const r = await loadFile(s.srcFile.bruker ? brukerEntry(await ST.wsDirAt(s.srcFile.name), nested.length > 1 ? nested[0] : W.name, s.srcFile.name) : s.srcFile.folder === 'agilent' ? agilentEntry(await ST.wsDirAt(s.srcFile.name)) : await W.dir.getFileHandle(s.srcFile.name)); const n = r[s.srcFile.idx || 0]; if (!n) throw new Error(__('spectrum missing in file'));
      ST.pushUndo(__('Reloaded from disk'));
      s.original = { x: n.x.slice(), y: n.y.slice(), xUnit: n.xUnit, yUnit: n.yUnit }; s.srcFile = n.srcFile; s.srcChanged = false; s.meta = n.meta; if (ST.msData && ST.msData.has(n.id)) { ST.msData.set(s.id, ST.msData.get(n.id)); ST.msData.delete(n.id); }
      ST.rebuild(s, s.steps); ST.emit('data'); ST.toast(__('Reloaded, steps applied to the new data.'), 'ok');
    } catch (e) { ST.toast(__('Cannot load: ') + ST.errT(e.message), 'err'); }
  };

  // ---------- ukládání do Spektra/ ----------
  function csvOf(s) {
    const steps = s.steps.filter((q) => !q.off).map((q) => ST.stepLabel(q));
    const head = [__('# Spektra Studio – processed spectrum (original file unchanged)'), `${__('# Name:')} ${s.name}`, `${__('# Source:')} ${s.srcFile ? s.srcFile.name : s.source || (s.derived ? __('derived (') + s.derived.op + ')' : '–')}`,
      `${__('# Steps:')} ${steps.length ? steps.join(' → ') : __('no edits')}`, `${__('# State:')} ${s.ready ? __('ready') : __('in progress')}`, `${__('# Saved:')} ${new Date().toLocaleString('cs-CZ')}`];
    return head.join('\r\n') + '\r\n' + IO.exportCSV([s]);
  }
  const fileBase = (s) => safe(s.srcFile ? s.srcFile.name.replace(/\.[^.]+$/, '') + (s.srcFile.idx ? '_' + (s.srcFile.idx + 1) : '') : s.name);
  async function writeText(dir, name, txt) { const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(txt); await w.close(); }

  let wsT = null;
  ST.wsSaveNow = async () => {
    clearTimeout(wsT);
    if (!W.dir || W.saving) return;
    W.saving = true;
    try {
      // nothing of the user's yet (only looking at the folder): no Spektra subfolder is created
      let exists = true; try { await W.dir.getDirectoryHandle(OUT); } catch (e) { exists = false; }
      const work = S.spectra.some((s) => s.steps.some((q) => !q.off) || s.ready || s.derived || (s.nmr && ((s.nmr.signals && s.nmr.signals.length) || s.nmr.peaks)) || (s.tags && s.tags.length))
        || (S.figures && S.figures.length) || (S.discuss && S.discuss.length);
      if (!exists && !work) return;
      if (!(await canWrite(W.dir, false))) throw new Error(__('no write permission'));
      const out = await W.dir.getDirectoryHandle(OUT, { create: true });
      const p = ST.projectData({ lean: true });
      // spectra whose files were unavailable at opening stay in the project untouched (nothing is lost while offline)
      if (W.orphans && W.orphans.length) p.spectra.push(...W.orphans.filter((o) => !S.spectra.some((s) => s.id === o.id)));
      p.workspace = { folder: W.name, note: __('Files in the folder are not modified. This file holds the edits, figures and discussion bands.') };
      await writeText(out, PROJ, JSON.stringify(p));
      let sub = null; // created only with the first edited spectrum
      for (const s of S.spectra) {
        const has = s.steps.some((q) => !q.off) || s.derived;
        if (!has || W.written.get(s.id) === s.rev) continue;
        if (!sub) sub = await out.getDirectoryHandle(SUB, { create: true });
        await writeText(sub, fileBase(s) + '.csv', csvOf(s));
        W.written.set(s.id, s.rev);
      }
      W.savedAt = new Date(); W.err = null;
    } catch (e) { W.err = ST.errT(e.message); }
    finally { W.saving = false; renderBar(); }
  };
  ST.wsSave = () => { if (!W.dir) return; clearTimeout(wsT); wsT = setTimeout(ST.wsSaveNow, 1500); renderBar(true); };
  // každá změna stavu → uložit do složky (po chvilce, ať se nepíše při každém tahu posuvníkem)
  ST.on((what) => { if (W.dir && what !== 'panel' && what !== 'view' && what !== 'select') ST.wsSave(); });
  window.addEventListener('beforeunload', () => { if (W.dir) ST.wsSaveNow(); });

  // ---------- lišta složky v levém panelu ----------
  function renderBar(pending) {
    const el = $('wsBar'); if (!el) return;
    if (!W.dir) {
      el.innerHTML = ''; el.hidden = true;
      ST.wsLast().then((d) => { if (d && !W.dir) { el.hidden = false; el.innerHTML = `<button class="ghost sm" id="wsResume" title="${__('Open the last used folder')}">${__('📁 Continue:')} ${esc(d.name)}</button>`; $('wsResume').addEventListener('click', () => ST.resumeWorkspace()); } });
      return;
    }
    el.hidden = false;
    const t = W.savedAt ? W.savedAt.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' }) : null;
    const st = W.err ? `<span style="color:var(--bad)" title="${esc(W.err)}">${__('not saved –')} ${esc(W.err)}</span>` : pending || W.saving ? __('saving…') : t ? `${__('saved')} ${t}` : __('no edits yet');
    el.innerHTML = `<div class="ws-row"><span class="ws-name" title="${__('Working folder – files are not modified, edits are in the Spektra subfolder')}">📁 ${W.stack.length ? `<button class="ghost icon sm" id="wsUp" title="${__('Up one folder')}">↑</button>` : ''}<b>${esc(W.name)}</b></span><span class="sp"></span><button class="ghost icon sm" id="wsMenu" title="${__('Folder')}">⋯</button></div>
      <div class="ws-row hint">${S.spectra.length} ${ST.tn(S.spectra.length, 'spectrum', 'spectra')} · ${st}</div>
      ${W.subdirs.length ? `<select id="wsSub" class="ws-sub"><option value="">${__('subfolder… (')}${W.subdirs.length})</option>${W.subdirs.map((d) => `<option>${esc(d)}</option>`).join('')}</select>` : ''}`;
    if ($('wsUp')) $('wsUp').addEventListener('click', ST.upDir);
    if ($('wsSub')) $('wsSub').addEventListener('change', (e) => { if (e.target.value) ST.openSubdir(e.target.value); });
    $('wsMenu').addEventListener('click', (e) => ST.menu(e.currentTarget, [
      { label: __('Save to folder now'), run: ST.wsSaveNow },
      { label: __('Rescan folder (new files)'), run: () => ST.openWorkspace(W.dir, { keepStack: true }) },
      { label: __('Project catalog… (tags, whole folder tree)'), run: ST.catDialog },
      { label: __('Open another folder…'), run: ST.pickWorkspace },
      { sep: true },
      { label: __('Close folder'), run: ST.closeWorkspace },
    ]));
  }
  ST.renderWsBar = renderBar;
  ST.on(() => renderBar());
  renderBar();
})();
