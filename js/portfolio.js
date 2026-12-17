// Cálculo completo de la cartera a partir del estado guardado. Puro (sin DOM).
import { processLedger, accountOf, inferCurrency } from './ledger.js';
import { yearlyReport, simulateSale, estimateFee, DEFAULT_TAX } from './tax-dk.js';
import { closeOn } from './hist.js';
import { xirr } from './xirr.js';
import { todayIso, yearOf, toDay } from './dates.js';

/**
 * @param s {
 *   txs, dividends, prices: {T:{price,prevClose,currency,name,ts,manual,error}},
 *   fx: {CCY:{rate}} (DKK por 1 CCY), hist: {SYMBOL: series}, tickerMeta: {T:{taxClass,sector,target,...}},
 *   settings: { baseCurrency, brokers, tax }
 * }
 */
export function buildPortfolio(s) {
  const base = s.settings.baseCurrency || 'DKK';
  const brokers = s.settings.brokers || {};
  const tax = { ...DEFAULT_TAX, ...(s.settings.tax || {}) };
  const meta = s.tickerMeta || {};
  const today = todayIso();

  const currencyOf = (t) => s.prices[t]?.currency || meta[t]?.currency || inferCurrency(t) || base;
  const fxNow = (c) => (c === 'DKK' ? 1 : Number.isFinite(s.fx[c]?.rate) ? s.fx[c].rate : null);
  const fxOn = (c, iso) => (c === 'DKK' ? 1 : closeOn(s.hist[`${c}DKK=X`], iso));
  const nowPrice = (t) => (Number.isFinite(s.prices[t]?.price) ? s.prices[t].price : null);
  const nowPriceDkk = (t) => {
    const p = nowPrice(t), r = fxNow(currencyOf(t));
    return p != null && r != null ? p * r : null;
  };
  const priceDkkOn = (t, iso) => {
    const p = closeOn(s.hist[t], iso);
    if (p == null) return null;
    const r = fxOn(currencyOf(t), iso) ?? fxNow(currencyOf(t));
    return r != null ? p * r : null;
  };
  const baseRate = fxNow(base); // DKK por 1 unidad base
  const toBase = (dkk) => (dkk != null && baseRate ? dkk / baseRate : null);
  const taxClassOf = (t) => meta[t]?.taxClass || 'share';

  const ledgerCtx = { currencyOf, fxOn, fxNow };
  const { pools, warnings } = processLedger(s.txs, ledgerCtx, brokers);

  const divDkk = (d) => {
    const c = d.currency || currencyOf(d.ticker);
    const r = Number(d.fxDkk) > 0 ? Number(d.fxDkk) : fxOn(c, d.date) ?? fxNow(c) ?? 1;
    return { gross: d.gross * r, withheld: (d.withheld || 0) * r, rate: r };
  };

  // ---- Informe fiscal (todos los años con actividad) ----
  const years = [...s.txs, ...s.dividends].map((x) => yearOf(x.date));
  const thisYear = yearOf(today);
  const firstYear = years.length ? Math.min(...years) : thisYear;
  const taxCtx = {
    pools,
    dividends: s.dividends,
    tax,
    taxClassOf,
    accountOfBroker: (b) => accountOf(b, brokers),
    divDkk,
    priceDkkOn,
    nowPriceDkk,
  };
  const report = yearlyReport(taxCtx, firstYear, thisYear);
  const current = report.years[report.years.length - 1];

  // ---- Venta inmediata ----
  const sale = simulateSale(
    { ...taxCtx, feeDkk: (pool, v) => feeForPool(pool, v, s.txs, brokers) },
    current
  );

  // ---- Posiciones por ticker ----
  const tickers = [...new Set(s.txs.map((t) => t.ticker))];
  const positions = [];
  for (const ticker of tickers) {
    const tPools = pools.filter((p) => p.ticker === ticker);
    const shares = sum(tPools, (p) => p.shares);
    const txs = tPools.flatMap((p) => p.txs);
    const divs = s.dividends.filter((d) => d.ticker === ticker);
    const closed = shares < 1e-9;
    const q = s.prices[ticker] || {};
    const c = currencyOf(ticker);
    const price = nowPrice(ticker);
    const rateNow = fxNow(c);
    const costCcy = sum(tPools, (p) => p.costCcy);
    const costDkk = sum(tPools, (p) => p.costDkk);
    const value = price != null ? shares * price : null;
    const valueDkk = value != null && rateNow != null ? value * rateNow : null;

    const rows = tPools.map((p) => sale.byPool.get(p.key)).filter(Boolean);
    const hasSale = !closed && rows.length === tPools.filter((p) => p.shares > 0).length;
    const feeDkk = hasSale ? sum(rows, (r) => r.feeDkk) : null;
    const taxDkk = hasSale ? sum(rows, (r) => r.taxDkk) : null;
    const netDkk = hasSale ? sum(rows, (r) => r.netDkk) : null;

    const divTotals = divs.reduce(
      (a, d) => {
        const x = divDkk(d);
        a.gross += x.gross; a.net += x.gross - x.withheld;
        if (toDay(today) - toDay(d.date) <= 365) a.ttm += x.gross;
        return a;
      },
      { gross: 0, net: 0, ttm: 0 }
    );
    const realizedDkk = sum(tPools.flatMap((p) => p.sells), (x) => x.gainDkk);

    const flows = [
      ...tPools.flatMap((p) => p.flows).map((f) => ({ date: f.date, amount: f.dkk })),
      ...divs.map((d) => { const x = divDkk(d); return { date: d.date, amount: x.gross - x.withheld }; }),
    ];
    const irr = valueDkk != null || closed ? xirr([...flows, { date: today, amount: valueDkk ?? 0 }]) : null;
    const irrNet = netDkk != null ? xirr([...flows, { date: today, amount: netDkk }]) : null;

    const dayChange = price != null && Number.isFinite(q.prevClose) ? (price - q.prevClose) * shares : null;

    positions.push({
      ticker,
      name: q.name || meta[ticker]?.name || '',
      currency: c,
      price,
      priceTs: q.ts || null,
      manual: !!q.manual,
      error: q.error || null,
      closed,
      shares,
      costCcy,
      avgCost: shares > 0 ? costCcy / shares : 0,
      value,
      pnl: value != null ? value - costCcy : null,
      pnlPct: value != null && costCcy > 0 ? value / costCcy - 1 : null,
      dayChange,
      dayChangePct: price != null && q.prevClose > 0 ? price / q.prevClose - 1 : null,
      // En divisa base (pasando por DKK con tipo de cambio histórico en el coste)
      valueBase: toBase(valueDkk),
      costBase: toBase(costDkk),
      pnlBase: valueDkk != null ? toBase(valueDkk - costDkk) : null,
      pnlBasePct: valueDkk != null && costDkk > 0 ? valueDkk / costDkk - 1 : null,
      fxEffectBase: rateNow != null ? toBase(costCcy * rateNow - costDkk) : null,
      priceEffectBase: value != null && rateNow != null ? toBase((value - costCcy) * rateNow) : null,
      dayChangeBase: dayChange != null && rateNow != null ? toBase(dayChange * rateNow) : null,
      feeBase: toBase(feeDkk),
      taxBase: toBase(taxDkk),
      netBase: toBase(netDkk),
      realizedBase: toBase(realizedDkk),
      realizedCcy: sum(tPools.flatMap((p) => p.sells), (x) => x.gainCcy),
      dividendsBase: toBase(divTotals.net),
      dividendYield: valueDkk > 0 ? divTotals.ttm / valueDkk : null,
      yieldOnCost: costDkk > 0 ? divTotals.ttm / costDkk : null,
      irr,
      irrNet,
      taxClass: taxClassOf(ticker),
      accounts: [...new Set(tPools.filter((p) => p.shares > 0).map((p) => p.account))],
      brokers: [...new Set(txs.map((t) => t.broker))].sort(),
      approxFx: tPools.some((p) => p.approxFx),
      lots: buildLotRows(txs, price, shares, netDkk, toBase),
      meta: meta[ticker] || {},
    });
  }

  const open = positions.filter((p) => !p.closed);
  open.sort((a, b) => (b.valueBase ?? -Infinity) - (a.valueBase ?? -Infinity) || (b.costBase ?? 0) - (a.costBase ?? 0));
  const closed = positions.filter((p) => p.closed).sort((a, b) => a.ticker.localeCompare(b.ticker));

  const totals = computeTotals(open, s, today, divDkk, toBase, pools);
  for (const p of open) p.weight = totals.value > 0 && p.valueBase != null ? p.valueBase / totals.value : null;

  return {
    positions: open,
    closed,
    totals,
    report,
    sale,
    warnings,
    base,
    pools,
    helpers: { toBase, fxNow, fxOn, currencyOf, priceDkkOn, divDkk, baseRate },
  };
}

