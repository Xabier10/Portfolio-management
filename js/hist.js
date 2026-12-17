// Series históricas diarias (cierres) compactas: { days: [int], close: [float] }
import { toDay } from './dates.js';

/** Último cierre con fecha <= iso. null si no hay datos suficientes. */
export function closeOn(series, iso, { maxGapDays = 10 } = {}) {
  if (!series?.days?.length) return null;
  const target = toDay(iso);
  const { days, close } = series;
  let lo = 0, hi = days.length - 1, idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (days[mid] <= target) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (idx < 0 || target - days[idx] > maxGapDays) return null; // sin dato cercano: no fiable
  return close[idx];
}

/** Fusiona puntos nuevos en una serie existente (sin duplicados, ordenada). */
export function mergeSeries(a, b) {
  const map = new Map();
  for (const s of [a, b]) {
    if (!s?.days) continue;
    s.days.forEach((d, i) => Number.isFinite(s.close[i]) && map.set(d, s.close[i]));
  }
  const days = [...map.keys()].sort((x, y) => x - y);
  return { days, close: days.map((d) => map.get(d)) };
}
