// Persistencia en localStorage. Todo vive en el dispositivo del usuario.
import { DEFAULT_TAX } from './tax-dk.js';

const KEYS = {
  lots: 'pm.lots.v1', // operaciones (compras y ventas)
  dividends: 'pm.dividends.v1',
  tickers: 'pm.tickers.v1', // ajustes por ticker
  prices: 'pm.prices.v1',
  fx: 'pm.fx.v1',
  hist: 'pm.hist.v1',
  settings: 'pm.settings.v1',
  modified: 'pm.modified.v1',
  ledgerFile: 'pm.ledgerfile.v1',
};

const DEFAULT_SETTINGS = {
  provider: 'yahoo',
  proxyUrl: '',
  finnhubKey: '',
  baseCurrency: 'DKK',
  autoRefresh: 0,
  privacy: false,
  brokers: {}, // { [nombre]: { account: 'normal'|'ask'|'pension', feePct, feeMin (DKK) } }
  tax: DEFAULT_TAX,
  sync: { gistId: '', token: '', auto: false, lastSync: 0 },
};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

const listeners = new Set();
function write(key, value, { userData = true } = {}) {
  localStorage.setItem(key, JSON.stringify(value));
  if (userData) {
    localStorage.setItem(KEYS.modified, String(Date.now()));
    listeners.forEach((fn) => fn(key));
  }
}

export const normalizeTicker = (t) => String(t || '').trim().toUpperCase();

export const uid = () =>
  crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/** Operación: { id, type: 'buy'|'sell', ticker, shares, cost, date, broker, notes, fxDkk? } */
export function sanitizeLot(input) {
  const lot = {
    id: input.id || uid(),
    type: input.type === 'sell' ? 'sell' : 'buy',
    ticker: normalizeTicker(input.ticker),
    shares: Number(input.shares),
    cost: Number(input.cost),
    date: String(input.date || '').slice(0, 10),
    broker: String(input.broker || '').trim(),
    notes: String(input.notes || '').trim(),
  };
  const fx = Number(input.fxDkk);
  if (input.fxDkk !== '' && input.fxDkk != null && fx > 0) lot.fxDkk = fx;
  if (!lot.ticker) throw new Error('Ticker obligatorio');
  if (!(lot.shares > 0)) throw new Error('El nº de acciones debe ser mayor que 0');
  if (!(lot.cost >= 0) || !Number.isFinite(lot.cost)) throw new Error('Importe no válido');
  if (!validDate(lot.date)) throw new Error('Fecha no válida');
  if (!lot.broker) throw new Error('Broker obligatorio');
  return lot;
}

/** Dividendo: { id, ticker, date, gross, withheld, currency, broker, notes, fxDkk? } */
export function sanitizeDividend(input) {
  const d = {
    id: input.id || uid(),
    ticker: normalizeTicker(input.ticker),
    date: String(input.date || '').slice(0, 10),
    gross: Number(input.gross),
    withheld: Number(input.withheld) || 0,
    currency: String(input.currency || '').trim().toUpperCase(),
    broker: String(input.broker || '').trim(),
    notes: String(input.notes || '').trim(),
  };
  const fx = Number(input.fxDkk);
  if (input.fxDkk !== '' && input.fxDkk != null && fx > 0) d.fxDkk = fx;
  if (!d.ticker) throw new Error('Ticker obligatorio');
  if (!(d.gross > 0)) throw new Error('El dividendo bruto debe ser mayor que 0');
  if (d.withheld < 0 || d.withheld > d.gross) throw new Error('Retención no válida');
  if (!validDate(d.date)) throw new Error('Fecha no válida');
  if (!d.broker) throw new Error('Broker obligatorio');
  return d;
}

const upsert = (key, sanitize) => (input) => {
  const item = sanitize(input);
  const list = read(key, []);
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = item;
  else list.push(item);
  write(key, list);
  return item;
};
const remove = (key) => (id) => write(key, read(key, []).filter((x) => x.id !== id));

