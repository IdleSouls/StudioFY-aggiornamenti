'use strict';
/* -------------------- FATTURA ELETTRONICA: XML FatturaPA (FPR12, privati) --------------------
   Genera il file XML della fattura elettronica da caricare allo SdI, a mano o tramite un intermediario.
   Pensata prima di tutto per i forfettari (RF19, natura N2.2, bollo virtuale), funziona anche in
   regime ordinario (RF01, IVA per riga, ritenuta d'acconto). Nessuna dipendenza: la stessa funzione
   gira nel gestionale (browser) e in server.js (Node), per le fatture emesse dal portale cliente.

   generaFatturaPA(dati) -> { ok, errori: [...], xml, nomeFile, totali }
   dati = {
     cedente:     { partitaIva, codiceFiscale?, denominazione? | nome+cognome, regimeFiscale: 'RF19'|'RF01'|...,
                    indirizzo, cap, comune, provincia?, nazione? },
     cessionario: { partitaIva? , codiceFiscale?, denominazione? | nome+cognome, indirizzo, cap, comune, provincia?, nazione?,
                    codiceDestinatario?, pec? },
     numero, data (aaaa-mm-gg), tipoDocumento? (TD01 fattura, TD04 nota di credito), causale?,
     righe: [{ descrizione, quantita?, prezzoUnitario, aliquotaIva? }],   aliquotaIva ignorata in RF19
     cassa?: { tipo: 'TC02'|'TC06'|..., aliquota: 4 },                     contributo integrativo
     ritenuta?: { tipo: 'RT01'|'RT02', aliquota: 20, causale: 'A' },        solo regime ordinario
     splitPayment?: true                                                    scissione dei pagamenti (art. 17-ter DPR 633/72): l'IVA la versa il cliente
     bollo?: true|false (default: automatico se RF19 e totale > 77,47 €), addebitaBollo?: true (riga di rimborso al cliente)
     pagamento?: { modalita: 'MP05', iban?, scadenza? },
     progressivoInvio?, idTrasmittente? (default: CF/P.IVA del cedente)
   } */
