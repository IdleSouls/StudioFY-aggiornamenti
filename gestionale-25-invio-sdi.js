'use strict';
/* -------------------- INVIO ALLO SdI TRAMITE OPENAPI --------------------
   La chiave Openapi NON sta nello STATE (finirebbe nei backup e in ogni browser): la custodisce il server in
   openapi-sdi.json, vedi gestisciOpenapiSdi in server.js. Qui solo la card in Impostazioni → Studio e il pulsante
   «Invia allo SdI» accanto agli XML generati da gestionale-22/23. Senza server locale (file aperto a mano) non compare. */
let OPENAPI_STATO = null; // null = da caricare, 'errore', oppure { configurata, ambiente, fineChiave, salvataIl }
let OPENAPI_CARICAMENTO = false;
let OPENAPI_ESITO = null; // { ok, messaggio }
function caricaStatoOpenapi(forza) {
  if (typeof HTTP_SYNC_ATTIVO === 'undefined' || !HTTP_SYNC_ATTIVO || OPENAPI_CARICAMENTO || (OPENAPI_STATO !== null && !forza)) return;
  OPENAPI_CARICAMENTO = true;
  fetch('/api/openapi-stato').then(r => r.json())
    .then(d => { OPENAPI_STATO = d && d.ok ? d : 'errore'; })
    .catch(() => { OPENAPI_STATO = 'errore'; })
    .finally(() => { OPENAPI_CARICAMENTO = false; const slot = document.getElementById('slotCompilaPiva'); if (slot) slot.outerHTML = bottoneCompilaDaPiva(); if (VIEW === 'impostazioni' || VIEW === 'fattureelettroniche' || ((VIEW === 'oggi' || VIEW === 'dashboard' || VIEW === 'portale' || VIEW === 'clienti') && sdiInvioDisponibile())) render(); });
}
function sdiInvioDisponibile() { return OPENAPI_STATO && OPENAPI_STATO !== 'errore' && OPENAPI_STATO.configurata; }
function postOpenapi(percorso, corpo) {
  return fetch('/api/' + percorso, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })
    .then(r => r.json()).catch(() => ({ ok: false, errore: 'Server locale non raggiungibile.' }));
}
function cardInvioSdi() {
  if (typeof HTTP_SYNC_ATTIVO === 'undefined' || !HTTP_SYNC_ATTIVO || !operatorePuoVedere('impostazioni')) return '';
  caricaStatoOpenapi(false);
  const s = OPENAPI_STATO;
  const esito = OPENAPI_ESITO ? `<div class="helptext" style="margin-top:8px;color:${OPENAPI_ESITO.ok ? 'var(--verde,#1b7f3b)' : 'var(--rosso,#b00020)'};font-weight:600;">${escapeHtml(OPENAPI_ESITO.messaggio)}</div>` : '';
  const stato = !s ? 'Caricamento…' : (s === 'errore' ? 'Non riesco a leggere lo stato dal server locale.'
    : (s.configurata ? `Chiave inserita (finisce con …${escapeHtml(s.fineChiave)}), ambiente <b>${s.ambiente === 'produzione' ? 'REALE: le fatture vanno davvero allo SdI' : 'di prova (sandbox): niente arriva davvero allo SdI'}</b>.` : 'Nessuna chiave inserita: le fatture si scaricano in XML e si caricano a mano.'));
  const em = emittentiFatturanti()[0] || {};
  return `<div class="card" id="cardInvioSdi"><div class="section-title">Fattura elettronica: invio allo SdI (Openapi)</div>
    <div class="helptext" style="margin-bottom:10px;">Con la chiave di Openapi, accanto a ogni XML compare «Invia allo SdI». La chiave resta solo su questo server (file openapi-sdi.json), non nei backup e non nei browser.</div>
    <div class="helptext" style="margin-bottom:10px;">${stato}</div>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;max-width:640px;">
      <div class="field"><label>Ambiente</label><select id="oaAmbiente"><option value="sandbox" ${!s || s.ambiente !== 'produzione' ? 'selected' : ''}>Prova (sandbox)</option><option value="produzione" ${s && s.ambiente === 'produzione' ? 'selected' : ''}>Reale (produzione)</option></select></div>
      <div class="field"><label>Chiave (token) ${s && s.configurata ? '— lascia vuoto per tenere quella attuale' : ''}</label><input type="password" id="oaToken" autocomplete="off" placeholder="incolla qui il token dalla console Openapi"></div>
    </div>
    <div class="field" style="max-width:640px;margin-top:10px;"><label>Chiave per compilare i clienti dalla P.IVA (Openapi Company, facoltativa)${s && s.companyChiaveSeparata ? ' — inserita, finisce con …' + escapeHtml(s.fineChiaveCompany) + '; lascia vuoto per tenerla' : ''}</label><input type="password" id="oaTokenCompany" autocomplete="off" placeholder="serve solo se il token qui sopra non ha il permesso IT-start">
      <div class="helptext">Nella scheda cliente compare «Compila dalla P.IVA»: ragione sociale, codice fiscale, sede e codice destinatario dal Registro Imprese. Costo indicativo: 0,05 € a ricerca come richiesta singola, da 0,015 € con abbonamento, con alcune ricerche gratuite al mese (controlla il listino nella console Openapi).</div></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
      <button class="btn primary small" data-action="oa-salva">Salva chiave</button>
      <button class="btn small" data-action="oa-prova" ${s && s.configurata ? '' : 'disabled'}>Prova il collegamento</button>
      <button class="btn small" data-action="oa-configura" ${s && s.configurata ? '' : 'disabled'} title="Registra su Openapi la P.IVA che emette le fatture (si fa una volta sola)">Registra lo studio su Openapi</button>
      ${s && s.configurata ? '<button class="btn small danger" data-action="oa-cancella">Togli la chiave</button>' : ''}
    </div>
    ${(() => { const t = tariffeSdi(), c = costoInvioSdi(); return `<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;">
      <div style="font-weight:700;margin-bottom:4px;">Costi per i clienti che inviano le fatture tramite lo studio</div>
      <div class="helptext" style="margin-bottom:8px;">Openapi fa pagare ogni invio a consumo (circa 0,07 € a fattura come richiesta singola, meno con un abbonamento: è un valore indicativo, controlla il listino aggiornato nella tua console Openapi). A questo aggiungi la tua tariffa. Il totale viene mostrato al cliente nel portale prima che attivi il servizio.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;max-width:640px;">
        <div class="field"><label>Costo Openapi per invio (€, IVA esclusa)</label><input type="number" step="0.001" min="0" id="oaCostoOpenapi" value="${t.costoOpenapi}"></div>
        <div class="field"><label>Tariffa dello studio per invio (€, IVA esclusa)</label><input type="number" step="0.01" min="0" id="oaTariffaStudio" value="${t.tariffaStudio}"></div>
      </div>
      <label class="checkline"><input type="checkbox" id="oaAddebita" ${t.addebita ? 'checked' : ''}> Ogni invio reale diventa un'attività da fatturare al cliente (${('€ ' + fmtNum2(c.totale))})</label>
      <label class="checkline"><input type="checkbox" id="oaPortale" ${t.portale ? 'checked' : ''}> I clienti con le fatture dal portale possono attivare da soli l'invio allo SdI</label>
      <button class="btn small" data-action="oa-tariffe-salva" style="margin-top:6px;">Salva i costi</button>
    </div>`; })()}
    <div class="helptext" style="margin-top:6px;">«Registra lo studio» usa P.IVA, nome ed email della posizione fatturante (${escapeHtml(em.nome || '—')}, P.IVA ${escapeHtml(em.piva || em.cf || 'da compilare')}, ${escapeHtml(em.pec || em.email || 'email da compilare')}).</div>
    ${esito}
  </div>`;
}
function azioneOpenapi(azione, el) {
  const fine = (r, okMsg) => { OPENAPI_ESITO = r && r.ok ? { ok: true, messaggio: okMsg(r) } : { ok: false, messaggio: (r && r.errore) || 'Operazione non riuscita.' }; caricaStatoOpenapi(true); render(); };
  if (azione === 'oa-salva') {
    const token = (h('oaToken').value || '').trim(), ambiente = h('oaAmbiente').value, tokenCompany = h('oaTokenCompany') ? (h('oaTokenCompany').value || '').trim() : '';
    if (ambiente === 'produzione' && !confermaAzione('Ambiente REALE: le fatture inviate da Studiofy arrivano davvero allo SdI e ai clienti. Confermi?')) return true;
    postOpenapi('openapi-chiave', { token, ambiente, tokenCompany }).then(r => fine(r, () => 'Chiave salvata. Ora premi «Prova il collegamento».'));
    return true;
  }
  if (azione === 'oa-cancella') { if (confermaAzione('Togliere la chiave Openapi da questo server?')) postOpenapi('openapi-chiave', { cancella: true }).then(r => fine(r, () => 'Chiave tolta.')); return true; }
  if (azione === 'oa-prova') { el.disabled = true; postOpenapi('openapi-prova').then(r => fine(r, (x) => 'Collegamento riuscito. Aziende registrate su Openapi: ' + (x.aziende.length ? x.aziende.map(a => a.name + ' (' + a.fiscal_id + ')').join(', ') : 'nessuna, premi «Registra lo studio su Openapi»') + '.')); return true; }
  if (azione === 'oa-configura') {
    const em = emittentiFatturanti()[0] || {};
    const fiscal = String(em.piva || em.cf || '').replace(/\s+/g, ''), email = em.pec || em.email || STATE.meta.pecStudio || STATE.meta.emailStudio || '';
    if (!fiscal || !email) { OPENAPI_ESITO = { ok: false, messaggio: 'Compila prima P.IVA ed email/PEC nella posizione fatturante qui sopra.' }; render(); return true; }
    if (!confermaAzione('Registrare ' + (em.nome || 'lo studio') + ' (P.IVA ' + fiscal + ') su Openapi con email ' + email + '? Si fa una volta sola.')) return true;
    postOpenapi('openapi-configura-azienda', { fiscal_id: fiscal, name: em.nome, email, apply_signature: false, apply_legal_storage: false }).then(r => fine(r, () => 'Studio registrato su Openapi: ora puoi inviare le fatture.'));
    return true;
  }
  return false;
}
/* Invia un XML già generato. Prima di partire chiede conferma (in produzione è un invio vero e irreversibile). */
function inviaXmlAlloSdi(xml, descrizione, rif) {
  if (!sdiInvioDisponibile()) { toast('Inserisci prima la chiave Openapi in Impostazioni → Studio.', true); return Promise.resolve(null); }
  const reale = OPENAPI_STATO.ambiente === 'produzione';
  if (!confermaAzione((reale ? 'Invio REALE allo SdI' : 'Invio di PROVA (sandbox)') + ': ' + descrizione + '. Confermi?')) return Promise.resolve(null);
  return postOpenapi('openapi-invia-fattura', { xml, descrizione, rif: rif || null }).then(r => {
    if (!r.ok) { toast(r.errore || 'Invio non riuscito.', true); return null; }
    OPENAPI_REGISTRO = null; // l'invio è nel registro: ricarico alla prossima apertura
    toast((reale ? 'Fattura inviata allo SdI' : 'Fattura inviata in prova (sandbox)') + (r.uuid ? ' · id ' + r.uuid.slice(0, 8) : '') + '. L\'esito (consegna o scarto) arriva da Openapi.');
    return r;
  });
}

