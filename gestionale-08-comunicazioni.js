'use strict';
/* -------------------- RENDER: COMUNICAZIONI -------------------- */
const CATEGORIE_COMUNICAZIONE = ['Scadenza fiscale', 'Novità legislativa', 'Amministrativa', 'Documento disponibile', 'Raccolta documentale', 'Altro'];
const STATI_COMUNICAZIONE = ['Bozza', 'Programmata', 'Inviata'];
const FREQUENZE_RICORRENZA = ['Mensile', 'Trimestrale', 'Annuale'];
// Task #124 (Matteo: "mettiamo un filtro per vedere le comunicazioni: solo le aperte, solo le
// chiuse, tutte, solo quelle dal cliente, solo raccolta documentale ecc ecc."): chiusura filtra su
// archiviataPortale (vedi comArchiviataBadge/case 'com-archivia-portale' più sotto - "chiusa" per lo
// studio equivale a "tolta dalla vista principale del portale cliente"), non sullo "stato" che
// governa invece il ciclo di vita proprio della comunicazione (Bozza/Programmata/Inviata).
let COM_FILTRO = { cliente: 'Tutti', stato: 'Tutti', categoria: 'Tutte', direzione: 'Tutte', chiusura: 'Tutte' };
let COM_GRUPPI_EXPANDED = new Set();

/* categoria "vera" di una comunicazione, con fallback per record salvati prima della rinomina
   del campo tipo -> categoria (non serve una migrazione: il vecchio valore resta comunque
   leggibile invece di sparire). */
function categoriaComunicazione(c) { return c.categoria || c.tipo || 'Altro'; }

/* Widget "Destinatari" condiviso tra il modal di invio singolo e quello dei modelli ricorrenti.
   prefix distingue gli id nei due modal (non sono mai aperti insieme, ma restiamo puliti). */
function destinatariFieldsHtml(prefix, modo, clienteIdSingolo, clienteIdsMulti) {
  modo = modo || 'singolo';
  const attivi = STATE.clienti.filter(c => clienteAttivo(c)).sort((a,b)=>a.ragioneSociale.localeCompare(b.ragioneSociale));
  return `
    <div class="field full" style="grid-column:1/-1;">
      <label>Destinatari</label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 8px;">
        <label class="dest-chip ${modo==='singolo'?'attiva':''}"><input type="radio" name="${prefix}DestModo" value="singolo" data-action="${prefix}-dest-modo" ${modo==='singolo'?'checked':''}> Un cliente</label>
        <label class="dest-chip ${modo==='tutti'?'attiva':''}"><input type="radio" name="${prefix}DestModo" value="tutti" data-action="${prefix}-dest-modo" ${modo==='tutti'?'checked':''}> Tutti i clienti attivi (${attivi.length})</label>
        <label class="dest-chip ${modo==='multi'?'attiva':''}"><input type="radio" name="${prefix}DestModo" value="multi" data-action="${prefix}-dest-modo" ${modo==='multi'?'checked':''}> Più clienti (seleziona)</label>
      </div>
      <div id="${prefix}DestSingoloWrap" style="${modo==='singolo'?'':'display:none;'}">
        <select id="${prefix}DestSingolo">${attivi.map(c=>`<option value="${c.id}" ${clienteIdSingolo===c.id?'selected':''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}</select>
      </div>
      <div id="${prefix}DestMultiWrap" style="${modo==='multi'?'':'display:none;'}max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;padding:8px;">
        ${attivi.map(c=>`<label class="checkline"><input type="checkbox" data-multi-cliente="${prefix}" value="${c.id}" ${(clienteIdsMulti||[]).includes(c.id)?'checked':''}> ${escapeHtml(c.ragioneSociale)}</label>`).join('')}
      </div>
    </div>`;
}
function leggiDestinatari(prefix) {
  const radioChecked = document.querySelector(`input[name="${prefix}DestModo"]:checked`);
  const modo = radioChecked ? radioChecked.value : 'singolo';
  if (modo === 'tutti') return { modo, clienteIds: STATE.clienti.filter(c=>clienteAttivo(c)).map(c=>c.id) };
  if (modo === 'multi') return { modo, clienteIds: Array.from(document.querySelectorAll(`[data-multi-cliente="${prefix}"]:checked`)).map(cb=>cb.value) };
  const el = document.getElementById(`${prefix}DestSingolo`);
  return { modo, clienteIds: (el && el.value) ? [el.value] : [] };
}

/* Raggruppa le comunicazioni con lo stesso gruppoId (invii broadcast a più clienti) in un'unica
   riga "N destinatari" — la lista resta leggibile anche quando una circolare va a 24 clienti. */
function raggruppaComunicazioni(lista) {
  const gruppi = new Map();
  const righe = [];
  for (const c of lista) {
    if (c.gruppoId) {
      if (!gruppi.has(c.gruppoId)) { const voce = { tipo:'gruppo', gruppoId: c.gruppoId, righe: [], rappresentante: c }; gruppi.set(c.gruppoId, voce); righe.push(voce); }
      gruppi.get(c.gruppoId).righe.push(c);
    } else {
      righe.push({ tipo:'singola', c });
    }
  }
  return righe.sort((a,b) => {
    const da = (a.tipo==='gruppo'?a.rappresentante:a.c).data || '';
    const db = (b.tipo==='gruppo'?b.rappresentante:b.c).data || '';
    return db.localeCompare(da);
  });
}

// Task #124 (Matteo: "lato studio quando arriva una comunicazione da un cliente non si vede nessuna
// notifica sul tab, mettila"): messaggi del cliente, o thread la cui ultima risposta è del cliente,
// non ancora aperti dallo studio (vistaStudio false) - stessa condizione già usata per il banner
// rosso in cima alla vista Comunicazioni, ora estratta a funzione a sé per poterla riusare anche
// per il pallino nella nav laterale (renderNav).
function comunicazioniDaLeggereConteggio() {
  return STATE.comunicazioni.filter(c => {
    const ultima = (c.risposte || []).length ? c.risposte[c.risposte.length - 1].autore : null;
    return (c.direzione === 'cliente' || ultima === 'cliente') && c.vistaStudio === false;
  }).length;
}
function renderComunicazioni() {
  // Ordine: prima per data (giorno), poi per momento di creazione preciso a parità di giorno (vedi
  // commento su aggiungiComunicazione) - comunicazioni senza creataIl (dati demo/vecchi) restano in
  // fondo al loro giorno, comportamento invariato per loro.
  const lista = STATE.comunicazioni.slice().sort((a,b) => (b.data||'').localeCompare(a.data||'') || (b.creataIl||'').localeCompare(a.creataIl||''));
  let filtrata = lista;
  if (COM_FILTRO.cliente !== 'Tutti') filtrata = filtrata.filter(c => c.clienteId === COM_FILTRO.cliente);
  if (COM_FILTRO.stato !== 'Tutti') filtrata = filtrata.filter(c => c.stato === COM_FILTRO.stato);
  if (COM_FILTRO.categoria !== 'Tutte') filtrata = filtrata.filter(c => categoriaComunicazione(c) === COM_FILTRO.categoria);
  if (COM_FILTRO.direzione === 'Dal cliente') filtrata = filtrata.filter(c => c.direzione === 'cliente');
  else if (COM_FILTRO.direzione === 'Dallo studio') filtrata = filtrata.filter(c => c.direzione !== 'cliente');
  if (COM_FILTRO.chiusura === 'Aperte') filtrata = filtrata.filter(c => !c.archiviataPortale);
  else if (COM_FILTRO.chiusura === 'Chiuse') filtrata = filtrata.filter(c => c.archiviataPortale);

  const avvisoDaLeggere = comunicazioniDaLeggereConteggio() ? `<div class="portal-banner" style="background:var(--rosso-bg);color:var(--rosso);border-color:var(--rosso);"><strong>${comunicazioniDaLeggereConteggio()}</strong> ${comunicazioniDaLeggereConteggio() === 1 ? 'messaggio dal portale cliente da leggere' : 'messaggi dal portale cliente da leggere'} — clicca sull'oggetto o su "Thread" per aprirli.</div>` : '';

  const toolbar = `<div class="toolbar" style="margin-top:16px;">
    <div class="field"><label>Cliente</label><select data-action="com-filtro-cliente">
      <option value="Tutti" ${COM_FILTRO.cliente==='Tutti'?'selected':''}>Tutti</option>
      ${STATE.clienti.slice().sort((a,b)=>a.ragioneSociale.localeCompare(b.ragioneSociale)).map(c=>`<option value="${c.id}" ${COM_FILTRO.cliente===c.id?'selected':''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}
    </select></div>
    <div class="field"><label>Stato</label><select data-action="com-filtro-stato">
      <option value="Tutti" ${COM_FILTRO.stato==='Tutti'?'selected':''}>Tutti</option>
      ${STATI_COMUNICAZIONE.map(s=>`<option ${COM_FILTRO.stato===s?'selected':''}>${s}</option>`).join('')}
    </select></div>
    <div class="field"><label>Categoria</label><select data-action="com-filtro-categoria">
      <option value="Tutte" ${COM_FILTRO.categoria==='Tutte'?'selected':''}>Tutte</option>
      ${CATEGORIE_COMUNICAZIONE.map(cat=>`<option ${COM_FILTRO.categoria===cat?'selected':''}>${escapeHtml(cat)}</option>`).join('')}
    </select></div>
    <div class="field"><label>Direzione</label><select data-action="com-filtro-direzione">
      ${['Tutte','Dal cliente','Dallo studio'].map(v=>`<option ${COM_FILTRO.direzione===v?'selected':''}>${v}</option>`).join('')}
    </select></div>
    <div class="field"><label>Portale cliente</label><select data-action="com-filtro-chiusura">
      ${['Tutte','Aperte','Chiuse'].map(v=>`<option ${COM_FILTRO.chiusura===v?'selected':''}>${v}</option>`).join('')}
    </select></div>
    <div class="field" style="margin-left:auto;"><label>&nbsp;</label><button class="btn primary" data-action="nuova-comunicazione">+ Nuova comunicazione</button></div>
  </div>`;

  const ricorrenti = renderBozzeMail() + renderRichiesteDocumenti() + renderComunicazioniRicorrenti();

  if (STATE.clienti.length === 0) {
    return `<div class="card"><div class="empty"><div class="big">Aggiungi prima un cliente</div>Le comunicazioni sono sempre legate a un'anagrafica cliente.</div></div>`;
  }
  if (lista.length === 0) {
    return ricorrenti + toolbar + `<div class="card"><div class="empty"><div class="big">Nessuna comunicazione pubblicata</div>Le comunicazioni che crei qui appaiono nel portale del cliente al posto dell'email — a un cliente solo, a più clienti insieme, o ricorrenti.</div></div>`;
  }
  if (filtrata.length === 0) {
    return avvisoDaLeggere + ricorrenti + toolbar + `<div class="card"><div class="empty">Nessuna comunicazione corrisponde ai filtri.</div></div>`;
  }

  const rigaSingola = (c) => {
    const dalCliente = c.direzione === 'cliente';
    const nUltimaRisposta = (c.risposte || []).length ? (c.risposte[c.risposte.length - 1].autore) : null;
    const daLeggere = (dalCliente || nUltimaRisposta === 'cliente') && c.vistaStudio === false;
    // Task #124 (Matteo: "cliccando sulla comunicazione si apra una finestra dedicata... senza
    // dover premere il tasto thread"): data-action anche sulla <tr> intera, non solo sull'oggetto -
    // i controlli interattivi dentro la riga (select stato, bottoni, link allegato) hanno un loro
    // data-action più vicino al click, quindi il closest('[data-action]') di onClickDelegato li
    // intercetta per primo e non arriva mai a quello della riga: nessun conflitto.
    return `<tr class="${daLeggere ? 'non-letta' : ''}" style="cursor:pointer;" data-action="com-apri-thread" data-id="${c.id}">
    <td style="white-space:nowrap;">${daLeggere ? '<span class="puntino-rosso" title="Da leggere"></span> ' : ''}${fmtData(c.data)}</td>
    <td>${escapeHtml(nomeCliente(c.clienteId))}</td>
    <td><span class="badge info">${escapeHtml(categoriaComunicazione(c))}</span>${dalCliente ? ' <span class="badge" style="background:var(--viola-bg);color:var(--viola);">Dal cliente</span>' : ''}${dalCliente && c.richiestaChiusa ? ' <span class="badge" style="background:var(--verde-bg);color:var(--verde);">Richiesta chiusa</span>' : ''}${c.archiviataPortale ? ' <span class="badge" title="Non compare più nella lista principale del portale cliente">📥 Archiviata</span>' : ''}${c.visibilePortale===false?' <span class="badge">solo interno</span>':''}</td>
    <td><span style="cursor:pointer;" data-action="com-apri-thread" data-id="${c.id}" title="Apri il thread">${escapeHtml(c.oggetto)}${c.filePercorso ? ` <a href="${linkScaricaFileReale(c.filePercorso)}" target="_blank" title="Apri l'allegato" onclick="event.stopPropagation()">📎</a>` : ''}${(c.risposte||[]).length ? ` <span class="badge">${c.risposte.length} risp.</span>` : ''}</span></td>
    <td><select data-action="com-cambia-stato" data-id="${c.id}">${STATI_COMUNICAZIONE.map(s=>`<option ${c.stato===s?'selected':''}>${s}</option>`).join('')}</select></td>
    <td><button class="btn small" data-action="com-apri-thread" data-id="${c.id}">Thread</button> <button class="btn small danger" data-action="elimina-comunicazione" data-id="${c.id}">Elimina</button></td>
  </tr>`;
  };

  const rigaGruppo = (g) => {
    const rap = g.rappresentante;
    const expanded = COM_GRUPPI_EXPANDED.has(g.gruppoId);
    const dettaglio = expanded ? `<tr><td colspan="6" style="background:var(--blu-light);"><div class="helptext" style="padding:4px 0;">Destinatari: ${g.righe.map(r=>escapeHtml(nomeCliente(r.clienteId))).join(', ')}</div></td></tr>` : '';
    return `<tr>
      <td style="white-space:nowrap;">${fmtData(rap.data)}</td>
      <td><span class="badge viola">📢 ${g.righe.length} destinatari</span> <span data-action="com-toggle-gruppo" data-id="${g.gruppoId}" style="cursor:pointer;">${expanded?'▾':'▸'}</span></td>
      <td><span class="badge info">${escapeHtml(categoriaComunicazione(rap))}</span></td>
      <td>${escapeHtml(rap.oggetto)}</td>
      <td><select data-action="com-cambia-stato-gruppo" data-id="${g.gruppoId}">${STATI_COMUNICAZIONE.map(s=>`<option ${rap.stato===s?'selected':''}>${s}</option>`).join('')}</select></td>
      <td><button class="btn small danger" data-action="elimina-comunicazione-gruppo" data-id="${g.gruppoId}">Elimina</button></td>
    </tr>${dettaglio}`;
  };

  const gruppi = raggruppaComunicazioni(filtrata);
  const pag = paginaLista('comunicazioni', gruppi);
  const righe = pag.pagina.map(v => v.tipo==='gruppo' ? rigaGruppo(v) : rigaSingola(v.c)).join('');

  return avvisoDaLeggere + ricorrenti + toolbar + `<div class="card" style="padding:0;overflow-x:auto;">
    <table class="compact"><thead><tr><th>Data</th><th>Cliente</th><th>Categoria</th><th>Oggetto</th><th>Stato</th><th></th></tr></thead>
    <tbody>${righe}</tbody></table>
  </div>` + controlliPaginazione(pag);
}

