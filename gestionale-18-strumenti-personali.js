'use strict';
/* ============================================================================================
   I MIEI STRUMENTI — sezione riservata a Matteo (compare solo se l'operatore scelto è lui)
   Matteo: simulatore d'imposta per forfettari, "quanto mettere da parte" e cause ostative, tutti suoi.
   - Simulatore: ricavi -> reddito (coefficiente di redditività) -> contributi INPS -> imposta sostitutiva.
   - Da accantonare: per ogni cliente forfettario, incassi inseriti A MANO mese per mese (Studiofy non
     monitora le fatture) -> stima annua di imposta + contributi -> quanto mettere da parte sugli incassi.
   - Cause ostative: promemoria per cliente delle cause che escludono dal forfettario.
   Dati in STATE.forfettari[clienteId]. ATTENZIONE: il filtro "solo Matteo" è di interfaccia (come i ruoli
   di Studiofy), non una protezione crittografica: i dati stanno nello stesso file condiviso dello studio.
   Aliquote, minimale e coefficienti sono PARAMETRI MODIFICABILI da verificare ogni anno.
   ============================================================================================ */
const FF_NOME_PROPRIETARIO_DEFAULT = 'Matteo';
function ffNomeProprietario() { return (STATE.meta && STATE.meta.operatoreStrumentiPersonali) || FF_NOME_PROPRIETARIO_DEFAULT; }
function ffOperatoreAutorizzato() {
  const op = typeof operatoreCorrente === 'function' ? operatoreCorrente() : null;
  return !!op && String(op).trim().toLowerCase() === String(ffNomeProprietario()).trim().toLowerCase();
}
const FF_COEFFICIENTI = [
  { v: 78, l: 'Attività professionali, scientifiche, tecniche, sanitarie, assicurative, istruzione, servizi finanziari (78%)' },
  { v: 67, l: 'Altre attività economiche (67%)' },
  { v: 62, l: 'Intermediari del commercio (62%)' },
  { v: 86, l: 'Costruzioni e attività immobiliari (86%)' },
  { v: 54, l: 'Commercio ambulante, prodotti non alimentari (54%)' },
  { v: 40, l: 'Commercio all\'ingrosso/dettaglio, ambulante alimentare, alloggio e ristorazione (40%)' },
];
const FF_PREVIDENZA = [
  { v: 'gs', l: 'Gestione Separata', aliq: 26.07 },
  { v: 'art', l: 'Artigiani', aliq: 24 },
  { v: 'com', l: 'Commercianti', aliq: 24.48 },
  // Richiesta Matteo: "Nessuna / altra cassa" diviso in due. Nessuna = zero contributi; Altra cassa = importo annuo libero
  // (es. Cassa Forense, Inarcassa, ENPAP: il calcolo vero dipende dalla cassa, qui si scrive quanto si paga).
  { v: 'nessuna', l: 'Nessuna (nessun contributo)', aliq: 0 },
  { v: 'altra', l: 'Altra cassa (importo libero)', aliq: 0 },
];
const FF_MINIMALE_DEFAULT = 18555; // minimale imponibile Artigiani/Commercianti: AGGIORNARE ogni anno
const FF_CAUSE_OSTATIVE = [
  { k: 'regimiSpeciali', l: 'Si avvale di regimi speciali IVA o di regimi forfettari di determinazione del reddito' },
  { k: 'nonResidente', l: 'Non residente in Italia (salvo residenti UE/SEE con almeno il 75% del reddito prodotto in Italia)' },
  { k: 'cessioniImmobili', l: 'Svolge in via esclusiva o prevalente cessioni di fabbricati o terreni edificabili, o di mezzi di trasporto nuovi' },
  { k: 'partecipazioni', l: 'Partecipa a società di persone, associazioni o imprese familiari, oppure controlla SRL con attività direttamente o indirettamente riconducibili' },
  { k: 'exDatore', l: 'Attività svolta prevalentemente verso datori di lavoro con cui ha/ha avuto rapporti di lavoro nei due anni precedenti (o soggetti a questi riconducibili)' },
  { k: 'oltre85', l: 'Ricavi/compensi dell\'anno precedente superiori a 85.000 €' },
  { k: 'oltre100', l: 'Ricavi/compensi dell\'anno in corso superiori a 100.000 € (uscita immediata dal regime)' },
];
let FF_SEZIONE = 'simulatore';
let FF_SIM = { ricavi: 40000, coeff: 78, coeffCustom: '', aliqImposta: 15, prev: 'gs', aliqContrib: 26.07, minimale: FF_MINIMALE_DEFAULT, rid35: false, contribAltra: 0 };

