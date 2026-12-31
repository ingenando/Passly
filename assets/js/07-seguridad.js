/* Passly 07-seguridad: sesiones/dispositivos, actividad de credenciales y bóveda. */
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
  var user = (typeof CUR_USER !== 'undefined' && CUR_USER) || (typeof auth !== 'undefined' && auth && auth.currentUser) || null;
  if (!user || typeof user.getIdToken !== 'function') return fallback;
  try {
    var idToken = await user.getIdToken();
    if (!idToken) return fallback;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var tid = ctrl ? setTimeout(function(){ ctrl.abort(); }, 4000) : null;
    var res = await fetch(GEO_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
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
  view = 'security'; histPush();
  render();
  window.scrollTo(0, 0);
  loadLoginLogs();
}
function closeSessions(){ SECURITY_DETAIL = ''; view = 'security'; histPush(); render(); window.scrollTo(0, 0); }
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
      '<div class="search-box">' + ic('search') + '<input type="search" data-search-id="audit" autocomplete="off" placeholder="Buscar por cliente, plataforma, ciudad o IP..." value="' + esc(AUDIT_SEARCH) + '" oninput="AUDIT_SEARCH=this.value;renderAuditListOnly()"></div>' +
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

/* BÓVEDA */
var vaultTimer = null;
function openVault(){
  withKey(function(){
    var accs = S.accounts.filter(function(c){ return !isInviteMode(c.mode) && (c.login || c.pw); }), secLeft = 30;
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
function cinfo(c){ if ((c.login || c.pw) && !isInviteMode(c.mode)) return '<div class="vault">' + (c.login ? '<div class="vr"><span>👤 <code>' + esc(c.login) + '</code></span><button class="mini" onclick="copyTxt(decodeURIComponent(\'' + encArg(c.login) + '\'))">Copiar</button></div>' : '') + (c.pw ? '<div class="vr"><span>🔑 <code id="pw-' + c.id + '">••••••••</code></span><span><button class="mini" onclick="pwView(\'' + c.id + '\')">Ver</button> <button class="mini" onclick="pwCopy(\'' + c.id + '\')">Copiar</button></span></div>' : '') + '</div>'; return ''; }
function payOwn(id){ vib(40); var c = findAcc(id); c.paidFor = c.paidFor === mk(today()) ? null : mk(today()); save(); render(); }
function ownBlock(tot){ var cost = 0; S.accounts.forEach(function(c){ cost += +c.cost || 0; }); if (!cost) return ''; return '<div class="strip" style="grid-template-columns:1fr 1fr"><div><b>' + money(cost) + '</b><small>Mi costo al mes</small></div><div><b style="color:var(--ok)">' + money(tot - cost) + '</b><small>Ganancia neta</small></div></div>'; }

