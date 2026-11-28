/* Passly - Firebase Cloud Messaging service worker.
   Va en la raiz del sitio, junto a index.html.
   Solo muestra notificaciones push en segundo plano. */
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

firebase.initializeApp(FIREBASE_CONFIG);
var messaging = firebase.messaging();
messaging.onBackgroundMessage(function(payload) {
  var n = (payload && payload.notification) || {};
  var title = n.title || 'Passly';
  var options = {
    body: n.body || (payload && payload.data && payload.data.body) || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: (payload && payload.data) || {}
  };
  return self.registration.showNotification(title, options);
});