/* -------------------- ESITI DEGLI INVII E FATTURE PASSIVE --------------------
   Il server controlla da solo ogni 30 minuti (vedi sincronizzaSdi in server.js): esito delle fatture inviate
   (consegnata, scartata...) e fatture ricevute dai fornitori, salvate in fatture-passive/. Qui le mostriamo. */
let OPENAPI_REGISTRO = null; // null = da caricare, 'errore', oppure { inviate, ricevute, ultimaSync }
let OPENAPI_REGISTRO_CARICAMENTO = false;
let OPENAPI_REGISTRO_TUTTE = false;
const ESITI_SDI = {
  'sent': { testo: 'Inviata, in attesa di esito', tono: '' },
  'waiting': { testo: 'In coda di invio', tono: '' },
  'delivered': { testo: 'Consegnata', tono: 'ok' },
  'delivered-pa': { testo: 'Consegnata alla PA', tono: 'ok' },
  'accepted-pa': { testo: 'Accettata dalla PA', tono: 'ok' },
  'deadline-terms': { testo: 'Decorrenza termini (PA)', tono: 'ok' },
  'not-delivered': { testo: 'Non recapitata: è nel cassetto fiscale del cliente, va avvisato', tono: 'avviso' },
  'rejected': { testo: 'SCARTATA dallo SdI: va corretta e rinviata', tono: 'errore' },
  'rejected-pa': { testo: 'Rifiutata dalla PA', tono: 'errore' },
  'invoice-error': { testo: 'Errore nella fattura', tono: 'errore' },
  'quarantena': { testo: 'In quarantena presso Openapi', tono: 'avviso' },
};
function esitoSdiTesto(marking) { return marking ? ((ESITI_SDI[marking] || {}).testo || marking) : 'In attesa di esito'; }
function esitoSdiHtml(marking) {
  const e = ESITI_SDI[marking] || {};
  const colore = e.tono === 'ok' ? 'var(--verde,#1b7f3b)' : (e.tono === 'errore' ? 'var(--rosso,#b00020)' : (e.tono === 'avviso' ? '#b26a00' : 'var(--muted,#666)'));
  return `<span style="color:${colore};font-weight:600;">${escapeHtml(esitoSdiTesto(marking))}</span>`;
}
// Riporta l'esito sulle fatture emesse dal portale (STATE.fattureClienti), così compare anche lì.
function applicaEsitiSdiAlleFatture(inviate) {
  let cambiato = false;
  const perUuid = new Map((inviate || []).map(x => [x.uuid, x]));
  for (const f of (STATE.fattureClienti || [])) {
    const x = f.sdiUuid && perUuid.get(f.sdiUuid);
    if (x && (x.marking || null) !== (f.sdiEsito || null)) { f.sdiEsito = x.marking || null; cambiato = true; }
  }
  if (cambiato) salvaStato();
  return cambiato;
}
function riceviRegistroSdi(d) {
  OPENAPI_REGISTRO = d && Array.isArray(d.inviate) ? d : 'errore';
  if (OPENAPI_REGISTRO !== 'errore') applicaEsitiSdiAlleFatture(OPENAPI_REGISTRO.inviate);
}
function caricaRegistroSdi(forza) {
  if (typeof HTTP_SYNC_ATTIVO === 'undefined' || !HTTP_SYNC_ATTIVO || OPENAPI_REGISTRO_CARICAMENTO || (OPENAPI_REGISTRO !== null && !forza)) return;
  OPENAPI_REGISTRO_CARICAMENTO = true;
  fetch('/api/openapi-registro').then(r => r.json()).then(riceviRegistroSdi).catch(() => { OPENAPI_REGISTRO = 'errore'; })
    .finally(() => { OPENAPI_REGISTRO_CARICAMENTO = false; if (VIEW === 'impostazioni' || VIEW === 'fattureelettroniche' || VIEW === 'clienti' || VIEW === 'dashboard' || VIEW === 'oggi') render(); });
}
/* Invii che chiedono un intervento: scartati (vanno corretti e rinviati), non recapitati (avvisare il cliente),
   in errore. Uno è «sistemato» se lo studio lo segna così o se la stessa fattura del portale è stata poi rinviata. */
