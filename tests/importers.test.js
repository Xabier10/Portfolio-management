import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBrokerFile, parseDate, toEntries } from '../js/importers.js';

test('fechas en varios formatos', () => {
  assert.equal(parseDate('2024-03-05'), '2024-03-05');
  assert.equal(parseDate('05-03-2024'), '2024-03-05');
  assert.equal(parseDate('05.03.2024'), '2024-03-05');
  assert.equal(parseDate('2024-03-05, 10:31:00'), '2024-03-05');
  assert.equal(parseDate('03/25/2024'), '2024-03-25');
});

test('estilo DEGIRO (Transactions.csv): divisa en columna sin nombre, venta con cantidad negativa', () => {
  const csv = [
    'Date,Time,Product,ISIN,Reference exchange,Venue,Quantity,Price,,Local value,,Value,,Exchange rate,Transaction and/or third party fees,,Total,,Order ID',
    '15-01-2024,15:30,APPLE INC,US0378331005,NDQ,XNAS,10,185.00,USD,-1850.00,USD,-1700.00,EUR,1.0882,-2.00,EUR,-1702.00,EUR,abc',
    '20-06-2024,16:00,APPLE INC,US0378331005,NDQ,XNAS,-4,210.00,USD,840.00,USD,775.00,EUR,1.0838,-1.00,EUR,774.00,EUR,def',
  ].join('\n');
  const { records } = parseBrokerFile(csv);
  assert.equal(records.length, 2);
  assert.equal(records[0].kind, 'buy');
  assert.equal(records[0].currency, 'USD');
  assert.ok(Math.abs(records[0].amount - (1850 + 2 * 1.0882)) < 1e-6);
  assert.equal(records[1].kind, 'sell');
  assert.equal(records[1].quantity, 4);
});

test('estilo Nordnet (danés, tabuladores): compra, venta, dividendo con kildeskat', () => {
  const tsv = [
    'Id\tBogføringsdag\tHandelsdag\tTransaktionstype\tVærdipapirer\tISIN\tAntal\tKurs\tSamlede afgifter\tBeløb\tValuta',
    '1\t2024-02-01\t2024-02-01\tKØBT\tNovo Nordisk B\tDK0062498333\t10\t900,00\t29,00\t-9.029,00\tDKK',
    '2\t2024-03-20\t2024-03-20\tUDBYTTE\tNovo Nordisk B\tDK0062498333\t10\t\t\t60,00\tDKK',
    '3\t2024-03-20\t2024-03-20\tUDBYTTESKAT\tNovo Nordisk B\tDK0062498333\t\t\t\t-16,20\tDKK',
    '4\t2024-05-02\t2024-05-02\tSOLGT\tNovo Nordisk B\tDK0062498333\t5\t950,00\t29,00\t4.721,00\tDKK',
  ].join('\n');
  const { records } = parseBrokerFile(tsv);
  assert.deepEqual(records.map((r) => r.kind), ['buy', 'dividend', 'sell']);
  assert.equal(records[0].amount, 9029);
  assert.equal(records[1].withheld, 16.2);
  assert.equal(records[2].amount, 4721);
  const { lots, dividends } = toEntries(records, { DK0062498333: 'NOVO-B.CO' }, 'Nordnet');
  assert.equal(lots.length, 2);
  assert.equal(dividends[0].gross, 60);
  // ids deterministas
  assert.equal(toEntries(records, { DK0062498333: 'NOVO-B.CO' }, 'Nordnet').lots[0].id, lots[0].id);
});

test('Interactive Brokers: trades, dividendos y retenciones', () => {
  const csv = [
    'Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code',
    'Trades,Data,Order,Stocks,USD,AAPL,"2024-01-10, 10:00:00",10,185,186,-1850,-1,1851,0,10,O',
    'Trades,SubTotal,,Stocks,USD,AAPL,,10,,,-1850,-1,1851,0,10,',
    'Dividends,Header,Currency,Date,Description,Amount',
    'Dividends,Data,USD,2024-02-15,AAPL(US0378331005) Cash Dividend USD 0.24 per Share (Ordinary Dividend),2.4',
    'Dividends,Data,Total,,,2.4',
    'Withholding Tax,Header,Currency,Date,Description,Amount,Code',
    'Withholding Tax,Data,USD,2024-02-15,AAPL(US0378331005) Cash Dividend USD 0.24 per Share - US Tax,-0.36,',
  ].join('\n');
  const { records, format } = parseBrokerFile(csv);
  assert.equal(format, 'Interactive Brokers');
  assert.equal(records[0].amount, 1851);
  const d = records.find((r) => r.kind === 'dividend');
  assert.equal(d.withheld, 0.36);
});
