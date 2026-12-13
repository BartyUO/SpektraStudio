/* Spektra – vykreslování grafu (Canvas + SVG export) a interakce myší. */
(function (G) {
  'use strict';
  const SS = G.SS = G.SS || {};
  const M = SS.math;

  // ======================= BACKENDY =======================
  let _measureCtx = null;
  const measureText = (s, size, family, weight) => {
    if (!_measureCtx) _measureCtx = document.createElement('canvas').getContext('2d');
    _measureCtx.font = `${weight || 'normal'} ${size}px ${family}`;
    return _measureCtx.measureText(s).width;
  };
  const dashArr = (d, w) => (d === 'dash' ? [6 * w, 4 * w] : d === 'dot' ? [1.2 * w, 3 * w] : d === 'dashdot' ? [6 * w, 3 * w, 1.2 * w, 3 * w] : []);

  // ---- SVG obrázky (molekuly) pro plátno: mezipaměť načtených Image ----
  const svgDataUrl = (svg) => 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
  const imgCache = new Map();
  function svgImage(img) {
    let im = imgCache.get(img.key);
    if (!im) {
      if (typeof Image === 'undefined') return null;
      im = new Image();
      im.onload = () => { if (SS.plotInstance) SS.plotInstance.render(); };
      im.src = svgDataUrl(img.svg);
      if (imgCache.size > 60) imgCache.delete(imgCache.keys().next().value);
      imgCache.set(img.key, im);
    }
    return im;
  }
  /** Počká, až se načtou všechny rozpracované obrázky (export PNG). */
  SS.waitImages = () => Promise.all(Array.from(imgCache.values()).filter((im) => !im.complete).map((im) => new Promise((r) => { im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true }); setTimeout(r, 3000); })));
  SS.svgImageReady = (img) => { const im = svgImage(img); return !!(im && im.complete && im.naturalWidth); };
  class CanvasBackend {
    constructor(ctx) { this.ctx = ctx; }
    clip(x, y, w, h) { const c = this.ctx; c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); }
    unclip() { this.ctx.restore(); }
    path(pts, o) {
      const c = this.ctx; if (pts.length < 2) return;
      c.save();
      c.beginPath(); c.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
      if (o.close) c.closePath();
      if (o.alpha != null) c.globalAlpha = o.alpha;
      if (o.fill) { c.fillStyle = o.fill; c.fill(); }
      if (o.stroke) {
        c.globalAlpha = o.strokeAlpha != null ? o.strokeAlpha : 1;
        c.strokeStyle = o.stroke; c.lineWidth = o.width || 1; c.lineJoin = 'round'; c.lineCap = 'round';
        c.setLineDash(dashArr(o.dash, o.width || 1)); c.stroke();
      }
      c.restore();
    }
    line(x1, y1, x2, y2, o) { this.path([x1, y1, x2, y2], o); }
    rect(x, y, w, h, o) {
      const c = this.ctx; c.save();
      if (o.fill) { c.globalAlpha = o.alpha != null ? o.alpha : 1; c.fillStyle = o.fill; c.fillRect(x, y, w, h); }
      if (o.stroke) { c.globalAlpha = 1; c.strokeStyle = o.stroke; c.lineWidth = o.width || 1; c.setLineDash(dashArr(o.dash, o.width || 1)); c.strokeRect(x, y, w, h); }
      c.restore();
    }
    /** SVG obrázek (molekula). img = {svg, key}; na plátně se kreslí z mezipaměti (po načtení se graf překreslí). */
    image(img, x, y, w, h) {
      const im = svgImage(img);
      if (im && im.complete && im.naturalWidth) this.ctx.drawImage(im, x, y, w, h);
    }
    circle(x, y, r, o) {
      const c = this.ctx; c.save(); c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI);
      if (o.fill) { c.fillStyle = o.fill; c.fill(); }
      if (o.stroke) { c.strokeStyle = o.stroke; c.lineWidth = o.width || 1; c.stroke(); }
      c.restore();
    }
    text(s, x, y, o) {
      const c = this.ctx; c.save();
      c.font = `${o.italic ? 'italic ' : ''}${o.weight || 'normal'} ${o.size}px ${o.family}`;
      c.fillStyle = o.color || '#000';
      c.textAlign = o.align || 'left';
      c.textBaseline = o.baseline || 'alphabetic';
      if (o.rotate) { c.translate(x, y); c.rotate(o.rotate * Math.PI / 180); c.fillText(s, 0, 0); }
      else c.fillText(s, x, y);
      c.restore();
    }
    measure(s, size, family, weight) { this.ctx.font = `${weight || 'normal'} ${size}px ${family}`; return this.ctx.measureText(s).width; }
  }

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const f2 = (v) => (Math.round(v * 100) / 100).toString();
  class SvgBackend {
    constructor(w, h) { this.w = w; this.h = h; this.out = []; this.clipId = 0; this.stack = []; }
    clip(x, y, w, h) { const id = 'c' + (++this.clipId); this.out.push(`<clipPath id="${id}"><rect x="${f2(x)}" y="${f2(y)}" width="${f2(w)}" height="${f2(h)}"/></clipPath><g clip-path="url(#${id})">`); }
    unclip() { this.out.push('</g>'); }
    style(o) {
      let s = '';
      s += o.fill ? `fill="${o.fill}"` : 'fill="none"';
      if (o.alpha != null && o.fill) s += ` fill-opacity="${o.alpha}"`;
      if (o.stroke) {
        s += ` stroke="${o.stroke}" stroke-width="${f2(o.width || 1)}" stroke-linejoin="round" stroke-linecap="round"`;
        const d = dashArr(o.dash, o.width || 1); if (d.length) s += ` stroke-dasharray="${d.map(f2).join(' ')}"`;
        if (o.strokeAlpha != null) s += ` stroke-opacity="${o.strokeAlpha}"`;
      }
      return s;
    }
    path(pts, o) {
      if (pts.length < 2) return;
      let d = 'M' + f2(pts[0]) + ' ' + f2(pts[1]);
      for (let i = 2; i < pts.length; i += 2) d += 'L' + f2(pts[i]) + ' ' + f2(pts[i + 1]);
      if (o.close) d += 'Z';
      this.out.push(`<path d="${d}" ${this.style(o)}/>`);
    }
    line(x1, y1, x2, y2, o) { this.path([x1, y1, x2, y2], o); }
    rect(x, y, w, h, o) { this.out.push(`<rect x="${f2(x)}" y="${f2(y)}" width="${f2(w)}" height="${f2(h)}" ${this.style(o)}/>`); }
    circle(x, y, r, o) { this.out.push(`<circle cx="${f2(x)}" cy="${f2(y)}" r="${f2(r)}" ${this.style(o)}/>`); }
    image(img, x, y, w, h) { this.out.push(`<image x="${f2(x)}" y="${f2(y)}" width="${f2(w)}" height="${f2(h)}" preserveAspectRatio="none" href="${svgDataUrl(img.svg)}"/>`); }
    text(s, x, y, o) {
      const anchor = o.align === 'center' ? 'middle' : o.align === 'right' ? 'end' : 'start';
      const base = o.baseline === 'middle' ? 'central' : o.baseline === 'top' ? 'hanging' : o.baseline === 'bottom' ? 'text-after-edge' : 'auto';
      const tr = o.rotate ? ` transform="rotate(${o.rotate} ${f2(x)} ${f2(y)})"` : '';
      this.out.push(`<text x="${f2(x)}" y="${f2(y)}" font-family="${esc(o.family)}" font-size="${f2(o.size)}"${o.weight && o.weight !== 'normal' ? ` font-weight="${o.weight}"` : ''}${o.italic ? ' font-style="italic"' : ''} fill="${o.color || '#000'}" text-anchor="${anchor}" dominant-baseline="${base}"${tr}>${esc(s)}</text>`);
    }
    measure(s, size, family, weight) { return measureText(s, size, family, weight); }
    toString(wcm, hcm) {
      const sz = wcm ? `width="${wcm}cm" height="${hcm}cm"` : `width="${this.w}" height="${this.h}"`;
      return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${sz} viewBox="0 0 ${f2(this.w)} ${f2(this.h)}">\n<rect width="100%" height="100%" fill="#fff"/>\n${this.out.join('\n')}\n</svg>\n`;
    }
  }
  SS.CanvasBackend = CanvasBackend; SS.SvgBackend = SvgBackend;

  // ======================= PLOT =======================
  class Plot {
    constructor(canvas, app) {
      this.canvas = canvas; this.app = app;
      this.view = null; this.history = [];
      this.lay = null; this.hover = null; this.drag = null; this.measure = null; this.selBox = null; this.rangeSel = null;
      this.spaceDown = false;
      this._bind();
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.render()).observe(canvas.parentElement);
    }
    get st() { return this.app.state.settings; }
    specs() { return this.app.state.spectra.filter((s) => s.visible); }
    active() { return this.app.activeSpectrum(); }
    /** Spektrum, podle kterého se popisují osy: aktivní, pokud je zobrazené, jinak první zobrazené. */
    unitRef() { const a = this.active(); if (a && a.visible) return a; return this.specs().find((q) => q.visible) || a; }

    // ---------- transformace zobrazení ----------
    transformOf(spec) {
      const st = this.st;
      const vis = this.specs();
      let a = 1, b = 0;
      if (st.normDisplay) { const [mn, mx] = M.minmax(spec.y); const m = Math.max(Math.abs(mn), Math.abs(mx)); a = m ? 1 / m : 1; }
      if (st.viewMode === 'stack') {
        const idx = vis.indexOf(spec);
        if (idx >= 0) {
          let maxR = 0;
          vis.forEach((s) => { const [mn, mx] = M.minmax(s.y); let aa = 1; if (st.normDisplay) { const m = Math.max(Math.abs(mn), Math.abs(mx)); aa = m ? 1 / m : 1; } maxR = Math.max(maxR, (mx - mn) * aa); });
          const k = st.stackReverse ? vis.length - 1 - idx : idx;
          b = k * maxR * (st.stackGap != null ? st.stackGap : 0.5);
        }
      }
      return { a, b };
    }
    reverseX() {
      const st = this.st;
      if (st.reverseX === 'on') return true;
      if (st.reverseX === 'off') return false;
      const a = this.unitRef();
      return a ? !!(SS.units.x[a.xUnit] || {}).reverse : false;
    }

    // ---------- rozsahy ----------
    dataBounds(xrange) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const s of this.specs()) {
        if (!s.x.length) continue;
        x0 = Math.min(x0, s.x[0]); x1 = Math.max(x1, s.x[s.x.length - 1]);
        const { a, b } = this.transformOf(s);
        let i0 = 0, i1 = s.x.length;
        if (xrange) [i0, i1] = M.rangeIdx(s.x, xrange[0], xrange[1]);
        if (i1 <= i0) continue;
        const [mn, mx] = M.minmax(s.y, i0, i1);
        const v1 = a * mn + b, v2 = a * mx + b;
        y0 = Math.min(y0, v1, v2); y1 = Math.max(y1, v1, v2);
      }
      if (!Number.isFinite(x0)) return null;
      return { x0, x1, y0, y1 };
    }
    autoscale(keepHistory = true) {
      const b = this.dataBounds();
      if (!b) { this.view = { xmin: 0, xmax: 1, ymin: 0, ymax: 1 }; this.render(); return; }
      if (keepHistory && this.view) this.history.push({ ...this.view });
      const py = (b.y1 - b.y0) * 0.05 || Math.abs(b.y1) * 0.1 || 1;
      const [padLo, padHi] = this.labelPad();
      this.view = { xmin: b.x0, xmax: b.x1 === b.x0 ? b.x0 + 1 : b.x1, ymin: b.y0 - py - padLo * (b.y1 - b.y0), ymax: b.y1 + py + padHi * (b.y1 - b.y0) };
      this.render();
    }
    /** Rezerva (podíl rozsahu) pro popisky píků dole/nahoře. */
    labelPad() {
      if (!this.st.showPeakLabels) return [0, 0];
      let lo = 0, hi = 0;
      const extra = this.st.peakVertical ? 0.2 : 0.09;
      for (const s of this.specs()) {
        if (!s.peaks || !s.peaks.length) continue;
        const flip = this.transformOf(s).a < 0;
        if (SS.isDipUnit(s.yUnit) !== flip) lo = extra; else hi = extra;
      }
      return [lo, hi];
    }
    autoscaleY() {
      if (!this.view) return this.autoscale();
      const b = this.dataBounds([this.view.xmin, this.view.xmax]);
      if (!b) return;
      const py = (b.y1 - b.y0) * 0.05 || 1;
      const [padLo, padHi] = this.labelPad();
      this.view.ymin = b.y0 - py - padLo * (b.y1 - b.y0); this.view.ymax = b.y1 + py + padHi * (b.y1 - b.y0);
      this.render();
    }
    setView(v, push = true) {
      v = { xmin: Math.min(v.xmin, v.xmax), xmax: Math.max(v.xmin, v.xmax), ymin: Math.min(v.ymin, v.ymax), ymax: Math.max(v.ymin, v.ymax) };
      if (push && this.view) this.history.push({ ...this.view }); this.view = v; if (this.history.length > 100) this.history.shift(); this.render(); }
    zoomBack() { if (this.history.length) { this.view = this.history.pop(); this.render(); } else this.autoscale(false); }

    // ---------- souřadnice ----------
    mapper(lay, view) {
      const rev = this.reverseX();
      const sx = (x) => lay.L + (rev ? (view.xmax - x) : (x - view.xmin)) / (view.xmax - view.xmin) * lay.W;
      const sy = (y) => lay.T + (view.ymax - y) / (view.ymax - view.ymin) * lay.H;
      const ix = (px) => (rev ? view.xmax - (px - lay.L) / lay.W * (view.xmax - view.xmin) : view.xmin + (px - lay.L) / lay.W * (view.xmax - view.xmin));
      const iy = (py) => view.ymax - (py - lay.T) / lay.H * (view.ymax - view.ymin);
      return { sx, sy, ix, iy, rev };
    }

    fmtTick(v, dec) {
      let s = Math.abs(v) < 1e-12 ? (0).toFixed(dec) : v.toFixed(dec);
      if (this.st.decimalComma) s = s.replace('.', ',');
      return s.replace(/^-/, '−');
    }
    fmtNum(v, dec) { if (!Number.isFinite(v)) return '–'; let s = v.toFixed(dec); if (this.st.decimalComma) s = s.replace('.', ','); return s.replace(/^-/, '−'); }

    xLabel() {
      const st = this.st;
      if (st.xLabel) return st.xLabel;
      const a = this.unitRef();
      const u = SS.units.x[a ? a.xUnit : 'arb'] || SS.units.x.arb;
      return u[st.lang] || u.cs;
    }
    yLabel() {
      const st = this.st;
      if (st.yLabel) return st.yLabel;
      const a = this.unitRef();
      if (st.normDisplay) return st.lang === 'en' ? 'Normalized intensity' : 'Normalizovaná intenzita';
      const u = SS.units.y[a ? a.yUnit : 'au'] || SS.units.y.au;
      return u[st.lang] || u.cs;
    }
    residualVisible() { const f = this.app.state.fit; return !!(this.st.showResidual && f && f.result && f.specId && this.app.getSpectrum(f.specId) && this.app.getSpectrum(f.specId).visible); }

    // ---------- vykreslení ----------
    render() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = null; this._renderNow(); });
    }
    _renderNow() {
      const cv = this.canvas, parent = cv.parentElement;
      const w = parent.clientWidth, h = parent.clientHeight;
      if (w < 10 || h < 10) return;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!this.app.state.spectra.length) { this.lay = null; this.view = null; this.history = []; return; }
      if (!this.view) { const b = this.dataBounds(); if (b) { this.autoscale(false); return; } }
      try { this.lay = this.draw(new CanvasBackend(ctx), w, h, { screen: true }); }
      catch (e) {
        console.error(e);
        cv.width = cv.width; // reset stavu kontextu (clip/transformace)
        const c2 = cv.getContext('2d'); c2.setTransform(dpr, 0, 0, dpr, 0, 0);
        c2.fillStyle = '#b3261e'; c2.font = '14px sans-serif'; c2.fillText('Chyba vykreslení: ' + e.message, 20, 30);
      }
    }

    /** Hlavní kreslicí funkce – společná pro obrazovku i export. */
    draw(be, w, h, opt = {}) {
      const st = this.st, app = this.app;
      const pt = 96 / 72;
      const fs = st.fontSize * pt, ff = st.fontFamily;
      const tfs = fs * 0.92;
      const view = this.view || { xmin: 0, xmax: 1, ymin: 0, ymax: 1 };
      const lw = st.lineWidth;
      be.rect(0, 0, w, h, { fill: '#ffffff' });
      const specs = this.specs();
      const showRes = this.residualVisible();
      const title = st.title || '';
      // svislé dílky
      const T = (title ? fs * 1.25 + 14 : 0) + Math.max(10, fs * 0.6);
      const B = (st.showXTickLabels ? tfs * 1.5 : 0) + fs * 1.5 + 10;
      const R = Math.max(14, fs);
      const plotH = Math.max(40, h - T - B);
      const mainH = showRes ? plotH * 0.74 : plotH;
      const yt = M.ticks(view.ymin, view.ymax, Math.max(3, Math.round(mainH / (fs * 4.2))));
      const ydec = M.decimalsFor(yt.step);
      let maxw = 0;
      if (st.showYTickLabels) for (const t of yt.ticks) maxw = Math.max(maxw, be.measure(this.fmtTick(t, ydec), tfs, ff));
      let resT = null;
      const fit = app.state.fit;
      if (showRes) {
        const r = fit.result.resid; let m = 0; for (let i = 0; i < r.length; i++) m = Math.max(m, Math.abs(r[i]));
        m = m * 1.15 || 1;
        resT = { ymin: -m, ymax: m };
        resT.ticks = M.ticks(-m, m, 3); resT.dec = M.decimalsFor(resT.ticks.step);
        for (const t of resT.ticks.ticks) maxw = Math.max(maxw, be.measure(this.fmtTick(t, resT.dec), tfs, ff));
      }
      const L = maxw + (st.showYLabel ? fs * 1.5 : 0) + 14;
      const lay = { L, T, W: Math.max(40, w - L - R), H: mainH, w, h, fs, ff };
      const mp = this.mapper(lay, view);
      const { sx, sy } = mp;
      lay.mp = mp;
      const xt = M.ticks(view.xmin, view.xmax, Math.max(3, Math.round(lay.W / (fs * 6.5))));
      const xdec = M.decimalsFor(xt.step);
      const tickLen = fs * 0.45, minorLen = fs * 0.25, inside = st.ticksInside;
      const axisColor = '#222';

      // mřížka
      if (st.grid) {
        for (const t of xt.ticks) { const X = sx(t); be.line(X, lay.T, X, lay.T + lay.H, { stroke: '#e6e9ef', width: 1 }); }
        for (const t of yt.ticks) { const Y = sy(t); be.line(lay.L, Y, lay.L + lay.W, Y, { stroke: '#e6e9ef', width: 1 }); }
      }

      be.clip(lay.L, lay.T, lay.W, lay.H);
      // fit – rozsah
      const fr = fit && (fit.range || (fit.model && fit.model.range));
      if (fit && fit.specId && fr && opt.screen && app.state.tool === 'fit') {
        const a = sx(fr[0]), b = sx(fr[1]);
        be.rect(Math.min(a, b), lay.T, Math.abs(b - a), lay.H, { fill: '#fff3cd', alpha: 0.45 });
      }
      // vybraná oblast (Úpravy → Rozsah)
      if (app.preview && app.preview.band && opt.screen) {
        const a = sx(app.preview.band[0]), b = sx(app.preview.band[1]);
        be.rect(Math.min(a, b), lay.T, Math.abs(b - a), lay.H, { fill: '#e74c3c', alpha: 0.12 });
        be.line(a, lay.T, a, lay.T + lay.H, { stroke: '#c0392b', width: 1, dash: 'dash' });
        be.line(b, lay.T, b, lay.T + lay.H, { stroke: '#c0392b', width: 1, dash: 'dash' });
        if (app.preview.band2) { const c = sx(app.preview.band2[0]), d = sx(app.preview.band2[1]); be.rect(Math.min(c, d), lay.T, Math.abs(d - c), lay.H, { fill: '#2e8b57', alpha: 0.12 }); }
      }
      // integrály – stínování
      for (const ig of app.state.integrals) {
        const s = app.getSpectrum(ig.specId); if (!s || !s.visible) continue;
        const { a, b } = this.transformOf(s);
        const [i0, i1] = M.rangeIdx(s.x, ig.a, ig.b);
        const ya = M.interpAt(s.x, s.y, ig.a), yb = M.interpAt(s.x, s.y, ig.b);
        const pts = [sx(ig.a), sy(a * ya + b)];
        for (let i = i0; i < i1; i++) pts.push(sx(s.x[i]), sy(a * s.y[i] + b));
        pts.push(sx(ig.b), sy(a * yb + b));
        if (ig.baseline === 'linear') pts.push(sx(ig.b), sy(a * yb + b), sx(ig.a), sy(a * ya + b));
        else pts.push(sx(ig.b), sy(b), sx(ig.a), sy(b));
        be.path(pts, { fill: this.colorOf(s), alpha: 0.18, close: true });
      }
      // spektra
      specs.forEach((s) => this.drawSpectrum(be, s, lay, view, lw));
      // náhled zpracování
      const pv = app.preview;
      if (pv && pv.lines) {
        for (const ln of pv.lines) {
          const s = app.getSpectrum(ln.specId); if (!s || !s.visible) continue;
          const tr = ln.raw ? { a: 1, b: 0 } : this.transformOf(s);
          this.drawXY(be, ln.x, ln.y, lay, view, { stroke: ln.color || '#d00', width: ln.width || lw, dash: ln.dash }, tr);
        }
      }
      // stín z lišty receptu (stav před krokem) – jen na obrazovce
      const gh = app.ghost;
      if (gh && opt.screen) { const s = app.getSpectrum(gh.specId); if (s && s.visible) this.drawXY(be, gh.x, gh.y, lay, view, { stroke: '#8a94a6', width: 1.3, dash: 'dash' }, this.transformOf(s)); }
      // hladina pro hledání píků (jen na obrazovce)
      const pl = app.peakLevel;
      if (pl && opt.screen) { const s = app.getSpectrum(pl.specId); if (s && s.visible) {
        const tr = this.transformOf(s); this.drawXY(be, pl.x, pl.y, lay, view, { stroke: '#e67e22', width: 1.4, dash: 'dash' }, tr);
        const { sx, sy, ix } = this.mapper(lay, view); const j = M.nearestIndex(pl.x, ix(lay.L + 8));
        be.text(`hladina ${pl.pct.toFixed(1)} %`, lay.L + 6, Math.max(lay.T + 12, Math.min(lay.T + lay.H - 4, sy(tr.a * pl.y[j] + tr.b) - 4)), { size: 11, family: 'Segoe UI, Arial, sans-serif', color: '#e67e22', align: 'left', baseline: 'bottom' });
      } }
      // fit křivky
      if (fit && fit.specId) this.drawFit(be, lay, view, opt);
      // popisky píků
      if (st.showPeakLabels) this.drawPeakLabels(be, lay, view, specs); else this.peakLabelEnds = new Map();
      // struktury molekul
      if (SS.drawMolecules) SS.drawMolecules(this, be, lay, opt);
      // integrály – popisky
      for (const ig of app.state.integrals) {
        const s = app.getSpectrum(ig.specId); if (!s || !s.visible || !st.showIntegralLabels) continue;
        const { a, b } = this.transformOf(s);
        const xm = (ig.a + ig.b) / 2;
        const ym = M.interpAt(s.x, s.y, xm);
        const area = SS.proc.integrate(s.x, s.y, ig.a, ig.b, ig.baseline).area;
        if (!Number.isFinite(area)) continue;
        be.text(this.fmtNum(area, area !== 0 ? M.clamp(3 - Math.floor(Math.log10(Math.abs(area))), 0, 8) : 2), sx(xm), sy(a * ym + b) - fs * 0.5, { size: tfs * 0.9, family: ff, color: this.colorOf(s), align: 'center', baseline: 'bottom' });
      }
      // kotevní body baseline
      if (pv && pv.anchors && opt.screen) {
        const s = app.getSpectrum(pv.specId);
        if (s && s.visible) {
          const { a, b } = this.transformOf(s);
          for (const an of pv.anchors) {
            const X = sx(an.x), Y = sy(a * an.y + b);
            be.rect(X - 4.5, Y - 4.5, 9, 9, { fill: '#fff', stroke: '#d00', width: 1.6 });
          }
        }
      }
      // anotace
      for (const an of app.state.annotations) {
        be.text(an.text, sx(an.x), sy(an.y), { size: (an.size || st.fontSize) * pt, family: ff, color: an.color || '#000', align: 'center', baseline: 'middle' });
        if (opt.screen && this.hoverAnn === an) {
          const tw = be.measure(an.text, (an.size || st.fontSize) * pt, ff);
          be.rect(sx(an.x) - tw / 2 - 3, sy(an.y) - fs * 0.7, tw + 6, fs * 1.4, { stroke: '#4a90e2', width: 1, dash: 'dash' });
        }
      }
      // měření
      if (this.measure && opt.screen) {
        const m = this.measure;
        be.line(sx(m.x1), sy(m.y1), sx(m.x2), sy(m.y2), { stroke: '#e67e22', width: 1.5 });
        be.circle(sx(m.x1), sy(m.y1), 3, { fill: '#e67e22' }); be.circle(sx(m.x2), sy(m.y2), 3, { fill: '#e67e22' });
        const txt = `Δx = ${this.fmtNum(m.x2 - m.x1, 3)}   Δy = ${this.fmtNum(m.y2 - m.y1, 4)}`;
        be.text(txt, (sx(m.x1) + sx(m.x2)) / 2, Math.min(sy(m.y1), sy(m.y2)) - 8, { size: tfs, family: ff, color: '#b9600f', align: 'center', baseline: 'bottom', weight: 'bold' });
      }
      // výběr
      if (this.selBox && opt.screen) {
        const b = this.selBox;
        be.rect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0), { fill: '#4a90e2', alpha: 0.12, stroke: '#4a90e2', width: 1 });
      }
      if (this.rangeSel && opt.screen) {
        const r = this.rangeSel;
        be.rect(Math.min(r.x0, r.x1), lay.T, Math.abs(r.x1 - r.x0), lay.H, { fill: r.color || '#4a90e2', alpha: 0.15, stroke: r.color || '#4a90e2', width: 1 });
      }
      // kurzor
      if (this.hover && opt.screen && st.crosshair) {
        const hv = this.hover;
        be.line(hv.px, lay.T, hv.px, lay.T + lay.H, { stroke: '#9aa4b2', width: 0.8, dash: 'dash' });
        if (hv.snap) be.circle(hv.snap.px, hv.snap.py, 3.5, { fill: '#fff', stroke: hv.snap.color, width: 1.8 });
      }
      be.unclip();

      // osy
      this.drawAxes(be, lay, view, xt, yt, xdec, ydec, { tickLen, minorLen, inside, axisColor, tfs, fs, ff, drawXLabels: !showRes });

      // reziduály
      if (showRes) {
        const gap = fs * 0.5;
        const rl = { L: lay.L, T: lay.T + lay.H + gap, W: lay.W, H: plotH - mainH - gap, fs, ff };
        const rv = { xmin: view.xmin, xmax: view.xmax, ymin: resT.ymin, ymax: resT.ymax };
        const rmp = this.mapper(rl, rv);
        lay.res = { lay: rl, view: rv, mp: rmp };
        be.line(rl.L, rmp.sy(0), rl.L + rl.W, rmp.sy(0), { stroke: '#999', width: 0.8, dash: 'dash' });
        be.clip(rl.L, rl.T, rl.W, rl.H);
        const r = fit.result;
        const pts = [];
        for (let i = 0; i < r.x.length; i++) pts.push(rmp.sx(r.x[i]), rmp.sy(r.resid[i]));
        be.path(pts, { stroke: '#555', width: Math.max(0.8, lw * 0.7) });
        be.unclip();
        this.drawAxes(be, rl, rv, xt, resT.ticks, xdec, resT.dec, { tickLen, minorLen, inside, axisColor, tfs, fs, ff, drawXLabels: true, noYLabel: true, mp: rmp });
        be.text(st.lang === 'en' ? 'Residuals' : 'Rezidua', rl.L + 6, rl.T + 4, { size: tfs * 0.85, family: ff, color: '#666', baseline: 'top' });
        lay.bottomAxisY = rl.T + rl.H;
      } else lay.bottomAxisY = lay.T + lay.H;

      // popisky os
      if (st.showXLabel) be.text(this.xLabel(), lay.L + lay.W / 2, lay.bottomAxisY + (st.showXTickLabels ? tfs * 1.5 : 0) + fs * 1.2 + (inside ? 0 : tickLen), { size: fs, family: ff, color: axisColor, align: 'center', baseline: 'alphabetic' });
      if (st.showYLabel) be.text(this.yLabel(), Math.max(fs * 0.9, lay.L - maxw - 14 - fs * 0.35), lay.T + (showRes ? plotH : lay.H) / 2, { size: fs, family: ff, color: axisColor, align: 'center', baseline: 'middle', rotate: -90 });
      if (title) be.text(title, lay.L + lay.W / 2, fs * 1.25, { size: fs * 1.15, family: ff, color: '#111', align: 'center', baseline: 'alphabetic', weight: 'bold' });
      // legenda
      if (st.legend !== 'off' && specs.length) this.drawLegend(be, lay, specs, fs, ff, lw);
      return lay;
    }

    colorOf(s) { return s.color || '#1f4e9c'; }

    drawSpectrum(be, s, lay, view, lw) {
      const tr = this.transformOf(s);
      const isActive = this.app.state.activeId === s.id && this.app.state.spectra.length > 1 && this.st.highlightActive;
      this.drawXY(be, s.x, s.y, lay, view, { stroke: this.colorOf(s), width: (s.lineWidth || lw) * (isActive ? 1.35 : 1) }, tr);
      if (this.st.showSigma && s.sigma) {
        const up = [], dn = [];
        const { sx, sy } = lay.mp;
        const [i0, i1] = M.rangeIdx(s.x, view.xmin, view.xmax);
        for (let i = Math.max(0, i0 - 1); i < Math.min(s.x.length, i1 + 1); i++) {
          if (!Number.isFinite(s.sigma[i])) continue;
          up.push(sx(s.x[i]), sy(tr.a * (s.y[i] + s.sigma[i]) + tr.b));
          dn.unshift(sy(tr.a * (s.y[i] - s.sigma[i]) + tr.b)); dn.unshift(sx(s.x[i]));
        }
        be.path(up.concat(dn), { fill: this.colorOf(s), alpha: 0.15, close: true });
      }
    }
    /** Vykreslí křivku s decimací na pixely. */
    drawXY(be, x, y, lay, view, style, tr = { a: 1, b: 0 }) {
      const { sx, sy } = lay.mp;
      const n = x.length; if (n < 2) return;
      let [i0, i1] = M.rangeIdx(x, Math.min(view.xmin, view.xmax), Math.max(view.xmin, view.xmax));
      i0 = Math.max(0, i0 - 1); i1 = Math.min(n, i1 + 1);
      const cnt = i1 - i0;
      const pts = [];
      // mezera v datech (vystřižená oblast) = přerušení čáry
      const gapLim = M.typicalStep(x) * 4;
      const isGap = (i) => i > i0 && Math.abs(x[i] - x[i - 1]) > gapLim;
      if (cnt > lay.W * 4) {
        // min/max na pixelový sloupec
        let col = null, mn = 0, mx = 0, first = 0, last = 0;
        const flush = () => { if (col === null) return; pts.push(col, sy(first)); if (mn !== first) pts.push(col, sy(mn)); if (mx !== mn) pts.push(col, sy(mx)); pts.push(col, sy(last)); };
        for (let i = i0; i < i1; i++) {
          const v = tr.a * y[i] + tr.b; if (!Number.isFinite(v)) continue;
          if (isGap(i)) { flush(); col = null; if (pts.length >= 4) be.path(pts.splice(0), style); else pts.length = 0; }
          const c = Math.round(sx(x[i]));
          if (c !== col) { flush(); col = c; mn = mx = first = last = v; }
          else { if (v < mn) mn = v; if (v > mx) mx = v; last = v; }
        }
        flush();
      } else {
        for (let i = i0; i < i1; i++) {
          const v = tr.a * y[i] + tr.b;
          if (!Number.isFinite(v)) { if (pts.length >= 4) be.path(pts.splice(0), style); else pts.length = 0; continue; }
          if (isGap(i)) { if (pts.length >= 4) be.path(pts.splice(0), style); else pts.length = 0; }
          pts.push(sx(x[i]), sy(v));
        }
      }
      be.path(pts, style);
    }

    drawAxes(be, lay, view, xt, yt, xdec, ydec, o) {
      const st = this.st;
      const mp = o.mp || lay.mp;
      const { sx, sy } = mp;
      const L = lay.L, T = lay.T, W = lay.W, H = lay.H;
      const d = o.inside ? -1 : 1;
      const awidth = Math.max(1, st.axisWidth || 1.2);
      if (st.frame) be.rect(L, T, W, H, { stroke: o.axisColor, width: awidth });
      else { be.line(L, T + H, L + W, T + H, { stroke: o.axisColor, width: awidth }); be.line(L, T, L, T + H, { stroke: o.axisColor, width: awidth }); }
      // X
      if (st.minorTicks) for (const t of xt.minor) { const X = sx(t); if (X < L - 0.5 || X > L + W + 0.5) continue; be.line(X, T + H, X, T + H + d * o.minorLen, { stroke: o.axisColor, width: awidth * 0.8 }); if (st.frame && st.mirrorTicks) be.line(X, T, X, T - d * o.minorLen, { stroke: o.axisColor, width: awidth * 0.8 }); }
      for (const t of xt.ticks) {
        const X = sx(t); if (X < L - 0.5 || X > L + W + 0.5) continue;
        be.line(X, T + H, X, T + H + d * o.tickLen, { stroke: o.axisColor, width: awidth });
        if (st.frame && st.mirrorTicks) be.line(X, T, X, T - d * o.tickLen, { stroke: o.axisColor, width: awidth });
        if (o.drawXLabels && st.showXTickLabels) be.text(this.fmtTick(t, xdec), X, T + H + (o.inside ? 0 : o.tickLen) + o.tfs * 0.25, { size: o.tfs, family: o.ff, color: o.axisColor, align: 'center', baseline: 'top' });
      }
      // Y
      if (st.minorTicks) for (const t of yt.minor) { const Y = sy(t); if (Y < T - 0.5 || Y > T + H + 0.5) continue; be.line(L, Y, L - d * o.minorLen, Y, { stroke: o.axisColor, width: awidth * 0.8 }); if (st.frame && st.mirrorTicks) be.line(L + W, Y, L + W + d * o.minorLen, Y, { stroke: o.axisColor, width: awidth * 0.8 }); }
      for (const t of yt.ticks) {
        const Y = sy(t); if (Y < T - 0.5 || Y > T + H + 0.5) continue;
        be.line(L, Y, L - d * o.tickLen, Y, { stroke: o.axisColor, width: awidth });
        if (st.frame && st.mirrorTicks) be.line(L + W, Y, L + W + d * o.tickLen, Y, { stroke: o.axisColor, width: awidth });
        if (st.showYTickLabels) be.text(this.fmtTick(t, ydec), L - (o.inside ? 0 : o.tickLen) - 4, Y, { size: o.tfs, family: o.ff, color: o.axisColor, align: 'right', baseline: 'middle' });
      }
    }

    drawPeakLabels(be, lay, view, specs) {
      const st = this.st, { sx, sy } = lay.mp;
      const fs = st.peakFontSize * 96 / 72, ff = st.fontFamily;
      const placed = [];
      this.peakLabelEnds = new Map();
      for (const s of specs) {
        if (!s.peaks || !s.peaks.length) continue;
        const { a, b } = this.transformOf(s);
        const dips = SS.isDipUnit(s.yUnit) && !st.normDisplay ? true : SS.isDipUnit(s.yUnit);
        const dec = st.peakDecimals >= 0 ? st.peakDecimals : (s.xUnit === 'cm-1' || s.xUnit === 'raman' ? 0 : 1);
        const color = st.peakLabelColor === 'spectrum' ? this.colorOf(s) : '#000';
        const off = fs * 0.5, len = fs * 1.0;
        // svislé popisky: rozestoupení překrývajících se popisků s lomenou vodicí čárou
        const items = [];
        for (const p of s.peaks) {
          if (p.x < view.xmin || p.x > view.xmax) continue;
          const X = sx(p.x), Y = sy(a * p.y + b);
          const txt = (p.label || (this.fmtNum(p.x, dec) + (p.sh ? ' sh' : ''))) + (p.note ? '  ' + p.note : '');
          const dir = (p.dir != null ? p.dir : (dips ? 1 : -1)) * (a < 0 ? -1 : 1);
          const t0 = Y + dir * (off + len * (st.peakVertical ? 1.15 : 0.75));
          const tw = be.measure(txt, fs, ff);
          items.push({ p, X, Y, txt, dir, t0, tw, lx: X, y0: Math.min(t0, t0 + dir * tw), y1: Math.max(t0, t0 + dir * tw) });
        }
        if (st.peakVertical && items.length > 1) {
          // shluky popisků, které by se překrývaly: zarovnat na společnou úroveň (za nejvzdálenější pík) a rozestoupit
          items.sort((u, v) => u.X - v.X);
          const gap = fs * 1.12, xl = lay.L + fs * 0.6, xr = lay.L + lay.W - fs * 0.6;
          for (let it = 0; it < 60; it++) {
            let moved = false, i = 0;
            while (i < items.length) {
              let j = i;
              while (j + 1 < items.length && items[j + 1].dir === items[i].dir && items[j + 1].lx - items[j].lx < gap - 0.01) j++;
              if (j > i) {
                const k = j - i + 1, dir = items[i].dir;
                let c = 0, t = items[i].t0;
                for (let q = i; q <= j; q++) { c += items[q].X; t = dir > 0 ? Math.max(t, items[q].t0) : Math.min(t, items[q].t0); }
                c /= k;
                const start = M.clamp(c - (k - 1) * gap / 2, xl, Math.max(xl, xr - (k - 1) * gap));
                for (let q = i; q <= j; q++) {
                  const nx = start + (q - i) * gap;
                  if (Math.abs(nx - items[q].lx) > 0.01 || items[q].t0 !== t) moved = true;
                  items[q].lx = nx; items[q].t0 = t;
                }
              }
              i = j + 1;
            }
            if (!moved) break;
          }
        }
        for (const q of items) {
          const { X, Y, txt, dir, tw } = q;
          this.peakLabelEnds.set(q.p, st.peakVertical ? { x: q.lx, y: q.t0 + dir * tw } : { x: X, y: Y + dir * (off + len * 0.75 + fs) });
          if (st.peakVertical) {
            const yStart = Y + dir * off * 0.6, yEnd = q.t0 - dir * len * 0.15;
            if (Math.abs(q.lx - X) < 0.5) be.line(X, yStart, X, yEnd, { stroke: color, width: 0.9 });
            else {
              const yBend = q.t0 - dir * len * 0.55;
              const yMid = dir > 0 ? Math.max(yStart, yBend - Math.abs(q.lx - X) * 0.6) : Math.min(yStart, yBend + Math.abs(q.lx - X) * 0.6);
              be.path([X, yStart, X, yMid, q.lx, yBend, q.lx, yEnd], { stroke: color, width: 0.9 });
            }
            be.text(txt, q.lx, q.t0, { size: fs, family: ff, color, align: dir < 0 ? 'left' : 'right', baseline: 'middle', rotate: -90 });
          } else {
            be.line(X, Y + dir * off * 0.6, X, Y + dir * (off + len * 0.6), { stroke: color, width: 0.9 });
            let ty = Y + dir * (off + len * 0.75);
            // jednoduché vyhýbání
            for (let k = 0; k < 6; k++) {
              const box = { x0: X - tw / 2 - 2, x1: X + tw / 2 + 2, y0: dir < 0 ? ty - fs : ty, y1: dir < 0 ? ty : ty + fs };
              if (!placed.some((q) => !(box.x1 < q.x0 || box.x0 > q.x1 || box.y1 < q.y0 || box.y0 > q.y1))) { placed.push(box); break; }
              ty += dir * fs * 1.05;
            }
            be.text(txt, X, ty, { size: fs, family: ff, color, align: 'center', baseline: dir < 0 ? 'alphabetic' : 'top' });
          }
        }
      }
    }

    drawFit(be, lay, view, opt) {
      const app = this.app, st = this.st, fit = app.state.fit;
      const s = app.getSpectrum(fit.specId); if (!s || !s.visible) return;
      const tr = this.transformOf(s);
      const { sx, sy } = lay.mp;
      const cur = fit.result ? { x: fit.result.x, total: fit.result.fitY, comps: fit.result.comps, bg: fit.result.bg } : fit.preview;
      if (!cur || !cur.x) return;
      const hasBg = fit.model.bg.type !== 'none';
      if (st.fitShowComps) cur.comps.forEach((c, k) => {
        const col = SS.palette[(k + 2) % SS.palette.length];
        const yy = new Float64Array(c.length);
        for (let i = 0; i < c.length; i++) yy[i] = c[i] + (hasBg ? cur.bg[i] : 0);
        if (st.fitFillComps) {
          const pts = [];
          for (let i = 0; i < c.length; i++) pts.push(sx(cur.x[i]), sy(tr.a * yy[i] + tr.b));
          for (let i = c.length - 1; i >= 0; i--) pts.push(sx(cur.x[i]), sy(tr.a * (hasBg ? cur.bg[i] : 0) + tr.b));
          be.path(pts, { fill: col, alpha: 0.18, close: true });
        }
        this.drawXY(be, cur.x, yy, lay, view, { stroke: col, width: Math.max(1, st.lineWidth * 0.8), dash: fit.result ? null : 'dash' }, tr);
      });
      if (hasBg) this.drawXY(be, cur.x, cur.bg, lay, view, { stroke: '#888', width: 1, dash: 'dash' }, tr);
      this.drawXY(be, cur.x, cur.total, lay, view, { stroke: fit.result ? '#000' : '#666', width: Math.max(1.2, st.lineWidth), dash: fit.result ? null : 'dot' }, tr);
      // značky píků (pouze obrazovka)
      if (opt.screen && app.state.tool === 'fit') {
        this.fitMarkers = [];
        const peaks = fit.model.peaks;
        peaks.forEach((p, k) => {
          const vals = fit.result && fit.result.peaks[k] ? fit.result.peaks[k].vals : p;
          const bgAt = hasBg ? M.interpAt(cur.x, cur.bg, vals.c) : 0;
          const X = sx(vals.c), Y = sy(tr.a * (vals.h + bgAt) + tr.b);
          const col = SS.palette[(k + 2) % SS.palette.length];
          be.path([X, Y - 2, X - 6, Y - 12, X + 6, Y - 12], { fill: col, stroke: '#000', width: 0.8, close: true });
          be.text(String(k + 1), X, Y - 14, { size: 11, family: st.fontFamily, color: '#000', align: 'center', baseline: 'bottom', weight: 'bold' });
          this.fitMarkers.push({ k, px: X, py: Y - 7 });
        });
      }
    }

    drawLegend(be, lay, specs, fs, ff, lw) {
      const st = this.st;
      const lfs = st.legendFontSize * 96 / 72;
      const items = specs.map((s) => ({ name: s.name, color: this.colorOf(s), w: s.lineWidth || lw }));
      const fit = this.app.state.fit;
      if (fit && fit.result && st.legendFit) {
        items.push({ name: st.lang === 'en' ? 'Fit' : 'Fit', color: '#000', w: lw });
      }
      const lineL = lfs * 1.8, pad = lfs * 0.5, rowH = lfs * 1.35;
      let maxw = 0; for (const it of items) maxw = Math.max(maxw, be.measure(it.name, lfs, ff));
      const bw = pad * 3 + lineL + maxw, bh = pad * 2 + rowH * items.length - (rowH - lfs);
      let x = lay.L + lay.W - bw - 8, y = lay.T + 8;
      if (st.legend === 'tl') x = lay.L + 8;
      if (st.legend === 'bl') { x = lay.L + 8; y = lay.T + lay.H - bh - 8; }
      if (st.legend === 'br') { y = lay.T + lay.H - bh - 8; }
      if (st.legendBox) be.rect(x, y, bw, bh, { fill: '#fff', alpha: 0.85, stroke: '#888', width: 0.8 });
      items.forEach((it, i) => {
        const yy = y + pad + i * rowH + lfs / 2;
        be.line(x + pad, yy, x + pad + lineL, yy, { stroke: it.color, width: it.w });
        be.text(it.name, x + pad * 2 + lineL, yy, { size: lfs, family: ff, color: '#111', baseline: 'middle' });
      });
    }

    // ---------- export ----------
    renderExport(wpx, hpx, scale, kind) {
      if (kind === 'svg') {
        const be = new SvgBackend(wpx, hpx);
        this.draw(be, wpx, hpx, { export: true });
        return be;
      }
      const cv = document.createElement('canvas');
      cv.width = Math.round(wpx * scale); cv.height = Math.round(hpx * scale);
      const ctx = cv.getContext('2d');
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      this.draw(new CanvasBackend(ctx), wpx, hpx, { export: true });
      return cv;
    }

    // ======================= INTERAKCE =======================
    _bind() {
      const cv = this.canvas;
      cv.addEventListener('contextmenu', (e) => e.preventDefault());
      cv.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
      cv.addEventListener('pointerdown', (e) => this.onDown(e));
      cv.addEventListener('pointermove', (e) => this.onMove(e));
      cv.addEventListener('pointerup', (e) => this.onUp(e));
      cv.addEventListener('pointerleave', () => { this.hover = null; this.app.onHover(null); this.render(); });
      cv.addEventListener('dblclick', (e) => this.onDbl(e));
      window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { this.spaceDown = true; cv.style.cursor = 'grab'; } });
      window.addEventListener('keyup', (e) => { if (e.code === 'Space') { this.spaceDown = false; this.updateCursor(); } });
    }
    pos(e) { const r = this.canvas.getBoundingClientRect(); return { px: e.clientX - r.left, py: e.clientY - r.top }; }
    inPlot(p) { const l = this.lay; return l && p.px >= l.L && p.px <= l.L + l.W && p.py >= l.T && p.py <= (l.bottomAxisY || l.T + l.H); }
    toData(p) { const mp = this.lay.mp; return { x: mp.ix(p.px), y: mp.iy(p.py) }; }

    onWheel(e) {
      if (!this.lay || !this.view) return;
      e.preventDefault();
      const p = this.pos(e), d = this.toData(p);
      const f = Math.pow(1.0015, e.deltaY);
      const v = { ...this.view };
      if (e.shiftKey || e.ctrlKey || p.px < this.lay.L) { v.ymin = d.y - (d.y - v.ymin) * f; v.ymax = d.y + (v.ymax - d.y) * f; }
      else { v.xmin = d.x - (d.x - v.xmin) * f; v.xmax = d.x + (v.xmax - d.x) * f; if (this.st.autoY) { this.view = v; this.autoscaleY(); return; } }
      this.view = v; this.render();
    }
    onDbl(e) {
      const p = this.pos(e);
      const ann = this.hitAnnotation(p);
      if (ann) { this.app.editAnnotation(ann); return; }
      const mh = SS.hitMolecule && SS.hitMolecule(this, p);
      if (mh && this.app.editMolecule) { this.app.editMolecule(mh.m); return; }
      this.autoscale();
    }
    hitAnnotation(p) {
      if (!this.lay) return null;
      const { sx, sy } = this.lay.mp, st = this.st;
      for (const an of this.app.state.annotations) {
        const tw = measureText(an.text, (an.size || st.fontSize) * 96 / 72, st.fontFamily);
        if (Math.abs(p.px - sx(an.x)) < tw / 2 + 4 && Math.abs(p.py - sy(an.y)) < (an.size || st.fontSize) * 0.9) return an;
      }
      return null;
    }
    hitPeakLevel(p) {
      const pl = this.app.peakLevel; if (!pl || !this.lay) return false;
      const s = this.app.getSpectrum(pl.specId); if (!s || !s.visible) return false;
      const { sy, ix } = this.lay.mp; const tr = this.transformOf(s);
      const i = M.nearestIndex(pl.x, ix(p.px)); if (i < 0) return false;
      return Math.abs(sy(tr.a * pl.y[i] + tr.b) - p.py) < 6;
    }
    hitAnchor(p) {
      const pv = this.app.preview; if (!pv || !pv.anchors) return -1;
      const s = this.app.getSpectrum(pv.specId); if (!s) return -1;
      const { a, b } = this.transformOf(s); const { sx, sy } = this.lay.mp;
      let best = -1, bd = 10;
      pv.anchors.forEach((an, i) => { const d = Math.hypot(sx(an.x) - p.px, sy(a * an.y + b) - p.py); if (d < bd) { bd = d; best = i; } });
      return best;
    }
    hitFitMarker(p) {
      if (!this.fitMarkers || this.app.state.tool !== 'fit') return -1;
      let best = -1, bd = 11;
      this.fitMarkers.forEach((m) => { const d = Math.hypot(m.px - p.px, m.py - p.py); if (d < bd) { bd = d; best = m.k; } });
      return best;
    }
    hitIntegral(p) {
      const d = this.toData(p);
      return this.app.state.integrals.findIndex((ig) => d.x >= Math.min(ig.a, ig.b) && d.x <= Math.max(ig.a, ig.b));
    }
    hitPeakLabel(p) {
      const s = this.active(); if (!s || !s.peaks) return -1;
      const { a, b } = this.transformOf(s); const { sx, sy } = this.lay.mp;
      let best = -1, bd = 14;
      s.peaks.forEach((pk, i) => { const d = Math.abs(sx(pk.x) - p.px) + 0.3 * Math.abs(sy(a * pk.y + b) - p.py); if (d < bd) { bd = d; best = i; } });
      return best;
    }

    onDown(e) {
      if (!this.lay) return;
      const p = this.pos(e);
      this.canvas.setPointerCapture(e.pointerId);
      const tool = this.app.state.tool;
      const btn = e.button;
      const d = this.toData(p);
      this.drag = { start: p, startData: d, last: p, btn, tool, moved: false, view0: { ...this.view } };
      // posun: prostřední tlačítko, mezerník nebo nástroj posun
      if (btn === 1 || this.spaceDown || (tool === 'pan' && btn === 0)) { this.drag.mode = 'pan'; this.canvas.style.cursor = 'grabbing'; return; }
      if (btn === 2) {
        this.drag.mode = 'right';
        return;
      }
      if (btn !== 0) return;
      if (btn === 0 && this.hitPeakLevel(p)) { this.drag.mode = 'pkLevel'; return; }
      const ann = this.hitAnnotation(p);
      if (ann) { this.drag.mode = 'ann'; this.drag.ann = ann; this.drag.annStart = { x: ann.x, y: ann.y }; return; }
      const mh = SS.hitMolecule && SS.hitMolecule(this, p);
      if (mh) { this.selMol = mh.m; this.drag.mode = 'mol'; this.drag.mol = mh; this.drag.molStart = { fx: mh.m.fx, fy: mh.m.fy, fw: mh.m.fw }; this.render(); return; }
      if (this.selMol) { this.selMol = null; this.render(); }
      switch (tool) {
        case 'zoom': if (e.altKey) { this.drag.mode = 'xsel'; this.drag.quick = true; } else this.drag.mode = 'box'; break;
        case 'baseline': {
          const i = this.hitAnchor(p);
          if (i >= 0) { this.drag.mode = 'anchor'; this.drag.idx = i; } else this.drag.mode = 'addAnchor';
          break;
        }
        case 'fit': {
          const k = this.hitFitMarker(p);
          if (k >= 0) { this.drag.mode = 'fitPeak'; this.drag.idx = k; } else this.drag.mode = 'fitRange';
          break;
        }
        case 'integrate': this.drag.mode = 'range'; break;
        case 'xsel': this.drag.mode = 'xsel'; break;
        case 'measure': this.drag.mode = 'measure'; break;
        case 'peaks': this.drag.mode = 'peakClick'; break;
        case 'text': this.drag.mode = 'textClick'; break;
        default: this.drag.mode = 'box';
      }
    }
    onMove(e) {
      if (!this.lay) return;
      const p = this.pos(e);
      const dg = this.drag;
      if (dg) {
        if (Math.hypot(p.px - dg.start.px, p.py - dg.start.py) > 4) dg.moved = true;
        const d = this.toData(p);
        switch (dg.mode) {
          case 'pan': {
            const v0 = dg.view0, l = this.lay;
            const dxp = p.px - dg.start.px, dyp = p.py - dg.start.py;
            const kx = (v0.xmax - v0.xmin) / l.W * (this.reverseX() ? 1 : -1), ky = (v0.ymax - v0.ymin) / l.H;
            this.view = { xmin: v0.xmin + dxp * kx, xmax: v0.xmax + dxp * kx, ymin: v0.ymin + dyp * ky, ymax: v0.ymax + dyp * ky };
            this.render(); break;
          }
          case 'box': if (dg.moved) { this.selBox = { x0: dg.start.px, y0: dg.start.py, x1: p.px, y1: p.py }; this.render(); } break;
          case 'anchor': this.app.moveAnchor(dg.idx, d.x, d.y, this.transformOf(this.app.getSpectrum(this.app.preview.specId))); break;
          case 'fitPeak': this.app.moveFitPeak(dg.idx, d.x, d.y, e.shiftKey); break;
          case 'pkLevel': { const pl = this.app.peakLevel; if (pl) { const tr = this.transformOf(this.app.getSpectrum(pl.specId)); this.app.dragPeakLevel(d.x, (d.y - tr.b) / tr.a); } break; }
          case 'fitRange': case 'range': case 'xsel': if (dg.moved) { this.rangeSel = { x0: dg.start.px, x1: p.px, color: dg.mode === 'fitRange' ? '#d4a017' : dg.mode === 'xsel' ? '#c0392b' : '#2e8b57' }; this.render(); } break;
          case 'measure': if (dg.moved) { this.measure = { x1: dg.startData.x, y1: dg.startData.y, x2: d.x, y2: d.y }; this.render(); } break;
          case 'ann': if (dg.moved) { dg.ann.x = dg.annStart.x + (d.x - dg.startData.x); dg.ann.y = dg.annStart.y + (d.y - dg.startData.y); this.render(); } break;
          case 'mol': if (dg.moved) {
            if (!dg.molUndo) { dg.molUndo = true; this.app.pushUndo(dg.mol.mode === 'resize' ? 'Velikost struktury' : 'Posun struktury'); }
            if (dg.mol.mode === 'resize') this.app.resizeMolecule(dg.mol.m, p.px - dg.start.px, dg.molStart);
            else this.app.moveMolecule(dg.mol.m, p.px - dg.start.px, p.py - dg.start.py, dg.molStart);
          } break;
          default: break;
        }
        dg.last = p;
        this.updateHover(p);
        return;
      }
      this.updateHover(p);
      this.updateCursor(p);
    }
    onUp(e) {
      const dg = this.drag; this.drag = null;
      if (!dg || !this.lay) return;
      const p = this.pos(e), d = this.toData(p);
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (er) { /* ignore */ }
      const l = this.lay;
      switch (dg.mode) {
        case 'pan': this.history.push(dg.view0); this.updateCursor(p); break;
        case 'right': {
          if (dg.moved) break;
          const tool = this.app.state.tool;
          const ann = this.hitAnnotation(p);
          if (ann) { this.app.deleteAnnotation(ann); break; }
          if (tool === 'baseline') { const i = this.hitAnchor(p); if (i >= 0) { this.app.deleteAnchor(i); break; } }
          if (tool === 'fit') { const k = this.hitFitMarker(p); if (k >= 0) { this.app.deleteFitPeak(k); break; } }
          if (tool === 'integrate') { const i = this.hitIntegral(p); if (i >= 0) { this.app.deleteIntegral(i); break; } }
          { const mh = SS.hitMolecule && SS.hitMolecule(this, p); if (mh && this.app.moleculeMenu) { this.selMol = mh.m; this.render(); this.app.moleculeMenu(mh.m, e.clientX, e.clientY); break; } }
          if (tool === 'peaks') { const i = this.hitPeakLabel(p); if (i >= 0) { this.app.deletePeakLabel(i); break; } }
          if (this.app.contextMenu && this.inPlot(p)) this.app.contextMenu(e.clientX, e.clientY, d, this.curveAt(p));
          else this.zoomBack();
          break;
        }
        case 'box': {
          this.selBox = null;
          if (!dg.moved) { this.pickSpectrum(p); this.render(); break; }
          const a = dg.startData;
          const wpx = Math.abs(p.px - dg.start.px), hpx = Math.abs(p.py - dg.start.py);
          const v = { ...this.view };
          if (wpx > 8) { v.xmin = Math.min(a.x, d.x); v.xmax = Math.max(a.x, d.x); }
          if (hpx > 8) { v.ymin = Math.min(a.y, d.y); v.ymax = Math.max(a.y, d.y); }
          if (wpx > 8 && hpx <= 8 * 2.5 && hpx < wpx * 0.08) { this.setView(v); this.autoscaleY(); break; }
          this.setView(v);
          break;
        }
        case 'addAnchor': if (!dg.moved && this.inPlot(p)) this.app.addAnchor(d.x, d.y); break;
        case 'anchor': this.app.commitAnchors(); break;
        case 'fitPeak': this.app.commitFitPeak(); break;
        case 'fitRange': {
          this.rangeSel = null;
          if (dg.moved) this.app.setFitRange(dg.startData.x, d.x);
          else if (this.inPlot(p)) this.app.addFitPeak(d.x);
          this.render(); break;
        }
        case 'range': {
          this.rangeSel = null;
          if (dg.moved) this.app.addIntegral(dg.startData.x, d.x);
          this.render(); break;
        }
        case 'xsel': {
          this.rangeSel = null;
          if (dg.moved) { if (dg.quick && this.app.rangeActions) this.app.rangeActions(dg.startData.x, d.x, e.clientX, e.clientY); else this.app.setRangeSel(dg.startData.x, d.x); }
          this.render(); break;
        }
        case 'measure': if (dg.moved) this.app.onMeasure(this.measure); else { this.measure = null; this.render(); } break;
        case 'peakClick': if (!dg.moved && this.inPlot(p)) { const halfX = Math.abs(l.mp.ix(p.px + 10) - l.mp.ix(p.px)); this.app.addPeakLabel(d.x, halfX); } break;
        case 'textClick': if (!dg.moved && this.inPlot(p)) this.app.addAnnotation(d.x, d.y); break;
        case 'ann': if (dg.moved) this.app.commitAnnotations(); break;
        case 'pkLevel': if (this.app.commitPeakLevel) this.app.commitPeakLevel(); break;
        case 'mol': if (dg.moved) this.app.dirty = true; break;
        default: break;
      }
    }
    /** Klik na křivku (bez tažení) = udělat spektrum aktivním. */
    pickSpectrum(p) {
      const best = this.curveAt(p), app = this.app;
      if (best && best.id !== app.state.activeId && app.selectSpec) app.selectSpec(best.id);
    }
    /** Křivka do 7 px od bodu p (nebo null). */
    curveAt(p) {
      if (!this.inPlot(p) || !this.lay) return null;
      const { sx, sy, ix } = this.lay.mp;
      const xv = ix(p.px);
      let best = null, bd = 7;
      for (const s of this.specs()) {
        if (!s.visible || xv < s.x[0] || xv > s.x[s.x.length - 1]) continue;
        const tr = this.transformOf(s);
        // nejbližší bod křivky v okolí ±4 px
        const [i0, i1] = M.rangeIdx(s.x, Math.min(ix(p.px - 4), ix(p.px + 4)), Math.max(ix(p.px - 4), ix(p.px + 4)));
        for (let i = Math.max(0, i0 - 1); i < Math.min(s.x.length, i1 + 1); i++) {
          const d = Math.hypot(sx(s.x[i]) - p.px, sy(tr.a * s.y[i] + tr.b) - p.py);
          if (d < bd) { bd = d; best = s; }
        }
      }
      return best;
    }
    updateHover(p) {
      if (!this.inPlot(p)) { if (this.hover) { this.hover = null; this.app.onHover(null); this.render(); } return; }
      const d = this.toData(p);
      const s = this.active();
      let snap = null;
      if (s && s.visible && s.x.length) {
        const i = M.nearestIndex(s.x, d.x);
        const { a, b } = this.transformOf(s);
        const { sx, sy } = this.lay.mp;
        snap = { x: s.x[i], y: s.y[i], px: sx(s.x[i]), py: sy(a * s.y[i] + b), color: this.colorOf(s) };
      }
      this.hover = { px: p.px, py: p.py, x: d.x, y: d.y, snap };
      const ann = this.hitAnnotation(p);
      if (ann !== this.hoverAnn) this.hoverAnn = ann;
      { const i = this.hitPeakLabel(p); const pk = i >= 0 ? s.peaks[i] : null; this.hoverPeak = pk && pk.atoms ? pk : null; }
      this.app.onHover(this.hover);
      this.render();
    }
    updateCursor(p) {
      const cv = this.canvas, tool = this.app.state.tool;
      if (this.spaceDown) { cv.style.cursor = 'grab'; return; }
      if (p && this.lay) {
        if (this.hitAnnotation(p)) { cv.style.cursor = 'move'; return; }
        if (tool === 'baseline' && this.hitAnchor(p) >= 0) { cv.style.cursor = 'move'; return; }
        if (this.hitPeakLevel(p)) { cv.style.cursor = 'ns-resize'; return; }
        { const mh = SS.hitMolecule && SS.hitMolecule(this, p); if (mh) { cv.style.cursor = mh.mode === 'resize' ? 'nwse-resize' : 'move'; return; } }
        if (tool === 'fit' && this.hitFitMarker(p) >= 0) { cv.style.cursor = 'move'; return; }
      }
      cv.style.cursor = { zoom: 'zoom-in', pan: 'grab', baseline: 'crosshair', peaks: 'pointer', integrate: 'col-resize', xsel: 'col-resize', fit: 'crosshair', measure: 'crosshair', text: 'text' }[tool] || 'default';
    }
  }
  SS.Plot = Plot;
})(typeof window !== 'undefined' ? window : globalThis);
