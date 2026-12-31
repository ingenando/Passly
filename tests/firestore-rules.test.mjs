import { describe, it, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  writeBatch,
  deleteField,
  serverTimestamp,
  setLogLevel,
} from 'firebase/firestore';

setLogLevel('error');

const ADMIN_UID = 'fakeAdminUid000';
const CLIENT_A = 'fakeClientAUid111';
const CLIENT_B = 'fakeClientBUid222';
const CLIENT_C = 'fakeClientCUid333';
const EMAIL_A = 'clientea@ejemplo.invalid';
const EMAIL_B = 'clienteb@ejemplo.invalid';
const EMAIL_C = 'clientec@ejemplo.invalid';

const VALID_CODE = 'PASS-8F3K-9X2M-4T7Q';
const EXPIRED_CODE = 'PASS-2B4C-5D6E-7F8G';
const REVOKED_CODE = 'PASS-3H4J-5K6L-7M8N';
const USED_CODE = 'PASS-4P5Q-6R7S-8T9U';
const WRONG_CODE = 'PASS-9Z9Z-9Z9Z-9Z9Z';

function cleanPortalData(overrides = {}) {
  return {
    name: 'Ana Falsa',
    phone: '',
    email: '',
    billing: 'propia',
    tag: 'Frecuente',
    date: '2026-12-30',
    rows: [
      {
        uid: 'u1',
        cid: 'c1',
        svc: 'Streaming Demo',
        pfl: 'Perfil 1',
        pin: '',
        day: 15,
        amt: 120,
        totalPay: 120,
        paused: false,
        mode: 'cred',
        inviteLink: '',
        login: '',
        hasPw: false,
        pw: '',
      },
    ],
    tot: 120,
    totalPay: 120,
    incPw: false,
    owner: '',
    bank: '',
    clabe: '',
    mpLink: '',
    adminWa: '',
    ...overrides,
  };
}

let testEnv;

function anonDb() { return testEnv.unauthenticatedContext().firestore(); }
function adminDb() { return testEnv.authenticatedContext(ADMIN_UID, { email: 'admin@ejemplo.invalid' }).firestore(); }
function clientADb() { return testEnv.authenticatedContext(CLIENT_A, { email: EMAIL_A }).firestore(); }
function clientBDb() { return testEnv.authenticatedContext(CLIENT_B, { email: EMAIL_B }).firestore(); }
function clientCDb() { return testEnv.authenticatedContext(CLIENT_C, { email: EMAIL_C }).firestore(); }

before(async () => {
  const rules = fs
    .readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
    .replaceAll('REEMPLAZAR_CON_ADMIN_UID', ADMIN_UID);
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-passly',
    firestore: { rules, host: '127.0.0.1', port: 8085 },
  });
});

