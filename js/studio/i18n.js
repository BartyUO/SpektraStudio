/* Spektra Studio – translation layer.
   Source texts in code are English: __('Text') / ST.tn(n, 'one', 'other').
   Translations live in js/studio/i18n/<lang>.js as { 'English': 'Translation' }.
   A key may carry a context suffix 'text#ctx' to tell apart identical English texts; it is never shown.
   Maintenance: node tools/i18n-check.js */
(function () {
  'use strict';
  const SS = window.SS = window.SS || {};
  const ST = SS.studio = SS.studio || {};
  const DICT = SS.studioI18n = SS.studioI18n || {};
  const KEY = 'spektraStudio.lang';
  ST.LANGS = [['en', 'English'], ['cs', 'Čeština']];
  let lang = 'en';
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) lang = saved;
    else if (/^cs|^sk/i.test(navigator.language || '')) lang = 'cs';
  } catch (e) { /* file:// without storage */ }
  if (!ST.LANGS.some((l) => l[0] === lang)) lang = 'en';
  ST.lang = lang;
  document.documentElement.lang = lang;
  const strip = (s) => { const i = s.indexOf('#'); return i > 0 ? s.slice(0, i) : s; };
  /** Translate an English source text. */
  ST.t = (s) => {
    if (lang !== 'en') { const d = DICT[lang]; if (d && Object.prototype.hasOwnProperty.call(d, s)) return d[s]; }
    return strip(s);
  };
  /** Czech-style plural rule: 1 / 2–4 / 5+ (and 0). */
  const csForm = (n) => { n = Math.abs(n); return n === 1 ? 0 : n >= 2 && n <= 4 && Number.isInteger(n) ? 1 : 2; };
  /** Plural: ST.tn(n, 'spectrum', 'spectra') → word only (no number). */
  ST.tn = (n, one, other) => {
    if (lang === 'cs') {
      const p = DICT.csPlural && DICT.csPlural[one + '|' + other];
      if (p) return p[csForm(n)];
    }
    return strip(n === 1 ? one : other);
  };
  /** Legacy Czech plural helper (kept for compatibility). */
  ST.plural = ST.plural || ((n, a, b, c) => [a, b, c][csForm(n)]);
  ST.setLang = (l) => { try { localStorage.setItem(KEY, l); } catch (e) { /* ignore */ } location.reload(); };
  /** Translate static texts in HTML: elements with data-i18n (text), data-i18n-title, data-i18n-placeholder. */
  ST.translateDom = (root) => {
    (root || document).querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = ST.t(el.getAttribute('data-i18n') || el.textContent.trim()); });
    ['title', 'placeholder'].forEach((a) => (root || document).querySelectorAll(`[data-i18n-${a}]`).forEach((el) => { el.setAttribute(a, ST.t(el.getAttribute(`data-i18n-${a}`) || el.getAttribute(a))); }));
  };
  // ---------- texts coming from the shared core (core.js, macro.js, ir.js stay Czech for the classic UI) ----------
  /** Unit name from SS.units entry ({cs, en}). */
  ST.uName = (u) => (u ? (lang === 'cs' ? u.cs : u.en) || u.cs || '' : '');
  /** IR table group/note in the UI language. */
  ST.irT = (s) => (lang === 'cs' || !s ? s : ((DICT.irEn || {})[s] || s));
  const f = (v) => (Number.isFinite(v) ? +(+v).toPrecision(6) : v);
  const BL = { anchors: 'manual points', als: 'ALS', arpls: 'arPLS', rubber: 'rubberband', poly: 'polynomial', rolling: 'rolling ball', const: 'constant', adaptive: 'adaptive' };
  /** English step labels (same output shape as SS.macro OPS labels). */
  const EN = {
    cut: (p) => `Cut out ${f(p.a)}–${f(p.b)}`,
    fillNoise: (p) => `Noise instead of ${f(p.a)}–${f(p.b)}${Number.isFinite(p.refA) ? ` (pattern ${f(p.refA)}–${f(p.refB)})` : ''}`,
    bridge: (p) => `Bridge ${f(p.a)}–${f(p.b)}`,
    crop: (p) => `Crop ${f(p.a)}–${f(p.b)}`,
    toY: (p) => `Convert Y → ${p.to}`,
    toX: (p) => `Convert X → ${p.to}`,
    raman: (p) => `Raman shift (laser ${p.laser} nm)`,
    setUnits: (p) => `Units ${p.x} / ${p.y}`,
    baseline: (p) => `Baseline (${BL[p.method] || p.method}${p.method === 'adaptive' ? `, coarseness ${p.coarse ?? 15}${{ x: ' x', pts: ' pts' }[p.coarseUnit] || ' %'}${+p.offset ? `, offset ${f(p.offset)}` : ''}` : ''}${p.lambda === 'auto' ? ', automatic' : ''})`,
    offset: (p) => `Offset: zero in ${f(p.a)}–${f(p.b)}`,
    smooth: (p) => `Smoothing (${{ sg: 'Savitzky–Golay', ma: 'moving average', gauss: 'Gauss', median: 'median' }[p.method] || p.method}, ${p.w} pts)`,
    norm: (p) => `Normalization (${{ max: 'maximum = 1', maxRange: `max. in ${f(p.a)}–${f(p.b)} = 1`, atX: `y(${f(p.x0)}) = 1` }[p.mode] || p.mode})`,
    shiftX: (p) => `Shift X by ${p.d}`,
    shiftY: (p) => `Shift Y by ${p.d}`,
    resample: (p) => `Resampling (step ${p.step})`,
    despike: () => 'Spike removal',
    phase: (p) => `Phase PH0 ${(+p.p0 || 0).toFixed(1)}°, PH1 ${(+p.p1 || 0).toFixed(1)}°`,
    atr: () => 'ATR correction (A·ν/1000)',
    peaks: (p) => `Peak search${p.shoulders ? ' with shoulders' : ''}${p.range ? ` ${f(p.range[0])}–${f(p.range[1])}` : ''}${p.level != null ? `, level ${p.level === 'auto' ? 'auto' : f(p.level) + ' %'}` : ''}`,
  };
  ST.EN_STEP_LABELS = EN;
  /** Step label in the UI language. Czech = the core label (identical to the classic UI). */
  ST.stepLabel = (q) => {
    const MC = SS.macro;
    if (lang !== 'cs' && q && EN[q.op]) { try { return EN[q.op](q.p || {}); } catch (e) { /* fall through */ } }
    return MC ? MC.label(q) : (q && q.op) || '';
  };
  /** Known core error messages (thrown in Czech by shared modules). */
  ST.errT = (msg) => {
    if (lang === 'cs' || typeof msg !== 'string') return msg;
    const d = DICT.coreErrEn || {};
    if (Object.prototype.hasOwnProperty.call(d, msg)) return d[msg];
    for (const [re, rep] of DICT.coreErrEnRe || []) if (re.test(msg)) return msg.replace(re, rep);
    return ST.t(msg);
  };

  // static texts of studio.html + language picker
  ST.translateDom();
  const sel = document.getElementById('langSel');
  if (sel) {
    sel.innerHTML = ST.LANGS.map(([k, n]) => `<option value="${k}" ${k === lang ? 'selected' : ''}>${n}</option>`).join('');
    sel.addEventListener('change', () => ST.setLang(sel.value));
  }
})();
