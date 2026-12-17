import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolio } from '../js/portfolio.js';
import { processLedger } from '../js/ledger.js';
import { shareTax, thresholdFor, allocate, dividendCredit, DEFAULT_TAX } from '../js/tax-dk.js';
import { xirr } from '../js/xirr.js';
import { csvToLots, lotsToCsv, parseNumber } from '../js/csv.js';
import { toDay, todayIso, yearOf } from '../js/dates.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const Y = yearOf(todayIso());

/** Serie constante para un símbolo desde una fecha. */
const flat = (fromIso, value) => {
  const days = [];
  for (let d = toDay(fromIso); d <= toDay(todayIso()); d++) days.push(d);
  return { days, close: days.map(() => value) };
};

test('gennemsnitsmetoden: coste medio en DKK con tipo de cambio histórico', () => {
  const txs = [
    { id: 'a', type: 'buy', ticker: 'AAPL', shares: 10, cost: 1000, date: '2023-01-10', broker: 'IBKR', fxDkk: 7 },
    { id: 'b', type: 'buy', ticker: 'AAPL', shares: 10, cost: 2000, date: '2023-06-10', broker: 'Saxo', fxDkk: 6 },
    { id: 'c', type: 'sell', ticker: 'AAPL', shares: 5, cost: 1500, date: '2024-02-01', broker: 'IBKR', fxDkk: 6.5 },
  ];
  const ctx = { currencyOf: () => 'USD', fxOn: () => null, fxNow: () => 6.8 };
  const { pools } = processLedger(txs, ctx, {});
  assert.equal(pools.length, 1, 'cuentas normales de distintos brokers comparten pool');
  const p = pools[0];
  // coste = 7000 + 12000 = 19000 DKK por 20 acciones → 950/acción
  close(p.sells[0].basisDkk, 4750);
  close(p.sells[0].gainDkk, 9750 - 4750);
  close(p.costDkk, 14250);
  assert.equal(p.shares, 15);
});

test('tipo de cuenta deducido del nombre del broker', async () => {
  const { accountOf } = await import('../js/ledger.js');
  assert.equal(accountOf('Nordnet ASK', {}), 'ask');
  assert.equal(accountOf('Nordnet AKT', {}), 'normal');
  assert.equal(accountOf('Saxo Ratepension', {}), 'pension');
  assert.equal(accountOf('Nordnet ASK', { 'Nordnet ASK': { account: 'normal' } }), 'normal');
});

test('aktiesparekonto es un pool separado', () => {
  const txs = [
    { id: 'a', type: 'buy', ticker: 'X', shares: 1, cost: 100, date: '2024-01-01', broker: 'Nordnet ASK' },
    { id: 'b', type: 'buy', ticker: 'X', shares: 1, cost: 100, date: '2024-01-01', broker: 'Saxo' },
  ];
  const ctx = { currencyOf: () => 'DKK', fxOn: () => 1, fxNow: () => 1 };
  const { pools } = processLedger(txs, ctx, { 'Nordnet ASK': { account: 'ask' } });
  assert.equal(pools.length, 2);
});

test('impuesto aktieindkomst 27/42 % con umbral 2026 y matrimonio', () => {
  assert.equal(thresholdFor(2026).amount, 79400);
  assert.equal(thresholdFor(2026, { ...DEFAULT_TAX, married: true }).amount, 158800);
  close(shareTax(100000, 79400), 0.27 * 79400 + 0.42 * 20600);
  assert.equal(shareTax(-5000, 79400), 0);
  assert.equal(thresholdFor(2030).estimated, true);
});

test('reparto del impuesto incremental: suma exacta y pérdidas compensan', () => {
  const a = allocate(70000, [20000, -5000], (x) => shareTax(x, 79400));
  close(a.taxes[0] + a.taxes[1], shareTax(85000, 79400) - shareTax(70000, 79400));
  assert.ok(a.taxes[1] < 0, 'una pérdida reduce el impuesto total');
});