after(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  const now = Date.now();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'admin', 'datos'), { accounts: [], updatedAt: now });
    await setDoc(doc(db, 'catalog', 'public'), { items: [{ id: 'c1', name: 'Streaming Demo', price: 120 }], adminWa: '5215500000000' });
    await setDoc(doc(db, 'portal', CLIENT_A), { ...cleanPortalData({ name: 'Ana Falsa' }), email: EMAIL_A, updatedAt: now });
    await setDoc(doc(db, 'portal', CLIENT_B), { ...cleanPortalData({ name: 'Beto Falso', totalPay: 250 }), email: EMAIL_B, updatedAt: now });
    await setDoc(doc(db, 'invites', VALID_CODE), {
      code: VALID_CODE, clientKey: 'carla falsa', clientName: 'Carla Falsa', clientPhone: '',
      portalData: cleanPortalData({ name: 'Carla Falsa', totalPay: 199 }),
      used: false, createdAt: now, expiresAt: now + 7 * 86400000,
    });
    await setDoc(doc(db, 'invites', EXPIRED_CODE), {
      code: EXPIRED_CODE, clientKey: 'exp', clientName: 'Vencido', clientPhone: '',
      portalData: cleanPortalData({ name: 'Vencido' }),
      used: false, createdAt: now - 10 * 86400000, expiresAt: now - 60000,
    });
    await setDoc(doc(db, 'invites', REVOKED_CODE), {
      code: REVOKED_CODE, clientKey: 'rev', clientName: 'Revocado', clientPhone: '',
      used: false, revoked: true, revokedAt: now - 1000, createdAt: now, expiresAt: now + 7 * 86400000,
    });
    await setDoc(doc(db, 'invites', USED_CODE), {
      code: USED_CODE, clientKey: 'used', clientName: 'Usado', clientPhone: '',
      used: true, usedBy: CLIENT_A, usedEmail: EMAIL_A, usedAt: now - 1000, createdAt: now - 5000, expiresAt: now + 7 * 86400000,
    });
    await setDoc(doc(db, 'notices', 'nA'), { uid: CLIENT_A, title: 'Aviso A', body: 'Solo para A', read: false, createdAt: now });
    await setDoc(doc(db, 'notices', 'nB'), { uid: CLIENT_B, title: 'Aviso B', body: 'Solo para B', read: false, createdAt: now });
    await setDoc(doc(db, 'requests', 'rA'), { type: 'ticket', status: 'pending', uid: CLIENT_A, clientName: 'Ana Falsa', category: 'Otro', description: 'Problema de prueba A', createdAt: now });
    await setDoc(doc(db, 'requests', 'rB'), { type: 'ticket', status: 'pending', uid: CLIENT_B, clientName: 'Beto Falso', category: 'Otro', description: 'Problema de prueba B', createdAt: now });
    await setDoc(doc(db, 'subscription_requests', 'srA'), { type: 'add', status: 'pending', uid: CLIENT_A, clientName: 'Ana Falsa', platformName: 'Demo', createdAtMs: now });
    await setDoc(doc(db, 'subscription_requests', 'srB'), { type: 'add', status: 'pending', uid: CLIENT_B, clientName: 'Beto Falso', platformName: 'Demo', createdAtMs: now });
    await setDoc(doc(db, 'logins', 'lA'), { uid: CLIENT_A, email: EMAIL_A, name: 'Ana Falsa', role: 'client', result: 'ok', at: now });
    await setDoc(doc(db, 'logins', 'lB'), { uid: CLIENT_B, email: EMAIL_B, name: 'Beto Falso', role: 'client', result: 'ok', at: now });
    await setDoc(doc(db, 'audit_logs', 'auA'), { uid: CLIENT_A, clientName: 'Ana Falsa', platformName: 'Demo', groupName: 'Demo', action: 'reveal', timestampMs: now });
    await setDoc(doc(db, 'revokedSessions', `${CLIENT_A}__sess1`), { uid: CLIENT_A, sessionId: 'sess1', revokedAt: now });
    await setDoc(doc(db, 'revokedSessions', `${CLIENT_B}__sess1`), { uid: CLIENT_B, sessionId: 'sess1', revokedAt: now });
    await setDoc(doc(db, 'modules', CLIENT_A, 'legacy', 'doc1'), { secret: 'viejo' });
    await setDoc(doc(db, 'fcmTokens', CLIENT_B, 'devices', 'dev1'), { uid: CLIENT_B, token: 'tokB', deviceId: 'dev1', role: 'client' });
  });
});

describe('1. admin/datos y catalog', () => {
  it('admin/datos solo permite admin', async () => {
    await assertFails(getDoc(doc(anonDb(), 'admin', 'datos')));
    await assertFails(getDoc(doc(clientADb(), 'admin', 'datos')));
    await assertFails(setDoc(doc(clientADb(), 'admin', 'datos'), { hacked: true }));
    await assertSucceeds(getDoc(doc(adminDb(), 'admin', 'datos')));
    await assertSucceeds(setDoc(doc(adminDb(), 'admin', 'datos'), { accounts: [], updatedAt: Date.now() }));
  });

  it('catalog/public bloquea anónimo y permite lectura autenticada; escritura solo admin', async () => {
    await assertFails(getDoc(doc(anonDb(), 'catalog', 'public')));
    await assertSucceeds(getDoc(doc(clientADb(), 'catalog', 'public')));
    await assertFails(setDoc(doc(clientADb(), 'catalog', 'public'), { items: [] }));
    await assertSucceeds(setDoc(doc(adminDb(), 'catalog', 'public'), { items: [] }));
  });
});

