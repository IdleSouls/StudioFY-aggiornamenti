'use strict';
/* ============================================================================================
   LOCAZIONI — promemoria dell'imposta di registro sui contratti di locazione dei clienti
   Matteo: "ricordarsi ogni anno di pagare l'imposta di registro è un peso".
   Per ogni contratto si calcolano da soli:
     - le ANNUALITÀ SUCCESSIVE: imposta di registro 2% del canone annuo (minimo 67 €), da versare entro 30 giorni
       dalla scadenza dell'annualità precedente (es. contratto dal 1/3: scadenza 30/3; se cade nel weekend slitta al lunedì);
     - la PROROGA/RINNOVO alla fine del primo periodo contrattuale (es. 4+4), stessa regola dei 30 giorni.
   Con CEDOLARE SECCA non si versa né l'imposta di registro annuale né quella di proroga: nessuna scadenza.
   Se l'imposta è stata versata in UNICA SOLUZIONE per tutta la durata: nessuna scadenza annuale.
   I codici tributo F24 sono modificabili per contratto (default: 1501 annualità successive, 1504 proroga).
   Dati in STATE.locazioni; i pagamenti registrati restano nel contratto (storico).
   ============================================================================================ */
const LOC_IMPOSTA_PERC = 0.02;
const LOC_IMPOSTA_MINIMA = 67;
const LOC_GIORNI_TERMINE = 30; // dalla fine dell'annualità precedente
const LOC_CODICE_ANNUALITA = '1501';
const LOC_CODICE_PROROGA = '1504';
let LOC_FILTRO = { cliente: 'Tutti', stato: 'Aperte' };

