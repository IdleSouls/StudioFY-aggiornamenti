'use strict';
/* -------------------- FATTURE EMESSE DAI CLIENTI DAL PORTALE (solo forfettari e minimi) --------------------
   Lo studio attiva la funzione cliente per cliente (scheda cliente → Accesso portale). Il cliente compila la fattura
   dal portale, Studiofy genera l'XML FatturaPA (gestionale-22-fatturapa.js) con i suoi dati come cedente, la numera
   (progressivo per anno) e la conserva qui; lo studio vede ogni fattura emessa e riceve un messaggio.
   L'invio allo SdI per ora è a mano (il cliente o lo studio caricano l'XML su Fatture e Corrispettivi): quando ci sarà
   l'intermediario (Openapi) lo stato passerà da «Da inviare» a «Inviata» in automatico.
   Tutto gira anche nel motore del portale (server.js): si agisce solo sul cliente del token. */
// importi di fatture e costi sempre con i centesimi (fmtEuro dei bilanci arrotonda all'euro)
function fmtEuroCent(n) { return (Number(n) || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 3 }); }
const REGIMI_FATTURA_PORTALE = { Forfettario: 'RF19', Minimi: 'RF02' };
function regimeFatturaPortale(c) { return c ? (REGIMI_FATTURA_PORTALE[c.regimeFiscale] || null) : null; }
function clientePuoFatturarePortale(c) { return !!(c && c.fatturePortale && regimeFatturaPortale(c)); }
function fattureCliente(clienteId) {
  return (STATE.fattureClienti || []).filter(f => f.clienteId === clienteId).sort((a, b) => (b.data || '').localeCompare(a.data || '') || (Number(b.progressivo) || 0) - (Number(a.progressivo) || 0));
}
/* Se il cliente ha già emesso fatture quest'anno fuori dal portale, lo studio indica l'ultimo numero usato
   (c.fattureNumeroBase = { anno, numero }) e il portale riparte dal successivo: niente numeri doppi. */
