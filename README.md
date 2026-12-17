# Portfolio de acciones · PWA

Aplicación web instalable (PWA) para registrar y controlar un portfolio de acciones.
Funciona sin servidor ni base de datos: los datos se guardan **solo en tu dispositivo** (localStorage).

## Funcionalidades

- **Registro de operaciones (lotes)**: ticker, nº de acciones, coste total, fecha y broker (+ notas opcionales).
  El formulario muestra el precio por acción mientras escribes.
- **Cotización en tiempo real** del ticker y cálculo de **variación en valor y %** por posición, por lote y del total.
- **Posiciones ordenadas de mayor a menor valor de mercado** (convertido a tu divisa base).
- **Lotes desplegables** en cada ticker: fecha, broker, acciones, **precio por acción**, coste, valor actual y variación.
  Toca un lote para editarlo o eliminarlo.
- Extras ya incluidos:
  - Variación del **día** (por posición y total) y **peso** de cada posición en la cartera.
  - **Precio medio** de compra por posición.
  - **Multidivisa**: soporta acciones en USD, GBP (incl. peniques `GBp` de Londres), etc., con conversión a la divisa base.
  - **Filtro por broker**.
  - **Precio manual** para tickers que el proveedor no encuentre (fondos, acciones no cotizadas…).
  - **Exportar / importar** JSON (copia de seguridad) y CSV (Excel/Sheets; acepta `,` o `;` y coma decimal).
  - **Modo privado** para ocultar importes, **auto-actualización** configurable, tema claro/oscuro automático.
  - **Offline**: la app abre sin conexión mostrando las últimas cotizaciones conocidas.

## Cotizaciones

Desde el navegador no se puede llamar directamente a Yahoo Finance (bloqueo CORS), así que hay dos opciones
(se configuran en ⚙ Ajustes):

| Proveedor | Cobertura | Necesita |
|---|---|---|
| **Yahoo Finance** (recomendado) | Global: `AAPL`, `SAN.MC`, `ITX.MC`, `ASML.AS`, `VUSA.L`, `BRK-B`… + tipos de cambio | Un proxy CORS propio (gratis, 2 min) |
| **Finnhub** | Principalmente EE. UU. en plan gratuito, todo en USD | API key gratuita de finnhub.io |

### Desplegar el proxy de Yahoo (Cloudflare Workers, gratis)

```bash
npx wrangler login
npx wrangler deploy worker/yahoo-proxy.js --name pm-yahoo-proxy --compatibility-date 2024-01-01
# Opcional: restringe el uso a tu web
npx wrangler secret put ALLOWED_ORIGIN   # p. ej. https://<usuario>.github.io
```

Copia la URL resultante (`https://pm-yahoo-proxy.<tu-cuenta>.workers.dev`) en Ajustes → URL del proxy.
El proxy solo reenvía `/v8/finance/chart/<SÍMBOLO>` y cachea 60 s.

## Ejecutar en local

```bash
npm start        # sirve la app en http://localhost:5173
npm test         # tests de cálculos y CSV (node --test)
```

No hay paso de compilación: HTML + CSS + JavaScript (módulos ES) sin dependencias.

## Publicar

El workflow `.github/workflows/pages.yml` ejecuta los tests y publica en **GitHub Pages** en cada push a `main`
(activa Pages en *Settings → Pages → Source: GitHub Actions*). Después, abre la URL en el móvil y
"Añadir a pantalla de inicio" para instalarla.

## Estructura

```
index.html              UI y diálogos
css/styles.css          estilos (mobile-first, claro/oscuro)
js/app.js               render y eventos
js/portfolio.js         cálculos puros: agrupación, valoración, P&L, orden
js/prices.js            proveedores de cotizaciones y FX
js/store.js             persistencia local, validación, import/export
js/csv.js               CSV
sw.js                   service worker (offline)
worker/yahoo-proxy.js   proxy CORS para Cloudflare Workers
tests/                  tests unitarios
```

## Supuestos

- El **coste total** se introduce en la divisa en la que cotiza el ticker (incluye comisiones si quieres que cuenten).
- La plusvalía total se calcula sobre las posiciones con cotización; las que no la tienen se avisan aparte.

## Mejoras propuestas (siguientes pasos)

1. **Ventas y plusvalías realizadas** (FIFO, como exige Hacienda en España) → informe anual para la declaración.
2. **Dividendos**: registro y rentabilidad por dividendo, yield on cost.
3. **Coste en EUR al tipo de cambio histórico** de la fecha de compra, separando efecto divisa vs. efecto precio.
4. **Gráficos**: distribución por posición / broker / divisa / sector, y evolución del valor en el tiempo (snapshots diarios).
5. **Rentabilidad anualizada (TWR / XIRR)** que tenga en cuenta las fechas de cada aportación.
6. **Sincronización entre dispositivos** (p. ej. Supabase o un fichero en Google Drive / iCloud) y cifrado de la copia.
7. **Importación de extractos de broker** (DEGIRO, Interactive Brokers, MyInvestor…).
8. **Alertas de precio** con notificaciones push y objetivo de asignación con sugerencias de rebalanceo.
9. **Búsqueda de tickers** con autocompletado (nombre de empresa → símbolo).
