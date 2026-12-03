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
  const esc = (s) => pulisci(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const tag = (nome, valore) => `<${nome}>${esc(valore)}</${nome}>`;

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
    return `<Anagrafica>${den ? tag('Denominazione', den) : tag('Nome', sog.nome) + tag('Cognome', sog.cognome)}</Anagrafica>`;
  }
  function sedeXml(sog) {
    const naz = pulisci(sog.nazione || 'IT').toUpperCase();
    return `<Sede>${tag('Indirizzo', sog.indirizzo)}${tag('CAP', naz === 'IT' ? sog.cap : (pulisci(sog.cap) || '00000'))}${tag('Comune', sog.comune)}${sog.provincia && naz === 'IT' ? tag('Provincia', pulisci(sog.provincia).toUpperCase()) : ''}${tag('Nazione', naz)}</Sede>`;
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
    const forfettario = regime === 'RF19';
    const numero = pulisci(d.numero);
    if (!numero) errori.push('Manca il numero della fattura.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pulisci(d.data))) errori.push('La data della fattura deve essere nel formato aaaa-mm-gg.');
    const tipoDoc = pulisci(d.tipoDocumento) || 'TD01';
    const righe = Array.isArray(d.righe) ? d.righe.filter((r) => r && pulisci(r.descrizione)) : [];
    if (!righe.length) errori.push('Serve almeno una riga con descrizione e importo.');
    righe.forEach((r, i) => {
      if (!(Number.isFinite(Number(r.prezzoUnitario)))) errori.push(`Riga ${i + 1}: importo non valido.`);
      if (!forfettario && r.aliquotaIva != null && !(Number(r.aliquotaIva) >= 0 && Number(r.aliquotaIva) <= 100)) errori.push(`Riga ${i + 1}: aliquota IVA non valida.`);
    });
    if (forfettario && d.ritenuta) errori.push('Un forfettario non applica la ritenuta d\'acconto.');
    const codDest = pulisci(ces && ces.codiceDestinatario).toUpperCase() || (ces && ces.nazione && String(ces.nazione).toUpperCase() !== 'IT' ? 'XXXXXXX' : '0000000');
    if (!/^[A-Z0-9]{7}$/.test(codDest)) errori.push('Il codice destinatario SdI deve avere 7 caratteri (0000000 se il cliente non ne ha uno).');
    if (errori.length) return { ok: false, errori, xml: null, nomeFile: null, totali: null };

    // --- righe e riepiloghi per aliquota / natura ---
    const naturaForf = 'N2.2';
    const aliquotaDefault = forfettario ? 0 : 22;
    const linee = righe.map((r, i) => {
      const q = r.quantita == null || r.quantita === '' ? 1 : Number(r.quantita);
      const pu = Number(r.prezzoUnitario);
      return { n: i + 1, descrizione: pulisci(r.descrizione).slice(0, 1000), quantita: q, prezzoUnitario: pu, totale: r2(q * pu),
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
    const netto = r2(totaleDocumento - (ritenuta ? ritenuta.importo : 0));

    // --- XML ---
    const idTrasm = pulisci(d.idTrasmittente) || pulisci(ced.codiceFiscale).toUpperCase() || pulisci(ced.partitaIva).replace(/^IT/i, '');
    const progressivo = (pulisci(d.progressivoInvio) || numero).replace(/[^A-Za-z0-9]/g, '').slice(-10) || '1';
    const pecDest = codDest === '0000000' && ces.pec ? tag('PECDestinatario', ces.pec) : '';
    const rifNormativo = (g) => g.natura === 'N2.2' && forfettario ? tag('RiferimentoNormativo', RIF_FORFETTARIO)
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
      + (pulisci(d.causale) ? tag('Causale', pulisci(d.causale).slice(0, 200)) : '')
      + '</DatiGeneraliDocumento></DatiGenerali>'
      + '<DatiBeniServizi>'
      + linee.map((l) => `<DettaglioLinee>${tag('NumeroLinea', l.n)}${tag('Descrizione', l.descrizione)}${tag('Quantita', f8(l.quantita))}${tag('PrezzoUnitario', f8(l.prezzoUnitario))}${tag('PrezzoTotale', f2(l.totale))}${tag('AliquotaIVA', f2(l.aliquota))}${l.ritenuta ? tag('Ritenuta', 'SI') : ''}${l.natura ? tag('Natura', l.natura) : ''}</DettaglioLinee>`).join('')
      + riepiloghi.map((g) => `<DatiRiepilogo>${tag('AliquotaIVA', f2(g.aliquota))}${g.natura ? tag('Natura', g.natura) : ''}${tag('ImponibileImporto', f2(g.imponibile))}${tag('Imposta', f2(g.imposta))}${g.natura ? '' : tag('EsigibilitaIVA', 'I')}${rifNormativo(g)}</DatiRiepilogo>`).join('')
      + '</DatiBeniServizi>'
      + (d.pagamento ? `<DatiPagamento>${tag('CondizioniPagamento', 'TP02')}<DettaglioPagamento>${tag('ModalitaPagamento', pulisci(d.pagamento.modalita) || 'MP05')}${d.pagamento.scadenza ? tag('DataScadenzaPagamento', d.pagamento.scadenza) : ''}${tag('ImportoPagamento', f2(netto))}${d.pagamento.iban ? tag('IBAN', pulisci(d.pagamento.iban).replace(/\s+/g, '').toUpperCase()) : ''}</DettaglioPagamento></DatiPagamento>` : '')
      + '</FatturaElettronicaBody>\n'
      + '</p:FatturaElettronica>\n';
    const nomeFile = 'IT' + (pulisci(ced.partitaIva).replace(/^IT/i, '') || idTrasm) + '_' + progressivo.padStart(5, '0').slice(-5) + '.xml';
    return { ok: true, errori: [], xml, nomeFile, totali: { imponibile: totImponibile, imposta: totImposta, cassa: cassa ? cassa.importo : 0, bollo: bollo ? IMPORTO_BOLLO : 0, ritenuta: ritenuta ? ritenuta.importo : 0, totaleDocumento, netto } };
  }

  const api = { generaFatturaPA, partitaIvaValida, codiceFiscaleValido, RIF_FORFETTARIO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(radice, api);
})(typeof window !== 'undefined' ? window : this);
