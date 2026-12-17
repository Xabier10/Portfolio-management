import { store, normalizeTicker } from './store.js';
import { buildPositions } from './portfolio.js';
import { refreshQuotes, providerStatus } from './prices.js';
import { lotsToCsv, csvToLots } from './csv.js';

const $ = (sel, root = document) => root.querySelector(sel);
const el = {
  summary: $('#summary'),
  status: $('#status'),
  filter: $('#broker-filter'),
  positions: $('#positions'),
  empty: $('#empty'),
  lotDialog: $('#lot-dialog'),
  lotForm: $('#lot-form'),
  priceDialog: $('#price-dialog'),
  priceForm: $('#price-form'),
  settingsDialog: $('#settings-dialog'),
  settingsForm: $('#settings-form'),
};

const ui = {
  broker: 'all', // filtro activo
  expanded: new Set(), // tickers desplegados
  refreshing: false,
  timer: null,
};

// ---------- Formato ----------
const nf = (opts) => new Intl.NumberFormat('es-ES', opts);
const fmtCache = new Map();
function money(v, ccy, { sign = false, digits } = {}) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (store.getSettings().privacy) return '•••';
  const key = `${ccy}|${sign}|${digits}`;
  if (!fmtCache.has(key)) {
    fmtCache.set(
      key,
      nf({
        style: 'currency',
        currency: ccy || 'EUR',
        useGrouping: 'always',
        signDisplay: sign ? 'exceptZero' : 'auto',
        minimumFractionDigits: digits ?? 2,
        maximumFractionDigits: digits ?? 2,
      })
    );
  }
  return fmtCache.get(key).format(v);
}
const pct = (v) =>
  v == null || !Number.isFinite(v)
    ? '—'
    : nf({ style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(v);
const qty = (v) => (store.getSettings().privacy ? '•••' : nf({ maximumFractionDigits: 6, useGrouping: 'always' }).format(v));
const unit = (v, ccy) => money(v, ccy, { digits: v != null && Math.abs(v) < 1 ? 4 : 2 });
// Número sin símbolo de divisa (la divisa va en la cabecera de la tabla de lotes).
const num = (v, { sign = false, digits = 2 } = {}) => {
  if (v == null || !Number.isFinite(v)) return '—';
  if (store.getSettings().privacy) return '•••';
  return nf({ minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: 'always', signDisplay: sign ? 'exceptZero' : 'auto' }).format(v);
};
const tone = (v) => (v == null || v === 0 ? '' : v > 0 ? 'up' : 'down');
const fmtDate = (d) => new Date(d + 'T00:00:00').toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
const timeAgo = (ts) => {
  if (!ts) return 'nunca';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'ahora mismo';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(ts).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
};
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- Render ----------
function render() {
  const settings = store.getSettings();
  const base = settings.baseCurrency;
  const allLots = store.getLots();
  const brokers = [...new Set(allLots.map((l) => l.broker))].sort((a, b) => a.localeCompare(b));
  if (ui.broker !== 'all' && !brokers.includes(ui.broker)) ui.broker = 'all';
  const lots = ui.broker === 'all' ? allLots : allLots.filter((l) => l.broker === ui.broker);

  const { positions, totals } = buildPositions(lots, store.getPrices(), store.getFx(), base);

  renderSummary(totals, base);
  renderFilter(brokers);
  renderPositions(positions, base);
  renderDatalists(allLots, brokers);

  el.empty.hidden = allLots.length > 0;
  document.body.classList.toggle('privacy', settings.privacy);
}

function renderSummary(t, base) {
  if (!t.count) {
    el.summary.innerHTML = '';
    return;
  }
  el.summary.innerHTML = `
    <div class="card big">
      <span class="label">Valor de mercado</span>
      <strong class="value">${money(t.value, base)}</strong>
      <span class="sub ${tone(t.dayChange)}">Hoy ${money(t.dayChange, base, { sign: true })} (${pct(t.dayChangePct)})</span>
    </div>
    <div class="card">
      <span class="label">Coste</span>
      <strong>${money(t.cost, base)}</strong>
    </div>
    <div class="card">
      <span class="label">Plusvalía</span>
      <strong class="${tone(t.pnl)}">${money(t.pnl, base, { sign: true })}</strong>
      <span class="sub ${tone(t.pnl)}">${pct(t.pnlPct)}</span>
    </div>
    ${t.missing ? `<p class="warn">${t.missing} posición(es) sin cotización o sin tipo de cambio: no incluidas en valor ni plusvalía.</p>` : ''}
  `;
}

function renderFilter(brokers) {
  if (brokers.length < 2) {
    el.filter.innerHTML = '';
    return;
  }
  const chip = (val, label) =>
    `<button class="chip ${ui.broker === val ? 'active' : ''}" data-broker="${escapeHtml(val)}">${escapeHtml(label)}</button>`;
  el.filter.innerHTML = chip('all', 'Todos') + brokers.map((b) => chip(b, b)).join('');
}

function renderPositions(positions, base) {
  el.positions.innerHTML = positions.map((p) => positionHtml(p, base)).join('');
}

function positionHtml(p, base) {
  const open = ui.expanded.has(p.ticker);
  const c = p.currency;
  const priceInfo = p.manual
    ? '<span class="tag">manual</span>'
    : p.error
      ? `<span class="tag err" title="${escapeHtml(p.error)}">error</span>`
      : '';
  const baseNote =
    c !== base && p.valueBase != null ? `<span class="muted small">≈ ${money(p.valueBase, base)}</span>` : '';

  return `
  <article class="position ${open ? 'open' : ''}" data-ticker="${escapeHtml(p.ticker)}">
    <button class="pos-head" data-action="toggle" aria-expanded="${open}">
      <div class="pos-id">
        <span class="ticker">${escapeHtml(p.ticker)}</span>
        <span class="name">${escapeHtml(p.name || p.brokers.join(' · '))}</span>
      </div>
      <div class="pos-value">
        <strong>${money(p.value, c)}</strong>
        ${baseNote}
      </div>
      <div class="pos-pnl ${tone(p.pnl)}">
        <strong>${money(p.pnl, c, { sign: true })}</strong>
        <span>${pct(p.pnlPct)}</span>
      </div>
      <span class="chev" aria-hidden="true">›</span>
    </button>
    <div class="pos-meta">
      <span>${qty(p.shares)} acc.</span>
      <span>Precio ${unit(p.price, c)} ${priceInfo}</span>
      <span class="${tone(p.dayChangePct)}">Día ${pct(p.dayChangePct)}</span>
      <span>Medio ${unit(p.avgCost, c)}</span>
      ${p.weight != null ? `<span>Peso ${pct(p.weight).replace('+', '')}</span>` : ''}
    </div>
    ${open ? lotsHtml(p) : ''}
  </article>`;
}

function lotsHtml(p) {
  const c = p.currency;
  const rows = p.lots
    .map(
      (l) => `
      <tr data-id="${l.id}" data-action="edit" tabindex="0" title="Editar">
        <td>${fmtDate(l.date)}<br><span class="muted small">${escapeHtml(l.broker)}</span></td>
        <td class="num">${qty(l.shares)}</td>
        <td class="num">${num(l.unitCost, { digits: l.unitCost < 1 ? 4 : 2 })}</td>
        <td class="num col-cost">${num(l.cost)}</td>
        <td class="num">${num(l.value)}</td>
        <td class="num ${tone(l.pnl)}">${num(l.pnl, { sign: true })}<br><span class="small">${pct(l.pnlPct)}</span></td>
      </tr>`
    )
    .join('');
  return `
    <div class="lots">
      <table>
        <thead><tr>
          <th>Fecha / Broker</th><th class="num">Acciones</th><th class="num">Precio/acc.</th>
          <th class="num col-cost">Coste</th><th class="num">Valor</th><th class="num">Var. (${escapeHtml(c)})</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="lot-actions">
        <button data-action="add-lot">+ Añadir lote</button>
        <button data-action="manual-price">Precio manual</button>
      </div>
    </div>`;
}

function renderDatalists(lots, brokers) {
  const tickers = [...new Set(lots.map((l) => l.ticker))].sort();
  $('#ticker-list').innerHTML = tickers.map((t) => `<option value="${escapeHtml(t)}">`).join('');
  $('#broker-list').innerHTML = brokers.map((b) => `<option value="${escapeHtml(b)}">`).join('');
}

function setStatus(msg, kind = '') {
  el.status.textContent = msg;
  el.status.className = `status ${kind}`;
}

function lastUpdateText() {
  const ts = Math.max(0, ...Object.values(store.getPrices()).map((p) => p.ts || 0));
  return ts ? `Cotizaciones actualizadas ${timeAgo(ts)}` : '';
}

// ---------- Cotizaciones ----------
async function refresh({ silent = false } = {}) {
  if (ui.refreshing) return;
  const settings = store.getSettings();
  const tickers = [...new Set(store.getLots().map((l) => l.ticker))];
  if (!tickers.length) return;

  const status = providerStatus(settings);
  if (!status.ok) {
    setStatus(status.message, 'warn');
    return;
  }
  if (!navigator.onLine) {
    setStatus(`Sin conexión. ${lastUpdateText()}`, 'warn');
    return;
  }

  ui.refreshing = true;
  $('#btn-refresh').classList.add('spin');
  if (!silent) setStatus('Actualizando cotizaciones…');
  try {
    const { prices, fx, errors } = await refreshQuotes(tickers, settings, store.getPrices(), store.getFx());
    store.savePrices(prices);
    store.saveFx(fx);
    render();
    setStatus(
      errors.length ? `Algunos tickers fallaron: ${errors.join(' · ')}` : lastUpdateText(),
      errors.length ? 'warn' : ''
    );
  } catch (e) {
    setStatus(`Error al actualizar: ${e.message}`, 'warn');
  } finally {
    ui.refreshing = false;
    $('#btn-refresh').classList.remove('spin');
  }
}

function scheduleAutoRefresh() {
  clearInterval(ui.timer);
  const min = Number(store.getSettings().autoRefresh);
  if (min > 0) ui.timer = setInterval(() => document.visibilityState === 'visible' && refresh({ silent: true }), min * 60000);
}

// ---------- Diálogo de lote ----------
function openLotDialog(lot = null, preset = {}) {
  const f = el.lotForm;
  f.reset();
  const data = lot || { date: new Date().toISOString().slice(0, 10), ...preset };
  for (const k of ['id', 'ticker', 'shares', 'cost', 'date', 'broker', 'notes']) f.elements[k].value = data[k] ?? '';
  if (!lot && !preset.broker && ui.broker !== 'all') f.elements.broker.value = ui.broker;
  $('#lot-title').textContent = lot ? `Editar lote · ${lot.ticker}` : 'Nueva operación';
  $('#lot-delete').hidden = !lot;
  updateUnitPrice();
  el.lotDialog.showModal();
  (lot || preset.ticker ? f.elements.shares : f.elements.ticker).focus();
}

function updateUnitPrice() {
  const f = el.lotForm.elements;
  const s = Number(f.shares.value);
  const c = Number(f.cost.value);
  $('#lot-unit-price').textContent =
    s > 0 && c >= 0 && f.cost.value !== ''
      ? `Precio por acción: ${nf({ maximumFractionDigits: 4 }).format(c / s)}`
      : '';
}

el.lotForm.addEventListener('input', (e) => {
  if (e.target.name === 'ticker') e.target.value = e.target.value.toUpperCase();
  updateUnitPrice();
});

el.lotForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(el.lotForm));
  try {
    const isNew = !store.getPrices()[normalizeTicker(data.ticker)];
    const lot = store.upsertLot(data);
    el.lotDialog.close();
    ui.expanded.add(lot.ticker);
    render();
    if (isNew) refresh();
  } catch (err) {
    alert(err.message);
  }
});

