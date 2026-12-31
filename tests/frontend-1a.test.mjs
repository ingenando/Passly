import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadFiles(relPaths, extraGlobals = {}) {
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Promise,
    Set,
    Map,
    Uint8Array,
    setTimeout,
    clearTimeout,
    crypto: globalThis.crypto,
    navigator: { userAgent: 'Mozilla/5.0 Android Chrome' },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; } },
    window: { addEventListener() {}, matchMedia: () => ({ matches: false }), navigator: {} },
    document: { addEventListener() {}, querySelector: () => null },
    DEMO_MODE: false,
    USER_ROLE: 'client',
    ADMIN_UID: 'fakeAdminUid000',
    GEO_API_URL: 'https://passly.cloud-nx.com/api/geo',
    PUSH_API_URL: 'https://passly.cloud-nx.com/api/send-push',
    MAIL_API_URL: 'https://passly.cloud-nx.com/api/send-mail',
    PORTAL_DATA: { name: 'Ana Falsa', rows: [{ svc: 'Demo', mode: 'family', inviteLink: 'https://plataforma.example/inv' }] },
    busyPill: () => () => {},
    isValidEmailFormat: (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
    toastCalls: [],
    toast(msg) { ctx.toastCalls.push(msg); },
    ...extraGlobals,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const p of relPaths) {
    const code = fs.readFileSync(new URL(p, import.meta.url), 'utf8');
    vm.runInContext(code, ctx, { filename: p });
  }
  return ctx;
}

describe('Frontend Fase 1A (datos falsos)', () => {
  it('genInviteCode genera códigos fuertes PASS-XXXX-XXXX-XXXX (60 bits)', () => {
    const ctx = loadFiles(['../assets/js/03-clientes.js']);
    const seen = new Set();
    for (let i = 0; i < 30; i++) {
      const code = ctx.genInviteCode();
      assert.match(code, /^PASS-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      seen.add(code);
    }
    assert.equal(seen.size, 30);
  });

  it('fetchGeoInfo manda Authorization Bearer y no llama al endpoint sin sesión', async () => {
    const calls = [];
    const ctx = loadFiles(['../assets/js/07-seguridad.js'], {
      CUR_USER: null,
      fetch: async (url, opts) => { calls.push({ url, opts }); return { ok: true, json: async () => ({ ip: '1.1.1.1', city: 'Toluca', region: 'MX', country: 'MX' }) }; },
    });
    const anonGeo = await ctx.fetchGeoInfo();
    assert.equal(calls.length, 0);
    assert.equal(anonGeo.city, 'Desconocida');

    ctx.CUR_USER = { uid: 'fakeClientA', getIdToken: async () => 'fake-id-token-123' };
    const authGeo = await ctx.fetchGeoInfo();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer fake-id-token-123');
    assert.equal(authGeo.city, 'Toluca');
  });

  it('sendMyInviteEmail no llama a /api/send-mail y notifyAdminRequest manda eventType + refId sin texto libre en push', async () => {
    const calls = [];
    const ctx = loadFiles(['../assets/js/05-correos.js'], {
      CUR_USER: { uid: 'fakeClientA', email: 'ana@ejemplo.invalid', getIdToken: async () => 'tok-abc' },
      fetch: async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body) }); return { ok: true }; },
    });
    assert.equal(ctx.PASSLY_VERSION, '15.6.0');
    await ctx.sendMyInviteEmail(0);
    assert.equal(calls.length, 0);
    assert.ok(ctx.toastCalls[0].includes('solo el administrador'));

    ctx.notifyAdminRequest('payment', 'Pago reportado por revisar', 'Mercado Pago', '$150.00', 'reqFake99');
    await new Promise((r) => setTimeout(r, 20));
    const pushCall = calls.find((c) => c.url.includes('/api/send-push'));
    const mailCall = calls.find((c) => c.url.includes('/api/send-mail'));
    assert.deepEqual(pushCall.body, { uid: 'fakeAdminUid000', eventType: 'payment', refId: 'reqFake99' });
    assert.equal(pushCall.body.title, undefined);
    assert.equal(pushCall.body.body, undefined);
    assert.equal(mailCall.body.tipo, 'admin_solicitud');
    assert.equal(mailCall.body.eventType, 'payment');
  });
});
