/*
 * ============================================================================
 *  SERVER LOCALE - Gestionale Studio
 * ============================================================================
 *  Cosa fa: fa girare il gestionale come pagina web sulla rete del tuo studio,
 *  cosi' tu e Sabrina potete aprirlo da PC diversi e vedere gli stessi dati,
 *  aggiornati quasi in tempo reale.
 *
 *  Come si usa (nessuna installazione di librerie richiesta per lo studio):
 *    1) Serve Node.js installato sul PC che fa da server (il tuo). Se non ce
 *       l'hai: vai su https://nodejs.org, scarica la versione "LTS" e installala
 *       (Avanti, Avanti, Fine - le impostazioni di default vanno bene).
 *    2) Metti questo file (server.js) nella STESSA cartella di gestionale.htm.
 *    3) Apri un terminale in quella cartella e lancia:
 *           node server.js
 *       (su Windows: tasto destro nella cartella > "Apri nel terminale", poi
 *       scrivi il comando e premi Invio)
 *    4) Il terminale mostrera' uno o piu' indirizzi. Tu apri quello con
 *       "localhost". Sabrina, dal suo PC (sulla stessa rete WiFi/LAN dello
 *       studio), apre quello con l'indirizzo di rete (es. 192.168.x.x).
 *    5) IMPORTANTE: finche' il terminale resta aperto, il server e' acceso e
 *       i dati restano condivisi. Se lo chiudi, i dati restano salvati (nel
 *       file dati-studio.json) ma nessuno puo' piu' sincronizzarsi finche' non
 *       lo riavvii.
 *
 *  Portale cliente (accesso esterno reale, non solo l'anteprima interna): per attivarlo serve UNA
 *  libreria in piu', "jsdom" (usata per calcolare in modo sicuro solo i dati del singolo cliente,
 *  mai l'intero archivio - vedi i commenti piu' sotto). Se non ti interessa il portale cliente non
 *  serve installarla: tutto il resto (sync studio, backup, documenti) funziona lo stesso. Per
 *  attivarlo, in questa cartella:
 *           npm install jsdom
 *  poi riavvia il server: il terminale dira' chiaramente se il portale cliente e' attivo o no.
 *
 *  Dove sono salvati i dati: in un file "dati-studio.json" che questo script
 *  crea nella stessa cartella, alla prima scrittura. E' il tuo backup reale:
 *  copialo ogni tanto altrove se vuoi un'ulteriore sicurezza.
 * ============================================================================
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const vm = require('vm');
const { exec, execFile, execFileSync, spawn } = require('child_process');

// Presenza operatori online (task Matteo: pallini online/offline in chat) - stato SOLO in memoria,
// mai persistito: ogni operatore manda un "sono qui" (heartbeat) periodico dal client
// (avviaHeartbeatOperatore in gestionale.htm), chi non lo manda da più di PRESENZA_TTL_MS viene
// considerato offline. Sufficiente per uno studio di poche persone sulla stessa rete locale, senza
// bisogno di WebSocket o altro.
const PRESENZA_TTL_MS = 20 * 1000; // Matteo: "il semaforo è molto lento" - ridotto da 30s, insieme a
// heartbeat 15s->8s e polling 8s->4s lato client (vedi avviaHeartbeatOperatore/avviaPollingPresenza
// in gestionale.htm): margine di sicurezza comunque ampio (TTL 2.5x l'intervallo di heartbeat,
// tollera un heartbeat perso senza far sparire nessuno online per errore).
const presenzaOperatori = new Map(); // nome operatore -> { ts: timestamp ultimo heartbeat, deviceId }
function presenzaOnlineElenco() {
  const ora = Date.now();
  const online = {};
  for (const [nome, voce] of presenzaOperatori) {
    if (ora - voce.ts <= PRESENZA_TTL_MS) online[nome] = { deviceId: voce.deviceId || null };
  }
  return online;
}
// Task Matteo #114: impedire che lo stesso nome venga usato da due postazioni/browser diversi
// insieme (attribuzioni di chat/comunicazioni sballate se "Matteo" risulta attivo in due posti).
// Non è un vero login (nessuna password, resta scelta di fiducia), quindi il controllo è "soft":
// un secondo dispositivo che tenta di scegliere un nome già occupato da un ALTRO deviceId, con
// heartbeat ancora fresco, riceve occupato:true e può comunque insistere (vedi endpoint sotto).
function presenzaOccupataDaAltroDispositivo(nome, deviceId) {
  const voce = presenzaOperatori.get(nome);
  if (!voce) return false;
  if (Date.now() - voce.ts > PRESENZA_TTL_MS) return false;
  return !!voce.deviceId && voce.deviceId !== deviceId;
}

// Task Matteo (accesso ai referenti individuale, non solo il login unico di studio sulla porta
// team): sopra questo file di presenza "soft" (nessuna password, solo un avviso aggirabile) si
// aggiunge qui un livello OPZIONALE per referente - se un responsabile ha una password impostata
// (vedi FILE_RESPONSABILI_PASSWORD più sotto, definito dopo CARTELLA), scegliere quel nome richiede
// quella password E la sessione diventa VERAMENTE esclusiva: un secondo dispositivo che prova a
// usare lo stesso nome mentre la sessione è ancora viva (heartbeat recente) viene RIFIUTATO, non
// solo avvisato - "due pc non possono accedere a Matteo insieme" (parole di Matteo). Un responsabile
// senza password impostata continua a funzionare esattamente come prima (invariato, retrocompatibile).
// nome -> { token, deviceId, ultimoHeartbeat }. Solo in memoria (come presenzaOperatori): un
// riavvio del server chiude tutte le sessioni esclusive, chi era collegato dovrà solo reinserire la
// password al prossimo heartbeat/scelta operatore, nessun dato perso.
const SESSIONE_ESCLUSIVA_TTL_MS = 45 * 1000; // un po' più largo dell'heartbeat (15s) per tollerare un giro perso
const sessioneAttivaPerNome = new Map();
function sessioneEsclusivaValida(nome, token, deviceId) {
  const sess = sessioneAttivaPerNome.get(nome);
  if (!sess) return false;
  // La sessione NON scade per inattivita (PC in standby, scheda in background, pausa pranzo): la password si chiede una sola
  // volta per ogni avvio del server. Si perde solo se il server si riavvia o se un ALTRO dispositivo prende il nome
  // (cosa possibile solo quando questo non da segni di vita da oltre SESSIONE_ESCLUSIVA_TTL_MS: vedi /api/operatore-login).
  return sess.token === token && sess.deviceId === deviceId;
}

const PORTA = Number(process.env.STUDIOFY_PORTA) || 8420;
// CARTELLA: normalmente __dirname. Se questo file viene eseguito pacchettizzato come eseguibile
// singolo (Node.js Single Executable Applications - vedi licensing/installer.js per i dettagli e
// le istruzioni di build), __dirname non punta più a un percorso reale su disco: in quel caso si usa
// la cartella dell'eseguibile stesso, che è dove stanno gestionale.htm e tutti i file dell'app.
function rilevaCartella() {
  try {
    const sea = require('node:sea');
    if (sea && typeof sea.isSea === 'function' && sea.isSea()) return path.dirname(process.execPath);
  } catch (err) { /* non pacchettizzato come SEA - esecuzione normale via "node server.js" */ }
  return __dirname;
}
const CARTELLA = rilevaCartella();
const È_SEA = (() => {
  try { const sea = require('node:sea'); return !!(sea && typeof sea.isSea === 'function' && sea.isSea()); }
  catch (err) { return false; }
})();
/* Aggiornamenti in due tempi (richiesta Matteo): "Scarica" mette i file verificati nella cartella "aggiornamento-pronto" SENZA
   toccare quelli in uso; l'aggiornamento prende piede al prossimo avvio del server, ed e questo blocco (eseguito per primo,
   prima di caricare tutto il resto) ad applicarlo. Se server.js stesso e cambiato, il file nuovo viene ricaricato subito. */
const CARTELLA_AGG_PRONTO = path.join(CARTELLA, 'aggiornamento-pronto');
/* File di codice dell'app: i 4 storici + (dalla 1.26) la pagina divisa in gestionale.css e gestionale-NN-nome.js. Elenco dinamico dalla cartella. */
const RE_FILE_CODICE = /^(server\.js|gestionale\.htm|gestionale\.css|portale-cliente\.htm|prenota\.htm|portale-sw\.js|mail-gmail\.js|mail-google\.js|gestionale-\d\d-[a-z0-9-]+\.js)$/;
function èFileCodice(nome) { return typeof nome === 'string' && RE_FILE_CODICE.test(nome); }
function elencoFileCodice(cartella) {
  const base = ['gestionale.htm', 'server.js', 'portale-cliente.htm', 'prenota.htm', 'portale-sw.js', 'mail-gmail.js', 'mail-google.js'];
  try { fs.readdirSync(cartella).filter(èFileCodice).forEach((f) => { if (!base.includes(f)) base.push(f); }); } catch (err) { /* cartella non leggibile: solo i file base */ }
  return base;
}
function leggiAggiornamentoPronto() {
  try { const m = JSON.parse(fs.readFileSync(path.join(CARTELLA_AGG_PRONTO, 'manifesto-pronto.json'), 'utf8')); return m && m.versione && Array.isArray(m.file) ? m : null; }
  catch (err) { return null; }
}
function versioneNumeri(v) { return String(v || '').split('.').map(n => parseInt(n, 10) || 0); }
function versionePiuNuova(a, b) { const x = versioneNumeri(a), y = versioneNumeri(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; } return false; }
function applicaAggiornamentoPronto() {
  const m = leggiAggiornamentoPronto();
  if (!m) return { applicato: false, serverCambiato: false };
  const pulisci = () => { try { fs.rmSync(CARTELLA_AGG_PRONTO, { recursive: true, force: true }); } catch (err) { /* ignorato */ } };
  let versioneAttuale = '0';
  try { versioneAttuale = (fs.readFileSync(path.join(CARTELLA, 'server.js'), 'utf8').match(/^const VERSIONE_LOCALE = '([^']+)'/m) || [])[1] || '0'; } catch (err) { /* ignorato */ }
  if (!versionePiuNuova(m.versione, versioneAttuale)) { pulisci(); return { applicato: false, serverCambiato: false }; }
  const pronti = [];
  for (const voce of m.file) {
    if (!voce || !èFileCodice(voce.nome)) continue;
    let contenuto;
    try { contenuto = fs.readFileSync(path.join(CARTELLA_AGG_PRONTO, voce.nome)); } catch (err) { console.log('Aggiornamento pronto incompleto (' + voce.nome + '): non applicato.'); return { applicato: false, serverCambiato: false }; }
    if (crypto.createHash('sha256').update(contenuto).digest('hex').toLowerCase() !== String(voce.sha256 || '').toLowerCase()) { console.log('Aggiornamento pronto alterato (' + voce.nome + '): scartato.'); pulisci(); return { applicato: false, serverCambiato: false }; }
    pronti.push({ nome: voce.nome, contenuto });
  }
  if (!pronti.length) { pulisci(); return { applicato: false, serverCambiato: false }; }
  for (const f of pronti) { const dest = path.join(CARTELLA, f.nome); fs.writeFileSync(dest + '.aggiornamento-tmp', f.contenuto); fs.renameSync(dest + '.aggiornamento-tmp', dest); }
  pulisci();
  try { fs.appendFileSync(path.join(CARTELLA, 'logs', 'studiofy.log'), '[' + new Date().toISOString() + '] Aggiornamento applicato all\'avvio: versione ' + m.versione + ' (' + pronti.map(f => f.nome).join(', ') + ')\n'); } catch (err) { /* log non disponibile ancora: va bene */ }
  console.log('Aggiornamento applicato: versione ' + m.versione + '.');
  return { applicato: true, serverCambiato: pronti.some(f => f.nome === 'server.js') };
}
const ESITO_AGG_AVVIO = applicaAggiornamentoPronto();
if (ESITO_AGG_AVVIO.serverCambiato && !È_SEA) {
  // server.js e stato sostituito: questo processo ha ancora il codice vecchio in memoria, quindi si rilancia il file nuovo e si esce.
  try { spawn(process.execPath, [path.join(CARTELLA, 'server.js'), ...process.argv.slice(2)], { cwd: CARTELLA, detached: true, stdio: 'ignore', windowsHide: false }).unref(); }
  catch (err) { console.log('Rilancio dopo aggiornamento non riuscito: ' + err.message + ' - riavvia a mano.'); }
  process.exit(0);
}

/* Task Matteo ("il riavvio del server non funziona, si chiude e basta"): prima il pulsante "Riavvia
   server" chiudeva SOLO il processo, per design - il riavvio vero e proprio andava fatto a mano
   (rilanciare "node server.js" o ririaprire l'eseguibile). Confuso per chi si aspetta un vero
   riavvio con un click. Ora, appena prima di chiudersi, il processo rilancia se stesso come
   processo FIGLIO staccato (detached, così sopravvive alla chiusura del genitore) e SOLO DOPO
   chiama process.exit(0): il nuovo processo riparte sulla stessa porta con lo stesso comando con
   cui è stato avviato questo (eseguibile pacchettizzato, o "node server.js" con gli stessi
   argomenti). Se il rilancio automatico fallisce per qualunque motivo (es. ambiente sandboxato che
   nega spawn di nuovi processi) logga l'errore ma non blocca comunque la chiusura - non peggio di
   come si comportava prima. */
function rilanciaProcesso() {
  try {
    const comando = process.execPath;
    const argomenti = È_SEA ? process.argv.slice(1) : [__filename, ...process.argv.slice(2)];
    const figlio = spawn(comando, argomenti, { cwd: CARTELLA, detached: true, stdio: 'ignore', windowsHide: false });
    figlio.unref();
    scriviLog(`Rilancio automatico del server avviato (nuovo processo PID ${figlio.pid}).`);
    return true;
  } catch (err) {
    scriviLog('Rilancio automatico del server FALLITO: ' + err.message + ' — va riavviato a mano.');
    return false;
  }
}
/* Richiesta di Matteo: non un pulsante "copia comando" da incollare a mano in un terminale, ma un
   pulsante che apre ngrok direttamente da Studiofy. Stesso schema di rilanciaProcesso() qui sopra:
   processo FIGLIO STACCATO (detached), così il tunnel sopravvive anche a un riavvio del server.
   processiNgrok tiene traccia di cosa Studiofy stesso ha lanciato (per porta), giusto per evitare di
   aprirne un secondo per la stessa porta con un doppio clic - non è né può essere un indicatore
   affidabile dello stato vero del tunnel (quello lo dà solo /api/ngrok-tunnels, che interroga ngrok
   stesso): ngrok potrebbe comunque essere stato avviato a mano da terminale, o essere caduto senza
   che questo processo se ne accorga. */
const processiNgrok = new Map(); // porta -> { pid, avviatoIl, terminato }
// Spostata qui (prima stava dentro gestisciRichiesta, usata solo da /api/ngrok-tunnels) perché ora
// serve anche ad avviaNgrok() per sapere se il tunnel è davvero partito - vedi commento lì sotto.
// Interroga ngrok sulla STESSA macchina, sulla sua API di ispezione locale (porta fissa 4040, non
// configurabile dall'esterno: è ngrok stesso a tenerla sempre lì quando è in esecuzione).
function interrogaNgrokLocale() {
  return new Promise((resolve, reject) => {
    const richiesta = http.get('http://127.0.0.1:4040/api/tunnels', { timeout: 1500 }, (risposta) => {
      const pezzi = [];
      risposta.on('data', (d) => pezzi.push(d));
      risposta.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(pezzi).toString('utf8'))); }
        catch (err) { reject(new Error('Risposta di ngrok non leggibile.')); }
      });
      risposta.on('error', reject);
    });
    richiesta.on('timeout', () => richiesta.destroy(new Error('ngrok non risponde (non è in esecuzione su questo PC?).')));
    richiesta.on('error', () => reject(new Error('ngrok non risulta in esecuzione su questo PC.')));
  });
}
function avviaNgrok(porta) {
  return new Promise((resolve) => {
    const lancia = () => {
    // Bug trovato ANCORA dopo tre giri di fix precedenti (shell:true per l'ENOENT, la risoluzione
    // "exit" non risolveva mai la promise, poi la cattura di stdout+stderr con 'close' al posto di
    // 'exit'): Matteo continuava a vedere lo stesso messaggio generico ("si è chiuso subito dopo
    // l'avvio [...] senza scrivere nulla su schermo"), segno che il buffer restava vuoto SEMPRE,
    // non per un problema di ordine degli eventi ma perché il processo non arrivava proprio a
    // scrivere nulla prima di sparire. La causa vera: Studiofy.exe è un'app Electron, e server.js
    // (quindi anche questa funzione) gira DENTRO lo stesso processo di Electron - vedi
    // electron-app/main.js, avviaServer() fa require(server.js) nello stesso processo, non lo
    // lancia come eseguibile separato. Su Windows, Electron assegna i propri processi (e di norma
    // anche i loro figli) a un "Job Object" di sistema con il limite KILL_ON_JOB_CLOSE: un
    // processo figlio nato da dentro Electron eredita quel job e Windows può terminarlo quasi
    // subito, PRIMA che faccia in tempo a scrivere alcunché - risultato tipico: nessun output e
    // codice di uscita 1, esattamente quello che si vedeva. "detached:true" su Windows prova a
    // uscire dal job solo se il job stesso lo permette esplicitamente (flag BREAKAWAY_OK), ed
    // Electron di norma non lo permette - ecco perché detached:true da solo non bastava. Prova
    // indiretta: ngrok lanciato A MANO da Matteo in un terminale normale (fuori da qualunque job
    // di Electron) ha sempre dato l'errore vero per esteso (ERR_NGROK_334) - mai questo silenzio.
    //
    // Fix: invece di tenere ngrok come figlio diretto (o figlio di un cmd.exe comunque dentro il
    // nostro stesso albero di processi), lo si lancia tramite il comando Windows "start": è il
    // sistema operativo stesso a occuparsi della creazione del processo finale, che così non
    // eredita il job di Electron - il rimedio più citato per questo preciso problema (processi
    // "a vita lunga" lanciati da dentro un'app Electron su Windows che muoiono subito). "/B" evita
    // che si apra una finestra di console (resta invisibile, coerente con windowsHide altrove).
    // Il rovescio della medaglia: con "start" il processo che TENIAMO D'OCCHIO (cmd.exe) termina
    // subito, con successo, non appena ha DATO IL VIA a ngrok - non quando ngrok stesso parte o
    // fallisce - quindi non si può più dedurre nulla dal suo codice di uscita, né leggere il suo
    // output in pipe come nei tentativi precedenti. Si usa invece l'opzione nativa "--log=<file>"
    // di ngrok per fargli scrivere il proprio log reale su disco indipendentemente da come viene
    // lanciato, e si interroga la sua API locale (la stessa di /api/ngrok-tunnels) per sapere con
    // certezza se il tunnel è davvero su: se non lo è entro pochi secondi, si legge quel file di
    // log per il motivo vero. Su macOS/Linux (dove questo problema di Job Object non esiste) si
    // mantiene il lancio diretto di sempre.
    const fileLogNgrok = path.join(CARTELLA_LOG, 'ngrok-' + porta + '.log');
    try { fs.mkdirSync(CARTELLA_LOG, { recursive: true }); fs.writeFileSync(fileLogNgrok, '', 'utf8'); } catch (err) { /* best-effort: se non si riesce a pulirlo si legge comunque quel che c'è */ }

    // Terzo tentativo (Matteo: "la console non si è aperta e i link non funzionano"): il lancio via
    // PowerShell falliva in silenzio (nessun log di ngrok, nessun errore). Si usa ora lo STESSO
    // meccanismo già collaudato dal launcher "Avvia Studiofy (senza finestra nera).vbs": un piccolo
    // script VBS lanciato con wscript che fa WScript.Shell.Run(..., 0 = finestra nascosta). Così
    // ngrok gira in una console nascosta (nessuna finestra da chiudere per sbaglio) e
    // l'eventuale errore di cmd/ngrok finisce in logs/ngrok-<porta>.err, letto se il tunnel non parte.
    const fileErrNgrok = path.join(CARTELLA_LOG, 'ngrok-' + porta + '.err');
    const fileVbsNgrok = path.join(CARTELLA_LOG, 'ngrok-avvio.vbs');
    try { fs.writeFileSync(fileErrNgrok, '', 'utf8'); } catch (err) { /* best-effort */ }
    let comandoLanciatore, argomentiLanciatore;
    if (process.platform === 'win32') {
      const q = (p) => '""' + p + '""'; // virgolette raddoppiate: sintassi VBS dentro una stringa
      const riga = 'cmd /d /c ngrok http ' + String(porta) + ' --log=' + q(fileLogNgrok) + ' > ' + q(fileErrNgrok) + ' 2>&1';
      try { fs.writeFileSync(fileVbsNgrok, 'CreateObject("WScript.Shell").Run "' + riga + '", 0, False\r\n', 'latin1'); }
      catch (err) { resolve({ ok: false, errore: 'Impossibile preparare l\'avvio di ngrok: ' + err.message }); return; }
      comandoLanciatore = 'wscript.exe';
      argomentiLanciatore = ['//B', '//Nologo', fileVbsNgrok];
    } else {
      comandoLanciatore = 'ngrok';
      argomentiLanciatore = ['http', String(porta), '--log=' + fileLogNgrok];
    }

    let risolto = false;
    let figlio;
    try {
      figlio = spawn(comandoLanciatore, argomentiLanciatore, { cwd: CARTELLA, detached: true, stdio: 'ignore', windowsHide: true });
      scriviLog('avviaNgrok: ' + comandoLanciatore + ' ' + argomentiLanciatore.join(' '));
    } catch (err) {
      resolve({ ok: false, errore: 'Impossibile avviare ngrok: ' + err.message });
      return;
    }
    const voce = { pid: figlio.pid, avviatoIl: new Date().toISOString(), terminato: false };
    processiNgrok.set(porta, voce);
    figlio.once('error', (err) => {
      voce.terminato = true;
      if (risolto) return;
      risolto = true;
      const messaggio = err.code === 'ENOENT'
        ? 'ngrok non è installato o non è nel PATH di sistema su questo PC: scaricalo da ngrok.com e riprova.'
        : ('Impossibile avviare ngrok: ' + err.message);
      resolve({ ok: false, errore: messaggio });
    });
    figlio.unref();

    // Fino a ~5 secondi (10 tentativi ogni 500ms) per dare tempo a ngrok di aprire il tunnel e
    // comparire sulla sua API locale - stesso schema di tentativi già usato lato client su
    // /api/ngrok-tunnels, solo fatto anche qui lato server per poter dare un errore vero.
    let tentativi = 0;
    const MAX_TENTATIVI = 16; // PowerShell impiega ~1s in più ad avviarsi
    const controllaTunnelAttivo = () => {
      if (risolto) return;
      tentativi++;
      interrogaNgrokLocale().then((dati) => {
        if (risolto) return;
        const attivo = (dati.tunnels || []).some((t) => {
          const m = /:(\d+)\s*$/.exec(String((t.config && t.config.addr) || ''));
          return m && Number(m[1]) === porta;
        });
        if (attivo) {
          risolto = true;
          resolve({ ok: true, pid: figlio.pid });
          return;
        }
        riprovaOFallisci();
      }).catch(() => { riprovaOFallisci(); });
    };
    const riprovaOFallisci = () => {
      if (risolto) return;
      if (tentativi < MAX_TENTATIVI) { setTimeout(controllaTunnelAttivo, 500); return; }
      risolto = true;
      voce.terminato = true;
      let dettaglio = '';
      try { dettaglio = (fs.readFileSync(fileErrNgrok, 'utf8').trim() + '\n' + fs.readFileSync(fileLogNgrok, 'utf8').trim()).trim(); } catch (err) { /* ignora: nessun log leggibile */ }
      const messaggio = dettaglio
        ? 'ngrok non ha esposto il tunnel entro pochi secondi. Ultime righe del suo log: ' + dettaglio.split('\n').slice(-6).join(' / ')
        : 'ngrok non ha esposto il tunnel entro pochi secondi, e non ha scritto nulla nel suo log: controlla di avere configurato l\'authtoken con "ngrok config add-authtoken <token>" e che questa porta non sia già usata da un altro tunnel ngrok avviato a mano.';
      resolve({ ok: false, errore: messaggio });
    };
    setTimeout(controllaTunnelAttivo, 500);
    };
    // Già attivo davvero? Si chiede a ngrok stesso (non si fida di una nota interna: se l'utente
    // ha chiuso ngrok, la nota sarebbe stantia e il pulsante direbbe "già avviato" a vuoto).
    interrogaNgrokLocale().then((dati) => {
      const attivo = (dati.tunnels || []).some((t) => {
        const m = /:(\d+)\s*$/.exec(String((t.config && t.config.addr) || ''));
        return m && Number(m[1]) === porta;
      });
      if (attivo) resolve({ ok: true, giaAttivo: true });
      else lancia();
    }).catch(() => lancia());
  });
}
const FILE_PAGINA = path.join(CARTELLA, 'gestionale.htm');
// --- Disposizione delle cartelle ---------------------------------------------------------------
// Installazione "a cartelle separate" (creata dall'installer: Applicazione / Dati / Documenti clienti /
// Backup / Log) oppure "piatta" come sempre (tutto accanto a server.js: uso di Matteo e vecchie
// installazioni). L'installer indica le cartelle con queste variabili d'ambiente; se non ci sono, ogni
// percorso resta ESATTAMENTE quello di prima.
const CARTELLA_DATI = process.env.STUDIOFY_DIR_DATI || CARTELLA; // dati-studio.json, license.json, impostazioni, chiavi
const FILE_DATI = path.join(CARTELLA_DATI, 'dati-studio.json');
const FILE_DATI_TMP = path.join(CARTELLA_DATI, 'dati-studio.json.tmp');
// Vista per l'MCP locale (Claude): quando il gestionale gira via questo server (HTTP_SYNC_ATTIVO),
// ad ogni salvataggio il browser manda anche la vista già calcolata da esportaVistaMCP() (unica
// fonte della logica di classificazione, resta sempre e solo in gestionale.htm - vedi commento lì)
// e questo server la scrive nello STESSO file che "Esporta per MCP" scarica a mano. Così il tool
// MCP legge sempre l'ultima disponibile, live quando il server è acceso, da export manuale quando
// non lo è: nessuna modifica serve al server MCP stesso, punta già a questo file.
const CARTELLA_MCP_SERVER = path.join(CARTELLA, 'mcp-server');
const FILE_MCP_VISTA = path.join(CARTELLA_MCP_SERVER, 'gestionale-mcp.json');
const FILE_MCP_VISTA_TMP = path.join(CARTELLA_MCP_SERVER, 'gestionale-mcp.json.tmp');
const FILE_LAUNCHER_COLLEGA = path.join(CARTELLA, 'Apri Gestionale (rete studio).html');
const CARTELLA_DOCUMENTI = process.env.STUDIOFY_DIR_DOCUMENTI || path.join(CARTELLA, 'documenti-clienti');
const FILE_PORTALE_CLIENTE = path.join(CARTELLA, 'portale-cliente.htm');
const FILE_PRENOTA = path.join(CARTELLA, 'prenota.htm');
const FILE_PORTALE_SW = path.join(CARTELLA, 'portale-sw.js'); // task PWA: service worker statico del portale
const FILE_PUSH = path.join(CARTELLA_DATI, 'push-abbonamenti.json'); // task notifiche push: chiavi VAPID + sottoscrizioni
const FILE_PUSH_TMP = path.join(CARTELLA_DATI, 'push-abbonamenti.json.tmp');

// ---------------------------------------------------------------------------
// Log su file (task #158): senza questo, un problema all'avvio (es. licenza non valida) capitato
// con Studiofy lanciato come app desktop (Studiofy.exe, senza nessuna finestra di console) è invisibile
// del tutto - né errore a schermo né riga di terminale, il processo semplicemente sparisce. Ogni
// riga importante finisce anche qui, cosi' c'e' sempre qualcosa da guardare (o da mandare a chi
// assiste) anche quando non c'e' nessun terminale aperto. Scrittura "best effort": se fallisce (es.
// cartella non scrivibile) non deve mai far crashare l'app per colpa del log stesso.
const CARTELLA_LOG = process.env.STUDIOFY_DIR_LOG || path.join(CARTELLA, 'logs');
const FILE_LOG = path.join(CARTELLA_LOG, 'studiofy.log');
const MAX_RIGHE_LOG = 5000; // oltre questa soglia si accorcia da solo, tenendo le più recenti
function scriviLog(riga) {
  try {
    fs.mkdirSync(CARTELLA_LOG, { recursive: true });
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    fs.appendFileSync(FILE_LOG, '[' + timestamp + '] ' + riga + '\n', 'utf8');
    // Accorcia ogni tanto (non a ogni riga: sarebbe uno spreco) invece di lasciarlo crescere per sempre.
    if (Math.random() < 0.02) {
      const righe = fs.readFileSync(FILE_LOG, 'utf8').split('\n');
      if (righe.length > MAX_RIGHE_LOG) {
        fs.writeFileSync(FILE_LOG, righe.slice(righe.length - MAX_RIGHE_LOG).join('\n'), 'utf8');
      }
    }
  } catch (err) { /* log best-effort: un problema qui non deve mai bloccare l'app */ }
}
// Cattura anche i crash non previsti (bug non gestiti altrove) invece di lasciarli sparire nel nulla
// come e' successo con il controllo licenza prima di questo fix - vedi commento sopra fermaConErrore.
process.on('uncaughtException', (err) => {
  scriviLog('ERRORE NON GESTITO: ' + (err && err.stack ? err.stack : err));
  console.error('Errore non gestito:', err);
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  scriviLog('PROMISE NON GESTITA: ' + (err && err.stack ? err.stack : err));
  console.error('Promise non gestita:', err);
});
scriviLog('Avvio di Studiofy...');

// ---------------------------------------------------------------------------
// Licenza (task #139): questo controllo è ATTIVO SOLO nelle installazioni vendute a un cliente,
// cioè quelle che hanno "licensing/chiave-pubblica.pem" accanto a server.js (ce la mette
// l'installer sulla chiavetta USB - vedi licensing/installer.js). Se quel file non c'è - il caso
// di Matteo che sviluppa/usa Studiofy, o di chiunque lavori su questo codice - il
// controllo è completamente saltato: nessuna licenza richiesta, comportamento identico a prima.
// Il file di licenza stesso ("license.json", generato da licensing/genera-licenza.js) è legato
// all'hardware di UNA macchina tramite fingerprint: copiare l'intera installazione su un altro PC
// non basta a farla funzionare lì, perché il fingerprint calcolato non corrisponderà più.
(function verificaLicenzaAllAvvio() {
  const FILE_CHIAVE_PUBBLICA = path.join(CARTELLA, 'licensing', 'chiave-pubblica.pem');
  if (!process.env.STUDIOFY_CHIAVE_PUBBLICA && !fs.existsSync(FILE_CHIAVE_PUBBLICA)) return; // installazione non licenziata (sviluppo/uso interno) - nessun controllo

  const FILE_LICENZA = path.join(CARTELLA_DATI, 'license.json');
  const licensingLib = require(path.join(CARTELLA, 'licensing', 'lib.js'));
  const chiavePubblica = process.env.STUDIOFY_CHIAVE_PUBBLICA || fs.readFileSync(FILE_CHIAVE_PUBBLICA, 'utf8');

  function fermaConErrore(messaggio) {
    console.log('');
    console.log('============================================================');
    console.log('  STUDIOFY - LICENZA NON VALIDA');
    console.log('============================================================');
    console.log('');
    console.log('  ' + messaggio);
    console.log('');
    console.log('  Il codice macchina di questo computer è:');
    console.log('    ' + licensingLib.calcolaFingerprint());
    console.log('');
    console.log('  Comunicalo a chi ti ha fornito Studiofy per ricevere un file');
    console.log('  "license.json" valido da mettere in questa stessa cartella.');
    console.log('');
    scriviLog('AVVIO BLOCCATO - licenza non valida: ' + messaggio + ' (codice macchina: ' + licensingLib.calcolaFingerprint() + ')');
    // Con Studiofy.exe (Electron) non c'è una console da leggere: senza questa finestra il programma
    // sembrerebbe chiudersi da solo, senza dire perché né mostrare il codice macchina da comunicare.
    try {
      if (process.versions && process.versions.electron) {
        const { dialog } = require('electron');
        dialog.showErrorBox('Studiofy - licenza non attiva',
          messaggio + '\n\nIl codice macchina di questo computer è:\n\n' + licensingLib.calcolaFingerprint() +
          '\n\nComunicalo a chi ti ha fornito Studiofy: riceverai un file "license.json" da mettere nella cartella ' + CARTELLA_DATI + '.');
      }
    } catch (e) { /* best effort */ }
    process.exit(1);
  }

  if (!fs.existsSync(FILE_LICENZA)) {
    fermaConErrore('Manca il file "license.json" in questa cartella.');
  }
  let licenzaGrezza;
  try {
    licenzaGrezza = JSON.parse(fs.readFileSync(FILE_LICENZA, 'utf8'));
  } catch (err) {
    return fermaConErrore('Il file "license.json" è illeggibile o corrotto.');
  }
  const esito = licensingLib.verificaLicenza(licenzaGrezza, chiavePubblica);
  if (!esito.valida) {
    return fermaConErrore('Licenza non valida: ' + esito.motivo + '.');
  }
  console.log('Licenza Studiofy attiva per: ' + esito.dati.studio + (esito.dati.scadenza ? (' (scade il ' + esito.dati.scadenza + ')') : ''));
  scriviLog('Licenza attiva per: ' + esito.dati.studio);
})();

// ---------------------------------------------------------------------------
// Aggiornamenti (task #158): Studiofy controlla, solo su richiesta esplicita dell'utente (mai da
// solo/in background), se sul repository GitHub di Matteo c'è una versione più recente di
// gestionale.htm/server.js/portale-cliente.htm - e se l'utente conferma, la scarica e la applica.
// L'URL sotto va sostituito con quello reale del repository di Matteo (una volta creato) - finché
// resta questo placeholder il controllo fallisce con un messaggio chiaro invece di un errore
// tecnico, non c'è nessun crash.
// Repository PUBBLICO che contiene solo i file del programma e il manifesto firmato (dic. 2026):
// il repository del codice (IdleSouls/StudioFY) è privato e un download anonimo riceverebbe 404.
// Si pubblica con: node pubblica-aggiornamento.js "note"
const URL_MANIFESTO_AGGIORNAMENTI = 'https://raw.githubusercontent.com/IdleSouls/StudioFY-aggiornamenti/main/versione.json';
// Cambiala qui a ogni nuova versione pubblicata (deve combaciare con quella scritta nel
// "versione.json" caricato su GitHub, altrimenti il confronto non ha senso).
const VERSIONE_LOCALE = '1.29.1';
// Solo questi file possono essere sovrascritti da un aggiornamento - mai un nome libero/a piacere
// del manifesto, per non correre il rischio (anche solo teorico, es. account GitHub compromesso)
// di far scrivere un file arbitrario altrove sul PC del cliente.
// (whitelist degli aggiornamenti: èFileCodice, definita in cima)
// Anche l'host da cui si scaricano i file va verificato, non solo il nome: evita che un manifesto
// alterato reindirizzi il download altrove.
const HOST_CONSENTITO_AGGIORNAMENTI = 'raw.githubusercontent.com';

function scaricaTesto(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (err) { return reject(new Error('URL non valido: ' + url)); }
    if (u.protocol !== 'https:') return reject(new Error('Consentito solo https:// (' + url + ')'));
    const richiesta = https.get(url, { timeout: timeoutMs || 10000 }, (risposta) => {
      if (risposta.statusCode >= 300 && risposta.statusCode < 400 && risposta.headers.location) {
        risposta.resume();
        return scaricaTesto(risposta.headers.location, timeoutMs).then(resolve, reject);
      }
      if (risposta.statusCode !== 200) {
        risposta.resume();
        return reject(new Error('Il server ha risposto ' + risposta.statusCode + ' per ' + url));
      }
      const pezzi = [];
      risposta.on('data', (d) => pezzi.push(d));
      risposta.on('end', () => resolve(Buffer.concat(pezzi)));
      risposta.on('error', reject);
    });
    richiesta.on('timeout', () => richiesta.destroy(new Error('Tempo scaduto contattando ' + url)));
    richiesta.on('error', reject);
  });
}

// Chiave pubblica per licenze e firma aggiornamenti: quella incorporata nell'app (passata da
// Studiofy.exe in STUDIOFY_CHIAVE_PUBBLICA, non modificabile dall'utente) ha la precedenza sul file
// nella cartella. Null = installazione senza licenza (uso interno).
function chiavePubblicaLicenza() {
  if (process.env.STUDIOFY_CHIAVE_PUBBLICA) return process.env.STUDIOFY_CHIAVE_PUBBLICA;
  try {
    const f = path.join(CARTELLA, 'licensing', 'chiave-pubblica.pem');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  } catch (e) { return null; }
}
async function verificaAggiornamentoDisponibile() {
  const grezzo = await scaricaTesto(URL_MANIFESTO_AGGIORNAMENTI, 10000);
  let manifesto;
  try { manifesto = JSON.parse(grezzo.toString('utf8')); } catch (err) { throw new Error('Il manifesto degli aggiornamenti non è un JSON valido.'); }
  if (!manifesto || typeof manifesto.versione !== 'string' || !Array.isArray(manifesto.file)) {
    throw new Error('Il manifesto degli aggiornamenti non ha il formato atteso.');
  }
  // Firma del manifesto: obbligatoria nelle installazioni con licenza (hanno la chiave pubblica).
  const chiavePub = chiavePubblicaLicenza();
  if (chiavePub) {
    const lib = require(path.join(CARTELLA, 'licensing', 'lib.js'));
    if (!lib.verificaFirmaOggetto(manifesto, chiavePub)) {
      throw new Error('Aggiornamento rifiutato: il manifesto non e\' firmato correttamente (potrebbe essere stato manomesso).');
    }
  }
  return manifesto;
}

// Confronta due stringhe di versione "x.y.z": vero solo se remota è STRETTAMENTE maggiore della
// locale - non semplicemente diversa. Task nato dall'incidente del 25/09/2026: un vecchio
// manifesto di test rimasto su GitHub con "versione":"1.0.0" (identica a VERSIONE_LOCALE) non
// avrebbe dovuto risultare "disponibile" in nessun caso, ma un controllo automatico scritto senza
// passare da QUESTA stessa funzione lo ha scaricato lo stesso. Ogni punto che decide se applicare
// un aggiornamento (manuale o automatico) deve passare da qui, un'unica fonte di verità.
function statoAggiornamentoScaricato() {
  const m = leggiAggiornamentoPronto();
  if (!m || !versionePiuNuova(m.versione, VERSIONE_LOCALE)) return null;
  return { versione: m.versione, scaricatoIl: m.scaricatoIl || null, note: m.note || '' };
}
function versioneENuova(remota, locale) {
  const norm = (v) => String(v || '0').trim().split('.').map((n) => parseInt(n, 10) || 0);
  const a = norm(remota), b = norm(locale);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false; // uguali: non è un aggiornamento
}

