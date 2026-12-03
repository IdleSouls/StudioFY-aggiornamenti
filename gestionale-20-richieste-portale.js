/* ============================================================================================
   RICHIESTE DI DOCUMENTI NEL PORTALE (richiesta Matteo: il portale è il fulcro di Studiofy).
   Lo studio chiede un documento al cliente SENZA passare dalla mail: la richiesta compare nella schermata
   "Da fare" del portale, il cliente carica il file dal telefono (foto o PDF) e lo studio lo controlla.
   Stato nello stesso elenco delle richieste via mail (STATE.richiesteDocumenti[]), distinte da canale:'portale',
   così il badge, il controllo ("adeguato" = archiviato, "non adeguato" = il cliente lo vede e ricarica) e il
   riquadro "A che punto siamo" funzionano senza duplicare nulla:
   { id, clienteId, tipo, periodo, titolo, nota, scadenza, canale:'portale', inviataIl, operatore, stato,
     risposte: [{ id, da, data, controllata, allegati: [{ id, nome, dimensione, esito, percorso }] }] }
   Il file viene scritto su disco da server.js (cartella del cliente, "Documenti/<anno>/Dal cliente") PRIMA di
   registrarlo qui: questo modulo non tocca mai il disco.
   ============================================================================================ */
const MAX_FILE_PER_RICHIESTA_PORTALE = 12;
const GIORNI_RICHIESTE_CHIUSE_VISIBILI = 30;
const ESTENSIONI_RICHIESTE_PORTALE = ['pdf', 'jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'xls', 'xlsx', 'csv', 'doc', 'docx', 'odt', 'ods', 'txt', 'xml', 'p7m'];

function estensioneRichiestaPortaleAmmessa(nomeFile) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(nomeFile || ''));
  return !!m && ESTENSIONI_RICHIESTE_PORTALE.includes(m[1].toLowerCase());
}

/* Lo studio crea la richiesta. Torna la richiesta, o null se il cliente non esiste. */
function creaRichiestaPortale(d) {
  d = d || {};
  const cl = clienteById(d.clienteId); if (!cl) return null;
  const t = tipoRichiestaDoc(d.tipo || 'altro');
  const periodo = String(d.periodo || '').trim();
  const titolo = String(d.titolo || '').trim() || (t.nome + (periodo ? ' - ' + periodo : ''));
  const r = {
    id: uid('rd'), clienteId: cl.id, tipo: t.chiave, periodo, titolo, nota: String(d.nota || '').trim().slice(0, 600),
    scadenza: d.scadenza || null, canale: 'portale', a: 'Portale clienti', oggetto: titolo,
    inviataIl: new Date().toISOString(), operatore: operatoreCorrente() || '', stato: 'in_attesa', risposte: [],
  };
  richiesteDoc().push(r);
  salvaStato();
  return r;
}

/* Elenco per il portale: richieste aperte + quelle chiuse da poco (così il cliente vede "ricevuto ✓"). Mai id interni delle
   cartelle o percorsi sul disco: solo id richiesta/file opachi e lo stato. */
function vistaRichiestePortale(cliente) {
  const oggi = oggiISO();
  return richiesteDoc().filter(r => r.clienteId === cliente.id && r.canale === 'portale').filter(r => {
    if (r.stato === 'in_attesa') return true;
    if (r.stato === 'soddisfatta' && r.chiusaIl) return giorniTra(String(r.chiusaIl).slice(0, 10), oggi) <= GIORNI_RICHIESTE_CHIUSE_VISIBILI;
    return false;
  }).sort((a, b) => (a.stato === b.stato ? String(a.scadenza || '9999').localeCompare(String(b.scadenza || '9999')) : (a.stato === 'in_attesa' ? -1 : 1))).map(r => ({
    id: r.id, titolo: r.titolo || tipoRichiestaDoc(r.tipo).nome, nota: r.nota || '', scadenza: r.scadenza || null, stato: r.stato,
    inviataIl: String(r.inviataIl || '').slice(0, 10), chiusaIl: r.chiusaIl ? String(r.chiusaIl).slice(0, 10) : null,
    file: (r.risposte || []).reduce((acc, x) => acc.concat((x.allegati || []).map(a => ({ id: a.id, nome: a.nome, data: String(x.data || '').slice(0, 10), esito: a.esito || null }))), []),
  }));
}

/* Il cliente (token del portale) carica un file su una sua richiesta. fileInfo = { percorso, nomeFile, dimensione } già scritto
   su disco da server.js. Torna { ok:true, richiesta } oppure { errore } (messaggio mostrabile al cliente), null se il token non vale. */
