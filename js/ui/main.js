/* Spektra – nápověda, horní lišta, klávesy, drag & drop, inicializace. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, P = SS.proc, F = SS.fit, IO = SS.io, U = SS.ui;
  const { $, $$, esc, fmt, localComma, cell, DEFAULTS, NO_SAVE, loadSettings, app, S, isDip, unitText, msg, toast, num, nextColor, download, safeName, setXY, cloneSpec, snapshot, restore, undo, redo, updateUndoButtons, applyTo, addSpectra, newSpectrum, copyText, plot } = U;

  // ======================= NÁPOVĚDA =======================
  function help() {
    $('modalBody').innerHTML = `<h2>Spektra – rychlá nápověda</h2>
<p>Program běží celý v prohlížeči, žádná data se nikam neodesílají. Funguje i bez internetu.</p>
<h3>Kde co najdu</h3>
<ul><li><b>Menu nahoře</b> (Soubor, Úpravy, Zobrazit, Zpracování, Analýza, Graf) obsahuje všechny funkce programu i s klávesovými zkratkami. Položky s „…“ otevřou panel s nastavením vpravo.</li>
<li><kbd>Ctrl</kbd>+<kbd>K</kbd> – <b>hledání funkce</b>: napište, co chcete udělat (např. „odečíst“, „nm“, „baseline“, „export“), a Enterem spusťte.</li>
<li><b>Pravé tlačítko</b> v grafu nebo na spektru v seznamu nabídne akce pro dané místo / spektrum.</li>
<li>Přehled zkratek: <i>Nápověda → Klávesové zkratky</i>.</li></ul>
<h3>Načtení dat</h3>
<ul><li>Tlačítko <b>Otevřít…</b>, přetažení souborů do okna, nebo <kbd>Ctrl</kbd>+<kbd>V</kbd> (vložení sloupců ze schránky, např. z Excelu).</li>
<li>Formáty: CSV/TXT/DAT/DPT/PRN (oddělovač i desetinná čárka se rozpoznají, kódování UTF-8/UTF-16/Windows-1250, hlavičky, více sloupců Y, sloupec s chybou „Std.Dev.“), JCAMP-DX (.jdx, .dx, i komprimovaný), Thermo OMNIC (.spa), Thermo/Galactic SPC, Bruker OPUS (.0, .1, …), Excel XLSX.</li>
<li>Jednotky se odhadnou z hlavičky (nm, cm⁻¹, Absorbance, %T…); opravit lze v <i>Úpravy → Převody jednotek → Jen přeznačit</i>.</li></ul>
<h3>Ovládání grafu</h3>
<ul><li><b>Kolečko</b> = zoom osy X, <kbd>Shift</kbd>+kolečko = zoom osy Y, tažení (nástroj Lupa) = výřez, <b>pravé tlačítko</b> = předchozí zoom, <b>dvojklik</b> = celé spektrum.</li>
<li>Posun: mezerník + tažení nebo prostřední tlačítko myši.</li>
<li>Klik na křivku v grafu (nástroj Lupa) ji udělá aktivní.</li>
<li>Aktivní spektrum (zvýrazněné v seznamu) je cílem úprav; <kbd>Ctrl</kbd>+klik vybere více spekter pro hromadné operace.</li></ul>
<h3>Asistent ✨</h3>
<ul><li>Po načtení spektra ho záložka <b>Asistent</b> zkontroluje: oblast ATR krystalu a CO₂, %T → A, saturace, zašuměné okraje, vodní pára, šikmá baseline, šum, píky a překrývající se pásy (ramena).</li>
<li>Ke každému nálezu nabídne tlačítko s konkrétním krokem; <b>Provést doporučené</b> udělá bezpečné kroky najednou (každý jde vrátit Ctrl+Z).</li>
<li>U IR ukáže hlavní pásy s možným přiřazením podle korelační tabulky (orientačně).</li></ul>
<h3>Píky</h3>
<ul><li>Záložka Píky: citlivost (nízká/střední/vysoká) a Najít. Rozhoduje výška nad místním šumem, takže se najdou i slabé pásy vedle silných.</li>
<li><b>Ramena</b> (sh) – skryté pásy na boku silnějšího – se hledají ve 2. derivaci; lze vypnout.</li>
<li>Ostré artefakty (kosmické paprsky, čáry D₂ lampy 486/656 nm) se ignorují; Asistent je nabídne odstranit.</li></ul>
<p><b>Hladina</b>: píky nižší než zadané % nejvyššího píku (od základní linie) se ignorují; prázdné = auto (6× šum). V grafu oranžová čárkovaná čára – táhněte ji myší.</p>
<p><b>Automatický fit</b> sám přidává a ubírá píky, volí pozadí (přímka / parabola / široký pás) a hlídá, aby z píku nevznikla boule přes celou oblast. Vaše píky jsou jen výchozí odhad. Fitujte v absorbanci.</p>
<h3>Struktura molekuly a přiřazení píků</h3>
<ul><li>Analýza → Struktura molekuly → <b>Vložit strukturu</b>: nakreslete ji, vložte SMILES, nebo otevřete soubor MOL/SDF. V náhledu klikněte na atom a dejte mu značku (α, β, *, vlastní); lze zobrazit čísla atomů.</li>
<li>Ve grafu: tažení = posun, roh vpravo dole = velikost, dvojklik = úprava, pravé tlačítko = volby (SMILES, MOL, odstranit).</li>
<li><b>Přiřazení píku</b>: v tabulce píků „⚛ přiřadit“ (nebo pravé tlačítko u píku v grafu) → klikněte na atomy a napište popis, např. ν(C=O). Popis se připíše k píku, atomy se zvýrazní a vede k nim spojnice; najetí myší na pík ho zvýrazní. Přiřazení přežije nové hledání píků.</li></ul>
<h3>Vyplnit oblast šumem (např. ATR 1900–2400)</h3>
<ul><li>Místo mezery nebo přímky lze oblast nahradit „prázdným“ spektrem: přímka mezi okraji + šum, který odpovídá zbytku spektra.</li>
<li><b>Vzor</b> = místo, kde nic není (jen baseline a šum): <kbd>Alt</kbd>+tažení přes něj → „Vzor šumu“, nebo v <i>Zpracování → Rozsah</i> „↔ vybrat vzor tažením“. Ze vzoru se odebírá skutečný šum po úsecích, takže sedí velikost i zrnitost. Bez vzoru se použije bílý šum odhadnutý z celého spektra.</li>
<li>Pak Alt+tažení přes oblast → „Šum“, nebo <i>Zpracování → Oblast → Nahradit ATR 1900–2400 šumem</i>. Funguje i na už vystřiženou mezeru. Výplň je v receptu, takže ji kdykoli vypnete.</li></ul>
<h3>Recept – nedestruktivní úpravy</h3>
<ul><li>Pod grafem je <b>lišta receptu</b>: všechny kroky zpracování aktivního spektra. Najetím myší na krok uvidíte šedě, jak spektrum vypadalo <i>před</i> ním.</li>
<li>Klik krok vypne/zapne, dvojklik upraví jeho parametry (např. λ baseline, okno vyhlazení), × ho odstraní, tažením změníte pořadí. Spektrum se vždy přepočítá z původních dat.</li>
<li>Podržením klávesy <kbd>V</kbd> porovnáte výsledek s původními daty.</li></ul>
<h3>Označ úsek → akce</h3>
<ul><li><kbd>Alt</kbd>+tažení v grafu označí úsek osy X a u kurzoru nabídne akce: vystřihnout, přemostit, oříznout, normalizovat, najít píky, integrovat, fit, použít jako pás pro sérii, přiblížit.</li></ul>
<h3>Série: kalibrace a kinetika</h3>
<ul><li>Vyberte v seznamu spektra série (Ctrl+klik, Shift+klik, Ctrl+A) a otevřete záložku <b>Série</b> (nebo <i>Analýza → Série spekter</i>).</li>
<li>Zvolte veličinu (výška píku nad spojnicí, maximum, plocha, hodnota v bodě) a pás – nejrychleji „⌖ nejsilnější pík ve výřezu“.</li>
<li><b>Kalibrace</b>: koncentrace zadejte do tabulky nebo „Čísla z názvů“ (např. „std 0,5 mM“). Spektra bez koncentrace jsou neznámé vzorky – dopočítají se i s 95% intervalem. Výsledek: rovnice, R², LOD/LOQ, ε.</li>
<li><b>Kinetika</b>: časy z názvů nebo „Čas z doby měření“ (OMNIC SPA); modely 0., 1. a 2. řádu, rychlostní konstanta s chybou a poločas.</li></ul>
<h3>Makra a dávky</h3>
<ul><li>Každá úprava spektra se zapisuje jako krok. <i>Zpracování → Makra a dávky</i>: zopakovat kroky aktivního spektra na vybraných, uložit je jako makro, spustit makro, nebo <b>dávkově</b> otevřít soubory a zpracovat je makrem.</li>
<li>Makra lze exportovat do souboru a poslat kolegům.</li></ul>
<h3>Baseline</h3>
<ul><li><b>Adaptivní – hrubost</b>: klouzavé minimum a pak klouzavý průměr se stejným oknem. Jeden průchod, bez fitování; ideální na široké pozadí (fluorescence u Ramanu, prohnutá IR baseline). Hrubost lze zadat v % spektra (výchozí, typicky 15–20), v bodech nebo v jednotkách x; pod polem je vidět, jak široké okno to je. Menší hrubost = těsnější baseline. „Posun baseline“ ji posune nahoru/dolů.</li>
<li><b>Offset – nula v oblasti</b> (<i>Zpracování → Baseline</i>, nebo Alt+tažení → „Nula zde“): průměr y v označené oblasti bez píků se odečte od vybraných spekter.</li></ul>
<ul><li><b>Ruční body</b>: nástroj Baseline, klikejte do míst, kde má být nulová linie (body se přichytí ke křivce). Tažením posunete, pravým tlačítkem smažete. „Navrhnout body“ je umístí automaticky do minim.</li>
<li><b>ALS/arPLS</b>: automatické metody, ladí se parametrem λ (tuhost).</li>
<li>U transmitance (%T) zaškrtněte „Baseline nad spektrem“ a použijte „Dělit“ → baseline bude na 100 %.</li></ul>
<h3>Fitování</h3>
<ul><li><b>✨ Automaticky</b>: program sám určí počet píků (přidává je, dokud se zlepšuje statistické kritérium BIC, neprůkazné odebere) a vybere nejlepší profil.</li>
<li>Nástroj Fit: tažením vyberte oblast, klikem přidávejte píky (nebo „Navrhnout píky“), pak <b>▶ Fitovat</b>.</li>
<li>Profily Gauss, Lorentz, pseudo-Voigt, Voigt; pozadí konstantní/lineární/kvadratické; parametry lze zamknout.</li>
<li>Výsledky obsahují směrodatné chyby, 95% intervaly spolehlivosti, plochy píků, R², χ², AIC/BIC; lze je zkopírovat do Excelu.</li></ul>
<h3>Klávesové zkratky</h3>
<p><kbd>Z</kbd> lupa · <kbd>H</kbd> posun · <kbd>B</kbd> baseline · <kbd>P</kbd> píky · <kbd>I</kbd> integrace · <kbd>F</kbd> fit · <kbd>M</kbd> měření · <kbd>T</kbd> text · <kbd>[</kbd> / <kbd>]</kbd> (na české klávesnici <kbd>ú</kbd> / <kbd>)</kbd>) skrýt levý / pravý panel · <kbd>A</kbd> vše · <kbd>Y</kbd> auto Y · <kbd>Backspace</kbd> předchozí zoom · <kbd>Ctrl</kbd>+<kbd>Z</kbd>/<kbd>Y</kbd> zpět/znovu · <kbd>Ctrl</kbd>+<kbd>O</kbd> otevřít · <kbd>Ctrl</kbd>+<kbd>S</kbd> uložit projekt · <kbd>Delete</kbd> odstranit vybraná spektra · <kbd>Esc</kbd> lupa</p>
<h3>Export</h3>
<p>Obrázek: PNG (s DPI), SVG (vektor), PDF (přes tisk). Rozměr v cm a velikost písma v pt se nastaví v záložce <b>Graf</b>, takže obrázek má v dokumentu přesně zvolenou velikost. Data: CSV, JCAMP-DX. Celou práci uložíte jako <b>projekt</b> (.spektra.json).</p>`;
    $('modal').hidden = false;
  }

  // ======================= INICIALIZACE =======================

  function bindTop() {
    $('btnOpen').addEventListener('click', () => $('fileInput').click());
    $('fileInput').addEventListener('change', (e) => { U.openFiles(e.target.files); e.target.value = ''; });
    $('btnSaveProj').addEventListener('click', U.saveProject);
    $('btnUndo').addEventListener('click', undo);
    $('btnRedo').addEventListener('click', redo);
    $('btnAuto').addEventListener('click', () => plot.autoscale());
    $('btnAutoY').addEventListener('click', () => plot.autoscaleY());
    $('btnZoomBack').addEventListener('click', () => plot.zoomBack());
    $('btnHelp').addEventListener('click', help);
    $('btnDemo').addEventListener('click', U.demo);
    $('modalX').addEventListener('click', () => { $('modal').hidden = true; });
    $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('modal').hidden = true; });
    $$('#tools button').forEach((b) => b.addEventListener('click', () => app.setTool(b.dataset.tool)));
    $$('#tabs button').forEach((b) => b.addEventListener('click', () => U.showTab(b.dataset.tab)));
    const dd = document.querySelector('.dropdown');
    dd.querySelector('.dd-toggle').addEventListener('click', (e) => { e.stopPropagation(); dd.classList.toggle('open'); });
    document.addEventListener('click', () => dd.classList.remove('open'));
    $$('[data-export]').forEach((b) => b.addEventListener('click', () => {
      dd.classList.remove('open');
      const k = b.dataset.export;
      if (['png', 'svg', 'pdf', 'clip'].includes(k)) U.exportImage(k); else U.exportData(k);
    }));
    // seznam
    $('btnShowAll').addEventListener('click', () => { const any = S.spectra.some((s) => !s.visible); S.spectra.forEach((s) => { s.visible = any; }); U.renderList(); plot.autoscale(false); });
    $('btnDup').addEventListener('click', () => { const s = app.activeSpectrum(); if (!s) return; app.pushUndo('Duplikace'); const c = cloneSpec(s); c.id = SS.uid(); c.name = s.name + ' (kopie)'; c.color = nextColor(); S.spectra.splice(S.spectra.indexOf(s) + 1, 0, c); S.activeId = c.id; S.selected = new Set([c.id]); U.refreshAll(); });
    const move = (d) => { const s = app.activeSpectrum(); if (!s) return; const i = S.spectra.indexOf(s), j = i + d; if (j < 0 || j >= S.spectra.length) return; S.spectra.splice(i, 1); S.spectra.splice(j, 0, s); U.renderList(); plot.render(); };
    $('btnUp').addEventListener('click', () => move(-1));
    $('btnDown').addEventListener('click', () => move(1));
    $('btnDel').addEventListener('click', deleteSelected);
    // peaks
    const pkPreset = { low: [3, 10], mid: [0.5, 5], high: [0.1, 3] };
    $('pkSens').addEventListener('change', () => { const v = pkPreset[$('pkSens').value]; if (v) { $('pkProm').value = v[0]; $('pkSNR').value = v[1]; } else $('pkAdv').open = true; });
    ['pkProm', 'pkSNR'].forEach((id) => $(id).addEventListener('input', () => { $('pkSens').value = 'custom'; }));
    $('pkLvlR').addEventListener('input', () => { $('pkLvl').value = $('pkLvlR').value; U.updatePeakLevel(); });
    $('pkLvlR').addEventListener('change', () => app.commitPeakLevel());
    $('pkLvl').addEventListener('input', () => U.updatePeakLevel());
    ['pkLvlOn', 'pkMode'].forEach((id) => $(id).addEventListener('change', () => U.updatePeakLevel()));
    $('pkLvlAuto').addEventListener('click', () => { $('pkLvl').value = ''; U.updatePeakLevel(); app.commitPeakLevel(); });
    $('pkFind').addEventListener('click', () => U.findPeaks([app.activeSpectrum()].filter(Boolean)));
    $('pkFindSel').addEventListener('click', () => U.findPeaks(app.selectedSpectra()));
    $('pkClear').addEventListener('click', () => applyTo(app.selectedSpectra(), 'Smazání píků', (s) => { s.peaks = []; }, { noHistory: true }));
    $('pkMode').addEventListener('change', U.renderPeakTable);
    $('pkCopy').addEventListener('click', () => copyText(U.peakTSV('\t'), 'Tabulka píků zkopírována.'));
    $('pkCsv').addEventListener('click', () => download('﻿' + U.peakTSV(localComma ? ';' : ','), 'piky.csv'));
    // integrace
    $('igAdd').addEventListener('click', () => { const a = num('igA'), b = num('igB'); if (Number.isFinite(a) && Number.isFinite(b)) app.addIntegral(a, b); else toast('Zadejte meze od–do.', 'err'); });
    $('igAddSel').addEventListener('click', () => { const a = num('igA'), b = num('igB'); if (Number.isFinite(a) && Number.isFinite(b)) app.addIntegral(a, b, app.selectedSpectra()); else toast('Zadejte meze od–do.', 'err'); });
    $('igCopy').addEventListener('click', () => copyText(U.integTSV('\t'), 'Tabulka integrálů zkopírována.'));
    $('igCsv').addEventListener('click', () => download('﻿' + U.integTSV(localComma ? ';' : ','), 'integraly.csv'));
    $('igClear').addEventListener('click', () => { if (!S.integrals.length) return; app.pushUndo('Smazání integrálů'); S.integrals = []; U.renderIntegrals(); plot.render(); });
  }
  function deleteSelected() {
    const del = app.selectedSpectra(); if (!del.length) return;
    app.pushUndo('Odstranění spekter');
    const ids = new Set(del.map((s) => s.id));
    S.spectra = S.spectra.filter((s) => !ids.has(s.id));
    S.integrals = S.integrals.filter((i) => !ids.has(i.specId));
    if (S.fit && ids.has(S.fit.specId)) S.fit = null;
    S.selected = new Set(); S.activeId = S.spectra.length ? S.spectra[0].id : null;
    U.refreshAll(); plot.render();
    msg(`Odstraněno ${del.length} – vrátit lze Ctrl+Z.`);
  }

  // ======================= ROZLOŽENÍ PANELŮ =======================
  const layoutEl = document.querySelector('.layout');
  const saveLayout = () => {
    const o = { lw: parseFloat(layoutEl.style.getPropertyValue('--lw')) || 0, rw: parseFloat(layoutEl.style.getPropertyValue('--rw')) || 0, noLeft: layoutEl.classList.contains('no-left'), noRight: layoutEl.classList.contains('no-right') };
    try { localStorage.setItem('spektra.layout', JSON.stringify(o)); } catch (e) { /* ignorovat */ }
  };
  const updateSplitButtons = () => {
    $$('.splitter').forEach((sp) => {
      const left = sp.dataset.side === 'left', hidden = layoutEl.classList.contains(left ? 'no-left' : 'no-right');
      const b = sp.querySelector('.sp-btn');
      b.textContent = (left !== hidden) ? '‹' : '›';
      b.title = hidden ? 'Zobrazit panel' : 'Skrýt panel';
    });
  };
  function togglePanel(side, force) {
    layoutEl.classList.toggle(side === 'left' ? 'no-left' : 'no-right', force);
    updateSplitButtons(); saveLayout();
  }
  function bindLayout() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('spektra.layout') || 'null'); } catch (e) { saved = null; }
    if (saved) {
      if (saved.lw) layoutEl.style.setProperty('--lw', saved.lw + 'px');
      if (saved.rw) layoutEl.style.setProperty('--rw', saved.rw + 'px');
      layoutEl.classList.toggle('no-left', !!saved.noLeft); layoutEl.classList.toggle('no-right', !!saved.noRight);
    } else if (window.innerWidth < 1000) layoutEl.classList.add('no-left');
    $$('.splitter').forEach((sp) => {
      const side = sp.dataset.side, cls = side === 'left' ? 'no-left' : 'no-right';
      const panel = document.querySelector(side === 'left' ? '.layout > .left' : '.layout > .right');
      const btn = sp.querySelector('.sp-btn');
      btn.addEventListener('click', (e) => { e.stopPropagation(); togglePanel(side); });
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      sp.addEventListener('dblclick', () => togglePanel(side));
      sp.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const collapsed = layoutEl.classList.contains(cls);
        const x0 = e.clientX, w0 = collapsed ? 0 : panel.getBoundingClientRect().width;
        let moved = false;
        sp.setPointerCapture(e.pointerId); sp.classList.add('drag');
        const mv = (ev) => {
          const dx = ev.clientX - x0; if (Math.abs(dx) > 3) moved = true; if (!moved) return;
          let w = side === 'left' ? w0 + dx : w0 - dx;
          if (w < 90) { layoutEl.classList.add(cls); updateSplitButtons(); return; }
          layoutEl.classList.toggle(cls, false);
          w = Math.max(170, Math.min(w, Math.round(window.innerWidth * 0.45)));
          layoutEl.style.setProperty(side === 'left' ? '--lw' : '--rw', w + 'px');
          updateSplitButtons();
        };
        const up = () => { sp.classList.toggle('drag', false); sp.removeEventListener('pointermove', mv); sp.removeEventListener('pointerup', up); sp.removeEventListener('pointercancel', up); saveLayout(); };
        sp.addEventListener('pointermove', mv); sp.addEventListener('pointerup', up); sp.addEventListener('pointercancel', up);
      });
    });
    updateSplitButtons();
  }

  function bindGlobal() {
    // drag & drop
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
    window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); if (e.dataTransfer && e.dataTransfer.files.length) U.openFiles(e.dataTransfer.files); });
    // vložení ze schránky
    document.addEventListener('paste', (e) => {
      if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
      const t = e.clipboardData && e.clipboardData.getData('text');
      if (!t) return;
      try { const sp = IO.parseDelimited(t, 'Schránka'); if (S.spectra.length) app.pushUndo('Vložení ze schránky'); addSpectra(sp); toast(`Vloženo ${sp.length} spektrum/a ze schránky.`, 'ok'); }
      catch (er) { toast('Ve schránce nejsou rozpoznatelná data (potřeba aspoň 2 číselné sloupce).', 'err'); }
    });
    // klávesy
    window.addEventListener('keydown', (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (k === 'o') { e.preventDefault(); $('fileInput').click(); return; }
        if (k === 's') { e.preventDefault(); U.saveProject(); return; }
        if (typing) return;
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
        if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); return; }
        return;
      }
      if (e.key === 'F1') { e.preventDefault(); help(); return; }
      if (e.key === 'Escape') { if (!$('modal').hidden) { $('modal').hidden = true; return; } app.setTool('zoom'); return; }
      if (typing || e.altKey) return;
      const tools = { z: 'zoom', h: 'pan', b: 'baseline', p: 'peaks', i: 'integrate', f: 'fit', m: 'measure', t: 'text' };
      if (tools[k]) { app.setTool(tools[k]); return; }
      if (e.key === '[' || e.code === 'BracketLeft') { togglePanel('left'); return; }
      if (e.key === ']' || e.code === 'BracketRight') { togglePanel('right'); return; }
      if (k === 'a') { plot.autoscale(); return; }
      if (k === 'y') { plot.autoscaleY(); return; }
      if (e.key === 'Backspace') { e.preventDefault(); plot.zoomBack(); return; }
      if (e.key === 'Delete') { deleteSelected(); return; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const i = S.spectra.findIndex((s) => s.id === S.activeId);
        const j = i + (e.key === 'ArrowUp' ? -1 : 1);
        if (S.spectra[j]) { e.preventDefault(); U.selectSpec(S.spectra[j].id); }
      }
    });
    window.addEventListener('beforeunload', (e) => { if (app.dirty && S.spectra.length) { e.preventDefault(); e.returnValue = ''; } });
  }

  bindLayout(); bindTop(); U.bindProcessing(); U.bindFit(); U.bindGraph(); bindGlobal();
  U.updateBlOpts();
  $$('.sm-opt').forEach((e) => { e.style.display = ''; });
  app.setTool('zoom');
  U.showTab('proc');
  U.refreshAll();
  U.initAutosave();

  Object.assign(U, { togglePanel, help, bindTop, deleteSelected, bindGlobal });
})();
