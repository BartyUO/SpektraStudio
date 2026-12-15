/* Spektra Studio – Analysis / NMR: integrals, multiplets (s, d, t, q, dd, td…), J in Hz, referencing to the solvent,
   13C peak list and the characterization text for papers / theses. Data per spectrum: s.nmr (saved with the project). */
(function () {
  'use strict';
  const __ = (t) => window.SS.studio.t(t);
  const SS = window.SS, ST = SS.studio, N = SS.nmr, S = ST.state;
  const $ = (id) => document.getElementById(id);
  const esc = ST.esc, fmt = ST.fmt;
  const NT = ST.nmrState = { sel: -1 };

  const nucOf = (s) => String((s.meta && s.meta.Nucleus) || '1H');
  const mhzOf = (s) => +((s.meta && s.meta['Frequency (MHz)']) || 0) || 400;
  const is1H = (s) => nucOf(s) === '1H';
  /** Per-spectrum NMR data: { signals: [{a, b, mult?, J?}], ref: {i, H}, peaks: [ppm] (13C), solvent } */
  const D = (s) => (s.nmr = s.nmr || { signals: [], ref: null, peaks: null, solvent: null });
  const solvKey = (s) => D(s).solvent || N.solvent(s.meta && s.meta.Solvent);
  const change = (s, label, fn) => { ST.pushUndo(label); fn(D(s)); s.rev = (s.rev || 0) + 1; ST.autosave(); if (ST.wsSave) ST.wsSave(); };

  /** Evaluated signals: auto multiplet unless overridden; H from the reference signal. */
  function evaluate(s) {
    const d = D(s), mhz = mhzOf(s), sk = solvKey(s), nz = N.noise(s.y);
    const out = d.signals.map((g, i) => {
      const r = N.signal(s.x, s.y, g.a, g.b, mhz, { noise: nz });
      const sv = N.isSolventPeak(r.center, '1H', sk);
      return Object.assign(r, { i, a: g.a, b: g.b, autoMult: r.mult, autoJ: r.J, mult: g.mult || r.mult, J: g.J || r.J, solvent: sv && !g.keep, keep: !!g.keep });
    });
    const ref = d.ref && out[d.ref.i] ? out[d.ref.i] : null;
    for (const g of out) {
      g.rel = ref && ref.area ? g.area / ref.area * d.ref.H : null;
      g.nH = g.rel != null ? Math.max(1, Math.round(g.rel)) : null;
    }
    return out;
  }
  function peaks13(s) {
    const d = D(s); const sk = solvKey(s);
    if (!d.peaks) return N.peakList(s.x, s.y).filter((p) => !N.isSolventPeak(p.x, nucOf(s), sk)).map((p) => p.x);
    return d.peaks;
  }

  /** Characterization text of an NMR spectrum ({text, html}) – also used by the characterization dialog. */
  ST.nmrText = (s) => {
    const sk = solvKey(s);
    const base = { nucleus: nucOf(s), mhz: mhzOf(s), solvent: sk, solventText: s.meta && s.meta.Solvent };
    if (is1H(s)) return N.textNMR(Object.assign(base, { signals: evaluate(s).filter((g) => !g.solvent) }));
    return N.textNMR(Object.assign(base, { peaks: peaks13(s) }));
  };

  // ---------- drawing ----------
  function draw(ctx, reset) {
    const s = ST.active();
    if (!s || !ST.isNMR(s)) { ctx.main.set({ series: s ? [{ x: s.x, y: s.y, color: s.color, width: 1 }] : [], regions: [], marks: [], dots: [], xUnit: s ? s.xUnit : 'ppm', keepView: !reset }); if (ctx.lower) ctx.lower.set({ series: [], regions: [], marks: [], dots: [], xUnit: 'ppm' }); return; }
    let ymax = 0; for (let i = 0; i < s.y.length; i++) if (s.y[i] > ymax) ymax = s.y[i];
    const series = [{ x: s.x, y: s.y, color: s.color, width: 1 }];
    const regions = [], marks = [];
    if (is1H(s)) {
      const ev = evaluate(s);
      const amax = Math.max(1e-30, ...ev.map((g) => g.area));
      ev.forEach((g) => {
        regions.push({ a: Math.min(g.a, g.b), b: Math.max(g.a, g.b), fill: g.i === NT.sel ? 'rgba(47,111,222,.22)' : g.solvent ? 'rgba(150,150,150,.12)' : 'rgba(26,152,80,.10)', label: g.solvent ? __('solvent') : g.nH != null ? `${fmt(g.rel, 2)}` : '' });
        const c = N.integralCurve(s.x, s.y, g.a, g.b);
        if (c.x.length > 1) { const k = (g.area / amax) * 0.35 * ymax / (c.y[c.y.length - 1] || 1); series.push({ x: Float64Array.from(c.x), y: Float64Array.from(c.y.map((v) => 0.6 * ymax + v * k)), color: g.solvent ? '#9aa3b2' : '#1a9850', width: 1.2 }); }
      });
    } else {
      for (const p of peaks13(s)) marks.push({ x: p, color: '#d08a14', label: fmt(p, 1) });
    }
    ctx.main.set({ series, regions, marks, dots: [], xUnit: s.xUnit, yLabel: ST.unitYLabel(s), keepView: !reset, zero: false, xRange: null });
    if (!ctx.lower) return;
    const sel = is1H(s) ? evaluate(s)[NT.sel] : null;
    if (sel) {
      const pad = Math.max(0.02, Math.abs(sel.b - sel.a) * 0.15);
      const lo = Math.min(sel.a, sel.b) - pad, hi = Math.max(sel.a, sel.b) + pad;
      const ix = []; for (let i = 0; i < s.x.length; i++) if (s.x[i] >= lo && s.x[i] <= hi) ix.push(i);
      ix.sort((p, q) => s.x[p] - s.x[q]);
      const mhz = mhzOf(s);
      ctx.lower.set({ series: [{ x: Float64Array.from(ix.map((i) => s.x[i])), y: Float64Array.from(ix.map((i) => s.y[i])), color: s.color, width: 1.2 }], regions: [], marks: sel.lines.map((l) => ({ x: l, color: '#2f6fde', label: fmt(l * mhz, 1) + ' Hz' })), dots: [], xUnit: 'ppm', xTitle: `δ (ppm) – ${__('lines in Hz')}`, yLabel: '', keepView: false, zero: false, xRange: null });
      $('anLowerHead').textContent = `${fmt(sel.center, 3)} ppm · ${sel.mult}${sel.J.length ? ' · J = ' + sel.J.map((j) => fmt(j, 1)).join(', ') + ' Hz' : ''} · ${sel.lines.length} ${__('lines')}`;
    } else {
      ctx.lower.set({ series: [], regions: [], marks: [], dots: [], xUnit: 'ppm', keepView: false });
      $('anLowerHead').textContent = is1H(s) ? __('Click a signal (or a table row) to see its multiplet here.') : __('13C: click in the chart to add or remove a peak.');
    }
  }

  /** Click in the main chart: select signal (1H) / toggle peak (13C). */
  function click(p, ctx) {
    const s = ST.active(); if (!s || !ST.isNMR(s)) return;
    if (is1H(s)) {
      const i = D(s).signals.findIndex((g) => p.x >= Math.min(g.a, g.b) && p.x <= Math.max(g.a, g.b));
      NT.sel = i; ctx.refresh(); return;
    }
    const list = peaks13(s).slice(); const tol = Math.max(0.15, Math.abs(s.x[s.x.length - 1] - s.x[0]) / 600);
    const k = list.findIndex((v) => Math.abs(v - p.x) < tol);
    if (k >= 0) list.splice(k, 1);
    else { const ls = N.lines(s.x, s.y, p.x - tol, p.x + tol, { rel: 0.3 }); const best = ls.length ? ls.reduce((a, b) => (b.h > a.h ? b : a)).x : p.x; list.push(best); }
    change(s, __('13C peak list'), (d) => { d.peaks = list.sort((a, b) => b - a); });
    ctx.refresh();
  }

  // ---------- right panel ----------
  function right(el, ctx) {
    const s = ST.active();
    if (!s || !ST.isNMR(s)) { el.innerHTML = `<div class="sec"><h3>NMR</h3><p class="hint">${__('Select an NMR spectrum (ppm axis) – e.g. open a Bruker experiment folder.')}</p></div>`; return; }
    const d = D(s), sk = solvKey(s), mhz = mhzOf(s), nuc = nucOf(s);
    const shift = sk ? N.referenceShift(s.x, s.y, sk, nuc) : null;
    const sv = sk && N.SOLV[sk];
    const target = sv ? (nuc === '13C' ? sv.c[0] : sv.h) : null;
    let h = `<div class="sec"><h3>${esc(N.nucPretty(nuc))} NMR · ${Math.round(mhz)} MHz</h3>
      <div class="row"><span class="hint">${__('Solvent')}</span><select id="nmSolv"><option value="">–</option>${Object.entries(N.SOLV).map(([k, v]) => `<option value="${k}" ${sk === k ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></div>`;
    if (sv && target != null) {
      h += shift == null ? `<p class="hint">${__('Solvent signal not found near')} ${fmt(target, 2)} ppm.</p>`
        : Math.abs(shift) < 0.002 ? `<p class="hint">✓ ${__('Referenced to the solvent')} (${fmt(target, 2)} ppm).</p>`
          : `<div class="row"><span class="hint">${__('Solvent signal at')} ${fmt(target - shift, 3)} ppm → ${fmt(target, 2)}</span><button id="nmRef" title="${__('Adds an X shift step; integrals move with it')}">${__('Reference')} (${shift > 0 ? '+' : ''}${fmt(shift, 3)})</button></div>`;
    }
    h += '</div>';
    if (nuc === '1H') {
      const ev = evaluate(s);
      h += `<div class="sec"><h3>${__('Signals and integrals')}</h3>
        <div class="row" style="flex-wrap:wrap;gap:4px"><button id="nmAuto" class="${d.signals.length ? '' : 'primary'}">${__('Find signals')}</button><button id="nmAdd">+ ${__('Integral (drag)')}</button>${d.signals.length ? `<button class="ghost" id="nmClear">${__('Clear')}</button>` : ''}</div>`;
      if (ev.length) {
        h += `<table class="ftable nmr"><thead><tr><th>δ (ppm)</th><th>${__('mult.')}</th><th>J (Hz)</th><th title="${__('Number of protons – type it for one signal, the others follow')}">H</th><th>${__('integral')}</th><th></th></tr></thead><tbody>
        ${ev.map((g) => `<tr data-i="${g.i}" class="${g.i === NT.sel ? 'sel' : ''}${g.solvent ? ' solv' : ''}">
          <td>${g.mult === 'm' ? `${fmt(Math.max(...g.range), 2)}–${fmt(Math.min(...g.range), 2)}` : fmt(g.center, 2)}</td>
          <td><input data-m="${g.i}" value="${esc(g.mult)}" title="${__('auto')}: ${esc(g.autoMult)}" style="width:44px"></td>
          <td><input data-j="${g.i}" value="${esc(g.J.map((j) => fmt(j, 1)).join(', '))}" style="width:78px"></td>
          <td>${g.solvent ? `<span class="hint" title="${__('Solvent / water / TMS – not in the text. Type H to include it.')}">${__('solv.')}</span><input data-h="${g.i}" value="" style="width:34px">` : `<input data-h="${g.i}" value="${d.ref && d.ref.i === g.i ? d.ref.H : g.nH != null ? g.nH : ''}" class="${d.ref && d.ref.i === g.i ? 'ref' : ''}" placeholder="?" style="width:34px">`}</td>
          <td class="hint">${g.rel != null ? fmt(g.rel, 2) : fmt(g.area / Math.max(...ev.map((q) => q.area)), 3)}</td>
          <td><button class="ghost icon sm" data-del="${g.i}" title="${__('Remove')}">×</button></td></tr>`).join('')}</tbody></table>
        <p class="hint">${d.ref ? __('H counts are rounded from the integral relative to the reference signal (bold).') : __('Type the number of protons for one signal (e.g. 3 for a CH₃ singlet) – the others are calculated.')}</p>`;
      } else h += `<p class="hint">${__('“Find signals” detects the signal regions; or drag over a signal with “+ Integral”. Multiplicity and J are evaluated automatically and can be overwritten.')}</p>`;
      h += '</div>';
    } else {
      const pk = peaks13(s);
      h += `<div class="sec"><h3>${__('Peaks')}</h3><div class="row" style="gap:4px"><button id="nmPkAuto">${__('Detect again')}</button>${pk.length ? `<button id="nmPkClr">${__('Clear')}</button>` : ''}<span class="hint">${pk.length} ${__('peaks · click in the chart adds / removes')}</span></div>
        ${pk.length ? `<div class="pk-chips">${pk.map((v, k) => `<span>${fmt(v, 2)}<button class="ghost sm" data-pk="${k}" title="${__('Remove peak')}">×</button></span>`).join('')}</div>` : `<p class="hint">${__('No peaks above the noise.')}</p>`}</div>`;
    }
    const t = ST.nmrText(s);
    h += `<div class="sec"><h3>${__('Characterization text')}</h3><div id="nmText" class="char-text" contenteditable="true">${t.html}</div>
      <div class="row" style="margin-top:6px"><button class="primary" id="nmCopy">${__('Copy')}</button><span class="hint">${__('Copies with formatting (italic J, δ) – paste into Word. The text can be edited here first.')}</span></div></div>`;
    el.innerHTML = h;

    const redraw = () => ctx.refresh();
    $('nmSolv').addEventListener('change', (e) => { change(s, __('Solvent'), (dd) => { dd.solvent = e.target.value || null; }); redraw(); });
    if ($('nmRef')) $('nmRef').addEventListener('click', () => {
      ST.changeSteps([s], __('Referencing to the solvent'), (st) => { st.push({ op: 'shiftX', p: { d: shift } }); });
      const dd = D(s); dd.signals.forEach((g) => { g.a += shift; g.b += shift; }); if (dd.peaks) dd.peaks = dd.peaks.map((v) => v + shift);
      ST.toast(`${__('Shifted by')} ${fmt(shift, 3)} ppm.`, 'ok'); redraw();
    });
    if (nuc === '1H') {
      $('nmAuto').addEventListener('click', () => {
        const regs = N.autoRegions(s.x, s.y, mhz);
        change(s, __('Find signals'), (dd) => { dd.signals = regs.map((r) => ({ a: r.a, b: r.b })); dd.ref = null; });
        NT.sel = -1; if (!regs.length) ST.toast(__('No signals above the noise – the spectrum contains only the baseline.'), 'info'); else ST.status(`${regs.length} ${__('signals found')}.`); redraw();
      });
      $('nmAdd').addEventListener('click', () => ctx.main.pickRange(__('Drag over the signal'), (a, b) => {
        change(s, __('Integral'), (dd) => { dd.signals.push({ a: Math.min(a, b), b: Math.max(a, b) }); dd.signals.sort((p, q) => q.a - p.a); });
        NT.sel = D(s).signals.findIndex((g) => g.a === Math.min(a, b)); redraw();
      }));
      if ($('nmClear')) $('nmClear').addEventListener('click', () => { change(s, __('Clear integrals'), (dd) => { dd.signals = []; dd.ref = null; }); NT.sel = -1; redraw(); });
      el.querySelectorAll('tr[data-i]').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('input,button')) return; NT.sel = +tr.dataset.i; ctx.main.zoomTo(D(s).signals[NT.sel].a, D(s).signals[NT.sel].b, 1.5); redraw(); }));
      el.querySelectorAll('[data-h]').forEach((inp) => inp.addEventListener('change', () => {
        const i = +inp.dataset.h, v = parseFloat(String(inp.value).replace(',', '.'));
        change(s, __('Number of protons'), (dd) => { if (Number.isFinite(v) && v > 0) { dd.ref = { i, H: v }; dd.signals[i].keep = true; } else if (dd.ref && dd.ref.i === i) dd.ref = null; });
        redraw();
      }));
      el.querySelectorAll('[data-m]').forEach((inp) => inp.addEventListener('change', () => { const i = +inp.dataset.m; const v = inp.value.trim(); change(s, __('Multiplicity'), (dd) => { dd.signals[i].mult = v || undefined; }); redraw(); }));
      el.querySelectorAll('[data-j]').forEach((inp) => inp.addEventListener('change', () => {
        const i = +inp.dataset.j; const v = inp.value.split(/[;,\s]+/).map((q) => parseFloat(q.replace(',', '.'))).filter(Number.isFinite);
        change(s, 'J', (dd) => { dd.signals[i].J = inp.value.trim() ? v.sort((p, q) => q - p) : undefined; }); redraw();
      }));
      el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
        const i = +b.dataset.del;
        change(s, __('Remove integral'), (dd) => { dd.signals.splice(i, 1); if (dd.ref) { if (dd.ref.i === i) dd.ref = null; else if (dd.ref.i > i) dd.ref.i--; } });
        NT.sel = -1; redraw();
      }));
    } else {
      $('nmPkAuto').addEventListener('click', () => { change(s, __('13C peak list'), (dd) => { dd.peaks = null; }); redraw(); });
      if ($('nmPkClr')) $('nmPkClr').addEventListener('click', () => { change(s, __('13C peak list'), (dd) => { dd.peaks = []; }); redraw(); });
      el.querySelectorAll('[data-pk]').forEach((b) => b.addEventListener('click', () => { const list = peaks13(s).slice(); list.splice(+b.dataset.pk, 1); change(s, __('13C peak list'), (dd) => { dd.peaks = list; }); redraw(); }));
    }
    $('nmCopy').addEventListener('click', () => ST.copyRich($('nmText').innerHTML, $('nmText').innerText));
  }

  /** Copy HTML (Word keeps italics) with a plain-text fallback. */
  ST.copyRich = (html, text) => {
    const done = () => ST.toast(__('Text copied.'), 'ok');
    if (window.ClipboardItem && navigator.clipboard.write) {
      navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]).then(done, () => navigator.clipboard.writeText(text).then(done));
    } else navigator.clipboard.writeText(text).then(done);
  };

  // ---------- characterization of a sample: all selected spectra ----------
  /** Text for any spectrum: NMR (signals / peaks), IR (bands), GC-MS (strongest peak's spectrum). */
  ST.charTextOf = async (s) => {
    if (ST.isNMR(s)) return is1H(s) && !evaluate(s).some((g) => !g.solvent) ? null : ST.nmrText(s); // 1H without signals → no text yet
    if (s.xUnit === 'cm-1' && SS.bands) {
      let pk = []; try { pk = SS.bands.peaks(s.x, s.y, { xUnit: s.xUnit }); } catch (e) { pk = []; }
      pk = pk.filter((p) => p.rel >= 0.05).slice(0, 40);
      const mode = /atr/i.test(JSON.stringify(s.steps || []) + JSON.stringify(s.meta || {})) ? 'ATR' : 'ATR';
      return N.textIR(pk.map((p) => ({ x: p.x, rel: p.rel, broad: p.fwhm > 90 })), { mode });
    }
    if (ST.isGCMS && ST.isGCMS(s) && ST.msOf) {
      const r = await ST.msOf(s); if (!r) return null;
      let im = 0; for (let i = 0; i < r.data.tic.length; i++) if (r.data.tic[i] > r.data.tic[im]) im = i;
      const sp = r.data.spectrum(im); const m = new Map();
      for (let j = 0; j < sp.mz.length; j++) { const k = Math.round(sp.mz[j]); m.set(k, (m.get(k) || 0) + sp.y[j]); }
      const top = Math.max(...m.values());
      const ions = [...m.entries()].map(([mz, v]) => ({ mz, rel: v / top * 100 })).filter((q) => q.rel >= 5).sort((p, q) => q.rel - p.rel).slice(0, 12);
      const t = N.textMS(ions);
      return { text: `${t.text.replace(/\.$/, '')} (t_R = ${fmt(sp.t, 2)} min).`, html: `${t.html.replace(/\.$/, '')} (<i>t</i><sub>R</sub> = ${fmt(sp.t, 2)} min).` };
    }
    return null;
  };
  ST.charDialog = async (specs) => {
    specs = specs && specs.length ? specs : ST.selected();
    if (!specs.length) return ST.toast(__('Select a spectrum first.'));
    const parts = [];
    for (const s of specs) { try { const t = await ST.charTextOf(s); if (t) parts.push({ s, t }); } catch (e) { /* skip */ } }
    const order = (q) => (ST.isNMR(q.s) ? (nucOf(q.s) === '1H' ? 0 : nucOf(q.s) === '13C' ? 1 : 2) : q.s.xUnit === 'cm-1' ? 3 : 4);
    parts.sort((p, q) => order(p) - order(q));
    const html = parts.map((p) => p.t.html).join(' ');
    const name = specs[0].sample && specs[0].sample.name ? specs[0].sample.name : specs[0].name;
    $('dialogBody').innerHTML = `<h2>${__('Characterization text')} – ${esc(name)}</h2>
      <p class="muted">${parts.length ? `${parts.length} ${ST.tn(parts.length, 'spectrum', 'spectra')}: ${parts.map((p) => esc(ST.techLabel(p.s))).join(', ')}` : __('None of the selected spectra gives a text (NMR, IR in cm⁻¹ or GC-MS).')}</p>
      <div id="chText" class="char-text" contenteditable="true">${html}</div>
      <p class="hint">${__('NMR from the NMR tool (signals, H counts – check them there), IR from the detected bands (s/m/w by relative intensity), GC-MS from the strongest chromatogram peak. Edit before copying if needed.')}</p>
      <div class="btns"><button data-close>${__('Close')}</button><button class="primary" id="chCopy">${__('Copy')}</button></div>`;
    $('dialog').hidden = false;
    $('chCopy').addEventListener('click', () => ST.copyRich($('chText').innerHTML, $('chText').innerText));
  };

  ST.nmrTool = { draw, right, click };
})();