function locIso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
/* Stessa data tra n anni; il 29/2 in un anno non bisestile diventa 28/2. */
function locAggiungiAnni(iso, n) {
  const [y, m, g] = String(iso).split('-').map(Number);
  const d = new Date(y + n, m - 1, g);
  if (d.getMonth() !== m - 1) d.setDate(0);
  return locIso(d);
}
/* aliquota in % (default 2% locazioni di immobili urbani; 0,5% per l'affitto di fondi rustici: da impostare sul contratto). */
function locImposta(canoneAnnuo, aliquota) {
  const c = Number(canoneAnnuo) || 0;
  if (c <= 0) return 0;
  const a = aliquota === undefined || aliquota === null || aliquota === '' ? LOC_IMPOSTA_PERC * 100 : Number(aliquota);
  return Math.max(LOC_IMPOSTA_MINIMA, Math.round(c * a) / 100);
}
/* Quota di imposta a carico del cliente dello studio, secondo chi sostiene l'imposta. */
function locQuotaCliente(l, totale) {
  if (l.sostiene === 'cliente') return totale;
  if (l.sostiene === 'controparte') return 0;
  return Math.round(totale * 50) / 100; // per legge locatore e conduttore rispondono al 50% ciascuno
}
function locSenzaRegistroAnnuale(l) { return !!l.cedolareSecca || !!l.unicaSoluzione; }
function locFineContratto(l) {
  if (!l.dataDecorrenza) return null;
  const tot = (Number(l.durataAnni) || 1) + (Number(l.rinnovoAnni) || 0);
  const d = new Date(locAggiungiAnni(l.dataDecorrenza, tot) + 'T00:00:00'); d.setDate(d.getDate() - 1);
  return locIso(d);
}
/* Tutte le scadenze del contratto: { tipo: 'annualita'|'proroga', n, rif (anniversario), scadenza, importo, codice, pagamento|null } */
function locEventi(l) {
  if (!l || !l.dataDecorrenza || locSenzaRegistroAnnuale(l)) return [];
  const durata = Math.max(1, Number(l.durataAnni) || 1);
  const rinnovo = Math.max(0, Number(l.rinnovoAnni) || 0);
  const tot = durata + rinnovo;
  const totale = locImposta(l.canoneAnnuo, l.aliquotaRegistro);
  const ev = [];
  for (let n = 1; n < tot; n++) {
    const proroga = n === durata && rinnovo > 0;
    const rif = locAggiungiAnni(l.dataDecorrenza, n);
    // termine: 30 giorni dall'ultimo giorno dell'annualità che finisce (= anniversario - 1 giorno); weekend -> lunedì
    const d = new Date(rif + 'T00:00:00'); d.setDate(d.getDate() - 1 + LOC_GIORNI_TERMINE);
    const scadenza = spostaSeFestivo(locIso(d));
    ev.push({
      tipo: proroga ? 'proroga' : 'annualita', n, rif, scadenza, importo: totale, quotaCliente: locQuotaCliente(l, totale),
      codice: proroga ? (l.codiceProroga || LOC_CODICE_PROROGA) : (l.codiceAnnualita || LOC_CODICE_ANNUALITA),
      annoRif: rif.slice(0, 4), pagamento: (l.pagamenti || {})[rif] || null,
    });
  }
  return ev;
}
function locStatoEvento(e) {
  if (e.pagamento) return 'pagata';
  return e.scadenza < oggiISO() ? 'scaduta' : 'da-pagare';
}
function locGiorniA(iso) {
  return Math.round((new Date(iso + 'T00:00:00') - new Date(oggiISO() + 'T00:00:00')) / 86400000);
}
function locProssimoEvento(l) { return locEventi(l).find(e => !e.pagamento) || null; }
/* Contratti dei clienti attivi con almeno una scadenza aperta, per il badge del menu. */
function locazioniInScadenzaConteggio(entro) {
  const lim = entro == null ? 30 : entro;
  let n = 0;
  (STATE.locazioni || []).forEach(l => {
    const c = clienteById(l.clienteId); if (!c || !clienteAttivo(c) || l.attivo === false) return;
    const e = locProssimoEvento(l);
    if (e && locGiorniA(e.scadenza) <= lim) n++;
  });
  return n;
}
function aggiungiLocazione(d) {
  const l = Object.assign({
    id: uid('loc'), clienteId: null, ruolo: 'locatore', controparte: '', immobile: '', dataStipula: '', dataDecorrenza: '',
    durataAnni: 4, rinnovoAnni: 4, canoneAnnuo: 0, aliquotaRegistro: 2, cedolareSecca: false, unicaSoluzione: false, sostiene: 'meta',
    ufficio: '', dataRegistrazione: '', estremiRegistrazione: '', codiceAnnualita: LOC_CODICE_ANNUALITA, codiceProroga: LOC_CODICE_PROROGA,
    note: '', pagamenti: {}, attivo: true, creatoIl: oggiISO(),
  }, d);
  l.canoneAnnuo = Number(l.canoneAnnuo) || 0;
  l.aliquotaRegistro = l.aliquotaRegistro === '' || l.aliquotaRegistro == null ? 2 : Number(l.aliquotaRegistro);
  l.durataAnni = Math.max(1, Number(l.durataAnni) || 1);
  l.rinnovoAnni = Math.max(0, Number(l.rinnovoAnni) || 0);
  if (!l.pagamenti || typeof l.pagamenti !== 'object') l.pagamenti = {};
  if (!STATE.locazioni) STATE.locazioni = [];
  STATE.locazioni.push(l);
  salvaStato();
  return l;
}
function aggiornaLocazione(id, patch) {
  const l = (STATE.locazioni || []).find(x => x.id === id); if (!l) return null;
  Object.assign(l, patch);
  l.canoneAnnuo = Number(l.canoneAnnuo) || 0;
  l.aliquotaRegistro = l.aliquotaRegistro === '' || l.aliquotaRegistro == null ? 2 : Number(l.aliquotaRegistro);
  l.durataAnni = Math.max(1, Number(l.durataAnni) || 1);
  l.rinnovoAnni = Math.max(0, Number(l.rinnovoAnni) || 0);
  salvaStato();
  return l;
}
function eliminaLocazione(id) { STATE.locazioni = (STATE.locazioni || []).filter(x => x.id !== id); salvaStato(); }
function registraPagamentoLocazione(id, rif, data, importo) {
  const l = (STATE.locazioni || []).find(x => x.id === id); if (!l) return false;
  if (!l.pagamenti) l.pagamenti = {};
  l.pagamenti[rif] = { data: data || oggiISO(), importo: Number(importo) || 0, da: (typeof operatoreCorrente === 'function' && operatoreCorrente()) || null };
  salvaStato();
  return true;
}
function annullaPagamentoLocazione(id, rif) {
  const l = (STATE.locazioni || []).find(x => x.id === id); if (!l || !l.pagamenti) return false;
  delete l.pagamenti[rif]; salvaStato(); return true;
}

