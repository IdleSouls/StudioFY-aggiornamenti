/*
 * ============================================================================
 *  MAIL-GMAIL - invio email da Gmail / Google Workspace con "password per le app"
 * ============================================================================
 *  Zero dipendenze npm (solo "tls"/"net" nativi, come email.js e il resto del progetto).
 *  Parla SMTP direttamente con smtp.gmail.com:465 (TLS implicito): la mail parte dalla casella
 *  dell'utente e Gmail la salva da solo in "Posta inviata". La password NON è quella dell'account
 *  Google ma una "password per le app" (richiede la verifica in due passaggi attiva), che l'utente
 *  genera in Google e inserisce una sola volta in Studiofy: server.js la tiene cifrata su disco.
 *
 *  inviaGmail({ utente, password, nome, a, cc, oggetto, corpo }) non lancia eccezioni: ritorna
 *  sempre { inviata: bool, errore?: string }.   (host/porta/sicuro sovrascrivibili, solo per i test)
 * ============================================================================
 */
const tls = require('tls');
const net = require('net');
const crypto = require('crypto');

function codificaIntestazione(testo) {
  const t = String(testo || '').replace(/[\r\n]+/g, ' ');
  return /^[\x20-\x7e]*$/.test(t) ? t : '=?UTF-8?B?' + Buffer.from(t, 'utf8').toString('base64') + '?=';
}
function indirizzoValido(x) { return /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(String(x || '').trim()); }
function elencoIndirizzi(x) { return String(x || '').split(/[;,]/).map(s => s.trim()).filter(Boolean); }

function costruisciMessaggio({ utente, nome, a, cc, bcc, oggetto, corpo }) {
  const dominio = (utente.split('@')[1] || 'studiofy.local');
  const base64 = Buffer.from(String(corpo || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const righe = [
    'From: ' + (nome ? codificaIntestazione(nome).replace(/"/g, '') + ' ' : '') + '<' + utente + '>',
    'To: ' + a.join(', '),
  ];
  if (cc.length) righe.push('Cc: ' + cc.join(', '));
  if (bcc && bcc.length) righe.push('Bcc: ' + bcc.join(', ')); // solo per la Gmail API (la elimina dalla copia consegnata); l'SMTP lo toglie prima dell'invio
  righe.push(
    'Subject: ' + codificaIntestazione(oggetto),
    'Date: ' + new Date().toUTCString(),
    'Message-ID: <' + crypto.randomBytes(12).toString('hex') + '@' + dominio + '>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64,
  );
  return righe.join('\r\n');
}

function traduciErrore(err) {
  const m = String(err && err.message || err);
  if (/^535|Username and Password not accepted|BadCredentials/i.test(m)) return 'Accesso rifiutato da Google: controlla l\'indirizzo e la «password per le app» (non è la password normale dell\'account).';
  if (/^534|^5\d\d.*application-specific/i.test(m)) return 'Google chiede una «password per le app»: attiva la verifica in due passaggi e generane una.';
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i.test(m)) return 'Impossibile raggiungere Gmail (' + m + '): controlla la connessione internet.';
  return m;
}

function inviaGmail({ utente, password, nome, a, cc, bcc, oggetto, corpo, host, porta, sicuro, timeoutMs }) {
  return new Promise((resolve) => {
    utente = String(utente || '').trim(); password = String(password || '').replace(/\s+/g, '');
    const destinatari = elencoIndirizzi(a), copia = elencoIndirizzi(cc), nascosti = elencoIndirizzi(bcc);
    if (!indirizzoValido(utente) || !password) return resolve({ inviata: false, errore: 'Casella Gmail non configurata (indirizzo o password per le app mancanti).' });
    if (!destinatari.length) return resolve({ inviata: false, errore: 'Destinatario mancante.' });
    const nonValido = destinatari.concat(copia, nascosti).find(x => !indirizzoValido(x));
    if (nonValido) return resolve({ inviata: false, errore: 'Indirizzo email non valido: ' + nonValido });
    if (!String(oggetto || '').trim()) return resolve({ inviata: false, errore: 'Oggetto mancante.' });

    const messaggio = costruisciMessaggio({ utente, nome, a: destinatari, cc: copia, oggetto, corpo }); // senza Bcc nell'intestazione: i Ccn ricevono solo via RCPT
    const usaTls = sicuro !== false;
    let finito = false, buffer = '', inAttesa = null;
    const fine = (esito) => { if (finito) return; finito = true; try { sock.destroy(); } catch (e) { /* già chiuso */ } resolve(esito); };
    const sock = usaTls
      ? tls.connect({ host: host || 'smtp.gmail.com', port: porta || 465, servername: host || 'smtp.gmail.com' })
      : net.connect({ host: host || '127.0.0.1', port: porta });
    sock.setTimeout(timeoutMs || 20000, () => fine({ inviata: false, errore: 'Tempo scaduto parlando con Gmail.' }));
    sock.on('error', (err) => fine({ inviata: false, errore: traduciErrore(err) }));
    sock.on('close', () => fine({ inviata: false, errore: 'Connessione chiusa dal server prima della fine.' }));
    sock.setEncoding('utf8');
    // risposta SMTP completa = ultima riga con "NNN " (le intermedie sono "NNN-")
    sock.on('data', (d) => {
      buffer += d;
      const righe = buffer.split('\r\n');
      const complete = righe.slice(0, -1);
      const ultima = complete[complete.length - 1];
      if (ultima && /^\d{3} /.test(ultima) && inAttesa) { const cb = inAttesa; inAttesa = null; const testo = buffer; buffer = ''; cb(testo.trim(), parseInt(ultima.slice(0, 3), 10)); }
    });
    const aspetta = () => new Promise((ok) => { inAttesa = (testo, codice) => ok({ testo, codice }); });
    const invia = (riga) => sock.write(riga + '\r\n');
    const passo = async (comando, attesi) => {
      if (comando !== null) invia(comando);
      const r = await aspetta();
      if (!attesi.includes(r.codice)) throw new Error(r.testo.split('\r\n').pop());
      return r;
    };
    (async () => {
      try {
        await passo(null, [220]);
        await passo('EHLO studiofy.local', [250]);
        await passo('AUTH PLAIN ' + Buffer.from('\0' + utente + '\0' + password, 'utf8').toString('base64'), [235]);
        await passo('MAIL FROM:<' + utente + '>', [250]);
        for (const dest of destinatari.concat(copia, nascosti)) await passo('RCPT TO:<' + dest + '>', [250, 251]);
        await passo('DATA', [354]);
        sock.write(messaggio.replace(/\r\n\./g, '\r\n..').replace(/^\./, '..') + '\r\n.\r\n');
        await passo(null, [250]);
        try { invia('QUIT'); } catch (e) { /* non serve attendere */ }
        fine({ inviata: true });
      } catch (err) { fine({ inviata: false, errore: traduciErrore(err) }); }
    })();
  });
}

module.exports = { inviaGmail, costruisciMessaggio, indirizzoValido };
