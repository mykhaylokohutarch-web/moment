// Сервісний воркер для пуш-сповіщень (Firebase Cloud Messaging).
// Показує сповіщення, коли застосунок закритий або у фоні.
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyBEluWP-2ElBYWH5R_jb-hmfnYk02a_JfY",
  authDomain: "lviv-map-chat.firebaseapp.com",
  databaseURL: "https://lviv-map-chat-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "lviv-map-chat",
  storageBucket: "lviv-map-chat.firebasestorage.app",
  messagingSenderId: "940306109194",
  appId: "1:940306109194:web:a4df7fff5350d8142a60f3"
});

// Сповіщення з полем notification Firebase показує сам, а клік відкриває посилання з fcmOptions.link.
firebase.messaging();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