async function scaricaAggiornamento(manifesto) {
  // Task Matteo (incidente 25/09/2026): MAI sovrascrivere i file di codice senza prima metterli in
  // sicurezza - senza questo, un manifesto sbagliato (vecchio, corrotto, o un domani un account
  // GitHub compromesso) cancella l'unica copia buona senza lasciare nulla da cui tornare indietro.
  eseguiBackup('prima di un aggiornamento verso la versione ' + manifesto.versione);
  scriviLog('Download aggiornamento verso la versione ' + manifesto.versione + '...');
  // Fase 1: scarica e VERIFICA tutto prima di toccare un solo file (un aggiornamento a metà, con
  // gestionale.htm nuovo e server.js vecchio, è peggio di nessun aggiornamento). Ogni file deve
  // avere lo sha256 nel manifesto: se non combacia (manifesto e file non ancora allineati sulla
  // CDN di GitHub, o file alterato) si annulla tutto e si riprova più tardi. I .js devono anche
  // compilare: un server.js con errore di sintassi non deve mai sostituire quello funzionante.
  const scaricati = [];
  for (const voce of manifesto.file) {
    if (!voce || typeof voce.nome !== 'string' || typeof voce.url !== 'string') continue;
    if (!èFileCodice(voce.nome)) {
      scriviLog('Aggiornamento: ignorato file non in whitelist "' + voce.nome + '".');
      continue;
    }
    let u;
    try { u = new URL(voce.url); } catch (err) { continue; }
    if (u.hostname !== HOST_CONSENTITO_AGGIORNAMENTI) {
      scriviLog('Aggiornamento: ignorato "' + voce.nome + '", host non consentito (' + u.hostname + ').');
      continue;
    }
    if (typeof voce.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(voce.sha256)) {
      throw new Error('Il manifesto non riporta lo sha256 di ' + voce.nome + ': aggiornamento annullato per sicurezza.');
    }
    const contenuto = await scaricaTesto(voce.url, 20000);
    if (!contenuto || contenuto.length === 0) { throw new Error('Download vuoto per ' + voce.nome + '.'); }
    const hash = crypto.createHash('sha256').update(contenuto).digest('hex');
    if (hash.toLowerCase() !== voce.sha256.toLowerCase()) {
      throw new Error('Il file ' + voce.nome + ' scaricato non combacia con il manifesto (sha256 diverso): aggiornamento annullato, riprova tra qualche minuto.');
    }
    if (/\.js$/.test(voce.nome)) {
      try { new vm.Script(contenuto.toString('utf8'), { filename: voce.nome }); }
      catch (err) { throw new Error('Il file ' + voce.nome + ' non è JavaScript valido (' + err.message + '): aggiornamento annullato.'); }
    }
    scaricati.push({ nome: voce.nome, contenuto });
  }
  if (!scaricati.length) throw new Error('Il manifesto non contiene nessun file aggiornabile.');
  // Fase 2: i file verificati vanno nella cartella "aggiornamento-pronto" (niente sovrascritture dei file in uso):
  // l'aggiornamento si attua al prossimo riavvio del server (vedi applicaAggiornamentoPronto in cima al file).
  try { fs.rmSync(CARTELLA_AGG_PRONTO, { recursive: true, force: true }); } catch (err) { /* ignorato */ }
  fs.mkdirSync(CARTELLA_AGG_PRONTO, { recursive: true });
  const risultati = [];
  const elencoManifesto = [];
  for (const f of scaricati) {
    fs.writeFileSync(path.join(CARTELLA_AGG_PRONTO, f.nome), f.contenuto);
    elencoManifesto.push({ nome: f.nome, sha256: crypto.createHash('sha256').update(f.contenuto).digest('hex') });
    risultati.push(f.nome);
    scriviLog('Aggiornamento: scaricato "' + f.nome + '" (' + f.contenuto.length + ' byte), in attesa di riavvio.');
  }
  fs.writeFileSync(path.join(CARTELLA_AGG_PRONTO, 'manifesto-pronto.json'), JSON.stringify({ versione: manifesto.versione, note: manifesto.note || '', scaricatoIl: new Date().toISOString(), file: elencoManifesto }, null, 2));
  scriviLog('Aggiornamento ' + manifesto.versione + ' scaricato: sara attivo al prossimo riavvio del server.');
  return risultati;
}

// ---------------------------------------------------------------------------
// Portale cliente esterno (task #87): un cliente che apre /portale/<token> non deve MAI ricevere
// gestionale.htm né l'intero dati-studio.json (tutti i clienti dello studio) - solo la vista già
// filtrata di se stesso. Per calcolarla senza duplicare la logica di business (classificazione
// scadenze, aggregazione comunicazioni/documenti per cliente...) che vive SOLO in gestionale.htm,
// questo server carica quello stesso file in un motore headless (jsdom) esattamente come farebbe
// un browser, e chiama la funzione già scritta lì (costruisciVistaPortaleClienteEsterna) - vedi il
// commento sopra quella funzione in gestionale.htm per il perché di questa scelta architetturale.
//
// jsdom è una dipendenza OPZIONALE, a differenza del resto di questo server (che non ne richiede
// nessuna): se non è installata, tutto il resto continua a funzionare normalmente (sync studio,
// backup, documenti) - solo il portale cliente esterno resta disattivato, con un errore chiaro
// nelle risposte invece di un crash del server. Per attivarlo: "npm install jsdom" in questa
// cartella, poi riavviare il server.
// ---------------------------------------------------------------------------
let JSDOM = null;
let JSDOM_VirtualConsole = null;
try {
  const jsdomLib = require('jsdom');
  JSDOM = jsdomLib.JSDOM;
  JSDOM_VirtualConsole = jsdomLib.VirtualConsole;
} catch (err) {
  JSDOM = null;
}
// ---------------------------------------------------------------------------
// Strumenti: unisci/dividi PDF (task #204, Matteo: "manca uno strumento per unire e dividere i
// file, possiamo implementarlo?"). Usa "pdf-lib" - libreria JavaScript pura, nessun programma
// esterno da installare sul PC (a differenza di LibreOffice per il convertitore Word/PDF qui
// sopra). Stessa filosofia di jsdom: dipendenza OPZIONALE, se non installata lo strumento resta
// visibile in Studiofy ma spiega come attivarlo invece di fallire in modo oscuro. Per attivarlo:
// "npm install pdf-lib" in questa cartella, poi riavviare il server.
// ---------------------------------------------------------------------------
let PDFLib = null;
try { PDFLib = require('pdf-lib'); } catch (err) { PDFLib = null; }
async function unisciPdfBuffer(buffers) {
  const { PDFDocument } = PDFLib;
  const unito = await PDFDocument.create();
  for (const buf of buffers) {
    const sorgente = await PDFDocument.load(buf);
    const pagine = await unito.copyPages(sorgente, sorgente.getPageIndices());
    pagine.forEach(p => unito.addPage(p));
  }
  return Buffer.from(await unito.save());
}
async function numeroPaginePdfBuffer(buf) {
  const { PDFDocument } = PDFLib;
  const doc = await PDFDocument.load(buf);
  return doc.getPageCount();
}
// da/a sono 1-based e inclusivi (come li capisce chi non è programmatore): "da pagina 2 a pagina 5"
// prende le pagine 2,3,4,5. Vengono comunque ricondotti dentro i limiti reali del documento, così
// un intervallo scritto a mano un po' impreciso non fa fallire l'estrazione.
async function estraiPaginePdfBuffer(buf, daPagina, aPagina) {
  const { PDFDocument } = PDFLib;
  const sorgente = await PDFDocument.load(buf);
  const totale = sorgente.getPageCount();
  const da = Math.max(1, Math.min(daPagina, totale));
  const a = Math.max(da, Math.min(aPagina, totale));
  const indici = [];
  for (let i = da - 1; i <= a - 1; i++) indici.push(i);
  const nuovo = await PDFDocument.create();
  const pagine = await nuovo.copyPages(sorgente, indici);
  pagine.forEach(p => nuovo.addPage(p));
  return Buffer.from(await nuovo.save());
}
const LS_KEY_PORTALE = 'gestionaleStudioState_v1'; // deve combaciare ESATTAMENTE con LS_KEY in gestionale.htm

// Notifiche push (richiesta Matteo: avviso sul cellulare del cliente quando lo studio pubblica una
// nuova comunicazione). Come jsdom sopra: dipendenza OPZIONALE - senza "web-push" installato tutto
// il resto del server funziona come sempre, solo le notifiche restano disattivate con un messaggio
// chiaro invece di un crash. Per attivarle: "npm install web-push" in questa cartella.
let WEBPUSH = null;
try {
  WEBPUSH = require('web-push');
} catch (err) {
  WEBPUSH = null;
}

let motorePortaleWindow = null; // istanza jsdom riusata per tutte le richieste (costruirla è l'unica parte "lenta")

// Costruisce (una sola volta, poi la riusa) il motore headless. I dati vengono iniettati ad OGNI
// richiesta separatamente (vedi vistaPortaleCliente/documentoPortaleCliente sotto) rileggendo
// dati-studio.json fresco da disco, quindi qui non serve ricreare la finestra ogni volta - solo
// le funzioni JS definite dentro gestionale.htm, che non cambiano tra una richiesta e l'altra.
function motorePortale() {
  if (!JSDOM) return { win: null, errore: 'Il modulo "jsdom" non è installato in questa cartella. Per attivare il portale clienti esegui "npm install jsdom" qui dentro e riavvia il server (le altre funzioni del gestionale non ne hanno bisogno).' };
  if (motorePortaleWindow) return { win: motorePortaleWindow, errore: null };
  try {
    const html = htmlAssemblato();
    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      // NIENT'AFFATTO 'usable': lo script di gestionale.htm è tutto inline (gira comunque con
      // runScripts:'dangerously'), e non vogliamo che questo motore provi a scaricare davvero
      // font/script esterni dal web ogni volta che viene costruito.
      url: 'http://localhost/gestionale.htm',
      pretendToBeVisual: true,
      virtualConsole: JSDOM_VirtualConsole ? new JSDOM_VirtualConsole() : undefined, // silenzioso: qui non ci interessano i log della UI
    });
    motorePortaleWindow = dom.window;
    return { win: motorePortaleWindow, errore: null };
  } catch (err) {
    console.error('[gestionale] Errore avviando il motore del portale cliente:', err.message);
    return { win: null, errore: 'Errore interno avviando il motore del portale cliente.' };
  }
}

// Rilegge dati-studio.json (SEMPRE fresco: mai una copia potenzialmente vecchia in memoria) e lo
// carica nel motore tramite la STESSA funzione di caricamento/normalizzazione/migrazione che usa
// il browser vero (caricaStato, via localStorage) - zero logica duplicata qui dentro.
function ricaricaDatiMotorePortale(win) {
  const dati = leggiDati();
  win.localStorage.setItem(LS_KEY_PORTALE, JSON.stringify(dati || {}));
  win.caricaStato();
}

function vistaPortaleCliente(token, password) {
  const { win, errore } = motorePortale();
  if (!win) return { errore };
  try {
    ricaricaDatiMotorePortale(win);
    return { vista: win.costruisciVistaPortaleClienteEsterna(token, password) };
  } catch (err) {
    console.error('[gestionale] Errore calcolando la vista del portale cliente:', err.message);
    return { errore: 'Errore interno calcolando la vista del portale.' };
  }
}

function documentoPortaleCliente(token, documentoToken) {
  const { win } = motorePortale();
  if (!win) return null;
  try {
    ricaricaDatiMotorePortale(win);
    return win.risolviDocumentoPortaleEsterno(token, documentoToken);
  } catch (err) {
    console.error('[gestionale] Errore risolvendo un documento del portale cliente:', err.message);
    return null;
  }
}

// Le due funzioni sotto (task #88) sono le uniche scritture che un cliente esterno può fare: un
// messaggio nuovo (eventualmente legato a una scadenza) o una risposta a un thread esistente.
// Stesso motore headless della lettura (vistaPortaleCliente sopra), non il ponte SSE/browser usato
// dall'MCP - un cliente deve poter scrivere anche quando in studio nessuno ha il gestionale aperto.
// La mutazione vera resta SEMPRE dentro gestionale.htm (aggiungiMessaggioPortaleClienteEsterno /
// aggiungiRispostaPortaleClienteEsterno): qui ci limitiamo a richiamarla e a persistere il risultato
// su dati-studio.json con la stessa scrittura atomica usata da /api/stato, notificando poi via SSE
// un eventuale browser dello studio già aperto così si aggiorna da solo.
function messaggioPortaleCliente(token, testo, scadenzaIdRif, fileInfo) {
  const { win, errore } = motorePortale();
  if (!win) return { errore };
  try {
    ricaricaDatiMotorePortale(win);
    const msg = win.aggiungiMessaggioPortaleClienteEsterno(token, testo, scadenzaIdRif || null, fileInfo || null);
    if (!msg) return { esito: null };
    scriviDati(win.getSTATE());
    notificaClientiSSE(null);
    return { esito: msg };
  } catch (err) {
    console.error('[gestionale] Errore salvando un messaggio dal portale cliente:', err.message);
    return { errore: 'Errore interno salvando il messaggio.' };
  }
}
/* Il cliente carica un file su una richiesta di documenti del portale (nuova funzione, vedi gestionale-20-richieste-portale.js).
   Torna { esito } (la richiesta aggiornata), { errore } per un problema interno, { rifiuto } con un messaggio mostrabile al cliente,
   oppure { esito: null } se il token non vale. */
function caricamentoRichiestaPortaleCliente(token, richiestaId, fileInfo) {
  const { win, errore } = motorePortale();
  if (!win) return { errore };
  try {
    ricaricaDatiMotorePortale(win);
    const r = win.aggiungiCaricamentoRichiestaPortaleClienteEsterno(token, richiestaId, fileInfo);
    if (!r) return { esito: null };
    if (r.errore) return { rifiuto: r.errore };
    scriviDati(win.getSTATE());
    notificaClientiSSE(null);
    return { esito: true };
  } catch (err) {
    console.error('[gestionale] Errore registrando un file caricato dal portale cliente:', err.message);
    return { errore: 'Errore interno registrando il file.' };
  }
}
/* Prenotazioni dal sito (gestionale-21-prenotazioni.js): chiama una funzione del motore e, se serve, salva. */
function prenotazioneChiama(nomeFunzione, argomento, scrivi) {
  const { win, errore } = motorePortale();
  if (!win) return { errore };
  try {
    ricaricaDatiMotorePortale(win);
    const r = win[nomeFunzione](argomento);
    if (scrivi && r && r.ok) { scriviDati(win.getSTATE()); notificaClientiSSE(null); }
    return { risultato: r };
  } catch (err) {
    console.error('[gestionale] Errore nella prenotazione online:', err.message);
    return { errore: 'Errore interno.' };
  }
}
/* Richiesta di preventivo dal sito dello studio (gestionale-24-richieste-sito.js). Corpo JSON:
   { nome, azienda?, email, telefono?, tipoSoggetto?, attivita?, servizi?: [..], messaggio?, privacy: true, sito: '' (campo-trappola),
     allegati?: [{ nomeFile, contenutoBase64 }] (max 3, 10 MB l'uno) }. Specifiche complete: 1-Applicazione-Studiofy/RICHIESTE-PREVENTIVO-DAL-SITO.md */
