/**
 * Proxy CORS mínimo para Yahoo Finance (Cloudflare Workers, plan gratuito).
 *
 * Solo reenvía GET /v8/finance/chart/<SYMBOL> (cotizaciones e históricos) y
 * /v1/finance/search (búsqueda de tickers) a query1.finance.yahoo.com y añade
 * cabeceras CORS. Respuestas cacheadas 60 s en el edge.
 *
 * Despliegue:  npx wrangler deploy worker/yahoo-proxy.js --name pm-yahoo-proxy
 * Opcional: define ALLOWED_ORIGIN (p. ej. https://usuario.github.io) para
 * restringir qué webs pueden usar tu proxy.
 */
export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const allowed = env.ALLOWED_ORIGIN || '*';
    const cors = {
      'Access-Control-Allow-Origin': allowed === '*' ? '*' : allowed,
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });
    if (allowed !== '*' && origin && origin !== allowed) {
      return new Response('Forbidden', { status: 403, headers: cors });
    }

    const url = new URL(request.url);
    if (!/^\/v8\/finance\/chart\/[^/]+$/.test(url.pathname) && url.pathname !== '/v1/finance/search') {
      return new Response('Not found', { status: 404, headers: cors });
    }

    const upstream = new URL(`https://query1.finance.yahoo.com${url.pathname}`);
    upstream.search = url.search;

    const cache = caches.default;
    const cacheKey = new Request(upstream.toString());
    let res = await cache.match(cacheKey);
    if (!res) {
      res = await fetch(upstream, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } });
      res = new Response(res.body, res);
      res.headers.set('Cache-Control', 'public, max-age=60');
      if (res.ok) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }
    const out = new Response(res.body, res);
    Object.entries(cors).forEach(([k, v]) => out.headers.set(k, v));
    return out;
  },
};
