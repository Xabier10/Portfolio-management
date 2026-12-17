# Portfolio de acciones · PWA (fiscalidad danesa)

Aplicación web instalable (PWA) para registrar y controlar un portfolio de acciones, pensada para un
**residente fiscal en Dinamarca**. Sin servidor ni base de datos: los datos se guardan **en tu dispositivo**
(localStorage) y, si quieres, se sincronizan **cifrados** entre dispositivos.

## Funcionalidades

### Cartera
- **Compras y ventas**: ticker (con buscador por nombre o ISIN), nº de acciones, coste total / importe neto,
  fecha y broker. Tipo de cambio histórico automático (editable).
- Posiciones **ordenadas de mayor a menor valor de mercado**, con columnas:
  **Valor · Variación (DKK y %) · Neto tras venta**.
- **Neto tras venta** = lo que recibirías si vendieras hoy: valor − comisión estimada del broker − impuesto danés
  que generaría la venta (ver abajo). También en total («Neto si vendes hoy»).
- **Lotes desplegables** con precio por acción, coste, valor, variación y neto; ventas con su resultado realizado.
- Variación separada en **efecto precio** y **efecto divisa** (coste en DKK al tipo de cambio de cada compra).
- **TIR anualizada (XIRR)** por posición y total, **bruta y neta de impuestos**; variación diaria; peso; precio medio.
- Filtro por broker, posiciones cerradas, precio manual, modo privado.

### Fiscal (Dinamarca)
Informe por año y planificación del año en curso:

| Regla | Cómo se aplica |
|---|---|
| Aktieindkomst 27 % / 42 % | Umbral 2026: **79.400 DKK** por persona (×2 en matrimonio). 2022–2025 incluidos; años futuros usan el último conocido (marcado «estimado», editable). |
| Acciones cotizadas | Principio de realización + **gennemsnitsmetoden**: coste medio en DKK de todas tus acciones de esa empresa, sumando todos los brokers normales. |
| ETF/fondos en lista ABIS | **Lagerbeskatning** como aktieindkomst: tributa la variación de cada año (valor a 31/12 − valor a 1/1 − compras + ventas). |
| Fondos no-ABIS / renta fija | Lager como **kapitalindkomst** (tipo marginal configurable, 37 % por defecto). |
| Pérdidas en acciones cotizadas | Compensan ganancias y dividendos; el sobrante se **arrastra** automáticamente a años siguientes. |
| Aktiesparekonto | **17 %** sobre el rendimiento anual de la cuenta; pérdidas arrastradas dentro de la cuenta. |
| Pensión | **PAL 15,3 %** sobre el rendimiento anual. |
| Dividendos | Aktieindkomst. Crédito por retención extranjera hasta el **15 %** del convenio (configurable); DK 27 %. Muestra lo reclamable al país de origen. |

El **impuesto de la venta inmediata** es el incremento real de impuesto sobre lo ya generado en el año (ventas,
dividendos, lager) y se reparte entre posiciones de forma que la suma cuadre con el total. Una posición en pérdidas
puede mostrar **ahorro fiscal** porque compensa las ganancias de otras.

Planificación del año: **margen que queda al 27 %**, plusvalía latente, impuesto si vendes todo y pérdidas latentes
que podrías realizar para compensar.

> Es una estimación orientativa, no asesoramiento fiscal. Los brokers daneses informan a Skattestyrelsen; con brokers
> extranjeros tienes que declararlo tú. Revisa siempre tu årsopgørelse en skat.dk.

Configura en **⚙ Ajustes → Brokers y cuentas** el tipo de cada cuenta (normal / aktiesparekonto / pensión) y su
comisión, y en **Ajustes del ticker** el tratamiento fiscal (acción, ETF ABIS, fondo de kapitalindkomst).

### Dividendos
Registro con retención en origen, resumen de 12 meses, rentabilidad por dividendo y *yield on cost*, totales por año.

### Análisis
- **Distribución** por posición, broker, divisa, sector o tipo de cuenta.
- **Evolución** del valor de mercado frente al capital invertido (desde la primera compra, con cursor y tabla).
- **Rebalanceo** hacia pesos objetivo: completo (con impuesto estimado de las ventas) o solo con una nueva aportación.
- **Alertas de precio** (notificación) mientras la app está abierta.

### Libro de operaciones (iCloud)
Todas tus compras, ventas y dividendos pueden vivir en **un único CSV** guardado en iCloud Drive (o Google Drive,
Dropbox…), editable con Numbers o Excel. Es la fuente de verdad: al cargarlo **sustituye** las operaciones de la app.

```csv
tipo;ticker;acciones;importe;fecha;broker;retencion;divisa;cambio_dkk;notas
compra;NOVO-B.CO;50;25000;2022-03-10;Saxo;;;;
venta;AAPL;5;1100;10/02/2025;Saxo;;;;
dividendo;AAPL;;7,50;15/05/2025;Saxo;1,13;USD;;
```