const ESTENSIONI_ALLEGATI_SITO = /\.(pdf|jpe?g|png|heic|heif|webp|xlsx?|csv|docx?|odt|ods|txt|p7m)$/i;
function gestisciRichiestaPreventivoSito(req, res) {
  const origine = req.headers.origin;
  const cors = origine ? { 'Access-Control-Allow-Origin': origine, 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' } : {};
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  const rispondi = (codice, obj) => { res.writeHead(codice, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors)); res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST') return rispondi(405, { ok: false, errore: 'Metodo non consentito.' });
  leggiCorpoRichiesta(req, (corpo) => {
    if (corpo.length > 32 * 1024 * 1024) return rispondi(413, { ok: false, errore: 'Richiesta troppo grande: allega al massimo 3 file da 10 MB.' });
    let d; try { d = JSON.parse(corpo); } catch (err) { return rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
    if (!d || typeof d !== 'object') return rispondi(400, { ok: false, errore: 'Richiesta non valida.' });
    if (d.sito) return rispondi(200, { ok: true }); // bot: finge di aver funzionato
    if (d.privacy !== true) return rispondi(400, { ok: false, errore: 'Per inviare la richiesta devi accettare l\'informativa privacy.' });
    const attiva = prenotazioneChiama('richiestePreventivoSitoAttive', undefined, false);
    if (attiva.errore) return rispondi(503, { ok: false, errore: 'Servizio non disponibile al momento. Riprova più tardi.' });
    if (!attiva.risultato) return rispondi(403, { ok: false, errore: 'Le richieste online non sono attive: scrivici per email.' });
    const allegatiIn = Array.isArray(d.allegati) ? d.allegati : [];
    if (allegatiIn.length > 3) return rispondi(400, { ok: false, errore: 'Puoi allegare al massimo 3 file.' });
    for (const a of allegatiIn) {
      if (!a || typeof a.nomeFile !== 'string' || typeof a.contenutoBase64 !== 'string' || !a.contenutoBase64) return rispondi(400, { ok: false, errore: 'Allegato non valido.' });
      if (!ESTENSIONI_ALLEGATI_SITO.test(a.nomeFile)) return rispondi(400, { ok: false, errore: 'Formato non accettato per «' + a.nomeFile.slice(0, 60) + '»: allega PDF, foto o file Excel/Word.' });
      if (a.contenutoBase64.length > 14 * 1024 * 1024) return rispondi(400, { ok: false, errore: 'Il file «' + a.nomeFile.slice(0, 60) + '» è troppo grande (massimo 10 MB).' });
    }
    if (!prenotazioneLimiteIp(req)) return rispondi(429, { ok: false, errore: 'Troppe richieste da questo indirizzo. Riprova più tardi.' });
    const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    const email = s(d.email, 120).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return rispondi(400, { ok: false, errore: 'Scrivi un indirizzo email valido.' });
    if (!s(d.nome, 100).trim()) return rispondi(400, { ok: false, errore: 'Scrivi il tuo nome.' });
    const allegati = [];
    try {
      const oggi = new Date().toISOString().slice(0, 10);
      allegatiIn.forEach((a) => {
        const w = scriviFileClienteCaricato({ clienteId: 'richieste-sito', clienteNome: 'Richieste dal sito', sottocartella: oggi + ' ' + (s(d.azienda, 60) || s(d.nome, 60)).replace(/[^\p{L}\p{N} .,'-]+/gu, ' ').trim(), nomeFile: a.nomeFile.slice(0, 150), contenutoBase64: a.contenutoBase64 });
        allegati.push({ nomeFile: w.nomeFile, percorso: w.percorso, dimensione: w.dimensione });
      });
    } catch (err) {
      console.error('[gestionale] Errore salvando un allegato dal sito:', err.message);
      return rispondi(400, { ok: false, errore: 'Non riesco a salvare un allegato: riprova senza o mandalo per email.' });
    }
    const r = prenotazioneChiama('richiestaPreventivoDalSito', { nome: s(d.nome, 100), azienda: s(d.azienda, 120), email, telefono: s(d.telefono, 30), tipoSoggetto: s(d.tipoSoggetto, 60),
      attivita: s(d.attivita, 600), servizi: Array.isArray(d.servizi) ? d.servizi.slice(0, 10).map(x => s(x, 60)) : [], messaggio: s(d.messaggio, 2000), allegati }, true);
    if (r.errore) return rispondi(503, { ok: false, errore: 'Servizio non disponibile al momento. Riprova più tardi.' });
    if (!r.risultato || !r.risultato.ok) return rispondi(400, { ok: false, errore: (r.risultato && r.risultato.errore) || 'Richiesta non valida.' });
    rispondi(200, { ok: true });
  });
}
const _prenotazioniPerIp = new Map();
function prenotazioneLimiteIp(req) {
  const ip = String((req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '')).split(',')[0].trim();
  const ora = Date.now();
  const lista = (_prenotazioniPerIp.get(ip) || []).filter(t => ora - t < 3600000);
  if (lista.length >= 6) { _prenotazioniPerIp.set(ip, lista); return false; }
  lista.push(ora); _prenotazioniPerIp.set(ip, lista);
  if (_prenotazioniPerIp.size > 2000) _prenotazioniPerIp.clear();
  return true;
}
function rispostaPortaleCliente(token, comunicazioneId, testo, fileInfo) {
  const { win, errore } = motorePortale();
  if (!win) return { errore };
  try {
    ricaricaDatiMotorePortale(win);
    const c = win.aggiungiRispostaPortaleClienteEsterno(token, comunicazioneId, testo, fileInfo || null);
    if (!c) return { esito: null };
    scriviDati(win.getSTATE());
    notificaClientiSSE(null);
    return { esito: c };
  } catch (err) {
    console.error('[gestionale] Errore salvando una risposta dal portale cliente:', err.message);
    return { errore: 'Errore interno salvando la risposta.' };
  }
}
function segnaLettaPortaleCliente(token, comunicazioneId) {
  const { win, errore } = motorePortale();
  if (!win) return { errore };
  try {
    ricaricaDatiMotorePortale(win);
    const c = win.segnaLettaComunicazionePortaleEsterno(token, comunicazioneId);
    if (!c) return { esito: null };
    scriviDati(win.getSTATE());
    notificaClientiSSE(null);
    return { esito: c };
  } catch (err) {
    console.error('[gestionale] Errore segnando come letta una comunicazione dal portale cliente:', err.message);
    return { errore: 'Errore interno.' };
  }
}
// Terza scrittura possibile da un cliente esterno (richiesta Matteo, campagna 770): "Ho pagato
// questa fattura" sul pannello ritenute del portale. Stesso identico schema delle due funzioni sopra.
function segnalazioneRitenutaPortaleCliente(token, ritenutaId, dataPagamento) {
  const { win, errore } = motorePortale();
  if (!win) return { errore };
  try {
    ricaricaDatiMotorePortale(win);
    const r = win.segnalaPagamentoRitenutaPortaleEsterno(token, ritenutaId, dataPagamento);
    if (!r) return { esito: null };
    scriviDati(win.getSTATE());
    notificaClientiSSE(null);
    return { esito: r };
  } catch (err) {
    console.error('[gestionale] Errore salvando una segnalazione di pagamento ritenuta dal portale cliente:', err.message);
    return { errore: 'Errore interno salvando la segnalazione.' };
  }
}
// Risolve un token di accesso portale nel cliente corrispondente leggendo dati-studio.json
// direttamente (senza svegliare il motore headless jsdom: qui serve solo id/nome per intestare
// la cartella dell'allegato, non la logica di business) - usato da /api/portale-messaggio e
// /api/portale-risposta quando il cliente allega un file (task #108).
function risolviClienteDaTokenPortale(token) {
  if (!token) return null;
  const dati = leggiDati();
  const cliente = dati && Array.isArray(dati.clienti) ? dati.clienti.find((c) => c.portaleToken && c.portaleToken === token) : null;
  return cliente ? { id: cliente.id, ragioneSociale: cliente.ragioneSociale || 'Cliente' } : null;
}

// Elenco dei browser attualmente collegati per ricevere aggiornamenti in tempo reale (Server-Sent Events)
let clientiSSE = [];

// ---------------------------------------------------------------------------
// Ponte comandi di scrittura per l'MCP locale (Claude): l'MCP non scrive MAI direttamente sui
// dati, non conosce la logica di creazione/validazione dei clienti/task/ecc. - quella resta SOLO
// in gestionale.htm. Questo server fa da postino: riceve un comando dall'MCP, lo inoltra via SSE
// al browser con il gestionale aperto, e resta in attesa che il browser gli riporti l'esito prima
// di rispondere all'MCP. Se nessun browser è collegato (nessuno ha il gestionale aperto via questo
// server in questo momento) risponde subito con un errore chiaro, senza inventare nulla.
let comandiInAttesa = new Map(); // id -> { res, timer }
let prossimoComandoId = 1;
const TIMEOUT_COMANDO_MS = 90000; // lascia il tempo di approvare l'azione dal gestionale (modalità "chiedi conferma")

function risolviComando(id, esito) {
  const voce = comandiInAttesa.get(id);
  if (!voce) return; // già risolto (timeout scattato nel frattempo) o id sconosciuto: nessun problema
  clearTimeout(voce.timer);
  comandiInAttesa.delete(id);
  try {
    voce.res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    voce.res.end(JSON.stringify(esito));
  } catch (err) { /* connessione dell'MCP già chiusa (es. ha smesso di aspettare): non è un problema */ }
}

// ---------------------------------------------------------------------------
// Documenti clienti: ogni cliente ha una sua cartella dentro "documenti-clienti", creata la prima
// volta che si carica un documento per lui dal gestionale. Nessun database, sono file veri sul
// disco di questo PC (o del server dello studio), così restano leggibili/apribili anche fuori
// dal gestionale e sono compresi nei backup di cartella che fate già.
// ---------------------------------------------------------------------------
function nomeCartellaSicuro(nome) {
  const pulito = (nome || 'Cliente').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
  return (pulito || 'Cliente').slice(0, 120);
}
function nomeFileSicuro(nome) {
  const pulito = (nome || 'documento').replace(/[\\/:*?"<>|]/g, '_').trim();
  return pulito || 'documento';
}
// Evita di sovrascrivere un file esistente con lo stesso nome: aggiunge " (2)", " (3)", ecc.
// prima dell'estensione finché non trova un nome libero nella cartella di destinazione.
function nomeFileLibero(cartella, nomeOriginale) {
  const ext = path.extname(nomeOriginale);
  const base = path.basename(nomeOriginale, ext);
  let candidato = nomeOriginale;
  let n = 1;
  while (fs.existsSync(path.join(cartella, candidato))) {
    n++;
    candidato = `${base} (${n})${ext}`;
  }
  return candidato;
}
// Risolve un percorso relativo (così come restituito da /api/documenti/carica) in un percorso
// assoluto, rifiutando qualunque tentativo di uscire dalla cartella documenti-clienti (es. "..").
// Torna null se il percorso non è valido o non ricade dentro CARTELLA_DOCUMENTI.
function risolviPercorsoDocumento(percorsoRelativo) {
  if (!percorsoRelativo || typeof percorsoRelativo !== 'string') return null;
  // i percorsi salvati nei dati possono avere "\\" (Windows) o "/": si normalizzano al separatore del sistema
  const assoluto = path.normalize(path.join(CARTELLA_DOCUMENTI, percorsoRelativo.replace(/[\\/]+/g, path.sep)));
  if (!assoluto.startsWith(CARTELLA_DOCUMENTI + path.sep) && assoluto !== CARTELLA_DOCUMENTI) return null;
  return assoluto;
}
const TIPI_MIME = { pdf:'application/pdf', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif',
  doc:'application/msword', docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls:'application/vnd.ms-excel', xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv:'text/csv', txt:'text/plain', zip:'application/zip', p7m:'application/pkcs7-mime' };
function mimeDaEstensione(nomeFile) {
  const ext = path.extname(nomeFile).slice(1).toLowerCase();
  return TIPI_MIME[ext] || 'application/octet-stream';
}

// Struttura standard della cartella di ogni cliente (come in studio): aree tematiche, dentro ogni area le cartelle degli anni
// (e dentro gli anni eventuali sottocartelle: Redditi, 770, CU...); "Pratiche" contiene direttamente le cartelle delle pratiche.
const AREE_CARTELLA_CLIENTE = ['_Contabilita', '_Fiscale', 'Documenti', 'Libri e registri', 'Pratiche'];
// Un percorso relativo "Area/Anno/Sotto" -> segmenti puliti (niente "..", niente caratteri vietati), sempre DENTRO la cartella cliente.
function segmentiCartellaSicuri(sottocartella) {
  return String(sottocartella || '').split(/[\\/]+/).map(x => x.trim()).filter(x => x && x !== '.' && x !== '..').map(nomeCartellaSicuro);
}
function cartellaBaseCliente(clienteId, clienteNome) {
  const idPulito = String(clienteId || '').trim();
  const nomePulito = String(clienteNome || idPulito || 'Cliente').trim();
  return path.join(CARTELLA_DOCUMENTI, nomeCartellaSicuro(nomePulito) + ' [' + idPulito.slice(-6) + ']');
}
// Crea (se mancano) le aree tematiche standard dentro la cartella del cliente; per le aree con anni crea anche l'anno indicato.
function assicuraStrutturaCliente(cartellaCliente, anno) {
  for (const area of AREE_CARTELLA_CLIENTE) {
    fs.mkdirSync(path.join(cartellaCliente, area), { recursive: true });
    if (anno && area !== 'Pratiche') fs.mkdirSync(path.join(cartellaCliente, area, String(anno)), { recursive: true });
  }
}
// ---------------------------------------------------------------------------
// PRATICHE (cartelle dei task): elenco letto dal disco e spostamento sicuro tra clienti.
// Regola ferrea: nessuna cancellazione e nessuna sovrascrittura di file - solo spostamenti (rename) o, per l'unione di
// due cartelle, spostamento dei singoli file con nome libero se esiste già un omonimo.
// ---------------------------------------------------------------------------
function relSlash(p) { return String(p || '').split(path.sep).join('/'); }
function contaFileRicorsivo(dir, prof) {
  let n = 0; let voci = [];
  try { voci = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
  for (const v of voci) { if (v.isDirectory()) { if (prof < 6) n += contaFileRicorsivo(path.join(dir, v.name), prof + 1); } else n++; }
  return n;
}
function elencoFileCartella(dir, prof, max, out) {
  let voci = [];
  try { voci = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const v of voci) {
    if (out.length >= max) break;
    const p = path.join(dir, v.name);
    if (v.isDirectory()) { if (prof < 4) elencoFileCartella(p, prof + 1, max, out); continue; }
    let dim = 0; try { dim = fs.statSync(p).size; } catch (e) { /* illeggibile */ }
    out.push({ nome: v.name, percorso: relSlash(path.relative(CARTELLA_DOCUMENTI, p)), dimensione: dim });
  }
  return out;
}
// Tutte le cartelle "<cartella cliente>/Pratiche/<pratica>" presenti sul disco + il tag [ultimi 6 car. id] di ogni cliente.
function scansionaPraticheDisco() {
  const risultati = [];
  let clienti = [];
  try { clienti = fs.readdirSync(CARTELLA_DOCUMENTI, { withFileTypes: true }).filter(v => v.isDirectory()); } catch (e) { return risultati; }
  for (const c of clienti) {
    const m = c.name.match(/\[([^\]]+)\]\s*$/);
    const dirPratiche = path.join(CARTELLA_DOCUMENTI, c.name, 'Pratiche');
    let pr = [];
    try { pr = fs.readdirSync(dirPratiche, { withFileTypes: true }).filter(v => v.isDirectory()); } catch (e) { continue; }
    for (const v of pr) {
      const dir = path.join(dirPratiche, v.name);
      let mod = null; try { mod = fs.statSync(dir).mtime.toISOString().slice(0, 10); } catch (e) { /* nessuna data */ }
      risultati.push({ cartellaCliente: c.name, tagCliente: m ? m[1] : '', nome: v.name, percorso: relSlash(path.relative(CARTELLA_DOCUMENTI, dir)), nFile: contaFileRicorsivo(dir, 0), modificato: mod, file: elencoFileCartella(dir, 0, 30, []) });
    }
  }
  return risultati;
}
// Sposta i file di "da" dentro "a" (esistente) senza sovrascrivere: un omonimo prende " (2)". Le sottocartelle si uniscono ricorsivamente.
function unisciCartelle(da, a, contatori) {
  let voci = [];
  try { voci = fs.readdirSync(da, { withFileTypes: true }); } catch (e) { return; }
  for (const v of voci) {
    const origine = path.join(da, v.name);
    if (v.isDirectory()) {
      const sub = path.join(a, v.name);
      if (!fs.existsSync(sub)) { fs.renameSync(origine, sub); contatori.spostati++; continue; }
      unisciCartelle(origine, sub, contatori);
      continue;
    }
    const nome = nomeFileLibero(a, v.name);
    fs.renameSync(origine, path.join(a, nome));
    contatori.spostati++;
    if (nome !== v.name) { contatori.rinominati++; (contatori.mappa = contatori.mappa || []).push({ da: relSlash(path.relative(CARTELLA_DOCUMENTI, origine)), a: relSlash(path.relative(CARTELLA_DOCUMENTI, path.join(a, nome))) }); }
  }
}

// Scrittura vera e propria di un file caricato dentro la cartella del cliente - stessa logica
// usata da /api/documenti/carica (upload dal gestionale, task #73) e ora anche da
// /api/portale-messaggio / /api/portale-risposta quando un CLIENTE allega un file dal proprio
// portale esterno (task #108): un'unica implementazione, non una copiata e leggermente diversa,
// così le due scritture restano garantite identiche (stessa cartella, stessa deduplica nomi, ecc).
// Lancia un errore se i dati sono insufficienti; altrimenti torna {percorso, nomeFile, dimensione}.
function scriviFileClienteCaricato({ clienteId, clienteNome, sottocartella, cartellaRelativa, nomeFile, contenutoBase64 }) {
  const idPulito = String(clienteId || '').trim();
  const nomePulito = String(clienteNome || idPulito || 'Cliente').trim();
  const segmenti = segmentiCartellaSicuri(sottocartella);
  const nomeFileVoluto = nomeFileSicuro(String(nomeFile || 'documento'));
  if (!idPulito || !contenutoBase64) throw new Error('Dati mancanti (clienteId o contenuto file)');
  const cartellaCliente = cartellaBaseCliente(idPulito, nomePulito);
  // "cartellaRelativa" = riferimento stabile salvato nel task (percorso relativo a documenti-clienti): ha la precedenza sul
  // percorso ricostruito dal nome del cliente, così rinominare il cliente non sposta né duplica la cartella della pratica.
  let cartellaFinale = segmenti.length ? path.join(cartellaCliente, ...segmenti) : cartellaCliente;
  if (cartellaRelativa) {
    const assoluta = risolviPercorsoDocumento(String(cartellaRelativa));
    if (!assoluta || assoluta === CARTELLA_DOCUMENTI) throw new Error('Cartella di destinazione non valida.');
    cartellaFinale = assoluta;
  }
  fs.mkdirSync(cartellaFinale, { recursive: true });
  if (!cartellaRelativa) { try { assicuraStrutturaCliente(cartellaCliente, null); } catch (e) { /* le aree standard sono un di piu: non bloccano il salvataggio */ } }
  const nomeLibero = nomeFileLibero(cartellaFinale, nomeFileVoluto);
  const buffer = Buffer.from(contenutoBase64, 'base64');
  fs.writeFileSync(path.join(cartellaFinale, nomeLibero), buffer);
  const percorsoRelativo = path.relative(CARTELLA_DOCUMENTI, path.join(cartellaFinale, nomeLibero));
  return { percorso: percorsoRelativo, nomeFile: nomeLibero, dimensione: buffer.length };
}

// ---------------------------------------------------------------------------
// Strumenti: convertitore Word <-> PDF (task #133). Usa LibreOffice in modalità headless -
// conversione locale sul PC dello studio, nessun documento del cliente esce verso servizi online.
// Richiede LibreOffice installato (gratuito): se non lo trova all'avvio, lo strumento resta
// visibile in Studiofy ma spiega chiaramente perché non è disponibile invece di fallire in modo
// oscuro a ogni tentativo di conversione.
// ---------------------------------------------------------------------------
let SOFFICE_PATH = null;
function trovaSoffice() {
  // Percorsi assoluti: basta verificare che il file esista, MAI eseguirlo per il controllo - su
  // Windows si è visto "soffice.exe --version" aprire una finestra di terminale interattiva che
  // resta in attesa di un tasto ("Press Enter to continue...") invece di uscire subito, facendo
  // scadere il timeout ed essere considerato (erroneamente) "non installato".
  const candidatiFile = [];
  if (process.platform === 'win32') {
    candidatiFile.push('C:\\Program Files\\LibreOffice\\program\\soffice.exe');
    candidatiFile.push('C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe');
  } else if (process.platform === 'darwin') {
    candidatiFile.push('/Applications/LibreOffice.app/Contents/MacOS/soffice');
  } else {
    candidatiFile.push('/usr/bin/soffice', '/usr/lib/libreoffice/program/soffice');
  }
  for (const candidato of candidatiFile) {
    try { if (fs.existsSync(candidato)) return candidato; } catch (err) { /* percorso non leggibile: provo il prossimo */ }
  }
  // Fallback: proviamo "soffice" nel PATH di sistema (installazioni non standard/altri OS) - qui
  // va per forza eseguito per sapere se esiste, quindi usiamo --headless che evita la console
  // interattiva vista sopra.
  try {
    execFileSync('soffice', ['--headless', '--version'], { timeout: 8000, stdio: 'ignore' });
    return 'soffice';
  } catch (err) { /* non nel PATH: LibreOffice non è disponibile */ }
  return null;
}
// Coppie di conversione supportate: chiave = estensione di partenza, valore = elenco di formati di
// arrivo ammessi. Un .pdf ne ha due: 'docx' (torna modificabile in Word) e 'pdfa' (PDF/A, formato
// di archiviazione a norma per la conservazione digitale - task #136).
const CONVERSIONI_SUPPORTATE = { docx: ['pdf'], doc: ['pdf'], odt: ['pdf'], pdf: ['docx', 'pdfa'] };
// PDF/A si ottiene riesportando in PDF con il filtro giusto e l'opzione SelectPdfVersion=1 (=
// PDF/A-1b, lo standard ISO 19005-1 più compatibile). Il NOME del filtro di export dipende dal
// tipo di documento aperto da LibreOffice: un .pdf viene aperto in Draw (draw_pdf_Export), un
// documento di scrittura (.docx/.doc/.odt) in Writer (writer_pdf_Export) - usare il filtro
// sbagliato fa fallire silenziosamente l'opzione PDF/A.
function filtroPdfExportPer(estensioneOrigine) {
  return estensioneOrigine === 'pdf' ? 'draw_pdf_Export' : 'writer_pdf_Export';
}
function convertiFileConSoffice(percorsoInput, formatoDestinazione, cartellaOutput, estensioneOrigine) {
  return new Promise((resolve, reject) => {
    if (!SOFFICE_PATH) { reject(new Error('Convertitore non disponibile su questo PC: installa LibreOffice (gratuito, libreoffice.org) e riavvia il server.')); return; }
    const argomentoFormato = formatoDestinazione === 'pdfa'
      ? `pdf:${filtroPdfExportPer(estensioneOrigine)}:SelectPdfVersion=1`
      : formatoDestinazione;
    const argomenti = ['--headless', '--convert-to', argomentoFormato];
    // Bug (Matteo: "no export filter for ...docx found, aborting"): un .pdf, aperto da LibreOffice
    // senza indicazioni, viene importato come disegno (filtro draw_pdf_import, stesso motore di
    // Draw/Impress) - e Draw non ha NESSUN filtro di esportazione verso .docx, da cui l'errore.
    // Serve dire esplicitamente di importarlo come testo (Writer) quando la destinazione è Word.
    // Per pdfa invece va bene il comportamento di default: si esporta di nuovo in pdf (stesso motore
    // di importazione, nessuna conversione di "tipo" di documento) e filtroPdfExportPer sceglie già
    // il filtro Draw giusto per quel caso.
    if (estensioneOrigine === 'pdf' && formatoDestinazione === 'docx') argomenti.push('--infilter=writer_pdf_import');
    argomenti.push('--outdir', cartellaOutput, percorsoInput);
    execFile(SOFFICE_PATH, argomenti, { timeout: 120000 }, (err, stdout, stderr) => {
      if (err) { reject(new Error('Conversione non riuscita: ' + (String(stderr || err.message).split('\n')[0]))); return; }
      resolve();
    });
  });
}

// ---------------------------------------------------------------------------
// Cifratura credenziali (task #134): il vault password (STATE.credenziali) viaggia in chiaro nel
// browser (serve poterlo mostrare/copiare), ma sul disco del PC server no - una chiave locale
// generata al primo avvio (mai spedita al browser, mai in localStorage) cifra/decifra SOLO il
// campo password di ogni credenziale, appena prima di scrivere dati-studio.json e appena dopo
// averlo letto. Se la cartella con la chiave si perde le password cifrate non sono più
// recuperabili: è un compromesso accettato per non dover gestire una password-maestra lato utente.
const FILE_CHIAVE_CREDENZIALI = path.join(CARTELLA_DATI, 'credenziali.key');
function chiaveCredenziali() {
  try {
    if (fs.existsSync(FILE_CHIAVE_CREDENZIALI)) {
      return Buffer.from(fs.readFileSync(FILE_CHIAVE_CREDENZIALI, 'utf8').trim(), 'hex');
    }
    const chiave = crypto.randomBytes(32);
    fs.writeFileSync(FILE_CHIAVE_CREDENZIALI, chiave.toString('hex'), 'utf8');
    return chiave;
  } catch (err) {
    console.error('[gestionale] Impossibile leggere/creare la chiave di cifratura credenziali:', err.message);
    return null;
  }
}
function cifraCredenziale(testoChiaro) {
  if (!testoChiaro) return testoChiaro;
  const chiave = chiaveCredenziali();
  if (!chiave) return testoChiaro; // meglio salvare in chiaro che perdere il dato
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', chiave, iv);
    const cifrato = Buffer.concat([cipher.update(String(testoChiaro), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return 'ENC1:' + iv.toString('base64') + ':' + tag.toString('base64') + ':' + cifrato.toString('base64');
  } catch (err) {
    console.error('[gestionale] Cifratura credenziale fallita:', err.message);
    return testoChiaro;
  }
}
function decifraCredenziale(valore) {
  if (typeof valore !== 'string' || !valore.startsWith('ENC1:')) return valore; // non cifrato (o già in chiaro): passa così com'è
  try {
    const [, ivB64, tagB64, datiB64] = valore.split(':');
    const chiave = chiaveCredenziali();
    const decipher = crypto.createDecipheriv('aes-256-gcm', chiave, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const testo = Buffer.concat([decipher.update(Buffer.from(datiB64, 'base64')), decipher.final()]);
    return testo.toString('utf8');
  } catch (err) {
    console.error('[gestionale] Decifratura credenziale fallita (chiave persa/cambiata?):', err.message);
    return '';
  }
}
// Applicate al confine con il disco (leggiDati/scriviDati sotto), così il resto del server e il
// browser lavorano sempre e solo con STATE in chiaro - nessun altro endpoint deve saperne nulla.
// Campi personalizzabili per credenziale (Entratel: utente+password+PIN, ecc. - vedi
// migraCampiCredenziali in gestionale.htm): ogni campo con segreto:true viene cifrato/decifrato
// individualmente, non solo un'unica "password" fissa. c.password resta gestito in parallelo per
// compatibilità con eventuali dati non ancora passati dalla migrazione lato client.
function cifraCredenzialiInDati(dati) {
  if (!dati || !Array.isArray(dati.credenziali)) return dati;
  return Object.assign({}, dati, { credenziali: dati.credenziali.map(c => Object.assign({}, c, {
    password: cifraCredenziale(c.password),
    campi: Array.isArray(c.campi) ? c.campi.map(campo => campo.segreto ? Object.assign({}, campo, { valore: cifraCredenziale(campo.valore) }) : campo) : c.campi,
  })) });
}
function decifraCredenzialiInDati(dati) {
  if (!dati || !Array.isArray(dati.credenziali)) return dati;
  return Object.assign({}, dati, { credenziali: dati.credenziali.map(c => Object.assign({}, c, {
    password: decifraCredenziale(c.password),
    campi: Array.isArray(c.campi) ? c.campi.map(campo => campo.segreto ? Object.assign({}, campo, { valore: decifraCredenziale(campo.valore) }) : campo) : c.campi,
  })) });
}

// ---------------------------------------------------------------------------
// Lettura/scrittura dati condivisi (scrittura "atomica": scrive su un file
// temporaneo e poi lo rinomina, cosi' non si rischia mai di lasciare il file
// dati-studio.json a meta' scritto se il processo si interrompe nel momento
// sbagliato)
// ---------------------------------------------------------------------------
function leggiDati() {
  try {
    if (!fs.existsSync(FILE_DATI)) return null;
    const raw = fs.readFileSync(FILE_DATI, 'utf8');
    if (!raw.trim()) return null;
    return decifraCredenzialiInDati(JSON.parse(raw));
  } catch (err) {
    console.error('[gestionale] Errore leggendo dati-studio.json:', err.message);
    return null;
  }
}

/* Revisione dei dati condivisi: sale a ogni scrittura (da qualunque fonte: browser, comandi MCP).
   Il browser la rimanda con la sua scrittura (X-Stato-Rev): se nel frattempo un collega ha salvato,
   la revisione non combacia e il server risponde 409 con lo stato aggiornato, così il browser unisce
   le due versioni invece di cancellare il lavoro dell'altro (vedi unisciRemotoConLocale in gestionale.htm).
   Parte da Date.now() così non torna mai indietro nemmeno dopo un riavvio del server. */
let REV_STATO = Date.now();
function scriviDati(dati) {
  REV_STATO++;
  const testo = JSON.stringify(cifraCredenzialiInDati(dati));
  fs.writeFileSync(FILE_DATI_TMP, testo, 'utf8');
  fs.renameSync(FILE_DATI_TMP, FILE_DATI);
}

// ---------------------------------------------------------------------------
// Notifiche push del portale cliente (richiesta Matteo). File separato da dati-studio.json
// apposta: le sottoscrizioni push (endpoint del browser, chiavi di cifratura del dispositivo) sono
// infrastruttura del server, non un dato di business dello studio - non devono viaggiare dentro i
// backup/export di dati-studio.json né passare dal motore headless per ogni operazione banale.
// ---------------------------------------------------------------------------
function leggiPush() {
  const vuoto = { vapidPublicKey: null, vapidPrivateKey: null, abbonamenti: [] };
  try {
    if (!fs.existsSync(FILE_PUSH)) return vuoto;
    const raw = fs.readFileSync(FILE_PUSH, 'utf8');
    if (!raw.trim()) return vuoto;
    const dati = JSON.parse(raw);
    if (!Array.isArray(dati.abbonamenti)) dati.abbonamenti = [];
    return dati;
  } catch (err) {
    console.error('[gestionale] Errore leggendo push-abbonamenti.json:', err.message);
    return vuoto;
  }
}
function scriviPush(dati) {
  fs.writeFileSync(FILE_PUSH_TMP, JSON.stringify(dati), 'utf8');
  fs.renameSync(FILE_PUSH_TMP, FILE_PUSH);
}
// Genera le chiavi VAPID una sola volta (la prima volta che servono) e le riusa per sempre: sono
// l'identità del server verso i servizi push (Google/Apple/Mozilla ecc.), cambiarle invaliderebbe
// tutte le sottoscrizioni già raccolte, costringendo ogni cliente a riattivare le notifiche.
function chiaviVapid() {
  const dati = leggiPush();
  if (dati.vapidPublicKey && dati.vapidPrivateKey) return dati;
  if (!WEBPUSH) return dati;
  const coppia = WEBPUSH.generateVAPIDKeys();
  dati.vapidPublicKey = coppia.publicKey;
  dati.vapidPrivateKey = coppia.privateKey;
  scriviPush(dati);
  return dati;
}
// Manda un push a ogni sottoscrizione del cliente indicato. L'URL nel payload è SEMPRE il link
// proprio di quell'abbonamento (ab.token), mai uno "esemplare" condiviso: se un cliente ha più
// accessi/dispositivi iscritti (es. sia il legale rappresentante sia l'amministrazione, vedi
// accessi diversificati), ciascuno deve riaprire il PROPRIO link, non quello di un altro accesso.
// Le sottoscrizioni ormai scadute o revocate dal browser (il servizio push risponde 404/410)
// vengono rimosse subito: ritentare non avrebbe senso e lasciarle accumulare sporcherebbe il file.
function inviaPushAlCliente(clienteId, costruisciPayload) {
  if (!WEBPUSH) return;
  const dati = chiaviVapid();
  if (!dati.vapidPublicKey || !dati.vapidPrivateKey) return;
  const destinatari = dati.abbonamenti.filter((a) => a.clienteId === clienteId);
  if (!destinatari.length) return;
  WEBPUSH.setVapidDetails('mailto:notifiche@studiofy-gestionale.local', dati.vapidPublicKey, dati.vapidPrivateKey);
  destinatari.forEach((ab) => {
    const testo = JSON.stringify(costruisciPayload(ab));
    WEBPUSH.sendNotification(ab.sub, testo).catch((err) => {
      const scaduta = err && (err.statusCode === 404 || err.statusCode === 410);
      if (scaduta) {
        const attuale = leggiPush();
        attuale.abbonamenti = attuale.abbonamenti.filter((x) => x.sub.endpoint !== ab.sub.endpoint);
        scriviPush(attuale);
      } else {
        console.error('[gestionale] Errore invio notifica push:', err && err.message);
      }
    });
  });
}
// Confronta lo stato PRIMA e DOPO un salvataggio di dati-studio.json per trovare comunicazioni
// nuove indirizzate a un cliente (non create dal cliente stesso) e mandare un push a chi si è
// iscritto - questo è l'UNICO punto in cui il server "osserva" i dati per reagire, dato che tutta
// la logica di business vive nel browser dello studio: qui ci si limita a diffare due snapshot.
function inviaPushNuoveComunicazioni(precedente, nuovo) {
  if (!WEBPUSH) return;
  try {
    const vecchiIds = new Set(((precedente && precedente.comunicazioni) || []).map((c) => c.id));
    const nuove = ((nuovo && nuovo.comunicazioni) || []).filter((c) => !vecchiIds.has(c.id) && c.direzione !== 'cliente' && c.visibilePortale !== false && c.clienteId);
    nuove.forEach((com) => {
      // Privacy (Matteo: "l'oggetto spesso contiene dati sensibili"): la notifica compare sulla
      // schermata di blocco, quindi NON porta mai oggetto né testo della comunicazione - solo un avviso
      // generico. L'id viaggia nell'URL (non è visibile) per aprire direttamente quella comunicazione.
      inviaPushAlCliente(com.clienteId, (ab) => ({
        titolo: 'Studiofy',
        corpo: 'Hai 1 nuova comunicazione',
        url: '/portale/' + ab.token + '?com=' + encodeURIComponent(com.id),
      }));
    });
  } catch (err) {
    console.error('[gestionale] Errore controllando le nuove comunicazioni per le notifiche push:', err.message);
  }
}

// ---------------------------------------------------------------------------
// Backup a più strati di dati-studio.json. La scrittura atomica sopra protegge solo dal file "a
// metà" se il processo si interrompe nel momento sbagliato - non è uno storico, è solo l'ultimo
// stato. Qui invece si tiene una copia distinta ogni volta che scatta uno snapshot, così c'è un
// punto nel tempo a cui tornare se un dato viene cancellato per sbaglio, un import va storto, o il
// file si corrompe. Due "strati": più momenti fissi durante la giornata (8:00/12:00/16:00) e più
// giorni di storico (rotazione automatica, si tengono gli ultimi 30 giorni). Dato che questo server
// NON resta sempre acceso (si avvia "ogni tanto"), c'è anche uno snapshot di sicurezza a ogni
// avvio: se il PC si accende più tardi delle 8/12/16 di oggi, quell'orario non scatterebbe mai da
// solo senza questo.
// Se è indicata solo la cartella dei dati (STUDIOFY_DIR_DATI, es. un server di prova) i backup vanno accanto a quei dati,
// non nella cartella backup/ dell'installazione: così le copie di prova non si mescolano a quelle vere (e
// backup/config non viene sovrascritta con la chiave di un'altra cartella). Installazione piatta e installer: invariato.
const CARTELLA_BACKUP = process.env.STUDIOFY_DIR_BACKUP || (process.env.STUDIOFY_DIR_DATI ? path.join(process.env.STUDIOFY_DIR_DATI, 'backup') : path.join(CARTELLA, 'backup'));
const ORARI_BACKUP = [8, 12, 16]; // ore locali del giorno in cui si tenta uno snapshot fisso
const GIORNI_DA_CONSERVARE_BACKUP = 30;
let ultimaFasciaBackupFatta = null; // 'YYYY-MM-DD-<ora>' dell'ultima fascia oraria già tentata oggi

function formattaDataOraFileBackup(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

// Come nomeFileLibero() per i documenti: evita di sovrascrivere in silenzio un backup esistente se
// per qualunque motivo scattano due snapshot nello stesso secondo (es. avvio del server + subito
// dopo un ripristino manuale) - senza questo, il secondo backup avrebbe lo stesso nome del primo e
// lo cancellerebbe per davvero, vanificando lo scopo di avere uno storico.
function nomeBackupLibero(base) {
  let candidato = base;
  let n = 2;
  while (fs.existsSync(path.join(CARTELLA_BACKUP, candidato))) {
    candidato = base.replace(/\.json$/, `_${n}.json`);
    n++;
  }
  return candidato;
}

// Elenco degli snapshot di codice (vedi eseguiBackupPiattaforma), raggruppati per timestamp così
// l'interfaccia può offrire "ripristina questo punto nel tempo" come un'unica azione invece di far
// scegliere file per file - il punto di tutto questo task è che un rollback come quello del
// 25/09/2026 si risolva con un clic, non con tre ripristini separati fatti a mano.
function elencoBackupPiattaforma() {
  try {
    if (!fs.existsSync(CARTELLA_BACKUP)) return [];
    const perTimestamp = {};
    const voci = fs.readdirSync(CARTELLA_BACKUP);
    FILE_PIATTAFORMA_BACKUP.forEach((nomeOriginale) => {
      const prefisso = 'piattaforma-' + nomeOriginale.replace(/\./g, '_') + '_';
      voci.filter((f) => f.startsWith(prefisso)).forEach((f) => {
        const resto = f.slice(prefisso.length); // 'YYYY-MM-DD_HH-MM-SS(_N)?.ext'
        const m = resto.match(/^(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})(?:_\d+)?\.(?:htm|js)$/);
        if (!m) return;
        const ts = m[1];
        if (!perTimestamp[ts]) perTimestamp[ts] = { timestamp: ts, file: [] };
        perTimestamp[ts].file.push({ nomeOriginale, nomeBackup: f });
      });
    });
    return Object.values(perTimestamp)
      .map((v) => {
        const stat = fs.statSync(path.join(CARTELLA_BACKUP, v.file[0].nomeBackup));
        return Object.assign({}, v, { data: stat.mtime.toISOString() });
      })
      .sort((a, b) => b.data.localeCompare(a.data));
  } catch (err) {
    console.error('[gestionale] Errore leggendo l\'elenco backup piattaforma:', err.message);
    return [];
  }
}

function elencoBackup() {
  try {
    if (!fs.existsSync(CARTELLA_BACKUP)) return [];
    return fs.readdirSync(CARTELLA_BACKUP)
      .filter((f) => f.startsWith('dati-studio_') && f.endsWith('.json'))
      .map((f) => {
        const stat = fs.statSync(path.join(CARTELLA_BACKUP, f));
        return { file: f, data: stat.mtime.toISOString(), dimensione: stat.size };
      })
      .sort((a, b) => b.data.localeCompare(a.data)); // più recente per primo
  } catch (err) {
    console.error('[gestionale] Errore leggendo l\'elenco backup:', err.message);
    return [];
  }
}

// Task Matteo (dopo l'incidente del rollback aggiornamento del 25/09/2026 - un manifesto GitHub di
// test dimenticato ha sovrascritto gestionale.htm/server.js con una versione vecchissima, e non
// c'era NESSUNO snapshot del codice da cui recuperare, solo dei dati): "facciamo in modo che i
// backup contengano non solo i dati dei clienti ma di tutta la piattaforma così avremmo potuto
// risolvere questo problema con un clic". Da qui: ogni giro di backup salva anche un'istantanea dei
// file di codice della piattaforma (quelli che un aggiornamento può sovrascrivere), non solo
// dati-studio.json - stesso ritmo (8/12/16 + avvio), stessa rotazione 30 giorni, stessa dedup
// "non ricreare se identico all'ultimo". Un ripristino da qui riporta ANCHE il codice a un punto
// nel tempo preciso, non solo i dati.
const FILE_PIATTAFORMA_BACKUP = elencoFileCodice(CARTELLA);

function pulisciBackupVecchi() {
  try {
    const soglia = Date.now() - GIORNI_DA_CONSERVARE_BACKUP * 24 * 60 * 60 * 1000;
    fs.readdirSync(CARTELLA_BACKUP)
      .filter((f) => /^(dati-studio|piattaforma-[a-zA-Z0-9_.-]+)_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(_\d+)?\.(json|htm|js)$/.test(f))
      .forEach((f) => {
        const percorso = path.join(CARTELLA_BACKUP, f);
        if (fs.statSync(percorso).mtimeMs < soglia) fs.unlinkSync(percorso);
      });
  } catch (err) { /* pulizia non riuscita: non blocca nulla, si ritenta al prossimo backup */ }
}

// Snapshot dei file di codice della piattaforma (non i dati) - vedi commento sopra FILE_PIATTAFORMA_BACKUP.
// Ogni file ha la propria dedup indipendente (es. server.js cambia raramente, gestionale.htm più
// spesso: non ha senso che l'uno blocchi/duplichi il backup dell'altro).
function eseguiBackupPiattaforma(motivo, suffisso) {
  const creati = [];
  for (const nomeFile of FILE_PIATTAFORMA_BACKUP) {
    try {
      const percorsoOrigine = path.join(CARTELLA, nomeFile);
      if (!fs.existsSync(percorsoOrigine)) continue; // es. portale-cliente.htm potrebbe non esistere in installazioni vecchie
      const contenuto = fs.readFileSync(percorsoOrigine, 'utf8');
      if (!contenuto.trim()) continue;
      const prefisso = 'piattaforma-' + nomeFile.replace(/\./g, '_') + '_';
      const estensione = path.extname(nomeFile); // '.htm' o '.js'
      const esistenti = fs.readdirSync(CARTELLA_BACKUP).filter((f) => f.startsWith(prefisso) && f.endsWith(estensione)).sort();
      const ultimo = esistenti[esistenti.length - 1];
      if (ultimo && fs.readFileSync(path.join(CARTELLA_BACKUP, ultimo), 'utf8') === contenuto) continue;
      const nome = nomeBackupLibero(prefisso + suffisso + estensione);
      fs.writeFileSync(path.join(CARTELLA_BACKUP, nome), contenuto, 'utf8');
      creati.push(nome);
    } catch (err) {
      console.error(`[gestionale] Errore creando il backup di "${nomeFile}":`, err.message);
    }
  }
  if (creati.length) console.log(`[gestionale] Backup piattaforma creato (${motivo}): ${creati.map(n => 'backup/' + n).join(', ')}`);
}

// Copia di sicurezza dei documenti dei clienti (cartella documenti-clienti/) e dei file di
// configurazione: finora il backup copriva solo dati-studio.json e il codice. Qui è uno "specchio
// cumulativo": si copia solo ciò che manca o è cambiato e NON si cancella mai nulla, così anche un
// documento eliminato per sbaglio dall'app resta recuperabile da backup/documenti-clienti/.
const FILE_CONFIG_BACKUP = ['accesso-esterno.json', 'accesso-lan.json', 'push-abbonamenti.json', 'responsabili-password.json', 'mail-operatori.json', 'mail-google.json', 'mail-inviate.json', 'license.json', 'package.json', 'backup-esterno.json', 'openapi-sdi-registro.json'];
// Segreti: SOLO nella copia locale backup/config, mai nella copia esterna (che può essere un cloud).
const FILE_CONFIG_SOLO_LOCALE = ['credenziali.key', 'openapi-sdi.json'];
// Fatture passive scaricate dallo SdI (XML): stesso "specchio" dei documenti dei clienti. Le fatture emesse
// (XML compreso) stanno già dentro dati-studio.json, quindi sono negli snapshot dei dati.
function cartellaFatturePassive() { return path.join(CARTELLA_DATI, 'fatture-passive'); }
function specchiaCartella(origine, destinazione) {
  if (!fs.existsSync(origine)) return 0;
  let copiati = 0;
  fs.mkdirSync(destinazione, { recursive: true });
  for (const voce of fs.readdirSync(origine, { withFileTypes: true })) {
    const o = path.join(origine, voce.name), d = path.join(destinazione, voce.name);
    if (voce.isDirectory()) { copiati += specchiaCartella(o, d); continue; }
    if (!voce.isFile()) continue;
    const so = fs.statSync(o);
    if (fs.existsSync(d)) { const sd = fs.statSync(d); if (sd.size === so.size && sd.mtimeMs >= so.mtimeMs) continue; }
    fs.copyFileSync(o, d);
    copiati++;
  }
  return copiati;
}
function eseguiBackupDocumentiEConfig() {
  try {
    const n = specchiaCartella(CARTELLA_DOCUMENTI, path.join(CARTELLA_BACKUP, 'documenti-clienti'));
    const cfg = path.join(CARTELLA_BACKUP, 'config');
    fs.mkdirSync(cfg, { recursive: true });
    // credenziali.key SOLO nella copia locale: senza la chiave le password cifrate non si recuperano
    // dopo un ripristino; NON va nella copia esterna (può essere un cloud): lì resterebbe accanto ai dati
    // cifrati e annullerebbe la cifratura. Per un ripristino da copia esterna la chiave va conservata a parte.
    for (const f of FILE_CONFIG_BACKUP.concat(FILE_CONFIG_SOLO_LOCALE)) {
      const o = path.join(f === 'package.json' ? CARTELLA : CARTELLA_DATI, f);
      if (fs.existsSync(o)) fs.copyFileSync(o, path.join(cfg, f));
    }
    specchiaCartella(cartellaFatturePassive(), path.join(CARTELLA_BACKUP, 'fatture-passive'));
    if (n) console.log(`[gestionale] Backup documenti clienti: ${n} file copiati in backup/documenti-clienti`);
  } catch (err) {
    console.error('[gestionale] Errore nel backup di documenti/configurazione:', err.message);
  }
}


// Copia ESTERNA dei backup (task #228): tutto il resto del backup sta sullo stesso disco di Studiofy,
// quindi un guasto al disco porterebbe via dati e copie insieme. Se lo studio indica una cartella
// su un altro disco / NAS / cartella sincronizzata (OneDrive, Google Drive...) a ogni giro di backup
// si copia lì: dati correnti + una copia al giorno (30 giorni), documenti dei clienti (specchio,
// senza mai cancellare) e file di configurazione. La cartella si imposta da Impostazioni > Dati.
const FILE_BACKUP_ESTERNO = path.join(CARTELLA_DATI, 'backup-esterno.json');
let ULTIMO_BACKUP_ESTERNO = null; // {data, ok, errore, documenti}
function leggiConfigBackupEsterno() {
  try { return JSON.parse(fs.readFileSync(FILE_BACKUP_ESTERNO, 'utf8')) || {}; } catch (e) { return {}; }
}
function eseguiBackupEsterno() {
  const cfg = leggiConfigBackupEsterno();
  if (!cfg.cartella) return null;
  try {
    const dest = cfg.cartella;
    fs.mkdirSync(dest, { recursive: true });
    if (fs.existsSync(FILE_DATI)) {
      const contenuto = fs.readFileSync(FILE_DATI);
      fs.writeFileSync(path.join(dest, 'dati-studio.json'), contenuto);
      const giornaliero = path.join(dest, 'dati-studio_' + formattaDataOraFileBackup(new Date()).slice(0, 10) + '.json');
      fs.writeFileSync(giornaliero, contenuto);
      const soglia = Date.now() - GIORNI_DA_CONSERVARE_BACKUP * 24 * 60 * 60 * 1000;
      fs.readdirSync(dest).filter((f) => /^dati-studio_\d{4}-\d{2}-\d{2}\.json$/.test(f)).forEach((f) => {
        try { if (fs.statSync(path.join(dest, f)).mtimeMs < soglia) fs.unlinkSync(path.join(dest, f)); } catch (e) { /* ignora */ }
      });
    }
    const nDoc = specchiaCartella(CARTELLA_DOCUMENTI, path.join(dest, 'documenti-clienti'));
    specchiaCartella(cartellaFatturePassive(), path.join(dest, 'fatture-passive'));
    const cfgDir = path.join(dest, 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    for (const f of FILE_CONFIG_BACKUP.concat(FILE_PIATTAFORMA_BACKUP)) {
      const o = path.join(FILE_PIATTAFORMA_BACKUP.includes(f) || f === 'package.json' ? CARTELLA : CARTELLA_DATI, f);
      if (fs.existsSync(o)) fs.copyFileSync(o, path.join(cfgDir, f));
    }
    ULTIMO_BACKUP_ESTERNO = { data: new Date().toISOString(), ok: true, errore: null, documenti: nDoc };
  } catch (err) {
    console.error('[gestionale] Backup esterno non riuscito:', err.message);
    ULTIMO_BACKUP_ESTERNO = { data: new Date().toISOString(), ok: false, errore: err.message, documenti: 0 };
  }
  return ULTIMO_BACKUP_ESTERNO;
}
// motivo: solo per il log in console, non cambia il comportamento. Non crea un doppione se il
// contenuto è identico all'ultimo backup salvato (es. giornata senza nessuna modifica) - evita di
// riempire la cartella di copie inutili tenendo comunque uno storico reale quando qualcosa cambia.
function eseguiBackup(motivo) {
  try {
    fs.mkdirSync(CARTELLA_BACKUP, { recursive: true });
    const suffisso = formattaDataOraFileBackup(new Date());
    if (fs.existsSync(FILE_DATI)) {
      const contenuto = fs.readFileSync(FILE_DATI, 'utf8');
      if (contenuto.trim()) {
        const esistenti = fs.readdirSync(CARTELLA_BACKUP).filter((f) => f.startsWith('dati-studio_') && f.endsWith('.json')).sort();
        const ultimo = esistenti[esistenti.length - 1];
        if (!ultimo || fs.readFileSync(path.join(CARTELLA_BACKUP, ultimo), 'utf8') !== contenuto) {
          const nome = nomeBackupLibero('dati-studio_' + suffisso + '.json');
          fs.writeFileSync(path.join(CARTELLA_BACKUP, nome), contenuto, 'utf8');
          console.log(`[gestionale] Backup creato (${motivo}): backup/${nome}`);
        }
      }
    }
    eseguiBackupPiattaforma(motivo, suffisso);
    eseguiBackupDocumentiEConfig();
    eseguiBackupEsterno();
    pulisciBackupVecchi();
  } catch (err) {
    console.error('[gestionale] Errore creando il backup:', err.message);
  }
}

function contaFile(cartella) {
  if (!fs.existsSync(cartella)) return 0;
  let n = 0;
  for (const v of fs.readdirSync(cartella, { withFileTypes: true })) n += v.isDirectory() ? contaFile(path.join(cartella, v.name)) : (v.isFile() ? 1 : 0);
  return n;
}
// File di "origine" che NON hanno una copia nello specchio (stesso percorso relativo).
function fileMancantiNelloSpecchio(origine, specchio) {
  if (!fs.existsSync(origine)) return 0;
  let n = 0;
  for (const v of fs.readdirSync(origine, { withFileTypes: true })) {
    const o = path.join(origine, v.name), d = path.join(specchio, v.name);
    if (v.isDirectory()) n += fileMancantiNelloSpecchio(o, d);
    else if (v.isFile() && !fs.existsSync(d)) n++;
  }
  return n;
}
function riepilogoDati(dati) {
  const conta = (k) => Array.isArray(dati && dati[k]) ? dati[k].length : 0;
  return { clienti: conta('clienti'), task: conta('taskTeam'), preventivi: conta('preventivi'), fattureEmesse: conta('fattureClienti'), incassi: conta('incassi'), documenti: conta('documenti') };
}
function verificaBackup() {
  eseguiBackup('verifica dei backup');
  const controlli = [];
  const aggiungi = (voce, ok, dettaglio, avviso) => controlli.push({ voce, esito: ok ? 'ok' : (avviso ? 'avviso' : 'errore'), dettaglio });
  // 1. ultimo snapshot dei dati
  const attuale = fs.existsSync(FILE_DATI) ? fs.readFileSync(FILE_DATI, 'utf8') : '';
  const elenco = elencoBackup();
  const ultimo = elenco[0];
  if (!ultimo) aggiungi('Copia dei dati', false, 'Nessuna copia dei dati nella cartella backup.');
  else {
    let dati = null;
    try { dati = JSON.parse(fs.readFileSync(path.join(CARTELLA_BACKUP, ultimo.file), 'utf8')); } catch (e) { /* illeggibile */ }
    if (!dati) aggiungi('Copia dei dati', false, 'L\'ultima copia (' + ultimo.file + ') non si riesce a leggere.');
    else {
      const r = riepilogoDati(dati);
      const uguale = fs.readFileSync(path.join(CARTELLA_BACKUP, ultimo.file), 'utf8') === attuale;
      aggiungi('Copia dei dati', true, (uguale ? 'Aggiornata ai dati di adesso' : 'Leggibile ma diversa dai dati attuali (modifiche nel frattempo)') + ': ' + r.clienti + ' clienti, ' + r.task + ' task, ' + r.preventivi + ' preventivi, ' + r.fattureEmesse + ' fatture emesse, ' + r.incassi + ' incassi. Copie conservate: ' + elenco.length + '.');
    }
  }
  // 2. documenti dei clienti
  const docTot = contaFile(CARTELLA_DOCUMENTI), docMancanti = fileMancantiNelloSpecchio(CARTELLA_DOCUMENTI, path.join(CARTELLA_BACKUP, 'documenti-clienti'));
  aggiungi('Documenti dei clienti', docMancanti === 0, docMancanti === 0 ? docTot + ' file, tutti copiati.' : docMancanti + ' file su ' + docTot + ' non sono nella copia.');
  // 3. fatturazione: fatture passive e registro SdI
  const fpTot = contaFile(cartellaFatturePassive()), fpMancanti = fileMancantiNelloSpecchio(cartellaFatturePassive(), path.join(CARTELLA_BACKUP, 'fatture-passive'));
  aggiungi('Fatture ricevute dallo SdI', fpMancanti === 0, fpTot ? (fpMancanti === 0 ? fpTot + ' file XML, tutti copiati.' : fpMancanti + ' file su ' + fpTot + ' non sono nella copia.') : 'Nessuna fattura ricevuta finora.');
  const reg = path.join(CARTELLA_DATI, 'openapi-sdi-registro.json');
  if (fs.existsSync(reg)) {
    let okReg = false; try { JSON.parse(fs.readFileSync(path.join(CARTELLA_BACKUP, 'config', 'openapi-sdi-registro.json'), 'utf8')); okReg = true; } catch (e) { /* manca o illeggibile */ }
    aggiungi('Registro degli invii allo SdI', okReg, okReg ? 'Copiato e leggibile.' : 'La copia manca o non si legge.');
  }
  // 4. chiave delle password
  const chiave = path.join(CARTELLA_DATI, 'credenziali.key');
  if (fs.existsSync(chiave)) {
    const copia = path.join(CARTELLA_BACKUP, 'config', 'credenziali.key');
    const ok = fs.existsSync(copia) && fs.readFileSync(copia).equals(fs.readFileSync(chiave));
    aggiungi('Chiave delle password salvate', ok, ok ? 'Copiata (solo su questo PC, non nella copia esterna).' : 'La copia della chiave manca o è diversa.');
  }
  // 5. copia esterna
  const cfgEst = leggiConfigBackupEsterno();
  if (!cfgEst.cartella) aggiungi('Copia su un altro disco', false, 'Non impostata: se il disco di questo PC si rompe si perdono dati e backup insieme. Impostala qui sotto (altro disco, NAS o cartella OneDrive/Google Drive).', true);
  else {
    let okEst = false, dettaglio = '';
    try {
      const testo = fs.readFileSync(path.join(cfgEst.cartella, 'dati-studio.json'), 'utf8');
      JSON.parse(testo);
      okEst = testo === attuale;
      dettaglio = okEst ? 'Dati copiati e leggibili in ' + cfgEst.cartella + '.' : 'Leggibile ma non aggiornata in ' + cfgEst.cartella + '.';
      const mancEst = fileMancantiNelloSpecchio(CARTELLA_DOCUMENTI, path.join(cfgEst.cartella, 'documenti-clienti'));
      if (mancEst) { okEst = false; dettaglio += ' Mancano ' + mancEst + ' documenti.'; }
    } catch (e) { dettaglio = 'Non riesco a leggere la copia in ' + cfgEst.cartella + ': ' + e.message; }
    aggiungi('Copia su un altro disco', okEst, dettaglio);
  }
  const esito = controlli.some(c => c.esito === 'errore') ? 'errore' : (controlli.some(c => c.esito === 'avviso') ? 'avviso' : 'ok');
  scriviLog('Verifica backup: ' + esito + ' (' + controlli.map(c => c.voce + '=' + c.esito).join(', ') + ')');
  return { esito, controlli, data: new Date().toISOString(), cartellaBackup: CARTELLA_BACKUP };
}

// Controllo ogni minuto se è scattato uno degli orari fissi: una sola volta al giorno per fascia
// (la chiave include la data, quindi si "resetta" da sola il giorno dopo).
setInterval(() => {
  const ora = new Date();
  const oraCorrente = ora.getHours();
  if (!ORARI_BACKUP.includes(oraCorrente)) return;
  const chiave = ora.toISOString().slice(0, 10) + '-' + oraCorrente;
  if (chiave === ultimaFasciaBackupFatta) return;
  ultimaFasciaBackupFatta = chiave;
  eseguiBackup(`orario fisso ${oraCorrente}:00`);
}, 60 * 1000);

// ---------------------------------------------------------------------------
// Notifica in tempo reale a tutti i browser collegati (tranne, volendo, quello
// che ha appena scritto: gestito lato client confrontando l'"origine")
// ---------------------------------------------------------------------------
function notificaClientiSSE(origine) {
  const payload = 'data: ' + JSON.stringify({ tipo: 'statoAggiornato', origine: origine || null, ts: Date.now() }) + '\n\n';
  clientiSSE.forEach((res) => {
    try { res.write(payload); } catch (err) { /* client ormai disconnesso, ignorato */ }
  });
}

// Manda un comando dell'MCP a TUTTI i browser collegati (di norma ce n'è uno solo, quello dello
// studio): se più di uno è aperto verrebbe eseguito più volte, ma è uno scenario raro (più
// postazioni aperte contemporaneamente) e comunque innocuo per operazioni idempotenti come
// creare un cliente - non lo gestiamo in modo speciale per ora.
function notificaComandoSSE(comando) {
  // UN SOLO browser esegue il comando (il collegato da più tempo che risponde): prima andava a TUTTI
  // i browser collegati, quindi con due postazioni aperte ogni azione di Claude (es. "crea cliente")
  // veniva eseguita due volte (audit del 05/10/2026).
  const payload = 'data: ' + JSON.stringify({ tipo: 'comandoMcp', comando }) + '\n\n';
  for (const res of clientiSSE) {
    try { res.write(payload); return; } catch (err) { /* client ormai disconnesso: si prova il successivo */ }
  }
}

// Avvisa tutti i browser collegati che il server sta per riavviarsi (pulsante "Riavvia server" in
// Impostazioni, es. dopo aver applicato un aggiornamento) - così chi ha una schermata aperta con
// dati non salvati (una modale, un campo in modifica) vede il conto alla rovescia invece di trovarsi
// la connessione interrotta senza preavviso.
function notificaRiavvioImminente(secondi) {
  const payload = 'data: ' + JSON.stringify({ tipo: 'riavvioImminente', secondi }) + '\n\n';
  clientiSSE.forEach((res) => {
    try { res.write(payload); } catch (err) { /* client ormai disconnesso, ignorato */ }
  });
}
// Task Matteo (revisione del flusso: "se viene accettato da tutti avviene subito, se uno rifiuta si
// blocca"): chi ha già premuto "Ho visto, va bene" durante il conto alla rovescia attuale del
// riavvio - azzerato a ogni nuovo riavvio richiesto (vedi /api/server/riavvia). RIAVVIO_ONLINE_ATTESI
// è la lista di chi era online nel momento in cui il riavvio è stato richiesto: quando TUTTI quei
// nomi risultano in RIAVVIO_CONFERME, il riavvio parte subito invece di aspettare i 60 secondi
// interi. RIAVVIO_TIMER è il timeout in corso, così un rifiuto (vedi /api/server/riavvio-rifiuta)
// può annullarlo del tutto.
let RIAVVIO_CONFERME = [];
let RIAVVIO_ONLINE_ATTESI = [];
let RIAVVIO_TIMER = null;
function notificaRiavvioConferme() {
  const payload = 'data: ' + JSON.stringify({ tipo: 'riavvioConferme', conferme: RIAVVIO_CONFERME }) + '\n\n';
  clientiSSE.forEach((res) => {
    try { res.write(payload); } catch (err) { /* client ormai disconnesso, ignorato */ }
  });
}
function notificaRiavvioAnnullato(daOperatore) {
  const payload = 'data: ' + JSON.stringify({ tipo: 'riavvioAnnullato', da: daOperatore || null }) + '\n\n';
  clientiSSE.forEach((res) => {
    try { res.write(payload); } catch (err) { /* client ormai disconnesso, ignorato */ }
  });
}
// Riavvio anticipato (tutti hanno confermato prima dei 60s): avvisa anche chi NON ha ancora
// confermato/rifiutato che il conto alla rovescia si è interrotto perché si riavvia già, così il
// suo banner passa subito allo stato "sto ricaricando" invece di continuare a contare da solo fino
// al proprio timer locale (che tanto non corrisponderebbe più a quando il server si riavvia davvero).
function notificaRiavvioSubito() {
  const payload = 'data: ' + JSON.stringify({ tipo: 'riavvioSubito' }) + '\n\n';
  clientiSSE.forEach((res) => {
    try { res.write(payload); } catch (err) { /* client ormai disconnesso, ignorato */ }
  });
}
// Esegue davvero il riavvio (rilancio del processo + uscita) - richiamata sia dal timeout dei 60
// secondi sia, in anticipo, quando tutti gli online al momento della richiesta hanno confermato.
function eseguiRiavvioServerOra() {
  RIAVVIO_TIMER = null;
  rilanciaProcesso();
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Piccolo helper per servire file statici (solo gestionale.htm ci interessa)
// ---------------------------------------------------------------------------
/* La pagina e divisa in gestionale.htm + gestionale.css + gestionale-NN-nome.js (stessa cartella). Per il motore del portale (jsdom, senza rete)
   si ricompone una pagina con gli script inline, uno per file (stesso ordine e stessa separazione che ha il browser). */
function htmlAssemblato() {
  const h = fs.readFileSync(FILE_PAGINA, 'utf8');
  return h.replace(/<script src="(gestionale-\d\d-[a-z0-9-]+\.js)"><\/script>/g, (m, f) => '<script>\n' + fs.readFileSync(path.join(CARTELLA, f), 'utf8') + '\n</script>');
}
function serviFileCodice(res, nome) {
  fs.readFile(path.join(CARTELLA, nome), (err, contenuto) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('File non trovato: ' + nome); return; }
    res.writeHead(200, { 'Content-Type': (nome.endsWith('.css') ? 'text/css' : 'application/javascript') + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(contenuto);
  });
}
function serviGestionale(res) {
  fs.readFile(FILE_PAGINA, (err, contenuto) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Non trovo gestionale.htm nella cartella: ' + FILE_PAGINA + '\nMetti server.js nella stessa cartella del file gestionale.htm e riavvia.');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(contenuto);
  });
}

// Blocco dei tentativi di password: dopo 5 errori consecutivi dallo stesso indirizzo per lo stesso
// nome, il login resta bloccato 5 minuti (in memoria: si azzera al riavvio del server).
const erroriLogin = new Map();
const LOGIN_MAX_ERRORI = 5, LOGIN_BLOCCO_MS = 5 * 60 * 1000;
function tentativiLoginBloccati(chiave) {
  const e = erroriLogin.get(chiave);
  if (!e || !e.bloccatoFino) return 0;
  const resta = e.bloccatoFino - Date.now();
  if (resta <= 0) { erroriLogin.delete(chiave); return 0; }
  return resta;
}
function registraErroreLogin(chiave) {
  const e = erroriLogin.get(chiave) || { n: 0, bloccatoFino: 0 };
  e.n++;
  if (e.n >= LOGIN_MAX_ERRORI) { e.bloccatoFino = Date.now() + LOGIN_BLOCCO_MS; e.n = 0; }
  erroriLogin.set(chiave, e);
}
function leggiCorpoRichiesta(req, callback) {
  let corpo = '';
  req.on('data', (chunk) => {
    corpo += chunk;
    if (corpo.length > 50 * 1024 * 1024) { // 50 MB, limite di sicurezza generoso
      req.destroy();
    }
  });
  // Rete di sicurezza: un errore non previsto dentro il callback (es. JSON non valido letto fuori da un try) non deve
  // spegnere il server: si scrive nel log e si risponde con un errore (vedi gestisciRichiesta).
  req.on('end', () => {
    try { callback(corpo); } catch (err) {
      scriviLog('Errore nella richiesta ' + req.method + ' ' + String(req.url).slice(0, 200) + ': ' + (err && err.stack ? err.stack : err));
      const res = req.__risposta;
      try { if (res && !res.headersSent) { res.writeHead(err instanceof SyntaxError ? 400 : 500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, errore: err instanceof SyntaxError ? 'Richiesta non valida.' : 'Errore interno.' })); } } catch (e) { /* già chiusa */ }
    }
  });
}

// ---------------------------------------------------------------------------
// Server HTTP
// ---------------------------------------------------------------------------
// SICUREZZA (controllo generale 2026-12-03): un errore sincrono durante una richiesta (es. un indirizzo con una
// codifica % non valida, "/portale/%E0%A4%A", che fa lanciare decodeURIComponent) arrivava fino a
// uncaughtException e SPEGNEVA tutto Studiofy: dall'accesso esterno bastava un link sbagliato, senza login.
// Ora l'errore si scrive nel log e la richiesta riceve una risposta d'errore, il server resta su.
function gestisciRichiesta(req, res) {
  req.__risposta = res;
  try {
    gestisciRichiestaInterna(req, res);
  } catch (err) {
    const malformata = err instanceof URIError;
    if (!malformata) scriviLog('Errore nella richiesta ' + req.method + ' ' + String(req.url).slice(0, 200) + ': ' + (err && err.stack ? err.stack : err));
    try {
      if (!res.headersSent) res.writeHead(malformata ? 400 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(malformata ? 'Indirizzo non valido.' : 'Errore interno.');
    } catch (e) { /* connessione già chiusa */ }
  }
}
function gestisciRichiestaInterna(req, res) {
  const url = req.url.split('?')[0];

  // SICUREZZA: header di difesa su OGNI risposta. nosniff = il browser non "indovina" il tipo di un file
  // caricato (niente HTML/JS eseguito travestito da documento); frame-ancestors/X-Frame-Options = Studiofy non
  // si puo' incorniciare in un sito esterno (clickjacking); Referrer-Policy = i link del portale (con il
  // token nell'indirizzo) non finiscono nel referrer dei siti che il cliente apre dopo.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  res.setHeader('Referrer-Policy', 'no-referrer');

  // Unica eccezione al "nessun CORS" qui sotto: il modulo «Richiedi un preventivo» del SITO dello studio (altro dominio)
  // manda la richiesta a questo indirizzo. Solo scrittura, niente dati in risposta, attivabile/disattivabile da Impostazioni.
  if (url === '/api/sito-richiesta-preventivo') { gestisciRichiestaPreventivoSito(req, res); return; }

  // SICUREZZA: nessun header CORS. Prima c'era "Access-Control-Allow-Origin: *", che permetteva a
  // QUALUNQUE sito aperto nel browser di leggere i dati dello studio da questo server. La pagina di
  // Studiofy e il server hanno la stessa origine, quindi CORS non serve. Per sicurezza una richiesta
  // che scrive (non GET) con un'origine diversa da quella del server viene rifiutata: blocca i siti
  // esterni che provassero a scrivere dati "alla cieca".
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin) {
    let origineHost = null;
    try { origineHost = new URL(req.headers.origin).host.toLowerCase(); } catch (e) { origineHost = null; }
    if (origineHost !== String(req.headers.host || '').toLowerCase()) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Richiesta da un\'origine non consentita.');
      return;
    }
  }

  if (url === '/' || url === '/gestionale.htm') {
    serviGestionale(res);
    return;
  }
  if (req.method === 'GET' && /^\/(gestionale\.css|gestionale-\d\d-[a-z0-9-]+\.js)$/.test(url)) {
    serviFileCodice(res, url.slice(1));
    return;
  }

  if (url === '/api/stato' && req.method === 'GET') {
    const dati = leggiDati();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Stato-Rev': String(REV_STATO) });
    res.end(dati ? JSON.stringify(dati) : '{}');
    return;
  }

  if (url === '/api/stato' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        // Scrittura condizionata: se il browser dichiara su quale revisione ha lavorato e nel frattempo
        // qualcun altro ha salvato, NON si sovrascrive: si restituisce lo stato corrente (409) e il browser
        // unisce le modifiche. Senza intestazione (client vecchi, strumenti) si scrive come prima.
        const revDichiarata = req.headers['x-stato-rev'];
        if (revDichiarata && String(revDichiarata) !== String(REV_STATO)) {
          const attuale = leggiDati();
          res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8', 'X-Stato-Rev': String(REV_STATO) });
          res.end(attuale ? JSON.stringify(attuale) : '{}');
          return;
        }
        // Snapshot PRIMA di sovrascrivere: è l'unico modo che ha server.js di accorgersi che è
        // comparsa una nuova comunicazione (non c'è un sistema eventi separato, solo questi sync
        // periodici dell'intero STATE dal browser dello studio) - serve per le notifiche push.
        const precedente = leggiDati();
        scriviDati(dati);
        inviaPushNuoveComunicazioni(precedente, dati);
        const origine = req.headers['x-client-id'] || null;
        notificaClientiSSE(origine);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Stato-Rev': String(REV_STATO) });
        res.end('{"ok":true}');
      } catch (err) {
        console.error('[gestionale] Errore salvando i dati ricevuti:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end('{"ok":false,"errore":"JSON non valido"}');
      }
    });
    return;
  }

  if (url === '/api/comando' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let comando;
      try {
        const dati = JSON.parse(corpo);
        if (!dati || typeof dati.azione !== 'string' || !dati.azione) throw new Error('azione mancante');
        comando = { id: 'cmd' + (prossimoComandoId++), azione: dati.azione, parametri: dati.parametri || {} };
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Richiesta non valida: ' + err.message }));
        return;
      }
      if (clientiSSE.length === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Nessun browser con il gestionale aperto è collegato a questo server in questo momento: apri il gestionale dall\'indirizzo del server (es. http://localhost:' + PORTA + ') prima di chiedere a Claude di scrivere qualcosa.' }));
        return;
      }
      const timer = setTimeout(() => {
        risolviComando(comando.id, { ok: false, errore: 'Timeout: il gestionale non ha risposto al comando entro ' + (TIMEOUT_COMANDO_MS / 1000) + ' secondi (tab in background con throttling del browser? errore non gestito lato browser?).' });
      }, TIMEOUT_COMANDO_MS);
      comandiInAttesa.set(comando.id, { res, timer });
      notificaComandoSSE(comando);
    });
    return;
  }

  if (url === '/api/comando-risultato' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        risolviComando(dati.id, { ok: !!dati.ok, risultato: dati.risultato != null ? dati.risultato : null, errore: dati.errore || null });
      } catch (err) { /* corpo malformato: nulla da risolvere, ignorato */ }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end('{"ok":true}');
    });
    return;
  }

  // Collegamento delle IA via URL (ChatGPT, Gemini...): dice se il server MCP HTTP è attivo e dà il
  // token. Solo da questo PC (loopback): il token è l'unica chiave d'accesso ai dati dello studio.
  if (url === '/api/ia-collegamento' && req.method === 'GET') {
    const ip = String((req.socket && req.socket.remoteAddress) || '');
    if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"errore":"Disponibile solo da questo PC."}'); return; }
    statoMcpHttp((attivo) => {
      let token = '';
      try { token = fs.readFileSync(FILE_TOKEN_IA, 'utf8').trim(); } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, attivo, porta: PORTA_MCP_HTTP, token }));
    });
    return;
  }
  if (url === '/api/ia-nuovo-token' && req.method === 'POST') {
    const ip = String((req.socket && req.socket.remoteAddress) || '');
    if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) { res.writeHead(403); res.end(); return; }
    try { fs.unlinkSync(FILE_TOKEN_IA); } catch (e) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true,"nota":"Chiudi e riapri Studiofy per generare il nuovo token."}');
    return;
  }

  /* Modalità privacy per l'IA (mcp-server/privacy.js): interruttore salvato in un file accanto alla vista MCP, letto dal connettore a ogni chiamata. */
  if (url === '/api/privacy-ia' && (req.method === 'GET' || req.method === 'POST')) {
    const ip = String((req.socket && req.socket.remoteAddress) || '');
    if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"errore":"Disponibile solo da questo PC."}'); return; }
    const FILE_PRIVACY_CFG = path.join(CARTELLA_MCP_SERVER, 'privacy-config.json');
    const FILE_PRIVACY_MAPPA = path.join(CARTELLA_MCP_SERVER, 'privacy-mappa.json');
    const rispondi = () => {
      let attiva = true, voci = 0;
      try { attiva = JSON.parse(fs.readFileSync(FILE_PRIVACY_CFG, 'utf8')).attiva !== false; } catch (e) {}
      try { voci = (JSON.parse(fs.readFileSync(FILE_PRIVACY_MAPPA, 'utf8')).voci || []).length; } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, attiva, voci }));
    };
    if (req.method === 'GET') { rispondi(); return; }
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const { attiva } = JSON.parse(corpo || '{}');
        fs.mkdirSync(CARTELLA_MCP_SERVER, { recursive: true });
        fs.writeFileSync(FILE_PRIVACY_CFG, JSON.stringify({ attiva: attiva !== false }, null, 1), 'utf8');
        rispondi();
      } catch (e) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"errore":"Richiesta non valida."}'); }
    });
    return;
  }

  if (url === '/api/mcp-vista' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const vista = JSON.parse(corpo);
        // Controllo minimo di sanità: non riscrivere il file con qualcosa che non è una vista
        // valida (es. richiesta troncata o corpo vuoto) - meglio tenere l'ultima buona.
        if (!vista || typeof vista !== 'object' || !Array.isArray(vista.clienti) || !Array.isArray(vista.scadenze)) {
          throw new Error('Vista MCP non valida (mancano clienti/scadenze)');
        }
        fs.mkdirSync(CARTELLA_MCP_SERVER, { recursive: true });
        fs.writeFileSync(FILE_MCP_VISTA_TMP, JSON.stringify(vista, null, 2), 'utf8');
        fs.renameSync(FILE_MCP_VISTA_TMP, FILE_MCP_VISTA);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end('{"ok":true}');
      } catch (err) {
        // Non bloccante: il salvataggio principale dei dati (/api/stato) non dipende da questo.
        // Se fallisce, il tool MCP userà semplicemente l'ultima vista buona già su disco.
        console.error('[gestionale] Errore aggiornando la vista MCP:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  if (url === '/api/eventi' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    clientiSSE.push(res);
    const keepalive = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (err) { clearInterval(keepalive); }
    }, 25000);
    req.on('close', () => {
      clearInterval(keepalive);
      clientiSSE = clientiSSE.filter((r) => r !== res);
    });
    return;
  }

  // Scarica il file di log (task #158) - da mandare a chi presta assistenza quando qualcosa non
  // funziona, soprattutto ora che Studiofy gira come app desktop senza nessuna finestra di console da
  // guardare. Se il log non esiste ancora (nessun problema si è mai verificato) risponde comunque
  // con un file vuoto invece di un errore, per non complicare l'esperienza di chi lo scarica.
  if (url === '/api/log' && req.method === 'GET') {
    let contenuto = '';
    try { contenuto = fs.readFileSync(FILE_LOG, 'utf8'); } catch (err) { /* nessun log ancora: file vuoto va bene */ }
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': 'attachment; filename="studiofy-log.txt"',
    });
    res.end(contenuto);
    return;
  }

  if (url === '/api/licenza' && req.method === 'GET') {
    // Stato della licenza per il tab "Gestione studio" (solo lettura). Senza chiave pubblica accanto
    // a server.js l'installazione non e' licenziata (uso interno): richiesta=false.
    let info = { richiesta: false };
    try {
      const chiavePub = chiavePubblicaLicenza();
      if (chiavePub) {
        const lib = require(path.join(CARTELLA, 'licensing', 'lib.js'));
        const lic = JSON.parse(fs.readFileSync(path.join(CARTELLA_DATI, 'license.json'), 'utf8'));
        const esito = lib.verificaLicenza(lic, chiavePub);
        info = { richiesta: true, valida: !!esito.valida, studio: (esito.dati || lic).studio || null, scadenza: (esito.dati || lic).scadenza || null, fingerprint: lib.calcolaFingerprint(), motivo: esito.motivo || null };
      }
    } catch (err) { info = { richiesta: true, valida: false, motivo: 'licenza non leggibile' }; }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(info));
    return;
  }

  if (url === '/api/versione' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, versione: VERSIONE_LOCALE }));
    return;
  }

  // Stato locale (nessun contatto con internet): c'e un aggiornamento gia scaricato in attesa di riavvio?
  if (url === '/api/aggiornamenti/stato' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, versioneLocale: VERSIONE_LOCALE, scaricata: statoAggiornamentoScaricato() }));
    return;
  }

  // Verifica se c'è una versione più recente pubblicata - SOLO su richiesta esplicita dall'interfaccia
  // (mai automatico/in background): scarica solo il piccolo manifesto JSON, non i file veri.
  if (url === '/api/aggiornamenti/verifica' && req.method === 'GET') {
    verificaAggiornamentoDisponibile().then((manifesto) => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        versioneLocale: VERSIONE_LOCALE,
        versioneRemota: manifesto.versione,
        aggiornamentoDisponibile: versioneENuova(manifesto.versione, VERSIONE_LOCALE),
        note: manifesto.note || '',
        scaricata: statoAggiornamentoScaricato(),
      }));
    }).catch((err) => {
      scriviLog('Verifica aggiornamenti non riuscita: ' + err.message);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, errore: err.message }));
    });
    return;
  }

  // Applica l'aggiornamento: ri-scarica il manifesto (non si fida di uno passato dal client) e poi
  // i file - solo quelli in whitelist, solo da GitHub, vedi applicaAggiornamento() più sopra.
  if ((url === '/api/aggiornamenti/scarica' || url === '/api/aggiornamenti/applica') && req.method === 'POST') {
    verificaAggiornamentoDisponibile()
      .then((manifesto) => {
        // Difesa in profondità: anche se qualcosa chiama questo endpoint senza passare prima da
        // /api/aggiornamenti/verifica (es. un pulsante rimasto con dati vecchi in pagina), non si
        // applica MAI un manifesto che non sia realmente più nuovo della versione locale - stesso
        // motivo del commento su versioneENuova() più sopra.
        if (!versioneENuova(manifesto.versione, VERSIONE_LOCALE)) {
          throw new Error('Il manifesto remoto (versione ' + manifesto.versione + ') non è più recente della versione locale (' + VERSIONE_LOCALE + '): nessun aggiornamento da applicare.');
        }
        return scaricaAggiornamento(manifesto);
      })
      .then((fileAggiornati) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, file: fileAggiornati }));
      }).catch((err) => {
        scriviLog('Applicazione aggiornamento non riuscita: ' + err.message);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      });
    return;
  }

  if (url === '/api/presenza' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, online: presenzaOnlineElenco() }));
    return;
  }

  if (url === '/api/presenza' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const nome = String(dati.operatore || '').trim();
        const deviceId = String(dati.deviceId || '').trim() || null;
        if (nome) {
          const passwordCfg = leggiResponsabiliPassword();
          if (passwordCfg[nome]) {
            // Referente con sessione esclusiva vera: l'heartbeat DEVE portare il token ottenuto da
            // /api/operatore-login per questo stesso dispositivo, altrimenti la sessione non è (più)
            // valida - un altro dispositivo può averla presa nel frattempo, o è scaduta - e si
            // segnala sessioneScaduta così il client forza il logout invece di restare "online" in
            // modo silenziosamente sbagliato.
            const token = String(dati.token || '');
            if (!sessioneEsclusivaValida(nome, token, deviceId)) {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: true, sessioneScaduta: true, online: presenzaOnlineElenco() }));
              return;
            }
            sessioneAttivaPerNome.set(nome, { token, deviceId, ultimoHeartbeat: Date.now() });
            presenzaOperatori.set(nome, { ts: Date.now(), deviceId });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, occupato: false, online: presenzaOnlineElenco() }));
            return;
          }
          // Task #114 (nessuna password impostata per questo referente): comportamento invariato,
          // solo avviso "soft" aggirabile - un dispositivo diverso da quello già attivo su questo
          // nome NON sovrascrive silenziosamente la presenza (altrimenti i due dispositivi si
          // "strapperebbero" a vicenda il presidio ogni 15s) a meno che non forzi esplicitamente
          // (l'utente ha confermato l'avviso lato client di "nome già in uso altrove").
          const occupato = presenzaOccupataDaAltroDispositivo(nome, deviceId);
          if (occupato && !dati.forza) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, occupato: true, online: presenzaOnlineElenco() }));
            return;
          }
          presenzaOperatori.set(nome, { ts: Date.now(), deviceId });
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, occupato: false, online: presenzaOnlineElenco() }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Stato "chi ha una password impostata" (mai la password stessa) - usato in Impostazioni per
  // mostrare il lucchetto giusto per ogni responsabile, e nel selettore operatore per sapere a chi
  // chiedere la password prima di attribuirsi quel nome.
  if (url === '/api/responsabili-password-stato' && req.method === 'GET') {
    const cfg = leggiResponsabiliPassword();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, nomiConPassword: Object.keys(cfg).filter(n => cfg[n]) }));
    return;
  }

  // Impostare/cambiare/rimuovere la password di un referente (lato amministrazione, in
  // Impostazioni) - password vuota = rimuove la protezione per quel nome, tornando al comportamento
  // "soft" di prima.
  if (url === '/api/responsabili-password' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const nome = String(dati.nome || '').trim();
        const password = String(dati.password || '');
        if (!nome) { res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, errore: 'Nome mancante.' })); return; }
        const cfg = leggiResponsabiliPassword();
        if (password) cfg[nome] = password; else delete cfg[nome];
        scriviResponsabiliPassword(cfg);
        // Rimuovendo la password si chiude anche un'eventuale sessione esclusiva ancora attesa per
        // quel nome: da questo momento è di nuovo un nome "libero" col solo avviso soft.
        if (!password) { sessioneAttivaPerNome.delete(nome); salvaSessioniEsclusive(); }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Segue una rinomina/eliminazione del responsabile fatta in Impostazioni (STATE.meta.responsabili
  // vive solo lato client in dati-studio.json - il file delle password è keyed per nome esatto,
  // quindi senza questo la password resterebbe orfana sotto il vecchio nome). Nessun errore se il
  // vecchio nome non aveva una password: operazione no-op, non bloccante.
  if (url === '/api/responsabili-password-rinomina' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const vecchioNome = String(dati.vecchioNome || '').trim();
        const nuovoNome = String(dati.nuovoNome || '').trim();
        const cfg = leggiResponsabiliPassword();
        if (vecchioNome && nuovoNome && vecchioNome !== nuovoNome && cfg[vecchioNome]) {
          cfg[nuovoNome] = cfg[vecchioNome];
          delete cfg[vecchioNome];
          scriviResponsabiliPassword(cfg);
          const sess = sessioneAttivaPerNome.get(vecchioNome);
          if (sess) { sessioneAttivaPerNome.set(nuovoNome, sess); sessioneAttivaPerNome.delete(vecchioNome); salvaSessioniEsclusive(); }
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Login per un referente con password impostata: verifica la password e, se il nome non è già
  // occupato da un ALTRO dispositivo con sessione ancora viva, assegna un token di sessione
  // esclusiva. Se è occupato, la richiesta è RIFIUTATA (non un avviso aggirabile come per i
  // referenti senza password) - vera esclusività, come chiesto da Matteo.
  if (url === '/api/operatore-login' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const nome = String(dati.nome || '').trim();
        const password = String(dati.password || '');
        const deviceId = String(dati.deviceId || '').trim() || null;
        const chiaveTentativi = ((req.socket && req.socket.remoteAddress) || '?') + '|' + nome.toLowerCase();
        const blocco = tentativiLoginBloccati(chiaveTentativi);
        if (blocco) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, errore: 'Troppi tentativi errati. Riprova tra ' + Math.ceil(blocco / 60000) + ' minuti.' }));
          return;
        }
        const cfg = leggiResponsabiliPassword();
        const passwordAttesa = cfg[nome];
        if (!passwordAttesa) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, errore: 'Questo referente non ha una password impostata.' }));
          return;
        }
        // confronto a tempo costante, stesso schema di autenticazioneBasicOk
        const a = Buffer.from(password);
        const b = Buffer.from(passwordAttesa);
        const passwordCorretta = a.length === b.length && crypto.timingSafeEqual(a, b);
        if (!passwordCorretta) {
          registraErroreLogin(chiaveTentativi);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, errore: 'Password non corretta.' }));
          return;
        }
        erroriLogin.delete(chiaveTentativi);
        const sessioneAttuale = sessioneAttivaPerNome.get(nome);
        const occupatoDaAltri = sessioneAttuale
          && sessioneAttuale.deviceId !== deviceId
          && (Date.now() - sessioneAttuale.ultimoHeartbeat <= SESSIONE_ESCLUSIVA_TTL_MS);
        if (occupatoDaAltri) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, occupato: true, errore: nome + ' è già collegato in questo momento da un altro dispositivo. Per usare questo nome qui, chi lo sta usando ora deve prima disconnettersi.' }));
          return;
        }
        const token = crypto.randomBytes(16).toString('hex');
        sessioneAttivaPerNome.set(nome, { token, deviceId, ultimoHeartbeat: Date.now() });
        salvaSessioniEsclusive();
        presenzaOperatori.set(nome, { ts: Date.now(), deviceId });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, token, online: presenzaOnlineElenco() }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }


  // Bug segnalato da Matteo: il pulsante "Copia link porta" copiava sempre http://localhost:<porta>
  // - un indirizzo che funziona SOLO sul PC dello studio (localhost è sempre "questo PC", per
  // chiunque altro lo apra). Serve l'IP reale in rete locale, non "localhost" (stessa funzione già
  // usata per il launcher di collegamento dei colleghi, vedi indirizziRete/scriviLauncherCollegamento).
  if (url === '/api/indirizzi-rete' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, indirizzi: indirizziRete(), hostname: os.hostname() }));
    return;
  }

  // Secondo pulsante richiesto da Matteo: il link ngrok VERO (pubblico, es. https://xxxx.ngrok-free.app),
  // non l'indirizzo di rete locale - ngrok non lo comunica a Studiofy in automatico, ma lo espone lui
  // stesso in locale sulla sua API di ispezione (http://127.0.0.1:4040/api/tunnels) quando è in
  // esecuzione sullo STESSO PC del server. Interrogata qui su richiesta esplicita del pulsante (mai
  // in polling continuo: se ngrok non è aperto in quel momento fallisce in fretta - timeout corto -
  // e il client mostra un messaggio chiaro invece di un link sbagliato); interrogaNgrokLocale() ora
  // vive a livello di modulo (vedi sopra, vicino ad avviaNgrok) perché serve anche lì per sapere se
  // il tunnel è davvero partito, non solo qui.
  if (url === '/api/ngrok-tunnels' && req.method === 'GET') {
    interrogaNgrokLocale().then((dati) => {
      // Ogni tunnel espone config.addr come "http://localhost:<porta>" (o senza schema a seconda
      // della versione di ngrok): estraiamo solo il numero di porta per il confronto lato client.
      const tunnel = (dati.tunnels || []).map((t) => {
        const m = /:(\d+)\s*$/.exec(String((t.config && t.config.addr) || ''));
        return { publicUrl: t.public_url, porta: m ? Number(m[1]) : null };
      }).filter((t) => t.porta);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, tunnel }));
    }).catch((err) => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, errore: err.message }));
    });
    return;
  }

  if (url === '/api/avvia-ngrok' && req.method === 'POST') {
    // Task #199: una sola porta ormai, "porta" nel corpo non serve più davvero - resta accettata
    // (se presente deve combaciare) solo per non rompere eventuali chiamate già in volo da un
    // frontend non ancora aggiornato nello stesso identico momento di un redeploy.
    leggiCorpoRichiesta(req, (corpo) => {
      let richiesta;
      try { richiesta = JSON.parse(corpo || '{}'); } catch (err) { richiesta = {}; }
      if (richiesta.porta !== undefined && Number(richiesta.porta) !== PORTA_ESTERNA) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Porta non valida.' }));
        return;
      }
      avviaNgrok(PORTA_ESTERNA).then((risultato) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(risultato));
      });
    });
    return;
  }

  // Gestione dei dispositivi autorizzati sulla rete locale: SOLO da questo PC (mai da un altro dispositivo ne' dal tunnel).
  if (url.indexOf('/api/accesso-lan') === 0) {
    if (!richiestaLocale(req)) { res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, errore: 'Gestibile solo dal PC dello studio.' })); return; }
    if (url === '/api/accesso-lan' && req.method === 'GET') {
      const lista = Object.entries(CFG_LAN.dispositivi).map(([id, d]) => ({ id, nome: d.nome, ip: d.ip, creato: d.creato, ultimoUso: d.ultimoUso })).sort((a, b) => b.ultimoUso - a.ultimoUso);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      const passwordChiara = CFG_LAN.passwordCifrata ? (decifraCredenziale(CFG_LAN.passwordCifrata) || null) : null;
      res.end(JSON.stringify({ ok: true, dispositivi: lista, password: passwordChiara, passwordInizialeInFile: fs.existsSync(FILE_PASSWORD_LAN_INIZIALE) }));
      return;
    }
    if (req.method === 'POST') {
      leggiCorpoRichiesta(req, (corpo) => {
        const rispondi = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
        try {
          const dati = JSON.parse(corpo || '{}');
          if (url === '/api/accesso-lan/password') {
            const nuova = String(dati.password || '');
            if (nuova.length < 8) return rispondi(400, { ok: false, errore: 'La password deve avere almeno 8 caratteri.' });
            impostaPasswordLan(nuova);
            try { fs.unlinkSync(FILE_PASSWORD_LAN_INIZIALE); } catch (e) { /* gia' assente */ }
            return rispondi(200, { ok: true });
          }
          if (url === '/api/accesso-lan/revoca') {
            if (dati.tutti) CFG_LAN.dispositivi = {}; else delete CFG_LAN.dispositivi[String(dati.id || '')];
            salvaCfgLan();
            return rispondi(200, { ok: true });
          }
          rispondi(404, { ok: false, errore: 'Non trovato.' });
        } catch (err) { rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
      });
      return;
    }
  }

  if (url === '/api/accesso-esterno' && req.method === 'GET') {
    // La password del collaboratore esterno si legge solo dal PC dello studio.
    if (!richiestaLocale(req)) { res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, errore: 'Visibile solo dal PC dello studio.' })); return; }
    const cfg = leggiConfigAccessoEsterno();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      porta: PORTA_ESTERNA,
      // "attivo" per il collaboratore significa "credenziali impostate" (vedi autenticazioneBasicOk
      // in creaServerEsterno) - non c'è più un listener separato da aprire/chiudere, vedi task #199.
      team: { utente: cfg.team.utente, password: cfg.team.password, attivo: !!(cfg.team.utente && cfg.team.password) },
      ngrokAutoavvio: cfg.ngrokAutoavvio,
    }));
    return;
  }

  // Task #173/#199: interruttore "avvia ngrok automaticamente all'avvio di Studiofy" - un booleano
  // unico ora che la porta è una sola (prima era {clienti, team}, una voce a porta).
  if (url === '/api/ngrok-autoavvio' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo || '{}');
        const cfgAttuale = leggiConfigAccessoEsterno();
        const ngrokAutoavvio = dati.ngrokAutoavvio !== undefined ? !!dati.ngrokAutoavvio : cfgAttuale.ngrokAutoavvio;
        scriviConfigAccessoEsterno({ team: cfgAttuale.team, ngrokAutoavvio });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ngrokAutoavvio }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  if (url === '/api/accesso-esterno' && req.method === 'POST') {
    // Task #199: non c'è più la porta clienti da configurare qui (non l'ha mai avuta, un login
    // condiviso) né un listener separato da aprire/chiudere per il collaboratore - "attivo" è solo
    // una funzione di utente/password non vuoti, controllata al volo da autenticazioneBasicOk.
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const utente = String(dati.utente || '').trim();
        const password = String(dati.password || '');
        const cfg = leggiConfigAccessoEsterno();
        cfg.team = { utente, password };
        scriviConfigAccessoEsterno(cfg);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, attivo: !!(utente && password) }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Pulsante "Riavvia server" in Impostazioni: avvisa chi è collegato (con un conto alla rovescia,
  // non a sorpresa), fa un backup di sicurezza, POI rilancia se stesso come nuovo processo (vedi
  // rilanciaProcesso più sopra) e SOLO DOPO chiude quello attuale - un vero riavvio con un click,
  // non solo una chiusura (task Matteo: "il riavvio del server non funziona, si chiude e basta").
  // Task Matteo (revisione): 60 secondi di preavviso MASSIMO, ma se TUTTI gli operatori che erano
  // online nel momento della richiesta confermano ("Ho visto, va bene") prima che scadano, il
  // riavvio parte subito, senza aspettare oltre - vedi eseguiRiavvioServerOra e RIAVVIO_ONLINE_ATTESI.
  // Se invece anche un solo operatore rifiuta (/api/server/riavvio-rifiuta), il riavvio è annullato
  // del tutto: va richiesto di nuovo da Impostazioni quando si è pronti.
  if (url === '/api/server/riavvia' && req.method === 'POST') {
    const online = Object.keys(presenzaOnlineElenco());
    const secondiAttesa = 60;
    RIAVVIO_CONFERME = [];
    RIAVVIO_ONLINE_ATTESI = online.slice();
    if (RIAVVIO_TIMER) clearTimeout(RIAVVIO_TIMER);
    notificaRiavvioImminente(secondiAttesa);
    scriviLog('Riavvio manuale del server richiesto' + (online.length ? (' (utenti online: ' + online.join(', ') + ')') : '') + '.');
    eseguiBackup('prima di un riavvio manuale del server');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, secondi: secondiAttesa, online }));
    RIAVVIO_TIMER = setTimeout(eseguiRiavvioServerOra, secondiAttesa * 1000);
    return;
  }

  // Conferma di un operatore ("ho visto, va bene procedere") durante il conto alla rovescia del
  // riavvio. Se con questa conferma TUTTI quelli che erano online alla richiesta hanno ormai
  // confermato, il riavvio parte subito invece di aspettare lo scadere dei 60 secondi.
  if (url === '/api/server/riavvio-conferma' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let dati = {};
      try { dati = JSON.parse(corpo); } catch (err) { /* corpo vuoto o malformato: nessuna conferma valida */ }
      const operatore = dati && typeof dati.operatore === 'string' ? dati.operatore.trim() : '';
      if (operatore && !RIAVVIO_CONFERME.includes(operatore)) RIAVVIO_CONFERME.push(operatore);
      notificaRiavvioConferme();
      const tuttiConfermato = RIAVVIO_TIMER && RIAVVIO_ONLINE_ATTESI.length > 0
        && RIAVVIO_ONLINE_ATTESI.every((n) => RIAVVIO_CONFERME.includes(n));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, conferme: RIAVVIO_CONFERME, subito: !!tuttiConfermato }));
      if (tuttiConfermato) {
        scriviLog('Tutti gli operatori online (' + RIAVVIO_ONLINE_ATTESI.join(', ') + ') hanno confermato: riavvio anticipato.');
        clearTimeout(RIAVVIO_TIMER);
        notificaRiavvioSubito();
        // Piccolo ritardo per dare tempo a questa risposta di uscire sul socket prima che il
        // processo termini - altrimenti il fetch del client che ha appena confermato rischia di
        // vedersi la connessione interrotta invece della risposta ok:true. Il nuovo timer va
        // riassegnato a RIAVVIO_TIMER (non lasciato "libero"): altrimenti un rifiuto arrivato in
        // questa finestra di 300ms vedrebbe ancora l'id del VECCHIO timer (già scaduto/cancellato),
        // lo cancellerebbe inutilmente e notificherebbe "annullato" a tutti - ma il riavvio, non più
        // tracciato da nessuna variabile, avverrebbe comunque 300ms dopo: client convinti che sia
        // stato annullato, mentre il server si riavvia lo stesso.
        RIAVVIO_TIMER = setTimeout(eseguiRiavvioServerOra, 300);
      }
    });
    return;
  }

  // Rifiuto di un operatore ("non ora"): a differenza della conferma, questo BLOCCA davvero il
  // riavvio - viene annullato del tutto, non solo rimandato, e va richiesto di nuovo da Impostazioni
  // quando tutti sono pronti (task Matteo: "se uno rifiuta si blocca").
  if (url === '/api/server/riavvio-rifiuta' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let dati = {};
      try { dati = JSON.parse(corpo); } catch (err) { /* corpo vuoto o malformato */ }
      const operatore = dati && typeof dati.operatore === 'string' ? dati.operatore.trim() : '';
      const cEraUnRiavvioInCorso = !!RIAVVIO_TIMER;
      if (RIAVVIO_TIMER) { clearTimeout(RIAVVIO_TIMER); RIAVVIO_TIMER = null; }
      RIAVVIO_CONFERME = [];
      RIAVVIO_ONLINE_ATTESI = [];
      if (cEraUnRiavvioInCorso) {
        scriviLog('Riavvio manuale annullato' + (operatore ? (' da ' + operatore) : '') + '.');
        notificaRiavvioAnnullato(operatore);
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, annullato: cEraUnRiavvioInCorso }));
    });
    return;
  }

  // Copia esterna dei backup + recupero documenti dallo specchio interno (task #228)
  // ---- Mail: una casella Gmail per operatore. Due modi: "Accedi con Google" (OAuth, consigliato) o password per le app (SMTP) ----
  if (url === '/api/mail/google/ritorno' && req.method === 'GET') {
    // pagina su cui Google rimanda il browser dopo l'autorizzazione (stesso PC del server: indirizzo di loopback)
    const q = new URL(req.url, 'http://localhost').searchParams;
    completaAutorizzazioneGoogle({ code: q.get('code'), state: q.get('state'), errore: q.get('error') }).then((esito) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><meta charset="utf-8"><title>Studiofy</title><body style="font-family:Segoe UI,Arial,sans-serif;background:#001D3D;color:#e6eeff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center;max-width:460px;padding:24px"><h2>' + (esito.ok ? '✓ Casella collegata' : '⚠ Collegamento non riuscito') + '</h2><p>' + String(esito.ok ? 'Puoi chiudere questa scheda e tornare a Studiofy.' : esito.errore).replace(/[<>&]/g, '') + '</p></div></body>');
    });
    return;
  }
  if ((url === '/api/mail/stato' || url === '/api/mail/config' || url === '/api/mail/invia' || url.startsWith('/api/mail/google/') || url.startsWith('/api/mail/richieste/')) && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      const rispondi = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
      let dati;
      try { dati = JSON.parse(corpo); } catch (err) { return rispondi({ ok: false, errore: 'Richiesta non valida.' }); }
      const operatore = String(dati.operatore || '').trim();
      if (!operatore) return rispondi({ ok: false, errore: 'Scegli prima chi sei (operatore) in alto a destra.' });
      // un referente con password impostata usa la casella solo con la sua sessione valida
      if (leggiResponsabiliPassword()[operatore] && !sessioneEsclusivaValida(operatore, String(dati.token || ''), String(dati.deviceId || ''))) {
        return rispondi({ ok: false, errore: 'Sessione di ' + operatore + ' non valida: rientra con la tua password.' });
      }
      const tutte = leggiMailOperatori();
      const mia = tutte[operatore];
      const cfgG = leggiConfigGoogleMail();
      const statoMio = () => { const mia = leggiMailOperatori()[operatore]; return { ok: true, configurata: !!(mia && ((mia.utente && mia.passwordCifrata) || mia.googleRefreshCifrato)), metodo: mia ? (mia.googleRefreshCifrato ? 'google' : (mia.passwordCifrata ? 'password' : '')) : '', utente: mia ? (mia.utente || '') : '', nome: mia ? (mia.nome || '') : '', lettura: !!(mia && mia.googleRefreshCifrato && mia.lettura), googlePronto: !!(leggiConfigGoogleMail().clientId && leggiConfigGoogleMail().clientSecretCifrato), googleClientId: leggiConfigGoogleMail().clientId || '' }; };
      if (url === '/api/mail/stato') return rispondi(statoMio());

      // --- Google: credenziali del progetto Cloud dello studio (una volta sola) ---
      if (url === '/api/mail/google/config') {
        if (dati.rimuovi) { scriviConfigGoogleMail({}); return rispondi(Object.assign(statoMio(), { googlePronto: false, googleClientId: '' })); }
        const clientId = String(dati.clientId || '').trim();
        const segretoNuovo = String(dati.clientSecret || '').trim();
        if (!/\.apps\.googleusercontent\.com$/.test(clientId)) return rispondi({ ok: false, errore: 'L\'ID client deve finire con «.apps.googleusercontent.com».' });
        const segretoCifrato = segretoNuovo ? cifraCredenziale(segretoNuovo) : cfgG.clientSecretCifrato;
        if (!segretoCifrato) return rispondi({ ok: false, errore: 'Manca il segreto client.' });
        scriviConfigGoogleMail({ clientId, clientSecretCifrato: segretoCifrato });
        return rispondi({ ok: true, googlePronto: true, googleClientId: clientId });
      }
      if (url === '/api/mail/google/avvia') {
        if (!(cfgG.clientId && cfgG.clientSecretCifrato)) return rispondi({ ok: false, errore: 'Prima inserisci l\'ID client e il segreto del progetto Google (una volta sola per lo studio).' });
        const redirectUri = (process.env.STUDIOFY_GOOGLE_RITORNO || ('http://127.0.0.1:' + PORTA)) + '/api/mail/google/ritorno';
        const nonce = crypto.randomBytes(18).toString('hex');
        for (const [k, v] of autorizzazioniGoogle) if (Date.now() - v.creata > 10 * 60 * 1000) autorizzazioniGoogle.delete(k);
        autorizzazioniGoogle.set(nonce, { operatore, redirectUri, creata: Date.now() });
        return rispondi({ ok: true, url: mailGoogle.urlAutorizzazione({ clientId: cfgG.clientId, redirectUri, state: nonce, loginHint: (mia && mia.utente) || undefined, base: process.env.STUDIOFY_GOOGLE_PROVA }) });
      }
      if (url === '/api/mail/google/codice') {
        // collega dal browser di un altro PC: la pagina finale non si apre, l'utente incolla qui l'indirizzo che vede
        const r = mailGoogle.leggiRitorno(dati.testo);
        if (!r) return rispondi({ ok: false, errore: 'Non trovo il codice nell\'indirizzo incollato: copia tutto l\'indirizzo della pagina finale.' });
        return completaAutorizzazioneGoogle(r, operatore).then(rispondi);
      }

      if (url === '/api/mail/config') {
        if (dati.rimuovi) {
          if (mia && mia.googleRefreshCifrato) { const rt = decifraCredenziale(mia.googleRefreshCifrato); if (rt && !String(rt).startsWith('ENC1:')) mailGoogle.revoca({ token: rt, base: process.env.STUDIOFY_GOOGLE_PROVA }); }
          delete tutte[operatore]; scriviMailOperatori(tutte); accessoGoogleMemoria.delete(operatore);
          return rispondi(Object.assign(statoMio(), { configurata: false, metodo: '', utente: '', nome: '' }));
        }
        if (dati.soloNome && mia) { mia.nome = String(dati.nome || '').trim(); scriviMailOperatori(tutte); return rispondi(statoMio()); }
        const utente = String(dati.utente || '').trim();
        if (!mailGmail.indirizzoValido(utente)) return rispondi({ ok: false, errore: 'Indirizzo Gmail non valido.' });
        const passwordNuova = String(dati.password || '').replace(/\s+/g, '');
        const passwordCifrata = passwordNuova ? cifraCredenziale(passwordNuova) : (mia && mia.passwordCifrata);
        if (!passwordCifrata) return rispondi({ ok: false, errore: 'Inserisci la «password per le app» di Google.' });
        tutte[operatore] = { utente, nome: String(dati.nome || '').trim(), passwordCifrata };   // sceglie il metodo password: l'eventuale accesso Google si ricollega a parte
        scriviMailOperatori(tutte);
        accessoGoogleMemoria.delete(operatore);
        return rispondi(Object.assign({}, statoMio(), { ok: true }));
      }

      // --- lettura delle risposte alle richieste di documenti (solo accesso Google con permesso di lettura) ---
      if (url.startsWith('/api/mail/richieste/')) {
        if (!mia || !mia.googleRefreshCifrato) return rispondi({ ok: false, errore: 'La lettura delle risposte richiede il collegamento con «Accedi con Google».' });
        if (!mia.lettura) return rispondi({ ok: false, errore: 'Per leggere le risposte devi ricollegare la casella: Impostazioni → Studio → La mia casella mail → Scollega e poi «Accedi con Google» (consenti anche la lettura).', serveRicollegamento: true });
        const mioInd = String(mia.utente || '').toLowerCase();
        if (url === '/api/mail/richieste/controlla') {
          const lista = (Array.isArray(dati.richieste) ? dati.richieste : []).filter(x => x && /^[\w-]{3,64}$/.test(String(x.threadId || ''))).slice(0, 40);
          return (async () => {
            const risultati = [];
            for (const rich of lista) {
              const t = await conGoogle(operatore, mia, (tk, b) => mailGoogle.leggiThread({ accessToken: tk, threadId: rich.threadId, base: b }));
              if (!t.ok) { risultati.push({ id: String(rich.id || ''), errore: t.errore }); if (/ricollega|Credenziali/.test(t.errore || '')) break; continue; }
              risultati.push({ id: String(rich.id || ''), threadId: rich.threadId, messaggi: t.messaggi.filter(x => !x.mio && x.daIndirizzo !== mioInd).map(x => ({ id: x.id, da: x.da, daIndirizzo: x.daIndirizzo, data: x.data, anteprima: x.anteprima, allegati: x.allegati })) });
            }
            rispondi({ ok: true, risultati });
          })();
        }
        if (url === '/api/mail/richieste/allegato' || url === '/api/mail/richieste/archivia') {
          const threadId = String(dati.threadId || ''), messageId = String(dati.messageId || ''), attachmentId = String(dati.attachmentId || '');
          return (async () => {
            // l'allegato deve appartenere alla conversazione indicata e non essere stato inviato dall'operatore stesso
            const t = await conGoogle(operatore, mia, (tk, b) => mailGoogle.leggiThread({ accessToken: tk, threadId, base: b }));
            if (!t.ok) return rispondi({ ok: false, errore: t.errore });
            const msg = t.messaggi.find(x => x.id === messageId && !x.mio);
            const all = msg && msg.allegati.find(x => x.id === attachmentId);
            if (!all) return rispondi({ ok: false, errore: 'Allegato non trovato in questa conversazione.' });
            if (ESTENSIONI_VIETATE_ALLEGATI.test(all.nome)) return rispondi({ ok: false, errore: 'Tipo di file non ammesso («' + all.nome + '»): per sicurezza Studiofy non lo apre né lo archivia.' });
            if (all.dimensione > 25 * 1024 * 1024) return rispondi({ ok: false, errore: 'Allegato troppo grande (oltre 25 MB).' });
            const f = await conGoogle(operatore, mia, (tk, b) => mailGoogle.scaricaAllegato({ accessToken: tk, messageId, attachmentId, base: b }));
            if (!f.ok) return rispondi({ ok: false, errore: f.errore });
            if (url === '/api/mail/richieste/allegato') return rispondi({ ok: true, nomeFile: all.nome, tipo: all.tipo, base64: f.base64 });
            if (dati.confermato !== true) return rispondi({ ok: false, errore: 'Archiviazione non confermata.' });
            try {
              const esito = scriviFileClienteCaricato({ clienteId: dati.clienteId, clienteNome: dati.clienteNome, sottocartella: dati.sottocartella, nomeFile: String(dati.nomeFile || all.nome), contenutoBase64: f.base64 });
              console.log('[gestionale] Allegato da mail archiviato da ' + operatore + ': ' + esito.percorso);
              rispondi({ ok: true, percorso: esito.percorso, nomeFile: esito.nomeFile, dimensione: esito.dimensione });
            } catch (err) { rispondi({ ok: false, errore: err.message }); }
          })();
        }
        return rispondi({ ok: false, errore: 'Operazione sconosciuta.' });
      }

      // --- invio ---
      if (!mia || !(mia.passwordCifrata || mia.googleRefreshCifrato)) return rispondi({ ok: false, errore: 'La tua casella Gmail non è ancora configurata (Impostazioni → Studio → La mia casella mail).' });
      const erroreControllo = controlloServerMail(dati, operatore, mia.utente);
      if (erroreControllo) { registraMailInviata({ data: new Date().toISOString(), operatore, metodo: mia.googleRefreshCifrato ? 'google' : 'password', a: String(dati.a || '').slice(0, 200), cc: String(dati.cc || '').slice(0, 200), oggetto: String(dati.oggetto || '').slice(0, 200), contesto: String(dati.contesto || ''), esito: 'bloccata', errore: erroreControllo }); return rispondi({ ok: false, errore: erroreControllo }); }
      const finalizza = (esito, errore) => {
        if (esito && dati.tipo !== 'prova') mailRecenti.push({ chi: operatore, quando: Date.now(), hash: hashMail(dati) });
        registraMailInviata({ data: new Date().toISOString(), operatore, metodo: mia.googleRefreshCifrato ? 'google' : 'password', a: String(dati.a || '').slice(0, 200), cc: String(dati.cc || '').slice(0, 200), oggetto: String(dati.oggetto || '').slice(0, 200), contesto: String(dati.contesto || ''), esito: esito ? 'inviata' : 'errore', errore: esito ? '' : String(errore || '').slice(0, 300) });
      };
      if (mia.googleRefreshCifrato) {
        return inviaConGoogle(operatore, mia, dati).then((esito) => {
          if (esito.ok) console.log('[gestionale] Mail inviata (Google) da ' + operatore + ' a ' + String(dati.a || '').slice(0, 80));
          finalizza(esito.ok, esito.errore);
          rispondi(esito.ok ? { ok: true, threadId: esito.threadId || '', messageId: esito.id || '' } : { ok: false, errore: esito.errore });
        });
      }
      const password = decifraCredenziale(mia.passwordCifrata);
      if (!password || String(password).startsWith('ENC1:')) return rispondi({ ok: false, errore: 'Non riesco a leggere la password salvata: reinseriscila nelle Impostazioni.' });
      const prova = process.env.STUDIOFY_SMTP_PROVA ? process.env.STUDIOFY_SMTP_PROVA.split(':') : null; // solo per i test: "host:porta"
      mailGmail.inviaGmail({
        utente: mia.utente, password, nome: mia.nome, a: dati.a, cc: dati.cc, bcc: dati.bcc, oggetto: dati.oggetto, corpo: dati.corpo,
        host: prova ? prova[0] : undefined, porta: prova ? parseInt(prova[1], 10) : undefined, sicuro: prova ? false : undefined,
      }).then((esito) => {
        if (esito.inviata) console.log('[gestionale] Mail inviata da ' + operatore + ' a ' + String(dati.a || '').slice(0, 80));
        finalizza(esito.inviata, esito.errore);
        rispondi(esito.inviata ? { ok: true } : { ok: false, errore: esito.errore });
      });
    });
    return;
  }
  if (url === '/api/backup/esterno' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ cartella: leggiConfigBackupEsterno().cartella || '', ultimo: ULTIMO_BACKUP_ESTERNO }));
    return;
  }
  if (url === '/api/backup/esterno' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const cartella = String(dati.cartella || '').trim();
        if (cartella && !path.isAbsolute(cartella)) throw new Error('Indica un percorso completo (es. D:\\Backup\\Studiofy oppure \\\\NAS\\studio\\studiofy).');
        if (cartella) {
          fs.mkdirSync(cartella, { recursive: true });
          const prova = path.join(cartella, '.studiofy-prova');
          fs.writeFileSync(prova, 'ok'); fs.unlinkSync(prova); // verifica che si possa scrivere davvero
        }
        fs.writeFileSync(FILE_BACKUP_ESTERNO, JSON.stringify({ cartella }, null, 2));
        const esito = cartella ? eseguiBackupEsterno() : null;
        if (!cartella) ULTIMO_BACKUP_ESTERNO = null;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: !esito || esito.ok, cartella, ultimo: esito, errore: esito && !esito.ok ? esito.errore : null }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Cartella non utilizzabile: ' + err.message }));
      }
    });
    return;
  }
  if (url === '/api/backup/esterno-ora' && req.method === 'POST') {
    const esito = eseguiBackupEsterno();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: !!(esito && esito.ok), ultimo: esito, errore: esito ? esito.errore : 'Nessuna cartella esterna impostata.' }));
    return;
  }
  // Ripristina i documenti clienti MANCANTI dallo specchio backup/documenti-clienti (mai sovrascrive
  // file esistenti: serve a recuperare ciò che è stato cancellato per sbaglio).
  if (url === '/api/backup/ripristina-documenti' && req.method === 'POST') {
    try {
      const src = path.join(CARTELLA_BACKUP, 'documenti-clienti');
      let n = 0;
      const ripristina = (o, d) => {
        if (!fs.existsSync(o)) return;
        fs.mkdirSync(d, { recursive: true });
        for (const v of fs.readdirSync(o, { withFileTypes: true })) {
          const oo = path.join(o, v.name), dd = path.join(d, v.name);
          if (v.isDirectory()) ripristina(oo, dd);
          else if (v.isFile() && !fs.existsSync(dd)) { fs.copyFileSync(oo, dd); n++; }
        }
      };
      ripristina(src, CARTELLA_DOCUMENTI);
      ripristina(path.join(CARTELLA_BACKUP, 'fatture-passive'), cartellaFatturePassive());
      // registro degli invii allo SdI: si rimette solo se manca del tutto (mai sopra a quello attuale)
      const regBackup = path.join(CARTELLA_BACKUP, 'config', 'openapi-sdi-registro.json'), regAttuale = path.join(CARTELLA_DATI, 'openapi-sdi-registro.json');
      if (fs.existsSync(regBackup) && !fs.existsSync(regAttuale)) { fs.copyFileSync(regBackup, regAttuale); n++; }
      scriviLog('Ripristino documenti mancanti dallo specchio di backup: ' + n + ' file.');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, ripristinati: n }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, errore: err.message }));
    }
    return;
  }

  // Verifica dei backup (Impostazioni > Dati): fa subito un giro di backup e poi controlla che le copie si
  // possano davvero rileggere: l'ultimo snapshot dei dati si apre ed è uguale ai dati attuali, nello specchio
  // ci sono tutti i documenti e le fatture passive, c'è la chiave delle password, la copia esterna è leggibile.
  if (url === '/api/backup/verifica' && req.method === 'POST') {
    const rispondiV = (codice, obj) => { res.writeHead(codice, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    try { rispondiV(200, Object.assign({ ok: true }, verificaBackup())); }
    catch (err) { rispondiV(500, { ok: false, errore: err.message }); }
    return;
  }
  if (url === '/api/backup/elenco' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(elencoBackup()));
    return;
  }

  if (url === '/api/backup/elenco-piattaforma' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(elencoBackupPiattaforma()));
    return;
  }

  // Ripristina il CODICE (gestionale.htm/server.js/portale-cliente.htm) a un punto nel tempo preciso
  // - task nato dall'incidente del 25/09/2026. Prima di sovrascrivere, backup dello stato attuale
  // (anche il ripristino stesso resta reversibile). server.js viene aggiornato per l'AVVIO
  // SUCCESSIVO: il processo in corso continua a girare con il codice attuale finché non viene
  // riavviato esplicitamente (stesso principio del pulsante "Riavvia server"), non un riavvio
  // automatico e silenzioso a metà di una richiesta.
  if (url === '/api/backup/ripristina-piattaforma' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const timestamp = String(dati.timestamp || '');
        if (!/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(timestamp)) throw new Error('Timestamp di backup non valido.');
        const voci = elencoBackupPiattaforma();
        const gruppo = voci.find((v) => v.timestamp === timestamp);
        if (!gruppo) throw new Error('Snapshot non trovato (potrebbe essere stato rimosso dalla pulizia automatica dei più vecchi di 30 giorni).');
        eseguiBackup('prima di un ripristino della piattaforma');
        const ripristinati = [];
        for (const voce of gruppo.file) {
          if (!FILE_PIATTAFORMA_BACKUP.includes(voce.nomeOriginale)) continue; // difesa in profondità, stessa whitelist degli aggiornamenti
          const percorsoBackup = path.join(CARTELLA_BACKUP, voce.nomeBackup);
          if (!fs.existsSync(percorsoBackup)) continue;
          const contenuto = fs.readFileSync(percorsoBackup, 'utf8');
          const destinazione = path.join(CARTELLA, voce.nomeOriginale);
          const temporaneo = destinazione + '.ripristino-tmp';
          fs.writeFileSync(temporaneo, contenuto, 'utf8');
          fs.renameSync(temporaneo, destinazione);
          ripristinati.push(voce.nomeOriginale);
        }
        scriviLog('Ripristino piattaforma allo snapshot ' + timestamp + ': ' + ripristinati.join(', ') + '. Serve un riavvio del server per usare questo codice.');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, file: ripristinati }));
      } catch (err) {
        console.error('[gestionale] Errore nel ripristino piattaforma da backup:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Ripristina dati-studio.json da uno degli snapshot automatici. Prima di sovrascrivere, mette
  // comunque in sicurezza lo stato ATTUALE con un backup (così anche il ripristino stesso è
  // reversibile), poi notifica tutti i browser collegati via SSE: si riallineano da soli con lo
  // stesso meccanismo già usato per la sincronizzazione multi-dispositivo, nessun ricaricamento
  // manuale della pagina richiesto (nemmeno per chi ha lanciato il ripristino).
  if (url === '/api/backup/ripristina' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const nomeFile = String(dati.file || '');
        if (!/^dati-studio_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(_\d+)?\.json$/.test(nomeFile)) {
          throw new Error('Nome del file di backup non valido.');
        }
        const percorsoBackup = path.join(CARTELLA_BACKUP, nomeFile);
        if (!fs.existsSync(percorsoBackup)) throw new Error('Backup non trovato (potrebbe essere stato rimosso dalla pulizia automatica dei più vecchi di 30 giorni).');
        const contenutoBackup = fs.readFileSync(percorsoBackup, 'utf8');
        JSON.parse(contenutoBackup); // valida che sia JSON leggibile prima di usarlo per sovrascrivere
        eseguiBackup('prima di un ripristino');
        fs.writeFileSync(FILE_DATI_TMP, contenutoBackup, 'utf8');
        fs.renameSync(FILE_DATI_TMP, FILE_DATI);
        notificaClientiSSE(null);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end('{"ok":true}');
      } catch (err) {
        console.error('[gestionale] Errore nel ripristino da backup:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  if (url === '/api/documenti/carica' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const esito = scriviFileClienteCaricato(dati);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, percorso: esito.percorso, nomeFile: esito.nomeFile, dimensione: esito.dimensione }));
      } catch (err) {
        console.error('[gestionale] Errore caricando documento:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Confronto PRIMA di salvare (usato dall'IA via MCP): dice se un file identico (stesso contenuto, SHA-256) è già in QUALSIASI punto
  // della cartella del cliente, e quali file ci sono già nella sottocartella di destinazione (per accorgersi di versioni diverse).
  if (url === '/api/documenti/confronta' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        if (!dati.clienteId || !dati.contenutoBase64) throw new Error('Dati mancanti (clienteId o contenuto file)');
        const buffer = Buffer.from(dati.contenutoBase64, 'base64');
        const hash = crypto.createHash('sha256').update(buffer).digest('hex');
        const base = cartellaBaseCliente(dati.clienteId, dati.clienteNome);
        const identici = [], nellaDestinazione = [];
        const segmenti = segmentiCartellaSicuri(dati.sottocartella);
        const dest = segmenti.length ? path.join(base, ...segmenti) : null;
        const visita = (dir, prof) => {
          let voci = [];
          try { voci = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
          for (const v of voci) {
            const p = path.join(dir, v.name);
            if (v.isDirectory()) { if (prof < 6) visita(p, prof + 1); continue; }
            let st; try { st = fs.statSync(p); } catch (e) { continue; }
            const rel = path.relative(CARTELLA_DOCUMENTI, p);
            if (st.size === buffer.length) {
              try { if (crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') === hash) identici.push(rel); } catch (e) { /* illeggibile: ignora */ }
            }
            if (dest && path.dirname(p) === dest) nellaDestinazione.push({ percorso: rel, dimensione: st.size, modificato: st.mtime.toISOString().slice(0, 10) });
          }
        };
        if (fs.existsSync(base)) visita(base, 0);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, hash, identici, nellaDestinazione }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Crea (se non esiste) una sottocartella nella cartella documenti di un cliente - usata dalle "pratiche" dei task:
  // la cartella "aaaa.gg.mm - nome pratica" esiste subito, anche prima di allegare il primo file.
  // Crea le aree standard (+ anno corrente) nella cartella di tutti i clienti indicati: [{ id, nome }].
  if (url === '/api/documenti/struttura' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const anno = new Date().getFullYear();
        let n = 0;
        for (const c of (Array.isArray(dati.clienti) ? dati.clienti : [])) {
          if (!c || !c.id) continue;
          assicuraStrutturaCliente(cartellaBaseCliente(c.id, c.nome), anno);
          n++;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, clienti: n, aree: AREE_CARTELLA_CLIENTE }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  if (url === '/api/documenti/cartella' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const idPulito = String(dati.clienteId || '').trim();
        const nomePulito = String(dati.clienteNome || idPulito || 'Cliente').trim();
        const segmenti = segmentiCartellaSicuri(dati.sottocartella);
        if (!idPulito || !segmenti.length) throw new Error('Dati mancanti (clienteId o nome cartella)');
        const base = cartellaBaseCliente(idPulito, nomePulito);
        const cartella = path.join(base, ...segmenti);
        fs.mkdirSync(cartella, { recursive: true });
        try { assicuraStrutturaCliente(base, null); } catch (e) { /* non blocca */ }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, sottocartella: segmenti.join('/'), percorso: path.relative(CARTELLA_DOCUMENTI, cartella) }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Elenco delle cartelle pratica lette dal disco (tab Documenti > Pratiche e controllo cartelle orfane).
  if (url === '/api/documenti/pratiche-elenco' && req.method === 'GET') {
    try {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, pratiche: scansionaPraticheDisco() }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, errore: err.message }));
    }
    return;
  }

  // Dice quali percorsi relativi (cartelle o file) esistono davvero sul disco: serve a vedere se la cartella di un task c'è ancora.
  if (url === '/api/documenti/percorsi-esistono' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const esistono = {};
        for (const p of (Array.isArray(dati.percorsi) ? dati.percorsi : []).slice(0, 2000)) {
          const abs = risolviPercorsoDocumento(String(p || ''));
          esistono[p] = !!(abs && abs !== CARTELLA_DOCUMENTI && fs.existsSync(abs));
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, esistono }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Sposta la cartella di una pratica sotto un altro cliente. modo: "verifica" (non tocca nulla, dice cosa succederebbe),
  // "sposta" (solo se la destinazione non esiste), "unisci" (sposta i file nella cartella già esistente, senza sovrascrivere),
  // "rinomina" (sposta con un nome libero " (2)"). Non cancella nulla.
  if (url === '/api/documenti/sposta-pratica' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const modo = String(dati.modo || 'verifica');
        const daAbs = risolviPercorsoDocumento(String(dati.da || ''));
        if (!daAbs || daAbs === CARTELLA_DOCUMENTI) throw new Error('Percorso di partenza non valido.');
        const idNuovo = String(dati.clienteId || '').trim();
        if (!idNuovo) throw new Error('Cliente di destinazione mancante.');
        const nomeCartella = nomeCartellaSicuro(path.basename(daAbs));
        const baseNuovo = cartellaBaseCliente(idNuovo, dati.clienteNome);
        const dirPratiche = path.join(baseNuovo, 'Pratiche');
        const aAbs = path.join(dirPratiche, nomeCartella);
        const risposta = { ok: true, modo, da: relSlash(path.relative(CARTELLA_DOCUMENTI, daAbs)), aPrevisto: relSlash(path.relative(CARTELLA_DOCUMENTI, aAbs)) };
        const origineEsiste = fs.existsSync(daAbs) && fs.statSync(daAbs).isDirectory();
        risposta.origineEsiste = origineEsiste;
        risposta.nFileOrigine = origineEsiste ? contaFileRicorsivo(daAbs, 0) : 0;
        const stessaCartella = path.resolve(daAbs) === path.resolve(aAbs);
        risposta.giaNelPosto = stessaCartella;
        const destinazioneEsiste = !stessaCartella && fs.existsSync(aAbs);
        risposta.destinazioneEsiste = destinazioneEsiste;
        risposta.nFileDestinazione = destinazioneEsiste ? contaFileRicorsivo(aAbs, 0) : 0;
        if (modo === 'verifica') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(risposta)); return; }
        if (!origineEsiste) throw new Error('La cartella di partenza non esiste sul disco: nulla da spostare.');
        if (stessaCartella) throw new Error('La cartella è già sotto questo cliente.');
        if (path.resolve(aAbs).startsWith(path.resolve(daAbs) + path.sep)) throw new Error('Destinazione dentro la cartella di partenza.');
        fs.mkdirSync(dirPratiche, { recursive: true });
        try { assicuraStrutturaCliente(baseNuovo, null); } catch (e) { /* non blocca */ }
        let finale = aAbs;
        if (modo === 'sposta') {
          if (destinazioneEsiste) throw new Error('Nella destinazione esiste già una cartella con questo nome: scegli se unire o rinominare.');
          fs.renameSync(daAbs, aAbs);
        } else if (modo === 'rinomina') {
          let n = 1; let cand = aAbs;
          while (fs.existsSync(cand)) { n++; cand = path.join(dirPratiche, `${nomeCartella} (${n})`); }
          fs.renameSync(daAbs, cand); finale = cand;
        } else if (modo === 'unisci') {
          if (!destinazioneEsiste) { fs.renameSync(daAbs, aAbs); }
          else { const contatori = { spostati: 0, rinominati: 0 }; unisciCartelle(daAbs, aAbs, contatori); risposta.contatori = contatori; risposta.origineRimasta = fs.existsSync(daAbs); }
        } else throw new Error('Modo non valido.');
        risposta.percorso = relSlash(path.relative(CARTELLA_DOCUMENTI, finale));
        risposta.nomeCartella = path.basename(finale);
        scriviLog('[pratiche] cartella spostata (' + modo + '): ' + risposta.da + ' -> ' + risposta.percorso);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(risposta));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  if (url === '/api/documenti/scarica' && req.method === 'GET') {
    const percorsoRel = decodeURIComponent((req.url.split('?')[1] || '').replace(/^percorso=/, ''));
    const assoluto = risolviPercorsoDocumento(percorsoRel);
    if (!assoluto || !fs.existsSync(assoluto) || !fs.statSync(assoluto).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Documento non trovato.');
      return;
    }
    const nomeFile = path.basename(assoluto);
    res.writeHead(200, {
      'Content-Type': mimeDaEstensione(nomeFile),
      'Content-Disposition': `inline; filename="${encodeURIComponent(nomeFile)}"`,
    });
    fs.createReadStream(assoluto).pipe(res);
    return;
  }

  // Apre in Esplora risorse la cartella di un cliente (creandola con le aree standard se manca) oppure,
  // senza cliente, la cartella che contiene le cartelle di tutti i clienti. Pulsanti dell'Archivio documenti.
  if (url === '/api/documenti/apri-cartella-cliente' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo || '{}');
        const idPulito = String(dati.clienteId || '').trim();
        let cartella = CARTELLA_DOCUMENTI;
        fs.mkdirSync(CARTELLA_DOCUMENTI, { recursive: true });
        if (idPulito) {
          cartella = cartellaBaseCliente(idPulito, dati.clienteNome);
          fs.mkdirSync(cartella, { recursive: true });
          try { assicuraStrutturaCliente(cartella, new Date().getFullYear()); } catch (e) { /* non blocca */ }
        }
        const comando = process.platform === 'win32' ? `explorer "${cartella}"` : process.platform === 'darwin' ? `open "${cartella}"` : `xdg-open "${cartella}"`;
        exec(comando, () => {});
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, percorso: cartella }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  if (url === '/api/documenti/apri-cartella' && req.method === 'POST') {
    // Apre in Esplora risorse (o Finder/gestore file) la cartella che contiene il documento, con
    // il file selezionato quando il sistema lo supporta - risposta a Matteo: "che il gestionale
    // porti direttamente al collegamento dentro la cartella" invece di aprire solo il file.
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const assoluto = risolviPercorsoDocumento(dati.percorso);
        if (!assoluto || !fs.existsSync(assoluto)) throw new Error('File non trovato sul disco (percorso non valido o file spostato/eliminato).');
        const eCartella = fs.statSync(assoluto).isDirectory();
        // una cartella (es. di una pratica) si apre DENTRO; un file si mostra selezionato nella sua cartella
        const comando = eCartella
          ? (process.platform === 'win32' ? `explorer "${assoluto}"` : process.platform === 'darwin' ? `open "${assoluto}"` : `xdg-open "${assoluto}"`)
          : process.platform === 'win32' ? `explorer /select,"${assoluto}"`
          : process.platform === 'darwin' ? `open -R "${assoluto}"`
          : `xdg-open "${path.dirname(assoluto)}"`;
        // "explorer /select,..." su Windows spesso ritorna un codice di uscita diverso da 0 anche
        // quando l'esplora risorse si apre correttamente: non trattarlo come un errore da riportare.
        exec(comando, () => {});
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end('{"ok":true}');
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // Procedura guidata "accesso esterno": dice se ngrok è installato e permette di salvarne il token
  // senza aprire un terminale. Il token è validato (solo caratteri alfanumerici/underscore) e passato
  // come argomento (execFile, niente shell): non si può iniettare nessun comando.
  if (url === '/api/ngrok-stato' && req.method === 'GET') {
    execFile('ngrok', ['version'], { timeout: 6000, windowsHide: true }, (err, stdout) => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, installato: !err, versione: err ? '' : String(stdout || '').trim() }));
    });
    return;
  }
  if (url === '/api/ngrok-authtoken' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let token = '';
      try { token = String((JSON.parse(corpo || '{}')).token || '').trim(); } catch (err) { /* resta vuoto */ }
      if (!/^[A-Za-z0-9_]{20,120}$/.test(token)) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Il token non sembra valido: copialo per intero dalla pagina "Your Authtoken" di ngrok.' }));
        return;
      }
      execFile('ngrok', ['config', 'add-authtoken', token], { timeout: 15000, windowsHide: true }, (err) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(err ? { ok: false, errore: 'ngrok non è installato (o non è nel PATH) su questo PC: completa prima il passo di installazione.' } : { ok: true }));
      });
    });
    return;
  }

  // Lo strumento "Convertitore Word/PDF" (task #133) chiede prima questo per sapere se mostrare il
  // form di conversione o il messaggio "installa LibreOffice" - evita un tentativo di conversione
  // che fallirebbe comunque.
  if (url === '/api/conversione-stato' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, disponibile: !!SOFFICE_PATH }));
    return;
  }

  if (url === '/api/converti' && req.method === 'POST') {
    leggiCorpoRichiesta(req, async (corpo) => {
      let cartellaTemp = null;
      try {
        const dati = JSON.parse(corpo);
        if (!dati.contenutoBase64) throw new Error('File mancante.');
        const nomeFileVoluto = nomeFileSicuro(String(dati.nomeFile || 'documento'));
        const estOrigine = path.extname(nomeFileVoluto).slice(1).toLowerCase();
        const formatoDestinazione = String(dati.formatoDestinazione || '').toLowerCase();
        if (!(CONVERSIONI_SUPPORTATE[estOrigine] || []).includes(formatoDestinazione)) {
          throw new Error('Conversione non supportata: da .' + (estOrigine || '?') + ' a .' + (formatoDestinazione || '?') + '.');
        }
        // Cartelle input/output SEPARATE: per "pdfa" l'estensione di output resta .pdf, uguale a
        // quella di un input già .pdf - nella stessa cartella LibreOffice scriverebbe l'output sopra
        // (o accanto, a seconda della versione) al file di input, e un controllo "esiste il file di
        // output" darebbe un falso positivo leggendo l'originale non convertito invece del risultato.
        cartellaTemp = path.join(os.tmpdir(), 'studiofy-conversione-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
        const cartellaInput = path.join(cartellaTemp, 'in');
        const cartellaOutput = path.join(cartellaTemp, 'out');
        fs.mkdirSync(cartellaInput, { recursive: true });
        fs.mkdirSync(cartellaOutput, { recursive: true });
        const percorsoInput = path.join(cartellaInput, nomeFileVoluto);
        fs.writeFileSync(percorsoInput, Buffer.from(dati.contenutoBase64, 'base64'));
        await convertiFileConSoffice(percorsoInput, formatoDestinazione, cartellaOutput, estOrigine);
        const estensioneOutputFile = formatoDestinazione === 'pdfa' ? 'pdf' : formatoDestinazione;
        const nomeBase = path.basename(nomeFileVoluto, path.extname(nomeFileVoluto));
        // LibreOffice nomina l'output <nomeBase>.<estensione> nella cartella di output: per pdfa lo
        // rinominiamo con un suffisso, così scaricando resta distinguibile da un pdf "normale".
        const percorsoOutputLibreOffice = path.join(cartellaOutput, nomeBase + '.' + estensioneOutputFile);
        const nomeOutput = formatoDestinazione === 'pdfa' ? (nomeBase + '_PDFA.pdf') : (nomeBase + '.' + estensioneOutputFile);
        let percorsoOutput = percorsoOutputLibreOffice;
        if (formatoDestinazione === 'pdfa' && fs.existsSync(percorsoOutputLibreOffice)) {
          percorsoOutput = path.join(cartellaOutput, nomeOutput);
          fs.renameSync(percorsoOutputLibreOffice, percorsoOutput);
        }
        if (!fs.existsSync(percorsoOutput)) throw new Error('Il convertitore non ha prodotto alcun file di output.');
        const bufferOutput = fs.readFileSync(percorsoOutput);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, nomeFile: nomeOutput, contenutoBase64: bufferOutput.toString('base64') }));
      } catch (err) {
        console.error('[gestionale] Errore conversione file:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      } finally {
        if (cartellaTemp) { try { fs.rmSync(cartellaTemp, { recursive: true, force: true }); } catch (e) { /* pulizia best-effort */ } }
      }
    });
    return;
  }

  // Task #204: stesso ruolo di /api/conversione-stato sopra, ma per lo strumento Unisci/Dividi PDF.
  if (url === '/api/pdf-stato' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, disponibile: !!PDFLib }));
    return;
  }

  // Quante pagine ha il PDF appena caricato - serve all'interfaccia di "Dividi PDF" per proporre
  // un intervallo di default (1 - ultima pagina) e segnalare subito un numero fuori range.
  if (url === '/api/pdf-info' && req.method === 'POST') {
    leggiCorpoRichiesta(req, async (corpo) => {
      try {
        if (!PDFLib) throw new Error('Libreria PDF non disponibile su questo PC: vedi le istruzioni nello strumento "Dividi PDF".');
        const dati = JSON.parse(corpo);
        if (!dati.contenutoBase64) throw new Error('File mancante.');
        const buf = Buffer.from(dati.contenutoBase64, 'base64');
        const numeroPagine = await numeroPaginePdfBuffer(buf);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, numeroPagine }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'PDF non leggibile: ' + err.message }));
      }
    });
    return;
  }

  if (url === '/api/pdf-unisci' && req.method === 'POST') {
    leggiCorpoRichiesta(req, async (corpo) => {
      try {
        if (!PDFLib) throw new Error('Libreria PDF non disponibile su questo PC: installa "pdf-lib" (vedi le istruzioni nello strumento) e riavvia il server.');
        const dati = JSON.parse(corpo);
        const elenco = Array.isArray(dati.file) ? dati.file : [];
        if (elenco.length < 2) throw new Error('Servono almeno due file PDF da unire.');
        const buffers = elenco.map(f => Buffer.from(f.contenutoBase64, 'base64'));
        const unito = await unisciPdfBuffer(buffers);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, nomeFile: 'documenti-uniti.pdf', contenutoBase64: unito.toString('base64') }));
      } catch (err) {
        console.error('[gestionale] Errore unione PDF:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  if (url === '/api/pdf-dividi' && req.method === 'POST') {
    leggiCorpoRichiesta(req, async (corpo) => {
      try {
        if (!PDFLib) throw new Error('Libreria PDF non disponibile su questo PC: installa "pdf-lib" (vedi le istruzioni nello strumento) e riavvia il server.');
        const dati = JSON.parse(corpo);
        if (!dati.contenutoBase64) throw new Error('File mancante.');
        const da = Number(dati.da), a = Number(dati.a);
        if (!Number.isFinite(da) || !Number.isFinite(a) || da < 1 || a < da) throw new Error('Intervallo di pagine non valido.');
        const buf = Buffer.from(dati.contenutoBase64, 'base64');
        const estratto = await estraiPaginePdfBuffer(buf, da, a);
        const nomeVoluto = nomeFileSicuro(String(dati.nomeFile || 'documento'));
        const nomeBase = path.basename(nomeVoluto, path.extname(nomeVoluto));
        const nomeOutput = `${nomeBase}_pag${da}-${a}.pdf`;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, nomeFile: nomeOutput, contenutoBase64: estratto.toString('base64') }));
      } catch (err) {
        console.error('[gestionale] Errore divisione PDF:', err.message);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  if (url === '/api/documenti/elimina' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      try {
        const dati = JSON.parse(corpo);
        const assoluto = risolviPercorsoDocumento(dati.percorso);
        if (assoluto && fs.existsSync(assoluto) && fs.statSync(assoluto).isFile()) fs.unlinkSync(assoluto);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end('{"ok":true}');
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: err.message }));
      }
    });
    return;
  }

  // ---------------------------------------------------------------------------
  // Portale cliente esterno (task #87): route con prefisso, non corrispondenza esatta come le
  // altre sopra, perché il token fa parte del percorso (/portale/<token>, non una query string) -
  // così un link copiato/incollato è un URL "pulito" da mandare al cliente.
  // ---------------------------------------------------------------------------
  if (url.indexOf('/portale/') === 0 && req.method === 'GET') {
    const token = decodeURIComponent(url.slice('/portale/'.length)).trim();
    if (!token) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Link non valido.'); return; }
    // Serve sempre la STESSA pagina (leggera, separata dal gestionale interno - non contiene
    // nessuna delle funzionalità/dati dello studio): il token viene letto ed elaborato lato client
    // dalla pagina stessa via /api/portale-vista/<token>, non qui - vedi portale-cliente.htm.
    fs.readFile(FILE_PORTALE_CLIENTE, (err, contenuto) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Non trovo portale-cliente.htm nella cartella: ' + FILE_PORTALE_CLIENTE + '\nDeve stare nella stessa cartella di server.js e gestionale.htm.');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(contenuto);
    });
    return;
  }

  // ---------------------------------------------------------------------------
  // PWA del portale cliente (richiesta Matteo: "l'app come alternativa al portale su pc"). Il
  // manifest è generato AL VOLO invece di essere un file statico perché start_url/scope devono
  // puntare al link del cliente specifico (?token=...), non a un generico "/" - un manifest
  // statico servito da un URL fisso non potrebbe farlo, vedi il commento nello script di
  // portale-cliente.htm che imposta questo href. Senza un token valido nella query, un fallback
  // neutro (start_url "/") evita comunque un errore.
  // ---------------------------------------------------------------------------
  if (url === '/portale-manifest.json' && req.method === 'GET') {
    const tokenQuery = (req.url.split('?')[1] || '').split('&').map((p) => p.split('=')).find((p) => p[0] === 'token');
    const token = tokenQuery && tokenQuery[1] ? decodeURIComponent(tokenQuery[1]) : '';
    const percorsoApp = token ? '/portale/' + encodeURIComponent(token) : '/';
    // Stessa icona già incorporata come favicon in portale-cliente.htm, riusata qui come data URI
    // (supportato per le icone del manifest dai browser Chromium/Android che contano per
    // l'installabilità) - piccola e sgranata se ingrandita, ma funzionale; un logo più curato può
    // sostituirla in futuro senza toccare altro.
    const iconaBase64 = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAAXNSR0IArs4c6QAABtlJREFUWIWNl1uMVlcVx39r7fNdZhiYGS7DtAUDhJa2oQPGNq0RiG0jpk1sbEwwkaQkatC0fTDeqjxofWkfDA8+ELQJ4K0PtsV4bQ1IEXrBqhFilZaGQmFmShlnAIfO9TtnLx/2uX0HqJ7ky3fOPmevy3/912UL4VLAc/3HFxLxCOY/A7YSsyYAImAIkn5t6b+U7rPn4r3lL0WmQU4iupeYHbz7p9FMpxTKN2wkkh+CLMd8sV9ov6prVjKk+m35kkyVncbsywwe3gdo2HLD+ntxug8zxXwMaO6vZZsr4ssoVA0J61ZxwjA8ohGIx/uNDL90QFjy0flI7R8IN+B9DBIhloIoUhF6JRptXl5jDctjgVmMaIQxDK0Bx7wVj6H6KXwSI7h8l6TKsfCogqrmywYgJdyrYZCywSL5B4JilqCuB9PpCLFNmPeZ1lyMZcqDYj8zg023wppz0KyDamHEtThQhEbyj8UE8x6xTRGwAvPBXrOgUVLURMAMf2mcvmVLWLXyQ9TrNd47P8apM8NMTc8EI6qwXy0skjHDLLDRA7IiwmgE5ys+iCBmSJzw5BNfY+vmB+jpngtAkng+//Un+enu53Dz55EkdnWlV+ONtKHciEquSg4lhnNKcmGcbd95lG8+vLlNhnPKyNjFLDsKqKvKywaVw5HpwizKhVgRTFEBb8zpX8QjDz1IkiQAnB+9yLO/2k//9X28/c4griNC8ZiAtyzEQaOqtdmX+LIRYikniPIKJ1kQwq5kZJTugZtZvLAXM8M5x9ZvfZ/f/3g3NBZD50KQOSQzQGTQTIJjhOzw0wotLbzvTMpI5LkSXVlIDFXlkw9uZGDNLYgE3pgZdwzczNwvbuXixCWaUwepRyAOzow0ee2NuVDzQURLGbhxglVLJ7EWxF753dFe4lZaDHPUQVi6Po+YAOYTao0GQ6/tpW9hL0mS4JxrC+neF16hf3ADH1vnYRbeG2qw7NE7mIlB1LDZiKPbj7H2tv+AwKt/7WH9tjXQSPBWIoWB5oSxEncM1CnXui5PRzy+dwk2A1NjQv/iGe4eGIcZh7WU1SsnWL3sMrOj4KfhiV8vxc+G0OdhSu2I2iQbIIr3nq98ezurb7uJxx7eTOI9TpUf7H6WE8dPcvLcKAf+eR1nz4yxtG8CU3ho3Qh/ONILs47P3jVG1OHxAmeG5rL/WA90JnifeVoYoVfJU8w8T+96hl2/eB4RwYedPPPbg+zcvov9Bw5jU5089eJitANsAu7/8CgL+mag4dl05wg2DdqEPYcWMTvucJGVuFdEQa/I2bQsuPnd9HZ3YWZp7YDueV24hfNpdHVBPWbPoT7ev1jDgO5FMffcOs6tyya5afkEJDB9OeInhxeF2Pss/aWtOGnVolAtQ7WLE58rB0iShCROiGNDm55zg02e+/MiXCdYCzavG+VL9/47INyEF/4+n7NnO9Cmx7I6UXE4KmJfVLG8FVTZl7+wMMs4z479i9lyz7vQgvvXjuF9CIl2wlMH+8GKQtNW7K2KgP3vqUZIq7UJ3oN0ev52fB6vHu+FJqh4apFH6vDW6S7+eKwbOhMSb4XGSo/QdvizdLRUUShApP9mpZwFVAxawo791yE1MJTEK9KEPYf7iS87nCuxvjpT5gaUQ1AqVN6s7VfFI6AQ85u/9HLy7blE9QTnPFOX6vz85QUF+eSDQ1C4ld+FOaDmHE6Veq2GUw0VMatkYlisGMLEuSavnOiCCKRhPH90AUNnO9BGSr4yobJGnM6JUTb1gEk6fgdvmw1OnBrkE5/7akhFFY6+/hZ0NsMA5YUFPS0iD3fefpFP3zVKPAlRB/zoQN8HDASph5aNSVkvsLQvlkYxkgQmp4t9HU2IFBXDT0X8ctsb3L32Aj1RTCuBWhccfbOb27+xBnM+05GdK8q25E8RMANWT1MwHclS2JxD0ykICBXRfOj9deMjyyfo6YvhfajVYGSsyRd23oiPQWuWTnptQSbNy8zL2Qg4BboK8xaaa2adFErb7A7eqHp+9nIft7xzmSQR/jU8h937+hk8X0c6PN7LlfALhomEqVgF7JSwZMPjqH4XH8dQGsuLMfLqpx8DJl3xnAg0E6TuC8/LGwTLyWgkaBTh/ff+v4NJO4Fyd5xa+ciBN1LlFQKKWYpecTCBYaw1oAwduYC3LZikxyaLcwmSVx/LK2WWz2YkPij1FmY+y9qtSNb8LXcGDLMYzY5mtoWhIxcUUIZfOgB2HyKn0SgCVSxICVZX+JufYUq/vNNJbn7oZJkc1SBbToPdF3SiGemU8TMnmbP8aZRJsAUI8zCL2jhRDkcV6SvTvXo8fxORncSyleFDr2en8v8Cz6xQellmgq8AAAAASUVORK5CYII=';
    let nomeStudio = 'Studio';
    try {
      const { win } = motorePortale();
      if (win) { ricaricaDatiMotorePortale(win); nomeStudio = (win.getSTATE().meta || {}).studioNome || 'Studio'; }
    } catch (e) { /* manifest deve funzionare comunque, con il nome generico */ }
    const manifest = {
      name: 'Portale Cliente - ' + nomeStudio,
      short_name: 'Portale',
      description: 'Il tuo spazio con lo studio: comunicazioni, scadenze e documenti.',
      start_url: percorsoApp,
      scope: percorsoApp,
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#F3F7FD',
      theme_color: '#001D3D',
      lang: 'it',
      // Icone VERE a 192 e 512 px (cartella logo/, servite da /portale-icona-<n>.png): Chrome
      // rifiuta di proporre "Installa app" se l'icona dichiarata 192/512 è in realtà più piccola.
      icons: [
        { src: '/portale-icona-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/portale-icona-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      ],
    };
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
    res.end(JSON.stringify(manifest));
    return;
  }
  // Video dell'animazione di avvio / schermata di scelta utente (logo/studiofy-avvio.mp4), con Range per riavvolgerlo e ciclarlo
  if (url === '/studiofy-avvio.mp4' && (req.method === 'GET' || req.method === 'HEAD')) {
    const fileVideo = path.join(cartellaLogo(), 'studiofy-avvio.mp4');
    fs.stat(fileVideo, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Video non trovato.'); return; }
      const intest = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' };
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (m && (m[1] || m[2])) {
        let ini = m[1] ? parseInt(m[1], 10) : Math.max(0, st.size - parseInt(m[2], 10));
        let fin = m[1] && m[2] ? parseInt(m[2], 10) : st.size - 1;
        fin = Math.min(fin, st.size - 1);
        if (ini > fin || ini >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); res.end(); return; }
        res.writeHead(206, Object.assign(intest, { 'Content-Range': 'bytes ' + ini + '-' + fin + '/' + st.size, 'Content-Length': fin - ini + 1 }));
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(fileVideo, { start: ini, end: fin }).pipe(res);
        return;
      }
      res.writeHead(200, Object.assign(intest, { 'Content-Length': st.size }));
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(fileVideo).pipe(res);
    });
    return;
  }
  if (url === '/studiofy-logo.png' && req.method === 'GET') {
    fs.readFile(path.join(cartellaLogo(), 'studiofy-logo-sidebar-512.png'), (err, contenuto) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Logo non trovato.'); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(contenuto);
    });
    return;
  }
  // Logo Studiofy in palette Golden Twilight, usato in testa al preventivo quando lo studio non ha caricato il suo logo
  if (url === '/studiofy-logo-gt.png' && req.method === 'GET') {
    const gt = path.join(cartellaLogo(), 'studiofy-logo-golden-twilight.png');
    fs.readFile(fs.existsSync(gt) ? gt : path.join(cartellaLogo(), 'studiofy-logo-sidebar-512.png'), (err, contenuto) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Logo non trovato.'); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(contenuto);
    });
    return;
  }
  const mIcona = /^\/portale-icona-(180|192|512)\.png$/.exec(url);
  if (mIcona && req.method === 'GET') {
    fs.readFile(path.join(cartellaLogo(), 'portale-icona-' + mIcona[1] + '.png'), (err, contenuto) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Icona non trovata.'); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(contenuto);
    });
    return;
  }
  // Guide consultabili/scaricabili da Impostazioni → Guide (solo lista bianca, mai percorsi liberi).
  // Non è in percorsoPortale: sulla porta esterna dei clienti questa rotta resta bloccata.
  const mGuida = /^\/guide\/([a-z0-9-]+)\.md(\?.*)?$/.exec(url);
  if (mGuida && req.method === 'GET') {
    const GUIDE_FILE = { 'guida-ia-di-studio': 'GUIDA-PER-L-IA-DI-STUDIO.md' };
    const nomeFile = GUIDE_FILE[mGuida[1]];
    if (!nomeFile) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Guida non trovata.'); return; }
    fs.readFile(path.join(CARTELLA, 'Documenti-Studiofy', nomeFile), (err, contenuto) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Guida non trovata.'); return; }
      const scarica = /[?&]scarica=1/.test(url);
      const intest = { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-cache' };
      if (scarica) intest['Content-Disposition'] = 'attachment; filename="' + nomeFile + '"';
      res.writeHead(200, intest);
      res.end(contenuto);
    });
    return;
  }
  if (url === '/portale-sw.js' && req.method === 'GET') {
    fs.readFile(FILE_PORTALE_SW, (err, contenuto) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Service worker non trovato.'); return; }
      // Service-Worker-Allowed non serve qui (lo scope resta sotto /portale/<token>, coperto di
      // default dato che il file è servito dalla radice) - Content-Type javascript è l'unico
      // requisito perché il browser accetti di registrarlo.
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(contenuto);
    });
    return;
  }

  // ---------------------------------------------------------------------------
  // Notifiche push (richiesta Matteo). Tre endpoint: la chiave pubblica (serve al browser prima di
  // sottoscriversi), l'iscrizione e la cancellazione. Ogni iscrizione/cancellazione verifica il
  // token PASSANDO SEMPRE dal motore headless (trovaAccessoPortale, la stessa funzione che risolve
  // ogni altra richiesta del portale) - così un accesso disattivato, eliminato o senza permesso di
  // vedere le comunicazioni non può in alcun modo registrare una sottoscrizione.
  // ---------------------------------------------------------------------------
  if (url === '/portale-push-chiave' && req.method === 'GET') {
    if (!WEBPUSH) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, errore: 'Notifiche non configurate su questo server.' }));
      return;
    }
    const dati = chiaviVapid();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(dati.vapidPublicKey ? { ok: true, chiave: dati.vapidPublicKey } : { ok: false, errore: 'Chiavi di notifica non disponibili.' }));
    return;
  }
  if (url === '/api/portale-push-abbonati' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      if (!WEBPUSH) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, errore: 'Notifiche non disponibili.' })); return; }
      let richiesta;
      try { richiesta = JSON.parse(corpo || '{}'); } catch (err) { richiesta = {}; }
      const token = typeof richiesta.token === 'string' ? richiesta.token : '';
      const sub = richiesta.subscription;
      if (!token || !sub || !sub.endpoint || !sub.keys) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Richiesta non valida.' }));
        return;
      }
      const { win, errore } = motorePortale();
      if (!win) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, errore: errore || 'Motore non disponibile.' })); return; }
      ricaricaDatiMotorePortale(win);
      const trovato = win.trovaAccessoPortale(token);
      // Come il resto del portale: risposta generica se il token non risolve (mai un dettaglio che
      // aiuti a distinguere "token sbagliato" da "esiste ma non ha il permesso").
      if (!trovato || !win.accessoPortalePuoVedere(trovato.accesso, 'comunicazioni')) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Link non valido o senza permesso per le notifiche.' }));
        return;
      }
      const dati = chiaviVapid();
      dati.abbonamenti = dati.abbonamenti.filter((a) => a.sub.endpoint !== sub.endpoint); // niente doppioni sullo stesso dispositivo/browser
      dati.abbonamenti.push({ token, clienteId: trovato.cliente.id, sub, creatoIl: new Date().toISOString() });
      scriviPush(dati);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }
  if (url === '/api/portale-push-disabbonati' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let richiesta;
      try { richiesta = JSON.parse(corpo || '{}'); } catch (err) { richiesta = {}; }
      const endpoint = typeof richiesta.endpoint === 'string' ? richiesta.endpoint : '';
      if (endpoint) {
        const dati = leggiPush();
        dati.abbonamenti = dati.abbonamenti.filter((a) => a.sub.endpoint !== endpoint);
        scriviPush(dati);
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }

  // Task (audit): la password del portale cliente viaggiava prima come query string
  // (?password=...), quindi finiva nei log di accesso del server e nella cronologia del browser -
  // canale non ideale per un segreto, anche se già correttamente urlencoded. Ora è POST con la
  // password nel body JSON, come già fatto per /api/operatore-login. Il token resta nel path
  // (identifica QUALE cliente, non è di per sé il segreto) e nella cronologia - è lo stesso link che
  // lo studio manda al cliente, non evitabile senza cambiare tutto lo schema dei link.
  if (url.indexOf('/api/portale-vista/') === 0 && req.method === 'POST') {
    const token = decodeURIComponent(url.slice('/api/portale-vista/'.length)).trim();
    leggiCorpoRichiesta(req, (corpo) => {
      let dati = {};
      try { dati = JSON.parse(corpo || '{}'); } catch (err) { /* corpo vuoto o malformato: nessuna password */ }
      const password = typeof dati.password === 'string' ? dati.password : '';
      const { vista, errore } = vistaPortaleCliente(token, password);
      if (errore) {
        // Il dettaglio (es. "manca jsdom") resta SOLO nel log del server per chi amministra il
        // gestionale: a un visitatore esterno del link basta sapere che il portale non è al momento
        // disponibile, non i dettagli della configurazione interna del server.
        console.error('[gestionale] Portale cliente non disponibile:', errore);
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Il portale cliente non è al momento disponibile. Riprova più tardi o contatta lo studio.' }));
        return;
      }
      if (!vista) {
        // Risposta VOLUTAMENTE generica (mai "token quasi giusto"/"cliente disattivato"/ecc.): un
        // token che non corrisponde a nessun accesso attivo è indistinguibile da uno mai esistito.
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Link non valido o non più attivo.' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, vista }));
    });
    return;
  }

  // Download di un allegato/documento dal portale esterno: il "documentoToken" è un id opaco
  // restituito dentro la vista (mai il percorso reale sul disco), e documentoPortaleCliente
  // verifica che appartenga DAVVERO al cliente di quel token prima di risolverlo - vedi
  // risolviDocumentoPortaleEsterno in gestionale.htm.
  if (url.indexOf('/api/portale-documento/') === 0 && req.method === 'GET') {
    const resto = url.slice('/api/portale-documento/'.length);
    const sep = resto.indexOf('/');
    const token = sep === -1 ? '' : decodeURIComponent(resto.slice(0, sep)).trim();
    const documentoToken = sep === -1 ? '' : decodeURIComponent(resto.slice(sep + 1)).trim();
    const risolto = (token && documentoToken) ? documentoPortaleCliente(token, documentoToken) : null;
    const assoluto = risolto ? risolviPercorsoDocumento(risolto.filePercorso) : null;
    if (!assoluto || !fs.existsSync(assoluto) || !fs.statSync(assoluto).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Documento non trovato.');
      return;
    }
    res.writeHead(200, {
      'Content-Type': mimeDaEstensione(assoluto),
      'Content-Disposition': `inline; filename="${encodeURIComponent(risolto.nomeFile || path.basename(assoluto))}"`,
    });
    fs.createReadStream(assoluto).pipe(res);
    return;
  }

  // Un cliente esterno scrive un messaggio nuovo (task #88): corpo {token, testo, scadenzaId?}.
  // Validazione di base qui (seconda linea di difesa, non l'unica: aggiungiMessaggioPortaleClienteEsterno
  // dentro gestionale.htm rifiuta comunque testo vuoto/tronca la lunghezza) - qui basta scartare
  // presto le richieste ovviamente malformate senza nemmeno svegliare il motore headless.
  if (url === '/api/portale-messaggio' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let dati;
      try { dati = JSON.parse(corpo); } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Richiesta non valida.' }));
        return;
      }
      const token = (dati && typeof dati.token === 'string') ? dati.token.trim() : '';
      const testo = (dati && typeof dati.testo === 'string') ? dati.testo.trim() : '';
      const scadenzaId = (dati && typeof dati.scadenzaId === 'string' && dati.scadenzaId) ? dati.scadenzaId : null;
      if (!token || !testo) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Scrivi qualcosa prima di inviare.' }));
        return;
      }
      if (testo.length > 4000) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Messaggio troppo lungo.' }));
        return;
      }
      // Allegato opzionale (task #108): il cliente ha selezionato un file dal proprio portale.
      // Va scritto su disco PRIMA di chiamare messaggioPortaleCliente, nella cartella del cliente
      // risolto dal token (mai da un id/nome che il client potrebbe falsificare nella richiesta).
      let fileInfo = null;
      if (dati && typeof dati.nomeFile === 'string' && dati.nomeFile && typeof dati.contenutoBase64 === 'string' && dati.contenutoBase64) {
        const clienteToken = risolviClienteDaTokenPortale(token);
        if (!clienteToken) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, errore: 'Link non valido o non più attivo.' }));
          return;
        }
        try {
          const scritto = scriviFileClienteCaricato({
            clienteId: clienteToken.id, clienteNome: clienteToken.ragioneSociale,
            sottocartella: 'Documenti/' + new Date().getFullYear() + '/Dal cliente', nomeFile: dati.nomeFile, contenutoBase64: dati.contenutoBase64,
          });
          fileInfo = { percorso: scritto.percorso, nomeFile: scritto.nomeFile, dimensione: scritto.dimensione };
        } catch (err) {
          console.error('[gestionale] Errore caricando allegato dal portale cliente:', err.message);
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, errore: 'Allegato non caricato: ' + err.message }));
          return;
        }
      }
      const { esito, errore } = messaggioPortaleCliente(token, testo, scadenzaId, fileInfo);
      if (errore) {
        console.error('[gestionale] Messaggio portale cliente non disponibile:', errore);
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Il servizio non è al momento disponibile. Riprova più tardi o contatta lo studio.' }));
        return;
      }
      if (!esito) {
        // Token non valido/non più attivo: stessa risposta generica usata per la vista.
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Link non valido o non più attivo.' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }

  // Pagina pubblica di prenotazione appuntamenti (nessun accesso ai dati: mostra solo tipi e orari liberi).
  if (url === '/prenota' && req.method === 'GET') {
    fs.readFile(FILE_PRENOTA, (err, contenuto) => {
      if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Non trovo prenota.htm nella cartella di server.js.'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(contenuto);
    });
    return;
  }
  // Informazioni e orari liberi (corpo {tipoId?}): con tipoId torna anche { giorni: { 'AAAA-MM-GG': ['09:00', ...] } }.
  if (url === '/api/portale-prenota-info' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      const rispondi = (codice, obj) => { res.writeHead(codice, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
      let dati = {}; try { dati = JSON.parse(corpo || '{}') || {}; } catch (err) { return rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
      const info = prenotazioneChiama('prenotazioneVistaPubblica', undefined, false);
      if (info.errore) return rispondi(503, { ok: false, errore: 'Servizio non disponibile al momento.' });
      const uscita = { ok: true, info: info.risultato };
      if (info.risultato && info.risultato.attivo && typeof dati.tipoId === 'string' && dati.tipoId) {
        const s = prenotazioneChiama('prenotazioneSlot', dati.tipoId.slice(0, 40), false);
        if (s.errore) return rispondi(503, { ok: false, errore: 'Servizio non disponibile al momento.' });
        uscita.giorni = s.risultato || {};
      }
      rispondi(200, uscita);
    });
    return;
  }
  // Un visitatore manda la richiesta di appuntamento. Limite per IP, campo-trappola "sito" che i bot riempiono, privacy obbligatoria.
  if (url === '/api/portale-prenota-richiedi' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      const rispondi = (codice, obj) => { res.writeHead(codice, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
      if (corpo.length > 20000) return rispondi(413, { ok: false, errore: 'Richiesta troppo lunga.' });
      let d; try { d = JSON.parse(corpo); } catch (err) { return rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
      if (!d || typeof d !== 'object') return rispondi(400, { ok: false, errore: 'Richiesta non valida.' });
      if (d.sito) return rispondi(200, { ok: true }); // bot: finge di aver funzionato
      if (d.privacy !== true) return rispondi(400, { ok: false, errore: 'Per inviare la richiesta devi accettare l\'informativa privacy.' });
      if (!prenotazioneLimiteIp(req)) return rispondi(429, { ok: false, errore: 'Troppe richieste da questo indirizzo. Riprova più tardi.' });
      const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
      const r = prenotazioneChiama('prenotazioneRichiedi', { tipoId: s(d.tipoId, 40), data: s(d.data, 10), ora: s(d.ora, 5), nome: s(d.nome, 100), email: s(d.email, 120), telefono: s(d.telefono, 30), note: s(d.note, 600) }, true);
      if (r.errore) return rispondi(503, { ok: false, errore: 'Servizio non disponibile al momento. Riprova più tardi.' });
      if (!r.risultato.ok) return rispondi(400, { ok: false, errore: r.risultato.errore || 'Richiesta non valida.' });
      rispondi(200, { ok: true });
    });
    return;
  }

  // Un cliente esterno carica un file su una richiesta di documenti del portale: corpo {token, richiestaId, nomeFile, contenutoBase64}.
  // Il file si scrive su disco SOLO dopo aver verificato che il token valga e che la richiesta sia sua e ancora aperta.
  if (url === '/api/portale-carica-richiesta' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      const rispondi = (codice, obj) => { res.writeHead(codice, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
      let dati;
      try { dati = JSON.parse(corpo); } catch (err) { return rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
      const token = (dati && typeof dati.token === 'string') ? dati.token.trim() : '';
      const richiestaId = (dati && typeof dati.richiestaId === 'string') ? dati.richiestaId.trim() : '';
      const nomeFile = (dati && typeof dati.nomeFile === 'string') ? dati.nomeFile.trim() : '';
      const b64 = (dati && typeof dati.contenutoBase64 === 'string') ? dati.contenutoBase64 : '';
      if (!token || !richiestaId || !nomeFile || !b64) return rispondi(400, { ok: false, errore: 'Scegli un file da caricare.' });
      if (!/\.(pdf|jpe?g|png|heic|heif|webp|xlsx?|csv|docx?|odt|ods|txt|xml|p7m)$/i.test(nomeFile)) return rispondi(400, { ok: false, errore: 'Formato non accettato. Carica un PDF, una foto o un file Excel/Word.' });
      if (b64.length > 20 * 1024 * 1024) return rispondi(400, { ok: false, errore: 'File troppo grande (massimo 15 MB). Prova a ridurlo o a mandarlo in più parti.' });
      const clienteToken = risolviClienteDaTokenPortale(token);
      if (!clienteToken) return rispondi(404, { ok: false, errore: 'Link non valido o non più attivo.' });
      // verifica preventiva (richiesta del cliente, ancora aperta): un file non va scritto su disco per una richiesta che non esiste
      const prova = caricamentoRichiestaPortaleCliente(token, richiestaId, null);
      if (prova.errore) return rispondi(503, { ok: false, errore: 'Il servizio non è al momento disponibile. Riprova più tardi o contatta lo studio.' });
      if (!prova.rifiuto) return rispondi(404, { ok: false, errore: 'Link non valido o non più attivo.' }); // token senza accesso ai documenti
      if (prova.rifiuto !== 'File non valido.') return rispondi(400, { ok: false, errore: prova.rifiuto });
      let scritto;
      try {
        scritto = scriviFileClienteCaricato({ clienteId: clienteToken.id, clienteNome: clienteToken.ragioneSociale, sottocartella: 'Documenti/' + new Date().getFullYear() + '/Dal cliente', nomeFile, contenutoBase64: b64 });
      } catch (err) {
        console.error('[gestionale] Errore scrivendo il file caricato dal portale cliente:', err.message);
        return rispondi(400, { ok: false, errore: 'File non caricato: ' + err.message });
      }
      const esito = caricamentoRichiestaPortaleCliente(token, richiestaId, { percorso: scritto.percorso, nomeFile: scritto.nomeFile, dimensione: scritto.dimensione });
      if (esito.errore) return rispondi(503, { ok: false, errore: 'Il servizio non è al momento disponibile. Riprova più tardi o contatta lo studio.' });
      if (esito.rifiuto) return rispondi(400, { ok: false, errore: esito.rifiuto });
      if (!esito.esito) return rispondi(404, { ok: false, errore: 'Link non valido o non più attivo.' });
      rispondi(200, { ok: true });
    });
    return;
  }

  // Un cliente esterno risponde a un thread esistente (task #88): corpo {token, comunicazioneId, testo}.
  if (url === '/api/portale-risposta' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let dati;
      try { dati = JSON.parse(corpo); } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Richiesta non valida.' }));
        return;
      }
      const token = (dati && typeof dati.token === 'string') ? dati.token.trim() : '';
      const comunicazioneId = (dati && typeof dati.comunicazioneId === 'string') ? dati.comunicazioneId.trim() : '';
      const testo = (dati && typeof dati.testo === 'string') ? dati.testo.trim() : '';
      if (!token || !comunicazioneId || !testo) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Scrivi qualcosa prima di rispondere.' }));
        return;
      }
      if (testo.length > 4000) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Risposta troppo lunga.' }));
        return;
      }
      // Allegato opzionale (task #108), stessa logica del messaggio nuovo sopra.
      let fileInfo = null;
      if (dati && typeof dati.nomeFile === 'string' && dati.nomeFile && typeof dati.contenutoBase64 === 'string' && dati.contenutoBase64) {
        const clienteToken = risolviClienteDaTokenPortale(token);
        if (!clienteToken) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, errore: 'Link non valido o non più attivo.' }));
          return;
        }
        try {
          const scritto = scriviFileClienteCaricato({
            clienteId: clienteToken.id, clienteNome: clienteToken.ragioneSociale,
            sottocartella: 'Documenti/' + new Date().getFullYear() + '/Dal cliente', nomeFile: dati.nomeFile, contenutoBase64: dati.contenutoBase64,
          });
          fileInfo = { percorso: scritto.percorso, nomeFile: scritto.nomeFile, dimensione: scritto.dimensione };
        } catch (err) {
          console.error('[gestionale] Errore caricando allegato dal portale cliente:', err.message);
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, errore: 'Allegato non caricato: ' + err.message }));
          return;
        }
      }
      const { esito, errore } = rispostaPortaleCliente(token, comunicazioneId, testo, fileInfo);
      if (errore) {
        console.error('[gestionale] Risposta portale cliente non disponibile:', errore);
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Il servizio non è al momento disponibile. Riprova più tardi o contatta lo studio.' }));
        return;
      }
      if (!esito) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Questo messaggio non è più disponibile.' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }

  if (url === '/api/portale-segna-letta' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let dati;
      try { dati = JSON.parse(corpo); } catch (err) { dati = null; }
      const token = (dati && typeof dati.token === 'string') ? dati.token.trim() : '';
      const comunicazioneId = (dati && typeof dati.comunicazioneId === 'string') ? dati.comunicazioneId.trim() : '';
      if (!token || !comunicazioneId) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Richiesta non valida.' }));
        return;
      }
      const { esito, errore } = segnaLettaPortaleCliente(token, comunicazioneId);
      res.writeHead(errore ? 503 : (esito ? 200 : 404), { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: !!esito }));
    });
    return;
  }

  if (url === '/api/portale-ritenuta-pagamento' && req.method === 'POST') {
    leggiCorpoRichiesta(req, (corpo) => {
      let dati;
      try { dati = JSON.parse(corpo); } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Richiesta non valida.' }));
        return;
      }
      const token = (dati && typeof dati.token === 'string') ? dati.token.trim() : '';
      const ritenutaId = (dati && typeof dati.ritenutaId === 'string') ? dati.ritenutaId.trim() : '';
      const dataPagamento = (dati && typeof dati.dataPagamento === 'string') ? dati.dataPagamento.trim() : '';
      if (!token || !ritenutaId || !dataPagamento) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Indica la data in cui hai pagato la fattura.' }));
        return;
      }
      const { esito, errore } = segnalazioneRitenutaPortaleCliente(token, ritenutaId, dataPagamento);
      if (errore) {
        console.error('[gestionale] Segnalazione pagamento ritenuta dal portale non disponibile:', errore);
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Il servizio non è al momento disponibile. Riprova più tardi o contatta lo studio.' }));
        return;
      }
      if (!esito) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, errore: 'Questa fattura non è più disponibile, o la data indicata non è valida.' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }

  // Portale avanzato (pacchetto per cliente): F24, ravvedimento, conferma di lettura. Ognuno agisce solo sul cliente del token.
  const AZIONI_PORTALE_AVANZATO = {
    '/api/portale-f24-modalita': { fn: 'portaleScegliModalitaF24', scrive: true, args: (d) => [d.token, d.f24Id, d.modalita], errore: 'Questo F24 non è più disponibile.' },
    '/api/portale-f24-pagamento': { fn: 'portaleSegnalaPagamentoF24', scrive: true, args: (d) => [d.token, d.f24Id, d.pagamenti], errore: 'Indica almeno una voce pagata, con un importo valido.' },
    '/api/portale-conferma-lettura': { fn: 'portaleConfermaLettura', scrive: true, args: (d) => [d.token, d.comunicazioneId], errore: 'Questa comunicazione non richiede conferma o non è più disponibile.' },
    '/api/portale-ravvedimento-simula': { fn: 'portaleSimulaRavvedimento', scrive: false, args: (d) => [d.token, d], errore: null },
    // Fatture elettroniche emesse dal cliente (solo forfettari/minimi, attivate dallo studio): gestionale-23-fatture-clienti.js
    '/api/portale-fattura-crea': { fn: 'portaleCreaFattura', scrive: true, args: (d) => [d.token, d.fattura], errore: 'La fatturazione dal portale non è attiva.' },
    '/api/portale-fattura-xml': { fn: 'portaleScaricaFattura', scrive: false, args: (d) => [d.token, d.id], errore: 'Fattura non trovata.' },
    '/api/portale-fattura-anteprima': { fn: 'portaleAnteprimaFattura', scrive: false, args: (d) => [d.token, d.fattura], errore: 'La fatturazione dal portale non è attiva.' },
  };
  // Il cliente attiva l'invio allo SdI e invia le sue fatture: il motore controlla il token e prepara i dati,
  // il server chiama Openapi con la chiave dello studio (che non esce mai dal server).
  if ((url === '/api/portale-sdi-attiva' || url === '/api/portale-sdi-invia') && req.method === 'POST') { gestisciPortaleSdi(url, req, res); return; }
  if (AZIONI_PORTALE_AVANZATO[url] && req.method === 'POST') {
    const az = AZIONI_PORTALE_AVANZATO[url];
    leggiCorpoRichiesta(req, (corpo) => {
      const rispondi = (codice, oggetto) => { res.writeHead(codice, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(oggetto)); };
      let dati; try { dati = JSON.parse(corpo); } catch (err) { return rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
      if (!dati || typeof dati.token !== 'string' || !dati.token.trim()) return rispondi(400, { ok: false, errore: 'Richiesta non valida.' });
      dati.token = dati.token.trim();
      const { win, errore } = motorePortale();
      if (!win) { console.error('[gestionale] Portale avanzato non disponibile:', errore); return rispondi(503, { ok: false, errore: 'Il servizio non è al momento disponibile. Riprova più tardi o contatta lo studio.' }); }
      try {
        ricaricaDatiMotorePortale(win);
        const r = win[az.fn](...az.args(dati));
        if (r && Array.isArray(r.errori)) return rispondi(400, { ok: false, errore: r.errori.join(' '), errori: r.errori });
        if (az.scrive && r) { scriviDati(win.getSTATE()); notificaClientiSSE(null); }
        if (az.fn === 'portaleSimulaRavvedimento') return rispondi(200, { ok: true, risultato: r || null });
        if (!r) return rispondi(404, { ok: false, errore: az.errore });
        if (r.risposta) return rispondi(200, Object.assign({ ok: true }, JSON.parse(JSON.stringify(r.risposta))));
        return rispondi(200, { ok: true });
      } catch (err) {
        console.error('[gestionale] Errore nel portale avanzato (' + url + '):', err.message);
        return rispondi(500, { ok: false, errore: 'Errore interno. Riprova più tardi.' });
      }
    });
    return;
  }

  // Invio fatture allo SdI tramite Openapi (solo dallo studio, mai dal portale esterno): la chiave sta in openapi-sdi.json.
  if (url.indexOf('/api/openapi-') === 0) { gestisciOpenapiSdi(url, req, res); return; }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Non trovato');
}

