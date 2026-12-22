import { store, normalizeTicker } from './store.js';
import { buildPortfolio } from './portfolio.js';
import { refreshQuotes, refreshHistory, providerStatus, searchTickers } from './prices.js';
import { lotsToCsv, dividendsToCsv } from './csv.js';
import { readFileText, parseBrokerFile, productKey, toEntries } from './importers.js';
import { encrypt, decrypt, pushRemote, pullRemote, encryptedBackup } from './sync.js';
import { ACCOUNTS, TAX_CLASSES, accountOf, inferCurrency } from './ledger.js';
import { thresholdFor } from './tax-dk.js';
import { todayIso, yearOf } from './dates.js';
import { parseLedgerCsv, ledgerToCsv, canLinkFile, saveHandle, loadHandle } from './ledger-file.js';
import { $, $$, esc, setPrivacy, timeAgo, money, fmtDate } from './ui/format.js';
import { bindLineChart } from './ui/charts.js';
import { renderPortfolio } from './ui/view-portfolio.js';
import { renderDividends } from './ui/view-dividends.js';
import { renderTax } from './ui/view-tax.js';
import { renderAnalysis } from './ui/view-analysis.js';

const ui = {
  view: 'portfolio',
  broker: 'all',
  expanded: new Set(),
  closedOpen: false,
  taxYear: null,
  allocDim: 'ticker',
  contribution: 0,
  refreshing: false,
  timer: null,
  pf: null,
};

// ---------- Cálculo y render ----------
function compute() {
  const settings = store.getSettings();
  ui.pf = buildPortfolio({
    txs: store.getLots(),
    dividends: store.getDividends(),
    prices: store.getPrices(),
    fx: store.getFx(),
    hist: store.getHist(),
    tickerMeta: store.getTickerMeta(),
    settings,
  });
  return ui.pf;
}

function render() {
  const settings = store.getSettings();
  setPrivacy(settings.privacy);
  document.body.classList.toggle('privacy', settings.privacy);
  const pf = compute();
  const txs = store.getLots();
  const ctx = {
    pf, ui, txs, settings,
    dividends: store.getDividends(),
    hist: store.getHist(),
    tickerMeta: store.getTickerMeta(),
    historyAvailable: providerStatus(settings).history,
    ledgerFile: store.getLedgerFile(),
    ledgerDirty: store.hasChangesSinceLedger(),
  };
  const views = { portfolio: renderPortfolio, dividends: renderDividends, tax: renderTax, analysis: renderAnalysis };
  for (const [name, fn] of Object.entries(views)) {
    const el = $(`#view-${name}`);
    el.hidden = name !== ui.view;
    if (name === ui.view) {
      fn(el, ctx);
      $$('table.data', el).forEach((t) => {
        const w = document.createElement('div');
        w.className = 'tscroll';
        t.replaceWith(w);
        w.append(t);
      });
    }
  }
  if (ui.view === 'analysis') bindLineChart($('#view-analysis'), { fmt: (v) => money(v, pf.base, { digits: 0 }), fmtDate });
  $('#view-title').textContent = $(`#view-${ui.view}`).dataset.title;
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === ui.view));
  $('#btn-add').hidden = !['portfolio', 'dividends'].includes(ui.view);
  renderDatalists(txs);
}

function renderDatalists(txs) {
  const opts = (arr) => [...new Set(arr)].filter(Boolean).sort().map((v) => `<option value="${esc(v)}">`).join('');
  $('#ticker-list').innerHTML = opts(txs.map((t) => t.ticker));
  $('#broker-list').innerHTML = opts([...txs.map((t) => t.broker), ...store.getDividends().map((d) => d.broker)]);
  $('#sector-list').innerHTML = opts(Object.values(store.getTickerMeta()).map((m) => m.sector));
}

function setStatus(msg, kind = '') {
  const el = $('#status');
  el.textContent = msg;
  el.className = `status ${kind}`;
}

function lastUpdateText() {
  const ts = Math.max(0, ...Object.values(store.getPrices()).map((p) => p.ts || 0));
  return ts ? `Cotizaciones actualizadas ${timeAgo(ts)}` : '';
}

