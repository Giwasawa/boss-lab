// Small SVG charts, drawn by hand so the page needs no chart library.
//
// Every chart is an <svg role="img"> with an aria-label that says what it shows,
// and each mark carries a <title> so its value can be read on hover.

const NS = 'http://www.w3.org/2000/svg';
const AXIS = '#6b5f4c';
const GRID = 'rgba(255, 225, 160, 0.09)';

function s(tag, attrs, text) {
  const el = document.createElementNS(NS, tag);
  for (const k of Object.keys(attrs || {})) el.setAttribute(k, String(attrs[k]));
  if (text !== undefined) el.textContent = text;
  return el;
}

function titled(el, text) {
  el.append(s('title', {}, text));
  return el;
}

/** Round tick values covering [lo, hi]. */
function ticks(lo, hi, want) {
  if (hi <= lo) return [lo];
  const raw = (hi - lo) / Math.max(1, want);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw) || 10 * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

function frame(el, opts) {
  el.replaceChildren();
  const W = Math.max(280, Math.floor(el.clientWidth || 600));
  const H = opts.height || 250;
  const m = { t: 12, r: 14, b: opts.xLabel ? 44 : 30, l: opts.left || 46 };
  const svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': opts.ariaLabel });
  el.append(svg);
  return { svg, W, H, m, x0: m.l, x1: W - m.r, y0: H - m.b, y1: m.t };
}

function yAxis(f, lo, hi, format) {
  const y = (v) => f.y0 + (v - lo) / (hi - lo || 1) * (f.y1 - f.y0);
  for (const v of ticks(lo, hi, 5)) {
    f.svg.append(s('line', { x1: f.x0, x2: f.x1, y1: y(v), y2: y(v), stroke: v === 0 ? AXIS : GRID }));
    f.svg.append(s('text', { x: f.x0 - 6, y: y(v) + 4, 'text-anchor': 'end' }, format(v)));
  }
  return y;
}

function xLabel(f, text) {
  if (text) f.svg.append(s('text', { x: (f.x0 + f.x1) / 2, y: f.H - 6, 'text-anchor': 'middle' }, text));
}

export function emptyChart(el, text) {
  el.replaceChildren();
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  el.append(p);
}

/**
 * Lines over a numeric x axis.
 * series: [{label, color, dash, points: [[x, y], ...], dots}]
 */
export function lineChart(el, opts) {
  const f = frame(el, opts);
  const [xa, xb] = opts.xDomain;
  const [ya, yb] = opts.yDomain;
  const x = (v) => f.x0 + (v - xa) / (xb - xa || 1) * (f.x1 - f.x0);
  const y = yAxis(f, ya, yb, opts.yFormat);
  const xt = opts.xTicks || ticks(xa, xb, f.W < 420 ? 5 : 10);
  for (const v of xt) {
    f.svg.append(s('line', { x1: x(v), x2: x(v), y1: f.y0, y2: f.y0 + 4, stroke: AXIS }));
    f.svg.append(s('text', { x: x(v), y: f.y0 + 17, 'text-anchor': 'middle' }, opts.xFormat(v)));
  }
  f.svg.append(s('line', { x1: f.x0, x2: f.x1, y1: f.y0, y2: f.y0, stroke: AXIS }));
  xLabel(f, opts.xLabel);
  for (const mark of opts.marks || []) {
    f.svg.append(titled(s('line', {
      x1: x(mark.x), x2: x(mark.x), y1: f.y0, y2: f.y1, stroke: mark.color, 'stroke-dasharray': '3 4', 'stroke-width': 1,
    }), mark.label));
  }
  for (const sr of opts.series) {
    if (!sr.points.length) continue;
    const d = sr.points.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join(' ');
    const path = s('path', { d, fill: 'none', stroke: sr.color, 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
    if (sr.dash) path.setAttribute('stroke-dasharray', sr.dash);
    f.svg.append(titled(path, sr.label));
    if (sr.dots || sr.points.length === 1) {
      for (const p of sr.points) {
        f.svg.append(titled(s('circle', { cx: x(p[0]), cy: y(p[1]), r: 3, fill: sr.color }),
          sr.label + ': ' + opts.yFormat(p[1]) + ' at ' + opts.xFormat(p[0])));
      }
    }
  }
}

/**
 * One column per category. `stacks` pile upwards, `down` hangs below zero, `ticks`
 * are short markers across a column, and `line` runs over the columns.
 */
export function columnChart(el, opts) {
  const f = frame(el, opts);
  const n = opts.categories.length;
  const sumUp = (i) => opts.stacks.reduce((a, st) => a + (st.values[i] || 0), 0);
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < n; i++) {
    hi = Math.max(hi, sumUp(i), opts.ticks ? opts.ticks.values[i] || 0 : 0, opts.line ? opts.line.values[i] : 0);
    lo = Math.min(lo, opts.down ? -(opts.down.values[i] || 0) : 0, opts.line ? opts.line.values[i] : 0);
  }
  if (hi === lo) hi = lo + 1;
  const pad = (hi - lo) * 0.06;
  const y = yAxis(f, lo < 0 ? lo - pad : 0, hi + pad, opts.yFormat);
  const band = (f.x1 - f.x0) / Math.max(1, n);
  const bw = Math.min(46, band * 0.62);
  const cx = (i) => f.x0 + band * (i + 0.5);
  opts.categories.forEach((label, i) => {
    f.svg.append(s('text', { x: cx(i), y: f.y0 + 17, 'text-anchor': 'middle' }, label));
    let base = 0;
    for (const st of opts.stacks) {
      const v = st.values[i] || 0;
      if (v > 0) {
        f.svg.append(titled(s('rect', {
          x: cx(i) - bw / 2, width: bw, y: y(base + v), height: Math.max(1, y(base) - y(base + v)), fill: st.color,
        }), opts.what + ' ' + label + ', ' + st.label + ': ' + opts.yFormat(v)));
      }
      base += v;
    }
    if (opts.down) {
      const v = opts.down.values[i] || 0;
      if (v > 0) {
        f.svg.append(titled(s('rect', {
          x: cx(i) - bw / 2, width: bw, y: y(0), height: Math.max(1, y(-v) - y(0)), fill: opts.down.color,
        }), opts.what + ' ' + label + ', ' + opts.down.label + ': ' + opts.yFormat(v)));
      }
    }
    if (opts.ticks && opts.ticks.values[i] !== null && opts.ticks.values[i] !== undefined) {
      const v = opts.ticks.values[i];
      f.svg.append(titled(s('line', {
        x1: cx(i) - bw / 2 - 4, x2: cx(i) + bw / 2 + 4, y1: y(v), y2: y(v), stroke: opts.ticks.color, 'stroke-width': 3,
      }), opts.what + ' ' + label + ', ' + opts.ticks.label + ': ' + opts.yFormat(v)));
    }
  });
  if (opts.line && n) {
    const d = opts.line.values.map((v, i) => (i ? 'L' : 'M') + cx(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
    f.svg.append(s('path', { d, fill: 'none', stroke: opts.line.color, 'stroke-width': 2.5 }));
    opts.line.values.forEach((v, i) => {
      f.svg.append(titled(s('circle', { cx: cx(i), cy: y(v), r: 3.5, fill: opts.line.color }),
        opts.what + ' ' + opts.categories[i] + ', ' + opts.line.label + ': ' + opts.yFormat(v)));
    });
  }
  xLabel(f, opts.xLabel);
}
