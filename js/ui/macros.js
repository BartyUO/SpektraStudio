/* Spektra – makra a dávkové zpracování; příkazy pro série. */
(function () {
  'use strict';
  const SS = window.SS, U = SS.ui, MC = SS.macro;
  const { $, esc, fmt, app, S, plot, toast, msg, download } = U;
  const KEY = 'spektra.macros';

  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } };
  const save = (list) => localStorage.setItem(KEY, JSON.stringify(list));
  const act = () => app.activeSpectrum();
  const stepsOf = (s) => ((s && s.steps) || []).filter((q) => !q.off);
  const stepList = (steps) => `<ol class="steps">${steps.map((q) => `<li>${esc(MC.label(q))}</li>`).join('')}</ol>`;

  /** Přehraje kroky na spektrech (jeden krok zpět pro celou dávku). */
  function runOn(specs, steps, name) {
    if (!steps.length) return toast('Makro neobsahuje žádné kroky.', 'err');
    if (!specs.length) return toast('Vyberte spektra (Ctrl+klik v seznamu).', 'err');
    app.pushUndo(`Makro ${name}`);
    const errs = [];
    for (const s of specs) { const r = MC.replay(s, steps); r.errors.forEach((e) => errs.push(`${s.name}: ${e.step} – ${e.msg}`)); }
    U.refreshAll(); plot.autoscale();
    if (errs.length) {
      $('modalBody').innerHTML = `<h2>Makro ${esc(name)} – dokončeno s upozorněními</h2><p>Zpracováno ${specs.length} spekter. Některé kroky nešly provést:</p><ul>${errs.slice(0, 40).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
      $('modal').hidden = false;
    } else msg(`Makro „${name}“ (${steps.length} kroků) provedeno na ${specs.length} ${specs.length === 1 ? 'spektru' : 'spektrech'}.`);
  }

  function repeatActive() {
    const s = act(); const st = stepsOf(s);
    if (!st.length) return toast('Aktivní spektrum zatím nemá žádné zaznamenané úpravy.', 'err');
    const targets = app.selectedSpectra().filter((q) => q !== s);
    if (!targets.length) return toast('Vyberte další spektra (Ctrl+klik), na která se mají kroky použít.', 'err');
    runOn(targets, st, `z „${s.name}“`);
  }

  function saveActive() {
    const s = act(); const st = stepsOf(s);
    if (!st.length) return toast('Aktivní spektrum zatím nemá žádné zaznamenané úpravy.', 'err');
    const name = prompt(`Název makra (${st.length} kroků):\n` + st.map((q, i) => `${i + 1}. ${MC.label(q)}`).join('\n'), 'Moje zpracování');
    if (!name) return;
    const list = load().filter((m) => m.name !== name);
    list.push({ name, steps: st, created: new Date().toISOString() }); save(list);
    toast(`Makro „${name}“ uloženo. Najdete ho v Zpracování → Makra.`, 'ok');
  }

  function showSteps() {
    const s = act(); const st = stepsOf(s);
    $('modalBody').innerHTML = `<h2>Zaznamenané kroky – ${esc(s ? s.name : '')}</h2>`
      + (st.length ? stepList(st) + '<p class="hint">Tyto kroky lze zopakovat na dalších spektrech nebo uložit jako makro pro příště.</p><div class="btn-row"><button id="mcRep" class="primary">Zopakovat na vybraných</button><button id="mcSave">Uložit jako makro…</button></div>'
        : '<p>Spektrum zatím nemá žádné zaznamenané úpravy. Každá úprava (baseline, vyhlazení, vystřižení, převod jednotek, normalizace, hledání píků…) se zapisuje automaticky.</p>');
    $('modal').hidden = false;
    if (st.length) { $('mcRep').addEventListener('click', () => { $('modal').hidden = true; repeatActive(); }); $('mcSave').addEventListener('click', () => { $('modal').hidden = true; saveActive(); }); }
  }

  function manage() {
    const list = load();
    $('modalBody').innerHTML = '<h2>Makra</h2>' + (list.length ? list.map((m, i) => `<div class="mc-item"><div class="mc-head"><b>${esc(m.name)}</b> <span class="muted">${m.steps.length} kroků</span>
        <span class="spacer"></span><button data-run="${i}" class="primary">Spustit na vybraných</button><button data-ren="${i}">Přejmenovat</button><button data-del="${i}">Smazat</button></div>${stepList(m.steps)}</div>`).join('')
      : '<p>Zatím žádná makra. Upravte jedno spektrum (např. vystřihnout ATR oblast, baseline, normalizace) a dejte <i>Zpracování → Makra → Uložit kroky aktivního jako makro</i>.</p>')
      + '<div class="btn-row"><button id="mcExp">Exportovat makra do souboru</button><button id="mcImp">Načíst makra ze souboru</button></div><p class="hint">Soubor s makry můžete poslat kolegům – zpracují data stejným postupem.</p>';
    $('modal').hidden = false;
    const box = $('modalBody');
    box.querySelectorAll('[data-run]').forEach((b) => b.addEventListener('click', () => { $('modal').hidden = true; const m = list[+b.dataset.run]; runOn(app.selectedSpectra(), m.steps, m.name); }));
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { const m = list[+b.dataset.del]; if (!confirm(`Smazat makro „${m.name}“?`)) return; list.splice(+b.dataset.del, 1); save(list); manage(); }));
    box.querySelectorAll('[data-ren]').forEach((b) => b.addEventListener('click', () => { const m = list[+b.dataset.ren]; const n = prompt('Nový název:', m.name); if (n) { m.name = n; save(list); manage(); } }));
    $('mcExp').addEventListener('click', () => { if (!list.length) return toast('Žádná makra k exportu.', 'err'); download(JSON.stringify({ format: 'spektra-macros', macros: list }, null, 1), 'spektra-makra.json', 'application/json'); });
    $('mcImp').addEventListener('click', () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json';
      inp.addEventListener('change', async () => {
        try {
          const o = JSON.parse(await inp.files[0].text());
          const add = (o.macros || []).filter((m) => m && m.name && Array.isArray(m.steps) && m.steps.every((q) => MC.OPS[q.op]));
          if (!add.length) throw new Error('soubor neobsahuje platná makra');
          const cur = load().filter((m) => !add.some((a) => a.name === m.name)); save(cur.concat(add));
          toast(`Načteno ${add.length} maker.`, 'ok'); manage();
        } catch (e) { toast('Makra se nepodařilo načíst: ' + e.message, 'err'); }
      });
      inp.click();
    });
  }

  /** Dávka: vybrat soubory → načíst → provést makro → nabídnout export. */
  function batch(m) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true; inp.accept = SS.io.acceptList;
    inp.addEventListener('change', async () => {
      const added = await U.openFiles(inp.files);
      if (!added || !added.length) return;
      runOn(added, m.steps, m.name);
      S.selected = new Set(added.map((s) => s.id)); U.renderList();
      $('modalBody').innerHTML = `<h2>Dávka hotova</h2><p>Makro <b>${esc(m.name)}</b> provedeno na ${added.length} souborech. Zpracovaná spektra jsou vybraná v seznamu.</p>
        <div class="btn-row"><button id="bEach" class="primary">Uložit každé jako CSV</button><button id="bOne">Vše do jednoho CSV</button><button id="bPk">Tabulka píků (CSV)</button><button id="bProj">Uložit projekt</button></div>`;
      $('modal').hidden = false;
      $('bEach').addEventListener('click', exportEach);
      $('bOne').addEventListener('click', () => U.exportData('csvsel'));
      $('bPk').addEventListener('click', () => $('pkCsv').click());
      $('bProj').addEventListener('click', U.saveProject);
    });
    inp.click();
  }
  function exportEach() {
    const list = app.selectedSpectra(); if (!list.length) return toast('Nic není vybráno.', 'err');
    const keep = S.activeId; let i = 0;
    const next = () => { if (i >= list.length) { S.activeId = keep; U.refreshAll(); return; } S.activeId = list[i++].id; U.exportData('csv'); setTimeout(next, 250); };
    next();
  }

  // ---------- příkazy ----------
  const def = U.defCommands;
  const noSpec = () => !act();
  def('Zpracování/Makra a dávky', [
    { id: 'mac.steps', label: 'Zaznamenané kroky aktivního spektra…', disabled: noSpec, run: showSteps, kw: 'historie recept postup' },
    { id: 'mac.repeat', label: 'Zopakovat kroky aktivního na vybraných', disabled: () => !stepsOf(act()).length || app.selectedSpectra().length < 2, run: repeatActive, kw: 'stejně hromadně makro' },
    { id: 'mac.save', label: 'Uložit kroky aktivního jako makro…', disabled: () => !stepsOf(act()).length, run: saveActive },
    '-',
    { id: 'mac.run', label: 'Spustit makro na vybraných', items: () => { const l = load(); return l.length ? l.map((m) => ({ label: `${m.name} (${m.steps.length} kroků)`, run: () => runOn(app.selectedSpectra(), m.steps, m.name) })) : [{ label: '(zatím žádná makra)', disabled: true, run() {} }]; } },
    { id: 'mac.batch', label: 'Dávka: otevřít soubory a zpracovat makrem', items: () => { const l = load(); return l.length ? l.map((m) => ({ label: m.name, run: () => batch(m) })) : [{ label: '(nejdřív uložte makro)', disabled: true, run() {} }]; }, kw: 'hromadně soubory batch' },
    { id: 'mac.manage', label: 'Spravovat makra…', run: manage, kw: 'export import sdílet' },
  ]);
  def('Soubor/Export dat', [
    { id: 'exp.each', label: 'CSV – každé vybrané spektrum zvlášť', disabled: noSpec, run: exportEach },
  ]);
  const srOpen = (m) => () => { U.panel('series')(); $('srMode').value = m; U.renderSeries(); };
  def('Analýza/Série spekter', [
    { id: 'sr.calib', label: 'Kalibrace (Lambert–Beer)…', run: srOpen('calib'), kw: 'kvantifikace koncentrace kalibrační přímka lod loq absorptivita' },
    { id: 'sr.kin', label: 'Kinetika / časová řada…', run: srOpen('kin'), kw: 'rychlostní konstanta poločas čas' },
    { id: 'sr.trend', label: 'Trend podle pořadí…', run: srOpen('trend') },
  ]);

  Object.assign(U, { macroRunOn: runOn, macrosLoad: load, macroBatch: batch });
})();