// ---------- Cotizaciones, históricos y alertas ----------
async function refresh({ silent = false, history = true, forceHistory = false } = {}) {
  if (ui.refreshing) return;
  const settings = store.getSettings();
  const txs = store.getLots();
  const divs = store.getDividends();
  // Solo se cotizan las posiciones abiertas: las cerradas pueden estar excluidas de bolsa (p. ej. tras una OPA).
  const held = {};
  for (const l of txs) held[l.ticker] = (held[l.ticker] || 0) + (l.type === 'sell' ? -1 : 1) * (Number(l.shares) || 0);
  const tickers = Object.keys(held).filter((t) => held[t] > 1e-9);
  const closed = new Set(Object.keys(held).filter((t) => !(held[t] > 1e-9)));
  if (!tickers.length) return;

  const status = providerStatus(settings);
  if (!status.ok) { setStatus(status.message, 'warn'); return; }
  if (!navigator.onLine) { setStatus(`Sin conexión. ${lastUpdateText()}`, 'warn'); return; }

  ui.refreshing = true;
  $('#btn-refresh').classList.add('spin');
  if (!silent) setStatus('Actualizando cotizaciones…');
  const errors = [];
  try {
    // Divisas a cotizar aunque no haya precio: dividendos y posiciones cerradas (que ya no se cotizan).
    const divCcys = [...divs.map((d) => d.currency), ...[...closed].map(inferCurrency)].filter(Boolean);
    const q = await refreshQuotes(tickers, settings, store.getPrices(), store.getFx(), divCcys);
    store.savePrices(q.prices);
    store.saveFx(q.fx);
    errors.push(...q.errors);
    checkAlerts(q.prices);
    render();

    if (history && status.history) {
      if (!silent) setStatus('Actualizando históricos…');
      const h = await refreshHistory(historyNeeds(txs, divs, q.prices), settings, store.getHist(), { force: forceHistory });
      store.saveHist(h.hist);
      // Un histórico que falta de una posición ya cerrada no merece aviso.
      errors.push(...h.errors.filter((e) => !closed.has(String(e).split(':')[0].replace('Histórico', '').trim())));
      render();
    }
  } catch (e) {
    errors.push(e.message);
  } finally {
    ui.refreshing = false;
    $('#btn-refresh').classList.remove('spin');
  }
  setStatus(errors.length ? `Avisos: ${errors.slice(0, 4).join(' · ')}${errors.length > 4 ? '…' : ''}` : lastUpdateText(), errors.length ? 'warn' : '');
}

/** Qué series históricas hacen falta y desde cuándo. */
function historyNeeds(txs, divs, prices) {
  const needs = {};
  const want = (sym, iso) => { if (!needs[sym] || iso < needs[sym]) needs[sym] = iso; };
  const startFor = (iso) => `${yearOf(iso) - 1}-12-15`; // incluye el cierre del 31/12 anterior
  const ccyOf = (t) => prices[t]?.currency || store.getTickerMeta()[t]?.currency || inferCurrency(t);
  for (const t of txs) {
    if (!prices[t.ticker]?.manual) want(t.ticker, startFor(t.date));
    const c = ccyOf(t.ticker);
    if (c && c !== 'DKK') want(`${c}DKK=X`, startFor(t.date));
  }
  for (const d of divs) {
    const c = d.currency || ccyOf(d.ticker);
    if (c && c !== 'DKK') want(`${c}DKK=X`, startFor(d.date));
  }
  return needs;
}

function checkAlerts(prices) {
  const meta = store.getTickerMeta();
  for (const [t, m] of Object.entries(meta)) {
    const p = prices[t]?.price;
    if (!Number.isFinite(p)) continue;
    const above = Number(m.alertAbove), below = Number(m.alertBelow);
    const hitAbove = above > 0 && p >= above, hitBelow = below > 0 && p <= below;
    const state = hitAbove ? 'above' : hitBelow ? 'below' : '';
    if (state && m.alertFired !== state) {
      notify(`${t} ${state === 'above' ? '≥' : '≤'} ${state === 'above' ? above : below}`, `Precio actual: ${p} ${prices[t].currency || ''}`);
      store.saveTickerMeta(t, { alertFired: state });
    } else if (!state && m.alertFired) store.saveTickerMeta(t, { alertFired: '' });
  }
}

async function notify(title, body) {
  setStatus(`🔔 ${title} · ${body}`, 'warn');
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) reg.showNotification(title, { body, icon: 'icons/icon-192.png', tag: title });
  else new Notification(title, { body });
}

function scheduleAutoRefresh() {
  clearInterval(ui.timer);
  const min = Number(store.getSettings().autoRefresh);
  if (min > 0) ui.timer = setInterval(() => document.visibilityState === 'visible' && refresh({ silent: true, history: false }), min * 60000);
}

// ---------- Formularios ----------
const txForm = $('#tx-form');
const divForm = $('#div-form');