$('#lot-delete').addEventListener('click', () => {
  const id = el.lotForm.elements.id.value;
  if (id && confirm('¿Eliminar este lote?')) {
    store.deleteLot(id);
    el.lotDialog.close();
    render();
  }
});

// ---------- Precio manual ----------
function openPriceDialog(ticker) {
  const p = store.getPrices()[ticker] || {};
  el.priceForm.dataset.ticker = ticker;
  $('#price-ticker').textContent = ticker;
  el.priceForm.elements.price.value = p.manual ? p.price : '';
  el.priceForm.elements.currency.value = p.currency || store.getSettings().baseCurrency;
  el.priceDialog.showModal();
}

el.priceForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const t = el.priceForm.dataset.ticker;
  const prices = store.getPrices();
  const v = el.priceForm.elements.price.value;
  const ccy = el.priceForm.elements.currency.value.trim().toUpperCase() || store.getSettings().baseCurrency;
  if (v === '') {
    prices[t] = { ...(prices[t] || {}), manual: false, currency: ccy };
    store.savePrices(prices);
    el.priceDialog.close();
    refresh();
  } else {
    prices[t] = { ...(prices[t] || {}), price: Number(v), prevClose: undefined, currency: ccy, manual: true, error: null, ts: Date.now() };
    store.savePrices(prices);
    el.priceDialog.close();
  }
  render();
});