function ffEuro(n) { return (Number(n) || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }); }
function ffPct(n) { return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%'; }
/* p: { ricavi, coeff, aliqImposta, prev, aliqContrib, minimale, rid35 } */
function ffCalcola(p) {
  const ricavi = Math.max(0, Number(p.ricavi) || 0);
  const coeff = Number(p.coeff) || 0;
  const lordo = ricavi * coeff / 100;
  let contributi = 0, baseContrib = 0;
  if (p.prev === 'gs') { baseContrib = lordo; contributi = baseContrib * (Number(p.aliqContrib) || 0) / 100; }
  else if (p.prev === 'art' || p.prev === 'com') {
    baseContrib = ricavi > 0 ? Math.max(lordo, Number(p.minimale) || 0) : 0; // sul minimale si paga comunque
    contributi = baseContrib * (Number(p.aliqContrib) || 0) / 100 * (p.rid35 ? 0.65 : 1);
  } else if (p.prev === 'altra') { contributi = Math.max(0, Number(p.contribAltra) || 0); } // importo annuo scritto a mano
  // 'nessuna' (e valori sconosciuti): nessun contributo
  const imponibile = Math.max(0, lordo - contributi);
  const imposta = imponibile * (Number(p.aliqImposta) || 0) / 100;
  const totale = imposta + contributi;
  return { ricavi, lordo, baseContrib, contributi, imponibile, imposta, totale, percSuRicavi: ricavi > 0 ? totale / ricavi * 100 : 0, netto: ricavi - totale };
}
function clientiForfettari() {
  return (STATE.clienti || []).filter(c => clienteAttivo(c) && c.regimeFiscale === 'Forfettario')
    .sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale));
}
function ffProfilo(clienteId) {
  if (!STATE.forfettari) STATE.forfettari = {};
  let p = STATE.forfettari[clienteId];
  if (!p) {
    p = STATE.forfettari[clienteId] = { coeff: 78, aliqImposta: 15, prev: 'gs', aliqContrib: 26.07, minimale: FF_MINIMALE_DEFAULT, rid35: false, incassi: {}, ostative: {}, verificatoIl: null, noteOst: '' };
  }
  if (!p.incassi) p.incassi = {};
  if (!p.ostative) p.ostative = {};
  return p;
}
function ffProfiloEsistente(clienteId) { return (STATE.forfettari || {})[clienteId] || null; }
/* Stima per un cliente nell'anno: incassi da inizio anno, proiezione annua sui mesi inseriti, quota da accantonare. */
function ffStimaCliente(clienteId, anno) {
  const p = ffProfiloEsistente(clienteId);
  const mesi = p && p.incassi && p.incassi[anno] ? p.incassi[anno] : [];
  let ultimo = -1, ytd = 0;
  for (let i = 0; i < 12; i++) { const v = mesi[i]; if (v !== null && v !== undefined && v !== '' && !isNaN(Number(v))) { ytd += Number(v); ultimo = i; } }
  if (!p || ultimo < 0) return { ytd: 0, mesi: 0, proiezione: 0, annuo: null, daAccantonare: 0, perc: 0, hasDati: !!p };
  const nMesi = ultimo + 1;
  const proiezione = ytd / nMesi * 12;
  const annuo = ffCalcola({ ricavi: proiezione, coeff: p.coeff, aliqImposta: p.aliqImposta, prev: p.prev, aliqContrib: p.aliqContrib, minimale: p.minimale, rid35: p.rid35, contribAltra: p.contribAltra });
  return { ytd, mesi: nMesi, proiezione, annuo, perc: annuo.percSuRicavi, daAccantonare: ytd * annuo.percSuRicavi / 100, hasDati: true };
}
function ffStatoOstative(clienteId) {
  const p = ffProfiloEsistente(clienteId);
  if (!p || !p.verificatoIl) return { cls: 'info', txt: 'Mai verificato', n: 0 };
  const n = FF_CAUSE_OSTATIVE.filter(c => p.ostative && p.ostative[c.k]).length;
  if (n) return { cls: 'stato-errore', txt: n + ' possibile causa ostativa' + (n > 1 ? '' : ''), n };
  return { cls: 'completati', txt: 'Nessuna causa rilevata', n: 0 };
}

