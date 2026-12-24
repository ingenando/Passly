/* Passly 05-correos: correos Resend vía Worker, push FCM y avisos. */
/* Correos Passly (Resend vía Worker): nunca contraseñas, solo si hay
   correo, sin bloquear el flujo y sin duplicados (dedupe local +
   Idempotency-Key en Resend). En demo no se manda nada. */
function mailFecha(ts){ try { return new Date(ts||Date.now()).toLocaleDateString('es-MX',{day:'numeric',month:'long',year:'numeric'}); } catch(e){ return ''; } }
function logPasslyMail(tipo, to, ok, dedupeKey){
  try {
    if (typeof USER_ROLE === 'undefined' || USER_ROLE !== 'admin' || !S) return;
    if (!Array.isArray(S.mailLog)) S.mailLog = [];
    S.mailLog.unshift({ tipo:tipo, to:String(to||'').trim().toLowerCase(), ok:!!ok, at:Date.now(), dedupeKey:dedupeKey||'' });
    S.mailLog = S.mailLog.slice(0, 300);
    if (typeof save === 'function') save();
  } catch(e){}
}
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
    }).then(function(ok){ logPasslyMail(tipo, to, ok, key); mailDone(); return ok; }).catch(function(){ logPasslyMail(tipo, to, false, key); mailDone(); return false; });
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
/* Invitación grupo familiar / miembro extra por correo (Resend vía
   Worker, tipo 'invitacion_miembro' con HTML propio): solo viaja el
   enlace de invitación de la plataforma, nunca contraseñas. */
function inviteMailVars(name, svc, mode, link){
  var vars = clientMailVars(name, svc, '', '', accessModeLabel(mode));
  vars.ENLACE = link;
  return vars;
}
async function sendInviteEmail(cid, id){
  var c = findAcc(cid), u = c && c.users.filter(function(x){ return x.id === id; })[0];
  if (!c || !u) return;
  var link = safeHttpsUrl(u.inviteLink || c.inviteLink);
  var email = (S.clientEmails || {})[u.name.trim().toLowerCase()] || '';
  if (!link) { toast('Primero pega el enlace de invitación'); return; }
  if (!email) { toast('Este cliente no tiene correo registrado'); return; }
  if (DEMO_MODE) { toast('Demo: la invitación no se envía de verdad'); return; }
  var ok = await sendPasslyMail('invitacion_miembro', email, inviteMailVars(u.name, cleanSvcName(c.name), c.mode, link), cid + ':' + id + ':inv:' + Date.now());
  toast(ok ? 'Invitación enviada a ' + email : 'No se pudo enviar la invitación; revisa el correo e inténtalo otra vez');
}
async function sendMyInviteEmail(idx){
  var r = PORTAL_DATA && (PORTAL_DATA.rows || [])[idx];
  if (!r) return;
  var link = safeHttpsUrl(r.inviteLink);
  var email = (CUR_USER && CUR_USER.email) || (PORTAL_DATA && PORTAL_DATA.email) || '';
  if (!link) { toast('Tu administrador aún no publica tu enlace'); return; }
  if (!email) { toast('No hay correo en tu cuenta para enviarla'); return; }
  if (DEMO_MODE) { toast('Demo: la invitación no se envía de verdad'); return; }
  var ok = await sendPasslyMail('invitacion_miembro', email, inviteMailVars(PORTAL_DATA.name, r.svc, r.mode, link), 'self:' + (r.cid || idx) + ':inv:' + Date.now());
  toast(ok ? 'Invitación enviada a ' + email : 'No se pudo enviar; inténtalo otra vez en un momento');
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
var PASSLY_VERSION = '15.5.0';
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

async function openNoticesHistory(){
  if (!db || USER_ROLE !== 'admin') return;
  view = 'security'; SECURITY_DETAIL = 'avisos'; histPush();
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

