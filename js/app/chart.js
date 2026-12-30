// app/chart.js — professional candlestick chart on <canvas> (no dependencies)
// Features: pan/zoom, EMA20/50/200 overlays, volume, historical signal markers,
// entry/stop/target overlays for the selected signal, crosshair with OHLC readout.

const COLORS = {
  up: '#26a69a', down: '#ef5350', upDim: 'rgba(38,166,154,0.45)', downDim: 'rgba(239,83,80,0.45)',
  grid: 'rgba(140,152,174,0.10)', axis: '#787b86', text: '#d1d4dc',
  ema20: '#f0b90b', ema50: '#3fa9f5', ema200: '#ab47bc',
  entry: '#e8e8e8', stop: '#ef5350', target: '#26a69a', sr: '#4dd0e1',
  signalBand: 'rgba(240,185,11,0.10)', signalLine: '#f0b90b',
};

export class CandleChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.candles = [];
    this.ind = null;            // {ema20, ema50, ema200}
    this.signalIdx = new Set(); // candle indices with a base signal
    this.selected = null;       // signal record (with outcome) to overlay
    this.view = { start: 0, count: 200 };
    this.hover = null;          // {x, y}
    this.showEMAs = true;
    this.showSignals = true;
    this.dragging = false;
    this.dragStart = null;
    this._bind();
  }

  setData(candles, indicators) {
    this.candles = candles;
    this.ind = indicators;
    const n = candles.length;
    this.view.count = Math.min(this.view.count, Math.max(30, n));
    this.view.start = Math.max(0, n - this.view.count);
    this.render();
  }
  setSignals(indices) { this.signalIdx = new Set(indices); this.render(); }
  setSelected(record) { this.selected = record; if (record) this.scrollTo(record.index, Math.max(this.view.count, 140)); else this.render(); }
  setShowEMAs(v) { this.showEMAs = v; this.render(); }
  setShowSignals(v) { this.showSignals = v; this.render(); }

  scrollTo(idx, count = null) {
    if (count) this.view.count = Math.min(Math.max(40, count), this.candles.length);
    this.view.start = Math.round(idx - this.view.count * 0.35);
    this.clampView();
    this.render();
  }
  clampView() {
    const n = this.candles.length;
    this.view.count = Math.min(Math.max(25, this.view.count), Math.max(25, n));
    this.view.start = Math.min(Math.max(0, this.view.start), Math.max(0, n - this.view.count));
  }

  _bind() {
    const c = this.canvas;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left;
      this._zoom(x, e.deltaY < 0 ? 0.88 : 1.14, rect.width);
    }, { passive: false });
    c.addEventListener('mousedown', (e) => { this.dragging = true; this.dragStart = { x: e.clientX, start: this.view.start }; c.style.cursor = 'grabbing'; });
    window.addEventListener('mouseup', () => { this.dragging = false; c.style.cursor = 'crosshair'; });
    c.addEventListener('mousemove', (e) => {
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      if (this.dragging && this.dragStart) {
        const barsPerPx = this.view.count / Math.max(1, this._plotW(rect.width));
        this.view.start = this.dragStart.start - (x - this.dragStart.x) * barsPerPx;
        this.clampView();
      }
      this.hover = { x, y };
      this.render();
    });
    c.addEventListener('mouseleave', () => { this.hover = null; this.render(); });
    c.addEventListener('dblclick', () => { this.view.start = Math.max(0, this.candles.length - this.view.count); this.render(); });
  }

  _plotW(w) { return Math.max(10, w - 68); }
  _zoom(x, factor, w) {
    const plotW = this._plotW(w);
    const focus = this.view.start + (x / plotW) * this.view.count;
    const newCount = Math.min(Math.max(25, this.view.count * factor), this.candles.length);
    this.view.count = newCount;
    this.view.start = focus - (x / plotW) * newCount;
    this.clampView();
    this.render();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(320, rect.width), h = Math.max(280, rect.height || 460);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.render();
  }

  render() {
    const ctx = this.ctx, canvas = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.width / dpr, H = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#131722';
    ctx.fillRect(0, 0, W, H);
    const cs = this.candles;
    if (!cs.length) { this._empty(ctx, W, H); return; }

    const axisW = 64, timeH = 22;
    const plotW = W - axisW, plotH = H - timeH;
    const volH = Math.round(plotH * 0.16);
    const priceBottom = plotH - volH - 6;

    const start = Math.floor(this.view.start);
    const end = Math.min(cs.length, Math.ceil(this.view.start + this.view.count));
    const visible = cs.slice(start, end);
    let lo = Infinity, hi = -Infinity;
    for (const c of visible) { if (c.l < lo) lo = c.l; if (c.h > hi) hi = c.h; }
    // include overlays in scale
    if (this.selected?.outcome) {
      hi = Math.max(hi, ...this.selected.outcome.targets, this.selected.outcome.entry);
      lo = Math.min(lo, this.selected.outcome.stop);
    }
    const pad = (hi - lo) * 0.06 || hi * 0.01;
    lo -= pad; hi += pad;
    if (this.showEMAs && this.ind) {
      for (let i = start; i < end; i++) {
        for (const key of ['ema20', 'ema50', 'ema200']) {
          const v = this.ind[key]?.[i];
          if (Number.isFinite(v)) { if (v > hi) hi = v; if (v < lo) lo = v; }
        }
      }
    }
    const yOf = (p) => priceBottom - ((p - lo) / (hi - lo)) * (priceBottom - 8);
    const barW = plotW / this.view.count;
    const xOf = (i) => (i - this.view.start) * barW + barW / 2;

    // grid + price axis
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const gridLines = 6;
    for (let g = 0; g <= gridLines; g++) {
      const p = lo + (hi - lo) * (g / gridLines);
      const y = yOf(p);
      ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(plotW, y); ctx.stroke();
      ctx.fillStyle = COLORS.axis; ctx.textAlign = 'left';
      ctx.fillText(fmtAxisPrice(p), plotW + 6, y);
    }
    // time axis
    const tickEvery = Math.max(1, Math.floor(this.view.count / 6));
    ctx.textAlign = 'center';
    for (let i = start - (start % tickEvery); i < end; i += tickEvery) {
      const x = xOf(i);
      if (x < 20 || x > plotW - 30) continue;
      ctx.fillStyle = COLORS.axis;
      ctx.fillText(fmtAxisTime(cs[i].t), x, H - timeH / 2);
    }

    // volume bars
    let volMax = 0;
    for (const c of visible) if (c.v > volMax) volMax = c.v;
    for (let i = start; i < end; i++) {
      const c = cs[i];
      const bh = volMax ? (c.v / volMax) * (volH - 4) : 0;
      ctx.fillStyle = c.c >= c.o ? COLORS.upDim : COLORS.downDim;
      ctx.fillRect(xOf(i) - Math.max(1, barW * 0.33), plotH - bh, Math.max(2, barW * 0.66), bh);
    }

    // selected signal band (behind candles)
    if (this.selected && this.selected.index >= start && this.selected.index < end) {
      const x = xOf(this.selected.index);
      ctx.fillStyle = COLORS.signalBand;
      ctx.fillRect(x - barW, 0, barW * 2, priceBottom);
    }

    // candles
    for (let i = start; i < end; i++) {
      const c = cs[i], x = xOf(i);
      const up = c.c >= c.o;
      ctx.strokeStyle = up ? COLORS.up : COLORS.down;
      ctx.fillStyle = up ? COLORS.up : COLORS.down;
      ctx.lineWidth = Math.max(1, barW * 0.08);
      ctx.beginPath(); ctx.moveTo(x, yOf(c.h)); ctx.lineTo(x, yOf(c.l)); ctx.stroke();
      const bw = Math.max(1.5, barW * 0.66);
      const yO = yOf(c.o), yC = yOf(c.c);
      const top = Math.min(yO, yC), hgt = Math.max(1, Math.abs(yC - yO));
      if (up) { ctx.fillStyle = 'rgba(38,166,154,0.32)'; ctx.fillRect(x - bw / 2, top, bw, hgt); ctx.strokeRect(x - bw / 2, top, bw, hgt); }
      else { ctx.fillRect(x - bw / 2, top, bw, hgt); }
    }

    // EMAs
    if (this.showEMAs && this.ind) {
      const drawLine = (arr, color) => {
        ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.beginPath();
        let started = false;
        for (let i = start; i < end; i++) {
          const v = arr?.[i];
          if (!Number.isFinite(v)) { started = false; continue; }
          const x = xOf(i), y = yOf(v);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawLine(this.ind.ema200, COLORS.ema200);
      drawLine(this.ind.ema50, COLORS.ema50);
      drawLine(this.ind.ema20, COLORS.ema20);
    }

    // historical signal markers
    if (this.showSignals) {
      for (const idx of this.signalIdx) {
        if (idx < start || idx >= end) continue;
        const x = xOf(idx), y = yOf(cs[idx].h) - 10;
        ctx.fillStyle = COLORS.signalLine;
        ctx.beginPath();
        ctx.moveTo(x, y - 5); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 5); ctx.lineTo(x - 5, y); ctx.closePath(); ctx.fill();
      }
    }

    // selected overlays: entry / stop / targets / swing S/R
    if (this.selected?.outcome) {
      const o = this.selected.outcome;
      const drawLevel = (price, color, label, dash = [6, 4]) => {
        if (!Number.isFinite(price)) return;
        const y = yOf(price);
        ctx.strokeStyle = color; ctx.lineWidth = 1.3; ctx.setLineDash(dash);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(plotW, y); ctx.stroke();
        ctx.setLineDash([]);
        // label chip on the right axis
        const text = `${label} ${fmtAxisPrice(price)}`;
        ctx.font = '10px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(text).width + 8;
        ctx.fillStyle = color;
        ctx.fillRect(plotW - tw - 4, y - 8, tw, 15);
        ctx.fillStyle = '#0b0e11'; ctx.textAlign = 'left';
        ctx.fillText(text, plotW - tw, y);
      };
      o.targets.forEach((t, k) => drawLevel(t, `rgba(38,166,154,${0.95 - k * 0.17})`, `${k + 1}R`));
      drawLevel(o.entry, COLORS.entry, 'ENTRY', [2, 3]);
      drawLevel(o.stop, COLORS.stop, 'STOP');
      // signal candle outline
      const si = this.selected.index;
      if (si >= start && si < end) {
        const x = xOf(si), bw = Math.max(6, barW * 0.8);
        ctx.strokeStyle = COLORS.signalLine; ctx.lineWidth = 2;
        const yO = yOf(cs[si].o), yC = yOf(cs[si].c);
        ctx.strokeRect(x - bw / 2, Math.min(yO, yC) - 2, bw, Math.abs(yC - yO) + 4);
      }
    }

    // crosshair + legend
    if (this.hover && this.hover.x < plotW) {
      const i = Math.round(this.view.start + this.hover.x / barW - 0.5);
      if (i >= 0 && i < cs.length) {
        const c = cs[i];
        ctx.strokeStyle = 'rgba(209,212,220,0.35)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(xOf(i), 0); ctx.lineTo(xOf(i), priceBottom); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, this.hover.y); ctx.lineTo(plotW, this.hover.y); ctx.stroke();
        ctx.setLineDash([]);
        if (this.hover.y < priceBottom) {
          const price = lo + (hi - lo) * (1 - (this.hover.y - 8) / (priceBottom - 8));
          ctx.fillStyle = '#2a2e39';
          ctx.fillRect(plotW, this.hover.y - 9, axisW, 17);
          ctx.fillStyle = COLORS.text; ctx.textAlign = 'left';
          ctx.fillText(fmtAxisPrice(price), plotW + 6, this.hover.y);
        }
        this._legend(ctx, c, i);
      }
    } else if (cs.length) {
      this._legend(ctx, cs[Math.min(end - 1, cs.length - 1)], Math.min(end - 1, cs.length - 1));
    }

    // legend for EMA colors
    ctx.font = '10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    let lx = 10;
    const legend = [['EMA20', COLORS.ema20], ['EMA50', COLORS.ema50], ['EMA200', COLORS.ema200]];
    for (const [lab, col] of legend) {
      ctx.fillStyle = col; ctx.fillRect(lx, 8, 14, 3);
      ctx.fillStyle = '#b2b5be'; ctx.fillText(lab, lx + 18, 10);
      lx += 62;
    }
  }

  _legend(ctx, c, i) {
    const o = c.o, h = c.h, l = c.l, cl = c.c;
    const chg = (cl - o) / o * 100;
    const up = cl >= o;
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    const txt = `${new Date(c.t).toISOString().slice(0, 16).replace('T', ' ')}   O ${fmtAxisPrice(o)}  H ${fmtAxisPrice(h)}  L ${fmtAxisPrice(l)}  C ${fmtAxisPrice(cl)}  ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%  Vol ${fmtVol(c.v)}`;
    ctx.fillStyle = 'rgba(19,23,34,0.85)';
    ctx.fillRect(8, 20, ctx.measureText(txt).width + 14, 18);
    ctx.fillStyle = up ? COLORS.up : COLORS.down;
    ctx.fillText(txt, 15, 29);
  }

  _empty(ctx, W, H) {
    ctx.fillStyle = COLORS.axis;
    ctx.font = '13px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('No data loaded — fetch BTCUSDT from Binance, import a CSV, or load the synthetic demo dataset.', W / 2, H / 2);
  }
}

function fmtAxisPrice(p) {
  if (p >= 1000) return p.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (p >= 1) return p.toFixed(2);
  return p.toPrecision(4);
}
function fmtAxisTime(t) {
  const d = new Date(t);
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
function fmtVol(v) {
  if (v >= 1000) return `${(v / 1000).toFixed(2)}k`;
  return v.toFixed(1);
}
