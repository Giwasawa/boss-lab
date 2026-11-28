// Building the page without ever handing text to the HTML parser.
//
// Everything a visitor's file contributes reaches the page through textContent or
// createTextNode. There is no innerHTML anywhere in this site.

/** h('td', {class: 'neg'}, 'text', childNode, ...) */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (id) => document.getElementById(id);

export function clear(el) {
  el.replaceChildren();
  return el;
}

const DASH = '—';

export function gp(v) {
  if (v === null || v === undefined) return DASH;
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (a >= 1e9) return sign + (a / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return sign + (a / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return sign + (a / 1e3).toFixed(1) + 'K';
  return sign + a.toLocaleString('en-GB');
}

export function signedGp(v) {
  if (v === null || v === undefined) return DASH;
  return (v > 0 ? '+' : '') + gp(v);
}

export function pct(v) {
  return v === null || v === undefined ? DASH : (v * 100).toFixed(1) + '%';
}

export function mmss(s) {
  if (s === null || s === undefined) return DASH;
  const m = Math.floor(s / 60);
  if (m >= 60) return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  return m + ':' + String(s % 60).padStart(2, '0');
}

export function int(v) {
  return v === null || v === undefined ? DASH : Number(v).toLocaleString('en-GB');
}

/** An ISO time shown in the visitor's own time zone, as "2026-11-27 22:09". */
export function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
