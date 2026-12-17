// Proveedores de cotizaciones. Cada uno devuelve
// { price, prevClose, currency, name } para un ticker.

const TIMEOUT_MS = 12000;

async function getJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

// Algunas bolsas cotizan en subunidades (peniques, centavos...).
const MINOR_UNITS = { GBp: ['GBP', 100], GBX: ['GBP', 100], ZAc: ['ZAR', 100], ILA: ['ILS', 100] };

function normalizeCurrency(price, prevClose, currency) {
  const m = MINOR_UNITS[currency];
  if (!m) return { price, prevClose, currency: currency?.toUpperCase() };
  return { price: price / m[1], prevClose: prevClose / m[1], currency: m[0] };
}

const providers = {
  /**
   * Yahoo Finance a través de un proxy con CORS (ver worker/yahoo-proxy.js).
   * Soporta bolsas internacionales: SAN.MC, ITX.MC, ASML.AS, VOW3.DE, BRK-B, etc.
   */
  yahoo: {
    ready: (s) => !!s.proxyUrl,
    missing: 'Configura la URL del proxy de Yahoo en Ajustes.',
    async quote(ticker, s) {
      const base = s.proxyUrl.replace(/\/+$/, '');
      const data = await getJson(
        `${base}/v8/finance/chart/${encodeURIComponent(ticker)}?range=1d&interval=1d`
      );
      const err = data?.chart?.error;
      if (err) throw new Error(err.description || err.code || 'Ticker no encontrado');
      const meta = data?.chart?.result?.[0]?.meta;
      if (!meta || !Number.isFinite(meta.regularMarketPrice)) throw new Error('Sin cotización');
      const prev = meta.previousClose ?? meta.chartPreviousClose;
      return {
        ...normalizeCurrency(meta.regularMarketPrice, prev, meta.currency),
        name: meta.longName || meta.shortName || '',
        exchange: meta.fullExchangeName || meta.exchangeName || '',
      };
    },
    // Tipo de cambio: unidades de `to` por 1 `from`.
    async fx(from, to, s) {
      const q = await providers.yahoo.quote(`${from}${to}=X`, s);
      return q.price;
    },
  },

  /** Finnhub: CORS directo, API key gratuita. Plan free = principalmente EE. UU. */
  finnhub: {
    ready: (s) => !!s.finnhubKey,
    missing: 'Introduce tu API key de Finnhub en Ajustes.',
    async quote(ticker, s) {
      const k = encodeURIComponent(s.finnhubKey);
      const q = await getJson(
        `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${k}`
      );
      if (!q || !q.c) throw new Error('Ticker no encontrado');
      return { price: q.c, prevClose: q.pc, currency: 'USD', name: '' };
    },
    fx: null, // el plan gratuito no incluye forex
  },
};

export function providerStatus(settings) {
  const p = providers[settings.provider];
  if (!p) return { ok: false, message: 'Proveedor desconocido' };
  return p.ready(settings) ? { ok: true } : { ok: false, message: p.missing };
}

/** Limita la concurrencia para no saturar el proveedor. */
async function pool(items, limit, fn) {
  const out = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Actualiza cotizaciones de todos los tickers. Respeta precios manuales.
 * Devuelve { prices, fx, errors }.
 */
export async function refreshQuotes(tickers, settings, prevPrices, prevFx) {
  const provider = providers[settings.provider];
  const prices = { ...prevPrices };
  const errors = [];
  const now = Date.now();

  const auto = tickers.filter((t) => !prices[t]?.manual);
  await pool(auto, 4, async (t) => {
    try {
      const q = await provider.quote(t, settings);
      prices[t] = { ...q, ts: now };
    } catch (e) {
      errors.push(`${t}: ${e.message}`);
      // Conservamos el último precio conocido, marcando el error.
      prices[t] = { ...(prices[t] || {}), error: e.message };
    }
  });

  // Tipos de cambio hacia la divisa base
  const fx = { ...prevFx };
  const base = settings.baseCurrency;
  const currencies = [
    ...new Set(tickers.map((t) => prices[t]?.currency).filter((c) => c && c !== base)),
  ];
  if (provider.fx) {
    await pool(currencies, 4, async (c) => {
      try {
        fx[c] = { rate: await provider.fx(c, base, settings), ts: now };
      } catch (e) {
        errors.push(`FX ${c}/${base}: ${e.message}`);
      }
    });
  }
  return { prices, fx, errors };
}