- `importe`: compra = coste total con comisiones · venta = importe neto recibido · dividendo = bruto.
- `retencion` y `divisa` solo para dividendos; `cambio_dkk` (opcional) fuerza el tipo de cambio de esa operación.
- Fechas `AAAA-MM-DD` o `DD/MM/AAAA`; decimales con coma o punto; separador `;` o `,`; líneas con `#` = comentarios.
- Plantilla vacía: [`plantillas/operaciones.csv`](plantillas/operaciones.csv).

En la app: **⚙ Ajustes → Libro de operaciones → Cargar libro** (en iPhone/iPad elige el fichero en *iCloud Drive*).
Después, la barra de la Cartera muestra el libro cargado y un botón **Recargar** para leer la última versión.
En Chrome/Edge de escritorio, **Vincular fichero** lo recarga solo cada vez que cambia.
Si añades operaciones desde la app, **Exportar libro** genera el CSV actualizado con el mismo nombre para guardarlo en iCloud;
la app avisa antes de recargar si hay cambios sin exportar. Los errores se indican por número de línea.

### Datos
- **Importar extractos de broker** (CSV): detecta columnas en inglés, español y danés. Probado con ficheros
  de ejemplo con el formato de **DEGIRO** (Transactions), **Nordnet** (UTF-16, tabuladores) e
  **Interactive Brokers** (Activity Statement); otros brokers (p. ej. Saxo exportado a CSV) suelen funcionar.
  Antes de importar se revisa el ticker de cada valor (se autocompleta por ISIN) y no se duplican movimientos ya importados.
- **Sincronización** entre dispositivos en un **Gist secreto de GitHub**, cifrado en el navegador
  (PBKDF2 + AES-256-GCM). Necesita un token de GitHub con permiso `gist`.
- Copia JSON, copia **cifrada**, exportación CSV, restauración.

## Cotizaciones

| Proveedor | Cobertura | Necesita |
|---|---|---|
| **Yahoo Finance** (recomendado) | Global (`NOVO-B.CO`, `AAPL`, `VUSA.L`, `SAN.MC`…), históricos, tipos de cambio y buscador | Tu propio proxy CORS gratuito |
| **Finnhub** | EE. UU. en el plan gratuito, sin históricos ni cambio de divisa | API key gratuita |

Los **históricos** (Yahoo) se usan para el tipo de cambio de cada operación, el valor a 31/12 (lager) y la evolución.

### Desplegar el proxy de Yahoo (Cloudflare Workers, gratis)

```bash
npx wrangler login
npx wrangler deploy worker/yahoo-proxy.js --name pm-yahoo-proxy --compatibility-date 2024-01-01
npx wrangler secret put ALLOWED_ORIGIN   # opcional: p. ej. https://<usuario>.github.io
```

Pega la URL (`https://pm-yahoo-proxy.<cuenta>.workers.dev`) en Ajustes. Si ya lo desplegaste con la versión anterior,
**vuelve a desplegarlo**: ahora también permite la búsqueda de tickers (`/v1/finance/search`).

## Ejecutar en local

```bash
npm start   # http://localhost:5173
npm test    # tests de fiscalidad, XIRR, CSV e importadores
```

Sin compilación ni dependencias: HTML + CSS + JavaScript (módulos ES).

## Publicar

`.github/workflows/pages.yml` ejecuta los tests y publica en **GitHub Pages** con cada push a `main`
(*Settings → Pages → Source: GitHub Actions*). Luego abre la URL en el móvil y «Añadir a pantalla de inicio».

## Estructura

```
js/ledger.js        operaciones → pools fiscales, coste medio en DKK
js/tax-dk.js        reglas danesas: informe anual, venta simulada, arrastres
js/portfolio.js     cálculo de la cartera (posiciones, neto, XIRR, distribución, evolución)
js/prices.js        cotizaciones, históricos y búsqueda (Yahoo / Finnhub)
js/importers.js     extractos de brokers
js/sync.js          cifrado y Gist
js/store.js         persistencia local
js/ui/*             vistas y gráficos
worker/yahoo-proxy.js  proxy CORS (Cloudflare Workers)
tests/              tests (node --test)
```

## Limitaciones conocidas
- Las alertas solo se comprueban con la app abierta (una PWA sin servidor no puede hacer push en segundo plano).
- Los importes de la venta simulada no incluyen otros ingresos que no hayas indicado
  (usa «Otra aktieindkomst este año» en Ajustes).
- No modela: acciones no cotizadas, derivados, el crédito del 27 % por aktieindkomst negativa ajena a
  valores cotizados, ni el traspaso de pérdidas entre cónyuges.
