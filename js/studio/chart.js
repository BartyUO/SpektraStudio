/* Spektra Studio – jednoduchý a rychlý graf na plátně (překryv křivek, náhledy, oblasti, výběr úseku).
   Ovládání: kolečko = zoom osy X kolem kurzoru; Shift/Ctrl + kolečko nebo kolečko nad osou Y = zoom osy Y;
   tažení v grafu = posun osy X, tažení po ose Y = posun osy Y; dvojklik = celé spektrum (obě osy);
   v režimu výběru tažení = označit úsek. Kurzor ukazuje hodnotu nejbližšího bodu křivky. */
(function () {
  'use strict';
  const SS = window.SS, M = SS.math, ST = SS.studio;
  /** Points of y[a..b) to draw for one pixel bucket: first, min, max, last – in index order. */
  function bucket(y, a, b, put) {
    let lo = a, hi = a;
    for (let i = a + 1; i < b; i++) { if (y[i] < y[lo]) lo = i; if (y[i] > y[hi]) hi = i; }
    const pts = [a, lo, hi, b - 1].sort((p, q) => p - q);
    for (let k = 0; k < 4; k++) if (k === 0 || pts[k] !== pts[k - 1]) put(pts[k]);
  }

  class Chart {
    constructor(host, opt = {}) {
      this.host = host; this.opt = opt;
      host.classList.add('chart');
      this.cv = document.createElement('canvas'); host.appendChild(this.cv);
      this.ctx = this.cv.getContext('2d');
      this.series = []; this.regions = []; this.marks = []; this.dots = []; this.view = null; this.full = null; this.zero = false; this.xFixed = null;
      this.xUnit = 'cm-1'; this.yLabel = ''; this.pick = null; this.hover = null; this.msgEl = null;
      this.ro = new ResizeObserver(() => this.render()); this.ro.observe(host);
      const cv = this.cv;
      cv.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
      cv.addEventListener('pointerdown', (e) => this.onDown(e));
      cv.addEventListener('pointermove', (e) => this.onMove(e));
      cv.addEventListener('pointerup', (e) => this.onUp(e));
      cv.addEventListener('pointerleave', () => { this.hover = null; this.render(); if (this.opt.onHover) this.opt.onHover(null); });
      cv.addEventListener('dblclick', () => { this.view = null; this.yView = null; this.render(); this.viewChanged(); });
    }
    destroy() { this.ro.disconnect(); this.host.innerHTML = ''; }
    viewChanged() { if (this.opt.onView) this.opt.onView(this.view ? { x0: this.view.x0, x1: this.view.x1 } : null); }
    /** Nastaví výřez osy X zvenku (synchronizace dvou grafů); null = celé. */
    setView(v) { this.view = v ? { x0: v.x0, x1: v.x1 } : null; this.render(); }
    /** Přiblíží na úsek a–b (s okrajem). */
    zoomTo(a, b, pad = 0.15) { const w = Math.abs(b - a) || 1; this.view = { x0: Math.min(a, b) - w * pad, x1: Math.max(a, b) + w * pad }; this.render(); this.viewChanged(); }
    /** series: [{x,y,color,width,dash,alpha,label,ghost}], regions: [{a,b,fill,label}], marks: [{x,color,label}] */
    set(d) {
      if (d.series) this.series = d.series;
      if (d.regions) this.regions = d.regions;
      if (d.marks) this.marks = d.marks;
      if (d.dots) this.dots = d.dots;
      if (d.zero != null) this.zero = d.zero;
      if (d.xTitle !== undefined) this.xTitle = d.xTitle;
      if (d.xRange !== undefined) this.xFixed = d.xRange;
      if (d.xUnit) this.xUnit = d.xUnit;
      if (d.yLabel != null) this.yLabel = d.yLabel;
      if (d.keepView === false) { this.view = null; this.yView = null; }
      this.render();
    }
    reverse() { return !!(SS.units.x[this.xUnit] || {}).reverse; }
    message(t) {
      if (!t) { if (this.msgEl) { this.msgEl.remove(); this.msgEl = null; } return; }
      if (!this.msgEl) { this.msgEl = document.createElement('div'); this.msgEl.className = 'chart-msg'; this.host.appendChild(this.msgEl); }
      this.msgEl.textContent = t;
    }
    /** Režim výběru úseku: cb(a, b) po puštění myši. */
    pickRange(text, cb) { this.pick = { cb, text }; this.message(text + ' – ' + window.SS.studio.t('Esc cancels')); this.cv.style.cursor = 'col-resize'; }
    cancelPick() { this.pick = null; this.sel = null; this.message(null); this.cv.style.cursor = ''; this.render(); }

    // ---------- rozsahy ----------
    dataRange() {
      if (this.xFixed) return [Math.min(...this.xFixed), Math.max(...this.xFixed)];
      let x0 = Infinity, x1 = -Infinity;
      for (const s of this.series) { if (!s.x || !s.x.length || s.ghost) continue; x0 = Math.min(x0, s.x[0]); x1 = Math.max(x1, s.x[s.x.length - 1]); }
      if (!Number.isFinite(x0)) for (const s of this.series) if (s.x && s.x.length) { x0 = Math.min(x0, s.x[0]); x1 = Math.max(x1, s.x[s.x.length - 1]); }
      return Number.isFinite(x0) ? [x0, x1] : [0, 1];
    }
    yRange(xa, xb) {
      let y0 = Infinity, y1 = -Infinity;
      for (const s of this.series) {
        if (!s.x || !s.x.length) continue;
        const [i0, i1] = M.rangeIdx(s.x, xa, xb);
        for (let i = i0; i < i1; i++) { const v = s.y[i]; if (Number.isFinite(v)) { if (v < y0) y0 = v; if (v > y1) y1 = v; } }
      }
      if (this.zero) { y0 = Math.min(y0, 0); y1 = Math.max(y1, 0); }
      for (const d of this.dots) if (d.x >= Math.min(xa, xb) && d.x <= Math.max(xa, xb) && Number.isFinite(d.y)) { y0 = Math.min(y0, d.y); y1 = Math.max(y1, d.y); }
      if (!Number.isFinite(y0)) return [0, 1];
      const pad = (y1 - y0) * 0.06 || Math.abs(y1) * 0.1 || 1;
      return [y0 - pad, y1 + pad];
    }
    curView() {
      const [x0, x1] = this.view ? [this.view.x0, this.view.x1] : this.dataRange();
      const [y0, y1] = this.yView ? [this.yView.y0, this.yView.y1] : this.yRange(x0, x1);
      return { x0, x1, y0, y1 };
    }

    // ---------- kreslení ----------
    render() {
      const r = this.host.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
      const W = Math.max(50, r.width), H = Math.max(50, r.height);
      if (this.cv.width !== Math.round(W * dpr) || this.cv.height !== Math.round(H * dpr)) { this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr); }
      const c = this.ctx; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
      const compact = !!this.opt.compact;
      const L = compact ? 4 : 58, R = compact ? 4 : 18, T = compact ? 4 : 14, B = compact ? 4 : 42;
      const pw = W - L - R, ph = H - T - B;
      const v = this.curView(); this.v = v;
      const rev = this.reverse();
      const sx = (x) => L + (rev ? (v.x1 - x) : (x - v.x0)) / ((v.x1 - v.x0) || 1) * pw;
      const sy = (y) => T + (v.y1 - y) / ((v.y1 - v.y0) || 1) * ph;
      this.lay = { L, R, T, B, pw, ph, sx, sy, ix: (px) => (rev ? v.x1 - (px - L) / pw * (v.x1 - v.x0) : v.x0 + (px - L) / pw * (v.x1 - v.x0)), iy: (py) => v.y1 - (py - T) / ph * (v.y1 - v.y0) };
      c.font = '11px Segoe UI, system-ui, sans-serif';
      // osy a mřížka
      if (!compact) {
        c.strokeStyle = '#eef0f3'; c.fillStyle = '#5b6475'; c.lineWidth = 1;
        const XT = M.ticks(Math.min(v.x0, v.x1), Math.max(v.x0, v.x1), Math.max(3, Math.round(pw / 90)));
        const xt = XT.ticks, dX = ST.stepDec(XT.step);
        c.textAlign = 'center'; c.textBaseline = 'top';
        for (const t of xt) { const X = sx(t); c.beginPath(); c.moveTo(X, T); c.lineTo(X, T + ph); c.stroke(); c.fillText(t.toFixed(dX), X, T + ph + 5); }
        const YT = M.ticks(v.y0, v.y1, Math.max(3, Math.round(ph / 60)));
        const yt = YT.ticks, dY = ST.stepDec(YT.step);
        c.textAlign = 'right'; c.textBaseline = 'middle';
        for (const t of yt) { const Y = sy(t); c.beginPath(); c.moveTo(L, Y); c.lineTo(L + pw, Y); c.stroke(); c.fillText(t.toFixed(dY), L - 6, Y); }
        c.strokeStyle = '#cfd4dc'; c.strokeRect(L + 0.5, T + 0.5, pw, ph);
        c.fillStyle = '#5b6475'; c.textAlign = 'center'; c.textBaseline = 'bottom';
        c.fillText(this.xTitle || window.SS.studio.uName(SS.units.x[this.xUnit]), L + pw / 2, H - 4);
        if (this.yLabel) { c.save(); c.translate(13, T + ph / 2); c.rotate(-Math.PI / 2); c.textBaseline = 'middle'; c.fillText(this.yLabel, 0, 0); c.restore(); }
      }
      c.save(); c.beginPath(); c.rect(L, T, pw, ph); c.clip();
      // oblasti
      for (const g of this.regions) {
        const a = sx(g.a), b = sx(g.b);
        c.fillStyle = g.fill || 'rgba(47,111,222,.10)'; c.fillRect(Math.min(a, b), T, Math.abs(b - a), ph);
        if (g.label && !compact) { c.fillStyle = g.ink || '#5b6475'; c.textAlign = 'center'; c.textBaseline = 'top'; c.fillText(g.label, (a + b) / 2, T + 4); }
      }
      if (this.zero) { c.strokeStyle = '#9aa3b2'; c.lineWidth = 1; c.beginPath(); c.moveTo(L, sy(0)); c.lineTo(L + pw, sy(0)); c.stroke(); }
      // výběr
      if (this.sel) { c.fillStyle = 'rgba(47,111,222,.15)'; c.fillRect(Math.min(this.sel.a, this.sel.b), T, Math.abs(this.sel.b - this.sel.a), ph); }
      // křivky (s mezerami tam, kde chybí data)
      for (const s of this.series) {
        if (!s.x || s.x.length < 2) continue;
        const step = Math.abs(M.typicalStep(s.x)) || 1;
        const [i0, i1] = M.rangeIdx(s.x, Math.min(v.x0, v.x1) - step * 2, Math.max(v.x0, v.x1) + step * 2);
        const n = i1 - i0; const stride = Math.max(1, Math.floor(n / (pw * 2)));
        c.beginPath(); let pen = false, px = NaN;
        const put = (i) => {
          const yv = s.y[i]; if (!Number.isFinite(yv)) { pen = false; return; }
          if (pen && s.x[i] - px > step * 4 * stride) pen = false;
          const X = sx(s.x[i]), Y = sy(yv); px = s.x[i];
          if (pen) c.lineTo(X, Y); else { c.moveTo(X, Y); pen = true; }
        };
        const ia = Math.max(0, i0 - 1), ib = Math.min(s.x.length, i1 + 1);
        if (stride === 1) for (let i = ia; i < ib; i++) put(i);
        // many points per pixel: min and max of each bucket (in order), so narrow peaks are never dropped
        else for (let i = ia; i < ib; i += stride) bucket(s.y, i, Math.min(ib, i + stride), put);
        if (s.fill) {
          // výplň mezi křivkou a fillTo (pole na stejné mřížce) nebo nulou
          c.save(); c.beginPath(); const i0f = Math.max(0, i0 - 1), i1f = Math.min(s.x.length, i1 + 1);
          for (let i = i0f; i < i1f; i += stride) { const X = sx(s.x[i]), Y = sy(s.y[i]); if (i === i0f) c.moveTo(X, Y); else c.lineTo(X, Y); }
          for (let i = i1f - 1; i >= i0f; i -= stride) c.lineTo(sx(s.x[i]), sy(s.fillTo ? s.fillTo[i] : 0));
          c.closePath(); c.fillStyle = s.fill; c.fill(); c.restore();
        }
        c.strokeStyle = s.color || '#2f6fde'; c.lineWidth = s.width || 1.3; c.globalAlpha = s.alpha != null ? s.alpha : 1;
        c.setLineDash(s.dash ? [5, 4] : []); c.lineJoin = 'round'; c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
      }
      // body (značky píků): trojúhelník nad křivkou
      for (const d of this.dots) {
        if (!Number.isFinite(d.y)) continue;
        const X = sx(d.x), Y = sy(d.y); if (X < L - 4 || X > L + pw + 4) continue;
        c.fillStyle = d.color || '#1d2330'; c.globalAlpha = d.alpha != null ? d.alpha : 1; c.beginPath();
        if (d.shape === 'ring') { c.strokeStyle = d.color; c.lineWidth = 1.5; c.arc(X, Y, 4, 0, 7); c.stroke(); }
        else { const z = d.size || 4; c.moveTo(X, Y - 3); c.lineTo(X - z, Y - 3 - z * 1.6); c.lineTo(X + z, Y - 3 - z * 1.6); c.closePath(); c.fill(); }
        c.globalAlpha = 1;
        if (d.label && !compact) { c.fillStyle = d.color; c.textAlign = 'center'; c.textBaseline = 'bottom'; c.fillText(d.label, X, Y - 4 - (d.size || 4) * 1.6); }
      }
      // značky
      // popisky značek: při překryvu do dalšího řádku
      const rowEnd = [];
      const lay = this.marks.map((mk) => ({ mk, X: sx(mk.x) })).sort((p, q) => p.X - q.X);
      for (const o of lay) {
        if (!o.mk.label || compact) { o.row = 0; continue; }
        const w = c.measureText(o.mk.label).width + 6; let r = 0;
        while (rowEnd[r] != null && rowEnd[r] > o.X - w / 2) r++;
        rowEnd[r] = o.X + w / 2; o.row = Math.min(r, 3);
      }
      const rowOf = new Map(lay.map((o) => [o.mk, o.row]));
      for (const mk of this.marks) {
        const X = sx(mk.x), ry = (rowOf.get(mk) || 0) * 13; c.strokeStyle = mk.color || '#d08a14'; c.lineWidth = mk.strong ? 1.5 : 1; c.setLineDash(mk.strong ? [] : [3, 3]); c.globalAlpha = mk.alpha != null ? mk.alpha : 1;
        c.beginPath(); c.moveTo(X, T + (mk.label ? 16 + ry : 0)); c.lineTo(X, T + ph); c.stroke(); c.setLineDash([]); c.lineWidth = 1; c.globalAlpha = 1;
        if (mk.label && !compact) {
          c.font = mk.strong ? 'bold 11px Segoe UI, system-ui, sans-serif' : '11px Segoe UI, system-ui, sans-serif';
          c.fillStyle = mk.color || '#d08a14'; c.textAlign = 'center'; c.textBaseline = 'top'; c.fillText(mk.label, X, T + 2 + ry);
          c.font = '11px Segoe UI, system-ui, sans-serif';
        }
      }
      // kurzor
      if (this.hover && !compact) {
        c.strokeStyle = 'rgba(29,35,48,.35)'; c.beginPath(); c.moveTo(this.hover.px, T); c.lineTo(this.hover.px, T + ph); c.stroke();
        for (const s of this.series) {
          if (s.ghost || !s.x || s.x.length < 2) continue;
          const xv = this.hover.x; if (xv < s.x[0] || xv > s.x[s.x.length - 1]) continue;
          const i = M.nearestIndex(s.x, xv); if (!Number.isFinite(s.y[i])) continue;
          c.fillStyle = s.color; c.beginPath(); c.arc(sx(s.x[i]), sy(s.y[i]), 3, 0, 7); c.fill();
        }
        const sn = this.hover.snap;
        if (sn) {
          // value of the point the cursor snaps to, next to it
          const t = `${this.fmtX(sn.x)} ; ${M.fmt(sn.y, 4)}`, X = sx(sn.x), Y = sy(sn.y), w = c.measureText(t).width + 10;
          const bx = X + 8 + w > L + pw ? X - 8 - w : X + 8, by = Math.max(T + 2, Math.min(T + ph - 20, Y - 22));
          c.fillStyle = 'rgba(255,255,255,.92)'; c.strokeStyle = sn.color || '#5b6475'; c.lineWidth = 1;
          c.beginPath(); c.rect(bx + 0.5, by + 0.5, w, 18); c.fill(); c.stroke();
          c.fillStyle = '#1d2330'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(t, bx + 5, by + 10);
        }
      }
      c.restore();
    }

    /** x with as many decimals as the visible span needs. */
    fmtX(x) { const v = this.v || this.curView(); const span = Math.abs(v.x1 - v.x0) || 1; return x.toFixed(Math.max(0, Math.min(4, 3 - Math.floor(Math.log10(span))))); }
    /** Nearest point of a curve to the cursor (same x, closest on screen). */
    snapAt(px, py) {
      let best = null, bd = Infinity;
      for (const s of this.series) {
        if (s.ghost || !s.x || s.x.length < 2) continue;
        const xv = this.lay.ix(px); if (xv < s.x[0] || xv > s.x[s.x.length - 1]) continue;
        const i = M.nearestIndex(s.x, xv); if (!Number.isFinite(s.y[i])) continue;
        const d = Math.abs(this.lay.sy(s.y[i]) - py); if (d < bd) { bd = d; best = { x: s.x[i], y: s.y[i], color: s.color, label: s.label }; }
      }
      return best;
    }
    // ---------- myš ----------
    pos(e) { const r = this.cv.getBoundingClientRect(); return { px: e.clientX - r.left, py: e.clientY - r.top }; }
    onWheel(e) {
      if (!this.lay || this.opt.compact) return; e.preventDefault();
      const p = this.pos(e); const xc = this.lay.ix(p.px); const v = this.curView();
      const k = e.deltaY > 0 ? 1.25 : 0.8;
      if (e.shiftKey || e.ctrlKey || p.px < this.lay.L) {
        // Y zoom around the cursor (the X axis stays)
        const yc = this.lay.iy(Math.max(this.lay.T, Math.min(this.lay.T + this.lay.ph, p.py)));
        const y0 = yc - (yc - v.y0) * k, y1 = yc + (v.y1 - yc) * k;
        const [f0, f1] = this.yRange(v.x0, v.x1);
        this.yView = k > 1 && y1 - y0 >= f1 - f0 ? null : { y0, y1 };
        this.render(); return;
      }
      let x0 = xc - (xc - v.x0) * k, x1 = xc + (v.x1 - xc) * k;
      const [d0, d1] = this.dataRange();
      if (x1 - x0 >= (d1 - d0)) { this.view = null; } else { x0 = Math.max(d0, x0); x1 = Math.min(d1, x1); this.view = { x0, x1 }; }
      this.render(); this.viewChanged();
    }
    onDown(e) {
      if (!this.lay || this.opt.compact || e.button !== 0) return;
      this.cv.setPointerCapture(e.pointerId);
      const p = this.pos(e);
      this.drag = { p, v: this.curView(), moved: false, y: !this.pick && p.px < this.lay.L }; // on the Y axis: move Y
      if (this.pick) this.sel = { a: p.px, b: p.px };
      else this.cv.style.cursor = 'grabbing';
    }
    onMove(e) {
      if (!this.lay) return;
      const p = this.pos(e);
      if (this.drag) {
        if (Math.abs(p.px - this.drag.p.px) > 3) this.drag.moved = true;
        if (this.pick) { this.sel.b = p.px; this.render(); return; }
        if (this.drag.y) {
          if (Math.abs(p.py - this.drag.p.py) > 3) this.drag.moved = true;
          const v = this.drag.v, dy = (p.py - this.drag.p.py) / this.lay.ph * (v.y1 - v.y0);
          this.yView = { y0: v.y0 + dy, y1: v.y1 + dy }; this.render(); return;
        }
        const v = this.drag.v; const kx = (v.x1 - v.x0) / this.lay.pw * (this.reverse() ? 1 : -1);
        const dx = (p.px - this.drag.p.px) * kx;
        const [d0, d1] = this.dataRange(); const span = v.x1 - v.x0;
        let x0 = v.x0 + dx; x0 = Math.max(d0, Math.min(d1 - span, x0));
        this.view = { x0, x1: x0 + span }; this.render(); this.viewChanged(); return;
      }
      const inPlot = p.px >= this.lay.L && p.px <= this.lay.L + this.lay.pw && p.py >= this.lay.T && p.py <= this.lay.T + this.lay.ph;
      this.hover = inPlot && !this.opt.compact ? { px: p.px, py: p.py, x: this.lay.ix(p.px), y: this.lay.iy(p.py) } : null;
      if (this.hover) this.hover.snap = this.snapAt(p.px, p.py);
      this.cv.style.cursor = !this.pick && !inPlot && p.px < this.lay.L ? 'ns-resize' : this.pick ? 'col-resize' : '';
      if (this.opt.onHover) this.opt.onHover(this.hover);
      this.render();
    }
    onUp(e) {
      const d = this.drag; this.drag = null; if (!d) return;
      this.cv.style.cursor = this.pick ? 'col-resize' : '';
      if (this.pick) {
        const a = this.lay.ix(this.sel.a), b = this.lay.ix(this.sel.b);
        const cb = this.pick.cb; this.cancelPick();
        if (Math.abs(b - a) > 0) cb(Math.min(a, b), Math.max(a, b));
        return;
      }
      if (!d.moved && this.opt.onClick) { const p = this.pos(e); this.opt.onClick({ x: this.lay.ix(p.px), y: this.lay.iy(p.py) }); }
    }
  }
  ST.Chart = Chart;

  /** Malý náhled křivky do <canvas> (bez os). */
  ST.thumb = (cv, series, opt = {}) => {
    const r = cv.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    const W = Math.max(20, r.width || opt.w || 200), H = Math.max(20, r.height || opt.h || 60);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of series) for (let i = 0; i < s.x.length; i++) { if (!Number.isFinite(s.y[i])) continue; x0 = Math.min(x0, s.x[i]); x1 = Math.max(x1, s.x[i]); y0 = Math.min(y0, s.y[i]); y1 = Math.max(y1, s.y[i]); }
    if (opt.range) { x0 = opt.range[0]; x1 = opt.range[1]; }
    if (!Number.isFinite(x0)) return;
    const pad = (y1 - y0) * 0.08 || 1; y0 -= pad; y1 += pad;
    const rev = opt.reverse !== false;
    const sx = (x) => 3 + (rev ? (x1 - x) : (x - x0)) / ((x1 - x0) || 1) * (W - 6), sy = (y) => 3 + (y1 - y) / ((y1 - y0) || 1) * (H - 6);
    if (opt.zero) { c.strokeStyle = '#e3e6eb'; c.beginPath(); c.moveTo(0, sy(0)); c.lineTo(W, sy(0)); c.stroke(); }
    for (const s of series) {
      const step = Math.abs(M.typicalStep(s.x)) || 1; const stride = Math.max(1, Math.floor(s.x.length / (W * 1.5)));
      c.beginPath(); let pen = false, px = NaN;
      const put = (i) => {
        if (!Number.isFinite(s.y[i])) { pen = false; return; }
        if (pen && s.x[i] - px > step * 4 * stride) pen = false;
        const X = sx(s.x[i]), Y = sy(s.y[i]); px = s.x[i]; if (pen) c.lineTo(X, Y); else { c.moveTo(X, Y); pen = true; }
      };
      if (stride === 1) for (let i = 0; i < s.x.length; i++) put(i);
      else for (let i = 0; i < s.x.length; i += stride) bucket(s.y, i, Math.min(s.x.length, i + stride), put);
      c.strokeStyle = s.color || '#2f6fde'; c.lineWidth = s.width || 1; c.setLineDash(s.dash ? [3, 3] : []); c.stroke(); c.setLineDash([]);
    }
  };
})();
