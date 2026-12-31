import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const PROJECT = 'demo-passly';
const ADMIN_UID = 'fakeAdminUid000';
const CLIENT_A = 'fakeClientAUid111';
const CLIENT_B = 'fakeClientBUid222';
const ORIGIN = 'https://passly.cloud-nx.com';

// Generamos pares RSA-2048 efímeros en memoria (cero secretos reales)
const kp1 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kp2 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const svcKp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

const jwk1 = { ...kp1.publicKey.export({ format: 'jwk' }), kid: 'kid-1', alg: 'RS256', use: 'sig' };
const jwk2 = { ...kp2.publicKey.export({ format: 'jwk' }), kid: 'kid-2', alg: 'RS256', use: 'sig' };
const svcPrivPem = svcKp.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

let currentJwks = { keys: [jwk1] };

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function signToken(payload, { key = kp1.privateKey, kid = 'kid-1', alg = 'RS256' } = {}) {
  const h = b64url(JSON.stringify({ alg, typ: 'JWT', kid }));
  const now = Math.floor(Date.now() / 1000);
  const full = {
    aud: PROJECT,
    iss: `https://securetoken.google.com/${PROJECT}`,
    iat: now - 10,
    auth_time: now - 10,
    exp: now + 3600,
    ...payload,
  };
  const b = b64url(JSON.stringify(full));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${b}`), key);
  return `${h}.${b}.${b64url(sig)}`;
}

// Estado simulado para el mock global de fetch
let fetchLog = [];
let mockDocs = {};
let mockFcmDevices = {};
let mockFcmError = null;
let mockResendStatus = 200;

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  fetchLog.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body || null });

  if (u.startsWith('https://www.googleapis.com/service_accounts/v1/jwk/')) {
    return new Response(JSON.stringify(currentJwks), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u === 'https://oauth2.googleapis.com/token') {
    return new Response(JSON.stringify({ access_token: 'fake_oauth_access_token' }), { status: 200 });
  }
  if (u === 'https://api.resend.com/emails') {
    if (mockResendStatus !== 200) {
      return new Response(JSON.stringify({ message: 'internal_provider_detail_do_not_leak' }), { status: mockResendStatus });
    }
    return new Response(JSON.stringify({ id: 're_fake_123' }), { status: 200 });
  }
  if (u.includes('/documents/fcmTokens/')) {
    const m = u.match(/fcmTokens\/([^/]+)\/devices$/);
    if (m) {
      const uid = decodeURIComponent(m[1]);
      const devs = mockFcmDevices[uid] || [];
      return new Response(JSON.stringify({ documents: devs }), { status: 200 });
    }
    if (opts.method === 'DELETE') return new Response('{}', { status: 200 });
  }
  if (u.includes('/documents/revokedSessions/') && opts.method === 'PATCH') {
    return new Response(JSON.stringify({ name: u }), { status: 200 });
  }
  if (u.includes('/documents/')) {
    const docKey = u.split('/documents/')[1];
    if (mockDocs[docKey]) return new Response(JSON.stringify(mockDocs[docKey]), { status: 200 });
    return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
  }
  if (u.includes('/messages:send')) {
    if (mockFcmError) return new Response(JSON.stringify(mockFcmError), { status: 404 });
    return new Response(JSON.stringify({ name: 'projects/demo-passly/messages/1' }), { status: 200 });
  }
  if (u.includes('/accounts:update')) {
    return new Response(JSON.stringify({ localId: CLIENT_B }), { status: 200 });
  }
  return new Response('{}', { status: 500 });
};

// Carga cada Worker como módulo ESM independiente
async function loadWorker(relPath) {
  const code = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');
  const tmp = new URL(`./.tmp_${relPath.replace(/[^a-z0-9]/gi, '_')}.mjs`, import.meta.url);
  fs.writeFileSync(tmp, code);
  const mod = await import(`${pathToFileURL(tmp.pathname).href}?t=${Date.now()}`);
  fs.unlinkSync(tmp);
  return mod.default;
}

let geoWorker, mailWorker, pushWorker, revokeWorker;
let ipCounter = 1;
function nextIp() { return `198.51.100.${(ipCounter++ % 250) + 1}`; }

function makeReq(body, { token, origin = ORIGIN, method = 'POST', ip = nextIp(), cf } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip };
  if (origin !== null) headers.Origin = origin;
  if (token) headers.Authorization = `Bearer ${token}`;
  const req = new Request('https://passly.cloud-nx.com/api/test', {
    method,
    headers,
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  if (cf) Object.defineProperty(req, 'cf', { value: cf });
  return req;
}

const baseEnv = {
  FIREBASE_PROJECT_ID: PROJECT,
  ADMIN_UID,
  RESEND_API_KEY: 're_fake_key',
  FIREBASE_CLIENT_EMAIL: 'svc@demo-passly.iam.gserviceaccount.com',
  FIREBASE_PRIVATE_KEY: svcPrivPem,
};

before(async () => {
  geoWorker = await loadWorker('../workers/passly-geo/worker.js');
  mailWorker = await loadWorker('../workers/passly-mail/worker.js');
  pushWorker = await loadWorker('../workers/passly-push/worker.js');
  revokeWorker = await loadWorker('../workers/passly-revoke/worker.js');
});

beforeEach(() => {
  fetchLog = [];
  currentJwks = { keys: [jwk1] };
  mockDocs = {};
  mockFcmDevices = {};
  mockFcmError = null;
  mockResendStatus = 200;
});

describe('Worker 1: passly-geo (/api/geo)', () => {
  it('rechaza sin token, token vencido, aud incorrecto, algoritmo distinto, GET y origen ajeno', async () => {
    assert.equal((await geoWorker.fetch(makeReq({}, { method: 'GET' }), baseEnv)).status, 405);
    assert.equal((await geoWorker.fetch(makeReq({}, { origin: 'http://localhost:8080' }), baseEnv)).status, 403);
    assert.equal((await geoWorker.fetch(makeReq({}), baseEnv)).status, 401);
    const expired = signToken({ sub: CLIENT_A, exp: Math.floor(Date.now() / 1000) - 5 });
    assert.equal((await geoWorker.fetch(makeReq({}, { token: expired }), baseEnv)).status, 401);
    const wrongAud = signToken({ sub: CLIENT_A, aud: 'otro-proyecto' });
    assert.equal((await geoWorker.fetch(makeReq({}, { token: wrongAud }), baseEnv)).status, 401);
    const badAlg = signToken({ sub: CLIENT_A }, { alg: 'HS256' });
    assert.equal((await geoWorker.fetch(makeReq({}, { token: badAlg }), baseEnv)).status, 401);
  });

  it('acepta token válido, devuelve ubicación de Cloudflare y refresca JWKS si cambia el kid', async () => {
    const tok1 = signToken({ sub: CLIENT_A });
    const r1 = await geoWorker.fetch(makeReq({}, { token: tok1, ip: '203.0.113.9', cf: { city: 'Toluca', region: 'México', country: 'MX' } }), baseEnv);
    assert.equal(r1.status, 200);
    assert.deepEqual(await r1.json(), { ip: '203.0.113.9', city: 'Toluca', region: 'México', country: 'MX' });

    // Rotación de llaves JWKS a kid-2
    currentJwks = { keys: [jwk2] };
    const tok2 = signToken({ sub: CLIENT_A }, { key: kp2.privateKey, kid: 'kid-2' });
    const r2 = await geoWorker.fetch(makeReq({}, { token: tok2, cf: { city: 'CDMX', region: 'CDMX', country: 'MX' } }), baseEnv);
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).city, 'CDMX');
  });

  it('aplica límite por instancia a un cliente con demasiadas peticiones', async () => {
    const tok = signToken({ sub: 'rateLimitGeoUser' }, { key: kp2.privateKey, kid: 'kid-2' });
    let lastStatus = 200;
    for (let i = 0; i < 22; i++) {
      lastStatus = (await geoWorker.fetch(makeReq({}, { token: tok }), baseEnv)).status;
    }
    assert.equal(lastStatus, 429);
  });
});

describe('Worker 2: passly-mail (/api/send-mail)', () => {
  it('bloquea nueva_sesion (423), invitacion_miembro desde cliente (403) y correo ajeno (403)', async () => {
    const tokA = signToken({ sub: CLIENT_A, email: 'ana@ejemplo.invalid' });
    assert.equal((await mailWorker.fetch(makeReq({ tipo: 'nueva_sesion', to: 'ana@ejemplo.invalid' }, { token: tokA }), baseEnv)).status, 423);
    assert.equal((await mailWorker.fetch(makeReq({
      tipo: 'invitacion_miembro', to: 'ana@ejemplo.invalid',
      variables: { CLIENTE: 'Ana', SERVICIO: 'Demo', ENLACE: 'https://evil.example/phish' },
    }, { token: tokA }), baseEnv)).status, 403);
    assert.equal((await mailWorker.fetch(makeReq({ tipo: 'pago_recibido', to: 'ana@ejemplo.invalid' }, { token: tokA }), baseEnv)).status, 403);
    assert.equal((await mailWorker.fetch(makeReq({ tipo: 'registro', to: 'otro@ejemplo.invalid' }, { token: tokA }), baseEnv)).status, 403);
  });

  it('en admin_solicitud fuerza destino al admin y elimina texto libre del cliente', async () => {
    const tokA = signToken({ sub: CLIENT_A, email: 'ana@ejemplo.invalid' });
    // Sin eventType → 400
    assert.equal((await mailWorker.fetch(makeReq({
      tipo: 'admin_solicitud', to: 'victima@ejemplo.invalid', variables: { DETALLE: 'Texto libre malicioso' },
    }, { token: tokA }), baseEnv)).status, 400);

    // Con eventType='payment' e intento de inyección de texto libre y destinatario ajeno
    const r = await mailWorker.fetch(makeReq({
      tipo: 'admin_solicitud',
      to: 'victima@ejemplo.invalid',
      eventType: 'payment',
      variables: {
        CLIENTE: 'Haz clic en https://phish.invalid',
        SERVICIO: 'Texto inventado https://evil.invalid',
        DETALLE: 'Paga aquí ahora',
        MONTO: '$199.00',
      },
      dedupeKey: 'req123',
    }, { token: tokA }), baseEnv);
    assert.equal(r.status, 200);
    const resendCall = fetchLog.find((c) => c.url === 'https://api.resend.com/emails');
    const sent = JSON.parse(resendCall.body);
    assert.deepEqual(sent.to, ['passly@cloud-nx.com']);
    assert.equal(sent.template.variables.CLIENTE, 'ana@ejemplo.invalid');
    assert.equal(sent.template.variables.DETALLE, 'Pago reportado por revisar');
    assert.equal(sent.template.variables.SERVICIO, 'Pago'); // rechazó método inventado
    assert.equal(sent.template.variables.MONTO, '$199.00');
    assert.equal(sent.template.variables.ENLACE, '');
  });

  it('en registro desde cliente quita logos externos y en admin permite invitacion_miembro solo https', async () => {
    const tokA = signToken({ sub: CLIENT_A, email: 'ana@ejemplo.invalid' });
    const rReg = await mailWorker.fetch(makeReq({
      tipo: 'registro', to: 'ana@ejemplo.invalid',
      variables: {
        CLIENTE: 'Ana',
        DETALLE: 'https://phish.invalid',
        SERVICIOS_ROWS: [{ svc: 'Demo', logo: 'https://tracker.invalid/pixel.png', monto: '$100' }],
      },
    }, { token: tokA }), baseEnv);
    assert.equal(rReg.status, 200);
    const regSent = JSON.parse(fetchLog.find((c) => c.url === 'https://api.resend.com/emails').body);
    assert.ok(!regSent.html.includes('tracker.invalid'));
    assert.ok(!regSent.html.includes('phish.invalid'));

    const tokAdmin = signToken({ sub: ADMIN_UID, email: 'admin@ejemplo.invalid' });
    assert.equal((await mailWorker.fetch(makeReq({
      tipo: 'invitacion_miembro', to: 'ana@ejemplo.invalid',
      variables: { CLIENTE: 'Ana', SERVICIO: 'Demo', ENLACE: 'javascript:alert(1)' },
    }, { token: tokAdmin }), baseEnv)).status, 400);
    const rInv = await mailWorker.fetch(makeReq({
      tipo: 'invitacion_miembro', to: 'ana@ejemplo.invalid',
      variables: { CLIENTE: 'Ana', SERVICIO: 'Demo', ENLACE: 'https://plataforma.example/invite/abc' },
    }, { token: tokAdmin }), baseEnv);
    assert.equal(rInv.status, 200);

    // Error de Resend nunca filtra mensaje interno del proveedor
    mockResendStatus = 500;
    const rErr = await mailWorker.fetch(makeReq({
      tipo: 'invitacion_miembro', to: 'ana@ejemplo.invalid',
      variables: { CLIENTE: 'Ana', SERVICIO: 'Demo', ENLACE: 'https://plataforma.example/invite/abc' },
    }, { token: tokAdmin }), baseEnv);
    assert.equal(rErr.status, 502);
    const errBody = await rErr.json();
    assert.ok(!errBody.error.includes('internal_provider_detail'));
  });
});

describe('Worker 3: passly-push (/api/send-push)', () => {
  it('cliente no puede avisar a otro cliente ni mandar texto libre; el Worker arma el mensaje desde Firestore', async () => {
    const tokA = signToken({ sub: CLIENT_A, email: 'ana@ejemplo.invalid' });
    // Intentar avisar a CLIENT_B
    assert.equal((await pushWorker.fetch(makeReq({
      uid: CLIENT_B, eventType: 'ticket', refId: 'req1',
    }, { token: tokA }), baseEnv)).status, 403);
    // Sin eventType/refId (texto libre clásico) → 400
    assert.equal((await pushWorker.fetch(makeReq({
      uid: ADMIN_UID, title: 'Texto libre', body: 'Spam',
    }, { token: tokA }), baseEnv)).status, 400);
    // Solicitud de otro cliente (CLIENT_B) → 403
    mockDocs['requests/reqDeB'] = {
      fields: { uid: { stringValue: CLIENT_B }, type: { stringValue: 'ticket' }, createdAt: { integerValue: String(Date.now()) } },
    };
    assert.equal((await pushWorker.fetch(makeReq({
      uid: ADMIN_UID, eventType: 'ticket', refId: 'reqDeB',
    }, { token: tokA }), baseEnv)).status, 403);

    // Solicitud válida de CLIENT_A: ignora title/body del cliente y usa Firestore
    mockDocs['requests/reqDeA'] = {
      fields: {
        uid: { stringValue: CLIENT_A },
        type: { stringValue: 'payment' },
        clientName: { stringValue: 'Ana Falsa' },
        method: { stringValue: 'Mercado Pago' },
        amount: { doubleValue: 150 },
        createdAt: { integerValue: String(Date.now()) },
      },
    };
    mockFcmDevices[ADMIN_UID] = [{ name: `projects/${PROJECT}/databases/(default)/documents/fcmTokens/${ADMIN_UID}/devices/d1`, fields: { token: { stringValue: 'fcm_admin_1' } } }];

    const r = await pushWorker.fetch(makeReq({
      uid: ADMIN_UID, eventType: 'payment', refId: 'reqDeA',
      title: 'TÍTULO MALICIOSO', body: 'CUERPO MALICIOSO',
    }, { token: tokA }), baseEnv);
    assert.equal(r.status, 200);
    const fcmCall = fetchLog.find((c) => c.url.includes('/messages:send'));
    const msg = JSON.parse(fcmCall.body).message;
    assert.equal(msg.token, 'fcm_admin_1');
    assert.equal(msg.notification.title, 'Passly: nueva solicitud');
    assert.ok(msg.notification.body.includes('Pago reportado por revisar'));
    assert.ok(msg.notification.body.includes('$150.00'));
    assert.ok(!msg.notification.body.includes('MALICIOSO'));

    // Repetición del mismo refId queda deduplicada
    const rDup = await pushWorker.fetch(makeReq({ uid: ADMIN_UID, eventType: 'payment', refId: 'reqDeA' }, { token: tokA }), baseEnv);
    assert.equal((await rDup.json()).duplicate, true);
  });

  it('admin manda push a un cliente y limpia tokens UNREGISTERED', async () => {
    const tokAdmin = signToken({ sub: ADMIN_UID });
    mockFcmDevices[CLIENT_A] = [{ name: `projects/${PROJECT}/databases/(default)/documents/fcmTokens/${CLIENT_A}/devices/old1`, fields: { token: { stringValue: 'dead_tok' } } }];
    mockFcmError = { error: { status: 'UNREGISTERED' } };
    const r = await pushWorker.fetch(makeReq({ uid: CLIENT_A, title: 'Aviso', body: 'Tu pago venció' }, { token: tokAdmin }), baseEnv);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).failed, 1);
    assert.ok(fetchLog.some((c) => c.method === 'DELETE' && c.url.includes('devices/old1')));
  });
});

describe('Worker 4: passly-revoke (/api/revoke-session)', () => {
  it('cliente A puede cerrar sus propias otras sesiones, pero NO las de cliente B ni su sesión actual', async () => {
    const tokA = signToken({ sub: CLIENT_A });
    // Cerrar otra sesión propia → 200
    const rOwn = await revokeWorker.fetch(makeReq({
      uid: CLIENT_A, sessionId: 'sess_vieja', currentSessionId: 'sess_actual',
    }, { token: tokA }), baseEnv);
    assert.equal(rOwn.status, 200);
    assert.ok(fetchLog.some((c) => c.method === 'PATCH' && c.url.includes(`revokedSessions/${CLIENT_A}__sess_vieja`)));

    // Cerrar todas sus otras sesiones → 200 (conserva currentSessionId, no revoca refresh tokens)
    const rAll = await revokeWorker.fetch(makeReq({
      allOthers: true, currentSessionId: 'sess_actual',
    }, { token: tokA }), baseEnv);
    assert.equal(rAll.status, 200);
    assert.equal((await rAll.json()).refreshRevoked, false);

    // Cerrar su propia sesión actual cuando !allOthers → 400
    assert.equal((await revokeWorker.fetch(makeReq({
      uid: CLIENT_A, sessionId: 'sess_actual', currentSessionId: 'sess_actual',
    }, { token: tokA }), baseEnv)).status, 400);

    // Intentar cerrar sesión de CLIENT_B → 403
    assert.equal((await revokeWorker.fetch(makeReq({
      uid: CLIENT_B, sessionId: 'sess_b',
    }, { token: tokA }), baseEnv)).status, 403);
  });

  it('admin puede cerrar todas las sesiones de cliente B y revocar sus refresh tokens; 503 si faltan secretos', async () => {
    const tokAdmin = signToken({ sub: ADMIN_UID });
    const r = await revokeWorker.fetch(makeReq({ uid: CLIENT_B, allOthers: true }, { token: tokAdmin }), baseEnv);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).refreshRevoked, true);
    assert.ok(fetchLog.some((c) => c.url.includes('/accounts:update')));

    // Sin FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY (estado actual en Cloudflare) → 503 limpio
    const rNoSecrets = await revokeWorker.fetch(makeReq({ uid: CLIENT_B, allOthers: true }, { token: tokAdmin }), { FIREBASE_PROJECT_ID: PROJECT, ADMIN_UID });
    assert.equal(rNoSecrets.status, 503);
  });
});
