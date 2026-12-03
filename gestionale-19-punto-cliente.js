/* ============================================================================================
   "A CHE PUNTO SIAMO" (richiesta Matteo, ispirata alla scheda cliente di Mastro): per ogni cliente, in un colpo
   d'occhio, cosa serve DA TE (il tuo sì, un controllo, una scadenza) e cosa si ASPETTA DAL CLIENTE (documenti
   richiesti, preventivo da accettare, F24 da pagare, compensi da incassare). Tutto è CALCOLATO dai dati già
   presenti (scadenze, richieste documenti, preventivi, F24, incassi, antiriciclaggio, locazioni, messaggi):
   nessun dato nuovo da inserire. Lo stesso calcolo alimenta "La prima cosa da fare" nella Home.
   Una voce: { tipo, testo, dettaglio, data, urgente, azione: { action, attr } , etichetta }
   ============================================================================================ */
const PUNTO_GIORNI_SCADENZE = 14;   // scadenze periodiche/annuali: si mostrano se entro 14 giorni (o già scadute)
const PUNTO_GIORNI_RICHIESTA = 7;   // richiesta senza risposta da oltre 7 giorni = da sollecitare
const PUNTO_MAX_RIGHE = 6;

function puntoVoce(tipo, testo, dettaglio, data, urgente, azione, etichetta) {
  return { tipo, testo, dettaglio: dettaglio || '', data: data || '', urgente: !!urgente, azione: azione || null, etichetta: etichetta || 'Apri' };
}

/* Calcola le voci di UN cliente. "der" (derivati()) si può passare già calcolato per non rigenerare tutte le scadenze
   quando si scorrono più clienti. */
