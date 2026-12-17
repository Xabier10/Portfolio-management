// CSV: parser genérico (separador , ; o tabulador; comillas) y exportación.
const TX_HEADERS = ['type', 'ticker', 'shares', 'cost', 'date', 'broker', 'fxDkk', 'notes', 'id'];
const DIV_HEADERS = ['ticker', 'date', 'gross', 'withheld', 'currency', 'broker', 'fxDkk', 'notes', 'id'];

const esc = (v) => {
  const s = String(v ?? '');
  return /[",;\n\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (headers, rows) =>
  [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');

export const lotsToCsv = (lots) => toCsv(TX_HEADERS, lots);
export const dividendsToCsv = (d) => toCsv(DIV_HEADERS, d);

export function detectSeparator(line) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (!q && ch in counts) counts[ch]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

/** Devuelve filas como arrays de strings. */
export function parseCsv(text, sep) {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  sep ??= detectSeparator(src.split('\n', 1)[0]);
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Número tolerante a formatos "1.234,56", "1,234.56", "-1 234,5", "(12.3)". */
export function parseNumber(v) {
  if (v == null) return NaN;
  let s = String(v).trim().replace(/[\s\u00a0']/g, '').replace(/[^\d,.\-()+eE]/g, '');
  if (!s) return NaN;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  const nc = (s.match(/,/g) || []).length, nd = (s.match(/\./g) || []).length;
  if (lc > -1 && ld > -1) {
    // El último separador es el decimal
    s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (nc > 1) s = s.replace(/,/g, ''); // 1,234,567
  else if (nc === 1) s = s.replace(',', '.'); // 12,5 (coma decimal europea)
  else if (nd > 1) s = s.replace(/\./g, ''); // 1.234.567
  const n = Number(s);
  return neg ? -n : n;
}

/** Importación del formato propio (exportado por esta app). */
export function csvToLots(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((cells) => {
    const o = Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').trim()]));
    return {
      ...o,
      type: o.type || 'buy',
      shares: parseNumber(o.shares),
      cost: parseNumber(o.cost),
      fxDkk: o.fxdkk ? parseNumber(o.fxdkk) : undefined,
      id: o.id || undefined,
    };
  });
}
