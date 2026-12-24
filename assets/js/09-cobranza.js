/* Passly 09-cobranza (Fase 3): sección Cobranza, ledger práctico,
   pago consolidado, anulaciones y ficha 360 del cliente.
   No borra datos viejos: paidMonths/paymentHistory siguen siendo la
   base; el ledger (u.ledger) solo agrega el rastro contable. */
function ledgerAdd(u, entry){
  if (!u) return;
  if (!Array.isArray(u.ledger)) u.ledger = [];
  entry.id = entry.id || uid();
  entry.at = entry.at || Date.now();
  u.ledger.push(entry);
  return entry;
}
function clientPayments(g){
  var out = [];
  (g.it || []).forEach(function(x){
    (x.u.paymentHistory || []).forEach(function(p, idx){
      out.push({ c: x.c, u: x.u, p: p, idx: idx, at: p.at || (p.date ? new Date(p.date + 'T12:00:00').getTime() : 0) });
    });
  });
  return out.sort(function(a, b){ return b.at - a.at; });
}
function cobState(x){
  var b = getBillingInfo(x.u);
  if (x.u.paused) return 'pausado';
  if (b.overdueDebt > 0 && b.totalPay > 0) return 'vencido';
  if (b.totalPay > 0) {
    var diff = b.deb.nextD ? Math.round((b.deb.nextD - today()) / 864e5) : 99;
    return diff <= 5 ? 'porvencer' : 'pendiente';
  }
  return 'ok';
}
function cobranzaRows(){
  var q = (COB_SEARCH || '').trim().toLowerCase();
  var rows = allUsers().filter(function(x){
    if (q && x.u.name.toLowerCase().indexOf(q) === -1 && cleanSvcName(x.c.name).toLowerCase().indexOf(q) === -1) return false;
    if (COB_FILTER === 'all') return true;
    return cobState(x) === COB_FILTER;
  });
  rows.sort(function(a, b){
    var rank = { vencido: 0, porvencer: 1, pendiente: 2, ok: 3, pausado: 4 };
    return rank[cobState(a)] - rank[cobState(b)] || ((a.deb.nextD || 0) - (b.deb.nextD || 0));
  });
  return rows;
}
function cobranzaListHtml(){
  var rows = cobranzaRows();
  if (!rows.length) return emptyState('payments', 'Sin cobros en este filtro', 'Prueba con otro filtro o limpia la búsqueda.', '<button class="btn" onclick="COB_SEARCH=\'\';COB_FILTER=\'all\';render(true)">Ver todo</button>');
  buildClientList();
  return rows.map(function(x){
    var gi = CL.findIndex(function(g){ return g.key === x.u.name.trim().toLowerCase(); });
    return '<div class="cob-row">' + urow(x, true) +
      (gi >= 0 ? '<button class="mini" onclick="openClient360(' + gi + ')">' + ic('person', 'font-size:14px') + ' Ficha</button>' : '') +
    '</div>';
  }).join('');
}
function renderCobranzaListOnly(){
  var wrap = $('#cobListWrap'); if (!wrap) { render(true); return; }
  wrap.innerHTML = cobranzaListHtml();
}
function cobranzaView(){
  buildClientList();
  var us = allUsers(), vencido = 0, porVencer = 0, cobradoMes = 0, favor = 0, curM = mk(today());
  us.forEach(function(x){
    var b = getBillingInfo(x.u);
    vencido += b.overdueDebt; favor += b.creditBalance || 0;
    if (cobState(x) === 'porvencer') porVencer += b.totalPay;
    (x.u.paymentHistory || []).forEach(function(p){
      if (!p.annulled && String(p.date || '').slice(0, 7) === curM) cobradoMes += +p.amount || 0;
    });
  });
  var reports = ADMIN_REQS.filter(function(r){ return r.type === 'payment'; }).length;
  var filters = [['all','Todos'],['vencido','Vencidos'],['porvencer','Por vencer'],['pendiente','Pendientes'],['ok','Al corriente'],['pausado','Pausados']];
  return '<div class="page-head"><div><h1>Cobranza</h1><p>Cobros, vencimientos, adelantos, abonos y saldo a favor</p></div>' +
    (reports ? '<button class="btn" onclick="REQ_FILTER=\'pagos\';go(\'reqs\')">' + ic('payments') + ' Pagos por revisar (' + reports + ')</button>' : '') + '</div>' +
    '<div class="kpi-grid-4">' +
      '<div class="kpi-card"><div class="kpi-top"><div class="kpi-ico rose">' + ic('event_busy') + '</div><span class="kpi-label">Vencido</span></div><div class="kpi-val" style="color:' + (vencido > 0 ? 'var(--bad)' : 'var(--tx)') + '">' + money(vencido) + '</div><div class="kpi-sub">Cortes ya pasados</div></div>' +
      '<div class="kpi-card"><div class="kpi-top"><div class="kpi-ico amber">' + ic('schedule') + '</div><span class="kpi-label">Por vencer</span></div><div class="kpi-val">' + money(porVencer) + '</div><div class="kpi-sub">Próximos 5 días</div></div>' +
      '<div class="kpi-card highlight"><div class="kpi-top"><div class="kpi-ico blue">' + ic('account_balance_wallet') + '</div><span class="kpi-label">Cobrado del mes</span></div><div class="kpi-val">' + money(cobradoMes) + '</div><div class="kpi-sub">Pagos registrados</div></div>' +
      '<div class="kpi-card"><div class="kpi-top"><div class="kpi-ico green">' + ic('savings') + '</div><span class="kpi-label">Saldo a favor</span></div><div class="kpi-val">' + money(favor) + '</div><div class="kpi-sub">De todos los clientes</div></div>' +
    '</div>' +
    '<div class="search-box">' + ic('search') + '<input type="search" data-search-id="cobranza" autocomplete="off" placeholder="Buscar cliente o servicio..." value="' + esc(COB_SEARCH) + '" oninput="COB_SEARCH=this.value;renderCobranzaListOnly()"></div>' +
    '<div class="filter-bar">' + filters.map(function(f){ return '<button class="f-pill ' + (COB_FILTER === f[0] ? 'on' : '') + '" onclick="COB_FILTER=\'' + f[0] + '\';render(true)">' + f[1] + '</button>'; }).join('') + '</div>' +
    '<div id="cobListWrap">' + cobranzaListHtml() + '</div>';
}

