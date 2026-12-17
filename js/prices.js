// Proveedores de cotizaciones, históricos y búsqueda de tickers.
import { mergeSeries } from './hist.js';
import { toDay, todayIso } from './dates.js';

const TIMEOUT_MS = 15000;

async function getJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'tiempo de espera agotado' : e.message);
  } finally {
    clearTimeout(t);
  }
}

// Algunas bolsas cotizan en subunidades (peniques, centavos...).
const MINOR_UNITS = { GBp: ['GBP', 100], GBX: ['GBP', 100], ZAc: ['ZAR', 100], ILA: ['ILS', 100] };
const minor = (currency) => MINOR_UNITS[currency] || [currency?.toUpperCase(), 1];

const yahooBase = (s) => s.proxyUrl.replace(/\/+$/, '');

const providers = {
  /**
   * Yahoo Finance a través de un proxy con CORS (ver worker/yahoo-proxy.js).
   * Soporta bolsas internacionales: NOVO-B.CO, SAN.MC, ASML.AS, VUSA.L, BRK-B, etc.
   */
  yahoo: {
    ready: (s) => !!s.proxyUrl,
    missing: 'Configura la URL del proxy de Yahoo en Ajustes.',
    history: true,
    async quote(ticker, s) {
      const data = await getJson(`${yahooBase(s)}/v8/finance/chart/${encodeURIComponent(ticker)}?range=1d&interval=1d`);
      const meta = chartMeta(data);
      if (!Number.isFinite(meta.regularMarketPrice)) throw new Error('Sin cotización');
      const [currency, div] = minor(meta.currency);
      const prev = meta.previousClose ?? meta.chartPreviousClose;
      return {
        price: meta.regularMarketPrice / div,
        prevClose: Number.isFinite(prev) ? prev / div : undefined,
        currency,
        name: meta.longName || meta.shortName || '',
        exchange: meta.fullExchangeName || meta.exchangeName || '',
      };
    },
    /** Cierres diarios desde fromIso. */
    async history(symbol, fromIso, s) {
      const p1 = toDay(fromIso) * 86400;
      const p2 = Math.floor(Date.now() / 1000) + 86400;
      const data = await getJson(
        `${yahooBase(s)}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d`
      );
      const meta = chartMeta(data);
      const r = data.chart.result[0];
      const ts = r.timestamp || [];
      const closes = r.indicators?.quote?.[0]?.close || [];
      const off = meta.gmtoffset || 0;
      const [, div] = minor(meta.currency);
      const days = [], close = [];
      ts.forEach((t, i) => {
        if (Number.isFinite(closes[i])) {
          days.push(Math.floor((t + off) / 86400));
          close.push(closes[i] / div);
        }
      });
      return { days, close };
    },
    async search(q, s) {
      const data = await getJson(
        `${yahooBase(s)}/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0&listsCount=0`
      );
      return (data.quotes || [])
        .filter((x) => x.symbol)
        .map((x) => ({
          symbol: x.symbol,
          name: x.longname || x.shortname || '',
          exchange: x.exchDisp || x.exchange || '',
          type: x.typeDisp || x.quoteType || '',
        }));
    },
  },

  /** Finnhub: CORS directo, API key gratuita. Plan free = principalmente EE. UU., sin históricos. */
  finnhub: {
    ready: (s) => !!s.finnhubKey,
    missing: 'Introduce tu API key de Finnhub en Ajustes.',
    history: false,
    async quote(ticker, s) {
      const q = await getJson(
        `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${encodeURIComponent(s.finnhubKey)}`
      );
      if (!q || !q.c) throw new Error('Ticker no encontrado');
      return { price: q.c, prevClose: q.pc, currency: 'USD', name: '' };
    },
    async search(q, s) {
      const data = await getJson(
        `https://finnhub.io/api/v1/search?q=${encodeURIComponent(q)}&token=${encodeURIComponent(s.finnhubKey)}`
      );
      return (data.result || []).slice(0, 8).map((x) => ({ symbol: x.symbol, name: x.description, exchange: '', type: x.type }));
    },
  },
};

