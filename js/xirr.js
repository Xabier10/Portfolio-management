// TIR anualizada (XIRR) de flujos irregulares: [{ date: 'YYYY-MM-DD', amount }]
// Convención: aportaciones negativas, retiros/valor final positivos.
import { toDay } from './dates.js';

export function xirr(flows) {
  const f = flows.filter((x) => Number.isFinite(x.amount) && x.amount !== 0);
  if (f.length < 2 || !f.some((x) => x.amount > 0) || !f.some((x) => x.amount < 0)) return null;
  const d0 = Math.min(...f.map((x) => toDay(x.date)));
  const t = f.map((x) => (toDay(x.date) - d0) / 365);
  // Con menos de ~1 mes de historia la anualización no tiene sentido
  if (Math.max(...t) < 30 / 365) return null;
  const npv = (r) => f.reduce((s, x, i) => s + x.amount / Math.pow(1 + r, t[i]), 0);

  // Bisección robusta en (-0.9999, 100)
  let lo = -0.9999, hi = 10;
  let flo = npv(lo), fhi = npv(hi);
  while (flo * fhi > 0 && hi < 1000) { hi *= 2; fhi = npv(hi); }
  if (flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-7) return mid;
    if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}
