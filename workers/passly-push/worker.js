/**
 * Passly — passly-push  (ruta: passly.cloud-nx.com/api/send-push)
 * Fase 1A: endurecido.
 *
 * Admin:   POST { uid, title, body }  → push al cliente uid (texto del admin).
 * Cliente: POST { eventType, refId }  → push SOLO al admin. El título y el
 *          texto los arma el Worker con una lista fija de eventos y los
 *          datos de la solicitud guardada en Firestore (requests o
 *          subscription_requests/{refId}), que debe ser del mismo cliente
 *          y reciente. El cliente ya no puede mandar texto libre.
 *
 * Seguridad: RS256 + aud + iss + exp + sub, refresco de llaves si cambia
 * el kid, origen único, validación de uid/refId, límite por usuario e IP
 * (EN MEMORIA POR INSTANCIA: no es un límite global perfecto), errores
 * genéricos (nunca se devuelve el mensaje interno).
 *
 * Secretos en Cloudflare (solo nombres):
 *   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
 *   ADMIN_UID (opcional)
 */
const DEFAULT_ADMIN_UID = 'x4XlJ47x3Kbck9eSM6TQKCmU3zj2';
const ALLOWED_ORIGIN = 'https://passly.cloud-nx.com';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const JWKS_TTL_MS = 6 * 3600 * 1000;
const JWKS_FORCE_MIN_MS = 60 * 1000;
const MAX_BODY = 4096;
const UID_RE = /^[A-Za-z0-9]{1,128}$/;
const REF_RE = /^[A-Za-z0-9]{1,64}$/;
const REF_MAX_AGE_MS = 15 * 60 * 1000;
/* Eventos que un cliente puede avisar al admin. */
const CLIENT_EVENTS = {
  ticket:          { col: 'requests',              type: 'ticket',  label: 'Ticket de soporte',          tsField: 'createdAt' },
  payment:         { col: 'requests',              type: 'payment', label: 'Pago reportado por revisar', tsField: 'createdAt' },
  service_request: { col: 'subscription_requests', type: 'add',     label: 'Solicitud de servicio',      tsField: 'createdAtMs' },
  cancel_request:  { col: 'subscription_requests', type: 'cancel',  label: 'Solicitud de baja',          tsField: 'createdAtMs' },
};
/* ---------- utilidades comunes (copiadas igual en los 4 Workers) ---------- */
let jwksCache = null, jwksAt = 0, jwksForcedAt = 0;
function adminUid(env) { return (env && env.ADMIN_UID) || DEFAULT_ADMIN_UID; }
function b64urlDecode(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}
function decodeJsonPart(part) {
  try { return JSON.parse(new TextDecoder().decode(b64urlDecode(part))); } catch (e) { return null; }
}
async function loadJwks(force) {
  const now = Date.now();
  if (jwksCache && !force && now - jwksAt < JWKS_TTL_MS) return jwksCache;
  if (jwksCache && force && now - jwksForcedAt < JWKS_FORCE_MIN_MS) return jwksCache;
  if (force) jwksForcedAt = now;
  const r = await fetch(JWKS_URL);
  if (!r.ok) throw new Error('jwks_unavailable');
  const j = await r.json();
  if (!j || !Array.isArray(j.keys)) throw new Error('jwks_invalid');
  jwksCache = j; jwksAt = now;
  return j;
}
async function verifyIdToken(idToken, env) {
  if (typeof idToken !== 'string' || !idToken || idToken.length > 4096) return null;
  const project = env && env.FIREBASE_PROJECT_ID;
  if (!project) return null;
  const p = idToken.split('.');
  if (p.length !== 3) return null;
  const header = decodeJsonPart(p[0]), payload = decodeJsonPart(p[1]);
  if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
  let jwks = await loadJwks(false);
  let kd = jwks.keys.find((k) => k.kid === header.kid);
  if (!kd) { jwks = await loadJwks(true); kd = jwks.keys.find((k) => k.kid === header.kid); }
  if (!kd) return null;
  let sig;
  try { sig = b64urlDecode(p[2]); } catch (e) { return null; }
  const key = await crypto.subtle.importKey('jwk', kd, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, new TextEncoder().encode(p[0] + '.' + p[1]));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== project) return null;
  if (payload.iss !== 'https://securetoken.google.com/' + project) return null;
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
  if (typeof payload.iat === 'number' && payload.iat > now + 300) return null;
  if (typeof payload.auth_time === 'number' && payload.auth_time > now + 300) return null;
  return payload;
}
/* Límite por instancia (memoria del isolate). No es global. */
const RL = new Map();
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  let e = RL.get(key);
  if (!e || now - e.start > windowMs) { e = { start: now, count: 0 }; RL.set(key, e); }
  e.count++;
  if (RL.size > 5000) { for (const [k, v] of RL) { if (now - v.start > windowMs) RL.delete(k); } }
  return e.count > limit;
}
function headers(extra) {
  return Object.assign({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Vary': 'Origin',
  }, extra || {});
}
function json(obj, status) { return new Response(JSON.stringify(obj), { status: status || 200, headers: headers() }); }
function originAllowed(request) {
  const o = request.headers.get('Origin');
  return !o || o === ALLOWED_ORIGIN;
}
function preflight(request) {
  if (!originAllowed(request)) return new Response(null, { status: 403, headers: headers() });
  return new Response(null, { status: 204, headers: headers({
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '600',
  }) });
}
function bearer(request) {
  const a = request.headers.get('Authorization') || '';
  return a.startsWith('Bearer ') ? a.slice(7).trim() : '';
}
function clientIp(request) { return request.headers.get('CF-Connecting-IP') || 'sin-ip'; }
/* -------------------------------------------------------------------------- */

