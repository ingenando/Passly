/* Passly — app (módulo separado de index.html, 18-dic-2026).
   Script clásico: las funciones siguen globales para los onclick
   existentes. Siguiente corte: partir por dominios (auth, portal,
   clientes, correos) sin cambiar comportamiento. */
/* =========================================================
   CONFIGURACIÓN DE FIREBASE
   ========================================================= */
var FIREBASE_CONFIG = {
  apiKey: "AIzaSyDTzO8PRSn4v0t5CCoLD3sV9qWGb8ULImo",
  authDomain: "pay-e73e8.firebaseapp.com",
  projectId: "pay-e73e8",
  storageBucket: "pay-e73e8.firebasestorage.app",
  messagingSenderId: "331853869208",
  appId: "1:331853869208:web:c88f136b13ee533bd3a0ed"
};
var ADMIN_UID = "x4XlJ47x3Kbck9eSM6TQKCmU3zj2";
/* ========================================================= */

var KEY = 'subs-v1', S = { accounts: [], settings: {}, lastBackup: null, portalMap: {}, clientTags: {}, clientEmails: {}, portalRevoked: {}, pendingInvites: {} }, view = 'home';
var ACC_EXP = {}, ACC_TAB = {}, CLI_EXP = {}, CLI_FILTER = 'all', CLI_SEARCH = '', HOME_SEARCH = '', EDIT_BILLING = false, SETS_SEC = 'cuenta', SETS_DETAIL = '';
var FB_READY = false, auth = null, db = null, CUR_USER = null, USER_ROLE = null, ACTIVE_SESSION_UID = null;
var DEMO_MODE = false; /* Modo demo offline (v15): datos locales de prueba, sin Firebase. Se activa solo con el correo demo en el login. */
var LOGIN_MODAL = false, LOGIN_STEP = 1, LOGIN_EMAIL = '', LOGIN_ERR = '', LOGIN_LOADING = false, LOGIN_LOAD_TXT = '', LOGIN_VERIFIED = false;
var LOGIN_REMEMBER = false;
try { LOGIN_EMAIL = localStorage.getItem('passly_remember_email') || ''; LOGIN_REMEMBER = !!LOGIN_EMAIL; } catch(e){}
function loginLegalHtml(){
  return '<p class="g-legal">Al iniciar sesión o registrarte aceptas los <a href="legal/terminos-y-condiciones.html" target="_blank" rel="noopener">Términos y Condiciones</a> y el <a href="legal/aviso-de-privacidad.html" target="_blank" rel="noopener">Aviso de Privacidad</a> de Passly.</p>';
}
function loginStageHtml(){
  return '<div id="loginStage" class="g-stage" role="status" aria-live="polite">' +
    (LOGIN_LOADING ? '<span class="spinner"></span><span>' + esc(LOGIN_LOAD_TXT || 'Procesando...') + '</span>' : '') + '</div>';
}
function setLoginStage(txt){
  LOGIN_LOAD_TXT = txt || '';
  var st = document.getElementById('loginStage');
  if (st) st.innerHTML = txt ? '<span class="spinner"></span><span>' + esc(txt) + '</span>' : '';
  var lbl = document.querySelector('.g-card .g-btn .btn-label');
  if (lbl && txt) lbl.textContent = txt;
}
/* Pildora de proceso no bloqueante (guardando / enviando correo):
   se ve que algo esta pasando sin tapar la pantalla. */
var BUSY_COUNT = 0;
function busyPill(txt){
  BUSY_COUNT++;
  var el = document.getElementById('busyPill');
  if (!el) {
    el = document.createElement('div');
    el.id = 'busyPill'; el.className = 'busy-pill'; el.setAttribute('role','status'); el.setAttribute('aria-live','polite');
    document.body.appendChild(el);
  }
  el.innerHTML = '<span class="spinner"></span><span>' + esc(txt || 'Procesando...') + '</span>';
  el.classList.add('on');
  var done = false;
  return function(){
    if (done) return; done = true;
    BUSY_COUNT = Math.max(0, BUSY_COUNT - 1);
    if (!BUSY_COUNT) { var e2 = document.getElementById('busyPill'); if (e2) e2.classList.remove('on'); }
  };
}
var PORTAL_DATA = null, PORTAL_TAB = 'home', CLIENT_SVC_IDX = -2, CATALOG_DATA = [], CLIENT_REQS = [], CLIENT_NOTICES = [], CLIENT_PORTAL_ACTIVE = false, CLIENT_NOTIF_STARTED = false;
var CLIENT_SUB_REQS = [], ADMIN_SUB_REQS = [], ADMIN_AUDIT_LOGS = [], CLIENT_PW_TIMERS = {};
var AUDIT_FILTER = 'today', AUDIT_SEARCH = '', AUDIT_PERSON = '', REQ_TAB = 'pending';
var AUDIT_SEL = '', AUDIT_DETAIL_OPEN = false, AUDIT_ACK = {}, AUDIT_DETAIL_TXT = ''; /* Fase 4: estado de presentación de Actividad */
var PENDING_SUB_REQUEST_ID = null, PENDING_SUB_PRORRATEO = null;
var unsubClientReqs = null;
var ADMIN_REQS = [], RECENT_ACTIVATIONS = [], unsubReqs = null, unsubNotices = null, unsubInvites = null;
var unsubSubReqs = null, unsubClientSubReqs = null, unsubAudit = null, unsubClientPortal = null;
var noticesInitialized = false, invitesInitialized = false, LOGIN_LOGGED = false;
var GEO_API_URL = 'https://passly.cloud-nx.com/api/geo';
var PUSH_API_URL = 'https://passly.cloud-nx.com/api/send-push';
var MAIL_API_URL = 'https://passly.cloud-nx.com/api/send-mail';
/* Correos Passly (Resend vía Worker): nunca contraseñas, solo si hay
   correo, sin bloquear el flujo y sin duplicados (dedupe local +
   Idempotency-Key en Resend). En demo no se manda nada. */
function mailFecha(ts){ try { return new Date(ts||Date.now()).toLocaleDateString('es-MX',{day:'numeric',month:'long',year:'numeric'}); } catch(e){ return ''; } }
function sendPasslyMail(tipo, to, variables, dedupeKey){
  /* Devuelve Promise<boolean>: true solo si el Worker aceptó. Antes
     era fire-and-forget y la bienvenida se perdía si CUR_USER aún
     no existía (disparo antes de que la sesión quedara lista). */
  try {
    if (DEMO_MODE || !CUR_USER || !to || !isValidEmailFormat(String(to).trim())) return Promise.resolve(false);
    var key = tipo + ':' + String(to).toLowerCase() + ':' + (dedupeKey || '');
    var sent = {};
    try { sent = JSON.parse(localStorage.getItem('passly_mail_sent') || '{}') || {}; } catch(e){}
    if (dedupeKey && sent[key]) return Promise.resolve(true);
    var mailDone = busyPill('Enviando correo...');
    return CUR_USER.getIdToken().then(function(idToken){
      return fetch(MAIL_API_URL, { method:'POST', headers:{'Content-Type':'application/json','Authorization':'Bearer '+idToken},
        body: JSON.stringify({ tipo:tipo, to:String(to).trim(), variables:variables||{}, dedupeKey:key }) });
    }).then(function(r){
      if (r && r.ok) {
        if (dedupeKey) { sent[key] = Date.now(); try { localStorage.setItem('passly_mail_sent', JSON.stringify(sent)); } catch(e){} }
        return true;
      }
      return false;
    }).then(function(ok){ mailDone(); return ok; }).catch(function(){ mailDone(); return false; });
  } catch(e){ return Promise.resolve(false); }
}
/* Lista consolidada de servicios activos para correos (sin login ni
   contraseñas, nunca): una línea por servicio. */
function mailServicesList(rows){
  var act = (rows || []).filter(function(r){ return r && !r.paused; });
  if (!act.length) return 'Sin servicios activos por ahora.';
  return act.map(function(r){
    var vence = '';
    if (r.nextDueISO) { try { vence = ' · vence ' + fmt(new Date(r.nextDueISO + 'T12:00:00')); } catch(e){} }
    var monto = (r.totalPay != null && r.totalPay > 0) ? r.totalPay : r.amt;
    return '• ' + (r.svc || 'Servicio') + (r.pfl ? ' (' + r.pfl + ')' : '') + vence + (monto ? ' · ' + money(monto) : '');
  }).join('\n');
}
/* Filas estructuradas para el desglose limpio por servicio en el
   correo (el Worker arma un bloque por servicio). Sin login/clave. */
function mailServicesRows(rows){
  return (rows || []).filter(function(r){ return r && !r.paused; }).slice(0, 20).map(function(r){
    var vence = r.vence || '';
    if (!vence && r.nextDueISO) { try { vence = fmt(new Date(r.nextDueISO + 'T12:00:00')); } catch(e){} }
    var monto = (r.totalPay != null && r.totalPay > 0) ? r.totalPay : r.amt;
    return { svc: r.svc || 'Servicio', pfl: r.pfl || '', vence: vence,
      monto: monto ? money(monto) : '', estado: r.estado || r.shortStatus || r.statusText || 'Activo',
      logo: (r.logo && /^https:\/\//.test(r.logo)) ? r.logo : '' };
  });
}
function clientMailVars(name, svc, vence, monto, detalle, servicios, rows){
  return { CLIENTE:name||'Cliente', SERVICIO:svc||'', VENCE:vence||'', MONTO:monto||'', FECHA:mailFecha(), DETALLE:detalle||'', SERVICIOS:servicios||'', SERVICIOS_ROWS:rows||[] };
}
/* Aviso AL ADMIN cuando un cliente solicita algo (servicio, baja, pago
   o soporte). Antes solo se guardaba el documento en Firestore y el admin
   solo se enteraba si tenia la app abierta: por eso no llegaba aviso.
   Ahora: push FCM a los dispositivos del admin (el Worker solo permite
   a un cliente avisar al admin, nunca a otros clientes) + correo
   'admin_solicitud' forzado a passly@cloud-nx.com en el Worker.
   Nunca contraseñas; en demo no se manda nada. */
var ADMIN_ALERT_EMAIL = 'passly@cloud-nx.com';
function notifyAdminRequest(detalle, servicio, monto, dedupeKey){
  try {
    if (DEMO_MODE || !CUR_USER) return;
    var clientName = (PORTAL_DATA && PORTAL_DATA.name) || CUR_USER.email || 'Cliente';
    var title = 'Passly: nueva solicitud';
    var body = clientName + ' · ' + detalle + (servicio ? ' · ' + servicio : '') + (monto ? ' · ' + monto : '');
    CUR_USER.getIdToken().then(function(idToken){
      return fetch(PUSH_API_URL, { method:'POST', headers:{'Content-Type':'application/json','Authorization':'Bearer '+idToken},
        body: JSON.stringify({ uid: ADMIN_UID, title: title, body: body }) });
    }).catch(function(){});
    sendPasslyMail('admin_solicitud', ADMIN_ALERT_EMAIL,
      clientMailVars(clientName, servicio || detalle, '', monto || '', detalle),
      dedupeKey || (detalle + ':' + Date.now()));
  } catch(e){}
}
/* Recordatorios de pago: al abrir como admin se revisan clientes con
   correo; próximo si vence en 3 días o menos y aún no vence, vencido
   si ya pasó. Una vez por cliente+servicio+mes+tipo. */
function checkPaymentMailReminders(){
  /* Estado de cuenta consolidado: UN correo por cliente con todos
     sus servicios próximos/vencidos de golpe, no uno por servicio.
     Se revisa al abrir como admin; una vez por cliente+mes. */
  try {
    if (DEMO_MODE || USER_ROLE !== 'admin') return;
    buildClientList();
    CL.forEach(function(g){
      var email = (S.clientEmails||{})[g.key]; if (!email) return;
      var dueRows = [], total = 0, nearest = null, anyOverdue = false;
      (g.it||[]).forEach(function(x){
        if (!x.u || x.u.paused) return;
        var b = getBillingInfo(x.u); if (!b || !b.deb || !b.deb.nextD) return;
        var diff = Math.round((b.deb.nextD - today())/864e5);
        var monto = b.totalPay > 0 ? b.totalPay : (+x.u.amount || 0);
        if ((b.totalPay > 0 && diff < 0) || (!b.deb.isCurPaid && diff >= 0 && diff <= 3)) {
          dueRows.push({ svc: x.c.name, pfl: x.u.pfl || '', amt: monto, totalPay: monto, estado: diff < 0 ? 'Vencido' : 'Próximo a vencer', logo: x.c.logo || '',
            nextDueISO: b.deb.nextD.toISOString().slice(0,10), paused: false });
          total += monto;
          if (diff < 0) anyOverdue = true;
          if (!nearest || b.deb.nextD < nearest) nearest = b.deb.nextD;
        }
      });
      if (!dueRows.length) return;
      var mes = mk(nearest || today());
      sendPasslyMail('estado_cuenta', email,
        clientMailVars(g.name, dueRows.length + (dueRows.length === 1 ? ' servicio' : ' servicios'),
          nearest ? fmt(nearest) : '', money(total),
          anyOverdue ? 'Tienes pagos vencidos o por vencer.' : 'Tienes pagos próximos a vencer.',
          mailServicesList(dueRows), mailServicesRows(dueRows)),
        g.key+':estado:'+mes);
    });
  } catch(e){ console.error('checkPaymentMailReminders:', e); }
}
/* FASE 6 (sección 9): endpoint PREPARADO del Worker para cerrar sesiones.
   Todavía NO existe en el Worker: el botón ya manda la llamada autenticada
   con ID token (igual que PUSH_API_URL) y si falla avisa que falta activarlo.
   Nunca se intenta revocar tokens desde el cliente.
   Pendiente en el Worker (Cloudflare + Firebase Admin SDK):
   - Verificar el ID token y que quien pide sea el admin.
   - Cerrar TODAS las sesiones de un uid: revokeRefreshTokens(uid).
   - Cerrar UNA sesión/dispositivo: Firebase no revoca una sola sesión;
     hace falta una lista de sessionId revocados que la app revise al entrar
     (o claims personalizados). El payload ya lleva sessionId para eso.
   - Registrar intentos fallidos (result:'failed') desde el servidor.
   Reglas de Firestore esperadas (documentadas, NO cambiadas desde aquí;
   se publican en la consola de Firebase):
     match /logins/{id} {
       allow create: if request.auth != null && request.resource.data.uid == request.auth.uid;
       allow read: if request.auth != null && request.auth.uid == ADMIN_UID;
       allow update, delete: if false;
     }
     match /audit_logs/{id} {  // igual: solo agregar, lee solo el admin
       allow create: if request.auth != null && request.resource.data.uid == request.auth.uid;
       allow read: if request.auth != null && request.auth.uid == ADMIN_UID;
       allow update, delete: if false;
     }
   Ojo: si solo el admin lee /logins, un cliente no puede consultar su
   historial para calcular newCity/newDevice y esos flags quedan en false;
   el cálculo fino para clientes debería hacerlo el Worker al registrar. */
var REVOKE_API_URL = 'https://passly.cloud-nx.com/api/revoke-session';
var LOGIN_LOGS = null, LOGIN_LOGS_LOADING = false, LOGIN_LOGS_ERR = '';
var SECURITY_DETAIL = '', NOTICES_HIST = null, NOTICES_HIST_LOADING = false, NOTICES_HIST_ERR = '';
var SESSION_ACK = (function(){ try { return JSON.parse(localStorage.getItem('passly_session_ack') || '{}') || {}; } catch (e) { return {}; } })();

/* =========================================================
   TEMA DE INTERFAZ V7 (CLARO / NEGRO OLED / GRAFITO) Y ACENTO
   ========================================================= */
var ACCENTS = [
  ['#2563eb','Azul marca'],
  ['#10b981','Esmeralda'],
  ['#38bdf8','Cielo'],
  ['#f43f5e','Coral'],
  ['#14b8a6','Turquesa'],
  ['#6366f1','Índigo']
];

function hexToRgb(hex){
  var h = String(hex || '#2563eb').replace('#','');
  if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
  var n = parseInt(h, 16);
  if (isNaN(n)) return { r: 37, g: 99, b: 235 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/* Azul vivo para botones/cápsulas: sube la saturación del acento elegido
   y oscurece lo necesario para que el texto blanco conserve contraste. */
function vividAccent(hex){
  var rgb = hexToRgb(hex), r = rgb.r / 255, g = rgb.g / 255, b = rgb.b / 255;
  var mx = Math.max(r, g, b), mn = Math.min(r, g, b), h = 0, d = mx - mn;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  var gray = d < 0.08;
  function hslHex(l){
    var sat = gray ? 0 : 1, c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    var rr = 0, gg = 0, bb = 0;
    if (h < 60) { rr = c; gg = x; } else if (h < 120) { rr = x; gg = c; }
    else if (h < 180) { gg = c; bb = x; } else if (h < 240) { gg = x; bb = c; }
    else if (h < 300) { rr = x; bb = c; } else { rr = c; bb = x; }
    function ch(v){ var n = Math.round((v + m) * 255).toString(16); return n.length < 2 ? '0' + n : n; }
    return '#' + ch(rr) + ch(gg) + ch(bb);
  }
  function lumOf(v){
    var q = hexToRgb(v);
    function f(n){ n /= 255; return n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4); }
    return 0.2126 * f(q.r) + 0.7152 * f(q.g) + 0.0722 * f(q.b);
  }
  var l = 0.48, out = hslHex(l);
  while (l > 0.28 && (1.05 / (lumOf(out) + 0.05)) < 4.5) { l -= 0.02; out = hslHex(l); }
  return out;
}

function applyTheme(theme, accent){
  var t = theme || (S.settings && S.settings.theme) || localStorage.getItem('passly-theme-v7') || 'light';
  var a = accent || (S.settings && S.settings.accent) || localStorage.getItem('passly-accent-v7') || '#2563eb';
  var r = document.documentElement.style;
  var themes = {
    light: {
      bg:'#f5f7f6', sb:'#f5f7f6', sf:'#ffffff', sc:'#f5f7f6', sh:'#eef1f0', sx:'#e3e8e6',
      ln:'#e3e8e6', ls:'#eef1f0', tx:'#14201d', mu:'#5b6b66', cs:'light',
      ok:'#047857', okBg:'#d1fae5', bad:'#dc2626', badBg:'#fee2e2', warn:'#b45309', warnBg:'#fef3c7', warnLn:'#f59e0b',
      shSm:'none', shMd:'0 10px 30px rgba(15, 23, 42, 0.12)'
    },
    oled: {
      bg:'#000000', sb:'#000000', sf:'#0a0a0a', sc:'#050505', sh:'#171717', sx:'#262626',
      ln:'#262626', ls:'#1a1a1a', tx:'#fafafa', mu:'#a3a3a3', cs:'dark',
      ok:'#4ade80', okBg:'rgba(74,222,128,.16)', bad:'#f87171', badBg:'rgba(248,113,113,.16)', warn:'#fbbf24', warnBg:'rgba(251,191,36,.16)', warnLn:'#f59e0b',
      shSm:'none', shMd:'0 16px 40px rgba(0,0,0,0.75)'
    },
    slate: {
      bg:'#0d1117', sb:'#0d1117', sf:'#161b22', sc:'#0d1117', sh:'#21262d', sx:'#30363d',
      ln:'#30363d', ls:'#21262d', tx:'#e6edf3', mu:'#8b949e', cs:'dark',
      ok:'#4ade80', okBg:'rgba(74,222,128,.16)', bad:'#f87171', badBg:'rgba(248,113,113,.16)', warn:'#fbbf24', warnBg:'rgba(251,191,36,.16)', warnLn:'#f59e0b',
      shSm:'none', shMd:'0 16px 40px rgba(0,0,0,0.55)'
    }
  };
  var pal = themes[t] || themes.light;
  r.setProperty('--bg', pal.bg);
  r.setProperty('--sidebar-bg', pal.sb);
  r.setProperty('--surface', pal.sf);
  r.setProperty('--surface-c', pal.sc);
  r.setProperty('--surface-high', pal.sh);
  r.setProperty('--surface-highest', pal.sx);
  r.setProperty('--line', pal.ln);
  r.setProperty('--line-subtle', pal.ls);
  r.setProperty('--tx', pal.tx);
  r.setProperty('--mu', pal.mu);
  r.setProperty('--ok', pal.ok);
  r.setProperty('--ok-bg', pal.okBg);
  r.setProperty('--bad', pal.bad);
  r.setProperty('--bad-bg', pal.badBg);
  r.setProperty('--warn', pal.warn);
  r.setProperty('--warn-bg', pal.warnBg);
  r.setProperty('--warn-line', pal.warnLn);
  r.setProperty('--shadow-sm', pal.shSm);
  r.setProperty('--shadow-md', pal.shMd);
  r.setProperty('color-scheme', pal.cs);
  document.documentElement.setAttribute('data-theme', t);

  /* Acento por defecto: azul marca #2563eb (decisión de Nando, no el verde
     de Claude); en oscuro manda el azul claro Material #a8c7fa con texto
     oscuro encima. Un acento elegido por el usuario sobrescribe --primary. */
  var isDefaultAccent = (a === '#2563eb');
  var primary = (isDefaultAccent && t !== 'light') ? '#a8c7fa' : a;
  var rgb = hexToRgb(primary);
  var lum = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b);
  r.setProperty('--primary', primary);
  r.setProperty('--primary-container', (isDefaultAccent && t === 'light') ? '#dbeafe' : 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',' + (t === 'light' ? '0.11' : '0.14') + ')');
  r.setProperty('--on-primary', (isDefaultAccent && t !== 'light') ? '#0d1117' : (lum > 165 ? '#000000' : '#ffffff'));
  r.setProperty('--primary-ink', (t === 'light' && isDefaultAccent) ? '#1d4ed8' : primary);
  /* Saturación original: sin impulso de viveza, el acento tal cual. */
  r.setProperty('--primary-vivid', primary);
  r.setProperty('--on-primary-vivid', (isDefaultAccent && t !== 'light') ? '#0d1117' : (lum > 165 ? '#000000' : '#ffffff'));

  var meta = document.getElementById('metaTheme');
  if (meta) meta.setAttribute('content', pal.bg);
  try {
    localStorage.setItem('passly-theme-v7', t);
    localStorage.setItem('passly-accent-v7', a);
  } catch(e){}
}

function setThemePref(theme, accent){
  if (!S.settings) S.settings = {};
  if (theme) S.settings.theme = theme;
  if (accent) S.settings.accent = accent;
  applyTheme(S.settings.theme, S.settings.accent);
  save();
  if (USER_ROLE === 'admin') render();
  else if (USER_ROLE === 'client') renderClientPortal();
  else renderLogin(false);
}

function cycleQuickTheme(){
  var cur = (S.settings && S.settings.theme) || localStorage.getItem('passly-theme-v7') || 'light';
  var next = cur === 'light' ? 'oled' : (cur === 'oled' ? 'slate' : 'light');
  setThemePref(next, null);
  toast('Tema: ' + (next === 'light' ? 'Claro v7' : (next === 'oled' ? 'Negro OLED' : 'Grafito')));
}

if (FIREBASE_CONFIG.apiKey && window.firebase) {
  try {
    firebase.initializeApp(FIREBASE_CONFIG);
    auth = firebase.auth();
    db = firebase.firestore();
    try { db.settings({ experimentalForceLongPolling: true, merge: true }); } catch (se) {}
    FB_READY = true;
  } catch (e) { console.error(e); }
}

/* =========================================================
   NOTIFICACIONES PUSH (FCM) - solo funciones, sin cambios visuales
   La clave VAPID es publica (no es una contrasena).
   ========================================================= */
var PASSLY_VERSION = '15.2.2';
var FCM_VAPID_KEY = 'BPHmUs6CXRALhs-9hy0JikVOPfaA5MiLakuuUE8IKZDq6iz1Pq-gvUYF9OWLtw9GXjfhqtDWXXF8eNlhj8Oj7QY';
var FCM_MESSAGING = null, FCM_TOKEN = null;
function setupFCM(user, role){
  if (DEMO_MODE) return;
  try {
    if (!FB_READY || !window.firebase || !firebase.messaging) return;
    if (!firebase.messaging.isSupported || !firebase.messaging.isSupported()) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!user || !db) return;
    if (!FCM_MESSAGING) {
      FCM_MESSAGING = firebase.messaging();
      FCM_MESSAGING.onMessage(function(payload){
        var n = (payload && payload.notification) || {};
        var t = n.title || 'Passly';
        var b = n.body || (payload && payload.data && payload.data.body) || '';
        if (typeof fireLocalNotif === 'function') fireLocalNotif(t, b);
        else if (typeof toast === 'function') toast(t + (b ? ': ' + b : ''));
      });
    }
    var regPromise = ('serviceWorker' in navigator)
      ? navigator.serviceWorker.getRegistration().then(function(reg){
          return reg || navigator.serviceWorker.register('./sw.js');
        }).catch(function(){ return null; })
      : Promise.resolve(null);
    regPromise.then(function(reg){
      var opts = { vapidKey: FCM_VAPID_KEY };
      if (reg) opts.serviceWorkerRegistration = reg;
      return FCM_MESSAGING.getToken(opts);
    }).then(function(token){
      if (!token) return;
      FCM_TOKEN = token;
      /* El token es POR DISPOSITIVO, no por cuenta: un cliente puede
         tener Passly en varios telefonos y cada uno tiene su token.
         Por eso se guarda uno por dispositivo, con un id propio de
         este navegador, en fcmTokens/{uid}/devices/{deviceId}.
         El ultimo dispositivo ya NO borra a los demas. */
      var deviceId = null;
      try {
        deviceId = localStorage.getItem('passly_device_id');
        if (!deviceId) {
          deviceId = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
          localStorage.setItem('passly_device_id', deviceId);
        }
      } catch (e) { deviceId = 'dev_default'; }
      return db.collection('fcmTokens').doc(user.uid).collection('devices').doc(deviceId).set({
        token: token, uid: user.uid, deviceId: deviceId, email: user.email || '', role: role || USER_ROLE || '',
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
    }).catch(function(e){ console.error('FCM setup error:', e); });
  } catch (e) { console.error('FCM setup error:', e); }
}

var FCM_PROMPT_SHOWN = false;
/* Aviso al entrar al portal del cliente si las notificaciones
   NO estan activas en ESTE dispositivo (no por cuenta).
   Solo se muestra una vez por sesion. No pide el permiso
   directo: muestra el mensaje y el cliente decide tocar Activar. */
/* Detección iOS (v15): en iPhone/iPad las notificaciones web solo funcionan
   con iOS 16.4 o posterior Y con Passly agregado a la pantalla de inicio
   (PWA). En Safari normal no hay push: hay que mostrar cómo instalarla. */
function isIOSDevice(){
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}
function isIOSPWAInstalled(){
  return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || !!window.navigator.standalone;
}
function iosVersionBelow164(){
  var m = (navigator.userAgent || '').match(/OS (\d+)_(\d+)/);
  if (!m) return false;
  var maj = parseInt(m[1], 10), min = parseInt(m[2], 10);
  return maj < 16 || (maj === 16 && min < 4);
}
function openIOSInstallHint(){
  var oldVer = iosVersionBelow164();
  openS('<h2>'+ic('notifications_off')+' Activa las notificaciones en iPhone</h2>' +
    '<p>En iPhone, las notificaciones web solo funcionan con <b>iOS 16.4 o posterior</b> y con Passly <b>agregado a tu pantalla de inicio</b>. En Safari normal no te pueden llegar los avisos.</p>' +
    (oldVer ? '<p style="color:var(--warn);font-weight:600">Tu iPhone parece tener una versión anterior a iOS 16.4: actualízalo primero en Ajustes &gt; General &gt; Actualización de software.</p>' : '') +
    '<p><b>Para instalar Passly:</b></p>' +
    '<p>1. Toca <b>Compartir</b> (el cuadro con la flecha hacia arriba) en la barra de Safari.<br>2. Toca <b>Agregar a pantalla de inicio</b>.<br>3. Abre Passly desde el ícono nuevo de tu inicio y toca <b>Activar notificaciones</b> en Mi perfil.</p>' +
    '<div class="acts"><button class="btn" onclick="closeS()">Entendido</button></div>');
}
function maybeAskNotifPrompt(){
  try {
    if (DEMO_MODE) return;
    if (FCM_PROMPT_SHOWN) return;
    FCM_PROMPT_SHOWN = true;
    if (!('Notification' in window) || typeof openS !== 'function') return;
    var st = Notification.permission;
    if (st === 'granted') return;
    if (isIOSDevice() && !isIOSPWAInstalled()) { openIOSInstallHint(); return; }
    if (st === 'denied') {
      if (isIOSDevice()) {
        openS('<h2>'+ic('notifications_off')+' Activa las notificaciones</h2><p>Las notificaciones de Passly están bloqueadas en este iPhone. Para activarlas: ve a <b>Ajustes &gt; Passly &gt; Notificaciones</b> y actívalas. Luego vuelve a entrar y toca "Volver a activar notificaciones" en Mi perfil.</p><div class="acts"><button class="btn" onclick="closeS()">Entendido</button></div>');
        return;
      }
      openS('<h2>'+ic('notifications_off')+' Activa las notificaciones</h2><p>Chrome bloqueó las notificaciones de Passly en este dispositivo, por eso no te llegan los avisos importantes, como cambios de contraseña, pagos verificados y avisos de tu servicio.</p><p>Para activarlas: toca el candado junto a la dirección, entra a <b>Permisos del sitio &gt; Notificaciones</b> y ponlo en <b>Permitir</b>. Luego vuelve a entrar y toca "Volver a activar notificaciones" en Mi perfil.</p><div class="acts"><button class="btn" onclick="closeS()">Entendido</button></div>');
      return;
    }
    openS('<h2>'+ic('notifications')+' Activa las notificaciones</h2><p>Por favor activa las notificaciones en este dispositivo. Por ahí te vamos a avisar cosas importantes: cambios de contraseña, pagos verificados, servicios activados y avisos de tu cuenta.</p><p>Si no las activas, no te va a llegar nada aunque te mandemos el aviso.</p><div class="acts"><button class="btn g" onclick="closeS()">Ahora no</button><button class="btn" onclick="closeS();askNotifPerm()">Activar notificaciones</button></div>');
  } catch (e) {}
}

/* Acerca de: version, Aviso de Privacidad y Terminos y Condiciones.
   Los textos legales viven en /legal/ como paginas propias,
   con la misma identidad visual de Passly. */
function openAbout(){
  openS('<h2>'+ic('info')+' Acerca de Passly</h2>' +
    '<p><b>Versión ' + PASSLY_VERSION + '</b></p>' +
    '<p>Gestor de suscripciones y cobros. Esta versión incluye notificaciones push, cliente de prueba, avisos que se pueden borrar y envío automático de avisos.</p>' +
    '<p style="margin-top:10px">Créditos: creado por Nando, con Muse en el diseño y el desarrollo.</p>' +
    '<div class="acts" style="flex-direction:column;align-items:stretch">' +
    '<a class="btn g" style="width:100%;display:flex" target="_blank" rel="noopener" href="legal/aviso-de-privacidad.html">Aviso de Privacidad</a>' +
    '<a class="btn g" style="width:100%;display:flex" target="_blank" rel="noopener" href="legal/terminos-y-condiciones.html">Términos y Condiciones</a>' +
    '<button class="btn g" onclick="closeS()">Cerrar</button></div>');
}
function openPrivacy(){ window.open('legal/aviso-de-privacidad.html', '_blank'); }
function openTerms(){ window.open('legal/terminos-y-condiciones.html', '_blank'); }

/* Historial de avisos enviados (admin): todos los avisos de la
   coleccion notices, los mas recientes primero, con cliente, titulo,
   fecha y si ya lo leyo. Sirve para comprobar que un aviso se envio. */
async function openNoticesHistory(){
  if (!db || USER_ROLE !== 'admin') return;
  view = 'security'; SECURITY_DETAIL = 'avisos';
  NOTICES_HIST_LOADING = true; NOTICES_HIST_ERR = '';
  render(); window.scrollTo(0, 0);
  try {
    var snap = await db.collection('notices').orderBy('createdAt', 'desc').limit(50).get();
    var uidToName = {};
    Object.keys(S.portalMap || {}).forEach(function(k){ uidToName[S.portalMap[k]] = k; });
    NOTICES_HIST = snap.docs.map(function(doc){
      var n = doc.data() || {};
      var key = uidToName[n.uid] || '';
      var cli = CL.find(function(g){ return g.key === key; });
      return { name: cli ? cli.name : (key || 'Cliente'), title: n.title || '', body: n.body || '', read: !!n.read, createdAt: n.createdAt || 0 };
    });
  } catch (e) {
    NOTICES_HIST = [];
    NOTICES_HIST_ERR = 'No se pudo cargar el historial. Revisa tu conexión.';
  }
  NOTICES_HIST_LOADING = false;
  if (view === 'security') render();
}
function noticesHistoryHtml(){
  var head = '<button type="button" class="sets-back" onclick="SECURITY_DETAIL=\'\';render();window.scrollTo(0,0)">‹ Seguridad</button>' +
    '<div class="page-head"><div><h1>' + ic('campaign', 'color:var(--primary-vivid);vertical-align:-4px') + ' Historial de avisos enviados</h1>' +
    '<p>Avisos enviados a tus clientes, del más reciente al más antiguo.</p></div></div>';
  if (NOTICES_HIST_LOADING) return head + '<div class="card" style="text-align:center;padding:32px 20px"><div class="spinner lg-spin" style="margin:0 auto 14px"></div><p>Cargando avisos...</p></div>';
  if (NOTICES_HIST_ERR) return head + emptyState('error', 'No se pudo cargar', NOTICES_HIST_ERR, '<button class="btn" onclick="openNoticesHistory()">' + ic('autorenew') + ' Reintentar</button>');
  if (!NOTICES_HIST || !NOTICES_HIST.length) return head + emptyState('campaign', 'Sin avisos enviados', 'Todavía no se ha enviado ningún aviso.');
  return head + '<div class="security-rows">' + NOTICES_HIST.map(function(n){
    var when = n.createdAt ? new Date(n.createdAt).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    return '<div class="sess-card"><div class="sess-head">' +
      '<span class="sess-ico" aria-hidden="true">' + ic('campaign') + '</span>' +
      '<div class="sess-main"><b>' + esc(n.name) + '</b>' +
      '<span class="sess-sub">' + esc(n.title) + (n.body ? ' · ' + esc(n.body) : '') + '</span>' +
      '<span class="sess-ip">' + esc(when) + '</span></div>' +
      '<span class="chip-state ' + (n.read ? 'ok' : 'warn') + '">' + (n.read ? 'Leído' : 'Sin leer') + '</span>' +
    '</div></div>';
  }).join('') + '</div>';
}

function sanitizeState(obj){
  if (!obj || typeof obj !== 'object') obj = {};
  if (!Array.isArray(obj.accounts)) obj.accounts = [];
  obj.accounts.forEach(function(c){ if (c && !Array.isArray(c.users)) c.users = []; });
  if (!obj.settings || typeof obj.settings !== 'object') obj.settings = {};
  if (!obj.portalMap || typeof obj.portalMap !== 'object') obj.portalMap = {};
  if (!obj.clientTags || typeof obj.clientTags !== 'object') obj.clientTags = {};
  if (!obj.clientEmails || typeof obj.clientEmails !== 'object') obj.clientEmails = {};
  if (!obj.portalRevoked || typeof obj.portalRevoked !== 'object') obj.portalRevoked = {};
  if (!obj.pendingInvites || typeof obj.pendingInvites !== 'object') obj.pendingInvites = {};
  /* EmailJS ya no se usa (correos por Resend/Worker): se limpian sus
     claves viejas para que no queden guardadas ni se vuelvan a pedir. */
  if (obj.settings) { delete obj.settings.ejsService; delete obj.settings.ejsTemplate; delete obj.settings.ejsKey; }
  return obj;
}

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function(){});
try {
  var raw = localStorage.getItem(KEY);
  if (raw) S = sanitizeState(JSON.parse(raw));
} catch(e) { S = sanitizeState({}); }
applyTheme();

function withTimeout(promise, ms){
  return Promise.race([
    promise,
    new Promise(function(_, reject){ setTimeout(function(){ reject(new Error('timeout')); }, ms || 5000); })
  ]);
}

var syncTimer = null;
function save() {
  if (DEMO_MODE) return; /* Demo: todo queda en memoria, nunca se guardan datos reales. */
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e) {}
  if (FB_READY && USER_ROLE === 'admin' && db) {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(function(){
      var saveDone = busyPill('Guardando...');
      db.collection('admin').doc('datos').set(S).then(saveDone).catch(function(e){ saveDone(); console.error('Sync error:', e); });
      syncCatalog();
    }, 600);
  }
}

function syncCatalog(){
  if (!FB_READY || USER_ROLE !== 'admin' || !db) return;
  var items = [];
  S.accounts.forEach(function(c){
    var free = (c.slots || 4) - (c.users ? c.users.length : 0);
    if (free > 0 && c.hideCatalog !== true) {
      var price = +c.catalogPrice || 0;
      if (!price && c.users && c.users.length) price = +c.users[0].amount || 0;
      if (!price && c.cost) price = Math.ceil((+c.cost || 0) / (c.slots || 4));
      items.push({ id: c.id, name: c.name, logo: c.logo || '', price: price, free: free, mode: c.mode || 'cred' });
    }
  });
  db.collection('catalog').doc('public').set({
    items: items,
    mpLink: safeHttpsUrl(S.settings && S.settings.mpLink),
    adminWa: (S.settings && S.settings.adminWa) || '',
    updatedAt: Date.now()
  }).catch(function(e){ console.error('Catalog sync error:', e); });
}

var $ = function(s){ return document.querySelector(s); };
function uid(){ return Math.random().toString(36).slice(2,9); }

/* FUNCIÓN esc() CORREGIDA PARA ESCAPAR &, <, >, " Y ' */
function esc(s){
  return String(s||'').replace(/[&<>"']/g, function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
/* Seguridad (18 dic 2026): esc() no basta dentro de onclick="fn('...')",
   porque el navegador convierte &#39; de vuelta a ' antes de ejecutar
   el JS, y encodeURIComponent() no codifica la comilla simple.
   encArg() protege el argumento completo; se lee con decodeURIComponent. */
function encArg(v){
  return encodeURIComponent(String(v == null ? '' : v)).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29');
}
function isSafeDataImage(v){
  return /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/.test(String(v || ''));
}
function safeHttpsUrl(v){
  v = String(v || '').trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : '';
}
/* Codigo de invitacion criptografico (antes Math.random). */
function genInviteCode(){
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', out = '';
  while (out.length < 8) {
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    for (var i = 0; i < bytes.length && out.length < 8; i++) {
      if (bytes[i] < 248) out += chars[bytes[i] % chars.length];
    }
  }
  return 'PASS-' + out;
}
/* Borra invitaciones de un cliente. onlyUnused=true deja las ya usadas
   (el listener del admin las necesita para vincular el portal). */
async function deleteInvitesForClient(key, onlyUnused){
  var res = { deleted: 0, failed: 0 };
  if (!db || !key) return res;
  try {
    var q = db.collection('invites').where('clientKey', '==', key);
    if (onlyUnused) q = q.where('used', '==', false);
    var snap = await q.get();
    for (var i = 0; i < snap.docs.length; i++) {
      try { await snap.docs[i].ref.delete(); res.deleted++; }
      catch (e) { res.failed++; console.error('deleteInvitesForClient:', e); }
    }
  } catch (e) { res.failed++; console.error('deleteInvitesForClient:', e); }
  return res;
}
/* ===== Baja/eliminación sin resurrección (18 dic 2026) =====
   Bug: al dar de baja a un cliente y volver a registrarlo con el
   mismo nombre/número, el portal antiguo se resincronizaba. Causas:
   portalMap quedaba vinculado al quitar el último servicio,
   saveUser() buscaba un portal viejo por nombre y lo revinculaba, y
   el listener de invitaciones usadas revinculaba códigos viejos.
   Ahora la baja deja una "tumba" (portalRevoked) con el UID viejo:
   ese UID nunca se vuelve a vincular solo; para que el cliente
   regrese hay que generarle un código NUEVO y que lo active. */
function portalRevokedFor(key, phone){
  var map = (S && S.portalRevoked) || {};
  if (key && map[key]) return map[key];
  var ph = String(phone || '').replace(/\D/g, '');
  if (ph) {
    var ks = Object.keys(map);
    for (var i = 0; i < ks.length; i++) {
      if (map[ks[i]] && String(map[ks[i]].phone || '').replace(/\D/g, '') === ph) return map[ks[i]];
    }
  }
  return null;
}
function isRevokedPortalUid(key, uid, phone){
  if (!uid) return false;
  var t = portalRevokedFor(key, phone);
  return !!(t && t.uid && t.uid === uid);
}
function markPortalRevoked(key, phone, uid){
  if (!key) return;
  if (!S.portalRevoked) S.portalRevoked = {};
  var prev = S.portalRevoked[key] || {};
  S.portalRevoked[key] = {
    uid: uid || prev.uid || '',
    phone: String(phone || prev.phone || '').replace(/\D/g, ''),
    at: Date.now()
  };
}
function clientStillExists(key){
  buildClientList();
  return CL.some(function(g){ return g.key === key; });
}
function clientHasActiveService(key){
  buildClientList();
  var g = CL.find(function(x){ return x.key === key; });
  return !!(g && (g.it || []).some(function(x){ return !x.u.paused; }));
}
/* Corta el vínculo con el portal: tumba + fuera portalMap, doc del
   portal, TODAS las invitaciones (usadas y sin usar), tokens FCM,
   avisos y solicitudes de ese UID. Con full=true también limpia los
   datos por nombre (etiqueta/correo/forma de pago) para que un
   re-registro con el mismo nombre/número arranque de cero. */
async function purgeClientPortal(key, displayName, phone, uidHint, full){
  var res = { uid: '', failures: 0 };
  if (!key) return res;
  var uids = {};
  function addUid(u){ if (u) uids[u] = true; }
  addUid(uidHint);
  addUid((S.portalMap || {})[key]);
  var tomb = portalRevokedFor(key, phone);
  if (tomb) addUid(tomb.uid);
  /* Tumba y desvínculo locales primero: aunque Firestore falle, el
     UID viejo ya no se puede revincular desde esta app. */
  markPortalRevoked(key, phone, Object.keys(uids)[0] || '');
  if (S.portalMap) delete S.portalMap[key];
  if (S.pendingInvites) delete S.pendingInvites[key];
  if (full) {
    if (S.clientTags) delete S.clientTags[key];
    if (S.clientEmails) delete S.clientEmails[key];
    if (S.clientBilling) delete S.clientBilling[key];
  }
  save();
  if (!db) return res;
  try {
    /* Portales huérfanos con el mismo nombre o el mismo número. */
    var queries = [];
    if (displayName) queries.push(db.collection('portal').where('name', '==', displayName).get());
    var ph = String(phone || '').replace(/\D/g, '');
    if (ph) queries.push(db.collection('portal').where('phone', '==', ph).get());
    var invSnap = await db.collection('invites').where('clientKey', '==', key).get().catch(function(){ return null; });
    if (invSnap) invSnap.docs.forEach(function(d){ var v = d.data() || {}; addUid(v.usedBy); });
    var snaps = await Promise.all(queries.map(function(q){ return q.catch(function(){ return null; }); }));
    buildClientList();
    var linkedElsewhere = {};
    Object.keys(S.portalMap || {}).forEach(function(k){ if (k !== key && S.portalMap[k]) linkedElsewhere[S.portalMap[k]] = true; });
    snaps.forEach(function(snap){ if (snap) snap.docs.forEach(function(d){
      var pd = d.data() || {};
      var sameKey = String(pd.name || '').trim().toLowerCase() === key;
      if (sameKey || !linkedElsewhere[d.id]) addUid(d.id);
    }); });
  } catch (e) { res.failures++; console.error('purgeClientPortal lookup:', e); }
  /* La tumba guarda el UID principal ya localizado. */
  var uidList = Object.keys(uids);
  if (uidList.length) { markPortalRevoked(key, phone, uidList[0]); save(); }
  res.uid = uidList[0] || '';
  for (var ui = 0; ui < uidList.length; ui++) {
    var uid = uidList[ui];
    try { await db.collection('portal').doc(uid).delete(); } catch (e) { res.failures++; console.error('purge portal:', e); }
    try {
      var devSnap = await db.collection('fcmTokens').doc(uid).collection('devices').get();
      for (var i = 0; i < devSnap.docs.length; i++) { try { await devSnap.docs[i].ref.delete(); } catch (e) { res.failures++; } }
      await db.collection('fcmTokens').doc(uid).delete();
    } catch (e) { res.failures++; console.error('purge fcm:', e); }
    var cols = ['notices', 'requests', 'subscription_requests'];
    for (var ci = 0; ci < cols.length; ci++) {
      try {
        var snap2 = await db.collection(cols[ci]).where('uid', '==', uid).get();
        for (var j = 0; j < snap2.docs.length; j++) { try { await snap2.docs[j].ref.delete(); } catch (e) { res.failures++; } }
      } catch (e) { res.failures++; console.error('purge ' + cols[ci] + ':', e); }
    }
  }
  var invRes = await deleteInvitesForClient(key, false);
  res.failures += invRes.failed;
  return res;
}
/* Vencimiento de un código: expiresAt, o createdAt + 7 días en
   códigos viejos sin expiresAt. Sin fechas = código antiguo, inválido. */
function inviteExpiresAt(inv){
  if (!inv) return 0;
  if (inv.expiresAt) return Number(inv.expiresAt) || 0;
  if (inv.createdAt) return (Number(inv.createdAt) || 0) + (7 * 864e5);
  return 0;
}
/* Un servicio pausado no lleva credenciales en portal ni invitaciones. */
function stripPausedCredentials(d){
  if (d && Array.isArray(d.rows)) d.rows.forEach(function(r){
    if (r && r.paused) { r.pw = ''; r.login = ''; r.hasPw = false; }
  });
  return d;
}

function money(n){ return '$' + (+n||0).toLocaleString('es-MX', { maximumFractionDigits: 2 }); }
/* ICONOS SVG EN LINEA (v15): reemplazo de la fuente de iconos.
   AdGuard bloquea la fuente y se veia el nombre del icono como texto.
   Estilo igual que los SVG de la landing: viewBox 24, trazo 1.5px, currentColor. */
var ICONS = {
  'account_balance_wallet': '<path d="M3 7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v1"/><path d="M3 6v12a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5"/><path d="M16 13h.01"/>',
  'account_circle': '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="9" r="3"/><path d="M6.3 18.8c1-2.7 3-4 5.7-4s4.7 1.3 5.7 4"/>',
  'add': '<path d="M12 5v14M5 12h14"/>',
  'add_circle': '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  'add_shopping_cart': '<path d="M3 4h2l2.4 11.2A2 2 0 0 0 9.4 17H18a2 2 0 0 0 2-1.6L21.5 8H6"/><circle cx="10" cy="20" r="1.4"/><circle cx="17.5" cy="20" r="1.4"/><path d="M17.5 11.5v5M15 14h5"/>',
  'admin_panel_settings': '<path d="M12 3l7 3v5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6l7-3z"/><path d="M9 12l2 2 4-4.5"/>',
  'arrow_forward': '<path d="M4 12h15"/><path d="M13 6l6 6-6 6"/>',
  'autorenew': '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 3v5h-5"/>',
  'calculate': '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7.5h6"/><path d="M9 12h.01M12 12h.01M15 12h.01M9 15.5h.01M12 15.5h.01M15 15.5h.01"/>',
  'calendar_month': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4M16 3v4"/><path d="M8 15h2.5"/>',
  'calendar_today': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4M16 3v4"/>',
  'campaign': '<path d="M3 10.5v3l3.5.8L18 19V5L6.5 9.7 3 10.5z"/><path d="M18.5 8.5a4 4 0 0 1 0 7"/><path d="M8.5 15.5V19a1.5 1.5 0 0 0 3 0v-2.7"/>',
  'celebration': '<path d="M12 13L5 21h14l-7-8z"/><path d="M12 13V4"/><path d="M9.5 8L7 5.5M14.5 8L17 5.5M12 6.5V3.5"/>',
  'chat': '<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5z"/>',
  'check': '<path d="M4 12.5l5 5L20 6.5"/>',
  'check_circle': '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9"/>',
  'chevron_right': '<path d="M9 6l6 6-6 6"/>',
  'close': '<path d="M6 6l12 12M18 6L6 18"/>',
  'cloud_sync': '<path d="M7 18a4.5 4.5 0 1 1 .6-8.96A5.5 5.5 0 0 1 18.3 11 3.5 3.5 0 0 1 17.5 18H7z"/><path d="M9.5 13.5l-1.5 1.5 1.5 1.5M14.5 10.5l1.5-1.5-1.5-1.5"/>',
  'cloud_upload': '<path d="M7 18a4.5 4.5 0 1 1 .6-8.96A5.5 5.5 0 0 1 18.3 11 3.5 3.5 0 0 1 17.5 18H7z"/><path d="M12 12v6M9.5 15.5L12 13l2.5 2.5"/>',
  'content_copy': '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  'contrast': '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18V3z" fill="currentColor" stroke="none"/>',
  'credit_card': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M7 15h4"/>',
  'file_download': '<path d="M12 4v11M7.5 11L12 15.5 16.5 11"/><path d="M4.5 19.5h15"/>',
  'file_upload': '<path d="M12 15.5v-11M7.5 9L12 4.5 16.5 9"/><path d="M4.5 19.5h15"/>',
  'dataset': '<ellipse cx="12" cy="5.5" rx="8" ry="2.5"/><path d="M4 5.5V12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5V5.5"/><path d="M4 12v6.5c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5V12"/>',
  'delete': '<path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6.5 7l.9 12.2A1 1 0 0 0 8.4 20h7.2a1 1 0 0 0 1-.8L17.5 7"/><path d="M10 11v6M14 11v6"/>',
  'devices': '<rect x="2.5" y="4" width="14" height="11" rx="2"/><path d="M6 19h7"/><rect x="16.5" y="9" width="5" height="11" rx="1.5"/>',
  'edit': '<path d="M4 20l1-4L16.5 4.5a2.12 2.12 0 0 1 3 3L8 19l-4 1z"/>',
  'error': '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V13"/><path d="M12 16.5h.01"/>',
  'event_available': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4M16 3v4"/><path d="M9 15.5l2 2 4-4"/>',
  'event_busy': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4M16 3v4"/><path d="M9.5 14.5l5 5M14.5 14.5l-5 5"/>',
  'expand_less': '<path d="M6 15l6-6 6 6"/>',
  'expand_more': '<path d="M6 9l6 6 6-6"/>',
  'group': '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 20c.7-3 2.8-4.5 5.5-4.5s4.8 1.5 5.5 4.5"/><circle cx="17" cy="9.5" r="2.5"/><path d="M15.8 15.6c2.4.3 4 1.6 4.6 4"/>',
  'history': '<path d="M4.5 12a7.5 7.5 0 1 1 2.2 5.3"/><path d="M4.5 20v-5h5"/><path d="M12 7.5V12l3 2"/>',
  'home': '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-6h4v6"/>',
  'hourglass_empty': '<path d="M7 3h10M7 21h10"/><path d="M8 3c0 6 8 6 8 9s-8 3-8 9M16 3c0 6-8 6-8 9s8 3 8 9"/>',
  'image': '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 3 3 4-4 4 4"/>',
  'inbox': '<path d="M4 13l2.5-8h11L20 13v6a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-6z"/><path d="M4 13h5l1.5 2h3L15 13h5"/>',
  'info': '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.5h.01"/>',
  'key': '<circle cx="8" cy="14" r="4.5"/><path d="M11.5 10.5L20 2"/><path d="M16 6l2.5 2.5M13.5 8.5L16 11"/>',
  'layers': '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
  'location_on': '<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  'lock': '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  'lock_open': '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.8-1.3"/>',
  'logout': '<path d="M15 3h4a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-4"/><path d="M3 12h12"/><path d="M11 8l4 4-4 4"/>',
  'mail': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>',
  'notifications': '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 19a2 2 0 0 0 4 0"/>',
  'notifications_active': '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 19a2 2 0 0 0 4 0"/><path d="M18.5 3.5a4.2 4.2 0 0 1 0 5.5"/>',
  'notifications_off': '<path d="M6.5 9a5.5 5.5 0 0 1 10.8-1.4M18 9c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 19a2 2 0 0 0 4 0"/><path d="M4 4l16 16"/>',
  'pause_circle': '<circle cx="12" cy="12" r="9"/><path d="M10 9.5v5M14 9.5v5"/>',
  'payments': '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.8"/><path d="M6.5 9.5h.01M17.5 14.5h.01"/>',
  'person': '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.2-3.2 3.8-5 7-5s5.8 1.8 7 5"/>',
  'person_add': '<circle cx="10" cy="8" r="3.2"/><path d="M3.5 19.5c.9-2.9 3.3-4.5 6.5-4.5 1 0 1.9.2 2.7.6"/><path d="M18 8v6M15 11h6"/>',
  'photo_camera': '<path d="M4 8h2.6L8.5 5.5h7L17.4 8H20a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.2"/>',
  'public': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.8 2.6 4 5.6 4 9s-1.2 6.4-4 9c-2.8-2.6-4-5.6-4-9s1.2-6.4 4-9z"/>',
  'receipt': '<path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21V3z"/><path d="M9.5 8h5M9.5 12h5"/>',
  'receipt_long': '<path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21V3z"/><path d="M9.5 8h5M9.5 12h5M9.5 16h3"/>',
  'save': '<path d="M5 3h11l3 3v15H5V3z"/><path d="M8 3v5h7V3"/><rect x="8" y="13" width="8" height="6"/>',
  'schedule': '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  'search': '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
  'send': '<path d="M21 3L10.5 13.5"/><path d="M21 3L14 21l-3.5-7.5L3 10l18-7z"/>',
  'settings': '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.9 1.9M16.6 16.6l1.9 1.9M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9"/>',
  'shield': '<path d="M12 3l7 3v5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6l7-3z"/>',
  'smartphone': '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
  'support_agent': '<path d="M4 13a8 8 0 0 1 16 0"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/><path d="M19 19a4 4 0 0 1-4 3h-3"/>',
  'task_alt': '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9"/>',
  'tv': '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M9 21h6"/>',
  'undo': '<path d="M8 5L3 10l5 5"/><path d="M3 10h11a6 6 0 0 1 0 12h-3"/>',
  'verified': '<path d="M12 3l7 3v5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6l7-3z"/><path d="M9 12l2 2 4-4.5"/>',
  'visibility': '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  'visibility_off': '<path d="M4 4l16 16"/><path d="M9.9 5.9A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17.4 17.4 0 0 1-2.7 3.5M6 6.5A16.6 16.6 0 0 0 2.5 12S6 18.5 12 18.5c1.2 0 2.3-.3 3.3-.7"/>',
  'vpn_key': '<circle cx="7.5" cy="15.5" r="4"/><path d="M10.8 12.2L20 3"/><path d="M15.5 7.5l2.5 2.5M18 5l2 2"/>',
  'warning': '<path d="M12 4L2.5 20h19L12 4z"/><path d="M12 10v4.5"/><path d="M12 17.5h.01"/>',
};
function ic(n, st, ti){
  var p = ICONS[n] || ICONS.info;
  return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (st ? ' style="' + st + '"' : '') + (ti ? ' title="' + ti + '"' : '') + '>' + p + '</svg>';
}

/* Estado vacío (Fase 7): ícono lineal + título 14/600 + ayuda + botón opcional.
   Título y ayuda siempre escapados; btnHtml es HTML interno ya construido. */
function emptyState(icon, title, help, btnHtml){
  return '<div class="empty"><span class="empty-ico" aria-hidden="true">' + ic(icon || 'inbox') + '</span>' +
    '<p class="empty-title">' + esc(title) + '</p>' +
    (help ? '<p class="empty-help">' + esc(help) + '</p>' : '') +
    (btnHtml || '') + '</div>';
}
function today(){ var d = new Date(); d.setHours(0,0,0,0); return d; }
function mk(d){ var m = d.getMonth() + 1; return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m; }
function fmt(d){ return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }); }
function fmtDT(ts){ if (!ts) return ''; return new Date(ts).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
function monthLabel(mStr){ if (!mStr) return ''; var p = mStr.split('-').map(Number); return new Date(p[0], p[1] - 1, 1).toLocaleDateString('es-MX', { month: 'short' }); }
function monthLabelFull(mStr){ if (!mStr) return ''; var p = mStr.split('-').map(Number); return new Date(p[0], p[1] - 1, 1).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }); }
function dueDate(y, m, day){ var last = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(day, last)); }
function getMonthList(startM, endM){
  var res = []; if (!startM) return res;
  var s = startM.split('-').map(Number), e = endM.split('-').map(Number), y = s[0], m = s[1];
  while (y < e[0] || (y === e[0] && m <= e[1])) { res.push(y + '-' + (m < 10 ? '0' : '') + m); m++; if (m > 12) { m = 1; y++; } }
  return res;
}
function greetingTime(){
  var hr = new Date().getHours();
  if (hr < 12) return 'Buenos días';
  if (hr < 19) return 'Buenas tardes';
  return 'Buenas noches';
}
function initials(name){
  var parts = String(name || 'N').trim().split(/\s+/);
  return ((parts[0] ? parts[0][0] : '') + (parts[1] ? parts[1][0] : '')).toUpperCase() || 'N';
}
function vib(ms){ if (navigator.vibrate) navigator.vibrate(ms || 35); }
function toggleInp(id, btn){ var el = document.getElementById(id); if (!el) return; var show = el.type === 'password'; el.type = show ? 'text' : 'password'; btn.innerHTML = ic(show ? 'visibility_off' : 'visibility', 'font-size:18px'); }

var __shownNotifs = {};
function fireLocalNotif(title, body){
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  /* DEDUP 15.2: el mismo aviso puede llegar por dos rutas en primer plano
     (onMessage de FCM y el listener de Firestore). Si el mismo titulo+cuerpo
     ya se mostro hace menos de 10 s, no repetirlo. */
  var __now = Date.now();
  var __key = String(title || '').replace(/^passly:?\s*/i, '').trim().toLowerCase() + '||' + String(body || '').trim().toLowerCase();
  for (var __k in __shownNotifs) { if (__now - __shownNotifs[__k] > 10000) delete __shownNotifs[__k]; }
  if (__shownNotifs[__key]) return;
  __shownNotifs[__key] = __now;
  var opts = { body: body || '', icon: 'icon-192.png', badge: 'icon-192.png', image: 'icon-192.png', vibrate: [200, 100, 200], actions: [{ action: 'open', title: 'Ver en Passly' }], data: { url: 'https://passly.cloud-nx.com/' } };
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then(function(reg){ reg.showNotification(title, opts); }).catch(function(){});
  }
}

/* DETECTOR DE DISPOSITIVO Y REGISTRO DE LOGIN */
function detectDevice(){
  var ua = navigator.userAgent || '';
  var os = /Android/i.test(ua) ? 'Android' : (/iPhone|iPad|iPod/i.test(ua) ? 'iOS' : (/Windows/i.test(ua) ? 'Windows' : (/Mac/i.test(ua) ? 'Mac' : 'Otro')));
  var br = /Edg/i.test(ua) ? 'Edge' : (/Chrome/i.test(ua) ? 'Chrome' : (/Safari/i.test(ua) ? 'Safari' : (/Firefox/i.test(ua) ? 'Firefox' : 'Navegador')));
  var isPwa = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone;
  return os + ' • ' + br + (isPwa ? ' (PWA)' : '');
}
function passlySessionId(){
  try {
    var id = localStorage.getItem('passly_session_id');
    if (!id) {
      id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
        : 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
      localStorage.setItem('passly_session_id', id);
      localStorage.setItem('passly_session_created', String(Date.now()));
    }
    if (!localStorage.getItem('passly_device_id')) {
      localStorage.setItem('passly_device_id', 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10));
    }
    return id;
  } catch (e) { return 'sess_default'; }
}
/* Sesión revocada por el admin (Worker /api/revoke-session): el Worker
   escribe en Firestore revokedSessions/{uid}__{sessionId} (una sesión) o
   revokedSessions/{uid}__ALL con exceptSessionId (todas las demás).
   Al entrar y al volver a la pestaña se revisa; si esta sesión está
   revocada se rota el sessionId (para poder volver a iniciar sesión
   limpio) y se cierra. Si las reglas aún no permiten leer la colección,
   la revisión falla en silencio y no bloquea a nadie.
   Regla necesaria en Firebase Console:
     match /revokedSessions/{id} {
       allow read: if request.auth != null &&
         (resource.data.uid == request.auth.uid || request.auth.uid == ADMIN_UID);
       allow write: if false;
     } */
async function checkRevokedSession(user){
  if (!db || !user || DEMO_MODE) return false;
  try {
    var sid = passlySessionId();
    var created = 0;
    try { created = Number(localStorage.getItem('passly_session_created') || 0) || 0; } catch (e) {}
    var docs = await Promise.all([
      withTimeout(db.collection('revokedSessions').doc(user.uid + '__' + sid).get(), 4000).catch(function(){ return null; }),
      withTimeout(db.collection('revokedSessions').doc(user.uid + '__ALL').get(), 4000).catch(function(){ return null; })
    ]);
    var one = docs[0] && docs[0].exists ? docs[0].data() : null;
    var all = docs[1] && docs[1].exists ? docs[1].data() : null;
    var revoked = !!one || !!(all && all.exceptSessionId !== sid && (Number(all.revokedAt) || 0) > created);
    if (!revoked) return false;
    try {
      localStorage.removeItem('passly_session_id');
      localStorage.removeItem('passly_session_created');
    } catch (e) {}
    ACTIVE_SESSION_UID = null;
    doLogout();
    LOGIN_ERR = 'Tu sesión fue cerrada por el administrador. Vuelve a iniciar sesión.';
    renderLogin(true);
    return true;
  } catch (e) { return false; }
}
/* FASE 6 (sección 9.2): registro ampliado, sin romper registros viejos
   (los campos nuevos simplemente no existen en los anteriores y la UI
   muestra "—" sin marcarlos como alerta). */
async function recordLogin(user, role, displayName){
  if (!db || !user || LOGIN_LOGGED) return;
  LOGIN_LOGGED = true;
  try {
    var geo = await fetchGeoInfo();
    var sessionId = passlySessionId();
    var city = (geo && geo.city) || '';
    var newCity = false, newDevice = false;
    try {
      var snap = await withTimeout(db.collection('logins').where('uid', '==', user.uid).limit(80).get(), 4000);
      var prev = snap.docs.map(function(d){ return d.data() || {}; });
      /* Solo se marca "nuevo" si ya había registros CON ese dato y ninguno
         coincide: así el primer registro tras actualizar (historial viejo
         sin sessionId/geo) no dispara alertas falsas para todos. */
      var prevSessions = prev.filter(function(l){ return !!l.sessionId; });
      newDevice = prevSessions.length > 0 && !prevSessions.some(function(l){ return l.sessionId === sessionId; });
      var prevCities = prev.map(function(l){ return l.geo && l.geo.city; }).filter(Boolean);
      newCity = !!city && city !== 'Desconocida' && prevCities.length > 0 && prevCities.indexOf(city) === -1;
    } catch (e) { /* sin lectura del historial (reglas): flags en false */ }
    await db.collection('logins').add({
      uid: user.uid,
      email: user.email || '',
      name: displayName || (role === 'admin' ? 'Administrador' : (user.email || 'Cliente')),
      role: role,
      device: detectDevice(),
      ip: (geo && geo.ip && geo.ip !== 'desconocida') ? geo.ip : '',
      geo: { city: city, region: (geo && geo.region) || '', country: (geo && geo.country) || '' },
      result: 'ok',
      sessionId: sessionId,
      ua: String(navigator.userAgent || '').slice(0, 200),
      newCity: newCity,
      newDevice: newDevice,
      at: Date.now()
    });
    /* PAUSADO 18-dic-2026 a pedido de Nando: el correo de nueva sesión/
       login al cliente no se dispara por el momento (plantilla conservada
       en Resend y el Worker también lo bloquea). Reactivar = descomentar.
    if (role === 'client' && (newCity || newDevice) && user.email) {
      sendPasslyMail('nueva_sesion', user.email, clientMailVars(displayName||user.email, '', '', '', detectDevice() + (city ? ' · ' + city : '')), sessionId);
    } */
  } catch (e) { console.error('Login log error:', e); }
}

/* =========================================================
   UTILIDADES DE PRORRATEO, FECHAS Y AUDITORÍA ANTIFRAUDE
   ========================================================= */
function toISODate(d){
  if (!d) return '';
  var dt = (d instanceof Date) ? d : new Date(d);
  if (isNaN(dt.getTime())) return '';
  var m = dt.getMonth() + 1, day = dt.getDate();
  return dt.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
}

function parseFechaLocal(fechaStr){
  if (!fechaStr) return null;
  if (fechaStr instanceof Date) return new Date(fechaStr.getFullYear(), fechaStr.getMonth(), fechaStr.getDate());
  var s = String(fechaStr).trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  var d = new Date(s);
  if (isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function parseSpanishShortDate(txt){
  if (!txt) return null;
  var clean = String(txt).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\./g, '').trim();
  var months = { ene:0, feb:1, mar:2, abr:3, may:4, jun:5, jul:6, ago:7, sep:8, sept:8, oct:9, nov:10, dic:11 };
  var m = clean.match(/(\d{1,2})\s+(?:de\s+)?([a-z]{3,4})/);
  if (!m || months[m[2]] === undefined) return null;
  var day = parseInt(m[1], 10), mon = months[m[2]], t = today(), yr = t.getFullYear();
  var cand = dueDate(yr, mon, day);
  if (cand < t) cand = dueDate(yr + 1, mon, day);
  return cand;
}

function getTsMs(ts){
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  var d = new Date(ts);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

function getClientNextCutDate(d){
  if (!d) {
    var def = today();
    return toISODate(dueDate(def.getFullYear(), def.getMonth() + 1, def.getDate()));
  }
  if (d.mainCutDateISO && parseFechaLocal(d.mainCutDateISO)) return d.mainCutDateISO;
  var rows = Array.isArray(d.rows) ? d.rows.filter(function(r){ return !r.paused; }) : [];
  var candidates = [];
  rows.forEach(function(r){
    var dt = r.nextDueISO ? parseFechaLocal(r.nextDueISO) : parseSpanishShortDate(r.nextCycleText);
    if (dt) candidates.push(dt);
  });
  if (candidates.length) {
    candidates.sort(function(a, b){ return a - b; });
    return toISODate(candidates[0]);
  }
  var fallback = today();
  return toISODate(dueDate(fallback.getFullYear(), fallback.getMonth() + 1, fallback.getDate()));
}

function calcularProrrateo(precioMensual, fechaCorteStr, fechaSolicitud){
  var basePrice = +precioMensual || 0;
  var reqDate = fechaSolicitud ? new Date(fechaSolicitud) : new Date();
  var hoy = new Date(reqDate.getFullYear(), reqDate.getMonth(), reqDate.getDate());
  var corteNormalizado = parseFechaLocal(fechaCorteStr);
  if (!corteNormalizado) {
    corteNormalizado = dueDate(hoy.getFullYear(), hoy.getMonth() + 1, hoy.getDate());
  }
  if (corteNormalizado < hoy) {
    var nextM = corteNormalizado.getMonth() + 1, nextY = corteNormalizado.getFullYear();
    if (nextM > 11) { nextM = 0; nextY++; }
    corteNormalizado = dueDate(nextY, nextM, corteNormalizado.getDate());
  }

  var diasCiclo = 30;
  var msPorDia = 1000 * 60 * 60 * 24;
  var diasRestantes = Math.max(0, Math.ceil((corteNormalizado - hoy) / msPorDia));
  if (diasRestantes > diasCiclo) diasRestantes = diasCiclo;

  var tarifaDiaria = basePrice / diasCiclo;
  var montoProrrateo = Math.round(tarifaDiaria * diasRestantes * 100) / 100;
  var totalSiguientePago = Math.round((montoProrrateo + basePrice) * 100) / 100;

  return {
    fechaCorte: toISODate(corteNormalizado),
    fechaCorteTexto: fmt(corteNormalizado),
    diasRestantes: diasRestantes,
    tarifaDiaria: Math.round(tarifaDiaria * 100) / 100,
    montoProrrateo: montoProrrateo,
    mensualidadRegular: Math.round(basePrice * 100) / 100,
    totalSiguientePago: totalSiguientePago
  };
}

function detectDeviceFromUA(ua){
  var s = String(ua || '');
  var os = /Android/i.test(s) ? 'Android' : (/iPhone|iPad|iPod/i.test(s) ? 'iOS' : (/Windows/i.test(s) ? 'Windows' : (/Mac/i.test(s) ? 'Mac' : (/Linux/i.test(s) ? 'Linux' : 'Dispositivo'))));
  var br = /Edg/i.test(s) ? 'Edge' : (/Chrome/i.test(s) ? 'Chrome' : (/Safari/i.test(s) ? 'Safari' : (/Firefox/i.test(s) ? 'Firefox' : 'Navegador')));
  return os + ' • ' + br;
}

async function fetchGeoInfo(){
  var fallback = { ip: 'desconocida', city: 'Desconocida', region: 'Desconocida' };
  /* En modo demo no hay internet: ubicación de prueba, sin llamar a la API. */
  if (DEMO_MODE) return { ip: '189.203.45.67', city: 'Toluca', region: 'Estado de México', country: 'MX', org: 'Totalplay Telecomunicaciones' };
  try {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var tid = ctrl ? setTimeout(function(){ ctrl.abort(); }, 4000) : null;
    var res = await fetch(GEO_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: ctrl ? ctrl.signal : undefined
    });
    if (tid) clearTimeout(tid);
    if (!res.ok) return fallback;
    var data = await res.json();
    return {
      ip: (data && data.ip) || 'desconocida',
      city: (data && data.city) || 'Desconocida',
      region: (data && data.region) || 'Desconocida',
      country: (data && (data.country || data.country_name || data.country_code)) || '',
      /* Operadora / ISP si la API la devuelve (campo org, isp o carrier). Nunca GPS. */
      org: (data && (data.org || data.isp || data.carrier || data.asn_org)) || ''
    };
  } catch (e) {
    return fallback;
  }
}

async function logCredentialAudit(row, action){
  if (!db || !CUR_USER || !row) return;
  try {
    var geo = await fetchGeoInfo();
    await db.collection('audit_logs').add({
      uid: CUR_USER.uid,
      clientName: (PORTAL_DATA && PORTAL_DATA.name) || CUR_USER.email || 'Cliente',
      platformName: row.svc || 'Plataforma',
      groupName: row.pfl ? (row.svc + ' · ' + row.pfl) : (row.svc || 'Grupo'),
      action: action === 'copy' ? 'copy' : 'reveal',
      geo: geo,
      userAgent: navigator.userAgent || '',
      device: detectDevice(),
      timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      timestampMs: Date.now()
    });
  } catch (e) {
    console.error('Audit log error:', e);
  }
}

function clearAllClientPwTimers(){
  Object.keys(CLIENT_PW_TIMERS || {}).forEach(function(k){
    clearTimeout(CLIENT_PW_TIMERS[k]);
    delete CLIENT_PW_TIMERS[k];
  });
}

/* =========================================================
   AVATAR REAL DEL ADMINISTRADOR Y MODAL DE PERFIL / RESUMEN
   ========================================================= */
function adminDisplayName(){
  var s = S.settings || {};
  return s.adminName || s.owner || 'Nando JM';
}
function adminAvatarHtml(extraCls){
  var s = S.settings || {};
  var cls = 'avatar-circle' + (extraCls ? ' ' + extraCls : '');
  if (isSafeDataImage(s.adminAvatar)) {
    return '<span class="' + cls + '"><img src="' + esc(s.adminAvatar) + '" alt="Perfil"></span>';
  }
  return '<span class="' + cls + '">' + esc(initials(adminDisplayName())) + '</span>';
}
function openAdminProfileModal(){ closeS(); go('profile'); }
function profileView(){
  buildClientList();
  var us = allUsers(), totMonth = 0, gotMonth = 0, totalDebt = 0, totalCost = 0, totalSlots = 0, usedSlots = 0;
  function isTestUser(u){ return !!(S.clientTags && S.clientTags[(u.name || '').trim().toLowerCase()] === 'prueba'); }
  S.accounts.forEach(function(c){
    totalCost += +c.cost || 0;
    totalSlots += (+c.slots || 4);
    (c.users || []).forEach(function(u){ if (!isTestUser(u)) usedSlots++; });
  });
  us.forEach(function(x){
    if (isTestUser(x.u)) return;
    if (!x.u.paused) totMonth += +x.u.amount || 0;
    if (x.deb.isCurPaid) gotMonth += +x.u.amount || 0;
    totalDebt += x.deb.debt;
  });
  var netProfit = gotMonth - totalCost;
  var occPct = totalSlots > 0 ? Math.round((usedSlots / totalSlots) * 100) : 0;
  var activePortals = Object.keys(S.portalMap || {}).filter(function(k){ return !!S.portalMap[k] && !(S.clientTags && S.clientTags[k] === 'prueba'); }).length;
  var name = adminDisplayName();
  var email = (CUR_USER && CUR_USER.email) || '';
  var hasPhoto = !!(S.settings && S.settings.adminAvatar);
  return '<div class="page-head"><div><h1>Perfil</h1><p>Tu cuenta de administrador en Passly.</p></div></div>' +
    '<section class="profile-hero">' + adminAvatarHtml('lg-av') +
      '<h1>' + esc(name) + '</h1>' +
      '<p>' + esc(email) + ' • <span style="color:var(--primary-vivid);font-weight:700">Administrador</span></p>' +
      '<div class="profile-actions">' +
        '<button type="button" class="btn" onclick="document.getElementById(\'admAvInp\').click()">' + ic('photo_camera') + ' ' + (hasPhoto ? 'Cambiar foto' : 'Subir foto') + '</button>' +
        (hasPhoto ? '<button type="button" class="btn d" onclick="removeAdminAvatar()">' + ic('delete') + ' Quitar foto</button>' : '') +
        '<button type="button" class="btn g" onclick="editAdminNameInline()">' + ic('edit') + ' Editar nombre</button>' +
        '<input id="admAvInp" type="file" accept="image/*" style="display:none" onchange="uploadAdminAvatar(this)">' +
      '</div>' +
      '<div id="admNameEditWrap" style="display:none;margin-top:16px;text-align:left">' +
        '<label>Tu nombre</label><div class="inp-eye"><input id="admNameInp" value="' + esc(name) + '" placeholder="Tu nombre"><button type="button" class="btn" onclick="saveAdminName()">Guardar</button></div>' +
      '</div>' +
    '</section>' +
    '<div class="tkc">' +
      '<div class="tt"><span>Cobrado este mes</span><b style="color:var(--ok)">' + money(gotMonth) + ' / ' + money(totMonth) + '</b></div>' +
      '<div class="tt"><span>Balance neto actual</span><b style="color:' + (netProfit >= 0 ? 'var(--ok)' : 'var(--bad)') + '">' + money(netProfit) + '</b></div>' +
      '<div class="tt"><span>Ocupación de perfiles</span><b>' + usedSlots + '/' + totalSlots + ' (' + occPct + '%)</b></div>' +
      '<div class="tt"><span>Portales web activos</span><b>' + activePortals + ' de ' + realClientsCount() + ' clientes</b></div>' +
      '<div class="tt"><span>Adeudo acumulado</span><b style="color:' + (totalDebt > 0 ? 'var(--bad)' : 'var(--tx)') + '">' + money(totalDebt) + '</b></div>' +
    '</div>' +
    '<button type="button" class="sets-logout" onclick="doLogout()">' + ic('logout') + ' Cerrar sesión</button>';
}
function securityView(){
  if (SECURITY_DETAIL === 'sesiones') return sessionsHtml();
  if (SECURITY_DETAIL === 'avisos') return noticesHistoryHtml();
  if (!LOGIN_LOGS && !LOGIN_LOGS_LOADING) setTimeout(loadLoginLogs, 0);
  var sessVal = LOGIN_LOGS ? sessionGroups().length + ' sesiones activas' : 'Quién ha entrado y desde dónde';
  var alertCount = 0;
  (function(){
    var now = Date.now(), per = {};
    ADMIN_AUDIT_LOGS.forEach(function(l){
      var ts = getTsMs(l.timestamp) || l.timestampMs || 0;
      if (!ts) return;
      var nm = l.clientName || 'Cliente';
      per[nm] = per[nm] || { h: 0, d: 0 };
      if (now - ts <= 3600000) per[nm].h++;
      if (now - ts <= 86400000) per[nm].d++;
    });
    Object.keys(per).forEach(function(nm){ if (per[nm].h >= AUDIT_ALERT_HOUR || per[nm].d >= AUDIT_ALERT_DAY) alertCount++; });
  })();
  function secRow(icon, label, sub, onclick){
    return '<button type="button" class="settings-row" onclick="' + onclick + '">' +
      '<span class="sr-ico">' + ic(icon) + '</span>' +
      '<span class="sr-txt"><b>' + label + '</b><small class="sr-val">' + sub + '</small></span>' +
      '<span class="sr-chev">' + ic('chevron_right') + '</span></button>';
  }
  return '<div class="page-head"><div><h1>' + ic('shield', 'color:var(--primary-vivid);vertical-align:-4px') + ' Seguridad</h1>' +
    '<p>Actividad, dispositivos, avisos y bóveda en un solo lugar.</p></div></div>' +
    '<div class="security-rows">' +
      secRow('shield', 'Actividad de claves', alertCount > 0 ? alertCount + (alertCount === 1 ? ' alerta por revisar' : ' alertas por revisar') : 'Consultas y copias de credenciales', "go('audit')") +
      secRow('devices', 'Dispositivos y sesiones', sessVal, 'openSessions()') +
      secRow('campaign', 'Historial de avisos enviados', 'Avisos enviados a tus clientes', 'openNoticesHistory()') +
      secRow('lock_open', 'Bóveda de contraseñas', S.vault ? 'Cifrada' : 'Bloqueada', 'openVault()') +
    '</div>';
}

function editAdminNameInline(){
  var w = $('#admNameEditWrap');
  if (w) { w.style.display = w.style.display === 'none' ? 'block' : 'none'; var i = $('#admNameInp'); if (i) i.focus(); }
}
function saveAdminName(){
  var n = ($('#admNameInp').value || '').trim();
  if (!n) return;
  if (!S.settings) S.settings = {};
  S.settings.adminName = n;
  save(); render(); toast('Nombre actualizado');
}
function uploadAdminAvatar(inp){
  var f = inp.files && inp.files[0]; if (!f) return;
  var r = new FileReader();
  r.onload = function(){
    var im = new Image();
    im.onload = function(){
      var c = document.createElement('canvas'); c.width = c.height = 160;
      var x = c.getContext('2d'), m = Math.min(im.width, im.height);
      x.drawImage(im, (im.width - m) / 2, (im.height - m) / 2, m, m, 0, 0, 160, 160);
      if (!S.settings) S.settings = {};
      S.settings.adminAvatar = c.toDataURL('image/jpeg', 0.86);
      save(); render(); toast('Foto de perfil actualizada');
    };
    im.src = r.result;
  };
  r.readAsDataURL(f);
}
function removeAdminAvatar(){
  if (S.settings) delete S.settings.adminAvatar;
  save(); render(); toast('Foto eliminada');
}

/* =========================================================
   LANDING PAGE + MODAL DESENFOCADO DE INICIO DE SESIÓN
   ========================================================= */
function openAuthModal(step){
  LOGIN_MODAL = true;
  LOGIN_STEP = step || 1;
  LOGIN_ERR = '';
  LOGIN_LOADING = false;
  renderLogin(true);
}

function closeAuthModal(){
  if (LOGIN_LOADING) return;
  LOGIN_MODAL = false;
  LOGIN_ERR = '';
  renderLogin(false);
}

/* Animaciones de la landing con GSAP (rediseño v15): solo presentación.
   Si el CDN falla o el usuario prefiere movimiento reducido, todo queda visible. */
var LP_ANIMATED = false;
function lpAnimate(){
  if (!document.querySelector('.lp-shell')) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!window.gsap) return;
  if (!LP_ANIMATED) {
    LP_ANIMATED = true;
    gsap.from('.lp-hero-copy > *', {y: 18, autoAlpha: 0, duration: .7, ease: 'power3.out', stagger: .07});
    gsap.from('.lp-mock', {y: 24, autoAlpha: 0, duration: .8, ease: 'power3.out', delay: .25});
    gsap.from('.lp-push', {y: 12, autoAlpha: 0, duration: .6, ease: 'power3.out', delay: .55});
  }
}

function renderLogin(focusInp){
  var nav = $('#mainNav');
  if (nav) nav.style.display = 'none';
  document.body.className = 'landing-mode';
  document.body.style.paddingBottom = '32px';

  var dis = LOGIN_LOADING ? ' disabled' : '';
  var progressHtml = LOGIN_LOADING ? '<div class="g-progress"></div>' : '';
  var errHtml = LOGIN_ERR ? '<div class="g-err">'+ic('error', 'font-size:18px;flex:none')+'<span>' + esc(LOGIN_ERR) + '</span></div>' : '';
  var modalInner = '';

  if (LOGIN_STEP !== 3) {
    /* Login en una sola pantalla (referencia Figma de Nando):
       logo centrado, titulo grande, correo + contrasena con ojo,
       recordar / olvidaste, boton azul y registro con codigo. */
    modalInner = '<h2 class="g-title">Inicia sesión en tu cuenta</h2>' +
      '<p class="g-sub">Ingresa tu correo y contraseña para entrar a Passly</p>' +
      '<div class="g-field"><input id="lgEmail" type="email" autocomplete="username" aria-label="Correo electrónico" placeholder="Correo electrónico" value="' + esc(LOGIN_EMAIL) + '"' + dis + ' onkeydown="if(event.key===\'Enter\')document.getElementById(\'lgPass\').focus()"></div>' +
      '<div class="g-field inp-eye"><input id="lgPass" type="password" autocomplete="current-password" aria-label="Contraseña" placeholder="Contraseña"' + dis + ' onkeydown="if(event.key===\'Enter\')doLogin()"><button class="eye-btn" type="button" aria-label="Mostrar u ocultar contraseña" onclick="toggleInp(\'lgPass\', this)">'+ic('visibility', 'font-size:20px')+'</button></div>' +
      '<div class="g-row">' +
        '<label class="g-remember"><input id="lgRemember" type="checkbox"' + (LOGIN_REMEMBER ? ' checked' : '') + dis + '><span>Recordarme</span></label>' +
        '<button class="g-link g-forgot" type="button"' + dis + ' onclick="doForgotPass()">¿Olvidaste tu contraseña?</button>' +
      '</div>' +
      errHtml + loginStageHtml() +
      '<button class="g-btn" id="btnDoLogin" type="button"' + dis + ' onclick="doLogin()">' +
        (LOGIN_LOADING ? '<span class="spinner"></span>' : '') +
        '<span class="btn-label">' + esc(LOGIN_LOADING ? (LOGIN_LOAD_TXT || 'Iniciando sesión...') : 'Iniciar sesión') + '</span></button>' +
      loginLegalHtml() +
      '<div class="g-divider"><span>o</span></div>' +
      '<button class="g-btn g-btn-ghost" type="button"' + dis + ' onclick="LOGIN_STEP=3;LOGIN_ERR=\'\';renderLogin(true)">¿No tienes cuenta? Activar con código</button>';
  } else {
    modalInner = '<h2 class="g-title">Crea tu cuenta</h2>' +
      '<p class="g-sub">Regístrate con el código de invitación que te envió tu administrador</p>' +
      '<div class="g-field"><input id="actCode" style="text-transform:uppercase;letter-spacing:1.5px;font-weight:700" aria-label="Código de activación" placeholder="Código (Ej. PASS-8F3K9X2M)"' + dis + '></div>' +
      '<div class="g-field"><input id="actEmail" type="email" autocomplete="email" aria-label="Tu correo electrónico" placeholder="Tu correo electrónico"' + dis + '></div>' +
      '<div class="g-field inp-eye"><input id="actPass" type="password" autocomplete="new-password" aria-label="Crea una contraseña" placeholder="Crea una contraseña (mín. 6)"' + dis + ' onkeydown="if(event.key===\'Enter\')doActivate()"><button class="eye-btn" type="button" aria-label="Mostrar u ocultar contraseña" onclick="toggleInp(\'actPass\', this)">'+ic('visibility', 'font-size:20px')+'</button></div>' +
      errHtml + loginStageHtml() +
      '<button class="g-btn" id="btnDoAct" type="button"' + dis + ' onclick="doActivate()">' +
        (LOGIN_LOADING ? '<span class="spinner"></span>' : '') +
        '<span class="btn-label">' + esc(LOGIN_LOADING ? (LOGIN_LOAD_TXT || 'Registrando...') : 'Crear y activar') + '</span></button>' +
      loginLegalHtml() +
      '<p class="g-legal">También aceptas recibir avisos por correo de cobro, alta/baja, pagos y seguridad de tu cuenta. Sin marketing.</p>' +
      '<div class="g-divider"><span>o</span></div>' +
      '<button class="g-btn g-btn-ghost" type="button"' + dis + ' onclick="LOGIN_STEP=1;LOGIN_ERR=\'\';renderLogin(true)">Ya tengo cuenta</button>';
  }

  var featuresHtml = '<div class="feat-grid">' +
    '<div class="feat-card wide"><div class="feat-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg></div><div><b>Suscripciones centralizadas</b><p>Controla perfiles, lugares libres, mensualidades y fechas de corte de todas tus plataformas en un solo panel.</p></div></div>' +
    '<div class="feat-card"><div class="feat-ico tint-sky"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.2-3.2 3.8-5 7-5s5.8 1.8 7 5"/></svg></div><b>Portal para cada cliente</b><p>Tus suscriptores entran con su cuenta para ver sus accesos, PINs, saldos pendientes y pedir nuevos servicios.</p></div>' +
    '<div class="feat-card"><div class="feat-ico tint-mp"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M7 15h4"/></svg></div><b>Cobros y reportes de pago</b><p>Recibe referencias de Mercado Pago o transferencia SPEI, verifica pagos en un toque y envía recibos por WhatsApp.</p></div>' +
    '<div class="feat-card wide"><div class="feat-ico tint-ok"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6l7-3z"/><circle cx="12" cy="11" r="1.1"/><path d="M12 12.1V14"/></svg></div><div><b>Bóveda cifrada AES-256</b><p>Tus contraseñas maestras se cifran con tu clave personal antes de respaldarse en la nube.</p></div></div>' +
  '</div>';

  var modalHtml = !LOGIN_MODAL ? '' :
    '<div class="auth-overlay" onclick="if(event.target===this)closeAuthModal()">' +
      '<div class="g-card">' +
        progressHtml +
        '<button class="g-close" type="button" onclick="closeAuthModal()" aria-label="Cerrar">'+ic('close', 'font-size:18px')+'</button>' +
        '<div class="g-logo"><img src="logo.png" alt="Passly" onerror="this.style.display=\'none\'"></div>' +
        modalInner +
      '</div>' +
    '</div>';

  $('#app').innerHTML =
    '<div class="lp-shell' + (LOGIN_MODAL ? ' blurred' : '') + '">' +
      '<div class="lp-nav">' +
        '<div class="lp-brand"><img src="logo.png" alt="Passly" onerror="this.style.display=\'none\'"><b style="font-size:18px;color:var(--tx);letter-spacing:-.4px">Passly</b></div>' +
        '<div style="display:flex;gap:8px;align-items:center">' +
          '<button class="icon-circle" type="button" title="Cambiar tema" aria-label="Cambiar tema" onclick="cycleQuickTheme()">'+ic('contrast', 'font-size:18px')+'</button>' +
          '<button class="mini lp-nav-login" type="button" onclick="openAuthModal(1)">Iniciar sesión</button>' +
          '<button class="mini primary" type="button" onclick="openAuthModal(3)">Activar con código</button>' +
        '</div>' +
      '</div>' +

      '<section class="lp-hero">' +
        '<div class="lp-hero-copy">' +
          '<h1 class="lp-title">Tus suscripciones, cobros y accesos bajo control.</h1>' +
          '<p class="lp-desc">Passly organiza tus cuentas compartidas, calcula cortes y adeudos automáticamente y les da a tus clientes un portal privado para consultar sus servicios y reportar pagos.</p>' +
          '<div class="lp-cta">' +
            '<button class="btn" type="button" onclick="openAuthModal(1)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a1 1 0 011 1v16a1 1 0 01-1 1h-4"/><path d="M3 12h12"/><path d="M11 8l4 4-4 4"/></svg> Iniciar sesión</button>' +
            '<button class="btn g" type="button" onclick="openAuthModal(3)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L19 4"/><path d="M15.5 7.5l2.5 2.5"/><path d="M18 5l2 2"/></svg> Activar con código</button>' +
          '</div>' +
          '<button class="btn g lp-demo" type="button" style="margin-top:12px" onclick="enterDemoMode()">'+ic('play_circle')+' Probar demo</button>' +
          '<ul class="lp-proof">' +
            '<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg> Sin hojas de cálculo</li>' +
            '<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg> Mercado Pago y SPEI</li>' +
            '<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg> Recibos por WhatsApp</li>' +
          '</ul>' +
        '</div>' +
        '<div class="lp-mock">' +
          '<div class="lp-panel">' +
            '<div class="lp-panel-head"><b>Cobros por vencer</b><span>3 grupos</span></div>' +
            '<div class="lp-row"><span class="lp-plat" style="background:#e50914">N</span><div class="lp-meta"><b>Netflix · Grupo 1</b><span>Corte 15 dic</span></div><div><div class="lp-amt">$129</div><span class="lp-chip ok">Pagado</span></div></div>' +
            '<div class="lp-row"><span class="lp-plat" style="background:#1a4fd6">D+</span><div class="lp-meta"><b>Disney+ · Grupo 2</b><span>Corte 18 dic</span></div><div><div class="lp-amt">$99</div><span class="lp-chip warn">Pendiente</span></div></div>' +
            '<div class="lp-row"><span class="lp-plat" style="background:#15803d">S</span><div class="lp-meta"><b>Spotify · Grupo 3</b><span>Corte 20 dic</span></div><div><div class="lp-amt">$89</div><span class="lp-chip bad">Por vencer</span></div></div>' +
          '</div>' +
          '<p class="lp-mock-note">Vista previa ilustrativa — datos de ejemplo, no reales.</p>' +
          '<div class="lp-push"><span class="lp-push-ico"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0112 0c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 19a2 2 0 004 0"/></svg></span><div><b>Passly</b><span>Pago recibido · Grupo Netflix $129</span></div></div>' +
        '</div>' +
      '</section>' +

      '<section class="lp-sec">' +
        '<h2 class="lp-sec-title">Todo incluido en Passly</h2>' +
        '<p class="lp-sec-sub">Diseñado para administrar grupos digitales sin hojas de cálculo</p>' +
        featuresHtml +
      '</section>' +

      '<section class="lp-sec">' +
        '<h2 class="lp-sec-title">Cómo funciona Passly</h2>' +
        '<p class="lp-sec-sub">De la invitación al primer cobro, sin hojas de cálculo</p>' +
        '<div class="lp-steps">' +
          '<div class="lp-step"><div class="lp-step-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L19 4"/><path d="M15.5 7.5l2.5 2.5"/><path d="M18 5l2 2"/></svg></div><div class="lp-step-num">01</div><b>Activa tu cuenta con tu código</b><p>Tu administrador te envía un código de invitación; con él creas tu correo y contraseña.</p></div>' +
          '<div class="lp-step"><div class="lp-step-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg></div><div class="lp-step-num">02</div><b>Organiza tus cuentas y grupos</b><p>Perfiles, lugares libres, mensualidades y fechas de corte de cada plataforma en un solo panel.</p></div>' +
          '<div class="lp-step"><div class="lp-step-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6l7-3z"/><circle cx="12" cy="11" r="1.1"/><path d="M12 12.1V14"/></svg></div><div class="lp-step-num">03</div><b>Cobra y confirma desde el portal</b><p>Tus clientes reportan sus pagos y tú los verificas en un toque y envías el recibo por WhatsApp.</p></div>' +
        '</div>' +
      '</section>' +

      '<section class="lp-sec">' +
        '<div class="lp-portal">' +
          '<div class="lp-phone" aria-hidden="true">' +
            '<div class="lp-phone-screen">' +
              '<div class="lp-phone-notch"></div>' +
              '<div class="lp-phone-head"><b>Mi portal</b><span>Passly</span></div>' +
              '<div class="lp-phone-row"><span>Accesos activos</span><b>3</b></div>' +
              '<div class="lp-phone-row"><span>PIN de Netflix</span><b>••••</b></div>' +
              '<div class="lp-phone-row"><span>Saldo pendiente</span><b>$0.00</b></div>' +
              '<div class="lp-phone-row"><span>Próximo corte</span><b>15 dic</b></div>' +
            '</div>' +
          '</div>' +
          '<div>' +
            '<h2 class="lp-sec-title">Tu cliente, con su portal en el bolsillo</h2>' +
            '<p class="lp-sec-sub">Tus suscriptores entran con su cuenta para ver sus accesos, PINs, saldos pendientes y pedir nuevos servicios.</p>' +
            '<p class="lp-mock-note lp-mock-note--light" style="margin:0 0 18px">Datos de ejemplo en la pantalla del teléfono.</p>' +
            '<div class="lp-cta"><button class="btn" type="button" onclick="openAuthModal(3)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L19 4"/><path d="M15.5 7.5l2.5 2.5"/><path d="M18 5l2 2"/></svg> Activar con código</button></div>' +
          '</div>' +
        '</div>' +
      '</section>' +

      '<footer class="lp-foot">' +
        '<span>© 2026 Passly — Gestor de Suscripciones y Cobros</span>' +
        '<div style="display:flex;gap:16px">' +
          '<a href="legal/aviso-de-privacidad.html" target="_blank" rel="noopener">Aviso de Privacidad</a>' +
          '<a href="legal/terminos-y-condiciones.html" target="_blank" rel="noopener">Términos y Condiciones</a>' +
        '</div>' +
      '</footer>' +
    '</div>' +
    modalHtml;

  lpAnimate();

  if (LOGIN_MODAL && focusInp && !LOGIN_LOADING) {
    setTimeout(function(){
      var f = $(LOGIN_STEP === 3 ? '#actCode' : (LOGIN_EMAIL ? '#lgPass' : '#lgEmail'));
      if (f) f.focus();
    }, 60);
  }
}

function isValidEmailFormat(email){
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/* =========================================================
   MODO DEMO OFFLINE (v15, solo pruebas locales)
   Se activa entrando con el correo demo en el login, con
   cualquier contraseña. No hay botón ni texto visible que lo
   anuncie. En demo la app NUNCA toca Firebase Auth, Firestore
   ni FCM y NUNCA lee ni escribe datos reales: todo vive en
   memoria (estado de prueba + una imitación local de Firestore
   con las mismas colecciones). Al cerrar sesión o recargar, el
   demo desaparece y los datos reales siguen intactos.
   ========================================================= */
var DEMO_EMAIL = 'demo@passly.local';
var DEMO_CLIENT_EMAIL = 'cliente@passly.local'; /* Usuario de prueba local del portal cliente: entra directo como cliente, sin Firebase. */
var DEMO_TEST_UID = 'demo-uid-prueba';
var DEMO_DB = null;
var DEMO_CLIENT_UID = 'demo-uid-ana';

/* Imitación en memoria de Firestore: solo lo que usa la app
   (doc get/set/update/delete, add, where/orderBy/limit/get y
   onSnapshot con aviso al cambiar). Sin red, sin persistencia. */
function makeDemoDb(){
  var store = {};
  var listeners = [];
  var seq = 0;
  function colData(path){ if (!store[path]) store[path] = {}; return store[path]; }
  function notify(path){
    listeners.filter(function(l){ return l.path === path; }).forEach(function(l){
      try { l.cb(buildSnap(l)); } catch (e) {}
    });
  }
  function applyQuery(docs, q){
    var arr = docs.slice();
    (q.wheres || []).forEach(function(w){
      arr = arr.filter(function(d){
        var v = (d.data() || {})[w.f];
        return w.op === '==' ? v === w.v : true;
      });
    });
    if (q.order) {
      var f = q.order.f, dir = q.order.dir === 'desc' ? -1 : 1;
      arr.sort(function(a, b){
        var va = (a.data() || {})[f], vb = (b.data() || {})[f];
        if (va === null || va === undefined) va = 0;
        if (vb === null || vb === undefined) vb = 0;
        if (typeof va === 'object') va = va.seconds ? va.seconds * 1000 : 0;
        if (typeof vb === 'object') vb = vb.seconds ? vb.seconds * 1000 : 0;
        return (va < vb ? -1 : (va > vb ? 1 : 0)) * dir;
      });
    }
    if (q.lim) arr = arr.slice(0, q.lim);
    return arr;
  }
  function buildSnap(q){
    var data = colData(q.path);
    var docs = Object.keys(data).map(function(id){
      var ref = makeDocRef(q.path, id);
      return { id: id, exists: !!data[id], data: function(){ var d = data[id]; return d ? JSON.parse(JSON.stringify(d)) : undefined; }, ref: ref };
    });
    var arr = applyQuery(docs, q);
    return { docs: arr, size: arr.length, empty: arr.length === 0,
      forEach: function(fn){ arr.forEach(fn); },
      docChanges: function(){ return arr.map(function(d){ return { type: 'added', doc: d }; }); } };
  }
  function makeDocRef(path, id){
    var ref = {
      id: id,
      path: path + '/' + id,
      get: function(){ var d = colData(path)[id]; return Promise.resolve({ id: id, exists: !!d, data: function(){ return d ? JSON.parse(JSON.stringify(d)) : undefined; }, ref: ref }); },
      set: function(data, opts){
        var cur = colData(path)[id] || {};
        colData(path)[id] = (opts && opts.merge) ? Object.assign({}, cur, JSON.parse(JSON.stringify(data))) : JSON.parse(JSON.stringify(data));
        notify(path);
        return Promise.resolve();
      },
      update: function(data){
        var cur = Object.assign({}, colData(path)[id] || {});
        Object.keys(data || {}).forEach(function(k){
          var v = data[k];
          if (v && v.__passlyDelete) delete cur[k];
          else cur[k] = JSON.parse(JSON.stringify(v === undefined ? null : v));
        });
        colData(path)[id] = cur;
        notify(path);
        return Promise.resolve();
      },
      delete: function(){ delete colData(path)[id]; notify(path); return Promise.resolve(); },
      collection: function(sub){ return makeColRef(path + '/' + id + '/' + sub); }
    };
    return ref;
  }
  function makeQuery(path, wheres, order, lim){
    var q = { path: path, wheres: wheres || [], order: order || null, lim: lim || 0 };
    return {
      where: function(f, op, v){ return makeQuery(path, q.wheres.concat([{ f: f, op: op, v: v }]), q.order, q.lim); },
      orderBy: function(f, dir){ return makeQuery(path, q.wheres, { f: f, dir: dir || 'asc' }, q.lim); },
      limit: function(n){ return makeQuery(path, q.wheres, q.order, n); },
      get: function(){ return Promise.resolve(buildSnap(q)); },
      onSnapshot: function(cb, errCb){
        var l = { path: path, wheres: q.wheres, order: q.order, lim: q.lim, cb: cb };
        listeners.push(l);
        try { cb(buildSnap(q)); } catch (e) {}
        return function(){ var i = listeners.indexOf(l); if (i !== -1) listeners.splice(i, 1); };
      }
    };
  }
  function makeColRef(path){
    return {
      doc: function(id){ return makeDocRef(path, id || ('demo_' + (++seq) + '_' + Date.now().toString(36))); },
      add: function(data){
        var id = 'demo_' + (++seq) + '_' + Date.now().toString(36);
        colData(path)[id] = JSON.parse(JSON.stringify(data));
        notify(path);
        return Promise.resolve({ id: id });
      },
      where: function(f, op, v){ return makeQuery(path, [{ f: f, op: op, v: v }], null, 0); },
      orderBy: function(f, dir){ return makeQuery(path, [], { f: f, dir: dir || 'asc' }, 0); },
      limit: function(n){ return makeQuery(path, [], null, n); },
      get: function(){ return Promise.resolve(buildSnap({ path: path, wheres: [], order: null, lim: 0 })); },
      onSnapshot: function(cb, errCb){ return makeQuery(path, [], null, 0).onSnapshot(cb, errCb); }
    };
  }
  return {
    collection: function(name){ return makeColRef(name); },
    batch: function(){
      var ops = [];
      return {
        delete: function(ref){ ops.push(ref); },
        commit: function(){ ops.forEach(function(r){ r.delete(); }); return Promise.resolve(); }
      };
    }
  };
}

/* Datos de prueba del demo: cuentas, clientes, solicitudes y auditoría. */
function buildDemoSeed(){
  var t = today(), curM = mk(t);
  var prev = new Date(t.getFullYear(), t.getMonth() - 1, 1), prevM = mk(prev);
  var now = Date.now();
  function du(name, amount, day, pfl, pin, startMonth, paidMonths){
    return { id: uid(), name: name, amount: amount, day: day, phone: '5612345678', pfl: pfl || '', pin: pin || '', startMonth: startMonth || curM, paidMonths: paidMonths || [curM], paused: false };
  }
  var accounts = [
    { id: 'demo-acc-netflix', name: 'Netflix 4K', login: 'netflix@demo.local', pw: 'DemoNetflix123', cost: 199, payDay: 15, slots: 4, catalogPrice: 85, mode: 'cred', logo: '', users: [
      du('Ana Demo', 85, 15, 'Perfil 1', '1234'),
      du('Luis Demo', 85, 15, 'Perfil 2', '5678')
    ]},
    { id: 'demo-acc-disney', name: 'Disney+', login: 'disney@demo.local', pw: 'DemoDisney123', cost: 179, payDay: 18, slots: 4, catalogPrice: 75, mode: 'cred', logo: '', users: [
      du('Ana Demo', 75, 18, 'Perfil 1', '', curM, []),
      du('María Demo', 75, 18, 'Perfil 1', '', prevM, [])
    ]},
    { id: 'demo-acc-spotify', name: 'Spotify', login: 'spotify@demo.local', pw: 'DemoSpotify123', cost: 129, payDay: 20, slots: 6, catalogPrice: 45, mode: 'cred', logo: '', users: [
      du('Carlos Demo', 45, 20, '', ''),
      du('Cliente Prueba', 45, 20, 'Prueba', '2468', curM, [])
    ]},
    { id: 'demo-acc-youtube', name: 'YouTube Premium', login: 'youtube@demo.local', pw: 'DemoYouTube123', cost: 159, payDay: 10, slots: 5, catalogPrice: 60, mode: 'cred', logo: 'youtube', users: [
      du('Cliente Prueba', 60, 10, 'Prueba', '1357', curM, [])
    ]},
    { id: 'demo-acc-max', name: 'Max', login: 'max@demo.local', pw: 'DemoMax123', cost: 149, payDay: 25, slots: 5, catalogPrice: 55, mode: 'cred', logo: 'hbo', users: [
      du('Cliente Prueba', 55, 25, 'Prueba', '9753')
    ]}
  ];
  var state = {
    accounts: accounts,
    settings: { adminName: 'Admin Demo', owner: 'Admin Demo (prueba)', bank: 'Banco Demo', clabe: '0000 0000 0000 0000', theme: 'light', accent: '#2563eb', mpLink: '', adminWa: '5215612345678' },
    portalMap: { 'ana demo': 'demo-uid-ana', 'luis demo': 'demo-uid-luis', 'maría demo': 'demo-uid-maria', 'carlos demo': 'demo-uid-carlos', 'cliente prueba': 'demo-uid-prueba' },
    clientTags: { 'carlos demo': 'vip', 'cliente prueba': 'prueba' },
    clientEmails: { 'ana demo': 'ana@demo.local', 'luis demo': 'luis@demo.local', 'maría demo': 'maria@demo.local', 'carlos demo': 'carlos@demo.local', 'cliente prueba': 'cliente@passly.local' },
    clientBilling: { 'luis demo': 'efectivo' },
    lastBackup: null
  };
  return {
    state: state,
    requests: [
      { id: 'demo-req-pay1', type: 'payment', status: 'pending', uid: 'demo-uid-maria', clientName: 'María Demo', amount: 150, method: 'Transferencia', reference: 'DEMO-001', createdAt: now - 3600e3 },
      { id: 'demo-req-svc1', type: 'service', status: 'pending', uid: 'demo-uid-carlos', clientName: 'Carlos Demo', serviceName: 'Disney+', price: 75, note: 'Quiere un perfil extra para su hermano', accountId: 'demo-acc-disney', createdAt: now - 7200e3 },
      { id: 'demo-req-tk1', type: 'ticket', status: 'pending', uid: 'demo-uid-ana', clientName: 'Ana Demo', category: 'Contraseña incorrecta', description: 'No puedo entrar a Netflix con la clave del portal.', createdAt: now - 5400e3 },
      { id: 'demo-req-pay-prueba-ok', type: 'payment', status: 'approved', uid: 'demo-uid-prueba', clientName: 'Cliente Prueba', amount: 55, method: 'Transferencia', reference: 'PRUEBA-001', createdAt: now - 86400e3 },
      { id: 'demo-req-pay-prueba-rev', type: 'payment', status: 'pending', uid: 'demo-uid-prueba', clientName: 'Cliente Prueba', amount: 60, method: 'Transferencia', reference: 'PRUEBA-002', createdAt: now - 1800e3 }
    ],
    subReqs: [
      { id: 'demo-sub-add1', type: 'add', status: 'pending', uid: 'demo-uid-luis', clientName: 'Luis Demo', platformId: 'demo-acc-spotify', platformName: 'Spotify', note: 'Alta de prueba', prorrateo: { diasRestantes: 18, fechaCorteTexto: '20 dic', fechaCorte: '2026-12-20', tarifaDiaria: 1.5, montoProrrateo: 27, mensualidadRegular: 45, totalSiguientePago: 72 }, createdAt: now - 3600e3, createdAtMs: now - 3600e3 },
      { id: 'demo-sub-can1', type: 'cancel', status: 'scheduled', uid: 'demo-uid-carlos', clientName: 'Carlos Demo', platformId: 'demo-acc-spotify', platformName: 'Spotify', profileName: 'Perfil 1', effectiveDate: '2026-12-20', effectiveDateText: '20 dic 2026', adminConfirmed: false, createdAt: now - 86400e3, createdAtMs: now - 86400e3 }
    ],
    notices: [
      { id: 'demo-notice-1', uid: 'demo-uid-ana', title: 'Pago verificado — Netflix 4K', body: 'Tu pago de $85 fue verificado. ¡Gracias!', read: false, createdAt: now - 7200e3 },
      { id: 'demo-notice-prueba', uid: 'demo-uid-prueba', title: 'Bienvenido a tu portal de prueba', body: 'Este es un usuario local de prueba: ningún dato es real.', read: false, createdAt: now - 3600e3 }
    ],
    auditLogs: [
      { id: 'demo-audit-1', uid: 'demo-uid-ana', clientName: 'Ana Demo', platformName: 'Netflix 4K', groupName: 'Netflix 4K · Perfil 1', action: 'reveal', geo: { ip: '189.203.45.67', city: 'Toluca', region: 'Estado de México', org: 'Totalplay Telecomunicaciones' }, userAgent: '', device: 'Android • Chrome', timestampMs: now - 7200e3, timestamp: null },
      { id: 'demo-audit-2', uid: 'demo-uid-maria', clientName: 'María Demo', platformName: 'Disney+', groupName: 'Disney+ · Perfil 1', action: 'copy', geo: { ip: '189.203.45.67', city: 'Toluca', region: 'Estado de México', org: 'Totalplay Telecomunicaciones' }, userAgent: '', device: 'iOS • Safari', timestampMs: now - 3600e3, timestamp: null }
    ],
    logins: [
      { id: 'demo-login-admin-android', uid: 'demo-admin', email: 'demo@passly.local', name: 'Admin Demo', role: 'admin', device: 'Android • Chrome (PWA)', ip: '189.203.45.67', geo: { city: 'Toluca', region: 'Estado de México', country: 'MX' }, result: 'ok', sessionId: 'demo-session-admin-android', ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36', newCity: false, newDevice: false, at: now - 3600e3 },
      { id: 'demo-login-ana', uid: 'demo-uid-ana', email: 'ana@demo.local', name: 'Ana Demo', role: 'client', device: 'iOS • Safari', ip: '201.141.10.20', geo: { city: 'Monterrey', region: 'Nuevo León', country: 'MX' }, result: 'ok', sessionId: 'demo-session-ana', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1', newCity: true, newDevice: true, at: now - 1800e3 },
      { id: 'demo-login-luis-viejo', uid: 'demo-uid-luis', email: 'luis@demo.local', name: 'Luis Demo', role: 'client', device: 'Windows • Chrome', at: now - 86400e3 },
      { id: 'demo-login-fallido', uid: 'demo-uid-maria', email: 'maria@demo.local', name: 'María Demo', role: 'client', device: 'Android • Chrome', ip: '187.190.20.30', geo: { city: 'Guadalajara', region: 'Jalisco', country: 'MX' }, result: 'failed', sessionId: '', ua: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/119 Mobile Safari/537.36', newCity: true, newDevice: true, at: now - 900e3 }
    ],
    invites: [],
    catalog: [
      { id: 'demo-acc-netflix', name: 'Netflix 4K', logo: '', price: 85, free: 2, mode: 'cred' },
      { id: 'demo-acc-disney', name: 'Disney+', logo: '', price: 75, free: 2, mode: 'cred' },
      { id: 'demo-acc-spotify', name: 'Spotify', logo: '', price: 45, free: 4, mode: 'cred' },
      { id: 'demo-acc-youtube', name: 'YouTube Premium', logo: 'youtube', price: 60, free: 4, mode: 'cred' },
      { id: 'demo-acc-max', name: 'Max', logo: 'hbo', price: 55, free: 4, mode: 'cred' }
    ]
  };
}

function seedDemoCollections(seed){
  var now = Date.now();
  function put(col, docs){
    docs.forEach(function(d){ db.collection(col).doc(d.id).set(d); });
  }
  put('requests', seed.requests);
  put('subscription_requests', seed.subReqs);
  put('notices', seed.notices);
  put('audit_logs', seed.auditLogs);
  put('invites', seed.invites);
  put('logins', seed.logins);
  buildClientList();
  ['ana demo', 'cliente prueba'].forEach(function(key){
    var g = CL.find(function(x){ return x.key === key; });
    if (!g) return;
    var d = cliData(g);
    d.rows.forEach(function(row){ var c = findAcc(row.cid); if (!row.paused && c && c.pw) row.pw = c.pw; }); stripPausedCredentials(d);
    d.incPw = true;
    db.collection('portal').doc(S.portalMap[key]).set(Object.assign({}, d, { updatedAt: now }));
  });
  db.collection('catalog').doc('public').set({ items: seed.catalog, mpLink: '', adminWa: '5215612345678', updatedAt: now });
}

function demoUser(uid, email){
  return { uid: uid, email: email, getIdToken: function(){ return Promise.resolve(''); } };
}

async function enterDemoMode(startAsClient){
  DEMO_MODE = true;
  DEMO_DB = makeDemoDb();
  db = DEMO_DB;
  /* Sin Firebase cargado (offline), el código que usa serverTimestamp
     necesita este mínimo para no fallar; en demo el valor real lo da
     timestampMs / createdAtMs. */
  if (!window.firebase) window.firebase = { firestore: { FieldValue: { serverTimestamp: function(){ return null; }, delete: function(){ return { __passlyDelete: true }; } } } };
  var seed = buildDemoSeed();
  S = sanitizeState(seed.state);
  applyTheme();
  seedDemoCollections(seed);
  CUR_USER = demoUser('demo-admin', DEMO_EMAIL);
  ACTIVE_SESSION_UID = 'demo-admin';
  USER_ROLE = 'admin';
  LOGIN_LOADING = false; LOGIN_MODAL = false; LOGIN_STEP = 1; LOGIN_ERR = '';
  try { startAdminInviteListener(); startAdminReqListener(); startAdminSubReqListener(); startAdminAuditListener(); } catch (e) { console.error(e); }
  if (startAsClient) {
    await enterDemoClient('cliente prueba');
    toast('Usuario de prueba local: portal cliente, sin datos reales');
    return;
  }
  render();
  try { recordLogin(CUR_USER, 'admin', 'Admin Demo'); } catch (e) {}
  toast('Modo demo: datos de prueba, sin conexión');
}

/* Etiqueta DEMO + cambio entre vista de admin y de cliente (solo en demo). */
function demoTopHtml(){
  if (!DEMO_MODE) return '';
  var label = USER_ROLE === 'client' ? 'Ver panel admin' : 'Ver portal cliente';
  return '<span class="demo-pill">DEMO</span><button class="mini" type="button" onclick="demoToggleView()" title="Cambiar entre vista de administrador y de cliente">' + label + '</button>';
}
function demoToggleView(){
  if (!DEMO_MODE) return;
  if (USER_ROLE === 'client') enterDemoAdmin(); else enterDemoClient();
}
function enterDemoAdmin(){
  if (unsubClientReqs) { unsubClientReqs(); unsubClientReqs = null; }
  USER_ROLE = 'admin';
  CUR_USER = demoUser('demo-admin', DEMO_EMAIL);
  ACTIVE_SESSION_UID = 'demo-admin';
  render();
}
async function enterDemoClient(clientKey){
  buildClientList();
  var g = CL.find(function(x){ return x.key === (clientKey || 'ana demo'); }) || CL[0];
  if (!g) { toast('No hay clientes de prueba'); return; }
  var uid = (S.portalMap && S.portalMap[g.key]) || DEMO_CLIENT_UID;
  CUR_USER = demoUser(uid, (S.clientEmails && S.clientEmails[g.key]) || 'ana@demo.local');
  ACTIVE_SESSION_UID = uid;
  USER_ROLE = 'client';
  document.body.className = 'client-mode';
  var nav = $('#mainNav'); if (nav) nav.style.display = 'none';
  try {
    var pdoc = await withTimeout(db.collection('portal').doc(uid).get(), 4000).catch(function(){ return null; });
    PORTAL_DATA = (pdoc && pdoc.exists) ? pdoc.data() : null;
    var cdoc = await withTimeout(db.collection('catalog').doc('public').get(), 4000).catch(function(){ return null; });
    CATALOG_DATA = (cdoc && cdoc.exists && cdoc.data().items) ? cdoc.data().items : [];
    await loadClientReqs();
    await loadClientSubReqs();
    startClientNoticeListener();
    startClientReqListener();
    startClientSubReqListener();
  } catch (e) { PORTAL_DATA = null; }
  renderClientPortal();
}

async function loginNext(){
  if (LOGIN_LOADING) return;
  var inp = $('#lgEmail');
  var e = (inp ? inp.value : LOGIN_EMAIL).trim().toLowerCase();
  if (!isValidEmailFormat(e)) {
    LOGIN_EMAIL = e;
    LOGIN_ERR = 'Escribe un correo electrónico válido (ej. usuario@dominio.com).';
    renderLogin(false);
    var el = $('#lgEmail'); if (el) { el.classList.add('shake'); el.focus(); }
    return;
  }
  LOGIN_EMAIL = e;
  LOGIN_ERR = '';
  /* Correo demo: pasa directo a la contraseña sin tocar Firebase. */
  if (e === DEMO_EMAIL || e === DEMO_CLIENT_EMAIL) {
    LOGIN_VERIFIED = false;
    LOGIN_STEP = 2;
    LOGIN_LOADING = false;
    LOGIN_LOAD_TXT = '';
    renderLogin(true);
    return;
  }
  LOGIN_LOADING = true;
  LOGIN_LOAD_TXT = 'Verificando correo...';
  renderLogin(false);

  try {
    if (FB_READY && auth) {
      var methods = await withTimeout(auth.fetchSignInMethodsForEmail(e), 4000);
      LOGIN_VERIFIED = !!(methods && methods.length > 0);
      LOGIN_STEP = 2;
    } else {
      LOGIN_VERIFIED = false;
      LOGIN_STEP = 2;
    }
  } catch (err) {
    if (err && err.code === 'auth/invalid-email') {
      LOGIN_ERR = 'El formato del correo electrónico no es válido.';
      LOGIN_STEP = 1;
    } else if (err && err.code === 'auth/user-not-found') {
      LOGIN_ERR = 'No encontramos una cuenta con este correo. Si tienes código, toca "Tengo un código".';
      LOGIN_STEP = 1;
    } else if (err && err.code === 'auth/too-many-requests') {
      LOGIN_ERR = 'Demasiados intentos seguidos. Espera un momento e intenta de nuevo.';
      LOGIN_STEP = 1;
    } else {
      LOGIN_VERIFIED = false;
      LOGIN_STEP = 2;
    }
  } finally {
    LOGIN_LOADING = false;
    LOGIN_LOAD_TXT = '';
    renderLogin(true);
  }
}

async function doLogin(){
  if (LOGIN_LOADING) return;
  var emailInp = $('#lgEmail');
  if (emailInp) LOGIN_EMAIL = (emailInp.value || '').trim().toLowerCase();
  var remInp = $('#lgRemember');
  if (remInp) LOGIN_REMEMBER = !!remInp.checked;
  try {
    if (LOGIN_REMEMBER && LOGIN_EMAIL) localStorage.setItem('passly_remember_email', LOGIN_EMAIL);
    else localStorage.removeItem('passly_remember_email');
  } catch(e){}
  if (!isValidEmailFormat(LOGIN_EMAIL)) {
    LOGIN_ERR = 'Escribe un correo electrónico válido (ej. usuario@dominio.com).';
    renderLogin(false);
    var ee = $('#lgEmail'); if (ee) { ee.classList.add('shake'); ee.focus(); }
    return;
  }
  var p = ($('#lgPass') ? $('#lgPass').value : '');
  if (!p) {
    LOGIN_ERR = 'Ingresa tu contraseña.';
    renderLogin(false);
    var el = $('#lgPass'); if (el) { el.classList.add('shake'); el.focus(); }
    return;
  }
  /* Correo demo: entra al modo de pruebas offline, sin Firebase. */
  if (LOGIN_EMAIL === DEMO_EMAIL || LOGIN_EMAIL === DEMO_CLIENT_EMAIL) { LOGIN_LOADING = false; LOGIN_LOAD_TXT = ''; enterDemoMode(LOGIN_EMAIL === DEMO_CLIENT_EMAIL); return; }
  LOGIN_ERR = '';
  LOGIN_LOADING = true;
  LOGIN_LOAD_TXT = 'Iniciando sesión...';
  renderLogin(false);

  try {
    /* Recordarme: sesion persistente; si no, solo esta pestana. */
    try {
      if (auth.setPersistence && firebase.auth.Auth.Persistence) {
        await auth.setPersistence(LOGIN_REMEMBER ? firebase.auth.Auth.Persistence.LOCAL : firebase.auth.Auth.Persistence.SESSION);
      }
    } catch(e){}
    var cred = await auth.signInWithEmailAndPassword(LOGIN_EMAIL, p);
    setLoginStage('Cargando tu cuenta...');
    LOGIN_ERR = '';
    if (cred && cred.user) {
      await handleUserSession(cred.user);
    }
  } catch (e) {
    LOGIN_LOADING = false;
    LOGIN_LOAD_TXT = '';
    if (e && (e.code === 'auth/user-not-found' || e.code === 'auth/invalid-credential')) {
      LOGIN_ERR = 'Correo o contraseña incorrectos. Verifica tus datos o activa tu código.';
    } else if (e && e.code === 'auth/wrong-password') {
      LOGIN_ERR = 'Contraseña incorrecta. Intenta de nuevo o restablécela.';
    } else if (e && e.code === 'auth/too-many-requests') {
      LOGIN_ERR = 'Cuenta bloqueada temporalmente por varios intentos. Intenta más tarde.';
    } else if (e && e.code === 'auth/user-disabled') {
      LOGIN_ERR = 'Esta cuenta está inhabilitada. Contacta a tu administrador.';
    } else {
      LOGIN_ERR = 'Error al entrar: ' + ((e && e.message) || 'revisa tu conexión');
    }
    renderLogin(true);
  }
}

async function doForgotPass(){
  if (LOGIN_LOADING) return;
  var emailInp = $('#lgEmail');
  if (emailInp) LOGIN_EMAIL = (emailInp.value || '').trim().toLowerCase();
  if (!isValidEmailFormat(LOGIN_EMAIL)) {
    LOGIN_ERR = 'Escribe tu correo arriba y toca de nuevo ¿Olvidaste tu contraseña?';
    renderLogin(false);
    var ee = $('#lgEmail'); if (ee) { ee.classList.add('shake'); ee.focus(); }
    return;
  }
  LOGIN_ERR = '';
  LOGIN_LOADING = true;
  LOGIN_LOAD_TXT = 'Enviando correo de recuperación...';
  renderLogin(false);
  try {
    await auth.sendPasswordResetEmail(LOGIN_EMAIL);
    toast('Te enviamos un correo para restablecer tu contraseña');
  } catch (e) {
    toast('No se pudo enviar el correo de recuperación');
  } finally {
    LOGIN_LOADING = false;
    LOGIN_LOAD_TXT = '';
    renderLogin(false);
  }
}

async function doActivate(){
  if (LOGIN_LOADING) return;
  var code = ($('#actCode').value || '').trim().toUpperCase();
  var email = ($('#actEmail').value || '').trim().toLowerCase();
  var pass = ($('#actPass').value || '');
  if (!code || !isValidEmailFormat(email) || pass.length < 6) {
    LOGIN_ERR = 'Completa el código, un correo válido y contraseña de mínimo 6 caracteres.';
    renderLogin(false);
    return;
  }
  LOGIN_ERR = '';
  LOGIN_LOADING = true;
  LOGIN_LOAD_TXT = 'Verificando código...';
  renderLogin(false);

  try {
    var invDoc = await withTimeout(db.collection('invites').doc(code).get(), 6000);
    if (!invDoc.exists) {
      LOGIN_LOADING = false; LOGIN_ERR = 'Código de activación no encontrado.'; renderLogin(false); return;
    }
    var inv = invDoc.data();
    if (inv.used || inv.revoked || !inv.portalData) {
      LOGIN_LOADING = false; LOGIN_ERR = 'Este código ya fue utilizado o fue cancelado. Pide uno nuevo al administrador.'; renderLogin(false); return;
    }
    if (!inviteExpiresAt(inv) || Date.now() > inviteExpiresAt(inv)) {
      LOGIN_LOADING = false; LOGIN_ERR = 'Este código ya venció. Pide uno nuevo al administrador.'; renderLogin(false); return;
    }
    setLoginStage('Creando tu cuenta...');
    var cred = await auth.createUserWithEmailAndPassword(email, pass);
    var newUid = cred.user.uid;
    await db.collection('portal').doc(newUid).set(Object.assign({}, stripPausedCredentials(inv.portalData || {}), { email: email, updatedAt: Date.now() }));
    await db.collection('invites').doc(code).update({ used: true, usedBy: newUid, usedEmail: email, usedAt: Date.now(), portalData: firebase.firestore.FieldValue.delete() });
    LOGIN_ERR = '';
    toast('¡Cuenta activada con éxito!');
    /* Bienvenida garantizada: primero la sesión (CUR_USER) y luego
       UN correo consolidado con todos sus servicios activos que ya
       tenía, sin contraseñas y solo a su propio correo. Si el envío
       falla, queda pendiente en este dispositivo y se reintenta al
       entrar al portal (ver handleUserSession). */
    CUR_USER = cred.user;
    var welcomeRows = stripPausedCredentials(JSON.parse(JSON.stringify(inv.portalData||{}))).rows;
    var welcomeVars = clientMailVars((inv.portalData&&inv.portalData.name)||email, '', '', '', email,
      mailServicesList(welcomeRows), mailServicesRows(welcomeRows));
    try { localStorage.setItem('passly_pending_welcome', JSON.stringify({ uid:newUid, email:email, vars:welcomeVars })); } catch(e){}
    setLoginStage('Enviando correo de bienvenida...');
    var welcomeOk = await Promise.race([sendPasslyMail('registro', email, welcomeVars, newUid),
      new Promise(function(res){ setTimeout(function(){ res(false); }, 6000); })]);
    if (welcomeOk) { try { localStorage.removeItem('passly_pending_welcome'); } catch(e){} }
    setLoginStage('Cargando tu portal...');
    await handleUserSession(cred.user);
  } catch (e) {
    LOGIN_LOADING = false;
    LOGIN_LOAD_TXT = '';
    LOGIN_ERR = (e.code === 'auth/email-already-in-use') ? 'Ese correo ya está registrado. Inicia sesión.' : ('Error al activar: ' + (e.message || 'revisa tus datos'));
    renderLogin(false);
  }
}

function doLogout(){
  /* Salir del demo: recarga y vuelve a la pantalla real (datos intactos). */
  if (DEMO_MODE) { location.reload(); return; }
  if (unsubClientReqs) { unsubClientReqs(); unsubClientReqs = null; }
  if (unsubReqs) { unsubReqs(); unsubReqs = null; }
  if (unsubNotices) { unsubNotices(); unsubNotices = null; }
  if (unsubInvites) { unsubInvites(); unsubInvites = null; }
  if (unsubSubReqs) { unsubSubReqs(); unsubSubReqs = null; }
  if (unsubClientSubReqs) { unsubClientSubReqs(); unsubClientSubReqs = null; }
  if (unsubAudit) { unsubAudit(); unsubAudit = null; }
  if (unsubClientPortal) { unsubClientPortal(); unsubClientPortal = null; }
  CLIENT_PORTAL_ACTIVE = false;
  CLIENT_NOTIF_STARTED = false;
  clearAllClientPwTimers();
  ACTIVE_SESSION_UID = null;
  LOGIN_LOGGED = false;
  LOGIN_LOADING = false;
  LOGIN_VERIFIED = false;
  LOGIN_MODAL = false;
  CLIENT_SUB_REQS = [];
  ADMIN_SUB_REQS = [];
  ADMIN_AUDIT_LOGS = [];
  if (FB_READY && auth) auth.signOut();
  CUR_USER = null; USER_ROLE = null; PORTAL_DATA = null; LOGIN_STEP = 1; LOGIN_ERR = '';
  renderLogin(false);
}

/* =========================================================
   PORTAL DEL CLIENTE V7 (CON PRORRATEO, BAJAS Y AUDITORÍA)
   ========================================================= */
/* Listener en vivo del propio doc del portal (v15.2.2): si el admin
   quita, publica o pausa un servicio, el portal abierto lo refleja
   sin necesidad de re-login. Si el doc se vuelve activo, se inician
   entonces los avisos y FCM que se habían omitido; si se desactiva,
   se detienen los listeners de avisos. */
function startClientPortalListener(){
  if (unsubClientPortal) unsubClientPortal();
  if (!CUR_USER || !db || DEMO_MODE) return;
  unsubClientPortal = db.collection('portal').doc(CUR_USER.uid).onSnapshot(function(doc){
    if (USER_ROLE !== 'client' || !CUR_USER) return;
    var wasActive = CLIENT_PORTAL_ACTIVE;
    PORTAL_DATA = doc.exists ? doc.data() : null;
    CLIENT_PORTAL_ACTIVE = !!(PORTAL_DATA && (PORTAL_DATA.rows || []).some(function(r){ return !r.paused; }));
    if (CLIENT_PORTAL_ACTIVE && !CLIENT_NOTIF_STARTED) {
      CLIENT_NOTIF_STARTED = true;
      startClientNoticeListener();
      startClientSubReqListener();
      try { setupFCM(CUR_USER, 'client'); } catch (e) {}
      try { maybeAskNotifPrompt(); } catch (e) {}
    } else if (!CLIENT_PORTAL_ACTIVE && wasActive) {
      if (unsubNotices) { unsubNotices(); unsubNotices = null; }
      if (unsubClientSubReqs) { unsubClientSubReqs(); unsubClientSubReqs = null; }
      CLIENT_NOTIF_STARTED = false;
    }
    renderClientPortal();
  }, function(e){ console.error('Client portal listener:', e); });
}

function startClientNoticeListener(){
  if (unsubNotices) unsubNotices();
  noticesInitialized = false;
  unsubNotices = db.collection('notices').where('uid', '==', CUR_USER.uid).where('read', '==', false).onSnapshot(function(snap){
    var list = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); }).sort(function(a,b){ return (b.createdAt||0) - (a.createdAt||0); });
    if (noticesInitialized && list.length > CLIENT_NOTICES.length) {
      var newest = list[0];
      /* El aviso ya llega por push (FCM) cuando la app esta cerrada o
         en segundo plano. La notificacion local solo se muestra si la
         app esta abierta y visible, para no avisar dos veces lo mismo. */
      if (document.visibilityState === 'visible') {
        fireLocalNotif('Passly: ' + (newest.title || 'Nuevo aviso'), newest.body || '');
      }
    }
    CLIENT_NOTICES = list;
    noticesInitialized = true;
    if (USER_ROLE === 'client') renderClientPortal();
  }, function(e){ console.error(e); });
}

function startClientReqListener(){
  if (unsubClientReqs) unsubClientReqs();
  if (!CUR_USER || !db) return;
  var uid = CUR_USER.uid;
  unsubClientReqs = db.collection('requests').where('uid', '==', uid).onSnapshot(function(snap){
    if (USER_ROLE !== 'client' || !CUR_USER || CUR_USER.uid !== uid) return;
    CLIENT_REQS = clientRequestsFromSnapshot(snap);
    renderClientPortal();
  }, function(e){ console.error('Client requests listener:', e); });
}

function startClientSubReqListener(){
  if (unsubClientSubReqs) unsubClientSubReqs();
  if (!CUR_USER || !db) return;
  unsubClientSubReqs = db.collection('subscription_requests').where('uid', '==', CUR_USER.uid).onSnapshot(function(snap){
    CLIENT_SUB_REQS = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); }).sort(function(a,b){
      return (getTsMs(b.createdAt) || b.createdAtMs || 0) - (getTsMs(a.createdAt) || a.createdAtMs || 0);
    });
    if (USER_ROLE === 'client') renderClientPortal();
  }, function(e){ console.error('Client subReqs listener:', e); });
}

async function loadClientSubReqs(){
  if (!CUR_USER || !db) return;
  try {
    var snap = await withTimeout(db.collection('subscription_requests').where('uid', '==', CUR_USER.uid).get(), 4500);
    CLIENT_SUB_REQS = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); }).sort(function(a,b){
      return (getTsMs(b.createdAt) || b.createdAtMs || 0) - (getTsMs(a.createdAt) || a.createdAtMs || 0);
    });
  } catch (e) { CLIENT_SUB_REQS = []; }
}

function findScheduledCancelForRow(r, idx){
  if (!r) return null;
  var fallbackSubId = (r.cid || 'sub') + ':' + idx;
  return CLIENT_SUB_REQS.find(function(req){
    if (req.type !== 'cancel' || req.status !== 'scheduled') return false;
    if (r.uid && req.subscriptionId && req.subscriptionId === r.uid) return true;
    if (req.subscriptionId && req.subscriptionId === fallbackSubId) return true;
    if (req.platformId && r.cid && req.platformId === r.cid && req.platformName === r.svc) return true;
    return false;
  }) || null;
}

async function dismissNotice(id){
  try { await db.collection('notices').doc(id).update({ read: true, readAt: Date.now() }); toast('Aviso marcado como leído'); } catch(e){}
}

/* Borrar avisos: cada cliente solo puede borrar los suyos.
   Requiere la regla de Firestore: delete en /notices si es el dueno o admin. */
async function deleteNotice(id){
  if (!confirm('¿Eliminar este aviso? Ya no se podrá recuperar.')) return;
  try { await db.collection('notices').doc(id).delete(); toast('Aviso eliminado'); openClientNotifications(); } catch(e){ toast('No se pudo eliminar el aviso'); }
}
async function deleteReadNotices(){
  if (!confirm('¿Eliminar todos los avisos ya leídos?')) return;
  try {
    var snap = await db.collection('notices').where('uid','==',CUR_USER.uid).where('read','==',true).get();
    var batch = db.batch();
    snap.docs.forEach(function(doc){ batch.delete(doc.ref); });
    await batch.commit();
    toast(snap.size ? ('Se eliminaron ' + snap.size + ' avisos leídos') : 'No había avisos leídos');
    openClientNotifications();
  } catch(e){ toast('No se pudieron eliminar los avisos leídos'); }
}

async function openClientNotifications(){
  if(!db || !CUR_USER) return;
  openS('<h2>'+ic('notifications')+' Notificaciones</h2><p>Cargando tu historial...</p>');
  try {
    var snap = await db.collection('notices').where('uid','==',CUR_USER.uid).get();
    var notices = snap.docs.map(function(doc){return Object.assign({id:doc.id},doc.data());}).sort(function(a,b){return (b.createdAt||0)-(a.createdAt||0);});
    openS('<h2>'+ic('notifications')+' Notificaciones</h2><p>Historial de avisos y resoluciones</p>' +
      (notices.length ? notices.map(function(n){return '<div class="cp-notice"><span class="cp-notice-ico">' + ic('notifications', 'font-size:20px') + '</span><div class="cp-notice-main"><div class="cp-notice-title">' + esc(n.title || 'Aviso') + '</div><p class="cp-notice-msg">' + esc(n.body || '') + '</p><p class="cp-notice-msg">' + esc(fmtDT(n.createdAt)) + (n.read ? ' · Leído' : '') + '</p><div style="display:flex;gap:4px;flex-wrap:wrap">' + (!n.read ? '<button class="cp-link-btn" onclick="dismissNotice(decodeURIComponent(' + "'" + encArg(n.id) + "'" + '));openClientNotifications()">Marcar leído</button>' : '') + '<button class="cp-link-btn" style="color:var(--bad)" onclick="deleteNotice(decodeURIComponent(' + "'" + encArg(n.id) + "'" + '))">Eliminar</button></div></div></div>';}).join('') : emptyState('notifications_off', 'Sin notificaciones', 'Por ahora no tienes avisos.')) + '<div class="acts">' + (notices.some(function(n){return n.read;}) ? '<button class="btn d" onclick="deleteReadNotices()">Borrar leídas</button>' : '') + '<button class="btn g" onclick="closeS()">Cerrar</button></div>');
  } catch(e){console.error(e);openS('<h2>Notificaciones</h2><p>No se pudo cargar el historial. Revisa las reglas de Firestore.</p><button class="btn g" onclick="closeS()">Cerrar</button>');}
}
function openClientProfile(){
  /* Perfil del cliente como página completa (pestaña Cuenta), sin modal. */
  PORTAL_TAB = 'profile';
  renderClientPortal();
  window.scrollTo(0, 0);
}

function openSupportTicket(){
  if(!CUR_USER || !db) return;
  openS('<h2>'+ic('support_agent')+' Soporte Passly</h2><p>Cuéntanos qué sucede para ayudarte.</p>' +
    '<label>Tipo de incidencia</label><select id="supportCat"><option>Contraseña incorrecta</option><option>Límite de pantallas</option><option>Problema con mi perfil</option><option>Duda con un pago</option><option>Otro</option></select>' +
    '<label>Descripción</label><textarea id="supportDesc" maxlength="1500" placeholder="Describe lo que ocurre y el servicio afectado..."></textarea>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="submitSupportTicket()">Enviar ticket</button></div>');
}
async function submitSupportTicket(){
  var cat=$('#supportCat').value, desc=($('#supportDesc').value||'').trim();
  if(desc.length<8){toast('Describe el problema con al menos 8 caracteres');return;}
  try{var _tref=await db.collection('requests').add({type:'ticket',status:'pending',uid:CUR_USER.uid,clientName:(PORTAL_DATA && PORTAL_DATA.name)||'Cliente',category:cat,description:desc,createdAt:Date.now()});notifyAdminRequest('Ticket de soporte',cat,'',_tref.id);closeS();toast('Ticket enviado a soporte');await loadClientReqs();renderClientPortal();}
  catch(e){console.error(e);toast('No se pudo enviar el ticket; revisa permisos de Firebase');}
}
async function resolveTicket(id){
  var r=ADMIN_REQS.find(function(x){return x.id===id;});if(!r)return;
  try{await db.collection('requests').doc(id).update({status:'resolved',resolvedAt:Date.now()});await sendNoticeToUid(r.uid,'Ticket resuelto','Tu incidencia ('+(r.category||'Soporte')+') fue marcada como resuelta.',null);toast('Ticket resuelto y cliente notificado');}
  catch(e){console.error(e);toast('Error al resolver el ticket');}
}

/* Sección 14: navegación y detalle del portal (solo presentación). */
function toggleClientSvc(idx){ CLIENT_SVC_IDX = (CLIENT_SVC_IDX === idx) ? null : idx; renderClientPortal(); }
function closeClientSvc(){ CLIENT_SVC_IDX = null; renderClientPortal(); }
function clientStatusHtml(cls, txt){
  return '<span class="cp-status ' + cls + '"><span class="cp-dot ' + cls + '" aria-hidden="true"></span>' + esc(txt) + '</span>';
}
function renderClientPortal(){
  clearAllClientPwTimers();
  document.body.className = 'client-mode';
  $('#mainNav').style.display = 'none';
  document.body.style.paddingBottom = '';
  var d = PORTAL_DATA;

  var clientName = d ? d.name : (CUR_USER.email || 'Cliente');
  /* Sección 14.2: marca en azul, campana y avatar; sin logo img ni botón de tema. */
  var topBarHtml =
    '<header class="cp-topbar"><div class="cp-topbar-inner">' +
      '<span class="cp-brand">Passly</span>' +
      '<div class="cp-top-right">' + demoTopHtml() +
        '<button class="cp-bell" type="button" title="Avisos" aria-label="Avisos" onclick="openClientNotifications()">' +
          ic('notifications', 'font-size:20px') +
          (CLIENT_NOTICES.some(function(n){return !n.read;}) ? '<span class="dot"></span>' : '') +
        '</button>' +
        '<button class="cp-avatar-btn" type="button" onclick="openClientProfile()" title="Mi perfil" aria-label="Mi perfil">' +
          '<span class="avatar-circle">' + esc(initials(clientName)) + '</span>' +
        '</button>' +
      '</div>' +
    '</div></header>';

  if (!d) {
    $('#app').innerHTML = topBarHtml +
      '<div class="content-area"><div class="cp-empty">' +
        ic('hourglass_empty', 'font-size:44px;color:var(--primary)') +
        '<h2>Tu portal se está preparando</h2>' +
        '<p>Tu administrador aún no ha publicado tus servicios en este perfil.</p>' +
        '<button class="btn g" style="margin-top:20px" onclick="doLogout()">'+ic('logout')+' Cerrar sesión</button>' +
      '</div></div>';
    return;
  }

  /* Puerta del portal (v15.2.2): el doc existe pero no tiene filas
     activas (sin servicios o todos pausados): no se muestra ningún
     servicio ni credencial, solo este estado neutro. */
  if (!(d.rows || []).some(function(r){ return !r.paused; })) {
    $('#app').innerHTML = topBarHtml +
      '<div class="content-area"><div class="cp-empty">' +
        ic('hourglass_empty', 'font-size:44px;color:var(--primary)') +
        '<h2>Sin servicios activos</h2>' +
        '<p>Tu administrador aún no ha activado servicios en tu portal. Si crees que es un error, contáctalo.</p>' +
        '<button class="btn g" style="margin-top:20px" onclick="doLogout()">'+ic('logout')+' Cerrar sesión</button>' +
      '</div></div>';
    return;
  }

  var activeRows = (d.rows || []).filter(function(r){ return !r.paused; });
  var nextDueRow = activeRows.filter(function(r){ return r.nextCycleText && r.nextCycleText !== 'Pausado'; })
    .sort(function(a,b){
      var dateA = parseFechaLocal(a.nextDueISO) || parseSpanishShortDate(a.nextCycleText);
      var dateB = parseFechaLocal(b.nextDueISO) || parseSpanishShortDate(b.nextCycleText);
      return (dateA ? +dateA : Infinity) - (dateB ? +dateB : Infinity) || 0;
    })[0];
  var pendingPayReq = CLIENT_REQS.find(function(r){ return r.type === 'payment' && r.status === 'pending'; });
  var tagTxt = d.tag === 'prueba' ? 'Cuenta de prueba' : (d.tag === 'vip' ? 'VIP' : '');

  /* Avisos como fila de texto con línea arriba (14.3.4), sin tarjeta. */
  var noticesHtml = CLIENT_NOTICES.map(function(n){
    return '<div class="cp-notice">' +
      '<span class="cp-notice-ico">' + ic('notifications_active', 'font-size:20px') + '</span>' +
      '<div class="cp-notice-main"><div class="cp-notice-title">' + esc(n.title) + '</div>' +
      '<p class="cp-notice-msg">' + esc(n.body) + '</p></div>' +
      '<button class="cp-link-btn" type="button" onclick="dismissNotice(decodeURIComponent(\'' + encArg(n.id) + '\'))">Entendido</button>' +
    '</div>';
  }).join('');

  var hasBalance = +d.totalPay > 0;
  var pastDue = +d.pastDebt > 0 || activeRows.some(function(r){ return !r.isUpToDate && r.shortStatus === 'Vencido'; });
  var paymentStatus = pendingPayReq ? 'Pago en revisión' : (pastDue ? 'Pago vencido' : (hasBalance ? 'Pago pendiente' : 'Al corriente'));
  var paymentTone = pendingPayReq ? 'info' : (pastDue ? 'bad' : (hasBalance ? 'warn' : 'ok'));
  var paymentAction = pendingPayReq ? 'Ver reporte' : (hasBalance ? 'Ver opciones para pagar' : 'Ver pagos');
  var alertHtml = '';
  if (d.pastDebt > 0 && !pendingPayReq) {
    var owedSvcs = d.rows.filter(function(r){ return !r.isUpToDate; }).map(function(r){ return r.svc + ' (' + money(r.totalPay) + ')'; }).join(', ');
    alertHtml = '<div class="cp-notice"><span class="cp-notice-ico" style="color:var(--bad)">' + ic('warning', 'font-size:20px') + '</span>' +
      '<div class="cp-notice-main"><div class="cp-notice-title bad">Tienes pagos atrasados: ' + money(d.totalPay) + '</div>' +
      '<p class="cp-notice-msg">Pendiente: ' + esc(owedSvcs) + '. Evita la suspensión de tus accesos.</p></div></div>';
  }

  var pendingSubAdds = CLIENT_SUB_REQS.filter(function(r){ return r.type === 'add' && r.status === 'pending'; }).length;
  /* 14.2: celular barra inferior de 4 pestañas; escritorio menú horizontal
     de 56px con Soporte incluido. */
  function navBtn(tab, icon, label){
    return '<button type="button" class="cp-nav-btn' + (PORTAL_TAB === tab ? ' on' : '') + '" onclick="PORTAL_TAB=\'' + tab + '\';renderClientPortal()">' + ic(icon, 'font-size:20px') + '<span>' + label + '</span></button>';
  }
  var tabsHtml =
    '<nav class="cp-nav" aria-label="Portal del cliente"><div class="cp-nav-inner">' +
      navBtn('home', 'home', 'Inicio') +
      navBtn('payments', 'payments', 'Pagos') +
      navBtn('catalog', 'layers', 'Servicios' + (pendingSubAdds ? ' (' + pendingSubAdds + ')' : '')) +
      navBtn('profile', 'account_circle', 'Cuenta') +
      '<button type="button" class="cp-nav-btn support" onclick="openSupportTicket()">' + ic('support_agent', 'font-size:20px') + '<span>Soporte</span></button>' +
    '</div></nav>';

  var bodyHtml = '';

  if (PORTAL_TAB === 'home') {
    /* Aviso persistente de notificaciones como fila de texto (14.3.4). */
    var notifHtml = '';
    try {
      if (('Notification' in window) && Notification.permission !== 'granted') {
        notifHtml = '<div class="cp-notice"><span class="cp-notice-ico">' + ic('notifications_off', 'font-size:20px') + '</span>' +
          '<div class="cp-notice-main"><div class="cp-notice-title">Activa las notificaciones</div>' +
          '<p class="cp-notice-msg">Por aquí te avisamos de pagos, cambios de contraseña y avisos de tu cuenta. Si no las activas, no te va a llegar nada.</p></div>' +
          '<button class="cp-link-btn" type="button" onclick="askNotifPerm()">Activar</button></div>';
      }
    } catch (e) {}

    var pendingCount = activeRows.filter(function(r){ return !r.isUpToDate; }).length;
    var stateTxt = pendingPayReq ? 'Tu pago está en revisión'
      : (d.pastDebt > 0 ? 'Tienes pagos vencidos'
      : (pendingCount > 0 ? ('Tienes ' + pendingCount + (pendingCount === 1 ? ' pago' : ' pagos') + ' por vencer')
      : 'Estás al corriente'));

    var breakParts = [];
    if (+d.pastDebt > 0) breakParts.push('Anterior: ' + money(d.pastDebt));
    if (+d.curDue > 0) breakParts.push('Ciclo: ' + money(d.curDue));
    if (+d.prorationTotal > 0) breakParts.push('Prorrateo: ' + money(d.prorationTotal));

    var payBtnHtml = pendingPayReq
      ? '<button type="button" class="btn g cp-pay-btn" onclick="showClientPayments()">' + ic('schedule') + ' Pago en revisión · ' + money(pendingPayReq.amount) + ' — Ver reporte</button>'
      : '<button type="button" class="btn cp-pay-btn" onclick="showClientPayments()">' + ic('payments') + ' ' + (d.totalPay > 0 ? 'Pagar ahora' : 'Ver pagos') + '</button>';

    /* Escritorio: abre por defecto la primera fila con pago pendiente. */
    if (CLIENT_SVC_IDX === -2 && window.innerWidth >= 900) {
      var firstPending = d.rows.findIndex(function(r){ return !r.paused && !r.isUpToDate; });
      if (firstPending >= 0) CLIENT_SVC_IDX = firstPending;
    }

    var subsHtml = d.rows.map(function(r, idx){
      var cancelReq = findScheduledCancelForRow(r, idx);
      var isCancelSched = !!(r.cancelScheduled || cancelReq);
      var cancelEffText = r.cancelEffectiveText || (cancelReq && (cancelReq.effectiveDateText || cancelReq.effectiveDate)) || r.nextCycleText || 'tu próximo corte';
      var stCls = r.paused ? 'warn' : (isCancelSched ? 'warn' : (r.badgeCls === 'bad' ? 'bad' : (r.badgeCls === 'warn' ? 'warn' : 'ok')));
      var stTxt = r.paused ? 'Pausado' : (isCancelSched ? 'Baja programada' : (r.isUpToDate ? 'Al corriente' : (stCls === 'bad' ? 'Vencido' : 'Pendiente')));
      var pflTxt = r.pfl ? (/^perfil\b/i.test(r.pfl) ? r.pfl : 'Perfil ' + r.pfl) : '';
      var subTxt = 'Corte ' + (r.nextCycleText || '—') + ' · ' + (r.mode === 'fam' ? 'Grupo familiar' : (pflTxt || 'Acceso individual'));
      var open = (CLIENT_SVC_IDX === idx);

      var detailHtml = '';
      if (open) {
        /* Pausado = sin acceso (v15.2.2): la contraseña de un servicio
           pausado o dado de baja no se muestra ni se puede copiar. */
        var credHtml = '';
        if (r.paused) {
          credHtml = '<p class="cp-notice-msg">Servicio pausado: el acceso no está disponible.</p>';
        } else if (r.mode === 'fam') {
          credHtml = '<p class="cp-notice-msg">Acceso por grupo familiar.</p>';
        } else if (r.login || r.pw || r.pfl || r.pin) {
          var lines = [];
          if (r.login) lines.push('<span class="k">usuario</span>: ' + esc(r.login));
          if (r.pw) lines.push('<span class="k">contraseña</span>: <span id="cpw-' + idx + '">••••••••</span><span id="cpwt-' + idx + '"></span>');
          if (r.pfl) lines.push('<span class="k">perfil</span>: ' + esc(r.pfl));
          if (r.pin) lines.push('<span class="k">pin</span>: ' + esc(r.pin));
          credHtml = '<div class="tech-block">' + lines.join('\n') + '</div>' +
            '<div class="cp-cred-links">' +
              (r.pw ? '<button type="button" class="cp-link-btn" id="cpwbtn-' + idx + '" onclick="toggleClientPw(' + idx + ')">' + ic('visibility', 'font-size:18px') + '<span id="cpwbtnlabel-' + idx + '">Mostrar</span></button>' : '') +
              (r.login ? '<button type="button" class="cp-link-btn" onclick="copyTxt(decodeURIComponent(\'' + encArg(r.login) + '\'))">' + ic('content_copy', 'font-size:18px') + 'Copiar usuario</button>' : '') +
              (r.pw ? '<button type="button" class="cp-link-btn" onclick="copyClientPw(' + idx + ')">' + ic('content_copy', 'font-size:18px') + 'Copiar clave</button>' : '') +
            '</div>';
        } else {
          credHtml = '<p class="cp-notice-msg">Sin credenciales publicadas para este servicio.</p>';
        }
        var nextAmt = (+r.prorationDue > 0) ? ((+r.amt || 0) + (+r.prorationDue || 0)) : ((+r.prorationScheduled > 0) ? ((+r.amt || 0) + (+r.prorationScheduled || 0)) : (+r.amt || 0));
        detailHtml =
          '<div class="cp-detail">' +
            '<button type="button" class="cp-back" onclick="closeClientSvc()">' + ic('chevron_right', 'font-size:18px;transform:rotate(180deg)') + ' Inicio</button>' +
            '<div class="cp-detail-head">' + badge({ logo: r.logo, name: r.svc }) +
              '<div><div class="cp-detail-name">' + esc(r.svc) + '</div>' +
              '<div class="cp-detail-meta">' + money(r.amt) + ' al mes · ' + (r.mode === 'fam' ? 'Grupo familiar' : esc(pflTxt || 'Acceso individual')) + '</div></div>' +
            '</div>' +
            '<div class="cp-detail-state">' + clientStatusHtml(stCls, stTxt) +
              ((+r.totalPay > 0) ? '<button type="button" class="btn" onclick="showClientPayments()">' + ic('payments') + ' Pagar ' + money(r.totalPay) + '</button>' : '') +
            '</div>' +
            '<div class="cp-label">Acceso</div>' + credHtml +
            '<div class="cp-label">Cobro</div>' +
            '<div class="cp-kv"><span>Próximo corte</span><b>' + esc(r.nextCycleText || '—') + '</b></div>' +
            '<div class="cp-kv"><span>Monto</span><b>' + money(nextAmt) + '</b></div>' +
            '<div class="cp-kv"><span>Ciclo</span><b>Mensual</b></div>' +
            ((+r.prorationDue > 0 || +r.prorationScheduled > 0) ? '<div class="cp-kv"><span>Prorrateo incluido</span><b>' + money((+r.prorationDue || 0) + (+r.prorationScheduled || 0)) + '</b></div>' : '') +
            (isCancelSched
              ? '<p class="cp-cancel-note">Acceso activo hasta el ' + esc(cancelEffText) + '. No se renovará el siguiente ciclo.</p>'
              : (!r.paused ? '<button type="button" class="cp-cancel" onclick="openCancelSubscription(' + idx + ')">' + ic('event_busy', 'font-size:18px') + ' Solicitar baja de este servicio</button>' : '')) +
          '</div>';
      }

      return '<div class="cp-row-wrap">' +
        '<button type="button" class="cp-row" aria-expanded="' + (open ? 'true' : 'false') + '" onclick="toggleClientSvc(' + idx + ')">' +
          badge({ logo: r.logo, name: r.svc }) +
          '<span class="cp-row-main"><span class="cp-row-name">' + esc(r.svc) + '</span>' +
          '<span class="cp-row-sub" style="display:block">' + esc(subTxt) + '</span></span>' +
          '<span class="cp-row-side"><span class="cp-row-price">' + money(r.amt) + '</span>' + clientStatusHtml(stCls, stTxt) + '</span>' +
        '</button>' + detailHtml +
      '</div>';
    }).join('');

    bodyHtml +=
      '<div class="cp-head"><h1>Hola, ' + esc(d.name) + '</h1>' +
        (tagTxt ? '<span class="cp-tag">' + esc(tagTxt) + '</span>' : '') +
        '<p class="cp-state">' + esc(stateTxt) + '</p></div>' +
      '<div class="cp-home-grid"><div>' +
        '<section class="cp-balance">' +
          '<div class="cp-balance-label">Saldo pendiente</div>' +
          '<div class="cp-amount">' + (d.totalPay > 0 ? money(d.totalPay) : '$0') + '<span class="cp-cur">MXN</span></div>' +
          '<div class="cp-next">Próximo corte ' + esc(nextDueRow ? nextDueRow.nextCycleText : '—') + (nextDueRow ? ' · ' + esc(nextDueRow.svc) : '') + '</div>' +
          (breakParts.length ? '<div class="cp-break">' + esc(breakParts.join(' · ')) + '</div>' : '') +
        '</section>' + payBtnHtml + notifHtml + noticesHtml + alertHtml +
      '</div><div>' +
        '<div class="cp-sec-head"><h2>Mis suscripciones</h2>' +
          '<button type="button" class="cp-link-btn" onclick="PORTAL_TAB=\'catalog\';renderClientPortal()">' + ic('add', 'font-size:18px') + 'Agregar</button></div>' +
        '<div class="cp-list">' + subsHtml + '</div>' +
      '</div></div>';
  } else if (PORTAL_TAB === 'payments') {
    bodyHtml += '<h1 class="cp-page-title">Pagos</h1>' +
      '<p class="cp-state">' + (d.totalPay > 0 ? 'Saldo pendiente: ' + money(d.totalPay) + ' MXN' : 'Estás al corriente') + '</p>' +
      '<div class="cp-group-label">Opciones para pagar</div><div class="cp-group">';
    if (d.billing === 'efectivo') {
      bodyHtml += '<div class="cp-action-row"><span class="cp-action-ico">' + ic('payments', 'font-size:20px') + '</span>' +
        '<div class="cp-row-main"><div class="cp-row-name">Efectivo</div><div class="cp-row-sub">Tu forma de pago es en efectivo; entrégalo como acordaste y reporta tu pago aquí.</div></div></div>';
    }
    if (safeHttpsUrl(d.mpLink)) {
      bodyHtml += '<div class="cp-action-row"><span class="cp-action-ico">' + ic('credit_card', 'font-size:20px') + '</span>' +
        '<div class="cp-row-main"><div class="cp-row-name">Mercado Pago</div><div class="cp-row-sub">Paga en línea con tarjeta o saldo</div></div>' +
        '<a class="btn mp" target="_blank" rel="noopener" href="' + esc(safeHttpsUrl(d.mpLink)) + '">Pagar</a></div>';
    }
    if (d.owner || d.bank || d.clabe) {
      bodyHtml += '<div class="cp-action-row"><span class="cp-action-ico">' + ic('account_balance_wallet', 'font-size:20px') + '</span>' +
        '<div class="cp-row-main"><div class="cp-row-name">Transferencia</div><div class="cp-row-sub">Datos para tu depósito o SPEI</div></div></div>' +
        (d.owner ? '<div class="cp-kv"><span>Titular</span><b>' + esc(d.owner) + '</b></div>' : '') +
        (d.bank ? '<div class="cp-kv"><span>Banco</span><b>' + esc(d.bank) + '</b></div>' : '') +
        (d.clabe ? '<div class="cp-kv"><span>CLABE / Cuenta</span><b>' + esc(d.clabe) + '</b></div>' +
          '<div style="display:flex;justify-content:flex-end"><button type="button" class="cp-link-btn" onclick="copyTxt(decodeURIComponent(\'' + encArg(d.clabe) + '\'))">' + ic('content_copy', 'font-size:18px') + 'Copiar CLABE</button></div>' : '');
    }
    bodyHtml += '<div class="cp-action-row"><span class="cp-action-ico">' + ic('check_circle', 'font-size:20px') + '</span>' +
      '<div class="cp-row-main"><div class="cp-row-name">Ya pagué</div><div class="cp-row-sub">Envía tu referencia para verificarlo</div></div>' +
      '<button type="button" class="btn g" onclick="openReportPayment()">Reportar pago</button></div>';
    if (d.adminWa) {
      bodyHtml += '<div class="cp-action-row"><span class="cp-action-ico">' + ic('chat', 'font-size:20px') + '</span>' +
        '<div class="cp-row-main"><div class="cp-row-name">WhatsApp de soporte</div><div class="cp-row-sub">Escríbenos si algo no cuadra</div></div>' +
        '<a class="btn g" target="_blank" rel="noopener" href="' + waLink(d.adminWa, 'Hola, soy ' + d.name + ', te escribo desde mi portal de Passly.') + '">Contactar</a></div>';
    }
    bodyHtml += '</div>';

    var payReqs = CLIENT_REQS.filter(function(r){ return r.type === 'payment'; });
    bodyHtml += '<div class="cp-group-label" id="payment-report-history" tabindex="-1">Historial de reportes</div>';
    if (payReqs.length) {
      bodyHtml += '<div class="cp-list">' + payReqs.map(function(r){
        var stCls = r.status === 'approved' ? 'ok' : (r.status === 'rejected' ? 'bad' : 'warn');
        var stTxt = r.status === 'approved' ? 'Verificado' : (r.status === 'rejected' ? 'Rechazado' : 'En revisión');
        return '<div class="cp-row-wrap"><div class="cp-row" style="cursor:default">' +
          '<span class="cp-action-ico">' + ic('receipt_long', 'font-size:20px') + '</span>' +
          '<span class="cp-row-main"><span class="cp-row-name">' + esc(r.method || 'Transferencia') + '</span>' +
          '<span class="cp-row-sub" style="display:block">' + esc(fmtDT(r.createdAt)) + ' · Ref: ' + esc(r.reference || '-') + '</span></span>' +
          '<span class="cp-row-side"><span class="cp-row-price">' + money(r.amount) + '</span>' + clientStatusHtml(stCls, stTxt) + '</span>' +
        '</div></div>';
      }).join('') + '</div>';
    } else {
      bodyHtml += emptyState('receipt_long', 'Sin reportes todavía', 'Cuando reportes un pago, aquí verás si ya fue verificado.');
    }
  } else if (PORTAL_TAB === 'catalog') {
    var cutISO = getClientNextCutDate(d);
    var cutDt = parseFechaLocal(cutISO);
    bodyHtml += '<h1 class="cp-page-title">Servicios</h1>' +
      '<p class="cp-state">Tu próxima fecha de corte estimada es el ' + esc(cutDt ? fmt(cutDt) : 'próximo ciclo') + '. Al pedir un servicio verás el prorrateo exacto antes de confirmar.</p>';
    if (!CATALOG_DATA.length) {
      bodyHtml += emptyState('inbox', 'Sin lugares disponibles', 'Por ahora no hay lugares disponibles en el catálogo. Vuelve a revisar más tarde.');
    } else {
      bodyHtml += '<div class="cp-list" style="margin-top:16px">' + CATALOG_DATA.map(function(it){
        return '<div class="cp-row-wrap"><div class="cp-row" style="cursor:default">' +
          badge({ logo: it.logo, name: it.name }) +
          '<span class="cp-row-main"><span class="cp-row-name">' + esc(it.name) + '</span>' +
          '<span class="cp-row-sub" style="display:block">' + it.free + ' ' + (it.free === 1 ? 'lugar libre' : 'lugares libres') + '</span></span>' +
          '<span class="cp-row-side"><span class="cp-row-price">' + money(it.price) + '/mes</span></span>' +
          '<button type="button" class="btn g" onclick="openRequestService(decodeURIComponent(\'' + encArg(it.id) + '\'),decodeURIComponent(\'' + encArg(it.name) + '\'),' + (+it.price || 0) + ')">Pedir</button>' +
        '</div></div>';
      }).join('') + '</div>';
    }

    if (CLIENT_SUB_REQS.length) {
      bodyHtml += '<div class="cp-group-label">Mis solicitudes</div><div class="cp-list">' + CLIENT_SUB_REQS.map(function(r){
        if (r.type === 'cancel') {
          var stCCls = r.status === 'completed' ? 'ok' : (r.status === 'cancelled_by_admin' ? 'ok' : 'warn');
          var stCTxt = r.status === 'completed' ? 'Baja aplicada' : (r.status === 'cancelled_by_admin' ? 'Reactivado' : 'Baja programada');
          return '<div class="cp-row-wrap"><div class="cp-row" style="cursor:default">' +
            '<span class="cp-action-ico">' + ic('event_busy', 'font-size:20px') + '</span>' +
            '<span class="cp-row-main"><span class="cp-row-name">Baja: ' + esc(r.platformName) + '</span>' +
            '<span class="cp-row-sub" style="display:block">Corte efectivo: ' + esc(r.effectiveDateText || r.effectiveDate || '-') + (r.reason ? ' · ' + esc(r.reason) : '') + '</span></span>' +
            '<span class="cp-row-side">' + clientStatusHtml(stCCls, stCTxt) + '</span></div></div>';
        }
        var p = r.prorrateo || {};
        var stACls = r.status === 'approved' ? 'ok' : (r.status === 'rejected' ? 'bad' : 'warn');
        var stATxt = r.status === 'approved' ? 'Aprobada' : (r.status === 'rejected' ? 'No disponible' : 'Pendiente');
        return '<div class="cp-row-wrap"><div class="cp-row" style="cursor:default">' +
          '<span class="cp-action-ico">' + ic('add_shopping_cart', 'font-size:20px') + '</span>' +
          '<span class="cp-row-main"><span class="cp-row-name">Alta: ' + esc(r.platformName) + '</span>' +
          '<span class="cp-row-sub" style="display:block">Prorrateo (' + (p.diasRestantes || 0) + 'd): ' + money(p.montoProrrateo || 0) + ' · Próx. pago: ' + money(p.totalSiguientePago || 0) + (r.note ? ' · ' + esc(r.note) : '') + '</span></span>' +
          '<span class="cp-row-side"><span class="cp-row-price">' + money(p.mensualidadRegular || 0) + '/mes</span>' + clientStatusHtml(stACls, stATxt) + '</span></div></div>';
      }).join('') + '</div>';
    }

    var svcReqs = CLIENT_REQS.filter(function(r){ return r.type === 'service'; });
    if (svcReqs.length) {
      bodyHtml += '<div class="cp-group-label">Solicitudes anteriores</div><div class="cp-list">' + svcReqs.map(function(r){
        var stCls = r.status === 'approved' ? 'ok' : (r.status === 'rejected' ? 'bad' : 'warn');
        var stTxt = r.status === 'approved' ? 'Aprobado' : (r.status === 'rejected' ? 'No disponible' : 'Pendiente');
        return '<div class="cp-row-wrap"><div class="cp-row" style="cursor:default">' +
          '<span class="cp-action-ico">' + ic('add_shopping_cart', 'font-size:20px') + '</span>' +
          '<span class="cp-row-main"><span class="cp-row-name">' + esc(r.serviceName) + '</span>' +
          '<span class="cp-row-sub" style="display:block">' + esc(r.note || 'Sin comentarios') + '</span></span>' +
          '<span class="cp-row-side"><span class="cp-row-price">' + money(r.price) + '/mes</span>' + clientStatusHtml(stCls, stTxt) + '</span></div></div>';
      }).join('') + '</div>';
    }
  } else if (PORTAL_TAB === 'profile') {
    var notifSt = ('Notification' in window) ? Notification.permission : 'unsupported';
    var themeCur = (S.settings && S.settings.theme) || localStorage.getItem('passly-theme-v7') || 'light';
    var themeTxt = themeCur === 'light' ? 'Claro' : (themeCur === 'oled' ? 'Negro OLED' : 'Grafito');
    function setRow(icon, label, val, onclick){
      return '<button type="button" class="cp-set-row" onclick="' + onclick + '">' +
        '<span class="sr-ico">' + ic(icon, 'font-size:24px') + '</span>' +
        '<span class="sr-txt"><b>' + label + '</b>' + (val ? '<small>' + esc(val) + '</small>' : '') + '</span>' +
        '<span class="sr-chev">' + ic('chevron_right', 'font-size:22px') + '</span></button>';
    }
    bodyHtml += '<h1 class="cp-page-title">Cuenta</h1>' +
      '<div class="cp-profile-card"><span class="avatar-circle">' + esc(initials(d.name || 'C')) + '</span>' +
        '<div style="flex:1;min-width:0"><b>' + esc(d.name || 'Cliente') + '</b><small>' + esc(CUR_USER.email || '') + '</small></div></div>' +
      '<div class="cp-group-label">Datos</div><div class="cp-group">' +
        setRow('person', 'Nombre', d.name, "document.getElementById('cpPhone').focus()") +
        setRow('chat', 'WhatsApp', d.phone || 'Sin registrar', "document.getElementById('cpPhone').focus()") +
        setRow('mail', 'Correo de acceso', CUR_USER.email || '', "document.getElementById('cpPhone').focus()") +
      '</div>' +
      '<div class="cp-form-card"><label>Mi WhatsApp</label>' +
        '<input id="cpPhone" type="tel" inputmode="numeric" value="' + esc(d.phone || '') + '">' +
        '<button type="button" class="btn" style="width:100%;margin-top:12px" onclick="saveClientPhone()">' + ic('save') + ' Guardar WhatsApp</button></div>' +
      '<div class="cp-group-label">Apariencia</div><div class="cp-group">' +
        setRow('contrast', 'Tema', themeTxt, 'cycleQuickTheme()') +
      '</div>' +
      '<div class="cp-group-label">Avisos</div><div class="cp-group">' +
        setRow('notifications', 'Notificaciones', notifSt === 'granted' ? 'Activadas' : 'Desactivadas', 'askNotifPerm()') +
      '</div>' +
      '<div class="cp-group-label">Seguridad</div>' +
      '<div class="cp-form-card"><label>Nueva contraseña (mínimo 6 caracteres)</label>' +
        '<div class="inp-eye"><input id="cpNewPw" type="password"><button class="eye-btn" type="button" aria-label="Mostrar u ocultar contraseña" onclick="toggleInp(\'cpNewPw\',this)">' + ic('visibility') + '</button></div>' +
        '<button type="button" class="btn" style="width:100%;margin-top:12px" onclick="changeClientPass()">' + ic('key') + ' Cambiar contraseña</button></div>' +
      '<div class="cp-group-label">Ayuda</div><div class="cp-group">' +
        setRow('support_agent', 'Soporte', 'Cuéntanos qué sucede', 'openSupportTicket()') +
        (d.adminWa ? '<a class="cp-set-row" target="_blank" rel="noopener" href="' + waLink(d.adminWa, 'Hola, soy ' + d.name + ', te escribo desde mi portal de Passly.') + '">' +
          '<span class="sr-ico">' + ic('chat', 'font-size:24px') + '</span>' +
          '<span class="sr-txt"><b>WhatsApp de soporte</b><small>Escríbenos si algo no cuadra</small></span>' +
          '<span class="sr-chev">' + ic('chevron_right', 'font-size:22px') + '</span></a>' : '') +
        setRow('info', 'Acerca de, Privacidad y Términos', 'v' + PASSLY_VERSION, 'openAbout()') +
      '</div>' +
      '<button type="button" class="cp-logout" onclick="doLogout()">' + ic('logout', 'font-size:20px') + ' Cerrar sesión</button>';
  }

  var secFooterHtml =
    '<footer class="portal-sec-foot">' +
      ic('shield', 'font-size:14px;color:var(--primary);flex:none') +
      '<span>Por seguridad del grupo, las consultas y copias de credenciales registran fecha, hora y ubicación aproximada por IP.</span>' +
    '</footer>';

  $('#app').innerHTML = topBarHtml + tabsHtml + '<div class="content-area">' + bodyHtml + secFooterHtml + '</div>';
}

function askNotifPerm(){
  if (isIOSDevice() && !isIOSPWAInstalled()) { openIOSInstallHint(); return; }
  if (DEMO_MODE) { toast('En modo demo no se activan notificaciones push'); return; }
  if (!('Notification' in window)) { toast('Tu navegador no soporta notificaciones'); return; }
  Notification.requestPermission().then(function(p){
    toast(p === 'granted' ? 'Notificaciones activadas' : 'Permiso denegado');
    if (p === 'granted') { try { setupFCM(CUR_USER, USER_ROLE); } catch (e) {} }
    if (USER_ROLE === 'client') renderClientPortal(); else render();
  });
}
async function saveClientPhone(){
  var ph = ($('#cpPhone').value || '').replace(/\D/g, '');
  try {
    await db.collection('portal').doc(CUR_USER.uid).update({ phone: ph, phoneUpdatedAt: Date.now() });
    PORTAL_DATA.phone = ph; toast('WhatsApp actualizado');
  } catch (e) { toast('Error al actualizar'); }
}
async function changeClientPass(){
  var np = ($('#cpNewPw').value || ''); if (np.length < 6) { toast('Mínimo 6 caracteres'); return; }
  if (DEMO_MODE) { toast('En modo demo no se puede cambiar la contraseña'); return; }
  try { await CUR_USER.updatePassword(np); $('#cpNewPw').value = ''; toast('Contraseña actualizada'); }
  catch (e) { toast('Por seguridad, cierra sesión y vuelve a entrar para cambiar tu contraseña.'); }
}

function hideClientPw(idx){
  var el = $('#cpw-' + idx), btn = $('#cpwbtn-' + idx), hint = $('#cpwt-' + idx);
  if (CLIENT_PW_TIMERS[idx]) { clearTimeout(CLIENT_PW_TIMERS[idx]); delete CLIENT_PW_TIMERS[idx]; }
  if (CLIENT_PW_TIMERS[idx + '_iv']) { clearInterval(CLIENT_PW_TIMERS[idx + '_iv']); delete CLIENT_PW_TIMERS[idx + '_iv']; }
  if (el) { el.textContent = '••••••••'; delete el.dataset.v; }
  var btnLabel = $('#cpwbtnlabel-' + idx);
  if (btnLabel) btnLabel.textContent = 'Mostrar'; else if (btn) btn.textContent = 'Mostrar';
  if (hint) hint.textContent = '';
}

function toggleClientPw(idx){
  var r = PORTAL_DATA && PORTAL_DATA.rows && PORTAL_DATA.rows[idx];
  var el = $('#cpw-' + idx), btn = $('#cpwbtn-' + idx), hint = $('#cpwt-' + idx);
  if (!r || !r.pw || !el) return;
  if (el.dataset.v) {
    hideClientPw(idx);
    return;
  }
  el.textContent = r.pw;
  el.dataset.v = '1';
  var btnLabel2 = $('#cpwbtnlabel-' + idx);
  if (btnLabel2) btnLabel2.textContent = 'Ocultar'; else if (btn) btn.textContent = 'Ocultar';
  var secsLeft = 10;
  if (hint) hint.textContent = '(' + secsLeft + 's)';
  if (CLIENT_PW_TIMERS[idx]) clearTimeout(CLIENT_PW_TIMERS[idx]);
  if (CLIENT_PW_TIMERS[idx + '_iv']) clearInterval(CLIENT_PW_TIMERS[idx + '_iv']);
  CLIENT_PW_TIMERS[idx + '_iv'] = setInterval(function(){
    secsLeft--;
    var h = $('#cpwt-' + idx);
    if (h) h.textContent = secsLeft > 0 ? '(' + secsLeft + 's)' : '';
    if (secsLeft <= 0) { clearInterval(CLIENT_PW_TIMERS[idx + '_iv']); delete CLIENT_PW_TIMERS[idx + '_iv']; }
  }, 1000);
  CLIENT_PW_TIMERS[idx] = setTimeout(function(){ hideClientPw(idx); }, 10000);
  logCredentialAudit(r, 'reveal');
}

function copyClientPw(idx){
  var r = PORTAL_DATA && PORTAL_DATA.rows && PORTAL_DATA.rows[idx];
  if (!r || !r.pw) return;
  copyTxt(r.pw);
  logCredentialAudit(r, 'copy');
}

function showClientPayments(showReport){
  PORTAL_TAB = 'payments';
  renderClientPortal();
  var history = showReport && $('#payment-report-history');
  if (history) history.focus();
  else window.scrollTo(0, 0);
}

function openReportPayment(){
  var d = PORTAL_DATA;
  openS('<h2>Reportar pago</h2><p>Avisa al administrador que ya realizaste tu pago para que lo verifique.</p>' +
    '<label>Monto pagado</label><input id="rpAmt" type="number" inputmode="decimal" min="0.01" step="0.01" value="' + (d.totalPay || d.tot || '') + '">' +
    '<label>Método de pago</label><select id="rpMethod"><option value="Mercado Pago">Mercado Pago</option><option value="Transferencia SPEI">Transferencia SPEI</option><option value="Efectivo">Efectivo</option></select>' +
    '<label>Clave de rastreo / Referencia / Nombre</label><input id="rpRef" placeholder="Ej. Últimos 4 dígitos o folio MP">' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn ok" id="sendPaymentReport" onclick="submitPaymentReport()">Enviar reporte</button></div>');
}
async function submitPaymentReport(){
  var button = $('#sendPaymentReport');
  if (!button || button.disabled) return;
  var amt = $('#rpAmt').valueAsNumber, method = $('#rpMethod').value, ref = ($('#rpRef').value || '').trim();
  if (!Number.isFinite(amt) || amt <= 0 || !$('#rpAmt').checkValidity()) {
    toast('Escribe un monto mayor a cero, con hasta dos decimales');
    $('#rpAmt').focus();
    return;
  }
  button.disabled = true;
  try {
    var _pref = await db.collection('requests').add({ type: 'payment', status: 'pending', uid: CUR_USER.uid, clientName: PORTAL_DATA.name, amount: amt, method: method, reference: ref, createdAt: Date.now() });
    notifyAdminRequest('Pago reportado por revisar', method || 'Transferencia', money(amt), _pref.id);
    closeS(); toast('Aviso enviado. Tu pago está en revisión.');
    await loadClientReqs();
    showClientPayments(true);
  } catch (e) { toast('Error al enviar reporte'); }
  finally { button.disabled = false; }
}

function openRequestService(cid, name, price){
  var cutDateISO = getClientNextCutDate(PORTAL_DATA);
  var pr = calcularProrrateo(price, cutDateISO);
  window._LAST_PRORRATEO = { cid: cid, name: name, price: price, prorrateo: pr };

  openS(
    '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">' +
      '<div class="kpi-ico blue">'+ic('add_shopping_cart')+'</div>' +
      '<div><h2 style="margin:0">Contratar ' + esc(name) + '</h2><p>Revisa el desglose antes de confirmar</p></div>' +
    '</div>' +
    '<div class="prorrateo-box">' +
      '<div class="prorrateo-head"><span>Desglose de prorrateo</span><span>Corte: ' + esc(pr.fechaCorteTexto) + '</span></div>' +
      '<div class="tt"><span>Prorrateo ciclo actual (' + pr.diasRestantes + ' ' + (pr.diasRestantes === 1 ? 'día' : 'días') + ' × ' + money(pr.tarifaDiaria) + '/día)</span><b>' + money(pr.montoProrrateo) + '</b></div>' +
      '<div class="tt"><span>Mensualidad siguiente ciclo</span><b>' + money(pr.mensualidadRegular) + '</b></div>' +
      '<div class="tt total"><span>Total en tu próximo corte</span><b style="color:var(--primary)">' + money(pr.totalSiguientePago) + '</b></div>' +
      '<div class="prorrateo-note">'+ic('info', 'font-size:18px;color:var(--primary);flex:none')+'<span>Este total único incluye los días proporcionales restantes de tu ciclo actual más el mes completo del siguiente ciclo. <b>En meses posteriores pagarás únicamente ' + money(pr.mensualidadRegular) + '/mes.</b></span></div>' +
    '</div>' +
    '<label>Nombre de perfil deseado o nota (opcional)</label><input id="rsNote" placeholder="Ej. Perfil Juan, PIN 1234">' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" id="btnSubAdd" onclick="submitServiceReq()">'+ic('check_circle')+' Confirmar solicitud</button></div>'
  );
}

async function submitServiceReq(){
  var ctx = window._LAST_PRORRATEO;
  if (!ctx || !CUR_USER || !db) return;
  var btn = $('#btnSubAdd');
  if (btn) btn.disabled = true;
  var note = ($('#rsNote') ? $('#rsNote').value : '').trim();
  var pr = ctx.prorrateo;
  try {
    var _sref = await db.collection('subscription_requests').add({
      type: 'add',
      uid: CUR_USER.uid,
      clientName: (PORTAL_DATA && PORTAL_DATA.name) || CUR_USER.email || 'Cliente',
      platformId: ctx.cid,
      platformName: ctx.name,
      note: note,
      prorrateo: {
        diasRestantes: pr.diasRestantes,
        tarifaDiaria: pr.tarifaDiaria,
        montoProrrateo: pr.montoProrrateo,
        mensualidadRegular: pr.mensualidadRegular,
        totalSiguientePago: pr.totalSiguientePago,
        fechaCorte: pr.fechaCorte,
        fechaCorteTexto: pr.fechaCorteTexto
      },
      status: 'pending',
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      createdAtMs: Date.now()
    });
    notifyAdminRequest('Solicitud de servicio', ctx.name, money(pr.totalSiguientePago) + ' en su próximo corte', _sref.id);
    closeS();
    toast('Solicitud con prorrateo enviada al administrador');
    await loadClientSubReqs();
    renderClientPortal();
  } catch (e) {
    console.error(e);
    if (btn) btn.disabled = false;
    toast('Error al enviar solicitud. Revisa tu conexión o reglas de Firestore.');
  }
}

function openCancelSubscription(idx){
  var r = PORTAL_DATA && PORTAL_DATA.rows && PORTAL_DATA.rows[idx];
  if (!r) return;
  if (findScheduledCancelForRow(r, idx) || r.cancelScheduled) {
    toast('Esta plataforma ya tiene baja programada al corte');
    return;
  }
  var effDt = r.nextDueISO ? parseFechaLocal(r.nextDueISO) : (parseSpanishShortDate(r.nextCycleText) || parseFechaLocal(getClientNextCutDate(PORTAL_DATA)));
  var effISO = toISODate(effDt) || getClientNextCutDate(PORTAL_DATA);
  var effText = effDt ? fmt(effDt) : (r.nextCycleText || effISO);
  window._LAST_CANCEL_CTX = { idx: idx, row: r, effectiveDate: effISO, effectiveDateText: effText };

  openS(
    '<div style="display:flex;align-items:center;gap:12px;margin-bottom:10px">' +
      badge({ logo: r.logo, name: r.svc }) +
      '<div><h2 style="margin:0">Solicitar baja — ' + esc(r.svc) + '</h2><p>' + (r.pfl ? 'Perfil: ' + esc(r.pfl) : 'Suscripción individual') + '</p></div>' +
    '</div>' +
    '<div class="banner-warn" style="margin-top:12px">' +
      ''+ic('event_available')+'' +
      '<div><b>Conservarás tu acceso hasta el ' + esc(effText) + '</b><br>' +
      '<span style="font-weight:400">Al confirmar, seguirás disfrutando <b>' + esc(r.svc) + '</b> hasta el final de tu periodo ya pagado. A partir del siguiente ciclo se suspenderá su facturación <b>sin afectar tus demás plataformas activas</b>.</span></div>' +
    '</div>' +
    '<label>Motivo de baja (opcional)</label><input id="cnReason" maxlength="200" placeholder="Ej. Ya no la utilizo este mes">' +
    '<div class="acts">' +
      '<button class="btn g" onclick="closeS()">Conservar servicio</button>' +
      '<button class="btn d" id="btnSubCancel" onclick="submitCancelSubscription()">'+ic('event_busy')+' Programar baja</button>' +
    '</div>'
  );
}

async function submitCancelSubscription(){
  var ctx = window._LAST_CANCEL_CTX;
  if (!ctx || !CUR_USER || !db) return;
  var r = ctx.row;
  var btn = $('#btnSubCancel');
  if (btn) btn.disabled = true;
  var reason = ($('#cnReason') ? $('#cnReason').value : '').trim();
  var subId = r.uid || ((r.cid || 'sub') + ':' + ctx.idx);
  try {
    var _cref = await db.collection('subscription_requests').add({
      type: 'cancel',
      uid: CUR_USER.uid,
      clientName: (PORTAL_DATA && PORTAL_DATA.name) || CUR_USER.email || 'Cliente',
      subscriptionId: subId,
      platformId: r.cid || '',
      platformName: r.svc,
      profileName: r.pfl || '',
      effectiveDate: ctx.effectiveDate,
      effectiveDateText: ctx.effectiveDateText,
      reason: reason,
      status: 'scheduled',
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      createdAtMs: Date.now()
    });
    notifyAdminRequest('Solicitud de baja', ctx.row.svc, 'efectiva ' + ctx.effectiveDateText, _cref.id);
    closeS();
    toast('Baja programada al corte (' + ctx.effectiveDateText + ')');
    await loadClientSubReqs();
    renderClientPortal();
  } catch (e) {
    console.error(e);
    if (btn) btn.disabled = false;
    toast('No se pudo programar la baja. Revisa tu conexión o reglas de Firestore.');
  }
}

function clientRequestsFromSnapshot(snap){
  return snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); })
    .sort(function(a,b){ return (b.createdAt||0) - (a.createdAt||0); });
}

async function loadClientReqs(){
  if (!CUR_USER || !db) return;
  try {
    var snap = await withTimeout(db.collection('requests').where('uid', '==', CUR_USER.uid).get(), 4500);
    CLIENT_REQS = clientRequestsFromSnapshot(snap);
  } catch (e) { CLIENT_REQS = []; }
}

/* =========================================================
   ADMIN: LISTENER DE CÓDIGOS ACTIVADOS EN VIVO + LOGINS
   ========================================================= */
function startAdminInviteListener(){
  if (unsubInvites) unsubInvites();
  invitesInitialized = false;
  unsubInvites = db.collection('invites').where('used', '==', true).onSnapshot(function(snap){
    var changed = false;
    snap.docChanges().forEach(function(chg){
      var inv = chg.doc.data();
      if (!inv.clientKey || !inv.usedBy) return;
      /* Anti-resurrección: un código usado ANTES de la baja, o de un
         cliente que ya no existe, nunca revincula su portal viejo.
         Se borra la invitación huérfana para que no vuelva. Solo un
         código nuevo, activado después de la baja y con el cliente
         registrado, vincula (y limpia la tumba). */
      var tomb = portalRevokedFor(inv.clientKey, '');
      var usedAt = Number(inv.usedAt) || 0;
      if ((tomb && (inv.usedBy === tomb.uid || usedAt <= (Number(tomb.at) || 0))) || !clientStillExists(inv.clientKey)) {
        if (chg.type !== 'removed' && S.accounts && S.accounts.length) chg.doc.ref.delete().catch(function(){});
        return;
      }
      if (tomb && usedAt > (Number(tomb.at) || 0) && S.portalRevoked) delete S.portalRevoked[inv.clientKey];
      if (S.portalMap[inv.clientKey] !== inv.usedBy) {
        S.portalMap[inv.clientKey] = inv.usedBy;
        if (inv.usedEmail) S.clientEmails[inv.clientKey] = inv.usedEmail;
        changed = true;
        if (invitesInitialized) {
          RECENT_ACTIVATIONS.unshift({ id: chg.doc.id, name: inv.clientName || inv.clientKey, email: inv.usedEmail || '', at: inv.usedAt || Date.now() });
          fireLocalNotif('Passly: Código activado', (inv.clientName || 'Un cliente') + ' ya activó su portal.');
          toast((inv.clientName || 'Cliente') + ' activó su código');
        }
      }
    });
    invitesInitialized = true;
    if (changed) { save(); render(); }
  }, function(e){ console.error(e); });
}

function dismissActivation(id){
  RECENT_ACTIVATIONS = RECENT_ACTIVATIONS.filter(function(x){ return x.id !== id; });
  render();
}

/* =========================================================
   FASE 6 (sección 9): Dispositivos y sesiones — pantalla propia
   dentro de Ajustes > Seguridad (reemplaza el modal anterior).
   Lee /logins; los registros viejos sin campos nuevos muestran
   "—" y nunca se marcan como alerta.
   ========================================================= */
async function loadLoginLogs(force){
  if (!db || LOGIN_LOGS_LOADING) return;
  if (LOGIN_LOGS && !force) return;
  LOGIN_LOGS_LOADING = true;
  LOGIN_LOGS_ERR = '';
  try {
    var snap = await withTimeout(db.collection('logins').orderBy('at', 'desc').limit(80).get(), 6000);
    LOGIN_LOGS = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); });
  } catch (e) {
    LOGIN_LOGS_ERR = 'No se pudo cargar el historial. Verifica las reglas de Firestore (/logins).';
    if (!LOGIN_LOGS) LOGIN_LOGS = [];
  }
  LOGIN_LOGS_LOADING = false;
  if (view === 'security') render();
}
function openSessions(){
  SECURITY_DETAIL = 'sesiones';
  view = 'security';
  render();
  window.scrollTo(0, 0);
  loadLoginLogs();
}
function closeSessions(){ SECURITY_DETAIL = ''; view = 'security'; render(); window.scrollTo(0, 0); }
/* Compatibilidad: botones viejos que llamaban al modal. */
function openLoginHistory(){ closeS(); openSessions(); }
function renderLoginHistory(){ render(); }

function maskIp(ip){
  var s = String(ip || '').trim();
  if (!s) return '—';
  var parts = s.split('.');
  if (parts.length === 4) return parts[0] + '.' + parts[1] + '.xx.xx';
  if (s.indexOf(':') !== -1) return s.split(':').slice(0, 2).join(':') + ':xx:xx';
  return '—';
}
function sessLoc(l){
  var g = (l && l.geo) || {};
  if (!g.city) return '—';
  return g.city + (g.country ? ', ' + g.country : '');
}
/* Solo el navegador (sin sistema operativo): se parsea el UA y, en
   registros viejos sin UA, el campo device guardado ("Android • Chrome"). */
function sessBrowser(l){
  var src = String((l && (l.ua || l.userAgent)) || '') + ' ' + String((l && l.device) || '');
  if (/EdgA?\/|EdgiOS\/|\bEdge\b/i.test(src)) return 'Edge';
  if (/OPR\/|OPiOS\/|\bOpera\b/i.test(src)) return 'Opera';
  if (/SamsungBrowser\//i.test(src)) return 'Samsung Internet';
  if (/FxiOS\/|Firefox\/|\bFirefox\b/i.test(src)) return 'Firefox';
  if (/CriOS\/|Chrome\/|Chromium\/|\bChrome\b/i.test(src)) return 'Chrome';
  if (/Safari\/|\bSafari\b/i.test(src)) return 'Safari';
  return 'Navegador';
}
function sessWho(l){
  return (l && (l.name || l.email)) || 'Usuario';
}
function sessRole(l){
  return (l && l.role === 'admin') ? 'Administrador' : 'Cliente';
}
function sessIsCurrent(l){ return !!(l && l.sessionId && l.sessionId === passlySessionId()); }
function sessKey(l){
  return l.sessionId ? ('s:' + l.sessionId) : ('u:' + (l.uid || l.email || '') + '|' + (l.device || ''));
}
function sessNeedsReview(l){
  return !sessIsCurrent(l) && !!(l.newCity || l.newDevice) && !SESSION_ACK[sessKey(l)];
}
/* Una "sesión" = último registro ok por sessionId (o por usuario+dispositivo
   en registros viejos sin sessionId). Los fallidos van aparte. */
function sessionGroups(){
  var map = {};
  (LOGIN_LOGS || []).filter(function(l){ return l.result !== 'failed'; }).forEach(function(l){
    var k = sessKey(l);
    if (!map[k] || (l.at || 0) > (map[k].at || 0)) map[k] = l;
  });
  return Object.keys(map).map(function(k){ return map[k]; }).sort(function(a, b){
    var ca = sessIsCurrent(a) ? 1 : 0, cb = sessIsCurrent(b) ? 1 : 0;
    if (ca !== cb) return cb - ca;
    return (b.at || 0) - (a.at || 0);
  });
}
function sessChip(l){
  if (l.result === 'failed') return '<span class="chip-state warn">' + ic('error', 'font-size:14px') + 'Fallido</span>';
  if (sessIsCurrent(l)) return '<span class="chip-state ok">' + ic('check_circle', 'font-size:14px') + 'Este dispositivo</span>';
  if (sessNeedsReview(l)) return '<span class="chip-state warn">' + ic('warning', 'font-size:14px') + 'Nuevo</span>';
  return '<span class="chip-state ok">' + ic('check_circle', 'font-size:14px') + 'Activa</span>';
}
function ackSession(keyEnc){
  SESSION_ACK[decodeURIComponent(keyEnc)] = true;
  try { localStorage.setItem('passly_session_ack', JSON.stringify(SESSION_ACK)); } catch (e) {}
  toast('Marcado como revisado');
  render();
}
/* Cerrar sesión de otro dispositivo: SOLO vía Worker autenticado con ID
   token (igual que el push). El endpoint aún no existe en el Worker; si la
   llamada falla se avisa, nunca se finge que se cerró. */
async function revokeSession(uidEnc, sessionEnc, allOthers){
  var uid = uidEnc ? decodeURIComponent(uidEnc) : (CUR_USER ? CUR_USER.uid : '');
  var sessionId = sessionEnc ? decodeURIComponent(sessionEnc) : '';
  if (DEMO_MODE) { toast('En demo no se cierra ninguna sesión. Falta activar el endpoint del Worker.'); return; }
  if (!CUR_USER || !uid) { toast('No hay sesión activa para autorizar el cierre'); return; }
  try {
    var idToken = await CUR_USER.getIdToken();
    var res = await fetch(REVOKE_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
      body: JSON.stringify({ uid: uid, sessionId: sessionId, allOthers: !!allOthers, currentSessionId: passlySessionId() })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    toast(allOthers ? 'Otras sesiones cerradas' : 'Sesión cerrada');
    loadLoginLogs(true);
  } catch (e) {
    toast('No se pudo cerrar: falta activar el endpoint del Worker (revoke-session)');
  }
}
function exportSessionsCsv(){
  var rows = [['fecha_iso', 'usuario', 'correo', 'rol', 'navegador', 'ciudad', 'region', 'pais', 'ip_enmascarada', 'resultado', 'ciudad_nueva', 'dispositivo_nuevo', 'session_id']];
  (LOGIN_LOGS || []).forEach(function(l){
    var g = l.geo || {};
    rows.push([
      l.at ? new Date(l.at).toISOString() : '',
      l.name || '', l.email || '', l.role || '', sessBrowser(l),
      g.city || '', g.region || '', g.country || '', maskIp(l.ip),
      l.result || 'ok', l.newCity ? 'si' : 'no', l.newDevice ? 'si' : 'no', l.sessionId || ''
    ]);
  });
  var csv = rows.map(function(r){
    return r.map(function(c){ return '"' + String(c).replace(/"/g, '""') + '"'; }).join(',');
  }).join('\n');
  var url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  var a = document.createElement('a');
  a.href = url;
  a.download = 'passly-sesiones.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
  toast('Historial exportado (IP enmascarada)');
}
function sessCardHtml(l, opts){
  opts = opts || {};
  var review = sessNeedsReview(l);
  var sub = sessBrowser(l) + ' · ' + sessLoc(l) + ' · ' +
    (opts.current ? 'activo ahora' : (l.at ? fmtDT(l.at) : '—'));
  var acts = '';
  if (!opts.current && l.result !== 'failed') {
    acts = '<div class="sess-acts">' +
      (review ? '<button type="button" class="btn g" onclick="ackSession(decodeURIComponent(\'' + encArg(sessKey(l)) + '\'))">' + ic('check') + ' Fui yo</button>' : '') +
      '<button type="button" class="btn d" onclick="revokeSession(decodeURIComponent(\'' + encArg(l.uid || '') + '\'),decodeURIComponent(\'' + encArg(l.sessionId || '') + '\'),false)">' + ic('logout') + ' Cerrar sesión</button>' +
    '</div>';
  }
  return '<div class="sess-card' + (review ? ' warn' : '') + '">' +
    '<div class="sess-head">' +
      '<span class="sess-ico" aria-hidden="true">' + ic(l.role === 'admin' ? 'admin_panel_settings' : 'person') + '</span>' +
      '<div class="sess-main"><b>' + esc(sessWho(l)) + ' · ' + esc(sessRole(l)) + '</b>' +
      '<span class="sess-sub">' + esc(sub) + '</span>' +
      '<span class="sess-ip">IP ' + esc(maskIp(l.ip)) + '</span></div>' +
      sessChip(l) +
    '</div>' + acts + '</div>';
}
function sessionsHtml(){
  var head = '<button type="button" class="sets-back" onclick="closeSessions()">‹ Seguridad</button>' +
    '<div class="page-head"><div><h1>' + ic('devices', 'color:var(--primary);vertical-align:-4px') + ' Dispositivos y sesiones</h1>' +
    '<p>Quién ha entrado a tu cuenta, desde dónde y cuándo.</p></div></div>';
  if (!LOGIN_LOGS && LOGIN_LOGS_LOADING) {
    return head + '<div class="card" style="text-align:center;padding:32px 20px"><div class="spinner lg-spin" style="margin:0 auto 14px"></div><p>Cargando sesiones...</p></div>';
  }
  var groups = sessionGroups();
  var current = groups.filter(sessIsCurrent)[0] || null;
  var others = groups.filter(function(l){ return !sessIsCurrent(l); });
  var failed = (LOGIN_LOGS || []).filter(function(l){ return l.result === 'failed'; })
    .sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
  var startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  var failedToday = failed.filter(function(l){ return (l.at || 0) >= startToday.getTime(); }).length;
  var reviewCount = groups.filter(sessNeedsReview).length;
  var kpi = function(icon, num, cap, alertCls){
    return '<div class="kpi' + (alertCls ? ' alert' : '') + '"><div class="kpi-top"><span class="kpi-ico blue">' + ic(icon) + '</span><span class="kpi-label">' + cap + '</span></div><div class="kpi-num">' + num + '</div></div>';
  };
  /* KPI de fallidos solo si ya hay registros result:'failed' (los escribe el
     Worker; sin endpoint viable queda oculto, sección 9.2). */
  var kpis = '<div class="sess-kpis">' +
    kpi('devices', groups.length, 'Sesiones activas') +
    kpi('warning', reviewCount, 'Por revisar', reviewCount > 0) +
    (failed.length ? kpi('error', failedToday, 'Intentos fallidos hoy', failedToday > 0) : '') +
  '</div>';
  var errHtml = LOGIN_LOGS_ERR
    ? '<div class="sess-note">' + ic('error') + '<div>' + esc(LOGIN_LOGS_ERR) +
      ' <button type="button" class="btn-text" onclick="loadLoginLogs(true)">' + ic('autorenew') + ' Reintentar</button></div></div>'
    : '';
  var currentHtml = current
    ? sessCardHtml(current, { current: true })
    : sessCardHtml({ name: adminDisplayName(), role: 'admin', device: detectDevice(), geo: {}, at: Date.now() }, { current: true });
  var othersHtml = others.length
    ? others.map(function(l){ return sessCardHtml(l); }).join('')
    : emptyState('devices', 'Sin otras sesiones', 'No hay otras sesiones registradas en tu cuenta.');
  var failedHtml = failed.length
    ? failed.map(function(l){ return sessCardHtml(l); }).join('')
    : '<div class="sess-note"><span class="sr-ico">' + ic('info') + '</span><div>Los intentos fallidos se registrarán desde el servidor (Worker), sin abrir reglas públicas de escritura. Aún no hay datos.</div></div>';
  var mobileHtml = '<div class="sess-mobile">' +
    '<div class="settings-label">Este dispositivo</div>' + currentHtml +
    '<div class="settings-label">Otras sesiones</div>' + othersHtml +
    '<div class="settings-label">Intentos recientes</div>' + failedHtml +
  '</div>';
  var tableRows = groups.map(function(l){
    return '<tr>' +
      '<td><div class="sess-dev"><span class="sess-ico" aria-hidden="true">' + ic(l.role === 'admin' ? 'admin_panel_settings' : 'person') + '</span>' +
        '<div><b>' + esc(sessWho(l)) + '</b><span class="sess-user">' + esc(sessRole(l)) + '</span></div></div></td>' +
      '<td>' + esc(sessBrowser(l)) + '</td>' +
      '<td>' + esc(sessLoc(l)) + '</td>' +
      '<td class="mono">' + esc(maskIp(l.ip)) + '</td>' +
      '<td class="mono">' + esc(sessIsCurrent(l) ? 'activo ahora' : (l.at ? fmtDT(l.at) : '—')) + '</td>' +
      '<td>' + sessChip(l) + '</td>' +
    '</tr>';
  }).join('');
  var failedRows = failed.map(function(l){
    return '<tr>' +
      '<td><div class="sess-dev"><span class="sess-ico" aria-hidden="true">' + ic(l.role === 'admin' ? 'admin_panel_settings' : 'person') + '</span>' +
        '<div><b>' + esc(sessWho(l)) + '</b><span class="sess-user">' + esc(sessRole(l)) + '</span></div></div></td>' +
      '<td>' + esc(sessBrowser(l)) + '</td>' +
      '<td>' + esc(sessLoc(l)) + '</td>' +
      '<td class="mono">' + esc(maskIp(l.ip)) + '</td>' +
      '<td class="mono">' + esc(l.at ? fmtDT(l.at) : '—') + '</td>' +
      '<td>' + sessChip(l) + '</td>' +
    '</tr>';
  }).join('');
  var tableHead = '<thead><tr><th>Usuario</th><th>Navegador</th><th>Ubicación</th><th>IP</th><th>Último acceso</th><th>Estado</th></tr></thead>';
  var desktopHtml = '<div class="sess-table">' +
    '<div class="tbl-wrap"><table>' + tableHead + '<tbody>' +
      (tableRows || '<tr><td colspan="6">Sin sesiones registradas.</td></tr>') +
    '</tbody></table></div>' +
    (failed.length
      ? '<div class="settings-label">Intentos recientes</div><div class="tbl-wrap"><table>' + tableHead + '<tbody>' + failedRows + '</tbody></table></div>'
      : '<div class="settings-label">Intentos recientes</div>' + failedHtml) +
  '</div>';
  var actsHtml = '<div class="sess-acts">' +
    '<button type="button" class="btn d" onclick="revokeSession(\'\',\'\',true)">' + ic('logout') + ' Cerrar todas las demás sesiones</button>' +
    '<button type="button" class="btn g" onclick="exportSessionsCsv()">' + ic('history') + ' Exportar historial (CSV)</button>' +
  '</div>' +
  '<p style="font-size:12px;color:var(--mu);margin:12px 4px 0">Ubicación aproximada a nivel ciudad, según la IP. La IP se muestra enmascarada.</p>';
  return head + errHtml + kpis + mobileHtml + desktopHtml + actsHtml;
}

async function sendNoticeToUid(targetUid, title, body, clientEmail){
  if (!targetUid || !db) return;
  await db.collection('notices').add({ uid: targetUid, title: title, body: body, read: false, createdAt: Date.now() });
  if (DEMO_MODE) return; /* En demo el aviso queda guardado localmente; sin push ni correo. */
  /* Push automatica: el Worker de Cloudflare le manda la notificacion
     al cliente. Si falla, el aviso ya quedo guardado en Firestore. */
  try {
    if (CUR_USER && typeof PUSH_API_URL !== 'undefined') {
      var idToken = await CUR_USER.getIdToken();
      fetch(PUSH_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
        body: JSON.stringify({ uid: targetUid, title: title, body: body || '' })
      }).catch(function(){});
    }
  } catch (e) {}
  /* Correos: ya no EmailJS. Los avisos por correo salen por Resend
     vía Worker en los eventos de Passly (alta, pagos, baja, etc.). */
}

function openSendNotice(mode, id){
  var label = mode === 'acc' ? ('Todos en ' + esc(findAcc(id).name)) : esc(CL[id].name);
  openS('<h2>Enviar aviso — ' + label + '</h2>' +
    '<label>Plantilla rápida</label><select id="ntTpl" onchange="fillNoticeTpl(\'' + mode + '\',\'' + id + '\')">' +
      '<option value="custom">Mensaje personalizado</option>' +
      '<option value="logout">Aviso de cierre de sesiones</option>' +
      '<option value="pw">Aviso de cambio de contraseña</option>' +
      '<option value="pay">Recordatorio de pago pendiente</option>' +
    '</select>' +
    '<label>Título del aviso</label><input id="ntTitle" placeholder="Ej. Aviso importante">' +
    '<label>Mensaje</label><textarea id="ntBody" placeholder="Escribe el mensaje que verá el cliente en su portal..."></textarea>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="execSendNotice(\'' + mode + '\',\'' + id + '\')">'+ic('send')+' Enviar aviso</button></div>');
}
function fillNoticeTpl(mode, id){
  var tpl = $('#ntTpl').value, svc = mode === 'acc' ? findAcc(id).name : 'tus servicios';
  if (tpl === 'logout') { $('#ntTitle').value = 'Cierre de sesiones — ' + svc; $('#ntBody').value = 'Por seguridad y mantenimiento se cerrarán las sesiones activas en ' + svc + '. Por favor vuelve a iniciar sesión con los datos disponibles en tu portal.'; }
  else if (tpl === 'pw') { $('#ntTitle').value = 'Nueva contraseña — ' + svc; $('#ntBody').value = 'Se actualizó la contraseña de acceso para ' + svc + '. Ya puedes consultarla y copiarla en tu pestaña de Servicios.'; }
  else if (tpl === 'pay') { $('#ntTitle').value = 'Recordatorio de pago'; $('#ntBody').value = 'Te recordamos que tienes un pago pendiente o próximo a vencer. Puedes consultar el monto y reportar tu pago desde la pestaña Pagos.'; }
}
async function execSendNotice(mode, id){
  var title = ($('#ntTitle').value || '').trim(), body = ($('#ntBody').value || '').trim();
  if (!title || !body) { toast('Completa título y mensaje'); return; }
  var count = 0;
  if (mode === 'acc') {
    var c = findAcc(id);
    for (var i = 0; i < c.users.length; i++) {
      var k = c.users[i].name.trim().toLowerCase(), uUid = S.portalMap[k];
      if (uUid) { await sendNoticeToUid(uUid, title, body, S.clientEmails[k]); count++; }
    }
  } else {
    var g = CL[id], k = g.name.toLowerCase(), uUid = S.portalMap[k];
    if (uUid) { await sendNoticeToUid(uUid, title, body, S.clientEmails[k]); count = 1; }
  }
  closeS();
  toast(count ? ('Aviso enviado a ' + count + ' portal(es)') : 'Ningún cliente tiene portal activo aún');
}

/* =========================================================
   ADMIN: SOLICITUDES, PRORRATEO, BAJAS Y AUDITORÍA EN VIVO
   ========================================================= */
function getTotalPendingReqsCount(){
  var subPending = ADMIN_SUB_REQS.filter(function(r){
    return (r.type === 'add' && r.status === 'pending') || (r.type === 'cancel' && r.status === 'scheduled' && !r.adminConfirmed);
  }).length;
  return ADMIN_REQS.length + subPending;
}

function updateReqBadgeDot(){
  var dot = $('#reqDot');
  if (dot) dot.style.display = getTotalPendingReqsCount() ? 'block' : 'none';
}

var adminReqsInitialized = false, adminSubReqsInitialized = false;
function startAdminReqListener(){
  if (unsubReqs) unsubReqs();
  adminReqsInitialized = false;
  unsubReqs = db.collection('requests').where('status', '==', 'pending').onSnapshot(function(snap){
    if (adminReqsInitialized && USER_ROLE === 'admin') {
      snap.docChanges().forEach(function(chg){
        if (chg.type !== 'added') return;
        var r = chg.doc.data() || {};
        var what = r.type === 'payment' ? 'reportó un pago' : (r.type === 'ticket' ? 'abrió un ticket de soporte' : 'solicitó un servicio');
        fireLocalNotif('Passly: nueva solicitud', (r.clientName || 'Un cliente') + ' ' + what + '.');
        toast('Nueva solicitud de ' + (r.clientName || 'un cliente'));
      });
    }
    adminReqsInitialized = true;
    ADMIN_REQS = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); }).sort(function(a,b){ return (b.createdAt||0) - (a.createdAt||0); });
    updateReqBadgeDot();
    if (USER_ROLE === 'admin') render();
  }, function(e){ console.error(e); });
}

function startAdminSubReqListener(){
  if (unsubSubReqs) unsubSubReqs();
  if (!db) return;
  adminSubReqsInitialized = false;
  unsubSubReqs = db.collection('subscription_requests').onSnapshot(function(snap){
    if (adminSubReqsInitialized && USER_ROLE === 'admin') {
      snap.docChanges().forEach(function(chg){
        if (chg.type !== 'added') return;
        var r = chg.doc.data() || {};
        if (!((r.type === 'add' && r.status === 'pending') || (r.type === 'cancel' && r.status === 'scheduled'))) return;
        fireLocalNotif('Passly: nueva solicitud', (r.clientName || 'Un cliente') + (r.type === 'cancel' ? ' solicitó baja de ' : ' solicitó ') + (r.platformName || 'una plataforma') + '.');
        toast('Nueva solicitud de ' + (r.clientName || 'un cliente'));
      });
    }
    adminSubReqsInitialized = true;
    ADMIN_SUB_REQS = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); }).sort(function(a,b){
      return (getTsMs(b.createdAt) || b.createdAtMs || 0) - (getTsMs(a.createdAt) || a.createdAtMs || 0);
    });
    updateReqBadgeDot();
    if (USER_ROLE === 'admin') render();
  }, function(e){ console.error('Admin subReqs listener:', e); });
}

function startAdminAuditListener(){
  if (unsubAudit) unsubAudit();
  if (!db) return;
  unsubAudit = db.collection('audit_logs').orderBy('timestamp', 'desc').limit(150).onSnapshot(function(snap){
    ADMIN_AUDIT_LOGS = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); }).sort(function(a,b){
      return (getTsMs(b.timestamp) || b.timestampMs || 0) - (getTsMs(a.timestamp) || a.timestampMs || 0);
    });
    if (USER_ROLE === 'admin' && (view === 'audit' || view === 'clients' || view === 'home')) render();
  }, function(e){ console.error('Admin audit_logs listener:', e); });
}

function findUserForCancelReq(r){
  if (!r) return null;
  var key = (r.clientName || '').trim().toLowerCase();
  var found = null;
  (S.accounts || []).forEach(function(c){
    if (found) return;
    (c.users || []).forEach(function(u){
      if (found) return;
      if (r.subscriptionId && u.id === r.subscriptionId) { found = { c: c, u: u }; return; }
      if (r.platformId && c.id === r.platformId && u.name.trim().toLowerCase() === key) { found = { c: c, u: u }; return; }
      if (r.platformName && c.name.trim().toLowerCase() === r.platformName.trim().toLowerCase() && u.name.trim().toLowerCase() === key) { found = { c: c, u: u }; }
    });
  });
  return found;
}

function renderReqCards(){
  var actHtml = RECENT_ACTIVATIONS.map(function(a){
    return '<div class="banner-ok"><div><b>'+ic('verified', 'font-size:14px')+' ' + esc(a.name) + ' activó su portal</b><br><span style="font-weight:400">' + esc(a.email) + ' • ' + fmtDT(a.at) + '</span></div><button class="mini ok" onclick="dismissActivation(\'' + a.id + '\')">OK</button></div>';
  }).join('');

  var activeSubReqs = ADMIN_SUB_REQS.filter(function(r){
    return (r.type === 'add' && r.status === 'pending') || (r.type === 'cancel' && r.status === 'scheduled');
  });

  var subReqHtml = activeSubReqs.map(function(r){
    var ts = getTsMs(r.createdAt) || r.createdAtMs || 0;
    if (r.type === 'add') {
      var p = r.prorrateo || {};
      return '<div class="card req-card" style="border-left:4px solid var(--primary)">' +
        '<div class="card-header">' +
          '<div class="kpi-ico cyan">'+ic('add_circle')+'</div>' +
          '<div class="grow"><b>' + esc(r.clientName || 'Cliente') + ' solicita ' + esc(r.platformName || 'Plataforma') + '</b><small><span>Alta con prorrateo</span><span>' + fmtDT(ts) + '</span></small></div>' +
          '<span class="chip info">Alta extra</span>' +
        '</div>' +
        '<p class="req-svc">Servicio solicitado: <b>' + esc(r.platformName || 'Plataforma') + '</b></p>' +
        '<div class="tkc" style="margin:12px 0 8px">' +
          '<div class="tt"><span>Prorrateo (' + (p.diasRestantes || 0) + ' días hasta corte ' + esc(p.fechaCorteTexto || p.fechaCorte || '-') + ')</span><b>' + money(p.montoProrrateo || 0) + '</b></div>' +
          '<div class="tt"><span>Mensualidad regular</span><b>' + money(p.mensualidadRegular || 0) + '/mes</b></div>' +
          '<div class="tt total"><span>Total siguiente recibo</span><b style="color:var(--primary)">' + money(p.totalSiguientePago || 0) + '</b></div>' +
        '</div>' +
        (r.note ? '<p style="font-size:13px;color:var(--tx);margin:6px 0 0"><b>Nota:</b> ' + esc(r.note) + '</p>' : '') +
        '<div class="acts" style="margin-top:14px">' +
          '<button class="btn d" onclick="rejectSubReq(decodeURIComponent(\'' + encArg(r.id) + '\'))">'+ic('close')+' Rechazar</button>' +
          '<button class="btn" onclick="approveSubAddReq(decodeURIComponent(\'' + encArg(r.id) + '\'))">'+ic('person_add')+' Aprobar y asignar</button>' +
        '</div>' +
      '</div>';
    }
    var effTxt = r.effectiveDateText || r.effectiveDate || 'próximo corte';
    var confirmedChip = r.adminConfirmed ? '<span class="chip ok">Renovación desactivada</span>' : '<span class="chip warn">Baja programada</span>';
    return '<div class="card req-card" style="border-left:4px solid var(--bad)">' +
      '<div class="card-header">' +
        '<div class="kpi-ico rose">'+ic('event_busy')+'</div>' +
        '<div class="grow"><b>Baja: ' + esc(r.clientName || 'Cliente') + ' · ' + esc(r.platformName || 'Plataforma') + '</b><small><span>Efectiva al corte: ' + esc(effTxt) + '</span>' + (r.profileName ? '<span>Perfil: ' + esc(r.profileName) + '</span>' : '') + '<span>' + fmtDT(ts) + '</span></small></div>' +
        confirmedChip +
      '</div>' +
      (r.reason ? '<p style="font-size:13px;color:var(--tx);margin:10px 0 0"><b>Motivo:</b> ' + esc(r.reason) + '</p>' : '') +
      '<div class="acts" style="margin-top:14px;flex-wrap:wrap">' +
        '<button class="btn g" onclick="revertSubCancel(decodeURIComponent(\'' + encArg(r.id) + '\'))">'+ic('undo')+' Anular</button>' +
        (!r.adminConfirmed ? '<button class="btn" onclick="confirmSubCancel(decodeURIComponent(\'' + encArg(r.id) + '\'))">'+ic('event_available')+' Confirmar al corte</button>' : '') +
        '<button class="btn d" onclick="executeSubCancelNow(decodeURIComponent(\'' + encArg(r.id) + '\'))">'+ic('pause_circle')+' Pausar ahora</button>' +
      '</div>' +
    '</div>';
  }).join('');

  var listHtml = ADMIN_REQS.map(function(r){
    if (r.type === 'ticket') {
      return '<div class="card req-card" style="border-left:4px solid var(--primary)">' +
        '<div class="card-header"><div class="kpi-ico blue">'+ic('support_agent')+'</div><div class="grow"><b>' + esc(r.clientName || 'Cliente') + ' · ' + esc(r.category || 'Incidencia') + '</b><small>' + fmtDT(r.createdAt) + '</small></div><span class="chip info">Ticket</span></div>' +
        '<p style="color:var(--tx);margin:12px 0;white-space:pre-wrap">' + esc(r.description || '') + '</p>' +
        '<div class="acts"><button class="btn" onclick="resolveTicket(' + JSON.stringify(r.id).replace(/"/g, '&quot;') + ')">'+ic('task_alt')+' Marcar resuelto</button></div></div>';
    }
    if (r.type === 'payment') {
      return '<div class="card req-card" style="border-left:4px solid var(--warn)">' +
        '<div class="card-header">' +
          '<div class="kpi-ico amber">'+ic('payments')+'</div>' +
          '<div class="grow"><b>' + esc(r.clientName) + ' reportó pago: ' + money(r.amount) + '</b><small><span>' + esc(r.method || 'Transferencia') + '</span><span>Ref: ' + esc(r.reference || 'Sin ref') + '</span><span>' + fmtDT(r.createdAt) + '</span></small></div>' +
          '<span class="chip warn">Pago pendiente</span>' +
        '</div>' +
        '<div class="acts" style="margin-top:14px">' +
          '<button class="btn d" onclick="resolveReq(\'' + r.id + '\',\'rejected\')">'+ic('close')+' Rechazar</button>' +
          '<button class="btn ok" data-report-id="' + esc(r.id) + '" onclick="openPaymentReview(this.dataset.reportId)">'+ic('check')+' Revisar pago</button>' +
        '</div>' +
      '</div>';
    } else {
      return '<div class="card req-card" style="border-left:4px solid var(--primary)">' +
        '<div class="card-header">' +
          '<div class="kpi-ico blue">'+ic('add_shopping_cart')+'</div>' +
          '<div class="grow"><b>' + esc(r.clientName) + ' solicita ' + esc(r.serviceName) + '</b><small><span>' + money(r.price) + '/mes</span><span>' + esc(r.note || 'Sin nota') + '</span><span>' + fmtDT(r.createdAt) + '</span></small></div>' +
          '<span class="chip info">Nuevo servicio</span>' +
        '</div>' +
        '<p class="req-svc">Servicio solicitado: <b>' + esc(r.serviceName) + '</b> · ' + money(r.price) + '/mes</p>' +
        '<div class="acts" style="margin-top:14px">' +
          '<button class="btn d" onclick="resolveReq(\'' + r.id + '\',\'rejected\')">'+ic('close')+' Rechazar</button>' +
          '<button class="btn" onclick="approveServiceReq(\'' + r.id + '\')">'+ic('check')+' Aprobar y asignar</button>' +
        '</div>' +
      '</div>';
    }
  }).join('');

  return actHtml + subReqHtml + listHtml;
}

function renderSubReqHistory(){
  var hist = ADMIN_SUB_REQS.filter(function(r){
    return !((r.type === 'add' && r.status === 'pending') || (r.type === 'cancel' && r.status === 'scheduled'));
  });
  if (!hist.length) {
    return emptyState('history', 'Sin historial todavía', 'Aún no hay historial de altas o bajas procesadas.');
  }
  return hist.map(function(r){
    var ts = getTsMs(r.createdAt) || r.createdAtMs || 0;
    var isAdd = r.type === 'add';
    var stChip = r.status === 'approved' ? '<span class="chip ok">Aprobada</span>' :
      (r.status === 'completed' ? '<span class="chip ok">Baja aplicada</span>' :
      (r.status === 'cancelled_by_admin' ? '<span class="chip info">Reactivado</span>' : '<span class="chip bad">Rechazada</span>'));
    var extra = isAdd && r.prorrateo
      ? ('Prorrateo ' + money(r.prorrateo.montoProrrateo || 0) + ' + ' + money(r.prorrateo.mensualidadRegular || 0) + '/mes')
      : ('Corte efectivo: ' + esc(r.effectiveDateText || r.effectiveDate || '-'));
    return '<div class="row">' +
      ic(isAdd ? 'add_circle' : 'event_busy', 'color:' + (isAdd ? 'var(--primary)' : 'var(--bad)') + ';font-size:18px') +
      '<div class="grow"><b>' + esc(r.clientName || 'Cliente') + ' · ' + esc(r.platformName || 'Plataforma') + '</b><small><span>' + (isAdd ? 'Alta extra' : 'Baja') + '</span><span>' + extra + '</span><span>' + fmtDT(ts) + '</span></small></div>' +
      stChip +
    '</div>';
  }).join('');
}

function reqsView(){
  var totalActive = getTotalPendingReqsCount();
  var activeSubCount = ADMIN_SUB_REQS.filter(function(r){
    return (r.type === 'add' && r.status === 'pending') || (r.type === 'cancel' && r.status === 'scheduled');
  }).length;
  var totalVisiblePending = ADMIN_REQS.length + activeSubCount;

  var header = '<div class="page-head"><div><h1>Solicitudes</h1><p>Altas con prorrateo, bajas programadas, pagos y soporte</p></div>' +
    (totalActive ? '<span class="chip info">' + totalActive + ' por atender</span>' : '<span class="chip ok">Al día</span>') + '</div>' +
    '<div class="subtabs">' +
      '<button class="subtab ' + (REQ_TAB === 'pending' ? 'on' : '') + '" onclick="REQ_TAB=\'pending\';render()">'+ic('inbox', 'font-size:14px')+' Pendientes (' + totalVisiblePending + ')</button>' +
      '<button class="subtab ' + (REQ_TAB === 'history' ? 'on' : '') + '" onclick="REQ_TAB=\'history\';render()">'+ic('history', 'font-size:14px')+' Historial</button>' +
    '</div>';

  if (REQ_TAB === 'history') return header + renderSubReqHistory();
  if (!totalVisiblePending && !RECENT_ACTIVATIONS.length) {
    return header + emptyState('inbox', 'Todo al día', 'No tienes solicitudes, bajas programadas ni pagos pendientes por revisar.');
  }
  return header + renderReqCards();
}

async function approveSubAddReq(reqId){
  var r = ADMIN_SUB_REQS.find(function(x){ return x.id === reqId; });
  if (!r) return;
  if (!r.platformId || !findAcc(r.platformId)) {
    toast('La plataforma solicitada ya no existe en Cuentas');
    return;
  }
  PENDING_SUB_REQUEST_ID = reqId;
  PENDING_SUB_PRORRATEO = r.prorrateo || null;
  buildClientList();
  var key = (r.clientName || '').trim().toLowerCase();
  var existingClient = CL.find(function(g){ return g.key === key; });
  var cutDt = r.prorrateo && r.prorrateo.fechaCorte ? parseFechaLocal(r.prorrateo.fechaCorte) : null;
  var targetDay = cutDt ? cutDt.getDate() : (existingClient && existingClient.it[0] ? existingClient.it[0].u.day : today().getDate());

  showUserForm(r.platformId, '');
  if ($('#uf1')) $('#uf1').value = r.clientName || '';
  if ($('#uf9') && existingClient && existingClient.phone) $('#uf9').value = existingClient.phone;
  if ($('#uf2') && r.prorrateo && r.prorrateo.mensualidadRegular) $('#uf2').value = r.prorrateo.mensualidadRegular;
  if ($('#uf3')) $('#uf3').value = targetDay;
  if ($('#uf10') && r.note) $('#uf10').value = r.note.slice(0, 32);
  var curPaidEl = $('#ufCurPaid');
  if (curPaidEl && cutDt) {
    // Si el corte cae en el mes siguiente, arranca el mes actual marcado para que cobre en el mes de corte
    curPaidEl.checked = (mk(cutDt) > mk(today()));
  }
  toast('Revisa el perfil y guarda para aprobar el alta con prorrateo');
}

/* PUBLICACIÓN DEL PORTAL AL APROBAR (v15): antes, al aprobar un alta el
   cliente solo veía el correo en su portal, no la contraseña, hasta que
   el admin volvía a Usuarios a actualizar el portal a mano. Ahora la
   aprobación publica el portal en ese mismo momento, con la contraseña
   incluida, y muestra el mensaje de activación aquí mismo. */
async function publishPortalWithPw(key, targetUid, platformId){
  var acc = platformId ? findAcc(platformId) : null;
  var hasActive = acc && (acc.users || []).some(function(u){ return u.name.trim().toLowerCase() === key && !u.paused; });
  if (acc && acc.pw && hasActive) {
    if (DEMO_MODE) { await refreshClientPortalSafe(key, targetUid, platformId, acc.pw); return true; }
    if (KEY_CRYPTO) {
      try { var plain = await dec(acc.pw); await refreshClientPortalSafe(key, targetUid, platformId, plain); return true; } catch (e) {}
    }
  }
  await refreshClientPortalSafe(key, targetUid);
  return false;
}
function unlockAndRepublishPw(key, uid, platformId){
  withKey(function(){
    publishPortalWithPw(key, uid, platformId).then(function(ok){
      toast(ok ? 'Contraseña publicada en el portal del cliente' : 'No se pudo publicar la contraseña');
      render();
    });
  });
}
function showApprovalPortalMsg(opts){
  var withPw = !!opts.withPw;
  var h = '<h2>' + esc(opts.title) + '</h2>' +
    '<div class="tkc">' +
      '<div class="tt"><span>Cliente</span><b>' + esc(opts.clientName) + '</b></div>' +
      '<div class="tt"><span>Plataforma</span><b>' + esc(opts.platformName) + '</b></div>' +
      (opts.extra ? '<div class="tt"><span>' + esc(opts.extraLabel || 'Detalle') + '</span><b>' + esc(opts.extra) + '</b></div>' : '') +
    '</div>' +
    (withPw
      ? '<p style="color:var(--ok);font-weight:600">Portal actualizado: el cliente ya puede ver el correo y la contraseña en su portal.</p>'
      : '<p style="color:var(--warn);font-weight:600">El portal se actualizó, pero la contraseña aún no aparece: la bóveda está bloqueada.</p><p>Desbloquéala para publicar la contraseña en el portal del cliente.</p>') +
    '<div class="acts">' +
      (withPw ? '' : '<button class="btn" onclick="closeS();unlockAndRepublishPw(decodeURIComponent(\'' + encArg(opts.key) + '\'),decodeURIComponent(\'' + encArg(opts.uid) + '\'),decodeURIComponent(\'' + encArg(opts.platformId || '') + '\'))">Desbloquear bóveda y publicar contraseña</button>') +
      '<button class="btn g" onclick="closeS()">Listo</button>' +
    '</div>';
  openS(h);
}

async function finalizeSubAddRequest(reqId, key, targetUid, appliedProration){
  var r = ADMIN_SUB_REQS.find(function(x){ return x.id === reqId; });
  if (!r) return;
  try {
    var pwPublished = false;
    if (targetUid && isRevokedPortalUid(key, targetUid)) targetUid = '';
    if (targetUid) {
      if (!S.portalMap) S.portalMap = {};
      if (!S.portalMap[key]) { S.portalMap[key] = targetUid; save(); }
      pwPublished = await publishPortalWithPw(key, targetUid, r.platformId);
    }
    await db.collection('subscription_requests').doc(reqId).update({
      status: 'approved',
      resolvedAt: Date.now(),
      prorrateoAplicado: appliedProration ? appliedProration.amount : 0
    });
    var p = r.prorrateo || {};
    var bodyMsg = 'Tu plataforma ' + (r.platformName || '') + ' ya fue aprobada y asignada.' +
      (appliedProration && appliedProration.amount > 0
        ? (' Se sumó el prorrateo único de ' + money(appliedProration.amount) + ' (' + (appliedProration.days || p.diasRestantes || 0) + ' días) a tu próximo estado de cuenta.')
        : ' Ya puedes consultar tus accesos en tu portal.');
    await sendNoticeToUid(r.uid, 'Plataforma activada — ' + (r.platformName || ''), bodyMsg, S.clientEmails[key]);
    sendPasslyMail('alta', S.clientEmails[key], clientMailVars(r.clientName, r.platformName, '', appliedProration&&appliedProration.amount>0?money(appliedProration.amount):''), reqId);
    toast('Alta aprobada, prorrateo aplicado y portal sincronizado');
    if (targetUid) showApprovalPortalMsg({ title: 'Alta aprobada — portal actualizado', clientName: r.clientName || '', platformName: r.platformName || '', key: key, uid: targetUid, platformId: r.platformId || '', withPw: pwPublished, extra: (appliedProration && appliedProration.amount > 0) ? money(appliedProration.amount) : '', extraLabel: 'Prorrateo aplicado' });
  } catch (e) {
    console.error(e);
    toast('Perfil guardado; falta confirmar la solicitud en Firestore');
  }
  PENDING_SUB_REQUEST_ID = null;
  PENDING_SUB_PRORRATEO = null;
}

async function rejectSubReq(reqId){
  var r = ADMIN_SUB_REQS.find(function(x){ return x.id === reqId; });
  if (!r) return;
  try {
    await db.collection('subscription_requests').doc(reqId).update({ status: 'rejected', resolvedAt: Date.now() });
    await sendNoticeToUid(r.uid, 'Solicitud no disponible', 'Tu solicitud de ' + (r.platformName || 'plataforma') + ' no pudo aprobarse en este momento.', null);
    toast('Solicitud rechazada');
  } catch (e) { console.error(e); toast('Error al rechazar solicitud'); }
}

async function confirmSubCancel(reqId){
  var r = ADMIN_SUB_REQS.find(function(x){ return x.id === reqId; });
  if (!r) return;
  var match = findUserForCancelReq(r);
  var key = (r.clientName || '').trim().toLowerCase();
  if (match && match.u) {
    match.u.cancelScheduled = true;
    match.u.cancelEffectiveDate = r.effectiveDate || '';
    match.u.autoRenew = false;
    save();
  }
  try {
    await db.collection('subscription_requests').doc(reqId).update({
      adminConfirmed: true,
      autoRenewDisabled: true,
      confirmedAt: Date.now()
    });
    var targetUid = (S.portalMap && S.portalMap[key]) || r.uid;
    if (targetUid) await refreshClientPortalSafe(key, targetUid);
    await sendNoticeToUid(r.uid, 'Baja programada confirmada — ' + (r.platformName || ''), 'Se desactivó la renovación automática de ' + (r.platformName || '') + '. Conservarás acceso hasta el ' + (r.effectiveDateText || r.effectiveDate || 'fin de tu ciclo') + '.', S.clientEmails[key]);
    sendPasslyMail('baja', S.clientEmails[key], clientMailVars(r.clientName, r.platformName, '', '', 'Baja programada al corte: ' + (r.effectiveDateText || r.effectiveDate || '')), reqId+':programada');
    toast('Renovación automática desactivada hasta el corte');
    render();
  } catch (e) { console.error(e); toast('Error al confirmar baja'); }
}

async function executeSubCancelNow(reqId){
  var r = ADMIN_SUB_REQS.find(function(x){ return x.id === reqId; });
  if (!r) return;
  var match = findUserForCancelReq(r);
  var key = (r.clientName || '').trim().toLowerCase();
  if (match && match.u) {
    match.u.paused = true;
    match.u.cancelScheduled = false;
    match.u.autoRenew = false;
    match.u.cancelledAt = Date.now();
    save();
  }
  try {
    await db.collection('subscription_requests').doc(reqId).update({
      status: 'completed',
      completedAt: Date.now()
    });
    var targetUid = (S.portalMap && S.portalMap[key]) || r.uid;
    var bajaEmail = S.clientEmails[key];
    sendPasslyMail('baja', bajaEmail, clientMailVars(r.clientName, r.platformName, '', '', 'Baja aplicada'), reqId+':aplicada');
    if (clientHasActiveService(key)) {
      if (targetUid) await refreshClientPortalSafe(key, targetUid);
      await sendNoticeToUid(r.uid, 'Baja aplicada — ' + (r.platformName || ''), 'Tu servicio de ' + (r.platformName || '') + ' concluyó su ciclo y fue dado de baja sin afectar tus demás plataformas.', bajaEmail);
    } else {
      /* Sin servicios activos: se corta el portal y se invalidan
         códigos viejos. Si regresa, será con código nuevo. */
      var gBaja = CL.find(function(x){ return x.key === key; });
      await purgeClientPortal(key, r.clientName || key, gBaja ? gBaja.phone : '', targetUid, false);
    }
    toast('Servicio pausado y baja completada');
    render();
  } catch (e) { console.error(e); toast('Error al aplicar baja'); }
}

async function revertSubCancel(reqId){
  var r = ADMIN_SUB_REQS.find(function(x){ return x.id === reqId; });
  if (!r) return;
  var match = findUserForCancelReq(r);
  var key = (r.clientName || '').trim().toLowerCase();
  if (match && match.u) {
    match.u.cancelScheduled = false;
    delete match.u.cancelEffectiveDate;
    match.u.autoRenew = true;
    save();
  }
  try {
    await db.collection('subscription_requests').doc(reqId).update({
      status: 'cancelled_by_admin',
      resolvedAt: Date.now()
    });
    var targetUid = (S.portalMap && S.portalMap[key]) || r.uid;
    if (targetUid) await refreshClientPortalSafe(key, targetUid);
    await sendNoticeToUid(r.uid, 'Servicio reactivado — ' + (r.platformName || ''), 'Se anuló la baja programada de ' + (r.platformName || '') + '; tu servicio continúa activo.', S.clientEmails[key]);
    toast('Baja anulada; el servicio continúa activo');
    render();
  } catch (e) { console.error(e); toast('Error al anular baja'); }
}

/* =========================================================
   ADMIN: ACTIVIDAD DE CREDENCIALES (AUDIT_LOGS EN TIEMPO REAL)
   ========================================================= */
function getClientAuditLogs(g){
  if (!g) return [];
  var targetUid = (S.portalMap && S.portalMap[g.key]) || '';
  return ADMIN_AUDIT_LOGS.filter(function(l){
    if (targetUid && l.uid === targetUid) return true;
    return (l.clientName || '').trim().toLowerCase() === g.key;
  });
}


/* FASE 4 (sección 6): presentación de Actividad. Solo lee ADMIN_AUDIT_LOGS;
   la consulta/listener de Firestore no cambia. */
function auditTs(l){ return getTsMs(l.timestamp) || l.timestampMs || 0; }
function auditIsToday(l){ var ts = auditTs(l); if (!ts) return false; var d = new Date(ts), n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate(); }
function auditAlertPersons(){
  var now = Date.now(), per = {};
  ADMIN_AUDIT_LOGS.forEach(function(l){
    var ts = auditTs(l); if (!ts) return;
    var name = l.clientName || 'Cliente';
    per[name] = per[name] || { h: 0, d: 0 };
    if (now - ts <= 3600000) per[name].h++;
    if (now - ts <= 86400000) per[name].d++;
  });
  var out = {};
  Object.keys(per).forEach(function(name){
    if ((per[name].h >= AUDIT_ALERT_HOUR || per[name].d >= AUDIT_ALERT_DAY) && !AUDIT_ACK[name]) out[name] = per[name];
  });
  return out;
}
function auditIsAlert(l, alerts){ return !!(alerts && alerts[l.clientName || 'Cliente']); }
function auditPhrase(l){
  var name = l.clientName || 'Cliente';
  var svc = l.platformName || 'un servicio';
  if (l.action === 'copy') return name + ' copió la clave de ' + svc;
  if (l.action === 'login' || l.action === 'signin' || l.action === 'sign_in') return name + ' inició sesión';
  if (l.action === 'reveal' || !l.action) return name + ' vio la clave de ' + svc;
  return name + ' usó la clave de ' + svc;
}
function auditAgo(ts){
  if (!ts) return '';
  var m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'ahora mismo';
  if (m < 60) return 'hace ' + m + ' min';
  var h = Math.floor(m / 60);
  if (h < 24) return 'hace ' + h + (h === 1 ? ' hora' : ' horas');
  var d = Math.floor(h / 24);
  return 'hace ' + d + (d === 1 ? ' día' : ' días');
}
function auditDevice(l){ return l.device || detectDeviceFromUA(l.userAgent); }
function auditCity(l){ return (l.geo && l.geo.city) || 'Desconocida'; }
function auditFiltered(alerts){
  var q = (AUDIT_SEARCH || '').trim().toLowerCase();
  return ADMIN_AUDIT_LOGS.filter(function(l){
    if (AUDIT_FILTER === 'today' && !auditIsToday(l)) return false;
    if (AUDIT_FILTER === 'alerts' && !auditIsAlert(l, alerts)) return false;
    if (AUDIT_PERSON && (l.clientName || '') !== AUDIT_PERSON) return false;
    if (q) {
      var geo = l.geo || {};
      var hay = [l.clientName, l.platformName, l.groupName, geo.city, geo.region, geo.ip, geo.org].join(' ').toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  });
}
function auditPickSel(filtered, alerts){
  var found = filtered.filter(function(l){ return String(l.id || '') === String(AUDIT_SEL); })[0];
  if (found) return found;
  var firstAlert = filtered.filter(function(l){ return auditIsAlert(l, alerts); })[0];
  var pick = firstAlert || filtered[0] || null;
  AUDIT_SEL = pick ? String(pick.id || '') : '';
  return pick;
}
function renderAuditLogRow(l, alerts, selId, isStatic){
  var isAlert = auditIsAlert(l, alerts);
  var ts = auditTs(l);
  var sub = [auditAgo(ts), auditCity(l), auditDevice(l)].filter(Boolean).join(' · ');
  var openTag = isStatic ? '<div class="audit-row' + (isAlert ? ' alert' : '') + '">' : '<button type="button" class="audit-row' + (isAlert ? ' alert' : '') + (String(l.id || '') === String(selId) ? ' on' : '') + '" onclick="openAuditDetail(decodeURIComponent(\'' + encArg(String(l.id || '')) + '\'))">';
  return openTag +
    '<span class="avatar" aria-hidden="true">' + esc(initials(l.clientName || 'Cliente')) + '</span>' +
    '<span class="audit-row-main"><b>' + esc(auditPhrase(l)) + (isAlert ? ' · alerta' : '') + '</b>' +
    '<small>' + ic(l.action === 'copy' ? 'content_copy' : 'visibility', 'font-size:14px') + esc(sub) + '</small></span>' +
    (isStatic ? '' : '<span class="audit-ver">Ver ›</span>') +
  (isStatic ? '</div>' : '</button>');
}
function auditIso(ts){
  var d = new Date(ts), pad = function(n){ return (n < 10 ? '0' : '') + n; };
  var off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', ao = Math.abs(off);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + sign + pad(Math.floor(ao / 60)) + ':' + pad(ao % 60);
}
function auditTechPairs(l, isAlert){
  var geo = l.geo || {}, ts = auditTs(l), pairs = [];
  if (l.id) pairs.push(['evento', String(l.id)]);
  if (ts) pairs.push(['fecha', auditIso(ts)]);
  var user = l.clientName || l.email || l.uid;
  if (user) pairs.push(['usuario', String(user)]);
  if (l.action) pairs.push(['accion', String(l.action)]);
  if (geo.ip) pairs.push(['ip', String(geo.ip)]);
  if (geo.city || geo.region) pairs.push(['ubicacion', [geo.city, geo.region].filter(Boolean).join(', ') + ' (aprox.)']);
  var dev = auditDevice(l);
  if (dev) pairs.push(['dispositivo', dev]);
  if (isAlert) pairs.push(['regla', 'actividad inusual: ≥' + AUDIT_ALERT_HOUR + '/hora o ≥' + AUDIT_ALERT_DAY + '/24 h']);
  return pairs;
}
function auditDetailHtml(l, alerts){
  if (!l) return emptyState('shield', 'Sin eventos', 'Sin eventos para mostrar en este detalle.');
  var isAlert = auditIsAlert(l, alerts);
  var ts = auditTs(l);
  var when = ts ? ((auditIsToday(l) ? 'Hoy, ' : '') + new Date(ts).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) : '';
  var line = [when, auditCity(l), auditDevice(l)].filter(Boolean).join(' · ');
  var pairs = auditTechPairs(l, isAlert);
  AUDIT_DETAIL_TXT = pairs.map(function(p){ return p[0] + ': ' + p[1]; }).join('\n');
  return '<div class="audit-detail">' +
    '<button type="button" class="audit-back" onclick="closeAuditDetail()">‹ Actividad</button>' +
    '<h2>' + esc(auditPhrase(l)) + (isAlert ? ' · alerta' : '') + '</h2>' +
    '<div class="audit-detail-line">' + esc(line) + '</div>' +
    (isAlert ? '<div class="audit-alert-card">' + ic('warning', 'font-size:20px') + '<div><b>Actividad inusual</b><small>' + esc(l.clientName || 'Cliente') + ' · ' + esc(auditCity(l)) + ' · ' + esc(auditAgo(ts)) + '</small></div></div>' : '') +
    '<div class="audit-tech-label">Detalle técnico</div>' +
    '<div class="tech-block">' + pairs.map(function(p){ return '<span class="k">' + esc(p[0]) + '</span>: ' + esc(p[1]); }).join('\n') + '</div>' +
    '<div class="audit-detail-acts">' +
      '<button type="button" class="btn g" onclick="auditAck(decodeURIComponent(\'' + encArg(l.clientName || 'Cliente') + '\'))">' + ic('check') + ' Fue él</button>' +
      '<button type="button" class="btn d" onclick="auditRevoke(decodeURIComponent(\'' + encArg(l.uid || '') + '\'))">' + ic('block') + ' Revocar sesión</button>' +
    '</div>' +
    '<button type="button" class="audit-copy" onclick="copyAuditEvent()">' + ic('content_copy') + ' Copiar evento</button>' +
  '</div>';
}
function openAuditDetail(id){ AUDIT_SEL = String(id || ''); AUDIT_DETAIL_OPEN = true; render(); window.scrollTo(0, 0); }
function closeAuditDetail(){ AUDIT_DETAIL_OPEN = false; render(); }
function auditAck(name){ AUDIT_ACK[name] = true; AUDIT_DETAIL_OPEN = false; toast('Marcado como revisado'); render(); }
function auditRevoke(uid){ revokeSession(uid || '', '', false); }
function copyAuditEvent(){ if (AUDIT_DETAIL_TXT) copyTxt(AUDIT_DETAIL_TXT); }
function setAuditFilter(f){ AUDIT_FILTER = f; AUDIT_DETAIL_OPEN = false; render(); }

/* FASE 5 (sección 8): coordenadas aproximadas por ciudad para Leaflet.
   La ubicación viene de la IP: solo es confiable a nivel ciudad (aprox.). */
var AUDIT_CITY_LATLNG = {
  "Tijuana":[32.52,-117.04],
  "Mexicali":[32.62,-115.45],
  "La Paz":[24.14,-110.32],
  "Los Cabos":[23.06,-109.7],
  "Hermosillo":[29.07,-110.95],
  "Chihuahua":[28.63,-106.08],
  "Ciudad Juárez":[31.74,-106.49],
  "Culiacán":[24.81,-107.39],
  "Mazatlán":[23.25,-106.41],
  "Durango":[24.03,-104.67],
  "Monterrey":[25.69,-100.32],
  "Saltillo":[25.42,-101],
  "Torreón":[25.54,-103.44],
  "Zacatecas":[22.77,-102.58],
  "San Luis Potosí":[22.15,-100.98],
  "Aguascalientes":[21.88,-102.29],
  "Guadalajara":[20.67,-103.35],
  "León":[21.13,-101.68],
  "Morelia":[19.71,-101.19],
  "Querétaro":[20.59,-100.39],
  "Ciudad de México":[19.43,-99.13],
  "CDMX":[19.43,-99.13],
  "Toluca":[19.29,-99.66],
  "Puebla":[19.04,-98.21],
  "Pachuca":[20.12,-98.73],
  "Cuernavaca":[18.92,-99.23],
  "Tlaxcala":[19.31,-98.24],
  "Xalapa":[19.54,-96.92],
  "Veracruz":[19.17,-96.13],
  "Tampico":[22.23,-97.86],
  "Reynosa":[26.09,-98.28],
  "Acapulco":[16.87,-99.89],
  "Oaxaca":[17.07,-96.72],
  "Tuxtla Gutiérrez":[16.75,-93.11],
  "Villahermosa":[17.99,-92.95],
  "Campeche":[19.83,-90.53],
  "Mérida":[20.97,-89.62],
  "Cancún":[21.16,-86.85]
};
var AUDIT_ALERT_HOUR = 5, AUDIT_ALERT_DAY = 10;
function auditCityCounts(){
  var counts = {};
  ADMIN_AUDIT_LOGS.forEach(function(l){ var c = (l.geo && l.geo.city) || 'Desconocida'; if (c !== 'Desconocida') counts[c] = (counts[c] || 0) + 1; });
  return counts;
}
function auditCityStats(alerts){
  var byCity = {};
  ADMIN_AUDIT_LOGS.forEach(function(l){
    var c = auditCity(l);
    if (c === 'Desconocida') return;
    var st = byCity[c] || (byCity[c] = { city: c, count: 0, last: 0, alert: false });
    st.count++;
    var ts = auditTs(l);
    if (ts > st.last) st.last = ts;
    if (auditIsAlert(l, alerts)) st.alert = true;
  });
  return Object.keys(byCity).map(function(c){ return byCity[c]; })
    .sort(function(a, b){ return (b.count - a.count) || (b.last - a.last); });
}
var AUDIT_MAP_DATA = [];
var AUDIT_MAP_OBJ = null;
function auditMapHtml(alerts){
  var stats = auditCityStats(alerts);
  AUDIT_MAP_DATA = stats.filter(function(st){ return !!AUDIT_CITY_LATLNG[st.city]; });
  if (!stats.length) return '';
  var rows = stats.map(function(st){
    return '<tr><td>' + (st.alert ? '<span class="alert-city">' + ic('warning', 'font-size:16px;vertical-align:-3px') + ' ' + esc(st.city) + '</span>' : '<b>' + esc(st.city) + '</b>') + ' (aprox.)</td>' +
      '<td>' + st.count + '</td><td>' + esc(st.last ? auditAgo(st.last) : '—') + '</td></tr>';
  }).join('');
  return '<div class="audit-map-card">' +
    '<div class="audit-map-title">' + ic('location_on', 'font-size:18px') + 'Dónde se inician sesión <span>(aprox. por IP)</span></div>' +
    '<div id="auditLeafletMap" class="audit-leaflet" role="application" aria-label="Mapa de ciudades aproximadas de acceso"></div>' +
    '<div id="auditLeafletFallback" class="audit-map-fallback" hidden>' + ic('public', 'font-size:32px;color:var(--primary)') +
      '<b>No se pudo cargar el mapa</b><span>Revisa tu conexión. La lista de ciudades sigue abajo.</span></div>' +
    '<p class="audit-map-note">Ubicación aproximada a nivel ciudad, según la IP. Nunca ubicación exacta.</p>' +
    '<table class="audit-map-legend"><thead><tr><th>Ciudad</th><th>Eventos</th><th>Último acceso</th></tr></thead><tbody>' + rows + '</tbody></table>' +
  '</div>';
}
function auditMapFallback(){
  var el = $('#auditLeafletMap'), fb = $('#auditLeafletFallback');
  if (el) el.hidden = true;
  if (fb) fb.hidden = false;
}
function initAuditMap(){
  var el = $('#auditLeafletMap');
  if (!el) return;
  /* Solo inicializar cuando el contenedor es visible (en celular el detalle
     a pantalla completa oculta la lista y el mapa). */
  if (!el.getClientRects().length) return;
  if (typeof L === 'undefined' || !L.map) { auditMapFallback(); return; }
  if (AUDIT_MAP_OBJ) { try { AUDIT_MAP_OBJ.remove(); } catch (e) {} AUDIT_MAP_OBJ = null; }
  var dark = document.documentElement.style.colorScheme === 'dark';
  var cs = getComputedStyle(document.documentElement);
  var primary = (cs.getPropertyValue('--primary') || '#2563eb').trim() || '#2563eb';
  var warnLine = (cs.getPropertyValue('--warn-line') || '#d97706').trim() || '#d97706';
  var map;
  try {
    map = L.map(el, { scrollWheelZoom: false });
  } catch (e) { auditMapFallback(); return; }
  AUDIT_MAP_OBJ = map;
  var tilesLoaded = false, tileErrors = 0;
  /* Teselas Esri Gray Canvas: claras desaturadas / oscuras, con atribución.
     (CARTO ahora exige API key y marca las teselas, por eso no se usa.) */
  var tileBase = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_' + (dark ? 'Dark' : 'Light') + '_Gray_';
  var tiles = L.tileLayer(tileBase + 'Base/MapServer/tile/{z}/{y}/{x}',
    { attribution: '&copy; Esri, HERE, Garmin, FAO, NOAA, USGS &middot; &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 16 });
  tiles.on('tileload', function(){ tilesLoaded = true; });
  tiles.on('tileerror', function(){ tileErrors++; if (!tilesLoaded && tileErrors >= 3) auditMapFallback(); });
  tiles.addTo(map);
  L.tileLayer(tileBase + 'Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16 }).addTo(map);
  setTimeout(function(){ if (!tilesLoaded && el.isConnected) auditMapFallback(); }, 10000);
  var bounds = [];
  AUDIT_MAP_DATA.forEach(function(st){
    var ll = AUDIT_CITY_LATLNG[st.city];
    if (!ll) return;
    bounds.push(ll);
    var radius = Math.max(8, Math.min(28, 6 + Math.sqrt(st.count) * 5));
    var color = st.alert ? warnLine : primary;
    L.circleMarker(ll, { radius: radius, color: color, weight: 2, fillColor: color, fillOpacity: 0.35 })
      .bindPopup('<b>' + esc(st.city) + ' (aprox.)</b><br>' + st.count + (st.count === 1 ? ' evento' : ' eventos') +
        '<br>Último acceso: ' + esc(st.last ? auditAgo(st.last) : '—'))
      .addTo(map);
  });
  if (bounds.length === 1) map.setView(bounds[0], 6);
  else if (bounds.length > 1) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 7 });
  else map.setView([23.6, -102.5], 5);
  setTimeout(function(){ if (el.isConnected) map.invalidateSize(); }, 60);
  setTimeout(function(){ if (el.isConnected) map.invalidateSize(); }, 350);
}

function auditAlertHtml(alerts){
  var names = Object.keys(alerts || {});
  if (!names.length) return '';
  var worst = names.sort(function(a, b){ return (alerts[b].h + alerts[b].d) - (alerts[a].h + alerts[a].d); })[0];
  var last = ADMIN_AUDIT_LOGS.filter(function(l){ return (l.clientName || 'Cliente') === worst; })[0];
  var sub = worst + (last ? ' · ' + auditCity(last) + ' · ' + auditAgo(auditTs(last)) : '');
  return '<div class="audit-alert-card">' + ic('warning', 'font-size:20px') +
    '<div style="flex:1;min-width:0"><b>Acceso desde una ciudad nueva</b><small>' + esc(sub) + '</small></div>' +
    '<button type="button" class="mini" onclick="setAuditPerson(decodeURIComponent(\'' + encArg(worst) + '\'))">Revisar</button></div>';
}
function setAuditPerson(name){ AUDIT_PERSON = name || ''; render(); }


function auditListHtml(filtered, alerts, sel){
  if (!filtered.length) return emptyState('shield', 'Sin actividad registrada', AUDIT_SEARCH ? 'No hay actividad para "' + AUDIT_SEARCH + '".' : 'No hay actividad en este filtro.', AUDIT_SEARCH ? '<button class="btn" onclick="AUDIT_SEARCH=\'\';render()">Limpiar búsqueda</button>' : '');
  return '<div class="audit-list-card">' + filtered.map(function(l){ return renderAuditLogRow(l, alerts, sel ? sel.id : ''); }).join('') + '</div>';
}
function auditView(){
  var alerts = auditAlertPersons();
  var alertCount = ADMIN_AUDIT_LOGS.filter(function(l){ return auditIsAlert(l, alerts); }).length;
  var filtered = auditFiltered(alerts);
  var sel = auditPickSel(filtered, alerts);
  var todayLogs = ADMIN_AUDIT_LOGS.filter(auditIsToday);
  var personSet = {};
  todayLogs.forEach(function(l){ if (l.clientName) personSet[l.clientName] = 1; });
  var allPersons = {};
  ADMIN_AUDIT_LOGS.forEach(function(l){ if (l.clientName) allPersons[l.clientName] = 1; });
  var persons = Object.keys(allPersons).sort();
  var chip = function(f, label){ return '<button type="button" class="chip-filter' + (AUDIT_FILTER === f ? ' on' : '') + '" onclick="setAuditFilter(\'' + f + '\')">' + label + '</button>'; };
  var kpi = function(icon, num, cap, alertCls){
    return '<div class="kpi' + (alertCls ? ' alert' : '') + '"><div class="kpi-top"><span class="kpi-ico blue">' + ic(icon) + '</span><span class="kpi-label">' + cap + '</span></div><div class="kpi-num">' + num + '</div></div>';
  };
  return '<button type="button" class="sets-back" onclick="go(\'security\')">‹ Seguridad</button>' +
    '<div class="audit-wrap' + (AUDIT_DETAIL_OPEN ? ' detail-open' : '') + '">' +
    '<div class="audit-detail-mobile" id="auditDetailMobile">' + auditDetailHtml(sel, alerts) + '</div>' +
    '<div class="audit-main-wrap">' +
    '<div class="audit-head"><h1>Actividad</h1><div class="audit-chips">' +
      chip('today', 'Hoy') + chip('alerts', 'Alertas ' + alertCount) + chip('all', 'Todos') +
    '</div></div>' +
    '<div class="audit-kpis">' +
      kpi('visibility', todayLogs.length, 'Accesos hoy') +
      kpi('group', Object.keys(personSet).length, 'Personas') +
      kpi('warning', alertCount, 'Alertas', alertCount > 0) +
      kpi('error', '—', 'Intentos fallidos') +
    '</div>' +
    auditAlertHtml(alerts) +
    '<div class="audit-md"><div class="audit-main">' +
      '<select class="audit-person" onchange="AUDIT_PERSON=this.value;renderAuditListOnly()"><option value="">Todas las personas</option>' + persons.map(function(n){ return '<option value="' + esc(n) + '"' + (AUDIT_PERSON === n ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>' +
      '<div class="search-box">' + ic('search') + '<input type="search" autocomplete="off" placeholder="Buscar por cliente, plataforma, ciudad o IP..." value="' + esc(AUDIT_SEARCH) + '" oninput="AUDIT_SEARCH=this.value;renderAuditListOnly()"></div>' +
      '<div id="auditListWrap">' + auditListHtml(filtered, alerts, sel) + '</div>' +
      '<p style="font-size:12px;color:var(--mu);margin:10px 4px 0">Se registran ciudad (aprox. por IP) y dispositivo de cada acceso.</p>' +
    '</div>' +
    '<aside class="audit-side" id="auditSide">' + auditDetailHtml(sel, alerts) + '</aside></div>' +
    auditMapHtml(alerts) +
    '</div></div>';
}

function renderAuditListOnly(){
  var wrap = $('#auditListWrap');
  if (!wrap) return;
  var alerts = auditAlertPersons();
  var filtered = auditFiltered(alerts);
  var sel = auditPickSel(filtered, alerts);
  wrap.innerHTML = auditListHtml(filtered, alerts, sel);
  var side = $('#auditSide');
  if (side) side.innerHTML = auditDetailHtml(sel, alerts);
  var mob = $('#auditDetailMobile');
  if (mob) mob.innerHTML = auditDetailHtml(sel, alerts);
}

async function openClientAuditModal(gi){
  var g = CL[gi];
  if (!g) return;
  var logs = getClientAuditLogs(g);
  var renderModal = function(list){
    openS(
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px">' +
        '<div><h2 style="margin:0">Actividad — ' + esc(g.name) + '</h2><p>Consultas y copias de contraseñas</p></div>' +
        '<span class="live-pill">Auditoría</span>' +
      '</div>' +
      (list.length ? '<div class="audit-list-card">' + list.map(function(l){ return renderAuditLogRow(l, null, '', true); }).join('') + '</div>' : emptyState('shield', 'Sin consultas registradas', 'Este cliente no tiene consultas de contraseñas registradas.')) +
      '<div class="acts"><button class="btn g" onclick="closeS()">Cerrar</button></div>'
    );
  };
  renderModal(logs);
  var targetUid = S.portalMap && S.portalMap[g.key];
  if (targetUid && db) {
    try {
      var snap = await withTimeout(db.collection('audit_logs').where('uid', '==', targetUid).get(), 4500);
      var full = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); }).sort(function(a,b){
        return (getTsMs(b.timestamp) || b.timestampMs || 0) - (getTsMs(a.timestamp) || a.timestampMs || 0);
      });
      if (full.length) renderModal(full);
    } catch (e) {}
  }
}

function openPaymentReview(reqId){
  var report = ADMIN_REQS.find(function(r){ return r.id === reqId && r.type === 'payment'; });
  if (!report) { toast('Este reporte ya se atendió'); return; }
  buildClientList();
  var client = CL.find(function(g){ return S.portalMap && S.portalMap[g.key] === report.uid; });
  var statement = client && cliData(client);
  var balance = statement ? statement.totalPay : 0;
  var canApply = balance > 0 && Math.round(balance * 100) === Math.round(+report.amount * 100);
  var breakdown = statement ? statement.rows.filter(function(row){ return row.totalPay > 0; }).map(function(row){
    return '<div class="tt"><span>' + esc(row.svc) + '</span><b>' + money(row.totalPay) + '</b></div>';
  }).join('') : '';
  openS('<h2>Revisar pago</h2><p>' + esc(client ? client.name : report.clientName) + '</p>' +
    '<div class="tkc"><div class="tt"><span>Monto reportado</span><b>' + money(report.amount) + '</b></div>' +
    '<div class="tt"><span>Referencia</span><b>' + esc(report.reference || 'Sin referencia') + '</b></div>' +
    breakdown + '<div class="tt total"><span>Saldo actual</span><b>' + money(balance) + '</b></div></div>' +
    '<p>' + (canApply ? 'Confirma cuando hayas conciliado el pago con tu cuenta.' :
      (client ? 'El monto debe coincidir con el saldo pendiente para aplicar este reporte como pago total.' : 'El reporte no está vinculado a un portal de cliente.')) + '</p>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cerrar</button>' +
    (canApply ? '<button class="btn ok" data-report-id="' + esc(report.id) + '" onclick="confirmPaymentReview(this)">Confirmar pago total</button>' : '') + '</div>');
}

async function confirmPaymentReview(button){
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (await approvePaymentReq(button.dataset.reportId)) closeS();
  } catch (e) {
    console.error(e);
    toast('No se completó la verificación. Revisa el saldo y el estado del reporte.');
  } finally { button.disabled = false; }
}

async function approvePaymentReq(reqId){
  var r = ADMIN_REQS.find(function(x){ return x.id === reqId && x.type === 'payment'; });
  buildClientList();
  var client = r && CL.find(function(g){ return S.portalMap && S.portalMap[g.key] === r.uid; });
  var balance = client ? cliData(client).totalPay : 0;
  if (balance <= 0 || Math.round(balance * 100) !== Math.round(+r.amount * 100)) {
    toast('El reporte o el saldo cambió. Vuelve a revisar el pago.');
    return false;
  }
  var curM = mk(today()), key = client.key;
  S.accounts.forEach(function(c){
    c.users.forEach(function(u){
      if (u.name.trim().toLowerCase() === key && !u.paused) {
        var deb = getDebt(u);
        if (!Array.isArray(u.paidMonths)) u.paidMonths = [];
        deb.unpaid.forEach(function(m){ if (u.paidMonths.indexOf(m) === -1) u.paidMonths.push(m); });
        if (u.paidMonths.indexOf(curM) === -1) u.paidMonths.push(curM);
        if (u.proration && (!u.proration.targetMonth || curM >= u.proration.targetMonth)) {
          u.lastClearedProration = { month: curM, data: u.proration };
          delete u.proration;
        }
      }
    });
  });
  save();
  await db.collection('requests').doc(reqId).update({ status: 'approved', resolvedAt: Date.now() });
  await refreshClientPortalSafe(key, r.uid);
  await sendNoticeToUid(r.uid, 'Pago verificado', 'Tu pago de ' + money(r.amount) + ' fue verificado con éxito. ¡Gracias!', S.clientEmails[key]);
  sendPasslyMail('pago_recibido', S.clientEmails[key], clientMailVars(client?client.name:'', '', '', money(r.amount), 'Pago verificado'), reqId);
  toast('Pago verificado y portal actualizado');
  render();
  return true;
}
async function approveServiceReq(reqId){
  var r = ADMIN_REQS.find(function(x){ return x.id === reqId; }); if (!r) return;
  if (!r.accountId || !findAcc(r.accountId)) { toast('La cuenta solicitada ya no existe'); return; }
  PENDING_SERVICE_REQUEST_ID = reqId;
  toast('Asigna el servicio y guarda al cliente para completar la aprobación');
  showUserForm(r.accountId, '');
  var nameInput = $('#uf1'); if (nameInput) nameInput.value = r.clientName || '';
  var amtInput = $('#uf2'); if (amtInput) amtInput.value = +r.price || 0;
}
async function resolveReq(reqId, st){
  var r = ADMIN_REQS.find(function(x){return x.id === reqId;});
  await db.collection('requests').doc(reqId).update({ status: st, resolvedAt: Date.now() });
  if(r) await sendNoticeToUid(r.uid, st === 'rejected' ? 'Solicitud rechazada' : 'Solicitud actualizada', 'Tu solicitud de ' + (r.type === 'payment' ? 'pago' : r.type === 'ticket' ? 'soporte' : 'servicio') + ' fue ' + (st === 'rejected' ? 'rechazada' : 'actualizada') + '.', null);
  toast('Solicitud actualizada');
}
var PENDING_SERVICE_REQUEST_ID = null;
async function finalizeServiceRequest(reqId, key, targetUid){
  var r = ADMIN_REQS.find(function(x){return x.id === reqId;});
  if(!r) return;
  try {
    if (isRevokedPortalUid(key, targetUid || r.uid)) targetUid = '';
    var pwPublished = targetUid ? await publishPortalWithPw(key, targetUid, r.accountId) : false;
    await db.collection('requests').doc(reqId).update({status:'approved',resolvedAt:Date.now()});
    await sendNoticeToUid(r.uid, 'Servicio aprobado', 'Tu servicio ' + (r.serviceName || '') + ' fue aprobado y asignado. Ya puedes consultar tu portal.', null);
    sendPasslyMail('nuevo_servicio', (S.clientEmails||{})[key], clientMailVars(r.clientName, r.serviceName, '', r.price?money(r.price):''), reqId);
    toast(targetUid ? 'Servicio aprobado y portal sincronizado' : 'Servicio aprobado. Publica el portal del cliente cuando lo active');
    if (targetUid || r.uid) showApprovalPortalMsg({ title: 'Servicio aprobado — portal actualizado', clientName: r.clientName || '', platformName: r.serviceName || '', key: key, uid: targetUid || r.uid, platformId: r.accountId || '', withPw: pwPublished });
  } catch(e){console.error(e);toast('Servicio guardado; falta confirmar solicitud en Firebase');}
  PENDING_SERVICE_REQUEST_ID = null;
}

/* Nota: ya no se busca un portal por nombre para revincularlo;
   eso resucitaba portales de clientes dados de baja. */
/* Tras quitar un servicio de un cliente hay que actualizar su doc del
   portal de inmediato (bug 15.2.2): si no, el portal sigue mostrando
   la plataforma con sus credenciales. Si ya no le quedan servicios,
   se borra el doc del portal para que no vea nada. */
async function syncPortalAfterRemoval(key, displayName, phone){
  if (!key) return;
  try {
    buildClientList();
    var g = CL.find(function(x){ return x.name.toLowerCase() === key; });
    if (g) {
      var targetUid = (S.portalMap || {})[key] || '';
      if (targetUid && !isRevokedPortalUid(key, targetUid, phone)) await refreshClientPortalSafe(key, targetUid);
      await deleteInvitesForClient(key, true);
    } else {
      /* Ya no queda ningún servicio: purga completa, no solo el doc.
         Antes portalMap quedaba vivo y al re-registrar el mismo
         nombre/número el portal antiguo se resincronizaba. */
      await purgeClientPortal(key, displayName || key, phone || '', '', true);
    }
  } catch (e) { console.error('syncPortalAfterRemoval:', e); }
}

/* Al quitar un servicio, el cliente pudo haber copiado ya el usuario
   y la contraseña: quitarlo del portal no borra lo copiado. Conviene
   rotar la contraseña de la plataforma. */
function warnPwRotation(serviceName){
  openS('<h2>⚠️ Revisa la contraseña de ' + esc(serviceName || 'la plataforma') + '</h2>' +
    '<p>El cliente pudo haber copiado ya el usuario y la contraseña de este servicio. Quitarlo del portal no borra lo que ya copió.</p>' +
    '<p>Conviene cambiar la contraseña en ' + esc(serviceName || 'la plataforma') + ' y actualizarla en la cuenta, para que la clave vieja deje de servir.</p>' +
    '<div class="acts"><button class="btn" onclick="closeS()">Entendido</button></div>');
}

async function refreshClientPortalSafe(clientKey, clientUid, updatedAccId, newPlainPw){
  if (!clientUid || !db) return;
  if (isRevokedPortalUid(clientKey, clientUid)) return; /* UID de baja: nunca reescribir su portal */
  buildClientList();
  var g = CL.find(function(x){ return x.name.toLowerCase() === clientKey; });
  /* Guarda anti-resurrección (v15.2.2): si el cliente ya no está en
     la lista del admin, NO se crea ni se reescribe su doc del portal.
     Sin esto, un flujo viejo (aprobar una solicitud, cambiar una
     contraseña) revivía el portal de un cliente eliminado con sus
     credenciales. Al quitar un servicio la fila desaparece del doc
     reescrito porque cliData lo construye con los servicios actuales. */
  if (!g) return;
  var d = cliData(g);
  try {
    var prev = await db.collection('portal').doc(clientUid).get();
    if (prev.exists && prev.data().rows) {
      var prevRows = prev.data().rows;
      d.rows.forEach(function(row){
        if (row.paused) { row.pw = ''; row.login = ''; row.hasPw = false; return; }
        if (updatedAccId && row.cid === updatedAccId && newPlainPw) { row.pw = newPlainPw; }
        else { var match = prevRows.find(function(pr){ return pr.cid === row.cid && !pr.paused && pr.pw; }); if (match) row.pw = match.pw; }
      });
    }
    await db.collection('portal').doc(clientUid).set(Object.assign({}, stripPausedCredentials(d), { updatedAt: Date.now() }));
  } catch (e) { console.error(e); }
}

/* =========================================================
   LÓGICA ADMIN (FACTURACIÓN, CUENTAS, CLIENTES, BÓVEDA)
   ========================================================= */
function getDebt(u){
  var t = today(), curM = mk(t), start = u.startMonth || curM;
  var paid = Array.isArray(u.paidMonths) ? u.paidMonths : (u.paidFor ? [u.paidFor] : []);
  if (u.paused) return { paused: true, unpaid: [], count: 0, debt: 0, isCurPaid: paid.indexOf(curM) !== -1, nextD: null, paidMonths: paid };
  var effEndM = curM;
  var cancelPast = false;
  if (u.cancelScheduled && u.cancelEffectiveDate) {
    var effDt = parseFechaLocal(u.cancelEffectiveDate);
    if (effDt && t > effDt) {
      effEndM = mk(effDt);
      cancelPast = true;
    }
  }
  var list = getMonthList(start, effEndM), unpaid = [];
  list.forEach(function(m){ if (paid.indexOf(m) === -1) { if (m < curM) unpaid.push(m); else if (m === curM && t.getDate() > (u.day || 1)) unpaid.push(m); } });
  var isCurPaid = cancelPast ? true : (paid.indexOf(curM) !== -1);
  var targetM = isCurPaid ? (function(){ var p = curM.split('-').map(Number), y = p[0], m = p[1] + 1; if (m > 12) { m = 1; y++; } return y + '-' + (m < 10 ? '0' : '') + m; })() : curM;
  var pTarget = targetM.split('-').map(Number);
  return { paused: false, unpaid: unpaid, count: unpaid.length, debt: unpaid.length * (+u.amount || 0), isCurPaid: isCurPaid, nextD: dueDate(pTarget[0], pTarget[1] - 1, u.day || 1), paidMonths: paid };
}

function getBillingInfo(u){
  var deb = getDebt(u), t = today(), curM = mk(t), amt = +u.amount || 0;
  if (u.paused) return { deb: deb, pastMonths: [], pastDebt: 0, curDue: 0, prorationDue: 0, prorationScheduled: 0, prorationDays: 0, totalPay: 0, statusText: 'Servicio pausado', shortStatus: 'Pausado', badgeCls: 'warn', nextCycleText: 'Pausado', nextDueISO: '', isUpToDate: true };
  var pastMonths = deb.unpaid.filter(function(m){ return m < curM; }), pastDebt = pastMonths.length * amt, curDue = deb.isCurPaid ? 0 : amt;
  var hasPror = !!(u.proration && +u.proration.amount > 0);
  var prorAmt = hasPror ? (Math.round((+u.proration.amount) * 100) / 100) : 0;
  var prorDays = hasPror ? (+u.proration.days || 0) : 0;
  var prorDue = 0, prorScheduled = 0;
  if (hasPror) {
    if (!deb.isCurPaid || (u.proration.targetMonth && curM >= u.proration.targetMonth && deb.paidMonths.indexOf(u.proration.targetMonth) === -1)) {
      prorDue = prorAmt;
    } else {
      prorScheduled = prorAmt;
    }
  }
  var totalPay = Math.round((pastDebt + curDue + prorDue) * 100) / 100;
  var nextDateStr = deb.nextD ? fmt(deb.nextD) : '', nextDueISO = deb.nextD ? toISODate(deb.nextD) : '', diff = deb.nextD ? Math.round((deb.nextD - t) / 864e5) : 0;
  var statusText = '', shortStatus = '', badgeCls = 'ok';
  if (deb.isCurPaid && pastMonths.length === 0 && prorDue === 0) {
    statusText = 'Al corriente — Siguiente ciclo: ' + nextDateStr;
    if (prorScheduled > 0) statusText += ' (incl. prorrateo +' + money(prorScheduled) + ')';
    shortStatus = 'Próx. ' + nextDateStr;
    badgeCls = 'ok';
  } else if (pastMonths.length > 0 && curDue > 0) {
    statusText = 'Adeudo anterior (' + pastMonths.map(monthLabel).join(', ') + ') + Ciclo actual';
    shortStatus = 'Debe ' + (pastMonths.length + 1) + ' m';
    badgeCls = 'bad';
  } else if (pastMonths.length > 0) {
    statusText = 'Adeudo anterior (' + pastMonths.map(monthLabel).join(', ') + ')';
    shortStatus = 'Debe ' + pastMonths.length + ' m';
    badgeCls = 'bad';
  } else {
    if (diff < 0) { statusText = 'Ciclo actual vencido (corte ' + nextDateStr + ')'; shortStatus = 'Vencido'; badgeCls = 'bad'; }
    else if (diff === 0) { statusText = 'Fecha de pago hoy (' + nextDateStr + ')'; shortStatus = 'Cobra hoy'; badgeCls = 'warn'; }
    else { statusText = 'Siguiente ciclo: ' + nextDateStr + ' (en ' + diff + ' días)'; shortStatus = 'Corte ' + nextDateStr; badgeCls = diff <= 3 ? 'warn' : ''; }
    if (prorDue > 0) statusText += ' + Prorrateo (' + money(prorDue) + ')';
  }
  if (u.cancelScheduled) {
    var effDt = u.cancelEffectiveDate ? parseFechaLocal(u.cancelEffectiveDate) : null;
    statusText = 'Baja programada al corte (' + (effDt ? fmt(effDt) : (u.cancelEffectiveDate || nextDateStr)) + ')';
    shortStatus = 'Baja al corte';
    badgeCls = 'warn';
  }
  return { deb: deb, pastMonths: pastMonths, pastDebt: pastDebt, curDue: curDue, prorationDue: prorDue, prorationScheduled: prorScheduled, prorationDays: prorDays, totalPay: totalPay, statusText: statusText, shortStatus: shortStatus, badgeCls: badgeCls, nextCycleText: nextDateStr, nextDueISO: nextDueISO, isUpToDate: (totalPay === 0) };
}

function userChip(deb, u){
  if (u.paused) return '<span class="chip warn">Pausado</span>';
  if (u.cancelScheduled) return '<span class="chip warn">Baja al corte</span>';
  if (deb.count > 0) return '<span class="chip bad">Debe ' + deb.count + 'm</span>';
  if (deb.isCurPaid) return '<span class="chip ok">Al corriente</span>';
  var diff = Math.round((deb.nextD - today()) / 864e5);
  return diff === 0 ? '<span class="chip warn">Cobra hoy</span>' : '<span class="chip ' + (diff <= 3 ? 'warn' : '') + '">En ' + diff + ' d</span>';
}

function allUsers(){ var a = []; (S.accounts || []).forEach(function(c){ (c.users || []).forEach(function(u){ a.push({ c: c, u: u, deb: getDebt(u) }); }); }); return a; }

function urow(x, acc){
  var c = x.c, u = x.u, deb = x.deb, sub = [];
  if (acc) sub.push('<span>' + esc(c.name) + '</span>');
  sub.push('<span>' + money(u.amount) + '</span>');
  if (u.proration && +u.proration.amount > 0) sub.push('<span style="color:var(--primary);font-weight:700">+Prorrateo ' + money(u.proration.amount) + '</span>');
  if (u.pfl) sub.push('<span>' + esc(u.pfl) + (u.pin ? ' PIN ' + esc(u.pin) : '') + '</span>');
  if (deb.count > 0) sub.push('<span style="color:var(--bad);font-weight:600">Adeudo: ' + deb.unpaid.map(monthLabel).join(', ') + '</span>');
  else if (!u.paused && deb.nextD) sub.push('<span>' + (deb.isCurPaid ? 'Próximo ' : 'Corte ') + fmt(deb.nextD) + '</span>');
  return '<div class="row ' + (u.paused ? 'paused' : '') + '">' + (acc ? badge(c, 1) : '') +
    '<div class="grow" role="button" tabindex="0" onclick="editUser(\'' + c.id + '\',\'' + u.id + '\')"><b>' + esc(u.name) + '</b><small>' + sub.join('') + '</small></div>' +
    '<div class="row-actions">' + userChip(deb, u) +
      '<button class="mini ' + (deb.count > 0 ? 'bad' : 'primary') + '" onclick="quickPay(\'' + c.id + '\',\'' + u.id + '\')">' + (deb.count > 0 ? 'Cobrar 1m' : (deb.isCurPaid ? 'Deshacer' : 'Ya pagó')) + '</button>' +
      '<button class="mini d" onclick="quickDelUser(this,\'' + c.id + '\',\'' + u.id + '\')">'+ic('delete', 'font-size:14px')+'</button>' +
    '</div></div>';
}

function quickPay(cid, uid){
  vib(40);
  var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === uid; })[0], deb = getDebt(u);
  if (!Array.isArray(u.paidMonths)) u.paidMonths = u.paidFor ? [u.paidFor] : [];
  if (deb.count > 0) {
    var mToPay = deb.unpaid[0];
    u.paidMonths.push(mToPay);
    if (u.proration && (!u.proration.targetMonth || mToPay >= u.proration.targetMonth)) {
      u.lastClearedProration = { month: mToPay, data: u.proration };
      delete u.proration;
    }
    toast('Cobrado mes de ' + monthLabelFull(mToPay));
  } else if (deb.isCurPaid) {
    var popped = u.paidMonths.pop();
    if (u.lastClearedProration && u.lastClearedProration.month === popped) {
      u.proration = u.lastClearedProration.data;
      delete u.lastClearedProration;
    }
    toast('Se deshizo el último pago');
  } else {
    var curM = mk(today());
    if (u.paidMonths.indexOf(curM) === -1) u.paidMonths.push(curM);
    if (u.proration && (!u.proration.targetMonth || curM >= u.proration.targetMonth)) {
      u.lastClearedProration = { month: curM, data: u.proration };
      delete u.proration;
    }
    toast('Mes corriente marcado como pagado');
  }
  save();
  var key = u.name.trim().toLowerCase(), targetUid = (S.portalMap || {})[key];
  if (targetUid) refreshClientPortalSafe(key, targetUid);
  render();
}

function quickDelUser(btn, cid, uid){
  vib(50);
  if (!btn.dataset.s) { btn.dataset.s = "1"; btn.innerHTML = ''+ic('check', 'font-size:14px')+''; toast('Toca otra vez para eliminar'); setTimeout(function(){ btn.dataset.s = ''; btn.innerHTML = ''+ic('delete', 'font-size:14px')+''; }, 3000); return; }
  delUser(cid, uid);
}

/* REGISTRO VISUAL DE CLIENTES (PASO 1: TARJETAS DE CUENTA CON OCUPACIÓN) */
function openQuickAddClient(){
  if (!S.accounts.length) { toast('Primero crea una cuenta'); editAcc(''); return; }
  var cards = S.accounts.map(function(c){
    var used = c.users ? c.users.length : 0;
    var slots = c.slots || 4;
    var free = slots - used;
    var pct = Math.min(100, Math.round((used / slots) * 100));
    var suggested = +c.catalogPrice || (c.cost ? Math.ceil((+c.cost || 0) / slots) : 0);
    return '<button type="button" class="acc-pick-card" onclick="showUserForm(\'' + c.id + '\',\'\')">' +
      badge(c) +
      '<div style="flex:1;min-width:0">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
          '<b style="font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(c.name) + '</b>' +
          '<span class="chip ' + (free > 0 ? 'ok' : 'warn') + '">' + (free > 0 ? (free + (free === 1 ? ' libre' : ' libres')) : 'Llena') + '</span>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--mu);margin-top:2px">' + used + '/' + slots + ' perfiles' + (suggested ? ' • Sugerido: ' + money(suggested) + '/mes' : '') + '</div>' +
        '<div class="prog-bar"><span style="width:' + pct + '%"></span></div>' +
      '</div>' +
      ''+ic('chevron_right', 'color:var(--mu);font-size:18px')+'' +
    '</button>';
  }).join('');

  openS(
    '<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">' +
      '<div class="kpi-ico blue">'+ic('person_add')+'</div>' +
      '<div><h2 style="margin:0">Asignar cliente a cuenta</h2><p>Selecciona la plataforma donde ocupará un lugar</p></div>' +
    '</div>' +
    '<div style="margin-top:14px">' + cards + '</div>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button></div>'
  );
}

function collectionsInbox(users, date){
  var reports = ADMIN_REQS.filter(function(r){ return r.type === 'payment'; });
  var due = users.filter(function(x){
    if (x.u.paused) return false;
    return x.deb.debt > 0 || (!x.deb.isCurPaid && x.deb.nextD && Math.round((x.deb.nextD - date) / 864e5) <= 5);
  }).sort(function(a,b){ return Number(b.deb.debt > 0) - Number(a.deb.debt > 0) || a.deb.nextD - b.deb.nextD; });
  return '<section class="card collection-inbox" aria-labelledby="collections-title">' +
    '<h2 id="collections-title">Cobranza de hoy</h2>' +
    '<div class="collection-columns"><section><h3>Pagos por revisar (' + reports.length + ')</h3>' +
    (reports.length ? reports.slice(0, 3).map(function(r){
      return '<div class="collection-item"><div><b>' + esc(r.clientName) + '</b><small>' + money(r.amount) + ' · ' + esc(r.method || 'Pago reportado') + '</small></div>' +
        '<button class="mini primary" data-report-id="' + esc(r.id) + '" onclick="openPaymentReview(this.dataset.reportId)" aria-label="Revisar pago de ' + esc(r.clientName) + '">Revisar</button></div>';
    }).join('') : '<p>Estás al día con los reportes.</p>') +
    (reports.length > 3 ? '<button class="mini" style="margin-top:10px" onclick="go(\'reqs\')">Ver solicitudes</button>' : '') +
    '</section><section><h3>Cobros vencidos y próximos (' + due.length + ')</h3>' +
    (due.length ? due.slice(0, 3).map(function(x){
      return '<div class="collection-item"><div><b>' + esc(x.u.name) + '</b><small>' + esc(x.c.name) + ' · ' +
        (x.deb.debt > 0 ? 'Vencido ' + money(x.deb.debt) : 'Corte ' + esc(fmt(x.deb.nextD)) + ' · ' + money(x.u.amount)) + '</small></div>' +
        '<button class="mini" data-account-id="' + esc(x.c.id) + '" data-user-id="' + esc(x.u.id) + '" onclick="ticketCliFor(this.dataset.accountId,this.dataset.userId)">Estado de cuenta</button></div>';
    }).join('') : '<p>Sin cortes pendientes en los próximos cinco días.</p>') +
    (due.length > 3 ? '<button class="mini" style="margin-top:10px" onclick="go(\'clients\')">Ver clientes</button>' : '') + '</section></div></section>';
}

function home(){
  buildClientList();
  var us = allUsers(), totMonth = 0, gotMonth = 0, totalDebt = 0, upcomingCount = 0, t = today();
  us.forEach(function(x){
    var u = x.u, deb = x.deb;
    if (!u.paused) {
      totMonth += +u.amount || 0;
      if (!deb.isCurPaid && deb.nextD) {
        var diff = Math.round((deb.nextD - t) / 864e5);
        if (diff >= 0 && diff <= 5) upcomingCount++;
      }
    }
    if (deb.isCurPaid) gotMonth += +u.amount || 0;
    totalDebt += deb.debt;
  });

  var totalPendingReqs = getTotalPendingReqsCount();
  var reqAlertHtml = '';
  if (totalPendingReqs) {
    reqAlertHtml = '<div class="banner-info" style="justify-content:space-between;align-items:center">' +
      '<div><b>Tienes ' + totalPendingReqs + ' solicitud(es) pendiente(s)</b><br><span style="font-weight:400">Revisa altas con prorrateo, bajas programadas y pagos reportados.</span></div>' +
      '<button class="mini primary" onclick="go(\'reqs\')">Revisar →</button>' +
    '</div>';
  }
  var actHtml = RECENT_ACTIVATIONS.map(function(a){
    return '<div class="banner-ok"><div><b>'+ic('verified', 'font-size:14px')+' ' + esc(a.name) + ' activó su portal</b><br><span style="font-weight:400">' + esc(a.email) + ' • ' + fmtDT(a.at) + '</span></div><button class="mini ok" onclick="dismissActivation(\'' + a.id + '\')">OK</button></div>';
  }).join('');

  var firstName = adminDisplayName().split(' ')[0];
  var h =
    '<div class="page-head">' +
      '<div><h1>' + greetingTime() + ', ' + esc(firstName) + ' 👋</h1><p>Aquí tienes el resumen de tus suscripciones en Passly.</p></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button class="btn" onclick="editAcc(\'\')">'+ic('add')+' Cuenta</button>' +
        '<button class="btn g" onclick="openQuickAddClient()">'+ic('person_add')+' Cliente</button>' +
      '</div>' +
    '</div>' +
    collectionsInbox(us, t) + actHtml + reqAlertHtml;

  if (!S.accounts.length) {
    return h + emptyState('dataset', 'Aún no tienes cuentas', 'Agrega tu primera cuenta para empezar a cobrar.', '<button class="btn" onclick="editAcc(\'\')">' + ic('add') + ' Crear primera cuenta</button>');
  }

  h +=
    '<div class="kpi-grid-4">' +
      '<div class="kpi-card highlight">' +
        '<div class="kpi-top"><div class="kpi-ico blue">'+ic('account_balance_wallet')+'</div><span class="kpi-label">Cobrado del mes</span></div>' +
        '<div class="kpi-val">' + money(gotMonth) + '</div>' +
        '<div class="kpi-sub">Meta mes: ' + money(totMonth) + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-top"><div class="kpi-ico blue">'+ic('group')+'</div><span class="kpi-label">Clientes activos</span></div>' +
        '<div class="kpi-val">' + realClientsCount() + '</div>' +
        '<div class="kpi-sub">En ' + S.accounts.length + (S.accounts.length === 1 ? ' cuenta' : ' cuentas') + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-top"><div class="kpi-ico purple">'+ic('event_busy')+'</div><span class="kpi-label">Adeudo vencido</span></div>' +
        '<div class="kpi-val" style="color:' + (totalDebt > 0 ? 'var(--bad)' : 'var(--tx)') + '">' + money(totalDebt) + '</div>' +
        '<div class="kpi-sub">' + (totalDebt > 0 ? 'Meses anteriores' : 'Sin atrasos') + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-top"><div class="kpi-ico green">'+ic('autorenew')+'</div><span class="kpi-label">Cortes próximos</span></div>' +
        '<div class="kpi-val">' + upcomingCount + '</div>' +
        '<div class="kpi-sub">En los próximos 5 días</div>' +
      '</div>' +
    '</div>' +
    ownBlock(totMonth) +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:18px 0 12px">' +
      '<h2 style="margin:0">'+ic('calendar_today', 'color:var(--primary)')+' Cobros y vencimientos</h2>' +
      '<div class="search-box" style="margin:0;min-width:220px;flex:1;max-width:300px">'+ic('search')+'<input type="search" autocomplete="off" placeholder="Filtrar cobros..." value="' + esc(HOME_SEARCH) + '" oninput="HOME_SEARCH=this.value;render()"></div>' +
    '</div>';

  if (!us.length) return h + emptyState('group', 'Sin perfiles todavía', 'Agrega perfiles a tus cuentas para verlos aquí.', '<button class="btn" onclick="go(\'accts\')">' + ic('dataset') + ' Ir a cuentas</button>');
  var q = (HOME_SEARCH || '').trim().toLowerCase();
  var filteredUs = !q ? us : us.filter(function(x){
    return x.u.name.toLowerCase().indexOf(q) !== -1 || x.c.name.toLowerCase().indexOf(q) !== -1;
  });
  filteredUs.sort(function(a,b){ if (b.deb.count !== a.deb.count) return b.deb.count - a.deb.count; return (a.deb.nextD || 0) - (b.deb.nextD || 0); });
  if (!filteredUs.length) return h + emptyState('search', 'Sin cobros que coincidan', 'No hay cobros que coincidan con "' + HOME_SEARCH + '".', '<button class="btn" onclick="HOME_SEARCH=\'\';render()">Limpiar búsqueda</button>');
  return h + '<div id="homeChargesWrap">' + filteredUs.map(function(x){ return urow(x, true); }).join('') + '</div>';
}

function accts(){
  var h = '<div class="page-head"><div><h1>Cuentas</h1><p>Administra tus plataformas, lugares disponibles y accesos</p></div>' +
    '<div style="display:flex;gap:8px"><button class="btn" onclick="editAcc(\'\')">'+ic('add')+' Nueva cuenta</button></div></div>';
  if (!S.accounts.length) return h + emptyState('dataset', 'No tienes cuentas todavía', 'Crea una cuenta para agregar perfiles y cobros.', '<button class="btn" onclick="editAcc(\'\')">' + ic('add') + ' Crear cuenta</button>');
  return h + S.accounts.map(function(c){
    var t = 0; c.users.forEach(function(u){ if (!u.paused) t += +u.amount || 0; });
    var exp = !!ACC_EXP[c.id], tab = ACC_TAB[c.id] || 'users', inner = '';
    if (exp) {
      inner = '<div class="subtabs"><button class="subtab ' + (tab === 'users' ? 'on' : '') + '" onclick="setAccTab(\'' + c.id + '\',\'users\')">'+ic('group', 'font-size:14px')+' Perfiles (' + c.users.length + ')</button><button class="subtab ' + (tab === 'pay' ? 'on' : '') + '" onclick="setAccTab(\'' + c.id + '\',\'pay\')">'+ic('credit_card', 'font-size:14px')+' Facturación</button><button class="subtab ' + (tab === 'cred' ? 'on' : '') + '" onclick="setAccTab(\'' + c.id + '\',\'cred\')">'+ic('key', 'font-size:14px')+' Accesos</button></div>';
      if (tab === 'users') {
        inner += c.users.map(function(u){ return urow({ c: c, u: u, deb: getDebt(u) }, false); }).join('') + (c.users.length < (c.slots || 4) ? '<button class="add" onclick="editUser(\'' + c.id + '\',\'\')">'+ic('person_add')+' Agregar perfil / usuario</button>' : '');
      } else if (tab === 'pay') {
        inner += '<div class="strip" style="grid-template-columns:1fr 1fr;margin-bottom:10px"><div><b>' + money(c.cost) + '</b><small>Mi costo al mes</small></div><div><b style="color:var(--ok)">' + money(t - (+c.cost || 0)) + '</b><small>Ganancia neta</small></div></div>' + orow(c, false);
      } else if (tab === 'cred') {
        inner += (c.mode === 'fam' ? '<div style="padding:12px;text-align:center;color:var(--mu);font-size:13px">Esta cuenta es <b>Grupo familiar</b>.</div>' : cinfo(c)) +
          '<div class="grid-2" style="margin-top:8px"><button class="btn g" onclick="pwdNotice(\'' + c.id + '\')">'+ic('content_copy')+' Texto clave</button><button class="btn" onclick="openSendNotice(\'acc\',\'' + c.id + '\')">'+ic('campaign')+' Enviar aviso</button></div>';
      }
    }
    return '<div class="card"><div class="card-header">' + badge(c) + '<div class="grow" role="button" tabindex="0" onclick="toggleAcc(\'' + c.id + '\')"><b>' + esc(c.name) + '</b><small><span>' + c.users.length + '/' + (c.slots || 4) + ' perfiles</span><span>' + money(t) + ' al mes</span></small></div><button class="mini" onclick="editAcc(\'' + c.id + '\')">Editar</button><button class="mini d" onclick="quickDelAcc(this,\'' + c.id + '\')">Eliminar</button><button class="mini" style="width:34px;height:34px;padding:0" onclick="toggleAcc(\'' + c.id + '\')">' + ic(exp ? 'expand_less' : 'expand_more') + '</button></div>' + inner + '</div>';
  }).join('');
}

function toggleAcc(cid){ ACC_EXP[cid] = !ACC_EXP[cid]; if (!ACC_TAB[cid]) ACC_TAB[cid] = 'users'; render(); }
function setAccTab(cid, tab){ ACC_EXP[cid] = true; ACC_TAB[cid] = tab; render(); }
function quickDelAcc(btn, cid){
  vib(50);
  if (!btn.dataset.s) { btn.dataset.s = "1"; btn.textContent = '¿Eliminar?'; setTimeout(function(){ btn.dataset.s = ''; btn.textContent = 'Eliminar'; }, 3500); return; }
  var acc = findAcc(cid);
  var affected = (acc && acc.users) ? acc.users.map(function(u){ return { key: u.name.trim().toLowerCase(), name: u.name.trim(), phone: u.phone || '' }; }) : [];
  var accName = acc ? acc.name : '';
  S.accounts = S.accounts.filter(function(c){ return c.id !== cid; });
  save(); render(); toast('Cuenta eliminada');
  /* Bug 15.2.2: al borrar una cuenta, todos sus usuarios pierden el
     servicio: hay que actualizar sus portales igual que al quitar
     un servicio uno por uno. */
  affected.forEach(function(a){ syncPortalAfterRemoval(a.key, a.name, a.phone); });
  if (affected.length) warnPwRotation(accName);
}

function render(){
  try {
    document.body.className = 'admin-mode';
    document.body.style.paddingBottom = '';
    var nav = $('#mainNav'); if (nav) nav.style.display = 'flex';
    var views = { home: home, reqs: reqsView, accts: accts, clients: clients, audit: auditView, sets: sets, profile: profileView, security: securityView };
    var viewHtml = (views[view] || home)();
    var reqCount = getTotalPendingReqsCount();
    var admName = adminDisplayName();

    var sidebarHtml =
      '<aside class="sidebar">' +
        '<div>' +
          '<div class="sb-brand"><img src="logo.png" alt="Passly" onerror="this.style.display=\'none\'"><b>Passly</b></div>' +
          '<div class="sb-nav">' +
            '<button class="sb-item ' + (view === 'home' ? 'on' : '') + '" onclick="go(\'home\')"><span class="sb-item-left">'+ic('home')+' Inicio</span></button>' +
            '<button class="sb-item ' + (view === 'reqs' ? 'on' : '') + '" onclick="go(\'reqs\')"><span class="sb-item-left">'+ic('notifications_active')+' Solicitudes</span>' + (reqCount ? '<span class="sb-pill-cnt">' + reqCount + '</span>' : '') + '</button>' +
            '<button class="sb-item ' + (view === 'accts' ? 'on' : '') + '" onclick="go(\'accts\')"><span class="sb-item-left">'+ic('dataset')+' Cuentas</span></button>' +
            '<button class="sb-item ' + (view === 'clients' ? 'on' : '') + '" onclick="go(\'clients\')"><span class="sb-item-left">'+ic('group')+' Clientes</span></button>' +
            '<button class="sb-item ' + ((view === 'security' || view === 'audit') ? 'on' : '') + '" onclick="go(\'security\')"><span class="sb-item-left">'+ic('shield')+' Seguridad</span>' + (ADMIN_AUDIT_LOGS.length ? '<span class="sb-pill-cnt">' + ADMIN_AUDIT_LOGS.length + '</span>' : '') + '</button>' +
            '<button class="sb-item ' + (view === 'sets' ? 'on' : '') + '" onclick="go(\'sets\')"><span class="sb-item-left">'+ic('settings')+' Ajustes</span></button>' +
          '</div>' +
        '</div>' +
        '<div class="sb-foot">' +
          '<button class="sb-item" style="color:var(--bad)" onclick="doLogout()"><span class="sb-item-left">'+ic('logout')+' Cerrar sesión</span></button>' +
        '</div>' +
      '</aside>';

    var topbarHtml =
      '<header class="topbar">' +
        '<div class="tb-brand-mob"><img src="logo.png" alt="Passly" onerror="this.style.display=\'none\'"><b>Passly</b></div>' +
        '<div class="tb-search">'+ic('search')+'<input type="search" autocomplete="off" placeholder="Buscar clientes o servicios..." value="' + esc(CLI_SEARCH) + '" oninput="CLI_SEARCH=this.value;if(view!==\'clients\'){view=\'clients\';render();}else{renderClientsListOnly();}"></div>' +
        '<div class="tb-right">' + demoTopHtml() +
          '<button class="icon-circle" type="button" title="Cambiar tema" aria-label="Cambiar tema" onclick="cycleQuickTheme()">'+ic('contrast', 'font-size:18px')+'</button>' +
          '<button class="icon-circle' + ((view === 'security' || view === 'audit') ? ' on' : '') + '" type="button" title="Seguridad" aria-label="Seguridad" onclick="go(\'security\')">'+ic('shield', 'font-size:18px')+'</button>' +
          '<button class="icon-circle" type="button" title="Solicitudes" onclick="go(\'reqs\')">' +
            ''+ic('notifications', 'font-size:18px')+'' +
            (reqCount ? '<span class="dot"></span>' : '') +
          '</button>' +
          '<button class="user-pill" type="button" title="Mi perfil" onclick="go(\'profile\')">' +
            adminAvatarHtml('') +
            '<span class="user-pill-txt"><b>' + esc(admName) + '</b><small>Perfil</small></span>' +
          '</button>' +
        '</div>' +
      '</header>';

    $('#app').innerHTML =
      '<div class="app-shell">' +
        sidebarHtml +
        '<div class="workspace">' +
          topbarHtml +
          '<div class="content-area">' + viewHtml + '</div>' +
        '</div>' +
      '</div>';

    ['home','reqs','accts','clients','sets'].forEach(function(k, idx){
      var btn = $('#n' + (idx + 1));
      if (btn) btn.className = 'nav-btn' + (view === k ? ' on' : '');
    });
    var dot = $('#reqDot'); if (dot) dot.style.display = reqCount ? 'block' : 'none';
    if (view === 'audit') setTimeout(initAuditMap, 0);
  } catch (err) {
    console.error('Render error:', err);
    $('#app').innerHTML = '<div class="content-area"><div class="card" style="text-align:center"><h2>Error al mostrar datos</h2><p>' + esc(err.message) + '</p><button class="btn" style="margin-top:16px" onclick="localStorage.removeItem(KEY);location.reload()">Restablecer vista local</button></div></div>';
  }
}
function go(v){ view = v; render(); window.scrollTo(0,0); }
var __sheetReturnFocus = null;
function openS(h){ __sheetReturnFocus = document.activeElement; $('#sheet').innerHTML = '<div class="bk" onclick="closeS()"></div><div class="pan" role="dialog" aria-modal="true" tabindex="-1">' + h + '</div>'; $('#sheet').className = 'on'; var pan = $('#sheet .pan'); var f = pan ? pan.querySelector('input,select,textarea,button,a[href],[tabindex]') : null; (f || pan).focus(); }
function closeS(){ $('#sheet').className = ''; $('#sheet').innerHTML = ''; if (vaultTimer) clearInterval(vaultTimer); PENDING_SUB_REQUEST_ID = null; PENDING_SUB_PRORRATEO = null; if (__sheetReturnFocus && __sheetReturnFocus.focus) __sheetReturnFocus.focus(); __sheetReturnFocus = null; }
/* Teclado (Fase 7): Escape cierra hoja/modal de acceso; Enter/Espacio activa
   filas con role="button" (no nativas). Solo presentación. */
document.addEventListener('keydown', function(e){
  if (e.key === 'Escape') {
    if ($('#sheet') && $('#sheet').className === 'on') { closeS(); return; }
    if (typeof closeAuthModal === 'function' && document.querySelector('.auth-overlay')) closeAuthModal();
    return;
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.getAttribute && e.target.getAttribute('role') === 'button' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'A') {
    e.preventDefault(); e.target.click();
  }
});
function findAcc(id){ return S.accounts.filter(function(c){ return c.id === id; })[0]; }

function editAcc(id){
  var c = findAcc(id), fam = c && c.mode === 'fam'; SEL = c && c.logo || '';
  openS('<h2>' + (c ? 'Editar cuenta' : 'Nueva cuenta') + '</h2>' +
    '<label>Nombre de la cuenta</label><input id="f1" value="' + esc(c ? c.name : '') + '" placeholder="Ej. Netflix 4K">' +
    '<label>Plataforma / Icono</label>' + platPicker() +
    '<label>Modo de acceso</label><select id="f12" onchange="modeSw()"><option value="cred"' + (fam ? '' : ' selected') + '>Con correo y contraseña</option><option value="fam"' + (fam ? ' selected' : '') + '>Grupo familiar</option></select>' +
    '<div id="cred"' + (fam ? ' style="display:none"' : '') + '>' +
      '<label>Correo o usuario maestro</label><input id="f4" autocapitalize="none" value="' + esc(c && c.login || '') + '">' +
      '<label>Contraseña de la cuenta</label><div class="inp-eye"><input id="f5" type="password" autocomplete="off" placeholder="' + (c && c.pw ? 'Guardada. Escribe para cambiarla' : 'Se almacena cifrada') + '"><button class="eye-btn" type="button" aria-label="Mostrar u ocultar contraseña" onclick="toggleInp(\'f5\', this)">'+ic('visibility', 'font-size:18px')+'</button>' + (c && c.pw ? '<button class="mini" type="button" onclick="showPw(\'' + id + '\')">Ver guardada</button>' : '') + '</div>' +
    '</div>' +
    '<div class="grid-2"><div><label>Costo mensual</label><input id="f6" type="number" inputmode="decimal" value="' + (c && c.cost || '') + '"></div><div><label>Día de corte (1-31)</label><input id="f7" type="number" inputmode="numeric" min="1" max="31" value="' + (c && c.payDay || '') + '"></div></div>' +
    '<div class="grid-2"><div><label>Límite de perfiles</label><input id="f9" type="number" inputmode="numeric" min="1" max="10" value="' + (c && c.slots || 4) + '"></div><div><label>Precio catálogo (por perfil)</label><input id="fCatPrice" type="number" inputmode="decimal" value="' + (c && c.catalogPrice || '') + '" placeholder="Ej. 85"></div></div>' +
    '<label class="chk"><input type="checkbox" id="fShowCat"' + (c && c.hideCatalog ? '' : ' checked') + '> Mostrar en catálogo de clientes si hay lugares libres</label>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="saveAcc(\'' + id + '\')">Guardar</button></div>');
}
function saveAcc(id){
  var v = { name: $('#f1').value.trim() || 'Cuenta', login: $('#f4') ? $('#f4').value.trim() : '', pw: $('#f12').value === 'fam' ? '' : ($('#f5') ? $('#f5').value : ''), cost: parseFloat($('#f6').value) || 0, payDay: Math.min(31, Math.max(0, parseInt($('#f7').value) || 0)), slots: Math.min(10, Math.max(1, parseInt($('#f9').value) || 4)), catalogPrice: parseFloat($('#fCatPrice').value) || 0, hideCatalog: !$('#fShowCat').checked, mode: $('#f12').value, logo: SEL };
  function done(p){
    var c = findAcc(id), isEdit = !!c;
    if (!c) { c = { id: uid(), users: [] }; S.accounts.push(c); }
    Object.assign(c, { name: v.name, login: v.login, cost: v.cost, payDay: v.payDay, slots: v.slots, catalogPrice: v.catalogPrice, hideCatalog: v.hideCatalog, mode: v.mode, logo: v.logo });
    if (p) c.pw = p;
    save(); closeS(); render(); toast('Cuenta guardada');
    if (isEdit && v.pw && c.users && c.users.length) {
      var notified = 0;
      c.users.forEach(function(u){
        if (u.paused) return;
        var k = u.name.trim().toLowerCase(), uUid = S.portalMap[k];
        if (uUid) {
          notified++;
          refreshClientPortalSafe(k, uUid, c.id, v.pw);
          sendNoticeToUid(uUid, 'Nueva contraseña — ' + c.name, 'Se actualizó la contraseña de ' + c.name + '. Ya puedes verla en tu pestaña de Inicio.', S.clientEmails[k]);
          sendPasslyMail('cambio_clave', S.clientEmails[k], clientMailVars(u.name, c.name), c.id+':'+k+':'+new Date().toISOString().slice(0,10)+':'+Date.now());
        }
      });
      if (notified) toast('Aviso automático enviado a portales activos');
    }
  }
  if (v.pw) withKey(function(){ enc(v.pw).then(done); }); else done(null);
}

function editUser(cid, id){ if (id) showUserSummary(cid, id); else showUserForm(cid, ''); }
function showUserSummary(cid, id){
  var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === id; })[0], deb = getDebt(u);
  var prorRow = (u.proration && +u.proration.amount > 0)
    ? '<div class="tt"><span>Prorrateo pendiente</span><b style="color:var(--primary)">+' + money(u.proration.amount) + (u.proration.days ? ' (' + u.proration.days + 'd)' : '') + '</b></div>'
    : '';
  var cancelRow = u.cancelScheduled
    ? '<div class="tt"><span>Renovación</span><b style="color:var(--warn)">Baja al corte (' + esc(u.cancelEffectiveDate || '-') + ')</b></div>'
    : '';
  openS('<div style="text-align:center;margin:10px 0 20px"><h2 style="margin:0;font-size:24px">' + esc(u.name) + '</h2><p style="margin-top:4px">' + (u.pfl ? 'Perfil: ' + esc(u.pfl) : 'Sin perfil') + (u.pin ? ' (PIN ' + esc(u.pin) + ')' : '') + '</p></div>' +
  '<div class="card"><div class="tt"><span>Monto mensual</span><b>' + money(u.amount) + '</b></div>' + prorRow + '<div class="tt"><span>Día de cobro</span><b>Día ' + u.day + '</b></div>' + cancelRow + '<div class="tt"><span>Estado</span><b style="color:' + (deb.count > 0 ? 'var(--bad)' : 'var(--ok)') + '">' + (deb.count > 0 ? 'Debe ' + deb.count + ' meses' : 'Al corriente') + '</b></div></div>' +
  '<button class="btn g" style="width:100%;margin-bottom:12px" onclick="showUserForm(\'' + cid + '\',\'' + id + '\')">'+ic('edit')+' Editar servicio / perfil</button>' +
  '<div style="display:flex;gap:8px;flex-direction:column"><button class="btn" style="justify-content:flex-start" onclick="ticket(\'' + cid + '\',\'' + id + '\')">'+ic('receipt_long')+' Estado de cuenta de este servicio</button><button class="btn g" style="justify-content:flex-start" onclick="ticketCliFor(\'' + cid + '\',\'' + id + '\')">'+ic('account_balance_wallet')+' Estado de cuenta consolidado</button><button class="btn g" style="justify-content:flex-start" onclick="welcomeCard(\'' + cid + '\',\'' + id + '\')">'+ic('celebration')+' Tarjeta de bienvenida</button></div>' +
  '<div class="acts"><button class="btn g" onclick="closeS()">Cerrar</button></div>');
}
function pickClientPill(btn, name, phone, email, billing){
  var pills = document.querySelectorAll('.cli-pick-pill');
  for (var i = 0; i < pills.length; i++) pills[i].classList.remove('on');
  if (btn) btn.classList.add('on');
  if ($('#uf1')) $('#uf1').value = name || '';
  if ($('#uf9')) $('#uf9').value = phone || '';
  if ($('#ufEmail')) $('#ufEmail').value = email || '';
  if ($('#ufBilling')) $('#ufBilling').value = billing || 'propia';
}
/* 15.2: flechas de desplazamiento + buscador de la tira de clientes */
function scrollChipStrip(dir){ var s = document.getElementById('cliChipStrip'); if (s) s.scrollBy({ left: dir * 160, behavior: 'smooth' }); }
function filterClientPills(q){
  q = (q || '').trim().toLowerCase();
  var pills = document.querySelectorAll('#cliChipStrip .cli-pick-pill');
  for (var i = 0; i < pills.length; i++) {
    var t = (pills[i].textContent || '').toLowerCase();
    pills[i].style.display = (!q || t.indexOf(q) !== -1) ? '' : 'none';
  }
}
function updateChipNav(){
  var s = document.getElementById('cliChipStrip');
  if (!s) return;
  var over = s.scrollWidth > s.clientWidth + 4;
  var prev = document.getElementById('chipNavPrev'), next = document.getElementById('chipNavNext');
  if (prev) prev.classList.toggle('show', over);
  if (next) next.classList.toggle('show', over);
}
function setQuickAmt(val){ if ($('#uf2')) $('#uf2').value = val; }
function setQuickDay(val){ if ($('#uf3')) $('#uf3').value = val; }

/* REGISTRO VISUAL DE CLIENTES (PASO 2: FORMULARIO VISUAL POR TARJETAS Y PÍLDORAS) */
function showUserForm(cid, id){
  var c = findAcc(cid), u = id ? c.users.filter(function(x){ return x.id === id; })[0] : null;
  var curM = mk(today()), start = (u && u.startMonth) || curM, paused = u ? !!u.paused : false;
  var cliKey0 = u ? u.name.trim().toLowerCase() : '', curBilling0 = (cliKey0 && S.clientBilling && S.clientBilling[cliKey0]) || 'propia', curEmail0 = (cliKey0 && S.clientEmails && S.clientEmails[cliKey0]) || '';
  var used = c.users ? c.users.length : 0, slots = c.slots || 4, free = Math.max(0, slots - used);
  var splitPrice = c.cost ? Math.ceil((+c.cost || 0) / slots) : 0;
  var catPrice = +c.catalogPrice || 0;

  var existingHtml = '';
  if (!u) {
    buildClientList();
    if (CL.length) {
      var chips = '<button type="button" class="cli-pick-pill on" onclick="pickClientPill(this,\'\',\'\',\'\',\'propia\')"><span class="avatar-circle" style="width:24px;height:24px;font-size:12px">+</span>Nuevo</button>' +
        CL.map(function(g){
          return '<button type="button" class="cli-pick-pill" onclick="pickClientPill(this,decodeURIComponent(\'' + encArg(g.name) + '\'),decodeURIComponent(\'' + encArg(g.phone || '') + '\'),decodeURIComponent(\'' + encArg(g.email || '') + '\'),decodeURIComponent(\'' + encArg(g.billing || 'propia') + '\'))">' +
            '<span class="avatar-circle" style="width:24px;height:24px;font-size:12px">' + esc(initials(g.name)) + '</span>' +
            esc(g.name) +
          '</button>';
        }).join('');
      existingHtml = '<div style="margin-top:12px"><div style="font-size:12px;font-weight:700;color:var(--mu);margin-bottom:4px">Asignación rápida a cliente existente:</div>' +
        '<input type="search" autocomplete="off" class="chip-search" placeholder="Buscar cliente..." oninput="filterClientPills(this.value)">' +
        '<div class="chip-nav-wrap"><button type="button" class="chip-nav" id="chipNavPrev" onclick="scrollChipStrip(-1)">‹</button><div class="cli-chip-strip" id="cliChipStrip">' + chips + '</div><button type="button" class="chip-nav" id="chipNavNext" onclick="scrollChipStrip(1)">›</button></div></div>';
    }
  }

  var amtPills = [];
  if (catPrice) amtPills.push('<button type="button" class="q-pill" onclick="setQuickAmt(' + catPrice + ')">Catálogo ' + money(catPrice) + '</button>');
  if (splitPrice && splitPrice !== catPrice) amtPills.push('<button type="button" class="q-pill" onclick="setQuickAmt(' + splitPrice + ')">Dividido ' + money(splitPrice) + '</button>');

  var dayPills = [
    '<button type="button" class="q-pill" onclick="setQuickDay(' + today().getDate() + ')">Hoy (' + today().getDate() + ')</button>',
    '<button type="button" class="q-pill" onclick="setQuickDay(1)">Día 1</button>',
    '<button type="button" class="q-pill" onclick="setQuickDay(15)">Día 15</button>'
  ];
  if (c.payDay) dayPills.unshift('<button type="button" class="q-pill" onclick="setQuickDay(' + c.payDay + ')">Corte cuenta (' + c.payDay + ')</button>');

  var prorSrc = (!u && PENDING_SUB_PRORRATEO)
    ? { amount: +PENDING_SUB_PRORRATEO.montoProrrateo || 0, days: +PENDING_SUB_PRORRATEO.diasRestantes || 0, targetDate: PENDING_SUB_PRORRATEO.fechaCorte || '' }
    : (u && u.proration && +u.proration.amount > 0 ? u.proration : null);

  var prorHtml = '';
  if (prorSrc) {
    prorHtml =
      '<div class="form-sec" style="border-color:var(--primary)">' +
        '<div class="form-sec-title">'+ic('calculate', 'font-size:14px')+' Prorrateo único (próximo recibo)</div>' +
        '<label class="chk" style="margin-top:6px"><input type="checkbox" id="ufApplyPror" checked> Sumar cargo único de prorrateo al siguiente estado de cuenta</label>' +
        '<div class="grid-2">' +
          '<div><label style="margin-top:8px">Monto prorrateo</label><input id="ufProrAmt" type="number" inputmode="decimal" value="' + (+prorSrc.amount || 0) + '"></div>' +
          '<div><label style="margin-top:8px">Días restantes</label><input id="ufProrDays" type="number" inputmode="numeric" value="' + (+prorSrc.days || 0) + '"></div>' +
        '</div>' +
        '<input type="hidden" id="ufProrDate" value="' + esc(prorSrc.targetDate || '') + '">' +
        '<p style="font-size:12px;margin-top:8px">Se limpiará automáticamente cuando se marque pagado ese ciclo para volver a la mensualidad regular.</p>' +
      '</div>';
  }

  openS(
    '<div style="display:flex;align-items:center;gap:12px;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px">' +
      badge(c) +
      '<div style="flex:1;min-width:0">' +
        '<div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--primary)">' + (u ? 'Editando perfil' : 'Nuevo perfil') + '</div>' +
        '<h2 style="margin:0;font-size:18px">' + esc(c.name) + '</h2>' +
        '<div style="font-size:12px;color:var(--mu)">' + used + '/' + slots + ' ocupados • ' + free + ' disponible(s)</div>' +
      '</div>' +
    '</div>' +
    existingHtml +
    (u
      ? '<div class="form-sec"><div class="form-sec-title">'+ic('person', 'font-size:14px')+' Cliente</div>' +
          '<div style="font-size:16px;font-weight:700;margin-top:8px">' + esc(u.name) + '</div>' +
          '<p style="font-size:12px;margin-top:6px">Nombre, WhatsApp, correo y forma de pago se editan desde la sección <b>Clientes</b>. Aquí solo cambias este servicio: perfil, monto y corte.</p>' +
          '<input type="hidden" id="uf1" value="' + esc(u.name) + '"><input type="hidden" id="uf9" value="' + esc(u.phone || '') + '"><input type="hidden" id="ufEmail" value="' + esc(curEmail0) + '"><input type="hidden" id="ufBilling" value="' + esc(curBilling0) + '">' +
        '</div>'
      : '<div class="form-sec">' +
          '<div class="form-sec-title">'+ic('person', 'font-size:14px')+' Datos del cliente</div>' +
          '<label style="margin-top:8px">Nombre completo</label><input id="uf1" placeholder="Ej. Carlos Méndez" value="">' +
          '<label>WhatsApp (10 dígitos)</label><input id="uf9" type="tel" inputmode="numeric" placeholder="Ej. 7221234567" value="">' +
          '<label>Correo del cliente (opcional)</label><input id="ufEmail" type="email" inputmode="email" autocomplete="email" placeholder="Ej. cliente@correo.com" value="">' +
          '<label>Forma de pago del cliente</label><select id="ufBilling"><option value="propia" selected>Transferencia</option><option value="efectivo">Efectivo</option><option value="externa">Somos Lank</option></select>' +
          '<p style="font-size:12px;margin-top:6px">Se configura al crear el cliente; después se edita desde la sección Clientes, no al activar su portal.</p>' +
        '</div>') +
    '<div class="form-sec" style="' + (c.mode === 'fam' ? 'display:none' : '') + '">' +
      '<div class="form-sec-title">'+ic('tv', 'font-size:14px')+' Perfil asignado</div>' +
      '<div class="grid-2"><div><label style="margin-top:8px">Nombre de perfil</label><input id="uf10" placeholder="Ej. Perfil 2" value="' + esc(u && u.pfl || '') + '"></div><div><label style="margin-top:8px">PIN (opcional)</label><input id="uf11" inputmode="numeric" placeholder="Ej. 1234" value="' + esc(u && u.pin || '') + '"></div></div>' +
    '</div>' +
    '<div class="form-sec">' +
      '<div class="form-sec-title">'+ic('payments', 'font-size:14px')+' Cobro y ciclo</div>' +
      '<div class="grid-2">' +
        '<div><label style="margin-top:8px">Monto mensual</label><input id="uf2" type="number" inputmode="decimal" value="' + (u ? u.amount : (catPrice || splitPrice || '')) + '">' + (amtPills.length ? '<div class="quick-pills">' + amtPills.join('') + '</div>' : '') + '</div>' +
        '<div><label style="margin-top:8px">Día de cobro (1-31)</label><input id="uf3" type="number" inputmode="numeric" min="1" max="31" value="' + (u ? u.day : (c.payDay || today().getDate())) + '"><div class="quick-pills">' + dayPills.join('') + '</div></div>' +
      '</div>' +
      '<div class="grid-2"><div><label>Cobrar desde</label><input id="ufStart" type="month" value="' + start + '"></div><div><label>Estado</label><select id="ufPaused"><option value="0"' + (!paused ? ' selected' : '') + '>Activo</option><option value="1"' + (paused ? ' selected' : '') + '>Pausado</option></select></div></div>' +
      (!u ? '<label class="chk"><input type="checkbox" id="ufCurPaid" checked> Arranca al corriente este mes</label>' : '') +
    '</div>' +
    prorHtml +
    '<div class="acts"><button class="btn g" onclick="' + (u ? 'showUserSummary(\'' + cid + '\',\'' + id + '\')' : 'closeS()') + '">Cancelar</button><button class="btn" onclick="saveUser(\'' + cid + '\',\'' + id + '\')">'+ic('check')+' ' + (u ? 'Guardar servicio' : 'Guardar cliente') + '</button></div>'
  );
  setTimeout(updateChipNav, 60);
}
function saveUser(cid, id){
  var c = findAcc(cid), n = $('#uf1').value.trim() || 'Usuario', a = parseFloat($('#uf2').value) || 0, d = Math.min(31, Math.max(1, parseInt($('#uf3').value) || 1)), phone = $('#uf9').value.replace(/\D/g, ''), pfl = c.mode === 'fam' ? '' : $('#uf10').value.trim(), pin = c.mode === 'fam' ? '' : $('#uf11').value.trim(), startMonth = $('#ufStart').value || mk(today()), paused = $('#ufPaused').value === '1', isCurPaidBox = $('#ufCurPaid') ? $('#ufCurPaid').checked : false;
  var subReqId = PENDING_SUB_REQUEST_ID;
  var applyProrEl = $('#ufApplyPror');
  var appliedProration = null;
  if (applyProrEl) {
    if (applyProrEl.checked) {
      var pAmt = Math.round((parseFloat($('#ufProrAmt') ? $('#ufProrAmt').value : 0) || 0) * 100) / 100;
      var pDays = parseInt($('#ufProrDays') ? $('#ufProrDays').value : 0, 10) || 0;
      var pDate = ($('#ufProrDate') ? $('#ufProrDate').value : '') || '';
      var pDt = parseFechaLocal(pDate);
      if (pAmt > 0) {
        appliedProration = {
          amount: pAmt,
          days: pDays,
          targetDate: pDate,
          targetMonth: pDt ? mk(pDt) : '',
          appliedAt: Date.now()
        };
      }
    }
  }
  var u = id ? c.users.filter(function(x){ return x.id === id; })[0] : null, wasPaused = u ? !!u.paused : false, data = { name: n, amount: a, day: d, phone: phone, pfl: pfl, pin: pin, startMonth: startMonth, paused: paused };
  if (applyProrEl) {
    if (appliedProration) data.proration = appliedProration;
    else if (u) delete u.proration;
  }
  if (u) Object.assign(u, data);
  else {
    var newUser = Object.assign({ id: uid(), paidMonths: isCurPaidBox ? [startMonth] : [] }, data);
    c.users.push(newUser);
  }
  var key = n.trim().toLowerCase();
  if (!S.clientBilling) S.clientBilling = {};
  S.clientBilling[key] = ($('#ufBilling') ? $('#ufBilling').value : 'propia');
  if (!S.clientEmails) S.clientEmails = {};
  var cliEmail = ($('#ufEmail') ? $('#ufEmail').value.trim() : '');
  if (cliEmail) S.clientEmails[key] = cliEmail; else delete S.clientEmails[key];
  save(); render(); if (u) showUserSummary(cid, id); else closeS(); toast('Usuario guardado');
  var targetUid = (S.portalMap || {})[key];
  if (targetUid && isRevokedPortalUid(key, targetUid, phone)) {
    delete S.portalMap[key]; save(); targetUid = '';
  }
  if (subReqId) {
    var subReq = ADMIN_SUB_REQS.find(function(r){ return r.id === subReqId; });
    if (subReq) {
      finalizeSubAddRequest(subReq.id, key, targetUid || subReq.uid, appliedProration);
      return;
    }
  }
  if (u && !wasPaused && paused && !clientHasActiveService(key)) {
    /* Pausar el último servicio activo también corta el portal y
       los códigos viejos, igual que una baja aplicada. */
    purgeClientPortal(key, n, phone, targetUid || '', false);
  } else if (targetUid) refreshClientPortalSafe(key, targetUid).then(function(){ toast('Portal del cliente sincronizado'); }).catch(function(){ toast('Cliente guardado; revisa la sincronización del portal'); });
  /* Sin portalMap NO se busca un portal viejo por nombre: eso
     resucitaba el portal de un cliente dado de baja al volver a
     registrarlo. El vínculo nuevo solo nace de un código nuevo. */
  if (!id && !subReqId && !(PENDING_SERVICE_REQUEST_ID)) {
    buildClientList();
    var yaTenia = CL.some(function(g){ return g.key === key && (g.it||[]).length > 1; });
    sendPasslyMail(yaTenia ? 'nuevo_servicio' : 'alta', cliEmail || (S.clientEmails||{})[key], clientMailVars(n, c.name, '', money(a)), key+':'+cid+':'+startMonth);
  }
  var pending = ADMIN_REQS.find(function(r){ return r.type === 'service' && r.status === 'pending' && r.accountId === cid && (r.clientName || '').trim().toLowerCase() === key; });
  if (pending && PENDING_SERVICE_REQUEST_ID === pending.id) finalizeServiceRequest(pending.id, key, targetUid || pending.uid);
}
function delUser(cid, id){
  var c = findAcc(cid);
  var u = c.users.filter(function(x){ return x.id === id; })[0];
  var key = u ? u.name.trim().toLowerCase() : '';
  var displayName = u ? u.name.trim() : key;
  var delPhone = u ? (u.phone || '') : '';
  var svcName = c.name || '';
  c.users = c.users.filter(function(x){ return x.id !== id; });
  save(); closeS(); render(); toast('Usuario eliminado');
  /* Bug 15.2.2: antes solo se guardaba el estado del admin y el doc
     del portal del cliente quedaba con la plataforma y sus
     credenciales. Ahora se sincroniza (o se borra si ya no tiene
     servicios) y se advierte que conviene rotar la contraseña. */
  if (key) { syncPortalAfterRemoval(key, displayName, delPhone); }
  warnPwRotation(svcName);
}

/* ELIMINAR CLIENTE POR COMPLETO (v15): lo quita de TODAS las cuentas,
   borra su portal, sus avisos, sus tokens FCM y sus solicitudes pendientes,
   y revoca su acceso al portal. Su historial de actividad de credenciales
   se conserva como registro antifraude.
   LIMITACIÓN: la cuenta de Firebase Auth del cliente NO se puede borrar
   desde el navegador (necesita el Admin SDK / una Cloud Function o la
   consola de Firebase en Authentication). Al borrar su portal y sus
   tokens, esa cuenta queda sin accesos ni avisos, pero conviene
   eliminarla también en la consola. */
function askDelClient(gi){
  var g = CL[gi]; if (!g) return;
  var uid = (S.portalMap && S.portalMap[g.key]) || '';
  openS('<h2>Eliminar cliente por completo</h2>' +
    '<p>Se eliminará a <b>' + esc(g.name) + '</b> de <b>todas</b> sus cuentas (' + g.it.length + (g.it.length === 1 ? ' servicio' : ' servicios') + '), su portal, sus avisos, sus tokens de notificaciones y sus solicitudes pendientes.</p>' +
    '<p style="color:var(--warn);font-weight:600">Esto no se puede deshacer. Su historial de actividad de credenciales se conserva como registro antifraude.</p>' +
    (uid ? '' : '<p style="color:var(--mu)">Este cliente aún no tiene portal vinculado.</p>') +
    '<p style="color:var(--mu);font-size:13px">Nota: su cuenta de acceso (Firebase Auth) no se puede borrar desde aquí; elimínala también en la consola de Firebase &gt; Authentication.</p>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn d" onclick="delClientCompletely(' + gi + ')">Sí, eliminar por completo</button></div>');
}
async function delClientCompletely(gi){
  var g = CL[gi]; if (!g) return;
  var key = g.key, uid = (S.portalMap && S.portalMap[key]) || '', phone = g.phone || '', name = g.name;
  closeS();
  try {
    S.accounts.forEach(function(c){ c.users = (c.users || []).filter(function(u){ return u.name.trim().toLowerCase() !== key; }); });
    save(); buildClientList();
    /* Purga completa con tumba anti-resurrección: portal, vínculo,
       invitaciones viejas (usadas y sin usar), FCM, avisos y
       solicitudes. Re-registrar el mismo nombre/número ya no
       resincroniza el portal antiguo ni revive códigos viejos. */
    var res = await purgeClientPortal(key, name, phone, uid, true);
    toast('Cliente eliminado por completo' + (res.uid ? '' : ' (sin portal)') + (res.failures ? ' — algunos datos en la nube no se pudieron borrar, revisa la consola' : ''));
    render();
  } catch (e) { console.error(e); toast('Error al eliminar al cliente'); }
}

/* BÓVEDA */
var vaultTimer = null;
function openVault(){
  withKey(function(){
    var accs = S.accounts.filter(function(c){ return c.mode !== 'fam' && (c.login || c.pw); }), secLeft = 30;
    var h = '<h2>'+ic('lock_open', 'color:var(--primary)')+' Bóveda de contraseñas</h2><p style="display:flex;justify-content:space-between;align-items:center"><span>Credenciales protegidas</span><b id="vCountdown" class="chip warn">Se cerrará en 30s</b></p><div style="height:12px"></div>';
    h += !accs.length ? emptyState('lock', 'Sin contraseñas guardadas', 'Las contraseñas de tus cuentas aparecerán aquí.', '<button class="btn" onclick="closeS();go(\'accts\')">' + ic('dataset') + ' Ir a cuentas</button>') : accs.map(function(c){
      return '<div class="vault"><div class="vr"><span style="display:flex;align-items:center;gap:10px">' + badge(c, 1) + '<b>' + esc(c.name) + '</b></span>' + (c.login ? '<button class="mini" onclick="copyTxt(decodeURIComponent(\'' + encArg(c.login) + '\'))">Copiar usuario</button>' : '') + '</div>' + (c.login ? '<div class="vr"><span>Usuario: <code>' + esc(c.login) + '</code></span></div>' : '') + (c.pw ? '<div class="vr"><span>Clave: <code id="pwv-' + c.id + '">••••••••</code></span><span><button class="mini" onclick="toggleVaultPw(\'' + c.id + '\')">Ver</button> <button class="mini" onclick="pwCopy(\'' + c.id + '\')">Copiar</button></span></div>' : '') + '</div>';
    }).join('');
    h += '<div class="acts"><button class="btn" onclick="closeS()">Cerrar bóveda</button></div>';
    openS(h);
    if (vaultTimer) clearInterval(vaultTimer);
    vaultTimer = setInterval(function(){ secLeft--; var el = $('#vCountdown'); if (el) el.textContent = 'Se cerrará en ' + secLeft + 's'; if (secLeft <= 0) { clearInterval(vaultTimer); closeS(); toast('Bóveda bloqueada'); } }, 1000);
  });
}
function toggleVaultPw(id){ var el = $('#pwv-' + id); if (!el) return; if (el.dataset.v) { el.textContent = '••••••••'; delete el.dataset.v; } else { pwGet(id, function(t){ el.textContent = t; el.dataset.v = "1"; }); } }
var KEY_CRYPTO = null, pend = null, TK = '', TB = '', TK_IMG = null;
function b64(u){ return btoa(String.fromCharCode.apply(null, u)); }
function ub(s){ return Uint8Array.from(atob(s), function(c){ return c.charCodeAt(0); }); }
async function derive(pw, salt){ var m = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']); return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: ub(salt), iterations: 150000, hash: 'SHA-256' }, m, { name: 'AES-GCM', length: 256 }, false, ['encrypt','decrypt']); }
async function enc(t){ var iv = crypto.getRandomValues(new Uint8Array(12)), c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, KEY_CRYPTO, new TextEncoder().encode(t)); return b64(iv) + '.' + b64(new Uint8Array(c)); }
async function dec(s){ var p = s.split('.'), d = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub(p[0]) }, KEY_CRYPTO, ub(p[1])); return new TextDecoder().decode(d); }
function say(t){ var m = $('#msg'); if (m) m.textContent = t; }
function withKey(fn){
  if (KEY_CRYPTO) { fn(); return; }
  pend = fn; var n = !S.vault;
  openS('<h2>' + (n ? 'Crea tu clave maestra' : 'Desbloquear contraseñas') + '</h2><p>' + (n ? 'Protege tus contraseñas con cifrado.' : 'Escribe tu clave maestra.') + '</p><form autocomplete="off" onsubmit="return false"><label>Clave maestra</label><div class="inp-eye"><input id="mf1" type="password" autocomplete="new-password" name="vault-key"><button class="eye-btn" type="button" aria-label="Mostrar u ocultar contraseña" onclick="toggleInp(\'mf1\', this)">'+ic('visibility', 'font-size:18px')+'</button></div>' + (n ? '<label>Repite la clave</label><div class="inp-eye"><input id="mf2" type="password" autocomplete="new-password" name="vault-key-confirm"><button class="eye-btn" type="button" aria-label="Mostrar u ocultar contraseña" onclick="toggleInp(\'mf2\', this)">'+ic('visibility', 'font-size:18px')+'</button></div>' : '') + '<div class="acts"><button class="btn g" type="button" onclick="pend=null;closeS()">Cancelar</button><button class="btn" type="button" onclick="doUnlock()">Continuar</button></div></form><p id="msg" style="margin-top:10px;color:var(--bad)"></p>');
}
async function doUnlock(){
  var p = $('#mf1').value; if (!p) { say('Escribe tu clave.'); return; }
  try {
    if (!S.vault) { if (p.length < 6 || p !== $('#mf2').value) { say('Mínimo 6 caracteres y repítela igual.'); return; } var salt = b64(crypto.getRandomValues(new Uint8Array(16))); KEY_CRYPTO = await derive(p, salt); S.vault = { salt: salt, check: await enc('ok') }; save(); }
    else { KEY_CRYPTO = await derive(p, S.vault.salt); if (await dec(S.vault.check) !== 'ok') throw 0; }
  } catch (e) { KEY_CRYPTO = null; say('Clave incorrecta.'); return; }
  var f = pend; pend = null; closeS(); if (f) f();
}
function showPw(id){ var fill = function(){ dec(findAcc(id).pw).then(function(t){ var e = $('#f5'); e.value = t; e.type = 'text'; }); }; if (DEMO_MODE) { var e = $('#f5'); if (e) { e.value = findAcc(id).pw || ''; e.type = 'text'; } return; } if (KEY_CRYPTO) fill(); else withKey(function(){ editAcc(id); fill(); }); }
function orow(c, nm){ if (!c.payDay) return ''; var t = today(), paid = c.paidFor === mk(t), d = dueDate(t.getFullYear(), t.getMonth() + (paid ? 1 : 0), c.payDay), diff = Math.round((d - t) / 864e5); var ochip = paid ? '<span class="chip ok">Al corriente</span>' : (diff < 0 ? '<span class="chip bad">Vencida</span>' : '<span class="chip ok">Activa</span>'); return '<div class="row" style="border-left:3px solid var(--primary)">' + (nm ? badge(c, 1) : '') + '<div class="grow" onclick="editAcc(\'' + c.id + '\')"><b>' + (nm ? esc(c.name) : 'Mi pago del servicio') + '</b><small><span>' + money(c.cost) + '</span><span>' + (paid ? 'Próximo ' : 'Vence ') + fmt(d) + '</span></small></div>' + ochip + '<button class="mini" onclick="payOwn(\'' + c.id + '\')">' + (paid ? 'Deshacer' : 'Ya pagué') + '</button></div>'; }
function cinfo(c){ if ((c.login || c.pw) && c.mode !== 'fam') return '<div class="vault">' + (c.login ? '<div class="vr"><span>👤 <code>' + esc(c.login) + '</code></span><button class="mini" onclick="copyTxt(decodeURIComponent(\'' + encArg(c.login) + '\'))">Copiar</button></div>' : '') + (c.pw ? '<div class="vr"><span>🔑 <code id="pw-' + c.id + '">••••••••</code></span><span><button class="mini" onclick="pwView(\'' + c.id + '\')">Ver</button> <button class="mini" onclick="pwCopy(\'' + c.id + '\')">Copiar</button></span></div>' : '') + '</div>'; return ''; }
function payOwn(id){ vib(40); var c = findAcc(id); c.paidFor = c.paidFor === mk(today()) ? null : mk(today()); save(); render(); }
function ownBlock(tot){ var cost = 0; S.accounts.forEach(function(c){ cost += +c.cost || 0; }); if (!cost) return ''; return '<div class="strip" style="grid-template-columns:1fr 1fr"><div><b>' + money(cost) + '</b><small>Mi costo al mes</small></div><div><b style="color:var(--ok)">' + money(tot - cost) + '</b><small>Ganancia neta</small></div></div>'; }

/* PORTAL, CÓDIGO DE ACTIVACIÓN DE 8 CARACTERES Y ETIQUETAS */
function openPortalPublish(gi){
  var g = CL[gi]; if (!g) return;
  var key = g.name.toLowerCase(), savedUid = (S.portalMap && S.portalMap[key]) || '', curTag = (S.clientTags && S.clientTags[key]) || '', curBilling = g.billing || (S.clientBilling && S.clientBilling[key]) || 'propia';
  openS('<h2>Portal Web — ' + esc(g.name) + '</h2>' +
    '<label>Etiqueta del cliente</label><select id="pTag"><option value=""' + (!curTag ? ' selected' : '') + '>Normal</option><option value="prueba"' + (curTag === 'prueba' ? ' selected' : '') + '>Cliente de prueba</option><option value="vip"' + (curTag === 'vip' ? ' selected' : '') + '>Cliente VIP</option></select>' +
    '<div class="tt" style="margin-top:12px"><span>Forma de pago</span><b>' + esc(billingLabel(curBilling)) + '</b></div><p style="font-size:12px;margin-top:4px">Se cambia al editar el cliente, no desde el portal.</p>' +
    '<label class="chk"><input type="checkbox" id="pIncPw" checked> Incluir correos y contraseñas de sus servicios</label>' +
    '<div style="margin-top:16px;padding-top:16px;border-top:1px solid var(--line)">' +
      (savedUid ? '<p style="color:var(--ok);margin-bottom:10px">✓ Portal ya vinculado (UID: ' + esc(savedUid.slice(0,8)) + '...)</p><div class="grid-2"><button class="btn" onclick="publishPortal(' + gi + ')">'+ic('cloud_upload')+' Actualizar portal</button><button class="btn g" onclick="openSendNotice(\'cli\',' + gi + ')">'+ic('campaign')+' Enviar aviso</button></div>'
      : '<div id="portalInviteBox"><p style="margin-bottom:10px">Genera un código único para que <b>' + esc(g.name) + '</b> cree su propia cuenta sin que entres a Firebase:</p><button class="btn" style="width:100%" onclick="generateInviteCode(' + gi + ')">'+ic('vpn_key')+' Generar código de activación</button></div>') +
    '</div>' +
    '<details style="margin-top:16px"><summary style="color:var(--mu);font-size:12px;cursor:pointer">Opciones avanzadas (UID manual)</summary><label>UID manual</label><input id="pUid" value="' + esc(savedUid) + '"><button class="btn g" style="width:100%;margin-top:10px" onclick="publishPortal(' + gi + ')">Guardar UID / Etiqueta</button></details>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cerrar</button></div>');
  if (!savedUid) refreshPendingInvite(gi);
}
/* Si ya se generó un código y sigue sin usarse, el portal muestra
   "Pendiente de activación" con vencimiento y ver/copiar el código,
   en vez de fingir que no hay ninguno. Se lee de Firestore (y de la
   copia local guardada al generarlo, para demo/offline). */
async function refreshPendingInvite(gi){
  var g = CL[gi]; if (!g) return;
  var key = g.name.toLowerCase();
  var pend = (S.pendingInvites && S.pendingInvites[key]) || null;
  if (db && !DEMO_MODE) {
    try {
      var snap = await db.collection('invites').where('clientKey', '==', key).where('used', '==', false).get();
      var found = null;
      snap.docs.forEach(function(d){ var v = d.data() || {}; if (!v.revoked && inviteExpiresAt(v) > Date.now()) found = { code: v.code || d.id, expiresAt: inviteExpiresAt(v) }; });
      pend = found;
      if (!S.pendingInvites) S.pendingInvites = {};
      if (found) S.pendingInvites[key] = found; else delete S.pendingInvites[key];
      save();
    } catch(e){}
  }
  var box = $('#portalInviteBox'); if (!box) return;
  if (!pend || !pend.code || (pend.expiresAt && pend.expiresAt <= Date.now())) return;
  var url = location.href.split('?')[0];
  var msg = '¡Hola ' + g.name + '! Ya tienes listo tu portal de Passly para ver tus accesos y pagos.\n\n1. Entra aquí: ' + url + '\n2. Toca "Activar con código"\n3. Usa este código: ' + pend.code + '\n\nCrea tu correo y contraseña y listo. El código vence en 7 días.';
  box.innerHTML = '<p style="color:var(--warn);font-weight:700;margin-bottom:6px">' + ic('schedule') + ' Pendiente de activación</p>' +
    '<p style="margin-bottom:10px">Ya generaste un código para <b>' + esc(g.name) + '</b>' + (pend.expiresAt ? ' · vence el ' + esc(fmtDT(pend.expiresAt)) : '') + '. Cuando se registre, su portal se vincula solo.</p>' +
    '<div class="code-box">' + esc(pend.code) + '</div>' +
    '<div class="grid-2" style="margin-top:10px"><button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(pend.code) + '\'))">' + ic('content_copy') + ' Copiar código</button>' +
    '<button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(msg) + '\'))">' + ic('content_copy') + ' Copiar mensaje</button></div>' +
    (g.phone ? '<a class="btn w" style="margin-top:10px;display:flex" target="_blank" rel="noopener" href="' + waLink(g.phone, msg) + '">' + ic('chat') + ' Enviar por WhatsApp</a>' : '') +
    '<button class="btn g" style="width:100%;margin-top:10px" onclick="generateInviteCode(' + gi + ')">' + ic('vpn_key') + ' Generar código nuevo (invalida el anterior)</button>';
}

async function generateInviteCode(gi){
  var g = CL[gi], key = g.name.toLowerCase(), tag = $('#pTag').value, incPw = $('#pIncPw').checked;
  if (!S.clientTags) S.clientTags = {}; S.clientTags[key] = tag;
  save();
  var d = cliData(g);
  if (incPw) {
    var needsKey = d.rows.some(function(r){ return !r.paused && r.mode !== 'fam' && r.hasPw; });
    if (needsKey && !KEY_CRYPTO && !DEMO_MODE) { withKey(function(){ openPortalPublish(gi); }); return; }
    for (var i = 0; i < d.rows.length; i++) { var r = d.rows[i]; if (!r.paused && r.mode !== 'fam' && r.hasPw) { var c = findAcc(r.cid); if (c && c.pw) r.pw = DEMO_MODE ? c.pw : await dec(c.pw); } }
    stripPausedCredentials(d);
  }
  var code = genInviteCode();
  try {
    /* Código nuevo = códigos viejos muertos, usados y sin usar. */
    await deleteInvitesForClient(key, false);
    var inviteExp = Date.now() + (7 * 864e5);
    await db.collection('invites').doc(code).set({ code: code, clientKey: key, clientName: g.name, clientPhone: g.phone || '', portalData: d, used: false, createdAt: Date.now(), expiresAt: inviteExp });
    if (!S.pendingInvites) S.pendingInvites = {};
    S.pendingInvites[key] = { code: code, expiresAt: inviteExp }; save();
    var url = location.href.split('?')[0];
    var msg = '¡Hola ' + g.name + '! Ya tienes listo tu portal de Passly para ver tus accesos y pagos.\n\n1. Entra aquí: ' + url + '\n2. Toca "Activar con código"\n3. Usa este código: ' + code + '\n\nCrea tu correo y contraseña y listo. El código vence en 7 días.';
    openS('<h2>Código generado</h2><p>Envía este código a <b>' + esc(g.name) + '</b> para que active su cuenta:</p><div class="code-box">' + code + '</div><div class="acts"><button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(msg) + '\'))">'+ic('content_copy')+' Copiar mensaje</button></div>' + (g.phone ? '<a class="btn w" style="margin-top:10px;display:flex" target="_blank" rel="noopener" href="' + waLink(g.phone, msg) + '">'+ic('chat')+' Enviar por WhatsApp</a>' : '') + '<div class="acts"><button class="btn g" onclick="closeS()">Listo</button></div>');
  } catch (e) { toast('Error al generar código: revisa tus reglas de Firestore'); }
}

async function publishPortal(gi){
  var clientUid = ($('#pUid') && $('#pUid').value ? $('#pUid').value.trim() : '') || (S.portalMap[CL[gi].name.toLowerCase()] || '');
  var tag = $('#pTag').value, incPw = $('#pIncPw').checked, g = CL[gi], key = g.name.toLowerCase();
  if (!S.clientTags) S.clientTags = {}; S.clientTags[key] = tag;
  if (!clientUid) { save(); closeS(); render(); toast('Etiqueta guardada'); return; }
  var d = cliData(g);
  if (incPw) {
    var needsKey = d.rows.some(function(r){ return !r.paused && r.mode !== 'fam' && r.hasPw; });
    if (needsKey && !KEY_CRYPTO && !DEMO_MODE) { withKey(function(){ openPortalPublish(gi); }); return; }
    for (var i = 0; i < d.rows.length; i++) { var r = d.rows[i]; if (!r.paused && r.mode !== 'fam' && r.hasPw) { var c = findAcc(r.cid); if (c && c.pw) r.pw = DEMO_MODE ? c.pw : await dec(c.pw); } }
    stripPausedCredentials(d);
  }
  if (S.portalRevoked && S.portalRevoked[key] && S.portalRevoked[key].uid === clientUid) delete S.portalRevoked[key];
  S.portalMap[key] = clientUid; save();
  try {
    await db.collection('portal').doc(clientUid).set(Object.assign({}, d, { updatedAt: Date.now() }));
    closeS(); render(); toast('Portal actualizado en la nube');
  } catch (e) { toast('Error al publicar: revisa tus reglas'); }
}

/* CLIENTES PLEGABLES + MINI-LOGOS + BUSCADOR */
var CL = [], CT = null, PH = '';
function billingLabel(v){ return v === 'efectivo' ? 'Efectivo' : (v === 'externa' ? 'Somos Lank' : 'Transferencia'); }
function realClientsCount(){ return (CL || []).filter(function(g){ return g.tag !== 'prueba'; }).length; }
function buildClientList(){
  var m = {};
  S.accounts.forEach(function(c){
    (c.users || []).forEach(function(u){
      var k = u.name.trim().toLowerCase();
      if (!m[k]) m[k] = { key: k, name: u.name.trim(), phone: '', it: [], tot: 0, debt: 0, pendingCur: 0, tag: (S.clientTags && S.clientTags[k]) || '', billing: (S.clientBilling && S.clientBilling[k]) || 'propia', email: (S.clientEmails && S.clientEmails[k]) || '' };
      var g = m[k], b = getBillingInfo(u);
      g.phone = g.phone || u.phone || '';
      if (!u.paused) g.tot += +u.amount || 0;
      g.debt += b.pastDebt;
      g.pendingCur += b.curDue + (b.prorationDue || 0);
      g.it.push({ c: c, u: u, deb: b.deb });
    });
  });
  CL = Object.keys(m).map(function(k){ return m[k]; }).sort(function(a,b){ return a.name.localeCompare(b.name); });
}

function toggleCli(k){ CLI_EXP[k] = !CLI_EXP[k]; render(); }

/* Editar cliente (solo desde Clientes): datos de la persona, no del
   servicio. Propaga nombre/WhatsApp a todas sus asignaciones y mueve
   las claves por nombre (portal, etiqueta, correo, forma de pago)
   para no perder portal ni asignaciones. */
function editClient(gi){
  buildClientList();
  var g = CL[gi]; if (!g) return;
  openS('<h2>Editar cliente</h2><p>Datos de la persona. El monto, perfil y corte de cada servicio se editan en Cuentas.</p>' +
    '<div class="form-sec"><div class="form-sec-title">'+ic('person', 'font-size:14px')+' Datos del cliente</div>' +
      '<label style="margin-top:8px">Nombre completo</label><input id="ecName" value="' + esc(g.name) + '">' +
      '<label>WhatsApp (10 dígitos)</label><input id="ecPhone" type="tel" inputmode="numeric" value="' + esc(g.phone || '') + '">' +
      '<label>Correo del cliente (opcional)</label><input id="ecEmail" type="email" inputmode="email" autocomplete="email" value="' + esc(g.email || '') + '">' +
      '<label>Forma de pago</label><select id="ecBilling"><option value="propia"' + (g.billing !== 'externa' && g.billing !== 'efectivo' ? ' selected' : '') + '>Transferencia</option><option value="efectivo"' + (g.billing === 'efectivo' ? ' selected' : '') + '>Efectivo</option><option value="externa"' + (g.billing === 'externa' ? ' selected' : '') + '>Somos Lank</option></select>' +
    '</div>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="saveClientEdit(' + gi + ')">'+ic('check')+' Guardar cliente</button></div>');
}
function saveClientEdit(gi){
  buildClientList();
  var g = CL[gi]; if (!g) return;
  var oldKey = g.key;
  var name = ($('#ecName').value || '').trim();
  if (!name) { toast('Escribe el nombre del cliente'); return; }
  var newKey = name.toLowerCase();
  var phone = ($('#ecPhone').value || '').replace(/\D/g, '');
  var email = ($('#ecEmail').value || '').trim();
  var billing = $('#ecBilling').value || 'propia';
  if (newKey !== oldKey && CL.some(function(x){ return x.key === newKey; })) { toast('Ya existe un cliente con ese nombre'); return; }
  S.accounts.forEach(function(c){ (c.users || []).forEach(function(u){ if (u.name.trim().toLowerCase() === oldKey) { u.name = name; u.phone = phone; } }); });
  ['portalMap','clientTags'].forEach(function(map){
    if (!S[map]) S[map] = {};
    if (newKey !== oldKey && S[map][oldKey] !== undefined) { S[map][newKey] = S[map][oldKey]; delete S[map][oldKey]; }
  });
  if (!S.clientEmails) S.clientEmails = {};
  if (!S.clientBilling) S.clientBilling = {};
  delete S.clientEmails[oldKey]; delete S.clientBilling[oldKey];
  if (email) S.clientEmails[newKey] = email;
  S.clientBilling[newKey] = billing;
  if (typeof CLI_EXP !== 'undefined' && CLI_EXP[oldKey]) { CLI_EXP[newKey] = true; delete CLI_EXP[oldKey]; }
  save(); buildClientList(); closeS(); render(); toast('Cliente actualizado');
  var targetUid = (S.portalMap || {})[newKey];
  if (targetUid && !DEMO_MODE) refreshClientPortalSafe(newKey, targetUid);
}

function clients(){
  buildClientList();
  var filters = [['all','Todos'],['late','Atrasados'],['pending','Pendientes'],['ok','Al corriente'],['prueba','Prueba'],['vip','VIP']];
  var q = (CLI_SEARCH || '').trim().toLowerCase();
  var realCount = CL.filter(function(g){ return g.tag !== 'prueba'; }).length;
  var h = '<div class="page-head"><div><h1>Clientes (' + realCount + ')</h1><p>Toca cualquier cliente para ver sus servicios, portal y actividad</p></div>' +
    '<button class="btn" onclick="openQuickAddClient()">'+ic('person_add')+' Nuevo cliente</button></div>' +
    '<div class="search-box">'+ic('search')+'<input type="search" autocomplete="off" placeholder="Buscar por nombre, WhatsApp o correo..." value="' + esc(CLI_SEARCH) + '" oninput="CLI_SEARCH=this.value;renderClientsListOnly()"></div>' +
    '<div class="filter-bar">' + filters.map(function(f){ return '<button class="f-pill ' + (CLI_FILTER === f[0] ? 'on' : '') + '" onclick="CLI_FILTER=\'' + f[0] + '\';render()">' + f[1] + '</button>'; }).join('') + '</div>' +
    '<div id="cliListWrap">' + renderClientsCards(q) + '</div>';
  return h;
}

function renderClientsListOnly(){
  var wrap = $('#cliListWrap');
  if (wrap) wrap.innerHTML = renderClientsCards((CLI_SEARCH || '').trim().toLowerCase());
}

function renderClientsCards(q){
  var filtered = CL.map(function(g, idx){ return { g: g, idx: idx }; }).filter(function(item){
    var g = item.g;
    if (q && g.name.toLowerCase().indexOf(q) === -1 && (g.phone || '').indexOf(q) === -1 && (g.email || '').toLowerCase().indexOf(q) === -1) return false;
    if (CLI_FILTER === 'late') return g.debt > 0;
    if (CLI_FILTER === 'pending') return g.debt === 0 && g.pendingCur > 0;
    if (CLI_FILTER === 'ok') return g.debt === 0 && g.pendingCur === 0;
    if (CLI_FILTER === 'prueba') return g.tag === 'prueba';
    if (CLI_FILTER === 'vip') return g.tag === 'vip';
    if (!CLI_FILTER || CLI_FILTER === 'all') return g.tag !== 'prueba';
    return true;
  });

  if (!filtered.length) return emptyState('search', 'Sin clientes que coincidan', 'Prueba con otro nombre o limpia la búsqueda.', '<button class="btn" onclick="CLI_SEARCH=\'\';render()">Limpiar búsqueda</button>');

  return filtered.map(function(item){
    var g = item.g, gi = item.idx, exp = !!CLI_EXP[g.key];
    var bChip = '<span class="chip ' + (g.billing === 'externa' ? 'warn' : (g.billing === 'efectivo' ? 'info' : 'ok')) + '">Pago: ' + esc(billingLabel(g.billing)) + '</span>';
    var stChip = g.debt > 0 ? '<span class="chip bad">Atrasado ' + money(g.debt + g.pendingCur) + '</span>' : (g.pendingCur > 0 ? '<span class="chip warn">Pendiente ' + money(g.pendingCur) + '</span>' : '<span class="chip ok">Al corriente</span>');
    var tChip = g.tag === 'prueba' ? '<span class="chip info">Prueba</span>' : (g.tag === 'vip' ? '<span class="chip ok">VIP</span>' : '');
    var hasPortal = !!(S.portalMap && S.portalMap[g.key]);

    var miniLogos = '<div class="logo-strip" role="button" tabindex="0" aria-label="Ver servicios del cliente" onclick="toggleCli(decodeURIComponent(\'' + encArg(g.key) + '\'))" style="cursor:pointer">' +
      g.it.map(function(x){ return badge(x.c, 2); }).join('') +
      '<span style="color:var(--mu);font-size:12px;margin-left:4px">' + g.it.length + (g.it.length === 1 ? ' servicio' : ' servicios') + (hasPortal ? ' • Portal activo' : '') + '</span>' +
    '</div>';

    var body = '';
    if (exp) {
      var cliLogs = getClientAuditLogs(g);
      var auditMiniHtml = '<div class="audit-mini-box">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">' +
          '<b style="font-size:12px;color:var(--tx);display:flex;align-items:center;gap:5px">'+ic('shield', 'font-size:14px;color:var(--primary)')+' Actividad de credenciales (' + cliLogs.length + ')</b>' +
          '<button class="mini" onclick="openClientAuditModal(' + gi + ')">Ver historial</button>' +
        '</div>' +
        (cliLogs.length ? cliLogs.slice(0, 3).map(function(l){
          var ts = getTsMs(l.timestamp) || l.timestampMs || 0;
          var city = (l.geo && l.geo.city) || 'Desconocida';
          return '<div class="audit-mini-item">' +
            '<span><b>' + esc(l.platformName || 'Plataforma') + '</b> · ' + (l.action === 'copy' ? 'Copió' : 'Vio') + ' · ' + esc(city) + '</span>' +
            '<span style="color:var(--mu);white-space:nowrap">' + fmtDT(ts) + '</span>' +
          '</div>';
        }).join('') : '<div style="font-size:12px;color:var(--mu)">Sin consultas de contraseñas registradas.</div>') +
      '</div>';

      body = '<div style="margin-top:12px">' + g.it.map(function(x){
        var prorNote = (x.u.proration && +x.u.proration.amount > 0) ? ('<span style="color:var(--primary);font-weight:700">+Prorrateo ' + money(x.u.proration.amount) + '</span>') : '';
        return '<div class="row ' + (x.u.paused ? 'paused' : '') + '">' + badge(x.c, 1) +
          '<div class="grow" role="button" tabindex="0" onclick="editUser(\'' + x.c.id + '\',\'' + x.u.id + '\')"><b>' + esc(x.c.name) + '</b><small><span>' + money(x.u.amount) + '</span><span>Corte día ' + x.u.day + '</span>' + prorNote + '</small></div>' +
          userChip(x.deb, x.u) + '<button class="mini" onclick="ticket(\'' + x.c.id + '\',\'' + x.u.id + '\')">Ticket</button></div>';
      }).join('') +
      auditMiniHtml +
      '<div class="grid-2" style="margin-top:10px"><button class="btn" onclick="editClient(' + gi + ')">'+ic('edit')+' Editar cliente</button><button class="btn g" onclick="ticketCli(' + gi + ')">'+ic('receipt')+' Estado de cuenta</button></div>' +
      '<button class="btn g" style="width:100%;margin-top:10px" onclick="openPortalPublish(' + gi + ')">'+ic('public')+' Portal / Código</button>' +
      '<button class="btn d" style="width:100%;margin-top:10px" onclick="askDelClient(' + gi + ')">'+ic('delete')+' Eliminar cliente por completo</button></div>';
    }

    var contactRows =
      '<div class="client-contact-row"><span class="client-contact-ico">' + ic('payments') + '</span><span>' + money(g.tot) + '/mes</span></div>' +
      (g.phone ? '<div class="client-contact-row"><span class="client-contact-ico">' + ic('chat') + '</span><span>' + esc(g.phone) + '</span></div>' : '') +
      (g.email ? '<div class="client-contact-row"><span class="client-contact-ico">' + ic('mail') + '</span><span>' + esc(g.email) + '</span></div>' : '');
    return '<div class="card">' +
      '<div class="card-header client-card-head">' +
        '<div class="client-main" role="button" tabindex="0" onclick="toggleCli(decodeURIComponent(\'' + encArg(g.key) + '\'))">' +
          '<b class="client-name">' + esc(g.name) + '</b>' +
          '<div class="client-contact">' + contactRows + '</div>' +
          '<div class="client-chip-row">' + stChip + bChip + tChip + '</div>' +
        '</div>' +
        '<button class="mini" style="width:44px;height:44px;padding:0;flex:0 0 44px" aria-label="Expandir o contraer cliente" onclick="toggleCli(decodeURIComponent(\'' + encArg(g.key) + '\'))">' + ic(exp ? 'expand_less' : 'expand_more') + '</button>' +
      '</div>' + (exp ? body : miniLogos) + '</div>';
  }).join('');
}

function cliData(g){
  var pastDebt = 0, curDue = 0, prorationTotal = 0;
  var cutDates = [];
  var rows = g.it.map(function(x){
    var b = getBillingInfo(x.u);
    pastDebt += b.pastDebt;
    curDue += b.curDue;
    prorationTotal += (b.prorationDue || 0);
    if (!x.u.paused && b.nextDueISO) cutDates.push(b.nextDueISO);
    var effDt = x.u.cancelEffectiveDate ? parseFechaLocal(x.u.cancelEffectiveDate) : null;
    return {
      uid: x.u.id || '',
      cid: x.c.id,
      svc: x.c.name,
      pfl: x.u.pfl || '',
      pin: x.u.pin || '',
      day: x.u.day || 1,
      amt: +x.u.amount || 0,
      pastDebt: b.pastDebt,
      curDue: b.curDue,
      prorationDue: b.prorationDue || 0,
      prorationScheduled: b.prorationScheduled || 0,
      prorationDays: b.prorationDays || 0,
      totalPay: b.totalPay,
      statusText: b.statusText,
      shortStatus: b.shortStatus,
      badgeCls: b.badgeCls,
      nextCycleText: b.nextCycleText,
      nextDueISO: b.nextDueISO || '',
      cancelScheduled: !!x.u.cancelScheduled,
      cancelEffectiveDate: x.u.cancelEffectiveDate || '',
      cancelEffectiveText: effDt ? fmt(effDt) : (x.u.cancelEffectiveDate || ''),
      isUpToDate: b.isUpToDate,
      paused: !!x.u.paused,
      logo: x.c.logo || '',
      mode: x.c.mode || 'cred',
      login: x.u.paused ? '' : (x.c.login || ''),
      hasPw: !x.u.paused && !!x.c.pw,
      pw: ''
    };
  });
  cutDates.sort();
  var s = S.settings || {};
  var totalPay = Math.round((pastDebt + curDue + prorationTotal) * 100) / 100;
  return {
    name: g.name,
    phone: g.phone || '',
    email: g.email || '',
    billing: g.billing || 'propia',
    tag: (S.clientTags && S.clientTags[g.name.toLowerCase()]) || '',
    date: new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }),
    rows: rows,
    tot: g.tot,
    pastDebt: pastDebt,
    curDue: curDue,
    prorationTotal: Math.round(prorationTotal * 100) / 100,
    totalPay: totalPay,
    mainCutDateISO: cutDates[0] || '',
    incPw: false,
    owner: g.billing === 'efectivo' ? '' : (s.owner || ''),
    bank: g.billing === 'efectivo' ? '' : (s.bank || ''),
    clabe: g.billing === 'efectivo' ? '' : (s.clabe || ''),
    mpLink: g.billing === 'efectivo' ? '' : safeHttpsUrl(s.mpLink),
    adminWa: s.adminWa || ''
  };
}

/* =========================================================
   GENERADOR DE ESTADO DE CUENTA EN IMAGEN (PNG CANVAS)
   ========================================================= */
function roundRectPath(ctx, x, y, w, h, r){
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

async function shareOrDownloadStatementImage(){
  var d = TK_IMG;
  if (!d) return;
  toast('Generando imagen...');
  var s = S.settings || {};
  var billing = d.billing || 'propia';
  var owner = d.owner !== undefined ? d.owner : (billing === 'efectivo' ? '' : (s.owner || ''));
  var bank = d.bank !== undefined ? d.bank : (billing === 'efectivo' ? '' : (s.bank || ''));
  var clabe = d.clabe !== undefined ? d.clabe : (billing === 'efectivo' ? '' : (s.clabe || ''));
  var mpLink = d.mpLink !== undefined ? d.mpLink : (billing === 'efectivo' ? '' : (s.mpLink || ''));
  var payLines = [];
  if (billing === 'efectivo') payLines.push('Forma de pago: Efectivo');
  else if (billing === 'externa') payLines.push('Forma de pago: Somos Lank');
  if (owner) payLines.push('Titular: ' + owner);
  if (bank) payLines.push('Banco: ' + bank);
  if (clabe) payLines.push('CLABE / Cuenta: ' + clabe);
  if (mpLink) payLines.push('Mercado Pago: ' + mpLink);

  var credLines = [];
  if (d.incPw) {
    d.rows.forEach(function(r){
      if (!r.paused && r.mode !== 'fam' && (r.login || r.pw)) {
        credLines.push(r.svc + ': ' + (r.login || '-') + (r.pw ? '  |  Clave: ' + r.pw : ''));
      }
    });
  }

  /* Próximo corte: la fecha más cercana entre los servicios activos */
  var nextRow = null;
  d.rows.forEach(function(r){
    if (r.paused || !r.nextDueISO) return;
    if (!nextRow || r.nextDueISO < nextRow.nextDueISO) nextRow = r;
  });
  var nextTxt = nextRow ? ('Próximo corte ' + (nextRow.nextCycleText || ('día ' + (nextRow.day || ''))) + ' · ' + nextRow.svc) : '';

  var detailLines = [];
  if ((+d.pastDebt || 0) > 0) detailLines.push(['Saldo vencido', money(d.pastDebt), '#f87171']);
  if ((+d.curDue || 0) > 0) detailLines.push(['Ciclo actual', money(d.curDue), '#fafafa']);
  if ((+d.prorationTotal || 0) > 0) detailLines.push(['Prorrateo (cargo único)', money(d.prorationTotal), '#a8c7fa']);

  var W = 760, PAD = 48, rowH = 92;
  var H = 64 + 34 + 30 + 92 + (nextTxt ? 30 : 0) + detailLines.length * 28 + 28
        + d.rows.length * rowH + 84
        + (payLines.length ? (44 + payLines.length * 26 + 16) : 0)
        + (credLines.length ? (44 + credLines.length * 26 + 16) : 0)
        + 104;
  var dpr = 2;
  var canvas = document.createElement('canvas');
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  var ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  try { ctx.fontVariantNumeric = 'tabular-nums'; } catch (e) {}

  function fit(txt, maxW){
    txt = String(txt || '');
    if (ctx.measureText(txt).width <= maxW) return txt;
    while (txt.length > 1 && ctx.measureText(txt + '…').width > maxW) txt = txt.slice(0, -1);
    return txt + '…';
  }
  function statusOf(r){
    if (r.paused) return ['Pausado', '#fbbf24'];
    if (r.cancelScheduled) return ['Baja programada', '#fbbf24'];
    if (r.isUpToDate) return ['Al corriente', '#4ade80'];
    if (r.badgeCls === 'bad') return ['Vencido', '#f87171'];
    return ['Pendiente', '#fbbf24'];
  }

  /* Negro OLED, sin degradados ni brillo */
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);

  var y = 64;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#fafafa';
  ctx.font = '800 26px Inter, system-ui, sans-serif';
  ctx.fillText('Passly', PAD, y);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#a8c7fa';
  ctx.font = '600 17px Inter, system-ui, sans-serif';
  ctx.fillText('Estado de cuenta', W - PAD, y);

  y += 52;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#9ca3af';
  ctx.font = '500 18px Inter, system-ui, sans-serif';
  ctx.fillText(fit('Hola, ' + (d.name || 'Cliente'), W - PAD * 2), PAD, y);

  y += 44;
  ctx.fillStyle = '#9ca3af';
  ctx.font = '500 17px Inter, system-ui, sans-serif';
  ctx.fillText('Saldo pendiente', PAD, y);

  y += 72;
  ctx.fillStyle = '#fafafa';
  ctx.font = '800 64px Inter, system-ui, sans-serif';
  var amountTxt = money(d.totalPay || 0);
  ctx.fillText(amountTxt, PAD, y);
  var amountW = ctx.measureText(amountTxt).width;
  ctx.fillStyle = '#9ca3af';
  ctx.font = '600 18px Inter, system-ui, sans-serif';
  ctx.fillText('MXN', PAD + amountW + 14, y);

  if (nextTxt) {
    y += 36;
    ctx.fillStyle = '#9ca3af';
    ctx.font = '500 17px Inter, system-ui, sans-serif';
    ctx.fillText(fit(nextTxt, W - PAD * 2), PAD, y);
  }

  detailLines.forEach(function(ln){
    y += 30;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9ca3af';
    ctx.font = '500 16px Inter, system-ui, sans-serif';
    ctx.fillText(ln[0], PAD, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = ln[2];
    ctx.font = '700 16px Inter, system-ui, sans-serif';
    ctx.fillText(ln[1], W - PAD, y);
    ctx.textAlign = 'left';
  });

  /* Servicios como filas separadas por líneas, sin tarjetas */
  y += 28;
  d.rows.forEach(function(r){
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.strokeStyle = '#262626';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    var b = brand(r.logo, r.svc);
    roundRectPath(ctx, PAD, y + 22, 52, 52, 14);
    ctx.fillStyle = b.c;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 17px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(b.t, PAD + 26, y + 55);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#fafafa';
    ctx.font = '700 21px Inter, system-ui, sans-serif';
    ctx.fillText(fit(r.svc, 360), PAD + 72, y + 44);
    var profileTxt = r.mode === 'fam' ? 'Grupo familiar' : (r.pfl ? r.pfl : 'Acceso individual');
    var cutTxt = r.paused ? 'Pausado' : ('Corte ' + (r.nextCycleText || ('día ' + (r.day || ''))));
    ctx.fillStyle = '#9ca3af';
    ctx.font = '500 16px Inter, system-ui, sans-serif';
    ctx.fillText(fit(cutTxt + ' · ' + profileTxt, 360), PAD + 72, y + 70);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#fafafa';
    ctx.font = '700 21px Inter, system-ui, sans-serif';
    ctx.fillText(money(r.amt || 0), W - PAD, y + 44);
    var st = statusOf(r);
    ctx.font = '600 15px Inter, system-ui, sans-serif';
    var stW = ctx.measureText(st[0]).width;
    ctx.fillStyle = st[1];
    ctx.fillText(st[0], W - PAD, y + 70);
    ctx.beginPath();
    ctx.arc(W - PAD - stW - 14, y + 65, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'left';
    y += rowH;
  });

  /* Botón visual */
  y += 20;
  roundRectPath(ctx, PAD, y, W - PAD * 2, 64, 16);
  if ((+d.totalPay || 0) > 0) {
    ctx.fillStyle = '#2563eb';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Pagar ahora', W / 2, y + 41);
  } else {
    ctx.strokeStyle = '#262626';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    ctx.font = '700 20px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Al corriente', W / 2, y + 41);
  }
  y += 64;

  function infoBox(title, lines, mono){
    y += 16;
    var bh = 44 + lines.length * 26;
    roundRectPath(ctx, PAD, y, W - PAD * 2, bh, 16);
    ctx.fillStyle = '#0a0a0a';
    ctx.fill();
    ctx.strokeStyle = '#262626';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#a8c7fa';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText(title, PAD + 20, y + 28);
    ctx.fillStyle = '#fafafa';
    ctx.font = mono ? '600 15px "IBM Plex Mono", monospace' : '600 16px Inter, system-ui, sans-serif';
    lines.forEach(function(ln, idx){ ctx.fillText(fit(ln, W - PAD * 2 - 40), PAD + 20, y + 56 + idx * 26); });
    y += bh;
  }
  if (payLines.length) infoBox('DATOS PARA REALIZAR TU PAGO', payLines, false);
  if (credLines.length) infoBox('ACCESOS INCLUIDOS', credLines, true);

  y += 44;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#6b7280';
  ctx.font = '500 15px Inter, system-ui, sans-serif';
  ctx.fillText('Passly · Cloud NX', W / 2, y);

  canvas.toBlob(async function(blob){
    if (!blob) { toast('No se pudo generar la imagen'); return; }
    var fileName = 'Estado_Cuenta_' + (d.name || 'Cliente').replace(/[^a-zA-Z0-9_-]/g, '_') + '.png';
    var file = new File([blob], fileName, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: 'Estado de cuenta — ' + d.name,
          text: 'Estado de cuenta de ' + d.name + ' (' + (d.totalPay > 0 ? money(d.totalPay) : 'Al corriente') + ')'
        });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
    toast('Imagen descargada');
  }, 'image/png');
}

function ticket(cid, id){
  var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === id; })[0], bill = getBillingInfo(u);
  TK_IMG = {
    name: u.name,
    date: new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }),
    pastDebt: bill.pastDebt,
    curDue: bill.curDue,
    prorationTotal: bill.prorationDue || 0,
    totalPay: bill.totalPay,
    incPw: false,
    billing: (S.clientBilling && S.clientBilling[u.name.trim().toLowerCase()]) || 'propia',
    rows: [{ cid: c.id, svc: c.name, pfl: u.pfl || '', pin: u.pin || '', day: u.day || 1, amt: +u.amount || 0, totalPay: bill.totalPay, statusText: bill.statusText, shortStatus: bill.shortStatus, badgeCls: bill.badgeCls, nextCycleText: bill.nextCycleText, nextDueISO: bill.nextDueISO || '', paused: !!u.paused, cancelScheduled: !!u.cancelScheduled, isUpToDate: bill.isUpToDate, logo: c.logo || '', mode: c.mode || 'cred', login: c.login || '', hasPw: !!c.pw, pw: '' }]
  };
  var prorTxtLine = (bill.prorationDue > 0) ? ('\n• Prorrateo (cargo único' + (bill.prorationDays ? ' ' + bill.prorationDays + 'd' : '') + '): ' + money(bill.prorationDue)) : '';
  TB = 'ESTADO DE CUENTA — Passly\nCliente: ' + u.name + '\nServicio: ' + c.name + (u.pfl ? ' (' + u.pfl + (u.pin ? ' • PIN ' + u.pin : '') + ')' : '') + '\nEstatus: ' + bill.statusText + '\n\n• Saldo vencido: ' + money(bill.pastDebt) + '\n• Ciclo actual: ' + money(bill.curDue) + prorTxtLine + '\n• Total a pagar: ' + (bill.isUpToDate ? '$0 (Al corriente)' : money(bill.totalPay)) + payInfo();
  TK = TB; PH = u.phone || '';
  var opt = (c.mode !== 'fam' && (c.login || c.pw)) ? (c.pw && !KEY_CRYPTO ? '<button class="mini" style="margin-top:14px" onclick="withKey(function(){ticket(\'' + cid + '\',\'' + id + '\')})">Desbloquear para adjuntar clave</button>' : '<label class="chk"><input type="checkbox" id="inc" onchange="tkPw(\'' + cid + '\')"> Incluir usuario y contraseña</label>') : '';
  openS('<h2>Estado de cuenta</h2><div class="tkc" style="white-space:pre-wrap;font-family:&quot;IBM Plex Mono&quot;,ui-monospace,Menlo,Consolas,monospace;font-size:13px" id="tk"></div>' + opt +
    '<div class="acts"><button class="btn" onclick="shareOrDownloadStatementImage()">'+ic('image')+' Enviar / Guardar Imagen</button></div>' +
    '<div class="acts" style="margin-top:10px"><button class="btn g" onclick="copyTxt(TK)">'+ic('content_copy')+' Copiar texto</button>' + (u.phone ? '<a class="btn w" id="wa" target="_blank" rel="noopener" href="' + waLink(u.phone, TK) + '">'+ic('chat')+' WhatsApp</a>' : '') + '</div>');
  showTk();
}
function tkPw(cid){
  var c = findAcc(cid);
  if (!$('#inc').checked) {
    TK = TB;
    if (TK_IMG) TK_IMG.incPw = false;
    showTk();
    return;
  }
  var add = function(p){
    TK = TB + '\n\nAcceso:\n• Usuario: ' + (c.login || '-') + (p ? '\n• Contraseña: ' + p : '');
    if (TK_IMG) { TK_IMG.incPw = true; if (TK_IMG.rows[0]) TK_IMG.rows[0].pw = p; }
    showTk();
  };
  if (c.pw) dec(c.pw).then(add); else add('');
}
function waLink(p, t){ p = String(p || '').replace(/\D/g, ''); if (p.length === 10) p = '52' + p; return 'https://wa.me/' + p + '?text=' + encodeURIComponent(t); }
function showTk(){ var el = $('#tk'); if (el) el.textContent = TK; var a = $('#wa'); if (a) a.href = waLink(PH, TK); }
function payInfo(){ var s = S.settings || {}, a = []; if (s.owner) a.push('Titular: ' + s.owner); if (s.bank) a.push('Banco: ' + s.bank); if (s.clabe) a.push('CLABE/Cuenta: ' + s.clabe); if (s.mpLink) a.push('Mercado Pago: ' + s.mpLink); return a.length ? '\n\nDatos de pago:\n' + a.join('\n') : ''; }
function toast(t){ var e = document.createElement('div'); e.className = 'toast'; e.textContent = t; document.body.appendChild(e); setTimeout(function(){ e.remove(); }, 2300); }
function copyTxt(t){ vib(30); if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function(){ toast('Copiado'); }); else { var a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); toast('Copiado'); } catch(e){} a.remove(); } }
function pwGet(id, fn){ var c = findAcc(id); if (DEMO_MODE) { fn(c.pw || ''); return; } withKey(function(){ dec(c.pw).then(fn); }); }
function pwView(id){ var e = $('#pw-' + id); if (e.dataset.v) { e.textContent = '••••••••'; delete e.dataset.v; return; } pwGet(id, function(t){ e.textContent = t; e.dataset.v = "1"; setTimeout(function(){ e.textContent = '••••••••'; delete e.dataset.v; }, 15000); }); }
function pwCopy(id){ pwGet(id, copyTxt); }

function welcomeCard(cid, id){
  var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === id; })[0];
  var showModal = function(pwText){
    var text = '🎉 ¡Bienvenido a tu suscripción!\nHola ' + u.name + ', ya está listo tu acceso:\n\n• Servicio: ' + c.name + '\n' + (u.pfl ? '• Perfil: ' + u.pfl + (u.pin ? ' (PIN ' + u.pin + ')\n' : '\n') : '') + (c.mode !== 'fam' ? '• Usuario: ' + (c.login || '-') + '\n• Contraseña: ' + (pwText || '••••••••') + '\n' : '') + '• Mensualidad: ' + money(u.amount) + '\n• Día de cobro: ' + u.day + ' de cada mes' + payInfo();
    openS('<h2>Tarjeta de bienvenida</h2><div class="tkc" style="white-space:pre-wrap;font-family:&quot;IBM Plex Mono&quot;,ui-monospace,Menlo,Consolas,monospace;font-size:13px">' + esc(text) + '</div><div class="acts"><button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(text) + '\'))">Copiar</button></div>' + (u.phone ? '<a class="btn w" target="_blank" rel="noopener" style="margin-top:10px;display:flex" href="' + waLink(u.phone, text) + '">'+ic('chat')+' WhatsApp</a>' : ''));
  };
  if (c.mode !== 'fam' && c.pw) { if (DEMO_MODE) showModal(c.pw || ''); else if (KEY_CRYPTO) dec(c.pw).then(showModal); else withKey(function(){ dec(c.pw).then(showModal); }); } else showModal('');
}
function pwdNotice(cid){
  var c = findAcc(cid);
  var showModal = function(pwText){
    var text = '📢 AVISO DE ACTUALIZACIÓN DE ACCESO\nServicio: ' + c.name + '\n\n👤 Usuario: ' + (c.login || '-') + '\n🔑 Nueva contraseña: ' + (pwText || '-');
    openS('<h2>Aviso de nueva contraseña</h2><div class="tkc" style="white-space:pre-wrap;font-family:&quot;IBM Plex Mono&quot;,ui-monospace,Menlo,Consolas,monospace;font-size:13px">' + esc(text) + '</div><div class="acts"><button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(text) + '\'))">Copiar</button></div>');
  };
  if (c.pw) { if (KEY_CRYPTO) dec(c.pw).then(showModal); else withKey(function(){ dec(c.pw).then(showModal); }); } else showModal('');
}

function cliText(){
  var d = CT, lines = ['ESTADO DE CUENTA — Passly', 'Cliente: ' + d.name, 'Fecha: ' + d.date, '', 'Detalle de servicios:'];
  d.rows.forEach(function(r){ lines.push('• ' + r.svc + (r.pfl ? ' [' + r.pfl + ']' : '') + ': ' + (r.isUpToDate ? 'Al corriente — Próx: ' + r.nextCycleText : money(r.totalPay) + ' (' + r.statusText + ')')); });
  lines.push('', 'Saldo vencido: ' + money(d.pastDebt), 'Ciclo actual: ' + money(d.curDue));
  if (+d.prorationTotal > 0) lines.push('Prorrateo (cargo único): ' + money(d.prorationTotal));
  lines.push('TOTAL A PAGAR: ' + (d.totalPay > 0 ? money(d.totalPay) : '$0 (Al corriente)'));
  if (d.incPw) { var creds = d.rows.filter(function(r){ return !r.paused && r.mode !== 'fam' && (r.login || r.pw); }); if (creds.length) { lines.push('', 'Accesos:'); creds.forEach(function(r){ lines.push('— ' + r.svc + ': ' + (r.login || '-') + (r.pw ? ' / ' + r.pw : '')); }); } }
  return lines.join('\n') + payInfo();
}
async function toggleCliPw(){ var chk = $('#incCli'); if (!chk || !chk.checked) { CT.incPw = false; updateCliUI(); return; } for (var i = 0; i < CT.rows.length; i++) { var r = CT.rows[i]; if (!r.paused && r.mode !== 'fam' && r.hasPw && !r.pw) { var c = findAcc(r.cid); if (c && c.pw) r.pw = await dec(c.pw); } } CT.incPw = true; updateCliUI(); }
function updateCliUI(){ var a = $('#waCli'); if (a && CT.phone) a.href = waLink(CT.phone, cliText()); }
function ticketCli(i){
  var g = CL[i]; if (!g) return; CT = cliData(g); TK_IMG = CT; var d = CT;
  var hasAnyCred = d.rows.some(function(r){ return r.mode !== 'fam' && (r.login || r.hasPw); });
  var needsUnlock = d.rows.some(function(r){ return r.mode !== 'fam' && r.hasPw; }) && !KEY_CRYPTO;
  var optCred = hasAnyCred ? (needsUnlock ? '<button class="mini" style="margin-top:12px" onclick="withKey(function(){ticketCli(' + i + ')})">Desbloquear claves</button>' : '<label class="chk"><input type="checkbox" id="incCli" onchange="toggleCliPw()"> Incluir correos y contraseñas</label>') : '';
  var prorLineHtml = (+d.prorationTotal > 0) ? '<div class="tt"><span>Prorrateo (cargo único)</span><b style="color:var(--primary)">' + money(d.prorationTotal) + '</b></div>' : '';
  openS('<h2>Estado de cuenta — ' + esc(d.name) + '</h2><div class="tkc">' + d.rows.map(function(r){ return '<div class="tr">' + badge({ logo: r.logo, name: r.svc }, 1) + '<div class="grow"><b>' + esc(r.svc) + '</b><small>' + esc(r.statusText) + '</small></div><div class="ta"><b>' + (r.isUpToDate ? '$0' : money(r.totalPay)) + '</b><span class="chip ' + r.badgeCls + '">' + esc(r.shortStatus) + '</span></div></div>'; }).join('') + '<div class="tt"><span>Saldo vencido</span><b>' + money(d.pastDebt) + '</b></div><div class="tt"><span>Ciclo actual</span><b>' + money(d.curDue) + '</b></div>' + prorLineHtml + '<div class="tt total"><span>Total a pagar</span><b style="color:' + (d.totalPay > 0 ? 'var(--primary)' : 'var(--ok)') + '">' + (d.totalPay > 0 ? money(d.totalPay) : '$0') + '</b></div></div>' + optCred +
    '<div class="acts"><button class="btn" onclick="shareOrDownloadStatementImage()">'+ic('image')+' Enviar / Guardar Imagen</button></div>' +
    '<div class="acts" style="margin-top:10px"><button class="btn g" onclick="copyTxt(cliText())">'+ic('content_copy')+' Copiar texto</button>' + (g.phone ? '<a class="btn w" id="waCli" target="_blank" rel="noopener" href="' + waLink(g.phone, cliText()) + '">'+ic('chat')+' WhatsApp</a>' : '') + '</div>');
}
function ticketCliFor(cid, uid){ var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === uid; })[0], k = u.name.trim().toLowerCase(); buildClientList(); var idx = CL.findIndex(function(g){ return g.name.toLowerCase() === k; }); if (idx >= 0) ticketCli(idx); }

/* =========================================================
   AJUSTES CON DATOS DE COBRO BLOQUEADOS UNA VEZ GUARDADOS
   ========================================================= */
function hasSavedBilling(){
  var s = S.settings || {};
  return !!(s.owner || s.bank || s.clabe || s.mpLink || s.adminWa);
}

function sets(){
  var s = S.settings || {};
  var curTheme = s.theme || localStorage.getItem('passly-theme-v7') || 'light';
  var curAccent = s.accent || localStorage.getItem('passly-accent-v7') || '#2563eb';
  var notifSt = ('Notification' in window) ? Notification.permission : 'unsupported';
  var billingLocked = hasSavedBilling() && !EDIT_BILLING;

  var themePickerHtml = '<div class="theme-grid">' +
    '<button type="button" class="th-btn' + (curTheme === 'light' ? ' on' : '') + '" onclick="setThemePref(\'light\',null)"><span class="th-dot" style="background:#f4f6fb"></span>Claro v7</button>' +
    '<button type="button" class="th-btn' + (curTheme === 'oled' ? ' on' : '') + '" onclick="setThemePref(\'oled\',null)"><span class="th-dot" style="background:#000000"></span>Negro OLED</button>' +
    '<button type="button" class="th-btn' + (curTheme === 'slate' ? ' on' : '') + '" onclick="setThemePref(\'slate\',null)"><span class="th-dot" style="background:#0b1120"></span>Grafito</button>' +
  '</div>';

  var accentPickerHtml = '<div class="swatch-row">' +
    ACCENTS.map(function(sw){
      return '<button type="button" class="sw' + (curAccent.toLowerCase() === sw[0] ? ' on' : '') + '" style="background:' + sw[0] + '" title="' + sw[1] + '" onclick="setThemePref(null,\'' + sw[0] + '\')"></button>';
    }).join('') +
    '<input type="color" class="sw-pick" value="' + esc(curAccent) + '" title="Color personalizado" onchange="setThemePref(null,this.value)">' +
  '</div>';

  var billingCardHtml = '';
  if (billingLocked) {
    billingCardHtml =
      '<div class="card sets-form">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">' +
          '<h2 style="margin:0">Datos de cobro</h2>' +
          '<span class="chip ok">'+ic('lock', 'font-size:14px')+' Guardados</span>' +
        '</div>' +
        '<div class="tkc" style="margin:8px 0 14px">' +
          (s.owner ? '<div class="tt"><span>Titular</span><b>' + esc(s.owner) + '</b></div>' : '') +
          (s.bank ? '<div class="tt"><span>Banco receptor</span><b>' + esc(s.bank) + '</b></div>' : '') +
          (s.clabe ? '<div class="tt"><span>CLABE / tarjeta</span><span style="display:flex;align-items:center;gap:8px"><b>' + esc(s.clabe) + '</b><button type="button" class="mini" onclick="copyTxt(decodeURIComponent(\'' + encArg(s.clabe) + '\'))">Copiar</button></span></div>' : '') +
          (s.mpLink ? '<div class="tt"><span>Mercado Pago</span><b style="font-size:13px;max-width:200px;overflow:hidden;text-overflow:ellipsis">' + esc(s.mpLink) + '</b></div>' : '') +
          (s.adminWa ? '<div class="tt"><span>WhatsApp soporte</span><b>' + esc(s.adminWa) + '</b></div>' : '') +
        '</div>' +
        '<button type="button" class="btn g" style="width:100%" onclick="EDIT_BILLING=true;render()">'+ic('edit')+' Editar datos de cobro</button>' +
      '</div>';
  } else {
    billingCardHtml =
      '<div class="card sets-form">' +
        '<h2 style="margin:0 0 8px">Datos de cobro</h2>' +
        '<label>Nombre del titular</label><input id="s1" value="' + esc(s.owner || '') + '">' +
        '<label>Banco receptor</label><input id="s2" value="' + esc(s.bank || '') + '">' +
        '<label>CLABE o tarjeta</label><input id="s3" inputmode="numeric" value="' + esc(s.clabe || '') + '">' +
        '<label>Link de pago Mercado Pago (opcional)</label><input id="sMp" value="' + esc(s.mpLink || '') + '" placeholder="https://link.mercadopago.com.mx/...">' +
        '<label>Tu WhatsApp de soporte (10 dígitos)</label><input id="sWa" type="tel" inputmode="numeric" value="' + esc(s.adminWa || '') + '">' +
        '<div class="acts">' +
          (hasSavedBilling() ? '<button type="button" class="btn g" onclick="EDIT_BILLING=false;render()">Cancelar</button>' : '') +
          '<button type="button" class="btn" onclick="saveBillingOnly()">'+ic('lock')+' Guardar datos de cobro</button>' +
        '</div>' +
      '</div>';
  }

  var emailOk = true; /* Correos por Resend vía Worker, sin claves en la app */
  var themeVal = curTheme === 'light' ? 'Claro' : 'Oscuro';
  var vaultVal = S.vault ? 'Cifrada' : 'Bloqueada';
  var alertCount = 0;
  (function(){
    var now = Date.now(), per = {};
    ADMIN_AUDIT_LOGS.forEach(function(l){
      var ts = getTsMs(l.timestamp) || l.timestampMs || 0;
      if (!ts) return;
      var name = l.clientName || 'Cliente';
      per[name] = per[name] || { h: 0, d: 0 };
      if (now - ts <= 3600000) per[name].h++;
      if (now - ts <= 86400000) per[name].d++;
    });
    Object.keys(per).forEach(function(name){ if (per[name].h >= AUDIT_ALERT_HOUR || per[name].d >= AUDIT_ALERT_DAY) alertCount++; });
  })();

  function row(icon, label, val, onclick, valCls){
    return '<button type="button" class="settings-row" onclick="' + onclick + '">' +
      '<span class="sr-ico">' + ic(icon) + '</span>' +
      '<span class="sr-txt"><b>' + label + '</b>' +
      (val ? '<small class="sr-val' + (valCls ? ' ' + valCls : '') + '">' + val + '</small>' : '') +
      '</span>' +
      '<span class="sr-chev">' + ic('chevron_right') + '</span></button>';
  }
  function group(label, rows){ return '<div class="settings-label">' + label + '</div><div class="settings-group">' + rows + '</div>'; }

  var profileHtml = '<button type="button" class="sets-profile" style="width:100%;text-align:left;cursor:pointer;font:inherit;color:var(--tx)" onclick="go(\'profile\')">' + adminAvatarHtml('') +
    '<div style="flex:1;min-width:0"><b>' + esc(adminDisplayName()) + '</b><small>Administrador</small></div>' + ic('chevron_right') + '</button>';

  var aparienciaHtml = '<div class="card sets-form">' +
    '<h2 style="margin:0 0 8px">Tema y color de marca</h2>' +
    '<label>Tema de interfaz</label>' + themePickerHtml +
    '<label>Color de acento</label>' + accentPickerHtml +
  '</div>';

  var correoHtml = '<div class="card sets-form">' +
    '<h2 style="margin:0 0 8px">Correo automático</h2>' +
    '<p><span class="chip ok">Resend conectado</span></p>' +
    '<p>Los avisos por correo salen solos desde Passly: registro, alta y baja de servicio, pagos y cambio de contraseña. El aviso de nuevo inicio de sesión está pausado.</p>' +
    '<p style="color:var(--mu);font-size:13px">No hay que pegar ninguna clave aquí: el envío vive en el Worker de Cloudflare.</p>' +
  '</div>';

  if (!LOGIN_LOGS && !LOGIN_LOGS_LOADING) setTimeout(loadLoginLogs, 0);
  var sessVal = LOGIN_LOGS ? sessionGroups().length + ' activas' : '';
  var avisosHtml = group('Avisos',
    row('notifications', 'Notificaciones', notifSt === 'granted' ? 'Activadas' : 'Desactivadas', 'askNotifPerm()') +
    row('mail', 'Correo automático', emailOk ? 'Conectado' : 'Sin configurar', "openSetsSec('correo')")
  );
  var datosHtml = group('Datos',
    row('cloud_sync', 'Respaldo y exportar', '', 'backup()') +
    row('info', 'Acerca de Passly', '', 'openAbout()')
  );
  var cuentaHtml = profileHtml + group('Cuenta',
    row('account_circle', 'Perfil', esc(adminDisplayName()), "go('profile')") +
    row('payments', 'Datos de cobro', hasSavedBilling() ? 'Guardados' : 'Pendiente', "openSetsSec('cobros')")
  );

  var sections = {
    cuenta: { t: 'Cuenta', icon: 'account_circle', html: cuentaHtml },
    cobros: { t: 'Cobros', icon: 'payments', html: billingCardHtml },
    apariencia: { t: 'Apariencia', icon: 'contrast', html: aparienciaHtml },
    correo: { t: 'Correo', icon: 'mail', html: correoHtml + group('Avisos', row('notifications', 'Notificaciones', notifSt === 'granted' ? 'Activadas' : 'Desactivadas', 'askNotifPerm()')) },
    avisos: { t: 'Avisos', icon: 'notifications', html: avisosHtml },
    datos: { t: 'Datos', icon: 'dataset', html: datosHtml }
  };
  if (!sections[SETS_SEC]) SETS_SEC = 'cuenta';
  if (SETS_DETAIL === 'sesiones') return sessionsHtml();
  var isDesktop = !!(window.matchMedia && window.matchMedia('(min-width: 900px)').matches);

  if (isDesktop) {
    var subHtml = '<nav class="sets-sub" aria-label="Secciones de Ajustes">' +
      ['cuenta','cobros','apariencia','correo','datos'].map(function(k){
        return '<button type="button" class="sets-sub-item' + (SETS_SEC === k ? ' on' : '') + '" onclick="openSetsSec(\'' + k + '\')"><span class="sr-ico">' + ic(sections[k].icon) + '</span>' + sections[k].t + '</button>';
      }).join('') +
      '<div class="sets-sub-logout"><button type="button" onclick="doLogout()">' + ic('logout') + ' Cerrar sesión</button></div></nav>';
    return '<div class="page-head"><div><h1>Ajustes</h1><p>Apariencia, datos de cobro, correos y seguridad</p></div></div>' +
      '<div class="sets-layout">' + subHtml + '<div class="sets-content">' + sections[SETS_SEC].html + '</div></div>';
  }

  if (SETS_DETAIL && sections[SETS_DETAIL]) {
    return '<button type="button" class="sets-back" onclick="SETS_DETAIL=\'\';render()">‹ Ajustes</button>' +
      '<div class="page-head"><div><h1>' + sections[SETS_DETAIL].t + '</h1></div></div>' +
      sections[SETS_DETAIL].html;
  }

  return '<div class="page-head"><div><h1>Ajustes</h1></div></div>' +
    profileHtml +
    group('Cuenta',
      row('account_circle', 'Perfil', esc(adminDisplayName()), "go('profile')") +
      row('payments', 'Datos de cobro', hasSavedBilling() ? 'Guardados' : 'Pendiente', "openSetsSec('cobros')")
    ) +
    group('Apariencia',
      row('contrast', 'Tema y color de marca', themeVal, "openSetsSec('apariencia')")
    ) +
    avisosHtml +
    datosHtml +
    '<button type="button" class="sets-logout" onclick="doLogout()">' + ic('logout') + ' Cerrar sesión</button>';
}
function openSetsSec(k){ SETS_SEC = k; SETS_DETAIL = k; render(); window.scrollTo(0,0); }
function saveBillingOnly(){
  if (!S.settings) S.settings = {};
  S.settings.owner = $('#s1').value.trim();
  S.settings.bank = $('#s2').value.trim();
  S.settings.clabe = $('#s3').value.trim();
  S.settings.mpLink = $('#sMp').value.trim();
  S.settings.adminWa = $('#sWa').value.replace(/\D/g, '');
  EDIT_BILLING = false;
  save(); toast('Datos de cobro guardados y bloqueados'); render();
}
function backup(){
  openS('<h2>' + ic('cloud_sync') + ' Respaldo y exportar</h2>' +
    '<p>Descarga tu respaldo como archivo JSON o importa uno que hayas guardado antes. Importar reemplaza los datos actuales.</p>' +
    '<div class="acts" style="flex-direction:column;align-items:stretch">' +
    '<button type="button" class="btn" onclick="downloadBackup()">' + ic('file_download') + ' Descargar respaldo JSON</button>' +
    '<button type="button" class="btn g" onclick="document.getElementById(\'bkFile\').click()">' + ic('file_upload') + ' Importar JSON</button>' +
    '<input id="bkFile" type="file" accept=".json,application/json" style="display:none" onchange="impFile(this)">' +
    '</div><p id="msg" style="margin-top:10px"></p>');
}
function downloadBackup(){
  try {
    var blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'passly-respaldo-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
    S.lastBackup = Date.now(); save();
    toast('Respaldo descargado');
  } catch (e) { say('No se pudo descargar el respaldo'); }
}
function impFile(inp){
  var f = inp.files && inp.files[0];
  inp.value = '';
  if (!f) return;
  var r = new FileReader();
  r.onload = function(){
    try {
      var d = JSON.parse(String(r.result || ''));
      if (!d || !Array.isArray(d.accounts)) throw 0;
      if (!confirm('Importar este respaldo reemplaza tus datos actuales. ¿Continuar?')) return;
      S = sanitizeState(d); S.lastBackup = Date.now(); applyTheme(); save(); closeS(); render(); toast('Datos restaurados');
    } catch (e) { say('JSON inválido: el archivo no es un respaldo de Passly'); }
  };
  r.onerror = function(){ say('No se pudo leer el archivo'); };
  r.readAsText(f);
}

var SEL = '';
var PLAT = [['netflix','Netflix','#e50914','N'],['hbo','Max','#002be7','max'],['prime','Prime Video','#00a8e1','prime'],['disney','Disney+','#113ccf','D+'],['spotify','Spotify','#1db954','S'],['youtube','YouTube','#ff0033','▶'],['apple','Apple TV+','#2c2c31','tv+'],['paramount','Paramount+','#0064ff','P+'],['crunchy','Crunchyroll','#f47521','CR'],['vix','ViX','#ff6a00','ViX'],['canva','Canva','#00a7b0','C'],['google','Google One','#4285f4','1']];
function brand(l, n){ for (var i = 0; i < PLAT.length; i++) if (PLAT[i][0] === l) return { c: PLAT[i][2], t: PLAT[i][3] }; return { c: '#334155', t: (String(n||'?').trim().charAt(0).toUpperCase() || '?') }; }
function badge(c, sz){
  var cls = sz === 2 ? 'lg xs' : (sz === 1 ? 'lg sm' : 'lg');
  var l = c.logo || '';
  if (isSafeDataImage(l)) return '<img class="' + cls + '" src="' + esc(l) + '" alt="">';
  var b = brand(l, c.name);
  return '<span class="' + cls + '" style="background:' + b.c + '">' + esc(b.t) + '</span>';
}
function platPicker(){ var h = '<div class="plat">'; PLAT.forEach(function(p){ h += '<button type="button" class="pb' + (SEL === p[0] ? ' on' : '') + '" onclick="pickP(\'' + p[0] + '\')"><span class="lg sm" style="background:' + p[2] + '">' + esc(p[3]) + '</span>' + esc(p[1]) + '</button>'; }); return h + '</div><div style="display:flex;gap:8px;margin-top:10px"><button type="button" class="mini" onclick="document.getElementById(\'lf\').click()">Subir logo</button><button type="button" class="mini" onclick="pickP(\'\')">Quitar</button><input id="lf" type="file" accept="image/*" style="display:none" onchange="upLogo(this)"></div>'; }
function pickP(k){ SEL = k; var btns = document.querySelectorAll('.plat .pb'); for (var i = 0; i < btns.length; i++) btns[i].className = 'pb' + (PLAT[i][0] === k ? ' on' : ''); }
function upLogo(inp){ var f = inp.files && inp.files[0]; if (!f) return; var r = new FileReader(); r.onload = function(){ var im = new Image(); im.onload = function(){ var c = document.createElement('canvas'); c.width = c.height = 96; var x = c.getContext('2d'), m = Math.min(im.width, im.height); x.drawImage(im, (im.width - m) / 2, (im.height - m) / 2, m, m, 0, 0, 96, 96); pickP(c.toDataURL('image/png')); toast('Logo listo'); }; im.src = r.result; }; r.readAsDataURL(f); }
function modeSw(){ var c = $('#cred'); if (c) c.style.display = $('#f12').value === 'fam' ? 'none' : ''; }

/* =========================================================
   ARRANQUE Y MANEJO DE SESIÓN SIN BLOQUEO EN MÓVIL
   ========================================================= */
async function handleUserSession(user){
  if (!user) return;
  if (ACTIVE_SESSION_UID === user.uid && USER_ROLE) return;
  if (await checkRevokedSession(user)) return;
  ACTIVE_SESSION_UID = user.uid;
  CUR_USER = user;
  LOGIN_LOADING = false;
  LOGIN_MODAL = false;

  if (user.uid === ADMIN_UID) {
    USER_ROLE = 'admin';
    S = sanitizeState(S);
    applyTheme();
    render();
    recordLogin(user, 'admin', 'Administrador');
    try {
      var doc = await withTimeout(db.collection('admin').doc('datos').get(), 6000);
      if (doc.exists) {
        S = sanitizeState(doc.data());
        applyTheme();
        try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e) {}
        render();
      } else if (S.accounts && S.accounts.length) {
        save();
      }
    } catch (e) { console.error('Admin sync load:', e); }
    try {
      syncCatalog();
      startAdminInviteListener();
      startAdminReqListener();
      startAdminSubReqListener();
      startAdminAuditListener();
      checkPaymentMailReminders();
    } catch (e) { console.error(e); }
  } else {
    USER_ROLE = 'client';
    document.body.className = 'client-mode';
    $('#mainNav').style.display = 'none';
    $('#app').innerHTML = '<div class="content-area"><div class="cp-empty" role="status" aria-live="polite"><div class="spinner lg-spin" style="margin:0 auto 14px"></div><h2>Cargando tu portal...</h2><p>Obteniendo tus servicios y estado de cuenta</p><div class="skeleton-wrap" aria-hidden="true"><div class="skeleton sk-lg"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton sk-sm"></div></div></div></div>';
    try {
      var results = await Promise.all([
        withTimeout(db.collection('portal').doc(user.uid).get(), 6000).catch(function(){ return null; }),
        withTimeout(db.collection('catalog').doc('public').get(), 6000).catch(function(){ return null; }),
        loadClientReqs(),
        loadClientSubReqs()
      ]);
      var pdoc = results[0], cdoc = results[1];
      PORTAL_DATA = (pdoc && pdoc.exists) ? pdoc.data() : null;
      CATALOG_DATA = (cdoc && cdoc.exists && cdoc.data().items) ? cdoc.data().items : [];
      /* Puerta del portal (v15.2.2): el portal solo está activo si el
         doc existe y tiene al menos una fila activa (no pausada). Sin
         portal activo no se muestran credenciales ni servicios, y no
         se inician avisos ni FCM: así un cliente eliminado no vuelve
         a registrar tokens ni a recibir push. El listener del propio
         doc sí se inicia siempre, para que el portal se active en
         vivo cuando el admin lo publique. */
      CLIENT_PORTAL_ACTIVE = !!(PORTAL_DATA && (PORTAL_DATA.rows || []).some(function(r){ return !r.paused; }));
      /* Reintento de bienvenida si el correo de registro no salió. */
      try {
        var pw2 = JSON.parse(localStorage.getItem('passly_pending_welcome') || 'null');
        if (pw2 && pw2.uid === user.uid && pw2.email) {
          sendPasslyMail('registro', pw2.email, pw2.vars || {}, pw2.uid).then(function(ok){
            if (ok) { try { localStorage.removeItem('passly_pending_welcome'); } catch(e){} }
          });
        }
      } catch(e){}
      recordLogin(user, 'client', PORTAL_DATA ? PORTAL_DATA.name : user.email);
      if (CLIENT_PORTAL_ACTIVE) {
        CLIENT_NOTIF_STARTED = true;
        startClientNoticeListener();
        startClientSubReqListener();
      }
    } catch (e) { PORTAL_DATA = null; CLIENT_PORTAL_ACTIVE = false; }
    startClientPortalListener();
    startClientReqListener();
    renderClientPortal();
  }
  try { if (USER_ROLE !== 'client' || CLIENT_PORTAL_ACTIVE) setupFCM(user, USER_ROLE); } catch (e) {}
  if (USER_ROLE === 'client' && CLIENT_PORTAL_ACTIVE) { try { maybeAskNotifPrompt(); } catch (e) {} }
}

renderLogin(false);

if (FB_READY && auth) {
  auth.onAuthStateChanged(function(user){
    if (DEMO_MODE) return;
    if (!user) {
      ACTIVE_SESSION_UID = null;
      CUR_USER = null;
      USER_ROLE = null;
      CLIENT_PORTAL_ACTIVE = false;
      CLIENT_NOTIF_STARTED = false;
      LOGIN_LOGGED = false;
      LOGIN_LOADING = false;
      renderLogin(false);
      return;
    }
    handleUserSession(user);
  });

/* Cuenta inhabilitada durante una sesión abierta (v15.2.2): al volver
   a la pestaña se comprueba si la cuenta sigue habilitada. Si Firebase
   responde auth/user-disabled se cierra la sesión con ese mensaje en
   vez de un error genérico. Otros errores (p. ej. sin conexión) se
   ignoran para no cerrar sesiones por un fallo de red. */
document.addEventListener('visibilitychange', function(){
  if (document.visibilityState !== 'visible') return;
  if (DEMO_MODE || !auth || !auth.currentUser) return;
  checkRevokedSession(auth.currentUser);
  auth.currentUser.reload().catch(function(e){
    if (e && e.code === 'auth/user-disabled') {
      doLogout();
      LOGIN_ERR = 'Esta cuenta está inhabilitada. Contacta a tu administrador.';
      renderLogin(true);
    }
  });
});
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', function(){
    navigator.serviceWorker.register('./sw.js').catch(function(){});
  });
}
