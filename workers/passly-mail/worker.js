/**
 * Passly — passly-mail  (ruta: passly.cloud-nx.com/api/send-mail)
 * Fase 1A: endurecido. Los correos son SOLO avisos: nunca llevan
 * contraseñas, login, PIN ni enlaces libres del cliente.
 *
 * POST { tipo, to, variables, dedupeKey, eventType?, refId? }
 *   Authorization: Bearer <Firebase ID token>
 *
 * Quién puede mandar qué:
 *   - Admin: todos los tipos activos (incluida 'invitacion_miembro').
 *   - Cliente:
 *       'registro'        solo a su propio correo (el del token); sin logos
 *                         externos ni enlaces.
 *       'admin_solicitud' destino forzado al correo del admin; el texto lo
 *                         arma el Worker a partir de eventType (lista fija),
 *                         nunca texto libre del cliente.
 *       'invitacion_miembro' → BLOQUEADO para clientes (decisión Fase 1A).
 *   - 'nueva_sesion' sigue PAUSADO (423).
 *
 * Seguridad (Fase 1A): RS256 + aud + iss + exp + sub, refresco de llaves
 * si cambia el kid, origen único, tamaño máximo, límite por usuario e IP
 * (EN MEMORIA POR INSTANCIA: no es un límite global perfecto) y errores
 * genéricos.
 *
 * Variables en Cloudflare (solo nombres, nunca valores en el repo):
 *   FIREBASE_PROJECT_ID  (texto)
 *   RESEND_API_KEY       (DEBE ser tipo Secret cifrado; rotarla en Resend)
 *   ADMIN_UID            (opcional)
 */