// ---------------------------------------------------------------------------
// Openapi (intermediario SdI) - https://console.openapi.com/apis/sdi/documentation
// La chiave (token Bearer) la inserisce lo studio da Impostazioni > Studio > Fattura elettronica: resta SOLO in
// openapi-sdi.json accanto ai dati (escluso da git), non finisce in dati-studio.json né nei backup del browser,
// e al browser torna solo "configurata sì/no" con le ultime 4 cifre.
// ---------------------------------------------------------------------------
const FILE_OPENAPI_SDI = path.join(CARTELLA_DATI, 'openapi-sdi.json');
const DOMINI_OPENAPI_SDI = process.env.STUDIOFY_OPENAPI_SDI_FINTO ? { sandbox: process.env.STUDIOFY_OPENAPI_SDI_FINTO, produzione: process.env.STUDIOFY_OPENAPI_SDI_FINTO } : { sandbox: 'https://test.sdi.openapi.it', produzione: 'https://sdi.openapi.it' }; // il finto solo per i test locali
// Openapi Company (dati delle aziende dal Registro Imprese): stesso account, chiave a parte facoltativa
// (un token Openapi vale solo per i servizi/scope scelti quando lo si crea).
const DOMINI_OPENAPI_COMPANY = process.env.STUDIOFY_OPENAPI_SDI_FINTO ? { sandbox: process.env.STUDIOFY_OPENAPI_SDI_FINTO, produzione: process.env.STUDIOFY_OPENAPI_SDI_FINTO } : { sandbox: 'https://test.company.openapi.com', produzione: 'https://company.openapi.com' };
function datiAziendaOpenapi(x) {
  const d = Array.isArray(x) ? x[0] : x;
  if (!d || typeof d !== 'object') return null;
  const sede = (d.address && d.address.registeredOffice) || {};
  const s = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, max || 200);
  const via = s(sede.streetName) || [s(sede.toponym), s(sede.street), s(sede.streetNumber)].filter(Boolean).join(' ');
  return { ragioneSociale: s(d.companyName, 200), partitaIva: s(d.vatCode, 16), codiceFiscale: s(d.taxCode, 16).toUpperCase(),
    indirizzo: via.slice(0, 120), cap: s(sede.zipCode, 5), comune: s(sede.town, 80), provincia: s(sede.province, 2).toUpperCase(),
    codiceDestinatario: /^[A-Z0-9]{7}$/i.test(s(d.sdiCode)) ? s(d.sdiCode).toUpperCase() : '', stato: s(d.activityStatus, 40) };
}
function leggiCfgOpenapi() { try { return JSON.parse(fs.readFileSync(FILE_OPENAPI_SDI, 'utf8')) || {}; } catch (e) { return {}; } }
function chiamaOpenapi(cfg, metodo, percorso, corpo, tipo) {
  const base = DOMINI_OPENAPI_SDI[cfg.ambiente] || DOMINI_OPENAPI_SDI.sandbox;
  const headers = { Authorization: 'Bearer ' + cfg.token, Accept: 'application/json' };
  if (corpo != null) headers['Content-Type'] = tipo || 'application/json';
  return fetch(base + percorso, { method: metodo, headers, body: corpo == null ? undefined : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)), signal: AbortSignal.timeout(30000) })
    .then(async (r) => { let dati = null; const testo = await r.text(); try { dati = JSON.parse(testo); } catch (e) { dati = { testo: testo.slice(0, 500) }; } return { stato: r.status, dati }; });
}
function messaggioErroreOpenapi(r) {
  const d = r.dati || {};
  if (r.stato === 401 || r.stato === 403) return 'Openapi rifiuta la chiave (' + r.stato + '): controlla che sia giusta, non scaduta, dell\'ambiente scelto (prova/reale) e con i permessi SDI.';
  return 'Openapi ha risposto ' + r.stato + ': ' + String(d.message || d.error || d.detail || (d.data && d.data.message) || d.testo || 'errore sconosciuto').slice(0, 300);
}
function gestisciOpenapiSdi(url, req, res) {
  const rispondi = (codice, obj) => { res.writeHead(codice, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const statoPubblico = (cfg) => ({ ok: true, configurata: !!cfg.token, ambiente: cfg.ambiente || 'sandbox', fineChiave: cfg.token ? String(cfg.token).slice(-4) : '', salvataIl: cfg.salvataIl || null,
    companyConfigurata: !!(cfg.tokenCompany || cfg.token), companyChiaveSeparata: !!cfg.tokenCompany, fineChiaveCompany: cfg.tokenCompany ? String(cfg.tokenCompany).slice(-4) : '' });
  if (url === '/api/openapi-stato' && req.method === 'GET') return rispondi(200, statoPubblico(leggiCfgOpenapi()));
  if (url === '/api/openapi-registro' && req.method === 'GET') return rispondi(200, registroSdiPubblico());
  if (req.method !== 'POST') return rispondi(405, { ok: false, errore: 'Metodo non consentito.' });
  leggiCorpoRichiesta(req, async (corpo) => {
    let d = {}; try { d = JSON.parse(corpo || '{}') || {}; } catch (e) { return rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
    try {
      if (url === '/api/openapi-chiave') {
        const cfg = leggiCfgOpenapi();
        if (d.cancella) { try { fs.unlinkSync(FILE_OPENAPI_SDI); } catch (e) { /* già assente */ } return rispondi(200, statoPubblico({})); }
        const token = typeof d.token === 'string' ? d.token.trim() : '';
        const ambiente = d.ambiente === 'produzione' ? 'produzione' : 'sandbox';
        if (token && !/^[A-Za-z0-9._\-]{20,4096}$/.test(token)) return rispondi(400, { ok: false, errore: 'La chiave non sembra un token Openapi: copiala per intero dalla console.' });
        const tokenCompany = typeof d.tokenCompany === 'string' ? d.tokenCompany.trim() : '';
        if (tokenCompany && !/^[A-Za-z0-9._\-]{20,4096}$/.test(tokenCompany)) return rispondi(400, { ok: false, errore: 'La chiave per i dati aziende non sembra un token Openapi.' });
        const nuova = { token: token || cfg.token || '', ambiente, salvataIl: new Date().toISOString(), tokenCompany: d.cancellaCompany ? '' : (tokenCompany || cfg.tokenCompany || '') };
        if (!nuova.tokenCompany) delete nuova.tokenCompany;
        if (!nuova.token) return rispondi(400, { ok: false, errore: 'Incolla la chiave (token) presa dalla console Openapi.' });
        fs.writeFileSync(FILE_OPENAPI_SDI, JSON.stringify(nuova, null, 2), { encoding: 'utf8', mode: 0o600 });
        return rispondi(200, statoPubblico(nuova));
      }
      const cfg = leggiCfgOpenapi();
      if (!cfg.token) return rispondi(400, { ok: false, errore: 'Prima inserisci la chiave Openapi in Impostazioni > Studio > Fattura elettronica.' });
      if (url === '/api/openapi-azienda') {
        const id = String(d.id || '').replace(/\s+/g, '').replace(/^IT/i, '').toUpperCase();
        if (!/^(\d{11}|[A-Z0-9]{16})$/.test(id)) return rispondi(400, { ok: false, errore: 'Scrivi una partita IVA (11 cifre) o un codice fiscale (16 caratteri).' });
        const base = DOMINI_OPENAPI_COMPANY[cfg.ambiente] || DOMINI_OPENAPI_COMPANY.sandbox;
        const r = await fetch(base + '/IT-start/' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + (cfg.tokenCompany || cfg.token), Accept: 'application/json' }, signal: AbortSignal.timeout(20000) })
          .then(async (x) => { const t = await x.text(); let j = null; try { j = JSON.parse(t); } catch (e) { j = { testo: t.slice(0, 300) }; } return { stato: x.status, dati: j }; });
        if (r.stato === 401 || r.stato === 403) return rispondi(200, { ok: false, errore: 'Openapi rifiuta la chiave per i dati aziende: crea nella console Openapi un token con il permesso «GET company.openapi.com/IT-start» (ambiente ' + (cfg.ambiente === 'produzione' ? 'reale' : 'di prova') + ') e incollalo in Impostazioni > Studio > Fattura elettronica.' });
        if (r.stato === 404) return rispondi(200, { ok: false, errore: 'Nessuna azienda trovata con ' + id + ' nel Registro Imprese.' });
        if (r.stato >= 300) return rispondi(200, { ok: false, errore: messaggioErroreOpenapi(r) });
        const az = datiAziendaOpenapi(r.dati && r.dati.data);
        if (!az || !az.ragioneSociale) return rispondi(200, { ok: false, errore: 'Openapi non ha restituito dati per ' + id + '.' });
        return rispondi(200, { ok: true, azienda: az, ambiente: cfg.ambiente || 'sandbox' });
      }
      if (url === '/api/openapi-prova') {
        const r = await chiamaOpenapi(cfg, 'GET', '/business_registry_configurations');
        if (r.stato >= 300) return rispondi(200, { ok: false, errore: messaggioErroreOpenapi(r) });
        const lista = (r.dati && (r.dati.data || r.dati)) || [];
        return rispondi(200, { ok: true, aziende: (Array.isArray(lista) ? lista : []).map(x => ({ fiscal_id: x.fiscal_id, name: x.name })) });
      }
      if (url === '/api/openapi-configura-azienda') {
        const fiscalId = String(d.fiscal_id || '').replace(/\s+/g, '').replace(/^IT/i, '').toUpperCase();
        if (!/^(\d{11}|[A-Z0-9]{16})$/.test(fiscalId) || !d.name || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(d.email || ''))) return rispondi(400, { ok: false, errore: 'Servono P.IVA, nome ed email validi.' });
        const r = await chiamaOpenapi(cfg, 'POST', '/business_registry_configurations', { fiscal_id: fiscalId, name: String(d.name).slice(0, 200), email: String(d.email).slice(0, 120), apply_signature: !!d.apply_signature, apply_legal_storage: !!d.apply_legal_storage });
        if (r.stato >= 300) return rispondi(200, { ok: false, errore: messaggioErroreOpenapi(r) });
        return rispondi(200, { ok: true });
      }
      if (url === '/api/openapi-invia-fattura') {
        const xml = typeof d.xml === 'string' ? d.xml : '';
        if (!/^<\?xml[\s\S]*<p:FatturaElettronica[\s\S]*<\/p:FatturaElettronica>\s*$/.test(xml) || xml.length > 5 * 1024 * 1024) return rispondi(400, { ok: false, errore: 'XML della fattura non valido.' });
        const r = await chiamaOpenapi(cfg, 'POST', d.firma ? '/invoices_signature' : '/invoices', xml, 'application/xml');
        if (r.stato >= 300) return rispondi(200, { ok: false, errore: messaggioErroreOpenapi(r) });
        const uuid = (r.dati && ((r.dati.data && r.dati.data.uuid) || r.dati.uuid)) || null;
        scriviLog('Fattura inviata allo SdI via Openapi (' + (cfg.ambiente || 'sandbox') + ')' + (uuid ? ' uuid ' + uuid : ''));
        if (uuid) {
          const rif = d.rif && typeof d.rif === 'object' ? { tipo: String(d.rif.tipo || '').slice(0, 30), id: String(d.rif.id || '').slice(0, 80) } : null;
          registroSdi().inviate.unshift({ uuid, ambiente: cfg.ambiente || 'sandbox', inviataIl: new Date().toISOString(), descrizione: String(d.descrizione || '').slice(0, 300), rif, marking: null, notifiche: [] });
          salvaRegistroSdi();
        }
        return rispondi(200, { ok: true, uuid, ambiente: cfg.ambiente || 'sandbox' });
      }
      if (url === '/api/openapi-sincronizza') {
        const esito = await sincronizzaSdi('manuale');
        if (esito && esito.errore) return rispondi(200, Object.assign(registroSdiPubblico(), { ok: false, errore: esito.errore }));
        return rispondi(200, Object.assign(registroSdiPubblico(), { esito }));
      }
      if (url === '/api/openapi-inviata-risolta') {
        const f = registroSdi().inviate.find(x => x.uuid === String(d.uuid || ''));
        if (!f) return rispondi(404, { ok: false, errore: 'Invio non trovato.' });
        f.risoltaIl = d.risolta === false ? null : new Date().toISOString(); salvaRegistroSdi();
        return rispondi(200, { ok: true });
      }
      if (url === '/api/openapi-ricevuta') {
        const f = registroSdi().ricevute.find(x => x.uuid === String(d.uuid || ''));
        if (!f) return rispondi(404, { ok: false, errore: 'Fattura ricevuta non trovata.' });
        if (d.registrata !== undefined) { f.registrataIl = d.registrata ? new Date().toISOString() : null; salvaRegistroSdi(); return rispondi(200, { ok: true }); }
        if (d.formato === 'html') {
          const r = await scaricaDocumentoOpenapi(cfg, f.uuid, 'text/html');
          if (r.stato >= 300) return rispondi(200, { ok: false, errore: messaggioErroreOpenapi({ stato: r.stato, dati: { testo: r.testo } }) });
          return rispondi(200, { ok: true, html: r.testo });
        }
        let xml = '';
        try { xml = fs.readFileSync(path.join(CARTELLA_FATTURE_PASSIVE, f.file), 'utf8'); } catch (e) {
          const r = await scaricaDocumentoOpenapi(cfg, f.uuid, 'application/xml');
          if (r.stato >= 300) return rispondi(200, { ok: false, errore: messaggioErroreOpenapi({ stato: r.stato, dati: { testo: r.testo } }) });
          xml = r.testo;
        }
        return rispondi(200, { ok: true, xml, nomeFile: path.basename(f.file || (f.uuid + '.xml')) });
      }
      if (url === '/api/openapi-esito') {
        const uuid = String(d.uuid || '').replace(/[^A-Za-z0-9-]/g, '');
        if (!uuid) return rispondi(400, { ok: false, errore: 'Fattura non indicata.' });
        const r = await chiamaOpenapi(cfg, 'GET', '/invoices/' + uuid);
        if (r.stato >= 300) return rispondi(200, { ok: false, errore: messaggioErroreOpenapi(r) });
        const f = (r.dati && (r.dati.data || r.dati)) || {};
        return rispondi(200, { ok: true, marking: f.marking || null, notifiche: f.notifications || null });
      }
      return rispondi(404, { ok: false, errore: 'Non trovato.' });
    } catch (err) {
      console.error('[openapi] errore:', err.message);
      return rispondi(502, { ok: false, errore: 'Openapi non raggiungibile: ' + err.message });
    }
  });
}

