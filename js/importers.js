// Importación de extractos de brokers (CSV). Detecta columnas por sus nombres en
// inglés, español y danés (DEGIRO, Interactive Brokers, Nordnet, Saxo y otros).
// Siempre se muestra una revisión antes de guardar nada.
import { parseCsv, parseNumber } from './csv.js';

/** Lee un fichero respetando UTF-16 (Nordnet exporta en UTF-16LE con tabuladores). */
export async function readFileText(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  const zeros = buf.slice(0, 200).filter((b) => b === 0).length;
  if (zeros > 40) return new TextDecoder('utf-16le').decode(buf);
  return new TextDecoder('utf-8').decode(buf);
}

const SYN = {
  date: ['date', 'fecha', 'dato', 'handelsdag', 'handelsdato', 'trade date', 'tradedate', 'date/time', 'bogføringsdag', 'transaktionsdato', 'datum', 'fecha valor', 'value date'],
  type: ['type', 'tipo', 'transaktionstype', 'transaction type', 'action', 'operación', 'operacion', 'buy/sell', 'event', 'description', 'descripción', 'beskrivelse', 'tekst', 'text'],
  product: ['product', 'producto', 'værdipapirer', 'værdipapir', 'instrument', 'name', 'navn', 'security', 'instrumentnavn', 'nombre', 'produkt'],
  isin: ['isin', 'isin code', 'isin-kode', 'isin kode'],
  symbol: ['symbol', 'ticker', 'symbool', 'instrument symbol', 'kode'],
  quantity: ['quantity', 'cantidad', 'antal', 'number', 'shares', 'número', 'numero', 'qty', 'amount of shares'],
  price: ['price', 'precio', 'kurs', 't. price', 'trade price', 'pris'],
  amountLocal: ['local value', 'valor local'],
  amount: ['total', 'beløb', 'amount', 'value', 'valor', 'importe', 'booked amount', 'bogført beløb', 'change', 'variación', 'proceeds', 'net amount', 'nettobeløb', 'total in instrument currency'],
  currency: ['currency', 'valuta', 'divisa', 'moneda', 'instrument currency'],
  fees: ['fee', 'fees', 'comisión', 'comision', 'comisiones', 'samlede afgifter', 'kurtage', 'transaction and/or third party fees', 'commission', 'comm/fee', 'costes de transacción', 'omkostninger'],
  fxRate: ['exchange rate', 'tipo de cambio', 'vekselkurs', 'fx', 'valutakurs'],
  withheld: ['withholding tax', 'kildeskat', 'retención', 'udbytteskat'],
};

const TYPE_RX = [
  ['withholding', /(withholding|kildeskat|udbytteskat|retenci[oó]n|dividend tax|impuesto.*dividend|skat)/i],
  ['dividend', /(dividend|udbytte|dividendo|udb\.)/i],
  ['sell', /(\bsell\b|\bsold\b|solgt|\bsalg\b|venta|\bsale\b|verkauf)/i],
  ['buy', /(\bbuy\b|bought|købt|\bkøb\b|compra|purchase|kauf)/i],
];

const norm = (h) => String(h || '').trim().toLowerCase().replace(/\s+/g, ' ');

function findColumns(header) {
  const cols = {};
  const h = header.map(norm);
  for (const [field, names] of Object.entries(SYN)) {
    // Coincidencia exacta primero, luego "empieza por"
    let i = h.findIndex((x) => names.includes(x));
    if (i < 0) i = h.findIndex((x) => x && names.some((n) => x.startsWith(n)));
    if (i >= 0 && !Object.values(cols).includes(i)) cols[field] = i;
  }
  return cols;
}

export function parseDate(v) {
  const s = String(v || '').trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return iso(m[1], m[2], m[3]);
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})\b/))) return iso(m[1], m[2], m[3]);
  if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/))) {
    let [, a, b, y] = m;
    if (y.length === 2) y = `20${y}`;
    // Por defecto día/mes (Europa); si el segundo > 12 es mes/día (EE. UU.)
    return Number(b) > 12 ? iso(y, a, b) : iso(y, b, a);
  }
  return null;
}
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const CCY = /^[A-Z]{3}$/;

