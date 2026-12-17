// "Libro de operaciones": un único CSV legible y editable (Numbers, Excel, Notas…)
// que es la fuente de verdad de compras, ventas y dividendos. Se guarda en iCloud
// u otra nube y se carga en la app cada vez que cambia.
//
// tipo;ticker;acciones;importe;fecha;broker;retencion;divisa;cambio_dkk;notas
// compra;NOVO-B.CO;50;25000;2022-03-10;Saxo;;;;
// venta;AAPL;5;1100;10/02/2025;Saxo;;;;
// dividendo;AAPL;;7,50;2025-05-15;Saxo;1,13;USD;;
//
// importe: compra = coste total con comisiones · venta = importe neto recibido · dividendo = bruto
// Líneas que empiezan por # son comentarios. Separador ; o , (se detecta). Decimales con coma o punto.
import { parseCsv, parseNumber } from './csv.js';
import { parseDate, hashId } from './importers.js';
import { sanitizeLot, sanitizeDividend } from './store.js';

export const LEDGER_HEADER = ['tipo', 'ticker', 'acciones', 'importe', 'fecha', 'broker', 'retencion', 'divisa', 'cambio_dkk', 'notas'];

const ALIASES = {
  tipo: ['tipo', 'type', 'operación', 'operacion'],
  ticker: ['ticker', 'símbolo', 'simbolo', 'symbol', 'valor'],
  acciones: ['acciones', 'shares', 'cantidad', 'nº acciones', 'n acciones', 'antal'],
  importe: ['importe', 'coste', 'coste total', 'cost', 'amount', 'bruto', 'total', 'beløb'],
  fecha: ['fecha', 'date', 'dato'],
  broker: ['broker', 'cuenta', 'depot'],
  retencion: ['retencion', 'retención', 'withheld', 'kildeskat'],
  divisa: ['divisa', 'moneda', 'currency', 'valuta'],
  cambio_dkk: ['cambio_dkk', 'cambio dkk', 'fxdkk', 'fx_dkk', 'tipo de cambio'],
  notas: ['notas', 'notes', 'nota'],
};

const TYPES = [
  ['buy', /^(compra|buy|købt?|kob|c)$/i],
  ['sell', /^(venta|sell|solgt|salg|v)$/i],
  ['dividend', /^(dividendo|dividend|udbytte|div|d)$/i],
];

/** Devuelve { lots, dividends, errors: [{ line, message }] } */
export function parseLedgerCsv(text) {
  const clean = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l, i) => ({ l, n: i + 1 }))
    .filter(({ l }) => l.trim() && !l.trim().startsWith('#'));
  if (!clean.length) return { lots: [], dividends: [], errors: [] };
  const rows = parseCsv(clean.map((x) => x.l).join('\n'));
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = {};
  for (const [k, names] of Object.entries(ALIASES)) {
    const i = head.findIndex((h) => names.includes(h));
    if (i >= 0) col[k] = i;
  }
  const missing = ['tipo', 'ticker', 'importe', 'fecha', 'broker'].filter((k) => col[k] == null);
  if (missing.length) {
    return { lots: [], dividends: [], errors: [{ line: clean[0].n, message: `Faltan columnas: ${missing.join(', ')}` }] };
  }

  const lots = [], dividends = [], errors = [];
  const seen = new Map();
  rows.slice(1).forEach((r, idx) => {
    const line = clean[idx + 1]?.n ?? idx + 2;
    const get = (k) => (col[k] != null ? String(r[col[k]] ?? '').trim() : '');
    try {
      const type = TYPES.find(([, rx]) => rx.test(get('tipo')))?.[0];
      if (!type) throw new Error(`tipo «${get('tipo')}» no válido (compra, venta o dividendo)`);
      const date = parseDate(get('fecha'));
      if (!date) throw new Error(`fecha «${get('fecha')}» no válida`);
      const amount = parseNumber(get('importe'));
      const fx = get('cambio_dkk') ? parseNumber(get('cambio_dkk')) : undefined;
      // id estable: mismo contenido → mismo id (repetidos idénticos se numeran)
      const sig = [type, get('ticker').toUpperCase(), get('acciones'), get('importe'), date, get('broker')].join('|');
      const k = (seen.get(sig) || 0) + 1;
      seen.set(sig, k);
      const id = hashId(`${sig}|${k}`);
      if (type === 'dividend') {
        dividends.push(sanitizeDividend({
          id, ticker: get('ticker'), date, gross: amount, withheld: get('retencion') ? parseNumber(get('retencion')) : 0,
          currency: get('divisa'), broker: get('broker'), notes: get('notas'), fxDkk: fx,
        }));
      } else {
        lots.push(sanitizeLot({
          id, type, ticker: get('ticker'), shares: parseNumber(get('acciones')), cost: amount, date,
          broker: get('broker'), notes: get('notas'), fxDkk: fx,
        }));
      }
    } catch (e) {
      errors.push({ line, message: e.message });
    }
  });
  return { lots, dividends, errors };
}

const num = (v) => (v == null || v === '' ? '' : String(+Number(v).toFixed(8)).replace('.', ','));
const cell = (v) => {
  const s = String(v ?? '');
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Exporta en el mismo formato (separador ; y coma decimal, cómodo en Numbers/Excel europeos). */
export function ledgerToCsv(lots, dividends) {
  const rows = [
    ...lots.map((l) => ({ ...l, kind: l.type === 'sell' ? 'venta' : 'compra' })),
    ...dividends.map((d) => ({ ...d, kind: 'dividendo' })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker));
  const lines = rows.map((x) =>
    [
      x.kind, x.ticker,
      x.kind === 'dividendo' ? '' : num(x.shares),
      num(x.kind === 'dividendo' ? x.gross : x.cost),
      x.date, x.broker,
      x.kind === 'dividendo' && x.withheld ? num(x.withheld) : '',
      x.kind === 'dividendo' ? x.currency || '' : '',
      num(x.fxDkk), x.notes || '',
    ].map(cell).join(';')
  );
  return [
    '# Libro de operaciones · Portfolio PWA',
    '# importe: compra = coste total con comisiones · venta = importe neto recibido · dividendo = bruto (retencion aparte)',
    LEDGER_HEADER.join(';'),
    ...lines,
  ].join('\n') + '\n';
}

// ---------- Fichero vinculado (File System Access, Chrome/Edge de escritorio) ----------
const DB = 'pm-files', STORE = 'handles';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => res(req?.result);
    tx.onerror = () => rej(tx.error);
  });
}
export const canLinkFile = () => 'showOpenFilePicker' in window;
export const saveHandle = (h) => idbDo('readwrite', (s) => s.put(h, 'ledger'));
export const loadHandle = () => idbDo('readonly', (s) => s.get('ledger')).catch(() => null);
export const forgetHandle = () => idbDo('readwrite', (s) => s.delete('ledger'));
