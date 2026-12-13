/* Spektra – načítání a export souborů.
 * Formáty: CSV/TXT/DPT/PRN (libovolný oddělovač, desetinná čárka, UTF-8/UTF-16/CP1250, hlavičky, více sloupců),
 * JCAMP-DX (AFFN i komprimované ASDF, více bloků), Thermo/Galactic SPC (nový i starý formát, multi-file),
 * Bruker OPUS (binární), Excel XLSX, projekt (.spektra.json). */
(function (G) {
  'use strict';
  const SS = G.SS = G.SS || {};
  const M = SS.math;
  const IO = SS.io = {};

  // ---------- dekódování textu ----------
  IO.decodeText = (buf) => {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8.subarray(2));
    if (u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8.subarray(2));
    if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return new TextDecoder('utf-8').decode(u8.subarray(3));
    const n = Math.min(u8.length, 4000);
    let zEven = 0, zOdd = 0;
    for (let i = 0; i < n; i++) if (u8[i] === 0) { if (i % 2) zOdd++; else zEven++; }
    if (zOdd > n * 0.25 && zEven < n * 0.05) return new TextDecoder('utf-16le').decode(u8);
    if (zEven > n * 0.25 && zOdd < n * 0.05) return new TextDecoder('utf-16be').decode(u8);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { /* ne UTF-8 */ }
    try { return new TextDecoder('windows-1250').decode(u8); } catch (e) { return new TextDecoder('latin1').decode(u8); }
  };

  // ---------- čísla ----------
  const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
  IO.parseNum = (s, decComma) => {
    if (s === undefined || s === null) return NaN;
    if (typeof s === 'number') return s;
    let t = String(s).trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1').trim();
    if (!t) return NaN;
    if (decComma) t = t.replace(',', '.');
    t = t.replace(/^\+/, '');
    if (!NUM_RE.test(t)) {
      if (/^[+-]?(inf|infinity)$/i.test(t) || /^nan$/i.test(t)) return NaN;
      return NaN;
    }
    return Number(t);
  };

  const splitLine = (line, d) => {
    if (d === ' ') return line.trim().split(/\s+/);
    // jednoduché respektování uvozovek
    if (line.indexOf('"') < 0) return line.split(d);
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { q = !q; continue; }
      if (ch === d && !q) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  };

  /** Rozpozná oddělovač a desetinnou čárku; vrací {delim, decComma}. */
  IO.sniffDelimited = (lines) => {
    const cands = [
      { d: '\t', dc: false }, { d: '\t', dc: true },
      { d: ';', dc: false }, { d: ';', dc: true },
      { d: ',', dc: false },
      { d: ' ', dc: false }, { d: ' ', dc: true },
    ];
    const sample = [];
    for (const l of lines) { if (l.trim()) sample.push(l); if (sample.length >= 400) break; }
    let best = null;
    cands.forEach((c, ci) => {
      let good = 0; const counts = {};
      for (const l of sample) {
        const f = splitLine(l, c.d).map((s) => s.trim());
        while (f.length && f[f.length - 1] === '') f.pop();
        if (f.length < 2) continue;
        let ok = 0, bad = 0;
        for (const s of f) { if (s === '') continue; if (Number.isFinite(IO.parseNum(s, c.dc))) ok++; else bad++; }
        if (ok >= 2 && bad === 0) { good++; counts[f.length] = (counts[f.length] || 0) + 1; }
      }
      const consist = Math.max(0, ...Object.values(counts));
      const score = good * 10 + consist - ci * 0.01;
      if (!best || score > best.score) best = { score, delim: c.d, decComma: c.dc, good };
    });
    return best;
  };

  /** Text → tabulka řádků (pole řetězců). */
  IO.textToRows = (text) => {
    const lines = text.split(/\r\n|\n|\r/);
    const sn = IO.sniffDelimited(lines);
    if (!sn || sn.good === 0) return null;
    const rows = lines.map((l) => {
      const f = splitLine(l, sn.delim).map((s) => s.trim());
      while (f.length && f[f.length - 1] === '') f.pop();
      return f;
    });
    return { rows, decComma: sn.decComma, delim: sn.delim };
  };

  // ---------- odhad jednotek ----------
  IO.guessXUnit = (label, x) => {
    const l = (label || '').toLowerCase();
    if (/raman/.test(l)) return 'raman';
    if (/cm\s*\^?\s*-\s*1|cm⁻¹|cm-1|1\s*\/\s*cm|wavenumber|vlnočet|vlnocet|wn\b/.test(l)) return 'cm-1';
    if (/\bnm\b|nanomet|wavelength|vlnov|lambda|λ/.test(l)) return /µm|um\b|micro/.test(l) ? 'um' : 'nm';
    if (/µm|\bum\b|micron|mikrom/.test(l)) return 'um';
    if (/\bev\b|energy|energie/.test(l)) return 'eV';
    if (/2\s*theta|2θ|2-theta|angle/.test(l)) return '2theta';
    if (/ppm/.test(l)) return 'ppm';
    if (/\bmin\b|minut/.test(l)) return 'min';
    if (/time|čas|\bs\b|sec/.test(l)) return 's';
    if (x && x.length > 1) {
      const [mn, mx] = M.minmax(x);
      if (mx > 1500 && mn >= 0 && mx <= 40000) return 'cm-1';
      if (mn >= 150 && mx <= 1500) return 'nm';
    }
    return 'arb';
  };
  IO.guessYUnit = (label, y) => {
    const l = (label || '').toLowerCase();
    let mx = 0;
    if (y && y.length) mx = M.minmax(y)[1];
    if (/%\s*t\b|t\s*%|%t|transmittance\s*\(%\)|transmitance\s*\(%\)/.test(l)) return '%T';
    if (/transmi/.test(l)) return mx > 1.5 ? '%T' : 'T';
    if (/%\s*r\b|%r|reflectance\s*\(%\)/.test(l)) return '%R';
    if (/reflect|reflekt/.test(l)) return mx > 1.5 ? '%R' : 'R';
    if (/kubelka|k-m\b|\bkm\b/.test(l)) return 'KM';
    if (/absorb|\babs\b|\ba\.?u\.?\)?$|\bod\b|optical density/.test(l) && !/arb/.test(l)) return 'A';
    if (/count|cts|\bcps\b/.test(l)) return 'counts';
    if (/intens/.test(l)) return 'au';
    return 'au';
  };

  // ---------- tabulka → spektra ----------
  const isNumericRow = (f, dc) => {
    let ok = 0;
    if (!f.length || f[0] === '') return false;
    for (const s of f) { if (s === '') continue; if (Number.isFinite(IO.parseNum(s, dc))) ok++; else return false; }
    return ok >= 2;
  };
  const isMonotonic = (col) => {
    let inc = 0, dec = 0, n = 0;
    for (let i = 1; i < col.length; i++) {
      if (!Number.isFinite(col[i]) || !Number.isFinite(col[i - 1])) continue;
      n++; if (col[i] > col[i - 1]) inc++; else if (col[i] < col[i - 1]) dec++;
    }
    return n > 2 && (inc >= n * 0.98 || dec >= n * 0.98);
  };

  /** Vytvoří spektra z tabulky řádků. */
  IO.rowsToSpectra = (rows, decComma, fileName) => {
    // najdi nejdelší souvislý blok číselných řádků (prázdné řádky uvnitř bloku tolerujeme)
    let best = [0, 0], cur = -1, lastNum = -1;
    for (let i = 0; i <= rows.length; i++) {
      const r = rows[i];
      const num = r && isNumericRow(r, decComma);
      const empty = r && r.length === 0;
      if (num) { if (cur < 0) cur = i; lastNum = i; }
      else if (!empty || i === rows.length) {
        if (cur >= 0 && lastNum + 1 - cur > best[1] - best[0]) best = [cur, lastNum + 1];
        cur = -1;
      }
    }
    const [b0, b1] = best;
    if (b1 - b0 < 2) throw new Error('V souboru nebyla nalezena číselná data (aspoň 2 sloupce).');
    // hlavičky: poslední neprázdný nečíselný řádek před blokem (a řádek před ním jako skupinové názvy)
    let header = null, group = null;
    const meta = {};
    let hi = b0 - 1;
    while (hi >= 0 && rows[hi].length === 0) hi--;
    if (hi >= 0) { header = rows[hi]; let gi = hi - 1; while (gi >= 0 && rows[gi].length === 0) gi--; if (gi >= 0 && rows[gi].length > 2) group = rows[gi]; }
    rows.forEach((r, i) => {
      if (i >= b0 && i < b1) return;
      if (r.length >= 2 && r[0] && !/^\d/.test(r[0])) meta[r[0].replace(/:$/, '')] = r.slice(1).filter(Boolean).join(' ');
      else if (r.length === 1 && r[0].includes(':')) { const k = r[0].indexOf(':'); meta[r[0].slice(0, k).trim()] = r[0].slice(k + 1).trim(); }
    });
    let ncol = 0;
    for (let i = b0; i < b1; i++) ncol = Math.max(ncol, rows[i].length);
    const cols = Array.from({ length: ncol }, () => []);
    for (let i = b0; i < b1; i++) {
      const r = rows[i];
      if (!r.length) continue;
      for (let c = 0; c < ncol; c++) cols[c].push(IO.parseNum(r[c], decComma));
    }
    const hdr = (c) => (header && header[c] ? header[c] : '');
    const grp = (c) => (group && group[c] ? group[c] : '');
    const base = (fileName || 'data').replace(/\.[^.]+$/, '');
    const out = [];
    const mk = (xc, yc, sc, label) => {
      const xr = cols[xc], yr = cols[yc], sr = sc != null ? cols[sc] : null;
      const xs = [], ys = [], ss = [];
      for (let i = 0; i < xr.length; i++) if (Number.isFinite(xr[i]) && Number.isFinite(yr[i])) { xs.push(xr[i]); ys.push(yr[i]); ss.push(sr ? sr[i] : NaN); }
      if (xs.length < 2) return;
      const hasSigma = sr && ss.some((v) => Number.isFinite(v) && v > 0);
      out.push(SS.makeSpectrum({
        name: label, x: xs, y: ys, sigma: hasSigma ? ss.map((v) => (Number.isFinite(v) && v > 0 ? v : NaN)) : null,
        xUnit: IO.guessXUnit(hdr(xc), xs), yUnit: IO.guessYUnit(hdr(yc), ys),
        meta: Object.assign({ Soubor: fileName, 'Sloupec X': hdr(xc), 'Sloupec Y': hdr(yc) }, meta),
        source: fileName,
      }));
    };
    const sigmaRe = /std|dev|\bsd\b|error|\berr\b|σ|sigma|uncert|nejist|směr/i;
    // dvojice X,Y,X,Y?
    const pairs = ncol >= 4 && ncol % 2 === 0 && (
      (hdr(0) && hdr(0).toLowerCase() === hdr(2).toLowerCase()) ||
      (isMonotonic(cols[0]) && isMonotonic(cols[2]) && !isMonotonic(cols[1]) && !isMonotonic(cols[3]))
    );
    if (pairs) {
      for (let c = 0; c < ncol; c += 2) {
        const nm = grp(c) || grp(c + 1) || (ncol > 2 ? `${base} – ${hdr(c + 1) || (c / 2 + 1)}` : base);
        mk(c, c + 1, null, ncol > 2 && (grp(c) || grp(c + 1)) ? nm : (ncol > 2 ? `${base} (${c / 2 + 1})` : base));
      }
    } else {
      const ycols = [];
      for (let c = 1; c < ncol; c++) {
        if (sigmaRe.test(hdr(c)) && ycols.length) ycols[ycols.length - 1].s = c;
        else ycols.push({ c, s: null });
      }
      ycols.forEach((yc) => {
        let label = base;
        if (ycols.length > 1) label = `${base} – ${grp(yc.c) || hdr(yc.c) || 'sloupec ' + (yc.c + 1)}`;
        mk(0, yc.c, yc.s, label);
      });
    }
    if (!out.length) throw new Error('Nepodařilo se sestavit žádné spektrum.');
    return out;
  };

  // export „hodnota#“ po řádcích (starší převodníky): hlavička N, počet sloupců, pak záznamy [popisek, K× hodnota#]
  const parseHashCols = (text, fileName) => {
    const ln = text.split(/\r\n|\n|\r/).map((q) => q.trim());
    const hashN = ln.filter((q) => /#$/.test(q)).length;
    if (hashN < 20 || hashN < ln.length * 0.4) return null;
    let k = 0; while (k < ln.length && !/^\d+$/.test(ln[k])) k++;
    const N = +ln[k], K = +ln[k + 1];
    if (!(N > 1 && K >= 2 && K < 20)) return null;
    const cols = Array.from({ length: K }, () => []);
    let i = k + 2;
    for (let r = 0; r < N && i < ln.length; r++) {
      if (!/#$/.test(ln[i])) i++; // popisek řádku
      for (let c = 0; c < K; c++, i++) cols[c].push(parseFloat((ln[i] || '').replace(/#$/, '').replace(',', '.')));
    }
    const units = ln.slice(i).filter((q) => /#$/.test(q)).map((q) => q.replace(/#$/, '').trim()).filter((q) => q && isNaN(+q));
    const ok = cols[0].map((v, j) => cols.every((c) => Number.isFinite(c[j])));
    const x = cols[0].filter((_, j) => ok[j]);
    if (x.length < 2) return null;
    const ux = units[0] || '', uy = units[1] || '';
    const xu = /cm/i.test(ux) ? 'cm-1' : /nm/i.test(ux) ? 'nm' : IO.guessXUnit(ux, x);
    const base = (fileName || 'spektrum').replace(/\.[^.]+$/, '');
    return cols.slice(1).map((c, j) => SS.makeSpectrum({
      name: K > 2 ? `${base} (${j + 1})` : base, x, y: c.filter((_, q) => ok[q]), xUnit: xu,
      yUnit: /%T/i.test(uy) ? '%T' : /^T$/i.test(uy) ? 'T' : /^A|abs/i.test(uy) ? 'A' : 'au', meta: { Soubor: fileName }, source: fileName,
    }));
  };

  IO.parseDelimited = (text, fileName) => {
    const hc = parseHashCols(text, fileName); if (hc) return hc;
    const t = IO.textToRows(text);
    if (!t) throw new Error('Nerozpoznaný textový formát.');
    return IO.rowsToSpectra(t.rows, t.decComma, fileName);
  };

  // ---------- JCAMP-DX ----------
  const SQZ = { '@': 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, I: 9, a: -1, b: -2, c: -3, d: -4, e: -5, f: -6, g: -7, h: -8, i: -9 };
  const DIF = { '%': 0, J: 1, K: 2, L: 3, M: 4, N: 5, O: 6, P: 7, Q: 8, R: 9, j: -1, k: -2, l: -3, m: -4, n: -5, o: -6, p: -7, q: -8, r: -9 };
  const DUP = { S: 1, T: 2, U: 3, V: 4, W: 5, X: 6, Y: 7, Z: 8, s: 9 };

  /** Rozloží řádek ASDF na tokeny {t:'abs'|'dif'|'dup'|'nan', v:number}. */
  const tokenizeASDF = (line) => {
    const toks = [];
    if (/^[\s\d.eE+\-,;]*$/.test(line)) { // čisté AFFN
      const parts = line.replace(/([0-9.])([+-])/g, '$1 $2').split(/[\s,;]+/).filter(Boolean);
      for (const p of parts) toks.push({ t: 'abs', v: Number(p) });
      return toks;
    }
    let i = 0; const n = line.length;
    while (i < n) {
      const ch = line[i];
      if (ch === ' ' || ch === '\t' || ch === ',' || ch === ';') { i++; continue; }
      if (ch === '?') { toks.push({ t: 'nan', v: NaN }); i++; continue; }
      let type, first;
      if (ch === '+' || ch === '-' || (ch >= '0' && ch <= '9') || ch === '.') { type = 'abs'; first = ch; }
      else if (ch in SQZ) { type = 'abs'; first = String(SQZ[ch]); }
      else if (ch in DIF) { type = 'dif'; first = String(DIF[ch]); }
      else if (ch in DUP) { type = 'dup'; first = String(DUP[ch]); }
      else { i++; continue; }
      i++;
      let s = first;
      while (i < n && ((line[i] >= '0' && line[i] <= '9') || line[i] === '.')) { s += line[i]; i++; }
      toks.push({ t: type, v: Number(s) });
    }
    return toks;
  };

  const decodeXYdata = (dataLines, ldr) => {
    const xf = Number(ldr.XFACTOR) || 1, yf = Number(ldr.YFACTOR) || 1;
    const ys = []; const lineX = []; const lineCount = [];
    let prevDif = false, last = NaN, lastDiff = 0;
    for (const raw of dataLines) {
      const line = raw.trim();
      if (!line) continue;
      const toks = tokenizeASDF(line);
      if (!toks.length) continue;
      const xv = toks[0].v * xf;
      const vals = []; let lastType = null; let lineDif = false;
      for (let k = 1; k < toks.length; k++) {
        const tk = toks[k];
        if (tk.t === 'abs') { last = tk.v; vals.push(last); lastType = 'abs'; lineDif = false; }
        else if (tk.t === 'nan') { vals.push(NaN); lastType = 'abs'; lineDif = false; }
        else if (tk.t === 'dif') { lastDiff = tk.v; last = last + tk.v; vals.push(last); lastType = 'dif'; lineDif = true; }
        else if (tk.t === 'dup') {
          for (let r = 1; r < tk.v; r++) {
            if (lastType === 'dif') { last = last + lastDiff; vals.push(last); }
            else vals.push(last);
          }
        }
      }
      // kontrolní hodnota Y na začátku řádku po DIF řádku
      if (prevDif && vals.length) vals.shift();
      prevDif = lineDif;
      lineX.push(xv); lineCount.push(vals.length);
      for (const v of vals) ys.push(v * yf);
    }
    const npts = parseInt(ldr.NPOINTS, 10);
    const fx = Number(ldr.FIRSTX), lx = Number(ldr.LASTX);
    let xs;
    if (Number.isFinite(fx) && Number.isFinite(lx) && ys.length > 1) {
      const nn = Number.isFinite(npts) && npts > 1 ? npts : ys.length;
      const dx = (lx - fx) / (nn - 1);
      xs = Array.from({ length: ys.length }, (_, i) => fx + i * dx);
    } else {
      xs = []; const dx = Number(ldr.DELTAX) || (lineX.length > 1 ? (lineX[1] - lineX[0]) / lineCount[0] : 1);
      lineX.forEach((x0, li) => { for (let k = 0; k < lineCount[li]; k++) xs.push(x0 + k * dx); });
    }
    return { x: xs, y: ys };
  };

  const decodeXYpoints = (dataLines, ldr) => {
    const xf = Number(ldr.XFACTOR) || 1, yf = Number(ldr.YFACTOR) || 1;
    const nums = [];
    for (const l of dataLines) {
      const parts = l.split(/[;\s]+/).filter(Boolean);
      for (const p of parts) for (const q of p.split(',')) { if (q.trim() !== '') nums.push(Number(q)); }
    }
    const xs = [], ys = [];
    for (let i = 0; i + 1 < nums.length; i += 2) { xs.push(nums[i] * xf); ys.push(nums[i + 1] * yf); }
    return { x: xs, y: ys };
  };

  const jcampXUnit = (u, x) => {
    u = (u || '').toUpperCase();
    if (/1\/CM|CM-1|CM\^-1|WAVENUMBER/.test(u)) return 'cm-1';
    if (/NANOMET|^NM/.test(u)) return 'nm';
    if (/MICROMET|^UM|µM/.test(u)) return 'um';
    if (/PPM/.test(u)) return 'ppm';
    if (/DEGREE|2THETA/.test(u)) return '2theta';
    if (/SECOND/.test(u)) return 's';
    if (/MINUTE/.test(u)) return 'min';
    if (/^EV|ELECTRON/.test(u)) return 'eV';
    return IO.guessXUnit('', x);
  };
  const jcampYUnit = (u, y) => {
    u = (u || '').toUpperCase();
    const mx = y.length ? M.minmax(y)[1] : 0;
    if (/ABSORB/.test(u)) return 'A';
    if (/TRANSMIT/.test(u)) return mx > 1.5 ? '%T' : 'T';
    if (/REFLECT/.test(u)) return mx > 1.5 ? '%R' : 'R';
    if (/KUBELKA/.test(u)) return 'KM';
    if (/COUNT/.test(u)) return 'counts';
    return 'au';
  };

  IO.parseJCAMP = (text, fileName) => {
    const lines = text.split(/\r\n|\n|\r/);
    const out = [];
    let ldr = {};
    let i = 0;
    while (i < lines.length) {
      const m = lines[i].match(/^\s*##([^=]*)=(.*)$/);
      if (!m) { i++; continue; }
      const key = m[1].trim().toUpperCase().replace(/[\s\-/_]/g, '');
      const val = m[2].replace(/\$\$.*$/, '').trim();
      if (key === 'TITLE') { ldr = { TITLE: val }; i++; continue; }
      if (key === 'DATATABLE') {
        // NTUPLES: bere se jen první stránka (reálná část), další (imaginární) se přeskočí
        const dataLines = []; i++;
        while (i < lines.length && !/^\s*##/.test(lines[i])) { dataLines.push(lines[i].replace(/\$\$.*$/, '')); i++; }
        if (ldr.__ntDone) continue;
        const L = (k) => (ldr[k] || '').split(',').map((q) => q.trim());
        const form = val.replace(/\s/g, '').toUpperCase();
        if (!/^\(X\+\+\(\w\.\.\w\)\)/.test(form)) continue;
        const nl = { XFACTOR: L('FACTOR')[0], YFACTOR: L('FACTOR')[1], FIRSTX: L('FIRST')[0], LASTX: L('LAST')[0], NPOINTS: L('VARDIM')[0] };
        const d = decodeXYdata(dataLines, nl);
        if (d.x.length < 2) continue;
        ldr.__ntDone = true;
        let xu = jcampXUnit(L('UNITS')[0], d.x);
        const sf = Number(ldr.$SF || ldr['.OBSERVEFREQUENCY']), off = Number(ldr.$OFFSET);
        if (/HZ/i.test(L('UNITS')[0]) && sf > 0) {
          const x0 = d.x[0], o = Number.isFinite(off) ? off : x0 / sf;
          d.x = d.x.map((v) => o - (x0 - v) / sf); xu = 'ppm';
        }
        const meta = { Soubor: fileName };
        for (const k of ['TITLE', 'DATATYPE', 'ORIGIN', 'OWNER', 'LONGDATE', '.SOLVENTNAME', '.OBSERVENUCLEUS', '.PULSESEQUENCE']) if (ldr[k]) meta[k.replace(/^\./, '')] = ldr[k];
        out.push(SS.makeSpectrum({ name: ldr.TITLE || (fileName || '').replace(/\.[^.]+$/, ''), x: d.x, y: d.y, xUnit: xu, yUnit: jcampYUnit(L('UNITS')[1], d.y), meta, source: fileName }));
        continue;
      }
      if (key === 'XYDATA' || key === 'PEAKTABLE' || key === 'XYPOINTS') {
        const dataLines = []; i++;
        while (i < lines.length && !/^\s*##/.test(lines[i])) { dataLines.push(lines[i].replace(/\$\$.*$/, '')); i++; }
        const form = val.replace(/\s/g, '').toUpperCase();
        const d = form.startsWith('(X++(Y..Y))') ? decodeXYdata(dataLines, ldr) : decodeXYpoints(dataLines, ldr);
        if (d.x.length >= 2) {
          const meta = { Soubor: fileName };
          for (const k of ['TITLE', 'DATATYPE', 'ORIGIN', 'OWNER', 'DATE', 'SPECTROMETERDATASYSTEM', 'INSTRUMENTALPARAMETERS', 'SAMPLINGPROCEDURE', 'RESOLUTION', 'MOLFORM', 'CASREGISTRYNO', 'STATE', 'PATHLENGTH']) if (ldr[k]) meta[k] = ldr[k];
          const isRaman = /RAMAN/i.test(ldr.DATATYPE || '');
          let xu = jcampXUnit(ldr.XUNITS, d.x);
          if (isRaman && xu === 'cm-1') xu = 'raman';
          out.push(SS.makeSpectrum({
            name: ldr.TITLE || (fileName || '').replace(/\.[^.]+$/, ''),
            x: d.x, y: d.y, xUnit: xu, yUnit: jcampYUnit(ldr.YUNITS, d.y), meta, source: fileName,
          }));
        }
        continue;
      }
      ldr[key] = val; i++;
    }
    if (!out.length) throw new Error('JCAMP-DX: nenalezena data (##XYDATA / ##XYPOINTS / ##PEAKTABLE).');
    return out;
  };

  // ---------- SPC (Thermo/Galactic) ----------
  const SPC_X = { 1: 'cm-1', 2: 'um', 3: 'nm', 4: 's', 5: 'min', 10: 'ppm', 13: 'raman', 14: 'eV', 18: '2theta' };
  const SPC_Y = { 2: 'A', 3: 'KM', 4: 'counts', 10: 'logR', 11: 'au', 12: 'au', 13: 'au', 128: 'T', 129: 'R', 131: 'au' };
  const cstr = (u8, off, len) => { let s = ''; for (let i = 0; i < len; i++) { const c = u8[off + i]; if (!c) break; s += String.fromCharCode(c); } return s.trim(); };

  IO.parseSPC = (buffer, fileName) => {
    const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
    const flags = u8[0], ver = u8[1];
    const base = (fileName || 'spc').replace(/\.[^.]+$/, '');
    if (ver === 0x4D) return parseSPCold(dv, u8, flags, base, fileName);
    if (ver !== 0x4B && ver !== 0x4C) throw new Error('SPC: neznámá verze souboru (0x' + ver.toString(16) + ').');
    const le = ver === 0x4B;
    const TSPREC = flags & 1, TMULTI = flags & 4, TXYXYS = flags & 0x40, TXVALS = flags & 0x80;
    const fexp = dv.getInt8(3);
    const fnpts = dv.getInt32(4, le);
    const ffirst = dv.getFloat64(8, le), flast = dv.getFloat64(16, le);
    const fnsub = Math.max(1, dv.getInt32(24, le));
    const xtype = u8[28], ytype = u8[29];
    const comment = cstr(u8, 88, 130);
    const meta = { Soubor: fileName };
    if (comment) meta['Komentář'] = comment;
    const src = cstr(u8, 45, 9); if (src) meta['Přístroj'] = src;
    const res = cstr(u8, 36, 9); if (res) meta['Rozlišení'] = res;
    const method = cstr(u8, 264, 48); if (method) meta['Metoda'] = method;
    // log blok
    const logoff = dv.getInt32(248, le);
    if (logoff > 0 && logoff + 64 < u8.length) {
      try {
        const txto = dv.getInt32(logoff + 8, le), sizd = dv.getInt32(logoff, le);
        if (txto > 0 && sizd > txto) {
          const txt = new TextDecoder('latin1').decode(u8.subarray(logoff + txto, Math.min(u8.length, logoff + sizd))).replace(/\0+$/, '');
          txt.split(/\r?\n/).forEach((l) => { const k = l.indexOf('='); if (k > 0) meta[l.slice(0, k).trim()] = l.slice(k + 1).trim(); });
        }
      } catch (e) { /* log je nepovinný */ }
    }
    let p = 512;
    let commonX = null;
    if (TXVALS && !TXYXYS) {
      commonX = new Float64Array(fnpts);
      for (let i = 0; i < fnpts; i++) commonX[i] = dv.getFloat32(p + 4 * i, le);
      p += 4 * fnpts;
    }
    const out = [];
    for (let s = 0; s < fnsub; s++) {
      if (p + 32 > u8.length) break;
      const subexp = dv.getInt8(p + 1);
      const subnpts = dv.getInt32(p + 16, le);
      p += 32;
      let n = TXYXYS ? subnpts : fnpts;
      let x;
      if (TXYXYS) { x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = dv.getFloat32(p + 4 * i, le); p += 4 * n; }
      else if (commonX) x = commonX;
      else x = M.linspace(ffirst, flast, n);
      const exp = TMULTI ? subexp : fexp;
      const y = new Float64Array(n);
      if (exp === -128) { for (let i = 0; i < n; i++) y[i] = dv.getFloat32(p + 4 * i, le); p += 4 * n; }
      else if (TSPREC) { const f = Math.pow(2, exp - 16); for (let i = 0; i < n; i++) y[i] = dv.getInt16(p + 2 * i, le) * f; p += 2 * n; }
      else { const f = Math.pow(2, exp - 32); for (let i = 0; i < n; i++) y[i] = dv.getInt32(p + 4 * i, le) * f; p += 4 * n; }
      let yu = SPC_Y[ytype] || 'au';
      if (yu === 'T' && M.minmax(y)[1] > 1.5) yu = '%T';
      if (yu === 'R' && M.minmax(y)[1] > 1.5) yu = '%R';
      out.push(SS.makeSpectrum({
        name: fnsub > 1 ? `${base} (${s + 1})` : base, x, y,
        xUnit: SPC_X[xtype] || IO.guessXUnit('', x), yUnit: yu, meta: Object.assign({}, meta), source: fileName,
      }));
    }
    if (!out.length) throw new Error('SPC: soubor neobsahuje data.');
    return out;
  };
  function parseSPCold(dv, u8, flags, base, fileName) {
    const oexp = dv.getInt16(2, true);
    const n = Math.round(dv.getFloat32(4, true));
    const first = dv.getFloat32(8, true), last = dv.getFloat32(12, true);
    const xtype = u8[16], ytype = u8[17];
    let p = 256 + 32;
    const y = new Float64Array(n);
    if (flags & 1) { const f = Math.pow(2, oexp - 16); for (let i = 0; i < n; i++) y[i] = dv.getInt16(p + 2 * i, true) * f; }
    else {
      const f = Math.pow(2, oexp - 32);
      for (let i = 0; i < n; i++) {
        const q = p + 4 * i; // prohozená slova
        const v = (u8[q + 1] << 24) | (u8[q] << 16) | (u8[q + 3] << 8) | u8[q + 2];
        y[i] = v * f;
      }
    }
    const x = M.linspace(first, last, n);
    return [SS.makeSpectrum({ name: base, x, y, xUnit: SPC_X[xtype] || IO.guessXUnit('', x), yUnit: SPC_Y[ytype] || 'au', meta: { Soubor: fileName, Formát: 'SPC (starý)' }, source: fileName })];
  }

  // ---------- Thermo OMNIC SPA ----------
  const SPA_X = { 1: 'cm-1', 3: 'nm', 4: 'um', 32: 'raman' };
  const SPA_Y = { 17: 'A', 16: '%T', 11: '%R', 12: 'logR', 18: 'KM', 31: 'counts', 15: 'au', 26: 'au', 22: 'au' };
  IO.isSPA = (u8) => u8.length > 600 && String.fromCharCode(...u8.subarray(0, 18)) === 'Spectral Data File';
  IO.parseSPA = (buffer, fileName) => {
    const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
    if (!IO.isSPA(u8)) throw new Error('Není to soubor Thermo OMNIC SPA.');
    const title = cstr(u8, 30, 256) || (fileName || 'spa').replace(/\.[^.]+$/, '');
    let hdr = -1, dataPos = -1, dataLen = 0, histPos = -1, histLen = 0;
    for (let p = 304; p + 16 <= Math.min(u8.length, 304 + 16 * 200); p += 16) {
      const key = u8[p];
      if (key === 0 || key === 1) { if (p > 304) break; else continue; }
      const pos = dv.getUint32(p + 2, true), len = dv.getUint32(p + 6, true);
      if (key === 2 && hdr < 0) hdr = pos;
      else if (key === 3 && dataPos < 0) { dataPos = pos; dataLen = len; }
      else if (key === 27 && histPos < 0) { histPos = pos; histLen = len; }
    }
    if (hdr < 0 || dataPos < 0) throw new Error('SPA: nenalezena hlavička nebo data spektra.');
    const nx = dv.getUint32(hdr + 4, true), xu = u8[hdr + 8], yu = u8[hdr + 12];
    const fx = dv.getFloat32(hdr + 16, true), lx = dv.getFloat32(hdr + 20, true);
    const n = Math.min(nx || Infinity, Math.floor(dataLen / 4), Math.floor((u8.length - dataPos) / 4));
    if (!(n > 1)) throw new Error('SPA: spektrum neobsahuje data.');
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = dv.getFloat32(dataPos + 4 * i, true);
    const x = M.linspace(fx, lx, n);
    const meta = { Soubor: fileName, Formát: 'Thermo OMNIC SPA', Skenů: dv.getUint32(hdr + 36, true) };
    const secs = dv.getUint32(296, true);
    let acqTime = null;
    if (secs > 0) { const d = new Date((secs - 2209075200) * 1000); if (d.getFullYear() > 1980 && d.getFullYear() < 2200) { meta['Datum měření'] = d.toLocaleString('cs-CZ'); acqTime = d.getTime(); } }
    if (histPos > 0) {
      const txt = new TextDecoder('latin1').decode(u8.subarray(histPos, Math.min(u8.length, histPos + histLen))).replace(/\0/g, '');
      txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((l, i) => {
        const m = l.match(/^([^:\d]{1,40}):(.*)$/);
        if (m) meta[m[1].trim()] = m[2].trim(); else meta['Historie ' + (i + 1)] = l;
      });
    }
    let yUnit = SPA_Y[yu] || 'au';
    if (yUnit === '%T' && M.minmax(y)[1] <= 1.5) yUnit = 'T';
    return [SS.makeSpectrum({ name: title, x, y, xUnit: SPA_X[xu] || IO.guessXUnit('', x), yUnit, meta, source: fileName, acqTime })];
  };

  // ---------- Bruker OPUS ----------
  const opusParams = (dv, u8, off, len) => {
    const out = {}; let p = off; const end = Math.min(u8.length, off + len);
    while (p + 8 <= end) {
      const name = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2]).replace(/\0/g, '');
      if (name === 'END' || !name) break;
      const type = dv.getUint16(p + 4, true), size = dv.getUint16(p + 6, true);
      const vp = p + 8;
      let v;
      if (type === 0) v = dv.getInt32(vp, true);
      else if (type === 1) v = dv.getFloat64(vp, true);
      else v = cstr(u8, vp, size * 2);
      out[name] = v;
      p += 8 + size * 2;
    }
    return out;
  };
  IO.parseOPUS = (buffer, fileName) => {
    const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
    if (!(u8[0] === 0x0A && u8[1] === 0x0A && u8[2] === 0xFE && u8[3] === 0xFE)) throw new Error('Není to soubor Bruker OPUS.');
    const dirOff = dv.getInt32(12, true) || 24;
    const nEnt = Math.min(dv.getInt32(20, true) || 0, dv.getInt32(16, true) || 999, 512);
    const blocks = [];
    for (let k = 0; k < nEnt; k++) {
      const p = dirOff + 12 * k;
      if (p + 12 > u8.length) break;
      const dt = u8[p], ch = u8[p + 1], tt = u8[p + 2];
      const len = dv.getInt32(p + 4, true) * 4, off = dv.getInt32(p + 8, true);
      if (off <= 0) continue;
      blocks.push({ dt, ch, tt, len, off });
    }
    const base = (fileName || 'opus').replace(/\.[^.]+$/, '');
    const meta = { Soubor: fileName, Formát: 'Bruker OPUS' };
    const sample = blocks.find((b) => b.dt === 160);
    let sampleName = '';
    if (sample) { const pp = opusParams(dv, u8, sample.off, sample.len); if (pp.SNM) sampleName = pp.SNM; Object.entries(pp).forEach(([k, v]) => { meta['Vzorek ' + k] = v; }); }
    for (const t of [32, 48, 64, 96]) {
      const b = blocks.find((q) => q.dt === t);
      if (b) { const pp = opusParams(dv, u8, b.off, b.len); for (const k of ['INS', 'RES', 'NSS', 'APF', 'BMS', 'DTC', 'SRC', 'LWN', 'DAT', 'TIM']) if (pp[k] !== undefined) meta[k] = pp[k]; }
    }
    const names = { 15: 'AB', 7: { 4: 'ScSm', 8: 'IgSm', 12: 'PhSm' }, 11: { 4: 'ScRf', 8: 'IgRf', 12: 'PhRf' } };
    const found = [];
    for (const b of blocks) {
      const pb = blocks.find((q) => q.dt === b.dt + 16 && q.ch === b.ch && q !== b);
      if (!pb) continue;
      if (b.dt >= 16 && b.dt < 48 && blocks.some((q) => q.dt === b.dt - 16 && q.ch === b.ch)) continue; // je to parametrický blok
      const pp = opusParams(dv, u8, pb.off, pb.len);
      const npt = pp.NPT, fxv = pp.FXV, lxv = pp.LXV;
      if (!(npt > 1) || !Number.isFinite(fxv) || !Number.isFinite(lxv)) continue;
      const n = Math.min(npt, Math.floor(b.len / 4));
      const y = new Float64Array(n);
      const csf = Number.isFinite(pp.CSF) && pp.CSF !== 0 ? pp.CSF : 1;
      const isInt = pp.DPF === 2;
      for (let i = 0; i < n; i++) y[i] = (isInt ? dv.getInt32(b.off + 4 * i, true) : dv.getFloat32(b.off + 4 * i, true)) * csf;
      const x = M.linspace(fxv, lxv, n);
      let label = typeof names[b.dt] === 'string' ? names[b.dt] : (names[b.dt] && names[b.dt][b.ch]) || `blok ${b.dt}/${b.ch}`;
      if (/^(Ig|Ph)/.test(label)) continue; // interferogram/fáze přeskočíme
      const dxu = String(pp.DXU || 'WN');
      const xu = dxu === 'WN' ? 'cm-1' : dxu === 'MI' ? 'um' : dxu === 'MIN' ? 'min' : 'arb';
      let yu = 'au';
      if (label === 'AB') {
        const med = M.median(y), [mn, mx] = M.minmax(y);
        yu = (mx > 5 && mn > -5 && med > 20) ? '%T' : (mn >= 0 && mx <= 1.05 && med > 0.5) ? 'T' : 'A';
      }
      found.push({ label, spec: SS.makeSpectrum({ name: `${sampleName || base}${label === 'AB' ? '' : ' [' + label + ']'}`, x, y, xUnit: xu, yUnit: yu, meta: Object.assign({ Blok: label }, meta), source: fileName }) });
    }
    if (!found.length) throw new Error('OPUS: nenalezen žádný datový blok spektra.');
    found.sort((a, b) => (a.label === 'AB' ? -1 : 0) - (b.label === 'AB' ? -1 : 0));
    const ab = found.filter((f) => f.label === 'AB');
    return (ab.length ? ab : found).map((f) => f.spec);
  };

  // ---------- ZIP + XLSX ----------
  const inflateRaw = async (data) => {
    if (typeof DecompressionStream === 'undefined') throw new Error('Prohlížeč nepodporuje rozbalování (DecompressionStream).');
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([data]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
  IO.unzip = (buffer) => {
    const dv = new DataView(buffer), u8 = new Uint8Array(buffer);
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Poškozený ZIP/XLSX soubor.');
    const cnt = dv.getUint16(e + 10, true), cdo = dv.getUint32(e + 16, true);
    const files = {};
    let p = cdo;
    const td = new TextDecoder('utf-8');
    for (let k = 0; k < cnt; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const lo = dv.getUint32(p + 42, true);
      const name = td.decode(u8.subarray(p + 46, p + 46 + nl));
      files[name] = { method, csize, lo };
      p += 46 + nl + xl + cl;
    }
    return {
      names: Object.keys(files),
      async get(name) {
        const f = files[name]; if (!f) return null;
        const lnl = dv.getUint16(f.lo + 26, true), lxl = dv.getUint16(f.lo + 28, true);
        const s = f.lo + 30 + lnl + lxl;
        const data = u8.subarray(s, s + f.csize);
        const raw = f.method === 0 ? data : await inflateRaw(data);
        return td.decode(raw);
      },
    };
  };
  const xmlDecode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');
  const colIndex = (ref) => { let c = 0; for (const ch of ref.replace(/\d+/g, '')) c = c * 26 + (ch.charCodeAt(0) - 64); return c - 1; };

  IO.parseXLSX = async (buffer, fileName) => {
    const z = IO.unzip(buffer);
    const wb = await z.get('xl/workbook.xml');
    if (!wb) throw new Error('XLSX: chybí workbook.xml (soubory .xls ze starého Excelu nejsou podporovány – uložte jako .xlsx nebo CSV).');
    const rels = (await z.get('xl/_rels/workbook.xml.rels')) || '';
    const relMap = {};
    rels.replace(/<Relationship\b([^>]*)\/?>/g, (_, a) => {
      const id = (a.match(/Id="([^"]+)"/) || [])[1], t = (a.match(/Target="([^"]+)"/) || [])[1];
      if (id && t) relMap[id] = t.replace(/^\/?xl\//, '').replace(/^\//, '');
      return '';
    });
    const sheets = [];
    wb.replace(/<sheet\b([^>]*)\/?>/g, (_, a) => {
      const nm = xmlDecode((a.match(/name="([^"]*)"/) || [])[1] || 'List');
      const rid = (a.match(/r:id="([^"]+)"/) || a.match(/\bid="([^"]+)"/) || [])[1];
      sheets.push({ name: nm, path: 'xl/' + (relMap[rid] || 'worksheets/sheet' + (sheets.length + 1) + '.xml') });
      return '';
    });
    const ssXml = (await z.get('xl/sharedStrings.xml')) || '';
    const shared = [];
    ssXml.replace(/<si>([\s\S]*?)<\/si>/g, (_, inner) => {
      let s = ''; inner.replace(/<t\b[^>]*>([\s\S]*?)<\/t>/g, (__, t) => { s += t; return ''; });
      shared.push(xmlDecode(s)); return '';
    });
    const out = [];
    const base = (fileName || 'excel').replace(/\.[^.]+$/, '');
    for (const sh of sheets) {
      const xml = await z.get(sh.path);
      if (!xml) continue;
      const rows = [];
      xml.replace(/<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g, (whole, inner) => {
        const r = [];
        if (inner) inner.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (_, attrs, body) => {
          const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1];
          const t = (attrs.match(/t="([^"]+)"/) || [])[1];
          let v = '';
          if (body) {
            const vm = body.match(/<v>([\s\S]*?)<\/v>/);
            if (t === 's' && vm) v = shared[+vm[1]] || '';
            else if (t === 'inlineStr') { const tm = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/); v = tm ? xmlDecode(tm[1]) : ''; }
            else if (vm) v = xmlDecode(vm[1]);
          }
          const ci = ref ? colIndex(ref) : r.length;
          while (r.length < ci) r.push('');
          r[ci] = String(v).trim();
          return '';
        });
        while (r.length && r[r.length - 1] === '') r.pop();
        rows.push(r);
        return '';
      });
      try {
        const sp = IO.rowsToSpectra(rows, false, sheets.length > 1 ? `${base} – ${sh.name}` : fileName);
        sp.forEach((s) => out.push(s));
      } catch (e) { /* list bez dat */ }
    }
    if (!out.length) throw new Error('XLSX: v žádném listu nebyla nalezena číselná data.');
    return out;
  };

  // ---------- hlavní vstup ----------
  /** Načte soubor (File nebo {name, buffer}) → Promise<Spectrum[]>. Projekt vrací {project}. */
  IO.loadBuffer = async (name, buffer) => {
    const ext = (name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
    const u8 = new Uint8Array(buffer);
    if (u8[0] === 0x0A && u8[1] === 0x0A && u8[2] === 0xFE && u8[3] === 0xFE) return IO.parseOPUS(buffer, name);
    if (IO.isSPA(u8)) return IO.parseSPA(buffer, name);
    if (ext === 'spg') throw new Error('Skupiny OMNIC (.spg) zatím nejsou podporovány – uložte spektra jednotlivě jako .spa.');
    if (ext === 'spc' || ((u8[1] === 0x4B || u8[1] === 0x4D) && buffer.byteLength >= 512 && !/^(csv|txt|dat|jdx|dx|jcamp|json)$/.test(ext))) {
      try { return IO.parseSPC(buffer, name); } catch (e) { if (ext === 'spc') throw e; }
    }
    if (ext === 'xlsx' || ext === 'xlsm' || (u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 3)) return await IO.parseXLSX(buffer, name);
    if (ext === 'xls') throw new Error('Starý formát .xls není podporován – v Excelu uložte jako .xlsx nebo CSV.');
    const text = IO.decodeText(buffer);
    if (ext === 'json' || /^\s*\{/.test(text)) {
      const obj = JSON.parse(text);
      if (obj && obj.format === 'spektra-project') return { project: obj };
      return IO.parseJSONSpectrum(obj, name);
    }
    if (/^\s*##\s*TITLE\s*=/im.test(text.slice(0, 5000)) || ext === 'jdx' || ext === 'dx' || ext === 'jcamp') return IO.parseJCAMP(text, name);
    return IO.parseDelimited(text, name);
  };
  IO.parseJSONSpectrum = (data, name) => {
    let x, y;
    if (Array.isArray(data)) {
      if (Array.isArray(data[0])) { x = data.map((d) => +d[0]); y = data.map((d) => +d[1]); }
      else { x = data.map((d) => +d.x); y = data.map((d) => +d.y); }
    } else if (data && data.x && data.y) { x = data.x.map(Number); y = data.y.map(Number); }
    else throw new Error('JSON: nepodporovaná struktura (očekáváno {x:[],y:[]} nebo [[x,y],…]).');
    return [SS.makeSpectrum({ name: (data.name || name || 'json').replace(/\.[^.]+$/, ''), x, y, xUnit: IO.guessXUnit(data.xUnit || '', x), yUnit: IO.guessYUnit(data.yUnit || '', y), meta: { Soubor: name }, source: name })];
  };

  // ---------- export ----------
  const numOut = (v, dec, digits = 8) => {
    if (!Number.isFinite(v)) return '';
    let s = Number(v.toPrecision(digits)).toString();
    if (dec === ',') s = s.replace('.', ',');
    return s;
  };
  /** CSV jednoho nebo více spekter. Stejná osa X → sdílený sloupec, jinak dvojice sloupců. */
  IO.exportCSV = (specs, opt = {}) => {
    const delim = opt.delim || (opt.dec === ',' ? ';' : ',');
    const dec = opt.dec || '.';
    const U = SS.units;
    const lines = [];
    const sameX = specs.length > 1 && specs.every((s) => s.x.length === specs[0].x.length && s.x.every((v, i) => Math.abs(v - specs[0].x[i]) < 1e-9 * Math.max(1, Math.abs(v))));
    const xl = (s) => (U.x[s.xUnit] || U.x.arb).en;
    if (specs.length === 1 || sameX) {
      lines.push([xl(specs[0]), ...specs.map((s) => s.name)].join(delim));
      for (let i = 0; i < specs[0].x.length; i++) lines.push([numOut(specs[0].x[i], dec), ...specs.map((s) => numOut(s.y[i], dec))].join(delim));
    } else {
      lines.push(specs.map((s) => `${xl(s)} [${s.name}]${delim}${s.name}`).join(delim));
      const n = Math.max(...specs.map((s) => s.x.length));
      for (let i = 0; i < n; i++) lines.push(specs.map((s) => (i < s.x.length ? numOut(s.x[i], dec) + delim + numOut(s.y[i], dec) : delim)).join(delim));
    }
    return lines.join('\r\n') + '\r\n';
  };
  /** JCAMP-DX 5.01 (AFFN). */
  IO.exportJCAMP = (s) => {
    const xu = { 'cm-1': '1/CM', raman: '1/CM', nm: 'NANOMETERS', um: 'MICROMETERS', ppm: 'PPM', '2theta': 'DEGREES', s: 'SECONDS', min: 'MINUTES', eV: 'EV' }[s.xUnit] || 'ARBITRARY UNITS';
    const yu = { A: 'ABSORBANCE', T: 'TRANSMITTANCE', '%T': 'TRANSMITTANCE', R: 'REFLECTANCE', '%R': 'REFLECTANCE', KM: 'KUBELKA-MUNK', counts: 'COUNTS' }[s.yUnit] || 'ARBITRARY UNITS';
    const dtype = s.xUnit === 'raman' ? 'RAMAN SPECTRUM' : s.xUnit === 'cm-1' ? 'INFRARED SPECTRUM' : (s.xUnit === 'nm' ? 'UV/VIS SPECTRUM' : 'UNKNOWN');
    const n = s.x.length;
    const L = [`##TITLE=${s.name}`, '##JCAMP-DX=5.01', `##DATA TYPE=${dtype}`, '##ORIGIN=Spektra', '##OWNER=', `##XUNITS=${xu}`, `##YUNITS=${yu}`, '##XFACTOR=1', '##YFACTOR=1',
      `##FIRSTX=${s.x[0]}`, `##LASTX=${s.x[n - 1]}`, `##NPOINTS=${n}`, `##FIRSTY=${s.y[0]}`];
    let even = true; const dx = (s.x[n - 1] - s.x[0]) / (n - 1);
    for (let i = 1; i < n; i++) if (Math.abs(s.x[i] - s.x[i - 1] - dx) > Math.abs(dx) * 1e-4) { even = false; break; }
    if (even) {
      L.push(`##DELTAX=${dx}`, '##XYDATA=(X++(Y..Y))');
      for (let i = 0; i < n; i += 8) {
        const ys = []; for (let k = i; k < Math.min(n, i + 8); k++) ys.push(Number(s.y[k].toPrecision(8)));
        L.push(`${Number(s.x[i].toPrecision(10))} ${ys.join(' ')}`);
      }
    } else {
      L.push('##XYPOINTS=(XY..XY)');
      for (let i = 0; i < n; i++) L.push(`${Number(s.x[i].toPrecision(10))}, ${Number(s.y[i].toPrecision(8))}`);
    }
    L.push('##END=');
    return L.join('\r\n') + '\r\n';
  };

  // projekt
  IO.serializeSpectrum = (s) => ({
    id: s.id, name: s.name, x: Array.from(s.x), y: Array.from(s.y), sigma: s.sigma ? Array.from(s.sigma) : null,
    xUnit: s.xUnit, yUnit: s.yUnit, color: s.color, lineWidth: s.lineWidth, visible: s.visible, meta: s.meta, history: s.history, steps: s.steps || [], histBase: s.histBase ?? null, peaks: s.peaks, source: s.source, acqTime: s.acqTime ?? null, seriesX: s.seriesX ?? null,
    original: s.original ? { x: Array.from(s.original.x), y: Array.from(s.original.y), xUnit: s.original.xUnit, yUnit: s.original.yUnit } : null,
  });
  IO.deserializeSpectrum = (o) => SS.makeSpectrum(Object.assign({}, o, {
    original: o.original ? { x: Float64Array.from(o.original.x), y: Float64Array.from(o.original.y), xUnit: o.original.xUnit, yUnit: o.original.yUnit } : null,
  }));

  IO.acceptList = '.spa,.csv,.txt,.dat,.dpt,.prn,.asc,.xy,.tsv,.jdx,.dx,.jcamp,.spc,.xlsx,.xlsm,.json,.0,.1,.2,.3,.4,.5,.6,.7,.8,.9';
})(typeof window !== 'undefined' ? window : globalThis);
