/* Passly 08-ajustes: perfil, ajustes, respaldo y arranque (boot al final, ya cargados los módulos). */
/* Acerca de: version, Aviso de Privacidad y Terminos y Condiciones.
   Los textos legales viven en /legal/ como paginas propias,
   con la misma identidad visual de Passly. */
function openAbout(){
  openS('<h2>'+ic('info')+' Acerca de Passly</h2>' +
    '<p><b>Versión ' + PASSLY_VERSION + '</b></p>' +
    '<p>Gestor de suscripciones y cobros. Esta versión incluye Cobrar con intención explícita, cargos manuales anulables, Clientes directo a la Ficha 360, Cuenta y acceso con restablecimiento por correo, y un portal más claro con logo, Ver acceso y Contratar adicionales.</p>' +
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
function openSetsSec(k){ if (k !== SETS_SEC) { SETS_SEC = k; SETS_DETAIL = k; histPush(); } render(); window.scrollTo(0,0); }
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

histSeed();
if (FB_READY && auth && hasLikelySession()) renderBootLoading(); else renderLogin(false);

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
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(function(){});
  });
}
