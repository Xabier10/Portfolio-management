// Vista "Cartera": resumen, posiciones ordenadas por valor y lotes desplegables.
import { money, moneyShort, num, unit, unitNum, qty, pct, tone, fmtDate, esc, timeAgo } from './format.js';
import { TAX_CLASSES } from '../ledger.js';

const CLASS_TAG = { abis: 'ABIS', capital: 'Kapital' };
const ACC_TAG = { ask: 'ASK', pension: 'Pensión' };

export function renderPortfolio(root, { pf, ui, txs, ledgerFile, ledgerDirty }) {
  const base = pf.base;
  const brokers = [...new Set(txs.map((t) => t.broker))].sort((a, b) => a.localeCompare(b));
  if (ui.broker !== 'all' && !brokers.includes(ui.broker)) ui.broker = 'all';
  const filtered = ui.broker !== 'all';
  const positions = filtered ? pf.positions.map((p) => scale(p, txs, ui.broker)).filter(Boolean) : pf.positions;
  const t = filtered ? totalsOf(positions) : pf.totals;

  if (!txs.length) {
    root.innerHTML = `<div class="empty"><p>Aún no hay operaciones.</p>
      <p>Pulsa <strong>+</strong> para añadir la primera, carga tu libro de operaciones o importa un extracto de tu broker desde <strong>⚙ Ajustes</strong>.</p>
      <p><button class="cta" data-action="load-ledger">Cargar libro de operaciones</button></p></div>`;
    return;
  }

  const bar = ledgerFile
    ? `<div class="ledger-bar"><span>Libro <b>${esc(ledgerFile.name)}</b> · ${timeAgo(ledgerFile.loadedAt)}${ledgerDirty ? ' · <span class="warn-inline">cambios sin exportar</span>' : ''}</span>
        <button data-action="reload-ledger">Recargar</button></div>`
    : '';
  root.innerHTML = `${bar}
    <section class="summary">
      <div class="card big">
        <span class="label">Valor de mercado</span>
        <strong class="value">${money(t.value, base)}</strong>
        <span class="sub ${tone(t.dayChange)}">Hoy ${money(t.dayChange, base, { sign: true })} (${pct(t.dayChangePct)})</span>
      </div>
      <div class="card">
        <span class="label">Plusvalía latente</span>
        <strong class="${tone(t.pnl)}">${money(t.pnl, base, { sign: true })}</strong>
        <span class="sub ${tone(t.pnl)}">${pct(t.pnlPct)} · coste ${moneyShort(t.cost, base)}</span>
        ${!filtered && t.fxEffect ? `<span class="sub muted">de ello, efecto divisa ${money(t.fxEffect, base, { sign: true })}</span>` : ''}
      </div>
      <div class="card accent">
        <span class="label">Neto si vendes hoy</span>
        <strong>${money(t.net, base)}</strong>
        <span class="sub">Impuestos ${money(-t.tax, base, { sign: true })} · comisiones ${money(-t.fee, base, { sign: true })}</span>
      </div>
      ${filtered ? '' : `
      <div class="card">
        <span class="label">Rentabilidad anual (TIR)</span>
        <strong class="${tone(t.irr)}">${pct(t.irr)}</strong>
        <span class="sub">Neta de impuestos ${pct(t.irrNet)}</span>
      </div>
      <div class="card">
        <span class="label">Dividendos 12 meses</span>
        <strong>${money(t.dividendsTtm, base)}</strong>
        <span class="sub">Rentabilidad ${pct(t.dividendYield, { sign: false })}</span>
      </div>`}
      ${t.missing ? `<p class="warn">${t.missing} posición(es) sin cotización o sin tipo de cambio: no incluidas en los totales.</p>` : ''}
      ${pf.warnings.map((w) => `<p class="warn">⚠ ${esc(w)}</p>`).join('')}
    </section>

    ${brokers.length > 1 ? `<nav class="chips" aria-label="Filtrar por broker">
      ${['all', ...brokers].map((b) => `<button class="chip ${ui.broker === b ? 'active' : ''}" data-action="filter" data-broker="${esc(b)}">${esc(b === 'all' ? 'Todos' : b)}</button>`).join('')}
    </nav>` : ''}
    ${filtered ? '<p class="hint">Vista parcial: el coste medio y los impuestos se calculan con toda la cartera (gennemsnitsmetoden) y se reparten por acciones.</p>' : ''}

    <div class="pos-header" aria-hidden="true">
      <span>Valor</span><span>Variación</span><span>Neto tras venta</span>
    </div>
    <section class="positions">${positions.map((p) => positionHtml(p, base, ui, filtered)).join('')}</section>

    ${!filtered && pf.closed.length ? `
      <details class="closed" ${ui.closedOpen ? 'open' : ''}>
        <summary>Posiciones cerradas (${pf.closed.length})</summary>
        <section class="positions">${pf.closed.map((p) => positionHtml(p, base, ui, false)).join('')}</section>
      </details>` : ''}
  `;
}

