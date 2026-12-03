/*
 * ============================================================================
 *  MAIL-GOOGLE - "Accedi con Google" (OAuth 2.0) per inviare mail dalla casella dell'operatore
 * ============================================================================
 *  Zero dipendenze npm (solo http/https nativi). Niente password per le app: l'operatore autorizza
 *  Studiofy dalla pagina di Google (scope gmail.send per inviare + gmail.readonly per leggere le risposte alle richieste di documenti) e Studiofy
 *  conserva SOLO il "refresh token" (cifrato da server.js). La mail parte con la Gmail API e
 *  compare in "Posta inviata" come se fosse scritta da Gmail.
 *
 *  Tutte le funzioni ritornano { ok: bool, ... , errore?: string } e non lanciano eccezioni.
 *  `base` (solo per i test) sposta tutti gli indirizzi Google su un server finto locale.
 * ============================================================================
 */
const http = require('http');
const https = require('https');
const { costruisciMessaggio, indirizzoValido } = require('./mail-gmail.js');

const SCOPE = 'openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly';
const URL_GOOGLE = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoca: 'https://oauth2.googleapis.com/revoke',
  invio: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
  api: 'https://gmail.googleapis.com/gmail/v1/users/me',
};
function indirizzi(base) {
  if (!base) return URL_GOOGLE;
  return { auth: base + '/auth', token: base + '/token', revoca: base + '/revoke', invio: base + '/send', api: base + '/gmail' };
}

function richiesta(urlCompleto, { metodo = 'POST', intestazioni = {}, corpo = null, timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    let u; try { u = new URL(urlCompleto); } catch (e) { return resolve({ stato: 0, testo: '', errore: 'Indirizzo non valido.' }); }
    const lib = u.protocol === 'http:' ? http : https;
    const r = lib.request({ hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, method: metodo, headers: intestazioni, timeout: timeoutMs }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ stato: res.statusCode, testo: t }));
    });
    r.on('timeout', () => { r.destroy(); resolve({ stato: 0, testo: '', errore: 'Tempo scaduto parlando con Google.' }); });
    r.on('error', (e) => resolve({ stato: 0, testo: '', errore: 'Impossibile raggiungere Google (' + e.message + '): controlla la connessione internet.' }));
    if (corpo) r.write(corpo);
    r.end();
  });
}
function json(t) { try { return JSON.parse(t); } catch (e) { return null; } }
function form(obj) { return Object.keys(obj).filter(k => obj[k] != null).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(obj[k])).join('&'); }
function erroreGoogle(r, predefinito) {
  if (r.errore) return r.errore;
  const j = json(r.testo) || {};
  const cod = j.error && (j.error.status || j.error) ;
  const desc = j.error_description || (j.error && j.error.message) || '';
  if (/invalid_grant/i.test(String(cod) + desc)) return 'L\'accesso a Google è scaduto o è stato revocato: ricollega la casella (Impostazioni → Studio).';
  if (/invalid_client|unauthorized_client/i.test(String(cod))) return 'Le credenziali Google dello studio (ID client e segreto) non sono corrette: controllale nelle Impostazioni.';
  if (/redirect_uri_mismatch/i.test(String(cod) + desc)) return 'L\'indirizzo di ritorno non è autorizzato nel progetto Google Cloud (usa un client di tipo "App desktop").';
  return (desc || (typeof cod === 'string' ? cod : '') || predefinito || 'Richiesta rifiutata da Google (codice ' + r.stato + ').');
}