function puntoCliente(clienteId, der) {
  const oggi = oggiISO();
  der = der || derivati();
  const daTe = [], dalCliente = [];
  const entro = (iso, n) => !!iso && giorniTra(oggi, iso) <= n;

  // 1) scadenze periodiche ancora aperte: scadute o entro 14 giorni = da te
  (der.tutteScadenze || []).filter(s => s.clienteId === clienteId && !STATI_SCADENZA_CHIUSI.includes(s.stato) && entro(s.data, PUNTO_GIORNI_SCADENZE)).forEach(s => {
    const ritardo = s.data < oggi;
    daTe.push(puntoVoce('scadenza', s.nome, ritardo ? 'scaduta il ' + fmtData(s.data) : 'entro il ' + fmtData(s.data), s.data, ritardo,
      { action: 'apri-dettaglio-scadenza', attr: 'data-id="' + escapeHtml(s.id) + '"' }));
  });
  // 2) adempimenti annuali non completati con scadenza vicina o passata
  (der.annuali || []).filter(a => a.clienteId === clienteId && !a.completato && a.scadenza && entro(a.scadenza, 30)).forEach(a => {
    const ritardo = a.scadenza < oggi;
    daTe.push(puntoVoce('annuale', a.tipoNome, (ritardo ? 'scaduto il ' : 'entro il ') + fmtData(a.scadenza) + (a.faseCorrente ? ' · ' + a.faseCorrente.nome : ''), a.scadenza, ritardo,
      { action: 'nav', attr: 'data-nav="annuali"' }));
  });
  // 3) documenti richiesti al cliente
  if (typeof richiesteDoc === 'function') richiesteDoc().filter(r => r.clienteId === clienteId && r.stato === 'in_attesa').forEach(r => {
    const t = tipoRichiestaDoc(r.tipo).nome + (r.periodo ? ' · ' + r.periodo : '');
    if (richiestaDocDaControllare(r)) {
      daTe.push(puntoVoce('richiesta-risposta', 'Risposta da controllare: ' + t, 'il cliente ha risposto', r.inviataIl, true, { action: 'nav', attr: 'data-nav="comunicazioni"' }, 'Controlla'));
    } else {
      const giorni = r.inviataIl ? -giorniTra(oggi, String(r.inviataIl).slice(0, 10)) : 0;
      dalCliente.push(puntoVoce('richiesta', t, 'richiesto' + (r.inviataIl ? ' il ' + fmtData(String(r.inviataIl).slice(0, 10)) : '') + (giorni > PUNTO_GIORNI_RICHIESTA ? ' · da sollecitare' : ''), r.inviataIl, giorni > PUNTO_GIORNI_RICHIESTA,
        { action: 'nav', attr: 'data-nav="comunicazioni"' }));
    }
  });
  // 4) messaggi del cliente non ancora letti
  const nMsg = (STATE.comunicazioni || []).filter(c => {
    if (c.clienteId !== clienteId) return false;
    const ultima = (c.risposte || []).length ? c.risposte[c.risposte.length - 1].autore : null;
    return (c.direzione === 'cliente' || ultima === 'cliente') && c.vistaStudio === false;
  }).length;
  if (nMsg) daTe.push(puntoVoce('messaggio', nMsg === 1 ? 'Messaggio da leggere' : nMsg + ' messaggi da leggere', 'dal portale', '', true, { action: 'nav', attr: 'data-nav="comunicazioni"' }, 'Leggi'));
  // 5) preventivi: bozza = da te, inviato = aspetta il cliente
  (STATE.preventivi || []).filter(p => p.clienteId === clienteId).forEach(p => {
    const nome = (p.categoria || 'Preventivo') + (p.oggetto ? ' · ' + p.oggetto : '');
    if (p.stato === 'Bozza') daTe.push(puntoVoce('preventivo', nome, 'bozza da inviare', p.dataEmissione, false, { action: 'nav', attr: 'data-nav="preventivi"' }));
    else if (p.stato === 'Inviato') dalCliente.push(puntoVoce('preventivo', nome, 'inviato' + (p.dataEmissione ? ' il ' + fmtData(p.dataEmissione) : '') + ' · da accettare', p.dataEmissione, false, { action: 'nav', attr: 'data-nav="preventivi"' }));
  });
  // 6) F24 non ancora pagati = aspetta il cliente
  (STATE.f24 || []).filter(f => f.clienteId === clienteId && statoF24(f) !== 'Pagato').forEach(f => {
    const ritardo = !!f.ritardoVersamento || (f.data && f.data < oggi);
    dalCliente.push(puntoVoce('f24', f.descrizione || 'F24', (f.data ? (ritardo ? 'scaduto il ' : 'da pagare entro il ') + fmtData(f.data) : 'da pagare') + (Number(f.importo) ? ' · ' + fmtEuro(f.importo) : ''), f.data, ritardo, { action: 'nav', attr: 'data-nav="f24"' }));
  });
  // 7) compensi dello studio da incassare
  (STATE.incassi || []).filter(i => i.clienteId === clienteId && statoIncasso(i) !== 'Incassato').forEach(i => {
    const scaduto = statoIncasso(i) === 'Scaduto';
    dalCliente.push(puntoVoce('incasso', (i.descrizione || 'Compenso') + ' · ' + fmtEuro(residuoIncasso(i)), (scaduto ? 'scaduto il ' : 'scade il ') + (i.dataScadenza ? fmtData(i.dataScadenza) : '—'), i.dataScadenza, scaduto, { action: 'nav', attr: 'data-nav="incassi"' }));
  });
  // 8) riesame antiriciclaggio scaduto
  const aml = (STATE.antiriciclaggio || {})[clienteId];
  if (aml && aml.scadenzaRevisione && aml.scadenzaRevisione < oggi) daTe.push(puntoVoce('aml', 'Riesame antiriciclaggio', 'scaduto il ' + fmtData(aml.scadenzaRevisione), aml.scadenzaRevisione, true, { action: 'schcli-apri-aml', attr: 'data-cliente="' + escapeHtml(clienteId) + '"' }));
  // 9) imposta di registro delle locazioni
  if (typeof locProssimoEvento === 'function') (STATE.locazioni || []).filter(l => l.clienteId === clienteId && l.attivo !== false).forEach(l => {
    const e = locProssimoEvento(l);
    if (e && locGiorniA(e.scadenza) <= 30) {
      const ritardo = e.scadenza < oggi;
      daTe.push(puntoVoce('locazione', 'Imposta di registro · ' + (l.immobile || l.controparte || 'locazione'), (ritardo ? 'scaduta il ' : 'entro il ') + fmtData(e.scadenza), e.scadenza, ritardo, { action: 'nav', attr: 'data-nav="locazioni"' }));
    }
  });

  const ordina = (a, b) => (b.urgente - a.urgente) || String(a.data || '9999').localeCompare(String(b.data || '9999'));
  daTe.sort(ordina); dalCliente.sort(ordina);
  return { daTe, dalCliente, urgenti: daTe.filter(x => x.urgente).length + dalCliente.filter(x => x.urgente).length };
}

