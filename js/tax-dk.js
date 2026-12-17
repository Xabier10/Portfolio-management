// Fiscalidad danesa para inversores particulares (residentes en Dinamarca).
//
// Reglas modeladas (ver README para detalles y limitaciones):
// - Aktieindkomst: 27 % hasta el umbral anual (progressionsgrænse), 42 % por encima.
//   El umbral se duplica para matrimonios (se transfiere el no usado entre cónyuges).
// - Acciones cotizadas: principio de realización + gennemsnitsmetoden (coste medio en DKK).
// - ETF/fondos en lista ABIS: lagerbeskatning (valor fin de año − inicio) como aktieindkomst.
// - Fondos no-ABIS / renta fija: lagerbeskatning como kapitalindkomst (tipo marginal configurable).
// - Pérdidas en acciones cotizadas: solo compensan aktieindkomst de valores cotizados; se arrastran.
// - Aktiesparekonto: 17 % lager sobre el rendimiento anual de la cuenta; pérdidas se arrastran en la cuenta.
// - Pensión: PAL 15,3 % lager.
// - Dividendos: aktieindkomst. Crédito por retención extranjera limitado al tipo del convenio (15 % por
//   defecto); dividendos daneses: 27 % retenido en origen, se descuenta íntegro.
import { poolStateAt } from './ledger.js';
import { yearOf, yearEnd, todayIso } from './dates.js';

export const RATES = { low: 0.27, high: 0.42, ask: 0.17, pal: 0.153 };

/** Umbrales oficiales conocidos (DKK por persona). */
export const KNOWN_THRESHOLDS = { 2022: 57200, 2023: 58900, 2024: 61000, 2025: 67500, 2026: 79400 };

export const DEFAULT_TAX = {
  married: false,
  thresholds: {}, // overrides por año
  capitalRate: 0.37, // tipo marginal aproximado de kapitalindkomst
  treatyRate: 0.15, // crédito máximo por retención extranjera
  priorShareLosses: 0, // pérdidas de acciones cotizadas de años anteriores a la app (DKK)
  otherShareIncome: {}, // { [year]: DKK } aktieindkomst ajena a la app (otros depósitos…)
};

export function thresholdFor(year, tax = DEFAULT_TAX) {
  const own = tax.thresholds?.[year];
  let base = Number(own) > 0 ? Number(own) : null;
  let estimated = false;
  if (!base) {
    const years = Object.keys(KNOWN_THRESHOLDS).map(Number).sort();
    const y = years.filter((k) => k <= year).pop() ?? years[0];
    base = KNOWN_THRESHOLDS[y];
    estimated = y !== year;
  }
  return { amount: base * (tax.married ? 2 : 1), estimated };
}

export function shareTax(income, threshold) {
  if (!(income > 0)) return 0;
  return RATES.low * Math.min(income, threshold) + RATES.high * Math.max(0, income - threshold);
}

export function marginalShareRate(income, threshold) {
  if (income < 0) return 0;
  return income < threshold ? RATES.low : RATES.high;
}

const DK_DIVIDEND_RATE = 0.27;
export const isDanish = (ticker) => /\.CO$/i.test(ticker);

/** Crédito fiscal por la retención soportada en un dividendo. */
export function dividendCredit(div, grossDkk, withheldDkk, tax = DEFAULT_TAX) {
  const cap = isDanish(div.ticker) ? DK_DIVIDEND_RATE : tax.treatyRate;
  const credit = Math.min(withheldDkk, grossDkk * cap);
  return { credit, reclaimable: Math.max(0, withheldDkk - credit) };
}

/**
 * Resultado lager de un pool en un año: valor final − valor inicial − compras + ventas.
 * endIso = fin de año o hoy. priceDkkOn(ticker, iso) -> precio en DKK | null.
 */
export function lagerResult(pool, year, endIso, priceDkkOn, nowPriceDkk) {
  const startIso = yearEnd(year - 1);
  const s0 = poolStateAt(pool, startIso);
  const s1 = poolStateAt(pool, endIso);
  let approx = false;
  let startValue = 0;
  if (s0.shares > 0) {
    const px = priceDkkOn(pool.ticker, startIso);
    if (px != null) startValue = s0.shares * px;
    else { startValue = s0.costDkk; approx = true; }
  }
  let endValue = 0;
  if (s1.shares > 0) {
    const px = endIso >= todayIso() ? nowPriceDkk : priceDkkOn(pool.ticker, endIso);
    if (px != null) endValue = s1.shares * px;
    else { endValue = s1.costDkk; approx = true; }
  }
  const y = pool.byYear[year] || { buysDkk: 0, sellsDkk: 0 };
  return { result: endValue - startValue - y.buysDkk + y.sellsDkk, startValue, endValue, approx };
}

