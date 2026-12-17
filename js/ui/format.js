// Formateo de números, fechas y utilidades de DOM.
let privacy = false;
export const setPrivacy = (v) => (privacy = !!v);

const cache = new Map();
const nf = (opts) => {
  const k = JSON.stringify(opts);
  if (!cache.has(k)) cache.set(k, new Intl.NumberFormat('es-ES', { useGrouping: 'always', ...opts }));
  return cache.get(k);
};
const ok = (v) => v != null && Number.isFinite(v);

export function money(v, ccy, { sign = false, digits = 2 } = {}) {
  if (!ok(v)) return '—';
  if (privacy) return '•••';
  return nf({
    style: 'currency', currency: ccy || 'DKK', signDisplay: sign ? 'exceptZero' : 'auto',
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(v);
}
/** Importe compacto sin decimales para cifras grandes. */
export const moneyShort = (v, ccy, o = {}) => money(v, ccy, { ...o, digits: Math.abs(v) >= 10000 ? 0 : 2 });
export function num(v, { sign = false, digits = 2 } = {}) {
  if (!ok(v)) return '—';
  if (privacy) return '•••';
  return nf({ minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: sign ? 'exceptZero' : 'auto' }).format(v);
}
export const unit = (v, ccy) => money(v, ccy, { digits: ok(v) && Math.abs(v) < 1 ? 4 : 2 });
export const unitNum = (v) => num(v, { digits: ok(v) && Math.abs(v) < 1 ? 4 : 2 });
export const qty = (v) => (!ok(v) ? '—' : privacy ? '•••' : nf({ maximumFractionDigits: 6 }).format(v));
export const pct = (v, { sign = true, digits = 2 } = {}) =>
  !ok(v) ? '—' : nf({ style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: sign ? 'exceptZero' : 'auto' }).format(v);
export const tone = (v) => (!ok(v) || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'down');
export const fmtDate = (d) =>
  new Date(d + 'T00:00:00').toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
export const timeAgo = (ts) => {
  if (!ts) return 'nunca';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'ahora mismo';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(ts).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
};
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
