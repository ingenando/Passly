/* Passly 06-estado: estado de cuenta en imagen/texto y datos de pago. */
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
      if (!r.paused && !isInviteMode(r.mode) && (r.login || r.pw)) {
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
  if ((+d.overdueDebt || +d.pastDebt || 0) > 0) detailLines.push(['Saldo vencido', money(d.overdueDebt || d.pastDebt), '#f87171']);
  if ((+d.manualDebt || 0) > 0) detailLines.push(['Cargos manuales', money(d.manualDebt), '#fbbf24']);
  if ((+d.upcomingDue || 0) > 0) detailLines.push(['Ciclo actual / próximo', money(d.upcomingDue), '#fafafa']);
  if ((+d.creditBalance || 0) > 0) detailLines.push(['Saldo a favor aplicado', '-' + money(Math.min(d.creditBalance, (d.overdueDebt||0)+(d.upcomingDue||0)+(d.prorationTotal||0))), '#4ade80']);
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
    var profileTxt = isInviteMode(r.mode) ? accessModeLabel(r.mode) : (r.pfl ? r.pfl : 'Acceso individual');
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
    overdueDebt: bill.overdueDebt,
    upcomingDue: bill.upcomingDue,
    creditBalance: bill.creditBalance || 0,
    manualDebt: bill.manualDebt || 0,
    curDue: bill.curDue,
    prorationTotal: bill.prorationDue || 0,
    totalPay: bill.totalPay,
    incPw: false,
    billing: (S.clientBilling && S.clientBilling[u.name.trim().toLowerCase()]) || 'propia',
    rows: [{ cid: c.id, svc: cleanSvcName(c.name), pfl: u.pfl || '', pin: u.pin || '', day: u.day || 1, amt: +u.amount || 0, totalPay: bill.totalPay, statusText: bill.statusText, shortStatus: bill.shortStatus, badgeCls: bill.badgeCls, nextCycleText: bill.nextCycleText, nextDueISO: bill.nextDueISO || '', paused: !!u.paused, cancelScheduled: !!u.cancelScheduled, isUpToDate: bill.isUpToDate, logo: c.logo || '', mode: c.mode || 'cred', inviteLink: (!u.paused && isInviteMode(c.mode)) ? safeHttpsUrl(u.inviteLink || c.inviteLink) : '', login: isInviteMode(c.mode) ? '' : (c.login || ''), hasPw: !isInviteMode(c.mode) && !!c.pw, pw: '' }]
  };
  var prorTxtLine = (bill.prorationDue > 0) ? ('\n• Prorrateo (cargo único' + (bill.prorationDays ? ' ' + bill.prorationDays + 'd' : '') + '): ' + money(bill.prorationDue)) : '';
  TB = 'ESTADO DE CUENTA — Passly\nCliente: ' + u.name + '\nServicio: ' + c.name + (u.pfl ? ' (' + u.pfl + (u.pin ? ' • PIN ' + u.pin : '') + ')' : '') + '\nEstatus: ' + bill.statusText + '\n\n• Saldo vencido: ' + money(bill.overdueDebt) + '\n• Ciclo actual/próximo: ' + money(bill.upcomingDue) + (bill.creditBalance > 0 ? '\n• Saldo a favor: ' + money(bill.creditBalance) : '') + prorTxtLine + '\n• Total a pagar: ' + (bill.isUpToDate ? '$0 (Al corriente)' : money(bill.totalPay)) + payInfo();
  TK = TB; PH = u.phone || '';
  var opt = (!isInviteMode(c.mode) && (c.login || c.pw)) ? (c.pw && !KEY_CRYPTO ? '<button class="mini" style="margin-top:14px" onclick="withKey(function(){ticket(\'' + cid + '\',\'' + id + '\')})">Desbloquear para adjuntar clave</button>' : '<label class="chk"><input type="checkbox" id="inc" onchange="tkPw(\'' + cid + '\')"> Incluir usuario y contraseña</label>') : '';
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
function welcomeCard(cid, id){
  var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === id; })[0];
  var showModal = function(pwText){
    var invLink = isInviteMode(c.mode) ? safeHttpsUrl(u.inviteLink || c.inviteLink) : '';
    var text = '🎉 ¡Bienvenido a tu suscripción!\nHola ' + u.name + ', ya está listo tu acceso:\n\n• Servicio: ' + c.name + '\n' + (u.pfl ? '• Perfil: ' + u.pfl + (u.pin ? ' (PIN ' + u.pin + ')\n' : '\n') : '') + (!isInviteMode(c.mode) ? '• Usuario: ' + (c.login || '-') + '\n• Contraseña: ' + (pwText || '••••••••') + '\n' : '• Acceso: ' + accessModeLabel(c.mode) + '\n' + (invLink ? '• Activa tu lugar aquí: ' + invLink + '\n' : '• Tu enlace de invitación aparecerá en tu portal de Passly.\n')) + '• Mensualidad: ' + money(u.amount) + '\n• Día de cobro: ' + u.day + ' de cada mes' + payInfo();
    openS('<h2>Tarjeta de bienvenida</h2><div class="tkc" style="white-space:pre-wrap;font-family:&quot;IBM Plex Mono&quot;,ui-monospace,Menlo,Consolas,monospace;font-size:13px">' + esc(text) + '</div><div class="acts"><button class="btn g" onclick="copyTxt(decodeURIComponent(\'' + encArg(text) + '\'))">Copiar</button></div>' + (u.phone ? '<a class="btn w" target="_blank" rel="noopener" style="margin-top:10px;display:flex" href="' + waLink(u.phone, text) + '">'+ic('chat')+' WhatsApp</a>' : ''));
  };
  if (!isInviteMode(c.mode) && c.pw) { if (DEMO_MODE) showModal(c.pw || ''); else if (KEY_CRYPTO) dec(c.pw).then(showModal); else withKey(function(){ dec(c.pw).then(showModal); }); } else showModal('');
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
  lines.push('', 'Saldo vencido: ' + money(d.overdueDebt || d.pastDebt), 'Ciclo actual/próximo: ' + money(d.upcomingDue || 0));
  if (+d.manualDebt > 0) lines.push('Cargos manuales: ' + money(d.manualDebt));
  if (+d.creditBalance > 0) lines.push('Saldo a favor: ' + money(d.creditBalance));
  if (+d.prorationTotal > 0) lines.push('Prorrateo (cargo único): ' + money(d.prorationTotal));
  lines.push('TOTAL A PAGAR: ' + (d.totalPay > 0 ? money(d.totalPay) : '$0 (Al corriente)'));
  if (d.incPw) { var creds = d.rows.filter(function(r){ return !r.paused && !isInviteMode(r.mode) && (r.login || r.pw); }); if (creds.length) { lines.push('', 'Accesos:'); creds.forEach(function(r){ lines.push('— ' + r.svc + ': ' + (r.login || '-') + (r.pw ? ' / ' + r.pw : '')); }); } }
  return lines.join('\n') + payInfo();
}
async function toggleCliPw(){ var chk = $('#incCli'); if (!chk || !chk.checked) { CT.incPw = false; updateCliUI(); return; } for (var i = 0; i < CT.rows.length; i++) { var r = CT.rows[i]; if (!r.paused && !isInviteMode(r.mode) && r.hasPw && !r.pw) { var c = findAcc(r.cid); if (c && c.pw) r.pw = await dec(c.pw); } } CT.incPw = true; updateCliUI(); }
function updateCliUI(){ var a = $('#waCli'); if (a && CT.phone) a.href = waLink(CT.phone, cliText()); }
function ticketCli(i){
  var g = CL[i]; if (!g) return; CT = cliData(g); TK_IMG = CT; var d = CT;
  var hasAnyCred = d.rows.some(function(r){ return !isInviteMode(r.mode) && (r.login || r.hasPw); });
  var needsUnlock = d.rows.some(function(r){ return !isInviteMode(r.mode) && r.hasPw; }) && !KEY_CRYPTO;
  var optCred = hasAnyCred ? (needsUnlock ? '<button class="mini" style="margin-top:12px" onclick="withKey(function(){ticketCli(' + i + ')})">Desbloquear claves</button>' : '<label class="chk"><input type="checkbox" id="incCli" onchange="toggleCliPw()"> Incluir correos y contraseñas</label>') : '';
  var prorLineHtml = (+d.prorationTotal > 0) ? '<div class="tt"><span>Prorrateo (cargo único)</span><b style="color:var(--primary)">' + money(d.prorationTotal) + '</b></div>' : '';
  openS('<h2>Estado de cuenta — ' + esc(d.name) + '</h2><div class="tkc">' + d.rows.map(function(r){ return '<div class="tr">' + badge({ logo: r.logo, name: r.svc }, 1) + '<div class="grow"><b>' + esc(r.svc) + '</b><small>' + esc(r.statusText) + '</small></div><div class="ta"><b>' + (r.isUpToDate ? '$0' : money(r.totalPay)) + '</b><span class="chip ' + r.badgeCls + '">' + esc(r.shortStatus) + '</span></div></div>'; }).join('') +  '<div class="tt"><span>Saldo vencido</span><b>' + money(d.overdueDebt || d.pastDebt) + '</b></div><div class="tt"><span>Ciclo actual/próximo</span><b>' + money(d.upcomingDue || 0) + '</b></div>' + ((+d.creditBalance > 0) ? '<div class="tt"><span>Saldo a favor</span><b style="color:var(--ok)">' + money(d.creditBalance) + '</b></div>' : '') + prorLineHtml + '<div class="tt total"><span>Total a pagar</span><b style="color:' + (d.totalPay > 0 ? 'var(--primary)' : 'var(--ok)') + '">' + (d.totalPay > 0 ? money(d.totalPay) : '$0') + '</b></div></div>' + optCred +
    '<div class="acts"><button class="btn" onclick="shareOrDownloadStatementImage()">'+ic('image')+' Enviar / Guardar Imagen</button></div>' +
    '<div class="acts" style="margin-top:10px"><button class="btn g" onclick="copyTxt(cliText())">'+ic('content_copy')+' Copiar texto</button>' + (g.phone ? '<a class="btn w" id="waCli" target="_blank" rel="noopener" href="' + waLink(g.phone, cliText()) + '">'+ic('chat')+' WhatsApp</a>' : '') + '</div>');
}
function ticketCliFor(cid, uid){ var c = findAcc(cid), u = c.users.filter(function(x){ return x.id === uid; })[0], k = u.name.trim().toLowerCase(); buildClientList(); var idx = CL.findIndex(function(g){ return g.name.toLowerCase() === k; }); if (idx >= 0) ticketCli(idx); }