function numeroBaseFattureCliente(c, anno) {
  const b = c && c.fattureNumeroBase;
  return b && String(b.anno) === String(anno) ? (Number(b.numero) || 0) : 0;
}
function prossimoNumeroFatturaCliente(clienteId, anno) {
  const usati = (STATE.fattureClienti || []).filter(f => f.clienteId === clienteId && String(f.anno) === String(anno)).map(f => Number(f.progressivo) || 0);
  return Math.max(usati.length ? Math.max(...usati) : 0, numeroBaseFattureCliente(clienteById(clienteId), anno)) + 1;
}
/* Aliquota del contributo previdenziale per tipo di cassa (geometri 5%, le altre 4%). */
const ALIQUOTE_CASSA_CLIENTE = { TC03: 5 };
function cassaFattureCliente(c) { return c && c.fattureCassa ? { tipo: c.fattureCassa, aliquota: ALIQUOTE_CASSA_CLIENTE[c.fattureCassa] || 4 } : null; }
function cedenteDaCliente(c) {
  const k = c.contatti || {};
  const sc = k.cap ? { indirizzo: k.indirizzo } : scomponiIndirizzo(k.indirizzo);
  return { partitaIva: String(c.partitaIva || '').replace(/\s+/g, ''), codiceFiscale: String(c.codiceFiscale || '').replace(/\s+/g, '').toUpperCase(), denominazione: c.ragioneSociale,
    regimeFiscale: regimeFatturaPortale(c), indirizzo: sc.indirizzo || k.indirizzo || '', cap: k.cap || sc.cap || '', comune: k.localita || sc.comune || '', provincia: k.provincia || sc.provincia || '' };
}
/* I clienti a cui ha già fatturato, per ricompilarli con un tocco (ultima versione di ognuno). */
function rubricaFattureCliente(clienteId) {
  const visti = new Map();
  fattureCliente(clienteId).forEach(f => {
    const ces = f.cessionario || {};
    const chiave = (ces.partitaIva || ces.codiceFiscale || ces.denominazione || '').toUpperCase();
    if (chiave && !visti.has(chiave)) visti.set(chiave, ces);
  });
  return Array.from(visti.values());
}
const pulisciCampoFattura = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, max || 200);
/* Crea la fattura: ritorna { fattura, risposta } oppure { errori: [...] } (niente viene salvato se ci sono errori). */
function emettiFatturaCliente(clienteId, dati, origine) {
  const c = clienteById(clienteId);
  if (!clientePuoFatturarePortale(c)) return { errori: ['La fatturazione dal portale non è attiva per questo cliente.'] };
  dati = dati || {};
  const data = /^\d{4}-\d{2}-\d{2}$/.test(String(dati.data || '')) ? dati.data : oggiISO();
  if (data > oggiISO()) return { errori: ['La data della fattura non può essere nel futuro.'] };
  const anno = data.slice(0, 4);
  const progressivo = prossimoNumeroFatturaCliente(clienteId, anno);
  const s = dati.cessionario || {};
  const cessionario = {
    denominazione: pulisciCampoFattura(s.denominazione, 80), nome: pulisciCampoFattura(s.nome, 60), cognome: pulisciCampoFattura(s.cognome, 60),
    partitaIva: pulisciCampoFattura(s.partitaIva, 16).replace(/\s+/g, '').replace(/^IT/i, ''), codiceFiscale: pulisciCampoFattura(s.codiceFiscale, 16).replace(/\s+/g, '').toUpperCase(),
    indirizzo: pulisciCampoFattura(s.indirizzo, 60), cap: pulisciCampoFattura(s.cap, 5), comune: pulisciCampoFattura(s.comune, 60), provincia: pulisciCampoFattura(s.provincia, 2).toUpperCase(),
    codiceDestinatario: pulisciCampoFattura(s.codiceDestinatario, 7).toUpperCase(), pec: pulisciCampoFattura(s.pec, 120),
  };
  const righe = (Array.isArray(dati.righe) ? dati.righe : []).slice(0, 50).map(r => ({
    descrizione: pulisciCampoFattura(r && r.descrizione, 1000), quantita: r && r.quantita !== '' && r.quantita != null ? Number(r.quantita) : 1, prezzoUnitario: Number(r && r.prezzoUnitario),
  })).filter(r => r.descrizione);
  if (righe.some(r => !(r.prezzoUnitario > 0) || !(r.quantita > 0))) return { errori: ['Ogni riga deve avere quantità e prezzo maggiori di zero.'] };
  const iban = pulisciCampoFattura(dati.iban, 40).replace(/\s+/g, '').toUpperCase();
  const input = {
    cedente: cedenteDaCliente(c), cessionario, numero: String(progressivo), data, righe,
    causale: pulisciCampoFattura(dati.causale, 200), cassa: cassaFattureCliente(c),
    pagamento: iban ? { modalita: 'MP05', iban } : { modalita: 'MP05' },
    progressivoInvio: (anno.slice(2) + String(progressivo).padStart(3, '0')).slice(-5),
  };
  const r = generaFatturaPA(input);
  if (!r.ok) return { errori: r.errori };
  if (!STATE.fattureClienti) STATE.fattureClienti = [];
  const fattura = { id: uid('fcl'), clienteId, anno: Number(anno), progressivo, numero: String(progressivo), data, cessionario, righe, causale: input.causale, iban,
    totali: r.totali, nomeFile: r.nomeFile, xml: r.xml, stato: 'Da inviare', creataIl: new Date().toISOString(), origine: origine || 'portale' };
  STATE.fattureClienti.push(fattura);
  if (origine !== 'studio') {
    comunicazioneDalClientePortale(clienteId, 'Fattura emessa', 'Fattura n. ' + fattura.numero + '/' + anno + ' emessa dal portale',
      'Il cliente ha emesso dal portale la fattura n. ' + fattura.numero + ' del ' + fmtData(data) + ' a ' + (cessionario.denominazione || (cessionario.nome + ' ' + cessionario.cognome)) + ', totale € ' + fmtNum2(r.totali.totaleDocumento) + '. File: ' + r.nomeFile + ' (da inviare allo SdI).');
  }
  salvaStato();
  return { fattura, risposta: { id: fattura.id, numero: fattura.numero, nomeFile: r.nomeFile, xml: r.xml, totali: r.totali } };
}
function segnaFatturaClienteInviata(id, inviata) {
  const f = (STATE.fattureClienti || []).find(x => x.id === id); if (!f) return null;
  f.stato = inviata ? 'Inviata' : 'Da inviare'; f.inviataIl = inviata ? oggiISO() : null;
  salvaStato(); return f;
}