test('crédito por retención extranjera limitado al 15 % y danés al 27 %', () => {
  const us = dividendCredit({ ticker: 'KO' }, 1000, 300, DEFAULT_TAX);
  assert.equal(us.credit, 150);
  assert.equal(us.reclaimable, 150);
  const dk = dividendCredit({ ticker: 'NOVO-B.CO' }, 1000, 270, DEFAULT_TAX);
  assert.equal(dk.credit, 270);
});

test('XIRR: +10 % en un año', () => {
  close(xirr([{ date: '2023-01-01', amount: -1000 }, { date: '2024-01-01', amount: 1100 }]), 0.1, 1e-3);
});

function state(extra = {}) {
  return {
    txs: [],
    dividends: [],
    prices: {},
    fx: { USD: { rate: 7 }, EUR: { rate: 7.46 } },
    hist: {},
    tickerMeta: {},
    settings: { baseCurrency: 'DKK', brokers: {}, tax: {} },
    ...extra,
  };
}

test('cartera: orden por valor, neto tras venta = valor − comisión − impuesto', () => {
  const s = state({
    txs: [
      { id: '1', type: 'buy', ticker: 'AAPL', shares: 10, cost: 1000, date: '2023-03-01', broker: 'Saxo', fxDkk: 7 },
      { id: '2', type: 'buy', ticker: 'NOVO-B.CO', shares: 100, cost: 50000, date: '2023-03-01', broker: 'Saxo' },
    ],
    prices: {
      AAPL: { price: 200, prevClose: 200, currency: 'USD' },
      'NOVO-B.CO': { price: 400, prevClose: 410, currency: 'DKK' },
    },
    settings: { baseCurrency: 'DKK', brokers: { Saxo: { account: 'normal', feePct: 0.1, feeMin: 10 } }, tax: {} },
  });
  const pf = buildPortfolio(s);
  assert.deepEqual(pf.positions.map((p) => p.ticker), ['NOVO-B.CO', 'AAPL']);
  const aapl = pf.positions.find((p) => p.ticker === 'AAPL');
  close(aapl.valueBase, 14000);
  close(aapl.pnlBase, 7000);
  close(aapl.feeBase, 14);
  // Ganancias: AAPL +6986 (tras comisión), NOVO −10040 → total negativo → impuesto 0
  close(pf.totals.tax, 0);
  close(aapl.netBase + aapl.taxBase + aapl.feeBase, aapl.valueBase);
  close(pf.totals.net, 14000 + 40000 - 14 - 40);
});

test('venta inmediata con ganancia supera el umbral → tipo marginal mixto', () => {
  const s = state({
    txs: [{ id: '1', type: 'buy', ticker: 'X.CO', shares: 1000, cost: 100000, date: '2022-01-03', broker: 'B' }],
    prices: { 'X.CO': { price: 300, currency: 'DKK' } },
  });
  const pf = buildPortfolio(s);
  const gain = 200000;
  const th = thresholdFor(Y).amount;
  close(pf.totals.tax, shareTax(gain, th));
  close(pf.totals.net, 300000 - shareTax(gain, th));
});

test('informe anual: ganancia realizada, arrastre de pérdidas y ASK 17 %', () => {
  const s = state({
    txs: [
      { id: '1', type: 'buy', ticker: 'A.CO', shares: 10, cost: 10000, date: '2023-01-05', broker: 'B' },
      { id: '2', type: 'sell', ticker: 'A.CO', shares: 10, cost: 6000, date: '2023-06-05', broker: 'B' },
      { id: '3', type: 'buy', ticker: 'C.CO', shares: 10, cost: 10000, date: '2024-01-05', broker: 'B' },
      { id: '4', type: 'sell', ticker: 'C.CO', shares: 10, cost: 15000, date: '2024-06-05', broker: 'B' },
      { id: '5', type: 'buy', ticker: 'E.CO', shares: 10, cost: 1000, date: `${Y}-01-02`, broker: 'ASK' },
    ],
    prices: { 'E.CO': { price: 200, currency: 'DKK' } },
    settings: { baseCurrency: 'DKK', brokers: { ASK: { account: 'ask' } }, tax: {} },
  });
  const pf = buildPortfolio(s);
  const y23 = pf.report.years.find((r) => r.year === 2023);
  const y24 = pf.report.years.find((r) => r.year === 2024);
  assert.equal(y23.realizedSum, -4000);
  assert.equal(y23.shareCarryOut, 4000);
  assert.equal(y24.shareTaxable, 1000);
  close(y24.shareTax, 270);
  const cur = pf.report.years.at(-1);
  close(cur.ask.ASK.result, 1000);
  close(cur.ask.ASK.tax, 170);
  const e = pf.positions.find((p) => p.ticker === 'E.CO');
  close(e.taxBase, 170);
});

