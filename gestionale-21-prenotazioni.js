/* ============================================================================================
   PRENOTAZIONE APPUNTAMENTI DAL SITO (richiesta Matteo). Chiunque apre la pagina pubblica /prenota, sceglie il tipo
   di appuntamento, un giorno e un orario LIBERO e manda la richiesta. La richiesta NON blocca nulla in modo definitivo:
   arriva in Calendario come "Richiesta da approvare"; quando lo studio approva nasce un vero appuntamento nel calendario
   di Studiofy (con conflitti, notifiche e foglio guida di sempre) e una bozza di mail di conferma da rivedere e inviare.
   Finché è in attesa lo slot risulta occupato, così due persone non chiedono lo stesso orario.
   Stato:
   STATE.meta.prenotazioni = { attivo, consulente, preavvisoOre, giorniMax, passoMinuti, luogo, linkVideo,
       orari: { '1': [['09:00','12:00'],...], ... '0'=domenica }, tipi: [{ id, nome, durata, modalita:'online'|'presenza', descrizione }] }
   STATE.richiestePrenotazione[] = { id, tipoId, tipoNome, durata, modalita, data, ora, nome, email, telefono, note,
       stato:'in_attesa'|'approvata'|'rifiutata', creataIl, gestitaIl, gestitaDa, appuntamentoId, consulente }
   Le funzioni "prenotazione*" sono chiamate anche da server.js (motore headless) per la pagina pubblica: non toccano il DOM.
   ============================================================================================ */
const PRENOTAZIONI_MAX_IN_ATTESA = 40;
const PRENOTAZIONI_MAX_PER_EMAIL = 3;
const PRENOTAZIONI_GIORNI_ORDINE = [1, 2, 3, 4, 5, 6, 0];
const PRENOTAZIONI_NOMI_GIORNO = { 1: 'Lunedì', 2: 'Martedì', 3: 'Mercoledì', 4: 'Giovedì', 5: 'Venerdì', 6: 'Sabato', 0: 'Domenica' };

function prenotazioniConfig() {
  const m = STATE.meta;
  if (!m.prenotazioni || typeof m.prenotazioni !== 'object') {
    m.prenotazioni = {
      attivo: false, consulente: '', preavvisoOre: 24, giorniMax: 45, passoMinuti: 30, luogo: '', linkVideo: '',
      orari: { '1': [['09:00', '12:00'], ['15:00', '18:00']], '2': [['09:00', '12:00'], ['15:00', '18:00']], '3': [['09:00', '12:00'], ['15:00', '18:00']], '4': [['09:00', '12:00'], ['15:00', '18:00']], '5': [['09:00', '12:00']] },
      tipi: [
        { id: 'tp1', nome: 'Prima consulenza gratuita', durata: 20, modalita: 'online', descrizione: 'Ci conosciamo e capiamo di cosa hai bisogno.' },
        { id: 'tp2', nome: 'Consulenza fiscale', durata: 60, modalita: 'online', descrizione: 'Un\'ora per un tema specifico (regime, IVA, imposte...).' },
      ],
    };
  }
  return m.prenotazioni;
}
function richiestePrenotazione() { if (!Array.isArray(STATE.richiestePrenotazione)) STATE.richiestePrenotazione = []; return STATE.richiestePrenotazione; }
function richiestePrenotazioneInAttesa() { return richiestePrenotazione().filter(r => r.stato === 'in_attesa'); }
function prenotazioniInAttesaConteggio() { return richiestePrenotazioneInAttesa().length; }

function prenotazioneConsulente() {
  const c = prenotazioniConfig();
  const lista = STATE.meta.consulenti || [];
  return (c.consulente && lista.includes(c.consulente)) ? c.consulente : (lista[0] || '');
}
function prenotazioneDataISO(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function prenotazioneEmailValida(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '')) && String(e).length <= 120; }

/* Informazioni pubbliche (mai dati interni): solo ciò che la pagina deve mostrare. */
function prenotazioneVistaPubblica() {
  const c = prenotazioniConfig();
  if (!c.attivo || !prenotazioneConsulente()) return { attivo: false, studioNome: STATE.meta.studioNome || 'Studio' };
  return {
    attivo: true, studioNome: STATE.meta.studioNome || 'Studio', luogo: c.luogo || '', giorniMax: c.giorniMax,
    tipi: c.tipi.filter(t => t.nome && t.durata > 0).map(t => ({ id: t.id, nome: t.nome, durata: t.durata, modalita: t.modalita === 'presenza' ? 'presenza' : 'online', descrizione: t.descrizione || '' })),
  };
}

