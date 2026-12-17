// Vista "Fiscal": informe anual según la normativa danesa y planificación del año en curso.
import { money, pct, fmtDate, esc, qty, tone } from './format.js';
import { RATES } from '../tax-dk.js';

const DKK = (v, o) => money(v, 'DKK', o);
const SHORT = { share: 'Acción', abis: 'ETF ABIS', capital: 'Fondo (kapital)' };

export function renderTax(root, { pf, ui }) {
  const years = pf.report.years;
  if (!years.length) { root.innerHTML = '<div class="empty"><p>Sin datos.</p></div>'; return; }
  const sel = years.find((y) => y.year === ui.taxYear) || years.at(-1);
  ui.taxYear = sel.year;
  const r = sel;

  const line = (label, v, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="num">${DKK(v, { sign: cls !== 'total' })}</td></tr>`;

  root.innerHTML = `
    <nav class="chips">${years.map((y) => `<button class="chip ${y.year === r.year ? 'active' : ''}" data-action="tax-year" data-year="${y.year}">${y.year}</button>`).reverse().join('')}</nav>

    <section class="summary">
      <div class="card big">
        <span class="label">Impuesto estimado ${r.year}${r.partial ? ' (hasta hoy)' : ''}</span>
        <strong class="value">${DKK(r.totalTax)}</strong>
        <span class="sub">Aktieindkomst ${DKK(r.shareTax)} · Kapital ${DKK(r.capitalTax)}${Object.keys(r.ask).length ? ` · ASK ${DKK(sumObj(r.ask, 'tax'))}` : ''}${Object.keys(r.pension).length ? ` · PAL ${DKK(sumObj(r.pension, 'tax'))}` : ''}</span>
      </div>
      <div class="card">
        <span class="label">Aktieindkomst</span>
        <strong class="${tone(r.shareIncome)}">${DKK(r.shareIncome, { sign: true })}</strong>
        <span class="sub">Umbral 27 %: ${DKK(r.threshold, { digits: 0 })}${r.thresholdEstimated ? ' <span class="tag" title="Cifra oficial no disponible: se usa la del último año conocido. Ajústala en Ajustes.">estimado</span>' : ''}</span>
      </div>
      <div class="card">
        <span class="label">Pérdidas arrastradas</span>
        <strong>${DKK(r.shareCarryOut)}</strong>
        <span class="sub">Del año anterior ${DKK(r.shareCarryIn)}</span>
      </div>
    </section>
    ${r.approx ? '<p class="warn">Algunos valores usan aproximaciones (falta histórico de precios o tipos de cambio). Carga los históricos desde Análisis o introduce el tipo de cambio en cada operación.</p>' : ''}

    ${r.partial ? planning(pf, r) : ''}

    <h2 class="section-title">Aktieindkomst (cuentas normales)</h2>
    <table class="data">
      <tbody>
        ${line('Ganancias/pérdidas realizadas (acciones)', r.realizedSum)}
        ${line('Lager ETF/fondos ABIS', r.lagerShare)}
        ${line('Dividendos brutos', r.dividendsShare)}
        ${r.otherShareIncome ? line('Otra aktieindkomst', r.otherShareIncome) : ''}
        ${r.shareCarryIn ? line('− Pérdidas de años anteriores', -r.shareCarryIn) : ''}
        ${line('Base imponible', r.shareTaxable, 'total')}
        ${line(`Impuesto ${pct(RATES.low, { sign: false, digits: 0 })} / ${pct(RATES.high, { sign: false, digits: 0 })}`, r.shareTaxGross, 'total')}
        ${r.dividendCredits ? line('− Crédito por retenciones en origen', -r.dividendCredits) : ''}
        ${line('Impuesto aktieindkomst', r.shareTax, 'total')}
      </tbody>
    </table>
    ${r.reclaimable > 0.5 ? `<p class="hint">Retención extranjera por encima del convenio: <b>${DKK(r.reclaimable)}</b>. Dinamarca no la descuenta; se puede reclamar al país de origen.</p>` : ''}

    ${r.realized.length ? `
    <h3 class="section-title">Ventas (coste medio)</h3>
    <table class="data">
      <thead><tr><th>Fecha</th><th>Ticker</th><th class="num">Acc.</th><th class="num">Importe</th><th class="num">Coste medio</th><th class="num">Resultado</th></tr></thead>
      <tbody>${r.realized.sort((a, b) => a.date.localeCompare(b.date)).map((s) => `
        <tr><td>${fmtDate(s.date)}</td><td>${esc(s.ticker)}</td><td class="num">${qty(s.shares)}</td>
        <td class="num">${DKK(s.amountDkk, { digits: 0 })}</td><td class="num">${DKK(s.basisDkk, { digits: 0 })}</td>
        <td class="num ${tone(s.gainDkk)}">${DKK(s.gainDkk, { sign: true, digits: 0 })}</td></tr>`).join('')}
      </tbody>
    </table>` : ''}

    ${r.lager.length ? `
    <h3 class="section-title">Lagerbeskatning (cuentas normales)</h3>
    ${lagerTable(r.lager)}` : ''}

    ${r.capitalIncome ? `
    <h2 class="section-title">Kapitalindkomst</h2>
    <table class="data"><tbody>
      ${line('Resultado fondos no-ABIS / renta fija', r.capitalIncome)}
      ${line('Impuesto estimado (tipo configurado en Ajustes)', r.capitalTax, 'total')}
    </tbody></table>` : ''}

    ${accounts('Aktiesparekonto (17 %)', r.ask, true)}
    ${accounts('Pensión (PAL 15,3 %)', r.pension, false)}

    ${r.dividends.length ? `
    <h3 class="section-title">Dividendos ${r.year}</h3>
    <table class="data">
      <thead><tr><th>Fecha</th><th>Ticker</th><th class="num">Bruto</th><th class="num">Retenido</th><th class="num">Crédito</th></tr></thead>
      <tbody>${r.dividends.map((d) => `<tr><td>${fmtDate(d.date)}</td><td>${esc(d.ticker)}${d.account !== 'normal' ? ` <span class="tag">${d.account === 'ask' ? 'ASK' : 'Pensión'}</span>` : ''}</td>
        <td class="num">${DKK(d.grossDkk)}</td><td class="num">${DKK(d.withheldDkk)}</td><td class="num">${DKK(d.credit)}</td></tr>`).join('')}
      </tbody>
    </table>` : ''}

    <p class="disclaimer">Estimación orientativa, no asesoramiento fiscal. Modela: aktieindkomst 27/42 % con umbral anual
    (×2 en matrimonio), gennemsnitsmetoden en DKK con el tipo de cambio de cada fecha, lagerbeskatning de ETF/fondos,
    arrastre de pérdidas de acciones cotizadas, aktiesparekonto 17 % y PAL 15,3 %. Los brokers daneses informan a
    Skattestyrelsen automáticamente; con brokers extranjeros tienes que declararlo tú en la årsopgørelse.
    Revisa siempre tu årsopgørelse en skat.dk.</p>
  `;
}

function planning(pf, r) {
  const rows = [...pf.sale.byPool.values()].filter((x) => x && x.account === 'normal' && x.cls === 'share');
  const gains = rows.filter((x) => x.gainDkk > 0);
  const losses = rows.filter((x) => x.gainDkk < 0).sort((a, b) => a.gainDkk - b.gainDkk);
  const used = Math.max(0, r.shareIncome - r.shareCarryIn);
  const room = Math.max(0, r.threshold - used);
  const totalSaleTax = [...pf.sale.byPool.values()].reduce((a, x) => a + (x?.taxDkk || 0), 0);
  const unrealized = rows.reduce((a, x) => a + x.gainDkk, 0);
  return `
    <h2 class="section-title">Planificación ${r.year}</h2>
    <div class="plan">
      <div><span class="label">Margen al 27 %</span><strong>${DKK(room, { digits: 0 })}</strong>
        <span class="hint">Ganancia que aún puedes realizar este año tributando al 27 % en vez del 42 %.</span></div>
      <div><span class="label">Plusvalía latente en acciones</span><strong class="${tone(unrealized)}">${DKK(unrealized, { sign: true, digits: 0 })}</strong>
        <span class="hint">Tributa solo al vender (principio de realización).</span></div>
      <div><span class="label">Impuesto si vendes todo hoy</span><strong>${DKK(totalSaleTax, { digits: 0 })}</strong>
        <span class="hint">Tipo efectivo marginal sobre acciones: ${pct(pf.sale.shareEffectiveRate, { sign: false, digits: 1 })}</span></div>
    </div>
    ${gains.length && room > 0 ? `<p class="hint">💡 Realizar ganancias hasta el margen (y recomprar) eleva tu coste medio y reduce impuestos futuros al 42 %. Comprueba las comisiones.</p>` : ''}
    ${losses.length && used > 0 ? `<p class="hint">💡 Pérdidas latentes que compensarían ganancias de este año: ${losses.slice(0, 5).map((l) => `<b>${esc(l.ticker)}</b> ${DKK(l.gainDkk, { digits: 0 })}`).join(', ')}.</p>` : ''}
  `;
}

function lagerTable(items) {
  return `<table class="data">
    <thead><tr><th>Ticker</th><th>Tipo</th><th class="num">Inicio año</th><th class="num">Fin / hoy</th><th class="num">Resultado</th></tr></thead>
    <tbody>${items.map((l) => `<tr><td>${esc(l.ticker)}${l.approx ? ' <span class="tag" title="Aproximado">≈</span>' : ''}</td>
      <td class="small">${l.dividend ? 'Dividendo' : SHORT[l.cls] || ''}</td>
      <td class="num">${l.dividend ? '' : DKK(l.startValue, { digits: 0 })}</td><td class="num">${l.dividend ? '' : DKK(l.endValue, { digits: 0 })}</td>
      <td class="num ${tone(l.result)}">${DKK(l.result, { sign: true, digits: 0 })}</td></tr>`).join('')}
    </tbody></table>`;
}

function accounts(title, map, carry) {
  const entries = Object.entries(map);
  if (!entries.length) return '';
  return `<h2 class="section-title">${title}</h2>${entries.map(([broker, b]) => `
    <h3 class="section-title small">${esc(broker)}</h3>
    ${lagerTable(b.items)}
    <table class="data"><tbody>
      <tr><td>Resultado de la cuenta</td><td class="num">${DKK(b.result, { sign: true })}</td></tr>
      ${carry && b.carryIn ? `<tr><td>− Pérdidas arrastradas</td><td class="num">${DKK(-b.carryIn, { sign: true })}</td></tr>` : ''}
      <tr class="total"><td>Impuesto</td><td class="num">${DKK(b.tax)}</td></tr>
      ${carry && b.carryOut ? `<tr><td>Pérdida a arrastrar</td><td class="num">${DKK(b.carryOut)}</td></tr>` : ''}
    </tbody></table>`).join('')}`;
}

const sumObj = (o, k) => Object.values(o).reduce((a, x) => a + (x[k] || 0), 0);
