// Cálculos puros sobre lotes + precios. Sin DOM, fácil de testear.

/**
 * Agrupa lotes por ticker y calcula valor de mercado y variaciones.
 * Los importes de cada posición están en la divisa del ticker;
 * `*Base` son los mismos importes convertidos a la divisa base (si hay tipo de cambio).
 */
export function buildPositions(lots, prices, fx, baseCurrency) {
  const groups = new Map();
  for (const lot of lots) {
    if (!groups.has(lot.ticker)) groups.set(lot.ticker, []);
    groups.get(lot.ticker).push(lot);
  }

  const positions = [];
  for (const [ticker, tlots] of groups) {
    const q = prices[ticker] || {};
    const price = Number.isFinite(q.price) ? q.price : null;
    const currency = q.currency || baseCurrency;
    const rate = fxRate(currency, baseCurrency, fx);

    const shares = sum(tlots, (l) => l.shares);
    const cost = sum(tlots, (l) => l.cost);
    const value = price != null ? shares * price : null;
    const pnl = value != null ? value - cost : null;
    const pnlPct = pnl != null && cost > 0 ? pnl / cost : null;
    const dayChange =
      price != null && Number.isFinite(q.prevClose) ? (price - q.prevClose) * shares : null;
    const dayChangePct =
      price != null && q.prevClose > 0 ? price / q.prevClose - 1 : null;

    const lotsOut = tlots
      .map((l) => {
        const unit = l.shares > 0 ? l.cost / l.shares : 0;
        const lv = price != null ? l.shares * price : null;
        const lp = lv != null ? lv - l.cost : null;
        return {
          ...l,
          unitCost: unit,
          value: lv,
          pnl: lp,
          pnlPct: lp != null && l.cost > 0 ? lp / l.cost : null,
          holdingDays: daysSince(l.date),
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));

    positions.push({
      ticker,
      name: q.name || '',
      currency,
      price,
      priceTs: q.ts || null,
      manual: !!q.manual,
      error: q.error || null,
      shares,
      cost,
      avgCost: shares > 0 ? cost / shares : 0,
      value,
      pnl,
      pnlPct,
      dayChange,
      dayChangePct,
      brokers: [...new Set(tlots.map((l) => l.broker))].sort(),
      lots: lotsOut,
      rate,
      valueBase: value != null && rate != null ? value * rate : null,
      costBase: rate != null ? cost * rate : null,
      pnlBase: pnl != null && rate != null ? pnl * rate : null,
      dayChangeBase: dayChange != null && rate != null ? dayChange * rate : null,
    });
  }

  // Ordenar de mayor a menor valoración de mercado (en divisa base).
  // Sin cotización: al final, ordenados por coste.
  positions.sort((a, b) => {
    const av = a.valueBase ?? -Infinity;
    const bv = b.valueBase ?? -Infinity;
    if (av !== bv) return bv - av;
    return (b.costBase ?? b.cost) - (a.costBase ?? a.cost);
  });

  const totals = computeTotals(positions);
  for (const p of positions) {
    p.weight = totals.value > 0 && p.valueBase != null ? p.valueBase / totals.value : null;
  }
  return { positions, totals };
}

function computeTotals(positions) {
  const priced = positions.filter((p) => p.valueBase != null);
  const value = sum(priced, (p) => p.valueBase);
  const costPriced = sum(priced, (p) => p.costBase);
  const cost = sum(positions, (p) => p.costBase ?? 0);
  const pnl = value - costPriced;
  const dayChange = sum(priced, (p) => p.dayChangeBase ?? 0);
  const prevValue = value - dayChange;
  return {
    value,
    cost,
    pnl,
    pnlPct: costPriced > 0 ? pnl / costPriced : null,
    dayChange,
    dayChangePct: prevValue > 0 ? dayChange / prevValue : null,
    missing: positions.length - priced.length,
    count: positions.length,
  };
}

export function fxRate(from, to, fx) {
  if (!from || !to || from === to) return 1;
  const r = fx[from]?.rate;
  return Number.isFinite(r) ? r : null;
}

const sum = (arr, f) => arr.reduce((acc, x) => acc + (Number(f(x)) || 0), 0);

function daysSince(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
}