// Portale: attivazione dell'invio allo SdI e invio di una fattura del cliente (vedi gestionale-23-fatture-clienti.js).
const invioSdiPortaleInCorso = new Set(); // id fattura: niente doppi invii se il cliente tocca due volte
function gestisciPortaleSdi(url, req, res) {
  const rispondi = (codice, oggetto) => { res.writeHead(codice, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(oggetto)); };
  leggiCorpoRichiesta(req, async (corpo) => {
    let d; try { d = JSON.parse(corpo); } catch (e) { return rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
    if (!d || typeof d.token !== 'string' || !d.token.trim()) return rispondi(400, { ok: false, errore: 'Richiesta non valida.' });
    const token = d.token.trim();
    const cfg = leggiCfgOpenapi();
    if (!cfg.token) return rispondi(503, { ok: false, errore: 'Il servizio di invio allo SdI non è ancora attivo presso lo studio.' });
    const ambiente = cfg.ambiente || 'sandbox';
    const { win, errore } = motorePortale();
    if (!win) { console.error('[gestionale] Portale SdI non disponibile:', errore); return rispondi(503, { ok: false, errore: 'Il servizio non è al momento disponibile. Riprova più tardi.' }); }
    const chiamaMotore = (fn, ...args) => { ricaricaDatiMotorePortale(win); return win[fn](...args); };
    let idInCorso = null;
    try {
      if (url === '/api/portale-sdi-attiva') {
        const r = chiamaMotore('portaleRichiestaAttivazioneSdi', token, !!d.accettaCosti);
        if (!r) return rispondi(404, { ok: false, errore: 'Funzione non disponibile.' });
        if (r.errori) return rispondi(400, { ok: false, errore: r.errori.join(' ') });
        const q = r.richiesta;
        const elenco = await chiamaOpenapi(cfg, 'GET', '/business_registry_configurations');
        const gia = elenco.stato < 300 && Array.isArray(elenco.dati && elenco.dati.data) && elenco.dati.data.some(x => String(x.fiscal_id) === q.fiscal_id);
        if (!gia) {
          const c = await chiamaOpenapi(cfg, 'POST', '/business_registry_configurations', q);
          if (c.stato >= 300) { console.error('[openapi] attivazione cliente:', messaggioErroreOpenapi(c)); return rispondi(400, { ok: false, errore: 'Registrazione non riuscita: ' + messaggioErroreOpenapi(c).replace(/^Openapi ha risposto d+: /, '') + ' Se il problema resta, scrivi allo studio.' }); }
        }
        const ok = chiamaMotore('portaleConfermaAttivazioneSdi', token, ambiente);
        scriviDati(win.getSTATE()); notificaClientiSSE(null);
        scriviLog('Portale: attivato invio SdI per P.IVA ' + q.fiscal_id + ' (' + ambiente + ')');
        return rispondi(200, Object.assign({ ok: true, ambiente }, ok && ok.risposta));
      }
      // invio di una fattura
      const id = String(d.id || '');
      if (invioSdiPortaleInCorso.has(id)) return rispondi(409, { ok: false, errore: 'Invio già in corso per questa fattura.' });
      invioSdiPortaleInCorso.add(id); idInCorso = id;
      const p = chiamaMotore('portalePreparaInvioSdi', token, id, ambiente);
      if (!p) return rispondi(404, { ok: false, errore: 'Fattura non trovata.' });
      if (p.errori) return rispondi(400, { ok: false, errore: p.errori.join(' ') });
      const r = await chiamaOpenapi(cfg, 'POST', '/invoices', p.risposta.xml, 'application/xml');
      if (r.stato >= 300) return rispondi(400, { ok: false, errore: 'Lo SdI (tramite Openapi) non ha accettato la fattura: ' + messaggioErroreOpenapi(r).replace(/^Openapi ha risposto d+: /, '') });
      const uuid = (r.dati && ((r.dati.data && r.dati.data.uuid) || r.dati.uuid)) || null;
      if (uuid) { registroSdi().inviate.unshift({ uuid, ambiente, inviataIl: new Date().toISOString(), descrizione: p.risposta.descrizione, rif: { tipo: 'fattcli', id }, marking: null, notifiche: [] }); salvaRegistroSdi(); }
      chiamaMotore('portaleRegistraInvioSdi', token, id, uuid, ambiente);
      scriviDati(win.getSTATE()); notificaClientiSSE(null);
      scriviLog('Portale: fattura ' + id + ' inviata allo SdI (' + ambiente + ')' + (uuid ? ' uuid ' + uuid : ''));
      return rispondi(200, { ok: true, ambiente, uuid });
    } catch (err) {
      console.error('[openapi] portale:', err.message);
      return rispondi(502, { ok: false, errore: 'Il servizio di invio non risponde: riprova tra qualche minuto.' });
    } finally {
      if (idInCorso) invioSdiPortaleInCorso.delete(idInCorso);
    }
  });
}

// Registro SdI: fatture inviate con il loro esito (consegnata, scartata...) e fatture passive dei fornitori.
// Un solo oggetto in memoria (niente scritture perse tra invio e sincronizzazione), salvato in openapi-sdi-registro.json.
// Gli XML ricevuti stanno in fatture-passive/ accanto ai dati (escluso da git, MAI nelle cartelle dei clienti).
const FILE_REGISTRO_SDI = path.join(CARTELLA_DATI, 'openapi-sdi-registro.json');
const CARTELLA_FATTURE_PASSIVE = path.join(CARTELLA_DATI, 'fatture-passive');
const ESITI_SDI_FINALI = ['delivered', 'delivered-pa', 'rejected', 'not-delivered', 'accepted-pa', 'rejected-pa', 'deadline-terms'];
let REGISTRO_SDI = null;
let SDI_SYNC_IN_CORSO = null;
function registroSdi() {
  if (!REGISTRO_SDI) {
    try { REGISTRO_SDI = JSON.parse(fs.readFileSync(FILE_REGISTRO_SDI, 'utf8')) || {}; } catch (e) { REGISTRO_SDI = {}; }
    if (!Array.isArray(REGISTRO_SDI.inviate)) REGISTRO_SDI.inviate = [];
    if (!Array.isArray(REGISTRO_SDI.ricevute)) REGISTRO_SDI.ricevute = [];
  }
  return REGISTRO_SDI;
}
function salvaRegistroSdi() {
  const reg = registroSdi();
  if (reg.inviate.length > 2000) reg.inviate.length = 2000;
  const tmp = FILE_REGISTRO_SDI + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2), 'utf8');
  fs.renameSync(tmp, FILE_REGISTRO_SDI);
}
function registroSdiPubblico() {
  const reg = registroSdi();
  return { ok: true, inviate: reg.inviate.slice(0, 200), ricevute: reg.ricevute.slice(0, 500), ultimaSync: reg.ultimaSync || null, inCorso: !!SDI_SYNC_IN_CORSO };
}
function decodificaEntitaXml(s) {
  return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
}
function sezioneXml(xml, tag) { const m = new RegExp('<(?:[\\w-]+:)?' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?' + tag + '>').exec(xml || ''); return m ? m[1] : ''; }
function testoXml(xml, tag) { return decodificaEntitaXml(sezioneXml(xml, tag).trim()); }
function datiFatturaPassiva(xml) {
  const ced = sezioneXml(xml, 'CedentePrestatore');
  const ces = sezioneXml(xml, 'CessionarioCommittente');
  const gen = sezioneXml(xml, 'DatiGeneraliDocumento');
  const nome = testoXml(ced, 'Denominazione') || (testoXml(ced, 'Nome') + ' ' + testoXml(ced, 'Cognome')).trim();
  const totale = Number(testoXml(gen, 'ImportoTotaleDocumento'));
  return {
    fornitore: nome || 'Fornitore', piva: testoXml(sezioneXml(ced, 'IdFiscaleIVA'), 'IdCodice') || testoXml(ced, 'CodiceFiscale'),
    tipoDocumento: testoXml(gen, 'TipoDocumento'), numero: testoXml(gen, 'Numero'), dataFattura: testoXml(gen, 'Data'),
    totale: Number.isFinite(totale) && testoXml(gen, 'ImportoTotaleDocumento') !== '' ? totale : null,
    // a chi è intestata: se su Openapi ci sono più P.IVA (studio e clienti), il gestionale mostra allo studio solo le sue
    destinatarioPiva: testoXml(sezioneXml(ces, 'IdFiscaleIVA'), 'IdCodice'), destinatarioCf: testoXml(ces, 'CodiceFiscale').toUpperCase(),
  };
}
function scaricaDocumentoOpenapi(cfg, uuid, accept) {
  const base = DOMINI_OPENAPI_SDI[cfg.ambiente] || DOMINI_OPENAPI_SDI.sandbox;
  return fetch(base + '/invoices_download/' + encodeURIComponent(uuid), { headers: { Authorization: 'Bearer ' + cfg.token, Accept: accept }, signal: AbortSignal.timeout(30000) })
    .then(async (r) => ({ stato: r.status, testo: await r.text() }));
}
function erroriNotificaSdi(msg) {
  const e = msg && msg.lista_errori && msg.lista_errori.Errore;
  return (Array.isArray(e) ? e : (e ? [e] : [])).map(x => ({ codice: String(x.Codice || ''), descrizione: String(x.Descrizione || '') }));
}
async function aggiornaEsitiSdi(cfg) {
  const amb = cfg.ambiente || 'sandbox';
  let cambiate = 0;
  for (const f of registroSdi().inviate) {
    if (f.ambiente !== amb || !f.uuid || ESITI_SDI_FINALI.includes(f.marking)) continue;
    if (Date.now() - new Date(f.inviataIl).getTime() > 60 * 86400000) continue; // dopo 60 giorni senza esito smetto di chiedere (si vede comunque «in attesa»)
    const r = await chiamaOpenapi(cfg, 'GET', '/invoices/' + encodeURIComponent(f.uuid));
    f.controllataIl = new Date().toISOString();
    if (r.stato >= 300) { f.ultimoErrore = messaggioErroreOpenapi(r); continue; }
    const d = (r.dati && (r.dati.data || r.dati)) || {};
    f.ultimoErrore = null;
    if ((d.marking || null) === f.marking) continue;
    f.marking = d.marking || null; f.notice = d.notice || null; f.esitoIl = new Date().toISOString(); cambiate++;
    const n = await chiamaOpenapi(cfg, 'GET', '/invoices_notifications/' + encodeURIComponent(f.uuid));
    const lista = n.stato < 300 && n.dati && Array.isArray(n.dati.data) ? n.dati.data : [];
    if (lista.length) f.notifiche = lista.map(x => ({ tipo: x.type, data: x.created_at, errori: erroriNotificaSdi(x.message) }));
    scriviLog('Esito SdI ' + f.uuid + ': ' + f.marking);
  }
  return cambiate;
}
async function scaricaFatturePassiveSdi(cfg) {
  const reg = registroSdi();
  const amb = cfg.ambiente || 'sandbox';
  const note = new Set(reg.ricevute.filter(x => x.ambiente === amb).map(x => x.uuid));
  const ultima = reg.ultimaRicezione && reg.ultimaRicezione[amb];
  const dopo = ultima ? new Date(new Date(ultima).getTime() - 3 * 86400000).toISOString().slice(0, 10) : null;
  let nuove = 0;
  for (let pagina = 1; pagina <= 20; pagina++) {
    const r = await chiamaOpenapi(cfg, 'GET', '/invoices?type=1&itemsPerPage=30&page=' + pagina + (dopo ? '&' + encodeURIComponent('createdAt[after]') + '=' + dopo : ''));
    if (r.stato >= 300) throw new Error(messaggioErroreOpenapi(r));
    const lista = (r.dati && Array.isArray(r.dati.data)) ? r.dati.data : [];
    for (const f of lista) {
      if (!f.uuid || note.has(f.uuid)) continue;
      const x = await scaricaDocumentoOpenapi(cfg, f.uuid, 'application/xml');
      if (x.stato >= 300 || x.testo.indexOf('FatturaElettronica') < 0) continue; // riprova alla prossima sincronizzazione
      const info = datiFatturaPassiva(x.testo);
      const anno = (info.dataFattura || String(f.created_at || '') || new Date().toISOString()).slice(0, 4);
      const pulisci = (s) => String(s || '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
      const rel = path.join(amb === 'produzione' ? '' : 'prova', anno, [info.dataFattura || 'senza-data', pulisci(info.fornitore), pulisci(info.numero), f.uuid.slice(0, 8)].filter(Boolean).join('_') + '.xml');
      fs.mkdirSync(path.dirname(path.join(CARTELLA_FATTURE_PASSIVE, rel)), { recursive: true });
      fs.writeFileSync(path.join(CARTELLA_FATTURE_PASSIVE, rel), x.testo, 'utf8');
      reg.ricevute.unshift(Object.assign({ uuid: f.uuid, ambiente: amb, ricevutaIl: f.created_at || new Date().toISOString(), scaricataIl: new Date().toISOString(), file: rel, registrataIl: null }, info));
      note.add(f.uuid); nuove++;
      salvaRegistroSdi();
    }
    if (!r.dati || !r.dati.hasMore || !lista.length) break;
  }
  reg.ultimaRicezione = Object.assign({}, reg.ultimaRicezione, { [amb]: new Date().toISOString() });
  reg.ricevute.sort((a, b) => String(b.ricevutaIl).localeCompare(String(a.ricevutaIl)));
  if (nuove) scriviLog('Fatture passive scaricate da Openapi: ' + nuove);
  return nuove;
}
// Esiti + fatture passive. Una sola alla volta: chi arriva mentre gira aspetta la stessa.
function applicaEsitiSdiAlMotore() {
  const { win } = motorePortale();
  if (!win || typeof win.applicaEsitiSdiAlleFatture !== 'function') return;
  ricaricaDatiMotorePortale(win);
  if (win.applicaEsitiSdiAlleFatture(registroSdi().inviate)) { scriviDati(win.getSTATE()); notificaClientiSSE(null); }
}
function sincronizzaSdi(motivo) {
  const cfg = leggiCfgOpenapi();
  if (!cfg.token) return Promise.resolve(null);
  if (SDI_SYNC_IN_CORSO) return SDI_SYNC_IN_CORSO;
  SDI_SYNC_IN_CORSO = (async () => {
    const esito = { motivo, quando: new Date().toISOString(), ambiente: cfg.ambiente || 'sandbox', esitiCambiati: 0, nuoveRicevute: 0, errore: null };
    try { esito.esitiCambiati = await aggiornaEsitiSdi(cfg); } catch (e) { esito.errore = 'Esiti: ' + e.message; }
    // gli esiti vanno anche sulle fatture del portale (il cliente vede «scartata» anche se nessun browser dello studio è aperto)
    try { applicaEsitiSdiAlMotore(); } catch (e) { console.error('[openapi] esiti sulle fatture:', e.message); }
    try { esito.nuoveRicevute = await scaricaFatturePassiveSdi(cfg); } catch (e) { esito.errore = (esito.errore ? esito.errore + ' · ' : '') + 'Fatture ricevute: ' + e.message; }
    registroSdi().ultimaSync = esito;
    salvaRegistroSdi();
    return esito;
  })().finally(() => { SDI_SYNC_IN_CORSO = null; });
  return SDI_SYNC_IN_CORSO;
}
// In automatico ogni 30 minuti (e un minuto dopo l'avvio), solo se la chiave è inserita.
const SDI_SYNC_OGNI_MS = 30 * 60 * 1000;
setTimeout(() => { sincronizzaSdi('avvio').catch(e => console.error('[openapi] sync:', e.message)); }, 60 * 1000).unref();
setInterval(() => { sincronizzaSdi('automatica').catch(e => console.error('[openapi] sync:', e.message)); }, SDI_SYNC_OGNI_MS).unref();

// Anti "DNS rebinding": un sito malevolo puo' far puntare un proprio nome a questo PC. Si accettano
// solo richieste fatte a localhost, a un indirizzo IP, al nome di questo computer o a un nome .local.
function hostConsentito(req) {
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (host.includes(':')) return true; // indirizzo IPv6
  if (host === String(os.hostname() || '').toLowerCase()) return true;
  if (host.endsWith('.local')) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Accesso dalla rete dello studio (porta 8420) - ogni DISPOSITIVO deve essere autorizzato.
// Prima chiunque fosse sulla stessa rete (un portatile ospite, un dispositivo infetto) poteva leggere e
// sovrascrivere tutti i dati dei clienti senza alcuna credenziale. Ora:
//  - le richieste fatte da QUESTO PC (localhost o un suo indirizzo) passano come sempre;
//  - ogni altro dispositivo deve inserire UNA volta la password dello studio nella pagina di accesso:
//    riceve un cookie casuale (HttpOnly, SameSite=Strict) che il server riconosce, e si puo' revocare
//    dispositivo per dispositivo da Impostazioni (la password si cambia da li');
//  - il portale clienti (percorsi /portale/...) resta aperto: lo protegge il token del singolo cliente.
// Il server conserva solo l'hash della password (scrypt) e l'hash (sha256) dei cookie dei dispositivi.
// ---------------------------------------------------------------------------
function percorsoPortaleLibero(url) {
  return url === '/prenota' || url === '/api/sito-richiesta-preventivo' || url.indexOf('/portale/') === 0 || url.indexOf('/api/portale-') === 0 || url === '/portale-manifest.json' || url === '/portale-sw.js' || url === '/portale-push-chiave' || /^\/portale-icona-(180|192|512)\.png$/.test(url);
}
const FILE_ACCESSO_LAN = path.join(CARTELLA_DATI, 'accesso-lan.json');
const FILE_PASSWORD_LAN_INIZIALE = path.join(CARTELLA_DATI, 'password-accesso-rete-locale.txt');
// Immagini dell'app: cartella "immagini/logo" (dalla riorganizzazione); le installazioni precedenti hanno ancora "logo" nella radice.
function cartellaLogo() { const nuova = path.join(CARTELLA, 'immagini', 'logo'); return fs.existsSync(nuova) ? nuova : path.join(CARTELLA, 'logo'); }
const COOKIE_DISPOSITIVO = 'prisma_dev';
const DISPOSITIVO_DURATA_S = 365 * 24 * 3600;
let CFG_LAN = null; // { salt, hash, dispositivi: { <sha256 cookie>: { creato, ultimoUso, ip, nome } } }
function hashPasswordLan(password, saltHex) { return crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 32).toString('hex'); }
function sha256Hex(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
function salvaCfgLan() { try { fs.writeFileSync(FILE_ACCESSO_LAN, JSON.stringify(CFG_LAN, null, 2), 'utf8'); } catch (err) { console.error('[accesso-lan] salvataggio non riuscito:', err.message); } }
function generaPasswordLan() {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  while (out.length < 14) { for (const b of crypto.randomBytes(24)) { if (b < 248 && out.length < 14) out += alfabeto[b % alfabeto.length]; } }
  return out;
}
function impostaPasswordLan(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  // La password si conserva anche CIFRATA (stessa chiave delle credenziali dei clienti) cosi' il titolare puo rivederla in Impostazioni.
  CFG_LAN = { salt, hash: hashPasswordLan(password, salt), passwordCifrata: cifraCredenziale(password), dispositivi: {} }; // cambiare password disconnette tutti i dispositivi
  salvaCfgLan();
}
function inizializzaAccessoLan() {
  try { CFG_LAN = JSON.parse(fs.readFileSync(FILE_ACCESSO_LAN, 'utf8')); } catch (e) { CFG_LAN = null; }
  if (CFG_LAN && CFG_LAN.salt && CFG_LAN.hash) {
    CFG_LAN.dispositivi = CFG_LAN.dispositivi || {};
    // Configurazione creata prima che la password si conservasse cifrata: se la password iniziale e' ancora nel file ed e' quella giusta, la si recupera.
    if (!CFG_LAN.passwordCifrata) {
      try {
        const riga = fs.readFileSync(FILE_PASSWORD_LAN_INIZIALE, 'utf8').split(/\r?\n/)[1];
        const cand = String(riga || '').trim();
        if (cand && crypto.timingSafeEqual(Buffer.from(hashPasswordLan(cand, CFG_LAN.salt), 'hex'), Buffer.from(CFG_LAN.hash, 'hex'))) { CFG_LAN.passwordCifrata = cifraCredenziale(cand); salvaCfgLan(); }
      } catch (e) { /* file assente o password gia cambiata: resta non recuperabile */ }
    }
    return;
  }
  const iniziale = generaPasswordLan();
  impostaPasswordLan(iniziale);
  try { fs.writeFileSync(FILE_PASSWORD_LAN_INIZIALE, 'Password iniziale per collegare gli altri PC dello studio a Studiofy (rete locale):\r\n' + iniziale + '\r\n\r\nSi inserisce una sola volta su ogni dispositivo. Puoi cambiarla da Impostazioni; dopo averla distribuita elimina questo file.\r\n', 'utf8'); } catch (e) { /* non blocca */ }
  console.log('  Accesso rete locale: generata una password per gli altri PC dello studio, scritta in ' + path.basename(FILE_PASSWORD_LAN_INIZIALE));
}
let _ipProprieCache = { t: 0, set: new Set() };
function ipProprie() {
  if (Date.now() - _ipProprieCache.t < 30000) return _ipProprieCache.set;
  const set = new Set(['127.0.0.1', '::1']);
  try { for (const lista of Object.values(os.networkInterfaces())) for (const i of (lista || [])) set.add(String(i.address || '').replace(/%.*$/, '')); } catch (e) { /* ignora */ }
  _ipProprieCache = { t: Date.now(), set };
  return set;
}
// "Locale" = la richiesta arriva da questo stesso PC e NON e' stata inoltrata da un proxy/tunnel (ngrok aggiunge X-Forwarded-For).
function richiestaLocale(req) {
  const h = req.headers || {};
  if (h['x-forwarded-for'] || h['forwarded'] || h['x-forwarded-host'] || h['x-real-ip']) return false;
  const a = String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '').replace(/%.*$/, '');
  return ipProprie().has(a);
}
function leggiCookie(req, nome) {
  const m = String(req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(nome + '='));
  if (!m) return '';
  try { return decodeURIComponent(m.slice(nome.length + 1)); } catch (e) { return ''; } // cookie con codifica non valida: come assente, senza far cadere il server
}
function dispositivoLanValido(req) {
  const tok = leggiCookie(req, COOKIE_DISPOSITIVO);
  if (!tok || !CFG_LAN) return false;
  const d = CFG_LAN.dispositivi[sha256Hex(tok)];
  if (!d) return false;
  if (Date.now() - (d.ultimoUso || 0) > 10 * 60 * 1000) { d.ultimoUso = Date.now(); salvaCfgLan(); }
  return true;
}
function nomeDispositivoDaUA(ua) {
  ua = String(ua || '');
  const os_ = /Windows/i.test(ua) ? 'Windows' : /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iOS' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Dispositivo';
  const br = /Electron/i.test(ua) ? 'app Studiofy' : /Edg\//i.test(ua) ? 'Edge' : /Chrome/i.test(ua) ? 'Chrome' : /Firefox/i.test(ua) ? 'Firefox' : /Safari/i.test(ua) ? 'Safari' : 'browser';
  return os_ + ' - ' + br;
}
const PAGINA_LOGIN_LAN = `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Studiofy - accesso</title>
<style>body{font-family:Segoe UI,system-ui,sans-serif;background:linear-gradient(180deg,#001D3D 0%,#000814 100%);margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;color:#001D3D}
.c{background:#fff;border-radius:14px;padding:28px;width:min(380px,92vw);box-shadow:0 10px 40px rgba(0,0,0,.35)}h1{margin:0 0 6px;font-size:22px}p{margin:0 0 16px;color:#566;font-size:14px;line-height:1.4}
input{width:100%;box-sizing:border-box;padding:11px;border:1px solid #c9d3e6;border-radius:8px;font-size:15px}button{margin-top:12px;width:100%;padding:11px;border:0;border-radius:8px;background:#0D4C87;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
#e{color:#B3261E;font-size:13px;min-height:18px;margin-top:8px}</style></head><body><form class="c" id="f"><h1>Studiofy</h1><p>Questo dispositivo non e' ancora autorizzato. Inserisci la password dello studio: la chiede una sola volta.</p>
<input type="password" id="p" placeholder="Password dello studio" autocomplete="current-password" autofocus><div id="e"></div><button type="submit">Entra</button></form>
<script>document.getElementById('f').addEventListener('submit',function(ev){ev.preventDefault();var e=document.getElementById('e');e.textContent='';
fetch('/lan-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('p').value})}).then(function(r){return r.json().then(function(d){return{ok:r.ok,d:d}})}).then(function(x){if(x.ok&&x.d.ok){location.reload();}else{e.textContent=(x.d&&x.d.errore)||'Password errata.';}}).catch(function(){e.textContent='Server non raggiungibile.';});});</script></body></html>`;
function gestisciLoginLan(req, res) {
  const ip = String((req.socket && req.socket.remoteAddress) || '');
  leggiCorpoRichiesta(req, (corpo) => {
    const rispondi = (codice, obj, extra) => { res.writeHead(codice, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extra || {})); res.end(JSON.stringify(obj)); };
    try {
      const chiave = 'lan:' + ip;
      const blocco = tentativiLoginBloccati(chiave);
      if (blocco) return rispondi(429, { ok: false, errore: 'Troppi tentativi errati. Riprova tra ' + Math.ceil(blocco / 60000) + ' minuti.' });
      const password = String((JSON.parse(corpo || '{}')).password || '');
      const a = Buffer.from(hashPasswordLan(password, CFG_LAN.salt), 'hex'), b = Buffer.from(CFG_LAN.hash, 'hex');
      if (!password || a.length !== b.length || !crypto.timingSafeEqual(a, b)) { registraErroreLogin(chiave); return rispondi(401, { ok: false, errore: 'Password errata.' }); }
      erroriLogin.delete(chiave);
      const token = crypto.randomBytes(32).toString('hex');
      CFG_LAN.dispositivi[sha256Hex(token)] = { creato: Date.now(), ultimoUso: Date.now(), ip: ip.replace(/^::ffff:/, ''), nome: nomeDispositivoDaUA(req.headers['user-agent']) };
      salvaCfgLan();
      rispondi(200, { ok: true }, { 'Set-Cookie': COOKIE_DISPOSITIVO + '=' + token + '; Path=/; Max-Age=' + DISPOSITIVO_DURATA_S + '; HttpOnly; SameSite=Strict' });
    } catch (err) { rispondi(400, { ok: false, errore: 'Richiesta non valida.' }); }
  });
}
// Ritorna true se la richiesta e' stata gestita (rifiutata o servita la pagina di accesso) e NON va passata oltre.
function bloccaSeDispositivoNonAutorizzato(req, res) {
  if (richiestaLocale(req)) return false;
  const url = req.url.split('?')[0];
  if (percorsoPortaleLibero(url)) return false;
  if (url === '/lan-login' && req.method === 'POST') { gestisciLoginLan(req, res); return true; }
  if (dispositivoLanValido(req)) return false;
  if (url.indexOf('/api/') === 0 || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, errore: 'Dispositivo non autorizzato: apri Studiofy e inserisci la password dello studio.' }));
    return true;
  }
  res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(PAGINA_LOGIN_LAN);
  return true;
}
inizializzaAccessoLan();
const server = http.createServer((req, res) => {
  if (!hostConsentito(req)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Indirizzo non consentito.');
    return;
  }
  if (bloccaSeDispositivoNonAutorizzato(req, res)) return;
  gestisciRichiesta(req, res);
});