describe('2. portal/{uid}: aislamiento y actualización', () => {
  it('anónimo no puede leer ni listar portal', async () => {
    await assertFails(getDoc(doc(anonDb(), 'portal', CLIENT_A)));
    await assertFails(getDocs(collection(anonDb(), 'portal')));
  });

  it('cliente A lee su portal, no lee ni lista el de cliente B', async () => {
    await assertSucceeds(getDoc(doc(clientADb(), 'portal', CLIENT_A)));
    await assertFails(getDoc(doc(clientADb(), 'portal', CLIENT_B)));
    await assertFails(getDocs(collection(clientADb(), 'portal')));
    await assertSucceeds(getDocs(collection(adminDb(), 'portal')));
  });

  it('cliente A solo puede cambiar phone y phoneUpdatedAt; no precio, saldo, rol ni borrar', async () => {
    await assertSucceeds(updateDoc(doc(clientADb(), 'portal', CLIENT_A), { phone: '5512345678', phoneUpdatedAt: Date.now() }));
    await assertFails(updateDoc(doc(clientADb(), 'portal', CLIENT_A), { phone: 'no-digitos!', phoneUpdatedAt: Date.now() }));
    await assertFails(updateDoc(doc(clientADb(), 'portal', CLIENT_A), { totalPay: 0 }));
    await assertFails(updateDoc(doc(clientADb(), 'portal', CLIENT_A), { creditBalance: 9999 }));
    await assertFails(updateDoc(doc(clientADb(), 'portal', CLIENT_A), { role: 'admin' }));
    await assertFails(updateDoc(doc(clientADb(), 'portal', CLIENT_B), { phone: '5500000000', phoneUpdatedAt: Date.now() }));
    await assertFails(deleteDoc(doc(clientADb(), 'portal', CLIENT_A)));
  });
});