/* Slot liberi per un tipo e un giorno. Tiene conto di: orari settimanali, preavviso, appuntamenti già in calendario del
   consulente (qualunque sia l'origine) e richieste ancora in attesa. */
function prenotazioneSlotGiorno(tipo, dataISO) {
  const c = prenotazioniConfig();
  const cons = prenotazioneConsulente();
  const giorno = new Date(dataISO + 'T12:00:00').getDay();
  const finestre = (c.orari || {})[String(giorno)] || [];
  const passo = Math.max(5, Number(c.passoMinuti) || 30);
  const minimo = Date.now() + (Number(c.preavvisoOre) || 0) * 3600000;
  const inAttesa = richiestePrenotazioneInAttesa().filter(r => r.data === dataISO);
  const out = [];
  finestre.forEach(([da, a]) => {
    const s = oraAMinuti(da), e = oraAMinuti(a);
    if (s === null || e === null) return;
    for (let t = s; t + tipo.durata <= e; t += passo) {
      const ora = minutiAOra(t);
      if (new Date(dataISO + 'T' + ora + ':00').getTime() < minimo) continue;
      if (appuntamentiInConflitto(cons, dataISO, ora, tipo.durata, null).length) continue;
      if (inAttesa.some(r => t < oraAMinuti(r.ora) + r.durata && oraAMinuti(r.ora) < t + tipo.durata)) continue;
      if (!out.includes(ora)) out.push(ora);
    }
  });
  return out;
}
/* Tutti i giorni prenotabili da oggi a "giorniMax": { 'AAAA-MM-GG': ['09:00', ...] } (solo giorni con almeno uno slot). */
function prenotazioneSlot(tipoId) {
  const c = prenotazioniConfig();
  const tipo = c.tipi.find(t => t.id === tipoId);
  if (!c.attivo || !tipo || !prenotazioneConsulente()) return null;
  const res = {};
  const d = new Date(); d.setHours(12, 0, 0, 0);
  for (let i = 0; i <= (Number(c.giorniMax) || 45); i++) {
    const iso = prenotazioneDataISO(d);
    const s = prenotazioneSlotGiorno(tipo, iso);
    if (s.length) res[iso] = s;
    d.setDate(d.getDate() + 1);
  }
  return res;
}

