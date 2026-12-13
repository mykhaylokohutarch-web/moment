// Надсилає пуш-сповіщення через Firebase Cloud Messaging.
// Версія для Vercel. Ключі беруться зі змінних середовища Vercel: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY.
const admin = require('firebase-admin');
const crypto = require('crypto');

const DB_URL = process.env.FIREBASE_DATABASE_URL || 'https://lviv-map-chat-default-rtdb.europe-west1.firebasedatabase.app';

function init() {
  if (admin.apps.length) return;
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
    }),
    databaseURL: DB_URL,
  });
}

const send = (res, code, obj) => { res.status(code).setHeader('Content-Type', 'application/json'); res.send(JSON.stringify(obj || {})); };
const hashOf = (t) => crypto.createHash('sha1').update(String(t)).digest('hex').slice(0, 24);
const clip = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function previewOf(m) {
  const t = (m && m.type) || 'text';
  if (t === 'image') return '📷 Фото';
  if (t === 'video') return '🎥 Відео';
  if (t === 'audio') return '🎤 Голосове повідомлення';
  if (t === 'file') return '📎 Файл';
  if (t === 'location') return '📍 Локація';
  if (m && m.text) return clip(m.text, 120);
  return 'Нове повідомлення';
}

// Остання свіжа повідомлення від цього користувача (щоб не можна було слати довільний текст чужим іменем)
async function freshOwnMessage(db, path, uid) {
  const snap = await db.ref(path).orderByKey().limitToLast(6).once('value');
  const v = snap.val() || {};
  const keys = Object.keys(v).sort();
  for (let i = keys.length - 1; i >= 0; i--) {
    const m = v[keys[i]];
    if (m && m.senderId === uid && Date.now() - (m.timestamp || 0) < 45000) return { key: keys[i], msg: m };
  }
  return null;
}