describe('3. invites/{code} y creación atómica de portal/{uid}', () => {
  it('anónimo solo puede leer código vigente por ID exacto; no listar ni leer incorrecto/vencido/revocado/usado', async () => {
    await assertSucceeds(getDoc(doc(anonDb(), 'invites', VALID_CODE)));
    await assertFails(getDocs(collection(anonDb(), 'invites')));
    await assertFails(getDoc(doc(anonDb(), 'invites', WRONG_CODE)));
    await assertFails(getDoc(doc(anonDb(), 'invites', EXPIRED_CODE)));
    await assertFails(getDoc(doc(anonDb(), 'invites', REVOKED_CODE)));
    await assertFails(getDoc(doc(anonDb(), 'invites', USED_CODE)));
  });

  it('admin solo puede crear invitaciones fuertes, con vencimiento y sin credenciales ni PII', async () => {
    const now = Date.now();
    const okCode = 'PASS-2A3B-4C5D-6E7F';
    await assertSucceeds(setDoc(doc(adminDb(), 'invites', okCode), {
      code: okCode, clientKey: 'nuevo', clientName: 'Nuevo', clientPhone: '',
      portalData: cleanPortalData({ name: 'Nuevo' }), used: false, createdAt: now, expiresAt: now + 7 * 86400000,
    }));
    // Código corto (débil) rechazado
    await assertFails(setDoc(doc(adminDb(), 'invites', 'PASS-12345678'), {
      code: 'PASS-12345678', clientKey: 'x', clientName: 'X', clientPhone: '',
      portalData: cleanPortalData(), used: false, createdAt: now, expiresAt: now + 7 * 86400000,
    }));
    // Con contraseña / incPw:true / clabe / phone rechazado
    const dirty1 = 'PASS-2A3B-4C5D-9999';
    await assertFails(setDoc(doc(adminDb(), 'invites', dirty1), {
      code: dirty1, clientKey: 'x', clientName: 'X', clientPhone: '',
      portalData: cleanPortalData({ incPw: true }), used: false, createdAt: now, expiresAt: now + 7 * 86400000,
    }));
    await assertFails(setDoc(doc(adminDb(), 'invites', dirty1), {
      code: dirty1, clientKey: 'x', clientName: 'X', clientPhone: '',
      portalData: cleanPortalData({ rows: [{ svc: 'Demo', pw: 'secreto', login: '', pin: '', inviteLink: '', hasPw: false }] }),
      used: false, createdAt: now, expiresAt: now + 7 * 86400000,
    }));
    await assertFails(setDoc(doc(adminDb(), 'invites', dirty1), {
      code: dirty1, clientKey: 'x', clientName: 'X', clientPhone: '',
      portalData: cleanPortalData({ clabe: '012345678901234567' }),
      used: false, createdAt: now, expiresAt: now + 7 * 86400000,
    }));
  });

  it('cliente C activa portal con lote atómico y el código ya no se puede reutilizar', async () => {
    const dbC = clientCDb();
    const invSnap = await assertSucceeds(getDoc(doc(dbC, 'invites', VALID_CODE)));
    const pd = invSnap.data().portalData;
    const now = Date.now();
    const batch = writeBatch(dbC);
    batch.set(doc(dbC, 'portal', CLIENT_C), { ...pd, email: EMAIL_C, updatedAt: now, inviteCode: VALID_CODE });
    batch.update(doc(dbC, 'invites', VALID_CODE), {
      used: true, usedBy: CLIENT_C, usedEmail: EMAIL_C, usedAt: now, portalData: deleteField(),
    });
    await assertSucceeds(batch.commit());

    // Ya usado: anónimo ya no puede leerlo y otro usuario no puede reutilizarlo
    await assertFails(getDoc(doc(anonDb(), 'invites', VALID_CODE)));
    const otherUid = 'fakeClientDUid444';
    const dbD = testEnv.authenticatedContext(otherUid, { email: 'd@ejemplo.invalid' }).firestore();
    const b2 = writeBatch(dbD);
    b2.set(doc(dbD, 'portal', otherUid), { ...pd, email: 'd@ejemplo.invalid', updatedAt: now, inviteCode: VALID_CODE });
    b2.update(doc(dbD, 'invites', VALID_CODE), {
      used: true, usedBy: otherUid, usedEmail: 'd@ejemplo.invalid', usedAt: now, portalData: deleteField(),
    });
    await assertFails(b2.commit());
  });

  it('rechaza inventar portal sin código, alterar precio/saldo/rol/nombre o no consumir el código', async () => {
    const dbC = clientCDb();
    const pd = (await getDoc(doc(dbC, 'invites', VALID_CODE))).data().portalData;
    const now = Date.now();

    // Sin código
    await assertFails(setDoc(doc(dbC, 'portal', CLIENT_C), { ...pd, email: EMAIL_C, updatedAt: now }));
    // Sin marcar invite usado en el mismo lote
    await assertFails(setDoc(doc(dbC, 'portal', CLIENT_C), { ...pd, email: EMAIL_C, updatedAt: now, inviteCode: VALID_CODE }));
    // Alterando totalPay
    const bPrice = writeBatch(dbC);
    bPrice.set(doc(dbC, 'portal', CLIENT_C), { ...pd, totalPay: 0, email: EMAIL_C, updatedAt: now, inviteCode: VALID_CODE });
    bPrice.update(doc(dbC, 'invites', VALID_CODE), { used: true, usedBy: CLIENT_C, usedEmail: EMAIL_C, usedAt: now, portalData: deleteField() });
    await assertFails(bPrice.commit());
    // Alterando rows (precio de servicio)
    const bRows = writeBatch(dbC);
    const badRows = [{ ...pd.rows[0], amt: 1, totalPay: 1 }];
    bRows.set(doc(dbC, 'portal', CLIENT_C), { ...pd, rows: badRows, email: EMAIL_C, updatedAt: now, inviteCode: VALID_CODE });
    bRows.update(doc(dbC, 'invites', VALID_CODE), { used: true, usedBy: CLIENT_C, usedEmail: EMAIL_C, usedAt: now, portalData: deleteField() });
    await assertFails(bRows.commit());
    // Inyectando role: 'admin'
    const bRole = writeBatch(dbC);
    bRole.set(doc(dbC, 'portal', CLIENT_C), { ...pd, role: 'admin', email: EMAIL_C, updatedAt: now, inviteCode: VALID_CODE });
    bRole.update(doc(dbC, 'invites', VALID_CODE), { used: true, usedBy: CLIENT_C, usedEmail: EMAIL_C, usedAt: now, portalData: deleteField() });
    await assertFails(bRole.commit());
    // Alterando nombre / billing / tag
    const bName = writeBatch(dbC);
    bName.set(doc(dbC, 'portal', CLIENT_C), { ...pd, name: 'Otro Nombre', email: EMAIL_C, updatedAt: now, inviteCode: VALID_CODE });
    bName.update(doc(dbC, 'invites', VALID_CODE), { used: true, usedBy: CLIENT_C, usedEmail: EMAIL_C, usedAt: now, portalData: deleteField() });
    await assertFails(bName.commit());
    // Código vencido
    const bExp = writeBatch(dbC);
    bExp.set(doc(dbC, 'portal', CLIENT_C), { ...cleanPortalData({ name: 'Vencido' }), email: EMAIL_C, updatedAt: now, inviteCode: EXPIRED_CODE });
    bExp.update(doc(dbC, 'invites', EXPIRED_CODE), { used: true, usedBy: CLIENT_C, usedEmail: EMAIL_C, usedAt: now, portalData: deleteField() });
    await assertFails(bExp.commit());
  });
});

