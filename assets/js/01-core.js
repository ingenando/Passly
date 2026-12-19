/* Passly 01-core: configuración, estado global, tema, utilidades, render admin, sheet e historial interno. Script clásico: funciones globales para onclick. */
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
var AUDIT_FILTER = 'today', AUDIT_SEARCH = '', AUDIT_PERSON = '', REQ_TAB = 'pending', REQ_FILTER = 'all';
var COB_FILTER = 'all', COB_SEARCH = '', CLIENT360_KEY = '', CLIENT360_TAB = 'servicios', PENDING_RENDER = false;
var AUDIT_SEL = '', AUDIT_DETAIL_OPEN = false, AUDIT_ACK = {}, AUDIT_DETAIL_TXT = ''; /* Fase 4: estado de presentación de Actividad */
var PENDING_SUB_REQUEST_ID = null, PENDING_SUB_PRORRATEO = null;
var unsubClientReqs = null;
var ADMIN_REQS = [], RECENT_ACTIVATIONS = [], unsubReqs = null, unsubNotices = null, unsubInvites = null;
var unsubSubReqs = null, unsubClientSubReqs = null, unsubAudit = null, unsubClientPortal = null;
var noticesInitialized = false, invitesInitialized = false, LOGIN_LOGGED = false;
var GEO_API_URL = 'https://passly.cloud-nx.com/api/geo';
var PUSH_API_URL = 'https://passly.cloud-nx.com/api/send-push';
var MAIL_API_URL = 'https://passly.cloud-nx.com/api/send-mail';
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
function sanitizeState(obj){
  if (!obj || typeof obj !== 'object') obj = {};
  if (!Array.isArray(obj.accounts)) obj.accounts = [];
  obj.accounts.forEach(function(c){ if (!c) return; if (!Array.isArray(c.users)) c.users = []; if (c.name) c.name = cleanSvcName(c.name); });
  if (!obj.settings || typeof obj.settings !== 'object') obj.settings = {};
  if (!obj.portalMap || typeof obj.portalMap !== 'object') obj.portalMap = {};
  if (!obj.clientTags || typeof obj.clientTags !== 'object') obj.clientTags = {};
  if (!obj.clientEmails || typeof obj.clientEmails !== 'object') obj.clientEmails = {};
  if (!obj.portalRevoked || typeof obj.portalRevoked !== 'object') obj.portalRevoked = {};
  if (!obj.pendingInvites || typeof obj.pendingInvites !== 'object') obj.pendingInvites = {};
  if (!obj.clientNotes || typeof obj.clientNotes !== 'object') obj.clientNotes = {};
  if (!obj.clientStatus || typeof obj.clientStatus !== 'object') obj.clientStatus = {};
  if (!obj.clientBilling || typeof obj.clientBilling !== 'object') obj.clientBilling = {};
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
/* Modos de acceso: credenciales, grupo familiar o miembro extra.
   Familiar/extra no llevan correo+contraseña de la cuenta: el cliente
   activa su lugar con un enlace de invitación (de la cuenta o uno
   único pegado en su servicio). */
function isInviteMode(mode){ return mode === 'fam' || mode === 'extra'; }
function accessModeLabel(mode){ return mode === 'extra' ? 'Miembro extra' : (mode === 'fam' ? 'Grupo familiar' : 'Acceso individual'); }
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
function cleanSvcName(n){ return String(n || '').replace(/Premiun/gi, 'Premium'); }
function mesesTxt(n){ return n + (n === 1 ? ' mes' : ' meses'); }
function addMonthKey(mStr, delta){ var p = String(mStr).split('-').map(Number), d = new Date(p[0], p[1] - 1 + (delta || 0), 1); return mk(d); }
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

function render(force){
  var __ae0 = document.activeElement;
  if (!force && __ae0 && __ae0.dataset && __ae0.dataset.searchId && USER_ROLE === 'admin') { PENDING_RENDER = true; return; }
  PENDING_RENDER = false;
  var __focusId = '', __focusVal = '', __focusPos = null;
  try { var __ae = document.activeElement; if (__ae && __ae.dataset && __ae.dataset.searchId) { __focusId = __ae.dataset.searchId; __focusVal = __ae.value; __focusPos = __ae.selectionStart; } } catch(e){}
  try {
    document.body.className = 'admin-mode';
    document.body.style.paddingBottom = '';
    var nav = $('#mainNav'); if (nav) nav.style.display = 'flex';
    var views = { home: home, reqs: reqsView, accts: accts, clients: clients, audit: auditView, sets: sets, profile: profileView, security: securityView, cobranza: cobranzaView, cliente360: cliente360View };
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
            '<button class="sb-item ' + (view === 'cobranza' ? 'on' : '') + '" onclick="go(\'cobranza\')"><span class="sb-item-left">'+ic('payments')+' Cobranza</span></button>' +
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
        '<div class="tb-search">'+ic('search')+'<input type="search" data-search-id="topbar" autocomplete="off" placeholder="Buscar clientes o servicios..." value="' + esc(CLI_SEARCH) + '" oninput="CLI_SEARCH=this.value;if(view===\'clients\'){renderClientsListOnly();}" onkeydown="if(event.key===\'Enter\'){event.preventDefault();go(\'clients\');}"></div>' +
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
    if (__focusId) { var __fi = document.querySelector('[data-search-id="' + __focusId + '"]'); if (__fi) { __fi.value = __focusVal; __fi.focus({ preventScroll: true }); try { var __pos = (__focusPos === null ? __fi.value.length : __focusPos); __fi.setSelectionRange(__pos, __pos); } catch(e){} } }
    if (view === 'audit') setTimeout(initAuditMap, 0);
  } catch (err) {
    console.error('Render error:', err);
    $('#app').innerHTML = '<div class="content-area"><div class="card" style="text-align:center"><h2>Error al mostrar datos</h2><p>' + esc(err.message) + '</p><button class="btn" style="margin-top:16px" onclick="localStorage.removeItem(KEY);location.reload()">Restablecer vista local</button></div></div>';
  }
}
function go(v){ if (v !== view) { view = v; histPush(); } render(true); window.scrollTo(0,0); }
document.addEventListener('focusout', function(e){ if (PENDING_RENDER && e.target && e.target.dataset && e.target.dataset.searchId) setTimeout(function(){ if (PENDING_RENDER && !(document.activeElement && document.activeElement.dataset && document.activeElement.dataset.searchId)) render(true); }, 60); });
/* Historial interno (18 dic 2026): atrás del navegador regresa dentro
   de Passly (sección admin, pestaña del portal, sheet/modal), no a la
   página anterior. Cada navegación empuja una entrada; popstate
   restaura la sección. En la raíz, atrás ya sale normal (PWA cierra). */
var HIST_SEEDED = false;
function histState(){ return { passly: 1, role: USER_ROLE || '', view: view, tab: PORTAL_TAB, sec: SECURITY_DETAIL, sets: SETS_SEC }; }
function histSeed(){ try { if (!HIST_SEEDED) { history.replaceState(histState(), ''); HIST_SEEDED = true; } } catch (e) {} }
function histPush(){ try { histSeed(); history.pushState(histState(), ''); } catch (e) {} }
function goPortalTab(t){ if (t !== PORTAL_TAB) { PORTAL_TAB = t; histPush(); } renderClientPortal(); window.scrollTo(0,0); }
window.addEventListener('popstate', function(e){
  if ($('#sheet') && $('#sheet').className === 'on') { closeS(); histPush(); return; }
  if (typeof LOGIN_MODAL !== 'undefined' && LOGIN_MODAL && document.querySelector('.auth-overlay')) { closeAuthModal(); histPush(); return; }
  var st = e.state;
  if (!st || !st.passly) { if (USER_ROLE) histPush(); return; }
  view = st.view || 'home'; PORTAL_TAB = st.tab || 'home';
  SECURITY_DETAIL = st.sec || ''; if (st.sets) SETS_SEC = st.sets;
  if (USER_ROLE === 'client') renderClientPortal();
  else if (USER_ROLE === 'admin') render();
  window.scrollTo(0,0);
});

var __sheetReturnFocus = null;
function openS(h){ var wasOpen = $('#sheet') && $('#sheet').className === 'on'; __sheetReturnFocus = document.activeElement; $('#sheet').innerHTML = '<div class="bk" onclick="closeS()"></div><div class="pan" role="dialog" aria-modal="true" tabindex="-1">' + h + '</div>'; $('#sheet').className = 'on'; var pan = $('#sheet .pan'); var f = pan ? pan.querySelector('input,select,textarea,button,a[href],[tabindex]') : null; (f || pan).focus(); if (!wasOpen) histPush(); }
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
function toast(t){ var e = document.createElement('div'); e.className = 'toast'; e.textContent = t; document.body.appendChild(e); setTimeout(function(){ e.remove(); }, 2300); }
function copyTxt(t){ vib(30); if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function(){ toast('¡Copiado!'); }); else { var a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); toast('¡Copiado!'); } catch(e){} a.remove(); } }
function pwGet(id, fn){ var c = findAcc(id); if (DEMO_MODE) { fn(c.pw || ''); return; } withKey(function(){ dec(c.pw).then(fn); }); }
function pwView(id){ var e = $('#pw-' + id); if (e.dataset.v) { e.textContent = '••••••••'; delete e.dataset.v; return; } pwGet(id, function(t){ e.textContent = t; e.dataset.v = "1"; setTimeout(function(){ e.textContent = '••••••••'; delete e.dataset.v; }, 15000); }); }
function pwCopy(id){ pwGet(id, copyTxt); }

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
function modeSw(){ var inv = isInviteMode($('#f12').value); var c = $('#cred'); if (c) c.style.display = inv ? 'none' : ''; var i = $('#inviteBox'); if (i) i.style.display = inv ? '' : 'none'; }

/* =========================================================
   ARRANQUE Y MANEJO DE SESIÓN SIN BLOQUEO EN MÓVIL
   ========================================================= */