// ---------- Ajustes ----------
function openSettings() {
  const s = store.getSettings();
  const f = el.settingsForm.elements;
  f.provider.value = s.provider;
  f.proxyUrl.value = s.proxyUrl;
  f.finnhubKey.value = s.finnhubKey;
  f.baseCurrency.value = s.baseCurrency;
  f.autoRefresh.value = s.autoRefresh;
  f.privacy.checked = s.privacy;
  toggleProviderFields();
  el.settingsDialog.showModal();
}

function toggleProviderFields() {
  const p = el.settingsForm.elements.provider.value;
  el.settingsForm.querySelectorAll('[data-for]').forEach((n) => (n.hidden = n.dataset.for !== p));
}

el.settingsForm.elements.provider.addEventListener('change', toggleProviderFields);

el.settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = el.settingsForm.elements;
  const prev = store.getSettings();
  const next = {
    provider: f.provider.value,
    proxyUrl: f.proxyUrl.value.trim(),
    finnhubKey: f.finnhubKey.value.trim(),
    baseCurrency: (f.baseCurrency.value.trim() || 'EUR').toUpperCase(),
    autoRefresh: Math.max(0, Number(f.autoRefresh.value) || 0),
    privacy: f.privacy.checked,
  };
  store.saveSettings(next);
  fmtCache.clear();
  el.settingsDialog.close();
  scheduleAutoRefresh();
  render();
  const changed = ['provider', 'proxyUrl', 'finnhubKey', 'baseCurrency'].some((k) => prev[k] !== next[k]);
  if (changed) refresh();
});

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 10);