describe('4. modules/{uid}/** cerrado por completo', () => {
  it('bloquea lectura y escritura incluso para el dueño y el admin', async () => {
    await assertFails(getDoc(doc(anonDb(), 'modules', CLIENT_A, 'legacy', 'doc1')));
    await assertFails(getDoc(doc(clientADb(), 'modules', CLIENT_A, 'legacy', 'doc1')));
    await assertFails(setDoc(doc(clientADb(), 'modules', CLIENT_A, 'legacy', 'doc2'), { x: 1 }));
    await assertFails(getDoc(doc(adminDb(), 'modules', CLIENT_A, 'legacy', 'doc1')));
    await assertFails(setDoc(doc(adminDb(), 'modules', CLIENT_A, 'legacy', 'doc2'), { x: 1 }));
  });
});

describe('5. requests, subscription_requests y notices (aislamiento + validación)', () => {
  it('requests: cliente A crea pago/ticket válido, no se autoaprueba ni ve los de B', async () => {
    await assertSucceeds(getDoc(doc(clientADb(), 'requests', 'rA')));
    await assertFails(getDoc(doc(clientADb(), 'requests', 'rB')));
    await assertSucceeds(addDoc(collection(clientADb(), 'requests'), {
      type: 'payment', status: 'pending', uid: CLIENT_A, clientName: 'Ana Falsa',
      amount: 120, method: 'Mercado Pago', reference: 'MP1234', createdAt: Date.now(),
    }));
    await assertSucceeds(addDoc(collection(clientADb(), 'requests'), {
      type: 'ticket', status: 'pending', uid: CLIENT_A, clientName: 'Ana Falsa',
      category: 'Otro', description: 'Mi perfil pide PIN nuevo', createdAt: Date.now(),
    }));
    // Autoaprobado, monto negativo, método inválido, otro uid, update propio
    await assertFails(addDoc(collection(clientADb(), 'requests'), {
      type: 'payment', status: 'approved', uid: CLIENT_A, clientName: 'Ana Falsa',
      amount: 120, method: 'Mercado Pago', reference: 'MP1234', createdAt: Date.now(),
    }));
    await assertFails(addDoc(collection(clientADb(), 'requests'), {
      type: 'payment', status: 'pending', uid: CLIENT_A, clientName: 'Ana Falsa',
      amount: -50, method: 'Efectivo', reference: '', createdAt: Date.now(),
    }));
    await assertFails(addDoc(collection(clientADb(), 'requests'), {
      type: 'ticket', status: 'pending', uid: CLIENT_B, clientName: 'Ana',
      category: 'Otro', description: 'Suplantando cliente B', createdAt: Date.now(),
    }));
    await assertFails(updateDoc(doc(clientADb(), 'requests', 'rA'), { status: 'approved' }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'requests', 'rA'), { status: 'resolved', resolvedAt: Date.now() }));
  });

  it('subscription_requests: estados iniciales estrictos y aislamiento A/B', async () => {
    await assertSucceeds(getDoc(doc(clientADb(), 'subscription_requests', 'srA')));
    await assertFails(getDoc(doc(clientADb(), 'subscription_requests', 'srB')));
    await assertSucceeds(addDoc(collection(clientADb(), 'subscription_requests'), {
      type: 'add', uid: CLIENT_A, clientName: 'Ana Falsa', platformId: 'c1', platformName: 'Demo',
      note: 'Perfil Ana', prorrateo: { diasRestantes: 10, totalSiguientePago: 160 },
      status: 'pending', createdAt: serverTimestamp(), createdAtMs: Date.now(),
    }));
    await assertSucceeds(addDoc(collection(clientADb(), 'subscription_requests'), {
      type: 'cancel', uid: CLIENT_A, clientName: 'Ana Falsa', subscriptionId: 'u1', platformId: 'c1',
      platformName: 'Demo', profileName: 'Perfil 1', effectiveDate: '2027-01-15',
      effectiveDateText: '15 ene 2027', reason: 'Ya no lo uso',
      status: 'scheduled', createdAt: serverTimestamp(), createdAtMs: Date.now(),
    }));
    // No puede mandar status aprobado ni adminConfirmed
    await assertFails(addDoc(collection(clientADb(), 'subscription_requests'), {
      type: 'add', uid: CLIENT_A, clientName: 'Ana Falsa', platformName: 'Demo',
      status: 'approved', createdAt: serverTimestamp(), createdAtMs: Date.now(),
    }));
    await assertFails(addDoc(collection(clientADb(), 'subscription_requests'), {
      type: 'cancel', uid: CLIENT_A, clientName: 'Ana Falsa', platformName: 'Demo',
      status: 'scheduled', adminConfirmed: true, createdAt: serverTimestamp(), createdAtMs: Date.now(),
    }));
    await assertFails(updateDoc(doc(clientADb(), 'subscription_requests', 'srA'), { status: 'approved' }));
  });

  it('notices: cliente A lee, marca leído y borra lo suyo; nunca lo de B ni edita texto', async () => {
    await assertSucceeds(getDoc(doc(clientADb(), 'notices', 'nA')));
    await assertFails(getDoc(doc(clientADb(), 'notices', 'nB')));
    await assertSucceeds(getDocs(query(collection(clientADb(), 'notices'), where('uid', '==', CLIENT_A))));
    await assertFails(getDocs(query(collection(clientADb(), 'notices'), where('uid', '==', CLIENT_B))));
    await assertSucceeds(updateDoc(doc(clientADb(), 'notices', 'nA'), { read: true, readAt: Date.now() }));
    await assertFails(updateDoc(doc(clientADb(), 'notices', 'nA'), { title: 'Editado' }));
    await assertFails(updateDoc(doc(clientADb(), 'notices', 'nB'), { read: true, readAt: Date.now() }));
    await assertFails(addDoc(collection(clientADb(), 'notices'), { uid: CLIENT_A, title: 'Falso', body: 'X', read: false, createdAt: Date.now() }));
    await assertSucceeds(deleteDoc(doc(clientADb(), 'notices', 'nA')));
    await assertFails(deleteDoc(doc(clientADb(), 'notices', 'nB')));
  });
});

