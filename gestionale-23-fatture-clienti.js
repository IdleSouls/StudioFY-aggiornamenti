'use strict';
/* -------------------- FATTURE EMESSE DAI CLIENTI DAL PORTALE (solo forfettari e minimi) --------------------
   Lo studio attiva la funzione cliente per cliente (scheda cliente → Accesso portale). Il cliente compila la fattura
   dal portale, Studiofy genera l'XML FatturaPA (gestionale-22-fatturapa.js) con i suoi dati come cedente, la numera
   (progressivo per anno) e la conserva qui; lo studio vede ogni fattura emessa e riceve un messaggio.
   L'invio allo SdI per ora è a mano (il cliente o lo studio caricano l'XML su Fatture e Corrispettivi): quando ci sarà
   l'intermediario (Openapi) lo stato passerà da «Da inviare» a «Inviata» in automatico.
   Tutto gira anche nel motore del portale (server.js): si agisce solo sul cliente del token. */
const REGIMI_FATTURA_PORTALE = { Forfettario: 'RF19', Minimi: 'RF02' };
function regimeFatturaPortale(c) { return c ? (REGIMI_FATTURA_PORTALE[c.regimeFiscale] || null) : null; }
function clientePuoFatturarePortale(c) { return !!(c && c.fatturePortale && regimeFatturaPortale(c)); }
function fattureCliente(clienteId) {
  return (STATE.fattureClienti || []).filter(f => f.clienteId === clienteId).sort((a, b) => (b.data || '').localeCompare(a.data || '') || (Number(b.progressivo) || 0) - (Number(a.progressivo) || 0));
}
function prossimoNumeroFatturaCliente(clienteId, anno) {
  const usati = (STATE.fattureClienti || []).filter(f => f.clienteId === clienteId && String(f.anno) === String(anno)).map(f => Number(f.progressivo) || 0);
  return (usati.length ? Math.max(...usati) : 0) + 1;
}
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
    causale: pulisciCampoFattura(dati.causale, 200), cassa: c.fattureCassa ? { tipo: c.fattureCassa, aliquota: 4 } : null,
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
    regime: regimeFatturaPortale(cliente),
    ibanPredefinito: (fattureCliente(cliente.id).find(f => f.iban) || {}).iban || '',
    rubrica: rubricaFattureCliente(cliente.id),
    elenco: fattureCliente(cliente.id).slice(0, 100).map(f => ({ id: f.id, numero: f.numero, anno: f.anno, data: f.data, nomeFile: f.nomeFile, stato: f.stato,
      cliente: f.cessionario.denominazione || [f.cessionario.nome, f.cessionario.cognome].filter(Boolean).join(' '), totale: f.totali.totaleDocumento })),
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
  const prova = generaFatturaPA({ cedente: ced, cessionario: { denominazione: 'x', codiceFiscale: '', partitaIva: '01234567897', indirizzo: 'x', cap: '00000', comune: 'x' }, numero: '1', data: oggiISO(), righe: righe.length ? righe : [{ descrizione: 'x', prezzoUnitario: 0 }], cassa: t.cliente.fattureCassa ? { tipo: t.cliente.fattureCassa, aliquota: 4 } : null });
  return { risposta: { totali: prova.ok ? prova.totali : null, erroriCedente: prova.ok ? [] : prova.errori.filter(e => /cedente/.test(e)) } };
}

/* ---- gestionale: riquadro nella scheda cliente (sotto l'accesso al portale) ---- */
const CASSE_FATTURE_CLIENTE = { '': 'Nessuna', TC22: 'Rivalsa INPS 4% (gestione separata)', TC06: 'CNPR 4%', TC02: 'CNPADC 4%', TC04: 'Inarcassa 4%', TC03: 'Cassa geometri 5%' };
function cardFatturePortaleCliente(cliente) {
  const regime = regimeFatturaPortale(cliente);
  if (!regime) return `<div class="card"><div class="section-title">Fatture dal portale</div><div class="helptext">Disponibile solo per clienti in regime forfettario o dei minimi (questo cliente è «${escapeHtml(cliente.regimeFiscale || 'regime non indicato')}»).</div></div>`;
  const elenco = fattureCliente(cliente.id);
  const daInviare = elenco.filter(f => f.stato === 'Da inviare').length;
  return `<div class="card" id="cardFatturePortale">
    <div class="section-title">Fatture dal portale</div>
    <label class="checkline"><input type="checkbox" data-action="fattcli-toggle" data-id="${cliente.id}" ${cliente.fatturePortale ? 'checked' : ''}> <b>Il cliente può emettere fatture elettroniche dal portale</b></label>
    <div class="helptext" style="margin:4px 0 10px;">Il portale genera l'XML FatturaPA (${regime === 'RF19' ? 'forfettario, senza IVA, bollo automatico sopra 77,47 €' : 'regime dei minimi'}) con i dati di questa scheda: P.IVA, codice fiscale e indirizzo completo (CAP e comune) devono essere compilati.</div>
    <div class="field" style="max-width:340px;"><label>Contributo previdenziale in fattura</label><select data-action="fattcli-cassa" data-id="${cliente.id}">${Object.keys(CASSE_FATTURE_CLIENTE).map(k => `<option value="${k}" ${(cliente.fattureCassa || '') === k ? 'selected' : ''}>${CASSE_FATTURE_CLIENTE[k]}</option>`).join('')}</select></div>
    ${elenco.length ? `<div class="helptext" style="margin:10px 0 4px;">${elenco.length} fatture emesse${daInviare ? ` · <b>${daInviare} da inviare allo SdI</b>` : ''}</div>
    <table class="tbl"><thead><tr><th>N.</th><th>Data</th><th>Cliente</th><th>Totale</th><th>Stato</th><th></th></tr></thead><tbody>
    ${elenco.slice(0, 30).map(f => `<tr><td>${escapeHtml(f.numero)}/${f.anno}</td><td>${fmtData(f.data)}</td><td>${escapeHtml(f.cessionario.denominazione || [f.cessionario.nome, f.cessionario.cognome].join(' '))}</td><td>${fmtEuro(f.totali.totaleDocumento)}</td>
      <td><label class="checkline" style="font-size:12.5px;"><input type="checkbox" data-action="fattcli-inviata" data-id="${f.id}" ${f.stato === 'Inviata' ? 'checked' : ''}> Inviata allo SdI</label></td>
      <td><button class="btn small" data-action="fattcli-xml" data-id="${f.id}">XML</button></td></tr>`).join('')}
    </tbody></table>` : ''}
  </div>`;
}