function positionHtml(p, base, ui, filtered) {
  const open = ui.expanded.has(p.ticker);
  const c = p.currency;
  const tags = [
    ...p.accounts.filter((a) => ACC_TAG[a]).map((a) => `<span class="tag">${ACC_TAG[a]}</span>`),
    CLASS_TAG[p.taxClass] ? `<span class="tag" title="${esc(TAX_CLASSES[p.taxClass])}">${CLASS_TAG[p.taxClass]}</span>` : '',
    p.manual ? '<span class="tag">manual</span>' : '',
    p.error ? `<span class="tag err" title="${esc(p.error)}">error</span>` : '',
    p.approxFx ? '<span class="tag" title="Sin tipo de cambio histórico: se usa el actual">FX≈</span>' : '',
  ].join('');

  if (p.closed) {
    return `<article class="position closed-pos ${open ? 'open' : ''}" data-ticker="${esc(p.ticker)}">
      <button class="pos-head" data-action="toggle" aria-expanded="${open}">
        <div class="pos-id"><span class="ticker">${esc(p.ticker)}</span><span class="name">${esc(p.name || p.brokers.join(' · '))}</span></div>
        <div class="pos-value"><span class="muted small">Realizado</span></div>
        <div class="pos-pnl ${tone(p.realizedBase)}"><strong>${money(p.realizedBase, base, { sign: true })}</strong>${c !== base && p.realizedCcy != null ? `<span class="small">${money(p.realizedCcy, c, { sign: true })}</span>` : ''}</div>
        <div class="pos-net"><span class="muted small">TIR ${pct(p.irr)}</span></div>
        <span class="chev" aria-hidden="true">›</span>
      </button>
      ${open ? lotsHtml(p, base) : ''}
    </article>`;
  }

  return `
  <article class="position ${open ? 'open' : ''}" data-ticker="${esc(p.ticker)}">
    <button class="pos-head" data-action="toggle" aria-expanded="${open}">
      <div class="pos-id">
        <span class="ticker">${esc(p.ticker)} ${tags}</span>
        <span class="name">${esc(p.name || p.brokers.join(' · '))}</span>
      </div>
      <div class="pos-value">
        <strong>${money(p.valueBase, base)}</strong>
        ${c !== base ? `<span class="muted small">${money(p.value, c)}</span>` : ''}
      </div>
      <div class="pos-pnl ${tone(p.pnlBase)}">
        <strong>${money(p.pnlBase, base, { sign: true })}</strong>
        <span>${pct(p.pnlBasePct)}</span>
      </div>
      <div class="pos-net">
        <strong>${money(p.netBase, base)}</strong>
        <span class="muted small">${p.taxBase < 0 ? `ahorro fiscal ${money(-p.taxBase, base)}` : `imp. ${money(p.taxBase, base)}`}</span>
      </div>
      <span class="chev" aria-hidden="true">›</span>
    </button>
    <div class="pos-meta">
      <span>${qty(p.shares)} acc.</span>
      <span>Precio ${unit(p.price, c)}</span>
      <span class="${tone(p.dayChangePct)}">Día ${pct(p.dayChangePct)}</span>
      <span>Medio ${unit(p.avgCost, c)}</span>
      ${p.weight != null ? `<span>Peso ${pct(p.weight, { sign: false })}</span>` : ''}
      ${!filtered && p.irr != null ? `<span>TIR ${pct(p.irr)}</span>` : ''}
      ${p.dividendYield ? `<span>Div. ${pct(p.dividendYield, { sign: false })}</span>` : ''}
    </div>
    ${open ? lotsHtml(p, base) : ''}
  </article>`;
}