/* ---- portale ---- */
function accessoFatturePortale(token) {
  const t = trovaAccessoPortale(token);
  if (!t || t.accesso.ruolo !== 'completo' || !clientePuoFatturarePortale(t.cliente)) return null;
  return t;
}
function vistaFatturePortale(cliente, accesso) {
  if (!accesso || accesso.ruolo !== 'completo' || !clientePuoFatturarePortale(cliente)) return null;
  const anno = oggiISO().slice(0, 4);
  return {
    prossimoNumero: prossimoNumeroFatturaCliente(cliente.id, anno),
    cassa: cliente.fattureCassa || null,
    cassaAliquota: (cassaFattureCliente(cliente) || {}).aliquota || null,
    regime: regimeFatturaPortale(cliente),
    ibanPredefinito: (fattureCliente(cliente.id).find(f => f.iban) || {}).iban || '',
    sdi: tariffeSdi().portale ? { attivo: clienteSdiAttivo(cliente), ambiente: cliente.sdiOpenapi ? cliente.sdiOpenapi.ambiente : null, costi: costoInvioSdi() } : null,
    rubrica: rubricaFattureCliente(cliente.id),
    elenco: fattureCliente(cliente.id).slice(0, 100).map(f => ({ id: f.id, numero: f.numero, anno: f.anno, data: f.data, nomeFile: f.nomeFile, stato: f.stato,
      cliente: f.cessionario.denominazione || [f.cessionario.nome, f.cessionario.cognome].filter(Boolean).join(' '), totale: f.totali.totaleDocumento,
      esito: f.sdiEsito || null, inviabile: fatturaClienteInviabile(f) && !(f.sdiUuid && cliente.sdiOpenapi && f.sdiAmbiente === cliente.sdiOpenapi.ambiente && f.sdiEsito !== 'rejected'), inProva: !!(f.sdiUuid && f.sdiAmbiente !== 'produzione') })),
  };
}
function portaleCreaFattura(token, dati) {
  const t = accessoFatturePortale(token); if (!t) return null;
  return emettiFatturaCliente(t.cliente.id, dati, 'portale');
}
function portaleScaricaFattura(token, id) {
  const t = accessoFatturePortale(token); if (!t) return null;
  const f = (STATE.fattureClienti || []).find(x => x.id === id && x.clienteId === t.cliente.id); if (!f) return null;
  return { risposta: { nomeFile: f.nomeFile, xml: f.xml } };
}
function portaleAnteprimaFattura(token, dati) {
  const t = accessoFatturePortale(token); if (!t) return null;
  const d = dati || {};
  const righe = (Array.isArray(d.righe) ? d.righe : []).map(r => ({ descrizione: String((r && r.descrizione) || 'riga'), quantita: r && r.quantita ? Number(r.quantita) : 1, prezzoUnitario: Number(r && r.prezzoUnitario) || 0 }));
  const ced = cedenteDaCliente(t.cliente);
  const prova = generaFatturaPA({ cedente: ced, cessionario: { denominazione: 'x', codiceFiscale: '', partitaIva: '01234567897', indirizzo: 'x', cap: '00000', comune: 'x' }, numero: '1', data: oggiISO(), righe: righe.length && righe.some(r => r.prezzoUnitario > 0) ? righe : [{ descrizione: 'x', prezzoUnitario: 1 }], cassa: cassaFattureCliente(t.cliente) });
  return { risposta: { totali: prova.ok ? prova.totali : null, erroriCedente: prova.ok ? [] : prova.errori.filter(e => /cedente/.test(e)) } };
}

/* ---- gestionale: tab Portale clienti, elenco di chi può fatturare dal portale ----
   Un colpo d'occhio su tutti i clienti forfettari e minimi: chi ha la fatturazione attiva, se ha il link del portale,
   quante fatture ha emesso, se è registrato su Openapi per l'invio allo SdI e quanto costa ogni invio. */
