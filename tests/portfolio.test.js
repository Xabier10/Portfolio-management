import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPositions } from '../js/portfolio.js';
import { csvToLots, lotsToCsv } from '../js/csv.js';

const lots = [
  { id: '1', ticker: 'AAPL', shares: 10, cost: 1500, date: '2024-01-10', broker: 'IBKR' },
  { id: '2', ticker: 'AAPL', shares: 5, cost: 1000, date: '2024-06-01', broker: 'DEGIRO' },
  { id: '3', ticker: 'SAN.MC', shares: 1000, cost: 3000, date: '2023-03-15', broker: 'DEGIRO' },
  { id: '4', ticker: 'XYZ', shares: 1, cost: 50, date: '2024-01-01', broker: 'IBKR' },
];
const prices = {
  AAPL: { price: 200, prevClose: 190, currency: 'USD' },
  'SAN.MC': { price: 4, prevClose: 4, currency: 'EUR' },
};
const fx = { USD: { rate: 0.9 } };

test('agrupa por ticker y calcula valor y variación', () => {
  const { positions } = buildPositions(lots, prices, fx, 'EUR');
  const aapl = positions.find((p) => p.ticker === 'AAPL');
  assert.equal(aapl.shares, 15);
  assert.equal(aapl.cost, 2500);
  assert.equal(aapl.value, 3000);
  assert.equal(aapl.pnl, 500);
  assert.equal(aapl.pnlPct, 0.2);
  assert.equal(aapl.valueBase, 2700);
  assert.equal(aapl.dayChange, 150);
  assert.equal(aapl.lots.length, 2);
  assert.equal(aapl.lots[0].id, '2', 'lotes más recientes primero');
  assert.equal(aapl.lots[0].unitCost, 200);
  assert.equal(aapl.lots[1].unitCost, 150);
  assert.equal(aapl.lots[1].pnl, 500);
});

test('ordena por valor de mercado (divisa base) descendente, sin precio al final', () => {
  const { positions } = buildPositions(lots, prices, fx, 'EUR');
  assert.deepEqual(positions.map((p) => p.ticker), ['SAN.MC', 'AAPL', 'XYZ']);
});

test('totales excluyen posiciones sin cotización', () => {
  const { totals, positions } = buildPositions(lots, prices, fx, 'EUR');
  assert.equal(totals.value, 4000 + 2700);
  assert.equal(totals.missing, 1);
  assert.ok(Math.abs(totals.pnl - (1000 + 450)) < 1e-9);
  assert.ok(Math.abs(positions[0].weight - 4000 / 6700) < 1e-9);
});

test('CSV ida y vuelta, también con ; y coma decimal', () => {
  const back = csvToLots(lotsToCsv(lots));
  assert.equal(back.length, 4);
  assert.equal(back[2].ticker, 'SAN.MC');
  assert.equal(back[2].shares, 1000);
  const es = csvToLots('ticker;shares;cost;date;broker\nITX.MC;10;350,5;2024-02-02;MyInvestor');
  assert.equal(es[0].cost, 350.5);
});