/* La cosa più urgente da fare in tutto lo studio ("La prima cosa" nella Home): prima le voci urgenti "da te",
   per data più vecchia. Considera solo clienti attivi; null se non c'è niente di urgente. */
function primaCosaDaFare() {
  const der = derivati();
  let migliore = null;
  (STATE.clienti || []).filter(c => clienteAttivo(c)).forEach(c => {
    const p = puntoCliente(c.id, der);
    p.daTe.filter(x => x.urgente).forEach(x => {
      if (!migliore || String(x.data || '9999').localeCompare(String(migliore.voce.data || '9999')) < 0) migliore = { clienteId: c.id, voce: x };
    });
  });
  return migliore;
}
function renderPrimaCosa() {
  const p = primaCosaDaFare();
  if (!p) return '';
  const v = p.voce;
  return `<div class="card prima-cosa"><div class="pc-et">La prima cosa</div>
    <div class="pc-corpo"><div><div class="pc-titolo">${escapeHtml(v.testo)} — ${escapeHtml(nomeCliente(p.clienteId))}</div><div class="helptext">${escapeHtml(v.dettaglio)}</div></div>
    <div class="pc-az"><button class="btn primary small" data-action="punto-apri-cliente" data-cliente="${escapeHtml(p.clienteId)}">Apri il cliente</button>
    ${v.azione ? `<button class="btn small" data-action="${v.azione.action}" ${v.azione.attr}>${escapeHtml(v.etichetta)}</button>` : ''}</div></div></div>`;
}

function renderPuntoCliente(clienteId) {
  const c = clienteById(clienteId);
  if (!c || c.stato === 'cessato') return '';
  const p = puntoCliente(clienteId);
  const riga = (v) => `<div class="punto-riga ${v.urgente ? 'urg' : ''}"><div class="punto-t"><div class="punto-nome">${escapeHtml(v.testo)}</div><div class="helptext">${escapeHtml(v.dettaglio)}</div></div>${v.azione ? `<button class="btn small" data-action="${v.azione.action}" ${v.azione.attr}>${escapeHtml(v.etichetta)}</button>` : ''}</div>`;
  const colonna = (titolo, voci, vuoto) => `<div class="punto-col"><div class="punto-titolo">${titolo} <span class="cnt">${voci.length}</span></div>
    ${voci.length ? voci.slice(0, PUNTO_MAX_RIGHE).map(riga).join('') + (voci.length > PUNTO_MAX_RIGHE ? `<div class="helptext" style="margin-top:6px;">… e altre ${voci.length - PUNTO_MAX_RIGHE}</div>` : '') : `<div class="punto-vuoto">${vuoto}</div>`}</div>`;
  const inPari = !p.daTe.length && !p.dalCliente.length;
  return `<div class="card punto-cliente"><div class="section-title">A che punto siamo${inPari ? ' <span class="badge ok">tutto in pari</span>' : ''}</div>
    <div class="punto-colonne">${colonna('Serve da te', p.daTe, 'Niente da fare ora.')}${colonna('Aspetta il cliente', p.dalCliente, 'Il cliente non deve nulla.')}</div></div>`;
}