function openTxDialog(tx = null, preset = {}) {
  txForm.reset();
  const data = tx || { type: 'buy', date: todayIso(), ...preset };
  for (const k of ['id', 'ticker', 'shares', 'cost', 'date', 'broker', 'notes', 'fxDkk']) txForm.elements[k].value = data[k] ?? '';
  txForm.elements.type.value = data.type || 'buy';
  if (!tx && !preset.broker && ui.broker !== 'all') txForm.elements.broker.value = ui.broker;
  if (!tx && preset.ticker && !preset.broker) {
    const last = store.getLots().filter((l) => l.ticker === preset.ticker).at(-1);
    if (last) txForm.elements.broker.value = last.broker;
  }
  $('#tx-title').textContent = tx ? `Editar · ${tx.ticker}` : 'Nueva operación';
  $('#tx-delete').hidden = !tx;
  txForm.querySelector('details.advanced').open = !!(data.fxDkk || data.notes);
  updateTxHints();
  $('#tx-dialog').showModal();
  (tx || preset.ticker ? txForm.elements.shares : txForm.elements.ticker).focus();
}

function updateTxHints() {
  const f = txForm.elements;
  const sell = f.type.value === 'sell';
  $('#tx-amount-label').textContent = sell ? 'Importe neto recibido' : 'Coste total (con comisiones)';
  const s = Number(f.shares.value), c = Number(f.cost.value);
  let hint = s > 0 && f.cost.value !== '' ? `Precio por acción: ${(c / s).toLocaleString('es-ES', { maximumFractionDigits: 4 })}` : '';
  if (sell && f.ticker.value) {
    const held = ui.pf?.positions.find((p) => p.ticker === normalizeTicker(f.ticker.value));
    if (held) hint += `${hint ? ' · ' : ''}En cartera: ${held.shares.toLocaleString('es-ES')}`;
  }
  $('#tx-unit-price').textContent = hint;
}

txForm.addEventListener('input', (e) => {
  if (e.target.name === 'ticker') {
    e.target.value = e.target.value.toUpperCase();
    scheduleSearch(e.target.value);
  }
  updateTxHints();
});

// Búsqueda de tickers
let searchTimer = null;
const suggest = txForm.querySelector('.suggest');
function scheduleSearch(q) {
  clearTimeout(searchTimer);
  if (q.length < 2) { suggest.hidden = true; return; }
  searchTimer = setTimeout(async () => {
    try {
      const res = await searchTickers(q, store.getSettings());
      if (normalizeTicker(txForm.elements.ticker.value) !== normalizeTicker(q)) return;
      suggest.innerHTML = res.map((r) => `<li><button type="button" data-symbol="${esc(r.symbol)}" data-name="${esc(r.name)}">
        <b>${esc(r.symbol)}</b> <span>${esc(r.name)}</span> <small>${esc([r.exchange, r.type].filter(Boolean).join(' · '))}</small></button></li>`).join('');
      suggest.hidden = !res.length;
    } catch { suggest.hidden = true; }
  }, 350);
}
suggest.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-symbol]');
  if (!b) return;
  txForm.elements.ticker.value = b.dataset.symbol;
  if (b.dataset.name) store.saveTickerMeta(b.dataset.symbol, { name: b.dataset.name });
  suggest.hidden = true;
  txForm.elements.shares.focus();
});
txForm.elements.ticker.addEventListener('blur', () => setTimeout(() => (suggest.hidden = true), 200));

txForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(txForm));
  try {
    const isNew = !store.getPrices()[normalizeTicker(data.ticker)];
    const tx = store.upsertLot(data);
    $('#tx-dialog').close();
    ui.expanded.add(tx.ticker);
    render();
    if (isNew || data.type === 'sell') refresh({ silent: true });
  } catch (err) {
    alert(err.message);
  }
});

$('#tx-delete').addEventListener('click', () => {
  const id = txForm.elements.id.value;
  if (id && confirm('¿Eliminar esta operación?')) {
    store.deleteLot(id);
    $('#tx-dialog').close();
    render();
  }
});

