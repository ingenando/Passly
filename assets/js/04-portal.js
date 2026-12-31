/* Passly 04-portal: portal del cliente (servicios, pagos, catálogo, perfil). */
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
  if (PORTAL_TAB !== 'profile') { PORTAL_TAB = 'profile'; histPush(); }
  renderClientPortal();
  window.scrollTo(0, 0);
}

function openSupportTicket(svcName){
  if(!CUR_USER || !db) return;
  openS('<h2>'+ic('support_agent')+' Soporte Passly</h2><p>Cuéntanos qué sucede para ayudarte.</p>' +
    '<label>Tipo de incidencia</label><select id="supportCat"><option>Contraseña incorrecta</option><option>Límite de pantallas</option><option>Problema con mi perfil</option><option>Duda con un pago</option><option>Otro</option></select>' +
    '<label>Descripción</label><textarea id="supportDesc" maxlength="1500" placeholder="Describe lo que ocurre y el servicio afectado...">' + (svcName ? esc('Servicio: ' + svcName + '. ') : '') + '</textarea>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="submitSupportTicket()">Enviar ticket</button></div>');
}
async function submitSupportTicket(){
  var cat=$('#supportCat').value, desc=($('#supportDesc').value||'').trim();
  if(desc.length<8){toast('Describe el problema con al menos 8 caracteres');return;}
  try{var _tref=await db.collection('requests').add({type:'ticket',status:'pending',uid:CUR_USER.uid,clientName:(PORTAL_DATA && PORTAL_DATA.name)||'Cliente',category:cat,description:desc,createdAt:Date.now()});notifyAdminRequest('ticket','Ticket de soporte',cat,'',_tref.id);closeS();toast('Ticket enviado a soporte');await loadClientReqs();renderClientPortal();}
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
function dismissPortalHint(){ try{ localStorage.setItem('passly_portal_hint_v1','1'); }catch(e){} renderClientPortal(); }
function renderClientPortal(){
  clearAllClientPwTimers();
  document.body.className = 'client-mode';
  $('#mainNav').style.display = 'none';
  document.body.style.paddingBottom = '';
  var d = PORTAL_DATA;

  var clientName = d ? d.name : (CUR_USER.email || 'Cliente');
  /* Marca completa: logo + nombre, campana y avatar. */
  var topBarHtml =
    '<header class="cp-topbar"><div class="cp-topbar-inner">' +
      '<span class="cp-brand-wrap"><img src="logo.png" alt="" onerror="this.style.display=\'none\'"><span class="cp-brand">Passly</span></span>' +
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
  var pastDue = (+d.overdueDebt || +d.pastDebt || 0) > 0 || activeRows.some(function(r){ return !r.isUpToDate && r.shortStatus === 'Vencido'; });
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
    return '<button type="button" class="cp-nav-btn' + (PORTAL_TAB === tab ? ' on' : '') + '" onclick="goPortalTab(\'' + tab + '\')">' + ic(icon, 'font-size:20px') + '<span>' + label + '</span></button>';
  }
  var tabsHtml =
    '<nav class="cp-nav" aria-label="Portal del cliente"><div class="cp-nav-inner">' +
      navBtn('home', 'home', 'Inicio') +
      navBtn('payments', 'payments', 'Pagos') +
      navBtn('catalog', 'add_circle', 'Contratar' + (pendingSubAdds ? ' (' + pendingSubAdds + ')' : '')) +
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
    var hasAnyPublishedCred = activeRows.some(function(r){
      return isInviteMode(r.mode) ? !!safeHttpsUrl(r.inviteLink) : !!(r.login || r.pw || r.pin);
    });
    var pendingCredsHtml = !hasAnyPublishedCred
      ? '<div class="cp-notice"><span class="cp-notice-ico">' + ic('lock', 'font-size:20px') + '</span>' +
        '<div class="cp-notice-main"><div class="cp-notice-title">Aún no hay credenciales publicadas</div>' +
        '<p class="cp-notice-msg">Tu cuenta ya está activa y puedes ver tus servicios y fechas de corte. Tus accesos aparecerán aquí automáticamente cuando tu administrador actualice tu portal.</p></div></div>'
      : '';
    var stateTxt = pendingPayReq ? 'Tu pago está en revisión'
      : ((+d.overdueDebt || +d.pastDebt || 0) > 0 ? 'Tienes pagos vencidos'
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
      var subTxt = 'Corte ' + (r.nextCycleText || '—') + ' · ' + (isInviteMode(r.mode) ? accessModeLabel(r.mode) : (pflTxt || 'Acceso individual'));
      var open = (CLIENT_SVC_IDX === idx);

      var detailHtml = '';
      if (open) {
        /* Pausado = sin acceso (v15.2.2): la contraseña de un servicio
           pausado o dado de baja no se muestra ni se puede copiar. */
        var credHtml = '';
        if (r.paused) {
          credHtml = '<p class="cp-notice-msg">Servicio pausado: el acceso no está disponible.</p>';
        } else if (isInviteMode(r.mode)) {
          var invLink = safeHttpsUrl(r.inviteLink);
          credHtml = invLink
            ? '<p class="cp-notice-msg">Tu lugar es por <b>' + accessModeLabel(r.mode).toLowerCase() + '</b>. Abre tu enlace de invitación y acepta con tu propia cuenta de la plataforma para activar tu acceso.</p>' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">' +
                '<a class="btn" target="_blank" rel="noopener" href="' + esc(invLink) + '">' + ic('group') + ' ' + (r.mode === 'extra' ? 'Activar mi miembro extra' : 'Abrir invitación') + '</a>' +
                '<button type="button" class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(invLink) + '\'))">' + ic('content_copy') + ' Copiar enlace</button>' +
                '<button type="button" class="btn g" disabled aria-disabled="true" title="Solo el administrador puede enviar invitaciones por correo">' + ic('mail') + ' Envío por correo solo desde admin</button>' +
              '</div>' +
              '<p class="cp-acc-note">El enlace es personal: no lo compartas. Por seguridad, el reenvío de invitaciones por correo solo lo hace el administrador; aquí puedes abrirlo o copiarlo. Si venció o ya se usó, pide uno nuevo con Reportar problema.</p>'
            : '<p class="cp-notice-msg">Tu acceso es por ' + accessModeLabel(r.mode).toLowerCase() + ', pero tu administrador aún no publica tu enlace de invitación. En cuanto actualice tu portal, aparecerá aquí.</p>';
        } else if (r.login || r.pw || r.pin) {
          var accRow = function(label, valHtml, btns){
            return '<div class="cp-acc-row"><div class="cp-acc-main"><span class="cp-acc-label">' + label + '</span><span class="cp-acc-val">' + valHtml + '</span></div><div class="cp-acc-btns">' + btns + '</div></div>';
          };
          credHtml = '<div class="cp-acc">' +
            (r.login ? accRow('Correo / usuario', esc(r.login), '<button type="button" class="mini" onclick="copyTxt(decodeURIComponent(\'' + encArg(r.login) + '\'))">' + ic('content_copy', 'font-size:16px') + ' Copiar</button>') : '') +
            (r.pw ? accRow('Contraseña', '<span id="cpw-' + idx + '">••••••••</span><span id="cpwt-' + idx + '" class="cp-acc-hint"></span>',
              '<button type="button" class="mini" id="cpwbtn-' + idx + '" onclick="toggleClientPw(' + idx + ')">' + ic('visibility', 'font-size:16px') + '<span id="cpwbtnlabel-' + idx + '">Ver</span></button>' +
              '<button type="button" class="mini" onclick="copyClientPw(' + idx + ')">' + ic('content_copy', 'font-size:16px') + ' Copiar</button>') : '') +
            (r.pfl ? accRow('Perfil', esc(r.pfl), '') : '') +
            (r.pin ? accRow('PIN', '<span id="cpin-' + idx + '">••••</span><span id="cpint-' + idx + '" class="cp-acc-hint"></span>',
              '<button type="button" class="mini" onclick="toggleClientPin(' + idx + ')">' + ic('visibility', 'font-size:16px') + '<span id="cpinbtnlabel-' + idx + '">Ver</span></button>') : '') +
            '</div><p class="cp-acc-note cp-acc-note-icon">' + ic('tv','font-size:18px') + '<span>1 pantalla · No modificar correo, contraseña ni PIN.</span></p>';
        } else {
          credHtml = '<p class="cp-notice-msg">Aún no hay credenciales publicadas para este servicio. En cuanto tu administrador actualice tu portal, tus accesos aparecerán aquí.</p>';
        }
        var nextAmt = (+r.prorationDue > 0) ? ((+r.amt || 0) + (+r.prorationDue || 0)) : ((+r.prorationScheduled > 0) ? ((+r.amt || 0) + (+r.prorationScheduled || 0)) : (+r.amt || 0));
        detailHtml =
          '<div class="cp-detail">' +
            '<button type="button" class="cp-back" onclick="closeClientSvc()">' + ic('chevron_right', 'font-size:18px;transform:rotate(180deg)') + ' Inicio</button>' +
            '<div class="cp-detail-head">' + badge({ logo: r.logo, name: r.svc }) +
              '<div><div class="cp-detail-name">' + esc(r.svc) + '</div>' +
              '<div class="cp-detail-meta">' + money(r.amt) + ' al mes · ' + (isInviteMode(r.mode) ? accessModeLabel(r.mode) : esc(pflTxt || 'Acceso individual')) + '</div></div>' +
            '</div>' +
            '<div class="cp-detail-state">' + clientStatusHtml(stCls, stTxt) +
              ((+r.totalPay > 0) ? '<button type="button" class="btn" onclick="showClientPayments()">' + ic('payments') + ' Pagar ' + money(r.totalPay) + '</button>' : '') +
            '</div>' +
            '<div class="cp-label">Acceso</div>' + credHtml +
            '<div class="cp-label cp-label-icon">' + ic('payments','font-size:18px') + '<span>Cobro</span></div>' +
            '<div class="cp-kv"><span class="cp-kv-label">' + ic('calendar_month','font-size:18px') + 'Próximo corte</span><b>' + esc(r.nextCycleText || '—') + '</b></div>' +
            '<div class="cp-kv"><span class="cp-kv-label">' + ic('payments','font-size:18px') + 'Monto</span><b>' + money(nextAmt) + '</b></div>' +
            '<div class="cp-kv"><span class="cp-kv-label">' + ic('autorenew','font-size:18px') + 'Ciclo</span><b>Mensual</b></div>' +
            ((+r.prorationDue > 0 || +r.prorationScheduled > 0) ? '<div class="cp-kv"><span>Prorrateo incluido</span><b>' + money((+r.prorationDue || 0) + (+r.prorationScheduled || 0)) + '</b></div>' : '') +
            ((r.manualCharges||[]).map(function(ch){ return '<div class="cp-kv"><span>Cargo: '+esc(ch.reason)+'</span><b>'+money(ch.remaining)+'</b></div>'; }).join('')) +
            ((+r.creditBalance > 0) ? '<div class="cp-kv"><span>Saldo a favor</span><b>' + money(r.creditBalance) + '</b></div>' : '') +
            (r.lastPayment ? '<div class="cp-kv"><span>Último pago aplicado</span><b>' + money(r.lastPayment.amount) + (r.lastPayment.date ? ' · ' + esc(r.lastPayment.date) : '') + '</b></div>' : '') +
            '<div class="cp-detail-actions">' +
              '<button type="button" class="btn g" onclick="openSupportTicket(decodeURIComponent(\'' + encArg(r.svc) + '\'))">' + ic('support_agent') + ' Reportar problema / Pedir código</button>' +
              '<button type="button" class="btn" onclick="openReportPayment()">' + ic('check_circle') + ' Ya pagué</button>' +
            '</div>' +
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
          '<span class="cp-row-side"><span class="cp-row-price">' + money(r.amt) + '</span>' + clientStatusHtml(stCls, stTxt) + '<span class="cp-access-pill">' + (open ? 'Cerrar' : 'Ver acceso') + ' ' + ic(open ? 'expand_less' : 'chevron_right', 'font-size:16px') + '</span></span>' +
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
        '</section>' + payBtnHtml + pendingCredsHtml + notifHtml + noticesHtml + alertHtml +
      '</div><div>' +
        '<div class="cp-sec-head"><h2>Mis servicios</h2>' +
          '<button type="button" class="cp-link-btn" onclick="goPortalTab(\'catalog\')">' + ic('add', 'font-size:18px') + 'Agregar</button></div>' +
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
    bodyHtml += '<h1 class="cp-page-title">Contratar adicionales</h1>' +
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
      '<div class="cp-group-label">Tu cuenta</div><div class="cp-group">' +
        setRow('person', 'Datos de contacto', d.phone || 'WhatsApp sin registrar', 'openClientContact()') +
        setRow('shield', 'Seguridad', 'Contraseña de acceso a Passly', 'openClientSecurity()') +
        setRow('notifications', 'Notificaciones', notifSt === 'granted' ? 'Activadas' : 'Desactivadas', 'askNotifPerm()') +
        setRow('contrast', 'Tema', themeTxt, 'cycleQuickTheme()') +
      '</div>' +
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

function openClientContact(){
  var d=PORTAL_DATA||{};
  openS('<h2>Datos de contacto</h2><p>Tu correo de acceso es <b>'+esc((CUR_USER&&CUR_USER.email)||d.email||'')+'</b>. Para cambiarlo, pide ayuda a soporte para no perder tu portal.</p>' +
    '<label>Mi WhatsApp</label><input id="cpPhone" type="tel" inputmode="numeric" autocomplete="tel" value="'+esc(d.phone||'')+'">' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="saveClientPhone()">'+ic('save')+' Guardar WhatsApp</button></div>');
}
function openClientSecurity(){
  openS('<h2>Seguridad</h2><p>Cambia la contraseña con la que entras a Passly. No es la contraseña de tus servicios.</p>' +
    '<label>Nueva contraseña (mínimo 6 caracteres)</label><div class="inp-eye"><input id="cpNewPw" type="password" autocomplete="new-password"><button class="eye-btn" type="button" aria-label="Mostrar u ocultar contraseña" onclick="toggleInp(\'cpNewPw\',this)">'+ic('visibility')+'</button></div>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="changeClientPass()">'+ic('key')+' Cambiar contraseña</button></div>');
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
    PORTAL_DATA.phone = ph; closeS(); toast('WhatsApp actualizado'); renderClientPortal();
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
  if (btnLabel) btnLabel.textContent = 'Ver'; else if (btn) btn.textContent = 'Ver';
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
  var secsLeft = 15;
  if (hint) hint.textContent = '(' + secsLeft + 's)';
  if (CLIENT_PW_TIMERS[idx]) clearTimeout(CLIENT_PW_TIMERS[idx]);
  if (CLIENT_PW_TIMERS[idx + '_iv']) clearInterval(CLIENT_PW_TIMERS[idx + '_iv']);
  CLIENT_PW_TIMERS[idx + '_iv'] = setInterval(function(){
    secsLeft--;
    var h = $('#cpwt-' + idx);
    if (h) h.textContent = secsLeft > 0 ? '(' + secsLeft + 's)' : '';
    if (secsLeft <= 0) { clearInterval(CLIENT_PW_TIMERS[idx + '_iv']); delete CLIENT_PW_TIMERS[idx + '_iv']; }
  }, 1000);
  CLIENT_PW_TIMERS[idx] = setTimeout(function(){ hideClientPw(idx); }, 15000);
  logCredentialAudit(r, 'reveal');
}

function copyClientPw(idx){
  var r = PORTAL_DATA && PORTAL_DATA.rows && PORTAL_DATA.rows[idx];
  if (!r || !r.pw) return;
  copyTxt(r.pw);
  logCredentialAudit(r, 'copy');
}

function hideClientPin(idx){
  var el = $('#cpin-' + idx), hint = $('#cpint-' + idx), lbl = $('#cpinbtnlabel-' + idx);
  if (CLIENT_PW_TIMERS['pin' + idx]) { clearTimeout(CLIENT_PW_TIMERS['pin' + idx]); delete CLIENT_PW_TIMERS['pin' + idx]; }
  if (CLIENT_PW_TIMERS['pin' + idx + '_iv']) { clearInterval(CLIENT_PW_TIMERS['pin' + idx + '_iv']); delete CLIENT_PW_TIMERS['pin' + idx + '_iv']; }
  if (el) { el.textContent = '••••'; delete el.dataset.v; }
  if (lbl) lbl.textContent = 'Ver';
  if (hint) hint.textContent = '';
}
function toggleClientPin(idx){
  var r = PORTAL_DATA && PORTAL_DATA.rows && PORTAL_DATA.rows[idx];
  var el = $('#cpin-' + idx), hint = $('#cpint-' + idx), lbl = $('#cpinbtnlabel-' + idx);
  if (!r || !r.pin || !el) return;
  if (el.dataset.v) { hideClientPin(idx); return; }
  el.textContent = r.pin; el.dataset.v = '1';
  if (lbl) lbl.textContent = 'Ocultar';
  var secsLeft = 15;
  if (hint) hint.textContent = '(' + secsLeft + 's)';
  CLIENT_PW_TIMERS['pin' + idx + '_iv'] = setInterval(function(){
    secsLeft--;
    var h = $('#cpint-' + idx);
    if (h) h.textContent = secsLeft > 0 ? '(' + secsLeft + 's)' : '';
    if (secsLeft <= 0) { clearInterval(CLIENT_PW_TIMERS['pin' + idx + '_iv']); delete CLIENT_PW_TIMERS['pin' + idx + '_iv']; }
  }, 1000);
  CLIENT_PW_TIMERS['pin' + idx] = setTimeout(function(){ hideClientPin(idx); }, 15000);
  logCredentialAudit(r, 'reveal');
}
function copyClientPin(idx){
  var r = PORTAL_DATA && PORTAL_DATA.rows && PORTAL_DATA.rows[idx];
  if (!r || !r.pin) return;
  copyTxt(r.pin);
  logCredentialAudit(r, 'copy');
}
function showClientPayments(showReport){
  if (PORTAL_TAB !== 'payments') { PORTAL_TAB = 'payments'; histPush(); }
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
    notifyAdminRequest('payment', 'Pago reportado por revisar', method || 'Transferencia SPEI', money(amt), _pref.id);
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
    notifyAdminRequest('service_request', 'Solicitud de servicio', ctx.name, money(pr.totalSiguientePago), _sref.id);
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
    notifyAdminRequest('cancel_request', 'Solicitud de baja', ctx.row.svc, '', _cref.id);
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