function urlAutorizzazione({ clientId, redirectUri, state, loginHint, base }) {
  const q = form({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', state, login_hint: loginHint || undefined, include_granted_scopes: 'true' });
  return indirizzi(base).auth + '?' + q;
}

/* Dal codice di autorizzazione al refresh token (+ indirizzo email letto dall'id_token, che arriva direttamente da Google in TLS). */
async function scambiaCodice({ clientId, clientSecret, codice, redirectUri, base }) {
  const r = await richiesta(indirizzi(base).token, { intestazioni: { 'Content-Type': 'application/x-www-form-urlencoded' }, corpo: form({ code: codice, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) });
  const j = json(r.testo);
  if (r.stato !== 200 || !j) return { ok: false, errore: errore_(r) };
  if (!j.refresh_token) return { ok: false, errore: 'Google non ha restituito l\'autorizzazione permanente: rimuovi l\'accesso di Studiofy da myaccount.google.com/permissions e riprova.' };
  let email = '';
  try { email = JSON.parse(Buffer.from(String(j.id_token || '').split('.')[1], 'base64').toString('utf8')).email || ''; } catch (e) { /* senza id_token */ }
  return { ok: true, scope: String(j.scope || ''), refreshToken: j.refresh_token, accessToken: j.access_token, scade: Date.now() + (Number(j.expires_in) || 3600) * 1000, email };
  function errore_(rr) { return erroreGoogle(rr, 'Autorizzazione non riuscita.'); }
}

async function aggiornaToken({ clientId, clientSecret, refreshToken, base }) {
  const r = await richiesta(indirizzi(base).token, { intestazioni: { 'Content-Type': 'application/x-www-form-urlencoded' }, corpo: form({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }) });
  const j = json(r.testo);
  if (r.stato !== 200 || !j || !j.access_token) return { ok: false, errore: erroreGoogle(r, 'Rinnovo dell\'accesso non riuscito.') };
  return { ok: true, accessToken: j.access_token, scade: Date.now() + ((Number(j.expires_in) || 3600) - 60) * 1000 };
}

async function revoca({ token, base }) {
  await richiesta(indirizzi(base).revoca, { intestazioni: { 'Content-Type': 'application/x-www-form-urlencoded' }, corpo: form({ token }) });
  return { ok: true };
}

function elenco(x) { return String(x || '').split(/[;,]/).map(s => s.trim()).filter(Boolean); }

/* Invio con la Gmail API: stesso messaggio MIME dell'SMTP, in base64url. */
async function inviaConApi({ accessToken, utente, nome, a, cc, bcc, oggetto, corpo, base }) {
  const dest = elenco(a), copia = elenco(cc), nascosti = elenco(bcc);
  if (!dest.length) return { ok: false, errore: 'Destinatario mancante.' };
  const sbagliato = dest.concat(copia, nascosti).find(x => !indirizzoValido(x));
  if (sbagliato) return { ok: false, errore: 'Indirizzo email non valido: ' + sbagliato };
  if (!String(oggetto || '').trim()) return { ok: false, errore: 'Oggetto mancante.' };
  const raw = Buffer.from(costruisciMessaggio({ utente: utente || 'studiofy@studiofy.local', nome, a: dest, cc: copia, bcc: nascosti, oggetto, corpo }), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const r = await richiesta(indirizzi(base).invio, { intestazioni: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken }, corpo: JSON.stringify({ raw }) });
  if (r.stato === 200) { const ok = json(r.testo) || {}; return { ok: true, id: ok.id || '', threadId: ok.threadId || '' }; }
  if (r.stato === 401) return { ok: false, scaduto: true, errore: 'Accesso a Google scaduto.' };
  const j = json(r.testo) || {};
  if (r.stato === 403 && /insufficient|scope|accessNotConfigured|has not been used|disabled/i.test(JSON.stringify(j))) return { ok: false, errore: 'Nel progetto Google Cloud manca l\'attivazione della Gmail API (o il permesso di invio): vedi la guida in Impostazioni → Studio.' };
  return { ok: false, errore: erroreGoogle(r, 'Invio rifiutato da Google (codice ' + r.stato + ').') };
}

/* ---- Lettura delle risposte (scope gmail.readonly) ----
   Si legge SOLO la conversazione (thread) di una richiesta già inviata da Studiofy: mai la casella intera. */
function intestazione(msg, nome) { const h = ((msg.payload && msg.payload.headers) || []).find(x => String(x.name).toLowerCase() === nome.toLowerCase()); return h ? String(h.value || '') : ''; }
function raccogliAllegati(parte, out) {
  if (!parte) return out;
  if (parte.filename && parte.body && parte.body.attachmentId) out.push({ id: parte.body.attachmentId, nome: parte.filename, tipo: parte.mimeType || '', dimensione: Number(parte.body.size) || 0 });
  (parte.parts || []).forEach(p => raccogliAllegati(p, out));
  return out;
}
function erroreLettura(r) {
  if (r.stato === 403) return 'Per leggere le risposte devi ricollegare la casella con «Accedi con Google» (Impostazioni → Studio → La mia casella mail) e consentire anche la lettura.';
  if (r.stato === 404) return 'Conversazione non trovata nella tua casella (spostata o eliminata?).';
  return erroreGoogle(r, 'Lettura della posta non riuscita (codice ' + r.stato + ').');
}
async function leggiThread({ accessToken, threadId, base }) {
  if (!/^[\w-]{3,64}$/.test(String(threadId || ''))) return { ok: false, errore: 'Identificativo conversazione non valido.' };
  const r = await richiesta(indirizzi(base).api + '/threads/' + threadId + '?format=full', { metodo: 'GET', intestazioni: { Authorization: 'Bearer ' + accessToken } });
  if (r.stato === 401) return { ok: false, scaduto: true, errore: 'Accesso a Google scaduto.' };
  const j = json(r.testo);
  if (r.stato !== 200 || !j) return { ok: false, errore: erroreLettura(r) };
  const messaggi = (j.messages || []).map((msg) => {
    const da = intestazione(msg, 'From');
    const mAddr = da.match(/<([^>]+)>/);
    return {
      id: msg.id, mio: (msg.labelIds || []).includes('SENT'), da, daIndirizzo: (mAddr ? mAddr[1] : da).trim().toLowerCase(),
      data: msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : '', oggetto: intestazione(msg, 'Subject'),
      anteprima: String(msg.snippet || '').slice(0, 300), allegati: raccogliAllegati(msg.payload, []),
    };
  });
  return { ok: true, threadId, messaggi };
}
async function scaricaAllegato({ accessToken, messageId, attachmentId, base }) {
  if (!/^[\w-]{3,64}$/.test(String(messageId || '')) || !/^[\w-]{3,2000}$/.test(String(attachmentId || ''))) return { ok: false, errore: 'Identificativo allegato non valido.' };
  const r = await richiesta(indirizzi(base).api + '/messages/' + messageId + '/attachments/' + attachmentId, { metodo: 'GET', intestazioni: { Authorization: 'Bearer ' + accessToken }, timeoutMs: 60000 });
  if (r.stato === 401) return { ok: false, scaduto: true, errore: 'Accesso a Google scaduto.' };
  const j = json(r.testo);
  if (r.stato !== 200 || !j || !j.data) return { ok: false, errore: erroreLettura(r) };
  return { ok: true, base64: String(j.data).replace(/-/g, '+').replace(/_/g, '/') };
}

/* Estrae code e state da un indirizzo incollato (anche solo la parte "?code=...&state=..."). */
function leggiRitorno(testo) {
  const t = String(testo || '').trim(); if (!t) return null;
  let q = t.includes('?') ? t.slice(t.indexOf('?') + 1) : t;
  q = q.split('#')[0];
  const p = new URLSearchParams(q);
  const code = p.get('code'), state = p.get('state'), errore = p.get('error');
  return (code && state) || errore ? { code, state, errore } : null;
}

module.exports = { urlAutorizzazione, scambiaCodice, aggiornaToken, revoca, inviaConApi, leggiThread, scaricaAllegato, leggiRitorno, SCOPE };
