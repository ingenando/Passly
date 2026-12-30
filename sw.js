/* Passly - Service Worker combinado.
   Tu sw.js original, tal cual, solo con Firebase Messaging
   agregado arriba para las push en segundo plano.
   Sin el FCM aqui, el push no llegaba: este SW tomaba el
   control y el de Firebase nunca se ejecutaba. */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

var FIREBASE_CONFIG = {
  apiKey: "AIzaSyDTzO8PRSn4v0t5CCoLD3sV9qWGb8ULImo",
  authDomain: "pay-e73e8.firebaseapp.com",
  projectId: "pay-e73e8",
  storageBucket: "pay-e73e8.firebasestorage.app",
  messagingSenderId: "331853869208",
  appId: "1:331853869208:web:c88f136b13ee533bd3a0ed"
};

try {
  firebase.initializeApp(FIREBASE_CONFIG);
  var messaging = firebase.messaging();
  messaging.onBackgroundMessage(function(payload) {
    var n = (payload && payload.notification) || {};
    var title = n.title || 'Passly';
    var options = {
      body: n.body || (payload && payload.data && payload.data.body) || '',
      icon: n.icon || 'icon-192.png',
      badge: n.badge || 'icon-192.png',
      image: n.image || undefined,
      actions: n.actions || [{ action: 'open', title: 'Ver en Passly' }],
      vibrate: n.vibrate || [200, 100, 200],
      data: (payload && payload.data) || { url: 'https://passly.cloud-nx.com/' }
    };
    return self.registration.showNotification(title, options);
  });
  /* Al tocar la notificacion (o el boton "Ver en Passly"), abrir Passly. */
  self.addEventListener('notificationclick', function(event) {
    event.notification.close();
    if (event.action === 'close') return;
    event.waitUntil(
      clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list) {
        for (var i = 0; i < list.length; i++) {
          if (list[i].url.indexOf('passly.cloud-nx.com') !== -1) return list[i].focus();
        }
        return clients.openWindow('https://passly.cloud-nx.com/');
      })
    );
  });
} catch (e) {}

const CACHE_NAME = 'passly-v15-5-2-cachebuster';
const ASSETS = [
  './',
  './index.html',
  './assets/passly.css?v=20261230b',
  './assets/js/01-core.js?v=20261230b',
  './assets/js/02-auth.js?v=20261230b',
  './assets/js/03-clientes.js?v=20261230b',
  './assets/js/04-portal.js?v=20261230b',
  './assets/js/05-correos.js?v=20261230b',
  './assets/js/06-estado.js?v=20261230b',
  './assets/js/07-seguridad.js?v=20261230b',
  './assets/js/08-ajustes.js?v=20261230b',
  './assets/js/09-cobranza.js?v=20261230b',
  './manifest.json',
  './icon-192.png',
  './logo.png'
];

// 1. Instalar y activar de inmediato sin esperar
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS).catch(() => {}))
  );
});

// 2. Borrar cualquier caché vieja y tomar control de la PWA al instante
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// 3. Primero internet; si falla (offline), usa la caché. Ignora peticiones de Firebase.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = e.request.url;
  if (url.includes('googleapis.com') || url.includes('firebase') || url.includes('gstatic.com')) {
    return;
  }

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