function feeForPool(pool, valueDkk, txs, brokers) {
  // Pool normal puede repartirse entre brokers: se usa el broker con más acciones compradas.
  let broker = pool.broker;
  if (!broker) {
    const count = {};
    for (const t of pool.txs) count[t.broker] = (count[t.broker] || 0) + (t.type === 'sell' ? -t.shares : t.shares);
    broker = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  return estimateFee(brokers[broker], valueDkk);
}

/** Filas de lotes: compras (con acciones restantes asignadas FIFO solo a efectos visuales) y ventas. */
function buildLotRows(txs, price, sharesHeld, netDkk, toBase) {
  const buys = txs.filter((t) => t.type !== 'sell').sort((a, b) => a.date.localeCompare(b.date));
  let toRemove = sum(txs.filter((t) => t.type === 'sell'), (t) => t.shares);
  const rows = [];
  for (const b of buys) {
    const removed = Math.min(b.shares, toRemove);
    toRemove -= removed;
    const remaining = b.shares - removed;
    const unitCost = b.shares > 0 ? b.cost / b.shares : 0;
    const value = price != null ? remaining * price : null;
    const costRemaining = unitCost * remaining;
    rows.push({
      ...b,
      type: 'buy',
      remaining,
      unitCost,
      value,
      pnl: value != null ? value - costRemaining : null,
      pnlPct: value != null && costRemaining > 0 ? value / costRemaining - 1 : null,
      netBase: netDkk != null && sharesHeld > 0 ? toBase((netDkk * remaining) / sharesHeld) : null,
    });
  }
  for (const t of txs.filter((x) => x.type === 'sell')) {
    rows.push({ ...t, unitCost: t.shares > 0 ? t.cost / t.shares : 0, realizedBase: toBase(t.gainDkk) });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

function computeTotals(open, s, today, divDkk, toBase, pools) {
  const priced = open.filter((p) => p.valueBase != null);
  const value = sum(priced, (p) => p.valueBase);
  const costPriced = sum(priced, (p) => p.costBase);
  const pnl = value - costPriced;
  const dayChange = sum(priced, (p) => p.dayChangeBase ?? 0);
  const prev = value - dayChange;
  const withNet = open.filter((p) => p.netBase != null);

  const flows = [
    ...pools.flatMap((p) => p.flows).map((f) => ({ date: f.date, amount: f.dkk })),
    ...s.dividends.map((d) => { const x = divDkk(d); return { date: d.date, amount: x.gross - x.withheld }; }),
  ];
  const baseToDkk = (b) => (toBase(1) ? b / toBase(1) : null);
  const valueDkk = baseToDkk(value);
  const netDkk = baseToDkk(sum(withNet, (p) => p.netBase));
  const ttm = sum(
    s.dividends.filter((d) => toDay(today) - toDay(d.date) <= 365),
    (d) => divDkk(d).gross
  );

  return {
    count: open.length,
    missing: open.length - priced.length,
    value,
    cost: sum(open, (p) => p.costBase ?? 0),
    pnl,
    pnlPct: costPriced > 0 ? pnl / costPriced : null,
    dayChange,
    dayChangePct: prev > 0 ? dayChange / prev : null,
    fee: sum(withNet, (p) => p.feeBase),
    tax: sum(withNet, (p) => p.taxBase),
    net: sum(withNet, (p) => p.netBase),
    netComplete: withNet.length === open.length,
    fxEffect: sum(priced, (p) => p.fxEffectBase ?? 0),
    dividendsTtm: toBase(ttm),
    dividendYield: valueDkk > 0 ? ttm / valueDkk : null,
    irr: valueDkk != null ? xirr([...flows, { date: today, amount: valueDkk }]) : null,
    irrNet: netDkk != null && withNet.length === open.length ? xirr([...flows, { date: today, amount: netDkk }]) : null,
  };
}

/** Datos de asignación para gráficos, en divisa base. */
export function allocations(pf, txs, tickerMeta, brokers) {
  const by = (keyFn) => {
    const m = new Map();
    for (const p of pf.positions) {
      if (p.valueBase == null) continue;
      for (const [k, frac] of keyFn(p)) m.set(k, (m.get(k) || 0) + p.valueBase * frac);
    }
    return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  };
  const brokerShares = (p) => {
    const m = {};
    for (const t of txs.filter((t) => t.ticker === p.ticker)) m[t.broker] = (m[t.broker] || 0) + (t.type === 'sell' ? -t.shares : t.shares);
    return Object.entries(m).filter(([, v]) => v > 1e-9).map(([b, v]) => [b, v / p.shares]);
  };
  return {
    ticker: by((p) => [[p.ticker, 1]]),
    broker: by(brokerShares),
    currency: by((p) => [[p.currency, 1]]),
    sector: by((p) => [[tickerMeta[p.ticker]?.sector || 'Sin clasificar', 1]]),
    account: by((p) => brokerShares(p).map(([b, f]) => [accountLabel(brokers[b]?.account), f])),
  };
}
const accountLabel = (a) => ({ ask: 'Aktiesparekonto', pension: 'Pensión' })[a] || 'Normal';

/**
 * Evolución semanal del valor de la cartera y del capital invertido (DKK → base).
 * Usa cierres históricos; semanas sin datos de algún ticker se omiten.
 */
export function evolution(pf, txs, hist) {
  if (!txs.length) return [];
  const { currencyOf, fxOn, toBase } = pf.helpers;
  const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date));
  const start = toDay(sorted[0].date);
  const end = toDay(todayIso());
  const step = end - start > 3 * 365 ? 7 : end - start > 180 ? 3 : 1;
  const out = [];
  for (let d = start; d <= end; d += step) {
    const iso = new Date(d * 86400000).toISOString().slice(0, 10);
    const holdings = {};
    let invested = 0;
    let ok = true;
    for (const t of sorted) {
      if (t.date > iso) break;
      const sgn = t.type === 'sell' ? -1 : 1;
      holdings[t.ticker] = (holdings[t.ticker] || 0) + sgn * t.shares;
      const r = t.fxDkk || fxOn(currencyOf(t.ticker), t.date);
      if (r == null) { ok = false; break; }
      invested += sgn * t.cost * r;
    }
    if (!ok) continue;
    let value = 0;
    for (const [t, sh] of Object.entries(holdings)) {
      if (sh < 1e-9) continue;
      const px = closeOn(hist[t], iso);
      const r = fxOn(currencyOf(t), iso);
      if (px == null || r == null) { ok = false; break; }
      value += sh * px * r;
    }
    if (!ok) continue;
    out.push({ date: iso, value: toBase(value), invested: toBase(invested) });
  }
  return out;
}

const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