const DEFAULT_ADMIN_UID = 'x4XlJ47x3Kbck9eSM6TQKCmU3zj2';
const ALLOWED_ORIGIN = 'https://passly.cloud-nx.com';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const JWKS_TTL_MS = 6 * 3600 * 1000;
const JWKS_FORCE_MIN_MS = 60 * 1000;
const MAX_BODY = 32 * 1024;
const ADMIN_ALERT_EMAIL = 'passly@cloud-nx.com';
const FROM = 'Passly <avisos@mail.cloud-nx.com>';
const REPLY_TO = 'passly@cloud-nx.com';
/* Tipos que un cliente puede disparar. Todo lo demás: solo admin. */
const CLIENT_TYPES = { registro: true, admin_solicitud: true };
/* Eventos de aviso al admin: el texto lo pone el Worker, no el cliente. */
const ADMIN_EVENTS = {
  ticket: 'Ticket de soporte',
  payment: 'Pago reportado por revisar',
  service_request: 'Solicitud de servicio',
  cancel_request: 'Solicitud de baja',
};
const TICKET_CATEGORIES = new Set([
  'Contraseña incorrecta',
  'Límite de pantallas',
  'Problema con mi perfil',
  'Duda con un pago',
  'Otro',
]);
const PAY_METHODS = new Set(['Mercado Pago', 'Transferencia SPEI', 'Efectivo']);
const TEMPLATES = {
  registro: 'ef610ec8-4836-4b49-86fa-a272011d02b5',
  alta: '23e8f79a-6ffa-47f2-9cc9-e0c04715318f',
  nuevo_servicio: 'fda3b63f-fd6d-4f71-b304-8c40028d7c2e',
  pago_proximo: 'ad8474c8-bc83-4db9-be1e-ba94629fb263',
  pago: 'ad8474c8-bc83-4db9-be1e-ba94629fb263',
  pago_vencido: 'e8daeace-5681-4726-8dc4-b10ab6d59274',
  pago_recibido: '536edb01-4f3f-4c3d-a0ac-a005c0a00ac0',
  baja: 'e70a8744-c2dc-4288-aefb-4055e7020834',
  cambio_clave: '09ae6c2e-c237-49e5-ad68-3c33f84e28ba',
  nueva_sesion: '592a7719-ef7d-4b39-b301-707f5be50724', // PAUSADO 18-dic-2026: no disparar
  admin_solicitud: '306d5ad2-30c1-4d66-8c13-4095039e367a',
  estado_cuenta: 'aaf98b7a-40d1-4f2c-b489-75dc3a55982b',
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

/* Correos consolidados (registro / estado_cuenta): desglose real por
   servicio, un bloque limpio por fila — logo o inicial, nombre,
   perfil, vence, monto y estado — en vez de lista de texto amontonada.
   Logo Passly centrado, negro/azul (el cliente de correo puede
   aclararlo). Nunca login ni contraseñas. */
function escHtml(v){return String(v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function estadoColor(e){const t=String(e||'').toLowerCase();if(/vencid|atras|pausad|baja/.test(t))return '#f87171';if(/próxim|proxim|pendiente/.test(t))return '#fbbf24';return '#4ade80';}
function serviceBlock(r){
  const initial=escHtml((r.svc.trim()[0]||'P').toUpperCase());
  const logo=r.logo?`<img src="${escHtml(r.logo)}" width="44" height="44" alt="" style="display:block;border-radius:12px;object-fit:cover">`
    :`<div style="width:44px;height:44px;border-radius:12px;background:#2563eb !important;color:#ffffff !important;font-size:19px;font-weight:bold;text-align:center;line-height:44px">${initial}</div>`;
  const sub=[r.pfl?('Perfil '+r.pfl):'',r.vence?('Vence '+r.vence):''].filter(Boolean).join(' · ');
  return `<tr><td style="padding:16px 0;border-top:1px solid #262626"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td width="56" valign="top">${logo}</td>
    <td valign="top"><div style="font-size:16px;font-weight:bold;color:#fafafa">${escHtml(r.svc)}</div>${sub?`<div style="font-size:13px;color:#9ca3af;margin-top:3px">${escHtml(sub)}</div>`:''}</td>
    <td valign="top" align="right">${r.monto?`<div style="font-size:16px;font-weight:bold;color:#fafafa;white-space:nowrap">${escHtml(r.monto)}</div>`:''}<div style="font-size:12px;color:${estadoColor(r.estado)};margin-top:3px;white-space:nowrap">● ${escHtml(r.estado)}</div></td>
  </tr></table></td></tr>`;
}
function consolidatedHtml(tipo,vars,rows){
  const isWelcome=tipo==='registro';
  const title=isWelcome?'Tu cuenta ya está lista 🎉':'Tu estado de cuenta 🧾';
  const intro=isWelcome
    ?`Hola, <b style="color:#fff">${escHtml(vars.CLIENTE)}</b>. Tu registro fue exitoso y estos son tus servicios activos:`
    :`Hola, <b style="color:#fff">${escHtml(vars.CLIENTE)}</b>. ${escHtml(vars.DETALLE||'Aquí está el resumen de tus servicios.')}`;
  const blocks=rows.length?rows.map(serviceBlock).join('')
    :`<tr><td style="padding:16px 0;border-top:1px solid #262626;color:#9ca3af">Sin servicios activos por ahora.</td></tr>`;
  const totalRow=(!isWelcome&&vars.MONTO)?`<tr><td style="padding:18px 0 0;border-top:1px solid #262626"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="color:#9ca3af;font-size:14px">Total a pagar</td><td align="right" style="font-size:22px;font-weight:bold;color:#fafafa">${escHtml(vars.MONTO)}</td></tr>${vars.VENCE?`<tr><td style="color:#9ca3af;font-size:13px;padding-top:4px">Vencimiento más cercano</td><td align="right" style="font-size:13px;color:#d1d5db;padding-top:4px">${escHtml(vars.VENCE)}</td></tr>`:''}</table></td></tr>`:'';
  const cuentaRow=isWelcome&&vars.DETALLE?`<tr><td style="padding:14px 0;border-top:1px solid #262626"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="color:#9ca3af;font-size:14px">Cuenta</td><td align="right" style="font-weight:bold;color:#fafafa">${escHtml(vars.DETALLE)}</td></tr></table></td></tr>`:'';
  return `<div style="background:#000;padding:28px 14px;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#000;color:#fafafa">
  <tr><td align="center" style="padding:8px 28px 0"><img src="https://passly.cloud-nx.com/logo.png" width="72" height="72" alt="Passly" style="display:block;border-radius:18px"><div style="font-size:18px;font-weight:bold;margin-top:10px;color:#fafafa">Passly</div></td></tr>
  <tr><td align="center" style="padding:26px 28px 0"><h1 style="font-size:30px;line-height:1.2;margin:0;color:#fafafa">${title}</h1><p style="color:#d1d5db;line-height:1.55;margin:14px 0 0">${intro}</p></td></tr>
  <tr><td style="padding:10px 28px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${blocks}${totalRow}${cuentaRow}</table></td></tr>
  <tr><td style="padding:26px 28px 8px"><a href="https://passly.cloud-nx.com" style="display:block;text-align:center;background:#2563eb !important;color:#ffffff !important;text-decoration:none;font-weight:bold;border-radius:14px;padding:15px 20px;font-size:16px">${isWelcome?'Entrar a mi portal':'Ver mi portal y pagar'}</a>
  <p align="center" style="color:#9ca3af;font-size:13px;line-height:1.55;margin:18px 0 0">Por seguridad, tus contraseñas nunca viajan por correo. Solo están dentro de tu portal.<br>¿Dudas? Responde a este correo.</p>
  <p align="center" style="color:#6b7280;font-size:12px;margin:16px 0 0">Passly · Cloud NX</p></td></tr></table></div>`;
}

/* Invitación grupo familiar / miembro extra: HTML propio (sin plantilla
   Resend nueva). Solo viaja el enlace de activación de la plataforma,
   validado https en el handler; nunca contraseñas. */
function inviteHtml(vars){
  const svc=escHtml(vars.SERVICIO||'tu servicio');
  const kind=escHtml(vars.DETALLE||'Grupo familiar');
  const link=escHtml(vars.ENLACE);
  return `<div style="background:#000;padding:28px 14px;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#000;color:#fafafa">
  <tr><td align="center" style="padding:8px 28px 0"><img src="https://passly.cloud-nx.com/logo.png" width="72" height="72" alt="Passly" style="display:block;border-radius:18px"><div style="font-size:18px;font-weight:bold;margin-top:10px;color:#fafafa">Passly</div></td></tr>
  <tr><td align="center" style="padding:26px 28px 0"><h1 style="font-size:30px;line-height:1.2;margin:0;color:#fafafa">Activa tu lugar 🎉</h1>
  <p style="color:#d1d5db;line-height:1.55;margin:14px 0 0">Hola, <b style="color:#fff">${escHtml(vars.CLIENTE)}</b>. Ya está lista tu invitación de <b style="color:#fff">${kind}</b> para <b style="color:#fff">${svc}</b>. Abre el enlace y acepta con tu propia cuenta de la plataforma para activar tu acceso.</p></td></tr>
  <tr><td style="padding:26px 28px 8px"><a href="${link}" style="display:block;text-align:center;background:#2563eb !important;color:#ffffff !important;text-decoration:none;font-weight:bold;border-radius:14px;padding:15px 20px;font-size:16px">Activar mi lugar en ${svc}</a>
  <p style="color:#9ca3af;font-size:13px;line-height:1.55;margin:18px 0 0;word-break:break-all">Si el botón no abre, copia este enlace:<br>${link}</p>
  <p align="center" style="color:#9ca3af;font-size:13px;line-height:1.55;margin:18px 0 0">El enlace es personal, no lo compartas. Si dice que venció o ya se usó, responde a este correo y te mandamos uno nuevo.<br>Por seguridad, tus contraseñas nunca viajan por correo.</p>
  <p align="center" style="color:#6b7280;font-size:12px;margin:16px 0 0">Passly · Cloud NX</p></td></tr></table></div>`;
}

/* Texto corto y limpio: sin controles, sin < >, sin enlaces. */
function safeText(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
/* Monto: solo dígitos, $, punto, coma y espacio (p. ej. "$1,234.50"). */
function safeMoney(v) {
  const s = String(v == null ? '' : v).trim().slice(0, 24);
  return /^\$?\s?[0-9][0-9.,]{0,15}(\s?MXN)?$/.test(s) ? s : '';
}
/* Filas del desglose. Logos externos solo si manda el admin. */
function cleanRows(rows, allowLogos) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 20).map((r) => ({
    svc: safeText((r && r.svc) || 'Servicio', 80) || 'Servicio',
    pfl: safeText(r && r.pfl, 60),
    vence: safeText(r && r.vence, 40),
    monto: safeText(r && r.monto, 30),
    estado: safeText((r && r.estado) || 'Activo', 40) || 'Activo',
    logo: (allowLogos && r && typeof r.logo === 'string' && /^https:\/\/[^\s"'<>]+$/.test(r.logo)) ? r.logo.slice(0, 500) : '',
  }));
}
function isEmail(v) {
  return typeof v === 'string' && v.length <= 254 && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(v);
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
      const isAdmin = caller.sub === adminUid(env);
      if (rateLimited('uid:' + caller.sub, isAdmin ? 150 : 10, 10 * 60 * 1000)) {
        return json({ ok: false, error: 'Demasiadas peticiones' }, 429);
      }

      let body;
      try { body = JSON.parse(raw || '{}'); } catch (e) { return json({ ok: false, error: 'JSON inválido' }, 400); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: 'JSON inválido' }, 400);
      const tipo = String(body.tipo || '');
      const to = String(body.to || '').trim();
      const variables = (body.variables && typeof body.variables === 'object') ? body.variables : {};

      if (tipo === 'nueva_sesion') return json({ ok: false, paused: true, error: 'Correo de nueva sesion pausado' }, 423);
      if (!TEMPLATES[tipo] && tipo !== 'invitacion_miembro') return json({ ok: false, error: 'Tipo inválido' }, 400);
      if (tipo !== 'admin_solicitud' && !isEmail(to)) return json({ ok: false, error: 'Destinatario inválido' }, 400);

      if (!isAdmin) {
        if (!CLIENT_TYPES[tipo]) {
          return json({ ok: false, error: tipo === 'invitacion_miembro'
            ? 'Solo el administrador puede enviar invitaciones'
            : 'No autorizado para este correo' }, 403);
        }
        if (tipo === 'registro') {
          const own = String(caller.email || '').toLowerCase();
          if (!own || own !== to.toLowerCase()) return json({ ok: false, error: 'Solo a tu propio correo' }, 403);
        }
      }

      /* Variables permitidas, recortadas y limpias. Nunca contraseñas. */
      let vars;
      let dest;
      if (tipo === 'admin_solicitud') {
        const ev = String(body.eventType || '');
        if (!ADMIN_EVENTS[ev]) return json({ ok: false, error: 'eventType inválido' }, 400);
        dest = ADMIN_ALERT_EMAIL;
        let servicio = 'Ver detalle en Passly';
        let monto = '';
        if (ev === 'ticket') {
          const cat = String(variables.SERVICIO || '');
          servicio = TICKET_CATEGORIES.has(cat) ? cat : 'Soporte';
        } else if (ev === 'payment') {
          const m = String(variables.SERVICIO || '');
          servicio = PAY_METHODS.has(m) ? m : 'Pago';
          monto = safeMoney(variables.MONTO);
        } else if (isAdmin) {
          servicio = safeText(variables.SERVICIO, 80) || servicio;
          monto = safeMoney(variables.MONTO);
        }
        vars = {
          CLIENTE: isAdmin
            ? (safeText(variables.CLIENTE, 80) || 'Admin')
            : (safeText(caller.email, 120) || 'Cliente'),
          SERVICIO: servicio,
          VENCE: '',
          MONTO: monto,
          FECHA: new Date().toISOString().slice(0, 10),
          DETALLE: ADMIN_EVENTS[ev],
          SERVICIOS: '',
          ENLACE: '',
        };
      } else {
        dest = to;
        vars = {};
        for (const k of ['CLIENTE', 'SERVICIO', 'VENCE', 'MONTO', 'FECHA', 'DETALLE', 'SERVICIOS']) {
          vars[k] = isAdmin
            ? String(variables[k] == null ? '' : variables[k]).slice(0, k === 'SERVICIOS' ? 1500 : 300)
            : safeText(variables[k], k === 'SERVICIOS' ? 1500 : 120);
        }
        if (!isAdmin && tipo === 'registro') {
          vars.DETALLE = safeText(caller.email, 120);
          vars.SERVICIO = '';
          vars.VENCE = '';
          vars.MONTO = '';
        }
        vars.ENLACE = '';
        if (tipo === 'invitacion_miembro') {
          /* Solo admin llega aquí. */
          const link = String(variables.ENLACE || '');
          if (link.length > 1500 || !/^https:\/\/[^\s"'<>]+$/i.test(link)) return json({ ok: false, error: 'Enlace de invitacion invalido' }, 400);
          vars.ENLACE = link;
        }
      }

      if (!env.RESEND_API_KEY) return json({ ok: false, error: 'Correo no configurado' }, 503);
      const headersOut = { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' };
      const dk = String(body.dedupeKey || '').replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 200);
      if (dk) headersOut['Idempotency-Key'] = 'passly-' + caller.sub.slice(0, 40) + '-' + dk;

      const rows = cleanRows(variables.SERVICIOS_ROWS, isAdmin);
      const useHtml = (tipo === 'registro' || tipo === 'estado_cuenta') && rows.length;
      const mailPayload = tipo === 'invitacion_miembro'
        ? { from: FROM, to: [dest], reply_to: REPLY_TO,
            subject: 'Tu invitación de ' + (safeText(vars.SERVICIO, 80) || 'Passly') + ' ya está lista',
            html: inviteHtml(vars) }
        : useHtml
          ? { from: FROM, to: [dest], reply_to: REPLY_TO,
              subject: tipo === 'registro' ? 'Bienvenido a Passly' : 'Tu estado de cuenta Passly',
              html: consolidatedHtml(tipo, vars, rows) }
          : { from: FROM, to: [dest], reply_to: REPLY_TO, template: { id: TEMPLATES[tipo], variables: vars } };

      const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: headersOut, body: JSON.stringify(mailPayload) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        console.error('passly-mail resend', r.status);
        return json({ ok: false, id: null, error: 'No se pudo enviar el correo' }, 502);
      }
      return json({ ok: true, id: (data && data.id) || null, error: null });
    } catch (e) {
      console.error('passly-mail', e && e.message);
      return json({ ok: false, error: 'Error interno' }, 500);
    }
  },
};
