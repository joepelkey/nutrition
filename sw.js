// Network first, saved copy when offline.
// Every file the app needs must be listed here, or it won't open offline.
const FILES = [
  './',
  'styles.css',
  'app.js',
  'db.js',
  'nutrition.js',
  'feedback.js',
  'dom.js',
  'trends.js',
  'barcode.js',
  'scanner.js',
  'sync.js',
  'backup.js',
  'sheet.js',
  'version.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
];
const CACHE = 'nutrition-app';

// Pages opened from the saved copy take all their files from it, so versions never mix.
const offlineClients = new Set();

// 'no-cache' asks the server every time instead of trusting GitHub's 10-minute browser cache.
function fromNetwork(request, seconds) {
  return fetch(request, { cache: 'no-cache', signal: AbortSignal.timeout(seconds * 1000) });
}

// GitHub lets browsers reuse files for 10 minutes without asking, which would skip this file and
// hide an update. This marks what we hand to the page as not reusable.
function notReusable(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, headers });
}

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  return cache.match(request, { ignoreSearch: true });
}

const sameBytes = (a, b) => {
  if (a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  return x.every((byte, i) => byte === y[i]);
};

// Downloads every file, and replaces the saved copy only if all of them arrived.
// Returns true if anything was different.
async function refreshCache() {
  const responses = await Promise.all(FILES.map((file) => fromNetwork(file, 60)));
  if (responses.some((r) => !r.ok)) throw new Error('A file could not be downloaded');
  const bodies = await Promise.all(responses.map((r) => r.clone().arrayBuffer()));
  const cache = await caches.open(CACHE);
  let changed = false;
  for (const [i, file] of FILES.entries()) {
    const old = await cache.match(file);
    if (old && sameBytes(await old.arrayBuffer(), bodies[i])) continue;
    await cache.put(file, responses[i]);
    changed = true;
  }
  return changed;
}

// Refreshes the saved copy and tells an already-open page if there is something new.
async function checkForUpdate(clientId) {
  const changed = await refreshCache().catch(() => false);
  if (changed) (await self.clients.get(clientId))?.postMessage('updated');
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(refreshCache());
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  if (event.data === 'check') event.waitUntil(checkForUpdate(event.source.id));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  const answer = request.mode === 'navigate' ? openPage(event) : loadFile(event);
  event.respondWith(answer.then((response) => (response.ok ? notReusable(response) : response)));
});

async function openPage(event) {
  try {
    const response = await fromNetwork(event.request.url, 4);
    if (!response.ok) throw new Error(response.status);
    event.waitUntil(refreshCache().catch(() => {}));
    return response;
  } catch {
    const saved = await fromCache('./');
    if (!saved) return Response.error();
    offlineClients.add(event.resultingClientId);
    event.waitUntil(checkForUpdate(event.resultingClientId));
    return saved;
  }
}

async function loadFile(event) {
  if (offlineClients.has(event.clientId)) {
    const saved = await fromCache(event.request);
    if (saved) return saved;
  }
  try {
    const response = await fromNetwork(event.request, 8);
    if (!response.ok) throw new Error(response.status);
    return response;
  } catch {
    return (await fromCache(event.request)) ?? Response.error();
  }
}