function modalComunicazione(presetClienteId) {
  if (STATE.clienti.length === 0) { toast('Aggiungi prima almeno un cliente.'); return; }
  const attivi0 = STATE.clienti.filter(c => clienteAttivo(c));
  const presetValido = presetClienteId && attivi0.find(c => c.id === presetClienteId) ? presetClienteId : null;
  const sezioneFileCom = HTTP_SYNC_ATTIVO
    ? `<div class="field full" style="grid-column:1/-1;"><label>Allegato (opzionale)</label><input type="file" id="cFile">
      </div>`
    : `<div class="field full" style="grid-column:1/-1;"><div class="helptext">Allegati non disponibili: server locale non attivo.</div></div>`;
  // Task #105: se la comunicazione va a UN solo cliente, permette di segnalare che riguarda un
  // F24 da pagare — l'F24 (con l'eventuale allegato) viene così registrato automaticamente anche
  // nella sezione F24 di quel cliente, oltre a comparire nel portale. Non ha senso su un invio
  // broadcast (l'importo è per definizione specifico di un cliente), quindi il blocco viene
  // mostrato/nascosto in base al modo destinatari (vedi case 'c-dest-modo').
  const sezioneF24Com = `<div class="field full" id="cF24Wrap" style="grid-column:1/-1;">
      <label class="checkline top"><input type="checkbox" id="cIsF24" data-action="c-f24-toggle"> Riguarda un F24 da pagare — registralo anche nella sezione F24 del cliente</label>
      <div id="cF24Campi" class="grid2" style="display:none;margin-top:8px;">
        <div class="field"><label>Tipo F24</label><select id="cF24Tipo">${TIPI_F24.map(t=>`<option>${t}</option>`).join('')}</select></div>
        <div class="field"><label>Importo (€) *</label><input type="number" step="0.01" id="cF24Importo" placeholder="0.00"></div>
      </div>
    </div>`;
  // Task #142: solo per categoria "Raccolta documentale" - indica in QUALE categoria di Documenti
  // andrà catalogato l'allegato che il cliente manderà in risposta (usata poi da "Salva in
  // Documenti" nel thread). Nascosta di default, mostrata da 'c-categoria-change'.
  const sezioneRaccoltaDoc = `<div class="field full" id="cRaccoltaDocWrap" style="grid-column:1/-1;display:none;">
      <label>Categoria del documento richiesto</label>
      <select id="cCategoriaDocRichiesta">${CATEGORIE_DOCUMENTO.map(c=>`<option>${c}</option>`).join('')}</select>
    </div>`;
  const html = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:560px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>Nuova comunicazione</h2><div class="modal-sub">Viene pubblicata nel portale del cliente (non è un invio email). Puoi mandarla a un cliente solo o a più insieme.</div></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      <form id="formComunicazione" onsubmit="return false;">
        <div class="grid2">
          ${destinatariFieldsHtml('c', 'singolo', presetValido, [])}
          <div class="field"><label>Data *</label><input type="date" id="cData" value="${oggiISO()}" required></div>
          <div class="field"><label>Categoria</label><select id="cCategoria" data-action="c-categoria-change">${CATEGORIE_COMUNICAZIONE.map(t=>`<option>${t}</option>`).join('')}</select></div>
          <div class="field"><label>Stato</label><select id="cStato">${STATI_COMUNICAZIONE.map(s=>`<option ${s==='Inviata'?'selected':''}>${s}</option>`).join('')}</select></div>
          <div class="field"><label>&nbsp;</label><label class="checkline"><input type="checkbox" id="cVisibilePortale" checked> Visibile nel portale cliente</label><label class="checkline" style="margin-top:4px;"><input type="checkbox" id="cRichiedeConferma"> Chiedi conferma di lettura</label></div>
          <div class="field full" style="grid-column:1/-1;"><label>Oggetto *</label><input id="cOggetto" required placeholder="es. Promemoria scadenza IVA settembre"></div>
          <div class="field full" style="grid-column:1/-1;"><label>Testo del messaggio</label><textarea id="cCorpo" style="width:100%;min-height:70px;" placeholder="Il testo che vedrà il cliente nel portale — indica quali documenti servono"></textarea></div>
          ${sezioneRaccoltaDoc}
          <div class="field full" style="grid-column:1/-1;"><label>Note interne (non visibili al cliente)</label><textarea id="cNote" style="width:100%;min-height:45px;"></textarea></div>
          ${sezioneFileCom}
          ${sezioneF24Com}
        </div>
      </form>
      <div class="modal-actions">
        <button class="btn" data-action="chiudi-modal">Annulla</button>
        <button class="btn primary" data-action="salva-comunicazione">Salva</button>
      </div>
    </div>
  </div>`;
  document.getElementById('modalRoot').innerHTML = html;
}

/* Thread di una comunicazione (task #88): mostra il messaggio originale, il contesto (se legato a
   una scadenza), tutte le risposte in ordine cronologico e un campo per risponderne una nuova.
   Aprirlo segna il thread come letto dallo studio (aggiornaStato più sotto lo fa comunque anche
   senza rispondere, altrimenti il badge "Da leggere" resterebbe acceso per sempre su un messaggio
   che Matteo ha letto ma a cui non ha ancora risposto). */
let COM_SALVA_DOC_RISP_ID = null; // id della risposta per cui è aperto il mini-form categoria/Salva
function modalThreadComunicazione(id) {
  const c = STATE.comunicazioni.find(x => x.id === id);
  if (!c) return;
  if (c.vistaStudio === false) { c.vistaStudio = true; salvaStato(); }
  const risposte = (c.risposte || []);
  const righeRisposte = risposte.length
    ? risposte.map(r => {
        // Task Matteo: "quando ti dicevo che vorrei categorizzare i documenti intendevo questo" -
        // il bottone non salva più subito indovinando la categoria, apre un mini-form con il
        // selettore (precompilato con la categoria richiesta dalla comunicazione, se c'è) e un
        // bottone di conferma esplicito - resta dentro lo stesso modale thread, niente sotto-modale.
        const formSalvaDoc = COM_SALVA_DOC_RISP_ID === r.id
          ? `<div style="margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;background:var(--bg);border-radius:8px;padding:8px;">
              <select id="salvaDocCategoria" style="border:1px solid var(--border);border-radius:6px;padding:5px 8px;font-size:12.5px;">
                ${CATEGORIE_DOCUMENTO.map(cat => `<option value="${escapeHtml(cat)}" ${(c.categoriaDocumentoRichiesta || 'Altro') === cat ? 'selected' : ''}>${escapeHtml(cat)}</option>`).join('')}
              </select>
              <button class="btn small primary" data-action="conferma-salva-risposta-doc" data-com="${c.id}" data-risp="${r.id}">Salva</button>
              <button class="btn small ghost" data-action="annulla-salva-risposta-doc">Annulla</button>
            </div>`
          : `<button class="btn small ghost" data-action="apri-salva-risposta-doc" data-com="${c.id}" data-risp="${r.id}">📁 Salva in Documenti${c.categoriaDocumentoRichiesta ? ' (' + escapeHtml(c.categoriaDocumentoRichiesta) + ')' : ''}</button>`;
        return `<div class="subtask-row" style="align-items:flex-start;">
        <div style="flex:1;">
          <div style="font-size:10.5px;font-weight:700;color:var(--text-mut);text-transform:uppercase;margin-bottom:2px;">${r.autore === 'studio' ? (r.operatore ? escapeHtml(r.operatore) : 'Studio') : escapeHtml(nomeCliente(c.clienteId))} · ${fmtData(r.data)}</div>
          <div style="font-size:12.5px;white-space:pre-wrap;line-height:1.4;">${escapeHtml(r.testo)}</div>
          ${r.filePercorso ? `<div style="margin-top:3px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <a href="${linkScaricaFileReale(r.filePercorso)}" target="_blank">📎 ${escapeHtml(r.fileNome||'Allegato')}</a>
            ${r.salvatoComeDocumento
              ? `<span class="badge" style="background:var(--verde-bg);color:var(--verde);">✓ Salvato in Documenti</span>`
              : formSalvaDoc}
          </div>` : ''}
        </div>
      </div>`;
      }).join('')
    : `<div class="helptext" style="padding:4px 0;">Nessuna risposta ancora.</div>`;
  const contestoScad = c.scadenzaRif
    ? `<div class="helptext" style="margin-bottom:10px;">📎 Riferita alla scadenza: <strong>${escapeHtml(c.scadenzaRif.nome)}</strong> (entro il ${fmtData(c.scadenzaRif.data)})</div>`
    : '';
  // Task #140: solo le richieste ARRIVATE dal cliente si possono chiudere/riaprire (una comunicazione
  // scritta dallo studio ha già lo stato Bozza/Programmata/Inviata per gestire il proprio ciclo di
  // vita — qui serve invece segnalare "risolta" una domanda/richiesta del cliente, che altrimenti
  // non ha mai un punto di arrivo visibile).
  const azioneChiusura = c.direzione === 'cliente'
    ? (c.richiestaChiusa
        ? `<button class="btn small" data-action="com-riapri-richiesta" data-id="${c.id}">↺ Riapri richiesta</button>`
        : `<button class="btn small" data-action="com-chiudi-richiesta" data-id="${c.id}">✓ Chiudi richiesta</button>`)
    : '';
  // Task #124 (Matteo: "dobbiamo avere la possibilità di segnare come chiusa una comunicazione così
  // il portale del cliente resta pulito"): a differenza di richiestaChiusa sopra (solo le richieste
  // del cliente, segna "risolta"), questa vale per QUALSIASI comunicazione e agisce su
  // archiviataPortale - il campo che già determina se il cliente la vede nella lista principale del
  // suo portale o nella sezione "Archiviate" ripiegata (vedi datiPortaleCliente/comClienteArchiviate),
  // finora impostabile solo indirettamente e mai da qui.
  const azioneArchiviazione = c.archiviataPortale
    ? `<button class="btn small" data-action="com-riporta-portale" data-id="${c.id}">↺ Riporta nella lista principale del portale</button>`
    : `<button class="btn small" data-action="com-archivia-portale" data-id="${c.id}">📥 Chiudi (archivia dal portale cliente)</button>`;
  const html = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:540px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>${escapeHtml(c.oggetto)}</h2><div class="modal-sub">${escapeHtml(nomeCliente(c.clienteId))} · ${fmtData(c.data)}${c.direzione === 'cliente' ? ' · <span class="badge" style="background:var(--viola-bg);color:var(--viola);">Dal cliente</span>' : ''}${c.richiestaChiusa ? ' · <span class="badge" style="background:var(--verde-bg);color:var(--verde);">Richiesta chiusa</span>' : ''}${c.archiviataPortale ? ' · <span class="badge">Archiviata dal portale</span>' : ''}</div></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      <div style="margin-bottom:10px;display:flex;gap:8px;flex-wrap:wrap;">${azioneChiusura}${azioneArchiviazione}</div>
      ${contestoScad}
      ${c.corpo ? `<div style="font-size:13px;white-space:pre-wrap;margin-bottom:14px;padding:10px 12px;background:var(--bg);border-radius:8px;">${escapeHtml(c.corpo)}</div>` : ''}
      ${c.filePercorso ? `<div class="helptext" style="margin-bottom:10px;"><a href="${linkScaricaFileReale(c.filePercorso)}" target="_blank">📎 ${escapeHtml(c.fileNome||'Allegato')}</a></div>` : ''}
      <div class="section-title" style="font-size:13px;margin:6px 0 8px;">Risposte<span class="cnt">${risposte.length}</span></div>
      <div style="margin-bottom:10px;max-height:260px;overflow-y:auto;">${righeRisposte}</div>
      <div style="display:flex;gap:8px;align-items:flex-start;">
        <textarea id="threadRispostaTesto" placeholder="Scrivi una risposta per il cliente — la vedrà nel suo portale..." style="flex:1;min-height:56px;border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-family:inherit;font-size:12.5px;resize:vertical;"></textarea>
        <button class="btn small primary" data-action="com-rispondi" data-id="${c.id}">Invia</button>
      </div>
    </div>
  </div>`;
  document.getElementById('modalRoot').innerHTML = html;
  render(); // aggiorna subito il badge "Da leggere" nella tabella dietro al modale
}

/* -------------------- COMUNICAZIONI RICORRENTI -------------------- */
/* Elenco unificato degli adempimenti (periodici e annuali) a cui un modello di comunicazione
   ricorrente può essere agganciato, per popolare il <select> del modal con un unico campo
   invece di due select dipendenti. Il valore ha un prefisso "p:"+flag (periodico) o "a:"+chiave
   (annuale) — vedi clientiPerAdempimentoCollegato. */
function adempimentiCollegabili() {
  const periodici = catalogoPeriodici().map(def => ({ valore: 'p:' + def.flag, nome: def.nome, gruppo: 'Scadenze periodiche' }));
  const annuali = catalogoAnnualeAttivo().map(def => ({ valore: 'a:' + def.chiave, nome: def.nome, gruppo: 'Adempimenti annuali' }));
  return periodici.concat(annuali);
}
/* Clienti attivi (non cessati) per cui l'adempimento agganciato a un modello ricorrente risulta
   applicabile OGGI — ricalcolato ad ogni generazione (non una lista congelata alla creazione),
   così la platea si aggiorna da sola quando un cliente viene onboardato/offboardato da
   quell'adempimento, senza che Matteo debba tenere allineata a mano una lista di destinatari. */
function clientiPerAdempimentoCollegato(adempimentoCollegato) {
  if (!adempimentoCollegato) return [];
  const prefisso = adempimentoCollegato.slice(0, 2), valore = adempimentoCollegato.slice(2);
  const attivi = STATE.clienti.filter(c => clienteAttivo(c));
  if (prefisso === 'p:') return attivi.filter(c => flagsAttivi(c)[valore]).map(c => c.id);
  if (prefisso === 'a:') return attivi.filter(c => annualiEffettivi(c).includes(valore)).map(c => c.id);
  return [];
}
function nomeAdempimentoCollegato(adempimentoCollegato) {
  const trovato = adempimentiCollegabili().find(a => a.valore === adempimentoCollegato);
  return trovato ? trovato.nome : adempimentoCollegato;
}
function renderComunicazioniRicorrenti() {
  const lista = STATE.comunicazioniRicorrenti || [];
  const destTxt = (t) => t.adempimentoCollegato
    ? `Automatico: clienti con "${nomeAdempimentoCollegato(t.adempimentoCollegato)}" attivo (${clientiPerAdempimentoCollegato(t.adempimentoCollegato).length})`
    : t.destinatari.modo === 'tutti' ? 'Tutti i clienti attivi'
    : t.destinatari.modo === 'multi' ? `${(t.destinatari.clienteIds||[]).length} clienti selezionati`
    : nomeCliente((t.destinatari.clienteIds||[])[0]);
  const freqTxt = (t) => t.frequenza === 'Mensile' ? `Ogni mese, il giorno ${t.giorno}`
    : t.frequenza === 'Trimestrale' ? `Ogni trimestre (gen/apr/lug/ott), il giorno ${t.giorno}`
    : `Ogni anno, ${t.giorno}/${t.mese}`;
  const righe = lista.map(t => `<div class="cat-tipo ${t.attiva===false?'disattivo':''}" style="padding:10px 14px;">
    <div style="display:flex;align-items:center;gap:10px;">
      <input type="checkbox" data-action="comric-toggle-attiva" data-id="${t.id}" ${t.attiva!==false?'checked':''} title="Attiva">
      <div style="flex:1;">
        <div style="font-weight:700;font-size:13px;">${escapeHtml(t.oggetto)}</div>
        <div class="helptext">${escapeHtml(freqTxt(t))} · ${escapeHtml(destTxt(t))} · <span class="badge info">${escapeHtml(t.categoria)}</span></div>
      </div>
      <button class="btn small" data-action="modifica-comunicazione-ricorrente" data-id="${t.id}">Modifica</button>
      <button class="btn small danger" data-action="elimina-comunicazione-ricorrente" data-id="${t.id}">Elimina</button>
    </div>
  </div>`).join('');
  return `<div class="card">
    <div class="section-title">Comunicazioni ricorrenti <span class="cnt">${lista.length}</span></div>
    ${righe || '<div class="helptext">Nessun modello ricorrente configurato.</div>'}
    <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn small primary" data-action="nuova-comunicazione-ricorrente">+ Nuovo modello ricorrente</button>
      <button class="btn small" data-action="nuovo-modello-770-cf-sostituto" title="Precompila un modello annuale collegato al 770, destinatari automatici">📋 Modello pronto: richiedi CF consulente del lavoro (770)</button>
    </div>
  </div>`;
}