(function (radice) {
  const NAMESPACE = 'http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2';
  const RIF_FORFETTARIO = 'Operazione in franchigia da IVA ai sensi dell\'art. 1, commi 54-89, L. 190/2014';
  const SOGLIA_BOLLO = 77.47;
  const IMPORTO_BOLLO = 2;

  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const f2 = (n) => r2(n).toFixed(2);
  const f8 = (n) => { const s = Number(n).toFixed(8).replace(/0+$/, ''); return /\.\d$/.test(s) ? s + '0' : (/\.$/.test(s) ? s + '00' : s); };
  const pulisci = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  // Lo schema SdI accetta nei testi solo caratteri Latin-1 (Basic Latin + Latin-1 Supplement): apostrofi "curvi",
  // trattini lunghi, € o emoji fanno scartare la fattura (errore 00200). Li converto nell'equivalente ammesso.
  const SOSTITUZIONI = { '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", '“': '"', '”': '"', '„': '"', '″': '"',
    '–': '-', '—': '-', '―': '-', '−': '-', '…': '...', '€': 'EUR', '•': '-', ' ': ' ', ' ': ' ', ' ': ' ', '​': '', '﻿': '' };
  const latin1 = (s) => String(s).replace(/[^\u0000-ÿ]/g, (ch) => {
    if (SOSTITUZIONI[ch] != null) return SOSTITUZIONI[ch];
    const base = ch.normalize('NFKD').replace(/[̀-ͯ]/g, '');
    return /^[ -ÿ]+$/.test(base) ? base : '';
  }).replace(/ /g, ' ');
  const testo = (s, max) => { const t = latin1(pulisci(s)).replace(/\s+/g, ' ').trim(); return max ? t.slice(0, max).trim() : t; };
  const esc = (s) => latin1(pulisci(s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const tag = (nome, valore) => `<${nome}>${esc(valore)}</${nome}>`;
  // campi di testo con lunghezza massima nello schema FPR12 (oltre: scarto 00200)
  const tagT = (nome, valore, max) => tag(nome, testo(valore, max));
  // Regimi senza IVA in fattura: forfettario (RF19) e minimi (RF02), entrambi con natura N2.2 e bollo sopra 77,47 €.
  const RIF_MINIMI = 'Operazione effettuata ai sensi dell\'art. 27, commi 1 e 2, DL 98/2011 (regime dei minimi)'; // max 100 caratteri

  function partitaIvaValida(p) {
    if (!/^\d{11}$/.test(p)) return false;
    let s = 0;
    for (let i = 0; i < 11; i++) { let c = Number(p[i]); if (i % 2 === 1) { c *= 2; if (c > 9) c -= 9; } s += c; }
    return s % 10 === 0;
  }
  function codiceFiscaleValido(cf) {
    cf = String(cf || '').toUpperCase();
    if (/^\d{11}$/.test(cf)) return partitaIvaValida(cf);
    if (!/^[A-Z0-9]{16}$/.test(cf)) return false;
    const dispari = { 0: 1, 1: 0, 2: 5, 3: 7, 4: 9, 5: 13, 6: 15, 7: 17, 8: 19, 9: 21, A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21, K: 2, L: 4, M: 18, N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14, U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23 };
    let s = 0;
    for (let i = 0; i < 15; i++) {
      const ch = cf[i];
      if (i % 2 === 0) s += dispari[ch];
      else s += /\d/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 65;
    }
    return String.fromCharCode(65 + (s % 26)) === cf[15];
  }

  function controllaSoggetto(sog, chi, errori, cedente) {
    if (!sog) { errori.push(`Mancano i dati del ${chi}.`); return; }
    const piva = pulisci(sog.partitaIva).replace(/^IT/i, '');
    const cf = pulisci(sog.codiceFiscale).toUpperCase();
    const estero = sog.nazione && String(sog.nazione).toUpperCase() !== 'IT';
    if (cedente && !piva) errori.push(`Manca la partita IVA del ${chi}.`);
    if (piva && !estero && !partitaIvaValida(piva)) errori.push(`La partita IVA del ${chi} (${piva}) non è valida.`);
    if (!piva && !cf && !estero) errori.push(`Al ${chi} serve almeno partita IVA o codice fiscale.`);
    if (cf && !estero && !codiceFiscaleValido(cf)) errori.push(`Il codice fiscale del ${chi} (${cf}) non è valido.`);
    if (!pulisci(sog.denominazione) && !(pulisci(sog.nome) && pulisci(sog.cognome))) errori.push(`Manca la denominazione (o nome e cognome) del ${chi}.`);
    if (!pulisci(sog.indirizzo)) errori.push(`Manca l'indirizzo del ${chi}.`);
    if (!pulisci(sog.comune)) errori.push(`Manca il comune del ${chi}.`);
    if (!estero && !/^\d{5}$/.test(pulisci(sog.cap))) errori.push(`Il CAP del ${chi} deve avere 5 cifre.`);
    if (!estero && sog.provincia && !/^[A-Za-z]{2}$/.test(pulisci(sog.provincia))) errori.push(`La provincia del ${chi} va scritta con la sigla di 2 lettere.`);
  }

  function anagraficaXml(sog) {
    const den = pulisci(sog.denominazione);
    return `<Anagrafica>${den ? tagT('Denominazione', den, 80) : tagT('Nome', sog.nome, 60) + tagT('Cognome', sog.cognome, 60)}</Anagrafica>`;
  }
  function sedeXml(sog) {
    const naz = pulisci(sog.nazione || 'IT').toUpperCase();
    return `<Sede>${tagT('Indirizzo', sog.indirizzo, 60)}${tag('CAP', naz === 'IT' ? sog.cap : (pulisci(sog.cap) || '00000'))}${tagT('Comune', sog.comune, 60)}${sog.provincia && naz === 'IT' ? tag('Provincia', pulisci(sog.provincia).toUpperCase()) : ''}${tag('Nazione', naz)}</Sede>`;
  }
  function idFiscaleXml(sog) {
    const piva = pulisci(sog.partitaIva).replace(/^IT/i, '');
    const cf = pulisci(sog.codiceFiscale).toUpperCase();
    const naz = pulisci(sog.nazione || 'IT').toUpperCase();
    return (piva ? `<IdFiscaleIVA>${tag('IdPaese', naz)}${tag('IdCodice', piva)}</IdFiscaleIVA>` : '') + (cf ? tag('CodiceFiscale', cf) : '');
  }

  function generaFatturaPA(dati) {
    const errori = [];
    const d = dati || {};
    const ced = d.cedente || null, ces = d.cessionario || null;
    controllaSoggetto(ced, 'cedente (chi emette)', errori, true);
    controllaSoggetto(ces, 'cliente (destinatario)', errori, false);
    const regime = pulisci(ced && ced.regimeFiscale) || 'RF01';
    if (!/^RF(0[1-9]|1[0-9])$/.test(regime)) errori.push('Regime fiscale del cedente non valido (es. RF01 ordinario, RF19 forfettario).');
    const forfettario = regime === 'RF19' || regime === 'RF02'; // niente IVA in fattura (forfettario o minimi)
    const numero = testo(d.numero);
    if (!numero) errori.push('Manca il numero della fattura.');
    else if (numero.length > 20) errori.push('Il numero della fattura può avere al massimo 20 caratteri.');
    else if (!/\d/.test(numero)) errori.push('Il numero della fattura deve contenere almeno una cifra.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pulisci(d.data))) errori.push('La data della fattura deve essere nel formato aaaa-mm-gg.');
    else {
      const o = new Date(), oggi = o.getFullYear() + '-' + String(o.getMonth() + 1).padStart(2, '0') + '-' + String(o.getDate()).padStart(2, '0');
      if (pulisci(d.data) > oggi) errori.push('La data della fattura non può essere nel futuro (lo SdI la scarta).');
    }
    const tipoDoc = pulisci(d.tipoDocumento) || 'TD01';
    if (!/^TD(0[1-9]|1[0-9]|2[0-9])$/.test(tipoDoc)) errori.push('Tipo documento non valido (es. TD01 fattura, TD04 nota di credito).');
    const idCed = ced && (pulisci(ced.partitaIva).replace(/^IT/i, '') || pulisci(ced.codiceFiscale).toUpperCase());
    const idCes = ces && (pulisci(ces.partitaIva).replace(/^IT/i, '') || pulisci(ces.codiceFiscale).toUpperCase());
    if (idCed && idCes && idCed === idCes && ['TD01', 'TD04', 'TD05', 'TD06'].includes(tipoDoc)) errori.push('Chi emette e il cliente hanno lo stesso identificativo fiscale: una fattura a sé stessi viene scartata.');
    const righe = Array.isArray(d.righe) ? d.righe.filter((r) => r && pulisci(r.descrizione)) : [];
    if (!righe.length) errori.push('Serve almeno una riga con descrizione e importo.');
    righe.forEach((r, i) => {
      if (!(Number.isFinite(Number(r.prezzoUnitario)))) errori.push(`Riga ${i + 1}: importo non valido.`);
      if (!forfettario && r.aliquotaIva != null && r.aliquotaIva !== '' && !(Number(r.aliquotaIva) >= 0 && Number(r.aliquotaIva) <= 100)) errori.push(`Riga ${i + 1}: aliquota IVA non valida.`);
      if (!forfettario && r.aliquotaIva != null && r.aliquotaIva !== '' && Number(r.aliquotaIva) === 0 && !/^N[1-7](\.\d)?$/.test(pulisci(r.natura))) errori.push(`Riga ${i + 1}: con IVA a 0 serve la natura dell'operazione (es. N4 esente, N2.1, N3.1).`);
    });
    if (forfettario && d.ritenuta) errori.push('In regime forfettario o dei minimi non si applica la ritenuta d\'acconto.');
    if (d.splitPayment) {
      if (forfettario) errori.push('In regime forfettario o dei minimi non c\'è IVA in fattura: lo split payment non si applica.');
      // art. 12 DL 87/2018: dal 15/7/2018 lo split payment non si applica ai compensi soggetti a ritenuta (a titolo d'imposta o d'acconto)
      if (d.ritenuta) errori.push('Lo split payment non si applica ai compensi soggetti a ritenuta d\'acconto (art. 12 DL 87/2018): togli una delle due.');
      if (!['TD01', 'TD04', 'TD05', 'TD06', 'TD24', 'TD25'].includes(tipoDoc)) errori.push('Lo split payment si usa solo su fatture e note di credito/debito.');
    }
    const codDest = pulisci(ces && ces.codiceDestinatario).toUpperCase() || (ces && ces.nazione && String(ces.nazione).toUpperCase() !== 'IT' ? 'XXXXXXX' : '0000000');
    if (!/^[A-Z0-9]{7}$/.test(codDest)) errori.push('Il codice destinatario SdI deve avere 7 caratteri (0000000 se il cliente non ne ha uno).');
    if (errori.length) return { ok: false, errori, xml: null, nomeFile: null, totali: null };

    // --- righe e riepiloghi per aliquota / natura ---
    const naturaForf = 'N2.2';
    const aliquotaDefault = forfettario ? 0 : 22;
    const linee = righe.map((r, i) => {
      const q = r.quantita == null || r.quantita === '' ? 1 : Number(r.quantita);
      const pu = Number(r.prezzoUnitario);
      return { n: i + 1, descrizione: testo(r.descrizione, 1000), quantita: q, prezzoUnitario: pu, totale: r2(q * pu),
        aliquota: forfettario ? 0 : (r.aliquotaIva == null || r.aliquotaIva === '' ? aliquotaDefault : Number(r.aliquotaIva)),
        natura: forfettario ? naturaForf : (Number(r.aliquotaIva) === 0 ? (pulisci(r.natura) || 'N2.2') : null),
        ritenuta: !!d.ritenuta };
    });
    const imponibileRighe = r2(linee.reduce((s, l) => s + l.totale, 0));
    let cassa = null;
    if (d.cassa && Number(d.cassa.aliquota) > 0) {
      const aliqIvaCassa = forfettario ? 0 : (linee[0] ? linee[0].aliquota : aliquotaDefault);
      cassa = { tipo: pulisci(d.cassa.tipo) || 'TC06', aliquota: Number(d.cassa.aliquota), imponibile: imponibileRighe,
        importo: r2(imponibileRighe * Number(d.cassa.aliquota) / 100), aliquotaIva: aliqIvaCassa,
        natura: forfettario ? naturaForf : (aliqIvaCassa === 0 ? 'N2.2' : null), ritenuta: !!(d.ritenuta && d.cassa.ritenuta) };
    }
    const totaleSenzaBollo = imponibileRighe + (cassa ? cassa.importo : 0);
    const bollo = d.bollo != null ? !!d.bollo : (forfettario && totaleSenzaBollo > SOGLIA_BOLLO);
    if (bollo && d.addebitaBollo !== false && forfettario) {
      linee.push({ n: linee.length + 1, descrizione: 'Rimborso imposta di bollo assolta in modo virtuale', quantita: 1, prezzoUnitario: IMPORTO_BOLLO, totale: IMPORTO_BOLLO, aliquota: 0, natura: 'N1', ritenuta: false });
    }
    const gruppi = new Map();
    const aggiungi = (aliquota, natura, imponibile) => {
      const k = aliquota + '|' + (natura || '');
      const g = gruppi.get(k) || { aliquota, natura, imponibile: 0 };
      g.imponibile = r2(g.imponibile + imponibile);
      gruppi.set(k, g);
    };
    linee.forEach((l) => aggiungi(l.aliquota, l.natura, l.totale));
    if (cassa) aggiungi(cassa.aliquotaIva, cassa.natura, cassa.importo);
    const riepiloghi = [...gruppi.values()].map((g) => Object.assign(g, { imposta: r2(g.imponibile * g.aliquota / 100) }));
    const totImponibile = r2(riepiloghi.reduce((s, g) => s + g.imponibile, 0));
    const totImposta = r2(riepiloghi.reduce((s, g) => s + g.imposta, 0));
    const totaleDocumento = r2(totImponibile + totImposta);
    let ritenuta = null;
    if (d.ritenuta) {
      const base = r2(linee.filter((l) => l.ritenuta).reduce((s, l) => s + l.totale, 0) + (cassa && cassa.ritenuta ? cassa.importo : 0));
      ritenuta = { tipo: pulisci(d.ritenuta.tipo) || 'RT01', aliquota: Number(d.ritenuta.aliquota) || 20, causale: pulisci(d.ritenuta.causale) || 'A' };
      ritenuta.importo = r2(base * ritenuta.aliquota / 100);
    }
    if (d.splitPayment && !(totImposta > 0)) return { ok: false, errori: ['Con lo split payment serve almeno una riga con IVA: in questa fattura non c\'è imposta da scindere.'], xml: null, nomeFile: null, totali: null };
    const ivaScissa = d.splitPayment ? totImposta : 0; // il cliente paga solo l'imponibile e versa l'IVA all'Erario
    const netto = r2(totaleDocumento - ivaScissa - (ritenuta ? ritenuta.importo : 0));
    if (tipoDoc === 'TD01' && !(totaleDocumento > 0)) return { ok: false, errori: ['Il totale della fattura deve essere maggiore di zero.'], xml: null, nomeFile: null, totali: null };

    // --- XML ---
    const idTrasm = pulisci(d.idTrasmittente) || pulisci(ced.codiceFiscale).toUpperCase() || pulisci(ced.partitaIva).replace(/^IT/i, '');
    const progressivo = (pulisci(d.progressivoInvio) || numero).replace(/[^A-Za-z0-9]/g, '').slice(-10) || '1';
    const pecDest = codDest === '0000000' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pulisci(ces.pec)) ? tag('PECDestinatario', pulisci(ces.pec).slice(0, 256)) : '';
    const rifNormativo = (g) => g.natura === 'N2.2' && forfettario ? tagT('RiferimentoNormativo', regime === 'RF02' ? RIF_MINIMI : RIF_FORFETTARIO, 100)
      : (g.natura === 'N1' ? tag('RiferimentoNormativo', 'Escluse ex art. 15 DPR 633/72') : '');
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
      + `<p:FatturaElettronica versione="FPR12" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:p="${NAMESPACE}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="${NAMESPACE} http://www.fatturapa.gov.it/export/fatturazione/sdi/fatturapa/v1.2/Schema_del_file_xml_FatturaPA_versione_1.2.xsd">\n`
      + '<FatturaElettronicaHeader>'
      + `<DatiTrasmissione><IdTrasmittente>${tag('IdPaese', 'IT')}${tag('IdCodice', idTrasm)}</IdTrasmittente>${tag('ProgressivoInvio', progressivo)}${tag('FormatoTrasmissione', 'FPR12')}${tag('CodiceDestinatario', codDest)}${pecDest}</DatiTrasmissione>`
      + `<CedentePrestatore><DatiAnagrafici>${idFiscaleXml(ced)}${anagraficaXml(ced)}${tag('RegimeFiscale', regime)}</DatiAnagrafici>${sedeXml(ced)}</CedentePrestatore>`
      + `<CessionarioCommittente><DatiAnagrafici>${idFiscaleXml(ces)}${anagraficaXml(ces)}</DatiAnagrafici>${sedeXml(ces)}</CessionarioCommittente>`
      + '</FatturaElettronicaHeader>\n'
      + '<FatturaElettronicaBody>'
      + '<DatiGenerali><DatiGeneraliDocumento>'
      + tag('TipoDocumento', tipoDoc) + tag('Divisa', 'EUR') + tag('Data', d.data) + tag('Numero', numero)
      + (ritenuta ? `<DatiRitenuta>${tag('TipoRitenuta', ritenuta.tipo)}${tag('ImportoRitenuta', f2(ritenuta.importo))}${tag('AliquotaRitenuta', f2(ritenuta.aliquota))}${tag('CausalePagamento', ritenuta.causale)}</DatiRitenuta>` : '')
      + (bollo ? `<DatiBollo>${tag('BolloVirtuale', 'SI')}${tag('ImportoBollo', f2(IMPORTO_BOLLO))}</DatiBollo>` : '')
      + (cassa ? `<DatiCassaPrevidenziale>${tag('TipoCassa', cassa.tipo)}${tag('AlCassa', f2(cassa.aliquota))}${tag('ImportoContributoCassa', f2(cassa.importo))}${tag('ImponibileCassa', f2(cassa.imponibile))}${tag('AliquotaIVA', f2(cassa.aliquotaIva))}${cassa.ritenuta ? tag('Ritenuta', 'SI') : ''}${cassa.natura ? tag('Natura', cassa.natura) : ''}</DatiCassaPrevidenziale>` : '')
      + tag('ImportoTotaleDocumento', f2(totaleDocumento))
      + (testo(d.causale) ? (testo(d.causale, 1000).match(/.{1,200}/g) || []).map((p) => tag('Causale', p)).join('') : '')
      + '</DatiGeneraliDocumento></DatiGenerali>'
      + '<DatiBeniServizi>'
      + linee.map((l) => `<DettaglioLinee>${tag('NumeroLinea', l.n)}${tag('Descrizione', l.descrizione)}${tag('Quantita', f8(l.quantita))}${tag('PrezzoUnitario', f8(l.prezzoUnitario))}${tag('PrezzoTotale', f2(l.totale))}${tag('AliquotaIVA', f2(l.aliquota))}${l.ritenuta ? tag('Ritenuta', 'SI') : ''}${l.natura ? tag('Natura', l.natura) : ''}</DettaglioLinee>`).join('')
      + riepiloghi.map((g) => `<DatiRiepilogo>${tag('AliquotaIVA', f2(g.aliquota))}${g.natura ? tag('Natura', g.natura) : ''}${tag('ImponibileImporto', f2(g.imponibile))}${tag('Imposta', f2(g.imposta))}${g.natura ? '' : tag('EsigibilitaIVA', d.splitPayment ? 'S' : 'I')}${rifNormativo(g)}</DatiRiepilogo>`).join('')
      + '</DatiBeniServizi>'
      + (d.pagamento ? `<DatiPagamento>${tag('CondizioniPagamento', 'TP02')}<DettaglioPagamento>${tag('ModalitaPagamento', pulisci(d.pagamento.modalita) || 'MP05')}${d.pagamento.scadenza ? tag('DataScadenzaPagamento', d.pagamento.scadenza) : ''}${tag('ImportoPagamento', f2(netto))}${d.pagamento.iban ? tag('IBAN', pulisci(d.pagamento.iban).replace(/\s+/g, '').toUpperCase()) : ''}</DettaglioPagamento></DatiPagamento>` : '')
      + '</FatturaElettronicaBody>\n'
      + '</p:FatturaElettronica>\n';
    const nomeFile = 'IT' + (pulisci(ced.partitaIva).replace(/^IT/i, '') || idTrasm) + '_' + progressivo.padStart(5, '0').slice(-5) + '.xml';
    return { ok: true, errori: [], xml, nomeFile, totali: { imponibile: totImponibile, imposta: totImposta, cassa: cassa ? cassa.importo : 0, bollo: bollo ? IMPORTO_BOLLO : 0, ritenuta: ritenuta ? ritenuta.importo : 0, ivaScissa, totaleDocumento, netto } };
  }

  const api = { generaFatturaPA, partitaIvaValida, codiceFiscaleValido, RIF_FORFETTARIO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(radice, api);
})(typeof window !== 'undefined' ? window : this);