/* ===== Pago consolidado por cliente (varios servicios, FIFO) ===== */
var CONSOLIDATED_INTENT = 'cubrir';
function setConsolidatedIntent(intent, gi){ CONSOLIDATED_INTENT = intent === 'abono' ? 'abono' : 'cubrir'; document.querySelectorAll('[data-cons-intent]').forEach(function(el){ el.classList.toggle('on', el.dataset.consIntent === CONSOLIDATED_INTENT); }); updateConsolidatedPreview(gi); }
function updateConsolidatedPreview(gi){ var el=$('#cpPreview'); if(!el) return; var amt=Math.max(0,parseFloat(($('#cpAmt')||{}).value)||0); el.innerHTML = CONSOLIDATED_INTENT==='abono' ? '<b>Solo abono:</b> no se marcarán meses ni cargos como pagados; '+money(amt)+' quedará como saldo a favor.' : '<b>Cubrir adeudos:</b> se aplica primero a cargos y meses más viejos; solo el sobrante queda como saldo a favor.'; var btn=$('#cpSaveBtn'); if(btn) btn.innerHTML=ic('check')+(CONSOLIDATED_INTENT==='abono'?' Guardar abono':' Guardar pago'); }
function openConsolidatedPayment(gi){
  buildClientList(); var g = CL[gi]; if (!g) return; CONSOLIDATED_INTENT='cubrir';
  var total = g.totalDue > 0 ? g.totalDue : g.tot;
  openS('<h2>Registrar pago consolidado</h2><p>' + esc(g.name) + ' · una sola transferencia para todos sus servicios. Se aplica primero a lo más viejo (FIFO); lo que sobre queda como saldo a favor.</p>' +
    '<div class="card">' + g.it.map(function(x){
      var b = getBillingInfo(x.u);
      return '<div class="tt"><span>' + esc(cleanSvcName(x.c.name)) + ' · ' + esc(b.statusText) + '</span><b>' + money(b.totalPay) + '</b></div>';
    }).join('') + '<div class="tt total"><span>Total a pagar</span><b>' + money(g.totalDue) + '</b></div></div>' +
    '<label>¿Qué quieres registrar?</label><div class="segmented"><button type="button" class="seg-btn on" data-cons-intent="cubrir" onclick="setConsolidatedIntent(\'cubrir\',' + gi + ')">Cubrir adeudos</button><button type="button" class="seg-btn" data-cons-intent="abono" onclick="setConsolidatedIntent(\'abono\',' + gi + ')">Solo abono</button></div>' +
    '<div class="grid-2"><div><label>Monto recibido</label><input id="cpAmt" type="number" inputmode="decimal" min="0" step="0.01" value="' + total + '" oninput="updateConsolidatedPreview(' + gi + ')"></div>' +
    '<div><label>Descuento (opcional)</label><input id="cpDisc" type="number" inputmode="decimal" min="0" step="0.01" value="0"></div></div>' +
    '<div class="grid-2"><div><label>Fecha</label><input id="cpDate" type="date" value="' + toISODate(today()) + '"></div>' +
    '<div><label>Método</label><select id="cpMethod"><option>Transferencia</option><option>Efectivo</option><option>Somos Lank</option><option>Otro</option></select></div></div>' +
    '<label>Nota / folio (opcional)</label><input id="cpNote" placeholder="Ej. folio SPEI">' +
    '<div id="cpPreview" class="pay-preview" aria-live="polite"></div>' +
    '<button type="button" class="btn g" style="width:100%;margin-top:10px" onclick="openManualCharge(' + gi + ')">' + ic('receipt_long') + ' Registrar cargo / deuda</button>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" id="cpSaveBtn" onclick="saveConsolidatedPayment(' + gi + ')">' + ic('check') + ' Guardar pago</button></div>');
  updateConsolidatedPreview(gi);
}
function saveConsolidatedPayment(gi){
  buildClientList(); var g = CL[gi]; if (!g) return;
  var amount = Math.max(0, parseFloat(($('#cpAmt') || {}).value) || 0);
  var discount = Math.max(0, parseFloat(($('#cpDisc') || {}).value) || 0);
  var date = ($('#cpDate') || {}).value || toISODate(today());
  var method = ($('#cpMethod') || {}).value || 'Transferencia';
  var note = (($('#cpNote') || {}).value || '').trim();
  if (amount <= 0 && discount <= 0) { toast('Escribe el monto recibido'); return; }
  if (CONSOLIDATED_INTENT === 'abono') {
    var firstItem = g.it.filter(function(x){ return !x.u.paused; })[0] || g.it[0];
    if (!firstItem) { toast('Este cliente no tiene servicios'); return; }
    var fu = firstItem.u, creditBeforeAbono = Math.max(0, +fu.creditBalance || 0);
    fu.creditBalance = Math.round((creditBeforeAbono + amount) * 100) / 100;
    if (!Array.isArray(fu.paymentHistory)) fu.paymentHistory = [];
    fu.paymentHistory.push({ id: uid(), date: date, amount: amount, method: method, intent:'abono', months: [], chargeAllocations: [], note: note, consolidated: true, creditBefore: creditBeforeAbono, creditAfter: fu.creditBalance, at: Date.now() });
    ledgerAdd(fu, { type:'abono', amount:amount, method:method, date:date, note:note, consolidated:true });
    save();
    var abonoUid = (S.portalMap || {})[g.key];
    if (abonoUid && !DEMO_MODE) refreshClientPortalSafe(g.key, abonoUid);
    closeS(); render(true); toast('Abono guardado como saldo a favor'); return;
  }
  var pool = Math.round((amount + discount) * 100) / 100, coveredAll = [];
  /* FIFO: primero servicios con deuda vencida, luego próximos cortes. */
  var items = g.it.filter(function(x){ return !x.u.paused; }).slice().sort(function(a, b){
    return getBillingInfo(b.u).overdueDebt - getBillingInfo(a.u).overdueDebt || ((a.deb.nextD || 0) - (b.deb.nextD || 0));
  });
  items.forEach(function(x){
    var u = x.u, b = getBillingInfo(u);
    if (!Array.isArray(u.paidMonths)) u.paidMonths = u.paidFor ? [u.paidFor] : [];
    var creditBefore = Math.max(0, +u.creditBalance || 0);
    var avail = Math.round((pool + creditBefore) * 100) / 100;
    var pror = (u.proration && +u.proration.amount > 0) ? +u.proration.amount : 0;
    var months = (b.deb.unpaid || []).slice();
    if (!b.deb.isCurPaid && months.indexOf(mk(today())) === -1) months.push(mk(today()));
    if (!months.length) months.push(b.deb.nextMonth || addMonthKey(mk(today()), 1));
    var chargePreview = previewManualChargeAllocation(u, avail);
    var covered = [], rem = chargePreview.remaining;
    if (pror > 0 && rem >= pror) rem = Math.round((rem - pror) * 100) / 100;
    months.forEach(function(m){
      if (u.paidMonths.indexOf(m) !== -1) return;
      if (rem >= (+u.amount || 0)) { covered.push(m); rem = Math.round((rem - (+u.amount || 0)) * 100) / 100; }
    });
    var paymentId = uid();
    applyManualChargeAllocation(u, chargePreview.allocations, paymentId, date);
    covered.forEach(function(m){ u.paidMonths.push(m); });
    u.paidMonths.sort();
    if (pror > 0 && avail >= pror && covered.length) { u.lastClearedProration = { month: covered[0], data: u.proration }; delete u.proration; }
    /* El sobrante global sigue al siguiente servicio; el saldo a favor
       previo de este servicio ya entró en avail. */
    pool = Math.max(0, Math.min(rem, pool));
    u.creditBalance = Math.round(Math.max(0, rem - pool) * 100) / 100;
    if (covered.length || chargePreview.total > 0 || creditBefore !== u.creditBalance) {
      if (!Array.isArray(u.paymentHistory)) u.paymentHistory = [];
      var share = Math.round(Math.max(0, avail - rem - creditBefore) * 100) / 100;
      u.paymentHistory.push({ id: paymentId, date: date, amount: share, method: method, intent:'cubrir', months: covered.slice(), chargeAllocations: chargePreview.allocations, discount: discount, note: note, consolidated: true, creditBefore: creditBefore, creditAfter: u.creditBalance, at: Date.now() });
      ledgerAdd(u, { type: 'pago', amount: share, discount: discount, method: method, date: date, months: covered.slice(), chargeAllocations: chargePreview.allocations, note: note, consolidated: true });
      coveredAll = coveredAll.concat(covered.map(function(m){ return cleanSvcName(x.c.name) + ' ' + monthLabel(m); }));
    }
  });
  if (pool > 0 && items.length) {
    var first = items[0].u;
    first.creditBalance = Math.round(((+first.creditBalance || 0) + pool) * 100) / 100;
    ledgerAdd(first, { type: 'credito', amount: pool, date: date, note: 'Sobrante pago consolidado' });
  }
  save();
  var targetUid = (S.portalMap || {})[g.key];
  if (targetUid && !DEMO_MODE) refreshClientPortalSafe(g.key, targetUid);
  var email = (S.clientEmails || {})[g.key];
  if (email && coveredAll.length) sendPasslyMail('pago_recibido', email, clientMailVars(g.name, '', '', money(amount), 'Pago consolidado. Cubre: ' + coveredAll.join(', ')), g.key + ':pago-cons:' + Date.now());
  closeS(); render(true);
  toast(coveredAll.length ? 'Pago consolidado registrado' : 'Pago aplicado a cargos o saldo a favor');
}