function aggiungiCaricamentoRichiestaPortaleClienteEsterno(token, richiestaId, fileInfo) {
  if (!token || !richiestaId) return null;
  const trovato = trovaAccessoPortale(token);
  if (!trovato || !accessoPortalePuoVedere(trovato.accesso, 'documenti')) return null;
  const r = richiestaDocById(richiestaId);
  if (!r || r.clienteId !== trovato.cliente.id || r.canale !== 'portale') return { errore: 'Richiesta non trovata.' };
  if (r.stato !== 'in_attesa') return { errore: 'Questa richiesta è già stata chiusa dallo studio.' };
  if (!fileInfo || !fileInfo.percorso) return { errore: 'File non valido.' };
  const gia = (r.risposte || []).reduce((n, x) => n + (x.allegati || []).length, 0);
  if (gia >= MAX_FILE_PER_RICHIESTA_PORTALE) return { errore: 'Hai già caricato molti file per questa richiesta: scrivi allo studio dalla sezione Comunicazioni.' };
  r.risposte = r.risposte || [];
  r.risposte.push({
    id: uid('rsp'), da: trovato.accesso.nome || trovato.cliente.ragioneSociale || 'Cliente', daIndirizzo: '', data: new Date().toISOString(), anteprima: '', controllata: false,
    allegati: [{ id: uid('att'), nome: fileInfo.nomeFile, tipo: '', dimensione: fileInfo.dimensione || 0, esito: null, percorso: fileInfo.percorso }],
  });
  salvaStato();
  return { ok: true, richiesta: r };
}

/* ---- Lato studio: nuova richiesta nel portale ---- */
function modalNuovaRichiestaPortale(preset) {
  preset = preset || {};
  const clienti = STATE.clienti.filter(c => c.stato !== 'cessato').slice().sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale));
  const tipo = tipoRichiestaDoc(preset.tipo || 'estratto_conto');
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop"><div class="modal" style="max-width:560px;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;"><div><h2>Chiedi un documento nel portale</h2>
      <div class="modal-sub">Compare nella schermata «Da fare» del cliente. Il file lo carica lui dal telefono e tu lo controlli qui.</div></div><button class="icon-x" data-action="chiudi-modal">×</button></div>
    <div class="field"><label>Cliente</label><select id="rpCliente"><option value="">— scegli —</option>${clienti.map(c => `<option value="${c.id}" ${c.id === preset.clienteId ? 'selected' : ''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}</select></div>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <div class="field"><label>Documento</label><select id="rpTipo">${TIPI_RICHIESTA_DOC.map(t => `<option value="${t.chiave}" ${t.chiave === tipo.chiave ? 'selected' : ''}>${escapeHtml(t.nome)}</option>`).join('')}</select></div>
      <div class="field"><label>Periodo / dettaglio</label><input type="text" id="rpPeriodo" value="${escapeHtml(preset.periodo || '')}" placeholder="es. ottobre 2026"></div>
    </div>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <div class="field"><label>Titolo <span style="font-weight:400;color:var(--text-mut);">(facoltativo)</span></label><input type="text" id="rpTitolo" value="${escapeHtml(preset.titolo || '')}"></div>
      <div class="field"><label>Entro il <span style="font-weight:400;color:var(--text-mut);">(facoltativo)</span></label><input type="date" id="rpScadenza" value="${escapeHtml(preset.scadenza || '')}"></div>
    </div>
    <div class="field"><label>Nota per il cliente <span style="font-weight:400;color:var(--text-mut);">(facoltativa)</span></label><textarea id="rpNota" rows="3" maxlength="600" placeholder="es. Basta il PDF scaricato dall'home banking">${escapeHtml(preset.nota || '')}</textarea></div>
    <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" data-action="rp-crea">Chiedi nel portale</button></div>
  </div></div>`;
}
function leggiFormRichiestaPortale() {
  const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
  return { clienteId: v('rpCliente'), tipo: v('rpTipo'), periodo: v('rpPeriodo'), titolo: v('rpTitolo'), scadenza: v('rpScadenza'), nota: v('rpNota') };
}
function salvaRichiestaPortaleDaForm() {
  const d = leggiFormRichiestaPortale();
  if (!d.clienteId) { toast('Scegli il cliente.', true); return null; }
  const r = creaRichiestaPortale(d);
  if (!r) { toast('Cliente non trovato.', true); return null; }
  chiudiModal(); render();
  toast('Richiesta messa nel portale di ' + nomeCliente(d.clienteId) + '.');
  return r;
}