export const store = {
  onChange: (fn) => listeners.add(fn),
  lastModified: () => Number(localStorage.getItem(KEYS.modified)) || 0,

  getLots: () => read(KEYS.lots, []).map((l) => ({ type: 'buy', ...l })),
  saveLots: (lots) => write(KEYS.lots, lots),
  upsertLot: upsert(KEYS.lots, sanitizeLot),
  deleteLot: remove(KEYS.lots),

  getDividends: () => read(KEYS.dividends, []),
  upsertDividend: upsert(KEYS.dividends, sanitizeDividend),
  deleteDividend: remove(KEYS.dividends),

  getTickerMeta: () => read(KEYS.tickers, {}),
  saveTickerMeta: (ticker, patch) => {
    const all = read(KEYS.tickers, {});
    all[ticker] = { ...(all[ticker] || {}), ...patch };
    write(KEYS.tickers, all);
  },

  /** prices: { [ticker]: { price, prevClose, currency, name, ts, manual?, error? } } */
  getPrices: () => read(KEYS.prices, {}),
  savePrices: (p) => write(KEYS.prices, p, { userData: false }),

  /** fx: { [CCY]: { rate, ts } }  rate = DKK por 1 CCY */
  getFx: () => read(KEYS.fx, {}),
  saveFx: (fx) => write(KEYS.fx, fx, { userData: false }),

  /** hist: { [SYMBOL]: { days, close, fetchedAt } } */
  getHist: () => read(KEYS.hist, {}),
  saveHist: (h) => {
    try {
      write(KEYS.hist, h, { userData: false });
    } catch {
      // Cuota llena: descartamos la caché histórica, se volverá a descargar
      localStorage.removeItem(KEYS.hist);
    }
  },

  getSettings: () => {
    const s = { ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) };
    s.tax = { ...DEFAULT_TAX, ...(s.tax || {}) };
    s.sync = { ...DEFAULT_SETTINGS.sync, ...(s.sync || {}) };
    return s;
  },
  saveSettings: (patch, opts) => write(KEYS.settings, { ...store.getSettings(), ...patch }, opts),

  /** Datos del usuario (sin cachés ni credenciales) para copia de seguridad y sincronización. */
  exportAll() {
    const settings = store.getSettings();
    const { sync, finnhubKey, ...publicSettings } = settings;
    return {
      app: 'portfolio-management',
      version: 2,
      exportedAt: new Date().toISOString(),
      modified: store.lastModified(),
      lots: store.getLots(),
      dividends: store.getDividends(),
      tickers: store.getTickerMeta(),
      settings: publicSettings,
      manualPrices: Object.fromEntries(Object.entries(store.getPrices()).filter(([, p]) => p.manual)),
    };
  },

  /** Restaura una exportación completa (v1 o v2). */
  importAll(data, { replace = true } = {}) {
    const lots = (Array.isArray(data) ? data : data.lots || []).map(sanitizeLot);
    const divs = (data.dividends || []).map(sanitizeDividend);
    const merge = (cur, next) => {
      const m = new Map((replace ? [] : cur).map((x) => [x.id, x]));
      next.forEach((x) => m.set(x.id, x));
      return [...m.values()];
    };
    write(KEYS.lots, merge(store.getLots(), lots));
    write(KEYS.dividends, merge(store.getDividends(), divs));
    if (data.tickers) write(KEYS.tickers, replace ? data.tickers : { ...store.getTickerMeta(), ...data.tickers });
    if (data.settings) {
      const cur = store.getSettings();
      write(KEYS.settings, { ...cur, ...data.settings, sync: cur.sync, finnhubKey: cur.finnhubKey });
    }
    if (data.manualPrices) store.savePrices({ ...store.getPrices(), ...data.manualPrices });
    return { lots: lots.length, dividends: divs.length };
  },

  /** Sustituye todas las operaciones y dividendos (carga del libro de operaciones). */
  replaceLedger({ lots, dividends }, fileInfo) {
    write(KEYS.lots, lots);
    write(KEYS.dividends, dividends);
    if (fileInfo) write(KEYS.ledgerFile, { ...fileInfo, appliedAt: store.lastModified() }, { userData: false });
  },
  getLedgerFile: () => read(KEYS.ledgerFile, null),
  /** ¿Hay cambios hechos en la app después de la última carga del libro? */
  hasChangesSinceLedger: () => {
    const f = read(KEYS.ledgerFile, null);
    return !!f && store.lastModified() > (f.appliedAt || 0);
  },

  /** Añade operaciones/dividendos evitando duplicados (mismo id). */
  addMany({ lots = [], dividends = [] }) {
    const cl = store.getLots(), cd = store.getDividends();
    const il = new Set(cl.map((x) => x.id)), id = new Set(cd.map((x) => x.id));
    const nl = lots.map(sanitizeLot).filter((x) => !il.has(x.id));
    const nd = dividends.map(sanitizeDividend).filter((x) => !id.has(x.id));
    write(KEYS.lots, [...cl, ...nl]);
    write(KEYS.dividends, [...cd, ...nd]);
    return { lots: nl.length, dividends: nd.length };
  },
};
