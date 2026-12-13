/* Spektra – export, projekt, otevírání souborů, ukázka, info. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, IO = SS.io, U = SS.ui;
  const { $, $$, esc, fmt, localComma, cell, DEFAULTS, NO_SAVE, loadSettings, app, S, isDip, unitText, msg, toast, num, nextColor, download, safeName, setXY, cloneSpec, snapshot, restore, undo, redo, updateUndoButtons, applyTo, addSpectra, newSpectrum, copyText, plot } = U;

  // ======================= EXPORT =======================
  const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  /** Vloží do PNG blok pHYs (DPI), aby Word/LaTeX znal fyzickou velikost. */
  async function pngWithDpi(blob, dpi) {
    const u8 = new Uint8Array(await blob.arrayBuffer());
    const ppm = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, 9); chunk.set([0x70, 0x48, 0x59, 0x73], 4);
    dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
    dv.setUint32(17, crc32(chunk.subarray(4, 17)));
    const pos = 8 + 25; // podpis + IHDR
    const out = new Uint8Array(u8.length + 21);
    out.set(u8.subarray(0, pos)); out.set(chunk, pos); out.set(u8.subarray(pos), pos + 21);
    return new Blob([out], { type: 'image/png' });
  }
  const exportBase = () => { const a = app.activeSpectrum(); return safeName(S.settings.title || (a ? a.name : 'graf')); };
  async function exportImage(kind) {
    if (!S.spectra.length) return toast('Graf je prázdný.', 'err');
    const st = S.settings;
    const wpx = st.exportW / 2.54 * 96, hpx = st.exportH / 2.54 * 96;
    try {
      if (kind === 'svg') {
        const be = plot.renderExport(wpx, hpx, 1, 'svg');
        download(be.toString(st.exportW, st.exportH), exportBase() + '.svg', 'image/svg+xml');
      } else if (kind === 'pdf') {
        const be = plot.renderExport(wpx, hpx, 1, 'svg');
        const w = window.open('', '_blank');
        if (!w) return toast('Prohlížeč zablokoval nové okno – povolte vyskakovací okna.', 'err');
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(exportBase())}</title><style>@page{size:${st.exportW}cm ${st.exportH}cm;margin:0}html,body{margin:0;padding:0}svg{display:block;width:${st.exportW}cm;height:${st.exportH}cm}</style></head><body>${be.toString(st.exportW, st.exportH).replace(/^<\?xml[^>]*>/, '')}<script>setTimeout(function(){window.print()},300)<\/script></body></html>`);
        w.document.close();
        toast('V dialogu tisku zvolte „Uložit jako PDF“.', '', 6000);
      } else {
        const scale = st.exportDpi / 96;
        let cv = plot.renderExport(wpx, hpx, scale, 'png');
        if (S.molecules && S.molecules.length && SS.waitImages) { await SS.waitImages(); cv = plot.renderExport(wpx, hpx, scale, 'png'); }
        const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
        const fixed = await pngWithDpi(blob, st.exportDpi);
        if (kind === 'clip') {
          if (!navigator.clipboard || typeof ClipboardItem === 'undefined') throw new Error('Prohlížeč nepodporuje kopírování obrázků – použijte export PNG.');
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': fixed })]);
          toast('Obrázek zkopírován do schránky.', 'ok');
        } else download(fixed, exportBase() + '.png', 'image/png');
      }
    } catch (e) { toast('Export selhal: ' + e.message, 'err'); }
  }
  function exportData(kind) {
    const a = app.activeSpectrum();
    if (!a) return toast('Žádné spektrum.', 'err');
    if (kind === 'jdx') return download(IO.exportJCAMP(a), safeName(a.name) + '.jdx');
    const specs = kind === 'csv' ? [a] : app.selectedSpectra();
    const cz = kind === 'csvcz';
    download('﻿' + IO.exportCSV(specs, cz ? { delim: ';', dec: ',' } : {}), (specs.length === 1 ? safeName(specs[0].name) : 'spektra') + '.csv', 'text/csv;charset=utf-8');
  }

  // ======================= PROJEKT =======================
  const projectData = () => ({
    format: 'spektra-project', version: 1, saved: new Date().toISOString(),
    spectra: S.spectra.map(IO.serializeSpectrum), activeId: S.activeId,
    settings: S.settings, annotations: S.annotations, integrals: S.integrals, molecules: S.molecules || [], anchors: app.anchors,
    fit: S.fit ? { specId: S.fit.specId, model: S.fit.model } : null, view: plot.view,
  });
  function saveProject() {
    if (!S.spectra.length) return toast('Projekt je prázdný.', 'err');
    const proj = projectData();
    download(JSON.stringify(proj), `${safeName(S.settings.title || (S.spectra[0] && S.spectra[0].name) || 'projekt')}.spektra.json`, 'application/json');
    app.dirty = false;
    toast('Projekt uložen (soubor .spektra.json – otevřete ho tlačítkem Otevřít).', 'ok');
  }
  // ======================= AUTOMATICKÉ UKLÁDÁNÍ RELACE =======================
  // Práce se průběžně ukládá do úložiště prohlížeče (IndexedDB). Při dalším spuštění
  // lze poslední relaci obnovit; předchozí relace se uchová, dokud se program znovu nespustí.
  const idb = (mode, fn) => new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') return rej(new Error('IndexedDB není k dispozici'));
    const rq = indexedDB.open('spektra', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
    rq.onerror = () => rej(rq.error);
    rq.onsuccess = () => {
      const db = rq.result, tx = db.transaction('kv', mode), r = fn(tx.objectStore('kv'));
      tx.oncomplete = () => { db.close(); res(r && r.result); };
      tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
    };
  });
  let _asTimer = null, _asReady = false;
  async function autosaveNow() {
    clearTimeout(_asTimer); _asTimer = null;
    if (!_asReady) return;
    try {
      const data = S.spectra.length ? projectData() : null;
      await idb('readwrite', (st) => (data ? st.put(JSON.stringify(data), 'last') : st.delete('last')));
    } catch (e) { /* úložiště nedostupné (soukromé okno…) – tiše ignorovat */ }
  }
  const scheduleAutosave = () => { if (!_asReady) return; clearTimeout(_asTimer); _asTimer = setTimeout(autosaveNow, 1500); };
  async function initAutosave() {
    let prev = null;
    try {
      const last = await idb('readonly', (st) => st.get('last'));
      if (last) { await idb('readwrite', (st) => st.put(last, 'prev')); prev = last; }
      else prev = await idb('readonly', (st) => st.get('prev'));
    } catch (e) { prev = null; }
    _asReady = true;
    const btn = $('btnRestore');
    if (!prev || !btn) return;
    let p; try { p = JSON.parse(prev); } catch (e) { return; }
    if (!p || !p.spectra || !p.spectra.length) return;
    const when = p.saved ? new Date(p.saved).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const n = p.spectra.length;
    btn.textContent = `↺ Obnovit poslední práci (${n} ${n === 1 ? 'spektrum' : n < 5 ? 'spektra' : 'spekter'}${when ? ', ' + when : ''})`;
    btn.title = p.spectra.slice(0, 12).map((s) => s.name).join('\n') + (n > 12 ? '\n…' : '');
    btn.hidden = false;
    btn.onclick = () => {
      U.loadProject(p);
      toast('Poslední práce obnovena.', 'ok');
    };
    if (!S.spectra.length) msg('Předchozí práci lze obnovit tlačítkem uprostřed grafu.');
  }
  window.addEventListener('pagehide', () => { if (_asTimer) autosaveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && _asTimer) autosaveNow(); });

  function loadProject(p) {
    if (S.spectra.length) app.pushUndo('Otevření projektu');
    S.spectra = (p.spectra || []).map(IO.deserializeSpectrum);
    S.activeId = p.activeId; S.selected = new Set([p.activeId]);
    S.settings = Object.assign({}, DEFAULTS, p.settings || {}); app.state.settings = S.settings;
    S.annotations = p.annotations || []; S.integrals = p.integrals || []; S.molecules = p.molecules || []; app.anchors = p.anchors || {};
    S.fit = null;
    if (p.fit && app.getSpectrum(p.fit.specId)) { S.fit = { specId: p.fit.specId, model: p.fit.model, result: null, preview: null }; U.updateFitPreview(); }
    U.refreshAll(); U.fillGraphPanel();
    if (p.view) plot.setView(p.view, false); else plot.autoscale(false);
    app.dirty = false;
  }

  // ======================= SOUBORY =======================
  async function openFiles(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    const added = [];
    for (const f of list) {
      try {
        const buf = await f.arrayBuffer();
        const r = await IO.loadBuffer(f.name, buf);
        if (r && r.project) { loadProject(r.project); toast(`Projekt ${f.name} otevřen.`, 'ok'); continue; }
        added.push(...r);
      } catch (e) { toast(`${f.name}: ${e.message}`, 'err', 8000); console.error(e); }
    }
    if (added.length) {
      if (S.spectra.length) app.pushUndo('Načtení souborů');
      addSpectra(added);
      U.showTab('assist');
      msg(`Načteno ${added.length} ${added.length === 1 ? 'spektrum' : added.length < 5 ? 'spektra' : 'spekter'}.`);
    }
    return added;
  }
  function demo() {
    const ir = [], tr = [];
    for (let v = 4000; v >= 400; v -= 2) {
      ir.push(v);
      const L = (c, h, w) => h / (1 + 4 * ((v - c) / w) ** 2);
      const Gs = (c, h, w) => h * Math.exp(-4 * Math.LN2 * ((v - c) / w) ** 2);
      let A = Gs(3350, 0.55, 300) + L(2955, 0.35, 22) + L(2922, 0.62, 24) + L(2853, 0.42, 18) + L(1735, 0.95, 22) + L(1712, 0.4, 20) + L(1645, 0.18, 30)
        + L(1462, 0.32, 18) + L(1377, 0.22, 14) + L(1240, 0.5, 40) + L(1165, 0.58, 30) + L(1098, 0.35, 26) + L(1048, 0.42, 30) + L(965, 0.12, 14) + L(722, 0.18, 12);
      const base = 0.06 + 0.00004 * (4000 - v) + 0.04 * Math.exp(-(((v - 600) / 900) ** 2));
      A += base + (Math.random() - 0.5) * 0.004;
      tr.push(100 * Math.pow(10, -A));
    }
    const nm = [], ab = [];
    for (let l = 200; l <= 800; l += 1) {
      nm.push(l);
      const g = (c, h, w) => h * Math.exp(-4 * Math.LN2 * ((l - c) / w) ** 2);
      ab.push(g(225, 1.4, 40) + g(275, 0.65, 35) + g(420, 0.42, 70) + g(520, 0.18, 60) + 0.05 + 2000 / (l * l) * 0.5 + (Math.random() - 0.5) * 0.004);
    }
    addSpectra([
      SS.makeSpectrum({ name: 'Ukázka IR (ATR, %T)', x: ir, y: tr, xUnit: 'cm-1', yUnit: '%T', meta: { Popis: 'Syntetické IR spektrum esteru se šikmou baseline' } }),
      SS.makeSpectrum({ name: 'Ukázka UV-Vis', x: nm, y: ab, xUnit: 'nm', yUnit: 'A', visible: false, meta: { Popis: 'Syntetické UV-Vis spektrum' } }),
    ]);
    S.activeId = S.spectra[S.spectra.length - 2].id; S.selected = new Set([S.activeId]);
    U.onActiveChange(); plot.autoscale(false);
    U.showTab('assist');
    toast('Načtena ukázková spektra. UV-Vis je skryté – zaškrtněte ho v seznamu.', 'ok', 6000);
  }

  // ======================= INFO =======================
  function renderInfo() {
    const s = app.activeSpectrum(), box = $('infoBox');
    if (!s) { box.innerHTML = '<p class="hint">Žádné aktivní spektrum.</p>'; return; }
    const n = s.x.length, [ymn, ymx] = M.minmax(s.y);
    const step = n > 1 ? (s.x[n - 1] - s.x[0]) / (n - 1) : NaN;
    let h = '<table>';
    const row = (k, v) => { h += `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`; };
    row('Název', s.name); row('Zdroj', s.source || '–'); row('Počet bodů', n);
    row('Osa X', `${(SS.units.x[s.xUnit] || {}).cs || s.xUnit}: ${fmt(s.x[0], 7)} – ${fmt(s.x[n - 1], 7)}`);
    row('Průměrný krok', fmt(step, 5)); row('Osa Y', `${(SS.units.y[s.yUnit] || {}).cs || s.yUnit}: ${fmt(ymn, 5)} – ${fmt(ymx, 5)}`);
    row('Chyba σ', s.sigma ? 'ano (ze souboru)' : 'ne');
    h += '</table>';
    const meta = Object.entries(s.meta || {}).filter(([, v]) => v !== '' && v !== undefined && v !== null);
    if (meta.length) { h += '<h4>Metadata</h4><table>'; meta.slice(0, 80).forEach(([k, v]) => row(k, String(v))); h += '</table>'; }
    h += '<h4>Historie úprav</h4>' + (s.history.length ? '<ol>' + s.history.map((t) => `<li>${esc(t)}</li>`).join('') + '</ol>' : '<p class="hint">Žádné úpravy (původní data).</p>');
    box.innerHTML = h;
  }

  Object.assign(U, { projectData, autosaveNow, scheduleAutosave, initAutosave, crcTable, crc32, pngWithDpi, exportBase, exportImage, exportData, saveProject, loadProject, openFiles, demo, renderInfo });
})();