const LOC_SOSTIENE = [
  { v: 'meta', l: '50% locatore e 50% conduttore (regola di legge)' },
  { v: 'cliente', l: 'Tutta a carico del nostro cliente' },
  { v: 'controparte', l: 'Tutta a carico della controparte' },
];
function locEuro(n) { return (Number(n) || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }); }
function locEtichettaEvento(e) { return e.tipo === 'proroga' ? 'Proroga / rinnovo' : `Annualità ${e.n + 1}`; }
function locBadgeStato(e) {
  if (!e) return '<span class="badge info">Nessuna scadenza aperta</span>';
  const st = locStatoEvento(e); const gg = locGiorniA(e.scadenza);
  if (st === 'scaduta') return `<span class="badge stato-errore">Scaduta da ${Math.abs(gg)} gg</span>`;
  if (gg <= 30) return `<span class="badge stato-da-fare">Tra ${gg} gg</span>`;
  return `<span class="badge info">Tra ${gg} gg</span>`;
}

function renderLocazioni() {
  if (STATE.clienti.length === 0) return `<div class="card"><div class="empty"><div class="big">Aggiungi prima un cliente</div></div></div>`;
  const tutte = (STATE.locazioni || []).filter(l => { const c = clienteById(l.clienteId); return c && (clienteAttivo(c) || LOC_FILTRO.cliente === c.id); });
  const attive = tutte.filter(l => l.attivo !== false);
  const prossimi = attive.map(l => ({ l, e: locProssimoEvento(l) }));
  const scadute = prossimi.filter(x => x.e && locStatoEvento(x.e) === 'scaduta').length;
  const entro30 = prossimi.filter(x => x.e && locStatoEvento(x.e) !== 'scaduta' && locGiorniA(x.e.scadenza) <= 30).length;
  const entro90 = prossimi.filter(x => x.e && locStatoEvento(x.e) !== 'scaduta' && locGiorniA(x.e.scadenza) > 30 && locGiorniA(x.e.scadenza) <= 90).length;
  const esenti = attive.filter(l => locSenzaRegistroAnnuale(l)).length;
  const kpi = `<div class="kpi-grid" style="grid-template-columns:repeat(5,1fr);">
    <div class="kpi scaduti"><div class="n">${scadute}</div><div class="l">SCADUTE</div></div>
    <div class="kpi inscadenza"><div class="n">${entro30}</div><div class="l">ENTRO 30 GIORNI</div></div>
    <div class="kpi futuri"><div class="n">${entro90}</div><div class="l">ENTRO 90 GIORNI</div></div>
    <div class="kpi completati"><div class="n">${attive.length}</div><div class="l">CONTRATTI ATTIVI</div></div>
    <div class="kpi kpi"><div class="n">${esenti}</div><div class="l">SENZA REGISTRO ANNUALE</div></div>
  </div>`;
  const toolbar = `<div class="toolbar">
    <div class="field"><label>Cliente</label><select data-action="loc-filtro-cliente"><option value="Tutti">Tutti</option>${STATE.clienti.slice().sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale)).map(c => `<option value="${c.id}" ${LOC_FILTRO.cliente === c.id ? 'selected' : ''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}</select></div>
    <div class="field"><label>Mostra</label><select data-action="loc-filtro-stato">${['Aperte', 'Tutte', 'Terminate'].map(s => `<option ${LOC_FILTRO.stato === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <div class="field" style="margin-left:auto;"><label>&nbsp;</label><button class="btn primary" data-action="loc-nuova">+ Nuovo contratto</button></div>
  </div>`;
  let lista = tutte.slice();
  if (LOC_FILTRO.cliente !== 'Tutti') lista = lista.filter(l => l.clienteId === LOC_FILTRO.cliente);
  const terminato = (l) => l.attivo === false || (locFineContratto(l) && locFineContratto(l) < oggiISO());
  if (LOC_FILTRO.stato === 'Aperte') lista = lista.filter(l => !terminato(l));
  else if (LOC_FILTRO.stato === 'Terminate') lista = lista.filter(terminato);
  lista.sort((a, b) => {
    const ea = locProssimoEvento(a), eb = locProssimoEvento(b);
    return (ea ? ea.scadenza : '9999') < (eb ? eb.scadenza : '9999') ? -1 : 1;
  });
  const info = `<div class="helptext" style="margin:0 0 10px;">Imposta di registro annualità successive: <b>aliquota del contratto (2% immobili urbani, 0,5% fondi rustici) sul canone annuo, minimo ${LOC_IMPOSTA_MINIMA} €</b>, da versare entro 30 giorni dalla fine dell'annualità precedente; se cade nel weekend slitta al lunedì. Con <b>cedolare secca</b> non è dovuta. Verifica sempre codici tributo e importi prima del versamento.</div>`;
  if (!lista.length) return kpi + toolbar + info + `<div class="card"><div class="empty"><div class="big">Nessun contratto di locazione</div>Aggiungi i contratti dei clienti: le scadenze dell'imposta di registro si calcolano da sole.</div></div>`;
  const righe = lista.map(l => {
    const e = locProssimoEvento(l);
    const ultimo = Object.values(l.pagamenti || {}).map(p => p.data).filter(Boolean).sort().pop();
    let prossima;
    if (l.cedolareSecca) prossima = '<span class="badge info">Cedolare secca: niente registro</span>';
    else if (l.unicaSoluzione) prossima = '<span class="badge info">Versata in unica soluzione</span>';
    else if (!l.dataDecorrenza) prossima = '<span class="helptext">Manca la data di decorrenza</span>';
    else if (!e) prossima = '<span class="badge completati">Tutte versate / contratto concluso</span>';
    else prossima = `<b>${fmtData(e.scadenza)}</b><br><span class="helptext">${escapeHtml(locEtichettaEvento(e))} · F24 cod. ${escapeHtml(e.codice)} · anno ${e.annoRif}</span>`;
    return `<tr>
      <td><a href="#" data-action="loc-filtro-apri" data-id="${l.clienteId}"><b>${escapeHtml(nomeCliente(l.clienteId))}</b></a><br><span class="helptext">${l.ruolo === 'conduttore' ? 'Conduttore' : 'Locatore'}${l.controparte ? ' · controparte: ' + escapeHtml(l.controparte) : ''}</span></td>
      <td>${escapeHtml(l.immobile || '—')}<br><span class="helptext">dal ${fmtData(l.dataDecorrenza)} · ${l.durataAnni}${l.rinnovoAnni ? '+' + l.rinnovoAnni : ''} anni${locFineContratto(l) ? ' · fino al ' + fmtData(locFineContratto(l)) : ''}</span></td>
      <td style="white-space:nowrap;text-align:right;">${locEuro(l.canoneAnnuo)}</td>
      <td>${prossima}</td>
      <td style="white-space:nowrap;text-align:right;">${e ? locEuro(e.importo) + (l.sostiene !== 'cliente' ? `<br><span class="helptext">quota cliente ${locEuro(e.quotaCliente)}</span>` : '') : '—'}</td>
      <td>${e ? locBadgeStato(e) : '<span class="helptext">—</span>'}${ultimo ? `<br><span class="helptext">ultimo versamento ${fmtData(ultimo)}</span>` : ''}</td>
      <td style="white-space:nowrap;">${e ? `<button class="btn small primary" data-action="loc-paga" data-id="${l.id}" data-rif="${e.rif}">Segna versata</button> ` : ''}<button class="btn small" data-action="loc-storico" data-id="${l.id}">Scadenze</button> <button class="btn small" data-action="loc-modifica" data-id="${l.id}">Modifica</button> <button class="btn small danger" data-action="loc-elimina" data-id="${l.id}">Elimina</button></td>
    </tr>`;
  }).join('');
  return kpi + toolbar + info + `<div class="card"><table class="tbl"><thead><tr><th>Cliente</th><th>Contratto</th><th style="text-align:right;">Canone annuo</th><th>Prossima scadenza</th><th style="text-align:right;">Imposta di registro</th><th>Stato</th><th></th></tr></thead><tbody>${righe}</tbody></table></div>`;
}

function modalLocazione(id) {
  const ed = id ? (STATE.locazioni || []).find(x => x.id === id) : null;
  const v = ed || { clienteId: LOC_FILTRO.cliente !== 'Tutti' ? LOC_FILTRO.cliente : '', ruolo: 'locatore', controparte: '', immobile: '', dataStipula: '', dataDecorrenza: '', durataAnni: 4, rinnovoAnni: 4, canoneAnnuo: '', aliquotaRegistro: 2, cedolareSecca: false, unicaSoluzione: false, sostiene: 'meta', ufficio: '', dataRegistrazione: '', estremiRegistrazione: '', codiceAnnualita: LOC_CODICE_ANNUALITA, codiceProroga: LOC_CODICE_PROROGA, note: '', attivo: true };
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:640px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>${ed ? 'Modifica contratto di locazione' : 'Nuovo contratto di locazione'}</h2></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      <form id="formLoc" onsubmit="return false;"><div class="grid2">
        <div class="field full" style="grid-column:1/-1;"><label>Cliente dello studio *</label><select id="locCliente"><option value="">— scegli —</option>${STATE.clienti.slice().sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale)).map(c => `<option value="${c.id}" ${v.clienteId === c.id ? 'selected' : ''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}</select></div>
        <div class="field"><label>Il cliente è</label><select id="locRuolo"><option value="locatore" ${v.ruolo !== 'conduttore' ? 'selected' : ''}>Locatore (proprietario)</option><option value="conduttore" ${v.ruolo === 'conduttore' ? 'selected' : ''}>Conduttore (inquilino)</option></select></div>
        <div class="field"><label>Controparte</label><input id="locControparte" value="${escapeHtml(v.controparte || '')}" placeholder="nome di locatore/conduttore"></div>
        <div class="field full" style="grid-column:1/-1;"><label>Immobile</label><input id="locImmobile" value="${escapeHtml(v.immobile || '')}" placeholder="es. Negozio via Roma 12, Vicenza"></div>
        <div class="field"><label>Data di stipula</label><input type="date" id="locStipula" value="${escapeHtml(v.dataStipula || '')}"></div>
        <div class="field"><label>Decorrenza del contratto *</label><input type="date" id="locDecorrenza" value="${escapeHtml(v.dataDecorrenza || '')}"></div>
        <div class="field"><label>Durata primo periodo (anni)</label><input type="number" min="1" id="locDurata" value="${v.durataAnni}"></div>
        <div class="field"><label>Rinnovo successivo (anni, 0 = nessuno)</label><input type="number" min="0" id="locRinnovo" value="${v.rinnovoAnni}"></div>
        <div class="field"><label>Canone annuo (€)</label><input type="number" min="0" step="0.01" id="locCanone" value="${v.canoneAnnuo !== '' && v.canoneAnnuo != null ? v.canoneAnnuo : ''}"></div>
        <div class="field"><label>Aliquota imposta di registro (%)</label><input type="number" min="0" step="0.01" id="locAliquota" value="${v.aliquotaRegistro != null ? v.aliquotaRegistro : 2}" title="2% per immobili urbani; 0,5% per l'affitto di fondi rustici"></div>
        <div class="field"><label>Chi sostiene l'imposta</label><select id="locSostiene">${LOC_SOSTIENE.map(s => `<option value="${s.v}" ${v.sostiene === s.v ? 'selected' : ''}>${escapeHtml(s.l)}</option>`).join('')}</select></div>
        <div class="field full" style="grid-column:1/-1;"><label class="checkline"><input type="checkbox" id="locCedolare" ${v.cedolareSecca ? 'checked' : ''}> Cedolare secca (nessuna imposta di registro annuale né di proroga)</label></div>
        <div class="field full" style="grid-column:1/-1;"><label class="checkline"><input type="checkbox" id="locUnica" ${v.unicaSoluzione ? 'checked' : ''}> Imposta versata in unica soluzione per tutta la durata (nessuna scadenza annuale)</label></div>
        <div class="field"><label>Ufficio di registrazione</label><input id="locUfficio" value="${escapeHtml(v.ufficio || '')}" placeholder="es. DP Vicenza – UT Vicenza"></div>
        <div class="field"><label>Data registrazione</label><input type="date" id="locDataReg" value="${escapeHtml(v.dataRegistrazione || '')}"></div>
        <div class="field full" style="grid-column:1/-1;"><label>Estremi di registrazione (serie / numero / identificativo)</label><input id="locEstremi" value="${escapeHtml(v.estremiRegistrazione || '')}" placeholder="es. 3T-001234-2024"></div>
        <div class="field"><label>Codice tributo annualità successive</label><input id="locCodAnn" value="${escapeHtml(v.codiceAnnualita || LOC_CODICE_ANNUALITA)}"></div>
        <div class="field"><label>Codice tributo proroga</label><input id="locCodPro" value="${escapeHtml(v.codiceProroga || LOC_CODICE_PROROGA)}"></div>
        <div class="field full" style="grid-column:1/-1;"><label class="checkline"><input type="checkbox" id="locAttivo" ${v.attivo !== false ? 'checked' : ''}> Contratto attivo (togli la spunta se è stato risolto o disdetto)</label></div>
        <div class="field full" style="grid-column:1/-1;"><label>Note</label><input id="locNote" value="${escapeHtml(v.note || '')}"></div>
      </div></form>
      <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" data-action="loc-salva" data-id="${ed ? ed.id : ''}">Salva</button></div>
    </div></div>`;
}
function leggiFormLocazione() {
  return {
    clienteId: h('locCliente').value, ruolo: h('locRuolo').value, controparte: h('locControparte').value.trim(), immobile: h('locImmobile').value.trim(),
    dataStipula: h('locStipula').value || '', dataDecorrenza: h('locDecorrenza').value || '', durataAnni: h('locDurata').value, rinnovoAnni: h('locRinnovo').value,
    canoneAnnuo: h('locCanone').value, aliquotaRegistro: h('locAliquota').value, sostiene: h('locSostiene').value, cedolareSecca: h('locCedolare').checked, unicaSoluzione: h('locUnica').checked,
    ufficio: h('locUfficio').value.trim(), dataRegistrazione: h('locDataReg').value || '', estremiRegistrazione: h('locEstremi').value.trim(),
    codiceAnnualita: h('locCodAnn').value.trim() || LOC_CODICE_ANNUALITA, codiceProroga: h('locCodPro').value.trim() || LOC_CODICE_PROROGA,
    attivo: h('locAttivo').checked, note: h('locNote').value.trim(),
  };
}
function modalPagaLocazione(id, rif) {
  const l = (STATE.locazioni || []).find(x => x.id === id); if (!l) return;
  const e = locEventi(l).find(x => x.rif === rif); if (!e) return;
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:440px;">
      <h2>Registra versamento</h2>
      <div class="modal-sub">${escapeHtml(nomeCliente(l.clienteId))} · ${escapeHtml(locEtichettaEvento(e))} · scadenza ${fmtData(e.scadenza)} · F24 cod. ${escapeHtml(e.codice)}</div>
      <div class="grid2" style="margin-top:10px;">
        <div class="field"><label>Data versamento</label><input type="date" id="locPagData" value="${oggiISO()}"></div>
        <div class="field"><label>Importo versato (€)</label><input type="number" min="0" step="0.01" id="locPagImporto" value="${e.importo}"></div>
      </div>
      <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" data-action="loc-paga-salva" data-id="${l.id}" data-rif="${rif}">Registra</button></div>
    </div></div>`;
}
function modalStoricoLocazione(id) {
  const l = (STATE.locazioni || []).find(x => x.id === id); if (!l) return;
  const ev = locEventi(l);
  const righe = ev.map(e => {
    const st = locStatoEvento(e);
    const badge = st === 'pagata' ? `<span class="badge completati">Versata il ${fmtData(e.pagamento.data)} (${locEuro(e.pagamento.importo)})</span>` : locBadgeStato(e);
    return `<tr><td>${escapeHtml(locEtichettaEvento(e))}<br><span class="helptext">dal ${fmtData(e.rif)}</span></td><td style="white-space:nowrap;">${fmtData(e.scadenza)}</td><td>${escapeHtml(e.codice)}</td><td style="text-align:right;">${locEuro(e.importo)}</td><td>${badge}</td>
      <td style="white-space:nowrap;">${e.pagamento ? `<button class="btn small" data-action="loc-annulla-pag" data-id="${l.id}" data-rif="${e.rif}">Annulla</button>` : `<button class="btn small primary" data-action="loc-paga" data-id="${l.id}" data-rif="${e.rif}">Segna versata</button>`}</td></tr>`;
  }).join('');
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:820px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>Scadenze del contratto</h2><div class="modal-sub">${escapeHtml(nomeCliente(l.clienteId))} · ${escapeHtml(l.immobile || 'immobile non indicato')}</div></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      ${ev.length ? `<table class="compact" style="margin-top:10px;"><thead><tr><th>Scadenza</th><th>Entro il</th><th>Cod. tributo</th><th style="text-align:right;">Imposta</th><th>Stato</th><th></th></tr></thead><tbody>${righe}</tbody></table>`
        : `<div class="empty" style="margin-top:10px;">${l.cedolareSecca ? 'Cedolare secca: nessuna imposta di registro annuale.' : l.unicaSoluzione ? 'Imposta versata in unica soluzione: nessuna scadenza annuale.' : 'Nessuna scadenza: controlla la data di decorrenza e la durata.'}</div>`}
      <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Chiudi</button></div>
    </div></div>`;
}