/* ---------- cuenta de servicio (Google OAuth) ---------- */
function b64urlEncode(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function signJwt(payload, privateKeyPem) {
  const pem = String(privateKeyPem || '').replace(/\\n/g, '\n')
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s/g, '');
  const keyData = b64urlDecode(pem);
  const key = await crypto.subtle.importKey('pkcs8', keyData, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const header = b64urlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(header + '.' + body));
  return header + '.' + body + '.' + b64urlEncode(sig);
}
let accessCache = null, accessExp = 0;
async function getAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (accessCache && now < accessExp - 120) return accessCache;
  const jwt = await signJwt({
    iss: env.FIREBASE_CLIENT_EMAIL,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  }, env.FIREBASE_PRIVATE_KEY);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + jwt,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error('access_token_failed');
  accessCache = data.access_token; accessExp = now + 3600;
  return accessCache;
}
function fsValue(f) {
  if (!f || typeof f !== 'object') return undefined;
  if ('stringValue' in f) return f.stringValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('doubleValue' in f) return Number(f.doubleValue);
  if ('booleanValue' in f) return !!f.booleanValue;
  if ('timestampValue' in f) return Date.parse(f.timestampValue);
  return undefined;
}
function cleanLine(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S*/gi, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function money(n) {
  const x = Number(n);
  if (!Number.isFinite(x) || x <= 0) return '';
  return '$' + x.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
/* Arma el aviso al admin desde la solicitud guardada (no del cliente). */
async function buildClientEvent(env, accessToken, caller, eventType, refId) {
  const ev = CLIENT_EVENTS[eventType];
  const url = 'https://firestore.googleapis.com/v1/projects/' + env.FIREBASE_PROJECT_ID +
    '/databases/(default)/documents/' + ev.col + '/' + encodeURIComponent(refId);
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + accessToken } });
  if (!r.ok) return { error: 'Solicitud no encontrada', status: 404 };
  const doc = await r.json().catch(() => null);
  const f = (doc && doc.fields) || {};
  if (fsValue(f.uid) !== caller.sub) return { error: 'La solicitud no es tuya', status: 403 };
  if (fsValue(f.type) !== ev.type) return { error: 'Tipo de solicitud distinto', status: 400 };
  const ts = Number(fsValue(f[ev.tsField]) || 0);
  if (!ts || Math.abs(Date.now() - ts) > REF_MAX_AGE_MS) return { error: 'Solicitud vencida para aviso', status: 400 };
  const who = cleanLine(fsValue(f.clientName), 60) || cleanLine(caller.email, 80) || 'Cliente';
  let detail = '';
  if (eventType === 'ticket') detail = cleanLine(fsValue(f.category), 60);
  else if (eventType === 'payment') detail = [cleanLine(fsValue(f.method), 40), money(fsValue(f.amount))].filter(Boolean).join(' · ');
  else detail = cleanLine(fsValue(f.platformName), 60);
  return {
    title: 'Passly: nueva solicitud',
    body: [ev.label, who, detail].filter(Boolean).join(' · ').slice(0, 300),
  };
}
/* Evita avisos repetidos del mismo refId (por instancia). */
const SEEN_REFS = new Map();
function alreadySent(key) {
  const now = Date.now();
  if (SEEN_REFS.size > 2000) { for (const [k, t] of SEEN_REFS) { if (now - t > REF_MAX_AGE_MS) SEEN_REFS.delete(k); } }
  if (SEEN_REFS.has(key) && now - SEEN_REFS.get(key) < REF_MAX_AGE_MS) return true;
  SEEN_REFS.set(key, now);
  return false;
}