describe('6. logins, audit_logs, revokedSessions y fcmTokens', () => {
  it('logins: cliente no puede ponerse role admin ni leer logins de otro cliente', async () => {
    await assertSucceeds(getDoc(doc(clientADb(), 'logins', 'lA')));
    await assertFails(getDoc(doc(clientADb(), 'logins', 'lB')));
    await assertSucceeds(addDoc(collection(clientADb(), 'logins'), {
      uid: CLIENT_A, email: EMAIL_A, name: 'Ana Falsa', role: 'client',
      device: 'Android • Chrome', ip: '198.51.100.1', geo: { city: 'Toluca', region: 'MX', country: 'MX' },
      result: 'ok', sessionId: 'sess_abc', ua: 'UA', newCity: false, newDevice: false, at: Date.now(),
    }));
    await assertFails(addDoc(collection(clientADb(), 'logins'), {
      uid: CLIENT_A, email: EMAIL_A, name: 'Ana Falsa', role: 'admin',
      result: 'ok', at: Date.now(),
    }));
    await assertFails(addDoc(collection(clientADb(), 'logins'), {
      uid: CLIENT_B, email: EMAIL_B, name: 'Beto', role: 'client',
      result: 'ok', at: Date.now(),
    }));
    await assertSucceeds(addDoc(collection(adminDb(), 'logins'), {
      uid: ADMIN_UID, email: 'admin@ejemplo.invalid', name: 'Administrador', role: 'admin',
      result: 'ok', at: Date.now(),
    }));
  });

  it('audit_logs: cliente crea reveal/copy propio, nunca lee ni modifica; admin solo lee', async () => {
    await assertSucceeds(addDoc(collection(clientADb(), 'audit_logs'), {
      uid: CLIENT_A, clientName: 'Ana Falsa', platformName: 'Demo', groupName: 'Demo · P1',
      action: 'reveal', geo: { city: 'Toluca' }, userAgent: 'UA', device: 'Android',
      timestamp: serverTimestamp(), timestampMs: Date.now(),
    }));
    await assertFails(addDoc(collection(clientADb(), 'audit_logs'), {
      uid: CLIENT_B, clientName: 'Beto', platformName: 'Demo', groupName: 'Demo',
      action: 'copy', timestamp: serverTimestamp(), timestampMs: Date.now(),
    }));
    await assertFails(getDoc(doc(clientADb(), 'audit_logs', 'auA')));
    await assertSucceeds(getDoc(doc(adminDb(), 'audit_logs', 'auA')));
    await assertFails(deleteDoc(doc(adminDb(), 'audit_logs', 'auA')));
  });

  it('revokedSessions: cliente consulta solo su prefijo (exista o no), nunca otro ni escribe', async () => {
    await assertSucceeds(getDoc(doc(clientADb(), 'revokedSessions', `${CLIENT_A}__sess1`)));
    await assertSucceeds(getDoc(doc(clientADb(), 'revokedSessions', `${CLIENT_A}__ALL`)));
    await assertFails(getDoc(doc(clientADb(), 'revokedSessions', `${CLIENT_B}__sess1`)));
    await assertFails(getDocs(collection(clientADb(), 'revokedSessions')));
    await assertFails(setDoc(doc(clientADb(), 'revokedSessions', `${CLIENT_A}__sess2`), { uid: CLIENT_A }));
    await assertFails(setDoc(doc(adminDb(), 'revokedSessions', `${CLIENT_A}__sess2`), { uid: CLIENT_A }));
    await assertSucceeds(getDoc(doc(adminDb(), 'revokedSessions', `${CLIENT_B}__sess1`)));
  });

  it('fcmTokens: cliente guarda su dispositivo con role client, no roba token B ni se pone admin', async () => {
    await assertSucceeds(setDoc(doc(clientADb(), 'fcmTokens', CLIENT_A, 'devices', 'devA'), {
      uid: CLIENT_A, token: 'fake_fcm_token_A', deviceId: 'devA', email: EMAIL_A, role: 'client', updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(clientADb(), 'fcmTokens', CLIENT_A, 'devices', 'devA2'), {
      uid: CLIENT_A, token: 'fake_fcm_token_A', deviceId: 'devA2', email: EMAIL_A, role: 'admin',
    }));
    await assertFails(getDoc(doc(clientADb(), 'fcmTokens', CLIENT_B, 'devices', 'dev1')));
    await assertFails(deleteDoc(doc(clientADb(), 'fcmTokens', CLIENT_B, 'devices', 'dev1')));
    await assertSucceeds(getDoc(doc(adminDb(), 'fcmTokens', CLIENT_B, 'devices', 'dev1')));
  });

  it('colecciones desconocidas quedan bloqueadas por defecto', async () => {
    await assertFails(getDoc(doc(adminDb(), 'coleccion_inventada', 'x')));
    await assertFails(setDoc(doc(clientADb(), 'coleccion_inventada', 'x'), { a: 1 }));
  });
});