function chartMeta(data) {
  const err = data?.chart?.error;
  if (err) throw new Error(err.description || err.code || 'Ticker no encontrado');
  const meta = data?.chart?.result?.[0]?.meta;
  if (!meta) throw new Error('Respuesta vacía');
  return meta;
}

export function providerStatus(settings) {
  const p = providers[settings.provider];
  if (!p) return { ok: false, message: 'Proveedor desconocido' };
  return p.ready(settings) ? { ok: true, history: !!p.history } : { ok: false, message: p.missing };
}

/** Limita la concurrencia para no saturar el proveedor. */
async function pool(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

/**
 * Actualiza cotizaciones y tipos de cambio (DKK por unidad de cada divisa).
 * Respeta precios manuales. Devuelve { prices, fx, errors }.
 */
export async function refreshQuotes(tickers, settings, prevPrices, prevFx, extraCurrencies = []) {
  const provider = providers[settings.provider];
  const prices = { ...prevPrices };
  const errors = [];
  const now = Date.now();

  await pool(tickers.filter((t) => !prices[t]?.manual), 4, async (t) => {
    try {
      prices[t] = { ...(prices[t] || {}), ...(await provider.quote(t, settings)), ts: now, error: null };
    } catch (e) {
      errors.push(`${t}: ${e.message}`);
      prices[t] = { ...(prices[t] || {}), error: e.message };
    }
  });

  const fx = { ...prevFx };
  const currencies = new Set([settings.baseCurrency, ...extraCurrencies]);
  tickers.forEach((t) => prices[t]?.currency && currencies.add(prices[t].currency));
  currencies.delete('DKK');
  currencies.delete(undefined);
  if (settings.provider === 'yahoo') {
    await pool([...currencies], 4, async (c) => {
      try {
        const q = await providers.yahoo.quote(`${c}DKK=X`, settings);
        fx[c] = { rate: q.price, ts: now };
      } catch (e) {
        errors.push(`Cambio ${c}/DKK: ${e.message}`);
      }
    });
  } else if (currencies.size && !Object.keys(fx).length) {
    errors.push('Finnhub no ofrece tipos de cambio: usa Yahoo o introduce los cambios en cada operación.');
  }
  return { prices, fx, errors };
}

/**
 * Descarga/actualiza series diarias. `needs` = { [symbol]: fromIso }.
 * Solo descarga lo que falta: el inicio si se necesita más historia, y los días recientes.
 */
export async function refreshHistory(needs, settings, hist, { force = false } = {}) {
  const provider = providers[settings.provider];
  if (!provider?.history || !provider.ready(settings)) return { hist, errors: [] };
  const out = { ...hist };
  const errors = [];
  const today = toDay(todayIso());
  await pool(Object.entries(needs), 3, async ([symbol, fromIso]) => {
    const cur = out[symbol];
    const from = toDay(fromIso);
    const fresh = cur?.fetchedAt && Date.now() - cur.fetchedAt < 6 * 3600 * 1000;
    const coversStart = cur?.days?.length && cur.days[0] <= from + 7;
    if (!force && fresh && coversStart) return;
    try {
      let fetchFrom = fromIso;
      if (coversStart && cur.days.at(-1) > today - 400) {
        fetchFrom = new Date((cur.days.at(-1) - 7) * 86400000).toISOString().slice(0, 10);
      }
      const series = await provider.history(symbol, fetchFrom, settings);
      out[symbol] = { ...mergeSeries(cur, series), fetchedAt: Date.now() };
    } catch (e) {
      errors.push(`Histórico ${symbol}: ${e.message}`);
    }
  });
  return { hist: out, errors };
}

export async function searchTickers(q, settings) {
  const p = providers[settings.provider];
  if (!p?.search || !p.ready(settings) || q.trim().length < 2) return [];
  return p.search(q.trim(), settings);
}