function cardElencoFatturazionePortale(clienti) {
  const idonei = clienti.filter(c => regimeFatturaPortale(c));
  const altri = clienti.length - idonei.length;
  if (typeof caricaStatoOpenapi === 'function') caricaStatoOpenapi(false);
  const sdi = typeof sdiInvioDisponibile === 'function' && sdiInvioDisponibile();
  const amb = sdi ? (OPENAPI_STATO.ambiente || 'sandbox') : null;
  const costo = costoInvioSdi();
  const anno = oggiISO().slice(0, 4);
  const attivi = idonei.filter(c => c.fatturePortale).length;
  const righe = idonei.slice().sort((a, b) => (b.fatturePortale ? 1 : 0) - (a.fatturePortale ? 1 : 0) || a.ragioneSociale.localeCompare(b.ragioneSociale)).map(c => {
    const ff = (STATE.fattureClienti || []).filter(f => f.clienteId === c.id && String(f.anno) === anno);
    const daInv = ff.filter(f => f.stato === 'Da inviare').length;
    const sdiCella = !sdi ? '<span class="helptext">Openapi non collegato</span>'
      : (clienteSdiAttivo(c, amb) ? `<span style="color:var(--verde,#1b7f3b);font-weight:600;">Registrato</span>${c.sdiOpenapi.daCliente ? ' <span class="helptext" style="display:inline;">(dal cliente)</span>' : ''}`
        : (c.fatturePortale ? `<button class="btn small" data-action="fattcli-sdi-registra" data-id="${c.id}">Registra su Openapi</button>` : '<span class="helptext">—</span>'));
    return `<tr>
      <td><b>${escapeHtml(c.ragioneSociale)}</b><div class="helptext">${escapeHtml(c.regimeFiscale)}${c.partitaIva ? ' · P.IVA ' + escapeHtml(c.partitaIva) : ' · <span style="color:var(--rosso,#b00020);">manca la P.IVA</span>'}</div></td>
      <td><label class="checkline" style="margin:0;"><input type="checkbox" data-action="fattcli-toggle" data-id="${c.id}" ${c.fatturePortale ? 'checked' : ''}> ${c.fatturePortale ? 'Attiva' : 'Spenta'}</label></td>
      <td>${c.portaleToken ? 'Sì' : '<span class="helptext" title="Senza il link del portale il cliente non può entrarci: attivalo nella tabella degli accessi qui sopra">No</span>'}</td>
      <td>${ff.length ? ff.length + (daInv ? ` <span class="helptext" style="display:inline;">(${daInv} da inviare)</span>` : '') : '<span class="helptext">0</span>'}</td>
      <td>${sdiCella}</td>
      <td><button class="btn small" data-action="fattcli-dettagli" data-id="${c.id}" title="Numerazione, contributo previdenziale e fatture del cliente">Dettagli</button></td>
    </tr>`;
  }).join('');
  return `<div class="card" id="cardElencoFatturazionePortale">
    <div class="section-title">Fatturazione dal portale</div>
    <div class="helptext" style="margin-bottom:8px;">Spunta i clienti che devono poter emettere le loro fatture elettroniche dal portale. Disponibile per i regimi forfettario e dei minimi (fatture senza IVA)${altri ? `; ${altri} client${altri === 1 ? 'e' : 'i'} in altri regimi non compai${altri === 1 ? 'e' : 'ono'} qui` : ''}.
      ${sdi ? `Invio allo SdI tramite Openapi (ambiente ${amb === 'produzione' ? 'reale' : 'di prova'}): ${fmtEuroCent(costo.totale)} + IVA a fattura (Openapi ${fmtEuroCent(costo.openapi)} indicativo + studio ${fmtEuroCent(costo.studio)}), da Impostazioni › Studio › Fattura elettronica.` : 'Senza la chiave Openapi (Impostazioni › Studio › Fattura elettronica) i clienti scaricano l\'XML e lo caricano a mano.'}</div>
    ${idonei.length ? `<div class="helptext" style="margin-bottom:6px;"><b>${attivi}</b> su ${idonei.length} con la fatturazione attiva.</div>
    <div style="overflow-x:auto;"><table class="tbl"><thead><tr><th>Cliente</th><th>Fatturazione</th><th>Link portale</th><th>Fatture ${anno}</th><th>SdI (Openapi)</th><th></th></tr></thead><tbody>${righe}</tbody></table></div>`
      : '<div class="empty">Nessun cliente attivo in regime forfettario o dei minimi.</div>'}
  </div>`;
}
/* ---- gestionale: riquadro nella scheda cliente (sotto l'accesso al portale) ---- */
const CASSE_FATTURE_CLIENTE = { '': 'Nessuna', TC22: 'Rivalsa INPS 4% (gestione separata)', TC06: 'CNPR 4%', TC02: 'CNPADC 4%', TC04: 'Inarcassa 4%', TC03: 'Cassa geometri 5%' };
function cardFatturePortaleCliente(cliente) {
  const regime = regimeFatturaPortale(cliente);
  if (!regime) return `<div class="card"><div class="section-title">Fatture dal portale</div><div class="helptext">Disponibile solo per clienti in regime forfettario o dei minimi (questo cliente è «${escapeHtml(cliente.regimeFiscale || 'regime non indicato')}»).</div></div>`;
  const elenco = fattureCliente(cliente.id);
  if (typeof caricaStatoOpenapi === 'function') caricaStatoOpenapi(false);
  const sdi = typeof sdiInvioDisponibile === 'function' && sdiInvioDisponibile();
  if (sdi && elenco.some(f => f.sdiUuid) && typeof caricaRegistroSdi === 'function') caricaRegistroSdi(false);
  const daInviare = elenco.filter(f => f.stato === 'Da inviare').length;
  return `<div class="card" id="cardFatturePortale">
    <div class="section-title">Fatture dal portale</div>
    <label class="checkline"><input type="checkbox" data-action="fattcli-toggle" data-id="${cliente.id}" ${cliente.fatturePortale ? 'checked' : ''}> <b>Il cliente può emettere fatture elettroniche dal portale</b></label>
    <div class="helptext" style="margin:4px 0 10px;">Il portale genera l'XML FatturaPA (${regime === 'RF19' ? 'forfettario, senza IVA, bollo automatico sopra 77,47 €' : 'regime dei minimi'}) con i dati di questa scheda: P.IVA, codice fiscale e indirizzo completo (CAP e comune) devono essere compilati.</div>
    ${sdi ? (clienteSdiAttivo(cliente, OPENAPI_STATO.ambiente)
      ? `<div class="helptext" style="margin:0 0 10px;color:var(--verde,#1b7f3b);font-weight:600;">Registrato su Openapi${cliente.sdiOpenapi.daCliente ? ' dal cliente, dal portale' : ''} il ${fmtData(String(cliente.sdiOpenapi.attivoIl).slice(0, 10))}${cliente.sdiOpenapi.ambiente === 'produzione' ? '' : ' (ambiente di prova)'}: le sue fatture possono partire allo SdI. Costo per invio: ${('€ ' + fmtNum2(costoInvioSdi().totale))}.</div>`
      : `<div style="margin:0 0 10px;"><button class="btn small" data-action="fattcli-sdi-registra" data-id="${cliente.id}">Registra su Openapi</button> <span class="helptext" style="display:inline;">serve per inviare allo SdI le sue fatture (usa P.IVA e PEC della scheda)${tariffeSdi().portale ? '; può farlo anche il cliente dal portale' : ''}.</span></div>`) : ''}
    <div class="field" style="max-width:340px;"><label>Ultimo numero già emesso quest'anno fuori dal portale</label><input type="number" min="0" step="1" data-action="fattcli-base" data-id="${cliente.id}" value="${numeroBaseFattureCliente(cliente, oggiISO().slice(0, 4)) || ''}" placeholder="0 se è la prima fattura dell'anno"><div class="helptext">Il portale continuerà da quello successivo (prossimo: n. ${prossimoNumeroFatturaCliente(cliente.id, oggiISO().slice(0, 4))}).</div></div>
    <div class="field" style="max-width:340px;"><label>Contributo previdenziale in fattura</label><select data-action="fattcli-cassa" data-id="${cliente.id}">${Object.keys(CASSE_FATTURE_CLIENTE).map(k => `<option value="${k}" ${(cliente.fattureCassa || '') === k ? 'selected' : ''}>${CASSE_FATTURE_CLIENTE[k]}</option>`).join('')}</select></div>
    ${elenco.length ? `<div class="helptext" style="margin:10px 0 4px;">${elenco.length} fatture emesse${daInviare ? ` · <b>${daInviare} da inviare allo SdI</b>` : ''}</div>
    <table class="tbl"><thead><tr><th>N.</th><th>Data</th><th>Cliente</th><th>Totale</th><th>Stato</th><th></th></tr></thead><tbody>
    ${elenco.slice(0, 30).map(f => `<tr><td>${escapeHtml(f.numero)}/${f.anno}</td><td>${fmtData(f.data)}</td><td>${escapeHtml(f.cessionario.denominazione || [f.cessionario.nome, f.cessionario.cognome].join(' '))}</td><td>${fmtEuroCent(f.totali.totaleDocumento)}</td>
      <td><label class="checkline" style="font-size:12.5px;"><input type="checkbox" data-action="fattcli-inviata" data-id="${f.id}" ${f.stato === 'Inviata' ? 'checked' : ''}> Inviata allo SdI</label></td>
      <td style="white-space:nowrap;"><button class="btn small" data-action="fattcli-xml" data-id="${f.id}">XML</button>${sdi && (f.stato !== 'Inviata' || f.sdiEsito === 'rejected') ? ` <button class="btn small primary" data-action="fattcli-sdi" data-id="${f.id}">Invia allo SdI</button>` : ''}${f.sdiUuid && f.sdiAmbiente !== 'produzione' ? ' <span class="helptext" style="display:inline;">inviata in prova</span>' : ''}${f.sdiUuid && typeof esitoSdiHtml === 'function' ? '<div style="font-size:12px;">' + esitoSdiHtml(f.sdiEsito) + '</div>' : ''}</td></tr>`).join('')}
    </tbody></table>` : ''}
  </div>`;
}