$('#btn-export').addEventListener('click', () =>
  download(`portfolio-${stamp()}.json`, JSON.stringify(store.exportAll(), null, 2), 'application/json')
);
$('#btn-export-csv').addEventListener('click', () =>
  download(`portfolio-${stamp()}.csv`, lotsToCsv(store.getLots()), 'text/csv')
);
$('#file-import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    let lots, manual = {};
    if (file.name.endsWith('.csv')) lots = csvToLots(text);
    else {
      const data = JSON.parse(text);
      lots = Array.isArray(data) ? data : data.lots;
      manual = data.manualPrices || {};
    }
    if (!Array.isArray(lots)) throw new Error('Formato no reconocido');
    const replace = store.getLots().length > 0 && confirm('¿Reemplazar los datos actuales?\nAceptar = reemplazar · Cancelar = fusionar');
    const n = store.importLots(lots, { replace });
    store.savePrices({ ...store.getPrices(), ...manual });
    el.settingsDialog.close();
    render();
    setStatus(`${n} lotes importados.`);
    refresh();
  } catch (err) {
    alert(`No se pudo importar: ${err.message}`);
  }
});

// ---------- Eventos globales ----------
document.addEventListener('click', (e) => {
  const close = e.target.closest('[data-close]');
  if (close) close.closest('dialog').close();
});

el.filter.addEventListener('click', (e) => {
  const b = e.target.closest('[data-broker]');
  if (!b) return;
  ui.broker = b.dataset.broker;
  render();
});

el.positions.addEventListener('click', (e) => {
  const action = e.target.closest('[data-action]');
  const pos = e.target.closest('.position');
  if (!action || !pos) return;
  const ticker = pos.dataset.ticker;
  switch (action.dataset.action) {
    case 'toggle':
      ui.expanded.has(ticker) ? ui.expanded.delete(ticker) : ui.expanded.add(ticker);
      render();
      break;
    case 'edit':
      openLotDialog(store.getLots().find((l) => l.id === action.dataset.id));
      break;
    case 'add-lot':
      openLotDialog(null, { ticker });
      break;
    case 'manual-price':
      openPriceDialog(ticker);
      break;
  }
});
el.positions.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('tr[data-action="edit"]')) e.target.click();
});

$('#btn-add').addEventListener('click', () => openLotDialog());
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-refresh').addEventListener('click', () => refresh());
window.addEventListener('online', () => refresh({ silent: true }));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') setStatus(lastUpdateText());
});

// ---------- Arranque ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render();
setStatus(lastUpdateText());
scheduleAutoRefresh();
refresh({ silent: true });