function renderStrumentiPersonali() {
  if (!ffOperatoreAutorizzato()) return `<div class="card"><div class="empty"><div class="big">Sezione riservata</div>Questa sezione è visibile solo a ${escapeHtml(ffNomeProprietario())}.</div></div>`;
  const tabs = [['simulatore', 'Simulatore imposta forfettario'], ['accantonare', 'Quanto mettere da parte'], ['ostative', 'Cause ostative']];
  const nav = `<div class="sez-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" class="sez-tab${FF_SEZIONE === k ? ' attivo' : ''}" data-action="ff-sezione" data-sez="${k}">${l}</button>`).join('')}</div>`;
  const nota = `<div class="helptext" style="margin:0 0 10px;">Strumenti riservati a ${escapeHtml(ffNomeProprietario())}. Stime indicative, non sostituiscono il calcolo ufficiale: aliquote, minimale contributivo e coefficienti vanno verificati ogni anno.</div>`;
  if (FF_SEZIONE === 'accantonare') return nav + nota + ffHtmlAccantonare();
  if (FF_SEZIONE === 'ostative') return nav + nota + ffHtmlOstative();
  return nav + nota + ffHtmlSimulatore();
}

function ffHtmlSimulatore() {
  const s = FF_SIM;
  const coeff = s.coeffCustom !== '' && !isNaN(Number(s.coeffCustom)) ? Number(s.coeffCustom) : Number(s.coeff);
  const r = ffCalcola({ ricavi: s.ricavi, coeff, aliqImposta: s.aliqImposta, prev: s.prev, aliqContrib: s.aliqContrib, minimale: s.minimale, rid35: s.rid35, contribAltra: s.contribAltra });
  const artCom = s.prev === 'art' || s.prev === 'com';
  const form = `<div class="card"><div class="section-title">Dati</div><div class="grid2">
    <div class="field"><label>Ricavi / compensi annui (€)</label><input type="number" min="0" step="100" id="ffRicavi" value="${s.ricavi}"></div>
    <div class="field"><label>Coefficiente di redditività</label><select id="ffCoeff">${FF_COEFFICIENTI.map(c => `<option value="${c.v}" ${Number(s.coeff) === c.v ? 'selected' : ''}>${escapeHtml(c.l)}</option>`).join('')}</select></div>
    <div class="field"><label>…oppure coefficiente personalizzato (%)</label><input type="number" min="0" max="100" step="0.01" id="ffCoeffCustom" value="${escapeHtml(String(s.coeffCustom))}" placeholder="vuoto = usa quello scelto"></div>
    <div class="field"><label>Aliquota imposta sostitutiva</label><select id="ffAliqImposta"><option value="15" ${Number(s.aliqImposta) === 15 ? 'selected' : ''}>15% ordinaria</option><option value="5" ${Number(s.aliqImposta) === 5 ? 'selected' : ''}>5% nuova attività (se ricorrono i requisiti)</option></select></div>
    <div class="field"><label>Previdenza</label><select id="ffPrev" data-action="ff-prev-cambia">${FF_PREVIDENZA.map(p => `<option value="${p.v}" ${s.prev === p.v ? 'selected' : ''}>${escapeHtml(p.l)}</option>`).join('')}</select></div>
    ${s.prev === 'altra' ? `<div class="field"><label>Contributi annui alla cassa (€)</label><input type="number" min="0" step="1" id="ffContribAltra" value="${Number(s.contribAltra) || 0}" placeholder="quanto si paga in un anno"></div>`
      : s.prev === 'nessuna' ? `<div class="field"><label>Contributi</label><div class="helptext" style="padding:8px 0;">Nessun contributo previdenziale.</div></div>`
      : `<div class="field"><label>Aliquota contributiva (%)</label><input type="number" min="0" step="0.01" id="ffAliqContrib" value="${s.aliqContrib}"></div>`}
    ${artCom ? `<div class="field"><label>Minimale imponibile (€)</label><input type="number" min="0" step="1" id="ffMinimale" value="${s.minimale}"></div>
    <div class="field"><label class="checkline"><input type="checkbox" id="ffRid35" ${s.rid35 ? 'checked' : ''}> Riduzione contributiva 35% per forfettari</label></div>` : ''}
  </div><div style="margin-top:10px;"><button class="btn primary" data-action="ff-sim-calcola">Calcola</button></div></div>`;
  const righe = [
    ['Ricavi / compensi', ffEuro(r.ricavi)],
    [`Reddito lordo (${coeff}%)`, ffEuro(r.lordo)],
    [`Contributi previdenziali${artCom ? ' (su ' + ffEuro(r.baseContrib) + ')' : s.prev === 'altra' ? ' (altra cassa, importo inserito)' : s.prev === 'nessuna' ? ' (nessuna cassa)' : ''}`, ffEuro(r.contributi)],
    ['Reddito imponibile (lordo − contributi)', ffEuro(r.imponibile)],
    [`Imposta sostitutiva (${s.aliqImposta}%)`, ffEuro(r.imposta)],
  ].map(([l, v]) => `<tr><td>${l}</td><td style="text-align:right;white-space:nowrap;">${v}</td></tr>`).join('');
  return form + `<div class="card"><div class="section-title">Risultato</div><table class="compact"><tbody>${righe}
    <tr><td><b>Totale imposta + contributi</b></td><td style="text-align:right;"><b>${ffEuro(r.totale)}</b></td></tr>
    <tr><td>Incidenza sui ricavi</td><td style="text-align:right;">${ffPct(r.percSuRicavi)}</td></tr>
    <tr><td>Netto che resta (ricavi − imposta − contributi, prima dei costi reali)</td><td style="text-align:right;">${ffEuro(r.netto)}</td></tr></tbody></table></div>`;
}

function ffHtmlAccantonare() {
  const anno = STATE.annoCorrente || new Date().getFullYear();
  const clienti = clientiForfettari();
  if (!clienti.length) return `<div class="card"><div class="empty"><div class="big">Nessun cliente forfettario</div>Compaiono qui i clienti attivi con regime fiscale "Forfettario".</div></div>`;
  const stime = clienti.map(c => ({ c, s: ffStimaCliente(c.id, anno) }));
  const totYtd = stime.reduce((a, x) => a + x.s.ytd, 0), totAcc = stime.reduce((a, x) => a + x.s.daAccantonare, 0);
  const kpi = `<div class="kpi-grid" style="grid-template-columns:repeat(3,1fr);">
    <div class="kpi completati"><div class="n">${clienti.length}</div><div class="l">CLIENTI FORFETTARI</div></div>
    <div class="kpi futuri"><div class="n">${ffEuro(totYtd)}</div><div class="l">INCASSI ${anno} INSERITI</div></div>
    <div class="kpi inscadenza"><div class="n">${ffEuro(totAcc)}</div><div class="l">DA ACCANTONARE (STIMA)</div></div></div>`;
  const righe = stime.map(({ c, s }) => `<tr>
    <td><b>${escapeHtml(c.ragioneSociale)}</b></td>
    <td style="text-align:right;white-space:nowrap;">${s.mesi ? ffEuro(s.ytd) : '<span class="helptext">nessun dato</span>'}</td>
    <td style="text-align:center;">${s.mesi || '—'}</td>
    <td style="text-align:right;white-space:nowrap;">${s.mesi ? ffEuro(s.proiezione) : '—'}</td>
    <td style="text-align:right;white-space:nowrap;">${s.annuo ? ffEuro(s.annuo.totale) : '—'}</td>
    <td style="text-align:right;">${s.annuo ? ffPct(s.perc) : '—'}</td>
    <td style="text-align:right;white-space:nowrap;"><b>${s.mesi ? ffEuro(s.daAccantonare) : '—'}</b></td>
    <td><button class="btn small" data-action="ff-cliente" data-id="${c.id}">Dati e incassi</button></td></tr>`).join('');
  return kpi + `<div class="card"><table class="tbl"><thead><tr><th>Cliente</th><th style="text-align:right;">Incassi da inizio ${anno}</th><th>Mesi</th><th style="text-align:right;">Proiezione annua</th><th style="text-align:right;">Imposta + contributi (annui)</th><th style="text-align:right;">% da accantonare</th><th style="text-align:right;">Da accantonare finora</th><th></th></tr></thead><tbody>${righe}</tbody></table>
    <div class="helptext" style="margin-top:8px;">Gli incassi li inserisci tu mese per mese ("Dati e incassi"). La proiezione annualizza gli incassi dei mesi inseriti; la percentuale è quella che il cliente dovrebbe mettere da parte su ogni euro incassato.</div></div>`;
}

function ffHtmlOstative() {
  const clienti = clientiForfettari();
  if (!clienti.length) return `<div class="card"><div class="empty"><div class="big">Nessun cliente forfettario</div></div></div>`;
  const righe = clienti.map(c => {
    const st = ffStatoOstative(c.id); const p = ffProfiloEsistente(c.id);
    const cause = p && p.ostative ? FF_CAUSE_OSTATIVE.filter(x => p.ostative[x.k]).map(x => escapeHtml(x.l)).join('<br>') : '';
    return `<tr><td><b>${escapeHtml(c.ragioneSociale)}</b></td><td><span class="badge ${st.cls}">${escapeHtml(st.txt)}</span></td><td>${p && p.verificatoIl ? fmtData(p.verificatoIl) : '—'}</td><td class="helptext">${cause || (p && p.noteOst ? escapeHtml(p.noteOst) : '')}</td><td><button class="btn small" data-action="ff-ost" data-id="${c.id}">Verifica</button></td></tr>`;
  }).join('');
  return `<div class="card"><table class="tbl"><thead><tr><th>Cliente</th><th>Esito</th><th>Ultima verifica</th><th>Cause segnalate / note</th><th></th></tr></thead><tbody>${righe}</tbody></table>
    <div class="helptext" style="margin-top:8px;">Promemoria delle cause che escludono dal regime forfettario. È un elenco di controllo manuale: verifica sempre la norma in vigore per l'anno.</div></div>`;
}