test('ETF ABIS: lager sobre la variación del año (precio a 31/12)', () => {
  const s = state({
    txs: [{ id: '1', type: 'buy', ticker: 'ETF.CO', shares: 10, cost: 1000, date: '2022-05-02', broker: 'B' }],
    prices: { 'ETF.CO': { price: 150, currency: 'DKK' } },
    hist: { 'ETF.CO': flat('2022-05-02', 120) },
    tickerMeta: { 'ETF.CO': { taxClass: 'abis' } },
  });
  const pf = buildPortfolio(s);
  const cur = pf.report.years.at(-1);
  // Este año: 1500 − 1200 = 300 → impuesto 27 %
  close(cur.lagerShare, 300);
  close(pf.positions[0].taxBase, 81);
});

test('dividendos: aktieindkomst con crédito por retención', () => {
  const s = state({
    txs: [{ id: '1', type: 'buy', ticker: 'KO', shares: 10, cost: 500, date: '2023-01-02', broker: 'B', fxDkk: 7 }],
    dividends: [{ id: 'd', ticker: 'KO', date: '2024-04-01', gross: 100, withheld: 15, currency: 'USD', broker: 'B', fxDkk: 7 }],
    prices: { KO: { price: 60, currency: 'USD' } },
  });
  const pf = buildPortfolio(s);
  const y = pf.report.years.find((r) => r.year === 2024);
  close(y.dividendsShare, 700);
  close(y.shareTax, 700 * 0.27 - 105);
});

test('CSV: ida y vuelta y números europeos', () => {
  const lots = [{ id: '1', type: 'sell', ticker: 'SAN.MC', shares: 1000, cost: 3000, date: '2023-03-15', broker: 'X', notes: 'a;b' }];
  const back = csvToLots(lotsToCsv(lots));
  assert.equal(back[0].type, 'sell');
  assert.equal(back[0].notes, 'a;b');
  assert.equal(parseNumber('1.234,56'), 1234.56);
  assert.equal(parseNumber('1,234.56'), 1234.56);
});

test('divisa deducida del sufijo cuando no hay cotización (posiciones cerradas)', async () => {
  const { inferCurrency } = await import('../js/ledger.js');
  assert.equal(inferCurrency('SPNO.CO'), 'DKK');
  assert.equal(inferCurrency('ENR.DE'), 'EUR');
  assert.equal(inferCurrency('ASML.AS'), 'EUR');
  assert.equal(inferCurrency('VUSA.L'), 'GBP');
  assert.equal(inferCurrency('AAPL'), 'USD');
  assert.equal(inferCurrency('USDDKK=X'), null);
  const pf = buildPortfolio({
    txs: [
      { id: 'b', type: 'buy', ticker: 'SPNO.CO', shares: 5, cost: 452, date: '2021-12-01', broker: 'Nordnet' },
      { id: 's', type: 'sell', ticker: 'SPNO.CO', shares: 5, cost: 1052.5, date: '2025-07-31', broker: 'Nordnet' },
    ],
    dividends: [], prices: {}, fx: { EUR: { rate: 7.5 } }, hist: {}, tickerMeta: {},
    settings: { baseCurrency: 'EUR' },
  });
  const p = pf.closed[0];
  assert.equal(p.currency, 'DKK');
  assert.ok(Math.abs(p.realizedBase - 600.5 / 7.5) < 0.01, `realizado ${p.realizedBase}`);
});