/**
 * Devuelve { format, records: [{ kind, date, product, isin, symbol, quantity, amount, currency, withheld }], skipped }
 * amount: compra = coste total (con comisiones); venta = importe neto; dividendo = bruto. Todo en `currency`.
 */
export function parseBrokerFile(text) {
  const rows = parseCsv(text);
  if (rows.some((r) => r[0] === 'Trades' && r[1] === 'Header')) return parseIbkr(rows);
  return parseGeneric(rows);
}

function parseGeneric(rows) {
  const hIdx = rows.slice(0, 15).findIndex((r) => Object.keys(findColumns(r)).length >= 3);
  if (hIdx < 0) throw new Error('No se reconocen las columnas del fichero');
  const header = rows[hIdx];
  const c = findColumns(header);
  if (c.date == null) throw new Error('No se encuentra la columna de fecha');
  const cell = (r, k) => (c[k] != null ? (r[c[k]] ?? '').trim() : '');
  // Importe y divisa: algunas exportaciones ponen la divisa en una columna sin nombre contigua
  const money = (r, k) => {
    if (c[k] == null) return { value: NaN, currency: '' };
    const i = c[k];
    const a = (r[i] ?? '').trim(), b = (r[i + 1] ?? '').trim(), p = (r[i - 1] ?? '').trim();
    if (CCY.test(a)) return { value: parseNumber(b), currency: a };
    if (CCY.test(b) && !norm(header[i + 1])) return { value: parseNumber(a), currency: b };
    if (CCY.test(p) && !norm(header[i - 1])) return { value: parseNumber(a), currency: p };
    return { value: parseNumber(a), currency: '' };
  };

  const out = [];
  let skipped = 0;
  for (const r of rows.slice(hIdx + 1)) {
    const date = parseDate(cell(r, 'date'));
    if (!date) { skipped++; continue; }
    const typeText = cell(r, 'type');
    let kind = TYPE_RX.find(([, rx]) => rx.test(typeText))?.[0] || null;
    const qtyRaw = parseNumber(cell(r, 'quantity'));
    if (!kind && Number.isFinite(qtyRaw) && qtyRaw !== 0 && c.type == null) kind = qtyRaw > 0 ? 'buy' : 'sell';
    if (!kind) { skipped++; continue; }

    const local = money(r, 'amountLocal');
    const total = money(r, 'amount');
    const fee = Math.abs(money(r, 'fees').value) || 0;
    const price = parseNumber(cell(r, 'price'));
    const fx = parseNumber(cell(r, 'fxRate'));
    const currency = (CCY.test(cell(r, 'currency')) ? cell(r, 'currency') : '') || local.currency || total.currency;
    const base = {
      date,
      product: cell(r, 'product'),
      isin: cell(r, 'isin').toUpperCase(),
      symbol: cell(r, 'symbol').toUpperCase(),
      currency,
    };

    if (kind === 'buy' || kind === 'sell') {
      const q = Math.abs(qtyRaw);
      if (!(q > 0)) { skipped++; continue; }
      let amount;
      if (Number.isFinite(local.value)) {
        // Importe en divisa del producto + comisión (convertida si viene en otra divisa)
        const feeLocal = Number.isFinite(fx) && fx > 0 && local.currency && total.currency && local.currency !== total.currency ? fee * fx : fee;
        amount = Math.abs(local.value) + (kind === 'buy' ? feeLocal : -feeLocal);
      } else if (Number.isFinite(total.value)) {
        const gross = Number.isFinite(price) ? q * Math.abs(price) : null;
        const abs = Math.abs(total.value);
        const includesFee = gross == null || Math.abs(abs - gross - (kind === 'buy' ? fee : -fee)) <= Math.abs(abs - gross);
        amount = includesFee ? abs : abs + (kind === 'buy' ? fee : -fee);
      } else if (Number.isFinite(price)) {
        amount = q * Math.abs(price) + (kind === 'buy' ? fee : -fee);
      } else { skipped++; continue; }
      out.push({ kind, quantity: q, amount: round(amount), ...base });
    } else {
      const v = Number.isFinite(local.value) ? local : total;
      if (!Number.isFinite(v.value)) { skipped++; continue; }
      out.push({ kind, amount: Math.abs(v.value), signed: v.value, ...base, currency: base.currency || v.currency, withheld: Math.abs(money(r, 'withheld').value) || 0 });
    }
  }
  return { format: 'genérico', records: mergeWithholding(out), skipped };
}