// ---------------------------------------------------------------------------
// Accesso esterno (ngrok): UNA SOLA porta (8421) per sia il portale clienti (percorsi
// /portale/... e le API del portale, sempre aperti - un cliente non ha credenziali
// condivise, la protezione è per singolo cliente) sia l'accesso completo da collaboratore
// esterno (qualsiasi altro percorso, incluso "/": richiede Basic Auth con utente/password
// dello studio). Protetta anche da un limite di richieste per IP, perché a differenza
// della porta 8420 (solo rete locale dello studio) questa, una volta collegata a ngrok,
// è raggiungibile da tutto internet.
//
// FINO AL task #199 (Matteo: "ngrok per i clienti non funziona più" / "anche per i
// collaboratori non va") c'erano DUE porte separate (8421 clienti, 8422 collaboratori),
// ognuna col proprio tunnel ngrok. La causa reale del "non va" per entrambe: il piano
// gratuito di ngrok assegna UN SOLO dominio pubblico fisso per account (dal 2023 in poi,
// niente più sottodomini casuali diversi ad ogni avvio) - due tunnel ngrok simultanei,
// uno per porta, finiscono quindi SEMPRE in conflitto sullo stesso identico dominio
// (ERR_NGROK_334/6030), a prescindere da qualunque fix lato Studiofy. Unendo le due porte
// in una sola serve UN SOLO tunnel ngrok, quindi un solo dominio: il limite del piano
// free non è più un problema. Chi ha già un piano ngrok a pagamento con più domini può
// comunque continuare a usare solo questa porta - ngrok la raggiunge lo stesso.
// ---------------------------------------------------------------------------
const PORTA_ESTERNA = Number(process.env.STUDIOFY_PORTA_ESTERNA) || 8421; // variabile solo per i test (un server di prova accanto a quello vero)
const FILE_ACCESSO_ESTERNO = path.join(CARTELLA_DATI, 'accesso-esterno.json');