function modalClienteForfettario(clienteId) {
  const c = clienteById(clienteId); if (!c) return;
  const p = ffProfilo(clienteId); const anno = STATE.annoCorrente || new Date().getFullYear();
  const mesi = (p.incassi[anno] || []);
  const NOMI = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:640px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;"><div><h2>${escapeHtml(c.ragioneSociale)}</h2><div class="modal-sub">Parametri fiscali e incassi ${anno}</div></div><button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button></div>
      <div class="grid2" style="margin-top:8px;">
        <div class="field full" style="grid-column:1/-1;"><label>Coefficiente di redditività</label><select id="ffcCoeff">${FF_COEFFICIENTI.map(x => `<option value="${x.v}" ${Number(p.coeff) === x.v ? 'selected' : ''}>${escapeHtml(x.l)}</option>`).join('')}</select></div>
        <div class="field"><label>Aliquota imposta sostitutiva</label><select id="ffcAliq"><option value="15" ${Number(p.aliqImposta) === 15 ? 'selected' : ''}>15%</option><option value="5" ${Number(p.aliqImposta) === 5 ? 'selected' : ''}>5% (nuova attività)</option></select></div>
        <div class="field"><label>Previdenza</label><select id="ffcPrev">${FF_PREVIDENZA.map(x => `<option value="${x.v}" ${p.prev === x.v ? 'selected' : ''}>${escapeHtml(x.l)}</option>`).join('')}</select></div>
        <div class="field"><label>Aliquota contributiva (%)</label><input type="number" min="0" step="0.01" id="ffcAliqC" value="${p.aliqContrib}"></div>
        <div class="field"><label>Minimale (€, solo Artigiani/Commercianti)</label><input type="number" min="0" id="ffcMin" value="${p.minimale}"></div>
        <div class="field"><label>Contributi annui altra cassa (€, solo se «Altra cassa»)</label><input type="number" min="0" step="1" id="ffcAltra" value="${Number(p.contribAltra) || 0}"></div>
        <div class="field full" style="grid-column:1/-1;"><label class="checkline"><input type="checkbox" id="ffcRid" ${p.rid35 ? 'checked' : ''}> Riduzione contributiva 35% (Artigiani/Commercianti)</label></div>
      </div>
      <div class="section-title" style="margin-top:12px;">Incassi ${anno} per mese (€)</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;">${NOMI.map((n, i) => `<div class="field"><label>${n}</label><input type="number" min="0" step="0.01" id="ffcM${i}" value="${mesi[i] !== null && mesi[i] !== undefined && mesi[i] !== '' ? mesi[i] : ''}"></div>`).join('')}</div>
      <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" data-action="ff-cliente-salva" data-id="${clienteId}">Salva</button></div>
    </div></div>`;
}
function salvaClienteForfettario(clienteId) {
  const p = ffProfilo(clienteId); const anno = STATE.annoCorrente || new Date().getFullYear();
  p.coeff = Number(h('ffcCoeff').value); p.aliqImposta = Number(h('ffcAliq').value); p.prev = h('ffcPrev').value;
  p.aliqContrib = Number(h('ffcAliqC').value) || 0; p.minimale = Number(h('ffcMin').value) || 0;
  { const ca = h('ffcAltra'); if (ca) p.contribAltra = Math.max(0, Number(ca.value) || 0); } p.rid35 = h('ffcRid').checked;
  const mesi = [];
  for (let i = 0; i < 12; i++) { const v = h('ffcM' + i).value; mesi.push(v === '' ? null : Number(v)); }
  p.incassi[anno] = mesi;
  salvaStato();
}
function modalOstativeCliente(clienteId) {
  const c = clienteById(clienteId); if (!c) return;
  const p = ffProfilo(clienteId);
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:640px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;"><div><h2>Cause ostative — ${escapeHtml(c.ragioneSociale)}</h2><div class="modal-sub">Spunta quelle che ricorrono (o che devi ancora approfondire)</div></div><button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button></div>
      <div style="margin-top:10px;">${FF_CAUSE_OSTATIVE.map(x => `<label class="checkline" style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);"><input type="checkbox" id="ffo_${x.k}" ${p.ostative[x.k] ? 'checked' : ''}><span>${escapeHtml(x.l)}</span></label>`).join('')}</div>
      <div class="field" style="margin-top:10px;"><label>Note</label><input id="ffoNote" value="${escapeHtml(p.noteOst || '')}"></div>
      <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" data-action="ff-ost-salva" data-id="${clienteId}">Salva verifica</button></div>
    </div></div>`;
}
function salvaOstativeCliente(clienteId) {
  const p = ffProfilo(clienteId);
  FF_CAUSE_OSTATIVE.forEach(x => { p.ostative[x.k] = h('ffo_' + x.k).checked; });
  p.noteOst = h('ffoNote').value.trim(); p.verificatoIl = oggiISO();
  salvaStato();
}
function ffLeggiSimulatore() {
  FF_SIM.ricavi = Number(h('ffRicavi').value) || 0;
  FF_SIM.coeff = Number(h('ffCoeff').value) || 78;
  FF_SIM.coeffCustom = h('ffCoeffCustom').value.trim();
  FF_SIM.aliqImposta = Number(h('ffAliqImposta').value) || 15;
  FF_SIM.prev = h('ffPrev').value;
  const ac = h('ffAliqContrib'); if (ac) FF_SIM.aliqContrib = Number(ac.value) || 0;
  const ca = h('ffContribAltra'); if (ca) FF_SIM.contribAltra = Math.max(0, Number(ca.value) || 0);
  const m = h('ffMinimale'); if (m) FF_SIM.minimale = Number(m.value) || 0;
  const r = h('ffRid35'); if (r) FF_SIM.rid35 = r.checked;
}