function openDivDialog(d = null, preset = {}) {
  divForm.reset();
  const data = d || { date: todayIso(), ...preset };
  for (const k of ['id', 'ticker', 'gross', 'withheld', 'currency', 'date', 'broker', 'notes', 'fxDkk']) divForm.elements[k].value = data[k] ?? '';
  if (!d && data.ticker) {
    divForm.elements.currency.value ||= store.getPrices()[data.ticker]?.currency || '';
    const last = store.getLots().filter((l) => l.ticker === data.ticker).at(-1);
    if (last && !data.broker) divForm.elements.broker.value = last.broker;
  }
  $('#div-title').textContent = d ? `Editar dividendo · ${d.ticker}` : 'Nuevo dividendo';
  $('#div-delete').hidden = !d;
  $('#div-dialog').showModal();
}
divForm.elements.ticker.addEventListener('change', (e) => {
  const t = normalizeTicker(e.target.value);
  e.target.value = t;
  if (!divForm.elements.currency.value) divForm.elements.currency.value = store.getPrices()[t]?.currency || '';
});
divForm.addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    store.upsertDividend(Object.fromEntries(new FormData(divForm)));
    $('#div-dialog').close();
    render();
  } catch (err) { alert(err.message); }
});
$('#div-delete').addEventListener('click', () => {
  const id = divForm.elements.id.value;
  if (id && confirm('¿Eliminar este dividendo?')) { store.deleteDividend(id); $('#div-dialog').close(); render(); }
});

// Ajustes de ticker
const tkForm = $('#ticker-form');
tkForm.elements.taxClass.innerHTML = Object.entries(TAX_CLASSES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
function openTickerDialog(ticker) {
  const m = store.getTickerMeta()[ticker] || {};
  const p = store.getPrices()[ticker] || {};
  tkForm.dataset.ticker = ticker;
  $('#ticker-name').textContent = ticker;
  tkForm.elements.taxClass.value = m.taxClass || 'share';
  tkForm.elements.sector.value = m.sector || '';
  tkForm.elements.target.value = m.target ?? '';
  tkForm.elements.alertAbove.value = m.alertAbove ?? '';
  tkForm.elements.alertBelow.value = m.alertBelow ?? '';
  tkForm.elements.manualPrice.value = p.manual ? p.price : '';
  tkForm.elements.currency.value = p.currency || m.currency || '';
  $('#ticker-dialog').showModal();
}
tkForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = tkForm.dataset.ticker;
  const f = tkForm.elements;
  const currency = f.currency.value.trim().toUpperCase();
  store.saveTickerMeta(t, {
    taxClass: f.taxClass.value,
    sector: f.sector.value.trim(),
    target: f.target.value === '' ? '' : Number(f.target.value),
    alertAbove: f.alertAbove.value, alertBelow: f.alertBelow.value, alertFired: '',
    currency: currency || undefined,
  });
  const prices = store.getPrices();
  const wasManual = prices[t]?.manual;
  if (f.manualPrice.value !== '') {
    prices[t] = { ...(prices[t] || {}), price: Number(f.manualPrice.value), prevClose: undefined, currency: currency || prices[t]?.currency || store.getSettings().baseCurrency, manual: true, error: null, ts: Date.now() };
  } else if (wasManual) {
    prices[t] = { ...prices[t], manual: false };
  } else if (currency && prices[t]) prices[t].currency = currency;
  store.savePrices(prices);
  $('#ticker-dialog').close();
  if ((f.alertAbove.value || f.alertBelow.value) && 'Notification' in window && Notification.permission === 'default') {
    await Notification.requestPermission();
  }
  render();
  if (wasManual && f.manualPrice.value === '') refresh({ silent: true });
});

// ---------- Ajustes ----------
const sForm = $('#settings-form');
function openSettings() {
  const s = store.getSettings();
  const f = sForm.elements;
  f.provider.value = s.provider;
  f.proxyUrl.value = s.proxyUrl;
  f.finnhubKey.value = s.finnhubKey;
  f.baseCurrency.value = s.baseCurrency;
  f.autoRefresh.value = s.autoRefresh;
  const y = yearOf(todayIso());
  f.married.checked = !!s.tax.married;
  f.threshold.value = s.tax.thresholds?.[y] || '';
  f.threshold.placeholder = `${thresholdFor(y, { ...s.tax, married: false, thresholds: {} }).amount}`;
  f.capitalRate.value = +(s.tax.capitalRate * 100).toFixed(2);
  f.treatyRate.value = +(s.tax.treatyRate * 100).toFixed(2);
  f.priorShareLosses.value = s.tax.priorShareLosses || '';
  f.otherShareIncome.value = s.tax.otherShareIncome?.[y] || '';
  f.syncToken.value = s.sync.token || '';
  f.gistId.value = s.sync.gistId || '';
  f.syncPass.value = s.sync.pass || '';
  f.syncAuto.checked = !!s.sync.auto;
  renderBrokerConfig(s);
  toggleProviderFields();
  $('#ledger-info').textContent = ledgerInfo();
  $('#settings-dialog').showModal();
}