async function sendTo(db, recipients, notif, link, ttl = '86400') {
  const items = [];
  for (const rid of recipients) {
    // Повага до перемикача «Сповіщення» в налаштуваннях застосунку
    try { const pref = (await db.ref(`pushPrefs/${rid}/enabled`).once('value')).val(); if (pref === false) continue; } catch (_) {}
    const s = await db.ref(`pushTokens/${rid}`).once('value');
    const v = s.val() || {};
    Object.keys(v).forEach((h) => { if (v[h] && v[h].t) items.push({ rid, h, t: v[h].t }); });
  }
  if (!items.length) return { sent: 0 };
  let sent = 0;
  for (let i = 0; i < items.length; i += 500) {
    const chunk = items.slice(i, i + 500);
    const res = await admin.messaging().sendEachForMulticast({
      tokens: chunk.map((x) => x.t),
      notification: { title: notif.title, body: notif.body },
      android: { priority: 'high' },
      webpush: { headers: { Urgency: 'high', TTL: ttl }, notification: { icon: '/icon-512.png', badge: '/icon-512.png' }, fcmOptions: { link } },
      data: { url: link },
    });
    sent += res.successCount;
    await Promise.all(res.responses.map((r, idx) => {
      const code = r.error && r.error.code;
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
        return db.ref(`pushTokens/${chunk[idx].rid}/${chunk[idx].h}`).remove().catch(() => {});
      }
      return null;
    }));
  }
  return { sent };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (_) { return send(res, 400, { error: 'json' }); } }
  body = body || {};
  try {
    init();
    const decoded = await admin.auth().verifyIdToken(String(body.idToken || ''));
    const uid = decoded.uid;
    const db = admin.database();
    const site = 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
    const action = body.action;

    if (action === 'register') {
      if (!body.token) return send(res, 400, { error: 'token' });
      await db.ref(`pushTokens/${uid}/${hashOf(body.token)}`).set({ t: String(body.token), ts: Date.now() });
      return send(res, 200, { ok: true });
    }
    if (action === 'unregister') {
      if (body.token) await db.ref(`pushTokens/${uid}/${hashOf(body.token)}`).remove();
      return send(res, 200, { ok: true });
    }
    if (action !== 'notify') return send(res, 400, { error: 'action' });

    const nameOf = async (id, fallback) => {
      try { const n = (await db.ref(`profiles/${id}/name`).once('value')).val(); return n || fallback || 'Moment'; } catch (_) { return fallback || 'Moment'; }
    };

    if (body.kind === 'dm') {
      const parts = String(body.convId || '').split('__');
      if (parts.length !== 2 || !parts.includes(uid)) return send(res, 403, { error: 'forbidden' });
      const other = parts.find((x) => x !== uid);
      const fresh = await freshOwnMessage(db, `dms/${body.convId}`, uid);
      if (!fresh) return send(res, 200, { skipped: 'no-fresh-message' });
      const mark = db.ref(`pushMeta/${body.convId}/${uid}`);
      if ((await mark.once('value')).val() === fresh.key) return send(res, 200, { skipped: 'dup' });
      await mark.set(fresh.key);
      const title = await nameOf(uid, fresh.msg.senderName);
      return send(res, 200, await sendTo(db, [other], { title: clip(title, 60), body: previewOf(fresh.msg) }, site));
    }

    if (body.kind === 'group') {
      const gid = String(body.gid || '');
      const meta = (await db.ref(`groupsMeta/${gid}`).once('value')).val();
      if (!meta || !meta.members || !meta.members[uid]) return send(res, 403, { error: 'forbidden' });
      const fresh = await freshOwnMessage(db, `groups/${gid}`, uid);
      if (!fresh) return send(res, 200, { skipped: 'no-fresh-message' });
      const mark = db.ref(`pushMeta/${gid}/${uid}`);
      if ((await mark.once('value')).val() === fresh.key) return send(res, 200, { skipped: 'dup' });
      await mark.set(fresh.key);
      const who = await nameOf(uid, fresh.msg.senderName);
      const others = Object.keys(meta.members).filter((x) => x !== uid);
      return send(res, 200, await sendTo(db, others, { title: clip(meta.name || 'Група', 60), body: clip(`${who}: ${previewOf(fresh.msg)}`, 140) }, site));
    }

    if (body.kind === 'call') {
      const id = String(body.callId || '');
      if (!/^c_[a-z0-9]+$/.test(id)) return send(res, 400, { error: 'call' });
      const call = (await db.ref(`calls/${id}`).once('value')).val();
      if (!call || call.from !== uid || call.ended || Date.now() - (call.ts || 0) > 45000) return send(res, 200, { skipped: 'no-call' });
      const mark = db.ref(`pushMeta/call/${id}`);
      if ((await mark.once('value')).val()) return send(res, 200, { skipped: 'dup' });
      await mark.set(true);
      const who = await nameOf(uid, 'Хтось');
      return send(res, 200, await sendTo(db, [call.to], { title: clip(who, 60), body: call.video ? '📹 Вхідний відеодзвінок. Натисніть, щоб відповісти' : '📞 Вхідний дзвінок. Натисніть, щоб відповісти' }, site, '60'));
    }

    if (body.kind === 'follow') {
      const target = String(body.targetId || '');
      if (!target || target === uid) return send(res, 400, { error: 'target' });
      const ok = (await db.ref(`following/${uid}/${target}`).once('value')).val();
      if (!ok) return send(res, 200, { skipped: 'not-following' });
      const mark = db.ref(`pushMeta/follow/${uid}_${target}`);
      const last = (await mark.once('value')).val() || 0;
      if (Date.now() - last < 3600 * 1000) return send(res, 200, { skipped: 'recent' });
      await mark.set(Date.now());
      const who = await nameOf(uid, 'Хтось');
      return send(res, 200, await sendTo(db, [target], { title: 'Moment', body: `${clip(who, 50)} підписався(-лась) на вас` }, site));
    }
    return send(res, 400, { error: 'kind' });
  } catch (e) {
    console.error('push error', e && e.message);
    return send(res, 401, { error: 'auth-or-server', detail: String(e && e.code || e && e.message || '').slice(0, 120) });
  }
};
