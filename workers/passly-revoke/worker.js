/**
 * Passly — passly-revoke  (ruta: passly.cloud-nx.com/api/revoke-session)
 * Fase 1A: endurecido.
 *
 * Qué hace:
 *   POST { uid?, sessionId?, allOthers?, currentSessionId? }
 *   Authorization: Bearer <Firebase ID token>
 *
 * Permisos (regla 2.2):
 *   - Admin: puede cerrar sesiones de cualquier usuario (o sus otras sesiones).
 *   - Cliente: SOLO puede cerrar su propia sesión o sus propias otras sesiones
 *     (uid omitido o uid === caller.sub). Intentar cerrar otro uid → 403.
 *
 * Acciones:
 *   - Una sesión: escribe revokedSessions/{uid}__{sessionId}.
 *   - Todas las demás: escribe revokedSessions/{uid}__ALL con exceptSessionId
 *     (si cierra sus propias otras sesiones, conserva la sesión actual).
 *     Si el admin cierra todas las de un cliente, también revoca sus refresh
 *     tokens en Firebase Auth (validSince).
 *
 * Seguridad (Fase 1A): RS256 + aud + iss + exp + sub, refresco de llaves si
 * cambia el kid, origen único, validación estricta de uid/sessionId, límite
 * por usuario e IP (EN MEMORIA POR INSTANCIA: no es límite global perfecto)
 * y errores genéricos.
 *
 * Secretos en Cloudflare (Settings > Variables and Secrets), solo nombres:
 *   FIREBASE_PROJECT_ID    (texto o secreto)
 *   FIREBASE_CLIENT_EMAIL  (FALTA cargar en Cloudflare — secreto)
 *   FIREBASE_PRIVATE_KEY   (FALTA cargar en Cloudflare — secreto)
 *   ADMIN_UID              (opcional)
 */
const DEFAULT_ADMIN_UID = 'x4XlJ47x3Kbck9eSM6TQKCmU3zj2';
const ALLOWED_ORIGIN = 'https://passly.cloud-nx.com';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const JWKS_TTL_MS = 6 * 3600 * 1000;
const JWKS_FORCE_MIN_MS = 60 * 1000;
const MAX_BODY = 2048;
const UID_RE = /^[A-Za-z0-9]{1,128}$/;
const SESS_RE = /^[A-Za-z0-9._-]{1,128}$/;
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
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/firebase',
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
function fsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') fields[k] = { stringValue: v };
    else if (typeof v === 'number') fields[k] = { integerValue: String(Math.round(v)) };
    else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
  }
  return fields;
}
async function writeRevokedDoc(env, accessToken, docId, data) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + env.FIREBASE_PROJECT_ID +
    '/databases/(default)/documents/revokedSessions/' + encodeURIComponent(docId);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: fsFields(data) }),
  });
  if (!res.ok) throw new Error('firestore_write_' + res.status);
}
async function revokeRefreshTokens(env, accessToken, uid) {
  const url = 'https://identitytoolkit.googleapis.com/v1/projects/' + env.FIREBASE_PROJECT_ID + '/accounts:update';
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ localId: uid, validSince: String(Math.floor(Date.now() / 1000)) }),
  });
  return res.ok;
}

export default {
  async fetch(request, env) {
    try {
      if (request.method === 'OPTIONS') return preflight(request);
      if (request.method !== 'POST') return json({ ok: false, error: 'Solo POST' }, 405);
      if (!originAllowed(request)) return json({ ok: false, error: 'Origen no permitido' }, 403);
      const ip = clientIp(request);
      if (rateLimited('ip:' + ip, 60, 10 * 60 * 1000)) return json({ ok: false, error: 'Demasiadas peticiones' }, 429);
      const raw = await request.text();
      if (raw.length > MAX_BODY) return json({ ok: false, error: 'Petición demasiado grande' }, 413);

      const caller = await verifyIdToken(bearer(request), env);
      if (!caller) return json({ ok: false, error: 'No autorizado' }, 401);
      const ADMIN = adminUid(env);
      const isAdmin = caller.sub === ADMIN;
      if (rateLimited('uid:' + caller.sub, isAdmin ? 60 : 10, 10 * 60 * 1000)) {
        return json({ ok: false, error: 'Demasiadas peticiones' }, 429);
      }

      let body;
      try { body = JSON.parse(raw || '{}'); } catch (e) { return json({ ok: false, error: 'JSON inválido' }, 400); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: 'JSON inválido' }, 400);

      const uid = body.uid ? String(body.uid) : caller.sub;
      const sessionId = String(body.sessionId || '');
      const allOthers = !!body.allOthers;
      const currentSessionId = String(body.currentSessionId || '');

      if (!UID_RE.test(uid)) return json({ ok: false, error: 'uid inválido' }, 400);
      if (!isAdmin && uid !== caller.sub) {
        return json({ ok: false, error: 'Solo puedes cerrar tus propias sesiones' }, 403);
      }
      if (!allOthers) {
        if (!SESS_RE.test(sessionId)) return json({ ok: false, error: 'sessionId inválido' }, 400);
      } else if (currentSessionId && !SESS_RE.test(currentSessionId)) {
        return json({ ok: false, error: 'currentSessionId inválido' }, 400);
      }
      /* Nunca cerrar la sesión actual del propio usuario cuando pide una sola. */
      if (!allOthers && uid === caller.sub && currentSessionId && sessionId === currentSessionId) {
        return json({ ok: false, error: 'Esa es tu sesión actual' }, 400);
      }

      if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
        return json({ ok: false, error: 'Servicio de sesiones no configurado' }, 503);
      }
      const accessToken = await getAccessToken(env);
      const now = Date.now();
      let refreshRevoked = false;

      if (allOthers) {
        const keepCurrent = (uid === caller.sub) ? currentSessionId : '';
        await writeRevokedDoc(env, accessToken, uid + '__ALL', {
          uid: uid,
          sessionId: 'ALL',
          exceptSessionId: keepCurrent,
          revokedAt: now,
          revokedBy: caller.sub,
        });
        /* Si se revocan TODAS sin excepción (admin cerrando un cliente, o
           usuario sin currentSessionId), también revocamos refresh tokens. */
        if (!keepCurrent && uid !== ADMIN) {
          refreshRevoked = await revokeRefreshTokens(env, accessToken, uid).catch(() => false);
        }
      } else {
        await writeRevokedDoc(env, accessToken, uid + '__' + sessionId, {
          uid: uid,
          sessionId: sessionId,
          exceptSessionId: '',
          revokedAt: now,
          revokedBy: caller.sub,
        });
      }
      return json({ ok: true, uid: uid, allOthers: allOthers, refreshRevoked: refreshRevoked });
    } catch (e) {
      console.error('passly-revoke', e && e.message);
      return json({ ok: false, error: 'Error interno' }, 500);
    }
  },
};
