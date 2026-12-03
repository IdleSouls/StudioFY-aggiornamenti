'use strict';
/* -------------------- RICHIESTE DI PREVENTIVO DAL SITO DELLO STUDIO --------------------
   Il modulo «Richiedi un preventivo» del sito manda nome, contatti, che attività ha, i servizi che gli interessano,
   un messaggio e (facoltativi) fino a 3 documenti (visura, ultima dichiarazione...). Studiofy la trasforma in un
   PROSPECT (o la aggiunge a quello già aperto con la stessa email/telefono) con origine «sito»: la nota riporta tutta
   la richiesta, i documenti restano allegati al prospect e una bozza di risposta finisce in «Mail da inviare».
   Si attiva in Impostazioni (STATE.meta.richiesteSito.attivo). Specifiche per chi fa il sito: 1-Applicazione-Studiofy/RICHIESTE-PREVENTIVO-DAL-SITO.md.
   Le funzioni chiamate da server.js (motore headless) non toccano il DOM. */
const RICHIESTE_SITO_MAX_NUOVE = 200;
const SERVIZI_RICHIESTA_SITO = ['Apertura partita IVA', 'Contabilità e dichiarazioni', 'Regime forfettario', 'Costituzione società', 'Paghe e consulenza del lavoro', 'Consulenza fiscale', 'Altro'];
function richiesteSitoConfig() {
  if (!STATE.meta.richiesteSito || typeof STATE.meta.richiesteSito !== 'object') STATE.meta.richiesteSito = { attivo: false, rispostaAutomatica: true };
  return STATE.meta.richiesteSito;
}
function richiestePreventivoSitoAttive() { return !!richiesteSitoConfig().attivo; }
/* d = { nome, azienda?, email, telefono?, tipoSoggetto?, attivita?, servizi?: [], messaggio?, allegati?: [{ nomeFile, percorso, dimensione }] } */
function richiestaPreventivoDalSito(d) {
  if (!richiestePreventivoSitoAttive()) return { ok: false, errore: 'Le richieste dal sito non sono attive.' };
  d = d || {};
  const t = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);
  const nome = t(d.nome, 100), azienda = t(d.azienda, 120), email = t(d.email, 120).toLowerCase(), telefono = t(d.telefono, 30);
  if (!nome) return { ok: false, errore: 'Scrivi il tuo nome.' };
  if (!prenotazioneEmailValida(email)) return { ok: false, errore: 'Scrivi un indirizzo email valido.' };
  const nuoveDalSito = (STATE.prospect || []).filter(p => p.origine === 'sito' && p.daVedere).length;
  if (nuoveDalSito >= RICHIESTE_SITO_MAX_NUOVE) return { ok: false, errore: 'Al momento non possiamo ricevere altre richieste: scrivici per email.' };
  const servizi = (Array.isArray(d.servizi) ? d.servizi : []).map(s => t(s, 60)).filter(Boolean).slice(0, 10);
  const allegati = (Array.isArray(d.allegati) ? d.allegati : []).slice(0, 3).map(a => ({ nome: t(a.nomeFile, 150), percorso: t(a.percorso, 400), dimensione: Number(a.dimensione) || 0, ricevutoIl: oggiISO() })).filter(a => a.percorso);
  const testo = ['Richiesta di preventivo dal sito.', azienda ? 'Azienda: ' + azienda : '', t(d.tipoSoggetto, 60) ? 'Tipo: ' + t(d.tipoSoggetto, 60) : '', servizi.length ? 'Interessato a: ' + servizi.join(', ') : '',
    t(d.attivita, 600) ? 'Attività: ' + t(d.attivita, 600) : '', t(d.messaggio, 2000) ? 'Messaggio: ' + t(d.messaggio, 2000) : '', allegati.length ? 'Documenti allegati: ' + allegati.map(a => a.nome).join(', ') : ''].filter(Boolean).join('\n');
  let p = trovaProspectSimile({ email, telefono, nome: azienda || nome });
  const nuovo = !p;
  if (!p) {
    p = aggiungiProspect({ nome: azienda || nome, email, telefono, attivita: t(d.attivita, 600) || servizi.join(', '), tipoSoggetto: t(d.tipoSoggetto, 60), fonte: 'Sito web', origine: 'sito', stato: 'primo-incontro',
      prossimoPasso: 'Rispondere alla richiesta di preventivo arrivata dal sito', prossimaData: aggiungiGiorniISO(oggiISO(), 2) });
  } else if (!p.prossimoPasso) { p.prossimoPasso = 'Rispondere alla nuova richiesta arrivata dal sito'; p.prossimaData = aggiungiGiorniISO(oggiISO(), 2); }
  p.daVedere = true;
  p.allegati = (p.allegati || []).concat(allegati);
  if (azienda && nome && nomeNorm(nome) !== nomeNorm(p.nome)) p.referente = nome;
  notaProspect(p, testo, true);
  if (richiesteSitoConfig().rispostaAutomatica !== false) {
    if (!Array.isArray(STATE.bozzeMail)) STATE.bozzeMail = [];
    STATE.bozzeMail.push({ id: uid('bm'), stato: 'bozza', creataIl: new Date().toISOString(), creataDa: '', clienteId: null, prospectId: p.id, a: email, cc: '', bcc: '',
      oggetto: 'La tua richiesta di preventivo - ' + (STATE.meta.studioNome || 'Studio'),
      corpo: 'Buongiorno ' + nome + ',\ngrazie per averci scritto: abbiamo ricevuto la tua richiesta' + (allegati.length ? ' e i documenti che hai allegato' : '') + '.\nTi ricontattiamo entro due giorni lavorativi per capire meglio di cosa hai bisogno e prepararti il preventivo.\n\nCordiali saluti,\n' + (typeof firmaMail === 'function' ? firmaMail() : (STATE.meta.studioNome || '')) });
  }
  salvaStato();
  return { ok: true, prospectId: p.id, nuovo };
}
function segnaProspectVisto(id) { const p = prospectById(id); if (p && p.daVedere) { p.daVedere = false; salvaStato(); } }
function richiesteSitoDaVedere() { return (STATE.prospect || []).filter(p => p.origine === 'sito' && p.daVedere).length; }
function htmlAllegatiProspect(p) {
  if (!p || !(p.allegati || []).length) return '';
  return `<div class="section-title" style="margin-top:14px;">Documenti ricevuti</div><div style="font-size:13px;">${p.allegati.map(a => `<div style="padding:2px 0;">📎 <a href="${linkScaricaFileReale(a.percorso)}" target="_blank">${escapeHtml(a.nome)}</a> <span class="helptext" style="display:inline;">${a.ricevutoIl ? 'dal sito, ' + escapeHtml(fmtData(a.ricevutoIl)) : ''}${a.dimensione ? ' · ' + Math.max(1, Math.round(a.dimensione / 1024)) + ' KB' : ''}</span></div>`).join('')}</div>`;
}
/* Impostazioni → Accesso esterno: interruttore e indirizzo da dare a chi fa il sito. */
function cardRichiesteSito() {
  const c = richiesteSitoConfig();
  const base = (typeof PORTALE_BASE_CACHE !== 'undefined' && PORTALE_BASE_CACHE && PORTALE_BASE_CACHE.url) ? String(PORTALE_BASE_CACHE.url).replace(/\/+$/, '') : '';
  return `<div class="card"><div class="section-title">Richieste di preventivo dal sito</div>
    <div class="helptext" style="margin-bottom:10px;">Il modulo «Richiedi un preventivo» del sito dello studio manda qui la richiesta (con fino a 3 documenti): diventa un prospect con origine «Sito web», con i documenti allegati e una bozza di risposta in «Mail da inviare».</div>
    <label class="checkline"><input type="checkbox" data-action="sito-richieste-toggle" ${c.attivo ? 'checked' : ''}> <b>Ricevi le richieste di preventivo dal sito</b></label>
    <label class="checkline" style="margin-top:6px;"><input type="checkbox" data-action="sito-richieste-risposta" ${c.rispostaAutomatica !== false ? 'checked' : ''}> Prepara una bozza di risposta per ogni richiesta</label>
    <div class="helptext" style="margin-top:10px;">Indirizzo da dare a chi fa il sito: <code>${escapeHtml((base || 'https://<indirizzo pubblico dello studio>') + '/api/sito-richiesta-preventivo')}</code>. Serve l'accesso esterno attivo (lo stesso del portale clienti).</div>
  </div>`;
}
