// Vista "Análisis": distribución, evolución, rebalanceo y alertas.
import { money, moneyShort, pct, fmtDate, esc, unit, tone } from './format.js';
import { meterList, lineChart } from './charts.js';
import { allocations, evolution } from '../portfolio.js';

const DIMS = { ticker: 'Posición', broker: 'Broker', currency: 'Divisa', sector: 'Sector', account: 'Cuenta' };

export function renderAnalysis(root, { pf, ui, txs, hist, tickerMeta, settings, historyAvailable }) {
  const base = pf.base;
  if (!pf.positions.length) { root.innerHTML = '<div class="empty"><p>Añade operaciones para ver el análisis.</p></div>'; return; }
  const alloc = allocations(pf, txs, tickerMeta, settings.brokers || {});
  const dim = ui.allocDim in DIMS ? ui.allocDim : 'ticker';
  const fmt = (v) => moneyShort(v, base);
  const fmt0 = (v) => money(v, base, { digits: 0 });
  const evo = historyAvailable ? evolution(pf, txs, hist) : [];

  root.innerHTML = `
    <h2 class="section-title">Distribución</h2>
    <nav class="chips">${Object.entries(DIMS).map(([k, l]) => `<button class="chip ${dim === k ? 'active' : ''}" data-action="alloc-dim" data-dim="${k}">${l}</button>`).join('')}</nav>
    <div class="panel">${meterList(alloc[dim], { fmt })}</div>
    ${dim === 'sector' && alloc.sector.length === 1 ? '<p class="hint">Asigna un sector a cada ticker en «Ajustes del ticker» (Cartera → desplegar ticker).</p>' : ''}

    <h2 class="section-title">Evolución</h2>
    <div class="panel">
      ${historyAvailable
        ? lineChart(evo, [{ key: 'value', label: 'Valor de mercado', cls: 's1' }, { key: 'invested', label: 'Capital invertido neto', cls: 's0' }], { fmt: fmt0, fmtDate })
        : '<p class="muted small">Requiere el proveedor Yahoo (históricos).</p>'}
      ${historyAvailable ? '<button class="link" data-action="reload-history">Recargar históricos</button>' : ''}
    </div>

    <h2 class="section-title">Rebalanceo</h2>
    ${rebalance(pf, tickerMeta, ui, base)}

    <h2 class="section-title">Alertas de precio</h2>
    ${alerts(pf, tickerMeta)}
  `;
}

function rebalance(pf, meta, ui, base) {
  const withTarget = pf.positions.filter((p) => Number(meta[p.ticker]?.target) > 0 && p.valueBase != null);
  if (!withTarget.length) {
    return '<p class="hint">Define un <b>peso objetivo</b> en «Ajustes del ticker» para recibir sugerencias de compra/venta.</p>';
  }
  const sumT = withTarget.reduce((a, p) => a + Number(meta[p.ticker].target), 0);
  const T = withTarget.reduce((a, p) => a + p.valueBase, 0);
  const C = Number(ui.contribution) || 0;
  const rows = withTarget.map((p) => {
    const t = Number(meta[p.ticker].target) / sumT;
    const desired = t * (T + C);
    return { p, t, cur: p.valueBase / T, diff: desired - p.valueBase };
  });
  if (C > 0) {
    // Solo compras: reparte la aportación entre las posiciones infraponderadas
    const def = rows.reduce((a, r) => a + Math.max(0, r.diff), 0);
    rows.forEach((r) => (r.diff = def > 0 ? (Math.max(0, r.diff) / def) * C : 0));
  }
  rows.sort((a, b) => b.diff - a.diff);
  return `
    <div class="panel">
      <label class="inline">Nueva aportación (${esc(base)})
        <input type="number" min="0" step="any" inputmode="decimal" data-action="contribution" value="${C || ''}" placeholder="0 = rebalanceo completo">
      </label>
      ${Math.abs(sumT - 100) > 0.5 ? `<p class="hint">Los objetivos suman ${sumT.toFixed(1).replace('.', ',')} %; se normalizan al 100 %.</p>` : ''}
      <table class="data">
        <thead><tr><th>Ticker</th><th class="num">Actual</th><th class="num">Objetivo</th><th class="num">Acción</th><th class="num">Acciones</th></tr></thead>
        <tbody>${rows.map(({ p, t, cur, diff }) => {
          const shares = p.price && p.valueBase ? diff / (p.valueBase / p.shares) : null;
          const sellTax = diff < 0 && p.taxBase ? Math.max(0, p.taxBase * (-diff / p.valueBase)) : 0;
          return `<tr><td>${esc(p.ticker)}</td><td class="num">${pct(cur, { sign: false, digits: 1 })}</td><td class="num">${pct(t, { sign: false, digits: 1 })}</td>
            <td class="num ${tone(diff)}">${Math.abs(diff) < 1 ? '—' : `${diff > 0 ? 'Comprar' : 'Vender'} ${money(Math.abs(diff), base, { digits: 0 })}`}
              ${sellTax > 1 ? `<br><span class="small muted">imp. ≈ ${money(sellTax, base, { digits: 0 })}</span>` : ''}</td>
            <td class="num">${shares != null && Math.abs(diff) >= 1 ? (Math.abs(shares) < 10 ? Math.abs(shares).toFixed(2) : Math.round(Math.abs(shares))).toString().replace('.', ',') : '—'}</td></tr>`;
        }).join('')}</tbody>
      </table>
      <p class="hint small">Con aportación, solo se proponen compras (evita realizar ganancias). El impuesto de las ventas es una estimación con el coste medio actual.</p>
    </div>`;
}

function alerts(pf, meta) {
  const rows = pf.positions.filter((p) => meta[p.ticker]?.alertAbove || meta[p.ticker]?.alertBelow);
  if (!rows.length) return '<p class="hint">Configura alertas en «Ajustes del ticker». Se comprueban en cada actualización mientras la app está abierta (activa la auto-actualización).</p>';
  return `<table class="data"><thead><tr><th>Ticker</th><th class="num">Precio</th><th class="num">Sube de</th><th class="num">Baja de</th></tr></thead>
    <tbody>${rows.map((p) => { const m = meta[p.ticker]; return `<tr><td>${esc(p.ticker)}</td><td class="num">${unit(p.price, p.currency)}</td>
      <td class="num">${m.alertAbove ? unit(Number(m.alertAbove), p.currency) : '—'}</td><td class="num">${m.alertBelow ? unit(Number(m.alertBelow), p.currency) : '—'}</td></tr>`; }).join('')}</tbody></table>`;
}