const ESITI_DA_SISTEMARE = ['rejected', 'rejected-pa', 'invoice-error', 'not-delivered'];
function invioSdiSistemato(x, inviate) {
  if (x.risoltaIl) return true;
  if (x.rif && x.rif.tipo === 'fattcli' && x.rif.id) return inviate.some(y => y !== x && y.rif && y.rif.id === x.rif.id && String(y.inviataIl) > String(x.inviataIl));
  return false;
}
function inviiSdiDaSistemare() {
  if (!OPENAPI_REGISTRO || OPENAPI_REGISTRO === 'errore' || !sdiInvioDisponibile()) return [];
  const amb = OPENAPI_STATO.ambiente || 'sandbox';
  const inv = OPENAPI_REGISTRO.inviate.filter(x => x.ambiente === amb);
  return inv.filter(x => ESITI_DA_SISTEMARE.includes(x.marking) && !invioSdiSistemato(x, inv));
}
/* Avviso in Home: si vede finché ci sono fatture scartate o non recapitate da sistemare. */
function avvisoScartiSdiHome() {
  if (typeof HTTP_SYNC_ATTIVO === 'undefined' || !HTTP_SYNC_ATTIVO) return '';
  caricaStatoOpenapi(false);
  if (!sdiInvioDisponibile()) return '';
  caricaRegistroSdi(false);
  const lista = inviiSdiDaSistemare();
  if (!lista.length) return '';
  const scartate = lista.filter(x => x.marking !== 'not-delivered').length, nonRecapitate = lista.length - scartate;
  const parti = [];
  if (scartate) parti.push(`<b>${scartate} fattur${scartate === 1 ? 'a scartata' : 'e scartate'} dallo SdI</b>: ${scartate === 1 ? 'va corretta e rinviata' : 'vanno corrette e rinviate'} entro 5 giorni`);
  if (nonRecapitate) parti.push(`<b>${nonRecapitate} non recapitat${nonRecapitate === 1 ? 'a' : 'e'}</b>: ${nonRecapitate === 1 ? 'è' : 'sono'} nel cassetto fiscale del cliente, avvisalo`);
  return `<div class="card" style="border-left:4px solid var(--rosso);padding:10px 14px;cursor:pointer;margin-bottom:16px;" data-action="oa-scarti-apri" title="Apri l'elenco degli invii allo SdI">
    ⚠ Fatture elettroniche: ${parti.join(' · ')}. <span style="text-decoration:underline;">Vedi l'elenco</span>
    <div class="helptext" style="margin-top:2px;">${lista.slice(0, 3).map(x => escapeHtml(x.descrizione || x.uuid)).join(' · ')}${lista.length > 3 ? ' e altre' : ''}</div></div>`;
}
/* Scheda cliente: «Compila dalla P.IVA» con Openapi Company. Riempie solo i campi vuoti (non sovrascrive quello che
   lo studio ha già scritto) e dice cosa ha compilato. */