function lotsHtml(p, base) {
  const c = p.currency;
  const rows = p.lots
    .map((l) => {
      if (l.type === 'sell') {
        return `<tr class="sell" data-id="${l.id}" data-action="edit-tx" tabindex="0" title="Editar">
          <td>${fmtDate(l.date)} <span class="tag">venta</span><br><span class="muted small">${esc(l.broker)}</span></td>
          <td class="num">−${qty(l.shares)}</td>
          <td class="num">${unitNum(l.unitCost)}</td>
          <td class="num col-cost">${num(l.cost)}</td>
          <td class="num col-value">—</td>
          <td class="num realized" colspan="2">Realizado<br><span class="${tone(l.realizedBase)}">${money(l.realizedBase, base, { sign: true })}</span></td>
        </tr>`;
      }
      const partial = l.remaining < l.shares - 1e-9;
      return `<tr data-id="${l.id}" data-action="edit-tx" tabindex="0" title="Editar" class="${l.remaining < 1e-9 ? 'spent' : ''}">
        <td>${fmtDate(l.date)}<br><span class="muted small">${esc(l.broker)}</span></td>
        <td class="num">${qty(l.shares)}${partial ? `<br><span class="muted small">quedan ${qty(l.remaining)}</span>` : ''}</td>
        <td class="num">${unitNum(l.unitCost)}</td>
        <td class="num col-cost">${num(l.cost)}</td>
        <td class="num col-value">${num(l.value)}</td>
        <td class="num ${tone(l.pnl)}">${num(l.pnl, { sign: true })}<br><span class="small">${pct(l.pnlPct)}</span></td>
        <td class="num col-net">${num(l.netBase)}</td>
      </tr>`;
    })
    .join('');

  const extra = [
    p.priceEffectBase != null && p.currency !== base
      ? `<span>Efecto precio <b class="${tone(p.priceEffectBase)}">${money(p.priceEffectBase, base, { sign: true })}</b></span>
         <span>Efecto divisa <b class="${tone(p.fxEffectBase)}">${money(p.fxEffectBase, base, { sign: true })}</b></span>` : '',
    p.realizedBase ? `<span>Realizado <b class="${tone(p.realizedBase)}">${money(p.realizedBase, base, { sign: true })}</b></span>` : '',
    p.dividendsBase ? `<span>Dividendos netos <b>${money(p.dividendsBase, base)}</b></span>` : '',
    p.feeBase ? `<span>Comisión venta est. <b>${money(p.feeBase, base)}</b></span>` : '',
    p.irrNet != null ? `<span>TIR neta <b>${pct(p.irrNet)}</b></span>` : '',
    p.yieldOnCost ? `<span>Yield on cost <b>${pct(p.yieldOnCost, { sign: false })}</b></span>` : '',
  ].join('');

  return `
    <div class="lots">
      ${extra ? `<div class="pos-extra">${extra}</div>` : ''}
      <table>
        <thead><tr>
          <th>Fecha / Broker</th><th class="num">Acciones</th><th class="num">Precio/acc.</th>
          <th class="num col-cost">Coste</th><th class="num col-value">Valor</th><th class="num">Var. (${esc(c)})</th><th class="num col-net">Neto (${esc(base)})</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="hint small">Importes de los lotes en ${esc(c)}. El neto reparte el impuesto de la posición por acciones (coste medio danés); el reparto entre lotes de las acciones vendidas es FIFO solo a efectos visuales.</p>
      <div class="lot-actions">
        <button data-action="add-buy">+ Compra</button>
        ${p.closed ? '' : '<button data-action="add-sell">− Venta</button>'}
        <button data-action="add-div">+ Dividendo</button>
        <button data-action="ticker-settings">Ajustes del ticker</button>
      </div>
    </div>`;
}

/** Posición restringida a un broker (por proporción de acciones). */
function scale(p, txs, broker) {
  const own = txs.filter((t) => t.ticker === p.ticker && t.broker === broker);
  if (!own.length) return null;
  const sh = own.reduce((a, t) => a + (t.type === 'sell' ? -t.shares : t.shares), 0);
  if (sh < 1e-9 || !p.shares) return null;
  const f = sh / p.shares;
  const k = ['shares', 'value', 'costCcy', 'pnl', 'dayChange', 'valueBase', 'costBase', 'pnlBase', 'dayChangeBase', 'feeBase', 'taxBase', 'netBase', 'fxEffectBase', 'priceEffectBase'];
  const out = { ...p, lots: p.lots.filter((l) => l.broker === broker), irr: null, irrNet: null };
  for (const key of k) if (p[key] != null) out[key] = p[key] * f;
  return out;
}

function totalsOf(ps) {
  const s = (k) => ps.reduce((a, p) => a + (p[k] ?? 0), 0);
  const priced = ps.filter((p) => p.valueBase != null);
  const value = priced.reduce((a, p) => a + p.valueBase, 0);
  const cost = priced.reduce((a, p) => a + p.costBase, 0);
  const day = s('dayChangeBase');
  return {
    value, cost: s('costBase'), pnl: value - cost, pnlPct: cost > 0 ? value / cost - 1 : null,
    dayChange: day, dayChangePct: value - day > 0 ? day / (value - day) : null,
    net: s('netBase'), tax: s('taxBase'), fee: s('feeBase'), missing: ps.length - priced.length,
  };
}