/* Un visitatore del sito manda la richiesta. Torna { ok:true } oppure { errore } mostrabile. */
function prenotazioneRichiedi(d) {
  d = d || {};
  const c = prenotazioniConfig();
  const tipo = c.tipi.find(t => t.id === d.tipoId);
  if (!c.attivo || !tipo || !prenotazioneConsulente()) return { errore: 'Le prenotazioni online non sono attive in questo momento.' };
  const nome = String(d.nome || '').trim().slice(0, 100);
  const email = String(d.email || '').trim().toLowerCase();
  const telefono = String(d.telefono || '').trim().slice(0, 30);
  const note = String(d.note || '').trim().slice(0, 600);
  if (nome.length < 2) return { errore: 'Scrivi il tuo nome.' };
  if (!prenotazioneEmailValida(email)) return { errore: 'Controlla l\'indirizzo email.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.data || '')) || !/^\d{1,2}:\d{2}$/.test(String(d.ora || ''))) return { errore: 'Scegli giorno e orario.' };
  if (richiestePrenotazioneInAttesa().length >= PRENOTAZIONI_MAX_IN_ATTESA) return { errore: 'In questo momento non riesco a ricevere nuove richieste. Scrivici una mail.' };
  if (richiestePrenotazioneInAttesa().filter(r => r.email === email).length >= PRENOTAZIONI_MAX_PER_EMAIL) return { errore: 'Hai già diverse richieste in attesa: ti risponderemo a breve.' };
  if (!prenotazioneSlotGiorno(tipo, d.data).includes(minutiAOra(oraAMinuti(d.ora)))) return { errore: 'Quell\'orario non è più disponibile: scegline un altro.' };
  richiestePrenotazione().push({
    id: uid('pre'), tipoId: tipo.id, tipoNome: tipo.nome, durata: tipo.durata, modalita: tipo.modalita === 'presenza' ? 'presenza' : 'online',
    data: d.data, ora: minutiAOra(oraAMinuti(d.ora)), nome, email, telefono, note, stato: 'in_attesa', creataIl: new Date().toISOString(), consulente: prenotazioneConsulente(),
  });
  salvaStato();
  return { ok: true };
}

/* ---- Lato studio ---- */
function prenotazioneQuando(r) { return fmtData(r.data) + ' alle ' + r.ora + ' (' + r.durata + ' min)'; }
function prenotazioneTestoLuogo(r) {
  const c = prenotazioniConfig();
  if (r.modalita === 'presenza') return 'In presenza' + (c.luogo ? ': ' + c.luogo : '') + '.';
  return 'In videochiamata' + (c.linkVideo ? ': ' + c.linkVideo : ' (ti mando il link a ridosso dell\'appuntamento).');
}
function prenotazioneClienteDaEmail(email) {
  const e = String(email || '').toLowerCase();
  return e ? (STATE.clienti || []).find(c => c.stato !== 'cessato' && emailCliente(c).toLowerCase() === e) || null : null;
}
function preparaBozzaMailPrenotazione(r, oggetto, corpo, clienteId) {
  if (!Array.isArray(STATE.bozzeMail)) STATE.bozzeMail = [];
  const b = { id: uid('bm'), stato: 'bozza', creataIl: new Date().toISOString(), creataDa: operatoreCorrente() || '', clienteId: clienteId || '', a: r.email, cc: '', bcc: '', oggetto, corpo: corpo + '\n\nCordiali saluti,\n' + firmaMail() };
  STATE.bozzeMail.push(b);
  return b;
}
function approvaPrenotazione(id) {
  const r = richiestePrenotazione().find(x => x.id === id);
  if (!r || r.stato !== 'in_attesa') return null;
  const conflitti = appuntamentiInConflitto(r.consulente, r.data, r.ora, r.durata, null);
  if (conflitti.length && !confermaAzione(messaggioConflittoAppuntamenti(conflitti))) return null;
  const cl = prenotazioneClienteDaEmail(r.email);
  const a = aggiungiAppuntamento({
    clienteId: cl ? cl.id : null, data: r.data, ora: r.ora, durataMinuti: r.durata, oggetto: r.tipoNome,
    note: 'Prenotato dal sito. ' + prenotazioneTestoLuogo(r) + (r.note ? '\nNota: ' + r.note : ''), consulente: r.consulente,
    nomeChiamante: cl ? '' : r.nome, email: r.email, telefono: r.telefono, canaleProvenienza: 'Internet / Google',
    prenotatoDaSegreteria: true, tipoRichiesta: cl ? 'Consulenza per attività esistente' : 'Nuova attività', motivo: null, motivoAltro: '',
  });
  if (a.consulente === operatoreCorrente()) a.notificaVista = true; // sono io il consulente: nessun pallino per una cosa che ho appena fatto
  r.stato = 'approvata'; r.gestitaIl = new Date().toISOString(); r.gestitaDa = operatoreCorrente() || ''; r.appuntamentoId = a.id;
  preparaBozzaMailPrenotazione(r, 'Appuntamento confermato: ' + fmtData(r.data) + ' alle ' + r.ora,
    'Ciao ' + r.nome.split(' ')[0] + ',\nconfermo il nostro appuntamento "' + r.tipoNome + '" per ' + prenotazioneQuando(r) + '.\n' + prenotazioneTestoLuogo(r) + '\n\nSe non riesci a esserci scrivimi rispondendo a questa mail.', cl ? cl.id : '');
  salvaStato();
  return a;
}
function rifiutaPrenotazione(id) {
  const r = richiestePrenotazione().find(x => x.id === id);
  if (!r || r.stato !== 'in_attesa') return null;
  r.stato = 'rifiutata'; r.gestitaIl = new Date().toISOString(); r.gestitaDa = operatoreCorrente() || '';
  const cl = prenotazioneClienteDaEmail(r.email);
  preparaBozzaMailPrenotazione(r, 'Il tuo appuntamento del ' + fmtData(r.data),
    'Ciao ' + r.nome.split(' ')[0] + ',\npurtroppo non riesco a confermare l\'appuntamento "' + r.tipoNome + '" per ' + prenotazioneQuando(r) + '.\nPuoi sceglierne un altro dalla pagina di prenotazione, oppure rispondimi con un paio di orari che ti vanno bene.', cl ? cl.id : '');
  salvaStato();
  return r;
}

function renderRichiestePrenotazione() {
  const c = prenotazioniConfig();
  const attesa = richiestePrenotazioneInAttesa().slice().sort((a, b) => (a.data + a.ora).localeCompare(b.data + b.ora));
  if (!attesa.length && !c.attivo) return `<div class="card" id="sezPrenotazioniOnline"><div class="section-title">Prenotazioni dal sito <button class="btn small" style="margin-left:auto;" data-action="pren-impostazioni">Attiva e imposta</button></div>
    <div class="helptext">Pagina pubblica dove chi vuole ti prenota un appuntamento negli orari che decidi tu. Le richieste arrivano qui e le approvi tu.</div></div>`;
  const riga = (r) => { const cl = prenotazioneClienteDaEmail(r.email); return `<div class="punto-riga ${''}"><div class="punto-t"><div class="punto-nome">${escapeHtml(r.nome)} · ${escapeHtml(r.tipoNome)}${cl ? ' <span class="badge ok">già cliente</span>' : ''}</div>
    <div class="helptext">${escapeHtml(prenotazioneQuando(r))} · ${r.modalita === 'presenza' ? 'in presenza' : 'online'} · ${escapeHtml(r.email)}${r.telefono ? ' · ' + escapeHtml(r.telefono) : ''}${r.note ? '<br>' + escapeHtml(r.note) : ''}</div></div>
    <div style="display:flex;gap:6px;"><button class="btn small primary" data-action="pren-approva" data-id="${r.id}">Approva</button><button class="btn small danger" data-action="pren-rifiuta" data-id="${r.id}">Rifiuta</button></div></div>`; };
  return `<div class="card" id="sezPrenotazioniOnline"><div class="section-title">Prenotazioni dal sito ${attesa.length ? `<span class="badge stato-da-fare">${attesa.length} da approvare</span>` : ''}
    <button class="btn small" style="margin-left:auto;" data-action="pren-impostazioni">Impostazioni</button></div>
    ${attesa.length ? attesa.map(riga).join('') : '<div class="helptext">Nessuna richiesta in attesa.</div>'}
    <div class="helptext" style="margin-top:6px;">Approvando, l'appuntamento entra nel calendario e ti preparo la mail di conferma in «Mail da inviare». Per bloccare un giorno (ferie, impegni) basta mettere un appuntamento in calendario: gli orari si tolgono da soli.</div></div>`;
}

let PREN_TIPI_BOZZA = null;
function modalPrenotazioniOnline() {
  const c = prenotazioniConfig();
  PREN_TIPI_BOZZA = c.tipi.map(t => Object.assign({}, t));
  const cons = STATE.meta.consulenti || [];
  const link = (typeof location !== 'undefined' && location.origin ? location.origin : '') + '/prenota';
  const orariRiga = (g) => `<div class="field" style="display:grid;grid-template-columns:110px 1fr;gap:8px;align-items:center;"><label style="margin:0;">${PRENOTAZIONI_NOMI_GIORNO[g]}</label>
    <input type="text" id="prOrari${g}" value="${escapeHtml(((c.orari || {})[String(g)] || []).map(f => f[0] + '-' + f[1]).join(', '))}" placeholder="chiuso"></div>`;
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop"><div class="modal" style="max-width:680px;max-height:90vh;overflow:auto;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;"><div><h2>Prenotazioni dal sito</h2><div class="modal-sub">Pagina pubblica: <b>${escapeHtml(link)}</b> (con l'indirizzo pubblico del portale clienti al posto di quello attuale).</div></div><button class="icon-x" data-action="chiudi-modal">×</button></div>
    <div class="field"><label><input type="checkbox" id="prAttivo" ${c.attivo ? 'checked' : ''}> Prenotazioni attive</label></div>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <div class="field"><label>Chi riceve gli appuntamenti</label><select id="prConsulente">${cons.map(x => `<option ${x === prenotazioneConsulente() ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('')}</select></div>
      <div class="field"><label>Passo tra gli orari (minuti)</label><input type="number" id="prPasso" min="5" max="120" value="${Number(c.passoMinuti) || 30}"></div>
      <div class="field"><label>Preavviso minimo (ore)</label><input type="number" id="prPreavviso" min="0" max="240" value="${Number(c.preavvisoOre) || 0}"></div>
      <div class="field"><label>Prenotabile fino a (giorni)</label><input type="number" id="prGiorni" min="1" max="120" value="${Number(c.giorniMax) || 45}"></div>
      <div class="field"><label>Indirizzo dello studio (in presenza)</label><input type="text" id="prLuogo" value="${escapeHtml(c.luogo || '')}"></div>
      <div class="field"><label>Link videochiamata fisso <span style="font-weight:400;color:var(--text-mut);">(facoltativo)</span></label><input type="text" id="prVideo" value="${escapeHtml(c.linkVideo || '')}"></div>
    </div>
    <div class="section-title" style="margin-top:10px;">Orari settimanali</div><div class="helptext" style="margin-bottom:6px;">Fasce separate da virgola, es. 09:00-12:00, 15:00-18:00. Vuoto = chiuso.</div>
    ${PRENOTAZIONI_GIORNI_ORDINE.map(orariRiga).join('')}
    <div class="section-title" style="margin-top:10px;">Tipi di appuntamento</div><div id="prTipi"></div>
    <button class="btn small" data-action="pren-tipo-aggiungi">+ Aggiungi tipo</button>
    <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" data-action="pren-salva">Salva</button></div></div></div>`;
  disegnaTipiPrenotazione();
}
function leggiTipiPrenotazioneDalForm() {
  (PREN_TIPI_BOZZA || []).forEach((t, i) => {
    const v = (k) => (document.getElementById('prT' + k + i) || {}).value;
    if (v('Nome') === undefined) return;
    t.nome = String(v('Nome') || '').trim(); t.durata = Number(v('Durata')) || 0; t.modalita = v('Mod') === 'presenza' ? 'presenza' : 'online'; t.descrizione = String(v('Desc') || '').trim();
  });
}
function disegnaTipiPrenotazione() {
  const box = document.getElementById('prTipi'); if (!box) return;
  box.innerHTML = (PREN_TIPI_BOZZA || []).map((t, i) => `<div class="card" style="padding:10px;margin-bottom:8px;"><div class="grid2" style="display:grid;grid-template-columns:2fr 1fr 1fr;gap:8px;">
    <div class="field"><label>Nome</label><input type="text" id="prTNome${i}" value="${escapeHtml(t.nome)}"></div>
    <div class="field"><label>Durata (min)</label><input type="number" id="prTDurata${i}" min="5" max="480" value="${Number(t.durata) || ''}"></div>
    <div class="field"><label>Modalità</label><select id="prTMod${i}"><option value="online" ${t.modalita !== 'presenza' ? 'selected' : ''}>Online</option><option value="presenza" ${t.modalita === 'presenza' ? 'selected' : ''}>In presenza</option></select></div></div>
    <div class="field"><label>Descrizione breve</label><input type="text" id="prTDesc${i}" value="${escapeHtml(t.descrizione || '')}"></div>
    <button class="btn small danger" data-action="pren-tipo-rimuovi" data-i="${i}">Rimuovi</button></div>`).join('') || '<div class="helptext">Nessun tipo: aggiungine almeno uno.</div>';
}
function prenotazioneParseOrari(txt) {
  const out = [];
  String(txt || '').split(',').map(s => s.trim()).filter(Boolean).forEach(p => {
    const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(p);
    if (!m) { out.invalido = true; return; }
    const a = oraAMinuti(m[1]), b = oraAMinuti(m[2]);
    if (a === null || b === null || b <= a) { out.invalido = true; return; }
    out.push([minutiAOra(a), minutiAOra(b)]);
  });
  return out;
}
function salvaPrenotazioniOnline() {
  leggiTipiPrenotazioneDalForm();
  const c = prenotazioniConfig();
  const orari = {};
  for (const g of PRENOTAZIONI_GIORNI_ORDINE) {
    const f = prenotazioneParseOrari((document.getElementById('prOrari' + g) || {}).value);
    if (f.invalido) { toast('Orari di ' + PRENOTAZIONI_NOMI_GIORNO[g] + ' non validi: usa il formato 09:00-12:00.', true); return false; }
    if (f.length) orari[String(g)] = Array.from(f);
  }
  const tipi = (PREN_TIPI_BOZZA || []).filter(t => t.nome || t.durata);
  if (tipi.some(t => !t.nome || !(t.durata > 0))) { toast('Ogni tipo ha bisogno di nome e durata.', true); return false; }
  const v = (id) => (document.getElementById(id) || {}).value;
  c.attivo = !!(document.getElementById('prAttivo') || {}).checked;
  if (c.attivo && !tipi.length) { toast('Aggiungi almeno un tipo di appuntamento.', true); return false; }
  c.consulente = v('prConsulente') || ''; c.passoMinuti = Math.max(5, Number(v('prPasso')) || 30); c.preavvisoOre = Math.max(0, Number(v('prPreavviso')) || 0);
  c.giorniMax = Math.min(120, Math.max(1, Number(v('prGiorni')) || 45)); c.luogo = String(v('prLuogo') || '').trim(); c.linkVideo = String(v('prVideo') || '').trim();
  c.orari = orari;
  tipi.forEach(t => { if (!t.id) t.id = uid('tp'); });
  c.tipi = tipi;
  salvaStato(); chiudiModal(); render(); toast('Prenotazioni salvate.');
  return true;
}
