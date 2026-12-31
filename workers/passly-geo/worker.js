/**
 * Passly — passly-geo  (ruta: passly.cloud-nx.com/api/geo)
 * Fase 1A: endurecido.
 *
 * Qué hace: devuelve IP, ciudad, región y país del que llama, leídos de
 * las cabeceras nativas de Cloudflare (nunca GPS). Passly lo usa para el
 * registro de inicios de sesión y la auditoría de credenciales.
 *
 * Cambios de seguridad (Fase 1A):
 *   - Requiere Firebase ID token (Authorization: Bearer <token>) verificado
 *     con RS256, aud, iss, exp, sub y refresco de llaves si cambia el kid.
 *   - Solo acepta el origen https://passly.cloud-nx.com (se quitó localhost).
 *   - Límite de peticiones por usuario y por IP. OJO: es un límite EN
 *     MEMORIA POR INSTANCIA del Worker (sin KV ni Durable Objects). Frena
 *     ráfagas desde un mismo lugar, pero NO es un límite global perfecto:
 *     Cloudflare puede repartir peticiones entre varias instancias.
 *   - Errores 500 genéricos: nunca se devuelve el mensaje interno.
 *
 * Variables en Cloudflare (Settings > Variables and Secrets), solo nombres:
 *   FIREBASE_PROJECT_ID  (texto, p. ej. el id del proyecto Firebase)
 *   ADMIN_UID            (opcional; si falta se usa el valor por defecto)
 */
const DEFAULT_ADMIN_UID = 'x4XlJ47x3Kbck9eSM6TQKCmU3zj2';
const ALLOWED_ORIGIN = 'https://passly.cloud-nx.com';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const JWKS_TTL_MS = 6 * 3600 * 1000;
const JWKS_FORCE_MIN_MS = 60 * 1000;
const MAX_BODY = 2048;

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

export default {
  async fetch(request, env) {
    try {
      if (request.method === 'OPTIONS') return preflight(request);
      if (request.method !== 'POST') return json({ ok: false, error: 'Solo POST' }, 405);
      if (!originAllowed(request)) return json({ ok: false, error: 'Origen no permitido' }, 403);
      const ip = clientIp(request);
      if (rateLimited('ip:' + ip, 60, 60 * 1000)) return json({ ok: false, error: 'Demasiadas peticiones' }, 429);
      const len = Number(request.headers.get('Content-Length') || 0);
      if (len > MAX_BODY) return json({ ok: false, error: 'Petición demasiado grande' }, 413);

      const caller = await verifyIdToken(bearer(request), env);
      if (!caller) return json({ ok: false, error: 'No autorizado' }, 401);
      if (caller.sub !== adminUid(env) && rateLimited('uid:' + caller.sub, 20, 60 * 1000)) {
        return json({ ok: false, error: 'Demasiadas peticiones' }, 429);
      }

      const cf = request.cf || {};
      return json({
        ip: ip === 'sin-ip' ? 'desconocida' : ip,
        city: String(cf.city || 'Desconocida').slice(0, 80),
        region: String(cf.region || 'Desconocida').slice(0, 80),
        country: String(cf.country || '').slice(0, 8),
      });
    } catch (e) {
      console.error('passly-geo', e && e.message);
      return json({ ok: false, error: 'Error interno' }, 500);
    }
  },
};
