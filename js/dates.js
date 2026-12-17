// Utilidades de fecha basadas en "día" = días desde epoch (UTC), sin husos horarios.
export const toDay = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
};
export const fromDay = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const yearOf = (iso) => Number(String(iso).slice(0, 4));
export const yearEnd = (y) => `${y}-12-31`;
