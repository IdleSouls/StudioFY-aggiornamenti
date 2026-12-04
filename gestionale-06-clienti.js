'use strict';
/* -------------------- RENDER: CLIENTI -------------------- */
let CLI_FILTRO = { q: '', regime: 'Tutti', resp: 'Tutti', mandatario: 'Tutti', mostraCessati: false, soloIncompleti: false, soloGravi: false };
/* Mandatario: chi ha il mandato con il cliente (studio o singolo professionista). Campo libero con
   suggerimenti: l'elenco nasce dai valori già usati sui clienti. */
function mandatariEsistenti() {
  return Array.from(new Set((STATE.clienti || []).map(c => (c.mandatario || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

/* Tabella clienti "tipo Excel": una riga per cliente, una colonna per dato, filtro su ogni colonna.
   Colonne scelte e filtri vivono in CLI_TAB (le colonne visibili si ricordano su questo dispositivo). */
const CLI_COLONNE = (() => {
  const co = c => c.contatti || {};
  const sn = v => (v === true || v === 'Sì' || v === 'SI' || v === 'Si') ? 'Sì' : (v === false || v === 'No' ? 'No' : (v || ''));
  const col = (id, label, get, sel, w) => ({ id, label, get, sel: !!sel, w: w || 120 });
  const base = [
    col('ragioneSociale', 'Ragione sociale', c => c.ragioneSociale || '', false, 240),
    col('stato', 'Stato', c => ({ attivo: 'Attivo', cessato: 'Cessato', potenziale: 'Potenziale' }[c.stato || 'attivo'] || c.stato), true, 90),
    col('tipo', 'Tipo', c => labelTipoCliente(c.tipo), true, 200),
    col('codiceFiscale', 'Codice fiscale', c => c.codiceFiscale || '', false, 150),
    col('partitaIva', 'Partita IVA', c => c.partitaIva || '', false, 110),
    col('regimeFiscale', 'Regime fiscale', c => c.regimeFiscale || '', true, 150),
    col('periodicitaIva', 'Periodicità IVA', c => c.periodicitaIva || '', true, 110),
    col('periodicitaIntrastat', 'Intrastat', c => c.periodicitaIntrastat || '', true, 90),
    col('responsabileStudio', 'Responsabile', c => c.responsabileStudio || '', true, 130),
    col('mandatario', 'Mandatario', c => c.mandatario || '', true, 130),
    col('contabilita', 'Contabilità', c => c.contabilita || '', true, 100),
    col('addebitoF24', 'Addebito F24', c => c.addebitoF24 || '', true, 100),
    col('previdenza', 'Previdenza', c => c.previdenza || '', true, 130),
    col('organoControllo', 'Organo di controllo', c => c.organoControllo || '', true, 150),
    col('organoAmministrativo', 'Organo amministrativo', c => c.organoAmministrativo || '', true, 150),
    col('quadroRO', 'Quadro RO', c => { const r = quadroRoCliente(c); return r.nonApplicabile ? '' : (r.si === true ? 'Sì' : (r.si === false ? 'No' : 'Da verificare')); }, true, 110),
    col('pmiInnovativa', 'PMI innovativa', c => sn(c.pmiInnovativa), true, 90),
    col('startupInnovativa', 'Start-up innovativa', c => sn(c.startupInnovativa), true, 100),
    col('haDipendenti', 'Ha dipendenti', c => sn(c.haDipendenti), true, 90),
    col('iscrittoRegistroImprese', 'Iscritto R.I.', c => sn(c.iscrittoRegistroImprese), true, 90),
    col('ateco', 'ATECO', c => (c.atecoCodici || []).join(', '), false, 130),
    col('settore', 'Attività / Settore', c => c.settore || '', false, 180),
    col('email', 'Email', c => co(c).email || '', false, 190),
    col('emailAmministrazione', 'Email amministrazione', c => co(c).emailAmministrazione || '', false, 190),
    col('pec', 'PEC', c => co(c).pec || '', false, 190),
    col('telefono', 'Telefono', c => co(c).telefono || '', false, 110),
    col('indirizzo', 'Indirizzo', c => co(c).indirizzo || '', false, 180),
    col('cap', 'CAP', c => co(c).cap || '', false, 70),
    col('localita', 'Località', c => co(c).localita || '', false, 130),
    col('provincia', 'Prov.', c => co(c).provincia || '', true, 60),
    col('annoIngresso', 'Anno ingresso', c => c.annoIngresso ? String(c.annoIngresso) : '', true, 90),
    col('dataIngresso', 'Data ingresso', c => c.dataIngresso ? fmtData(c.dataIngresso) : '', false, 100),
    col('dataCostituzione', 'Data costituzione', c => c.dataCostituzione ? fmtData(c.dataCostituzione) : '', false, 110),
    col('canaleAcquisizione', 'Canale acquisizione', c => c.canaleAcquisizione || '', true, 140),
    col('tipoRapporto', 'Tipo rapporto', c => c.tipoRapporto || '', true, 150),
    col('fatturazione', 'Fatturazione', c => c.fatturazione || '', true, 110),
    col('preventivoAnnuo', 'Preventivo annuo (€)', c => (c.preventivoAnnuo || c.preventivoAnnuo === 0) && c.preventivoAnnuo !== '' ? String(c.preventivoAnnuo) : '', false, 110),
    col('capitaleSociale', 'Capitale sociale (€)', c => (c.capitaleSociale || c.capitaleSociale === 0) && c.capitaleSociale !== '' ? String(c.capitaleSociale) : '', false, 110),
    col('numeroSedi', 'N. sedi', c => c.numeroSedi ? String(c.numeroSedi) : '', false, 70),
    col('portale', 'Portale avanzato', c => c.pacchettoPortale ? 'Sì' : 'No', true, 100),
    col('onboarding', 'Onboarding %', c => String(percentualeOnboarding(STATE.onboarding[c.id])), false, 90),
    col('mancanti', 'Dati mancanti', c => { const n = campiMancantiCliente(c).length; return n ? String(n) : ''; }, false, 90),
    col('note', 'Note', c => c.note || '', false, 220),
  ];
  Object.keys(FLAG_LABELS).forEach(k => base.push(col('flag_' + k, FLAG_LABELS[k], c => (c.flags || {})[k] ? 'Sì' : 'No', true, 120)));
  return base;
})();
const CLI_COL_DEFAULT = ['ragioneSociale', 'stato', 'tipo', 'codiceFiscale', 'partitaIva', 'regimeFiscale', 'periodicitaIva', 'responsabileStudio', 'mandatario', 'organoControllo', 'email', 'pec', 'telefono', 'localita'];
const CLI_COL_LS = 'studiofy_clienti_colonne_v2'; // v2: il codice fiscale entra tra le colonne predefinite
let CLI_TAB = { visibili: null, filtri: {}, sort: { id: 'ragioneSociale', dir: 1 }, sceltaAperta: false, menuDati: false };
function cliColonneVisibili() {
  if (!CLI_TAB.visibili) {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(CLI_COL_LS) || 'null'); } catch (e) { v = null; }
    CLI_TAB.visibili = Array.isArray(v) && v.length ? v.filter(id => CLI_COLONNE.some(c => c.id === id)) : CLI_COL_DEFAULT.slice();
    if (!CLI_TAB.visibili.includes('ragioneSociale')) CLI_TAB.visibili.unshift('ragioneSociale');
  }
  return CLI_COLONNE.filter(c => CLI_TAB.visibili.includes(c.id));
}
function cliSalvaColonne() { try { localStorage.setItem(CLI_COL_LS, JSON.stringify(CLI_TAB.visibili)); } catch (e) { /* ok */ } }
function cliListaFiltrata() {
  const f = CLI_FILTRO;
  const q = (f.q || '').toLowerCase();
  const filtri = Object.keys(CLI_TAB.filtri).filter(k => CLI_TAB.filtri[k] !== '' && CLI_TAB.filtri[k] != null);
  let lista = STATE.clienti.filter(c => {
    if (!f.mostraCessati && !clienteAttivo(c)) return false;
    if (f.regime !== 'Tutti' && c.regimeFiscale !== f.regime) return false;
    if (f.resp !== 'Tutti' && c.responsabileStudio !== f.resp) return false;
    if (f.mandatario !== 'Tutti' && (c.mandatario || '') !== f.mandatario) return false;
    if (q && !(c.ragioneSociale || '').toLowerCase().includes(q)) return false;
    if (f.soloGravi && livelliMancantiCliente(c).gravi.length === 0) return false;
    if (f.soloIncompleti && campiMancantiCliente(c).length === 0) return false;
    for (const k of filtri) {
      const def = CLI_COLONNE.find(x => x.id === k); if (!def) continue;
      const val = def.get(c) || '';
      const fv = CLI_TAB.filtri[k];
      if (def.sel) { if (fv === '__vuoto__' ? val !== '' : val !== fv) return false; }
      else if (!val.toLowerCase().includes(String(fv).toLowerCase())) return false;
    }
    return true;
  });
  const sdef = CLI_COLONNE.find(x => x.id === CLI_TAB.sort.id) || CLI_COLONNE[0];
  lista.sort((a, b) => {
    const va = sdef.get(a) || '', vb = sdef.get(b) || '';
    if (!va && vb) return 1; if (va && !vb) return -1;
    return va.localeCompare(vb, 'it', { numeric: true, sensitivity: 'base' }) * CLI_TAB.sort.dir
      || (a.ragioneSociale || '').localeCompare(b.ragioneSociale || '');
  });
  return lista;
}
function cliFiltroCella(def) {
  const v = CLI_TAB.filtri[def.id] || '';
  if (!def.sel) return `<input type="text" class="cli-tab-filtro" value="${escapeHtml(v)}" placeholder="filtra…" data-action="cli-col-filtro" data-col="${def.id}">`;
  const vals = Array.from(new Set(STATE.clienti.map(c => def.get(c) || ''))).filter(Boolean).sort((a, b) => a.localeCompare(b, 'it', { numeric: true }));
  const haVuoti = STATE.clienti.some(c => !(def.get(c) || ''));
  return `<select class="cli-tab-filtro" data-action="cli-col-filtro-sel" data-col="${def.id}">
    <option value="">(tutti)</option>${haVuoti ? `<option value="__vuoto__" ${v === '__vuoto__' ? 'selected' : ''}>(vuoto)</option>` : ''}
    ${vals.map(x => `<option value="${escapeHtml(x)}" ${v === x ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('')}</select>`;
}
function cliCsvVistaCorrente() {
  const cols = cliColonneVisibili();
  const esc = s => { s = String(s == null ? '' : s); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const righe = [cols.map(c => esc(c.label)).join(';')];
  cliListaFiltrata().forEach(c => righe.push(cols.map(d => esc(d.get(c))).join(';')));
  return '﻿' + righe.join('\r\n');
}

/* Export Excel delle anagrafiche COMPLETE: tutte le colonne della tabella (anche quelle nascoste) più i dati che stanno solo nella scheda
   (ISA, cessazione, scelte diritto camerale/versamento imposte, deleghe, dati associazione, referenti) e un secondo foglio con soci e cariche.
   Rispetta i filtri della lista (cerca, regime, responsabile, cessati...), non le colonne scelte. */
function cliRigheExportCompleto(lista) {
  const si = v => (v === true || v === 'Sì' || v === 'SI' || v === 'Si') ? 'Sì' : (v === false || v === 'No' ? 'No' : (v || ''));
  const extra = [
    ['Soggetto ISA', c => si(c.soggettoIsa)],
    ['Data cessazione', c => c.dataCessazione ? fmtData(c.dataCessazione) : ''],
    ['Motivo cessazione', c => c.motivoCessazione || ''],
    ['Scelta diritto camerale', c => c.dirittoCameraleScelta || ''],
    ['Scelta versamento imposte', c => c.versamentoImposteScelta || ''],
  ];
  SERVIZI_DELEGA.forEach(s => { extra.push(['Delega ' + s.l, c => ((c.deleghe || {})[s.k] || {}).stato || '']); extra.push(['Scadenza delega ' + s.l, c => { const d = ((c.deleghe || {})[s.k] || {}).scadenza; return d ? fmtData(d) : ''; }]); });
  extra.push(['Associazione: qualifica', c => (c.associazione || {}).qualifica || ''], ['Associazione: personalità giuridica', c => (c.associazione || {}).personalita || ''], ['RUNTS', c => (c.associazione || {}).runts || ''], ['Sezione RUNTS', c => (c.associazione || {}).sezioneRunts || ''], ['Repertorio RUNTS', c => (c.associazione || {}).repertorioRunts || ''], ['RASD', c => (c.associazione || {}).rasd || '']);
  const persona = k => (STATE.soci || []).find(x => x.id === k.socioId) || { nome: '(persona eliminata)' };
  const elenco = (c, cat) => cariche_(c.id, cat).map(k => persona(k).nome + (cat === 'socio' && k.quota != null && k.quota !== '' ? ' ' + k.quota + '%' : '') + (k.ruolo && cat !== 'socio' ? ' (' + k.ruolo + ')' : '')).join('; ');
  extra.push(['Amministratori', c => elenco(c, 'amministratore')], ['Organo di controllo (persone)', c => elenco(c, 'controllo')], ['Soci e quote', c => elenco(c, 'socio')]);
  extra.push(['Referenti collegati', c => (typeof sociDiCliente === 'function' ? sociDiCliente(c.id) : []).map(s => s.nome).join('; ')]);
  extra.push(['Creato il', c => c.creatoIl ? fmtData(c.creatoIl) : '']);
  const colonne = CLI_COLONNE.map(d => [d.label, d.get]).concat(extra);
  const intestazioni = colonne.map(x => x[0]);
  const righe = lista.map(c => colonne.map(x => { const v = x[1](c); return v == null ? '' : v; }));
  const cariche = [['Cliente', 'Categoria', 'Persona', 'Codice fiscale', 'Ruolo', 'Quota %', 'Decorrenza', 'Scadenza', 'In corso', 'Note']];
  lista.forEach(c => ['amministratore', 'controllo', 'socio'].forEach(cat => cariche_(c.id, cat).forEach(k => {
    const p = persona(k);
    cariche.push([c.ragioneSociale || '', (CATEGORIE_CARICA[cat] || {}).titolo || cat, p.nome || '', p.codiceFiscale || '', k.ruolo || '', k.quota != null && k.quota !== '' ? k.quota : '', k.decorrenza ? fmtData(k.decorrenza) : '', k.scadenza ? fmtData(k.scadenza) : '', typeof caricaInCorso === 'function' ? (caricaInCorso(k) ? 'Sì' : 'No') : '', k.note || '']);
  })));
  return { intestazioni, righe, cariche };
}
async function esportaAnagraficheComplete() {
  const lista = cliListaFiltrata();
  if (!lista.length) { toast('Nessun cliente da esportare con i filtri attuali.', true); return; }
  const { intestazioni, righe, cariche } = cliRigheExportCompleto(lista);
  const nome = 'anagrafiche-clienti-' + oggiISO();
  if (typeof XLSX !== 'undefined') {
    try {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([intestazioni].concat(righe));
      ws['!cols'] = intestazioni.map(t => ({ wch: Math.max(12, Math.min(40, String(t).length + 4)) }));
      ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: righe.length, c: intestazioni.length - 1 } }) };
      XLSX.utils.book_append_sheet(wb, ws, 'Anagrafiche');
      if (cariche.length > 1) {
        const wc = XLSX.utils.aoa_to_sheet(cariche);
        wc['!cols'] = [34, 18, 28, 20, 24, 9, 12, 12, 9, 40].map(w => ({ wch: w }));
        XLSX.utils.book_append_sheet(wb, wc, 'Soci e cariche');
      }
      const arr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const ok = await salvaFileScaricabile(nome + '.xlsx', new Blob([arr], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      if (ok) toast(`Esportati ${lista.length} client${lista.length === 1 ? 'e' : 'i'} in Excel.`);
      return;
    } catch (err) { console.error('Export Excel non riuscito, provo il CSV', err); }
  }
  const esc = s => { s = String(s == null ? '' : s); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = '﻿' + [intestazioni].concat(righe).map(r => r.map(esc).join(';')).join('\r\n');
  const ok = await salvaFileScaricabile(nome + '.csv', new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  if (ok) toast('Excel non disponibile in questo momento: esportato in CSV.');
}

function renderClienti() {
  const f = CLI_FILTRO;
  const cols = cliColonneVisibili();
  const lista = cliListaFiltrata();
  const nFiltriCol = Object.keys(CLI_TAB.filtri).filter(k => CLI_TAB.filtri[k] !== '').length;

  const nIncompleti = STATE.clienti.filter(c => campiMancantiCliente(c).length > 0).length;
  const nGravi = STATE.clienti.filter(c => livelliMancantiCliente(c).gravi.length > 0).length;
  const attivi = STATE.clienti.filter(c => clienteAttivo(c)).length;

  const nFiltriAttivi = (f.mostraCessati ? 1 : 0) + (f.soloIncompleti ? 1 : 0) + (f.soloGravi ? 1 : 0);
  const filtriAttivi = nFiltriCol || f.regime !== 'Tutti' || f.resp !== 'Tutti' || f.mandatario !== 'Tutti' || nFiltriAttivi;
  const chip = (azione, on, testo) => `<label class="cli-chip ${on ? 'on' : ''}"><input type="checkbox" data-action="${azione}" ${on ? 'checked' : ''}> ${testo}</label>`;
  const menuDati = CLI_TAB.menuDati ? `<div class="cli-menu-dati">
      <div class="cli-menu-tit">Esporta</div>
      <button class="cli-menu-voce" data-action="cli-esporta-vista">⬇ Vista corrente <span class="helptext">CSV</span></button>
      <button class="cli-menu-voce" data-action="cli-esporta-completo" title="Tutte le colonne e le anagrafiche complete, più soci e cariche">⬇ Anagrafiche complete <span class="helptext">Excel</span></button>
      <div class="cli-menu-tit">Importa</div>
      <button class="cli-menu-voce" data-action="scarica-template-clienti">⬇ Scarica template Excel</button>
      <label class="cli-menu-voce" style="margin:0;cursor:pointer;">⬆ Importa clienti <span class="helptext">Excel/CSV</span><input type="file" accept=".csv,.xlsx,.xls" style="display:none;" data-action="importa-clienti-file"></label>
    </div>` : '';
  const toolbar = `<div class="toolbar cli-toolbar">
    <div class="field grow"><label>Cerca</label><input type="text" placeholder="Nome o ragione sociale..." value="${escapeHtml(f.q)}" data-action="cli-filtro-q"></div>
    <div class="field"><label>&nbsp;</label><button class="btn small" data-action="cli-col-scelta">☰ Colonne (${cols.length})</button></div>
    <div class="field cli-menu-wrap"><label>&nbsp;</label><button class="btn small" data-action="cli-menu-dati">⇅ Importa / Esporta ▾</button>${menuDati}</div>
    <div class="field"><label>&nbsp;</label><button class="btn primary" data-action="nuovo-cliente">+ Nuovo cliente</button></div>
  </div>
  <div class="cli-filtri-bar">
    <span class="helptext">Mostra:</span>
    ${chip('cli-filtro-cessati', f.mostraCessati, 'Cessati e potenziali')}
    ${chip('cli-filtro-incompleti', f.soloIncompleti, 'Dati mancanti')}
    ${chip('cli-filtro-gravi', f.soloGravi, 'Solo importanti')}
    <button class="btn small" data-action="cli-col-reset" ${filtriAttivi ? '' : 'disabled'}>✕ Azzera filtri${nFiltriCol ? ' (' + nFiltriCol + ')' : ''}</button>
  </div>`;

  const sceltaColonne = CLI_TAB.sceltaAperta ? `<div class="card" style="margin-bottom:10px;">
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;"><strong style="margin-right:4px;">Colonne visibili</strong>
      <button class="btn small" data-action="cli-col-default">Predefinite</button><button class="btn small" data-action="cli-col-tutte">Seleziona tutte</button><button class="btn small" data-action="cli-col-nessuna" title="Lascia solo il nome del cliente, che resta sempre visibile">Togli tutte</button><button class="btn small" data-action="cli-col-scelta">Chiudi</button></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:4px 14px;">
      ${CLI_COLONNE.map(c => `<label class="checkline"><input type="checkbox" data-action="cli-col-toggle" data-col="${c.id}" ${CLI_TAB.visibili.includes(c.id)?'checked':''} ${c.id==='ragioneSociale'?'disabled':''}> ${escapeHtml(c.label)}</label>`).join('')}
    </div></div>` : '';

  const bannerIncompleti = nIncompleti ? `<div class="card" style="border-left:4px solid ${nGravi ? 'var(--rosso)' : 'var(--giallo)'};padding:10px 14px;margin-bottom:10px;">${nGravi ? '⚠' : 'ℹ'} <strong>${nIncompleti} client${nIncompleti===1?'e':'i'} con dati da completare</strong>${nGravi ? ` (${nGravi} con dati importanti)` : ''}. Usa «Solo con dati mancanti» o la colonna «Dati mancanti».</div>` : '';
  const header = bannerIncompleti + `<div class="section-title">Clienti <span class="cnt">${attivi} attivi · ${lista.length} mostrati</span></div>`;

  const frecc = id => CLI_TAB.sort.id === id ? (CLI_TAB.sort.dir === 1 ? ' ▲' : ' ▼') : '';
  const thead = `<thead><tr>${cols.map(d => `<th class="cli-th ${d.id==='ragioneSociale'?'cli-sticky':''}" style="min-width:${d.w}px;cursor:pointer;" data-action="cli-col-sort" data-col="${d.id}" title="Ordina">${escapeHtml(d.label)}${frecc(d.id)}</th>`).join('')}<th></th></tr>
    <tr class="cli-filtri">${cols.map(d => `<th class="${d.id==='ragioneSociale'?'cli-sticky':''}">${cliFiltroCella(d)}</th>`).join('')}<th></th></tr></thead>`;

  const pag = paginaLista('clienti', lista, 200);
  const righe = pag.pagina.map(c => `<tr class="cli-tr" data-action="apri-cliente" data-id="${c.id}" style="cursor:pointer;">
    ${cols.map(d => {
      const v = d.get(c) || '';
      if (d.id === 'ragioneSociale') return `<td class="cli-sticky"><strong>${escapeHtml(v)}</strong>${c.stato==='cessato'?' <span class="badge cessato">CESSATO</span>':''}${c.stato==='potenziale'?' <span class="badge info">POTENZIALE</span>':''}</td>`;
      return `<td title="${escapeHtml(v)}">${v ? escapeHtml(v.length > 60 ? v.slice(0, 58) + '…' : v) : '<span class="helptext">—</span>'}</td>`;
    }).join('')}
    <td><button class="btn small" data-action="modifica-cliente" data-id="${c.id}">Modifica</button></td></tr>`).join('');

  const tabella = lista.length === 0
    ? `<div class="card"><div class="empty"><div class="big">Nessun cliente trovato</div>Prova a cambiare i filtri, oppure aggiungi un nuovo cliente.</div></div>`
    : `<div class="cli-tab-wrap"><table class="compact cli-tab">${thead}<tbody>${righe}</tbody></table></div>${controlliPaginazione(pag)}`;
  // con zero risultati l'intestazione coi filtri deve restare raggiungibile per poterli togliere
  return toolbar + sceltaColonne + header + (lista.length === 0 ? `<div class="cli-tab-wrap"><table class="compact cli-tab">${thead}</table></div>` : '') + tabella;
}

/* -------------------- RENDER: RUBRICA (task #135) --------------------
   Vista dedicata di sola consultazione: non ha un proprio STATE, legge i contatti già presenti
   su STATE.clienti.contatti (email, email amministrazione, PEC, telefono, indirizzo) - lo scopo è
   trovare in fretta un recapito senza aprire la scheda cliente, non duplicare l'anagrafica. */
let RUBRICA_FILTRO = { q: '' };

function renderRubrica() {
  const q = (RUBRICA_FILTRO.q || '').trim().toLowerCase();
  let lista = STATE.clienti.filter(c => clienteAttivo(c)).slice().sort((a,b) => a.ragioneSociale.localeCompare(b.ragioneSociale));
  if (q) {
    lista = lista.filter(c => {
      const co = c.contatti || {};
      const testo = [c.ragioneSociale, co.email, co.emailAmministrazione, co.pec, co.telefono, co.localita, c.responsabileStudio].filter(Boolean).join(' ').toLowerCase();
      return testo.includes(q);
    });
  }

  const toolbar = `<div class="toolbar">
    <div class="field grow"><label>Cerca</label><input type="text" placeholder="Nome, email, telefono, città..." value="${escapeHtml(RUBRICA_FILTRO.q)}" data-action="rubrica-filtro-q"></div>
  </div>`;

  const header = `<div class="section-title">Rubrica <span class="cnt">${lista.length} contatti</span></div>`;

  if (lista.length === 0) {
    return toolbar + `<div class="card"><div class="empty"><div class="big">Nessun contatto trovato</div>${STATE.clienti.length===0 ? 'Aggiungi prima qualche cliente in Anagrafiche.' : 'Prova a cambiare la ricerca.'}</div></div>`;
  }

  const pag = paginaLista('rubrica', lista);
  const righe = pag.pagina.map(c => {
    const co = c.contatti || {};
    const recapiti = [
      co.email ? `<a href="mailto:${escapeHtml(co.email)}" title="Email">✉ ${escapeHtml(co.email)}</a>` : '',
      co.emailAmministrazione ? `<a href="mailto:${escapeHtml(co.emailAmministrazione)}" title="Email amministrazione">✉ ${escapeHtml(co.emailAmministrazione)} <span class="helptext" style="display:inline;">(amm.)</span></a>` : '',
      co.pec ? `<a href="mailto:${escapeHtml(co.pec)}" title="PEC">✉ ${escapeHtml(co.pec)} <span class="helptext" style="display:inline;">(PEC)</span></a>` : '',
      co.telefono ? `<a href="tel:${escapeHtml(co.telefono)}" title="Telefono">☎ ${escapeHtml(co.telefono)}</a>` : '',
    ].filter(Boolean).join('<br>');
    const copiaTesto = [co.email, co.telefono].filter(Boolean).join(' · ');
    return `<div class="client-row" style="cursor:default;">
      <div>
        <div class="name" style="cursor:pointer;" data-action="apri-cliente" data-id="${c.id}">${escapeHtml(c.ragioneSociale)}</div>
        <div class="meta">${escapeHtml(co.localita || '—')}${c.responsabileStudio ? ' · Resp. ' + escapeHtml(c.responsabileStudio) : ''}</div>
      </div>
      <div class="right" style="align-items:flex-start;">
        <div style="font-size:13px;line-height:1.7;text-align:right;">${recapiti || '<span class="helptext">Nessun recapito in anagrafica</span>'}</div>
        <div style="display:flex;gap:8px;">
          ${copiaTesto ? `<button class="btn small ghost" data-action="rubrica-copia" data-testo="${escapeHtml(copiaTesto)}">Copia</button>` : ''}
          <button class="btn small" data-action="modifica-cliente" data-id="${c.id}">✎ Modifica</button>
        </div>
      </div>
    </div>`;
  }).join('');

  return toolbar + header + righe + controlliPaginazione(pag);
}

/* -------------------- RENDER: SCHEDA CLIENTE (vista 360°) --------------------
   Il punto di questa pagina: invece di dover girare tra Scadenze, Task, Comunicazioni,
   Contabilità e Bilanci per capire "a che punto siamo con questo cliente", tutto quello
   che lo riguarda è qui in un colpo d'occhio, con collegamenti rapidi alle viste complete
   già filtrate su di lui. */
let SCHEDA_CLIENTE = null;
let SCHEDA_INFO_TAB = 'fiscale';

/* Schermata iniziale della Scheda cliente: si sceglie il cliente (ricerca + elenco) invece di aprire il primo in ordine alfabetico. */
let SCHEDA_RICERCA = '';
function renderSchedaClienteIniziale(tutti) {
  const q = SCHEDA_RICERCA.trim().toLowerCase();
  const att = tutti.filter(c => clienteAttivo(c));
  const lista = (q ? tutti.filter(c => [c.ragioneSociale, c.partitaIva, c.codiceFiscale].filter(Boolean).join(' ').toLowerCase().includes(q)) : att);
  return `<div class="card" style="max-width:760px;margin:0 auto;">
    <div class="section-title" style="margin-top:0;">Scheda cliente</div>
    <div class="field"><input type="text" id="schedaRicerca" placeholder="Cerca cliente..." value="${escapeHtml(SCHEDA_RICERCA)}" data-action="schcli-ricerca" autofocus></div>
    <div style="margin-top:10px;max-height:60vh;overflow:auto;padding:3px 3px 0;">
      ${lista.length ? lista.map(c => `<div class="client-row" data-action="schcli-scegli" data-id="${c.id}"><div><div class="name">${escapeHtml(c.ragioneSociale)}${c.stato==='cessato'?' <span class="badge cessato">CESSATO</span>':''}${c.stato==='potenziale'?' <span class="badge info">POTENZIALE</span>':''}</div><div class="meta">${escapeHtml(labelTipoCliente(c.tipo))}${c.partitaIva?' · P.IVA '+escapeHtml(c.partitaIva):''}</div></div></div>`).join('') : '<div class="empty">Nessun cliente trovato</div>'}
    </div></div>`;
}

function renderSchedaCliente() {
  if (VIEW_PARAMS.clienteId) { SCHEDA_CLIENTE = VIEW_PARAMS.clienteId; VIEW_PARAMS = {}; }
  const tutti = STATE.clienti.slice().sort((a,b)=>a.ragioneSociale.localeCompare(b.ragioneSociale));
  if (tutti.length === 0) return `<div class="card"><div class="empty"><div class="big">Nessun cliente in anagrafica</div>Aggiungi il primo cliente per vedere qui la sua scheda completa.</div></div>`;
  if (SCHEDA_CLIENTE && !tutti.find(c=>c.id===SCHEDA_CLIENTE)) SCHEDA_CLIENTE = null;
  if (!SCHEDA_CLIENTE) return renderSchedaClienteIniziale(tutti);
  const cliente = clienteById(SCHEDA_CLIENTE);

  const toolbar = `<div class="toolbar">
    <div class="field grow"><label>Cliente</label><select data-action="schcli-seleziona-cliente">
      ${tutti.map(c=>`<option value="${c.id}" ${c.id===SCHEDA_CLIENTE?'selected':''}>${escapeHtml(c.ragioneSociale)}${c.stato==='cessato'?' (cessato)':''}</option>`).join('')}
    </select></div>
    <div class="field"><label>&nbsp;</label><button class="btn small" data-action="schcli-elenco">☰ Elenco clienti</button></div>
    <div class="field"><label>&nbsp;</label><button class="btn small" data-action="modifica-cliente" data-id="${cliente.id}">✎ Modifica anagrafica</button></div>
  </div>`;

  const contatti = cliente.contatti || {};
  const header = `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;">
      <div>
        <div style="font-size:19px;font-weight:800;">${escapeHtml(cliente.ragioneSociale)} ${cliente.stato==='cessato'?'<span class="badge cessato">CESSATO</span>':''}${cliente.stato==='potenziale'?'<span class="badge info">POTENZIALE</span>':''}${contabilitaDaTerzi(cliente)?' <span class="badge" title="Contabilità tenuta da terzi">contab. terzi</span>':''}</div>
        ${(() => { const l = livelliMancantiCliente(cliente); if (!l.gravi.length && !l.leggeri.length) return ''; const g = l.gravi.length > 0; return `<div style="margin-top:6px;padding:8px 10px;border-left:4px solid ${g?'var(--rosso)':'var(--giallo)'};background:${g?'var(--rosso-bg)':'var(--giallo-bg)'};border-radius:6px;font-size:13px;">${g?'⚠':'ℹ'} <strong>Anagrafica da completare</strong>${l.gravi.length ? ` — importanti: <strong>${l.gravi.map(escapeHtml).join(', ')}</strong>` : ''}${l.leggeri.length ? ` — utili: ${l.leggeri.map(escapeHtml).join(', ')}` : ''}. <button class="btn small" data-action="modifica-cliente" data-id="${cliente.id}">Completa ora</button></div>`; })()}
        ${(() => { const nv = STATE.f24.filter(f => f.clienteId === cliente.id && f.ritardoVersamento && statoF24(f) !== 'Pagato'); if (!nv.length) return ''; const tot = nv.reduce((x, f) => x + Math.max(0, (Number(f.importo) || 0) - (Number(f.importoPagato) || 0)), 0); return `<div style="margin-top:6px;padding:8px 10px;border-radius:8px;background:#FBE0CC;color:#B4531A;font-size:12.5px;"><b>⚠ ${nv.length} versament${nv.length === 1 ? 'o' : 'i'} in ritardo</b> (F24 da pagare${tot > 0 ? ': ' + fmtEuro(tot) : ''}): ${nv.map(f => escapeHtml(f.descrizione || 'F24')).join(' · ')}</div>`; })()}
        ${cliente.stato==='cessato' ? `<div class="helptext" style="margin-top:2px;color:var(--rosso);">Cessato${cliente.dataCessazione?' il '+fmtData(cliente.dataCessazione):''}${cliente.motivoCessazione?' · '+escapeHtml(cliente.motivoCessazione):''}</div>` : ''}
        ${(() => { const ce = annualiCedutiCliente(cliente.id); const aperti = derivati().annuali.filter(a => a.clienteId === cliente.id && !a.completato); return cliente.stato==='cessato' ? `<div class="helptext" style="margin-top:2px;">${ce.length ? 'Ceduti al nuovo commercialista: ' + ce.map(x => escapeHtml(x.nome) + ' ' + x.anno).join(', ') : 'Nessun adempimento ceduto'}${aperti.length ? ' · <strong>Ancora in carico allo studio:</strong> ' + aperti.map(a => escapeHtml(a.tipoNome)).join(', ') : ''}</div>` : ''; })()}
        <div style="margin-top:6px;">${cliente.stato==='cessato' ? `<button class="btn small" data-action="riattiva-cliente" data-id="${cliente.id}">Riattiva cliente</button>` : (cliente.stato==='attivo' ? `<button class="btn small" data-action="cessa-cliente-apri" data-id="${cliente.id}">Cessa cliente…</button>` : '')} ${cliente.stato==='attivo' ? `<button class="btn small" data-action="report-mensile-apri" data-cliente="${cliente.id}">Report mensile…</button>` : ''}</div>
      </div>
      <div style="display:flex;gap:22px;">
        <div style="text-align:right;">
          <div class="helptext">Onboarding</div>
          <div style="font-weight:800;font-size:20px;">${percentualeOnboarding(STATE.onboarding[cliente.id])}%</div>
          <button class="btn small" style="margin-top:6px;" data-action="schcli-apri-onboarding" data-cliente="${cliente.id}">Vai →</button>
        </div>
        <div style="text-align:right;">
          <div class="helptext">Antiriciclaggio</div>
          <div style="font-weight:800;font-size:20px;">${percentualeAntiriciclaggio(STATE.antiriciclaggio[cliente.id])}%</div>
          <button class="btn small" style="margin-top:6px;" data-action="schcli-apri-aml" data-cliente="${cliente.id}">Vai →</button>
        </div>
      </div>
    </div>
    ${(() => {
      const v = (x, vuotoGrave) => (x === undefined || x === null || x === '') ? `<span class="sd-v vuoto${vuotoGrave ? ' grave' : ''}">${vuotoGrave ? 'da indicare' : '—'}</span>` : `<span class="sd-v">${x}</span>`;
      const cella = (l, x, g) => `<div class="sd"><span class="sd-l">${l}</span>${v(x, g)}</div>`;
      const yn = (x) => x === 'SI' ? 'Sì' : (x === 'NO' ? 'No' : '');
      const societa = TIPI_SOCIETA.includes(cliente.tipo);
      const persona = ['persona_fisica', 'ditta_individuale'].includes(cliente.tipo);
      const regSenzaIva = ['Forfettario', 'Minimi'].includes(cliente.regimeFiscale);
      const ateco = (cliente.atecoCodici || []).map(a => escapeHtml(a)).join(', ');
      const grp = (titolo, celle) => `<div class="sd-gruppo"><div class="sd-titolo">${titolo}</div><div class="sd-griglia">${celle.join('')}</div></div>`;
      const a = datiAssociazione(cliente), d = datiDeleghe(cliente);
      const tabs = [];
      tabs.push({ k: 'fiscale', l: 'Dati fiscali', html:
        grp('Identificazione', [
          cella('Tipo', escapeHtml(labelTipoCliente(cliente.tipo))),
          cella('Partita IVA', escapeHtml(cliente.partitaIva || '')),
          cella('Codice fiscale', escapeHtml(cliente.codiceFiscale || '')),
          cella('Inizio attività', cliente.dataInizioAttivita ? fmtData(cliente.dataInizioAttivita) : ''),
          cella('ATECO', ateco),
          cella('Settore', escapeHtml(cliente.settore || '')),
        ])
        + grp('Regime e adempimenti', [
          cella('Regime fiscale', escapeHtml(cliente.regimeFiscale || ''), true),
          regSenzaIva ? cella('IVA', 'Non applicabile (' + escapeHtml(cliente.regimeFiscale.toLowerCase()) + ')') : cella('Periodicità IVA', escapeHtml(cliente.periodicitaIva || ''), !['Ente non commerciale', 'Forfettario L.398/91'].includes(cliente.regimeFiscale)),
          cella('Dipendenti', yn(cliente.haDipendenti)),
        ].concat(persona ? [cella('Previdenza', escapeHtml(cliente.previdenza || ''))] : [])
         .concat(regSenzaIva ? [] : [cella('Soggetto a ISA', yn(cliente.soggettoIsa))]))
        + (societa ? grp('Società', [
          cella('PMI innovativa', yn(cliente.pmiInnovativa), !cliente.pmiInnovativa),
          cella('Start-up innovativa', yn(cliente.startupInnovativa), !cliente.startupInnovativa),
          cella('Data di costituzione', cliente.dataCostituzione ? fmtData(cliente.dataCostituzione) : ''),
          cella('Organo di controllo', escapeHtml(cliente.organoControllo || ''), !cliente.organoControllo),
        ]) : '') });
      if (cliente.tipo === 'associazione') tabs.push({ k: 'associazione', l: 'Associazione', html: grp('Iscrizioni e qualifica', [
          cella('Qualifica', escapeHtml(a.qualifica || '')),
          cella('Personalità giuridica', escapeHtml(a.personalita || ''), !a.personalita),
          cella('Iscrizione RUNTS', escapeHtml(a.runts || ''), !a.runts),
          cella('Sezione RUNTS', escapeHtml(a.sezioneRunts || '')),
          cella('N. repertorio RUNTS', escapeHtml(a.repertorioRunts || '')),
          cella('Registro sportivo (RASD)', escapeHtml(a.rasd || '')),
        ].concat(a.daFare ? [`<div class="sd" style="grid-column:1/-1;"><span class="sd-l">Cosa fare adesso</span><span class="sd-v" style="white-space:pre-wrap;">${escapeHtml(a.daFare)}</span></div>`] : [])) });
      tabs.push({ k: 'studio', l: 'Nello studio', html: grp('Gestione', [
          cella('Responsabile', escapeHtml(cliente.responsabileStudio || ''), true),
          cella('Cliente dal', cliente.annoIngresso ? String(cliente.annoIngresso) : ''),
          cella('Contabilità', escapeHtml(({ INTERNA: 'Tenuta dallo studio', ESTERNA: 'Da terzi' })[cliente.contabilita] || cliente.contabilita || ''), true),
          cella('Addebito F24', escapeHtml(({ NOI: 'Studio', CLIENTE: 'Cliente', 'NOI/CLIENTE': 'Studio o cliente' })[cliente.addebitoF24] || cliente.addebitoF24 || '')),
        ]) });
      tabs.push({ k: 'contatti', l: 'Contatti', html: grp('Recapiti', [
          cella('Email', contatti.email ? `<a href="mailto:${escapeHtml(contatti.email)}">${escapeHtml(contatti.email)}</a>` : ''),
          cella('Telefono', escapeHtml(contatti.telefono || '')),
          cella('PEC', escapeHtml(contatti.pec || '')),
          cella('Indirizzo', escapeHtml([contatti.indirizzo, [contatti.cap, contatti.localita].filter(Boolean).join(' '), contatti.provincia ? '(' + contatti.provincia + ')' : ''].filter(Boolean).join(' · ') || '')),
        ]) });
      tabs.push({ k: 'deleghe', l: 'Deleghe online', html: grp('Deleghe ai servizi online', SERVIZI_DELEGA.map(s => {
          const x = d[s.k], scad = x.scadenza ? ' · scade ' + fmtData(x.scadenza) : '';
          return cella('Delega ' + s.l, x.stato ? escapeHtml(x.stato + scad) : '', s.k === 'runts' && cliente.tipo === 'associazione' && a.runts === 'Iscritta' && !x.stato);
        })) });
      if (!tabs.some(x => x.k === SCHEDA_INFO_TAB)) SCHEDA_INFO_TAB = tabs[0].k;
      const chip = (txt, grave) => `<span class="info-chip${grave ? ' grave' : ''}">${txt}</span>`;
      const chips = [
        chip(escapeHtml(labelTipoCliente(cliente.tipo).replace(/ \(.*\)$/, ''))),
        chip(cliente.regimeFiscale ? escapeHtml(cliente.regimeFiscale) : 'Regime da indicare', !cliente.regimeFiscale),
      ].concat(regSenzaIva ? [] : (cliente.periodicitaIva && cliente.periodicitaIva !== 'N.A.' ? [chip('IVA ' + escapeHtml(cliente.periodicitaIva.toLowerCase()))] : []))
       .concat([chip('👤 ' + (cliente.responsabileStudio ? escapeHtml(cliente.responsabileStudio) : 'Responsabile da indicare'), !cliente.responsabileStudio)]);
      return `<div class="info-wrap">
        <div class="info-chips">${chips.join('')}</div>
        <div class="info-tabs">${tabs.map(x => `<button type="button" class="${x.k === SCHEDA_INFO_TAB ? 'on' : ''}" data-action="schcli-info-tab" data-tab="${x.k}">${x.l}${x.html.includes('vuoto grave') ? '<span class="pt"></span>' : ''}</button>`).join('')}</div>
        ${tabs.map(x => `<div class="info-pane scheda-dati${x.k === SCHEDA_INFO_TAB ? ' on' : ''}" data-pane="${x.k}">${x.html}</div>`).join('')}
      </div>`;
    })()}
  </div>`;

  const { tutteScadenze, annuali } = derivati();
  const scadenzeCliente = tutteScadenze.filter(s => s.clienteId === cliente.id);
  const { scaduti, inScadenza, futuri, completati } = classificaScadenze(scadenzeCliente, oggiISO());
  const kpiScadenze = `<div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);">
    <div class="kpi scaduti" data-action="schcli-apri-scadenze" data-cliente="${cliente.id}" data-filtro="scaduti"><div class="n">${scaduti.length}</div><div class="l">SCADUTI</div></div>
    <div class="kpi inscadenza" data-action="schcli-apri-scadenze" data-cliente="${cliente.id}" data-filtro="inscadenza"><div class="n">${inScadenza.length}</div><div class="l">IN SCADENZA</div></div>
    <div class="kpi futuri" data-action="schcli-apri-scadenze" data-cliente="${cliente.id}" data-filtro="futuri"><div class="n">${futuri.length}</div><div class="l">FUTURI</div></div>
    <div class="kpi completati" data-action="schcli-apri-scadenze" data-cliente="${cliente.id}" data-filtro="completati"><div class="n">${completati.length}</div><div class="l">COMPLETATI</div></div>
  </div>`;
  const prossime = scaduti.concat(inScadenza).concat(futuri).sort((a,b)=>a.data.localeCompare(b.data)).slice(0,5);
  const rigaScadenzaCliente = (s) => {
    const d = deltaLabel(s.data);
    return `<tr><td>${fmtDataBreve(s.data)}</td><td>${escapeHtml(s.nome)}</td><td><span class="pill-delta ${d.cls}">${d.txt}</span></td><td><span class="badge ${statoBadgeClass(s.stato)}">${escapeHtml(s.stato)}</span></td></tr>`;
  };
  const sezScadenze = `<div class="card">
    <div class="section-title">Scadenze <span class="cnt">${scadenzeCliente.length} totali</span></div>
    ${kpiScadenze}
    ${prossime.length ? `<table style="margin-top:12px;"><thead><tr><th>Data</th><th>Adempimento</th><th>Tra</th><th>Stato</th></tr></thead><tbody>${prossime.map(rigaScadenzaCliente).join('')}</tbody></table>` : '<div class="empty" style="margin-top:8px;">Nessuna scadenza aperta per questo cliente.</div>'}
    <div style="margin-top:10px;"><button class="btn small" data-action="schcli-apri-scadenze" data-cliente="${cliente.id}" data-filtro="tutti">Vedi tutte le scadenze →</button> <button class="btn small" data-action="vademecum-modal" data-cliente="${cliente.id}" title="Mini guida annuale con tutte le scadenze e gli adempimenti del cliente, costruita sul suo profilo (utile per i nuovi clienti)">📘 Vademecum annuale (stampa)</button></div>
  </div>`;

  const annualiCliente = annuali.filter(a => a.clienteId === cliente.id);
  const annualiIncompleti = annualiCliente.filter(a => !a.completato);
  const sezAnnuali = annualiCliente.length === 0 ? '' : `<div class="card">
    <div class="section-title">Adempimenti annuali <span class="cnt">${annualiIncompleti.length} da completare</span></div>
    ${annualiIncompleti.length ? annualiIncompleti.map(a => `
      <div style="display:flex;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid var(--border);">
        <div style="flex:1;font-weight:600;font-size:13px;">${escapeHtml(a.tipoNome)}</div>
        <div style="width:120px;"><div class="progress"><div style="width:${a.percentuale}%"></div></div></div>
        <div style="width:38px;text-align:right;font-weight:700;font-size:12.5px;">${a.percentuale}%</div>
      </div>`).join('') : '<div class="empty">Tutto completato per quest\'anno.</div>'}
    <div style="margin-top:10px;"><button class="btn small" data-action="nav" data-nav="annuali">Vai agli adempimenti annuali →</button></div>
  </div>`;

  const taskCliente = STATE.taskTeam.filter(t => t.clienteId === cliente.id);
  const taskAperti = taskCliente.filter(t => t.stato !== 'Fatto').sort((a,b)=>(a.scadenza||'9999').localeCompare(b.scadenza||'9999'));
  const sezTask = `<div class="card">
    <div class="section-title">Task team <span class="cnt">${taskAperti.length} aperti</span></div>
    ${taskAperti.length ? taskAperti.slice(0,5).map(t => `
      <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border);cursor:pointer;" data-action="apri-dettaglio-task-team" data-id="${t.id}">
        <div style="flex:1;">
          <div style="font-weight:600;font-size:13px;">${escapeHtml(t.titolo)} ${taskInRitardo(t)?'<span class="pill-delta scaduto">In ritardo</span>':''}</div>
          <div class="helptext">${escapeHtml(t.assegnatoA)}${t.scadenza?' · '+fmtDataBreve(t.scadenza):''}</div>
        </div>
      </div>`).join('') : '<div class="empty">Nessun task aperto per questo cliente.</div>'}
    <div style="margin-top:10px;display:flex;gap:10px;">
      <button class="btn small primary" data-action="nuovo-task-team" data-cliente="${cliente.id}">+ Nuovo task</button>
      <button class="btn small" data-action="schcli-apri-task" data-cliente="${cliente.id}">Vedi tutti →</button>
    </div>
  </div>`;

  const comCliente = STATE.comunicazioni.filter(c => c.clienteId === cliente.id).sort((a,b)=>(b.data||'').localeCompare(a.data||'') || (b.creataIl||'').localeCompare(a.creataIl||''));
  const sezCom = `<div class="card">
    <div class="section-title">Comunicazioni <span class="cnt">${comCliente.length} totali</span></div>
    ${comCliente.length ? comCliente.slice(0,3).map(c => `
      <div style="padding:8px 0;border-bottom:1px solid var(--border);">
        <div style="font-weight:600;font-size:13px;">${escapeHtml(c.oggetto)}</div>
        <div class="helptext">${fmtDataBreve(c.data)} · <span class="badge info">${escapeHtml(categoriaComunicazione(c))}</span> · ${escapeHtml(c.stato)}</div>
      </div>`).join('') : '<div class="empty">Nessuna comunicazione ancora inviata a questo cliente.</div>'}
    <div style="margin-top:10px;display:flex;gap:10px;">
      <button class="btn small primary" data-action="nuova-comunicazione" data-cliente="${cliente.id}">+ Nuova comunicazione</button>
      <button class="btn small" data-action="schcli-apri-comunicazioni" data-cliente="${cliente.id}">Vedi tutte →</button>
    </div>
  </div>`;

  const statoContab = statoAggiornamentoDocumenti(cliente.id);
  // Task #176: tab sospeso di default - niente scorciatoia verso una sezione che
  // operatorePuoVedere() bloccherebbe comunque. I dati (statoAggiornamentoDocumenti) restano
  // intatti e la card torna a comparire da sola se/quando si riattiva da Impostazioni › Sviluppatore.
  const sezContab = STATE.meta.contabilitaAttiva ? `<div class="card">
    <div class="section-title">Contabilità</div>
    ${statoContab.length ? `<div class="kpi-grid" style="grid-template-columns:repeat(auto-fill, minmax(160px,1fr));">
      ${statoContab.map(s => `<div class="kpi completati"><div class="n" style="font-size:14px;">${escapeHtml(s.data)}</div><div class="l">${escapeHtml(s.etichetta)}</div></div>`).join('')}
    </div>` : '<div class="empty">Nessun documento contabile ancora registrato per questo cliente.</div>'}
    <div style="margin-top:10px;"><button class="btn small" data-action="schcli-apri-contabilita" data-cliente="${cliente.id}">Apri Contabilità →</button></div>
  </div>` : '';

  const anniBil = anniBilancioCliente(cliente.id);
  let sezBilanci;
  if (anniBil.length === 0) {
    sezBilanci = `<div class="card"><div class="section-title">Bilanci & KPI</div><div class="empty">Nessun bilancio caricato per questo cliente.</div>
      <div style="margin-top:10px;"><button class="btn small" data-action="schcli-apri-bilanci" data-cliente="${cliente.id}">Apri Bilanci & KPI →</button></div>
    </div>`;
  } else {
    const ultimoAnno = anniBil[anniBil.length-1];
    const d = calcolaDerivatiBilancio(STATE.bilanci[cliente.id][ultimoAnno]);
    sezBilanci = `<div class="card">
      <div class="section-title">Bilanci & KPI <span class="cnt">${escapeHtml(etichettaEstesaBilancio(ultimoAnno))}</span></div>
      <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);">
        <div class="kpi completati"><div class="n" style="font-size:18px;">${fmtEuro(d.ricavi)}</div><div class="l">Ricavi</div></div>
        <div class="kpi completati"><div class="n" style="font-size:18px;">${fmtPct(d.roe)}</div><div class="l">ROE</div></div>
        <div class="kpi completati"><div class="n" style="font-size:18px;">${fmtPct(d.roi)}</div><div class="l">ROI</div></div>
        <div class="kpi completati"><div class="n" style="font-size:18px;">${fmtPct(d.ebitdaMargin)}</div><div class="l">EBITDA margin</div></div>
      </div>
      <div style="margin-top:10px;"><button class="btn small" data-action="schcli-apri-bilanci" data-cliente="${cliente.id}">Apri Bilanci & KPI →</button></div>
    </div>`;
  }

  const docCliente = STATE.documenti.filter(d => d.clienteId === cliente.id);
  const docScaduti = docCliente.filter(d => d.dataScadenza && giorniTra(oggiISO(), d.dataScadenza) < 0).length;
  const docInScadenza = docCliente.filter(d => d.dataScadenza && giorniTra(oggiISO(), d.dataScadenza) >= 0 && giorniTra(oggiISO(), d.dataScadenza) <= 30).length;
  const sezDoc = `<div class="card">
    <div class="section-title">Documenti <span class="cnt">${docCliente.length} totali</span></div>
    ${docCliente.length ? `<div class="helptext">${docScaduti} scaduti · ${docInScadenza} in scadenza nei prossimi 30 giorni</div>` : '<div class="empty">Nessun documento tracciato per questo cliente.</div>'}
    <div style="margin-top:10px;display:flex;gap:10px;">
      <button class="btn small" data-action="schcli-apri-documenti" data-cliente="${cliente.id}">Apri Documenti →</button>
      <button class="btn small" data-action="schcli-apri-portale" data-cliente="${cliente.id}">Anteprima Portale cliente →</button>
    </div>
  </div>`;


  /* Organi sociali: amministratori/CdA, organo di controllo/revisore, soci con quote. */
  const sezOrgani = (() => {
    if (!TIPI_CON_ORGANI_SOCIALI.includes(cliente.tipo)) return '';
    const persona = (k) => (STATE.soci || []).find(x => x.id === k.socioId) || { nome: '(persona eliminata)' };
    const blocco = (cat) => {
      if (cat === 'socio' && !TIPI_CON_QUOTE_SOCI.includes(cliente.tipo)) return '';
      const lista = cariche_(cliente.id, cat).sort((a, b) => (b.quota || 0) - (a.quota || 0));
      const righe = lista.map(k => `<div style="display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--border);cursor:pointer;${caricaInCorso(k) ? '' : 'opacity:.55;'}" data-action="modifica-carica" data-id="${k.id}">
        <div style="flex:1;"><div style="font-weight:600;font-size:13px;">${escapeHtml(persona(k).nome)}${persona(k).codiceFiscale ? ' <span class="helptext">' + escapeHtml(persona(k).codiceFiscale) + '</span>' : ''}</div>
        <div class="helptext">${escapeHtml(k.ruolo || '')}${cat === 'socio' && k.quota != null && k.quota !== '' ? ' · ' + k.quota + '%' : ''}${k.decorrenza ? ' · dal ' + fmtData(k.decorrenza) : ''}${k.scadenza ? ' · fino al ' + fmtData(k.scadenza) + (caricaInCorso(k) ? '' : ' (scaduta)') : ''}${k.note ? ' · ' + escapeHtml(k.note) : ''}</div></div></div>`).join('');
      const tot = cat === 'socio' && lista.length ? (() => { const t = quotaTotaleSoci(cliente.id); return `<div class="helptext" style="margin-top:4px;font-weight:700;color:${Math.abs(t - 100) <= 0.01 ? 'var(--verde)' : 'var(--rosso)'};">Totale quote: ${t}%${Math.abs(t - 100) <= 0.01 ? '' : ' (dovrebbe essere 100%)'}</div>`; })() : '';
      return `<div style="margin-top:10px;"><div style="font-size:12px;font-weight:700;color:var(--text-mut);text-transform:uppercase;">${CATEGORIE_CARICA[cat].titolo}</div>
        ${righe || '<div class="empty" style="padding:6px 0;">Nessuno inserito.</div>'}${tot}
        <div style="margin-top:6px;"><button class="btn small" data-action="nuova-carica" data-cliente="${cliente.id}" data-categoria="${cat}">+ Aggiungi</button></div></div>`;
    };
    const ro = quadroRoCliente(cliente);
    const badgeRo = ro.nonApplicabile ? '' : (ro.si === true ? `<span class="badge stato-errore" title="${escapeHtml(ro.motivi.join(', '))}">Quadro RO: da compilare</span>` : (ro.si === false ? '<span class="badge stato-inviato-telematicamente">Quadro RO: non serve</span>' : '<span class="badge stato-da-fare" title="Indica organo amministrativo e organo di controllo per deciderlo">Quadro RO: da verificare</span>'));
    return `<div class="card" id="sezOrganiSoci"><div class="section-title">Organi sociali e soci ${badgeRo}</div>
      <div class="helptext">Tipo di organo amministrativo: <strong>${escapeHtml(cliente.organoAmministrativo || 'non indicato')}</strong> · organo di controllo: <strong>${escapeHtml(cliente.organoControllo || 'non indicato')}</strong> (si cambiano con "Modifica" del cliente).${ro.si === true ? ' Quadro RO da compilare: ' + escapeHtml(ro.motivi.join(', ')) + '.' : ''}</div>
      ${blocco('amministratore')}${blocco('controllo')}${blocco('socio')}</div>`;
  })();

  const sociCliente = sociDiCliente(cliente.id);
  const sezSoci = `<div class="card">
    <div class="section-title">Soci e referenti <span class="cnt">${sociCliente.length} collegati</span></div>
    ${sociCliente.length ? sociCliente.map(s => `
      <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border);cursor:pointer;" data-action="modifica-socio" data-id="${s.id}">
        <div style="flex:1;">
          <div style="font-weight:600;font-size:13px;">${escapeHtml(s.nome)}${s.ruolo?' · '+escapeHtml(s.ruolo):''}</div>
          <div class="helptext">${escapeHtml(s.email||'')}${s.email&&s.telefono?' · ':''}${escapeHtml(s.telefono||'')}${(s.clienteIds||[]).length>1?' · collegato ad altri '+((s.clienteIds.length)-1)+' clienti':''}</div>
        </div>
      </div>`).join('') : '<div class="empty">Nessun socio o referente collegato a questo cliente.</div>'}
    <div style="margin-top:10px;"><button class="btn small primary" data-action="nuovo-socio">+ Nuovo socio/referente</button></div>
  </div>`;

  const f24Cliente = (STATE.f24||[]).filter(f => f.clienteId === cliente.id).sort((a,b)=>(b.data||'').localeCompare(a.data||''));
  const sezF24 = `<div class="card">
    <div class="section-title">F24 <span class="cnt">${f24Cliente.length} registrati</span></div>
    ${f24Cliente.length ? `<table><thead><tr><th>Data</th><th>Tipo</th><th>Importo</th><th>Descrizione</th></tr></thead><tbody>${f24Cliente.slice(0,5).map(f=>`<tr><td>${fmtDataBreve(f.data)}</td><td><span class="badge ${f.tipo==='Debito'?'stato-errore':'stato-inviato-telematicamente'}">${f.tipo}</span></td><td>${fmtEuro(f.importo)}</td><td>${escapeHtml(f.descrizione||'')}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nessun F24 registrato per questo cliente.</div>'}
    <div style="margin-top:10px;"><button class="btn small" data-action="nav" data-nav="f24">Apri F24 →</button></div>
  </div>`;

  const sezStorico = (() => {
    const st = (cliente.storicoModifiche || []).slice().reverse();
    if (!st.length) return '';
    return `<div class="card" id="sezStoricoAnagrafica"><details><summary class="section-title" style="cursor:pointer;">Storico modifiche anagrafica <span class="helptext">(${st.length})</span></summary>
      <div style="max-height:280px;overflow-y:auto;margin-top:8px;">${st.slice(0, 100).map(v => `<div style="padding:5px 0;border-bottom:1px solid var(--border);font-size:12.5px;"><span class="helptext">${fmtData(v.data)}${v.autore ? ' · ' + escapeHtml(v.autore) : ''}</span><br><strong>${escapeHtml(v.campo)}</strong>: ${v.da ? '<s>' + escapeHtml(v.da) + '</s> → ' : ''}${escapeHtml(v.a) || '<em>(vuoto)</em>'}</div>`).join('')}</div></details></div>`;
  })();
  return toolbar + header + renderPuntoCliente(cliente.id) + sezScadenze + sezAnnuali + sezTask + sezCom + sezContab + sezBilanci + sezDoc + sezOrgani + sezStorico + sezSoci + sezF24;
}

/* Adempimenti "applicabili" in anagrafica cliente: uniscono in un'unica lista, raggruppata
   per tipo (imposte dirette/indirette, contabili, ecc. — vedi TIPI_ADEMPIMENTO), sia le voci
   periodiche (checkbox data-flag, generano scadenze puntuali ogni mese/trimestre/anno) sia le
   voci annuali con avanzamento a sotto-task (checkbox data-annuale). Prima erano due fieldset
   separati e non organizzati per tipo. */
function itemsPeriodiciPerAnagrafica(cliente) {
  const custom = (STATE.catalogoPeriodico || []).filter(t => t.personalizzato && t.attivo !== false);
  const out = FLAG_SEMPLICI.map(k => ({
    tipo: tipoFlagPeriodico(k),
    checked: !!(cliente.flags && cliente.flags[k]),
    html: `<label class="checkline"><input type="checkbox" data-flag="${k}" ${cliente.flags && cliente.flags[k] ? 'checked':''}> ${escapeHtml(FLAG_LABELS[k])}</label>`,
  }));
  // Nota: "Diritto camerale" non ha un checkbox: è una scadenza di versamento generata dalle regole del cliente e dalla "data scelta" qui sotto (dirittoCameraleScadenza).
  custom.forEach(t => out.push({
    tipo: tipoFlagPeriodico(t.flag),
    checked: !!(cliente.flags && cliente.flags[t.flag]),
    html: `<label class="checkline"><input type="checkbox" data-flag="${t.flag}" ${cliente.flags && cliente.flags[t.flag] ? 'checked':''}> ${escapeHtml(t.nome)} <span class="helptext">(personalizzata)</span></label>`,
  }));
  return out;
}
function itemsAnnualiPerAnagrafica(cliente) {
  const attive = catalogoAnnualeAttivo();
  const selezionate = annualiEffettivi(cliente);
  const extra = catalogoAnnualeTutti().filter(a => a.attivo === false && selezionate.includes(a.chiave));
  return attive.concat(extra).map(a => ({
    tipo: a.tipo || TIPO_ADEMPIMENTO_DEFAULT,
    checked: selezionate.includes(a.chiave),
    html: `<label class="checkline"><input type="checkbox" data-annuale="${a.chiave}" ${selezionate.includes(a.chiave)?'checked':''}> ${escapeHtml(a.nome)}${annualeAutomatico(cliente, a.chiave) ? ' <span class="helptext" title="Previsto in automatico dal tipo di cliente e dal regime fiscale">(auto)</span>' : ''}${a.attivo===false?' <span class="helptext">(disattivato)</span>':''}</label>`,
  }));
}
/* Adempimenti applicabili: raggruppati per categoria fiscale (TIPI_ADEMPIMENTO) e, dentro ogni
   categoria, separati in due sotto-sezioni — "Ricorrenti" (flag periodici: mensili/trimestrali)
   e "Annuali" (dichiarazioni/adempimenti con workflow a più passaggi) — perché sono due cose
   concettualmente diverse anche se condividono la stessa categoria fiscale (es. in "Imposte
   indirette" convivono la Liquidazione IVA mensile, ricorrente, e la Dichiarazione IVA annuale,
   con i suoi 7 step). Ogni categoria mostra anche un conteggio "N selezionati" per capire a
   colpo d'occhio la copertura senza dover leggere ogni singola voce. */
function renderAdempimentiApplicabili(cliente) {
  const periodici = itemsPeriodiciPerAnagrafica(cliente);
  const annuali = itemsAnnualiPerAnagrafica(cliente);
  const perTipo = new Map();
  TIPI_ADEMPIMENTO.forEach(t => perTipo.set(t, { periodici: [], annuali: [] }));
  const metti = (it, chiave) => {
    const tipo = perTipo.has(it.tipo) ? it.tipo : TIPO_ADEMPIMENTO_DEFAULT;
    perTipo.get(tipo)[chiave].push(it);
  };
  periodici.forEach(it => metti(it, 'periodici'));
  annuali.forEach(it => metti(it, 'annuali'));
  const gruppi = Array.from(perTipo.entries()).filter(([, g]) => g.periodici.length || g.annuali.length);
  const sottosezione = (titolo, items) => !items.length ? '' : `
          <div class="adm-sotto-titolo">${titolo} <span class="adm-sotto-cnt">${items.filter(i=>i.checked).length}/${items.length}</span></div>
          <div class="chk-grid">${items.map(i=>i.html).join('')}</div>`;
  return `
    <fieldset>
      <legend>Adempimenti applicabili</legend>
      ${gruppi.map(([tipo, g]) => {
        const tot = g.periodici.length + g.annuali.length;
        const sel = g.periodici.filter(i=>i.checked).length + g.annuali.filter(i=>i.checked).length;
        return `
        <div class="adm-gruppo">
          <div class="adm-gruppo-titolo">${escapeHtml(tipo)} <span class="adm-gruppo-cnt">${sel}/${tot} selezionati</span></div>
          ${sottosezione('Ricorrenti', g.periodici)}
          ${sottosezione('Annuali', g.annuali)}
        </div>`;
      }).join('')}
    </fieldset>
    <fieldset>
      <legend>Date specifiche per cliente</legend>
      <div class="field">
        <label>Diritto camerale — data scelta dal cliente</label>
        <select id="selDirittoCamScelta">
          <option value="">— come il versamento imposte —</option>
          ${SCELTE_DIRITTO_CAMERALE.map(s => `<option ${cliente.dirittoCameraleScelta===s?'selected':''}>${escapeHtml(s)}</option>`).join('')}
          <option ${cliente.dirittoCameraleScelta===DC_NON_DOVUTO?'selected':''}>${DC_NON_DOVUTO}</option>
        </select>
        <div class="helptext" style="margin-top:4px;">Versamento F24 annuale, tra le scadenze. Dovuto da società e ditte iscritte al Registro Imprese; il primo anno è pagato con la pratica di iscrizione, quindi parte dall'anno dopo l'inizio attività.</div>
      </div>
      <div class="field" style="margin-top:10px;">
        <label>Saldo/acconto imposte sui redditi — termine di versamento</label>
        <select id="selVersamentoImposteScelta">
          <option value="">— non applicabile —</option>
          ${SCELTE_VERSAMENTO_IMPOSTE.map(s => `<option ${cliente.versamentoImposteScelta===s?'selected':''}>${escapeHtml(s)}</option>`).join('')}
        </select>
      </div>
    </fieldset>`;
}

/* Campo del form anagrafica -> etichetta usata da livelliMancantiCliente (per colorare le caselle). */
const CAMPI_FORM_MANCANTI = {
  'Regime fiscale': ['fRegime'], 'Periodicità IVA': ['fPeriodIva'], 'Responsabile studio': ['fResponsabile'],
  'Tenuta contabilità': ['fContabilita'], 'Addebito F24': ['fAddebito'], 'Previdenza': ['fPrevidenza'],
  'Codice fiscale / P.IVA': ['fCodiceFiscale', 'fPartitaIva'], 'PMI innovativa (sì/no)': ['fPmiInnovativa'],
  'Start-up innovativa (sì/no)': ['fStartupInnovativa'], 'Organo di controllo': ['fOrganoControllo'], 'Organo amministrativo (tipo)': ['fOrganoAmministrativo'],
  'Email o PEC': ['fEmail', 'fPec'], 'Codice ATECO': ['fAteco'], 'Iscrizione Registro Imprese': ['fIscrittoRI'],
};
function htmlBannerMancantiCliente(l, clienteId) {
  if (!l.gravi.length && !l.leggeri.length) return '';
  const g = l.gravi.length > 0;
  // Amministratori e soci con quote non sono caselle di questo modulo: si inseriscono nella scheda del cliente
  const inOrgani = (x) => /^Amministratori|^Soci con quote|^Organi/i.test(x);
  const nelModulo = { gravi: l.gravi.filter(x => !inOrgani(x)), leggeri: l.leggeri.filter(x => !inOrgani(x)) };
  const nellaScheda = l.gravi.concat(l.leggeri).filter(inOrgani);
  const parti = [];
  if (nelModulo.gravi.length) parti.push(`⚠ Importanti (caselle rosse): <strong>${nelModulo.gravi.map(escapeHtml).join(', ')}</strong>`);
  if (nelModulo.leggeri.length) parti.push(`ℹ Utili (caselle gialle): ${nelModulo.leggeri.map(escapeHtml).join(', ')}`);
  if (nellaScheda.length) {
    const esiste = clienteId && clienteById(clienteId);
    parti.push(`ℹ Da inserire nella scheda del cliente (non in questo modulo): ${nellaScheda.map(escapeHtml).join(', ')}.${esiste ? ` <button type="button" class="btn small" data-action="apri-cliente-organi" data-id="${clienteId}" style="margin-left:6px;">Vai a «Organi sociali e soci» →</button>` : ' Salva il cliente, poi aprine la scheda: sezione «Organi sociali e soci».'}`);
  }
  return `<div style="margin:8px 0;padding:8px 10px;border-left:4px solid ${g?'var(--rosso)':'var(--giallo)'};background:${g?'var(--rosso-bg)':'var(--giallo-bg)'};border-radius:6px;font-size:13px;">${parti.join('<br>')}</div>`;
}
/* Ricalcola i dati mancanti dal contenuto ATTUALE del form e colora le caselle: rosso = importante,
   giallo = utile. Si aggiorna mentre si compila, così si vede subito cosa resta da fare. */
function evidenziaCampiMancantiForm() {
  const form = document.getElementById('formCliente');
  if (!form) return;
  let l;
  try { l = livelliMancantiCliente(leggiFormCliente(form.dataset.id, !!clienteById(form.dataset.id)).cliente); } catch (err) { return; }
  Object.values(CAMPI_FORM_MANCANTI).flat().forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove('mancante-grave', 'mancante-leggero');
  });
  const applica = (lista, cls) => lista.forEach(k => (CAMPI_FORM_MANCANTI[k] || []).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add(cls);
  }));
  applica(l.leggeri, 'mancante-leggero');
  applica(l.gravi, 'mancante-grave'); // il rosso prevale se un campo è in entrambe
  const banner = document.getElementById('bannerMancantiCliente');
  if (banner) banner.innerHTML = htmlBannerMancantiCliente(l, form.dataset.id);
  if (typeof cliAggiornaPuntiTab === 'function') cliAggiornaPuntiTab(form);
}
/* ---- Modulo cliente a schede + campi adattivi (tipo/regime) + default automatici ---- */
function cliVaiTab(form, nome) {
  form.dataset.tabAttivo = nome;
  form.querySelectorAll('.cli-tab').forEach(b => b.classList.toggle('on', b.dataset.cliTab === nome));
}
function cliAdattaForm(form) {
  const g = (id) => { const e = document.getElementById(id); return e ? e.value : ''; };
  const tipo = g('fTipo'), reg = g('fRegime'), stato = g('fStato');
  form.querySelectorAll('[data-tipi]').forEach(el => el.classList.toggle('cli-nasc', !el.dataset.tipi.split(',').includes(tipo)));
  form.querySelectorAll('[data-no-regimi]').forEach(el => el.classList.toggle('cli-nasc', el.dataset.noRegimi.split(',').includes(reg)));
  form.querySelectorAll('[data-stato]').forEach(el => el.classList.toggle('cli-nasc', el.dataset.stato !== stato));
  const lipe = document.getElementById('cliLipeInfo');
  if (lipe) lipe.innerHTML = lipeDovuta({ regimeFiscale: reg, periodicitaIva: g('fPeriodIva') })
    ? '<b>LIPE:</b> dovuta, le scadenze si creano in automatico (liquidazioni IVA ' + g('fPeriodIva').toLowerCase() + ').'
    : '<b>LIPE:</b> non dovuta con questo regime e questa periodicità IVA.';
  const avviso = document.getElementById('cliAvvisoRegime');
  if (avviso) {
    const msg = (reg === 'Forfettario') ? 'Regime forfettario: niente IVA periodica, Intrastat e ISA. Restano dichiarazione redditi, imposta sostitutiva e previdenza.'
      : (reg === 'Minimi') ? 'Regime dei minimi: niente IVA periodica, Intrastat e ISA.' : '';
    avviso.textContent = msg; avviso.style.display = msg ? '' : 'none';
  }
  cliAggiornaPuntiTab(form);
}
function cliAggiornaPuntiTab(form) {
  form.querySelectorAll('.cli-tab').forEach(b => {
    const k = b.dataset.cliTab, pt = b.querySelector('.pt');
    if (!pt) return;
    const sez = Array.from(form.querySelectorAll('[data-tab="' + k + '"]'));
    const dentro = (sel) => sez.some(s => Array.from(s.querySelectorAll(sel)).some(e => !e.closest('.cli-nasc')));
    const grave = dentro('.mancante-grave'), leggero = dentro('.mancante-leggero');
    pt.hidden = !(grave || leggero);
    pt.classList.toggle('l', !grave);
  });
}
/* Default automatici SOLO per un cliente nuovo e SOLO sui campi che l'utente non ha ancora toccato. */
function cliApplicaDefault(form, origine) {
  const nuovo = form.dataset.nuovo === '1';
  const g = (id) => document.getElementById(id);
  // forza = il campo viene NASCOSTO da tipo/regime: il valore vecchio non deve restare nascosto nel salvataggio
  const set = (id, v, forza) => { const el = g(id); if (el && (forza || (nuovo && !el.dataset.toccato))) el.value = v; };
  const val = (id) => (g(id) || { value: '' }).value;
  const tipo = val('fTipo');
  const iniziale = origine === 'iniziale';
  if (origine === 'tipo' || iniziale) {
    if (nuovo && ['societa_capitali', 'cooperativa', 'impresa_sociale'].includes(tipo)) set('fRegime', 'Ordinario');
    else if (nuovo && tipo === 'associazione') set('fRegime', 'Ente non commerciale');
    if (nuovo && (TIPI_SOCIETA.includes(tipo) || tipo === 'altra_forma')) set('fIscrittoRI', 'SI');
    if (!['persona_fisica', 'ditta_individuale'].includes(tipo) && (nuovo || !iniziale)) set('fPrevidenza', 'No previdenza', !iniziale);
  }
  const reg = val('fRegime');
  const regimeCambiato = origine !== 'iniziale';
  if (reg === 'Forfettario' || reg === 'Minimi') {
    if (nuovo || regimeCambiato) { set('fPeriodIva', 'N.A.', true); set('fPeriodIntrastat', 'N.A.', true); set('fSoggettoIsa', 'NO', true); }
  } else if (reg === 'Forfettario L.398/91') { set('fPeriodIva', 'Trimestrale'); if (nuovo || regimeCambiato) set('fPeriodIntrastat', 'N.A.', true); }
  else if (reg === 'Ente non commerciale') { set('fPeriodIva', 'N.A.'); }
  else if (reg === 'Ordinario') { if (val('fPeriodIva') === 'N.A.') set('fPeriodIva', 'Mensile'); if (val('fSoggettoIsa') === 'NO') set('fSoggettoIsa', ''); }
  else if (reg === 'Semplificato') { if (['N.A.', 'Mensile'].includes(val('fPeriodIva'))) set('fPeriodIva', 'Trimestrale'); if (val('fSoggettoIsa') === 'NO') set('fSoggettoIsa', ''); }
}
function modalCliente(clienteId) {
  const editing = !!clienteId;
  const c = editing ? clienteById(clienteId) : {
    id: uid('cli'), tipo: 'societa_capitali', ragioneSociale: '', codiceFiscale: '', partitaIva: '', atecoCodici: [], naturaGiuridica: '',
    regimeFiscale: 'Ordinario', contatti: { pec: '' }, responsabileStudio: STATE.meta.responsabili[0] || '',
    addebitoF24: 'NOI', contabilita: 'INTERNA', stato: 'attivo',
    periodicitaIva: 'Mensile', periodicitaIntrastat: 'N.A.', previdenza: 'No previdenza',
    flags: {}, dirittoCameraleScelta: null, versamentoImposteScelta: SCELTE_VERSAMENTO_IMPOSTE[1], adempimentiAnnualiApplicabili: [], note: '',
    settore: '', annoIngresso: new Date().getFullYear(), canaleAcquisizione: '', mandatario: '', preventivoAnnuo: '',
    pmiInnovativa: '', startupInnovativa: '', organoControllo: '', organoAmministrativo: '', iscrittoRegistroImprese: '', haDipendenti: '', soggettoIsa: '', dataCostituzione: '',
  };
  const contatti = c.contatti || {};
  const vuoto = (v) => `<option value="" ${!v?'selected':''}>— da indicare —</option>`;

  const html = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>${editing?'Modifica cliente':'Nuovo cliente'}</h2><div class="modal-sub">Compila i dati anagrafici e i flag fiscali: generano automaticamente le scadenze.</div></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>

      <div id="bannerMancantiCliente">${htmlBannerMancantiCliente(editing ? livelliMancantiCliente(c) : { gravi: [], leggeri: [] }, editing ? c.id : null)}</div>
      <form id="formCliente" data-id="${c.id}" data-nuovo="${editing?'0':'1'}" data-tab-attivo="anagrafica" onsubmit="return false;">
        <div id="cliAvvisoRegime" class="helptext" style="display:none;margin:10px 0 0;padding:8px 10px;border-radius:8px;background:var(--oro-bg,#FFF4DC);color:var(--text);"></div><div class="cli-tabs">${[['anagrafica','Anagrafica'],['contatti','Contatti e deleghe'],['fiscale','Regime e fiscale'],['adempimenti','Adempimenti'],['studio','Rapporto con lo studio']].map(([k,l],i)=>`<button type="button" class="cli-tab${i===0?' on':''}" data-cli-tab="${k}">${l}<span class="pt" hidden></span></button>`).join('')}</div>
        <fieldset data-tab="anagrafica">
          <legend>Dati identificativi</legend>
          <div class="grid3">
            <div class="field"><label>Tipo</label><select id="fTipo" data-action="cli-tipo-cambia">${TIPI_CLIENTE.map(t=>`<option value="${t.v}" ${c.tipo===t.v?'selected':''}>${t.l}</option>`).join('')}</select></div>
            <div class="field full" style="grid-column:span 2;"><label>Ragione sociale / Nome *</label><input id="fRagioneSociale" required value="${escapeHtml(c.ragioneSociale)}"></div>
            <div class="field"><label>Codice fiscale</label><input id="fCodiceFiscale" value="${escapeHtml(c.codiceFiscale)}"></div>
            <div class="field"><label>Partita IVA</label><input id="fPartitaIva" value="${escapeHtml(c.partitaIva)}">${typeof bottoneCompilaDaPiva === 'function' ? bottoneCompilaDaPiva() : ''}<input type="hidden" id="fCodiceDestinatario" value="${escapeHtml(c.codiceDestinatario || '')}"></div>
            <div class="field" style="grid-column:span 2;"><label>Codici ATECO</label><input id="fAteco" value="${escapeHtml((c.atecoCodici||[]).join(', '))}" placeholder="es. 62.01.00, 47.91.10"><div class="helptext" style="margin-top:4px;">Più codici separati da virgola, se il cliente svolge più attività.</div></div>
            <div class="field"><label>Data inizio attività (apertura P.IVA)</label><input type="date" id="fDataInizioAttivita" value="${escapeHtml(c.dataInizioAttivita||'')}"><div class="helptext" style="margin-top:4px;">Prima di questa data non si generano scadenze. Nell'anno di apertura non si generano saldo e acconti imposte né i dichiarativi dell'anno stesso.</div></div>
            <div class="field"><label>Attività / Settore</label><input id="fSettore" value="${escapeHtml(c.settore||'')}" placeholder="es. Impiantistica elettrica"></div>
            <div class="field" data-tab="studio"><label>Anno ingresso in studio</label><input type="number" id="fAnnoIngresso" value="${escapeHtml(c.annoIngresso||'')}"></div>
            <div class="field" data-tab="studio"><label>Canale di acquisizione</label><input id="fCanale" value="${escapeHtml(c.canaleAcquisizione||'')}" placeholder="es. Passaparola, sito web..."></div>
            <div class="field" data-tab="studio"><label>Mandatario</label><input id="fMandatario" list="dlMandatari" value="${escapeHtml(c.mandatario||'')}" placeholder="es. Studio, Dott. Rossi"><datalist id="dlMandatari">${mandatariEsistenti().map(m=>`<option value="${escapeHtml(m)}">`).join('')}</datalist><div class="helptext" style="margin-top:4px;">Chi ha il mandato con il cliente (utile con più professionisti).</div></div>
            <div class="field" data-tipi="societa_capitali,cooperativa,impresa_sociale,altra_forma"><label>Capitale sociale (€)</label><input type="number" step="0.01" id="fCapitaleSociale" value="${c.capitaleSociale!=null?escapeHtml(c.capitaleSociale):''}" placeholder="es. 10000"></div>
            <div class="field"><label>Sedi secondarie (oltre alla legale)</label><input type="number" step="1" min="0" id="fNumeroSedi" value="${c.numeroSedi!=null?escapeHtml(c.numeroSedi):'0'}"></div>
          </div>
        </fieldset>

        <fieldset data-tab="contatti">
          <legend>Contatti</legend>
          <div class="grid3">
            <div class="field"><label>Email principale</label><input id="fEmail" value="${escapeHtml(contatti.email||'')}"></div>
            <div class="field"><label>Email amministrazione</label><input id="fEmailAmm" value="${escapeHtml(contatti.emailAmministrazione||'')}"></div>
            <div class="field"><label>PEC</label><input id="fPec" value="${escapeHtml(contatti.pec||'')}"></div>
            <div class="field"><label>Telefono</label><input id="fTelefono" value="${escapeHtml(contatti.telefono||'')}"></div>
            <div class="field"><label>Indirizzo</label><input id="fIndirizzo" value="${escapeHtml(contatti.indirizzo||'')}"></div>
            <div class="field"><label>CAP</label><input id="fCap" value="${escapeHtml(contatti.cap||'')}"></div>
            <div class="field"><label>Località</label><input id="fLocalita" value="${escapeHtml(contatti.localita||'')}"></div>
            <div class="field"><label>Provincia</label><input id="fProvincia" value="${escapeHtml(contatti.provincia||'')}" maxlength="2" style="max-width:70px;"></div>
          </div>
        </fieldset>

        <fieldset data-tab="studio">
          <legend>Valore cliente per lo studio</legend>
          <div class="grid3">
            <div class="field"><label>Preventivo annuo (€)</label><input type="number" step="0.01" id="fPreventivo" value="${escapeHtml(c.preventivoAnnuo||'')}"></div>
            <div class="field"><label>Tipo di rapporto</label><select id="fTipoRapporto">${TIPI_RAPPORTO.map(t=>`<option ${(c.tipoRapporto||TIPI_RAPPORTO[0])===t?'selected':''}>${t}</option>`).join('')}</select></div>
            <div class="field"><label>Fatturazione dei compensi</label><select id="fFatturazione"><option value="">— non indicata —</option>${PERIODICITA_FATTURAZIONE.map(t=>`<option ${c.fatturazione===t?'selected':''}>${t}</option>`).join('')}</select></div>
            <div class="field"><label>Cliente in studio dal</label><input type="date" id="fDataIngresso" value="${escapeHtml(c.dataIngresso||'')}"><div class="helptext" style="margin-top:4px;">Quando è entrato come cliente dello studio: può essere diversa dall'inizio attività.</div></div>
            <div class="field" data-stato="cessato"><label>Data cessazione</label><input type="date" id="fDataCessazione" value="${escapeHtml(c.dataCessazione||'')}"></div>
            <div class="field" data-stato="cessato"><label>Motivo cessazione</label><select id="fMotivoCessazione"><option value="">—</option>${MOTIVI_CESSAZIONE.map(t=>`<option ${c.motivoCessazione===t?'selected':''}>${escapeHtml(t)}</option>`).join('')}</select></div>
          </div>
        </fieldset>

        <fieldset data-tab="fiscale">
          <legend>Regime e gestione</legend>
          <div class="grid3">
            <div class="field"><label>Regime fiscale</label><select id="fRegime">${vuoto(c.regimeFiscale)}${REGIMI_FISCALI.map(r=>`<option ${c.regimeFiscale===r?'selected':''}>${r}</option>`).join('')}</select></div>
            <div class="field"><label>Responsabile studio</label><select id="fResponsabile">${vuoto(c.responsabileStudio)}${STATE.meta.responsabili.map(r=>`<option ${c.responsabileStudio===r?'selected':''}>${escapeHtml(r)}</option>`).join('')}</select></div>
            <div class="field" data-tipi="ditta_individuale"><label>Iscritto al Registro Imprese</label><select id="fIscrittoRI">${vuoto(c.iscrittoRegistroImprese)}<option value="SI" ${c.iscrittoRegistroImprese==='SI'?'selected':''}>Sì (dovuto il diritto camerale)</option><option value="NO" ${c.iscrittoRegistroImprese==='NO'?'selected':''}>No</option></select><div class="helptext" style="margin-top:4px;">Le società sono sempre iscritte; serve per le ditte individuali.</div></div>
            <div class="field"><label>Stato cliente</label><select id="fStato"><option value="attivo" ${c.stato==='attivo'?'selected':''}>Attivo</option><option value="cessato" ${c.stato==='cessato'?'selected':''}>Cessato</option><option value="potenziale" ${c.stato==='potenziale'?'selected':''}>Potenziale (solo preventivo)</option></select></div>
            <div class="field"><label>Addebito F24</label><select id="fAddebito">${vuoto(c.addebitoF24)}${SCELTE_ADDEBITO_F24.map(o=>`<option value="${o.v}" ${c.addebitoF24===o.v?'selected':''}>${o.l}</option>`).join('')}</select></div>
            <div class="field"><label>Tenuta contabilità</label><select id="fContabilita">${vuoto(c.contabilita)}${SCELTE_CONTABILITA.map(o=>`<option value="${o.v}" ${c.contabilita===o.v?'selected':''}>${o.l}</option>`).join('')}</select></div>
            <div class="field"><label>Ha dipendenti</label><select id="fHaDipendenti">${vuoto(c.haDipendenti)}<option value="SI" ${c.haDipendenti==='SI'?'selected':''}>Sì, ha dipendenti</option><option value="NO" ${c.haDipendenti==='NO'?'selected':''}>No, nessun dipendente</option></select></div>
            <div class="field" data-no-regimi="Forfettario,Minimi"><label>Soggetto a ISA (per il concordato)</label><select id="fSoggettoIsa">${vuoto(c.soggettoIsa)}<option value="SI" ${c.soggettoIsa==='SI'?'selected':''}>Sì, applica gli ISA</option><option value="NO" ${c.soggettoIsa==='NO'?'selected':''}>No, escluso dagli ISA</option></select><div class="helptext">Da verificare per associazioni ed enti (non tutti sono soggetti agli ISA).</div></div>
          </div>
        </fieldset>

        <fieldset data-tab="contatti">
          <legend>Deleghe ai servizi online (conferite allo studio)</legend>
          ${(() => { const d = datiDeleghe(c); return `<div class="grid3">${SERVIZI_DELEGA.map(s => `<div class="field"><label>${s.l}</label><select id="fDel_${s.k}"><option value="">—</option>${ASSOC_DELEGA.map(o => `<option ${d[s.k].stato === o ? 'selected' : ''}>${o}</option>`).join('')}</select><input type="date" id="fDelScad_${s.k}" value="${escapeHtml(d[s.k].scadenza || '')}" title="Scadenza della delega (facoltativa)" style="margin-top:6px;"></div>`).join('')}</div>`; })()}
        </fieldset>

        <fieldset data-tab="anagrafica" data-tipi="${TIPI_CON_ORGANO_CONTROLLO.join(',')}">
          <legend>PMI e start-up innovative (se hanno il requisito)</legend>
          <div class="grid3">
            <div class="field"><label>PMI innovativa</label><select id="fPmiInnovativa">${vuoto(c.pmiInnovativa)}<option value="SI" ${c.pmiInnovativa==='SI'?'selected':''}>Sì, ha il requisito</option><option value="NO" ${c.pmiInnovativa==='NO'?'selected':''}>No</option></select></div>
            <div class="field"><label>Start-up innovativa</label><select id="fStartupInnovativa">${vuoto(c.startupInnovativa)}<option value="SI" ${c.startupInnovativa==='SI'?'selected':''}>Sì, ha il requisito</option><option value="NO" ${c.startupInnovativa==='NO'?'selected':''}>No</option></select></div>
          </div>
        </fieldset>

        <fieldset id="fsAssociazione" data-tab="anagrafica" style="${c.tipo === 'associazione' ? '' : 'display:none;'}">
          <legend>Dati dell'associazione</legend>
          ${(() => { const a = datiAssociazione(c); const sel = (id, lista, val) => `<select id="${id}"><option value="">—</option>${lista.map(o => `<option ${val === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`; return `<div class="grid3">
            <div class="field"><label>Qualifica dell'ente</label><input id="fAssQualifica" value="${escapeHtml(a.qualifica)}" placeholder="es. APS, ETS, ASD"></div>
            <div class="field"><label>Personalità giuridica</label>${sel('fAssPersonalita', ASSOC_PERSONALITA, a.personalita)}</div>
            <div class="field"><label>Iscrizione al RUNTS</label>${sel('fAssRunts', ASSOC_RUNTS, a.runts)}</div>
            <div class="field"><label>Sezione RUNTS</label><input id="fAssSezione" value="${escapeHtml(a.sezioneRunts)}" placeholder="es. APS, Altri ETS"></div>
            <div class="field"><label>Numero di repertorio RUNTS</label><input id="fAssRepertorio" value="${escapeHtml(a.repertorioRunts)}"></div>
            <div class="field"><label>Registro sportivo (RASD)</label>${sel('fAssRasd', ASSOC_RASD, a.rasd)}</div>
            <div class="field" style="grid-column:1/-1;"><label>Cosa fare adesso / documenti da recuperare</label><textarea id="fAssDaFare" rows="3" style="width:100%;">${escapeHtml(a.daFare)}</textarea></div>
          </div>`; })()}
        </fieldset>

        <fieldset data-tab="anagrafica" data-tipi="societa_capitali,societa_persone,cooperativa,impresa_sociale,associazione,altra_forma">
          <legend>Organi sociali (amministratori, controllo)</legend>
          <div class="grid3">
            <div class="field"><label>Data di costituzione</label><input type="date" id="fDataCostituzione" value="${escapeHtml(c.dataCostituzione || '')}"></div>
            <div class="field"><label>Organo amministrativo</label><select id="fOrganoAmministrativo">${vuoto(c.organoAmministrativo)}${OPZIONI_ORGANO_AMMINISTRATIVO.map(o=>`<option ${c.organoAmministrativo===o?'selected':''}>${o}</option>`).join('')}</select></div>
            <div class="field"><label>Organo di controllo</label><select id="fOrganoControllo">${vuoto(c.organoControllo)}${OPZIONI_ORGANO_CONTROLLO.map(o=>`<option ${c.organoControllo===o?'selected':''}>${o}</option>`).join('')}</select></div>
          </div>
        </fieldset>

        <fieldset data-tab="fiscale">
          <legend>Periodicità e previdenza (pilotano le scadenze automatiche)</legend>
          <div class="grid3">
            <div class="field" data-no-regimi="Forfettario,Minimi"><label>Periodicità IVA</label><select id="fPeriodIva">${vuoto(c.periodicitaIva)}<option ${c.periodicitaIva==='Mensile'?'selected':''}>Mensile</option><option ${c.periodicitaIva==='Trimestrale'?'selected':''}>Trimestrale</option><option ${c.periodicitaIva==='N.A.'?'selected':''}>N.A.</option></select></div>
            <div class="field" data-no-regimi="Forfettario,Minimi,Forfettario L.398/91"><label>Periodicità Intrastat</label><select id="fPeriodIntrastat"><option ${c.periodicitaIntrastat==='Mensile'?'selected':''}>Mensile</option><option ${c.periodicitaIntrastat==='Trimestrale'?'selected':''}>Trimestrale</option><option ${c.periodicitaIntrastat==='N.A.'?'selected':''}>N.A.</option></select></div>
            <div class="field" data-tipi="persona_fisica,ditta_individuale"><label>Previdenza</label><select id="fPrevidenza">
              ${vuoto(c.previdenza)}${PREVIDENZE.map(p=>`<option ${c.previdenza===p?'selected':''}>${p}</option>`).join('')}
            </select></div>
          </div>
          <div id="cliLipeInfo" class="helptext" style="margin-top:8px;"></div>
        </fieldset>

        <div data-tab="adempimenti">${renderAdempimentiApplicabili(c)}</div>

        <fieldset data-tab="studio">
          <legend>Note</legend>
          <textarea id="fNote" class="full" style="width:100%;min-height:60px;" >${escapeHtml(c.note||'')}</textarea>
        </fieldset>
      </form>

      <div class="modal-actions">
        ${editing ? `<button class="btn danger" data-action="elimina-cliente" data-id="${c.id}" style="margin-right:auto;">Elimina cliente</button>` : ''}
        <button class="btn" data-action="chiudi-modal">Annulla</button>
        <button class="btn primary" data-action="salva-cliente" data-id="${c.id}" data-editing="${editing?'1':'0'}">Salva</button>
      </div>
    </div>
  </div>`;
  document.getElementById('modalRoot').innerHTML = html;
  // I contatori "N/M selezionati" per gruppo/sotto-sezione sono calcolati solo al render del
  // modale: senza questo listener resterebbero fermi allo stato di apertura mentre l'utente
  // spunta/togli le voci, mostrando numeri sbagliati fino al prossimo salvataggio. Aggiorna solo
  // il testo dei contatori coinvolti, senza toccare il resto del DOM (niente perdita di focus).
  const formEl = document.getElementById('formCliente');
  if (formEl) formEl.addEventListener('change', e => {
    if (e.target.matches('[data-flag], [data-annuale]')) aggiornaContatoriAdempimenti(formEl);
  });
  if (formEl) {
    formEl.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-cli-tab]'); if (b) cliVaiTab(formEl, b.dataset.cliTab); });
    formEl.addEventListener('change', e => {
      const id = e.target && e.target.id;
      if (id && /^f(Regime|PeriodIva|PeriodIntrastat|SoggettoIsa|IscrittoRI|Previdenza)$/.test(id)) e.target.dataset.toccato = '1';
      if (id === 'fTipo') cliApplicaDefault(formEl, 'tipo');
      else if (id === 'fRegime') cliApplicaDefault(formEl, 'regime');
      if (id === 'fTipo' || id === 'fRegime' || id === 'fStato' || id === 'fPeriodIva') cliAdattaForm(formEl);
    });
    formEl.addEventListener('input', evidenziaCampiMancantiForm);
    formEl.addEventListener('change', evidenziaCampiMancantiForm);
    formEl.addEventListener('change', e => {
      if (e.target.matches('[data-annuale]')) { e.target.dataset.toccato = '1'; return; }
      if (!e.target.matches('#fTipo, #fRegime')) return;
      try {
        const cli = leggiFormCliente(formEl.dataset.id, !!clienteById(formEl.dataset.id)).cliente;
        formEl.querySelectorAll('[data-annuale]').forEach(inp => {
          if (inp.dataset.toccato) return;
          inp.checked = annualeAutomatico(cli, inp.dataset.annuale) || (clienteById(formEl.dataset.id)?.adempimentiAnnualiApplicabili || []).includes(inp.dataset.annuale);
        });
        aggiornaContatoriAdempimenti(formEl);
      } catch (err) { /* form incompleto: ignora */ }
    });
    evidenziaCampiMancantiForm();
    cliApplicaDefault(formEl, 'iniziale');
    cliAdattaForm(formEl);
    evidenziaCampiMancantiForm();
  }
}
function aggiornaContatoriAdempimenti(root) {
  root.querySelectorAll('.adm-gruppo').forEach(gruppo => {
    let selTot = 0, tot = 0;
    gruppo.querySelectorAll('.adm-sotto-titolo').forEach(titolo => {
      const wrap = titolo.nextElementSibling;
      const boxes = wrap ? wrap.querySelectorAll('input[type="checkbox"]') : [];
      const sel = Array.from(boxes).filter(b => b.checked).length;
      const cntEl = titolo.querySelector('.adm-sotto-cnt');
      if (cntEl) cntEl.textContent = `${sel}/${boxes.length}`;
      selTot += sel; tot += boxes.length;
    });
    const gruppoCnt = gruppo.querySelector('.adm-gruppo-cnt');
    if (gruppoCnt) gruppoCnt.textContent = `${selTot}/${tot} selezionati`;
  });
}

function leggiFormCliente(id, editing) {
  const form = document.getElementById('formCliente');
  const flags = {};
  form.querySelectorAll('[data-flag]').forEach(inp => { flags[inp.dataset.flag] = inp.checked; });
  const annuali = [];
  const annualiCheck = [];
  form.querySelectorAll('[data-annuale]').forEach(inp => { annualiCheck.push({ k: inp.dataset.annuale, on: inp.checked }); });
  const dirittoScelta = document.getElementById('selDirittoCamScelta').value || null;
  const versamentoScelta = document.getElementById('selVersamentoImposteScelta').value || null;
  const ragioneSociale = document.getElementById('fRagioneSociale').value.trim();
  const cliente = {
    id,
    tipo: document.getElementById('fTipo').value,
    ragioneSociale,
    codiceFiscale: document.getElementById('fCodiceFiscale').value.trim(),
    partitaIva: document.getElementById('fPartitaIva').value.trim(),
    ...(document.getElementById('fCodiceDestinatario') && document.getElementById('fCodiceDestinatario').value ? { codiceDestinatario: document.getElementById('fCodiceDestinatario').value } : {}),
    atecoCodici: Array.from(new Set(document.getElementById('fAteco').value.split(',').map(s => s.trim()).filter(Boolean))),
    settore: document.getElementById('fSettore').value.trim(),
    annoIngresso: document.getElementById('fAnnoIngresso').value ? Number(document.getElementById('fAnnoIngresso').value) : null,
    canaleAcquisizione: document.getElementById('fCanale').value.trim(),
    mandatario: (document.getElementById('fMandatario') || { value: '' }).value.trim(),
    capitaleSociale: document.getElementById('fCapitaleSociale').value !== '' ? Number(document.getElementById('fCapitaleSociale').value) : null,
    numeroSedi: document.getElementById('fNumeroSedi').value !== '' ? Number(document.getElementById('fNumeroSedi').value) : 0,
    preventivoAnnuo: document.getElementById('fPreventivo').value ? Number(document.getElementById('fPreventivo').value) : null,
    regimeFiscale: document.getElementById('fRegime').value,
    pmiInnovativa: document.getElementById('fPmiInnovativa').value,
    startupInnovativa: document.getElementById('fStartupInnovativa').value,
    haDipendenti: (document.getElementById('fHaDipendenti') || {}).value || '',
    soggettoIsa: (document.getElementById('fSoggettoIsa') || {}).value || '',
    dataCostituzione: (document.getElementById('fDataCostituzione') || {}).value || '',
    dataInizioAttivita: (document.getElementById('fDataInizioAttivita') || {}).value || '',
    organoControllo: document.getElementById('fOrganoControllo').value,
    organoAmministrativo: (document.getElementById('fOrganoAmministrativo') || {}).value || '',
    iscrittoRegistroImprese: document.getElementById('fIscrittoRI').value,
    associazione: document.getElementById('fTipo').value === 'associazione' && document.getElementById('fAssRunts')
      ? { qualifica: document.getElementById('fAssQualifica').value.trim(), personalita: document.getElementById('fAssPersonalita').value, runts: document.getElementById('fAssRunts').value, sezioneRunts: document.getElementById('fAssSezione').value.trim(), repertorioRunts: document.getElementById('fAssRepertorio').value.trim(), delegaRunts: (document.getElementById('fDel_runts') || { value: '' }).value, rasd: document.getElementById('fAssRasd').value, daFare: document.getElementById('fAssDaFare').value.trim() }
      : (editing && clienteById(id) ? clienteById(id).associazione : undefined),
    deleghe: (() => { const o = {}; SERVIZI_DELEGA.forEach(s => { o[s.k] = { stato: (document.getElementById('fDel_' + s.k) || { value: '' }).value, scadenza: (document.getElementById('fDelScad_' + s.k) || { value: '' }).value || '' }; }); return o; })(),
    contatti: {
      email: document.getElementById('fEmail').value.trim(),
      emailAmministrazione: document.getElementById('fEmailAmm').value.trim(),
      pec: document.getElementById('fPec').value.trim(),
      telefono: document.getElementById('fTelefono').value.trim(),
      indirizzo: document.getElementById('fIndirizzo').value.trim(),
      cap: document.getElementById('fCap').value.trim(),
      localita: document.getElementById('fLocalita').value.trim(),
      provincia: document.getElementById('fProvincia').value.trim().toUpperCase(),
    },
    responsabileStudio: document.getElementById('fResponsabile').value,
    stato: document.getElementById('fStato').value,
    addebitoF24: document.getElementById('fAddebito').value,
    contabilita: document.getElementById('fContabilita').value,
    periodicitaIva: document.getElementById('fPeriodIva').value,
    periodicitaIntrastat: document.getElementById('fPeriodIntrastat').value,
    previdenza: document.getElementById('fPrevidenza').value,
    flags,
    dirittoCameraleScelta: dirittoScelta,
    versamentoImposteScelta: versamentoScelta,
    adempimentiAnnualiApplicabili: [],
    adempimentiAnnualiEsclusi: [],
    note: document.getElementById('fNote').value,
    tipoRapporto: document.getElementById('fTipoRapporto').value,
    fatturazione: document.getElementById('fFatturazione').value,
    dataIngresso: document.getElementById('fDataIngresso').value || '',
    dataCessazione: document.getElementById('fDataCessazione').value || '',
    motivoCessazione: document.getElementById('fMotivoCessazione').value || '',
    creatoIl: editing ? (clienteById(id)?.creatoIl || oggiISO()) : oggiISO(),
  };
  annualiCheck.forEach(({ k, on }) => {
    const auto = annualeAutomatico(cliente, k);
    if (on && !auto) cliente.adempimentiAnnualiApplicabili.push(k);
    if (!on && auto) cliente.adempimentiAnnualiEsclusi.push(k);
  });
  return { cliente, valido: !!ragioneSociale };
}

/* -------------------- IMPORT/EXPORT CLIENTI DA EXCEL/CSV --------------------
   Permette di caricare tanti clienti in un colpo solo (es. all'avvio, o dopo aver esportato
   l'anagrafica da un altro gestionale) invece di crearli uno per uno dal form. Il template
   scaricabile ha una seconda scheda con i valori ammessi per ogni colonna, così chi lo compila
   sa esattamente cosa scrivere. In import, i valori non riconosciuti non bloccano la riga: viene
   usato un default sensato e l'utente viene avvisato a fine importazione, così non si perde mai
   una riga per un piccolo errore di battitura. */
const COLONNE_IMPORT_CLIENTI = [
  { intestazione: 'Tipo', chiave: 'tipo' },
  { intestazione: 'Ragione sociale / Nome', chiave: 'ragioneSociale' },
  { intestazione: 'Codice fiscale', chiave: 'codiceFiscale' },
  { intestazione: 'Partita IVA', chiave: 'partitaIva' },
  { intestazione: 'Regime fiscale', chiave: 'regimeFiscale' },
  { intestazione: 'Periodicità IVA', chiave: 'periodicitaIva' },
  { intestazione: 'Responsabile studio', chiave: 'responsabileStudio' },
  { intestazione: 'Tenuta contabilità', chiave: 'contabilita' },
  { intestazione: 'Addebito F24', chiave: 'addebitoF24' },
  { intestazione: 'Previdenza', chiave: 'previdenza' },
  { intestazione: 'Email', chiave: 'email' },
  { intestazione: 'PEC', chiave: 'pec' },
  { intestazione: 'Telefono', chiave: 'telefono' },
  { intestazione: 'Indirizzo', chiave: 'indirizzo' },
  { intestazione: 'CAP', chiave: 'cap' },
  { intestazione: 'Località', chiave: 'localita' },
  { intestazione: 'Provincia', chiave: 'provincia' },
  { intestazione: 'Attività / Settore', chiave: 'settore' },
  { intestazione: 'Codici ATECO', chiave: 'ateco' },
  { intestazione: 'PMI innovativa', chiave: 'pmiInnovativa' },
  { intestazione: 'Start-up innovativa', chiave: 'startupInnovativa' },
  { intestazione: 'Organo di controllo', chiave: 'organoControllo' },
  { intestazione: 'Ha dipendenti', chiave: 'haDipendenti' },
  { intestazione: 'Iscritto Registro Imprese', chiave: 'iscrittoRegistroImprese' },
  { intestazione: 'Mandatario', chiave: 'mandatario' },
  { intestazione: 'Anno ingresso', chiave: 'annoIngresso' },
  { intestazione: 'Preventivo annuo (€)', chiave: 'preventivoAnnuo' },
  { intestazione: 'Canale di acquisizione', chiave: 'canaleAcquisizione' },
  { intestazione: 'Note', chiave: 'note' },
];

function trovaColonnaImport(headerRow, intestazioneAttesa) {
  const norm = s => String(s || '').trim().toLowerCase();
  const target = norm(intestazioneAttesa);
  return (headerRow || []).findIndex(h => norm(h) === target);
}
/* Import guidato (task #211): oltre al nostro template si riconoscono le intestazioni più comuni
   degli export di altri gestionali (Denominazione, P.IVA, Cod. fiscale, Comune, Prov...). */
const SINONIMI_IMPORT_CLIENTI = {
  ragioneSociale: ['denominazione', 'ragione sociale', 'nominativo', 'cognome nome', 'nome cognome', 'cliente', 'anagrafica', 'ditta', 'intestazione', 'nome'],
  codiceFiscale: ['codice fiscale', 'cod fiscale', 'cod fisc', 'cf', 'c f'],
  partitaIva: ['partita iva', 'p iva', 'piva', 'part iva', 'partita i v a'],
  email: ['email', 'e mail', 'mail', 'posta elettronica'],
  pec: ['pec', 'posta certificata', 'email pec'],
  telefono: ['telefono', 'tel', 'cellulare', 'cell', 'recapito telefonico'],
  indirizzo: ['indirizzo', 'via', 'sede legale', 'residenza', 'indirizzo sede'],
  cap: ['cap', 'c a p'],
  localita: ['localita', 'comune', 'citta', 'comune sede'],
  provincia: ['provincia', 'prov', 'pr'],
  settore: ['attivita', 'settore', 'descrizione attivita'],
  ateco: ['ateco', 'codice ateco', 'codici ateco', 'cod ateco'],
  note: ['note', 'annotazioni', 'osservazioni'],
  mandatario: ['mandatario', 'intestatario mandato'],
  pmiInnovativa: ['pmi innovativa', 'pmi'],
  startupInnovativa: ['start up innovativa', 'startup innovativa', 'startup'],
  organoControllo: ['organo di controllo', 'organo controllo', 'sindaco revisore'],
  haDipendenti: ['ha dipendenti', 'dipendenti', 'con dipendenti'],
  iscrittoRegistroImprese: ['iscritto registro imprese', 'registro imprese', 'iscritto rea', 'iscrizione registro imprese'],
  annoIngresso: ['anno ingresso', 'anno di ingresso', 'cliente dal'],
  preventivoAnnuo: ['preventivo annuo', 'preventivo annuale', 'compenso annuo', 'preventivo annuo eur'],
  canaleAcquisizione: ['canale di acquisizione', 'canale acquisizione', 'provenienza'],
  tipo: ['tipo', 'tipologia', 'forma giuridica', 'natura giuridica', 'tipo soggetto'],
  regimeFiscale: ['regime fiscale', 'regime', 'regime contabile'],
  periodicitaIva: ['periodicita iva', 'liquidazione iva', 'periodicita'],
  responsabileStudio: ['responsabile studio', 'responsabile', 'referente studio'],
  contabilita: ['tenuta contabilita', 'contabilita'],
  addebitoF24: ['addebito f24'],
  previdenza: ['previdenza', 'gestione previdenziale'],
};
function normIntestazioneImport(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
/* Assegna a ogni campo Studiofy la colonna del file più probabile (intestazione esatta del nostro
   template, poi sinonimi): una colonna non viene usata per due campi. Ritorna {chiave: indice|-1}. */
function mappaturaAutomaticaImportClienti(header) {
  const usate = new Set();
  const mappa = {};
  const norm = (header || []).map(normIntestazioneImport);
  COLONNE_IMPORT_CLIENTI.forEach(c => {
    let idx = trovaColonnaImport(header, c.intestazione);
    if (idx === -1 || usate.has(idx)) {
      idx = -1;
      for (const sin of (SINONIMI_IMPORT_CLIENTI[c.chiave] || [])) {
        const i = norm.findIndex((h, k) => !usate.has(k) && h === sin);
        if (i !== -1) { idx = i; break; }
      }
    }
    if (idx !== -1) usate.add(idx);
    mappa[c.chiave] = idx;
  });
  return mappa;
}

async function scaricaTemplateClienti() {
  const esempio = {
    tipo: labelTipoCliente('societa_capitali'), ragioneSociale: 'Esempio Impianti SRL',
    codiceFiscale: '01234567890', partitaIva: '01234567890', regimeFiscale: 'Ordinario',
    periodicitaIva: 'Mensile', responsabileStudio: STATE.meta.responsabili[0] || 'Matteo',
    contabilita: (SCELTE_CONTABILITA.find(o => o.v === 'INTERNA') || {}).l || 'Interna',
    addebitoF24: (SCELTE_ADDEBITO_F24.find(o => o.v === 'NOI') || {}).l || 'Noi (studio)',
    previdenza: 'No previdenza', pmiInnovativa: 'No', startupInnovativa: 'No', organoControllo: 'Nessuno', email: 'info@esempio.it', pec: 'esempioimpianti@pec.it',
    telefono: '0444 123456', indirizzo: 'Via Roma 1', cap: '36100', localita: 'Vicenza', provincia: 'VI',
    settore: 'Impiantistica elettrica', ateco: '43.21.01', mandatario: 'Studio', annoIngresso: '2019', preventivoAnnuo: '3000', canaleAcquisizione: 'Contatto diretto', note: 'Riga di esempio: cancellala prima di importare',
  };
  const header = COLONNE_IMPORT_CLIENTI.map(c => c.intestazione);
  const rigaEsempio = COLONNE_IMPORT_CLIENTI.map(c => esempio[c.chiave] || '');
  const righeValoriAmmessi = [
    ['Colonna', 'Valori ammessi'],
    ['Tipo', TIPI_CLIENTE.map(t => t.l).join(' | ')],
    ['Regime fiscale', REGIMI_FISCALI.join(' | ')],
    ['Periodicità IVA', 'Mensile | Trimestrale | N.A.'],
    ['Responsabile studio', STATE.meta.responsabili.join(' | ')],
    ['Tenuta contabilità', SCELTE_CONTABILITA.map(o => o.l).join(' | ')],
    ['Addebito F24', SCELTE_ADDEBITO_F24.map(o => o.l).join(' | ')],
    ['Previdenza', PREVIDENZE.join(' | ')],
    ['PMI innovativa / Start-up innovativa / Iscritto Registro Imprese / Ha dipendenti', 'Sì | No'],
    ['Organo di controllo', OPZIONI_ORGANO_CONTROLLO.join(' | ')],
    ['', ''],
    ['Nota', 'Le celle vuote o con valore non riconosciuto NON vengono sostituite da un default: il campo resta vuoto e il cliente risulta "da completare" finché non lo compili. Le colonne non riconosciute vengono ignorate. Partita IVA e Codice fiscale servono anche a evitare di importare due volte lo stesso cliente.'],
  ];

  if (typeof XLSX !== 'undefined') {
    try {
      const wb = XLSX.utils.book_new();
      const wsClienti = XLSX.utils.aoa_to_sheet([header, rigaEsempio]);
      wsClienti['!cols'] = header.map(() => ({ wch: 22 }));
      XLSX.utils.book_append_sheet(wb, wsClienti, 'Clienti da importare');
      const wsValori = XLSX.utils.aoa_to_sheet(righeValoriAmmessi);
      wsValori['!cols'] = [{ wch: 20 }, { wch: 70 }];
      XLSX.utils.book_append_sheet(wb, wsValori, 'Valori ammessi');
      const arr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([arr], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const ok = await salvaFileScaricabile('template-clienti.xlsx', blob);
      if (ok) toast('Template Excel scaricato.');
      return;
    } catch (err) {
      console.error('Generazione template Excel non riuscita, provo il CSV', err);
    }
  }
  // Libreria Excel non disponibile (es. offline al primo caricamento): il CSV funziona comunque.
  const righeCsv = [header, rigaEsempio];
  const csv = righeCsv.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const ok = await salvaFileScaricabile('template-clienti.csv', '﻿' + csv);
  if (ok) toast('Template scaricato in CSV (l\'Excel non era disponibile in questo momento).');
}

/* Converte una singola riga del file importato in un oggetto cliente completo, con lo stesso
   shape usato da leggiFormCliente(). Non blocca mai per un valore fuori enum: usa un default
   sensato e restituisce un avviso testuale, così l'utente può correggere con calma dopo. */
function clienteDaRigaImport(valori, numeroRigaFile) {
  const warnings = [];
  const get = chiave => {
    const col = COLONNE_IMPORT_CLIENTI.find(c => c.chiave === chiave);
    const idx = col ? col.idx : -1;
    return (idx != null && idx >= 0 && valori[idx] != null) ? String(valori[idx]).trim() : '';
  };

  const ragioneSociale = get('ragioneSociale');
  if (!ragioneSociale) return { cliente: null, warnings: [`Riga ${numeroRigaFile}: manca la ragione sociale/nome, riga saltata.`] };
  const ctx = `Riga ${numeroRigaFile} (${ragioneSociale})`;

  let tipo = 'societa_capitali';
  const tipoInserito = get('tipo');
  if (tipoInserito) {
    const match = TIPI_CLIENTE.find(t => t.l.toLowerCase() === tipoInserito.toLowerCase() || t.v.toLowerCase() === tipoInserito.toLowerCase());
    if (match) tipo = match.v; else warnings.push(`${ctx}: tipo "${tipoInserito}" non riconosciuto, impostato "${labelTipoCliente('societa_capitali')}" di default.`);
  }

  let regimeFiscale = '';
  const regimeInserito = get('regimeFiscale');
  if (regimeInserito) {
    const match = REGIMI_FISCALI.find(r => r.toLowerCase() === regimeInserito.toLowerCase());
    if (match) regimeFiscale = match; else warnings.push(`${ctx}: regime fiscale "${regimeInserito}" non riconosciuto, lasciato vuoto (da completare).`);
  }

  let periodicitaIva = '';
  const periodInserito = get('periodicitaIva');
  if (/^mensile$/i.test(periodInserito)) periodicitaIva = 'Mensile';
  else if (/^trimestrale$/i.test(periodInserito)) periodicitaIva = 'Trimestrale';
  else if (/^n\.?a\.?$/i.test(periodInserito)) periodicitaIva = 'N.A.';
  else if (periodInserito) warnings.push(`${ctx}: periodicità IVA "${periodInserito}" non riconosciuta, lasciata vuota (da completare).`);

  let responsabileStudio = '';
  const respInserito = get('responsabileStudio');
  if (respInserito) {
    const match = STATE.meta.responsabili.find(r => r.toLowerCase() === respInserito.toLowerCase());
    if (match) responsabileStudio = match; else warnings.push(`${ctx}: responsabile "${respInserito}" non riconosciuto, lasciato vuoto (da completare).`);
  }

  let contabilita = '';
  const contabInserito = get('contabilita');
  if (contabInserito) {
    const match = SCELTE_CONTABILITA.find(o => o.l.toLowerCase() === contabInserito.toLowerCase() || o.v.toLowerCase() === contabInserito.toLowerCase());
    if (match) contabilita = match.v; else warnings.push(`${ctx}: tenuta contabilità "${contabInserito}" non riconosciuta, lasciata vuota (da completare).`);
  }

  let addebitoF24 = '';
  const addInserito = get('addebitoF24');
  if (addInserito) {
    const match = SCELTE_ADDEBITO_F24.find(o => o.l.toLowerCase() === addInserito.toLowerCase() || o.v.toLowerCase() === addInserito.toLowerCase());
    if (match) addebitoF24 = match.v; else warnings.push(`${ctx}: addebito F24 "${addInserito}" non riconosciuto, lasciato vuoto (da completare).`);
  }

  let previdenza = '';
  const prevInserito = get('previdenza');
  if (prevInserito) {
    const match = PREVIDENZE.find(p => p.toLowerCase() === prevInserito.toLowerCase());
    if (match) previdenza = match; else warnings.push(`${ctx}: previdenza "${prevInserito}" non riconosciuta, lasciata vuota (da completare).`);
  }

  const siNo = (chiave, etichetta) => {
    const v = get(chiave);
    if (!v) return '';
    if (/^(si|sì|s|yes|y|true|1)$/i.test(v)) return 'SI';
    if (/^(no|n|false|0)$/i.test(v)) return 'NO';
    warnings.push(`${ctx}: ${etichetta} "${v}" non riconosciuto (usa Sì/No), lasciato vuoto.`);
    return '';
  };
  const iscrittoRegistroImprese = siNo('iscrittoRegistroImprese', 'iscrizione al Registro Imprese');
  const pmiInnovativa = siNo('pmiInnovativa', 'PMI innovativa');
  const startupInnovativa = siNo('startupInnovativa', 'start-up innovativa');
  const haDipendenti = siNo('haDipendenti', 'ha dipendenti');
  let organoControllo = '';
  const organoInserito = get('organoControllo');
  if (organoInserito) {
    const match = OPZIONI_ORGANO_CONTROLLO.find(o => o.toLowerCase() === organoInserito.toLowerCase());
    if (match) organoControllo = match; else warnings.push(`${ctx}: organo di controllo "${organoInserito}" non riconosciuto, lasciato vuoto.`);
  }

  const atecoCodici = Array.from(new Set(get('ateco').split(',').map(s => s.trim()).filter(Boolean)));

  const cliente = {
    id: uid('cli'), tipo, ragioneSociale,
    codiceFiscale: get('codiceFiscale'), partitaIva: get('partitaIva'),
    atecoCodici, naturaGiuridica: '', regimeFiscale, pmiInnovativa, startupInnovativa, organoControllo, iscrittoRegistroImprese, haDipendenti,
    contatti: {
      email: get('email'), emailAmministrazione: '', pec: get('pec'), telefono: get('telefono'),
      indirizzo: get('indirizzo'), cap: get('cap'), localita: get('localita'), provincia: get('provincia').toUpperCase(),
    },
    responsabileStudio, addebitoF24, contabilita, stato: 'attivo',
    periodicitaIva, periodicitaIntrastat: 'N.A.', previdenza,
    flags: {}, dirittoCameraleScelta: null, versamentoImposteScelta: SCELTE_VERSAMENTO_IMPOSTE[1],
    adempimentiAnnualiApplicabili: [], note: get('note'),
    settore: get('settore'), annoIngresso: new Date().getFullYear(), canaleAcquisizione: get('canaleAcquisizione'), preventivoAnnuo: null,
    mandatario: get('mandatario'),
    creatoIl: oggiISO(),
  };
  const annoIn = parseInt(get('annoIngresso'), 10);
  if (annoIn >= 1950 && annoIn <= 2100) cliente.annoIngresso = annoIn;
  const prevAnn = parseFloat(get('preventivoAnnuo').replace(/[€\s]/g, '').replace(/\./g, '').replace(',', '.'));
  if (!isNaN(prevAnn) && prevAnn > 0) cliente.preventivoAnnuo = prevAnn;
  return { cliente, warnings };
}

/* Calcola cosa succederebbe importando (nessuna scrittura): usa COLONNE_IMPORT_CLIENTI[].idx già
   impostati (da mappatura automatica o scelta nel wizard). */
function pianificaImportClienti(righe) {
  const esistenti = new Set();
  STATE.clienti.forEach(c => {
    if (c.partitaIva) esistenti.add('piva:' + c.partitaIva.trim().toLowerCase());
    if (c.codiceFiscale) esistenti.add('cf:' + c.codiceFiscale.trim().toLowerCase());
  });
  const nuoviClienti = [];
  const tuttiWarning = [];
  let saltatiDuplicati = 0, saltatiVuoti = 0;
  const nomiDuplicati = [];
  for (let i = 1; i < righe.length; i++) {
    const valori = righe[i];
    if (!valori || valori.every(v => String(v || '').trim() === '')) continue; // riga completamente vuota
    const { cliente, warnings } = clienteDaRigaImport(valori, i + 1);
    tuttiWarning.push(...warnings);
    if (!cliente) { saltatiVuoti++; continue; }
    const chiavePiva = cliente.partitaIva ? 'piva:' + cliente.partitaIva.trim().toLowerCase() : null;
    const chiaveCf = cliente.codiceFiscale ? 'cf:' + cliente.codiceFiscale.trim().toLowerCase() : null;
    if ((chiavePiva && esistenti.has(chiavePiva)) || (chiaveCf && esistenti.has(chiaveCf))) { saltatiDuplicati++; nomiDuplicati.push(cliente.ragioneSociale); continue; }
    if (chiavePiva) esistenti.add(chiavePiva);
    if (chiaveCf) esistenti.add(chiaveCf);
    nuoviClienti.push(cliente);
  }
  return { nuoviClienti, tuttiWarning, saltatiDuplicati, saltatiVuoti, nomiDuplicati };
}
function applicaMappaturaImportClienti(mappa) {
  COLONNE_IMPORT_CLIENTI.forEach(c => { c.idx = (mappa && mappa[c.chiave] != null) ? mappa[c.chiave] : -1; });
}
function elaboraImportClienti(righe) {
  if (!righe || righe.length < 2) { alert('Il file non contiene righe da importare (serve almeno l\'intestazione più una riga di dati).'); return; }
  applicaMappaturaImportClienti(mappaturaAutomaticaImportClienti(righe[0]));
  const colonnaRagioneSociale = COLONNE_IMPORT_CLIENTI.find(c => c.chiave === 'ragioneSociale');
  if (!colonnaRagioneSociale || colonnaRagioneSociale.idx === -1) {
    alert('Non trovo la colonna "Ragione sociale / Nome" nell\'intestazione: verifica di aver usato (o non aver rinominato le colonne del) il template scaricato dall\'app.');
    return;
  }
  const { nuoviClienti, tuttiWarning, saltatiDuplicati, saltatiVuoti } = pianificaImportClienti(righe);

  if (nuoviClienti.length === 0) {
    alert(`Nessun cliente importato.${saltatiDuplicati ? ` ${saltatiDuplicati} riga/e scartate perché già presenti (stessa P.IVA o CF).` : ''}${saltatiVuoti ? ` ${saltatiVuoti} riga/e senza ragione sociale.` : ''}`);
    return;
  }

  STATE.clienti.push(...nuoviClienti);
  salvaStato();
  render();

  let msg = `Importat${nuoviClienti.length === 1 ? 'o' : 'i'} ${nuoviClienti.length} client${nuoviClienti.length === 1 ? 'e' : 'i'}.`;
  if (saltatiDuplicati) msg += ` ${saltatiDuplicati} già presenti, saltati.`;
  if (saltatiVuoti) msg += ` ${saltatiVuoti} riga/e senza ragione sociale, saltate.`;
  toast(msg);
  if (tuttiWarning.length) {
    console.warn('Import clienti — avvisi:', tuttiWarning);
    setTimeout(() => alert(`Import completato con ${tuttiWarning.length} avviso/i (valori non riconosciuti, lasciati vuoti: i clienti restano "da completare" finché non li compili dalla scheda):\n\n` + tuttiWarning.slice(0, 15).join('\n') + (tuttiWarning.length > 15 ? `\n… e altri ${tuttiWarning.length - 15}.` : '')), 300);
  }
}

/* -------- Wizard di import guidato (task #211) --------
   File -> abbinamento colonne (riconosciute da sole, correggibili) -> anteprima con conteggi
   (nuovi / già presenti / saltati) e primi clienti -> conferma. Nulla viene scritto prima del "Importa". */
let IMPORT_CLI = null; // {nomeFile, righe, mappa}
function apriWizardImportClienti(nomeFile, righe) {
  if (!righe || righe.length < 2) { alert('Il file non contiene righe da importare (serve almeno l\'intestazione più una riga di dati).'); return; }
  IMPORT_CLI = { nomeFile, righe, mappa: mappaturaAutomaticaImportClienti(righe[0]) };
  renderWizardImportClienti();
}
function renderWizardImportClienti() {
  if (!IMPORT_CLI) return;
  const { righe, mappa, nomeFile } = IMPORT_CLI;
  const header = righe[0];
  applicaMappaturaImportClienti(mappa);
  const haRagSoc = mappa.ragioneSociale != null && mappa.ragioneSociale >= 0;
  const piano = haRagSoc ? pianificaImportClienti(righe) : null;
  const esempio = (idx) => {
    if (idx == null || idx < 0) return '';
    const v = (righe.slice(1).find(r => r && String(r[idx] || '').trim() !== '') || [])[idx];
    return v ? String(v).slice(0, 40) : '';
  };
  const apertoPrima = !!document.querySelector('#modalRoot details[data-cli-mappa][open]');
  // mappatura: TUTTE le colonne di Studiofy (non solo le principali), ripiegabile per lasciare spazio all'anteprima
  const righeMappa = COLONNE_IMPORT_CLIENTI.map(c => {
    const idx = mappa[c.chiave];
    return `<tr>
      <td style="white-space:nowrap;"><b>${escapeHtml(c.intestazione)}</b>${c.chiave === 'ragioneSociale' ? ' <span style="color:var(--rosso);">*</span>' : ''}</td>
      <td><select data-action="import-cli-mappa" data-chiave="${c.chiave}" style="width:100%;max-width:260px;">
        <option value="-1">— non importare —</option>
        ${header.map((h, i) => `<option value="${i}" ${idx === i ? 'selected' : ''}>${escapeHtml(String(h || '(colonna ' + (i + 1) + ')'))}</option>`).join('')}
      </select></td>
      <td class="helptext">${escapeHtml(esempio(idx))}</td>
    </tr>`;
  }).join('');
  const nonMappate = COLONNE_IMPORT_CLIENTI.filter(c => !(mappa[c.chiave] >= 0)).length;

  // anteprima COMPLETA: una riga per ogni cliente che verrà creato, con i valori che finiranno davvero in Studiofy
  const lblContab = v => v ? ((SCELTE_CONTABILITA.find(o => o.v === v) || {}).l || v) : '';
  const lblAdd = v => v ? ((SCELTE_ADDEBITO_F24.find(o => o.v === v) || {}).l || v) : '';
  const cella = (v, grave) => v !== '' && v != null ? escapeHtml(String(v)) : `<span style="color:${grave ? 'var(--rosso)' : 'var(--text-mut)'};font-weight:${grave ? 700 : 400};">${grave ? 'manca' : '—'}</span>`;
  const siNo = v => v === 'SI' ? 'Sì' : (v === 'NO' ? 'No' : '');
  const righeAnteprima = piano ? piano.nuoviClienti.map((c, n) => {
    const lv = livelliMancantiCliente(c);
    const g = k => lv.gravi.some(x => x.startsWith(k));
    const stato = lv.gravi.length ? `<span class="badge" style="background:var(--rosso);color:#fff;" title="${escapeHtml('Importanti: ' + lv.gravi.join(', ') + (lv.leggeri.length ? ' — Utili: ' + lv.leggeri.join(', ') : ''))}">⚠ ${lv.gravi.length}${lv.leggeri.length ? ' + ' + lv.leggeri.length : ''}</span>`
      : (lv.leggeri.length ? `<span class="badge" style="background:var(--giallo-bg);color:var(--giallo);" title="${escapeHtml('Utili: ' + lv.leggeri.join(', '))}">ℹ ${lv.leggeri.length}</span>` : '<span style="color:var(--verde);">✓</span>');
    const testoRicerca = [c.ragioneSociale, c.codiceFiscale, c.partitaIva, c.regimeFiscale, c.responsabileStudio, c.mandatario].join(' ').toLowerCase();
    return `<tr data-cli-q="${escapeHtml(testoRicerca)}" data-cli-livello="${lv.gravi.length ? 'grave' : (lv.leggeri.length ? 'leggero' : 'ok')}">
      <td style="color:var(--text-mut);">${n + 1}</td>
      <td style="font-weight:600;">${escapeHtml(c.ragioneSociale)}</td>
      <td>${stato}</td>
      <td>${escapeHtml(labelTipoCliente(c.tipo))}</td>
      <td>${cella(c.codiceFiscale, !c.codiceFiscale && !c.partitaIva)}</td>
      <td>${cella(c.partitaIva, false)}</td>
      <td>${cella(c.regimeFiscale, g('Regime'))}</td>
      <td>${cella(c.periodicitaIva, g('Periodicità'))}</td>
      <td>${cella(c.responsabileStudio, g('Responsabile'))}</td>
      <td>${cella(lblContab(c.contabilita), g('Tenuta'))}</td>
      <td>${cella(lblAdd(c.addebitoF24), false)}</td>
      <td>${cella(c.previdenza, false)}</td>
      <td>${cella(siNo(c.pmiInnovativa), false)}</td>
      <td>${cella(siNo(c.startupInnovativa), false)}</td>
      <td>${cella(c.organoControllo, false)}</td>
      <td>${cella(c.mandatario, false)}</td>
      <td>${cella(c.contatti.email, false)}</td>
      <td>${cella(c.contatti.pec, false)}</td>
      <td>${cella(c.contatti.telefono, false)}</td>
      <td>${cella((c.atecoCodici || []).join(', '), false)}</td>
      <td>${cella(c.annoIngresso, false)}</td>
      <td style="text-align:right;">${c.preventivoAnnuo ? escapeHtml(String(c.preventivoAnnuo)) + ' €' : '<span style="color:var(--text-mut);">—</span>'}</td>
      <td>${cella(c.canaleAcquisizione, false)}</td>
    </tr>`;
  }).join('') : '';
  const nGravi = piano ? piano.nuoviClienti.filter(c => livelliMancantiCliente(c).gravi.length).length : 0;
  const nLeggeri = piano ? piano.nuoviClienti.filter(c => { const l = livelliMancantiCliente(c); return !l.gravi.length && l.leggeri.length; }).length : 0;
  const nCompleti = piano ? piano.nuoviClienti.length - nGravi - nLeggeri : 0;
  const thSt = 'position:sticky;top:0;background:var(--card,#fff);z-index:2;white-space:nowrap;box-shadow:0 1px 0 var(--border);';
  const tabellaAnteprima = piano && piano.nuoviClienti.length ? `<div style="flex:1;min-height:0;overflow:auto;border:1px solid var(--border);border-radius:8px;">
      <table class="compact" style="white-space:nowrap;min-width:100%;"><thead><tr>
        ${['#', 'Cliente', 'Stato', 'Tipo', 'Codice fiscale', 'P.IVA', 'Regime', 'Per. IVA', 'Responsabile', 'Contabilità', 'Addebito F24', 'Previdenza', 'PMI innov.', 'Start-up', 'Organo contr.', 'Mandatario', 'Email', 'PEC', 'Telefono', 'ATECO', 'Anno', 'Preventivo', 'Canale'].map(t => `<th style="${thSt}">${t}</th>`).join('')}
      </tr></thead><tbody>${righeAnteprima}</tbody></table></div>` : '';
  const riepilogo = !haRagSoc
    ? '<div style="color:var(--rosso);font-size:13px;">Scegli la colonna della <b>Ragione sociale / Nome</b>: senza quella non si può importare.</div>'
    : `<div style="font-size:13px;line-height:1.7;">
        <b style="color:var(--verde,#1c8c4e);">${piano.nuoviClienti.length}</b> client${piano.nuoviClienti.length === 1 ? 'e' : 'i'} da importare
        (<span style="color:var(--rosso);font-weight:700;">⚠ ${nGravi}</span> con dati importanti mancanti · <span style="color:var(--giallo);font-weight:700;">ℹ ${nLeggeri}</span> con soli dati utili mancanti · <span style="color:var(--verde);font-weight:700;">✓ ${nCompleti}</span> completi)
        · <b>${piano.saltatiDuplicati}</b> già present${piano.saltatiDuplicati === 1 ? 'e' : 'i'} (stessa P.IVA o CF, saltat${piano.saltatiDuplicati === 1 ? 'o' : 'i'})
        · <b>${piano.saltatiVuoti}</b> senza nome (saltat${piano.saltatiVuoti === 1 ? 'o' : 'i'})
        ${piano.tuttiWarning.length ? `<div class="helptext">⚠ ${piano.tuttiWarning.length} valori non riconosciuti resteranno vuoti (i clienti risulteranno "da completare").</div>` : ''}
      </div>`;
  const dettagli = piano && (piano.nomiDuplicati.length || piano.tuttiWarning.length) ? `<details style="margin-top:6px;font-size:12px;"><summary style="cursor:pointer;">Dettagli: ${piano.nomiDuplicati.length ? piano.nomiDuplicati.length + ' già presenti' : ''}${piano.nomiDuplicati.length && piano.tuttiWarning.length ? ' · ' : ''}${piano.tuttiWarning.length ? piano.tuttiWarning.length + ' avvisi' : ''}</summary>
      ${piano.nomiDuplicati.length ? `<div class="helptext" style="margin:4px 0;"><b>Saltati perché già in Studiofy:</b> ${piano.nomiDuplicati.map(escapeHtml).join(', ')}</div>` : ''}
      ${piano.tuttiWarning.length ? `<div class="helptext" style="margin:4px 0;max-height:120px;overflow:auto;"><b>Avvisi:</b><br>${piano.tuttiWarning.map(escapeHtml).join('<br>')}</div>` : ''}
    </details>` : '';
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:98vw;width:98vw;height:94vh;display:flex;flex-direction:column;padding:18px 20px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2 style="margin:0;">Importa clienti</h2><div class="modal-sub">${escapeHtml(nomeFile || '')} · ${righe.length - 1} righe. Qui sotto trovi TUTTI i clienti così come verranno creati: controlla prima di importare.</div></div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      <details data-cli-mappa style="margin-top:8px;" ${apertoPrima ? 'open' : ''}><summary style="cursor:pointer;font-size:13px;font-weight:600;">Abbinamento colonne (${COLONNE_IMPORT_CLIENTI.length - nonMappate}/${COLONNE_IMPORT_CLIENTI.length} riconosciute${nonMappate ? ' — ' + nonMappate + ' non abbinate' : ''}) — clicca per modificare</summary>
        <div style="max-height:34vh;overflow:auto;margin-top:6px;"><table class="compact"><thead><tr><th>Dato in Studiofy</th><th>Colonna del tuo file</th><th>Esempio</th></tr></thead><tbody>${righeMappa}</tbody></table></div>
      </details>
      <div style="margin-top:8px;border-top:1px solid var(--border);padding-top:8px;">${riepilogo}${dettagli}</div>
      ${piano && piano.nuoviClienti.length ? `<div style="display:flex;gap:10px;align-items:center;margin:8px 0;flex-wrap:wrap;">
        <input type="text" placeholder="Cerca nell'anteprima (nome, CF, P.IVA, regime, responsabile…)" data-action="import-cli-filtro" style="min-width:320px;">
        <select data-action="import-cli-filtro-livello"><option value="">Tutti</option><option value="grave">Solo con dati importanti mancanti</option><option value="leggero">Solo con dati utili mancanti</option><option value="ok">Solo completi</option></select>
        <span class="helptext" id="importCliConteggio">${piano.nuoviClienti.length} righe mostrate</span>
      </div>` : ''}
      ${tabellaAnteprima}
      <div class="modal-actions" style="margin-top:10px;">
        <button class="btn" data-action="chiudi-modal">Annulla</button>
        <button class="btn primary" data-action="import-cli-conferma" ${piano && piano.nuoviClienti.length ? '' : 'disabled'}>Importa ${piano ? piano.nuoviClienti.length : 0} client${piano && piano.nuoviClienti.length === 1 ? 'e' : 'i'}</button>
      </div>
    </div>
  </div>`;
}
/* Filtro dell'anteprima import: nasconde/mostra righe già nel DOM, senza ridisegnare il modale. */
function filtraAnteprimaImportClienti() {
  const q = ((document.querySelector('[data-action="import-cli-filtro"]') || {}).value || '').trim().toLowerCase();
  const lv = (document.querySelector('[data-action="import-cli-filtro-livello"]') || {}).value || '';
  let n = 0;
  document.querySelectorAll('tr[data-cli-q]').forEach(tr => {
    const ok = (!q || tr.dataset.cliQ.includes(q)) && (!lv || tr.dataset.cliLivello === lv);
    tr.style.display = ok ? '' : 'none';
    if (ok) n++;
  });
  const c = document.getElementById('importCliConteggio');
  if (c) c.textContent = n + ' righe mostrate';
}
function confermaWizardImportClienti() {
  if (!IMPORT_CLI) return;
  applicaMappaturaImportClienti(IMPORT_CLI.mappa);
  const { nuoviClienti, saltatiDuplicati, tuttiWarning } = pianificaImportClienti(IMPORT_CLI.righe);
  if (!nuoviClienti.length) { toast('Nessun cliente da importare.'); return; }
  STATE.clienti.push(...nuoviClienti);
  salvaStato();
  IMPORT_CLI = null;
  chiudiModal();
  render();
  toast(`Importati ${nuoviClienti.length} client${nuoviClienti.length === 1 ? 'e' : 'i'}${saltatiDuplicati ? ` (${saltatiDuplicati} già presenti, saltati)` : ''}.${tuttiWarning.length ? ' Alcuni valori sono stati sostituiti con un default.' : ''}`);
}

function importaClienti(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const nome = file.name.toLowerCase();
  if (nome.endsWith('.csv')) {
    const reader = new FileReader();
    reader.onload = () => {
      try { apriWizardImportClienti(file.name, parseCSV(reader.result)); }
      catch (err) { alert('File CSV non valido: ' + err.message); }
    };
    reader.readAsText(file, 'UTF-8');
  } else {
    if (typeof XLSX === 'undefined') { alert('Libreria di lettura Excel non disponibile (serve una connessione internet al primo caricamento della pagina). In alternativa scarica il template in CSV: funziona sempre, anche offline.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const wb = XLSX.read(reader.result, { type: 'array' });
        const foglio = wb.Sheets[wb.SheetNames[0]];
        const righe = XLSX.utils.sheet_to_json(foglio, { header: 1, raw: false, defval: '' });
        apriWizardImportClienti(file.name, righe);
      } catch (err) { alert('File Excel non valido: ' + err.message); }
    };
    reader.readAsArrayBuffer(file);
  }
  inputEl.value = '';
}


/* ==================== PROSPECT (futuri clienti) ====================
   Chi non è ancora cliente ma ci ha contattato: tiene traccia di cosa ci si è detto e di cosa fare dopo.
   Flusso dello studio: primo incontro conoscitivo -> preventivo -> accettazione -> secondo appuntamento (mandato, antiriciclaggio,
   deleghe, aspetti operativi) -> cliente. Il prospect nasce da solo quando la segreteria prenota un appuntamento di "Nuova attività"
   (o a mano) e si aggancia ad appuntamenti e preventivi invece di duplicarli: l'anagrafica vera nasce solo col "cliente potenziale"
   del preventivo (vedi modalNuovoPotenziale), che qui viene collegato via clienteId. */
const STATI_PROSPECT = [
  { id: 'primo-incontro', label: 'Primo incontro', cls: 'info' },
  { id: 'preventivo-da-fare', label: 'Preventivo da preparare', cls: 'stato-da-fare' },
  { id: 'preventivo-inviato', label: 'Preventivo inviato', cls: 'stato-calcolato' },
  { id: 'accettato', label: 'Accettato: fissare incontro di apertura', cls: 'stato-versamento-in-ritardo' },
  { id: 'apertura-fissata', label: 'Incontro di apertura fissato', cls: 'viola' },
  { id: 'cliente', label: 'Diventato cliente', cls: 'attivo' },
  { id: 'perso', label: 'Non procede', cls: 'cessato' },
];
const STATI_PROSPECT_APERTI = ['primo-incontro', 'preventivo-da-fare', 'preventivo-inviato', 'accettato', 'apertura-fissata'];
const TIPI_SOGGETTO_PROSPECT = ['Persona fisica', 'Ditta individuale / libero professionista', 'Società', 'Associazione / ETS', 'Altro'];
const OPZIONI_PIVA_PROSPECT = [{ v: '', l: '— da chiarire —' }, { v: 'si', l: 'Ha già la partita IVA' }, { v: 'da-aprire', l: 'Da aprire' }, { v: 'no', l: 'Non serve / senza P.IVA' }];
const CHECK_APERTURA_PROSPECT = [
  { k: 'mandato', l: 'Mandato firmato' },
  { k: 'antiriciclaggio', l: 'Antiriciclaggio (valutazione e dichiarazione firmata)' },
  { k: 'deleghe', l: 'Deleghe (Agenzia delle Entrate, INPS, ...)' },
  { k: 'operativo', l: 'Aspetti operativi (documenti, software di fatturazione, referenti)' },
];
const NOME_PROSPECT_SENZA_NOME = 'Contatto senza nome';
let PROSPECT_FILTRO = { q: '', stato: 'Aperti', resp: 'Tutti' };
let PROSPECT_APERTO = null;

function statoProspectInfo(id) { return STATI_PROSPECT.find(s => s.id === id) || STATI_PROSPECT[0]; }
function prospectById(id) { return (STATE.prospect || []).find(p => p.id === id) || null; }
function soloCifre(s) { return String(s || '').replace(/\D+/g, ''); }
function nomeNorm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
/* Un nuovo contatto è "lo stesso" prospect di uno già aperto se coincidono email, telefono (ultime 9 cifre) o nome. */
function trovaProspectSimile(d) {
  const email = String(d.email || '').trim().toLowerCase(), tel = soloCifre(d.telefono).slice(-9), nome = nomeNorm(d.nome);
  return (STATE.prospect || []).find(p => STATI_PROSPECT_APERTI.includes(p.stato) && (
    (email && String(p.email || '').trim().toLowerCase() === email) ||
    (tel.length >= 7 && soloCifre(p.telefono).slice(-9) === tel) ||
    (nome && nome !== nomeNorm(NOME_PROSPECT_SENZA_NOME) && nomeNorm(p.nome) === nome))) || null;
}
function aggiungiProspect(dati) {
  const p = Object.assign({
    id: uid('prospect'), nome: '', tipoSoggetto: '', haPiva: '', piva: '', cf: '', attivita: '', pec: '', email: '', telefono: '', indirizzo: '',
    fonte: '', stato: 'primo-incontro', responsabile: '', prossimoPasso: '', prossimaData: '', note: [], appuntamentoIds: [], clienteId: null,
    apertura: {}, origine: 'manuale', motivoPerso: '', creatoIl: oggiISO(), aggiornatoIl: oggiISO(),
  }, dati || {});
  p.nome = String(p.nome || '').trim() || NOME_PROSPECT_SENZA_NOME;
  STATE.prospect = STATE.prospect || [];
  STATE.prospect.push(p);
  salvaStato();
  return p;
}
function notaProspect(p, testo, auto) {
  p.note = p.note || [];
  p.note.push({ id: uid('nota'), testo: String(testo || '').trim(), autore: auto ? null : (operatoreCorrente() || null), data: oggiISO(), auto: !!auto });
  p.aggiornatoIl = oggiISO();
}
function aggiungiNotaProspect(id, testo) {
  const p = prospectById(id); if (!p || !String(testo || '').trim()) return null;
  notaProspect(p, testo, false); salvaStato(); return p;
}
function eliminaNotaProspect(id, notaId) {
  const p = prospectById(id); if (!p) return;
  p.note = (p.note || []).filter(n => n.id !== notaId); salvaStato();
}
/* Modifica i campi; se cambia lo stato lo annota nello storico (così si vede quando è successo). */
function aggiornaProspect(id, patch) {
  const p = prospectById(id); if (!p) return null;
  const vecchio = p.stato;
  Object.assign(p, patch);
  if (!String(p.nome || '').trim()) p.nome = NOME_PROSPECT_SENZA_NOME;
  if ('stato' in patch && patch.stato !== vecchio) notaProspect(p, `Stato: ${statoProspectInfo(vecchio).label} → ${statoProspectInfo(patch.stato).label}`, true);
  p.aggiornatoIl = oggiISO();
  salvaStato();
  return p;
}
function eliminaProspect(id) {
  (STATE.appuntamenti || []).forEach(a => { if (a.prospectId === id) a.prospectId = null; });
  STATE.prospect = (STATE.prospect || []).filter(p => p.id !== id);
  salvaStato();
}
function ordineStatoProspect(id) { return STATI_PROSPECT.findIndex(s => s.id === id); }
/* Avanza lo stato solo "in avanti" (un'azione automatica non deve mai far tornare indietro un prospect già più avanti). */
function avanzaProspect(p, nuovoStato, passo, giorni) {
  if (ordineStatoProspect(nuovoStato) <= ordineStatoProspect(p.stato) || !STATI_PROSPECT_APERTI.includes(p.stato)) return false;
  aggiornaProspect(p.id, Object.assign({ stato: nuovoStato }, passo ? { prossimoPasso: passo, prossimaData: giorni != null ? aggiungiGiorniISO(oggiISO(), giorni) : '' } : {}));
  return true;
}
/* Un appuntamento prenotato per chi non è ancora cliente crea (o aggiorna) il suo prospect. "dati.prospectId" arriva dal pulsante
   "Fissa un incontro" della scheda prospect; "dati.prospectFase" è 'apertura' per l'incontro di mandato/antiriciclaggio/deleghe. */
function collegaAppuntamentoAProspect(a, dati) {
  dati = dati || {};
  if (a.clienteId && !dati.prospectId) return null;
  let p = dati.prospectId ? prospectById(dati.prospectId) : null;
  if (!p) {
    if (!(a.tipoRichiesta === TIPI_RICHIESTA_APPUNTAMENTO[0] || a.nomeChiamante)) return null;
    p = trovaProspectSimile({ nome: a.nomeChiamante, email: a.email, telefono: a.telefono });
  }
  const quando = [fmtData(a.data), a.ora].filter(Boolean).join(' alle ');
  if (!p) {
    p = aggiungiProspect({ nome: a.nomeChiamante || '', email: a.email || '', telefono: a.telefono || '', attivita: a.tipologiaAttivita || '', fonte: a.canaleProvenienza || '', responsabile: a.consulente || '', origine: 'appuntamento', stato: 'primo-incontro', prossimoPasso: 'Primo incontro conoscitivo', prossimaData: a.data || '' });
    notaProspect(p, `Appuntamento fissato per il ${quando}${a.consulente ? ' con ' + a.consulente : ''}${a.note ? '. Note della prenotazione: ' + a.note : ''}.`, true);
  } else {
    ['email', 'telefono'].forEach(k => { if (!p[k] && a[k]) p[k] = a[k]; });
    if (!p.attivita && a.tipologiaAttivita) p.attivita = a.tipologiaAttivita;
    if (!p.fonte && a.canaleProvenienza) p.fonte = a.canaleProvenienza;
    if (p.nome === NOME_PROSPECT_SENZA_NOME && a.nomeChiamante) p.nome = a.nomeChiamante;
    if (!p.responsabile && a.consulente) p.responsabile = a.consulente;
    const apertura = dati.prospectFase === 'apertura';
    notaProspect(p, `${apertura ? 'Incontro di apertura' : 'Altro appuntamento'} fissato per il ${quando}${a.consulente ? ' con ' + a.consulente : ''}.`, true);
    if (apertura && STATI_PROSPECT_APERTI.includes(p.stato)) { p.stato = 'apertura-fissata'; p.prossimoPasso = 'Incontro di apertura: mandato, antiriciclaggio, deleghe e aspetti operativi'; p.prossimaData = a.data || ''; }
    else if (a.data && (!p.prossimaData || p.prossimaData < a.data)) { p.prossimaData = a.data; if (!p.prossimoPasso) p.prossimoPasso = 'Incontro del ' + fmtData(a.data); }
  }
  a.prospectId = p.id;
  p.appuntamentoIds = p.appuntamentoIds || [];
  if (!p.appuntamentoIds.includes(a.id)) p.appuntamentoIds.push(a.id);
  p.aggiornatoIl = oggiISO();
  return p;
}
/* Il prospect nasce quando il consulente completa il foglio guida dopo l'incontro (non alla prenotazione): da lì parte il percorso preventivo. */
function creaProspectDaFoglio(a) {
  if (!a || a.clienteId) return null;
  const f = a.foglio || {};
  const soggetto = { persona_fisica: TIPI_SOGGETTO_PROSPECT[0], ditta_individuale: TIPI_SOGGETTO_PROSPECT[1], societa_persone: TIPI_SOGGETTO_PROSPECT[2], societa_capitali: TIPI_SOGGETTO_PROSPECT[2], cooperativa: TIPI_SOGGETTO_PROSPECT[2], impresa_sociale: TIPI_SOGGETTO_PROSPECT[3], associazione: TIPI_SOGGETTO_PROSPECT[3], altra_forma: TIPI_SOGGETTO_PROSPECT[4] }[f.tipo];
  let p = a.prospectId ? prospectById(a.prospectId) : null;
  const eraNuovo = !p;
  if (!p) p = collegaAppuntamentoAProspect(a, {});
  if (!p) return null;
  if (soggetto && !p.tipoSoggetto) p.tipoSoggetto = soggetto;
  if (f.ateco && !p.ateco) p.ateco = f.ateco;
  if (STATI_PROSPECT_APERTI.includes(p.stato) && ['primo-incontro'].includes(p.stato)) { p.stato = 'preventivo-da-fare'; p.prossimoPasso = 'Preparare il preventivo'; p.prossimaData = oggiISO(); }
  const riga = [f.tipo ? 'tipo: ' + ((TIPI_CLIENTE.find(t => t.v === f.tipo) || {}).l || f.tipo) : '', f.regimeFiscale ? 'regime: ' + f.regimeFiscale : '', f.posizioneContributiva ? 'previdenza: ' + f.posizioneContributiva : '', f.inail ? 'INAIL' : '', f.dipendenti ? 'con dipendenti' : '', f.note ? 'note: ' + f.note : ''].filter(Boolean).join(' · ');
  notaProspect(p, 'Foglio guida completato dal consulente' + (riga ? ' (' + riga + ')' : '') + '.', true);
  p.aggiornatoIl = oggiISO();
  return p;
}
/* Se dopo la prenotazione si completano/correggono nome, telefono, email o attività dell'appuntamento, il prospect li riceve (senza sovrascrivere ciò che c'è già). */
function sincronizzaProspectDaAppuntamento(appId) {
  const a = trovaAppuntamento(appId); const p = a && a.prospectId ? prospectById(a.prospectId) : null;
  if (!p) return;
  if (a.nomeChiamante && (p.nome === NOME_PROSPECT_SENZA_NOME || !p.nome)) p.nome = a.nomeChiamante;
  if (a.telefono && !p.telefono) p.telefono = a.telefono;
  if (a.email && !p.email) p.email = a.email;
  if (a.tipologiaAttivita && !p.attivita) p.attivita = a.tipologiaAttivita;
  salvaStato();
}
/* Il cliente potenziale creato per il preventivo si collega al prospect. */
function collegaProspectACliente(prospectId, clienteId) {
  const p = prospectById(prospectId); if (!p) return;
  p.clienteId = clienteId;
  notaProspect(p, 'Creato in anagrafica come cliente potenziale: si prepara il preventivo.', true);
  if (ordineStatoProspect(p.stato) < ordineStatoProspect('preventivo-da-fare')) { p.stato = 'preventivo-da-fare'; p.prossimoPasso = 'Preparare e inviare il preventivo'; p.prossimaData = ''; }
  salvaStato();
}
/* Il preventivo del cliente collegato fa avanzare il prospect: inviato -> in attesa; accettato -> fissare l'incontro di apertura; rifiutato -> non procede. */
function sincronizzaProspectDaPreventivo(prev) {
  if (!prev || prev.categoria !== 'Preventivo') return;
  const p = (STATE.prospect || []).find(x => x.clienteId && x.clienteId === prev.clienteId);
  if (!p) return;
  if (prev.stato === 'Bozza') avanzaProspect(p, 'preventivo-da-fare', 'Preparare e inviare il preventivo', null);
  else if (prev.stato === 'Inviato') { if (avanzaProspect(p, 'preventivo-inviato', 'Attendere la risposta al preventivo (sollecitare se serve)', 7)) notaProspect(p, 'Preventivo inviato' + (prev.oggetto ? ': ' + prev.oggetto : '') + '.', true); }
  else if (prev.stato === 'Accettato') {
    /* Preventivo accettato: il prospect diventa subito un nuovo cliente. Resta da fare l'incontro di apertura (deleghe, mandato, antiriciclaggio, definizione del lavoro). */
    if (p.stato !== 'cliente') {
      p.stato = 'cliente'; p.prossimoPasso = 'Incontro di apertura: firma di deleghe, mandato e antiriciclaggio e definizione del lavoro'; p.prossimaData = aggiungiGiorniISO(oggiISO(), 3); p.aggiornatoIl = oggiISO();
      notaProspect(p, 'Preventivo accettato' + (prev.dataAccettazione ? ' il ' + fmtData(prev.dataAccettazione) : '') + ': diventato cliente. Da fissare l\'incontro di apertura.', true);
    }
  }
  else if (prev.stato === 'Rifiutato' && p.stato !== 'cliente' && p.stato !== 'perso') { aggiornaProspect(p.id, { stato: 'perso', motivoPerso: 'Preventivo rifiutato', prossimoPasso: '', prossimaData: '' }); }
  salvaStato();
}
/* Da seguire = ricontatto scaduto/di oggi, oppure accettato senza incontro di apertura ancora fissato. */
/* Aperto = ancora in corso: prima dell'accettazione, oppure già cliente ma con l'incontro di apertura (deleghe, mandato, antiriciclaggio) ancora da completare. */
function prospectAperto(p) { return STATI_PROSPECT_APERTI.includes(p.stato) || (p.stato === 'cliente' && !aperturaCompleta(p) && !p.aperturaCompletata); }
function aperturaCompleta(p) { return CHECK_APERTURA_PROSPECT.every(c => p.apertura && p.apertura[c.k]); }
function prospectDaSeguire() {
  const oggi = oggiISO();
  return (STATE.prospect || []).filter(p => (STATI_PROSPECT_APERTI.includes(p.stato) && ((p.prossimaData && p.prossimaData <= oggi) || p.stato === 'accettato')) || (p.stato === 'cliente' && !aperturaCompleta(p) && p.prossimaData && p.prossimaData <= oggi));
}
function ultimoContattoProspect(p) {
  const date = (p.note || []).filter(n => !n.auto).map(n => n.data).concat((p.appuntamentoIds || []).map(id => { const a = trovaAppuntamento(id); return a && a.data <= oggiISO() ? a.data : null; })).filter(Boolean).sort();
  return date.length ? date[date.length - 1] : '';
}

function prospectFiltrati() {
  const q = nomeNorm(PROSPECT_FILTRO.q);
  let lista = (STATE.prospect || []).slice();
  if (PROSPECT_FILTRO.stato === 'Aperti') lista = lista.filter(p => prospectAperto(p));
  else if (PROSPECT_FILTRO.stato !== 'Tutti') lista = lista.filter(p => p.stato === PROSPECT_FILTRO.stato);
  if (PROSPECT_FILTRO.resp !== 'Tutti') lista = lista.filter(p => p.responsabile === PROSPECT_FILTRO.resp);
  if (q) lista = lista.filter(p => nomeNorm([p.nome, p.attivita, p.email, p.telefono, p.piva, p.cf, p.pec, p.prossimoPasso].concat((p.note || []).map(n => n.testo)).join(' ')).includes(q));
  const oggi = oggiISO();
  const peso = (p) => (p.prossimaData && p.prossimaData <= oggi ? 0 : (p.stato === 'accettato' ? 1 : 2));
  return lista.sort((a, b) => peso(a) - peso(b) || String(a.prossimaData || '9999').localeCompare(String(b.prossimaData || '9999')) || String(b.aggiornatoIl).localeCompare(String(a.aggiornatoIl)));
}
function renderProspect() {
  const tutti = STATE.prospect || [];
  const aperti = tutti.filter(p => prospectAperto(p));
  const oggi = oggiISO();
  const scaduti = aperti.filter(p => p.prossimaData && p.prossimaData <= oggi).length;
  const daFissare = aperti.filter(p => p.stato === 'accettato' || p.stato === 'cliente').length;
  const inAttesa = aperti.filter(p => p.stato === 'preventivo-inviato').length;
  const kpi = `<div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);">
    <div class="kpi completati"><div class="n">${aperti.length}</div><div class="l">PROSPECT APERTI</div></div>
    <div class="kpi scaduti"><div class="n">${scaduti}</div><div class="l">DA RICONTATTARE</div></div>
    <div class="kpi inscadenza"><div class="n">${daFissare}</div><div class="l">INCONTRO DI APERTURA DA FISSARE</div></div>
    <div class="kpi futuri"><div class="n">${inAttesa}</div><div class="l">PREVENTIVI IN ATTESA</div></div>
  </div>`;
  const toolbar = `<div class="toolbar">
    <div class="field grow"><label>Cerca</label><input type="text" placeholder="Nome, attività, telefono, email, note..." value="${escapeHtml(PROSPECT_FILTRO.q)}" data-action="prospect-filtro-q"></div>
    <div class="field"><label>Stato</label><select data-action="prospect-filtro-stato">
      ${['Aperti', 'Tutti'].map(v => `<option ${PROSPECT_FILTRO.stato === v ? 'selected' : ''}>${v}</option>`).join('')}
      ${STATI_PROSPECT.map(s => `<option value="${s.id}" ${PROSPECT_FILTRO.stato === s.id ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}
    </select></div>
    <div class="field"><label>Responsabile</label><select data-action="prospect-filtro-resp"><option ${PROSPECT_FILTRO.resp === 'Tutti' ? 'selected' : ''}>Tutti</option>${STATE.meta.responsabili.map(r => `<option ${PROSPECT_FILTRO.resp === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}</select></div>
    <div class="field" style="margin-left:auto;"><label>&nbsp;</label><button class="btn primary" data-action="prospect-nuovo">+ Nuovo prospect</button></div>
  </div>`;
  if (!tutti.length) return kpi + toolbar + `<div class="card"><div class="empty"><div class="big">Nessun prospect</div>Si creano da soli quando prenoti un appuntamento di "Nuova attività"; oppure aggiungine uno a mano.</div></div>`;
  const lista = prospectFiltrati();
  if (!lista.length) return kpi + toolbar + `<div class="card"><div class="empty">Nessun prospect corrisponde ai filtri.</div></div>`;
  const pag = paginaLista('prospect', lista);
  const righe = pag.pagina.map(p => {
    const st = statoProspectInfo(p.stato);
    const scad = p.prossimaData && STATI_PROSPECT_APERTI.includes(p.stato) && p.prossimaData <= oggi;
    const ultimo = ultimoContattoProspect(p);
    return `<tr>
      <td><strong>${escapeHtml(p.nome)}</strong>${p.origine === 'sito' ? ` <span class="badge ${p.daVedere ? 'stato-errore' : 'info'}">${p.daVedere ? 'nuovo dal sito' : 'dal sito'}</span>` : ''}${(p.allegati || []).length ? ' 📎' : ''}${p.attivita ? `<div class="helptext">${escapeHtml(p.attivita)}</div>` : ''}</td>
      <td>${escapeHtml(p.telefono || '')}${p.telefono && p.email ? '<br>' : ''}${escapeHtml(p.email || '')}</td>
      <td><span class="badge ${st.cls}">${escapeHtml(st.label)}</span>${p.stato === 'perso' && p.motivoPerso ? `<div class="helptext">${escapeHtml(p.motivoPerso)}</div>` : ''}</td>
      <td>${p.prossimoPasso ? escapeHtml(p.prossimoPasso) : '<span class="helptext">—</span>'}${p.prossimaData ? `<div class="helptext" ${scad ? 'style="color:var(--rosso);font-weight:700;"' : ''}>entro ${escapeHtml(fmtData(p.prossimaData))}</div>` : ''}</td>
      <td style="white-space:nowrap;">${ultimo ? escapeHtml(fmtData(ultimo)) : '—'}</td>
      <td>${escapeHtml(p.responsabile || '')}</td>
      <td><button class="btn small" data-action="prospect-apri" data-id="${p.id}">Apri</button></td>
    </tr>`;
  }).join('');
  return kpi + toolbar + `<div class="card" style="padding:0;overflow-x:auto;">
    <table class="compact"><thead><tr><th>Prospect</th><th>Contatti</th><th>Stato</th><th>Come siamo rimasti</th><th>Ultimo contatto</th><th>Resp.</th><th></th></tr></thead><tbody>${righe}</tbody></table>
  </div>` + controlliPaginazione(pag);
}

function htmlNoteProspect(p) {
  const ordinate = (p.note || []).slice().reverse(); // l'inserimento è cronologico: le più recenti in alto
  if (!ordinate.length) return '<div class="helptext">Nessuna nota ancora.</div>';
  return ordinate.map(n => `<div style="display:flex;gap:8px;align-items:flex-start;padding:5px 0;border-bottom:1px solid var(--border);${n.auto ? 'opacity:.75;' : ''}">
    <div style="flex:1;font-size:13px;"><b>${escapeHtml(fmtData(n.data))}</b>${n.autore ? ' · ' + escapeHtml(n.autore) : ''}${n.auto ? ' · <span class="helptext" style="display:inline;">automatica</span>' : ''}<div style="white-space:pre-wrap;">${escapeHtml(n.testo)}</div></div>
    ${n.auto ? '' : `<button class="icon-x" data-action="prospect-nota-elimina" data-id="${p.id}" data-nota="${n.id}" title="Elimina nota">✕</button>`}
  </div>`).join('');
}
function modalProspect(id) {
  const p = id ? prospectById(id) : null;
  if (id && !p) { toast('Prospect non trovato.', true); return; }
  PROSPECT_APERTO = p ? p.id : null;
  if (p && p.daVedere && typeof segnaProspectVisto === 'function') segnaProspectVisto(p.id);
  const d = p || { nome: '', tipoSoggetto: '', haPiva: '', piva: '', cf: '', attivita: '', pec: '', email: '', telefono: '', indirizzo: '', fonte: '', stato: 'primo-incontro', responsabile: operatoreCorrente() || '', prossimoPasso: '', prossimaData: '', note: [], appuntamentoIds: [], clienteId: null, apertura: {} };
  const opt = (arr, v) => arr.map(o => { const val = typeof o === 'string' ? o : o.v, l = typeof o === 'string' ? o : o.l; return `<option value="${escapeHtml(val)}" ${v === val ? 'selected' : ''}>${escapeHtml(l)}</option>`; }).join('');
  const apps = (d.appuntamentoIds || []).map(trovaAppuntamento).filter(Boolean).sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const prevs = d.clienteId ? (STATE.preventivi || []).filter(x => x.clienteId === d.clienteId && x.categoria === 'Preventivo') : [];
  const cliente = d.clienteId ? clienteById(d.clienteId) : null;
  const mostraApertura = p && ['accettato', 'apertura-fissata', 'cliente'].includes(d.stato);
  const blocco = p ? `
    <div class="section-title" style="margin-top:14px;">Collegamenti</div>
    <div style="font-size:13px;">
      ${apps.length ? apps.map(a => `<div style="padding:2px 0;">📅 ${escapeHtml(fmtData(a.data))}${a.ora ? ' ' + escapeHtml(a.ora) : ''} · ${escapeHtml(a.oggetto || 'Appuntamento')}${a.consulente ? ' · ' + escapeHtml(a.consulente) : ''} <span class="helptext" style="display:inline;">(${escapeHtml(a.stato || '')})</span></div>`).join('') : '<div class="helptext">Nessun appuntamento collegato.</div>'}
      ${prevs.length ? prevs.map(x => `<div style="padding:2px 0;">📄 <a href="#" data-action="prospect-apri-preventivo" data-id="${x.id}">${escapeHtml(x.oggetto || 'Preventivo')}</a> · ${escapeHtml(x.stato)}${x.importo != null ? ' · ' + escapeHtml(fmtEuro(x.importo)) : ''}</div>`).join('') : ''}
      ${cliente ? `<div style="padding:2px 0;">🗂 In anagrafica come <b>${escapeHtml(cliente.ragioneSociale)}</b> (${escapeHtml(cliente.stato)}) · <a href="#" data-action="prospect-apri-cliente" data-id="${cliente.id}">apri scheda</a></div>` : ''}
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
      <button class="btn small" data-action="prospect-fissa-incontro" data-id="${d.id}" data-fase="primo">📅 Fissa un incontro</button>
      ${cliente ? '' : `<button class="btn small" data-action="prospect-prepara-preventivo" data-id="${d.id}">📄 Prepara il preventivo</button>`}
      ${(cliente && d.stato !== 'cliente' && prevs.some(x => x.categoria === 'Preventivo' && !['Accettato', 'Rifiutato'].includes(x.stato))) ? `<button class="btn small primary" data-action="prospect-preventivo-accettato" data-id="${d.id}">✅ Preventivo accettato</button>` : ''}
    </div>` : '';
  const apertura = mostraApertura ? `
    <div class="section-title" style="margin-top:14px;">Incontro di apertura</div>
    <div style="display:flex;flex-direction:column;gap:4px;">${CHECK_APERTURA_PROSPECT.map(c => `<label class="checkline"><input type="checkbox" data-action="prospect-check-apertura" data-id="${d.id}" data-k="${c.k}" ${d.apertura && d.apertura[c.k] ? 'checked' : ''}> ${escapeHtml(c.l)}</label>`).join('')}</div>
    ${(d.stato === 'accettato' || (d.stato === 'cliente' && !aperturaCompleta(d))) ? `<div style="margin-top:8px;"><button class="btn small primary" data-action="prospect-fissa-incontro" data-id="${d.id}" data-fase="apertura">📅 Fissa l'incontro di apertura</button></div>` : ''}` : '';
  const canali = (typeof CANALI_PROVENIENZA_APPUNTAMENTO !== 'undefined' ? CANALI_PROVENIENZA_APPUNTAMENTO : []).map(c => String(c));
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop">
    <div class="modal" style="max-width:760px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h2>${p ? escapeHtml(d.nome) : 'Nuovo prospect'}</h2>${p ? `<div class="modal-sub"><span class="badge ${statoProspectInfo(d.stato).cls}">${escapeHtml(statoProspectInfo(d.stato).label)}</span> · creato il ${escapeHtml(fmtData(d.creatoIl))}${d.origine === 'appuntamento' ? ' da un appuntamento' : (d.origine === 'sito' ? ' da una richiesta sul sito' : '')}${d.referente ? ' · referente ' + escapeHtml(d.referente) : ''}</div>` : ''}</div>
        <button class="icon-x" data-action="chiudi-modal" title="Chiudi">✕</button>
      </div>
      <form id="formProspect" onsubmit="return false;">
        <div class="grid2" style="margin-top:8px;">
          <div class="field"><label>Stato</label><select id="prStato">${STATI_PROSPECT.map(s => `<option value="${s.id}" ${d.stato === s.id ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}</select></div>
          <div class="field"><label>Responsabile</label><select id="prResp"><option value="">—</option>${STATE.meta.responsabili.map(r => `<option ${d.responsabile === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}</select></div>
          <div class="field full" style="grid-column:1/-1;"><label>Come siamo rimasti / prossimo passo</label><textarea id="prProssimo" rows="2" placeholder="es. mandargli il preventivo; rivederci dopo che ha parlato col socio">${escapeHtml(d.prossimoPasso || '')}</textarea></div>
          <div class="field"><label>Da fare entro</label><input type="date" id="prData" value="${escapeHtml(d.prossimaData || '')}"></div>
          <div class="field"><label>Come ci ha trovato</label><select id="prFonte"><option value="">—</option>${opt(canali, d.fonte)}</select></div>
        </div>
        <div class="section-title" style="margin-top:10px;">Dati</div>
        <div class="grid2">
          <div class="field full" style="grid-column:1/-1;"><label>Nome / ragione sociale *</label><input id="prNome" value="${escapeHtml(d.nome)}"></div>
          <div class="field"><label>Tipo di soggetto</label><select id="prTipo"><option value="">—</option>${opt(TIPI_SOGGETTO_PROSPECT, d.tipoSoggetto)}</select></div>
          <div class="field"><label>Partita IVA</label><select id="prHaPiva">${opt(OPZIONI_PIVA_PROSPECT, d.haPiva)}</select></div>
          <div class="field"><label>N. partita IVA</label><input id="prPiva" value="${escapeHtml(d.piva || '')}"></div>
          <div class="field"><label>Codice fiscale</label><input id="prCf" value="${escapeHtml(d.cf || '')}"></div>
          <div class="field full" style="grid-column:1/-1;"><label>Attività che vuole fare / svolge</label><textarea id="prAttivita" rows="2">${escapeHtml(d.attivita || '')}</textarea></div>
          <div class="field"><label>Telefono</label><input id="prTel" value="${escapeHtml(d.telefono || '')}"></div>
          <div class="field"><label>Email</label><input id="prEmail" type="email" value="${escapeHtml(d.email || '')}"></div>
          <div class="field"><label>PEC</label><input id="prPec" type="email" value="${escapeHtml(d.pec || '')}"></div>
          <div class="field"><label>Indirizzo (residenza / sede)</label><input id="prIndirizzo" value="${escapeHtml(d.indirizzo || '')}"></div>
        </div>
      </form>
      ${p ? `<div class="section-title" style="margin-top:14px;">Note</div>
      <div style="display:flex;gap:8px;align-items:flex-start;"><textarea id="prNuovaNota" rows="2" placeholder="Cosa ci siamo detti, cosa serve..." style="flex:1;border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-family:inherit;font-size:12.5px;resize:vertical;"></textarea><button class="btn small" data-action="prospect-nota-aggiungi" data-id="${d.id}">Aggiungi</button></div>
      <div style="max-height:200px;overflow-y:auto;margin-top:6px;">${htmlNoteProspect(d)}</div>` : ''}
      ${typeof htmlAllegatiProspect === 'function' ? htmlAllegatiProspect(p) : ''}
      ${blocco}
      ${apertura}
      <div class="modal-actions">
        ${p ? `<button class="btn danger" data-action="prospect-elimina" data-id="${d.id}" style="margin-right:auto;">Elimina</button>` : ''}
        <button class="btn" data-action="chiudi-modal">Chiudi</button>
        <button class="btn primary" data-action="prospect-salva" data-id="${p ? d.id : ''}">Salva</button>
      </div>
    </div></div>`;
}
/* Legge i campi del modale (solo quelli presenti): usato da Salva e prima di ogni azione che ridisegna il modale, così nulla di digitato va perso. */
function leggiFormProspect() {
  const v = (id) => { const el = document.getElementById(id); return el ? el.value : undefined; };
  const campi = { nome: 'prNome', tipoSoggetto: 'prTipo', haPiva: 'prHaPiva', piva: 'prPiva', cf: 'prCf', attivita: 'prAttivita', telefono: 'prTel', email: 'prEmail', pec: 'prPec', indirizzo: 'prIndirizzo', fonte: 'prFonte', stato: 'prStato', responsabile: 'prResp', prossimoPasso: 'prProssimo', prossimaData: 'prData' };
  const out = {};
  Object.entries(campi).forEach(([k, id]) => { const x = v(id); if (x !== undefined) out[k] = typeof x === 'string' ? x.trim() : x; });
  return out;
}
function salvaFormProspectEsistente(id) {
  const patch = leggiFormProspect();
  if (!Object.keys(patch).length) return;
  if (!String(patch.nome || '').trim()) delete patch.nome;
  aggiornaProspect(id, patch);
}
function prospectSegnaApertura(id, chiave, valore) {
  const p = prospectById(id); if (!p) return;
  p.apertura = Object.assign({}, p.apertura, { [chiave]: !!valore });
  p.aggiornatoIl = oggiISO();
  if (aperturaCompleta(p) && !p.aperturaCompletata) {
    p.aperturaCompletata = true; p.stato = 'cliente'; p.prossimoPasso = ''; p.prossimaData = '';
    notaProspect(p, 'Incontro di apertura completato: mandato, antiriciclaggio, deleghe e aspetti operativi a posto.', true);
  }
  salvaStato();
}

/* ---- Vademecum annuale del cliente: mini guida stampabile (o PDF) con TUTTE le scadenze e gli adempimenti del suo anno ----
   Si adatta al profilo: usa le stesse regole dell'app (scadenze periodiche + adempimenti annuali applicabili a QUEL cliente),
   quindi un forfettario riceve una guida diversa da una SRL con IVA trimestrale. Per ogni voce: quando, di cosa si tratta,
   cosa fa lo studio, cosa serve dal cliente. I testi sono in VADEMECUM_VOCI (chiave = nome del tipo periodico o chiave dell'annuale). */
const MESI_VADEMECUM = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const VADEMECUM_VOCI = {
  /* ---- periodiche (chiave = nome del tipo nel catalogo) ---- */
  'Liquidazione IVA mensile': { cose: "Ogni mese si confronta l'IVA sulle vendite con quella sugli acquisti. Se il saldo è a debito si versa con F24 entro il 16 del mese successivo; se è a credito si riporta al mese seguente.", noi: "Registriamo le fatture, calcoliamo la liquidazione, vi comunichiamo l'importo e predisponiamo l'F24.", voi: "Tutte le fatture emesse e ricevute del mese (comprese quelle estere e gli scontrini/ricevute rilevanti), complete e nei tempi concordati con lo studio." },
  'Liquidazione IVA trimestrale': { cose: "Chi ha scelto la periodicità trimestrale liquida l'IVA ogni tre mesi: I, II e III trimestre con versamento in corso d'anno (con maggiorazione dell'1% di interessi); il IV trimestre confluisce nella dichiarazione IVA annuale.", noi: "Calcoliamo la liquidazione del trimestre, vi comunichiamo l'importo e predisponiamo l'F24.", voi: "Fatture emesse e ricevute del trimestre, complete, nei tempi concordati con lo studio." },
  'INPS Artig/Comm - minimale': { cose: "Contributi fissi (minimali) dovuti da artigiani e commercianti a prescindere dal reddito, versati in quattro rate con F24.", noi: "Predisponiamo gli F24 delle rate e ve li inviamo.", voi: "Assicurare la disponibilità sul conto nei giorni precedenti la scadenza (o autorizzare l'addebito)." },
  'INPS Agricoltura (CD/IAP)': { cose: "Contributi previdenziali di coltivatori diretti e imprenditori agricoli professionali, versati a rate con F24.", noi: "Predisponiamo gli F24 sulla base degli avvisi INPS.", voi: "Provvista sul conto alla scadenza; comunicarci eventuali variazioni dell'azienda (terreni, collaboratori)." },
  'F24 Paghe dipendenti': { cose: "Ogni mese si versano con F24, entro il 16 del mese successivo, le ritenute IRPEF, i contributi e le addizionali sulle retribuzioni dei dipendenti.", noi: "Predisponiamo l'F24 sulla base dei cedolini elaborati e ve lo inviamo.", voi: "Comunicare per tempo assunzioni, cessazioni, variazioni e le presenze/ore del mese; provvista sul conto alla scadenza." },
  'Enasarco e FIRR (agenti di commercio)': { cose: "Per le ditte che si avvalgono di agenti di commercio: versamento trimestrale dei contributi previdenziali Enasarco e del FIRR (indennità di fine rapporto).", noi: "Calcoliamo i contributi sulle provvigioni del trimestre e predisponiamo il versamento.", voi: "Elenco aggiornato degli agenti e delle provvigioni maturate nel trimestre." },
  'LIPE': { cose: "Comunicazione trimestrale all'Agenzia delle Entrate dei dati delle liquidazioni periodiche IVA.", noi: "La prepariamo e la trasmettiamo noi, sulla base delle liquidazioni già calcolate.", voi: "Nulla in più, se la contabilità del periodo è completa." },
  'Bollo fatture elettroniche': { cose: "Le fatture esenti IVA o fuori campo di importo superiore a 77,47 euro richiedono 2 euro di imposta di bollo, che si versa con F24 periodicamente.", noi: "Calcoliamo il bollo dovuto dalle fatture elettroniche emesse e predisponiamo l'F24.", voi: "Indicare in fattura il bollo virtuale quando dovuto; provvista sul conto alla scadenza." },
  'Acconto IVA': { cose: "Entro il 27 dicembre si versa un acconto sull'IVA dell'ultimo periodo dell'anno, calcolato con metodo storico, previsionale o analitico. Se non risulta importo dovuto non si versa nulla.", noi: "Scegliamo il metodo più conveniente, calcoliamo l'acconto e predisponiamo l'F24.", voi: "Per il metodo previsionale, una stima dell'andamento di fine anno (vendite e acquisti di dicembre)." },
  'INAIL autoliquidazione': { cose: "Il premio assicurativo INAIL si autoliquida ogni anno: si regola il premio dell'anno trascorso e si versa l'anticipo di quello in corso (di norma con possibilità di rateazione).", noi: "Verifichiamo la comunicazione delle retribuzioni e predisponiamo il versamento.", voi: "Comunicare le retribuzioni erogate e le eventuali variazioni di organico." },
  'Invio fatture estere': { cose: "Le fatture di acquisto da fornitori esteri e le operazioni con l'estero vanno comunicate all'Agenzia delle Entrate tramite il Sistema di Interscambio, nei termini di legge.", noi: "Integriamo/trasmettiamo le fatture estere e le registriamo nei registri IVA.", voi: "Inviarci appena le ricevete le fatture estere (PDF), indicando se già pagate." },
  'Dichiarazione OSS': { cose: "Chi vende a consumatori di altri Stati UE con il regime OSS presenta ogni trimestre una dichiarazione e versa l'IVA dovuta nei vari Paesi.", noi: "Prepariamo la dichiarazione OSS e il relativo versamento.", voi: "Report delle vendite per Paese del trimestre (anche dai marketplace)." },
  'IMU': { cose: "Imposta municipale sugli immobili: acconto a giugno e saldo a dicembre.", noi: "Calcoliamo l'imposta (se compresa nell'incarico) e predisponiamo l'F24.", voi: "Visure e variazioni sugli immobili posseduti (acquisti, vendite, locazioni, cambi di destinazione)." },
  'Intrastat mensile': { cose: "Elenchi riepilogativi mensili di cessioni e acquisti con soggetti UE, da trasmettere in via telematica entro il 25 del mese successivo.", noi: "Prepariamo e inviamo gli elenchi.", voi: "Fatture intra-UE del mese, complete di dati dei fornitori/clienti." },
  'Intrastat trimestrale': { cose: "Elenchi riepilogativi trimestrali di cessioni e acquisti con soggetti UE, da trasmettere entro il mese successivo al trimestre.", noi: "Prepariamo e inviamo gli elenchi.", voi: "Fatture intra-UE del trimestre." },
  'Versamento IVA/IRES forfettaria L.398/91': { cose: "Le associazioni in regime L.398/91 determinano forfettariamente IVA e imposte sui proventi commerciali e le versano periodicamente con F24.", noi: "Calcoliamo il dovuto sui proventi commerciali e predisponiamo l'F24.", voi: "Registro dei proventi commerciali aggiornato e relative ricevute/fatture." },
  'Saldo e acconto imposte sui redditi': { cose: "Con la dichiarazione dei redditi si calcolano il saldo dell'anno precedente e gli acconti: il saldo e il primo acconto si versano a metà anno (il termine può essere prorogato di anno in anno), il secondo acconto a novembre.", noi: "Calcoliamo saldo e acconti, vi comunichiamo gli importi prima della scadenza e predisponiamo l'F24.", voi: "Provvista sul conto alla scadenza; segnalarci subito variazioni rilevanti di reddito (utili o perdite eccezionali)." },
  'INPS Artig/Comm - eccedente': { cose: "Contributi sulla parte di reddito che supera il minimale: saldo e primo acconto con le imposte, secondo acconto a novembre.", noi: "Li calcoliamo con la dichiarazione dei redditi e predisponiamo l'F24.", voi: "Provvista sul conto alla scadenza." },
  'INPS Gestione Separata': { cose: "Contributi previdenziali di professionisti e collaboratori sul reddito dichiarato: saldo e primo acconto con le imposte, secondo acconto a novembre.", noi: "Li calcoliamo con la dichiarazione dei redditi e predisponiamo l'F24.", voi: "Provvista sul conto alla scadenza." },
  'Diritto camerale': { cose: "Diritto annuale dovuto alla Camera di Commercio dalle imprese iscritte al Registro Imprese, da versare con F24 entro il termine di versamento delle imposte.", noi: "Calcoliamo l'importo e predisponiamo l'F24.", voi: "Provvista sul conto alla scadenza." },
  /* ---- annuali (chiave = chiave dell'adempimento) ---- */
  DICH_IVA_ANNUALE: { cose: "Dichiarazione annuale dell'IVA relativa all'anno precedente, da inviare telematicamente all'Agenzia delle Entrate entro il 30 aprile.", noi: "La compiliamo dai registri IVA e la trasmettiamo.", voi: "Confermare che fatture e registrazioni dell'anno sono complete; segnalare operazioni particolari (es. acquisti di beni strumentali, operazioni con l'estero)." },
  CU: { cose: "La Certificazione Unica attesta compensi e ritenute pagati ai lavoratori autonomi e ai dipendenti: va consegnata ai percipienti e inviata all'Agenzia delle Entrate entro il 16 marzo.", noi: "Prepariamo e inviamo le CU e ne consegniamo copia.", voi: "Elenco dei compensi pagati nell'anno, con date e importi delle fatture/ricevute, e prova dei pagamenti." },
  '770': { cose: "Dichiarazione dei sostituti d'imposta: riepiloga le ritenute operate e versate nell'anno; si invia entro il 31 ottobre.", noi: "La predisponiamo dai dati delle ritenute e delle CU e la trasmettiamo.", voi: "Nulla in più, se avete già trasmesso compensi e pagamenti." },
  BILANCIO: { cose: "Per le società di capitali: il bilancio d'esercizio va approvato dai soci entro 120 giorni dalla chiusura dell'esercizio (180 nei casi previsti dallo statuto) e depositato al Registro Imprese entro 30 giorni dall'approvazione.", noi: "Redigiamo bilancio e nota integrativa, predisponiamo il verbale e il deposito telematico.", voi: "Convocare l'assemblea, firmare i documenti, fornirci inventario/rimanenze e i dati di fine anno richiesti." },
  REDDITI_FORFETTARI: { cose: "Dichiarazione annuale dei redditi del regime forfettario, da inviare entro il 31 ottobre; determina l'imposta sostitutiva e il contributo previdenziale dovuto.", noi: "La compiliamo e la trasmettiamo, calcolando saldo e acconti.", voi: "Ricavi incassati nell'anno e spese previdenziali versate; segnalare variazioni nell'attività." },
  REDDITI_SEMPLIFICATI: { cose: "Dichiarazione annuale dei redditi per chi è in contabilità semplificata, da inviare entro il 31 ottobre; comprende le imposte e gli indici ISA ove previsti.", noi: "La compiliamo e la trasmettiamo, calcolando saldo e acconti.", voi: "Documentazione di oneri deducibili/detraibili e variazioni intervenute nell'anno." },
  REDDITI_ORDINARI: { cose: "Dichiarazione annuale dei redditi per chi è in contabilità ordinaria, da inviare entro il 31 ottobre; si calcolano IRPEF/IRES, IRAP, addizionali e acconti.", noi: "La compiliamo partendo dal bilancio/contabilità e la trasmettiamo.", voi: "Completare la documentazione di fine anno e fornire gli eventuali dati per i soci (quote, finanziamenti)." },
  VIDIMAZIONE_LIBRI: { cose: "Le società di capitali pagano ogni anno la tassa di concessione governativa sulla tenuta dei libri sociali, con F24, entro il 16 marzo.", noi: "Predisponiamo l'F24.", voi: "Provvista sul conto alla scadenza." },
  REDDITI_ENC: { cose: "Dichiarazione dei redditi degli enti non commerciali (associazioni e simili), da inviare entro il 31 ottobre; parte dal rendiconto dell'ente.", noi: "Redigiamo il rendiconto, compiliamo la dichiarazione e la trasmettiamo.", voi: "Prima nota/estratti conto e documenti di entrate e uscite dell'anno; verbale del direttivo." },
  MODELLO_EAS: { cose: "Comunicazione dei dati degli enti associativi che usufruiscono di agevolazioni fiscali: si presenta solo se i dati sono variati, entro 60 giorni dalla variazione.", noi: "Verifichiamo se ci sono variazioni e, se serve, inviamo il modello.", voi: "Avvisarci di cambi di sede, statuto, rappresentante legale o dati dell'ente." },
  RENDICONTO_ASSOCIAZIONE: { cose: "Il rendiconto economico-finanziario annuale va approvato dall'assemblea dei soci, di norma entro 4 mesi dalla chiusura dell'esercizio.", noi: "Predisponiamo il rendiconto da condividere con il direttivo.", voi: "Raccolta entrate/uscite, convocazione assemblea, firma del verbale." },
  RENDICONTO_398: { cose: "Prospetto di rendiconto per le associazioni in regime L.398/91, da approvare dal direttivo e conservare con il verbale.", noi: "Predisponiamo il prospetto.", voi: "Proventi commerciali e IVA forfettaria versata nell'anno, verbale del consiglio direttivo." },
  RUNTS_BILANCIO: { cose: "Gli Enti del Terzo Settore depositano il bilancio/rendiconto sul RUNTS entro il 30 giugno.", noi: "Predisponiamo il bilancio e curiamo il deposito telematico.", voi: "Approvazione in assemblea e verbale firmato." },
  CINQUE_PER_MILLE: { cose: "Chi riceve il 5 per mille deve rendicontarne l'utilizzo e la relazione illustrativa nei termini fissati ogni anno dal Ministero.", noi: "Predisponiamo il rendiconto e la relazione.", voi: "Documentazione di come è stato speso il contributo." },
  AFFILIAZIONE_SPORTIVA: { cose: "Rinnovo annuale dell'affiliazione e tesseramento di soci e atleti presso CONI/Federazione per ASD/SSD.", noi: "Ricordiamo la scadenza e supportiamo la pratica.", voi: "Elenco tesserati aggiornato e pagamento delle quote di affiliazione." },
  REVISIONE_COOPERATIVA: { cose: "Le cooperative sono soggette a revisione periodica (biennale) da parte dell'associazione di rappresentanza o del MISE.", noi: "Ricordiamo la scadenza e raccogliamo i documenti richiesti.", voi: "Libri sociali e documentazione richiesta dal revisore." },
  BILANCIO_SOCIALE: { cose: "Alcuni enti (es. ETS di dimensioni rilevanti, imprese sociali) devono redigere e pubblicare il bilancio sociale.", noi: "Supportiamo nella redazione e nel deposito.", voi: "Informazioni sulle attività e sui risultati sociali dell'anno." },
};
const GRUPPI_VADEMECUM = ['Imposte indirette', 'Imposte dirette', 'Adempimenti previdenziali', 'Adempimenti del lavoro', 'Adempimenti contabili', 'Adempimenti camerali/societari', 'Altri tributi'];
const GRUPPO_PERIODICO_SINTETICO = { 'Saldo e acconto imposte sui redditi': 'Imposte dirette', 'INPS Artig/Comm - eccedente': 'Adempimenti previdenziali', 'INPS Gestione Separata': 'Adempimenti previdenziali', 'Diritto camerale': 'Adempimenti camerali/societari' };

function modalVademecumCliente(clienteId) {
  const cl = clienteById(clienteId); if (!cl) return;
  const a0 = STATE.annoCorrente;
  document.getElementById('modalRoot').innerHTML = `<div class="modal-backdrop" data-action="chiudi-modal-backdrop"><div class="modal" style="max-width:480px;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;"><div><h2>Vademecum annuale</h2>
      <div class="modal-sub">${escapeHtml(cl.ragioneSociale)}: mini guida con tutte le scadenze e gli adempimenti dell'anno, costruita sul suo profilo (regime, periodicità IVA, attività, dipendenti...). Da stampare o salvare in PDF.</div></div><button class="icon-x" data-action="chiudi-modal">×</button></div>
    <div class="field"><label>Anno</label><select id="vadAnno">${[a0 - 1, a0, a0 + 1].map(a => `<option ${a === a0 ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
    <label style="display:flex;gap:8px;align-items:flex-start;font-weight:400;margin:6px 0;"><input type="checkbox" id="vadMesi" checked> <span>Includi il riepilogo mese per mese</span></label>
    <div class="modal-actions"><button class="btn" data-action="chiudi-modal">Annulla</button><button class="btn primary" data-action="vademecum-apri" data-cliente="${cl.id}">📘 Apri per la stampa</button></div>
  </div></div>`;
}
/* Dati del vademecum (separati dalla grafica, così sono verificabili nei test): voci raggruppate con date e testi. */
function datiVademecumCliente(clienteId, anno) {
  const cl = clienteById(clienteId); if (!cl) return null;
  const periodiche = generaScadenzePeriodiche([cl], anno, STATE.scadenzeOverrides).filter(s => s.stato !== 'Non applicabile').sort((a, b) => a.data.localeCompare(b.data));
  const annuali = generaAdempimentiAnnuali([cl], anno, STATE.annualiOverrides).filter(a => !a.nonDovuto);
  const catalogo = (typeof catalogoPeriodici === 'function') ? catalogoPeriodici() : [];
  const voci = new Map();
  const aggiungi = (chiaveTesto, titolo, gruppo, data, etichetta) => {
    if (!voci.has(chiaveTesto)) voci.set(chiaveTesto, { chiave: chiaveTesto, titolo, gruppo: GRUPPI_VADEMECUM.includes(gruppo) ? gruppo : 'Altri tributi', date: [], testo: VADEMECUM_VOCI[chiaveTesto] || null });
    voci.get(chiaveTesto).date.push({ data, etichetta });
  };
  periodiche.forEach(s => {
    const def = catalogo.find(d => d.nome === s.tipo);
    aggiungi(s.tipo, s.tipo, GRUPPO_PERIODICO_SINTETICO[s.tipo] || (def && def.tipo) || 'Altri tributi', s.data, s.nome);
  });
  annuali.forEach(a => aggiungi(a.tipoChiave, a.tipoNome, a.tipo, a.scadenza || null, a.tipoNome));
  const elenco = Array.from(voci.values());
  elenco.forEach(v => v.date.sort((x, y) => String(x.data || '9999').localeCompare(String(y.data || '9999'))));
  elenco.sort((a, b) => GRUPPI_VADEMECUM.indexOf(a.gruppo) - GRUPPI_VADEMECUM.indexOf(b.gruppo) || String(a.date[0].data || '9999').localeCompare(String(b.date[0].data || '9999')));
  return { cliente: cl, anno, voci: elenco, nPeriodiche: periodiche.length, nAnnuali: annuali.length };
}
/* Riga di profilo leggibile: i dati su cui la guida si adatta. */
function profiloVademecum(cl) {
  const p = [];
  if (cl.tipo) p.push(typeof TIPO_CLIENTE_BREVE !== 'undefined' && TIPO_CLIENTE_BREVE[cl.tipo] ? TIPO_CLIENTE_BREVE[cl.tipo] : String(cl.tipo).replace(/_/g, ' '));
  if (cl.regimeFiscale) p.push('regime ' + cl.regimeFiscale.toLowerCase());
  if (cl.periodicitaIva) p.push('IVA ' + String(cl.periodicitaIva).toLowerCase());
  return p.join(' · ');
}
function apriVademecumCliente(clienteId, anno, conMesi) {
  const d = datiVademecumCliente(clienteId, anno); if (!d) { toast('Cliente non trovato.', true); return; }
  const cl = d.cliente, m = STATE.meta || {};
  const BLU_SCURO = '#001D3D', BLU_MID = '#0D4C87', BLU_LIGHT = '#E3ECF6';
  const cella = 'padding:5px 10px;border-bottom:1px solid #E7EBF2;font-size:12.5px;vertical-align:top;';
  const fd = (v) => v ? fmtData(v) : 'da definire';
  const schede = GRUPPI_VADEMECUM.map(g => {
    const vs = d.voci.filter(v => v.gruppo === g); if (!vs.length) return '';
    return `<h2 style="break-after:avoid;">${escapeHtml(g)}</h2>` + vs.map(v => `
      <div style="break-inside:avoid;border:1px solid #E7EBF2;border-radius:8px;padding:10px 14px;margin-bottom:10px;">
        <div style="font-weight:700;color:${BLU_SCURO};font-size:14px;">${escapeHtml(v.titolo)}</div>
        <div style="font-size:12px;color:${BLU_MID};margin:2px 0 6px;"><b>Quando:</b> ${v.date.length > 6 ? v.date.length + ' scadenze nell\'anno (vedi riepilogo): dal ' + fd(v.date[0].data) + ' al ' + fd(v.date[v.date.length - 1].data) : v.date.map(x => fd(x.data)).join(' · ')}</div>
        ${v.testo ? `<div style="font-size:12.5px;margin-bottom:4px;">${escapeHtml(v.testo.cose)}</div>
          <div style="font-size:12.5px;"><b>Per noi:</b> ${escapeHtml(v.testo.noi)}</div>
          <div style="font-size:12.5px;"><b>Per voi:</b> ${escapeHtml(v.testo.voi)}</div>`
        : `<div style="font-size:12.5px;">Adempimento in carico allo studio. Per i dettagli e i documenti necessari contattateci.</div>`}
      </div>`).join('');
  }).join('');
  const perMese = {};
  d.voci.forEach(v => v.date.forEach(x => { if (!x.data) return; const mese = Number(x.data.slice(5, 7)) - 1; (perMese[mese] = perMese[mese] || []).push({ data: x.data, testo: x.etichetta || v.titolo }); }));
  const riepilogo = !conMesi ? '' : `<h2 style="break-before:page;">Riepilogo mese per mese</h2>` + Object.keys(perMese).map(Number).sort((a, b) => a - b).map(mese => `
    <div style="break-inside:avoid;margin-bottom:12px;"><div style="background:${BLU_LIGHT};color:${BLU_SCURO};font-weight:700;padding:4px 10px;border-radius:6px 6px 0 0;font-size:13px;">${MESI_VADEMECUM[mese]} ${d.anno}</div>
    <table style="width:100%;border-collapse:collapse;">${perMese[mese].sort((a, b) => a.data.localeCompare(b.data)).map(x => `<tr><td style="${cella}white-space:nowrap;width:90px;font-weight:600;">${fmtData(x.data)}</td><td style="${cella}">${escapeHtml(x.testo)}</td></tr>`).join('')}</table></div>`).join('');
  const datiCliente = [['Codice fiscale', cl.codiceFiscale], ['Partita IVA', cl.partitaIva]].filter(x => x[1]).map(x => `<span style="margin-right:18px;"><span style="color:#3D5778;">${x[0]}:</span> <b>${escapeHtml(String(x[1]))}</b></span>`).join('');
  const logo = m.logoStudio ? `<img src="${m.logoStudio}" alt="" style="max-width:150px;max-height:64px;">` : '';
  const win = window.open('', '_blank');
  if (!win) { toast('Impossibile aprire la finestra di stampa (popup bloccato?).', true); return; }
  win.document.write(`<!DOCTYPE html><html><head><title>Vademecum ${d.anno} - ${escapeHtml(cl.ragioneSociale)}</title><meta charset="utf-8"><style>
    @page{size:A4;margin:14mm 14mm 16mm;} body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;max-width:760px;margin:0 auto;padding:0 24px 30px;line-height:1.45;font-size:13.5px;color:#001D3D;}
    .barra{height:8px;background:linear-gradient(90deg,${BLU_MID},${BLU_SCURO});margin:0 -9999px 24px;} h2{font-size:15px;color:${BLU_SCURO};margin:22px 0 8px;border-bottom:2px solid ${BLU_LIGHT};padding-bottom:3px;} @media print{.barra{margin:0 0 18px;}}
  </style></head><body><div class="barra"></div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid ${BLU_LIGHT};padding-bottom:14px;margin-bottom:18px;">
      <div><div style="font-weight:700;font-size:16px;color:${BLU_SCURO};">${escapeHtml(m.studioNome || 'Studio')}</div>${m.indirizzoStudio ? `<div style="font-size:11.5px;color:#3D5778;">${escapeHtml(m.indirizzoStudio)}</div>` : ''}${m.cfStudio ? `<div style="font-size:11.5px;color:#3D5778;">C.F./P.IVA ${escapeHtml(m.cfStudio)}</div>` : ''}</div>${logo}</div>
    <div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${BLU_MID};">Vademecum annuale</div>
    <h1 style="font-size:22px;margin:2px 0 6px;color:${BLU_SCURO};">${escapeHtml(cl.ragioneSociale)} · ${d.anno}</h1>
    <div style="font-size:12.5px;margin-bottom:4px;">${datiCliente}</div>
    ${profiloVademecum(cl) ? `<div style="font-size:12.5px;color:#3D5778;">Il vostro profilo: ${escapeHtml(profiloVademecum(cl))}</div>` : ''}
    <p style="font-size:13px;margin:14px 0 0;">Questa guida raccoglie le scadenze e gli adempimenti che riguardano la vostra attività nel ${d.anno}: per ciascuno trovate <b>quando</b> cade, <b>di cosa si tratta</b>, <b>cosa facciamo noi</b> e <b>cosa serve da voi</b>. È costruita sul vostro profilo: ${d.nPeriodiche} scadenze ricorrenti e ${d.nAnnuali} adempimenti annuali.</p>
    ${schede || '<p style="color:#3D5778;">Nessuna scadenza prevista per questo profilo.</p>'}${riepilogo}
    <div style="margin-top:22px;font-size:11px;color:#3D5778;border-top:1px solid #E7EBF2;padding-top:8px;">Guida indicativa basata sul profilo attuale: le date possono cambiare per proroghe, festività o variazioni di attività e regime, e le descrizioni sono sintetiche. Per ogni dubbio contattate lo studio.</div>
  </body></html>`);
  win.document.close(); win.focus();
  try { win.print(); } catch (e) { /* il documento resta aperto e stampabile a mano */ }
}