function parseIbkr(rows) {
  const out = [];
  let skipped = 0;
  const headers = {};
  for (const r of rows) {
    const [section, kind] = r;
    if (kind === 'Header') { headers[section] = r; continue; }
    if (kind !== 'Data' || !headers[section]) continue;
    const o = Object.fromEntries(headers[section].map((h, i) => [h, r[i]]));
    if (section === 'Trades') {
      if (o.DataDiscriminator && o.DataDiscriminator !== 'Order') continue;
      if (!/stock|accion|aktie|etf|fund/i.test(o['Asset Category'] || 'Stocks')) { skipped++; continue; }
      const q = parseNumber(o.Quantity), proceeds = parseNumber(o.Proceeds), comm = parseNumber(o['Comm/Fee']) || 0;
      const date = parseDate(o['Date/Time']);
      if (!date || !q) { skipped++; continue; }
      const k = q > 0 ? 'buy' : 'sell';
      out.push({ kind: k, date, symbol: o.Symbol, product: o.Symbol, isin: '', quantity: Math.abs(q), currency: o.Currency,
        amount: round(k === 'buy' ? Math.abs(proceeds) + Math.abs(comm) : Math.abs(proceeds) - Math.abs(comm)) });
    } else if (section === 'Dividends' || section === 'Withholding Tax') {
      if (!o.Currency || /^total/i.test(o.Currency)) continue;
      const m = String(o.Description || '').match(/^([^\s(]+)\s*\(([A-Z0-9]{12})?\)?/);
      const date = parseDate(o.Date);
      if (!m || !date) { skipped++; continue; }
      out.push({ kind: section === 'Dividends' ? 'dividend' : 'withholding', date, symbol: m[1], isin: m[2] || '', product: m[1],
        currency: o.Currency, amount: Math.abs(parseNumber(o.Amount)), signed: parseNumber(o.Amount) });
    }
  }
  return { format: 'Interactive Brokers', records: mergeWithholding(out), skipped };
}

/** Une las retenciones con su dividendo (mismo valor y fecha). */
function mergeWithholding(recs) {
  const key = (r) => `${r.isin || r.symbol || r.product}|${r.date}`;
  const wh = new Map();
  for (const r of recs.filter((r) => r.kind === 'withholding')) wh.set(key(r), (wh.get(key(r)) || 0) + (r.signed ?? -r.amount) * -1);
  const out = recs.filter((r) => r.kind !== 'withholding' && !(r.kind === 'dividend' && r.signed < 0));
  for (const r of out) if (r.kind === 'dividend') r.withheld = round((r.withheld || 0) + Math.max(0, wh.get(key(r)) || 0));
  return out;
}

export const productKey = (r) => r.isin || r.symbol || r.product;

/** Hash corto y estable para generar ids deterministas (evita duplicados al reimportar). */
export function hashId(s) {
  let h1 = 0x811c9dc5, h2 = 0x1000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619);
    h2 = Math.imul(h2 ^ s.charCodeAt(i), 2246822519);
  }
  return `imp-${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/** Convierte registros revisados en operaciones y dividendos de la app. */
export function toEntries(records, tickerByKey, broker) {
  const lots = [], dividends = [];
  for (const r of records) {
    const ticker = tickerByKey[productKey(r)];
    if (!ticker) continue;
    const id = hashId([r.kind, r.date, productKey(r), r.quantity, r.amount, broker].join('|'));
    if (r.kind === 'dividend') dividends.push({ id, ticker, date: r.date, gross: r.amount, withheld: r.withheld || 0, currency: r.currency, broker });
    else lots.push({ id, type: r.kind, ticker, shares: r.quantity, cost: r.amount, date: r.date, broker });
  }
  return { lots, dividends };
}

const round = (x) => Math.round(x * 1e6) / 1e6;