/** Reparte el impuesto incremental de unas aportaciones según su peso (tipo efectivo marginal). */
export function allocate(background, contributions, taxFn) {
  const total = contributions.reduce((a, b) => a + b, 0);
  const incremental = taxFn(background + total) - taxFn(background);
  const rate = total !== 0 ? incremental / total : 0;
  return { incremental, rate, taxes: contributions.map((c) => c * rate) };
}

/**
 * Informe fiscal de varios años, con arrastre de pérdidas.
 * @param ctx { pools, dividends, taxClassOf(t), accountOfBroker(b), divDkk(div)->{gross,withheld},
 *              priceDkkOn, nowPriceDkk(t), tax }
 */
export function yearlyReport(ctx, fromYear, toYear) {
  const { pools, dividends, tax } = ctx;
  let shareCarry = Number(tax.priorShareLosses) || 0;
  const askCarry = {};
  const out = [];
  const today = todayIso();

  for (let y = fromYear; y <= toYear; y++) {
    const endIso = y >= yearOf(today) ? today : yearEnd(y);
    const r = {
      year: y,
      partial: endIso === today,
      realized: [], // ventas de acciones (realización) en cuenta normal
      lager: [], // resultados lager en cuenta normal (abis/capital)
      dividends: [],
      ask: {}, // broker -> { result, items, tax }
      pension: {},
      shareIncome: 0,
      capitalIncome: 0,
      otherShareIncome: Number(tax.otherShareIncome?.[y]) || 0,
    };

    for (const pool of pools) {
      const cls = ctx.taxClassOf(pool.ticker);
      if (pool.account === 'normal' && cls === 'share') {
        for (const s of pool.sells.filter((s) => s.year === y)) r.realized.push(s);
        continue;
      }
      const activeInYear =
        poolStateAt(pool, yearEnd(y - 1)).shares > 0 || pool.byYear[y];
      if (!activeInYear) continue;
      const lr = lagerResult(pool, y, endIso, ctx.priceDkkOn, ctx.nowPriceDkk(pool.ticker));
      const item = { ticker: pool.ticker, cls, ...lr };
      if (pool.account === 'normal') r.lager.push(item);
      else {
        const bucket = (r[pool.account][pool.broker] ??= { result: 0, items: [] });
        bucket.items.push(item);
        bucket.result += lr.result;
      }
    }

    for (const d of dividends.filter((d) => yearOf(d.date) === y)) {
      const { gross, withheld } = ctx.divDkk(d);
      const acc = ctx.accountOfBroker(d.broker);
      const cls = ctx.taxClassOf(d.ticker);
      const credit = acc === 'normal' ? dividendCredit(d, gross, withheld, tax) : { credit: 0, reclaimable: 0 };
      const item = { ...d, grossDkk: gross, withheldDkk: withheld, ...credit, account: acc, cls };
      r.dividends.push(item);
      if (acc !== 'normal') {
        const bucket = (r[acc][d.broker] ??= { result: 0, items: [] });
        bucket.result += gross - withheld; // retención extranjera no recuperable dentro de ASK/pensión
        bucket.items.push({ ticker: d.ticker, dividend: true, result: gross - withheld });
      }
    }

    const realizedSum = sum(r.realized, (s) => s.gainDkk);
    const lagerShare = sum(r.lager.filter((l) => l.cls === 'abis'), (l) => l.result);
    const lagerCapital = sum(r.lager.filter((l) => l.cls === 'capital'), (l) => l.result);
    const divNormal = r.dividends.filter((d) => d.account === 'normal');
    const divShare = sum(divNormal.filter((d) => d.cls !== 'capital'), (d) => d.grossDkk);
    const divCapital = sum(divNormal.filter((d) => d.cls === 'capital'), (d) => d.grossDkk);

    r.realizedSum = realizedSum;
    r.lagerShare = lagerShare;
    r.dividendsShare = divShare;
    r.shareIncome = realizedSum + lagerShare + divShare + r.otherShareIncome;
    r.shareCarryIn = shareCarry;
    const net = r.shareIncome - shareCarry;
    r.shareTaxable = Math.max(0, net);
    shareCarry = net < 0 ? -net : 0;
    r.shareCarryOut = shareCarry;
    const th = thresholdFor(y, tax);
    r.threshold = th.amount;
    r.thresholdEstimated = th.estimated;
    r.shareTaxGross = shareTax(r.shareTaxable, th.amount);
    r.dividendCredits = sum(divNormal, (d) => d.credit);
    r.reclaimable = sum(r.dividends, (d) => d.reclaimable);
    r.shareTax = Math.max(0, r.shareTaxGross - r.dividendCredits);

    r.capitalIncome = lagerCapital + divCapital;
    r.capitalTax = Math.max(0, r.capitalIncome) * tax.capitalRate;

    for (const [broker, b] of Object.entries(r.ask)) {
      const carry = askCarry[broker] || 0;
      const n = b.result - carry;
      b.carryIn = carry;
      b.tax = Math.max(0, n) * RATES.ask;
      askCarry[broker] = n < 0 ? -n : 0;
      b.carryOut = askCarry[broker];
    }
    for (const b of Object.values(r.pension)) b.tax = b.result * RATES.pal;

    r.totalTax =
      r.shareTax + r.capitalTax + sum(Object.values(r.ask), (b) => b.tax) + sum(Object.values(r.pension), (b) => b.tax);
    r.approx = r.lager.some((l) => l.approx) || r.realized.some((s) => s.fxApprox);
    out.push(r);
  }
  return { years: out, shareCarry, askCarry };
}