// Il parametro preset permette di aprire il modal già precompilato (solo in creazione, mai in
// modifica) per modelli "pronti all'uso" come quello 770 qui sotto, senza dover ridigitare ogni
// volta oggetto/testo/collegamento adempimento — l'utente vede comunque tutto nel form e può
// correggere prima di salvare, il modello non viene creato finché non preme "Salva".
function modalComunicazioneRicorrente(tId, preset) {
  if (STATE.clienti.length === 0) { toast('Aggiungi prima almeno un cliente.'); return; }
  const editing = !!tId;
  const t = editing ? (STATE.comunicazioniRicorrenti||[]).find(x=>x.id===tId) : Object.assign({
    id: uid('comric'), oggetto: '', corpo: '', categoria: CATEGORIE_COMUNICAZIONE[0],
    destinatari: { modo: 'tutti', clienteIds: [] }, frequenza: 'Mensile', giorno: 5, mese: 1, attiva: true, ultimaGenerazionePeriodo: null,
    adempimentoCollegato: null,
  }, preset || {});
  if (editing && !t) { toast('Modello non trovato.'); return; }
  const gruppiAdempimento = ['Scadenze periodiche', 'Adempimenti annuali'].map(g => {
    const opz = adempimentiCollegabili().filter(a => a.gruppo === g);
    if (!opz.length) return '';
    return `<optgroup label="${g}">${opz.map(a=>`<option value="${a.valore}" ${t.adempimentoCollegato===a.valore?'selected':''}>${escapeHtml(a.nome)}</option>`).join('')}</optgroup>`;
  }).join('');
  const html = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:560px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>${editing?'Modifica modello ricorrente':'Nuovo modello ricorrente'}</h2><div class="modal-sub">Genera automaticamente una nuova comunicazione ad ogni scadenza, senza doverci pensare.</div></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      <form id="formComunicazioneRicorrente" data-id="${t.id}" onsubmit="return false;">
        <div class="grid2">
          <div class="field full" style="grid-column:1/-1;">
            <label>Collega a un adempimento (opzionale)</label>
            <select id="crAdempimento" data-action="cr-adempimento-change">
              <option value="">Nessuno — scegli i destinatari a mano</option>
              ${gruppiAdempimento}
            </select>
          </div>
          <div id="crAdempimentoInfo" class="field full" style="grid-column:1/-1;${t.adempimentoCollegato?'':'display:none;'}">
            <div class="helptext" id="crAdempimentoInfoTxt">${t.adempimentoCollegato ? `Destinatari attuali: ${clientiPerAdempimentoCollegato(t.adempimentoCollegato).length} clienti.` : ''}</div>
          </div>
          <div id="crDestinatariWrap" class="field full" style="grid-column:1/-1;${t.adempimentoCollegato?'display:none;':''}">
            ${destinatariFieldsHtml('cr', t.destinatari.modo, (t.destinatari.modo==='singolo'?(t.destinatari.clienteIds||[])[0]:null), t.destinatari.clienteIds)}
          </div>
          <div class="field"><label>Categoria</label><select id="crCategoria">${CATEGORIE_COMUNICAZIONE.map(c=>`<option ${t.categoria===c?'selected':''}>${c}</option>`).join('')}</select></div>
          <div class="field"><label>&nbsp;</label><label class="checkline"><input type="checkbox" id="crAttiva" ${t.attiva!==false?'checked':''}> Modello attivo</label></div>
          <div class="field"><label>Frequenza</label><select id="crFrequenza">${FREQUENZE_RICORRENZA.map(f=>`<option ${t.frequenza===f?'selected':''}>${f}</option>`).join('')}</select></div>
          <div class="field"><label>Giorno del mese</label><input type="number" min="1" max="28" id="crGiorno" value="${t.giorno||5}"></div>
          <div class="field"><label>Mese (solo se annuale)</label><select id="crMese">${MESI_COMPLETI.map((m,i)=>`<option value="${i+1}" ${(t.mese||1)===i+1?'selected':''}>${m}</option>`).join('')}</select></div>
          <div class="field full" style="grid-column:1/-1;"><label>Oggetto *</label><input id="crOggetto" required value="${escapeHtml(t.oggetto)}" placeholder="es. Rassegna novità fiscali del mese"></div>
          <div class="field full" style="grid-column:1/-1;"><label>Testo del messaggio</label><textarea id="crCorpo" style="width:100%;min-height:70px;">${escapeHtml(t.corpo||'')}</textarea></div>
        </div>
      </form>
      <div class="modal-actions">
        ${editing ? `<button class="btn danger" data-action="elimina-comunicazione-ricorrente" data-id="${t.id}" style="margin-right:auto;">Elimina</button>` : ''}
        <button class="btn" data-action="chiudi-modal">Annulla</button>
        <button class="btn primary" data-action="salva-comunicazione-ricorrente" data-id="${t.id}" data-editing="${editing?'1':'0'}">Salva</button>
      </div>
    </div>
  </div>`;
  document.getElementById('modalRoot').innerHTML = html;
}

/* Vero se, nel periodo corrente (mese/trimestre/anno secondo la frequenza), il giorno soglia
   configurato è già passato oggi. Usata solo alla CREAZIONE di un modello ricorrente: evita che
   crearne uno con soglia già superata nel periodo in corso (es. creato il 20, soglia il 5) lo
   faccia scattare subito per tutti i destinatari — deve aspettare la prossima occorrenza,
   esattamente come se fosse stato creato prima della soglia dei periodi successivi. */
function sogliaRicorrenzaGiaPassata(t, oggi) {
  const d = new Date(oggi + 'T00:00:00');
  const mese = d.getMonth() + 1, giorno = d.getDate();
  const giornoSoglia = Math.min(t.giorno || 1, 28);
  if (t.frequenza === 'Mensile') return giorno >= giornoSoglia;
  if (t.frequenza === 'Trimestrale') return [1,4,7,10].includes(mese) && giorno >= giornoSoglia;
  return mese === (t.mese || 1) && giorno >= giornoSoglia;
}
function aggiungiComunicazioneRicorrente(t) {
  if (!STATE.comunicazioniRicorrenti) STATE.comunicazioniRicorrenti = [];
  const oggi = oggiISO();
  const ultimaGenerazionePeriodo = sogliaRicorrenzaGiaPassata(t, oggi) ? periodoRicorrenza(t.frequenza, oggi) : null;
  STATE.comunicazioniRicorrenti.push(Object.assign({ id: uid('comric'), ultimaGenerazionePeriodo }, t));
  salvaStato();
}
function aggiornaComunicazioneRicorrente(id, patch) {
  const t = (STATE.comunicazioniRicorrenti||[]).find(x => x.id === id);
  if (!t) return;
  Object.assign(t, patch);
  salvaStato();
}
function eliminaComunicazioneRicorrente(id) {
  STATE.comunicazioniRicorrenti = (STATE.comunicazioniRicorrenti||[]).filter(x => x.id !== id);
  salvaStato();
}

/* Calcola in quale "periodo" cade una data, secondo la frequenza del modello — usato per capire
   se la generazione per il periodo corrente è già stata fatta (evita doppioni). */
function periodoRicorrenza(frequenza, dataISO) {
  const d = new Date(dataISO + 'T00:00:00');
  const anno = d.getFullYear(), mese = d.getMonth() + 1;
  if (frequenza === 'Mensile') return `${anno}-${String(mese).padStart(2,'0')}`;
  if (frequenza === 'Trimestrale') return `${anno}-Q${Math.ceil(mese/3)}`;
  return `${anno}`; // Annuale
}
function ricorrenzaDovutaOggi(t, oggi) {
  if (t.attiva === false) return false;
  const d = new Date(oggi + 'T00:00:00');
  const mese = d.getMonth() + 1, giorno = d.getDate();
  const giornoSoglia = Math.min(t.giorno || 1, 28);
  if (t.frequenza === 'Mensile') {
    if (giorno < giornoSoglia) return false;
  } else if (t.frequenza === 'Trimestrale') {
    if (![1,4,7,10].includes(mese)) return false;
    if (giorno < giornoSoglia) return false;
  } else {
    if (mese !== (t.mese || 1)) return false;
    if (giorno < giornoSoglia) return false;
  }
  return t.ultimaGenerazionePeriodo !== periodoRicorrenza(t.frequenza, oggi);
}
/* Chiamata ad ogni avvio dell'app: genera le comunicazioni dovute per i modelli ricorrenti
   attivi. Idempotente — se richiamata più volte nello stesso periodo non duplica nulla, perché
   confronta il periodo corrente con l'ultimo già generato per quel modello. */
function generaComunicazioniRicorrentiDovute() {
  const oggi = oggiISO();
  let generate = 0;
  (STATE.comunicazioniRicorrenti || []).forEach(t => {
    if (!ricorrenzaDovutaOggi(t, oggi)) return;
    let clienteIds = [];
    if (t.adempimentoCollegato) clienteIds = clientiPerAdempimentoCollegato(t.adempimentoCollegato);
    else if (t.destinatari.modo === 'tutti') clienteIds = STATE.clienti.filter(c=>clienteAttivo(c)).map(c=>c.id);
    else clienteIds = (t.destinatari.clienteIds||[]).filter(cid => { const c = clienteById(cid); return c && clienteAttivo(c); });
    if (t.destinatari.modo === 'singolo' && !t.adempimentoCollegato) clienteIds = clienteIds.slice(0,1);
    if (clienteIds.length > 0) {
      const gruppoId = clienteIds.length > 1 ? uid('comgrp') : null;
      clienteIds.forEach(clienteId => {
        aggiungiComunicazione({ clienteId, data: oggi, categoria: t.categoria, stato: 'Inviata', oggetto: t.oggetto, corpo: t.corpo, note: '', visibilePortale: true, gruppoId, generataDaRicorrenteId: t.id });
      });
      generate++;
    }
    t.ultimaGenerazionePeriodo = periodoRicorrenza(t.frequenza, oggi);
  });
  if (generate) salvaStato();
  return generate;
}

/* -------------------- RENDER: DOCUMENTI -------------------- */
/* Task #112: prima erano solo 6 voci pensate più per l'anagrafica societaria che per il flusso
   documentale reale di uno studio (dichiarazioni, F24, buste paga, corrispondenza con gli enti...).
   Ogni documento in STATE.documenti passa SEMPRE da un <select> su questa lista (mai testo libero),
   quindi un documento già salvato ha sempre e solo una di queste categorie - ampliare l'elenco è
   sicuro (nessun valore esistente sparisce, restano tutte le voci precedenti tranne "Bilancio", che
   resta comunque coperta più sotto perché non è stata rimossa, solo riordinata). "Altro" resta
   l'ultima voce, come ripiego per tutto ciò che non rientra altrove. */
const CATEGORIE_DOCUMENTO = ['Anagrafica', 'Visura camerale', 'Atto costitutivo/Statuto', 'Contratto', 'Bilancio', 'Dichiarazione fiscale', 'F24', 'Registro contabile', 'Busta paga', 'Certificazione', 'Corrispondenza Enti', 'Polizza assicurativa', 'Pratiche', 'Verbale / decisione societaria', 'Altro'];
let DOC_FILTRO = { cliente: 'Tutti', categoria: 'Tutti' };

/* Task #120: auto-classificazione documenti — suggerisce una categoria in base a parole chiave nel
   nome file, "imparando" dai documenti già categorizzati dall'utente. Deliberatamente NESSUNA
   struttura dati a parte: STATE.documenti stesso è la memoria di addestramento — ogni documento
   salvato (sia con la categoria suggerita accettata sia con una scelta manualmente) è un esempio
   nome->categoria, quindi anche le "correzioni" dell'utente (cambiare la categoria di un documento
   già salvato, o ignorare il suggerimento e sceglierne un'altra in salvataggio) migliorano da sole i
   suggerimenti futuri al prossimo giro, senza bisogno di tracciarle a parte. */
function suggerisciCategoriaDocumento(nomeFile) {
  const testo = (nomeFile || '').toLowerCase().trim();
  if (testo.length < 3) return null;
  const parole = Array.from(new Set(testo.split(/[^a-zàèéìòù0-9]+/i).filter(p => p.length >= 4)));
  if (!parole.length) return null;
  const punteggi = {}; // categoria -> numero di documenti storici con almeno una parola in comune
  STATE.documenti.forEach(d => {
    if (!d.categoria || !d.nome) return;
    const nomeLower = d.nome.toLowerCase();
    if (parole.some(p => nomeLower.includes(p))) {
      punteggi[d.categoria] = (punteggi[d.categoria] || 0) + 1;
    }
  });
  let migliore = null, punteggioMax = 0;
  Object.keys(punteggi).forEach(cat => {
    if (punteggi[cat] > punteggioMax) { punteggioMax = punteggi[cat]; migliore = cat; }
  });
  // Serve almeno 2 documenti storici concordanti: con un solo precedente il "pattern" sarebbe solo
  // una coincidenza, non ancora un'abitudine consolidata da suggerire con sicurezza.
  return punteggioMax >= 2 ? migliore : null;
}
/* Aggiorna il suggerimento mentre l'utente digita nel campo Nome del modale "Nuovo documento": NON
   chiama render() (distruggerebbe il focus a metà digitazione, stesso principio di
   aggiornaSuggerimentoImportoF24) e non sovrascrive mai una categoria scelta a mano dall'utente in
   QUESTA apertura del modale (tracciata con data-user-set, azzerata ad ogni nuova apertura perché il
   markup del modale viene ricreato da zero). */
function aggiornaSuggerimentoCategoriaDocumento() {
  const campoNome = h('dNome');
  const selCategoria = h('dCategoria');
  const box = h('dCategoriaSuggerimento');
  if (!campoNome || !selCategoria || !box) return;
  const suggerita = suggerisciCategoriaDocumento(campoNome.value);
  if (!suggerita) { box.textContent = ''; return; }
  box.textContent = `Categoria suggerita: ${suggerita} (in base a documenti simili già categorizzati)`;
  if (selCategoria.dataset.userSet !== '1') selCategoria.value = suggerita;
}

function statoDocumento(d) {
  if (!d.dataScadenza) return { txt: 'Senza scadenza', cls: 'info' };
  const delta = giorniTra(oggiISO(), d.dataScadenza);
  if (delta < 0) return { txt: 'Scaduto', cls: 'stato-errore' };
  if (delta <= 30) return { txt: 'In scadenza', cls: 'stato-da-fare' };
  return { txt: 'Valido', cls: 'stato-inviato-telematicamente' };
}

/* -------------------- ARCHIVIO DOCUMENTI («esplora risorse» dello studio) --------------------
   Matteo: "la sezione documenti la metterei sotto il tab dei clienti e deve essere praticamente il nostro
   esplora risorse dove teniamo l'archivio di tutti i documenti, così anche se inserisco clienti a mano
   lì dopo posso crearci il preventivo, mandato e tutto il resto".
   Nessun dato nuovo: le «cartelle» sono una vista su ciò che c'è già, cliente per cliente:
   STATE.documenti (file caricati, per categoria) e STATE.preventivi (preventivi, mandati, AML... per categoria
   del modello). I pulsanti riusano le finestre esistenti con il cliente già scelto. */
let DOC_ARCH = { vista: 'archivio', cliente: '', q: '', cartella: '', qc: '', ordine: 'data', layout: 'elenco' };
/* Sottocartelle dell'archivio del cliente: sempre le stesse dieci, in quest'ordine. Sono una classificazione
   calcolata al volo dalla categoria già salvata (e, se è «Altro» o sconosciuta, dal nome del file):
   nessun dato viene modificato, un documento già archiviato non si perde e non si sposta. */
const ARCH_CATEGORIE = ['Anagrafica e atti', 'Preventivi', 'Mandati e incarichi', 'Antiriciclaggio', 'Fiscale e dichiarazioni', 'Contabilità e bilanci', 'F24 e pagamenti', 'Fatture', 'Corrispondenza', 'Altro'];
const ARCH_PER_CATEGORIA = {
  'Anagrafica': 'Anagrafica e atti', 'Visura camerale': 'Anagrafica e atti', 'Atto costitutivo/Statuto': 'Anagrafica e atti', 'Verbale / decisione societaria': 'Anagrafica e atti', 'Contratto': 'Anagrafica e atti',
  'Dichiarazione fiscale': 'Fiscale e dichiarazioni', 'Certificazione': 'Fiscale e dichiarazioni',
  'Bilancio': 'Contabilità e bilanci', 'Registro contabile': 'Contabilità e bilanci', 'Busta paga': 'Contabilità e bilanci',
  'F24': 'F24 e pagamenti', 'Delega addebito F24': 'F24 e pagamenti',
  'Corrispondenza Enti': 'Corrispondenza',
  'Preventivo': 'Preventivi', 'Mandato professionale': 'Mandati e incarichi', 'Lettera di incarico': 'Mandati e incarichi',
};
const ARCH_PAROLE = [
  [/fattur|nota di credito/i, 'Fatture'],
  [/\bf24\b|delega/i, 'F24 e pagamenti'],
  [/\baml\b|antiricicl|adeguata verifica/i, 'Antiriciclaggio'],
  [/preventiv/i, 'Preventivi'],
  [/mandato|incarico/i, 'Mandati e incarichi'],
  [/\b730\b|redditi|\bunico\b|dichiaraz|\birap\b|\bimu\b|\bcu\b|certificazione unica|\bisa\b/i, 'Fiscale e dichiarazioni'],
  [/bilancio|registro|cedolin|busta paga|prima nota|libro giornale/i, 'Contabilità e bilanci'],
  [/visura|statuto|atto costitutivo|verbale|anagrafic|documento d.identit|carta d.identit|codice fiscale/i, 'Anagrafica e atti'],
  [/\bpec\b|lettera|comunicazion|avviso|cartella esattoriale|agenzia|inps|inail/i, 'Corrispondenza'],
];
try { if (localStorage.getItem('studiofy-arch-layout') === 'griglia') DOC_ARCH.layout = 'griglia'; } catch (e) { /* facoltativo */ }
function archivioCategoria(categoria, nome) {
  if (/^AML\b/i.test(categoria || '')) return 'Antiriciclaggio';
  if (ARCH_PER_CATEGORIA[categoria]) return ARCH_PER_CATEGORIA[categoria];
  const testo = (nome || '') + ' ' + (categoria || '');
  for (const [re, cat] of ARCH_PAROLE) if (re.test(testo)) return cat;
  return 'Altro';
}
function archivioVociCliente(cid) {
  const voci = [];
  (STATE.documenti || []).filter(d => d.clienteId === cid).forEach(d => voci.push({ tipo: 'file', id: d.id, nome: d.nome, categoria: d.categoria || 'Altro', cartella: archivioCategoria(d.categoria, (d.nome || '') + ' ' + (d.fileNome || '')), ext: archivioEstensione(d.fileNome || d.filePercorso || ''), data: d.dataCaricamento || '', stato: statoDocumento(d), d }));
  (STATE.preventivi || []).filter(p => p.clienteId === cid).forEach(p => voci.push({ tipo: 'doc', id: p.id, nome: p.oggetto || p.categoria || 'Documento', categoria: p.categoria || 'Documento dello studio', cartella: archivioCategoria(p.categoria, p.oggetto), ext: 'doc', data: p.dataEmissione || p.creatoIl || '', stato: { txt: p.stato || 'Bozza', cls: classeDocumentoStato(p.stato) }, importo: p.importo, p }));
  return voci.sort((a, b) => (b.data || '').localeCompare(a.data || ''));
}
function archivioEstensione(nome) {
  const m = String(nome || '').toLowerCase().match(/\.([a-z0-9]{1,5})$/);
  if (!m) return '';
  const e = m[1];
  if (e === 'pdf') return 'pdf';
  if (['doc', 'docx', 'odt', 'rtf', 'txt'].includes(e)) return 'word';
  if (['xls', 'xlsx', 'ods', 'csv'].includes(e)) return 'excel';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'tif', 'tiff'].includes(e)) return 'img';
  if (['xml', 'p7m'].includes(e)) return 'xml';
  if (['zip', 'rar', '7z'].includes(e)) return 'zip';
  if (['eml', 'msg'].includes(e)) return 'mail';
  return '';
}
function archivioOrdina(voci, ordine) {
  const v = voci.slice();
  if (ordine === 'vecchi') v.sort((a, b) => (a.data || '').localeCompare(b.data || ''));
  else if (ordine === 'nome') v.sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'it', { sensitivity: 'base' }));
  else if (ordine === 'cartella') v.sort((a, b) => ARCH_CATEGORIE.indexOf(a.cartella) - ARCH_CATEGORIE.indexOf(b.cartella) || (b.data || '').localeCompare(a.data || ''));
  else v.sort((a, b) => (b.data || '').localeCompare(a.data || ''));
  return v;
}
function archivioIconaCartella() { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5a1.5 1.5 0 0 1 1.5-1.5h4.5l2 2.5h8.5a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z"/></svg>'; }
function archivioIconaFile(tipo, ext) {
  const foglio = '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>';
  const dentro = {
    doc: '<path d="M9 13h6M9 17h4"/>',
    pdf: '<path d="M8.5 17v-4h1.3a1.2 1.2 0 0 1 0 2.4H8.5"/><path d="M13 13v4h.8a1.6 1.6 0 0 0 1.6-1.6v-.8A1.6 1.6 0 0 0 13.8 13z"/>',
    word: '<path d="M8.5 13l1.2 4 1.3-3 1.3 3 1.2-4"/>',
    excel: '<path d="M9 13l4 4M13 13l-4 4"/><path d="M15 13v4"/>',
    img: '<circle cx="10" cy="12.5" r="1.3"/><path d="M8 18l3-3 2 2 2-2 2 3"/>',
    xml: '<path d="M10 13l-2 2 2 2M14 13l2 2-2 2"/>',
    zip: '<path d="M11 9v1M11 11v1M11 13v1"/><rect x="10" y="15" width="2" height="2.5" rx=".5"/>',
    mail: '<path d="M8 13h8v5H8z"/><path d="M8 13l4 3 4-3"/>',
  }[tipo === 'doc' ? 'doc' : ext] || '';
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + foglio + dentro + '</svg>';
}
function archivioRigaHtml(v, conCliente) {
  const apri = v.tipo === 'doc'
    ? `<button class="btn small" data-action="apri-preventivo" data-id="${v.id}">Apri</button>`
    : (v.d.filePercorso ? `<a class="btn small" href="${linkScaricaFileReale(v.d.filePercorso)}" target="_blank">Apri</a>` : '<span class="helptext">Senza file</span>');
  return `<div class="arch-file">
    <span class="arch-file-ic ${v.tipo} ${v.ext || ''}">${archivioIconaFile(v.tipo, v.ext)}</span>
    <div class="arch-file-testo"><div class="arch-file-nome" title="${escapeHtml(v.nome)}">${escapeHtml(v.nome)}</div>
      <div class="arch-file-meta">${conCliente ? escapeHtml(nomeCliente(v.d ? v.d.clienteId : v.p.clienteId)) + ' · ' : ''}${escapeHtml(v.cartella)}${v.categoria && v.categoria !== v.cartella ? ' (' + escapeHtml(v.categoria) + ')' : ''}${v.data ? ' · ' + fmtDataBreve(v.data) : ''}${v.importo != null ? ' · ' + fmtEuro(v.importo) : ''}</div></div>
    <span class="badge ${v.stato.cls}">${escapeHtml(v.stato.txt)}</span>
    <div class="arch-file-az">${apri}</div>
  </div>`;
}
function renderArchivioDocumenti() {
  const q = (DOC_ARCH.q || '').trim().toLowerCase();
  const clienti = (STATE.clienti || []).slice().sort((a, b) => (a.ragioneSociale || '').localeCompare(b.ragioneSociale || ''));
  if (DOC_ARCH.cliente && !clienteById(DOC_ARCH.cliente)) DOC_ARCH.cliente = '';
  const conta = {};
  (STATE.documenti || []).forEach(d => { conta[d.clienteId] = (conta[d.clienteId] || 0) + 1; });
  (STATE.preventivi || []).forEach(p => { conta[p.clienteId] = (conta[p.clienteId] || 0) + 1; });
  const visibili = clienti.filter(c => !q || (c.ragioneSociale || '').toLowerCase().includes(q));
  const elencoCartelle = visibili.map(c => `<button type="button" class="arch-cli${DOC_ARCH.cliente === c.id ? ' attivo' : ''}" data-action="arch-cliente" data-id="${c.id}">
      <span class="arch-cli-ic">${archivioIconaCartella()}</span><span class="arch-cli-nome">${escapeHtml(c.ragioneSociale)}${c.stato === 'potenziale' ? ' <small>(potenziale)</small>' : (c.stato === 'cessato' ? ' <small>(cessato)</small>' : '')}</span><span class="arch-cli-n">${conta[c.id] || 0}</span></button>`).join('')
    || '<div class="helptext" style="padding:10px;">Nessun cliente con questo nome.</div>';
  const sinistra = `<div class="card arch-sx">
    <input type="text" class="arch-cerca" placeholder="Cerca un cliente o un documento..." value="${escapeHtml(DOC_ARCH.q)}" data-action="arch-cerca" autocomplete="off">
    <button class="btn small" data-action="nuovo-cliente" style="width:100%;margin:8px 0;">+ Nuovo cliente</button>
    <div class="arch-cli-lista">${elencoCartelle}</div>
  </div>`;
  let destra;
  const cl = DOC_ARCH.cliente ? clienteById(DOC_ARCH.cliente) : null;
  if (!cl) {
    let risultati = '';
    if (q) {
      const trovati = clienti.flatMap(c => archivioVociCliente(c.id)).filter(v => (v.nome || '').toLowerCase().includes(q) || (v.cartella || '').toLowerCase().includes(q)).slice(0, 50);
      risultati = trovati.length ? `<div class="arch-tit">Documenti trovati</div>${trovati.map(v => archivioRigaHtml(v, true)).join('')}` : '';
    }
    destra = `<div class="card arch-dx">${risultati || `<div class="empty"><div class="big">Scegli un cliente</div>Ogni cliente ha la sua cartella con tutti i suoi documenti: file caricati, preventivi, mandati, documenti antiriciclaggio. Da lì crei anche i documenti nuovi.</div>`}</div>`;
  } else {
    const voci = archivioVociCliente(cl.id);
    if (DOC_ARCH.cartella && !ARCH_CATEGORIE.includes(DOC_ARCH.cartella)) DOC_ARCH.cartella = '';
    const qc = (DOC_ARCH.qc || '').trim().toLowerCase();
    const mostra = archivioOrdina(voci.filter(v => (!DOC_ARCH.cartella || v.cartella === DOC_ARCH.cartella)
      && (!qc || ((v.nome || '') + ' ' + (v.categoria || '') + ' ' + (v.d && v.d.fileNome || '')).toLowerCase().includes(qc))), DOC_ARCH.ordine);
    const opz = (val, t) => `<option value="${val}"${DOC_ARCH.ordine === val ? ' selected' : ''}>${t}</option>`;
    const bLayout = (val, t, ic) => `<button type="button" class="arch-layout-b${DOC_ARCH.layout === val ? ' attivo' : ''}" data-action="arch-layout" data-layout="${val}" title="${t}" aria-label="${t}" aria-pressed="${DOC_ARCH.layout === val}">${ic}</button>`;
    const barra = `<div class="arch-barra">
        <input type="search" class="arch-cerca-cli" placeholder="Cerca in ${escapeHtml(cl.ragioneSociale)}..." value="${escapeHtml(DOC_ARCH.qc)}" data-action="arch-cerca-cli" autocomplete="off" aria-label="Cerca nei documenti del cliente">
        <select data-action="arch-ordine" aria-label="Ordina i documenti">${opz('data', 'Più recenti')}${opz('vecchi', 'Meno recenti')}${opz('nome', 'Nome A-Z')}${opz('cartella', 'Per cartella')}</select>
        <div class="arch-layout">${bLayout('elenco', 'Vista a elenco', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>')}${bLayout('griglia', 'Vista a griglia', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/></svg>')}</div>
      </div>`;
    const modelli = (STATE.modelliDocumento || []).filter(m => m.attivo).sort((a, b) => (a.categoria || '').localeCompare(b.categoria || '') || a.nome.localeCompare(b.nome));
    const opzModelli = Array.from(new Set(modelli.map(m => m.categoria))).map(cat => `<optgroup label="${escapeHtml(cat)}">${modelli.filter(m => m.categoria === cat).map(m => `<option value="${m.id}">${escapeHtml(m.nome)}</option>`).join('')}</optgroup>`).join('');
    const tile = (val, nome, n) => `<button type="button" class="arch-cartella${DOC_ARCH.cartella === val ? ' attivo' : ''}${n ? '' : ' vuota'}" data-action="arch-cartella" data-cartella="${escapeHtml(val)}"><span class="arch-cartella-ic">${archivioIconaCartella()}</span><span class="arch-cartella-nome">${escapeHtml(nome)}</span><span class="arch-cartella-n">${n}</span></button>`;
    destra = `<div class="card arch-dx">
      <div class="arch-testa">
        <div><div class="arch-percorso"><a href="#" data-action="arch-cliente" data-id="">Archivio</a> › ${escapeHtml(cl.ragioneSociale)}${DOC_ARCH.cartella ? ' › ' + escapeHtml(DOC_ARCH.cartella) : ''}</div>
          <div class="arch-nome">${escapeHtml(cl.ragioneSociale)}</div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">${HTTP_SYNC_ATTIVO ? `<button class="btn small" data-action="arch-apri-disco" data-cliente="${cl.id}" title="Apre la cartella del cliente in Esplora risorse">Apri sul disco</button>` : ''}<button class="btn small" data-action="apri-cliente" data-id="${cl.id}">Scheda cliente</button></div>
      </div>
      <div class="arch-azioni">
        <button class="btn primary" data-action="nuovo-preventivo" data-cliente="${cl.id}">+ Preventivo</button>
        <select class="arch-da-modello" data-action="arch-da-modello" data-cliente="${cl.id}" aria-label="Crea un documento da un modello"><option value="">+ Crea da modello (mandato, delega, AML...)</option>${opzModelli}</select>
        <button class="btn" data-action="arch-carica" data-cliente="${cl.id}">↑ Carica un file</button>
      </div>
      <div class="arch-cartelle">${tile('', 'Tutto', voci.length)}${ARCH_CATEGORIE.map(c => tile(c, c, voci.filter(v => v.cartella === c).length)).join('')}</div>
      ${barra}
      <div class="arch-files ${DOC_ARCH.layout === 'griglia' ? 'griglia' : ''}">${mostra.length ? mostra.map(v => archivioRigaHtml(v, false)).join('') : `<div class="empty" style="padding:24px 10px;">${qc ? 'Nessun documento trovato con questa ricerca.' : 'Cartella vuota. Crea un documento o carica un file con i pulsanti qui sopra.'}</div>`}</div>
    </div>`;
  }
  return `<div class="arch">${sinistra}${destra}</div>`;
}
function renderDocumenti() {
  const pill = (v, t) => `<button type="button" role="tab" class="sez-tab${DOC_ARCH.vista === v ? ' attivo' : ''}" data-action="arch-vista" data-vista="${v}">${t}</button>`;
  const tabs = `<div class="sez-tabs" role="tablist">${pill('archivio', 'Archivio per cliente')}${pill('elenco', 'Elenco e scadenze')}</div>`;
  if (!(STATE.clienti || []).length) return tabs + '<div class="card"><div class="empty"><div class="big">Aggiungi prima un cliente</div>I documenti sono sempre legati a un cliente. <button class="btn primary" data-action="nuovo-cliente" style="margin-top:10px;">+ Nuovo cliente</button></div></div>';
  return tabs + (DOC_ARCH.vista === 'elenco' ? renderDocumentiElenco() : renderArchivioDocumenti());
}
function renderDocumentiElenco() {
  const tutti = STATE.documenti;
  const scaduti = tutti.filter(d => d.dataScadenza && giorniTra(oggiISO(), d.dataScadenza) < 0).length;
  const inScadenza = tutti.filter(d => d.dataScadenza && giorniTra(oggiISO(), d.dataScadenza) >= 0 && giorniTra(oggiISO(), d.dataScadenza) <= 30).length;

  const kpi = `<div class="kpi-grid" style="grid-template-columns:repeat(3,1fr);">
    <div class="kpi completati"><div class="n">${tutti.length}</div><div class="l">TOTALE DOCUMENTI</div></div>
    <div class="kpi inscadenza"><div class="n">${inScadenza}</div><div class="l">IN SCADENZA (30GG)</div></div>
    <div class="kpi scaduti"><div class="n">${scaduti}</div><div class="l">SCADUTI</div></div>
  </div>`;

  let lista = tutti.slice().sort((a,b) => (a.dataScadenza||'9999').localeCompare(b.dataScadenza||'9999'));
  if (DOC_FILTRO.cliente !== 'Tutti') lista = lista.filter(d => d.clienteId === DOC_FILTRO.cliente);
  if (DOC_FILTRO.categoria !== 'Tutti') lista = lista.filter(d => d.categoria === DOC_FILTRO.categoria);

  const toolbar = `<div class="toolbar">
    <div class="field"><label>Cliente</label><select data-action="doc-filtro-cliente">
      <option value="Tutti" ${DOC_FILTRO.cliente==='Tutti'?'selected':''}>Tutti</option>
      ${STATE.clienti.slice().sort((a,b)=>a.ragioneSociale.localeCompare(b.ragioneSociale)).map(c=>`<option value="${c.id}" ${DOC_FILTRO.cliente===c.id?'selected':''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}
    </select></div>
    <div class="field"><label>Categoria</label><select data-action="doc-filtro-categoria">
      <option value="Tutti" ${DOC_FILTRO.categoria==='Tutti'?'selected':''}>Tutti</option>
      ${CATEGORIE_DOCUMENTO.map(c=>`<option ${DOC_FILTRO.categoria===c?'selected':''}>${c}</option>`).join('')}
    </select></div>
    <div class="field" style="margin-left:auto;"><label>&nbsp;</label><div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${HTTP_SYNC_ATTIVO ? `<button class="btn" data-action="crea-struttura-cartelle" ${DOC_FILTRO.cliente === 'Tutti' ? 'disabled title="Scegli prima un cliente nel filtro"' : `title="Crea nella cartella di questo cliente le aree standard: ${escapeHtml(Object.values(AREE_CARTELLA).join(', '))} (con l\'anno corrente)"`}>📁 Crea cartelle standard${DOC_FILTRO.cliente === 'Tutti' ? '' : ' del cliente'}</button>` : ''}
      <button class="btn primary" data-action="nuovo-documento">+ Nuovo documento</button>
    </div></div>
  </div>`;

  if (STATE.clienti.length === 0) {
    return `<div class="card"><div class="empty"><div class="big">Aggiungi prima un cliente</div>I documenti sono sempre legati a un'anagrafica cliente.</div></div>`;
  }
  if (tutti.length === 0) {
    return kpi + toolbar + `<div class="card"><div class="empty"><div class="big">Nessun documento tracciato</div>Aggiungi visure, certificazioni o altri documenti con scadenza da monitorare.</div></div>` + htmlSezionePratiche();
  }
  if (lista.length === 0) {
    return kpi + toolbar + `<div class="card"><div class="empty">Nessun documento corrisponde ai filtri.</div></div>` + htmlSezionePratiche();
  }

  const pag = paginaLista('documenti', lista);
  const righe = pag.pagina.map(d => {
    const s = statoDocumento(d);
    const azioniFile = d.filePercorso
      ? `<a class="btn small" href="${linkScaricaFileReale(d.filePercorso)}" target="_blank" title="Apre il file in una nuova scheda">Apri file</a>${HTTP_SYNC_ATTIVO ? ` <button class="btn small" data-action="apri-cartella-documento" data-percorso="${escapeHtml(d.filePercorso)}" title="Apre la cartella sul PC con il file selezionato">Apri cartella</button>` : ''}`
      : `<span class="helptext" title="Registrato senza il file vero e proprio: per averlo, elimina e ricarica questo documento con il server locale (server.js) acceso.">Nessun file collegato</span>`;
    return `<tr>
      <td>${escapeHtml(d.nome)}</td>
      <td>${escapeHtml(nomeCliente(d.clienteId))}</td>
      <td><span class="badge info">${escapeHtml(d.categoria)}</span></td>
      <td style="white-space:nowrap;">${fmtData(d.dataCaricamento)}</td>
      <td style="white-space:nowrap;">${d.dataScadenza?fmtData(d.dataScadenza):'—'}</td>
      <td><span class="badge ${s.cls}">${s.txt}</span></td>
      <td style="white-space:nowrap;">${azioniFile}</td>
      <td><button class="btn small danger" data-action="elimina-documento" data-id="${d.id}">Elimina</button></td>
    </tr>`;
  }).join('');

  return kpi + toolbar + `<div class="card" style="padding:0;overflow-x:auto;">
    <table class="compact"><thead><tr><th>Nome</th><th>Cliente</th><th>Categoria</th><th>Caricato il</th><th>Scadenza</th><th>Stato</th><th>File</th><th></th></tr></thead>
    <tbody>${righe}</tbody></table>
  </div>` + controlliPaginazione(pag) + htmlSezionePratiche();
}

function modalDocumento(clientePre) {
  if (STATE.clienti.length === 0) { toast('Aggiungi prima almeno un cliente.'); return; }
  const sezioneFile = HTTP_SYNC_ATTIVO
    ? `<div class="field full" style="grid-column:1/-1;"><label>File (opzionale)</label><input type="file" id="dFile">
      </div>`
    : `<div class="field full" style="grid-column:1/-1;"><div class="helptext">Caricamento file non disponibile: server locale non attivo.</div></div>`;
  const html = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:520px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>Nuovo documento</h2><div class="modal-sub">Traccia un documento ricevuto o da monitorare per scadenza.</div></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      <form id="formDocumento" onsubmit="return false;">
        <div class="grid2">
          <div class="field"><label>Cliente *</label><select id="dCliente">${STATE.clienti.filter(c=>clienteAttivo(c) || c.id === clientePre).map(c=>`<option value="${c.id}" ${c.id === clientePre ? 'selected' : ''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}</select></div>
          <div class="field"><label>Categoria</label><select id="dCategoria" data-action="doc-categoria-manual">${CATEGORIE_DOCUMENTO.map(c=>`<option>${c}</option>`).join('')}</select><div class="helptext" id="dCategoriaSuggerimento" style="margin-top:4px;"></div></div>
          <div class="field full" style="grid-column:1/-1;"><label>Nome documento *</label><input id="dNome" required data-action="doc-nome-suggerisci" placeholder="es. Visura camerale 2026"></div>
          <div class="field"><label>Caricato il</label><input type="date" id="dDataCaricamento" value="${oggiISO()}"></div>
          <div class="field"><label>Scadenza (opzionale)</label><input type="date" id="dDataScadenza"></div>
          ${sezioneFile}
        </div>
      </form>
      <div class="modal-actions">
        <button class="btn" data-action="chiudi-modal">Annulla</button>
        <button class="btn primary" data-action="salva-documento">Salva</button>
      </div>
    </div>
  </div>`;
  document.getElementById('modalRoot').innerHTML = html;
}

/* -------------------- RENDER: MODELLI DOCUMENTO (task #122-128) -------------------- */
const CATEGORIE_MODELLO_BASE = ['Preventivo', 'Mandato professionale', 'Delega addebito F24', 'AML - Dichiarazione cliente', 'AML - Nota di accettazione incarico'];


/* ============================================================================================
   EDITOR DOCUMENTI (task #223, Matteo: "la finestra per modificare i modelli non è pratica, sembra
   una console di codice e non è graficamente bello nel risultato").
   Il testo di modelli e documenti RESTA una stringa (retrocompatibile con tutto ciò che già esiste:
   MCP, backup, rigenera dal modello), ma con una marcatura leggera che l'utente non vede mai:
     "# titolo"  "## sezione"  "**grassetto**"  "*corsivo*"  "- elenco"  "^^ centrato"  ">> a destra"  "---"
   Un testo senza marcatura (tutti i modelli precedenti) si legge come prima: in più le righe tutte
   in maiuscolo diventano titoli di sezione. L'editor è un foglio A4 contenteditable con barra
   strumenti; i segnaposto {{così}} compaiono come "chip" colorati con un nome leggibile.
   ============================================================================================ */
function etichettaCampoDocumento(chiave) {
  const a = PLACEHOLDER_AUTO_LEGENDA.find(x => x.chiave === chiave);
  if (a) return a.label.replace(/\s*\(.*\)\s*$/, '');
  const risv = { oggetto: 'Oggetto', importo: 'Importo', dataEmissione: 'Data emissione', validoFino: 'Valido fino al', dettaglioAttivita: 'Elenco attività' };
  return risv[chiave] || etichettaCampoPersonalizzato(chiave);
}
function chipCampoHtml(chiave) {
  const auto = PLACEHOLDER_AUTO_LEGENDA.some(x => x.chiave === chiave) || PLACEHOLDER_RISERVATI.includes(chiave);
  return `<span class="campo-chip${auto ? '' : ' custom'}" contenteditable="false" data-chiave="${escapeHtml(chiave)}">${escapeHtml(etichettaCampoDocumento(chiave))}</span>`;
}
function inlineDocumentoHtml(riga, conChip) {
  let t = escapeHtml(riga);
  t = t.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (m, k) => conChip ? chipCampoHtml(k) : '<span class="campo-vuoto">' + escapeHtml(etichettaCampoDocumento(k)) + '</span>');
  t = t.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, '$1<em>$2</em>');
  return t;
}
function eRigaTitoloMaiuscolo(r) {
  const t = r.trim().replace(/^\d+[.)]\s*/, '');
  return t.length >= 4 && t === t.toUpperCase() && /[A-ZÀÈÉÌÒÙ]{3}/.test(t) && !/\{\{/.test(t) && !/[a-z]/.test(t);
}
/* Immagini nei documenti (riga [[img:ID|larghezza%|allineamento]]): i dati stanno in STATE.immaginiDocumenti. */
const IMG_RIGA_RE = /^\[\[img:([\w-]+)\|(\d{1,3})\|(left|center|right)\]\]$/;
function immagineDocumentoHtml(id, w, al, ed) {
  const im = (STATE.immaginiDocumenti || {})[id];
  const src = im ? im.d : '';
  if (!ed) return src ? `<div style="text-align:${al};margin:8px 0;"><img src="${src}" style="width:${w}%;max-width:100%;" alt=""></div>` : '';
  const btn = (op, t, tit) => `<button type="button" onmousedown="event.preventDefault()" data-action="doc-img" data-op="${op}" title="${tit}">${t}</button>`;
  return `<div class="d-img" contenteditable="false" data-img="${id}" data-w="${w}" data-al="${al}" style="text-align:${al};"><span class="img-wrap" style="width:${w}%;">${src ? `<img src="${src}" alt="">` : '<em>(immagine mancante)</em>'}<span class="img-ctl">${btn('meno', '−', 'Più piccola')}${btn('piu', '+', 'Più grande')}${btn('left', '⇤', 'A sinistra')}${btn('center', '↔', 'Al centro')}${btn('right', '⇥', 'A destra')}${btn('del', '✕', 'Rimuovi immagine')}</span></span></div>`;
}
function registraImmagineDocumento(dataUrl, w, h) {
  if (!STATE.immaginiDocumenti) STATE.immaginiDocumenti = {};
  const id = uid('img');
  STATE.immaginiDocumenti[id] = { d: dataUrl, w: w || 0, h: h || 0 };
  salvaStato();
  return id;
}
function potaImmaginiDocumenti() {
  const usate = new Set();
  const scan = (t) => String(t || '').split('\n').forEach(r => { const m = IMG_RIGA_RE.exec(r); if (m) usate.add(m[1]); });
  (STATE.modelliDocumento || []).forEach(m => scan(m.corpo));
  (STATE.preventivi || []).forEach(p => scan(p.corpo));
  const im = STATE.immaginiDocumenti || {};
  Object.keys(im).forEach(k => { if (!usate.has(k)) delete im[k]; });
}
/* Testo marcato -> HTML. modo 'editor': una <div> per riga (round-trip esatto con editorDocumentoToTesto);
   modo 'lettura': HTML tipografico per stampa/anteprima (paragrafi, titoli, elenchi). */
function testoDocumentoToHtml(testo, modo) {
  const righe = String(testo || '').replace(/\r/g, '').split('\n');
  const ed = modo === 'editor';
  let out = '', inUl = false;
  const chiudiUl = () => { if (inUl) { out += '</ul>'; inUl = false; } };
  let tab = null;
  const chiudiTab = () => {
    if (!tab) return;
    const celle = (riga) => riga.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());
    const sepIdx = tab.findIndex(x => /^\s*\|?[\s:|-]+\|?\s*$/.test(x) && x.indexOf('-') >= 0);
    const intest = sepIdx === 1 ? celle(tab[0]) : null;
    const corpoRighe = tab.filter((x, i) => !(i === sepIdx && sepIdx >= 0) && !(intest && i === 0));
    out += '<table class="d-tabella">' + (intest ? '<thead><tr>' + intest.map(c => '<th>' + inlineDocumentoHtml(c, false) + '</th>').join('') + '</tr></thead>' : '') +
      '<tbody>' + corpoRighe.map(x => '<tr>' + celle(x).map(c => '<td>' + inlineDocumentoHtml(c, false) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    tab = null;
  };
  righe.forEach((r) => {
    let m;
    if (!ed && /^\s*\|.*\|\s*$/.test(r)) { chiudiUl(); (tab = tab || []).push(r); return; }
    if (tab) chiudiTab();
    if ((m = IMG_RIGA_RE.exec(r))) { chiudiUl(); out += immagineDocumentoHtml(m[1], Number(m[2]), m[3], ed); return; }
    if (ed && /^\s*\|.*\|\s*$/.test(r)) { chiudiUl(); out += '<div class="d-riga d-tab' + (/^\s*\|?[\s:|-]+\|?\s*$/.test(r) ? ' sep' : '') + '">' + inlineDocumentoHtml(r, true) + '</div>'; return; }
    if ((m = /^- (.*)$/.exec(r))) {
      if (!inUl) { out += '<ul>'; inUl = true; }
      out += '<li>' + inlineDocumentoHtml(m[1], ed) + '</li>';
      return;
    }
    chiudiUl();
    if (r.trim() === '') { out += ed ? '<div class="d-riga"><br></div>' : '<div style="height:.7em"></div>'; return; }
    if (r.trim() === '---') { out += '<hr>'; return; }
    if ((m = /^# (.*)$/.exec(r))) { out += '<h1>' + inlineDocumentoHtml(m[1], ed) + '</h1>'; return; }
    if ((m = /^## (.*)$/.exec(r))) { out += '<h2>' + inlineDocumentoHtml(m[1], ed) + '</h2>'; return; }
    if ((m = /^\^\^ (.*)$/.exec(r))) { out += '<div class="d-riga" style="text-align:center">' + inlineDocumentoHtml(m[1], ed) + '</div>'; return; }
    /* Impaginazione "lettera" (copiata dal Word dello studio): "|> " blocco rientrato a destra (destinatario),
       "<> " paragrafo giustificato, "<>> " giustificato con rientro della prima riga, "a) " voce di elenco con rientro sporgente. */
    if ((m = /^\|> (.*)$/.exec(r))) { out += '<div class="d-riga" style="margin-left:55%">' + inlineDocumentoHtml(m[1], ed) + '</div>'; return; }
    if ((m = /^<>> (.*)$/.exec(r))) { out += '<div class="d-riga" style="text-align:justify;text-indent:1.25cm">' + inlineDocumentoHtml(m[1], ed) + '</div>'; return; }
    if ((m = /^<> (.*)$/.exec(r))) { out += '<div class="d-riga" style="text-align:justify">' + inlineDocumentoHtml(m[1], ed) + '</div>'; return; }
    if ((m = /^([a-z]\)) (.*)$/.exec(r))) {
      const stile = 'text-align:justify;padding-left:2.4em;text-indent:-2.4em';
      out += ed ? '<div class="d-riga" data-lett="1" style="' + stile + '">' + inlineDocumentoHtml(r, true) + '</div>'
        : '<div class="d-riga" style="' + stile + '"><span style="display:inline-block;width:2.4em;text-indent:0">' + m[1] + '</span>' + inlineDocumentoHtml(m[2], false) + '</div>';
      return;
    }
    if ((m = /^>> (.*)$/.exec(r))) { out += '<div class="d-riga" style="text-align:right">' + inlineDocumentoHtml(m[1], ed) + '</div>'; return; }
    if (!ed && eRigaTitoloMaiuscolo(r)) { out += '<h2>' + inlineDocumentoHtml(r.trim(), false) + '</h2>'; return; }
    out += '<div class="d-riga">' + inlineDocumentoHtml(r, ed) + '</div>';
  });
  chiudiUl(); if (tab) chiudiTab();
  return out;
}
/* HTML dell'editor -> testo marcato. */
function editorDocumentoToTesto(root) {
  const righe = [];
  const inline = (n) => {
    if (n.nodeType === 3) return n.nodeValue.replace(/ /g, ' ');
    if (n.nodeType !== 1) return '';
    const tag = n.tagName;
    if (n.classList && n.classList.contains('campo-chip')) return '{{' + n.getAttribute('data-chiave') + '}}';
    if (tag === 'BR') return '\n';
    const dentro = Array.from(n.childNodes).map(inline).join('');
    const stile = (n.getAttribute('style') || '').toLowerCase();
    const grassetto = tag === 'B' || tag === 'STRONG' || /font-weight:\s*(bold|[6-9]00)/.test(stile);
    const corsivo = tag === 'I' || tag === 'EM' || /font-style:\s*italic/.test(stile);
    let r = dentro;
    if (r.trim() === '') return r;
    if (grassetto) r = '**' + r.trim() + '**';
    if (corsivo) r = '*' + r.trim() + '*';
    return r;
  };
  const allineamento = (n) => {
    if (n.getAttribute && n.getAttribute('data-lett')) return '';
    if (n.style && n.style.marginLeft === '55%') return '|> ';
    const a = ((n.style && n.style.textAlign) || n.getAttribute('align') || '').toLowerCase();
    if (a === 'justify') return (n.style && n.style.textIndent === '1.25cm') ? '<>> ' : '<> ';
    return a === 'center' ? '^^ ' : (a === 'right' ? '>> ' : '');
  };
  const blocco = (n) => {
    if (n.nodeType === 3) { const t = n.nodeValue.replace(/ /g, ' '); t.split('\n').forEach(x => righe.push(x)); return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName;
    if (n.classList && n.classList.contains('d-img')) { righe.push('[[img:' + n.getAttribute('data-img') + '|' + (n.getAttribute('data-w') || '50') + '|' + (n.getAttribute('data-al') || 'center') + ']]'); return; }
    if (tag === 'UL' || tag === 'OL') { Array.from(n.children).forEach(li => righe.push('- ' + inline(li).replace(/\n/g, ' ').trim())); return; }
    if (tag === 'HR') { righe.push('---'); return; }
    if (tag === 'H1' || tag === 'H2') { righe.push((tag === 'H1' ? '# ' : '## ') + inline(n).replace(/\n/g, ' ').trim()); return; }
    if (tag === 'DIV' || tag === 'P') {
      const figliBlocco = Array.from(n.children).some(c => ['DIV', 'P', 'UL', 'OL', 'H1', 'H2', 'HR'].includes(c.tagName));
      if (figliBlocco) { Array.from(n.childNodes).forEach(blocco); return; }
      let t = inline(n);
      if (t === '\n') t = ''; // riga vuota = <div><br></div>
      const pre = allineamento(n);
      t.split('\n').forEach((x, i) => righe.push(i === 0 ? (x.trim() === '' ? '' : pre + x) : x));
      return;
    }
    righe.push(inline(n));
  };
  Array.from(root.childNodes).forEach(blocco);
  while (righe.length && righe[righe.length - 1].trim() === '') righe.pop();
  return righe.join('\n');
}
function testoDocumentoSenzaMarcatura(testo) {
  const eTab = (r) => /^\s*\|.*\|\s*$/.test(r);
  const eSep = (r) => eTab(r) && /^[\s|:-]+$/.test(r) && r.indexOf('-') >= 0;
  return String(testo || '').split('\n')
    .filter(r => !IMG_RIGA_RE.test(r) && !eSep(r))
    .map(r => eTab(r) ? r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim()).join('   ') : r)
    .map(r => r.replace(/^(#{1,2} |- |\^\^ |>> |\|> |<>> |<> )/, '').replace(/^---$/, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, '$1$2'))
    .join('\n');
}
/* Barra strumenti + foglio + pannello campi. id: id dell'elemento editabile. */
const CAMPI_PERSONALIZZATI_SUGGERITI = ['dettaglioAttivita', 'condizioniPagamento', 'gradoComplessita', 'regimeIva', 'durataIncarico', 'dataInizioIncarico', 'modalitaFatturazione'];
function campiPersonalizzatiNoti(testoCorrente) {
  const auto = new Set(PLACEHOLDER_AUTO_LEGENDA.map(x => x.chiave).concat(PLACEHOLDER_RISERVATI));
  const set = new Set(CAMPI_PERSONALIZZATI_SUGGERITI);
  (STATE.modelliDocumento || []).forEach(m => estraiPlaceholder(m.corpo).forEach(k => set.add(k)));
  estraiPlaceholder(testoCorrente).forEach(k => set.add(k));
  return Array.from(set).filter(k => !auto.has(k)).sort((a, b) => etichettaCampoDocumento(a).localeCompare(etichettaCampoDocumento(b)));
}
function editorDocumentoHtml(id, testo, conCampi) {
  const btn = (cmd, label, titolo) => `<button type="button" onmousedown="event.preventDefault()" data-action="doc-fmt" data-cmd="${cmd}" title="${titolo}">${label}</button>`;
  const gruppi = [
    ['Cliente', PLACEHOLDER_AUTO_LEGENDA.filter(x => x.chiave.startsWith('cliente.'))],
    ['Studio', PLACEHOLDER_AUTO_LEGENDA.filter(x => x.chiave.startsWith('studio.'))],
    ['Data', PLACEHOLDER_AUTO_LEGENDA.filter(x => x.chiave.startsWith('data.'))],
    ['Dati del documento', PLACEHOLDER_RISERVATI.map(k => ({ chiave: k, label: etichettaCampoDocumento(k) }))],
    ['Campi da compilare già usati nei modelli', campiPersonalizzatiNoti(testo).map(k => ({ chiave: k, label: etichettaCampoDocumento(k) }))],
  ].filter(([, lista]) => lista.length);
  const pannelloCampi = conCampi ? `<details class="doc-campi" open>
      <summary>＋ Inserisci un campo (si compila da solo)</summary>
      <div class="doc-campi-corpo">
        ${gruppi.map(([tit, lista]) => `<div class="doc-campi-gruppo"><div class="tit">${tit}</div>${lista.map(x => `<button type="button" class="chip-btn" onmousedown="event.preventDefault()" data-action="doc-campo" data-chiave="${x.chiave}" title="${escapeHtml(x.label)}">${escapeHtml(etichettaCampoDocumento(x.chiave))}</button>`).join('')}</div>`).join('')}
        <div class="doc-campi-gruppo"><div class="tit">Campo da compilare ogni volta</div>
          <input type="text" id="docNuovoCampoNome" placeholder="es. Data inizio incarico" style="flex:1;min-width:180px;border:1px solid var(--border);border-radius:6px;padding:5px 8px;font-size:13px;">
          <button type="button" class="btn small" data-action="doc-campo-nuovo">Aggiungi campo</button>
        </div>
      </div>
    </details>` : '';
  return `<div class="doc-toolbar">
      ${btn('bold', '<b>G</b>', 'Grassetto')}${btn('italic', '<i>C</i>', 'Corsivo')}<span class="sep"></span>
      ${btn('h1', 'Titolo', 'Titolo del documento')}${btn('h2', 'Sezione', 'Titolo di sezione')}${btn('p', 'Testo', 'Testo normale')}<span class="sep"></span>
      ${btn('ul', '• Elenco', 'Elenco puntato')}<span class="sep"></span>
      ${btn('left', '⇤', 'Allinea a sinistra')}${btn('center', '↔', 'Centra')}${btn('right', '⇥', 'Allinea a destra')}<span class="sep"></span>
      ${btn('tabella', '▦ Tabella', 'Inserisci una tabella (righe che iniziano con |)')}${btn('linea', '― Linea', 'Linea di separazione')}
      <label title="Inserisci un'immagine (logo, firma, timbro)" style="cursor:pointer;"><span class="btn small" style="pointer-events:none;">🖼 Immagine</span><input type="file" accept="image/*" data-action="doc-img-file" style="display:none;"></label>
    </div>
    <div class="doc-sfondo"><div class="doc-foglio doc-editor" id="${id}" contenteditable="true" spellcheck="true">${testoDocumentoToHtml(testo, 'editor')}</div></div>
    ${pannelloCampi}`;
}
let DOC_RANGE = null;
document.addEventListener('selectionchange', () => {
  const sel = window.getSelection && window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const nodo = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
  const ed = nodo && nodo.closest && nodo.closest('.doc-editor');
  if (ed) DOC_RANGE = { ed, range: sel.getRangeAt(0).cloneRange() };
});
function docEditorAttivo() {
  return (DOC_RANGE && document.body.contains(DOC_RANGE.ed)) ? DOC_RANGE.ed : document.querySelector('.doc-editor');
}
function docEseguiComando(cmd) {
  const ed = docEditorAttivo();
  if (!ed) return;
  ed.focus();
  if (DOC_RANGE && DOC_RANGE.ed === ed) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(DOC_RANGE.range); }
  const mappa = { bold: ['bold'], italic: ['italic'], ul: ['insertUnorderedList'], left: ['justifyLeft'], center: ['justifyCenter'], right: ['justifyRight'], h1: ['formatBlock', 'h1'], h2: ['formatBlock', 'h2'], p: ['formatBlock', 'div'] };
  if (cmd === 'tabella' || cmd === 'linea') {
    const html = cmd === 'linea' ? '<hr><div class="d-riga"><br></div>' : '<div class="d-riga d-tab">| Descrizione | Dettaglio | Importo (€) |</div><div class="d-riga d-tab sep">|---|---|---|</div><div class="d-riga d-tab">| Voce 1 | | |</div><div class="d-riga d-tab">| Voce 2 | | |</div><div class="d-riga"><br></div>';
    if (!(document.execCommand && document.execCommand('insertHTML', false, html))) ed.insertAdjacentHTML('beforeend', html);
    return;
  }
  const c = mappa[cmd];
  if (c && document.execCommand) document.execCommand(c[0], false, c[1] || null);
}
function docInserisciImmagineId(idImg) {
  const ed = docEditorAttivo(); if (!ed) return;
  const html = immagineDocumentoHtml(idImg, 50, 'center', true) + '<div class="d-riga"><br></div>';
  ed.focus();
  if (DOC_RANGE && DOC_RANGE.ed === ed) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(DOC_RANGE.range); }
  if (!(document.execCommand && document.execCommand('insertHTML', false, html))) ed.insertAdjacentHTML('beforeend', html);
}
/* Ridimensiona a max 900px e comprime, così il documento resta leggero. */
function caricaImmagineNelDocumento(file) {
  if (!file || !/^image\//.test(file.type)) { toast('Scegli un file immagine.'); return; }
  const fr = new FileReader();
  fr.onload = () => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 900 / img.width);
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const png = file.type === 'image/png';
      docInserisciImmagineId(registraImmagineDocumento(c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85), c.width, c.height));
    };
    img.onerror = () => toast('Immagine non leggibile.', true);
    img.src = fr.result;
  };
  fr.readAsDataURL(file);
}
function docImmagineOperazione(blocco, op) {
  if (!blocco) return;
  let w = Number(blocco.getAttribute('data-w')) || 50;
  if (op === 'del') { blocco.remove(); return; }
  if (op === 'piu') w = Math.min(100, w + 15); else if (op === 'meno') w = Math.max(10, w - 15);
  else if (['left', 'center', 'right'].includes(op)) { blocco.setAttribute('data-al', op); blocco.style.textAlign = op; }
  blocco.setAttribute('data-w', String(w));
  const wrap = blocco.querySelector('.img-wrap'); if (wrap) wrap.style.width = w + '%';
}
function docInserisciCampo(chiave) {
  const ed = docEditorAttivo();
  if (!ed) return;
  ed.focus();
  if (DOC_RANGE && DOC_RANGE.ed === ed) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(DOC_RANGE.range); }
  const html = chipCampoHtml(chiave) + '&nbsp;';
  if (document.execCommand && document.execCommand('insertHTML', false, html)) return;
  ed.insertAdjacentHTML('beforeend', html);
}

/* Modelli "strutturati" (ricerca su facsimile ODCEC/CNDCEC: oggetto, grado di complessità e oneri,
   compenso a voci, recesso, polizza RC, privacy, antiriciclaggio, firme). Non duplicano l'intestazione
   dello studio: la mette già la carta intestata in stampa/PDF. Si aggiungono con un pulsante, senza
   toccare i modelli esistenti. */
function modelliBaseStrutturati() {
  const mk = (categoria, nome, corpo, stile) => ({ id: uid('mod'), categoria, nome, corpo, attivo: true, predefinito: false, creatoIl: oggiISO(), stile });
  return [
    /* Copia della struttura del Word dello studio (preventivo costituzione associazione): destinatario rientrato,
       data, oggetto, saluto, introduzione giustificata, elenco a) b) c) con titolo in grassetto, corrispettivo, formula di chiusura. */
    mk('Preventivo', 'Preventivo', `|> {{appellativo}}
|> **{{cliente.ragioneSociale}}**


{{data.luogoOggiEsteso}}


**Oggetto**: proposta di {{oggetto}}


Gentile {{saluto}},
<>> riscontriamo la Vostra cortese richiesta di formulazione di una proposta per {{richiesta}}, riportando di seguito la descrizione delle attività oggetto del preventivo e necessarie per il corretto assolvimento degli adempimenti richiesti dalle norme vigenti:
{{elencoModuli}}

<> Il corrispettivo per le attività oggetto dell'incarico ammonta a {{importo}} euro.

<> Tutti gli importi devono intendersi al netto di Iva e contributo Cassa Previdenza del 4%.

Con i migliori saluti
{{firmatario}}`, 'lettera'),
    mk('Preventivo', 'Preventivo strutturato (a voci)', `>> {{data.luogoOggi}}

**Spett.le**
**{{cliente.ragioneSociale}}**
{{cliente.indirizzo}}
P.IVA {{cliente.piva}} – C.F. {{cliente.codiceFiscale}}

**Oggetto:** preventivo per prestazioni professionali – {{oggetto}}

Egregio Cliente,
in adempimento degli obblighi informativi sul compenso professionale (art. 9, D.P.R. 137/2012) Le sottoponiamo il preventivo relativo all'incarico in oggetto.

## 1. Prestazioni oggetto dell'incarico
{{dettaglioAttivita}}

## 2. Compenso
| Descrizione | Periodicità | Compenso (€) |
|---|---|---|
| {{voce1Descrizione}} | {{voce1Periodicita}} | {{voce1Compenso}} |
| {{voce2Descrizione}} | {{voce2Periodicita}} | {{voce2Compenso}} |
| **Totale** | | **{{importo}}** |

{{regimeIva}}

## 3. Grado di complessità e oneri ipotizzabili
{{gradoComplessita}}

## 4. Condizioni di pagamento
{{condizioniPagamento}}

## 5. Assicurazione professionale
Il professionista è coperto da polizza di responsabilità civile professionale: {{studio.polizza}}

## 6. Validità
La presente proposta è valida fino al {{validoFino}}.

## 7. Accettazione
Per accettazione, il Cliente restituisce copia firmata del presente documento.

| Il Professionista | Per accettazione, il Cliente |
|---|---|
| {{studio.nome}} | {{cliente.ragioneSociale}} |
| | |
| ______________________ | ______________________ |

Luogo e data: ____________________`),
    mk('Mandato professionale', 'Mandato professionale strutturato', `>> {{data.luogoOggi}}

**Spett.le**
**{{cliente.ragioneSociale}}**
{{cliente.indirizzo}}
P.IVA {{cliente.piva}} – C.F. {{cliente.codiceFiscale}}

# LETTERA DI INCARICO PROFESSIONALE
^^ {{oggetto}}

## Art. 1 – Oggetto
Il Cliente conferisce a {{studio.nome}} ({{studio.iscrizione}}), di seguito "Professionista", l'incarico di svolgere le seguenti attività:

{{dettaglioAttivita}}

L'incarico è limitato alle attività descritte; eventuali ulteriori prestazioni saranno oggetto di separato accordo.

## Art. 2 – Durata
{{durataIncarico}}

## Art. 3 – Compenso
Il compenso è pari a € {{importo}}. {{regimeIva}}

{{condizioniPagamento}}

## Art. 4 – Obblighi del Cliente
- fornire tempestivamente la documentazione necessaria e comunicare ogni variazione rilevante;
- collaborare con il Professionista e rispondere alle richieste di integrazione;
- fornire le informazioni richieste per l'adeguata verifica ai sensi del D.Lgs. 231/2007.

## Art. 5 – Responsabilità e polizza
Il Professionista opera con la diligenza richiesta dalla natura dell'attività (art. 2236 c.c.). Estremi della polizza RC professionale: {{studio.polizza}}

## Art. 6 – Recesso
Ciascuna parte può recedere con comunicazione scritta (PEC o raccomandata) e preavviso di 15 giorni. Resta dovuto il compenso per l'attività già svolta. Il Professionista può recedere con effetto immediato nei casi previsti dalla normativa antiriciclaggio.

## Art. 7 – Codice deontologico e strumenti di intelligenza artificiale
Il Professionista opera nel rispetto del Codice deontologico dei dottori commercialisti e degli esperti contabili, che il Cliente può consultare e che disciplina i diritti e i doveri reciproci. Lo studio può avvalersi di strumenti di intelligenza artificiale come supporto ad attività di analisi, ricerca e organizzazione; le valutazioni, i pareri e le scelte professionali restano sempre di esclusiva responsabilità del Professionista.

## Art. 8 – Trattamento dei dati personali
I dati sono trattati esclusivamente per l'esecuzione dell'incarico e gli obblighi di legge, ai sensi del Reg. UE 2016/679. Titolare: {{studio.nome}} – {{studio.pec}}.

## Art. 9 – Foro competente
Per ogni controversia è competente il Foro di {{studio.citta}}.

| Il Professionista | Il Cliente |
|---|---|
| {{studio.nome}} | {{cliente.ragioneSociale}} |
| | |
| ______________________ | ______________________ |

Luogo e data: ____________________`),
    mk('Mandato professionale', 'Lettera di rinuncia / cessazione dell\'incarico', `>> {{data.luogoOggi}}

**Spett.le**
**{{cliente.ragioneSociale}}**
{{cliente.indirizzo}}

**Oggetto:** {{oggetto}}

Con la presente, in forma scritta e con congruo anticipo, Le comunichiamo che l'incarico professionale conferito a {{studio.nome}} cesserà con effetto dal ____________________.

Fino a tale data lo studio proseguirà le attività in corso e porterà a termine gli adempimenti la cui scadenza cade entro la data di cessazione. Per gli adempimenti successivi, o che avete deciso di affidare al nuovo professionista, Le chiediamo di comunicarci il nominativo del collega subentrante, al quale metteremo a disposizione, previa Sua autorizzazione, la documentazione e le informazioni necessarie per il passaggio di consegne.

Restano dovuti i compensi per l'attività già svolta.

Cordiali saluti.

**{{studio.nome}}**
{{studio.pec}}`),
    mk(CATEGORIA_DELEGA_ADDEBITO, 'Delega addebito F24 su conto corrente', corpoDelegaAddebitoF24(), 'lettera'),
  ];
}
function aggiungiModelliBaseStrutturati() {
  const esistenti = new Set((STATE.modelliDocumento || []).map(m => m.nome));
  const nuovi = modelliBaseStrutturati().filter(m => !esistenti.has(m.nome));
  nuovi.forEach(m => STATE.modelliDocumento.push(m));
  if (nuovi.length) salvaStato();
  return nuovi.length;
}
/* Navigazione: ricerca per nome/categoria + chip delle categorie con conteggio (clic = mostra solo quella), righe compatte cliccabili. */
let MOD_FILTRO = { q: '', cat: '' }; // cat: '' = tutte, '__moduli' = moduli dei preventivi, altrimenti il nome della categoria
function renderModelliDocumento() {
  const modelli = STATE.modelliDocumento;
  const moduli = STATE.moduliPreventivo || [];
  const bottoni = `<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;"><button class="btn" data-action="setup-vai" data-imp="studio" data-nav="impostazioni" title="Carica il logo e imposta il piè di pagina che compaiono nei documenti">🖼 Logo e piè di pagina</button><button class="btn" data-action="modelli-base-strutturati" title="Aggiunge un preventivo a voci e un mandato completi di tabella compensi, polizza, recesso, privacy">+ Aggiungi modelli base strutturati</button><button class="btn primary" data-action="nuovo-modello">+ Nuovo modello</button></div>`;
  if (modelli.length === 0) {
    return `<div style="margin-bottom:10px;">${bottoni}</div>` + `<div class="card"><div class="empty"><div class="big">Nessun modello ancora</div>Crea un modello per Preventivi, Mandati o documenti Antiriciclaggio: scrivi il testo con segnaposto {{così}}. Quelli automatici (dati cliente/studio/data) si compilano da soli.</div></div>` + renderModuliPreventivo();
  }
  const categorie = Array.from(new Set(modelli.map(m => m.categoria))).sort((a,b) => a.localeCompare(b));
  if (MOD_FILTRO.cat && MOD_FILTRO.cat !== '__moduli' && !categorie.includes(MOD_FILTRO.cat)) MOD_FILTRO.cat = '';
  const q = (MOD_FILTRO.q || '').trim().toLowerCase();
  const corrisponde = (m) => !q || m.nome.toLowerCase().includes(q) || (m.categoria || '').toLowerCase().includes(q);
  const chip = (cat, label, n) => `<button class="mod-chip ${MOD_FILTRO.cat === cat ? 'attivo' : ''}" data-action="mod-filtro-cat" data-cat="${escapeHtml(cat)}">${escapeHtml(label)} <span class="mod-chip-n">${n}</span></button>`;
  const chips = chip('', 'Tutti', modelli.length + moduli.length) + categorie.map(c => chip(c, c, modelli.filter(m => m.categoria === c).length)).join('') + chip('__moduli', 'Moduli preventivi', moduli.length);
  const barra = `<div class="card mod-barra">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
      <input type="text" class="mod-cerca" value="${escapeHtml(MOD_FILTRO.q)}" placeholder="Cerca un modello per nome o categoria..." data-action="mod-filtro-q" autocomplete="off">
      ${bottoni}
    </div>
    <div class="mod-chips">${chips}</div>
  </div>`;
  const mostraModelli = MOD_FILTRO.cat !== '__moduli';
  const mostraModuli = !MOD_FILTRO.cat || MOD_FILTRO.cat === '__moduli';
  let corpo = '';
  if (mostraModelli) {
    const cats = MOD_FILTRO.cat ? [MOD_FILTRO.cat] : categorie;
    corpo += cats.map(cat => {
      const modelliCat = modelli.filter(m => m.categoria === cat && corrisponde(m)).sort((a,b) => (b.predefinito?1:0) - (a.predefinito?1:0) || a.nome.localeCompare(b.nome));
      if (!modelliCat.length) return '';
      const righe = modelliCat.map(m => `<div class="mod-riga" data-action="modifica-modello" data-id="${m.id}" title="Apri il modello">
        <div class="mod-riga-nome">${escapeHtml(m.nome)} ${m.predefinito?'<span class="badge stato-inviato-telematicamente">Predefinito</span>':''} ${!m.attivo?'<span class="badge stato-errore">Disattivato</span>':''}</div>
        <div class="mod-riga-az">
          <button class="btn small" data-action="modifica-modello" data-id="${m.id}">Modifica</button>
          <button class="btn small" data-action="duplica-modello" data-id="${m.id}">Duplica</button>
          <button class="btn small danger" data-action="elimina-modello" data-id="${m.id}">Elimina</button>
        </div>
      </div>`).join('');
      return `<div class="section-title mod-gruppo-tit" style="margin-top:16px;">${escapeHtml(cat)} <span class="cnt">${modelliCat.length} ${modelliCat.length === 1 ? 'modello' : 'modelli'}</span></div>${categoriaEAml(cat) ? '<div class="helptext mod-gruppo-nota">Questi modelli compaiono nel fascicolo Antiriciclaggio del cliente.</div>' : ''}<div class="card" style="padding:4px 14px;">${righe}</div>`;
    }).join('');
    if (!corpo && q) corpo = `<div class="card" style="margin-top:12px;"><div class="empty">Nessun modello corrisponde a "${escapeHtml(MOD_FILTRO.q)}".</div></div>`;
  }
  if (mostraModuli && (!q || MOD_FILTRO.cat === '__moduli' || moduli.some(m => m.nome.toLowerCase().includes(q)))) corpo += renderModuliPreventivo(q);
  return barra + corpo;
}
function renderModuliPreventivo(q) {
  const moduli = (STATE.moduliPreventivo || []).filter(m => !q || m.nome.toLowerCase().includes(q));
  const righe = moduli.map(m => `<div class="card" style="margin-bottom:8px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
    <div><div style="font-weight:600;">${escapeHtml(m.nome)}</div></div>
    <div style="display:flex;gap:6px;"><button class="btn small" data-action="modulo-prev-modifica" data-id="${m.id}">Modifica</button><button class="btn small" data-action="modulo-prev-duplica" data-id="${m.id}">Duplica</button><button class="btn small danger" data-action="modulo-prev-elimina" data-id="${m.id}">Elimina</button></div></div></div>`).join('');
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin:26px 0 14px;"><div class="section-title" style="margin:0;">Moduli dei preventivi <span class="cnt">${moduli.length} ${moduli.length === 1 ? 'modulo' : 'moduli'}</span></div><button class="btn primary" data-action="modulo-prev-nuovo">+ Nuovo modulo</button></div>
    ${righe || '<div class="card"><div class="empty">Nessun modulo ancora.</div></div>'}`;
}
function modalModuloPreventivo(id) {
  const m = id ? (STATE.moduliPreventivo || []).find(x => x.id === id) : null;
  const att = m ? m.attivita.map(a => a.titolo + (a.descrizione ? ': ' + a.descrizione : '')).join('\n') : '';
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop"><div class="modal" style="max-width:680px;">
    <div style="display:flex;justify-content:space-between;"><h2>${m ? 'Modifica modulo' : 'Nuovo modulo'}</h2><button class="icon-x" data-action="chiudi-modal">✕</button></div>
    <div class="grid2">
      <div class="field full" style="grid-column:1/-1;"><label>Nome del modulo *</label><input id="mpNome" value="${escapeHtml(m ? m.nome : '')}" placeholder="es. Costituzione associazione"></div>
      <div class="field full" style="grid-column:1/-1;"><label>Oggetto del preventivo (dopo "proposta di")</label><input id="mpOggetto" value="${escapeHtml(m ? m.oggetto : '')}" placeholder="es. costituzione dell'Associazione"></div>
      <div class="field full" style="grid-column:1/-1;"><label>Frase della richiesta (dopo "formulazione di una proposta per")</label><input id="mpRichiesta" value="${escapeHtml(m ? m.richiesta : '')}" placeholder="es. la costituzione dell'associazione"></div>
      <div class="field"><label>Compenso suggerito (€, opzionale)</label><input type="number" step="0.01" id="mpCompenso" value="${m && m.compenso != null ? m.compenso : ''}"></div>
    </div>
    <div class="field full" style="margin-top:8px;"><label>Attività (una per riga: <b>Titolo: descrizione</b>)</label><textarea id="mpAttivita" rows="9" style="width:100%;">${escapeHtml(att)}</textarea></div>
    <div class="helptext">Nel preventivo diventano le voci a) b) c) con il titolo in grassetto.</div>
    <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" data-action="modulo-prev-salva" data-id="${m ? m.id : ''}">Salva</button></div></div></div>`;
}

/* Un solo modale per creare E modificare, stesso pattern di modalPreventivo/modalF24. La
   categoria è testo libero (con datalist di suggerimenti) invece di un elenco fisso: un modello
   antiriciclaggio nuovo basta farlo iniziare per "AML" per comparire automaticamente nel fascicolo
   cliente invece che tra Preventivi e mandati (vedi categoriaEAml). */
// Task #175: converte il testo del modello in HTML con i segnaposto {{così}} evidenziati - usata
// sia per il backdrop dell'editor (modalModelloDocumento) sia, potenzialmente, altrove in futuro
// per mostrare un'anteprima colorata senza duplicare la regex di risolviTemplateDocumento.
function evidenziaSegnaposto(testo) {
  return escapeHtml(testo || '').replace(/\{\{([^{}\n]*)\}\}/g, '<mark>{{$1}}</mark>');
}
function modalModelloDocumento(id) {
  const editing = id ? STATE.modelliDocumento.find(x => x.id === id) : null;
  if (id && !editing) { toast('Modello non trovato.'); return; }
  const categorieEsistenti = Array.from(new Set(CATEGORIE_MODELLO_BASE.concat(STATE.modelliDocumento.map(m => m.categoria))));
  const html = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:860px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>${editing?'Modifica modello':'Nuovo modello documento'}</h2><div class="modal-sub">Scrivi il documento come in Word: i campi (nome cliente, studio, data...) si inseriscono con un clic e si compilano da soli.</div></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      <form id="formModello" onsubmit="return false;">
        <div class="grid2">
          <div class="field"><label>Categoria *</label><input id="modCategoria" list="modCategorieList" value="${editing?escapeHtml(editing.categoria):''}" placeholder="es. Preventivo, AML - Dichiarazione cliente">
          <datalist id="modCategorieList">${categorieEsistenti.map(c=>`<option value="${escapeHtml(c)}">`).join('')}</datalist></div>
          <div class="field"><label>Nome modello *</label><input id="modNome" value="${editing?escapeHtml(editing.nome):''}" placeholder="es. Preventivo standard"></div>
        </div>
        <div class="field full" style="grid-column:1/-1;margin-top:10px;">
          <label>Testo del modello * <span style="font-weight:400;color:var(--text-mut);">— scrivi direttamente sul foglio; i campi colorati si compilano da soli quando crei il documento</span></label>
          ${editorDocumentoHtml('modCorpo', editing ? editing.corpo : '', true)}
        </div>
        <div class="grid2" style="margin-top:14px;">
          <label style="display:flex;align-items:center;gap:8px;font-weight:400;"><input type="checkbox" id="modAttivo" ${(!editing || editing.attivo)?'checked':''}> Attivo (selezionabile quando si crea un documento)</label>
          <label style="display:flex;align-items:center;gap:8px;font-weight:400;"><input type="checkbox" id="modPredefinito" ${editing&&editing.predefinito?'checked':''}> Predefinito per questa categoria</label>
        </div>
      </form>
      <div class="modal-actions">
        <button class="btn" data-action="chiudi-modal">Annulla</button>
        <button class="btn primary" data-action="salva-modello" data-id="${editing?editing.id:''}">${editing?'Salva modifiche':'Crea modello'}</button>
      </div>
    </div>
  </div>`;
  document.getElementById('modalRoot').innerHTML = html;
}

/* ============================================================================================
   RICHIESTE DOCUMENTI VIA MAIL (estratti conto, buste paga, fatture estere, fatture con ritenuta...)
   Flusso: Studiofy invia la richiesta dalla casella Gmail dell'operatore (con doppio controllo) e ricorda la
   conversazione; ogni 5 minuti (e col pulsante "Controlla risposte") legge SOLO quelle conversazioni. Se arriva una
   risposta compare un badge: l'operatore apre la finestra di controllo, guarda gli allegati e segna ognuno come
   "adeguato" (viene archiviato nella cartella del cliente) o "non adeguato". Nulla viene archiviato senza questo clic.
   Stato in STATE.richiesteDocumenti[]:
   { id, clienteId, tipo, periodo, a, oggetto, inviataIl, operatore, threadId, messageId, manuale,
     stato: 'in_attesa' | 'soddisfatta' | 'annullata', ultimoControllo, errore,
     risposte: [{ id, da, daIndirizzo, data, anteprima, controllata, allegati: [{ id, nome, tipo, dimensione, esito: null|'adeguato'|'non_adeguato', percorso }] }] }
   ============================================================================================ */
const TIPI_RICHIESTA_DOC = [
  { chiave: 'estratto_conto', nome: 'Estratto conto', area: 'contabilita', sotto: 'Estratti conto', categoria: 'Registro contabile', periodoEtichetta: 'Periodo (es. ottobre 2026)',
    oggetto: p => 'Richiesta estratto conto' + (p ? ' - ' + p : ''),
    corpo: (p, firma) => `Buongiorno,\n\nper poter proseguire con la contabilità vi chiedo cortesemente di inviarmi l'estratto conto${p ? ' relativo a ' + p : ''}.\n\nPotete rispondere direttamente a questa mail allegando il file (meglio in PDF).\n\nGrazie e un cordiale saluto,\n${firma}` },
  { chiave: 'buste_paga', nome: 'Buste paga', area: 'contabilita', sotto: 'Buste paga', categoria: 'Busta paga', periodoEtichetta: 'Periodo (es. ottobre 2026)',
    oggetto: p => 'Richiesta buste paga' + (p ? ' - ' + p : ''),
    corpo: (p, firma) => `Buongiorno,\n\nvi chiedo cortesemente di inviarmi le buste paga${p ? ' relative a ' + p : ''}.\n\nPotete rispondere direttamente a questa mail allegando i file (meglio in PDF).\n\nGrazie e un cordiale saluto,\n${firma}` },
  { chiave: 'fatture_estere', nome: 'Fatture estere', area: 'contabilita', sotto: 'Fatture estere', categoria: 'Registro contabile', periodoEtichetta: 'Periodo (es. ottobre 2026)',
    oggetto: p => 'Richiesta fatture estere' + (p ? ' - ' + p : ''),
    corpo: (p, firma) => `Buongiorno,\n\nper la registrazione e gli adempimenti IVA vi chiedo cortesemente di inviarmi le fatture di acquisto emesse da fornitori esteri${p ? ' relative a ' + p : ''}.\n\nPotete rispondere direttamente a questa mail allegando i file (meglio in PDF).\n\nGrazie e un cordiale saluto,\n${firma}` },
  { chiave: 'fatture_ritenuta', nome: 'Fatture con ritenuta pagate', area: 'contabilita', sotto: 'Fatture con ritenuta', categoria: 'Registro contabile', periodoEtichetta: 'Periodo (es. ottobre 2026)',
    oggetto: p => 'Richiesta fatture con ritenuta pagate' + (p ? ' - ' + p : ''),
    corpo: (p, firma) => `Buongiorno,\n\nper il versamento delle ritenute vi chiedo cortesemente di inviarmi le fatture con ritenuta d'acconto che avete pagato${p ? ' nel periodo ' + p : ''}, con la data dell'effettivo pagamento.\n\nPotete rispondere direttamente a questa mail allegando i file (meglio in PDF).\n\nGrazie e un cordiale saluto,\n${firma}` },
  { chiave: 'altro', nome: 'Altro documento', area: 'documenti', sotto: '', categoria: 'Altro', periodoEtichetta: 'Documento / periodo (es. visura camerale)',
    oggetto: p => 'Richiesta documenti' + (p ? ' - ' + p : ''),
    corpo: (p, firma) => `Buongiorno,\n\nvi chiedo cortesemente di inviarmi${p ? ': ' + p : ' i documenti che vi ho indicato'}.\n\nPotete rispondere direttamente a questa mail allegando i file (meglio in PDF).\n\nGrazie e un cordiale saluto,\n${firma}` },
];
function tipoRichiestaDoc(chiave) { return TIPI_RICHIESTA_DOC.find(t => t.chiave === chiave) || TIPI_RICHIESTA_DOC[TIPI_RICHIESTA_DOC.length - 1]; }
function richiesteDoc() { if (!Array.isArray(STATE.richiesteDocumenti)) STATE.richiesteDocumenti = []; return STATE.richiesteDocumenti; }
function richiestaDocById(id) { return richiesteDoc().find(x => x.id === id); }
function richiestaDocDaControllare(r) { return r.stato === 'in_attesa' && (r.risposte || []).some(x => !x.controllata); }
/* Le richieste sono legate alla casella di chi le ha inviate: il badge compare solo a lui. */
function richiesteDaControllare() { const op = operatoreCorrente() || ''; return richiesteDoc().filter(r => (!r.operatore || r.operatore === op) && richiestaDocDaControllare(r)); }
function richiesteDaControllareConteggio() { return richiesteDaControllare().length; }
function sottocartellaRichiestaDoc(r) {
  const t = tipoRichiestaDoc(r.tipo); const m = String(r.periodo || '').match(/\b(20\d{2})\b/);
  return sottocartellaArea(t.area, m ? m[1] : (r.inviataIl || oggiISO()).slice(0, 4), t.sotto);
}
function dimensioneLeggibile(n) { n = Number(n) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
const STATI_RICHIESTA_DOC = { in_attesa: ['In attesa', 'info'], soddisfatta: ['Ricevuta', 'ok'], annullata: ['Annullata', ''] };

function nomeClienteRichiesta(r) { return r.clienteId && clienteById(r.clienteId) ? nomeCliente(r.clienteId) : (r.a || 'Nessun cliente'); }
function renderRichiesteDocumenti() {
  const lista = richiesteDoc().slice().sort((a, b) => (b.inviataIl || '').localeCompare(a.inviataIl || ''));
  const daCtrl = richiesteDaControllareConteggio();
  const aperte = lista.filter(r => r.stato === 'in_attesa'), chiuse = lista.filter(r => r.stato !== 'in_attesa').slice(0, 8);
  const riga = (r) => {
    const t = tipoRichiestaDoc(r.tipo), st = STATI_RICHIESTA_DOC[r.stato] || STATI_RICHIESTA_DOC.in_attesa;
    const nuove = richiestaDocDaControllare(r) && (!r.operatore || r.operatore === (operatoreCorrente() || ''));
    const nAll = (r.risposte || []).reduce((s, x) => s + (x.controllata ? 0 : x.allegati.length), 0);
    return `<div class="cat-tipo" style="padding:10px 14px;${nuove ? 'border-left:4px solid var(--arancio,#e08a00);' : ''}">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <div style="flex:1;min-width:220px;">
          <div style="font-weight:700;font-size:13px;">${escapeHtml(nomeClienteRichiesta(r))} · ${escapeHtml(t.nome)}${r.periodo ? ' · ' + escapeHtml(r.periodo) : ''}</div>
          <div class="helptext">Inviata il ${fmtData((r.inviataIl || '').slice(0, 10))} a ${escapeHtml(r.a || '')}${r.operatore ? ' da ' + escapeHtml(r.operatore) : ''}${r.manuale ? ' · <b>senza controllo automatico</b> (la casella non è collegata con Google)' : ''}</div>
          ${r.errore ? `<div class="helptext" style="color:var(--rosso);">⚠ ${escapeHtml(r.errore)}</div>` : ''}
        </div>
        <span class="badge ${st[1]}">${st[0]}</span>
        ${nuove ? `<button class="btn small primary" data-action="rd-apri" data-id="${r.id}">📎 Risposta da controllare${nAll ? ' (' + nAll + ' file)' : ''}</button>` : `<button class="btn small" data-action="rd-apri" data-id="${r.id}">Apri</button>`}
      </div>
    </div>`;
  };
  const mail = (typeof MAIL_STATO !== 'undefined' && MAIL_STATO) || null;
  const avvisoLettura = (mail && mail.configurata && mail.metodo === 'google' && !mail.lettura)
    ? `<div class="helptext" style="color:var(--rosso);margin:6px 0;">Per leggere le risposte devi ricollegare la casella: Impostazioni → Studio → La mia casella mail → Scollega, poi «Accedi con Google» e consenti anche la lettura.</div>` : '';
  return `<div class="card">
    <div class="section-title">Richieste documenti ai clienti <span class="cnt">${aperte.length}</span> ${daCtrl ? `<span class="badge" style="background:var(--rosso-bg);color:var(--rosso);">${daCtrl} con risposta</span>` : ''}</div>
    <div class="helptext" style="margin-bottom:8px;">Estratti conto, buste paga, fatture estere o con ritenuta: la richiesta parte dalla tua casella Gmail; quando il cliente risponde compare qui un avviso e tu decidi se il file va bene (viene archiviato nella sua cartella).</div>
    ${avvisoLettura}
    ${aperte.map(riga).join('') || '<div class="helptext">Nessuna richiesta in attesa.</div>'}
    ${chiuse.length ? `<details style="margin-top:8px;"><summary class="helptext" style="cursor:pointer;">Ultime chiuse (${chiuse.length})</summary>${chiuse.map(riga).join('')}</details>` : ''}
    <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn small primary" data-action="rp-nuova">+ Chiedi nel portale</button>
      <button class="btn small" data-action="rd-nuova">+ Richiesta via mail</button>
      <button class="btn small" data-action="rd-controlla-ora">↻ Controlla risposte ora</button>
    </div>
  </div>`;
}

function emailCliente(cl) { const co = (cl && cl.contatti) || {}; return co.email || co.emailAmministrazione || ''; }
function modalNuovaRichiestaDoc(preset) {
  preset = preset || {};
  const clienti = STATE.clienti.filter(c => c.stato !== 'cessato').slice().sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale));
  const clienteId = preset.clienteId || '';
  const tipo = tipoRichiestaDoc(preset.tipo || 'estratto_conto');
  const firma = operatoreCorrente() || (STATE.meta && STATE.meta.studioNome) || 'Lo studio';
  const periodo = preset.periodo || '';
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop"><div class="modal" style="max-width:620px;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;"><div><h2>Nuova richiesta documenti</h2>
      <div class="modal-sub">La mail parte dalla tua casella Gmail, dopo un controllo finale. Le risposte le vedrai qui.</div></div><button class="icon-x" data-action="chiudi-modal">×</button></div>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <div class="field"><label>Cliente <span style="font-weight:400;color:var(--text-mut);">(facoltativo)</span></label><select id="rdCliente" data-action="rd-aggiorna"><option value="">— nessun cliente —</option>${clienti.map(c => `<option value="${c.id}" ${c.id === clienteId ? 'selected' : ''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}</select></div>
      <div class="field"><label>Documento richiesto</label><select id="rdTipo" data-action="rd-aggiorna">${TIPI_RICHIESTA_DOC.map(t => `<option value="${t.chiave}" ${t.chiave === tipo.chiave ? 'selected' : ''}>${escapeHtml(t.nome)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label id="rdPeriodoLbl">${escapeHtml(tipo.periodoEtichetta)}</label><input type="text" id="rdPeriodo" value="${escapeHtml(periodo)}" data-action="rd-aggiorna-periodo"></div>
    <div class="field"><label>Destinatario</label><input type="text" id="rdA" value="${escapeHtml(preset.a || emailCliente(clienteById(clienteId)))}" placeholder="email del cliente"></div>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;"><div class="field"><label>Cc <span style="font-weight:400;color:var(--text-mut);">(separa con virgola)</span></label><input type="text" id="rdCc" value="${escapeHtml(preset.cc || '')}"></div>
      <div class="field"><label>Ccn <span style="font-weight:400;color:var(--text-mut);">(copia nascosta)</span></label><input type="text" id="rdBcc" value="${escapeHtml(preset.bcc || '')}"></div></div>
    <div class="field"><label>Oggetto</label><input type="text" id="rdOggetto" value="${escapeHtml(preset.oggetto || tipo.oggetto(periodo))}"></div>
    <div class="field"><label>Messaggio</label><textarea id="rdCorpo" style="width:100%;min-height:200px;">${escapeHtml(preset.corpo || tipo.corpo(periodo, firma))}</textarea></div>
    <div class="helptext" id="rdInfo"></div>
    <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" id="rdBtnInvia" data-action="rd-invia">✉ Controlla e invia</button></div>
  </div></div>`;
  caricaMailStato().then(st => {
    const info = h('rdInfo'), btn = h('rdBtnInvia'); if (!info) return;
    if (!st || !st.configurata) { info.textContent = 'La tua casella non è collegata (Impostazioni → Studio → La mia casella mail): non posso inviare.'; if (btn) btn.disabled = true; return; }
    if (st.metodo !== 'google' || !st.lettura) info.textContent = 'Attenzione: senza «Accedi con Google» con permesso di lettura la mail parte ma Studiofy non potrà avvisarti delle risposte (dovrai segnarle a mano).';
    else info.textContent = 'Da: ' + st.utente + '. Le risposte a questa mail ti verranno segnalate con un badge.';
  });
}
/* Cambio cliente/tipo/periodo: aggiorna destinatario, oggetto e testo proposti (l'operatore può poi modificarli). */
function aggiornaModalRichiestaDoc(soloPeriodo) {
  const tipo = tipoRichiestaDoc((h('rdTipo') || {}).value), periodo = ((h('rdPeriodo') || {}).value || '').trim();
  const firma = operatoreCorrente() || (STATE.meta && STATE.meta.studioNome) || 'Lo studio';
  if (!soloPeriodo) { const cl = clienteById((h('rdCliente') || {}).value); if (cl && h('rdA')) h('rdA').value = emailCliente(cl); if (h('rdPeriodoLbl')) h('rdPeriodoLbl').textContent = tipo.periodoEtichetta; }
  if (h('rdOggetto')) h('rdOggetto').value = tipo.oggetto(periodo);
  if (h('rdCorpo')) h('rdCorpo').value = tipo.corpo(periodo, firma);
}
function inviaRichiestaDoc() {
  const clienteId = (h('rdCliente') || {}).value, chiave = (h('rdTipo') || {}).value, periodo = ((h('rdPeriodo') || {}).value || '').trim();
  const a = ((h('rdA') || {}).value || '').trim(), oggetto = ((h('rdOggetto') || {}).value || '').trim(), corpo = (h('rdCorpo') || {}).value || '';
  const cc = ((h('rdCc') || {}).value || '').trim(), bcc = ((h('rdBcc') || {}).value || '').trim();
  return chiediConfermaInvioMail({ a, cc, bcc, oggetto, corpo, clienteId }).then(ok => {
    if (!ok) return false;
    const btn = h('rdBtnInvia'); if (btn) { btn.disabled = true; btn.textContent = 'Invio in corso...'; }
    return inviaMail(a, oggetto, corpo, cc, { bcc, confermato: true, contesto: 'richiesta-documenti' }).then(d => {
      if (!d.ok) { toast('⚠ ' + (d.errore || 'Invio non riuscito.'), true); if (btn) { btn.disabled = false; btn.textContent = '✉ Controlla e invia'; } return false; }
      richiesteDoc().push({ id: uid('rd'), clienteId, tipo: chiave, periodo, a, oggetto, inviataIl: new Date().toISOString(), operatore: operatoreCorrente() || '',
        threadId: d.threadId || '', messageId: d.messageId || '', manuale: !d.threadId, stato: 'in_attesa', risposte: [] });
      salvaStato(); chiudiModal(); render();
      toast(d.threadId ? 'Richiesta inviata: ti avviso quando il cliente risponde.' : 'Richiesta inviata (senza controllo automatico delle risposte).');
      return true;
    });
  });
}

let RD_CONTROLLO_IN_CORSO = false;
/* Legge le conversazioni delle mie richieste in attesa e registra le nuove risposte. silenzioso = nessun messaggio se non c'è nulla di nuovo. */
function controllaRisposteRichieste(silenzioso) {
  if (RD_CONTROLLO_IN_CORSO || !HTTP_SYNC_ATTIVO) return Promise.resolve(0);
  const op = operatoreCorrente() || '';
  const mie = richiesteDoc().filter(r => r.stato === 'in_attesa' && r.threadId && (!r.operatore || r.operatore === op));
  if (!mie.length) { if (!silenzioso) toast('Nessuna richiesta in attesa da controllare.'); return Promise.resolve(0); }
  RD_CONTROLLO_IN_CORSO = true;
  return caricaMailStato().then(st => {
    if (!st || !st.configurata || st.metodo !== 'google' || !st.lettura) { if (!silenzioso) toast('Per leggere le risposte ricollega la casella con «Accedi con Google» (consenti la lettura).', true); return 0; }
    return mailChiama('/api/mail/richieste/controlla', { richieste: mie.map(r => ({ id: r.id, threadId: r.threadId })) }).then(d => {
      if (!d || !d.ok) { if (!silenzioso) toast('⚠ ' + ((d && d.errore) || 'Controllo non riuscito.'), true); return 0; }
      let nuove = 0; const nomi = [];
      (d.risultati || []).forEach(res => {
        const r = richiestaDocById(res.id); if (!r) return;
        r.ultimoControllo = new Date().toISOString();
        if (res.errore) { r.errore = res.errore; return; }
        r.errore = '';
        (res.messaggi || []).forEach(m => {
          if ((r.risposte || []).some(x => x.id === m.id)) return;
          (r.risposte = r.risposte || []).push({ id: m.id, da: m.da, daIndirizzo: m.daIndirizzo, data: m.data, anteprima: m.anteprima, controllata: false, allegati: (m.allegati || []).map(a => Object.assign({}, a, { esito: null })) });
          nuove++; nomi.push(nomeClienteRichiesta(r));
        });
      });
      salvaStato();
      if (nuove) { toast('📎 Nuova risposta da ' + Array.from(new Set(nomi)).join(', ') + ': controlla i documenti ricevuti.'); }
      else if (!silenzioso) toast('Nessuna nuova risposta.');
      if (nuove || !silenzioso) { if (typeof VIEW !== 'undefined' && !document.querySelector('#modalRoot .modal')) render(); }
      return nuove;
    });
  }).finally(() => { RD_CONTROLLO_IN_CORSO = false; });
}

function linkGmailConversazione(r) {
  const st = (typeof MAIL_STATO !== 'undefined' && MAIL_STATO) || {};
  return 'https://mail.google.com/mail/' + (st.utente ? '?authuser=' + encodeURIComponent(st.utente) : '') + '#all/' + encodeURIComponent(r.threadId || '');
}
function modalControllaRichiesta(id) {
  const r = richiestaDocById(id); if (!r) return;
  const t = tipoRichiestaDoc(r.tipo), cl = clienteById(r.clienteId), cartella = sottocartellaRichiestaDoc(r);
  const noti = cl ? [(cl.contatti || {}).email, (cl.contatti || {}).emailAmministrazione, (cl.contatti || {}).pec].filter(Boolean).map(x => String(x).toLowerCase()) : [];
  const vietata = (nome) => /\.(exe|bat|cmd|com|scr|pif|msi|msp|jar|js|jse|vbs|vbe|wsf|wsh|ps1|psm1|lnk|reg|hta|dll|cpl|iso|img|apk)$/i.test(nome || '');
  const rispHtml = (r.risposte || []).map(x => {
    const diverso = noti.length && !noti.includes((x.daIndirizzo || '').toLowerCase());
    const all = x.allegati.map(a => {
      const bloccato = vietata(a.nome);
      const dati = `data-id="${r.id}" data-msg="${x.id}" data-att="${escapeHtml(a.id)}"`;
      let azioni;
      if (a.esito === 'adeguato') azioni = `<span class="badge ok">✓ Archiviato</span> <span class="helptext">${escapeHtml(a.percorso || '')}</span>`;
      else if (a.esito === 'non_adeguato') azioni = `<span class="badge" style="background:var(--rosso-bg);color:var(--rosso);">✗ Non adeguato</span> <button class="btn small" ${'data-action="rd-allegato-ok" ' + dati}>Invece va bene</button>`;
      else if (bloccato) azioni = `<span class="helptext" style="color:var(--rosso);">Tipo di file non ammesso: non viene aperto né archiviato.</span> <button class="btn small danger" data-action="rd-allegato-no" ${dati}>✗ Non adeguato</button>`;
      else azioni = `<button class="btn small" data-action="rd-allegato-anteprima" ${dati}>👁 Anteprima</button> <button class="btn small primary" data-action="rd-allegato-ok" ${dati} title="Archivia in ${escapeHtml(cartella)}">✓ Adeguato: archivia</button> <button class="btn small danger" data-action="rd-allegato-no" ${dati}>✗ Non adeguato</button>`;
      return `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--border);"><span style="flex:1;min-width:200px;">📎 <b>${escapeHtml(a.nome)}</b> <span class="helptext">${dimensioneLeggibile(a.dimensione)}</span></span>${azioni}</div>`;
    }).join('');
    return `<div class="card" style="margin:10px 0;${x.controllata ? 'opacity:.7;' : ''}">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;"><b>${escapeHtml(x.da || x.daIndirizzo || '')}</b><span class="helptext">${x.data ? fmtData(x.data.slice(0, 10)) : ''}</span>
        ${diverso ? `<span class="badge" style="background:#fff3cd;color:#8a6d00;" title="Indirizzi in anagrafica: ${escapeHtml(noti.join(', '))}">⚠ mittente diverso dall'anagrafica</span>` : ''}
        ${x.controllata ? '<span class="badge">controllata</span>' : ''}</div>
      ${x.anteprima ? `<div class="helptext" style="margin:6px 0;white-space:pre-wrap;">«${escapeHtml(x.anteprima)}»</div>` : ''}
      ${all || '<div class="helptext">Nessun allegato in questa risposta.</div>'}
      ${x.controllata ? '' : `<div style="margin-top:8px;"><button class="btn small" data-action="rd-letta" data-id="${r.id}" data-msg="${x.id}">Segna come controllata</button></div>`}
    </div>`;
  }).join('');
  const nonAdeguata = (r.risposte || []).some(x => x.allegati.some(a => a.esito === 'non_adeguato')) && !(r.risposte || []).some(x => x.allegati.some(a => a.esito === 'adeguato'));
  const st = STATI_RICHIESTA_DOC[r.stato] || STATI_RICHIESTA_DOC.in_attesa;
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop"><div class="modal" style="max-width:720px;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;"><div><h2>${escapeHtml(nomeClienteRichiesta(r))} · ${escapeHtml(t.nome)}${r.periodo ? ' · ' + escapeHtml(r.periodo) : ''}</h2>
      <div class="modal-sub">Richiesta del ${fmtData((r.inviataIl || '').slice(0, 10))} a ${escapeHtml(r.a || '')} · <span class="badge ${st[1]}">${st[0]}</span><br>I file adeguati vengono archiviati in <b>${escapeHtml(cartella)}</b>.</div></div><button class="icon-x" data-action="chiudi-modal">×</button></div>
    ${cl ? '' : `<div class="field" style="margin:8px 0;"><label>Collega a un cliente <span style="font-weight:400;color:var(--text-mut);">(necessario per archiviare i file)</span></label><select data-action="rd-collega-cliente" data-id="${r.id}"><option value="">— scegli —</option>${STATE.clienti.filter(x => x.stato !== 'cessato').slice().sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale)).map(x => `<option value="${x.id}">${escapeHtml(x.ragioneSociale)}</option>`).join('')}</select></div>`}
    ${r.threadId ? `<div style="margin:8px 0;"><a href="${linkGmailConversazione(r)}" target="_blank" rel="noopener">Apri la conversazione in Gmail ↗</a></div>` : ''}
    ${rispHtml || `<div class="helptext" style="margin:10px 0;">Nessuna risposta ricevuta${r.manuale ? ' (controllo automatico non disponibile per questa richiesta)' : ' finora'}.</div>`}
    ${nonAdeguata && r.stato === 'in_attesa' && r.canale !== 'portale' ? `<div class="portal-banner" style="margin:8px 0;">Il file ricevuto non andava bene. <button class="btn small primary" data-action="rd-richiedi-di-nuovo" data-id="${r.id}">Richiedi di nuovo</button></div>` : ''}
    <div class="modal-actions" style="flex-wrap:wrap;">
      <button class="btn" data-action="chiudi-modal">Chiudi</button>
      ${r.stato === 'in_attesa' ? `<button class="btn" data-action="rd-stato" data-id="${r.id}" data-stato="soddisfatta">Segna come ricevuta</button><button class="btn danger" data-action="rd-stato" data-id="${r.id}" data-stato="annullata">Annulla richiesta</button>`
        : `<button class="btn" data-action="rd-stato" data-id="${r.id}" data-stato="in_attesa">Riapri</button>`}
    </div>
  </div></div>`;
}
function cambiaStatoRichiestaDoc(id, stato) {
  const r = richiestaDocById(id); if (!r) return;
  r.stato = stato; if (stato !== 'in_attesa') r.chiusaIl = new Date().toISOString(); else delete r.chiusaIl;
  salvaStato(); modalControllaRichiesta(id); render();
}
function segnaRispostaControllata(id, msgId) {
  const r = richiestaDocById(id); const x = r && r.risposte.find(y => y.id === msgId); if (!x) return;
  x.controllata = true; salvaStato(); modalControllaRichiesta(id); render();
}
function trovaAllegatoRichiesta(id, msgId, attId) {
  const r = richiestaDocById(id); const x = r && r.risposte.find(y => y.id === msgId); const a = x && x.allegati.find(z => z.id === attId);
  return { r, x, a };
}
/* Dopo ogni giudizio: se tutti i file della risposta hanno un esito la risposta è "controllata"; se ne è stato archiviato uno la richiesta è ricevuta. */
function aggiornaDopoEsitoAllegato(r, x) {
  if (x.allegati.every(a => a.esito)) x.controllata = true;
  if (x.allegati.some(a => a.esito === 'adeguato')) { r.stato = 'soddisfatta'; r.chiusaIl = new Date().toISOString(); }
}
function giudicaAllegatoRichiesta(id, msgId, attId, adeguato) {
  const { r, x, a } = trovaAllegatoRichiesta(id, msgId, attId); if (!a) return Promise.resolve(false);
  if (!adeguato) { a.esito = 'non_adeguato'; aggiornaDopoEsitoAllegato(r, x); salvaStato(); modalControllaRichiesta(id); render(); return Promise.resolve(true); }
  const cl = clienteById(r.clienteId); if (!cl) { toast('Collega prima la richiesta a un cliente (in alto nella finestra): serve per archiviare il file nella sua cartella.', true); return Promise.resolve(false); }
  const t = tipoRichiestaDoc(r.tipo);
  if (r.canale === 'portale') { // il file è già nella cartella del cliente (caricato da lui dal portale): basta registrarlo tra i documenti
    a.esito = 'adeguato';
    aggiungiDocumento({ clienteId: cl.id, categoria: t.categoria, nome: ((r.titolo || t.nome) + ' - ' + a.nome).slice(0, 120), dataCaricamento: oggiISO(), dataScadenza: null, filePercorso: a.percorso, fileNome: a.nome, fileDimensione: a.dimensione || 0 });
    aggiornaDopoEsitoAllegato(r, x); salvaStato(); modalControllaRichiesta(id); render();
    toast('Documento registrato tra i documenti di ' + cl.ragioneSociale + '.');
    return Promise.resolve(true);
  }
  return mailChiama('/api/mail/richieste/archivia', { threadId: r.threadId, messageId: msgId, attachmentId: attId, clienteId: cl.id, clienteNome: cl.ragioneSociale, sottocartella: sottocartellaRichiestaDoc(r), nomeFile: a.nome, confermato: true }).then(d => {
    if (!d.ok) { toast('⚠ ' + (d.errore || 'Archiviazione non riuscita.'), true); return false; }
    a.esito = 'adeguato'; a.percorso = d.percorso;
    aggiungiDocumento({ clienteId: cl.id, categoria: t.categoria, nome: (t.nome + (r.periodo ? ' ' + r.periodo : '') + ' - ' + a.nome).slice(0, 120), dataCaricamento: oggiISO(), dataScadenza: null, filePercorso: d.percorso, fileNome: d.nomeFile, fileDimensione: d.dimensione });
    aggiornaDopoEsitoAllegato(r, x); salvaStato(); modalControllaRichiesta(id); render();
    toast('Documento archiviato nella cartella di ' + cl.ragioneSociale + '.');
    return true;
  });
}
const TIPI_ANTEPRIMA_SICURI = /^(application\/pdf|image\/(png|jpe?g|gif|webp)|text\/plain)$/i;
function anteprimaAllegatoRichiesta(id, msgId, attId) {
  const { r, a } = trovaAllegatoRichiesta(id, msgId, attId); if (!a) return Promise.resolve(false);
  if (r.canale === 'portale') { if (!a.percorso) return Promise.resolve(false); window.open(linkScaricaFileReale(a.percorso), '_blank'); return Promise.resolve(true); }
  toast('Scarico l\'allegato...');
  return mailChiama('/api/mail/richieste/allegato', { threadId: r.threadId, messageId: msgId, attachmentId: attId }).then(d => {
    if (!d.ok) { toast('⚠ ' + (d.errore || 'Allegato non disponibile.'), true); return false; }
    const bin = atob(d.base64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const sicuro = TIPI_ANTEPRIMA_SICURI.test(d.tipo || '');
    const url = URL.createObjectURL(new Blob([bytes], { type: sicuro ? d.tipo : 'application/octet-stream' }));
    if (sicuro) window.open(url, '_blank');
    else { const l = document.createElement('a'); l.href = url; l.download = d.nomeFile || a.nome; document.body.appendChild(l); l.click(); l.remove(); toast('File scaricato: aprilo dalla cartella Download per controllarlo.'); }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
    return true;
  });
}
function richiediDiNuovoDoc(id) {
  const r = richiestaDocById(id); if (!r) return;
  const t = tipoRichiestaDoc(r.tipo), firma = firmaMail();
  modalNuovaRichiestaDoc({ clienteId: r.clienteId, tipo: r.tipo, periodo: r.periodo, a: r.a, oggetto: 'Re: ' + r.oggetto,
    corpo: `Buongiorno,\n\npurtroppo il file ricevuto non risulta utilizzabile (${t.nome.toLowerCase()}${r.periodo ? ', ' + r.periodo : ''}). Potete inviarlo nuovamente, in formato PDF e completo di tutte le pagine?\n\nGrazie e un cordiale saluto,\n${firma}` });
  r.stato = 'annullata'; r.chiusaIl = new Date().toISOString(); r.nota = 'Sostituita da una nuova richiesta'; salvaStato();
}

/* ===== Mail normali: bozze preparate (a mano o da Claude via MCP) e inviate da qui dopo il doppio controllo ===== */
function bozzeMailLista() { if (!Array.isArray(STATE.bozzeMail)) STATE.bozzeMail = []; return STATE.bozzeMail; }
function bozzeMailDaInviareConteggio() { return bozzeMailLista().filter(b => b.stato !== 'inviata').length; }
function renderBozzeMail() {
  const lista = bozzeMailLista().slice().sort((a, b) => (b.creataIl || '').localeCompare(a.creataIl || ''));
  const bozze = lista.filter(b => b.stato !== 'inviata'), inviate = lista.filter(b => b.stato === 'inviata').slice(0, 8);
  const riga = (b) => `<div class="cat-tipo" style="padding:10px 14px;display:flex;gap:12px;align-items:flex-start;">
    <div style="flex:1;min-width:0;"><div style="font-weight:600;font-size:13px;">${escapeHtml(b.oggetto || '(senza oggetto)')}</div>
      <div class="helptext">${b.clienteId ? escapeHtml(nomeCliente(b.clienteId)) + ' · ' : ''}a: ${escapeHtml(b.a || 'indirizzo mancante')}${b.creataDa ? ' · preparata da ' + escapeHtml(b.creataDa) : ''}${b.stato === 'inviata' ? ' · inviata il ' + fmtData(String(b.inviataIl || '').slice(0, 10)) : ''}</div>
      <div class="helptext" style="margin-top:3px;white-space:pre-wrap;">${escapeHtml(String(b.corpo || '').slice(0, 160))}${String(b.corpo || '').length > 160 ? '…' : ''}</div></div>
    <div style="display:flex;gap:6px;">${b.stato === 'inviata' ? `<button class="btn small" data-action="bm-apri" data-id="${b.id}">Apri</button>`
      : `<button class="btn small primary" data-action="bm-apri" data-id="${b.id}">Rivedi e invia</button><button class="btn small danger" data-action="bm-elimina" data-id="${b.id}">Elimina</button>`}</div></div>`;
  return `<div class="card" id="sezBozzeMail"><div class="section-title">Mail da inviare ${bozze.length ? `<span class="badge stato-da-fare">${bozze.length}</span>` : ''}
    <button class="btn small" style="margin-left:auto;" data-action="bm-nuova">+ Nuova mail</button></div>
    <div class="helptext" style="margin-bottom:6px;">Bozze di mail normali (anche preparate da Claude): non partono mai da sole, le rivedi e le invii tu dalla tua casella.</div>
    ${bozze.map(riga).join('') || '<div class="empty" style="padding:8px 0;">Nessuna bozza in attesa.</div>'}
    ${inviate.length ? `<details style="margin-top:8px;"><summary class="helptext" style="cursor:pointer;">Ultime inviate (${inviate.length})</summary>${inviate.map(riga).join('')}</details>` : ''}</div>`;
}
function modalBozzaMail(id, presetClienteId) {
  const b = id ? bozzeMailLista().find(x => x.id === id) : null;
  if (id && !b) return;
  const inviata = b && b.stato === 'inviata';
  const clienti = STATE.clienti.filter(c => c.stato !== 'cessato').slice().sort((x, y) => x.ragioneSociale.localeCompare(y.ragioneSociale));
  const clienteId = b ? (b.clienteId || '') : (presetClienteId || '');
  const dis = inviata ? 'disabled' : '';
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop"><div class="modal" style="max-width:640px;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;"><div><h2>${inviata ? 'Mail inviata' : (b ? 'Rivedi la mail' : 'Nuova mail')}</h2>
      <div class="modal-sub">${inviata ? 'Già inviata dalla tua casella.' : 'Parte dalla tua casella dopo un controllo finale. Il testo è modificabile.'}</div></div><button class="icon-x" data-action="chiudi-modal">×</button></div>
    <div class="field"><label>Cliente <span style="font-weight:400;color:var(--text-mut);">(facoltativo: serve solo per verificare l'indirizzo)</span></label><select id="bmCliente" ${dis} data-action="bm-cliente"><option value="">— nessun cliente —</option>${clienti.map(c => `<option value="${c.id}" ${c.id === clienteId ? 'selected' : ''}>${escapeHtml(c.ragioneSociale)}</option>`).join('')}</select></div>
    <div class="field"><label>Destinatario</label><input type="text" id="bmA" ${dis} value="${escapeHtml((b && b.a) || emailCliente(clienteById(clienteId)))}" placeholder="indirizzo email"></div>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;"><div class="field"><label>Cc <span style="font-weight:400;color:var(--text-mut);">(separa con virgola)</span></label><input type="text" id="bmCc" ${dis} value="${escapeHtml((b && b.cc) || '')}"></div>
      <div class="field"><label>Ccn <span style="font-weight:400;color:var(--text-mut);">(copia nascosta)</span></label><input type="text" id="bmBcc" ${dis} value="${escapeHtml((b && b.bcc) || '')}"></div></div>
    <div class="field"><label>Oggetto</label><input type="text" id="bmOggetto" ${dis} value="${escapeHtml((b && b.oggetto) || '')}"></div>
    <div class="field"><label>Testo</label><textarea id="bmCorpo" rows="10" ${dis}>${escapeHtml(inviata ? (b.corpo || '') : (b ? aggiungiFirmaMail(b.corpo) : '\n\nCordiali saluti,\n' + firmaMail()))}</textarea></div>
    <div class="helptext" id="bmInfo"></div>
    <div class="modal-actions"><button class="btn" data-action="chiudi-modal">${inviata ? 'Chiudi' : 'Annulla'}</button>
      ${inviata ? '' : `<button class="btn" data-action="bm-salva" data-id="${b ? b.id : ''}">Salva bozza</button><button class="btn primary" id="bmBtnInvia" data-action="bm-invia" data-id="${b ? b.id : ''}">✉ Controlla e invia</button>`}</div></div></div>`;
  if (!inviata) caricaMailStato().then(st => { const info = h('bmInfo'); if (!info) return; if (!st || !st.configurata) { info.textContent = 'La tua casella non è collegata (Impostazioni → Studio → La mia casella mail): non posso inviare.'; if (h('bmBtnInvia')) h('bmBtnInvia').disabled = true; } else info.textContent = 'Da: ' + st.utente; });
}
function leggiFormBozzaMail() {
  return { clienteId: (h('bmCliente') || {}).value || '', a: ((h('bmA') || {}).value || '').trim(), cc: ((h('bmCc') || {}).value || '').trim(), bcc: ((h('bmBcc') || {}).value || '').trim(), oggetto: ((h('bmOggetto') || {}).value || '').trim(), corpo: (h('bmCorpo') || {}).value || '' };
}
function salvaBozzaMail(id, silenzioso) {
  const d = leggiFormBozzaMail();
  if (!d.oggetto && !d.corpo) { toast('Scrivi almeno oggetto o testo.', true); return null; }
  let b = id ? bozzeMailLista().find(x => x.id === id) : null;
  if (b) Object.assign(b, d);
  else { b = Object.assign({ id: uid('bm'), stato: 'bozza', creataIl: new Date().toISOString(), creataDa: operatoreCorrente() || '' }, d); bozzeMailLista().push(b); }
  salvaStato(); if (!silenzioso) { chiudiModal(); render(); toast('Bozza salvata.'); }
  return b;
}
function inviaBozzaMail(id) {
  const b = salvaBozzaMail(id, true); if (!b) return Promise.resolve(false);
  return chiediConfermaInvioMail({ a: b.a, cc: b.cc, bcc: b.bcc, oggetto: b.oggetto, corpo: b.corpo, clienteId: b.clienteId }).then(ok => {
    if (!ok) return false;
    const btn = h('bmBtnInvia'); if (btn) { btn.disabled = true; btn.textContent = 'Invio in corso...'; }
    return inviaMail(b.a, b.oggetto, b.corpo, b.cc || '', { bcc: b.bcc || '', confermato: true, contesto: 'mail-cliente' }).then(d => {
      if (!d.ok) { toast('⚠ ' + (d.errore || 'Invio non riuscito.'), true); if (btn) { btn.disabled = false; btn.textContent = '✉ Controlla e invia'; } return false; }
      b.stato = 'inviata'; b.inviataIl = new Date().toISOString(); b.inviataDa = operatoreCorrente() || ''; b.threadId = d.threadId || '';
      salvaStato(); chiudiModal(); render(); toast('Mail inviata.'); return true;
    });
  });
}
