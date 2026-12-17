// Vista "Dividendos": resumen, por año y lista editable.
import { money, pct, fmtDate, esc, num } from './format.js';
import { yearOf, toDay, todayIso } from '../dates.js';

export function renderDividends(root, { pf, dividends }) {
  const base = pf.base;
  const { divDkk, toBase } = pf.helpers;
  if (!dividends.length) {
    root.innerHTML = `<div class="empty"><p>Sin dividendos registrados.</p><p>Pulsa <strong>+</strong> para añadir uno.</p></div>`;
    return;
  }
  const rows = dividends
    .map((d) => ({ ...d, ...divDkk(d) }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const today = toDay(todayIso());
  const ttm = rows.filter((d) => today - toDay(d.date) <= 365);
  const sum = (arr, k) => arr.reduce((a, x) => a + x[k], 0);
  const byYear = {};
  for (const d of rows) {
    const y = (byYear[yearOf(d.date)] ??= { gross: 0, withheld: 0, n: 0 });
    y.gross += d.gross; y.withheld += d.withheld; y.n++;
  }
  const byTicker = {};
  for (const d of ttm) byTicker[d.ticker] = (byTicker[d.ticker] || 0) + d.gross;

  root.innerHTML = `
    <section class="summary">
      <div class="card big">
        <span class="label">Últimos 12 meses (bruto)</span>
        <strong class="value">${money(toBase(sum(ttm, 'gross')), base)}</strong>
        <span class="sub">Neto de retenciones ${money(toBase(sum(ttm, 'gross') - sum(ttm, 'withheld')), base)} · rentabilidad ${pct(pf.totals.dividendYield, { sign: false })}</span>
      </div>
      <div class="card">
        <span class="label">Total histórico</span>
        <strong>${money(toBase(sum(rows, 'gross')), base)}</strong>
        <span class="sub">${rows.length} pagos</span>
      </div>
      <div class="card">
        <span class="label">Retenido en origen</span>
        <strong>${money(toBase(sum(rows, 'withheld')), base)}</strong>
        <span class="sub">Ver Fiscal para lo recuperable</span>
      </div>
    </section>

    <h2 class="section-title">Por año</h2>
    <table class="data">
      <thead><tr><th>Año</th><th class="num">Pagos</th><th class="num">Bruto (DKK)</th><th class="num">Retenido</th><th class="num">Neto</th></tr></thead>
      <tbody>${Object.entries(byYear).sort((a, b) => b[0] - a[0]).map(([y, v]) => `
        <tr><td>${y}</td><td class="num">${v.n}</td><td class="num">${num(v.gross)}</td><td class="num">${num(v.withheld)}</td><td class="num">${num(v.gross - v.withheld)}</td></tr>`).join('')}
      </tbody>
    </table>

    <h2 class="section-title">Pagos</h2>
    <table class="data clickable">
      <thead><tr><th>Fecha</th><th>Ticker</th><th class="num">Bruto</th><th class="num">Retención</th><th class="num">Neto (DKK)</th></tr></thead>
      <tbody>${rows.map((d) => `
        <tr data-action="edit-div" data-id="${d.id}" tabindex="0">
          <td>${fmtDate(d.date)}<br><span class="muted small">${esc(d.broker)}</span></td>
          <td>${esc(d.ticker)}</td>
          <td class="num">${money(d.gross / d.rate, d.currency || 'DKK')}</td>
          <td class="num">${d.withheld ? pct(d.withheld / d.gross, { sign: false, digits: 1 }) : '—'}</td>
          <td class="num">${num(d.gross - d.withheld)}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  `;
}
