#!/usr/bin/env node
/* Spektra Studio – translation check.
   Usage:  node tools/i18n-check.js            (report)
           node tools/i18n-check.js --strict   (exit code 1 on problems)
   Source texts in Studio code are English: __('Text'), ST.t('Text'), ST.tn(n, 'one', 'other'),
   and in studio.html data-i18n / data-i18n-title / data-i18n-placeholder.
   Reports:
     1. texts used in code but missing in the Czech dictionary (js/studio/i18n/cs.js)  → add them
     2. dictionary entries no longer used in code                                     → delete them
     3. Czech text left directly in code (outside comments)                             → wrap in __('English')
        (a line can be exempted with a comment containing i18n-ok)
     4. IR table / core error texts without English (js/studio/i18n/ir-en.js, core-en.js)
   How to add a text: write English in code as __('Text'), run this script, add 'Text': 'Překlad' to cs.js.
   Same English with different meaning: add a context suffix __('Text#ctx'); the suffix is never shown. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const STUDIO = path.join(ROOT, 'js', 'studio');
const strict = process.argv.includes('--strict');
const CZ = /[ěščřžýáíéůúťďňĚŠČŘŽÝÁÍÉŮÚŤĎŇ]/;

function loadDict(files) {
  const ctx = { window: {}, console };
  ctx.window.SS = {};
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(f, 'utf8'), ctx, { filename: f });
  return ctx.window.SS;
}
const unq = (s) => s.replace(/\\(.)/g, (m, c) => ({ n: '\n', t: '\t' }[c] || c));

// ---- 1+2: keys
const jsFiles = fs.readdirSync(STUDIO).filter((f) => f.endsWith('.js') && f !== 'i18n.js').map((f) => path.join(STUDIO, f));
const used = new Map(); const usedPl = new Map();
const S = "'((?:[^'\\\\]|\\\\.)*)'";
const reT = new RegExp(`(?:\\b__|\\.t)\\(\\s*${S}\\s*\\)`, 'g');
const reTn = new RegExp(`\\.tn\\([^,()]*(?:\\([^()]*\\))?[^,()]*,\\s*${S},\\s*${S}\\s*\\)`, 'g');
for (const f of jsFiles) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(reT)) used.set(unq(m[1]), path.basename(f));
  for (const m of src.matchAll(reTn)) usedPl.set(unq(m[1]) + '|' + unq(m[2]), path.basename(f));
}
// English error messages of Studio-only core modules (translated by ST.errT → ST.t)
for (const f of ['bruker.js', 'agilent.js']) {
  const p = path.join(ROOT, 'js', f); if (!fs.existsSync(p)) continue;
  for (const m of fs.readFileSync(p, 'utf8').matchAll(new RegExp(`Error\\(${S}\\)`, 'g'))) used.set(unq(m[1]), f);
}
const html = fs.readFileSync(path.join(ROOT, 'studio.html'), 'utf8');
for (const m of html.matchAll(/data-i18n(?:-title|-placeholder)?="([^"]+)"/g)) used.set(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'), 'studio.html');

const SSd = loadDict(['cs.js', 'ir-en.js', 'core-en.js'].map((f) => path.join(STUDIO, 'i18n', f)));
const D = SSd.studioI18n;
const cs = D.cs || {}, csP = D.csPlural || {};
const missing = [...used.keys()].filter((k) => !(k in cs));
const missingPl = [...usedPl.keys()].filter((k) => !(k in csP));
const unused = Object.keys(cs).filter((k) => !used.has(k));
const unusedPl = Object.keys(csP).filter((k) => !usedPl.has(k));
const badPl = Object.entries(csP).filter(([, v]) => !Array.isArray(v) || v.length !== 3).map(([k]) => k);

// ---- 3: Czech left in code
const leftovers = [];
for (const f of jsFiles) {
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
  let inBlock = false;
  lines.forEach((line, i) => {
    let l = line;
    if (inBlock) { const e = l.indexOf('*/'); if (e < 0) return; l = l.slice(e + 2); inBlock = false; }
    l = l.replace(/\/\*.*?\*\//g, '');
    const b = l.indexOf('/*'); if (b >= 0 && !/['"`][^'"`]*\/\*/.test(l.slice(0, b + 2))) { l = l.slice(0, b); inBlock = true; }
    if (/^\s*\/\//.test(l) || /i18n-ok/.test(line)) return;
    l = l.replace(/(^|\s)\/\/\s.*$/, '$1').replace(reT, '');
    if (CZ.test(l)) leftovers.push(`${path.basename(f)}:${i + 1}: ${line.trim().slice(0, 140)}`);
  });
}

// ---- 4: core tables
const core = loadDict(['ir.js'].map((f) => path.join(ROOT, 'js', f)));
const irMissing = new Set();
for (const r of core.irTable || []) for (const s of [r[2], r[3]]) if (s && CZ.test(s) && !(s in (D.irEn || {}))) irMissing.add(s);
const errMissing = new Set();
for (const f of ['core.js', 'proc.js', 'io.js', 'macro.js', 'fit.js', 'series.js']) {
  const p = path.join(ROOT, 'js', f); if (!fs.existsSync(p)) continue;
  for (const m of fs.readFileSync(p, 'utf8').matchAll(/Error\('((?:[^'\\]|\\.)*)'\)/g)) {
    const s = unq(m[1]); if (CZ.test(s) && !(s in (D.coreErrEn || {}))) errMissing.add(`${f}: ${s}`);
  }
}

// ---- report
const sec = (title, arr) => { console.log(`\n${title}: ${arr.length}`); arr.slice(0, 200).forEach((x) => console.log('  ' + x)); };
console.log(`Spektra Studio i18n – ${used.size} texts, ${usedPl.size} plurals in code; cs.js has ${Object.keys(cs).length} + ${Object.keys(csP).length}.`);
sec('Missing in cs.js (add)', missing.map((k) => `'${k}'   ← ${used.get(k)}`));
sec('Missing plurals in cs.js (add [1, 2–4, 5+])', missingPl);
sec('Plural entries without 3 forms', badPl);
sec('Unused in cs.js (delete)', unused.concat(unusedPl));
sec('Czech text left in code (wrap in __(...) or mark i18n-ok)', leftovers);
sec('IR table texts without English (js/studio/i18n/ir-en.js)', [...irMissing]);
sec('Core error messages without English (js/studio/i18n/core-en.js)', [...errMissing]);
const problems = missing.length + missingPl.length + badPl.length + leftovers.length + irMissing.size;
console.log(problems ? `\n${problems} problem(s).` : '\nOK');
if (strict && problems) process.exit(1);