// Password personale opzionale per referente (vedi commento su sessioneAttivaPerNome più sopra) -
// stesso schema di FILE_ACCESSO_ESTERNO: JSON in chiaro nella cartella dell'app, nome -> password.
const mailGmail = require('./mail-gmail.js');
const mailGoogle = require('./mail-google.js');
const FILE_MAIL_GOOGLE = path.join(CARTELLA_DATI, 'mail-google.json'); // { clientId, clientSecretCifrato } del progetto Google Cloud dello studio
function leggiConfigGoogleMail() { try { const c = JSON.parse(fs.readFileSync(FILE_MAIL_GOOGLE, 'utf8')); return (c && typeof c === 'object') ? c : {}; } catch (err) { return {}; } }
function scriviConfigGoogleMail(c) { fs.writeFileSync(FILE_MAIL_GOOGLE, JSON.stringify(c, null, 2), 'utf8'); }
const autorizzazioniGoogle = new Map();   // nonce -> { operatore, redirectUri, creata } (solo in memoria, 10 minuti)
const accessoGoogleMemoria = new Map();   // operatore -> { accessToken, scade } (mai su disco)
function credenzialiGoogle() {
  const c = leggiConfigGoogleMail(); if (!c.clientId || !c.clientSecretCifrato) return null;
  const segreto = decifraCredenziale(c.clientSecretCifrato); if (!segreto || String(segreto).startsWith('ENC1:')) return null;
  return { clientId: c.clientId, clientSecret: segreto };
}
async function completaAutorizzazioneGoogle(r, operatoreAtteso) {
  if (r.errore) return { ok: false, errore: r.errore === 'access_denied' ? 'Autorizzazione negata: nessun collegamento effettuato.' : 'Google ha risposto: ' + r.errore };
  const att = autorizzazioniGoogle.get(String(r.state || ''));
  if (!att || Date.now() - att.creata > 10 * 60 * 1000) return { ok: false, errore: 'Richiesta scaduta o non riconosciuta: riavvia il collegamento da Studiofy.' };
  if (operatoreAtteso && att.operatore !== operatoreAtteso) return { ok: false, errore: 'Questa richiesta è di un altro operatore.' };
  autorizzazioniGoogle.delete(String(r.state));
  const cred = credenzialiGoogle(); if (!cred) return { ok: false, errore: 'Credenziali Google dello studio mancanti.' };
  const esito = await mailGoogle.scambiaCodice({ clientId: cred.clientId, clientSecret: cred.clientSecret, codice: r.code, redirectUri: att.redirectUri, base: process.env.STUDIOFY_GOOGLE_PROVA });
  if (!esito.ok) return { ok: false, errore: esito.errore };
  const tutte = leggiMailOperatori(); const prec = tutte[att.operatore] || {};
  tutte[att.operatore] = { utente: esito.email || prec.utente || '', nome: prec.nome || '', googleRefreshCifrato: cifraCredenziale(esito.refreshToken), lettura: /gmail\.readonly/.test(esito.scope || '') };
  scriviMailOperatori(tutte);
  accessoGoogleMemoria.set(att.operatore, { accessToken: esito.accessToken, scade: esito.scade });
  return { ok: true, configurata: true, metodo: 'google', utente: tutte[att.operatore].utente, nome: tutte[att.operatore].nome };
}
/* Access token Google valido per l'operatore (rinnovato col refresh token se scaduto). */
async function accessTokenGoogle(operatore, mia, forzaRinnovo) {
  const cred = credenzialiGoogle(); if (!cred) return { ok: false, errore: 'Credenziali Google dello studio mancanti: controllale nelle Impostazioni.' };
  const acc = accessoGoogleMemoria.get(operatore);
  if (acc && acc.scade > Date.now() && !forzaRinnovo) return { ok: true, accessToken: acc.accessToken };
  const rt = decifraCredenziale(mia.googleRefreshCifrato);
  if (!rt || String(rt).startsWith('ENC1:')) return { ok: false, errore: 'Non riesco a leggere l\'accesso Google salvato: ricollega la casella.' };
  const n = await mailGoogle.aggiornaToken({ clientId: cred.clientId, clientSecret: cred.clientSecret, refreshToken: rt, base: process.env.STUDIOFY_GOOGLE_PROVA });
  if (!n.ok) return n;
  accessoGoogleMemoria.set(operatore, { accessToken: n.accessToken, scade: n.scade });
  return { ok: true, accessToken: n.accessToken };
}
/* Chiama una funzione di lettura Gmail rinnovando una volta il token se Google risponde "scaduto". */
async function conGoogle(operatore, mia, funzione) {
  let t = await accessTokenGoogle(operatore, mia); if (!t.ok) return t;
  let r = await funzione(t.accessToken, process.env.STUDIOFY_GOOGLE_PROVA);
  if (!r.ok && r.scaduto) { t = await accessTokenGoogle(operatore, mia, true); if (!t.ok) return t; r = await funzione(t.accessToken, process.env.STUDIOFY_GOOGLE_PROVA); }
  return r;
}
const ESTENSIONI_VIETATE_ALLEGATI = /\.(exe|bat|cmd|com|scr|pif|msi|msp|jar|js|jse|vbs|vbe|wsf|wsh|ps1|psm1|lnk|reg|hta|dll|cpl|iso|img|apk)$/i;
async function inviaConGoogle(operatore, mia, dati) {
  const cred = credenzialiGoogle(); if (!cred) return { ok: false, errore: 'Credenziali Google dello studio mancanti: controllale nelle Impostazioni.' };
  const base = process.env.STUDIOFY_GOOGLE_PROVA;
  let acc = accessoGoogleMemoria.get(operatore);
  const rinnova = async () => {
    const rt = decifraCredenziale(mia.googleRefreshCifrato);
    if (!rt || String(rt).startsWith('ENC1:')) return { ok: false, errore: 'Non riesco a leggere l\'accesso Google salvato: ricollega la casella.' };
    const n = await mailGoogle.aggiornaToken({ clientId: cred.clientId, clientSecret: cred.clientSecret, refreshToken: rt, base });
    if (n.ok) accessoGoogleMemoria.set(operatore, { accessToken: n.accessToken, scade: n.scade });
    return n;
  };
  if (!acc || acc.scade < Date.now()) { const n = await rinnova(); if (!n.ok) return n; acc = accessoGoogleMemoria.get(operatore); }
  let esito = await mailGoogle.inviaConApi({ accessToken: acc.accessToken, utente: mia.utente, nome: mia.nome, a: dati.a, cc: dati.cc, bcc: dati.bcc, oggetto: dati.oggetto, corpo: dati.corpo, base });
  if (!esito.ok && esito.scaduto) { const n = await rinnova(); if (!n.ok) return n; esito = await mailGoogle.inviaConApi({ accessToken: accessoGoogleMemoria.get(operatore).accessToken, utente: mia.utente, nome: mia.nome, a: dati.a, cc: dati.cc, bcc: dati.bcc, oggetto: dati.oggetto, corpo: dati.corpo, base }); }
  return esito;
}
const FILE_MAIL_REGISTRO = path.join(CARTELLA_DATI, 'mail-inviate.json'); // registro degli invii (ultimi 2000): chi, quando, a chi, esito
const MAIL_MAX_DESTINATARI = 10, MAIL_MAX_ORARIO = 15, MAIL_FINESTRA_DUPLICATI_MS = 10 * 60 * 1000;
const mailRecenti = [];   // { chi, quando, hash } in memoria, per duplicati e limite orario
function leggiRegistroMail() { try { const r = JSON.parse(fs.readFileSync(FILE_MAIL_REGISTRO, 'utf8')); return Array.isArray(r) ? r : []; } catch (err) { return []; } }
function registraMailInviata(voce) {
  try { const r = leggiRegistroMail(); r.push(voce); fs.writeFileSync(FILE_MAIL_REGISTRO, JSON.stringify(r.slice(-2000), null, 1), 'utf8'); } catch (err) { /* il registro non deve mai bloccare un invio */ }
}
function hashMail(dati) { return crypto.createHash('sha256').update([dati.a, dati.cc, dati.bcc, dati.oggetto, dati.corpo].map(x => String(x || '').trim().toLowerCase()).join('\u0001')).digest('hex'); }
/* Secondo controllo, lato server: vale anche se qualcuno chiama l'endpoint senza passare dalla finestra di conferma. Ritorna un messaggio d'errore o null. */
function controlloServerMail(dati, operatore, mittente) {
  if (dati.confermato !== true) return 'Invio non confermato: la mail parte solo dopo la conferma nella finestra di controllo di Studiofy.';
  const dest = String(dati.a || '').split(/[;,]/).map(x => x.trim()).filter(Boolean), cc = String(dati.cc || '').split(/[;,]/).map(x => x.trim()).filter(Boolean), bcc = String(dati.bcc || '').split(/[;,]/).map(x => x.trim()).filter(Boolean);
  if (dest.length + cc.length + bcc.length > MAIL_MAX_DESTINATARI) return 'Troppi destinatari (massimo ' + MAIL_MAX_DESTINATARI + ' per mail): se devi scrivere a più persone invia mail separate.';
  const oggetto = String(dati.oggetto || '').trim(), corpo = String(dati.corpo || '').trim();
  if (oggetto.length > 200) return 'Oggetto troppo lungo.';
  if (!corpo) return 'Il testo della mail è vuoto.';
  if (corpo.length > 20000) return 'Il testo della mail è troppo lungo.';
  if (/\{\{|\}\}|\bundefined\b|\bNaN\b|\bnull\b|\[object /i.test(oggetto + '\n' + corpo)) return 'Il testo contiene segnaposto non compilati (es. «undefined», «{{...}}»): controlla prima di inviare.';
  if (dati.tipo === 'prova') {
    const tutti = dest.concat(cc, bcc);
    if (tutti.length !== 1 || tutti[0].toLowerCase() !== String(mittente || '').toLowerCase()) return 'La mail di prova può essere inviata solo al tuo stesso indirizzo.';
    return null;
  }
  const ora = Date.now();
  while (mailRecenti.length && ora - mailRecenti[0].quando > 60 * 60 * 1000) mailRecenti.shift();
  if (mailRecenti.filter(m => m.chi === operatore).length >= MAIL_MAX_ORARIO) return 'Troppe mail inviate in un\'ora (' + MAIL_MAX_ORARIO + '): per sicurezza Studiofy si ferma. Riprova più tardi.';
  const h = hashMail(dati);
  const dup = mailRecenti.find(m => m.hash === h && ora - m.quando < MAIL_FINESTRA_DUPLICATI_MS);
  if (dup) { const d = new Date(dup.quando); return 'Questa stessa mail è già stata inviata alle ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ': non la rispedisco per evitare un doppio invio.'; }
  return null;
}
const FILE_MAIL_OPERATORI = path.join(CARTELLA_DATI, 'mail-operatori.json'); // nome operatore -> { utente, nome, passwordCifrata }
function leggiMailOperatori() {
  try { const c = JSON.parse(fs.readFileSync(FILE_MAIL_OPERATORI, 'utf8')); return (c && typeof c === 'object') ? c : {}; } catch (err) { return {}; }
}
function scriviMailOperatori(c) { fs.writeFileSync(FILE_MAIL_OPERATORI, JSON.stringify(c, null, 2), 'utf8'); }
const FILE_RESPONSABILI_PASSWORD = path.join(CARTELLA_DATI, 'responsabili-password.json');
function leggiResponsabiliPassword() {
  try {
    const raw = fs.readFileSync(FILE_RESPONSABILI_PASSWORD, 'utf8');
    const cfg = JSON.parse(raw);
    return (cfg && typeof cfg === 'object') ? cfg : {};
  } catch (err) {
    return {};
  }
}
function scriviResponsabiliPassword(cfg) {
  fs.writeFileSync(FILE_RESPONSABILI_PASSWORD, JSON.stringify(cfg, null, 2), 'utf8');
}
// Le sessioni esclusive dei referenti con password sopravvivono al riavvio del server: prima erano solo in memoria,
// quindi a ogni avvio di Studiofy il token salvato nel browser risultava "sconosciuto" e compariva l'avviso
// "sessione terminata, ripresa da un altro dispositivo" anche senza nessun altro dispositivo (Matteo: "lo fa ogni volta che entro").
// Si salva solo token+dispositivo (cambiano solo al login), mai ad ogni heartbeat.
const FILE_SESSIONI_ESCLUSIVE = path.join(CARTELLA_DATI, 'sessioni-esclusive.json');
function salvaSessioniEsclusive() {
  try {
    const out = {};
    for (const [nome, s] of sessioneAttivaPerNome) out[nome] = { token: s.token, deviceId: s.deviceId };
    fs.writeFileSync(FILE_SESSIONI_ESCLUSIVE, JSON.stringify(out), 'utf8');
  } catch (err) { /* non bloccante: al peggio si reinserisce la password dopo il riavvio */ }
}
(function caricaSessioniEsclusive() {
  try {
    const c = JSON.parse(fs.readFileSync(FILE_SESSIONI_ESCLUSIVE, 'utf8'));
    const pw = leggiResponsabiliPassword();
    for (const nome of Object.keys(c || {})) {
      if (pw[nome] && c[nome] && c[nome].token) sessioneAttivaPerNome.set(nome, { token: c[nome].token, deviceId: c[nome].deviceId || null, ultimoHeartbeat: 0 });
    }
  } catch (err) { /* nessun file: nessuna sessione da ripristinare */ }
})();

// Task #173 (Matteo: "vorrei che all'avvio di studiofy sia portale clienti che porta collaboratori
// si attivassero via ngrok [...] non che siano sempre attivi ma che ad ogni avvio si avviino anche
// loro e che poi siano correttamente gestibili dalle impostazioni"): ngrokAutoavvio decide se
// avviaNgrokAutomaticoSeConfigurato() (vedi più sotto) lancia ngrok da solo ad ogni avvio del
// server. Default true quando il file non esiste ancora/non ha il campo (installazione esistente
// che si aggiorna a questa versione): è il comportamento che Matteo ha chiesto diventi lo
// standard, non un'opzione da accendere a mano.
//
// Task #199 (fix "ngrok non funziona"): fino a qui ngrokAutoavvio era un oggetto {clienti, team} -
// una porta/tunnel ciascuno. Con l'unione delle due porte in una sola (vedi commento sopra
// PORTA_ESTERNA) serve un solo interruttore. Il campo "clienti" nel file resta letto SOLO per
// MIGRARE in automatico le installazioni esistenti (come quella di Matteo) senza perdere la loro
// preferenza: se anche solo una delle due vecchie porte aveva l'auto-avvio attivo, lo resta
// anche nella versione unificata (comportamento più permissivo = quello che l'utente già aveva
// scelto per almeno una delle due). Il campo "clienti" sotto utente/password non serve più (la
// porta clienti non ha mai avuto credenziali proprie) ma resta ignorato senza errori se letto da
// un file vecchio, non viene più riscritto da scriviConfigAccessoEsterno in poi.
function leggiConfigAccessoEsterno() {
  try {
    const raw = fs.readFileSync(FILE_ACCESSO_ESTERNO, 'utf8');
    const cfg = JSON.parse(raw);
    const auto = cfg.ngrokAutoavvio;
    const ngrokAutoavvio = (auto && typeof auto === 'object')
      ? (auto.clienti !== false || auto.team !== false) // formato vecchio {clienti,team}: migra a true se almeno una era true
      : (auto !== false); // formato nuovo (booleano) o campo assente: default true
    return {
      team: { utente: (cfg.team && cfg.team.utente) || '', password: (cfg.team && cfg.team.password) || '' },
      ngrokAutoavvio,
    };
  } catch (err) {
    return { team: { utente: '', password: '' }, ngrokAutoavvio: true };
  }
}
function scriviConfigAccessoEsterno(cfg) {
  fs.writeFileSync(FILE_ACCESSO_ESTERNO, JSON.stringify(cfg, null, 2), 'utf8');
}

// Rate limiting semplice in memoria: finestra scorrevole di 60 secondi, per IP + per porta
// (così un IP che spam-a la porta clienti non blocca anche quella del team). Pensato per
// scoraggiare bot/scanner automatici su ngrok, non per un traffico legittimo dello studio.
const RATE_LIMIT_FINESTRA_MS = 60 * 1000;
const RATE_LIMIT_MAX_RICHIESTE = 120;
const rateLimitContatori = new Map(); // "porta:ip" -> [timestamps]
function rateLimitOk(porta, ip) {
  const chiave = porta + ':' + ip;
  const ora = Date.now();
  let lista = rateLimitContatori.get(chiave) || [];
  lista = lista.filter((t) => ora - t < RATE_LIMIT_FINESTRA_MS);
  if (lista.length >= RATE_LIMIT_MAX_RICHIESTE) {
    rateLimitContatori.set(chiave, lista);
    return false;
  }
  lista.push(ora);
  rateLimitContatori.set(chiave, lista);
  return true;
}
// pulizia periodica per non far crescere la Map all'infinito con IP che non tornano più
setInterval(() => {
  const ora = Date.now();
  for (const [chiave, lista] of rateLimitContatori) {
    const filtrata = lista.filter((t) => ora - t < RATE_LIMIT_FINESTRA_MS);
    if (filtrata.length === 0) rateLimitContatori.delete(chiave);
    else rateLimitContatori.set(chiave, filtrata);
  }
}, RATE_LIMIT_FINESTRA_MS).unref();
// Stessa pulizia periodica per le sessioni esclusive dei referenti (vedi sessioneAttivaPerNome più
// sopra): senza questa, una sessione scaduta (nessun heartbeat da più di SESSIONE_ESCLUSIVA_TTL_MS)
// resterebbe comunque in memoria finché non si sovrascrive lo stesso nome - non è un leak concreto
// (la mappa ha al più un numero di chiavi pari ai referenti configurati) ma è coerente con
// rateLimitContatori tenerla ripulita lo stesso.
// (nessuna pulizia periodica: le sessioni esclusive restano valide finche il server resta acceso, vedi sessioneEsclusivaValida)

function autenticazioneBasicOk(req, tipo) {
  const cfg = leggiConfigAccessoEsterno()[tipo];
  if (!cfg || !cfg.utente || !cfg.password) return false; // non configurato = accesso esterno disattivato di fatto
  const header = req.headers['authorization'] || '';
  if (!header.startsWith('Basic ')) return false;
  try {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const idx = decoded.indexOf(':');
    if (idx < 0) return false;
    const utente = decoded.slice(0, idx);
    const password = decoded.slice(idx + 1);
    // confronto a tempo costante per evitare timing attack banali
    const a = Buffer.from(utente + ':' + password);
    const b = Buffer.from(cfg.utente + ':' + cfg.password);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch (err) {
    return false;
  }
}

function chiediBasicAuth(res, realm) {
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="' + realm + '"', 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Accesso non autorizzato.');
}

// Task #199: le due porte/server separati sono diventati UNO solo (vedi commento sopra
// PORTA_ESTERNA per il perché). La distinzione clienti/collaboratori non è più per PORTA, ma per
// PERCORSO: i percorsi del portale clienti restano aperti senza login condiviso (protezione per
// singolo cliente, token nel link + eventuale password sua propria - vedi
// costruisciVistaPortaleClienteEsterna/portalePassword in gestionale.htm), QUALSIASI altro percorso
// (compreso "/") richiede il login Basic Auth dello studio per l'accesso completo da collaboratore.
function creaServerEsterno() {
  return http.createServer((req, res) => {
    const ip = (req.socket && req.socket.remoteAddress) || 'sconosciuto';
    if (!rateLimitOk(PORTA_ESTERNA, ip)) {
      res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' });
      res.end('Troppe richieste. Riprova tra un minuto.');
      return;
    }
    const url = req.url.split('?')[0];
    const percorsoPortale = percorsoPortaleLibero(url);
    if (percorsoPortale) {
      gestisciRichiesta(req, res); // portale cliente: sempre aperto, nessun login condiviso
      return;
    }
    // Qualsiasi altro percorso, "/" compreso: accesso completo come se si fosse in studio, serve il
    // login del collaboratore. Se non configurato (utente/password vuoti) autenticazioneBasicOk
    // restituisce sempre false: l'accesso resta di fatto disattivato, senza bisogno di un listener
    // separato da aprire/chiudere come prima.
    // SICUREZZA (controllo generale 2026-12-03): blocco dopo 5 password sbagliate, come per il login in rete
    // locale. Dietro ngrok tutte le richieste arrivano da 127.0.0.1, quindi l'IP vero è l'ULTIMO valore di
    // X-Forwarded-For (quello aggiunto da ngrok; i valori prima possono essere inventati da chi chiama).
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
    const chiaveLogin = 'esterno:' + (xff.length ? xff[xff.length - 1] : ip);
    const blocco = tentativiLoginBloccati(chiaveLogin);
    if (blocco) {
      res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': String(Math.ceil(blocco / 1000)) });
      res.end('Troppi tentativi errati. Riprova tra ' + Math.ceil(blocco / 60000) + ' minuti.');
      return;
    }
    if (!autenticazioneBasicOk(req, 'team')) {
      if (req.headers['authorization']) {
        registraErroreLogin(chiaveLogin);
        if (tentativiLoginBloccati(chiaveLogin)) scriviLog('Accesso esterno: 5 password errate da ' + chiaveLogin.slice(8) + ', bloccato per 5 minuti.');
      }
      chiediBasicAuth(res, 'Accesso Studiofy');
      return;
    }
    gestisciRichiesta(req, res);
  });
}

const serverEsterno = creaServerEsterno();

function avviaServerEsterniSeConfigurati() {
  // Si avvia SEMPRE: il portale clienti non ha mai avuto bisogno di credenziali salvate per
  // essere raggiungibile, e ora che condivide la porta con l'accesso collaboratori non c'è più un
  // secondo listener da aprire solo se configurato - l'accesso completo resta comunque bloccato
  // dal login finché utente/password non sono impostati (vedi creaServerEsterno sopra).
  if (!serverEsterno.listening) {
    serverEsterno.listen(PORTA_ESTERNA, '0.0.0.0', () => {
      console.log('  Accesso esterno (portale clienti + collaboratori) attivo su porta ' + PORTA_ESTERNA + ' (collega ngrok a questa porta).');
    });
  }
}

/* Task #173 (Matteo: "vorrei che all'avvio di studiofy [...] si attivasse via ngrok [...] non che
   sia sempre attiva ma che ad ogni avvio si avvii anche lei"): chiamata DOPO
   avviaServerEsterniSeConfigurati() qui sopra, così la porta locale è già in ascolto quando ngrok
   (che impiega comunque un paio di secondi a esporre il tunnel) comincia a collegarsi. Non blocca
   né rallenta l'avvio del server: ngrok parte come processo staccato (vedi avviaNgrok), qui si
   aspetta solo l'esito per loggarlo.

   Task #199 (fix "ngrok non funziona"): un solo tunnel ora, non più due - niente più rischio che
   i due finiscano in conflitto sull'unico dominio pubblico del piano ngrok gratuito (vedi
   commento sopra PORTA_ESTERNA). L'esito finisce anche in scriviLog(), non solo in console.log:
   Studiofy.exe di norma gira senza finestra nera (vedi "Avvia Studiofy (senza finestra nera).vbs"),
   quindi quel console.log non lo vede nessuno - prima un fallimento era completamente invisibile,
   ora resta sempre una traccia in logs/studiofy.log da controllare. */
function avviaNgrokAutomaticoSeConfigurato() {
  const cfg = leggiConfigAccessoEsterno();
  if (!cfg.ngrokAutoavvio) return;
  avviaNgrok(PORTA_ESTERNA).then((r) => {
    const messaggio = r.ok ? 'ngrok (auto-avvio) avviato per la porta ' + PORTA_ESTERNA + '.' : 'ngrok (auto-avvio) NON avviato: ' + r.errore;
    console.log('  ' + messaggio);
    scriviLog(messaggio);
  });
}

// ---------------------------------------------------------------------------
// Avvio + banner con gli indirizzi da comunicare allo studio
// ---------------------------------------------------------------------------
function indirizziRete() {
  const interfacce = os.networkInterfaces();
  const indirizzi = [];
  Object.values(interfacce).forEach((lista) => {
    (lista || []).forEach((info) => {
      if (info.family === 'IPv4' && !info.internal) indirizzi.push(info.address);
    });
  });
  return indirizzi;
}

// Apre il browser predefinito sul PC che fa da server, cosi' avviare il server "sembra" aprire
// un'applicazione vera e propria invece di lasciare solo una finestra di terminale nera.
// Su Windows prova prima ad aprire Edge in "modalita' app" (--app): niente barra degli
// indirizzi ne' schede, quindi la finestra sembra un programma vero (tipo Claude Desktop)
// invece di un tab di un browser qualsiasi. Se Edge non e' disponibile ripiega sul browser
// predefinito normale. Va in errore in silenzio se non e' possibile aprire nulla (es. server
// senza interfaccia grafica): non e' un problema bloccante, il server funziona comunque.
function apriBrowser(url) {
  function browserNormale() {
    const comando = process.platform === 'win32' ? `start "" "${url}"`
      : process.platform === 'darwin' ? `open "${url}"`
      : `xdg-open "${url}"`;
    exec(comando, (err) => { if (err) console.log('  (non sono riuscito ad aprire il browser automaticamente: aprilo tu su ' + url + ')'); });
  }
  if (process.platform === 'win32') {
    exec(`start "" msedge --app="${url}" --window-size=1360,860`, (err) => { if (err) browserNormale(); });
    return;
  }
  browserNormale();
}

// Genera/aggiorna il file che Sabrina (o chiunque altro in studio) deve aprire per collegarsi:
// un doppio click apre il browser e prova a collegarsi da solo al server su questo PC. Se il
// server non e' acceso in quel momento, lo dice chiaramente invece di mostrare un errore tecnico.
// Va rigenerato/riinviato a chi lo usa ogni volta che cambia l'indirizzo di rete di questo PC
// (capita raramente, di solito solo cambiando rete WiFi).
function scriviLauncherCollegamento(hostname, indirizzi) {
  const candidati = [];
  if (hostname) candidati.push(`http://${hostname}:${PORTA}/`);
  indirizzi.forEach((ip) => candidati.push(`http://${ip}:${PORTA}/`));
  const listaJson = JSON.stringify(candidati);
  const html = `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<title>Apertura Gestionale Studio...</title>
<style>
  body{font-family:-apple-system,"Segoe UI",Arial,sans-serif;background:#F3F7FD;color:#001D3D;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;}
  .box{background:#fff;border-radius:14px;padding:32px 36px;max-width:440px;box-shadow:0 6px 20px rgba(0,29,61,.10);text-align:center;}
  h1{font-size:18px;margin:0 0 10px 0;color:#001D3D;}
  p{font-size:14px;line-height:1.5;color:#444;margin:0 0 6px 0;}
  .stato{font-size:13px;color:#6B7385;margin-top:14px;}
  .errore{background:#FBE2E1;color:#B3261E;border-radius:8px;padding:12px 14px;font-size:13.5px;margin-top:16px;text-align:left;line-height:1.5;}
  button{margin-top:16px;padding:9px 18px;border-radius:8px;border:1px solid #0D4C87;background:#0D4C87;color:#fff;font-size:13.5px;font-weight:600;cursor:pointer;}
  button:hover{background:#001D3D;}
  .spinner{width:26px;height:26px;border:3px solid #E4E8F0;border-top-color:#0D4C87;border-radius:50%;margin:0 auto 14px auto;animation:sp .7s linear infinite;}
  @keyframes sp{to{transform:rotate(360deg);}}
</style>
</head>
<body>
<div class="box">
  <div class="spinner" id="spinner"></div>
  <h1 id="titolo">Apertura Gestionale Studio...</h1>
  <p id="sotto">Mi sto collegando al PC dello studio.</p>
  <div id="erroreBox"></div>
</div>
<script>
const candidati = ${listaJson};
const titolo = document.getElementById('titolo');
const sotto = document.getElementById('sotto');
const spinner = document.getElementById('spinner');
const erroreBox = document.getElementById('erroreBox');

async function provaCollegamento() {
  spinner.style.display = '';
  titolo.textContent = 'Apertura Gestionale Studio...';
  sotto.textContent = 'Mi sto collegando al PC dello studio.';
  erroreBox.innerHTML = '';
  for (const url of candidati) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      await fetch(url + 'api/versione', { signal: controller.signal, mode: 'no-cors' });
      clearTimeout(timer);
      window.location.href = url; return; // risposta "opaca": basta sapere che il server risponde
    } catch (e) { /* provo il prossimo indirizzo */ }
  }
  spinner.style.display = 'none';
  titolo.textContent = 'Gestionale non raggiungibile';
  sotto.textContent = '';
  erroreBox.innerHTML = '<div class="errore">Il gestionale non risulta avviato sul PC dello studio in questo momento.<br><br>Chiedi a chi lo gestisce di aprire "Avvia Gestionale" su quel PC, poi premi Riprova.</div><button onclick="provaCollegamento()">Riprova</button>';
}
provaCollegamento();
</script>
</body>
</html>
`;
  try {
    fs.writeFileSync(FILE_LAUNCHER_COLLEGA, html, 'utf8');
    return true;
  } catch (err) {
    console.log('  (non sono riuscito a creare il file di collegamento per gli altri PC: ' + err.message + ')');
    return false;
  }
}

server.listen(PORTA, '0.0.0.0', () => {
  const indirizzi = indirizziRete();
  const hostname = os.hostname();
  const launcherCreato = scriviLauncherCollegamento(hostname, indirizzi);
  SOFFICE_PATH = trovaSoffice();

  // Snapshot di sicurezza a ogni avvio: questo server non resta sempre acceso, quindi se il PC
  // si accende più tardi delle 8/12/16 di oggi quell'orario fisso non scatterebbe mai da solo.
  eseguiBackup('avvio del server');

  avviaServerEsterniSeConfigurati();
  avviaNgrokAutomaticoSeConfigurato();

  console.log('');
  console.log('============================================================');
  console.log('  GESTIONALE STUDIO - server locale avviato');
  console.log('============================================================');
  console.log('');
  console.log('  Su QUESTO PC si sta aprendo il browser automaticamente.');
  console.log('  Se non si apre da solo, vai su: http://localhost:' + PORTA);
  console.log('');
  if (indirizzi.length) {
    console.log('  Dagli ALTRI PC dello studio (stessa rete WiFi/LAN) si puo\' aprire:');
    console.log('    http://' + hostname + ':' + PORTA + '   (consigliato: piu\' stabile)');
    indirizzi.forEach((ip) => console.log('    http://' + ip + ':' + PORTA));
  } else {
    console.log('  Non ho trovato un indirizzo di rete locale: se sei collegato');
    console.log('  al WiFi/cavo di rete dello studio, controlla la connessione.');
  }
  console.log('');
  if (launcherCreato) {
    console.log('  Ho creato/aggiornato il file:');
    console.log('    "Apri Gestionale (rete studio).html"');
    console.log('  nella stessa cartella. Mandalo UNA VOLTA a chi deve collegarsi da un');
    console.log('  altro PC (email, chat, chiavetta): a ogni doppio click si collega da');
    console.log('  solo, e se il server non e\' acceso lo dice chiaramente.');
    console.log('  Se in futuro cambia la rete WiFi di questo PC, rimandaglielo aggiornato.');
    console.log('');
  }
  console.log('  Nota: la PRIMA volta Windows potrebbe chiedere il permesso al');
  console.log('  firewall per Node.js sulla rete privata: scegli "Consenti l\'accesso".');
  console.log('  Senza quel permesso gli altri PC non riescono a collegarsi.');
  console.log('');
  console.log('  Dati condivisi salvati in: ' + FILE_DATI);
  console.log('');
  console.log('  Backup automatici (8:00/12:00/16:00 + a ogni avvio, storico 30 giorni) in: ' + CARTELLA_BACKUP);
  console.log('');
  if (JSDOM) {
    console.log('  Portale cliente esterno: ATTIVO. Da "Scheda cliente" puoi attivare/copiare il');
    console.log('  link di accesso per ogni cliente (/portale/...).');
  } else {
    console.log('  Portale cliente esterno: NON attivo (manca la libreria "jsdom" - vedi le');
    console.log('  istruzioni in cima a questo file: "npm install jsdom" poi riavvia).');
  }
  console.log('');
  if (SOFFICE_PATH) {
    console.log('  Strumenti > Convertitore Word/PDF/PDF-A: ATTIVO (' + SOFFICE_PATH + ').');
  } else {
    console.log('  Strumenti > Convertitore Word/PDF: NON attivo (LibreOffice non trovato su');
    console.log('  questo PC). Installalo gratis da libreoffice.org poi riavvia il server.');
  }
  console.log('');
  console.log('  Lascia questa finestra APERTA: se la chiudi, il server si');
  console.log('  spegne e la condivisione tra postazioni si interrompe (i');
  console.log('  dati restano comunque salvati nel file sopra).');
  console.log('');
  console.log('  Per fermare il server: chiudi questa finestra, oppure premi');
  console.log('  Ctrl+C qui dentro.');
  console.log('============================================================');
  console.log('');
  scriviLog('Server avviato correttamente sulla porta ' + PORTA + '.');

  // L'app desktop Electron (Studiofy.exe) apre già la sua finestra: imposta questa variabile
  // prima di avviare il server per evitare che se ne apra anche una seconda col browser.
  if (!process.env.STUDIOFY_SKIP_AUTOOPEN) apriBrowser('http://localhost:' + PORTA + '/');
  avviaMcpHttp();
});

/* Server MCP via HTTP per ChatGPT, Gemini e altre IA (mcp-server/server-http.js, porta 8423, solo
   su questo PC). Si avvia da solo se Node e le dipendenze di mcp-server sono presenti; se manca
   qualcosa non succede nulla e le IA via URL restano semplicemente spente (Claude Desktop non
   dipende da questo). */
const PORTA_MCP_HTTP = 8423;
const FILE_TOKEN_IA = path.join(CARTELLA_MCP_SERVER, 'token-ia.txt');
function avviaMcpHttp() {
  try {
    if (!fs.existsSync(path.join(CARTELLA_MCP_SERVER, 'node_modules')) || !fs.existsSync(path.join(CARTELLA_MCP_SERVER, 'server-http.js'))) return;
    const eseguibile = È_SEA ? 'node' : process.execPath;
    const figlio = spawn(eseguibile, [path.join(CARTELLA_MCP_SERVER, 'server-http.js')], {
      cwd: CARTELLA_MCP_SERVER, detached: true, stdio: 'ignore', windowsHide: true,
      env: Object.assign({}, process.env, { GESTIONALE_SERVER_URL: 'http://localhost:' + PORTA, STUDIOFY_MCP_HTTP_PORT: String(PORTA_MCP_HTTP) })
    });
    figlio.on('error', (e) => scriviLog('MCP HTTP non avviato: ' + e.message));
    figlio.unref();
  } catch (err) { scriviLog('MCP HTTP non avviato: ' + err.message); }
}
function statoMcpHttp(callback) {
  const r = http.get({ host: '127.0.0.1', port: PORTA_MCP_HTTP, path: '/salute', timeout: 1500 }, (resp) => { resp.resume(); callback(resp.statusCode === 200); });
  r.on('timeout', () => r.destroy(new Error('timeout')));
  r.on('error', () => callback(false));
}

server.on('error', (err) => {
  scriviLog('ERRORE AVVIO SERVER: ' + (err && err.stack ? err.stack : err));
  if (err.code === 'EADDRINUSE') {
    console.error('');
    console.error('ERRORE: la porta ' + PORTA + ' e\' gia\' occupata (forse il server e\' gia\' acceso in un\'altra finestra?).');
    console.error('Chiudi l\'altra finestra del server, oppure chiudi e riprova.');
    console.error('');
  } else {
    console.error('ERRORE avviando il server:', err.message);
  }
  process.exit(1);
});
