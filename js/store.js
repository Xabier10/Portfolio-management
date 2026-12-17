// Persistencia en localStorage. Todo vive en el dispositivo del usuario.
const KEYS = {
  lots: 'pm.lots.v1',
  prices: 'pm.prices.v1',
  fx: 'pm.fx.v1',
  settings: 'pm.settings.v1',
};

const DEFAULT_SETTINGS = {
  provider: 'yahoo',
  proxyUrl: '',
  finnhubKey: '',
  baseCurrency: 'EUR',
  autoRefresh: 0,
  privacy: false,
};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export const normalizeTicker = (t) => String(t || '').trim().toUpperCase();

const uid = () =>
  (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

/** Lote: { id, ticker, shares, cost, date (YYYY-MM-DD), broker, notes } */
export function sanitizeLot(input) {
  const lot = {
    id: input.id || uid(),
    ticker: normalizeTicker(input.ticker),
    shares: Number(input.shares),
    cost: Number(input.cost),
    date: String(input.date || '').slice(0, 10),
    broker: String(input.broker || '').trim(),
    notes: String(input.notes || '').trim(),
  };
  if (!lot.ticker) throw new Error('Ticker obligatorio');
  if (!(lot.shares > 0)) throw new Error('El nº de acciones debe ser mayor que 0');
  if (!(lot.cost >= 0) || !Number.isFinite(lot.cost)) throw new Error('Coste no válido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lot.date)) throw new Error('Fecha no válida');
  if (!lot.broker) throw new Error('Broker obligatorio');
  return lot;
}

export const store = {
  getLots: () => read(KEYS.lots, []),
  saveLots: (lots) => write(KEYS.lots, lots),

  upsertLot(input) {
    const lot = sanitizeLot(input);
    const lots = store.getLots();
    const i = lots.findIndex((l) => l.id === lot.id);
    if (i >= 0) lots[i] = lot;
    else lots.push(lot);
    store.saveLots(lots);
    return lot;
  },

  deleteLot(id) {
    store.saveLots(store.getLots().filter((l) => l.id !== id));
  },

  /** prices: { [ticker]: { price, prevClose, currency, name, ts, manual?, error? } } */
  getPrices: () => read(KEYS.prices, {}),
  savePrices: (p) => write(KEYS.prices, p),

  /** fx: { [CCY]: { rate, ts } }  rate = unidades de divisa base por 1 CCY */
  getFx: () => read(KEYS.fx, {}),
  saveFx: (fx) => write(KEYS.fx, fx),

  getSettings: () => ({ ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) }),
  saveSettings: (s) => write(KEYS.settings, { ...store.getSettings(), ...s }),

  exportAll() {
    return {
      app: 'portfolio-management',
      version: 1,
      exportedAt: new Date().toISOString(),
      lots: store.getLots(),
      manualPrices: Object.fromEntries(
        Object.entries(store.getPrices()).filter(([, p]) => p.manual)
      ),
    };
  },

  /** Importa y fusiona por id. Devuelve nº de lotes importados. */
  importLots(lots, { replace = false } = {}) {
    const clean = lots.map(sanitizeLot);
    const current = replace ? [] : store.getLots();
    const byId = new Map(current.map((l) => [l.id, l]));
    clean.forEach((l) => byId.set(l.id, l));
    store.saveLots([...byId.values()]);
    return clean.length;
  },
};