function bottoneCompilaDaPiva() {
  if (typeof HTTP_SYNC_ATTIVO === 'undefined' || !HTTP_SYNC_ATTIVO) return '';
  caricaStatoOpenapi(false);
  if (OPENAPI_STATO === null) return '<span id="slotCompilaPiva"></span>'; // il bottone compare appena arriva lo stato
  if (OPENAPI_STATO === 'errore' || !OPENAPI_STATO.companyConfigurata) return '';
  return `<button type="button" class="btn small" data-action="cli-compila-piva" style="margin-top:4px;" title="Dati dal Registro Imprese tramite Openapi (circa 0,05 € a ricerca, indicativo)">Compila dalla P.IVA</button>`;
}
function compilaClienteDaPiva(el) {
  const v = (id) => { const x = document.getElementById(id); return x ? x.value.trim() : ''; };
  const chiave = v('fPartitaIva') || v('fCodiceFiscale');
  if (!chiave) { toast('Scrivi prima la partita IVA (o il codice fiscale).', true); return; }
  if (el) el.disabled = true;
  postOpenapi('openapi-azienda', { id: chiave }).then(r => {
    if (el) el.disabled = false;
    if (!r.ok) { toast(r.errore || 'Ricerca non riuscita.', true); return; }
    const a = r.azienda, compilati = [];
    const metti = (id, val, nome) => { const x = document.getElementById(id); if (x && val && !x.value.trim()) { x.value = val; compilati.push(nome); } };
    metti('fRagioneSociale', a.ragioneSociale, 'ragione sociale'); metti('fPartitaIva', a.partitaIva, 'P.IVA'); metti('fCodiceFiscale', a.codiceFiscale, 'codice fiscale');
    metti('fIndirizzo', a.indirizzo, 'indirizzo'); metti('fCap', a.cap, 'CAP'); metti('fLocalita', a.comune, 'località'); metti('fProvincia', a.provincia, 'provincia');
    const cd = document.getElementById('fCodiceDestinatario'); if (cd && a.codiceDestinatario && !cd.value) { cd.value = a.codiceDestinatario; compilati.push('codice destinatario ' + a.codiceDestinatario); }
    const diverso = v('fRagioneSociale') && a.ragioneSociale && v('fRagioneSociale').toUpperCase() !== a.ragioneSociale.toUpperCase() ? ' Nel Registro Imprese risulta «' + a.ragioneSociale + '».' : '';
    const stato = a.stato && !/^(ATTIVA|ACTIVE)$/i.test(a.stato) ? ' Attenzione: stato «' + a.stato + '».' : '';
    toast((compilati.length ? 'Compilati: ' + compilati.join(', ') + '.' : 'Nessun campo vuoto da compilare.') + diverso + stato + (r.ambiente === 'produzione' ? '' : ' (ambiente di prova: dati di esempio)') + ' Controlla e salva.', !!stato);
  });
}
function fmtDataOraSdi(iso) { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? String(iso).slice(0, 10) : d.toLocaleDateString('it-IT') + ' ' + d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }); }
function cardRegistroSdi() {
  if (!sdiInvioDisponibile()) return '';
  caricaRegistroSdi(false);
  const reg = OPENAPI_REGISTRO;
  if (!reg) return '<div class="card"><div class="section-title">Fatture elettroniche: esiti e fatture ricevute</div><div class="helptext">Caricamento…</div></div>';
  if (reg === 'errore') return '<div class="card"><div class="section-title">Fatture elettroniche: esiti e fatture ricevute</div><div class="helptext">Non riesco a leggere il registro dal server locale.</div></div>';
  const amb = OPENAPI_STATO.ambiente || 'sandbox';
  const inviate = reg.inviate.filter(x => x.ambiente === amb);
  // solo quelle intestate allo studio (se su Openapi ci sono anche le P.IVA dei clienti, le loro restano fuori)
  const idStudio = new Set(emittentiFatturanti().flatMap(e => [String(e.piva || '').replace(/\s+/g, '').replace(/^IT/i, ''), String(e.cf || '').replace(/\s+/g, '').toUpperCase()]).filter(Boolean));
  const tutteRicevute = reg.ricevute.filter(x => x.ambiente === amb);
  const ricevute = tutteRicevute.filter(x => !idStudio.size || !(x.destinatarioPiva || x.destinatarioCf) || idStudio.has(x.destinatarioPiva) || idStudio.has(x.destinatarioCf));
  const ricevuteAltri = tutteRicevute.length - ricevute.length;
  const daGuardare = inviate.filter(x => ESITI_DA_SISTEMARE.includes(x.marking) && !invioSdiSistemato(x, inviate)).length; // quelle già segnate come sistemate non si contano
  const daRegistrare = ricevute.filter(x => !x.registrataIl).length;
  const s = reg.ultimaSync;
  const ultimo = s ? `Ultimo controllo ${fmtDataOraSdi(s.quando)}${s.errore ? ` · <span style="color:var(--rosso,#b00020);">${escapeHtml(s.errore)}</span>` : ''}` : 'Nessun controllo ancora fatto';
  const righeInv = (OPENAPI_REGISTRO_TUTTE ? inviate : inviate.slice(0, 15)).map(x => {
    const err = (x.notifiche || []).flatMap(n => n.errori || []).map(e => escapeHtml(e.codice + ' ' + e.descrizione)).join('<br>');
    const daSistemare = ESITI_DA_SISTEMARE.includes(x.marking);
    const sistemata = daSistemare && invioSdiSistemato(x, inviate);
    return `<tr${sistemata ? ' style="opacity:.6;"' : ''}><td style="white-space:nowrap;">${fmtDataOraSdi(x.inviataIl)}</td><td>${escapeHtml(x.descrizione || x.uuid)}</td><td>${esitoSdiHtml(x.marking)}${daSistemare ? (sistemata ? ' <span class="helptext" style="display:inline;">· sistemata</span>' : ` <button class="btn small" data-action="oa-inv-risolta" data-id="${escapeHtml(x.uuid)}" title="Toglie l'avviso dalla Home">Segna come sistemata</button>`) : ''}${err ? `<div class="helptext">${err}</div>` : ''}${x.ultimoErrore ? `<div class="helptext">${escapeHtml(x.ultimoErrore)}</div>` : ''}</td></tr>`;
  }).join('');
  const righeRic = (OPENAPI_REGISTRO_TUTTE ? ricevute : ricevute.slice(0, 20)).map(x => `<tr${x.registrataIl ? ' style="opacity:.6;"' : ''}>
      <td style="white-space:nowrap;">${escapeHtml(x.dataFattura ? x.dataFattura.split('-').reverse().join('/') : fmtDataOraSdi(x.ricevutaIl))}</td>
      <td>${escapeHtml(x.fornitore)}${x.piva ? `<div class="helptext">P.IVA ${escapeHtml(x.piva)}</div>` : ''}</td>
      <td>${escapeHtml(x.numero || '—')}${x.tipoDocumento && x.tipoDocumento !== 'TD01' ? ` <span class="helptext" style="display:inline;">${escapeHtml(x.tipoDocumento)}</span>` : ''}</td>
      <td style="text-align:right;white-space:nowrap;">${x.totale != null ? fmtEuroCent(x.totale) : '—'}</td>
      <td style="white-space:nowrap;"><button class="btn small" data-action="oa-ric-apri" data-id="${escapeHtml(x.uuid)}">Apri</button> <button class="btn small" data-action="oa-ric-xml" data-id="${escapeHtml(x.uuid)}">XML</button></td>
      <td style="white-space:nowrap;"><label style="display:inline-flex;gap:4px;align-items:center;"><input type="checkbox" data-action="oa-ric-registrata" data-id="${escapeHtml(x.uuid)}" ${x.registrataIl ? 'checked' : ''}> registrata</label></td></tr>`).join('');
  const altre = (inviate.length > 15 || ricevute.length > 20) && !OPENAPI_REGISTRO_TUTTE ? '<button class="btn small" data-action="oa-registro-tutte" style="margin-top:8px;">Mostra tutte</button>' : '';
  return `<div class="card" id="cardRegistroSdi"><div class="section-title">Fatture elettroniche: esiti e fatture ricevute${amb === 'produzione' ? '' : ' (ambiente di prova)'}</div>
    <div class="helptext" style="margin-bottom:10px;">Studiofy controlla da solo ogni 30 minuti gli esiti degli invii e scarica le fatture dei fornitori. ${ultimo}.</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;"><button class="btn small primary" data-action="oa-sincronizza" ${reg.inCorso ? 'disabled' : ''}>${reg.inCorso ? 'Controllo in corso…' : 'Controlla adesso'}</button>
      ${daGuardare ? `<span style="color:var(--rosso,#b00020);font-weight:600;align-self:center;">${daGuardare} fattur${daGuardare === 1 ? 'a' : 'e'} da sistemare</span>` : ''}
      ${daRegistrare ? `<span style="font-weight:600;align-self:center;">${daRegistrare} fattur${daRegistrare === 1 ? 'a ricevuta' : 'e ricevute'} da registrare</span>` : ''}</div>
    <div class="section-title" style="font-size:14px;">Inviate</div>
    ${inviate.length ? `<div style="overflow-x:auto;"><table class="table"><thead><tr><th>Inviata il</th><th>Fattura</th><th>Esito</th></tr></thead><tbody>${righeInv}</tbody></table></div>` : '<div class="helptext">Nessuna fattura inviata da Studiofy in questo ambiente.</div>'}
    <div class="section-title" style="font-size:14px;margin-top:14px;">Ricevute dai fornitori</div>
    ${ricevute.length ? `<div style="overflow-x:auto;"><table class="table"><thead><tr><th>Data</th><th>Fornitore</th><th>Numero</th><th style="text-align:right;">Totale</th><th></th><th></th></tr></thead><tbody>${righeRic}</tbody></table></div>`
      : '<div class="helptext">Nessuna fattura ricevuta. Per riceverle, il codice destinatario di Openapi va registrato sul sito dell\'Agenzia delle Entrate.</div>'}
    ${ricevuteAltri ? `<div class="helptext" style="margin-top:6px;">${ricevuteAltri} fattur${ricevuteAltri === 1 ? 'a ricevuta è intestata' : 'e ricevute sono intestate'} ad altri soggetti registrati su Openapi (non allo studio): non le mostro qui.</div>` : ''}
    ${altre}
  </div>`;
}
/* -------------------- PAGINA «FATTURE ELETTRONICHE» (menu Fatturazione) --------------------
   Prima registro, esiti e fatture ricevute stavano solo in Impostazioni › Studio: qui sono a portata di mano,
   insieme ai clienti che fatturano dal portale. La chiave Openapi e le tariffe restano in Impostazioni. */
