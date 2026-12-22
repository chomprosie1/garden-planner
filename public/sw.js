// The app's service worker: it opens offline, and (where the browser allows,
// for an installed app) checks the forecast now and then and warns of frost,
// once a week says what there is to do, and reminds about sun cream when the UV is high.
// Plain JavaScript, served as it is from public/.

const APP = 'garden-planner-app-v1';
const STATE = 'garden-planner-state';
/** What the app last said to watch for: where the garden is, and what's tender and outside. */
const SNAPSHOT = 'reminder.json';
/** Files kept for offline use, at most: older ones from past versions go first. */
const MAX_FILES = 150;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== APP && name !== STATE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

async function keep(cache, request, response) {
  await cache.put(request, response);
  const keys = await cache.keys();
  const excess = keys.length - MAX_FILES;
  if (excess <= 0) return;
  // Evict seasonal photos before core app shell, scripts, styles, or fonts.
  const photos = keys.filter((k) => k.url.includes('/seasons/'));
  const others = keys.filter((k) => !k.url.includes('/seasons/') && k.url !== self.registration.scope);
  for (const old of [...photos, ...others].slice(0, excess)) await cache.delete(old);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // The weather and place searches go straight to the network.
  if (url.origin !== self.location.origin) return;
  const scope = self.registration.scope;

  if (request.mode === 'navigate') {
    // The page: the newest when online, the last one kept when not.
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP);
        try {
          const fresh = await fetch(request);
          if (fresh.ok) await cache.put(scope, fresh.clone());
          return fresh;
        } catch {
          return (await cache.match(scope)) || Response.error();
        }
      })(),
    );
    return;
  }

  // Everything else (scripts, styles, photos of the seasons, plant lists): the kept copy at once, refreshed behind.
  event.respondWith(
    (async () => {
      const cache = await caches.open(APP);
      const kept = await cache.match(request);
      const fresh = fetch(request)
        .then(async (response) => {
          if (response.ok) await keep(cache, request, response.clone());
          return response;
        })
        .catch(() => kept || Response.error());
      return kept || fresh;
    })(),
  );
});

// The first time the app opens, it hands over what it loaded before this was running, to keep for offline.
self.addEventListener('message', (event) => {
  const keepList = event.data && event.data.keep;
  if (!Array.isArray(keepList)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP);
      for (const url of keepList.slice(0, MAX_FILES)) {
        if (typeof url !== 'string' || !url.startsWith(self.location.origin)) continue;
        // The page is kept under the app's address, as the fetch handler looks for it.
        const key = url === self.registration.scope || url === self.registration.scope + 'index.html' ? self.registration.scope : url;
        if (await cache.match(key)) continue;
        try {
          const response = await fetch(url);
          if (response.ok) await cache.put(key, response);
        } catch {
          // offline already: it's kept next time
        }
      }
    })(),
  );
});

// ---------- Reminders ----------

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

async function fetchJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) return null;
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function frostCheck() {
  const state = await caches.open(STATE);
  const saved = await state.match(SNAPSHOT);
  if (!saved) return;
  const snap = await saved.json();
  if (!snap.on || !Array.isArray(snap.items) || !snap.items.length) return;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${snap.lat}&longitude=${snap.lon}&daily=temperature_2m_min&timezone=Europe%2FLondon&forecast_days=3`;
  const reply = await fetchJson(url);
  if (!reply) return;
  const days = reply?.daily?.time || [];
  const mins = reply?.daily?.temperature_2m_min || [];
  for (let i = 0; i < days.length; i++) {
    const min = mins[i];
    if (typeof min !== 'number') continue;
    // Outside, a ground frost will do; under glass, only a real frost once its night warmth is added.
    const atRisk = snap.items.filter((it) => (it.nightGain > 0 ? min + it.nightGain <= 1 : min <= 3));
    if (!atRisk.length) continue;
    const told = `told-${days[i]}`;
    if (await state.match(told)) continue;
    await state.put(told, new Response('1'));
    const names = [...new Set(atRisk.map((a) => a.name))];
    const day = DAYS[new Date(`${days[i]}T12:00:00Z`).getUTCDay()];
    await self.registration.showNotification(min <= 1 ? 'Frost likely' : 'A ground frost is possible', {
      body: `About ${Math.round(min)} °C early on ${day}. At risk: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.`,
      icon: 'icons/icon-192.png',
      tag: `frost-${days[i]}`,
      data: { url: './#/today/reminder' },
    });
    return;
  }
}

/** The date as YYYY-MM-DD, here. */
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Once a week, in the daytime: the jobs the app worked out for this week, if there are any. */
async function weekCheck() {
  const now = new Date();
  if (now.getHours() < 8 || now.getHours() >= 20) return;
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const week = iso(monday);
  const state = await caches.open(STATE);
  const saved = await state.match(SNAPSHOT);
  if (!saved) return;
  const snap = await saved.json();
  const nudge = Array.isArray(snap.weeks) && snap.weeks.find((w) => w.week === week);
  if (!nudge) return;
  // On the day you chose, or the first check after it. Weeks run from Monday.
  const fromMonday = (day) => (day + 6) % 7;
  if (fromMonday(now.getDay()) < fromMonday(snap.day ?? 1)) return;
  const told = `told-week-${week}`;
  if (await state.match(told)) return;
  await state.put(told, new Response('1'));
  await self.registration.showNotification(nudge.title, { body: nudge.body, icon: 'icons/icon-192.png', tag: 'week', data: { url: './#/today/reminder' } });
}

/** On a morning from April to September when the forecast's UV is high (6 or more): sun cream and a hat. Once a day. */
async function uvCheck() {
  const now = new Date();
  const month = now.getMonth() + 1;
  if (month < 4 || month > 9 || now.getHours() < 7 || now.getHours() >= 14) return;
  const state = await caches.open(STATE);
  const saved = await state.match(SNAPSHOT);
  if (!saved) return;
  const snap = await saved.json();
  if (!snap.uv) return;
  const today = iso(now);
  const told = `told-uv-${today}`;
  if (await state.match(told)) return;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${snap.lat}&longitude=${snap.lon}&daily=uv_index_max&timezone=Europe%2FLondon&forecast_days=1`;
  const reply = await fetchJson(url);
  const uv = reply && reply.daily && reply.daily.uv_index_max && reply.daily.uv_index_max[0];
  if (typeof uv !== 'number' || Math.round(uv) < 6) return;
  await state.put(told, new Response('1'));
  const level = Math.round(uv);
  await self.registration.showNotification(level >= 8 ? 'UV very high today' : 'UV high today', {
    body: `Up to ${level} around midday. ${level >= 8 ? 'Factor 50' : 'Factor 30+'}, a hat, and shade from 11 to 3.`,
    icon: 'icons/icon-192.png',
    tag: `uv-${today}`,
    data: { url: './#/today/reminder' },
  });
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'frost-check') event.waitUntil(Promise.all([frostCheck().catch(() => undefined), weekCheck().catch(() => undefined), uvCheck().catch(() => undefined)]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || './', self.registration.scope).href;
  event.waitUntil(
    (async () => {
      for (const c of await self.clients.matchAll({ type: 'window' })) {
        if (c.url.startsWith(self.registration.scope)) {
          await c.focus();
          return c.navigate(target);
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});