export default {
  async fetch(request, env) {
    try {
      if (request.method === 'OPTIONS') return preflight(request);
      if (request.method !== 'POST') return json({ ok: false, error: 'Solo POST' }, 405);
      if (!originAllowed(request)) return json({ ok: false, error: 'Origen no permitido' }, 403);
      const ip = clientIp(request);
      if (rateLimited('ip:' + ip, 120, 10 * 60 * 1000)) return json({ ok: false, error: 'Demasiadas peticiones' }, 429);
      const raw = await request.text();
      if (raw.length > MAX_BODY) return json({ ok: false, error: 'Petición demasiado grande' }, 413);

      const caller = await verifyIdToken(bearer(request), env);
      if (!caller) return json({ ok: false, error: 'No autorizado' }, 401);
      const ADMIN = adminUid(env);
      const isAdmin = caller.sub === ADMIN;
      if (rateLimited('uid:' + caller.sub, isAdmin ? 300 : 10, 10 * 60 * 1000)) {
        return json({ ok: false, error: 'Demasiadas peticiones' }, 429);
      }
      let reqBody;
      try { reqBody = JSON.parse(raw || '{}'); } catch (e) { return json({ ok: false, error: 'JSON inválido' }, 400); }
      if (!reqBody || typeof reqBody !== 'object' || Array.isArray(reqBody)) return json({ ok: false, error: 'JSON inválido' }, 400);

      let uid, title, body, dedupeKey = '';
      let clientEvent = null;
      if (isAdmin) {
        uid = String(reqBody.uid || '');
        title = String(reqBody.title || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
        body = String(reqBody.body || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
        if (!UID_RE.test(uid) || !title) return json({ ok: false, error: 'Faltan uid y title válidos' }, 400);
      } else {
        /* Cliente: destino SIEMPRE el admin; sin texto libre. */
        const eventType = String(reqBody.eventType || '');
        const refId = String(reqBody.refId || '');
        if (!CLIENT_EVENTS[eventType]) return json({ ok: false, error: 'eventType inválido' }, 400);
        if (!REF_RE.test(refId)) return json({ ok: false, error: 'refId inválido' }, 400);
        if (reqBody.uid && String(reqBody.uid) !== ADMIN) return json({ ok: false, error: 'Un cliente solo puede avisar al administrador' }, 403);
        uid = ADMIN;
        clientEvent = { eventType, refId };
        dedupeKey = caller.sub + ':' + eventType + ':' + refId;
      }

      if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
        return json({ ok: false, error: 'Push no configurado' }, 503);
      }
      const accessToken = await getAccessToken(env);
      const project = env.FIREBASE_PROJECT_ID;

      if (clientEvent) {
        const built = await buildClientEvent(env, accessToken, caller, clientEvent.eventType, clientEvent.refId);
        if (built.error) return json({ ok: false, error: built.error }, built.status);
        if (alreadySent(dedupeKey)) return json({ ok: true, duplicate: true, sent: 0 });
        title = built.title; body = built.body;
      }

      const listRes = await fetch(
        'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents/fcmTokens/' + encodeURIComponent(uid) + '/devices',
        { headers: { Authorization: 'Bearer ' + accessToken } });
      if (!listRes.ok) return json({ ok: false, error: 'El destinatario no tiene token FCM guardado' });
      const list = await listRes.json().catch(() => ({}));
      const devices = (list.documents || []).slice(0, 20).map((d) => ({
        name: d.name,
        token: d.fields && d.fields.token && d.fields.token.stringValue,
      })).filter((d) => d.token && typeof d.name === 'string');
      if (!devices.length) return json({ ok: false, error: 'El destinatario no tiene token FCM guardado' });

      let sent = 0, failed = 0;
      for (const dev of devices) {
        const sendRes = await fetch('https://fcm.googleapis.com/v1/projects/' + project + '/messages:send', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: {
              token: dev.token,
              notification: { title: title, body: body || '' },
              webpush: {
                notification: {
                  title: title, body: body || '',
                  icon: 'https://passly.cloud-nx.com/icon-192.png',
                  badge: 'https://passly.cloud-nx.com/icon-192.png',
                  image: 'https://passly.cloud-nx.com/icon-192.png',
                  vibrate: [200, 100, 200],
                  actions: [
                    { action: 'open', title: 'Ver en Passly' },
                    { action: 'close', title: 'Cerrar' },
                  ],
                  data: { url: 'https://passly.cloud-nx.com/' },
                },
                fcmOptions: { link: 'https://passly.cloud-nx.com/' },
              },
            },
          }),
        });
        const sendData = await sendRes.json().catch(() => ({}));
        if (sendRes.ok) { sent++; continue; }
        failed++;
        /* Token vencido o inválido: borrar ese dispositivo. */
        const msg = JSON.stringify(sendData);
        if ((msg.includes('UNREGISTERED') || msg.includes('INVALID_ARGUMENT')) && dev.name.startsWith('projects/' + project + '/')) {
          await fetch('https://firestore.googleapis.com/v1/' + dev.name, { method: 'DELETE', headers: { Authorization: 'Bearer ' + accessToken } }).catch(() => {});
        }
      }
      return json({ ok: sent > 0, sent: sent, failed: failed, devices: devices.length });
    } catch (e) {
      console.error('passly-push', e && e.message);
      return json({ ok: false, error: 'Error interno' }, 500);
    }
  },
};
