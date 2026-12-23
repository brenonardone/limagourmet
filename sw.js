/* =====================================================================
   Lima Gourmet — Service Worker
   Guarda os arquivos do app em cache para funcionar OFFLINE.
   Estratégia: responde do cache (rápido/offline) e atualiza em segundo
   plano pela rede. Ao publicar uma nova versão, aumente CACHE_VERSION.
   ===================================================================== */
const CACHE_VERSION = 'lima-gourmet-v6';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './fonts/inter.woff2',
  './fonts/fraunces.woff2',
];

// Instala: baixa e guarda todos os arquivos do app
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((c) => c.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

// Ativa: remove caches de versões antigas
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Busca: cache primeiro, atualizando em segundo plano (stale-while-revalidate)
self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Só arquivos do próprio app: chamadas à API do GitHub (sincronização) e
  // qualquer outro endereço externo passam direto pela rede, sem cache.
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE_VERSION).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; })
        .catch(() => null);
      if (cached) { event.waitUntil(network); return cached; }
      const res = await network;
      if (res) return res;
      // Offline e sem cache: para navegação, devolve a página principal
      if (req.mode === 'navigate') return cache.match('./index.html');
      return new Response('', { status: 504, statusText: 'Offline' });
    })
  );
});