function renderFattureElettroniche() {
  const vaiImpostazioni = '<button class="btn small" data-action="fe-impostazioni">Impostazioni dell\'invio allo SdI</button>';
  const vaiDaFatturare = '<button class="btn small" data-action="nav" data-nav="fatturazione">Prepara le fatture (Da fatturare)</button>';
  if (typeof HTTP_SYNC_ATTIVO === 'undefined' || !HTTP_SYNC_ATTIVO) {
    return '<div class="card"><div class="section-title">Fatture elettroniche</div><div class="helptext">Il registro delle fatture elettroniche è disponibile quando Studiofy gira con il server locale acceso.</div></div>';
  }
  caricaStatoOpenapi(false);
  const attivi = (STATE.clienti || []).filter(c => clienteAttivo(c));
  const elencoPortale = typeof cardElencoFatturazionePortale === 'function' ? cardElencoFatturazionePortale(attivi) : '';
  if (OPENAPI_STATO === null) return '<div class="card"><div class="helptext">Caricamento…</div></div>';
  if (!sdiInvioDisponibile()) {
    return `<div class="card"><div class="section-title">Invio allo SdI non ancora collegato</div>
      <div class="helptext" style="margin-bottom:10px;">Per inviare le fatture allo SdI da Studiofy, vederne gli esiti e ricevere quelle dei fornitori serve la chiave di Openapi (intermediario accreditato). Si incolla una volta sola in Impostazioni › Studio › Fattura elettronica. Senza chiave le fatture si preparano lo stesso: si scarica l'XML e lo si carica a mano sul sito dell'Agenzia.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">${vaiImpostazioni} ${vaiDaFatturare}</div></div>${elencoPortale}`;
  }
  caricaRegistroSdi(false);
  const amb = OPENAPI_STATO.ambiente || 'sandbox';
  let kpi = '';
  if (OPENAPI_REGISTRO && OPENAPI_REGISTRO !== 'errore') {
    const anno = String(new Date().getFullYear());
    const inv = OPENAPI_REGISTRO.inviate.filter(x => x.ambiente === amb && String(x.inviataIl || '').slice(0, 4) === anno);
    const consegnate = inv.filter(x => ['delivered', 'delivered-pa', 'accepted-pa', 'deadline-terms', 'not-delivered'].includes(x.marking)).length;
    const daSistemare = inviiSdiDaSistemare().length;
    const ricevute = OPENAPI_REGISTRO.ricevute.filter(x => x.ambiente === amb && !x.registrataIl).length;
    kpi = `<div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);">
      <div class="kpi futuri"><div class="n">${inv.length}</div><div class="l">INVIATE NEL ${anno}</div></div>
      <div class="kpi completati"><div class="n">${consegnate}</div><div class="l">RECAPITATE O A DISPOSIZIONE</div></div>
      <div class="kpi ${daSistemare ? 'scaduti' : 'completati'}"><div class="n">${daSistemare}</div><div class="l">DA SISTEMARE</div></div>
      <div class="kpi inscadenza"><div class="n">${ricevute}</div><div class="l">RICEVUTE DA REGISTRARE</div></div>
    </div>`;
  }
  return `${amb === 'produzione' ? '' : '<div class="card" style="border-left:4px solid var(--arancio,#b26a00);"><div class="helptext"><b>Ambiente di prova:</b> gli invii non hanno valore fiscale. Si passa all\'ambiente reale da Impostazioni › Studio › Fattura elettronica.</div></div>'}
    ${kpi}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px;">${vaiDaFatturare} ${vaiImpostazioni}</div>
    ${cardRegistroSdi()}
    ${elencoPortale}`;
}
function azioneRegistroSdi(azione, el) {
  const uuid = el && el.dataset ? el.dataset.id : '';
  if (azione === 'oa-sincronizza') {
    if (OPENAPI_REGISTRO && OPENAPI_REGISTRO !== 'errore') OPENAPI_REGISTRO.inCorso = true;
    render();
    postOpenapi('openapi-sincronizza').then(r => {
      riceviRegistroSdi(r);
      if (!r.ok) toast(r.errore || 'Controllo non riuscito.', true);
      else { const e = r.esito || {}; toast('Controllo fatto: ' + (e.esitiCambiati || 0) + ' esiti nuovi, ' + (e.nuoveRicevute || 0) + ' fatture ricevute nuove.'); }
      render();
    });
    return true;
  }
  if (azione === 'oa-inv-risolta') {
    const x = OPENAPI_REGISTRO && OPENAPI_REGISTRO !== 'errore' && OPENAPI_REGISTRO.inviate.find(f => f.uuid === uuid);
    if (x) x.risoltaIl = new Date().toISOString();
    render();
    postOpenapi('openapi-inviata-risolta', { uuid }).then(r => { if (!r.ok) { toast(r.errore || 'Non salvato.', true); caricaRegistroSdi(true); } });
    return true;
  }
  if (azione === 'oa-registro-tutte') { OPENAPI_REGISTRO_TUTTE = true; render(); return true; }
  if (azione === 'oa-ric-xml') {
    postOpenapi('openapi-ricevuta', { uuid, formato: 'xml' }).then(r => { if (r.ok) salvaFileScaricabile(r.nomeFile, r.xml); else toast(r.errore || 'Download non riuscito.', true); });
    return true;
  }
  if (azione === 'oa-ric-apri') {
    // L'HTML viene da un fornitore esterno: lo mostro in un iframe "sandbox" senza script, mai con l'origine di Studiofy.
    const w = window.open('', '_blank');
    if (!w) { toast('Il browser ha bloccato la nuova finestra: consenti i popup per Studiofy.', true); return true; }
    w.document.write('<!doctype html><meta charset="utf-8"><title>Fattura ricevuta</title><body style="margin:0;font-family:sans-serif;"><p style="padding:16px;">Caricamento…</p></body>');
    postOpenapi('openapi-ricevuta', { uuid, formato: 'html' }).then(r => {
      if (!r.ok) { w.close(); toast(r.errore || 'Non riesco ad aprire la fattura.', true); return; }
      const fr = w.document.createElement('iframe');
      fr.setAttribute('sandbox', '');
      fr.style.cssText = 'border:0;width:100vw;height:100vh;display:block;';
      fr.srcdoc = r.html;
      w.document.body.innerHTML = '';
      w.document.body.appendChild(fr);
    });
    return true;
  }
  if (azione === 'oa-ric-registrata') {
    const x = OPENAPI_REGISTRO && OPENAPI_REGISTRO !== 'errore' && OPENAPI_REGISTRO.ricevute.find(f => f.uuid === uuid);
    if (x) x.registrataIl = el.checked ? new Date().toISOString() : null;
    postOpenapi('openapi-ricevuta', { uuid, registrata: !!el.checked }).then(r => { if (!r.ok) toast(r.errore || 'Non salvato.', true); render(); });
    return true;
  }
  return false;
}