/* -------------------- INVIO ALLO SdI DELLE FATTURE DEI CLIENTI (Openapi) --------------------
   Il cliente (o lo studio per lui) registra la sua P.IVA sull'account Openapi dello studio, poi le sue fatture
   partono allo SdI con un tocco. Le chiamate a Openapi le fa SOLO server.js (gestisciPortaleSdi): qui c'è la parte
   che legge/scrive lo STATE, uguale nel gestionale e nel motore del portale.
   Costi: Openapi fa pagare ogni invio a consumo; lo studio aggiunge una sua tariffa (Impostazioni → Studio).
   Ogni invio REALE diventa un'attività da fatturare al cliente, se l'addebito automatico è attivo. */
function tariffeSdi() {
  const t = (STATE.meta && STATE.meta.sdiTariffe) || {};
  const num = (v, d) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Math.max(0, Number(v)));
  return { costoOpenapi: num(t.costoOpenapi, 0.07), tariffaStudio: num(t.tariffaStudio, 0.5), addebita: t.addebita !== false, portale: t.portale !== false };
}
function costoInvioSdi() {
  const t = tariffeSdi();
  return { openapi: t.costoOpenapi, studio: t.tariffaStudio, totale: Math.round((t.costoOpenapi + t.tariffaStudio) * 100) / 100 };
}
function datiRegistrazioneSdiCliente(c) {
  const ced = cedenteDaCliente(c);
  const k = c.contatti || {};
  const email = String(k.pec || k.email || '').trim();
  const errori = [];
  const fiscal = String(ced.partitaIva || '').replace(/^IT/i, '');
  if (!/^\d{11}$/.test(fiscal)) errori.push('Manca la partita IVA nella scheda: chiedi allo studio di completarla.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errori.push('Manca una PEC (o email) valida nella scheda: chiedi allo studio di completarla.');
  return errori.length ? { errori } : { richiesta: { fiscal_id: fiscal, name: String(c.ragioneSociale || '').slice(0, 200), email, apply_signature: false, apply_legal_storage: false } };
}
function clienteSdiAttivo(c, ambiente) { return !!(c && c.sdiOpenapi && (!ambiente || c.sdiOpenapi.ambiente === ambiente)); }
function segnaClienteSdiAttivo(clienteId, ambiente, daCliente) {
  const c = clienteById(clienteId); if (!c) return null;
  c.sdiOpenapi = { ambiente, attivoIl: new Date().toISOString(), daCliente: !!daCliente };
  salvaStato();
  return c;
}
/* Dopo un invio riuscito: segna la fattura e, se è un invio reale, mette in conto al cliente il costo del servizio. */
function registraInvioSdiFatturaCliente(id, uuid, ambiente) {
  const f = (STATE.fattureClienti || []).find(x => x.id === id); if (!f) return null;
  f.sdiUuid = uuid || null; f.sdiAmbiente = ambiente; f.sdiInviataIl = new Date().toISOString(); f.sdiEsito = null;
  if (ambiente === 'produzione') {
    f.stato = 'Inviata'; f.inviataIl = oggiISO();
    const t = tariffeSdi(), costo = costoInvioSdi();
    if (t.addebita && costo.totale > 0 && typeof aggiungiAttivitaFatturabile === 'function') {
      aggiungiAttivitaFatturabile({ clienteId: f.clienteId, descrizione: 'Invio allo SdI della fattura n. ' + f.numero + '/' + f.anno + ' (servizio di trasmissione)', importo: costo.totale, origine: 'sdi', operatore: null });
      return f; // aggiungiAttivitaFatturabile ha già salvato
    }
  }
  salvaStato();
  return f;
}
function fatturaClienteInviabile(f) { return !!f && (f.stato !== 'Inviata' || f.sdiEsito === 'rejected') && !(f.sdiUuid && f.sdiAmbiente === 'produzione' && f.sdiEsito !== 'rejected'); }
/* Portale: 1) attivazione (il server poi chiama Openapi e conferma), 2) invio di una fattura. */
function portaleRichiestaAttivazioneSdi(token, accettaCosti) {
  const t = accessoFatturePortale(token); if (!t) return null;
  if (!tariffeSdi().portale) return { errori: ['L\'invio allo SdI dal portale non è attivo: chiedi allo studio.'] };
  if (!accettaCosti) return { errori: ['Per attivare il servizio conferma di aver letto i costi.'] };
  return datiRegistrazioneSdiCliente(t.cliente);
}
function portaleConfermaAttivazioneSdi(token, ambiente) {
  const t = accessoFatturePortale(token); if (!t) return null;
  segnaClienteSdiAttivo(t.cliente.id, ambiente, true);
  const costo = costoInvioSdi();
  comunicazioneDalClientePortale(t.cliente.id, 'Fatture', 'Attivato l\'invio delle fatture allo SdI', 'Il cliente ha attivato dal portale l\'invio automatico delle sue fatture elettroniche allo SdI tramite Openapi' + (ambiente === 'produzione' ? '' : ' (ambiente di prova)') + '. Costo per invio comunicato: ' + ('€ ' + fmtNum2(costo.totale)) + ' (Openapi ' + ('€ ' + fmtNum2(costo.openapi)) + ' + studio ' + ('€ ' + fmtNum2(costo.studio)) + ').');
  return { risposta: { attivo: true } };
}
function portalePreparaInvioSdi(token, id, ambiente) {
  const t = accessoFatturePortale(token); if (!t) return null;
  if (!clienteSdiAttivo(t.cliente, ambiente)) return { errori: ['Prima attiva l\'invio allo SdI.'] };
  const f = (STATE.fattureClienti || []).find(x => x.id === id && x.clienteId === t.cliente.id);
  if (!f) return null;
  if (!fatturaClienteInviabile(f) || (f.sdiUuid && f.sdiAmbiente === ambiente && f.sdiEsito !== 'rejected')) return { errori: ['Questa fattura risulta già inviata allo SdI' + (ambiente === 'produzione' ? '' : ' (in prova)') + '.'] };
  return { risposta: { xml: f.xml, descrizione: 'fattura n. ' + f.numero + '/' + f.anno + ' di ' + t.cliente.ragioneSociale + ' (portale)' } };
}
function portaleRegistraInvioSdi(token, id, uuid, ambiente) {
  const t = accessoFatturePortale(token); if (!t) return null;
  const f = (STATE.fattureClienti || []).find(x => x.id === id && x.clienteId === t.cliente.id); if (!f) return null;
  registraInvioSdiFatturaCliente(id, uuid, ambiente);
  return { risposta: { ambiente } };
}