/**
 * Simulación de venta inmediata de todas las posiciones abiertas hoy.
 * Devuelve por pool: { valueDkk, feeDkk, gainDkk (base imponible), taxDkk, netDkk }.
 * El impuesto se calcula como incremento sobre la renta ya generada este año y se reparte
 * proporcionalmente (tipo efectivo marginal), de modo que la suma por posición = total.
 */
export function simulateSale(ctx, reportThisYear) {
  const { pools, tax } = ctx;
  const r = reportThisYear;
  const y = r.year;
  const th = thresholdFor(y, tax).amount;
  const res = new Map();
  const open = pools.filter((p) => p.shares > 0);

  // Ingresos ya generados este año que no dependen de vender hoy
  const lagerOfOpen = new Map();
  const groups = { share: [], capital: [], ask: {}, pension: {} };

  for (const p of open) {
    const cls = ctx.taxClassOf(p.ticker);
    const px = ctx.nowPriceDkk(p.ticker);
    if (px == null) { res.set(p.key, null); continue; }
    const valueDkk = p.shares * px;
    const feeDkk = ctx.feeDkk(p, valueDkk);
    let gain;
    if (p.account === 'normal' && cls === 'share') gain = valueDkk - feeDkk - p.costDkk;
    else {
      const lr = lagerResult(p, y, todayIso(), ctx.priceDkkOn, px);
      lagerOfOpen.set(p.key, lr.result);
      gain = lr.result - feeDkk;
    }
    const row = { key: p.key, ticker: p.ticker, account: p.account, cls, valueDkk, feeDkk, gainDkk: gain };
    res.set(p.key, row);
    if (p.account === 'normal') (cls === 'capital' ? groups.capital : groups.share).push(row);
    else (groups[p.account][p.broker] ??= []).push(row);
  }

  // Fondo de aktieindkomst: lo ya realizado + dividendos + lager de pools ya cerrados − pérdidas arrastradas
  const lagerShareOpen = sum(r.lager.filter((l) => l.cls === 'abis' && isOpen(l.ticker, 'normal')), (l) => l.result);
  const shareBg = r.shareIncome - lagerShareOpen - r.shareCarryIn;
  const capOpen = sum(r.lager.filter((l) => l.cls === 'capital' && isOpen(l.ticker, 'normal')), (l) => l.result);
  const capBg = r.capitalIncome - capOpen;

  function isOpen(ticker, account) {
    return open.some((p) => p.ticker === ticker && p.account === account);
  }

  const apply = (rows, bg, taxFn) => {
    const a = allocate(bg, rows.map((x) => x.gainDkk), taxFn);
    rows.forEach((x, i) => (x.taxDkk = a.taxes[i]));
    return a;
  };
  const shareAlloc = apply(groups.share, shareBg, (x) => shareTax(x, th));
  apply(groups.capital, capBg, (x) => Math.max(0, x) * tax.capitalRate);

  for (const [broker, rows] of Object.entries(groups.ask)) {
    const b = r.ask[broker] || { result: 0, carryIn: 0 };
    const openRes = sum(rows, (x) => lagerOfOpen.get(x.key) ?? 0);
    apply(rows, b.result - openRes - (b.carryIn || 0), (x) => Math.max(0, x) * RATES.ask);
  }
  for (const [broker, rows] of Object.entries(groups.pension)) {
    const b = r.pension[broker] || { result: 0 };
    const openRes = sum(rows, (x) => lagerOfOpen.get(x.key) ?? 0);
    apply(rows, b.result - openRes, (x) => x * RATES.pal);
  }

  for (const row of res.values()) if (row) row.netDkk = row.valueDkk - row.feeDkk - row.taxDkk;
  return {
    byPool: res,
    shareEffectiveRate: shareAlloc.rate,
    shareBackground: shareBg,
    threshold: th,
  };
}

/** Comisión estimada de venta: max(mínimo, % del valor). */
export function estimateFee(cfg, valueDkk) {
  if (!cfg) return 0;
  const pct = Number(cfg.feePct) || 0;
  const min = Number(cfg.feeMin) || 0;
  return valueDkk > 0 ? Math.max(min, (valueDkk * pct) / 100) : 0;
}

const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
