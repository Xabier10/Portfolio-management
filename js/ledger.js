// Libro de operaciones: agrupa compras/ventas en "pools" fiscales y aplica
// gennemsnitsmetoden (coste medio) en DKK, como exige la normativa danesa.
//
// Pool = mismo valor + mismo tipo de cuenta. Todas las cuentas "normales"
// (frie midler) de distintos brokers comparten pool; cada aktiesparekonto y
// cada cuenta de pensión es un pool independiente.
import { yearOf } from './dates.js';

// Divisa de cotización deducida del sufijo de bolsa de Yahoo (sin sufijo = EE. UU.).
const SUFFIX_CCY = {
  CO: 'DKK', ST: 'SEK', OL: 'NOK', HE: 'EUR', IC: 'ISK',
  DE: 'EUR', F: 'EUR', BE: 'EUR', MU: 'EUR', SG: 'EUR', DU: 'EUR', HM: 'EUR', HA: 'EUR',
  AS: 'EUR', PA: 'EUR', BR: 'EUR', MC: 'EUR', MI: 'EUR', LS: 'EUR', IR: 'EUR', VI: 'EUR', AT: 'EUR',
  L: 'GBP', SW: 'CHF', TO: 'CAD', V: 'CAD', AX: 'AUD', NZ: 'NZD', T: 'JPY', HK: 'HKD',
  SS: 'CNY', SZ: 'CNY', KS: 'KRW', TW: 'TWD', SI: 'SGD', JO: 'ZAR', TA: 'ILS', SA: 'BRL', MX: 'MXN',
  WA: 'PLN', PR: 'CZK', BD: 'HUF', IS: 'TRY', NS: 'INR', BO: 'INR',
};
export function inferCurrency(ticker) {
  const t = String(ticker || '').toUpperCase();
  if (/=X$/.test(t)) return null;
  const m = t.match(/\.([A-Z]{1,3})$/);
  if (!m) return 'USD';
  return SUFFIX_CCY[m[1]] || null;
}

export const ACCOUNTS = {
  normal: 'Normal (frie midler)',
  ask: 'Aktiesparekonto (17 %)',
  pension: 'Pensión (PAL 15,3 %)',
};

export const TAX_CLASSES = {
  share: 'Acción cotizada · realización (aktieindkomst)',
  abis: 'ETF/fondo de acciones en lista ABIS · lager (aktieindkomst)',
  capital: 'Fondo no-ABIS / bonos · lager (kapitalindkomst)',
};

/** Tipo de cuenta: el configurado en Ajustes o, si no hay, deducido del nombre del broker. */
export function accountOf(broker, brokers) {
  const cfg = brokers?.[broker]?.account;
  if (cfg) return cfg;
  if (/\bASK\b|aktiesparekonto/i.test(broker || '')) return 'ask';
  if (/pension|aldersopsparing|ratepension/i.test(broker || '')) return 'pension';
  return 'normal';
}

export function poolKey(ticker, broker, brokers) {
  const acc = accountOf(broker, brokers);
  return acc === 'normal' ? `${ticker}|normal` : `${ticker}|${acc}|${broker}`;
}

/**
 * @param txs  [{ id, type:'buy'|'sell', ticker, shares, cost, date, broker, fxDkk? }]
 *             cost = coste total (compra) o importe neto recibido (venta), en divisa del ticker
 * @param ctx  { currencyOf(ticker), fxOn(ccy, iso) -> DKK por 1 ccy | null, fxNow(ccy) }
 */
export function processLedger(txs, ctx, brokers = {}) {
  const pools = new Map();
  const warnings = [];
  const sorted = [...txs].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.type === 'sell') - (b.type === 'sell')
  );

  for (const tx of sorted) {
    const key = poolKey(tx.ticker, tx.broker, brokers);
    if (!pools.has(key)) {
      pools.set(key, {
        key,
        ticker: tx.ticker,
        account: accountOf(tx.broker, brokers),
        broker: accountOf(tx.broker, brokers) === 'normal' ? null : tx.broker,
        shares: 0,
        costCcy: 0,
        costDkk: 0,
        approxFx: false,
        sells: [],
        flows: [], // { date, dkk } para XIRR (compras negativas, ventas positivas)
        byYear: {}, // { [year]: { buysDkk, sellsDkk } }
        timeline: [], // { date, shares, costDkk } tras cada operación
        txs: [],
      });
    }
    const p = pools.get(key);
    const ccy = ctx.currencyOf(tx.ticker);
    const { rate, approx } = txRate(tx, ccy, ctx);
    if (approx) p.approxFx = true;
    const dkk = tx.cost * rate;
    const y = yearOf(tx.date);
    p.byYear[y] ??= { buysDkk: 0, sellsDkk: 0 };
    const enriched = { ...tx, currency: ccy, fxDkk: rate, fxApprox: approx, amountDkk: dkk };

    if (tx.type === 'sell') {
      let shares = tx.shares;
      if (shares > p.shares + 1e-9) {
        warnings.push(`${tx.ticker} (${tx.date}): vendes ${tx.shares} pero solo hay ${round(p.shares)}.`);
        shares = p.shares;
      }
      const frac = p.shares > 0 ? shares / p.shares : 0;
      const basisDkk = p.costDkk * frac;
      const basisCcy = p.costCcy * frac;
      p.costDkk -= basisDkk;
      p.costCcy -= basisCcy;
      p.shares -= shares;
      if (p.shares < 1e-9) { p.shares = 0; p.costDkk = 0; p.costCcy = 0; }
      const sale = {
        ...enriched,
        basisDkk,
        basisCcy,
        gainDkk: dkk - basisDkk,
        gainCcy: tx.cost - basisCcy,
        year: y,
      };
      p.sells.push(sale);
      p.byYear[y].sellsDkk += dkk;
      p.flows.push({ date: tx.date, dkk });
      p.txs.push(sale);
    } else {
      p.shares += tx.shares;
      p.costCcy += tx.cost;
      p.costDkk += dkk;
      p.byYear[y].buysDkk += dkk;
      p.flows.push({ date: tx.date, dkk: -dkk });
      p.txs.push(enriched);
    }
    p.timeline.push({ date: tx.date, shares: p.shares, costDkk: p.costDkk });
  }
  return { pools: [...pools.values()], warnings };
}

function txRate(tx, ccy, ctx) {
  if (ccy === 'DKK') return { rate: 1, approx: false };
  if (Number(tx.fxDkk) > 0) return { rate: Number(tx.fxDkk), approx: false };
  const hist = ctx.fxOn(ccy, tx.date);
  if (hist) return { rate: hist, approx: false };
  const now = ctx.fxNow(ccy);
  return { rate: now ?? 1, approx: true };
}

/** Estado del pool (acciones y coste DKK) al final del día `iso`. */
export function poolStateAt(pool, iso) {
  let state = { shares: 0, costDkk: 0 };
  for (const t of pool.timeline) {
    if (t.date <= iso) state = t;
    else break;
  }
  return state;
}

const round = (x) => Math.round(x * 1e6) / 1e6;