function renderBrokerConfig(s) {
  const names = [...new Set([...store.getLots().map((t) => t.broker), ...store.getDividends().map((d) => d.broker), ...Object.keys(s.brokers)])].sort();
  $('#brokers-config').innerHTML = names.length
    ? names.map((b) => {
        const c = s.brokers[b] || {};
        return `<fieldset class="broker" data-broker="${esc(b)}">
          <legend>${esc(b)}</legend>
          <select name="acc" aria-label="Tipo de cuenta">${Object.entries(ACCOUNTS).map(([k, v]) => `<option value="${k}" ${accountOf(b, s.brokers) === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
          <label>Comisión %<input name="pct" type="text" inputmode="decimal" autocomplete="off" value="${c.feePct ?? ''}" placeholder="0,1"></label>
          <label>Mínimo DKK<input name="min" type="text" inputmode="decimal" autocomplete="off" value="${c.feeMin ?? ''}" placeholder="29"></label>
        </fieldset>`;
      }).join('')
    : '<p class="muted small">Aparecerán aquí cuando añadas operaciones.</p>';
}

function toggleProviderFields() {
  const p = sForm.elements.provider.value;
  sForm.querySelectorAll('[data-for]').forEach((n) => (n.hidden = n.dataset.for !== p));
}
sForm.elements.provider.addEventListener('change', toggleProviderFields);

function readSettingsForm() {
  const f = sForm.elements;
  const cur = store.getSettings();
  const y = yearOf(todayIso());
  const brokers = { ...cur.brokers };
  $$('#brokers-config fieldset').forEach((fs) => {
    brokers[fs.dataset.broker] = {
      account: fs.querySelector('[name=acc]').value,
      feePct: fs.querySelector('[name=pct]').value === '' ? '' : Number(fs.querySelector('[name=pct]').value),
      feeMin: fs.querySelector('[name=min]').value === '' ? '' : Number(fs.querySelector('[name=min]').value),
    };
  });
  const thresholds = { ...(cur.tax.thresholds || {}) };
  if (f.threshold.value) thresholds[y] = Number(f.threshold.value); else delete thresholds[y];
  const other = { ...(cur.tax.otherShareIncome || {}) };
  if (f.otherShareIncome.value) other[y] = Number(f.otherShareIncome.value); else delete other[y];
  return {
    provider: f.provider.value,
    proxyUrl: f.proxyUrl.value.trim(),
    finnhubKey: f.finnhubKey.value.trim(),
    baseCurrency: (f.baseCurrency.value.trim() || 'DKK').toUpperCase(),
    autoRefresh: Math.max(0, Number(f.autoRefresh.value) || 0),
    brokers,
    tax: {
      ...cur.tax,
      married: f.married.checked,
      thresholds,
      capitalRate: (Number(f.capitalRate.value) || 0) / 100,
      treatyRate: (Number(f.treatyRate.value) || 0) / 100,
      priorShareLosses: Number(f.priorShareLosses.value) || 0,
      otherShareIncome: other,
    },
    sync: { ...cur.sync, token: f.syncToken.value.trim(), gistId: f.gistId.value.trim(), pass: f.syncPass.value, auto: f.syncAuto.checked },
  };
}

sForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const prev = store.getSettings();
  const next = readSettingsForm();
  store.saveSettings(next);
  $('#settings-dialog').close();
  scheduleAutoRefresh();
  render();
  if (['provider', 'proxyUrl', 'finnhubKey', 'baseCurrency'].some((k) => prev[k] !== next[k])) refresh();
});

// ---------- Datos: exportar / restaurar ----------
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const stamp = () => todayIso();
$('#btn-export').addEventListener('click', () => download(`portfolio-${stamp()}.json`, JSON.stringify(store.exportAll(), null, 2), 'application/json'));
$('#btn-export-csv').addEventListener('click', () => download(`operaciones-${stamp()}.csv`, lotsToCsv(store.getLots()), 'text/csv'));
$('#btn-export-divcsv').addEventListener('click', () => download(`dividendos-${stamp()}.csv`, dividendsToCsv(store.getDividends()), 'text/csv'));
$('#btn-export-enc').addEventListener('click', async () => {
  const pass = prompt('Contraseña para cifrar la copia (guárdala: sin ella no se puede abrir):');
  if (!pass) return;
  download(`portfolio-${stamp()}.enc.json`, await encryptedBackup(store.exportAll(), pass), 'application/json');
});
$('#file-restore').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    let data = JSON.parse(await file.text());
    if (data.iv && data.data) data = await decrypt(data, prompt('Contraseña de la copia cifrada:') || '');
    const replace = !store.getLots().length || confirm('¿Reemplazar los datos actuales?\nAceptar = reemplazar · Cancelar = fusionar');
    const n = store.importAll(data, { replace });
    $('#settings-dialog').close();
    render();
    setStatus(`Restaurados ${n.lots} operaciones y ${n.dividends} dividendos.`);
    refresh({ silent: true });
  } catch (err) { alert(`No se pudo restaurar: ${err.message}`); }
});

// ---------- Libro de operaciones (fichero en iCloud) ----------
async function applyLedger(text, file, { auto = false } = {}) {
  const r = parseLedgerCsv(text);
  if (!r.lots.length && !r.dividends.length && !r.errors.length) throw new Error('El fichero está vacío');
  if (r.errors.length) {
    const msg = r.errors.slice(0, 8).map((e) => `Línea ${e.line}: ${e.message}`).join('\n');
    if (auto) { setStatus(`Libro con errores, no se ha cargado: ${r.errors[0] && `línea ${r.errors[0].line}`}`, 'warn'); return false; }
    if (!confirm(`${r.errors.length} línea(s) con errores:\n${msg}\n\n¿Cargar solo las líneas correctas?`)) return false;
  }
  if (!auto && store.hasChangesSinceLedger() &&
      !confirm('Has hecho cambios en la app después de la última carga del libro y se perderán.\n(Usa «Exportar libro» para guardarlos.) ¿Continuar?')) return false;
  store.replaceLedger(r, { name: file.name, lastModified: file.lastModified, loadedAt: Date.now() });
  render();
  setStatus(`Libro «${file.name}» cargado: ${r.lots.length} operaciones y ${r.dividends.length} dividendos${r.errors.length ? ` (${r.errors.length} líneas omitidas)` : ''}.`);
  refresh({ silent: true });
  return true;
}

function ledgerInfo() {
  const f = store.getLedgerFile();
  if (!f) return 'Aún no has cargado ningún libro.';
  return `Último: «${f.name}» (modificado ${new Date(f.lastModified).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}), cargado ${timeAgo(f.loadedAt)}${store.hasChangesSinceLedger() ? ' · hay cambios hechos en la app sin exportar' : ''}.`;
}

const onLedgerFile = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (await applyLedger(await file.text(), file)) $('#settings-dialog').close();
  } catch (err) { alert(`No se pudo cargar el libro: ${err.message}`); }
};
$('#file-ledger').addEventListener('change', onLedgerFile);
$('#file-ledger-quick').addEventListener('change', onLedgerFile);

$('#btn-ledger-export').addEventListener('click', () => {
  const name = store.getLedgerFile()?.name || 'operaciones.csv';
  download(name, ledgerToCsv(store.getLots(), store.getDividends()), 'text/csv');
  const f = store.getLedgerFile();
  if (f) store.replaceLedger({ lots: store.getLots(), dividends: store.getDividends() }, { ...f, loadedAt: Date.now() });
});

// Chrome/Edge de escritorio: vincular el fichero y recargarlo solo cuando cambie
if (canLinkFile()) $('#btn-ledger-link').hidden = false;
$('#btn-ledger-link').addEventListener('click', async () => {
  try {
    const [h] = await window.showOpenFilePicker({ types: [{ description: 'CSV', accept: { 'text/csv': ['.csv', '.txt'] } }] });
    await saveHandle(h);
    const file = await h.getFile();
    if (await applyLedger(await file.text(), file)) $('#settings-dialog').close();
  } catch (err) { if (err.name !== 'AbortError') alert(err.message); }
});

async function checkLinkedLedger() {
  if (!canLinkFile()) return;
  const h = await loadHandle();
  if (!h || (await h.queryPermission?.({ mode: 'read' })) !== 'granted') return;
  try {
    const file = await h.getFile();
    const f = store.getLedgerFile();
    if (!f || file.lastModified !== f.lastModified || file.name !== f.name) await applyLedger(await file.text(), file, { auto: true });
  } catch {}
}

/** Recargar desde la barra de la cartera: fichero vinculado o selector de ficheros (iPhone/iPad). */
async function reloadLedger() {
  const h = canLinkFile() ? await loadHandle() : null;
  if (h) {
    try {
      if ((await h.requestPermission?.({ mode: 'read' })) === 'granted') {
        const file = await h.getFile();
        await applyLedger(await file.text(), file);
        return;
      }
    } catch {}
  }
  $('#file-ledger-quick').click();
}

// ---------- Importar extracto de broker ----------
let pendingImport = null;
$('#file-broker').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const parsed = parseBrokerFile(await readFileText(file));
    if (!parsed.records.length) throw new Error('No se encontraron compras, ventas ni dividendos');
    pendingImport = parsed;
    openImportDialog(parsed, file.name);
  } catch (err) { alert(`No se pudo leer el fichero: ${err.message}`); }
});

function openImportDialog(parsed, filename) {
  const products = new Map();
  for (const r of parsed.records) {
    const k = productKey(r);
    const p = products.get(k) || { key: k, name: r.product, isin: r.isin, symbol: r.symbol, currency: r.currency, n: 0, kinds: new Set() };
    p.n++; p.kinds.add(r.kind);
    products.set(k, p);
  }
  const known = store.getTickerMeta();
  const byIsin = Object.fromEntries(Object.entries(known).filter(([, m]) => m.isin).map(([t, m]) => [m.isin, t]));
  const count = (k) => parsed.records.filter((r) => r.kind === k).length;
  $('#import-summary').textContent = `${filename} · formato ${parsed.format}: ${count('buy')} compras, ${count('sell')} ventas, ${count('dividend')} dividendos${parsed.skipped ? ` (${parsed.skipped} filas ignoradas)` : ''}.`;
  $('#import-products').innerHTML = `<table class="data"><thead><tr><th>Valor</th><th>Ticker</th></tr></thead><tbody>
    ${[...products.values()].map((p) => `<tr><td><b>${esc(p.name || p.symbol)}</b><br><span class="muted small">${esc([p.isin, p.currency, `${p.n} mov.`].filter(Boolean).join(' · '))}</span></td>
      <td><input data-key="${esc(p.key)}" data-q="${esc(p.isin || p.symbol || p.name)}" value="${esc(byIsin[p.isin] || (p.isin ? '' : p.symbol))}" autocapitalize="characters" placeholder="Buscando…"></td></tr>`).join('')}
  </tbody></table>`;
  $('#import-dialog').showModal();
  // Autocompletar tickers vacíos con la búsqueda (ISIN o nombre)
  const settings = store.getSettings();
  $$('#import-products input').forEach(async (inp) => {
    if (inp.value) return;
    try {
      let res = await searchTickers(inp.dataset.q, settings);
      if (!res.length) {
        const name = products.get(inp.dataset.key)?.name;
        if (name) res = await searchTickers(name, settings);
      }
      if (!inp.value && res[0]) inp.value = res[0].symbol;
    } catch {}
    inp.placeholder = 'Ticker';
  });
}

$('#import-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!pendingImport) return;
  const broker = e.target.elements.broker.value.trim();
  const map = {};
  $$('#import-products input').forEach((inp) => {
    const t = normalizeTicker(inp.value);
    if (t) map[inp.dataset.key] = t;
  });
  // Recordar ISIN → ticker para futuras importaciones
  for (const r of pendingImport.records) if (r.isin && map[productKey(r)]) store.saveTickerMeta(map[productKey(r)], { isin: r.isin });
  try {
    const n = store.addMany(toEntries(pendingImport.records, map, broker));
    $('#import-dialog').close();
    $('#settings-dialog').close();
    pendingImport = null;
    render();
    setStatus(`Importadas ${n.lots} operaciones y ${n.dividends} dividendos (duplicados omitidos).`);
    refresh({ silent: true });
  } catch (err) { alert(err.message); }
});

// ---------- Sincronización ----------
async function syncPush({ quiet = false } = {}) {
  const s = store.getSettings().sync;
  if (!s.token || !s.pass) { if (!quiet) alert('Configura token y contraseña de sincronización.'); return; }
  try {
    const gistId = await pushRemote(s, await encrypt(store.exportAll(), s.pass));
    store.saveSettings({ sync: { ...s, gistId, lastSync: Date.now() } }, { userData: false });
    if (sForm.elements.gistId) sForm.elements.gistId.value = gistId;
    setStatus(`Sincronizado ${timeAgo(Date.now())}.`);
  } catch (e) { setStatus(`Sincronización: ${e.message}`, 'warn'); }
}

async function syncPull({ quiet = false, onlyIfNewer = false } = {}) {
  const s = store.getSettings().sync;
  if (!s.token || !s.gistId || !s.pass) { if (!quiet) alert('Configura token, Gist ID y contraseña.'); return false; }
  try {
    const blob = await pullRemote(s);
    if (!blob) { if (!quiet) alert('El gist no contiene datos.'); return false; }
    if (onlyIfNewer && blob.modified <= store.lastModified()) return false;
    if (!quiet && !confirm('¿Sustituir los datos de este dispositivo por los de la nube?')) return false;
    const data = await decrypt(blob, s.pass);
    store.importAll(data, { replace: true });
    store.saveSettings({ sync: { ...store.getSettings().sync, lastSync: Date.now() } }, { userData: false });
    setStatus('Datos descargados de la nube.');
    render();
    return true;
  } catch (e) { setStatus(`Sincronización: ${e.message}`, 'warn'); return false; }
}

$('#btn-sync-push').addEventListener('click', () => { store.saveSettings(readSettingsForm(), { userData: false }); syncPush(); });
$('#btn-sync-pull').addEventListener('click', async () => { store.saveSettings(readSettingsForm(), { userData: false }); if (await syncPull()) $('#settings-dialog').close(); });

let syncTimer = null;
store.onChange(() => {
  if (!store.getSettings().sync.auto) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncPush({ quiet: true }), 4000);
});

// ---------- Eventos globales ----------
document.addEventListener('click', (e) => {
  const close = e.target.closest('[data-close]');
  if (close) close.closest('dialog').close();
});

$('.tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]');
  if (!b) return;
  ui.view = b.dataset.view;
  render();
  window.scrollTo({ top: 0 });
});

// Recordar si la lista de posiciones cerradas está desplegada (cada render la recrea).
$('main').addEventListener('toggle', (e) => {
  if (e.target.matches?.('details.closed')) ui.closedOpen = e.target.open;
}, true);

$('main').addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]');
  if (!a) return;
  const ticker = a.closest('.position')?.dataset.ticker;
  switch (a.dataset.action) {
    case 'toggle':
      ui.expanded.has(ticker) ? ui.expanded.delete(ticker) : ui.expanded.add(ticker);
      render(); break;
    case 'filter': ui.broker = a.dataset.broker; render(); break;
    case 'edit-tx': openTxDialog(store.getLots().find((l) => l.id === a.dataset.id)); break;
    case 'add-buy': openTxDialog(null, { ticker, type: 'buy' }); break;
    case 'add-sell': openTxDialog(null, { ticker, type: 'sell' }); break;
    case 'add-div': openDivDialog(null, { ticker }); break;
    case 'ticker-settings': openTickerDialog(ticker); break;
    case 'edit-div': openDivDialog(store.getDividends().find((d) => d.id === a.dataset.id)); break;
    case 'tax-year': ui.taxYear = Number(a.dataset.year); render(); break;
    case 'alloc-dim': ui.allocDim = a.dataset.dim; render(); break;
    case 'reload-history': refresh({ forceHistory: true }); break;
    case 'reload-ledger': reloadLedger(); break;
    case 'load-ledger': $('#file-ledger-quick').click(); break;
  }
});
$('main').addEventListener('change', (e) => {
  if (e.target.matches('[data-action="contribution"]')) { ui.contribution = Number(e.target.value) || 0; render(); }
});
$('main').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('tr[data-action]')) e.target.click();
});

$('#btn-add').addEventListener('click', () => (ui.view === 'dividends' ? openDivDialog() : openTxDialog()));
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-refresh').addEventListener('click', () => refresh());
$('#btn-privacy').addEventListener('click', () => {
  store.saveSettings({ privacy: !store.getSettings().privacy }, { userData: false });
  render();
});
window.addEventListener('online', () => refresh({ silent: true }));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { setStatus(lastUpdateText()); checkLinkedLedger(); }
});

// ---------- Arranque ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

render();
setStatus(lastUpdateText());
scheduleAutoRefresh();
(async () => {
  if (store.getSettings().sync.auto) await syncPull({ quiet: true, onlyIfNewer: true });
  await checkLinkedLedger();
  refresh({ silent: true });
})();

// Sin zoom (iOS ignora user-scalable=no en Safari): se bloquea el pellizco y el doble toque.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
let lastTouchEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  if (now - lastTouchEnd < 300 && !e.target.closest('input, select, textarea')) e.preventDefault();
  lastTouchEnd = now;
}, { passive: false });

// Campos decimales: el teclado español escribe coma; se guarda con punto para que Number() lo entienda.
document.addEventListener('input', (e) => {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || el.inputMode !== 'decimal') return;
  const v = el.value.replace(/,/g, '.').replace(/[^\d.\-]/g, '').replace(/(\..*)\./g, '$1');
  if (v !== el.value) { const p = el.selectionStart; el.value = v; try { el.setSelectionRange(p, p); } catch {} }
}, true);
