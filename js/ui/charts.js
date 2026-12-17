// Gráficos SVG/HTML ligeros, sin dependencias.
// - meterList: distribución (parte del todo) como lista de barras de un solo tono.
// - lineChart: evolución temporal con cursor (crosshair) + tooltip y tabla accesible.
import { esc } from './format.js';

/** items: [{ label, value }] ; fmt(value) ; total opcional para porcentajes */
export function meterList(items, { fmt, total, max = 8 } = {}) {
  if (!items.length) return '<p class="muted small">Sin datos.</p>';
  let rows = items;
  if (rows.length > max) {
    const rest = rows.slice(max - 1).reduce((a, x) => a + x.value, 0);
    rows = [...rows.slice(0, max - 1), { label: `Otros (${items.length - max + 1})`, value: rest }];
  }
  const sum = total ?? items.reduce((a, x) => a + x.value, 0);
  const top = Math.max(...rows.map((r) => r.value));
  return `<ul class="meters" role="list">${rows
    .map((r) => {
      const share = sum > 0 ? r.value / sum : 0;
      const w = top > 0 ? Math.max(0.5, (r.value / top) * 100) : 0;
      return `<li title="${esc(r.label)}: ${esc(fmt(r.value))} (${(share * 100).toFixed(1)} %)">
        <span class="m-name">${esc(r.label)}</span>
        <span class="m-bar"><span style="width:${w}%"></span></span>
        <span class="m-val">${esc(fmt(r.value))}</span>
        <span class="m-pct">${(share * 100).toFixed(1).replace('.', ',')} %</span>
      </li>`;
    })
    .join('')}</ul>`;
}

/**
 * series: [{ key, label, cls }] ; data: [{ date, [key]: number }]
 * Devuelve HTML; llamar a bindLineChart(container) tras insertarlo.
 */
export function lineChart(data, series, { fmt, fmtDate, height = 220 } = {}) {
  if (data.length < 2) return '<p class="muted small">No hay suficientes datos históricos todavía.</p>';
  const W = 640, H = height, L = 8, R = 8, T = 12, B = 24;
  const vals = data.flatMap((d) => series.map((s) => d[s.key])).filter(Number.isFinite);
  let lo = Math.min(0, ...vals), hi = Math.max(...vals);
  if (hi === lo) hi = lo + 1;
  const ticks = niceTicks(lo, hi, 4);
  lo = ticks[0]; hi = ticks.at(-1);
  const t0 = Date.parse(data[0].date), t1 = Date.parse(data.at(-1).date);
  const x = (d) => L + ((Date.parse(d) - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = (key) =>
    data.filter((d) => Number.isFinite(d[key])).map((d, i) => `${i ? 'L' : 'M'}${x(d.date).toFixed(1)},${y(d[key]).toFixed(1)}`).join('');

  const years = [];
  const y0 = new Date(t0).getFullYear(), y1 = new Date(t1).getFullYear();
  const yStep = Math.ceil((y1 - y0 + 1) / 6);
  for (let yr = y0 + 1; yr <= y1; yr += yStep) years.push(yr);
  const xLabels = years.length
    ? years.map((yr) => `<text x="${x(`${yr}-01-01`)}" y="${H - 6}" class="axis" text-anchor="middle">${yr}</text>`)
    : [data[0], data.at(-1)].map((d, i) => `<text x="${x(d.date)}" y="${H - 6}" class="axis" text-anchor="${i ? 'end' : 'start'}">${esc(fmtDate(d.date))}</text>`);

  const last = data.at(-1);
  const legend = series
    .map((s) => `<span class="lg"><i class="sw ${s.cls}"></i>${esc(s.label)} <b>${esc(fmt(last[s.key]))}</b></span>`)
    .join('');

  // Tabla accesible: un punto por mes
  const monthly = [];
  let prevM = '';
  for (const d of data) {
    const m = d.date.slice(0, 7);
    if (m !== prevM) { monthly.push(d); prevM = m; }
  }
  if (monthly.at(-1) !== last) monthly.push(last);

  return `
  <div class="chart" data-points='${esc(JSON.stringify(data.map((d) => [d.date, ...series.map((s) => d[s.key])])))}'
       data-series='${esc(JSON.stringify(series.map((s) => s.label)))}'>
    <div class="legend">${legend}</div>
    <div class="plot">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Evolución">
        ${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="grid${t === 0 ? ' zero' : ''}"/>`).join('')}
        ${series.map((s) => `<path d="${path(s.key)}" class="line ${s.cls}" vector-effect="non-scaling-stroke"/>`).join('')}
        <line class="xhair" y1="${T}" y2="${H - B}" x1="-10" x2="-10" vector-effect="non-scaling-stroke"/>
      </svg>
      <svg class="labels" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${xLabels.join('')}</svg>
      <div class="ylabels">${ticks.map((t) => `<span style="top:${(y(t) / H) * 100}%">${esc(fmt(t))}</span>`).join('')}</div>
      <div class="tip" hidden></div>
    </div>
    <details class="table-view"><summary>Ver como tabla</summary>
      <table><thead><tr><th>Fecha</th>${series.map((s) => `<th class="num">${esc(s.label)}</th>`).join('')}</tr></thead>
      <tbody>${monthly.map((d) => `<tr><td>${esc(fmtDate(d.date))}</td>${series.map((s) => `<td class="num">${esc(fmt(d[s.key]))}</td>`).join('')}</tr>`).join('')}</tbody></table>
    </details>
  </div>`;
}

export function bindLineChart(root, { fmt, fmtDate }) {
  root.querySelectorAll('.chart[data-points]').forEach((chart) => {
    const pts = JSON.parse(chart.dataset.points);
    const names = JSON.parse(chart.dataset.series);
    const plot = chart.querySelector('.plot');
    const svg = plot.querySelector('svg');
    const hair = svg.querySelector('.xhair');
    const tip = plot.querySelector('.tip');
    const vb = svg.viewBox.baseVal;
    const t0 = Date.parse(pts[0][0]), t1 = Date.parse(pts.at(-1)[0]);
    const move = (clientX) => {
      const r = plot.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
      const t = t0 + fx * (t1 - t0);
      let best = 0;
      for (let i = 1; i < pts.length; i++) if (Math.abs(Date.parse(pts[i][0]) - t) < Math.abs(Date.parse(pts[best][0]) - t)) best = i;
      const p = pts[best];
      const px = 8 + ((Date.parse(p[0]) - t0) / (t1 - t0 || 1)) * (vb.width - 16);
      hair.setAttribute('x1', px); hair.setAttribute('x2', px);
      tip.hidden = false;
      tip.replaceChildren();
      const h = document.createElement('strong'); h.textContent = fmtDate(p[0]); tip.append(h);
      names.forEach((n, i) => { const d = document.createElement('div'); d.textContent = `${n}: ${fmt(p[i + 1])}`; tip.append(d); });
      const left = (px / vb.width) * r.width;
      tip.style.left = `${Math.min(r.width - tip.offsetWidth - 4, Math.max(4, left + 10))}px`;
    };
    plot.addEventListener('pointermove', (e) => move(e.clientX));
    plot.addEventListener('pointerdown', (e) => move(e.clientX));
    plot.addEventListener('pointerleave', () => { tip.hidden = true; hair.setAttribute('x1', -10); hair.setAttribute('x2', -10); });
  });
}

function niceTicks(lo, hi, n) {
  const span = hi - lo;
  const raw = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const start = Math.floor(lo / step) * step;
  const out = [];
  for (let v = start; v <= hi + step * 0.999; v += step) out.push(Math.round(v / step) * step);
  return out;
}
