// Показує пуш-сповіщення, коли Moment закритий.
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyBEluWP-2ElBYWH5R_jb-hmfnYk02a_JfY',
  projectId: 'lviv-map-chat',
  messagingSenderId: '940306109194',
  appId: '1:940306109194:web:a4df7fff5350d8142a60f3'
});

// Повідомлення з полем notification Firebase показує сам, окремий обробник не потрібен.
firebase.messaging();
