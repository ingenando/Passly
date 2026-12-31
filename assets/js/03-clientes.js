/* Passly 03-clientes: cuentas, clientes, solicitudes, invitaciones y publicación de portal. */
/* Código de invitación criptográfico de alta entropía (60 bits: 12 chars base32). */
function genInviteCode(){
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', out = '';
  while (out.length < 12) {
    var bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    for (var i = 0; i < bytes.length && out.length < 12; i++) {
      if (bytes[i] < 248) out += chars[bytes[i] % chars.length];
    }
  }
  return 'PASS-' + out.slice(0, 4) + '-' + out.slice(4, 8) + '-' + out.slice(8, 12);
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
    if (r && r.paused) { r.pw = ''; r.login = ''; r.hasPw = false; r.inviteLink = ''; }
  });
  return d;
}
/* Seguridad invitaciones: nunca guardar pw, login, pin ni inviteLink en
   invites/{code}.portalData; solo lo mínimo para armar el portal inicial. */
function stripInviteCredentials(d){
  if (!d || typeof d !== 'object') return { name: '', rows: [], incPw: false };
  d.incPw = false;
  if (Array.isArray(d.rows)) {
    d.rows.forEach(function(r){
      if (!r || typeof r !== 'object') return;
      r.pw = '';
      r.login = '';
      r.pin = '';
      r.inviteLink = '';
      r.hasPw = false;
    });
  }
  return d;
}
function buildInvitePortalData(g){
  var base = cliData(g);
  var rows = (base.rows || []).map(function(r){
    return {
      uid: r.uid || '',
      cid: r.cid || '',
      svc: r.svc || '',
      pfl: r.pfl || '',
      pin: '',
      day: r.day || 1,
      amt: +r.amt || 0,
      pastDebt: +r.pastDebt || 0,
      overdueDebt: +r.overdueDebt || 0,
      upcomingDue: +r.upcomingDue || 0,
      creditBalance: +r.creditBalance || 0,
      curDue: +r.curDue || 0,
      prorationDue: +r.prorationDue || 0,
      prorationScheduled: +r.prorationScheduled || 0,
      manualDebt: +r.manualDebt || 0,
      manualCharges: [],
      prorationDays: +r.prorationDays || 0,
      totalPay: +r.totalPay || 0,
      statusText: r.statusText || '',
      shortStatus: r.shortStatus || '',
      badgeCls: r.badgeCls || 'ok',
      nextCycleText: r.nextCycleText || '',
      nextDueISO: r.nextDueISO || '',
      cancelScheduled: !!r.cancelScheduled,
      cancelEffectiveDate: r.cancelEffectiveDate || '',
      cancelEffectiveText: r.cancelEffectiveText || '',
      isUpToDate: !!r.isUpToDate,
      paused: !!r.paused,
      lastPayment: null,
      logo: r.logo || '',
      mode: r.mode || 'cred',
      inviteLink: '',
      login: '',
      hasPw: false,
      pw: ''
    };
  });
  return stripInviteCredentials({
    name: base.name || '',
    phone: '',
    email: '',
    billing: base.billing || 'propia',
    tag: base.tag || '',
    date: base.date || '',
    rows: rows,
    tot: +base.tot || 0,
    pastDebt: +base.pastDebt || 0,
    overdueDebt: +base.overdueDebt || 0,
    upcomingDue: +base.upcomingDue || 0,
    creditBalance: +base.creditBalance || 0,
    curDue: +base.curDue || 0,
    prorationTotal: +base.prorationTotal || 0,
    manualDebt: +base.manualDebt || 0,
    totalPay: +base.totalPay || 0,
    mainCutDateISO: base.mainCutDateISO || '',
    incPw: false,
    owner: '',
    bank: '',
    clabe: '',
    mpLink: '',
    adminWa: ''
  });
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
    if (!((r.type === 'add' && r.status === 'pending') || (r.type === 'cancel' && r.status === 'scheduled'))) return false;
    if (REQ_FILTER === 'altas') return r.type === 'add';
    if (REQ_FILTER === 'bajas') return r.type === 'cancel';
    return REQ_FILTER === 'all';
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

  var listHtml = ADMIN_REQS.filter(function(r){
    if (REQ_FILTER === 'pagos') return r.type === 'payment';
    if (REQ_FILTER === 'tickets') return r.type === 'ticket';
    if (REQ_FILTER === 'altas') return r.type === 'service';
    return REQ_FILTER === 'all';
  }).map(function(r){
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
    '</div>' +
    (REQ_TAB === 'pending' ? '<div class="filter-bar">' + [['all','Todos'],['pagos','Pagos'],['altas','Altas'],['bajas','Bajas'],['tickets','Tickets']].map(function(f){ return '<button class="f-pill ' + (REQ_FILTER === f[0] ? 'on' : '') + '" onclick="REQ_FILTER=\'' + f[0] + '\';render(true)">' + f[1] + '</button>'; }).join('') + '</div>' : '');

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
  if (u.paused) return { paused: true, unpaid: [], count: 0, debt: 0, isCurPaid: paid.indexOf(curM) !== -1, nextD: null, nextMonth: curM, paidMonths: paid, paidAhead: paid.filter(function(m){ return m > curM; }).length };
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
  var targetM = curM;
  while (paid.indexOf(targetM) !== -1) targetM = addMonthKey(targetM, 1);
  var pTarget = targetM.split('-').map(Number);
  var paidAhead = paid.filter(function(m){ return m > curM; }).length;
  return { paused: false, unpaid: unpaid, count: unpaid.length, debt: unpaid.length * (+u.amount || 0), isCurPaid: isCurPaid, nextD: dueDate(pTarget[0], pTarget[1] - 1, u.day || 1), nextMonth: targetM, paidMonths: paid, paidAhead: paidAhead };
}

function manualCharges(u){
  return (Array.isArray(u && u.manualCharges) ? u.manualCharges : []).filter(function(ch){ return ch && !ch.annulled && (+ch.remaining || 0) > 0; })
    .slice().sort(function(a,b){ return String(a.dueDate || a.date || '').localeCompare(String(b.dueDate || b.date || '')) || ((a.createdAt||0)-(b.createdAt||0)); });
}
function manualChargeTotals(u){
  var t=today(), debt=0, overdue=0;
  manualCharges(u).forEach(function(ch){
    var rem=Math.max(0, Math.round((+ch.remaining||0)*100)/100); debt+=rem;
    if (ch.dueDate && parseFechaLocal(ch.dueDate) && parseFechaLocal(ch.dueDate) < t) overdue+=rem;
  });
  return { debt:Math.round(debt*100)/100, overdue:Math.round(overdue*100)/100 };
}
function previewManualChargeAllocation(u, available){
  var rem=Math.max(0, Math.round((+available||0)*100)/100), alloc=[];
  manualCharges(u).forEach(function(ch){
    if (rem<=0) return;
    var take=Math.min(rem, Math.max(0,+ch.remaining||0));
    if (take>0) { alloc.push({chargeId:ch.id, amount:Math.round(take*100)/100, reason:ch.reason||'Cargo manual'}); rem=Math.round((rem-take)*100)/100; }
  });
  return { allocations:alloc, remaining:rem, total:Math.round(alloc.reduce(function(a,x){return a+x.amount;},0)*100)/100 };
}
function applyManualChargeAllocation(u, allocations, paymentId, date){
  (allocations||[]).forEach(function(a){
    var ch=(u.manualCharges||[]).filter(function(x){return x.id===a.chargeId;})[0]; if(!ch) return;
    ch.remaining=Math.max(0, Math.round(((+ch.remaining||0)-(+a.amount||0))*100)/100);
    if(!Array.isArray(ch.payments)) ch.payments=[];
    ch.payments.push({paymentId:paymentId||'', amount:+a.amount||0, date:date||toISODate(today()), at:Date.now()});
    if(ch.remaining<=0) ch.paidAt=Date.now();
  });
}
function restoreManualChargeAllocation(u, allocations){
  (allocations||[]).forEach(function(a){
    var ch=(u.manualCharges||[]).filter(function(x){return x.id===a.chargeId;})[0]; if(!ch) return;
    ch.remaining=Math.min(+ch.amount||0, Math.round(((+ch.remaining||0)+(+a.amount||0))*100)/100);
    delete ch.paidAt;
  });
}

function getBillingInfo(u){
  /* REGLA ÚNICA DE ESTADO (Fase 2): todas las vistas usan esto.
     Vencido = corte ya pasado sin pagar. Pendiente = ciclo actual/
     próximo aún no vencido. Al corriente = total neto $0.
     Saldo a favor se aplica al total, sin borrar meses ni historial. */
  var deb = getDebt(u), t = today(), curM = mk(t), amt = +u.amount || 0;
  var credit = Math.max(0, Math.round((+u.creditBalance || 0) * 100) / 100);
  var manual = manualChargeTotals(u);
  if (u.paused) { var pausedTotal = Math.max(0, Math.round((manual.debt - Math.min(credit, manual.debt)) * 100) / 100); return { deb: deb, pastMonths: [], pastDebt: 0, overdueDebt: manual.overdue, upcomingDue: 0, curDue: 0, manualDebt: manual.debt, manualOverdue: manual.overdue, prorationDue: 0, prorationScheduled: 0, prorationDays: 0, creditBalance: credit, creditApplied: Math.min(credit, manual.debt), grossTotal: manual.debt, totalPay: pausedTotal, statusText: manual.debt > 0 ? 'Servicio pausado · cargo pendiente ' + money(manual.debt) : 'Servicio pausado', shortStatus: 'Pausado', badgeCls: 'warn', nextCycleText: 'Pausado', nextDueISO: '', isUpToDate: pausedTotal === 0, state: 'pausado' }; }
  var pastMonths = deb.unpaid.filter(function(m){ return m < curM; });
  var pastDebt = pastMonths.length * amt;
  var curOverdue = deb.unpaid.indexOf(curM) !== -1;
  var curDue = deb.isCurPaid ? 0 : amt;
  var overdueDebt = pastDebt + (curOverdue ? amt : 0) + manual.overdue;
  var upcomingDue = (!deb.isCurPaid && !curOverdue) ? amt : 0;
  var hasPror = !!(u.proration && +u.proration.amount > 0);
  var prorAmt = hasPror ? (Math.round((+u.proration.amount) * 100) / 100) : 0;
  var prorDays = hasPror ? (+u.proration.days || 0) : 0;
  var prorDue = 0, prorScheduled = 0;
  if (hasPror) {
    if (!deb.isCurPaid || (u.proration.targetMonth && curM >= u.proration.targetMonth && deb.paidMonths.indexOf(u.proration.targetMonth) === -1)) prorDue = prorAmt;
    else prorScheduled = prorAmt;
  }
  var grossTotal = Math.round((pastDebt + curDue + prorDue + manual.debt) * 100) / 100;
  var creditApplied = Math.min(credit, grossTotal);
  var totalPay = Math.round((grossTotal - creditApplied) * 100) / 100;
  var nextDateStr = deb.nextD ? fmt(deb.nextD) : '', nextDueISO = deb.nextD ? toISODate(deb.nextD) : '', diff = deb.nextD ? Math.round((deb.nextD - t) / 864e5) : 0;
  var statusText = '', shortStatus = '', badgeCls = 'ok', state = 'ok';
  if (overdueDebt > 0 && totalPay > 0) {
    state = 'vencido'; badgeCls = 'bad'; shortStatus = 'Vencido';
    statusText = deb.count ? 'Vencido: debe ' + mesesTxt(deb.count) + ' (' + deb.unpaid.map(monthLabel).join(', ') + ')' : 'Vencido: cargo pendiente';
    if (manual.debt > 0 && deb.count) statusText += ' + cargos ' + money(manual.debt);
    if (upcomingDue > 0) statusText += ' + ciclo actual';
  } else if (totalPay > 0) {
    state = 'pendiente'; badgeCls = 'warn'; shortStatus = 'Pendiente';
    statusText = manual.debt > 0 && deb.isCurPaid ? 'Pendiente — cargos ' + money(manual.debt) : (diff === 0 ? 'Fecha de pago hoy (' + nextDateStr + ')' : 'Pendiente — corte ' + nextDateStr + (diff > 0 ? ' (en ' + diff + (diff === 1 ? ' día)' : ' días)') : ''));
    if (manual.debt > 0 && !deb.isCurPaid) statusText += ' + cargos ' + money(manual.debt);
  } else {
    state = 'ok'; badgeCls = 'ok'; shortStatus = 'Al corriente';
    statusText = 'Al corriente — Siguiente ciclo: ' + nextDateStr;
    if (deb.paidAhead > 0) statusText += ' · ' + mesesTxt(deb.paidAhead) + ' adelantado' + (deb.paidAhead === 1 ? '' : 's');
    if (credit > 0) statusText += ' · Saldo a favor ' + money(credit);
  }
  if (prorDue > 0 && state !== 'ok') statusText += ' + Prorrateo (' + money(prorDue) + ')';
  if (prorScheduled > 0 && state === 'ok') statusText += ' (incl. prorrateo +' + money(prorScheduled) + ')';
  if (u.cancelScheduled) {
    var effDt = u.cancelEffectiveDate ? parseFechaLocal(u.cancelEffectiveDate) : null;
    statusText = 'Baja programada al corte (' + (effDt ? fmt(effDt) : (u.cancelEffectiveDate || nextDateStr)) + ')' + (totalPay > 0 ? ' · ' + statusText : '');
    shortStatus = 'Baja al corte'; badgeCls = 'warn'; state = 'baja';
  }
  return { deb: deb, pastMonths: pastMonths, pastDebt: pastDebt, overdueDebt: overdueDebt, upcomingDue: upcomingDue, curDue: curDue, manualDebt: manual.debt, manualOverdue: manual.overdue, prorationDue: prorDue, prorationScheduled: prorScheduled, prorationDays: prorDays, creditBalance: credit, creditApplied: creditApplied, grossTotal: grossTotal, totalPay: totalPay, statusText: statusText, shortStatus: shortStatus, badgeCls: badgeCls, nextCycleText: nextDateStr, nextDueISO: nextDueISO, isUpToDate: (totalPay === 0), state: state };
}

function userChip(deb, u){
  var b = getBillingInfo(u);
  if (u.paused) return '<span class="chip warn">Pausado</span>';
  if (u.cancelScheduled) return '<span class="chip warn">Baja al corte</span>';
  if (b.state === 'vencido') return '<span class="chip bad">Debe ' + mesesTxt(b.deb.count) + '</span>';
  if (b.state === 'pendiente') return '<span class="chip warn">Pendiente ' + money(b.totalPay) + '</span>';
  return '<span class="chip ok">Al corriente</span>' + (b.creditBalance > 0 ? '<span class="chip">A favor ' + money(b.creditBalance) + '</span>' : '');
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
      '<button class="mini primary" onclick="openRegisterPayment(\'' + c.id + '\',\'' + u.id + '\')">' + ic('payments', 'font-size:14px') + ' Cobrar</button>' +
      ((deb.paidMonths || []).length ? '<button class="mini g" style="opacity:.75" title="Deshacer último mes pagado" onclick="undoLastPaidMonth(\'' + c.id + '\',\'' + u.id + '\')">Deshacer</button>' : '') +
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

/* ===== Registrar pago / adelanto / abono (base práctica, sin ledger) ===== */
function paymentCalendarHtml(u){
  var paid = Array.isArray(u.paidMonths) ? u.paidMonths : (u.paidFor ? [u.paidFor] : []);
  var curM = mk(today()), start = addMonthKey(curM, -5), cells = '';
  for (var i = 0; i < 12; i++) {
    var m = addMonthKey(start, i), isPaid = paid.indexOf(m) !== -1;
    var due = dueDate(+m.split('-')[0], +m.split('-')[1] - 1, u.day || 1);
    var cls = isPaid ? (m > curM ? 'info' : 'ok') : (due < today() ? 'bad' : 'warn');
    var lbl = isPaid ? (m > curM ? 'Adelantado' : 'Pagado') : (due < today() ? 'Vencido' : 'Pendiente');
    cells += '<div style="border:1px solid var(--line);border-radius:12px;padding:8px;text-align:center"><b style="display:block;font-size:13px">' + esc(monthLabelFull(m)) + '</b><span class="chip ' + cls + '">' + lbl + '</span></div>';
  }
  return '<div style="margin-top:12px"><b>Calendario de meses</b><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px;margin-top:8px">' + cells + '</div></div>';
}
var PAY_INTENT = 'meses';
function setPayIntent(intent, cid, uid){
  PAY_INTENT = intent === 'abono' ? 'abono' : 'meses';
  document.querySelectorAll('[data-pay-intent]').forEach(function(el){ el.classList.toggle('on', el.dataset.payIntent === PAY_INTENT); });
  var months = $('#payMonthsWrap'); if (months) months.style.display = PAY_INTENT === 'abono' ? 'none' : '';
  updatePayPreview(cid, uid);
}
function openRegisterPayment(cid, uid){
  var c = findAcc(cid), u = c && c.users.filter(function(x){ return x.id === uid; })[0];
  if (!c || !u) return;
  PAY_INTENT = 'meses';
  var b = getBillingInfo(u), paid = Array.isArray(u.paidMonths) ? u.paidMonths : (u.paidFor ? [u.paidFor] : []);
  var first = b.deb.unpaid[0] || b.deb.nextMonth || mk(today());
  if (paid.indexOf(first) !== -1) first = addMonthKey(mk(today()), 1);
  var months = [];
  for (var i = 0; i < 12; i++) { var m = addMonthKey(first, i); if (paid.indexOf(m) === -1) months.push(m); }
  var suggested = b.totalPay > 0 ? b.totalPay : (+u.amount || 0);
  openS('<h2>Registrar pago</h2><p>' + esc(u.name) + ' · ' + esc(cleanSvcName(c.name)) + ' · ' + money(u.amount) + '/mes · corte día ' + (u.day || 1) + '</p>' +
    '<div class="card"><div class="tt"><span>Estado</span><b>' + esc(b.statusText) + '</b></div>' +
    '<div class="tt"><span>Saldo vencido</span><b>' + money(b.overdueDebt) + '</b></div>' +
    (b.manualDebt > 0 ? '<div class="tt"><span>Cargos manuales pendientes</span><b>' + money(b.manualDebt) + '</b></div>' : '') +
    '<div class="tt"><span>Total a pagar</span><b>' + money(b.totalPay) + '</b></div>' +
    (b.creditBalance > 0 ? '<div class="tt"><span>Saldo a favor disponible</span><b style="color:var(--ok)">' + money(b.creditBalance) + '</b></div>' : '') + '</div>' +
    '<label>¿Qué quieres registrar?</label><div class="segmented" role="tablist" aria-label="Tipo de registro">' +
      '<button type="button" class="seg-btn on" data-pay-intent="meses" onclick="setPayIntent(\'meses\',\'' + cid + '\',\'' + uid + '\')">Cubrir meses</button>' +
      '<button type="button" class="seg-btn" data-pay-intent="abono" onclick="setPayIntent(\'abono\',\'' + cid + '\',\'' + uid + '\')">Solo abono</button></div>' +
    '<div id="payMonthsWrap"><label>Meses a cubrir / adelantar</label><div id="payMonths" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:8px 0">' +
      months.map(function(m, idx){ return '<label class="chk" style="border:1px solid var(--line);border-radius:12px;padding:10px"><input type="checkbox" class="pay-month" value="' + m + '"' + (idx === 0 ? ' checked' : '') + ' onchange="updatePayPreview(\'' + cid + '\',\'' + uid + '\')"> ' + esc(monthLabelFull(m)) + ' · ' + money(u.amount) + '</label>'; }).join('') + '</div></div>' +
    '<div class="grid-2"><div><label>Monto recibido</label><input id="payAmt" type="number" inputmode="decimal" min="0" step="0.01" value="' + suggested + '" oninput="updatePayPreview(\'' + cid + '\',\'' + uid + '\')"></div>' +
    '<div><label>Fecha</label><input id="payDate" type="date" value="' + toISODate(today()) + '"></div></div>' +
    '<label>Descuento (opcional)</label><input id="payDisc" type="number" inputmode="decimal" min="0" step="0.01" value="0" oninput="updatePayPreview(\'' + cid + '\',\'' + uid + '\')">' +
    '<label>Método</label><select id="payMethod"><option>Transferencia</option><option>Efectivo</option><option>Somos Lank</option><option>Otro</option></select>' +
    '<div id="payPreview" class="pay-preview" aria-live="polite"></div>' +
    '<button type="button" class="btn g" style="width:100%;margin-top:10px" onclick="openManualChargeForUser(\'' + cid + '\',\'' + uid + '\')">' + ic('receipt_long') + ' Registrar cargo / deuda</button>' +
    paymentCalendarHtml(u) +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" id="paySaveBtn" onclick="saveRegisterPayment(\'' + cid + '\',\'' + uid + '\')">' + ic('check') + ' Guardar pago</button></div>');
  updatePayPreview(cid, uid);
}
function paySelection(cid, uid){
  var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === uid; })[0];
  var selected = Array.prototype.map.call(document.querySelectorAll('.pay-month:checked'), function(el){ return el.value; }).sort();
  var amount = Math.max(0, parseFloat(($('#payAmt') || {}).value) || 0);
  var credit = Math.max(0, +u.creditBalance || 0);
  var pror = (u.proration && +u.proration.amount > 0) ? +u.proration.amount : 0;
  var discount = Math.max(0, parseFloat((($('#payDisc') || {}).value)) || 0);
  if (PAY_INTENT === 'abono') {
    return { c:c, u:u, intent:'abono', selected:[], amount:amount, discount:0, creditBefore:credit, pror:0, covered:[], chargeAllocations:[], chargeTotal:0, creditAfter:Math.round((credit+amount)*100)/100, available:amount };
  }
  var available = Math.round((amount + credit + discount) * 100) / 100;
  var chargePreview = previewManualChargeAllocation(u, available);
  var remaining = chargePreview.remaining, covered = [];
  if (pror > 0 && remaining >= pror) remaining = Math.round((remaining - pror) * 100) / 100;
  selected.forEach(function(m){ if (remaining >= (+u.amount || 0)) { covered.push(m); remaining = Math.round((remaining - (+u.amount || 0)) * 100) / 100; } });
  return { c: c, u: u, intent:'meses', selected: selected, amount: amount, discount: discount, creditBefore: credit, pror: pror, covered: covered, chargeAllocations: chargePreview.allocations, chargeTotal: chargePreview.total, creditAfter: Math.max(0, Math.round((remaining - discount) * 100) / 100), available: available };
}
function updatePayPreview(cid, uid){
  var el = $('#payPreview'); if (!el) return;
  var p = paySelection(cid, uid), btn = $('#paySaveBtn');
  if (p.intent === 'abono') {
    el.innerHTML = '<b>Solo abono:</b> no se marcará ningún mes como pagado. Los <b>' + money(p.amount) + '</b> quedarán como saldo a favor.' +
      '<br>Saldo a favor después: <b>' + money(p.creditAfter) + '</b>';
    if (btn) { btn.disabled = p.amount <= 0; btn.innerHTML = ic('check') + ' Guardar abono'; }
    return;
  }
  el.innerHTML = (p.chargeTotal > 0 ? 'Primero cubre cargos: <b>' + money(p.chargeTotal) + '</b><br>' : '') +
    'Cubre: <b>' + (p.covered.length ? p.covered.map(monthLabelFull).join(', ') : 'ningún mes completo todavía') + '</b>' +
    (p.creditBefore > 0 ? '<br>Usa saldo a favor: ' + money(p.creditBefore) : '') +
    '<br>Saldo a favor después: <b>' + money(p.creditAfter) + '</b>' +
    (!p.selected.length ? '<br><span style="color:var(--bad);font-weight:700">Elige al menos un mes o cambia a Solo abono.</span>' : '') +
    (p.selected.length > p.covered.length ? '<br><span style="color:var(--warn)">Lo que no alcance queda como saldo a favor/abono, no se marca pagado.</span>' : '');
  if (btn) { btn.disabled = !p.selected.length || (p.amount <= 0 && p.discount <= 0 && p.creditBefore <= 0); btn.innerHTML = ic('check') + ' Guardar pago'; }
}
function saveRegisterPayment(cid, userId){
  var p = paySelection(cid, userId), u = p.u;
  if (p.intent === 'meses' && !p.selected.length) { toast('Elige al menos un mes o cambia a Solo abono'); return; }
  if (p.amount <= 0 && p.discount <= 0 && p.creditBefore <= 0) { toast('Escribe el monto recibido'); return; }
  if (!Array.isArray(u.paidMonths)) u.paidMonths = u.paidFor ? [u.paidFor] : [];
  var paymentId = uid(), payDate = ($('#payDate') || {}).value || toISODate(today()), method = ($('#payMethod') || {}).value || 'Transferencia';
  if (p.intent === 'meses') applyManualChargeAllocation(u, p.chargeAllocations, paymentId, payDate);
  p.covered.forEach(function(m){ if (u.paidMonths.indexOf(m) === -1) u.paidMonths.push(m); });
  u.paidMonths.sort();
  if (p.pror > 0 && p.available >= p.pror && p.covered.length) { u.lastClearedProration = { month: p.covered[0], data: u.proration }; delete u.proration; }
  u.creditBalance = p.creditAfter;
  if (!Array.isArray(u.paymentHistory)) u.paymentHistory = [];
  u.paymentHistory.push({ id: paymentId, date: payDate, amount: p.amount, discount: p.discount || 0, method: method, intent: p.intent, months: p.covered.slice(), selectedMonths: p.selected.slice(), chargeAllocations: p.chargeAllocations || [], creditBefore: p.creditBefore, creditAfter: p.creditAfter, at: Date.now() });
  if (typeof ledgerAdd === 'function') ledgerAdd(u, { type: p.intent === 'abono' ? 'abono' : 'pago', amount: p.amount, discount: p.discount || 0, method: method, date: payDate, months: p.covered.slice(), chargeAllocations: p.chargeAllocations || [] });
  save();
  var key = u.name.trim().toLowerCase(), targetUid = (S.portalMap || {})[key];
  if (targetUid && !DEMO_MODE) refreshClientPortalSafe(key, targetUid);
  var email = (S.clientEmails || {})[key];
  if (email && p.covered.length) sendPasslyMail('pago_recibido', email, clientMailVars(u.name, cleanSvcName(p.c.name), '', money(p.amount), 'Meses cubiertos: ' + p.covered.map(monthLabelFull).join(', ') + (p.creditAfter > 0 ? '. Saldo a favor: ' + money(p.creditAfter) : '')), key+':pago:'+Date.now());
  closeS(); render();
  toast(p.intent === 'abono' ? 'Abono guardado como saldo a favor' : (p.covered.length ? 'Pago registrado: ' + p.covered.map(monthLabel).join(', ') : 'Pago aplicado a cargos/abono'));
}
function undoLastPaidMonth(cid, uid){
  var c = findAcc(cid), u = c && c.users.filter(function(x){ return x.id === uid; })[0];
  if (!u || !Array.isArray(u.paidMonths) || !u.paidMonths.length) return;
  u.paidMonths.sort();
  var popped = u.paidMonths.pop();
  if (u.lastClearedProration && u.lastClearedProration.month === popped) { u.proration = u.lastClearedProration.data; delete u.lastClearedProration; }
  save(); render(); toast('Se deshizo ' + monthLabelFull(popped));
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
    var b = getBillingInfo(x.u); return b.overdueDebt > 0 || (b.totalPay > 0 && b.deb.nextD && Math.round((b.deb.nextD - date) / 864e5) <= 5);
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
        (getBillingInfo(x.u).overdueDebt > 0 ? 'Vencido ' + money(getBillingInfo(x.u).overdueDebt) : 'Corte ' + esc(fmt(x.deb.nextD)) + ' · ' + money(getBillingInfo(x.u).totalPay || x.u.amount)) + '</small></div>' +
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
    totalDebt += getBillingInfo(u).overdueDebt;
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
      '<div class="kpi-card" role="button" tabindex="0" onclick="COB_FILTER=\'vencido\';go(\'cobranza\')" style="cursor:pointer">' +
        '<div class="kpi-top"><div class="kpi-ico purple">'+ic('event_busy')+'</div><span class="kpi-label">Adeudo vencido · Cobranza</span></div>' +
        '<div class="kpi-val" style="color:' + (totalDebt > 0 ? 'var(--bad)' : 'var(--tx)') + '">' + money(totalDebt) + '</div>' +
         '<div class="kpi-sub">' + (totalDebt > 0 ? 'Cortes ya pasados' : 'Sin atrasos') + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-top"><div class="kpi-ico green">'+ic('autorenew')+'</div><span class="kpi-label">Cortes próximos</span></div>' +
        '<div class="kpi-val">' + upcomingCount + '</div>' +
        '<div class="kpi-sub">En los próximos 5 días</div>' +
      '</div>' +
    '</div>' +
    ownBlock(totMonth) +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:18px 0 12px">' +
      '<h2 style="margin:0">'+ic('calendar_today', 'color:var(--primary)')+' Cobros y vencimientos</h2><button class="mini primary" onclick="go(\'cobranza\')">Abrir Cobranza</button>' +
      '<div class="search-box" style="margin:0;min-width:220px;flex:1;max-width:300px">'+ic('search')+'<input type="search" data-search-id="home" autocomplete="off" placeholder="Filtrar cobros..." value="' + esc(HOME_SEARCH) + '" oninput="HOME_SEARCH=this.value;renderHomeChargesOnly()"></div>' +
    '</div>';

  if (!us.length) return h + emptyState('group', 'Sin perfiles todavía', 'Agrega perfiles a tus cuentas para verlos aquí.', '<button class="btn" onclick="go(\'accts\')">' + ic('dataset') + ' Ir a cuentas</button>');
  var q = (HOME_SEARCH || '').trim().toLowerCase();
  var filteredUs = !q ? us : us.filter(function(x){
    return x.u.name.toLowerCase().indexOf(q) !== -1 || x.c.name.toLowerCase().indexOf(q) !== -1;
  });
  filteredUs.sort(function(a,b){ if (b.deb.count !== a.deb.count) return b.deb.count - a.deb.count; return (a.deb.nextD || 0) - (b.deb.nextD || 0); });
  return h + '<div id="homeChargesWrap">' + homeChargesHtml(filteredUs) + '</div>';
}

function homeChargesHtml(filteredUs){
  if (!filteredUs.length) return emptyState('search', 'Sin cobros que coincidan', 'No hay cobros que coincidan con "' + HOME_SEARCH + '".', '<button class="btn" onclick="HOME_SEARCH=\'\';render()">Limpiar búsqueda</button>');
  return filteredUs.map(function(x){ return urow(x, true); }).join('');
}
function renderHomeChargesOnly(){
  var wrap = $('#homeChargesWrap'); if (!wrap) { render(); return; }
  var q = (HOME_SEARCH || '').trim().toLowerCase();
  var us = allUsers();
  var filteredUs = !q ? us : us.filter(function(x){ return x.u.name.toLowerCase().indexOf(q) !== -1 || cleanSvcName(x.c.name).toLowerCase().indexOf(q) !== -1; });
  filteredUs.sort(function(a,b){ if (b.deb.count !== a.deb.count) return b.deb.count - a.deb.count; return (a.deb.nextD || 0) - (b.deb.nextD || 0); });
  wrap.innerHTML = homeChargesHtml(filteredUs);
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
        inner += (isInviteMode(c.mode) ? '<div style="padding:12px;text-align:center;color:var(--mu);font-size:13px">Esta cuenta es <b>' + accessModeLabel(c.mode) + '</b>.' + (safeHttpsUrl(c.inviteLink) ? '<br>Enlace de invitación de la cuenta listo; cada cliente lo ve en su portal (o el enlace único de su servicio).' : '<br>Aún no hay enlace de invitación de la cuenta: pégalo en Editar cuenta o en el servicio de cada cliente.') + '</div>' : cinfo(c)) +
          '<div class="grid-2" style="margin-top:8px">' + (isInviteMode(c.mode)
            ? (safeHttpsUrl(c.inviteLink) ? '<button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(safeHttpsUrl(c.inviteLink)) + '\'))">'+ic('content_copy')+' Copiar invitación</button>' : '<button class="btn g" onclick="editAcc(\'' + c.id + '\')">'+ic('edit')+' Pegar enlace</button>')
            : '<button class="btn g" onclick="pwdNotice(\'' + c.id + '\')">'+ic('content_copy')+' Texto clave</button>') +
          '<button class="btn" onclick="openSendNotice(\'acc\',\'' + c.id + '\')">'+ic('campaign')+' Enviar aviso</button></div>';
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

function findAcc(id){ return S.accounts.filter(function(c){ return c.id === id; })[0]; }

function editAcc(id){
  var c = findAcc(id), fam = c && isInviteMode(c.mode); SEL = c && c.logo || '';
  openS('<h2>' + (c ? 'Editar cuenta' : 'Nueva cuenta') + '</h2>' +
    '<label>Nombre de la cuenta</label><input id="f1" value="' + esc(c ? c.name : '') + '" placeholder="Ej. Netflix 4K">' +
    '<label>Plataforma / Icono</label>' + platPicker() +
    '<label>Modo de acceso</label><select id="f12" onchange="modeSw()"><option value="cred"' + (!fam ? ' selected' : '') + '>Con correo y contraseña</option><option value="fam"' + (c && c.mode === 'fam' ? ' selected' : '') + '>Grupo familiar</option><option value="extra"' + (c && c.mode === 'extra' ? ' selected' : '') + '>Miembro extra</option></select>' +
    '<div id="inviteBox"' + (fam ? '' : ' style="display:none"') + '>' +
      '<label>Enlace de invitación (grupo familiar / miembro extra)</label><input id="fInvite" type="url" inputmode="url" autocapitalize="none" placeholder="https://..." value="' + esc(c && c.inviteLink || '') + '">' +
      '<p style="font-size:12px;margin-top:6px">Este enlace lo verán en su portal los clientes de esta cuenta para activar su lugar. Si la plataforma te da un enlace único por persona, déjalo vacío aquí y pega el de cada cliente en su servicio.</p>' +
    '</div>' +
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
  var mode = $('#f12').value, inviteRaw = ($('#fInvite') ? $('#fInvite').value.trim() : ''), inviteLink = isInviteMode(mode) ? safeHttpsUrl(inviteRaw) : '';
  if (isInviteMode(mode) && inviteRaw && !inviteLink) { toast('El enlace de invitación debe empezar con https://'); return; }
  var v = { name: $('#f1').value.trim() || 'Cuenta', login: isInviteMode(mode) ? '' : ($('#f4') ? $('#f4').value.trim() : ''), pw: isInviteMode(mode) ? '' : ($('#f5') ? $('#f5').value : ''), cost: parseFloat($('#f6').value) || 0, payDay: Math.min(31, Math.max(0, parseInt($('#f7').value) || 0)), slots: Math.min(10, Math.max(1, parseInt($('#f9').value) || 4)), catalogPrice: parseFloat($('#fCatPrice').value) || 0, hideCatalog: !$('#fShowCat').checked, mode: mode, inviteLink: inviteLink, logo: SEL };
  function done(p){
    var c = findAcc(id), isEdit = !!c;
    if (!c) { c = { id: uid(), users: [] }; S.accounts.push(c); }
    Object.assign(c, { name: v.name, login: v.login, cost: v.cost, payDay: v.payDay, slots: v.slots, catalogPrice: v.catalogPrice, hideCatalog: v.hideCatalog, mode: v.mode, inviteLink: v.inviteLink, logo: v.logo });
    if (isInviteMode(v.mode)) c.pw = '';
    if (p) c.pw = p;
    save(); closeS(); render(); toast('Cuenta guardada');
    if (isEdit && c.users && c.users.length) {
      /* Modo/enlace nuevos se reflejan en los portales ya vinculados
         sin tener que republicar a mano. */
      c.users.forEach(function(u){
        var k = u.name.trim().toLowerCase(), uUid = S.portalMap[k];
        if (uUid && !isRevokedPortalUid(k, uUid, u.phone)) refreshClientPortalSafe(k, uUid);
      });
    }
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
  var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === id; })[0], deb = getDebt(u), bill = getBillingInfo(u);
  var prorRow = (u.proration && +u.proration.amount > 0)
    ? '<div class="tt"><span>Prorrateo pendiente</span><b style="color:var(--primary)">+' + money(u.proration.amount) + (u.proration.days ? ' (' + u.proration.days + 'd)' : '') + '</b></div>'
    : '';
  var cancelRow = u.cancelScheduled
    ? '<div class="tt"><span>Renovación</span><b style="color:var(--warn)">Baja al corte (' + esc(u.cancelEffectiveDate || '-') + ')</b></div>'
    : '';
  openS('<div style="text-align:center;margin:10px 0 20px"><h2 style="margin:0;font-size:24px">' + esc(u.name) + '</h2><p style="margin-top:4px">' + (u.pfl ? 'Perfil: ' + esc(u.pfl) : 'Sin perfil') + (u.pin ? ' (PIN ' + esc(u.pin) + ')' : '') + '</p></div>' +
  '<div class="card"><div class="tt"><span>Monto mensual</span><b>' + money(u.amount) + '</b></div>' + prorRow + '<div class="tt"><span>Día de cobro</span><b>Día ' + u.day + '</b></div>' + cancelRow + '<div class="tt"><span>Estado</span><b>' + esc(bill.statusText) + '</b></div><div class="tt"><span>Saldo vencido</span><b>' + money(bill.overdueDebt) + '</b></div><div class="tt"><span>Total a pagar</span><b>' + money(bill.totalPay) + '</b></div>' + (bill.creditBalance > 0 ? '<div class="tt"><span>Saldo a favor</span><b style="color:var(--ok)">' + money(bill.creditBalance) + '</b></div>' : '') + '</div>' + paymentCalendarHtml(u) +
  (isInviteMode(c.mode) ? (function(){
      var link = safeHttpsUrl(u.inviteLink || c.inviteLink), email = (S.clientEmails || {})[u.name.trim().toLowerCase()] || '';
      return '<div class="card" style="margin:12px 0"><div class="tt"><span>' + accessModeLabel(c.mode) + '</span><b>' + (link ? 'Invitación lista' : 'Sin enlace') + '</b></div>' +
        '<p style="font-size:12px;margin-top:6px">' + (link ? 'El cliente ve este enlace en su portal para activar su lugar.' + (u.inviteLink ? ' Es su enlace único.' : ' Es el enlace de la cuenta.') : 'Pega el enlace en Editar servicio / perfil (único para este cliente) o en Editar cuenta.') + '</p>' +
        (link ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><a class="btn g" target="_blank" rel="noopener" href="' + esc(link) + '">Abrir enlace</a><button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(link) + '\'))">Copiar</button>' +
          (email ? '<button class="btn" onclick="sendInviteEmail(\'' + cid + '\',\'' + id + '\')">'+ic('mail')+' Enviar invitación por correo</button>' : '<span style="font-size:12px;color:var(--mu);align-self:center">Sin correo del cliente para enviarla.</span>') + '</div>' : '') +
      '</div>';
    })() : '') +
  '<button class="btn" style="width:100%;margin:12px 0" onclick="openRegisterPayment(\'' + cid + '\',\'' + id + '\')">'+ic('payments')+' Registrar pago / adelanto</button>' +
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
    (isInviteMode(c.mode)
      ? '<div class="form-sec"><div class="form-sec-title">'+ic('group', 'font-size:14px')+' ' + accessModeLabel(c.mode) + ' · Invitación</div>' +
          '<label style="margin-top:8px">Enlace de invitación único de este cliente (opcional)</label><input id="ufInvite" type="url" inputmode="url" autocapitalize="none" placeholder="https://..." value="' + esc(u && u.inviteLink || '') + '">' +
          '<p style="font-size:12px;margin-top:6px">' + (safeHttpsUrl(c.inviteLink) ? 'Si lo dejas vacío, el cliente verá el enlace de la cuenta en su portal.' : 'La cuenta no tiene enlace general: pega aquí el de este cliente para que lo vea en su portal y puedas enviárselo por correo.') + '</p>' +
          '<input type="hidden" id="uf10" value=""><input type="hidden" id="uf11" value="">' +
        '</div>'
      : '<div class="form-sec">' +
          '<div class="form-sec-title">'+ic('tv', 'font-size:14px')+' Perfil asignado</div>' +
          '<div class="grid-2"><div><label style="margin-top:8px">Nombre de perfil</label><input id="uf10" placeholder="Ej. Perfil 2" value="' + esc(u && u.pfl || '') + '"></div><div><label style="margin-top:8px">PIN (opcional)</label><input id="uf11" inputmode="numeric" placeholder="Ej. 1234" value="' + esc(u && u.pin || '') + '"></div></div>' +
        '</div>') +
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
    (u ? '<div class="form-sec" style="border-color:var(--bad)"><div class="form-sec-title" style="color:var(--bad)">Zona de peligro</div><p style="font-size:12px">Quitar este servicio no borra al cliente de otros servicios.</p><button class="btn d" style="width:100%" onclick="askDelUser(\'' + cid + '\',\'' + id + '\')">'+ic('delete')+' Quitar este servicio</button></div>' : '') +
    '<div class="acts"><button class="btn g" onclick="' + (u ? 'showUserSummary(\'' + cid + '\',\'' + id + '\')' : 'closeS()') + '">Cancelar</button><button class="btn" onclick="saveUser(\'' + cid + '\',\'' + id + '\')">'+ic('check')+' ' + (u ? 'Guardar servicio' : 'Guardar cliente') + '</button></div>'
  );
  setTimeout(updateChipNav, 60);
}
function saveUser(cid, id){
  var c = findAcc(cid), n = $('#uf1').value.trim() || 'Usuario', a = parseFloat($('#uf2').value) || 0, d = Math.min(31, Math.max(1, parseInt($('#uf3').value) || 1)), phone = $('#uf9').value.replace(/\D/g, ''), pfl = isInviteMode(c.mode) ? '' : $('#uf10').value.trim(), pin = isInviteMode(c.mode) ? '' : $('#uf11').value.trim(), startMonth = $('#ufStart').value || mk(today()), paused = $('#ufPaused').value === '1', isCurPaidBox = $('#ufCurPaid') ? $('#ufCurPaid').checked : false;
  var inviteRaw = ($('#ufInvite') ? $('#ufInvite').value.trim() : ''), inviteLink = isInviteMode(c.mode) ? safeHttpsUrl(inviteRaw) : '';
  if (isInviteMode(c.mode) && inviteRaw && !inviteLink) { toast('El enlace de invitación debe empezar con https://'); return; }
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
  var u = id ? c.users.filter(function(x){ return x.id === id; })[0] : null, wasPaused = u ? !!u.paused : false, data = { name: n, amount: a, day: d, phone: phone, pfl: pfl, pin: pin, inviteLink: inviteLink, startMonth: startMonth, paused: paused };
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
function askDelUser(cid, id){
  var c = findAcc(cid), u = c && c.users.filter(function(x){ return x.id === id; })[0];
  openS('<h2>Quitar servicio</h2><p>Se quitará <b>' + esc(cleanSvcName(c.name)) + '</b> de <b>' + esc(u ? u.name : '') + '</b>. Esto no se puede deshacer.</p><div class="acts"><button class="btn g" onclick="showUserForm(\'' + cid + '\',\'' + id + '\')">Cancelar</button><button class="btn d" onclick="delUser(\'' + cid + '\',\'' + id + '\')">Sí, quitar</button></div>');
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

/* PORTAL, CÓDIGO DE ACTIVACIÓN DE 8 CARACTERES Y ETIQUETAS */
function openPortalPublish(gi){
  var g = CL[gi]; if (!g) return;
  var key = g.name.toLowerCase(), savedUid = (S.portalMap && S.portalMap[key]) || '', curTag = (S.clientTags && S.clientTags[key]) || '', curBilling = g.billing || (S.clientBilling && S.clientBilling[key]) || 'propia';
  openS('<h2>Portal Web — ' + esc(g.name) + '</h2>' +
    '<label>Etiqueta del cliente</label><select id="pTag"><option value=""' + (!curTag ? ' selected' : '') + '>Normal</option><option value="prueba"' + (curTag === 'prueba' ? ' selected' : '') + '>Cliente de prueba</option><option value="vip"' + (curTag === 'vip' ? ' selected' : '') + '>Cliente VIP</option></select>' +
    '<div class="tt" style="margin-top:12px"><span>Forma de pago</span><b>' + esc(billingLabel(curBilling)) + '</b></div><p style="font-size:12px;margin-top:4px">Se cambia al editar el cliente, no desde el portal.</p>' +
    (savedUid
      ? '<label class="chk"><input type="checkbox" id="pIncPw" checked> Incluir correos y contraseñas de sus servicios</label>'
      : '<div class="banner-info" style="margin-top:12px">' + ic('shield', 'font-size:18px;flex:none') + '<span>El código solo activa la cuenta; una vez que el cliente entre, publica sus accesos desde Portal / Actualizar portal.</span></div>') +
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
  var msg = '¡Hola ' + g.name + '! Ya tienes listo tu portal de Passly para activar tu cuenta y consultar tus servicios y pagos.\n\n1. Entra aquí: ' + url + '\n2. Toca "Activar con código"\n3. Usa este código: ' + pend.code + '\n\nCrea tu correo y contraseña y listo. El código vence en 7 días.';
  box.innerHTML = '<p style="color:var(--warn);font-weight:700;margin-bottom:6px">' + ic('schedule') + ' Pendiente de activación</p>' +
    '<p style="margin-bottom:10px">Ya generaste un código para <b>' + esc(g.name) + '</b>' + (pend.expiresAt ? ' · vence el ' + esc(fmtDT(pend.expiresAt)) : '') + '. Cuando se registre, su portal se vincula solo.</p>' +
    '<div class="code-box">' + esc(pend.code) + '</div>' +
    '<div class="grid-2" style="margin-top:10px"><button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(pend.code) + '\'))">' + ic('content_copy') + ' Copiar código</button>' +
    '<button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(msg) + '\'))">' + ic('content_copy') + ' Copiar mensaje</button></div>' +
    (g.phone ? '<a class="btn w" style="margin-top:10px;display:flex" target="_blank" rel="noopener" href="' + waLink(g.phone, msg) + '">' + ic('chat') + ' Enviar por WhatsApp</a>' : '') +
    '<button class="btn g" style="width:100%;margin-top:10px" onclick="generateInviteCode(' + gi + ')">' + ic('vpn_key') + ' Generar código nuevo (invalida el anterior)</button>';
}

async function generateInviteCode(gi){
  var g = CL[gi], key = g.name.toLowerCase(), tag = $('#pTag').value;
  if (!S.clientTags) S.clientTags = {}; S.clientTags[key] = tag;
  save();
  /* Seguridad: la invitación nunca lleva contraseñas, correos de cuentas,
     PINs ni enlaces de invitación; solo lo mínimo para activar la cuenta. */
  var d = buildInvitePortalData(g);
  var code = genInviteCode();
  try {
    /* Código nuevo = códigos viejos muertos, usados y sin usar. */
    await deleteInvitesForClient(key, false);
    var inviteExp = Date.now() + (7 * 864e5);
    await db.collection('invites').doc(code).set({ code: code, clientKey: key, clientName: g.name, clientPhone: '', portalData: d, used: false, createdAt: Date.now(), expiresAt: inviteExp });
    if (!S.pendingInvites) S.pendingInvites = {};
    S.pendingInvites[key] = { code: code, expiresAt: inviteExp }; save();
    var url = location.href.split('?')[0];
    var msg = '¡Hola ' + g.name + '! Ya tienes listo tu portal de Passly para activar tu cuenta y consultar tus servicios y pagos.\n\n1. Entra aquí: ' + url + '\n2. Toca "Activar con código"\n3. Usa este código: ' + code + '\n\nCrea tu correo y contraseña y listo. El código vence en 7 días.';
    openS('<h2>Código generado</h2><p>Envía este código a <b>' + esc(g.name) + '</b> para que active su cuenta:</p><div class="code-box">' + code + '</div><p style="font-size:12px;margin-bottom:10px">El código solo activa la cuenta y no incluye contraseñas. Cuando entre, toca <b>Actualizar portal</b> para publicar sus accesos.</p><div class="acts"><button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(msg) + '\'))">'+ic('content_copy')+' Copiar mensaje</button></div>' + (g.phone ? '<a class="btn w" style="margin-top:10px;display:flex" target="_blank" rel="noopener" href="' + waLink(g.phone, msg) + '">'+ic('chat')+' Enviar por WhatsApp</a>' : '') + '<div class="acts"><button class="btn g" onclick="closeS()">Listo</button></div>');
  } catch (e) { toast('Error al generar código: revisa tus reglas de Firestore'); }
}

async function publishPortal(gi){
  var clientUid = ($('#pUid') && $('#pUid').value ? $('#pUid').value.trim() : '') || (S.portalMap[CL[gi].name.toLowerCase()] || '');
  var tag = $('#pTag').value, incPwEl = $('#pIncPw'), incPw = !!(incPwEl && incPwEl.checked), g = CL[gi], key = g.name.toLowerCase();
  if (!S.clientTags) S.clientTags = {}; S.clientTags[key] = tag;
  if (!clientUid) { save(); closeS(); render(); toast('Etiqueta guardada'); return; }
  var d = cliData(g);
  if (incPw) {
    var needsKey = d.rows.some(function(r){ return !r.paused && !isInviteMode(r.mode) && r.hasPw; });
    if (needsKey && !KEY_CRYPTO && !DEMO_MODE) { withKey(function(){ openPortalPublish(gi); }); return; }
    for (var i = 0; i < d.rows.length; i++) { var r = d.rows[i]; if (!r.paused && !isInviteMode(r.mode) && r.hasPw) { var c = findAcc(r.cid); if (c && c.pw) r.pw = DEMO_MODE ? c.pw : await dec(c.pw); } }
    d.incPw = true;
    stripPausedCredentials(d);
  } else {
    stripInviteCredentials(d);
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
      if (!m[k]) m[k] = { key: k, name: u.name.trim(), phone: '', it: [], tot: 0, debt: 0, pendingCur: 0, totalDue: 0, credit: 0, tag: (S.clientTags && S.clientTags[k]) || '', billing: (S.clientBilling && S.clientBilling[k]) || 'propia', email: (S.clientEmails && S.clientEmails[k]) || '' };
      var g = m[k], b = getBillingInfo(u);
      g.phone = g.phone || u.phone || '';
      if (!u.paused) g.tot += +u.amount || 0;
      g.debt += b.overdueDebt;
      g.pendingCur += Math.max(0, b.totalPay - b.overdueDebt);
      g.totalDue = (g.totalDue || 0) + b.totalPay;
      g.credit = (g.credit || 0) + (b.creditBalance || 0);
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
    '<div class="form-sec" style="border-color:var(--bad)"><div class="form-sec-title" style="color:var(--bad)">Zona de peligro</div><p style="font-size:12px">Eliminar quita al cliente de todos sus servicios y su portal.</p><button class="btn d" style="width:100%" onclick="askDelClient(' + gi + ')">'+ic('delete')+' Eliminar cliente por completo</button></div>' +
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
  var h = '<div class="page-head"><div><h1>Clientes (' + realCount + ')</h1><p>Toca un cliente para abrir su ficha completa</p></div>' +
    '<button class="btn" onclick="openQuickAddClient()">'+ic('person_add')+' Nuevo cliente</button></div>' +
    '<div class="search-box">'+ic('search')+'<input type="search" data-search-id="clients" autocomplete="off" placeholder="Buscar por nombre, WhatsApp o correo..." value="' + esc(CLI_SEARCH) + '" oninput="CLI_SEARCH=this.value;renderClientsListOnly()"></div>' +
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
    if (CLI_FILTER === 'pending') return g.debt === 0 && g.totalDue > 0;
    if (CLI_FILTER === 'ok') return g.totalDue === 0;
    if (CLI_FILTER === 'prueba') return g.tag === 'prueba';
    if (CLI_FILTER === 'vip') return g.tag === 'vip';
    if (!CLI_FILTER || CLI_FILTER === 'all') return g.tag !== 'prueba';
    return true;
  });

  if (!filtered.length) return emptyState('search', 'Sin clientes que coincidan', 'Prueba con otro nombre o limpia la búsqueda.', '<button class="btn" onclick="CLI_SEARCH=\'\';render()">Limpiar búsqueda</button>');

  return filtered.map(function(item){
    var g = item.g, gi = item.idx;
    var bChip = '<span class="chip">Pago: ' + esc(billingLabel(g.billing)) + '</span>';
    var stChip = g.debt > 0 ? '<span class="chip bad">Vencido ' + money(g.debt) + '</span>' : (g.totalDue > 0 ? '<span class="chip warn">Pendiente ' + money(g.totalDue) + '</span>' : '<span class="chip ok">Al corriente</span>') + (g.credit > 0 ? '<span class="chip">A favor ' + money(g.credit) + '</span>' : '');
    var tChip = g.tag === 'prueba' ? '<span class="chip info">Prueba</span>' : (g.tag === 'vip' ? '<span class="chip ok">VIP</span>' : '');
    var hasPortal = !!(S.portalMap && S.portalMap[g.key]);
    var miniLogos = '<div class="logo-strip" aria-label="Servicios del cliente">' +
      g.it.map(function(x){ return badge(x.c, 2); }).join('') +
      '<span style="color:var(--mu);font-size:12px;margin-left:4px">' + g.it.length + (g.it.length === 1 ? ' servicio' : ' servicios') + (hasPortal ? ' • Portal activo' : ' • Portal sin activar') + '</span></div>';
    var contactRows =
      '<div class="client-contact-row"><span class="client-contact-ico">' + ic('payments') + '</span><span>' + money(g.tot) + '/mes</span></div>' +
      (g.phone ? '<div class="client-contact-row"><span class="client-contact-ico">' + ic('chat') + '</span><span>' + esc(g.phone) + '</span></div>' : '') +
      (g.email ? '<div class="client-contact-row"><span class="client-contact-ico">' + ic('mail') + '</span><span>' + esc(g.email) + '</span></div>' : '');
    return '<div class="card client-card-link" role="button" tabindex="0" aria-label="Abrir ficha de ' + esc(g.name) + '" onclick="openClient360(' + gi + ')" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();openClient360(' + gi + ');}">' +
      '<div class="card-header client-card-head">' +
        '<div class="client-main">' +
          '<b class="client-name">' + esc(g.name) + '</b>' +
          '<div class="client-contact">' + contactRows + '</div>' +
          '<div class="client-chip-row">' + stChip + bChip + tChip + '</div>' +
        '</div>' +
        '<span class="mini" style="width:44px;height:44px;padding:0;flex:0 0 44px" aria-hidden="true">' + ic('chevron_right') + '</span>' +
      '</div>' + miniLogos + '</div>';
  }).join('');
}

function cliData(g){
  var pastDebt = 0, curDue = 0, prorationTotal = 0, overdueDebt = 0, upcomingDue = 0, creditBalance = 0, grossTotal = 0, manualDebt = 0;
  var cutDates = [];
  var rows = g.it.map(function(x){
    var b = getBillingInfo(x.u);
    pastDebt += b.pastDebt;
    curDue += b.curDue;
    overdueDebt += b.overdueDebt;
    upcomingDue += b.upcomingDue;
    creditBalance += b.creditBalance || 0;
    grossTotal += b.grossTotal || 0;
    manualDebt += b.manualDebt || 0;
    prorationTotal += (b.prorationDue || 0);
    if (!x.u.paused && b.nextDueISO) cutDates.push(b.nextDueISO);
    var effDt = x.u.cancelEffectiveDate ? parseFechaLocal(x.u.cancelEffectiveDate) : null;
    return {
      uid: x.u.id || '',
      cid: x.c.id,
      svc: cleanSvcName(x.c.name),
      pfl: x.u.pfl || '',
      pin: x.u.pin || '',
      day: x.u.day || 1,
      amt: +x.u.amount || 0,
      pastDebt: b.pastDebt,
      overdueDebt: b.overdueDebt,
      upcomingDue: b.upcomingDue,
      creditBalance: b.creditBalance || 0,
      curDue: b.curDue,
      prorationDue: b.prorationDue || 0,
      prorationScheduled: b.prorationScheduled || 0,
      manualDebt: b.manualDebt || 0,
      manualCharges: manualCharges(x.u).map(function(ch){ return { id:ch.id, amount:+ch.amount||0, remaining:+ch.remaining||0, date:ch.date||'', dueDate:ch.dueDate||'', reason:ch.reason||'Cargo manual' }; }),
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
      lastPayment: (function(){ var ph = (x.u.paymentHistory || []).filter(function(pp){ return !pp.annulled; }); var lp = ph[ph.length - 1]; return lp ? { date: lp.date || '', amount: +lp.amount || 0, months: lp.months || [] } : null; })(),
      logo: x.c.logo || '',
      mode: x.c.mode || 'cred',
      inviteLink: (!x.u.paused && isInviteMode(x.c.mode)) ? safeHttpsUrl(x.u.inviteLink || x.c.inviteLink) : '',
      login: (x.u.paused || isInviteMode(x.c.mode)) ? '' : (x.c.login || ''),
      hasPw: !x.u.paused && !isInviteMode(x.c.mode) && !!x.c.pw,
      pw: ''
    };
  });
  cutDates.sort();
  var s = S.settings || {};
  var totalPay = Math.round(Math.max(0, grossTotal - Math.min(creditBalance, grossTotal)) * 100) / 100;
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
    overdueDebt: overdueDebt,
    upcomingDue: upcomingDue,
    creditBalance: creditBalance,
    curDue: curDue,
    prorationTotal: Math.round(prorationTotal * 100) / 100,
    manualDebt: Math.round(manualDebt * 100) / 100,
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