/* ===== Cargo / deuda manual ===== */
function openManualCharge(gi){
  buildClientList(); var g=CL[gi]; if(!g) return;
  openS('<h2>Registrar cargo / deuda</h2><p>'+esc(g.name)+' · úsalo para un adeudo nuevo o una diferencia. Si un pago ya registrado no se reflejó, mejor anula ese pago para que el mes vuelva a pendiente.</p>' +
    '<label>Servicio</label><select id="mcService">'+g.it.map(function(x){ return '<option value="'+x.c.id+'|'+x.u.id+'">'+esc(cleanSvcName(x.c.name))+'</option>'; }).join('')+'</select>' +
    '<div class="grid-2"><div><label>Monto del cargo</label><input id="mcAmt" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00"></div>' +
    '<div><label>Fecha del cargo</label><input id="mcDate" type="date" value="'+toISODate(today())+'"></div></div>' +
    '<label>Vencimiento (opcional)</label><input id="mcDue" type="date">' +
    '<label>Motivo</label><input id="mcReason" placeholder="Ej. diferencia de pago, servicio extra, reposición">' +
    '<div class="pay-preview">El cargo se sumará al total a pagar y aparecerá separado de la mensualidad en la ficha, el portal y el estado de cuenta.</div>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="saveManualCharge()">'+ic('check')+' Guardar cargo</button></div>');
}
function openManualChargeForUser(cid, uid){
  buildClientList();
  var gi=CL.findIndex(function(g){ return g.it.some(function(x){ return x.c.id===cid && x.u.id===uid; }); });
  if(gi>=0){ openManualCharge(gi); setTimeout(function(){ var el=$('#mcService'); if(el) el.value=cid+'|'+uid; },0); }
}
function saveManualCharge(){
  var parts=(($('#mcService')||{}).value||'').split('|'), c=findAcc(parts[0]), u=c && c.users.filter(function(x){return x.id===parts[1];})[0];
  var amount=Math.round((parseFloat(($('#mcAmt')||{}).value)||0)*100)/100;
  var reason=(($('#mcReason')||{}).value||'').trim();
  if(!u){ toast('Elige un servicio'); return; }
  if(amount<=0){ toast('Escribe un monto mayor a cero'); return; }
  if(!reason){ toast('Escribe el motivo del cargo'); return; }
  if(!Array.isArray(u.manualCharges)) u.manualCharges=[];
  var charge={ id:uid(), amount:amount, remaining:amount, date:($('#mcDate')||{}).value||toISODate(today()), dueDate:($('#mcDue')||{}).value||'', reason:reason, createdAt:Date.now(), payments:[] };
  u.manualCharges.push(charge);
  ledgerAdd(u,{type:'cargo',amount:amount,date:charge.date,dueDate:charge.dueDate,note:reason,chargeId:charge.id});
  save();
  var key=u.name.trim().toLowerCase(), targetUid=(S.portalMap||{})[key];
  if(targetUid && !DEMO_MODE) refreshClientPortalSafe(key,targetUid);
  closeS(); render(true); toast('Cargo registrado: '+money(amount));
}
function openAnnulManualCharge(cid, uid, chargeId){
  var c=findAcc(cid), u=c && c.users.filter(function(x){return x.id===uid;})[0];
  var ch=u && (u.manualCharges||[]).filter(function(x){return x.id===chargeId;})[0]; if(!ch || ch.annulled) return;
  openS('<h2>Anular cargo</h2><p>'+esc(u.name)+' · '+esc(cleanSvcName(c.name))+' · '+money(ch.remaining)+' pendiente de '+money(ch.amount)+'</p><p>El cargo dejará de sumar al total, pero quedará en el historial como anulado.</p>' +
    '<label>Motivo de anulación</label><input id="mcAnnulReason" placeholder="Ej. cargo duplicado">' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn d" onclick="saveAnnulManualCharge(\''+cid+'\',\''+uid+'\',\''+chargeId+'\')">Anular cargo</button></div>');
}
function saveAnnulManualCharge(cid, uid, chargeId){
  var c=findAcc(cid), u=c && c.users.filter(function(x){return x.id===uid;})[0];
  var ch=u && (u.manualCharges||[]).filter(function(x){return x.id===chargeId;})[0]; if(!ch || ch.annulled) return;
  var reason=(($('#mcAnnulReason')||{}).value||'').trim(); if(!reason){ toast('Escribe el motivo'); return; }
  ch.annulled=true; ch.annulReason=reason; ch.annulledAt=Date.now();
  ledgerAdd(u,{type:'anulacion_cargo',amount:ch.remaining,note:reason,chargeId:ch.id});
  save();
  var key=u.name.trim().toLowerCase(), targetUid=(S.portalMap||{})[key];
  if(targetUid && !DEMO_MODE) refreshClientPortalSafe(key,targetUid);
  closeS(); render(true); toast('Cargo anulado');
}
function manualChargesHtml(g, gi){
  var rows=[];
  g.it.forEach(function(x){ (x.u.manualCharges||[]).forEach(function(ch){ rows.push({c:x.c,u:x.u,ch:ch}); }); });
  rows.sort(function(a,b){ return (b.ch.createdAt||0)-(a.ch.createdAt||0); });
  var h='<div class="cp-group-label">Cargos / deudas manuales</div>' +
    '<button class="btn g" style="width:100%;margin-bottom:10px" onclick="openManualCharge('+gi+')">'+ic('receipt_long')+' Registrar cargo / deuda</button>';
  if(!rows.length) return h+'<p>Sin cargos manuales.</p>';
  return h+rows.map(function(it){
    var ch=it.ch, done=!ch.annulled && (+ch.remaining||0)<=0;
    return '<div class="row"><div class="grow"><b>'+esc(cleanSvcName(it.c.name))+' · '+esc(ch.reason||'Cargo manual')+'</b><small><span>'+esc(ch.date||'')+'</span>'+(ch.dueDate?'<span>Vence '+esc(ch.dueDate)+'</span>':'')+'<span>Total '+money(ch.amount)+'</span><span>Pendiente '+money(ch.remaining)+'</span>'+(ch.annulled?'<span style="color:var(--bad);font-weight:700">Anulado: '+esc(ch.annulReason||'')+'</span>':'')+'</small></div>' +
      (ch.annulled?'<span class="chip bad">Anulado</span>':done?'<span class="chip ok">Pagado</span>':'<button class="mini" onclick="openAnnulManualCharge(\''+it.c.id+'\',\''+it.u.id+'\',\''+ch.id+'\')">Anular</button>')+'</div>';
  }).join('');
}

/* ===== Anulación de pago (nunca se borra el historial) ===== */
function openAnnulPayment(cid, uid, idx){
  var c = findAcc(cid), u = c && c.users.filter(function(x){ return x.id === uid; })[0];
  var p = u && (u.paymentHistory || [])[idx]; if (!p || p.annulled) return;
  openS('<h2>Anular pago</h2><p>' + esc(u.name) + ' · ' + esc(cleanSvcName(c.name)) + ' · ' + money(p.amount) + ' · ' + esc(p.date || '') + '</p>' +
    '<p>Los meses cubiertos vuelven a quedar pendientes y el pago queda marcado como anulado en el historial (no se borra).</p>' +
    '<label>Motivo de anulación</label><input id="annulReason" placeholder="Ej. transferencia rechazada">' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn d" onclick="saveAnnulPayment(\'' + cid + '\',\'' + uid + '\',' + idx + ')">Anular pago</button></div>');
}
function saveAnnulPayment(cid, uid, idx){
  var c = findAcc(cid), u = c && c.users.filter(function(x){ return x.id === uid; })[0];
  var p = u && (u.paymentHistory || [])[idx]; if (!p || p.annulled) return;
  var reason = (($('#annulReason') || {}).value || '').trim();
  if (!reason) { toast('Escribe el motivo'); return; }
  p.annulled = true; p.annulReason = reason; p.annulledAt = Date.now();
  (p.months || []).forEach(function(m){
    var stillCovered = (u.paymentHistory || []).some(function(o){ return o !== p && !o.annulled && (o.months || []).indexOf(m) !== -1; });
    if (!stillCovered && Array.isArray(u.paidMonths)) u.paidMonths = u.paidMonths.filter(function(x){ return x !== m; });
  });
  restoreManualChargeAllocation(u, p.chargeAllocations || []);
  var creditDelta = Math.round(((+p.creditAfter || 0) - (+p.creditBefore || 0)) * 100) / 100;
  u.creditBalance = Math.max(0, Math.round(((+u.creditBalance || 0) - creditDelta) * 100) / 100);
  ledgerAdd(u, { type: 'anulacion', amount: p.amount, months: (p.months || []).slice(), note: reason });
  save();
  var key = u.name.trim().toLowerCase(), targetUid = (S.portalMap || {})[key];
  if (targetUid && !DEMO_MODE) refreshClientPortalSafe(key, targetUid);
  closeS(); render(true); toast('Pago anulado');
}

/* ===== Ficha 360 del cliente ===== */
function openClient360(gi){
  buildClientList(); var g = CL[gi]; if (!g) return;
  CLIENT360_KEY = g.key; CLIENT360_TAB = 'servicios';
  if (view !== 'cliente360') { view = 'cliente360'; histPush(); }
  render(true); window.scrollTo(0, 0);
}
function setClient360Tab(t){ CLIENT360_TAB = t; render(true); }
function saveClientNote(){
  var el = $('#cliNote'); if (!el) return;
  if (!S.clientNotes) S.clientNotes = {};
  S.clientNotes[CLIENT360_KEY] = el.value;
  save(); toast('Nota guardada');
}
function saveClientStatus(v){
  if (!S.clientStatus) S.clientStatus = {};
  S.clientStatus[CLIENT360_KEY] = v;
  save(); render(true); toast('Estado actualizado');
}
var CLIENT_ACCESS_CACHE = {};
function logClientActivity(key, title, detail){
  if (!S.clientActivity) S.clientActivity = {};
  if (!Array.isArray(S.clientActivity[key])) S.clientActivity[key] = [];
  S.clientActivity[key].unshift({ title:title, detail:detail||'', at:Date.now() });
  S.clientActivity[key] = S.clientActivity[key].slice(0, 100);
  save();
}
async function loadClientAccess(gi){
  buildClientList(); var g=CL[gi]; if(!g) return;
  var uid=(S.portalMap||{})[g.key]||'';
  if(!uid || !db || DEMO_MODE) return;
  try {
    var snap=await db.collection('portal').doc(uid).get();
    var d=snap.exists ? (snap.data()||{}) : {};
    CLIENT_ACCESS_CACHE[g.key]={ email:d.email||'', updatedAt:d.updatedAt||0 };
    if(CLIENT360_KEY===g.key && CLIENT360_TAB==='cuenta') render(true);
  } catch(e){}
  if(typeof loadLoginLogs==='function' && !LOGIN_LOGS && !LOGIN_LOGS_LOADING) loadLoginLogs();
}
function clientAccessHtml(g, gi){
  var uid=(S.portalMap||{})[g.key]||'';
  var cached=CLIENT_ACCESS_CACHE[g.key]||{};
  var accessEmail=cached.email||g.email||'';
  var pending=(S.pendingInvites&&S.pendingInvites[g.key])||null;
  if(uid && !cached.email && !DEMO_MODE) setTimeout(function(){ loadClientAccess(gi); },0);
  var sessions=(LOGIN_LOGS||[]).filter(function(l){ return uid && l.uid===uid && l.result!=='failed'; }).slice(0,8);
  var mails=(Array.isArray(S.mailLog)?S.mailLog:[]).filter(function(m){ return accessEmail && m.to===String(accessEmail).toLowerCase(); }).slice(0,12);
  var acts=((S.clientActivity&&S.clientActivity[g.key])||[]).slice(0,8);
  var h='<div class="card"><div class="tt"><span>Portal del cliente</span><b>'+(uid?'Activo':pending?'Pendiente de activación':'Sin activar')+'</b></div>' +
    '<div class="tt"><span>Correo de acceso</span><b>'+esc(accessEmail||'Sin registrar')+'</b></div>' +
    '<div class="tt"><span>Correo de contacto</span><b>'+esc(g.email||'Sin registrar')+'</b></div>' +
    (pending&&pending.expiresAt?'<div class="tt"><span>Código pendiente vence</span><b>'+esc(fmtDT(pending.expiresAt))+'</b></div>':'') +
    '<div class="acts" style="flex-wrap:wrap">' +
      '<button class="btn g" onclick="openPortalPublish('+gi+')">'+ic('public')+' '+(uid?'Actualizar portal':'Generar código')+'</button>' +
      '<button class="btn g" onclick="openSendNotice(\'cli\','+gi+')">'+ic('campaign')+' Enviar aviso</button>' +
      (accessEmail?'<button class="btn" onclick="openResetClientPassword('+gi+')">'+ic('key')+' Enviar restablecimiento</button>':'') +
    '</div><p style="font-size:12px;margin-top:10px">El restablecimiento manda un enlace al correo del cliente. Tú no ves ni defines su contraseña.</p></div>';
  h+='<div class="cp-group-label">Últimos ingresos</div>' + (sessions.length ? sessions.map(function(l){
    return '<div class="row"><div class="grow"><b>'+esc(l.device||'Dispositivo')+'</b><small><span>'+esc((l.geo&&l.geo.city)||l.city||'Ubicación desconocida')+'</span></small></div><span>'+fmtDT(l.at)+'</span></div>';
  }).join('') : '<p>'+(uid?'Sin ingresos registrados en el historial cargado.':'Activa el portal para ver ingresos.')+'</p>');
  h+='<div class="cp-group-label">Correos enviados</div>' + (mails.length ? mails.map(function(m){
    return '<div class="row"><div class="grow"><b>'+esc(m.tipo||'Correo')+'</b><small><span>'+esc(m.to)+'</span><span>'+(m.ok?'Aceptado por el proveedor':'No se pudo enviar')+'</span></small></div><span>'+fmtDT(m.at)+'</span></div>';
  }).join('') : '<p>Sin correos registrados desde esta actualización. El historial anterior de avisos sigue en Seguridad.</p>');
  h+='<div class="cp-group-label">Acciones administrativas</div>' + (acts.length ? acts.map(function(a){
    return '<div class="row"><div class="grow"><b>'+esc(a.title||'Acción')+'</b><small>'+(a.detail?'<span>'+esc(a.detail)+'</span>':'')+'</small></div><span>'+fmtDT(a.at)+'</span></div>';
  }).join('') : '<p>Sin acciones registradas.</p>');
  return h;
}
function openResetClientPassword(gi){
  buildClientList(); var g=CL[gi]; if(!g) return;
  var email=(CLIENT_ACCESS_CACHE[g.key]&&CLIENT_ACCESS_CACHE[g.key].email)||g.email||'';
  if(!email){ toast('Este cliente no tiene correo de acceso registrado'); return; }
  openS('<h2>Restablecer contraseña</h2><p>Se enviará un enlace de recuperación a <b>'+esc(email)+'</b> para '+esc(g.name)+'.</p><p>La contraseña actual no se muestra ni se cambia desde aquí; el cliente crea la nueva desde su correo.</p>' +
    '<div class="acts"><button class="btn g" onclick="closeS()">Cancelar</button><button class="btn" onclick="sendResetClientPassword('+gi+')">'+ic('mail')+' Enviar enlace</button></div>');
}
async function sendResetClientPassword(gi){
  buildClientList(); var g=CL[gi]; if(!g) return;
  var email=(CLIENT_ACCESS_CACHE[g.key]&&CLIENT_ACCESS_CACHE[g.key].email)||g.email||'';
  if(!email || DEMO_MODE){ toast(DEMO_MODE?'En demo no se envía el correo':'Sin correo de acceso'); return; }
  try {
    await auth.sendPasswordResetEmail(email);
    logClientActivity(g.key,'Enlace de restablecimiento enviado',email);
    closeS(); render(true); toast('Enlace enviado a '+email);
  } catch(e){ toast('No se pudo enviar el enlace de restablecimiento'); }
}
function cliente360View(){
  buildClientList();
  var gi = CL.findIndex(function(g){ return g.key === CLIENT360_KEY; });
  var g = CL[gi];
  if (!g) return emptyState('group', 'Cliente no encontrado', 'Vuelve a Clientes y elige uno.', '<button class="btn" onclick="go(\'clients\')">Ir a Clientes</button>');
  var status = (S.clientStatus && S.clientStatus[g.key]) || (g.debt > 0 ? 'Moroso' : 'Activo');
  var tabs = [['servicios','Servicios'],['pagos','Pagos'],['cuenta','Cuenta y acceso'],['actividad','Actividad'],['datos','Datos y notas']];
  var h = '<button class="cp-back" onclick="go(\'clients\')">' + ic('chevron_right', 'font-size:18px;transform:rotate(180deg)') + ' Clientes</button>' +
    '<div class="page-head"><div><h1>' + esc(g.name) + '</h1><p>' + money(g.tot) + '/mes · ' + g.it.length + (g.it.length === 1 ? ' servicio' : ' servicios') +
    (g.phone ? ' · ' + esc(g.phone) : '') + (g.email ? ' · ' + esc(g.email) : '') + '</p></div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn" onclick="openConsolidatedPayment(' + gi + ')">' + ic('payments') + ' Registrar pago</button>' +
      '<button class="btn g" onclick="ticketCli(' + gi + ')">' + ic('receipt') + ' Estado de cuenta</button>' +
      '<button class="btn g" onclick="openPortalPublish(' + gi + ')">' + ic('public') + ' Portal / Código</button>' +
    '</div></div>' +
    '<div class="kpi-grid-4">' +
      '<div class="kpi-card"><div class="kpi-top"><span class="kpi-label">Vencido</span></div><div class="kpi-val" style="color:' + (g.debt > 0 ? 'var(--bad)' : 'var(--tx)') + '">' + money(g.debt) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-top"><span class="kpi-label">Total a pagar</span></div><div class="kpi-val">' + money(g.totalDue) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-top"><span class="kpi-label">Saldo a favor</span></div><div class="kpi-val">' + money(g.credit || 0) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-top"><span class="kpi-label">Estado</span></div><div class="kpi-val" style="font-size:20px">' + esc(status) + '</div></div>' +
    '</div>' +
    '<div class="subtabs">' + tabs.map(function(t){ return '<button class="subtab ' + (CLIENT360_TAB === t[0] ? 'on' : '') + '" onclick="setClient360Tab(\'' + t[0] + '\')">' + t[1] + '</button>'; }).join('') + '</div>';
  if (CLIENT360_TAB === 'servicios') {
    h += g.it.map(function(x){ return urow({ c: x.c, u: x.u, deb: x.deb }, true) + paymentCalendarHtml(x.u); }).join('');
  } else if (CLIENT360_TAB === 'pagos') {
    h += manualChargesHtml(g, gi) + '<div class="cp-group-label">Pagos y abonos</div>';
    var pays = clientPayments(g);
    h += pays.length ? pays.map(function(it){
      var p = it.p;
      return '<div class="row"><div class="grow"><b>' + esc(cleanSvcName(it.c.name)) + ' · ' + money(p.amount) + (p.discount ? ' <small>(descuento ' + money(p.discount) + ')</small>' : '') + '</b>' +
        '<small><span>' + esc(p.date || '') + '</span><span>' + esc(p.method || 'Transferencia') + '</span>' +
        ((p.months || []).length ? '<span>Cubre: ' + p.months.map(monthLabelFull).join(', ') + '</span>' : ((p.chargeAllocations||[]).length ? '<span>Aplicado a cargos: ' + money(p.chargeAllocations.reduce(function(a,x){return a+(+x.amount||0);},0)) + '</span>' : '<span>Abono / saldo a favor</span>')) +
        (p.note ? '<span>' + esc(p.note) + '</span>' : '') +
        (p.annulled ? '<span style="color:var(--bad);font-weight:700">Anulado: ' + esc(p.annulReason || '') + '</span>' : '') +
        '</small></div>' +
        (p.annulled ? '<span class="chip bad">Anulado</span>' : '<button class="mini" onclick="openAnnulPayment(\'' + it.c.id + '\',\'' + it.u.id + '\',' + it.idx + ')">Anular</button>') +
      '</div>';
    }).join('') : emptyState('receipt_long', 'Sin pagos registrados', 'Cuando registres un pago, aquí queda el historial.');
    var ledger = [];
    g.it.forEach(function(x){ (x.u.ledger || []).forEach(function(e){ ledger.push({ svc: cleanSvcName(x.c.name), e: e }); }); });
    ledger.sort(function(a, b){ return (b.e.at || 0) - (a.e.at || 0); });
    if (ledger.length) {
      h += '<div class="cp-group-label">Movimientos (ledger)</div>' + ledger.slice(0, 30).map(function(it){
        return '<div class="row"><div class="grow"><b>' + esc(it.e.type) + ' · ' + esc(it.svc) + '</b><small><span>' + esc(it.e.date || fmtDT(it.e.at)) + '</span>' +
          ((it.e.months || []).length ? '<span>' + it.e.months.map(monthLabel).join(', ') + '</span>' : '') +
          (it.e.note ? '<span>' + esc(it.e.note) + '</span>' : '') + '</small></div><b>' + money(it.e.amount || 0) + '</b></div>';
      }).join('');
    }
  } else if (CLIENT360_TAB === 'cuenta') {
    h += clientAccessHtml(g, gi);
  } else if (CLIENT360_TAB === 'actividad') {
    var logs = getClientAuditLogs(g);
    var reqs = ADMIN_REQS.filter(function(r){ return (r.clientName || '').trim().toLowerCase() === g.key; });
    var subReqs = ADMIN_SUB_REQS.filter(function(r){ return (r.clientName || '').trim().toLowerCase() === g.key; });
    var adminActs = ((S.clientActivity && S.clientActivity[g.key]) || []);
    h += '<div class="cp-group-label">Acciones administrativas</div>' + (adminActs.length ? adminActs.slice(0,20).map(function(a){ return '<div class="row"><div class="grow"><b>'+esc(a.title||'Acción')+'</b><small>'+(a.detail?'<span>'+esc(a.detail)+'</span>':'')+'</small></div><span>'+fmtDT(a.at)+'</span></div>'; }).join('') : '<p>Sin acciones administrativas registradas.</p>') +
      '<div class="cp-group-label">Solicitudes</div>' +
      ((reqs.length || subReqs.length)
        ? reqs.map(function(r){ return '<div class="row"><div class="grow"><b>' + esc(r.type === 'payment' ? 'Pago reportado' : r.type === 'ticket' ? 'Ticket' : 'Servicio') + '</b><small><span>' + esc(r.status || '') + '</span><span>' + fmtDT(r.createdAt) + '</span></small></div></div>'; }).join('') +
          subReqs.map(function(r){ return '<div class="row"><div class="grow"><b>' + esc((r.type === 'cancel' ? 'Baja: ' : 'Alta: ') + (r.platformName || '')) + '</b><small><span>' + esc(r.status || '') + '</span><span>' + fmtDT(getTsMs(r.createdAt) || r.createdAtMs) + '</span></small></div></div>'; }).join('')
        : '<p>Sin solicitudes de este cliente.</p>') +
      '<div class="cp-group-label">Actividad de credenciales (' + logs.length + ')</div>' +
      (logs.length ? logs.slice(0, 20).map(function(l){
        return '<div class="row"><div class="grow"><b>' + esc(l.platformName || 'Plataforma') + '</b><small><span>' + (l.action === 'copy' ? 'Copió' : 'Vio') + ' credenciales</span><span>' + esc((l.geo && l.geo.city) || 'Desconocida') + '</span></small></div><span>' + fmtDT(getTsMs(l.timestamp) || l.timestampMs) + '</span></div>';
      }).join('') : '<p>Sin consultas de contraseñas registradas.</p>');
  } else {
    h += '<div class="card"><label>Estado del cliente</label>' +
      '<select onchange="saveClientStatus(this.value)">' +
      ['Activo','En pausa','Moroso','Baja/Archivado'].map(function(v){ return '<option' + (status === v ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select>' +
      '<label>Notas internas (solo tú las ves)</label>' +
      '<textarea id="cliNote" rows="5" placeholder="Ej. paga los días 15, prefiere efectivo...">' + esc((S.clientNotes && S.clientNotes[g.key]) || '') + '</textarea>' +
      '<div class="acts"><button class="btn g" onclick="editClient(' + gi + ')">' + ic('edit') + ' Editar datos</button>' +
      '<button class="btn" onclick="saveClientNote()">' + ic('save') + ' Guardar nota</button></div></div>';
  }
  return h;
}
