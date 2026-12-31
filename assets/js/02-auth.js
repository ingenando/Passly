/* Passly 02-auth: landing/login, registro con código, demo offline y manejo de sesión. */

/* Arranque sin parpadeo de login: si Firebase tiene sesión guardada
   (local o de pestaña), se muestra carga hasta que onAuthStateChanged
   resuelva; si no hay sesión, ese mismo evento pinta el login. */
function hasLikelySession(){
  try {
    for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf('firebase:authUser:') === 0) return true; }
    for (var j = 0; j < sessionStorage.length; j++) { var k2 = sessionStorage.key(j); if (k2 && k2.indexOf('firebase:authUser:') === 0) return true; }
  } catch (e) {}
  return false;
}
function renderBootLoading(){
  var nav = $('#mainNav'); if (nav) nav.style.display = 'none';
  document.body.className = 'landing-mode';
  $('#app').innerHTML = '<div class="boot-splash" role="status" aria-live="polite">' +
    '<img src="logo.png" alt="Passly" onerror="this.style.display=\'none\'">' +
    '<span class="spinner"></span><p>Cargando tu cuenta…</p></div>';
}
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
/* =========================================================
   LANDING PAGE + MODAL DESENFOCADO DE INICIO DE SESIÓN
   ========================================================= */
function openAuthModal(step){
  LOGIN_MODAL = true;
  LOGIN_STEP = step || 1;
  LOGIN_ERR = '';
  LOGIN_LOADING = false;
  renderLogin(true);
  histPush();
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
      '<div class="g-field"><input id="actCode" style="text-transform:uppercase;letter-spacing:1.2px;font-weight:700" aria-label="Código de activación" placeholder="Ej. PASS-8F3K-9X2M-4T7Q"' + dis + '></div>' +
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
    ]},
    { id: 'demo-acc-extra', name: 'Netflix Miembro extra', login: '', pw: '', inviteLink: 'https://example.com/invitacion-miembro-extra-demo', cost: 119, payDay: 15, slots: 2, catalogPrice: 119, mode: 'extra', logo: 'netflix', users: [
      du('Cliente Prueba', 119, 15, '', '')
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
      { id: 'demo-acc-max', name: 'Max', logo: 'hbo', price: 55, free: 4, mode: 'cred' },
      { id: 'demo-acc-extra', name: 'Netflix Miembro extra', logo: 'netflix', price: 119, free: 1, mode: 'extra' }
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
    d.rows.forEach(function(row){ var c = findAcc(row.cid); if (!row.paused && !isInviteMode(row.mode) && c && c.pw) row.pw = c.pw; }); stripPausedCredentials(d);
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
    var invDoc;
    try {
      invDoc = await withTimeout(db.collection('invites').doc(code).get(), 6000);
    } catch (invErr) {
      LOGIN_LOADING = false;
      LOGIN_ERR = (invErr && invErr.code === 'permission-denied')
        ? 'Código inválido, vencido, revocado o ya utilizado. Pide uno nuevo al administrador.'
        : ('No se pudo verificar el código: ' + ((invErr && invErr.message) || 'intenta de nuevo'));
      renderLogin(false);
      return;
    }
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
    var finalEmail = (cred.user && cred.user.email) || email;
    var nowMs = Date.now();
    var safeInvitePortal = stripInviteCredentials(stripPausedCredentials(JSON.parse(JSON.stringify(inv.portalData || {}))));
    /* Lote atómico: crea portal/{uid} ligado al inviteCode y marca
       invites/{code} como usado (borrando portalData) en una sola operación. */
    var batch = db.batch();
    batch.set(db.collection('portal').doc(newUid), Object.assign({}, safeInvitePortal, {
      email: finalEmail,
      updatedAt: nowMs,
      inviteCode: code
    }));
    batch.update(db.collection('invites').doc(code), {
      used: true,
      usedBy: newUid,
      usedEmail: finalEmail,
      usedAt: nowMs,
      portalData: firebase.firestore.FieldValue.delete()
    });
    await batch.commit();
    LOGIN_ERR = '';
    toast('¡Cuenta activada con éxito!');
    /* Bienvenida garantizada: primero la sesión (CUR_USER) y luego
       UN correo consolidado con todos sus servicios activos que ya
       tenía, sin contraseñas y solo a su propio correo. Si el envío
       falla, queda pendiente en este dispositivo y se reintenta al
       entrar al portal (ver handleUserSession). */
    CUR_USER = cred.user;
    var welcomeRows = safeInvitePortal.rows || [];
    var welcomeVars = clientMailVars((safeInvitePortal && safeInvitePortal.name)||email, '', '', '', email,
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

