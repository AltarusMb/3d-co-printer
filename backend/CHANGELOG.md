# Novità dell'app

Registro delle modifiche di Spoolcrew. La versione più recente è in alto.
Si consulta anche dall'app: Home → in fondo, "Novità".

## 1.7.0 — 30 dicembre 2026

### Modificato
- **Nuova grafica, con i colori del logo Spoolcrew.** Fondo più chiaro, schede bianche, pulsanti arrotondati, titoli più leggibili,
  menu chiaro. Il verde acqua indica le scelte attive e i link; l'arancio resta per i pulsanti principali. Il tema scuro segue
  lo stesso stile. Pagine, pulsanti e dati sono dove erano.
- **Il logo Spoolcrew nell'app**: nella pagina di ingresso, nel menu del computer e in fondo alle pagine, accanto alla versione.
  Il nome del gruppo e l'immagine di copertina restano al loro posto.
- Un gruppo senza immagine di copertina vede il logo grande al posto dello sfondo neutro (Impostazioni → Aspetto per mettere
  la propria immagine).

## 1.6.0 — 30 dicembre 2026

### Modificato
- **Il progetto si chiama Spoolcrew.** Icona nuova: una bobina con tre persone al posto del filo. Sotto l'icona del telefono e
  nella scheda del browser si legge "Spoolcrew". Il nome del gruppo dentro l'app, la copertina, i dati e i conti non cambiano.
- Sul telefono l'icona può aggiornarsi dopo qualche giorno. Se resta quella vecchia, togli l'app dalla schermata Home e
  aggiungila di nuovo: i dati stanno sul server.

### Da sapere
- Chi ha installato l'app dall'immagine pubblica deve cambiare la riga `image:` del compose in
  `ghcr.io/spoolcrew/spoolcrew`: il vecchio indirizzo non riceve più aggiornamenti. La cartella `dati` resta la stessa.

## 1.5.0 — 29 dicembre 2026

### Aggiunto
- **L'app anche in inglese.** La lingua è quella del telefono o del computer: chi ce l'ha in italiano non vede cambiamenti,
  con qualsiasi altra lingua si vede l'inglese. Si cambia da Impostazioni → Il tuo account, o dalla pagina di ingresso, e vale
  solo per quel dispositivo.
- In inglese cambiano anche i formati (€7.29, "29 Dec"), gli errori, l'Excel dei conti e il resoconto del mese. I numeri sono
  gli stessi. Titoli, note e nomi scritti dai soci restano come sono.

### Corretto
- Primo avvio di un gruppo nuovo: il campo per il nome degli altri soci era schiacciato da quello del colore.
- Visualizzatore 3D: trascinando a destra o a sinistra il modello girava al contrario; ora segue il dito.
- Visualizzatore 3D sul computer: a destra restava la barra di scorrimento della pagina sotto.

## 1.4.0 — 29 dicembre 2026

### Aggiunto
- **Vedi in 3D**: nella pagina di una stampa, accanto a "Scarica", i file .3mf si guardano in 3D. Un dito ruota, due dita
  spostano e ingrandiscono, doppio tocco per tornare alla vista iniziale; sul computer mouse e rotella (tasto destro per
  spostare). Il tasto Indietro chiude il modello, non la pagina.
- Funziona anche con le stampe già in archivio: dai file .gcode.3mf il pezzo si ricostruisce dal percorso dell'ugello, con i
  colori dei filamenti e le misure. Un cursore mostra la stampa **strato per strato**, con l'interno; supporti e torre di
  spurgo si accendono a parte.
- Dai progetti .3mf (anche non di Bambu Studio) si vede la forma originale: scelta del piatto, elenco dei pezzi da
  mostrare o nascondere.
- **Apri un file 3D** (Archivio): guarda un .3mf del telefono o del computer senza caricarlo: il file non lascia il dispositivo.

### Modificato
- Pagina di una stampa, sul telefono: i pulsanti di un file stanno sotto il nome, che si legge per intero.

### Corretto
- Un .3mf senza anteprima dentro mostrava un'immagine rotta: ora c'è la sigla "3MF".
- Estratto conto: le stampe dello stesso giorno sono in ordine di ora.
- Registra stampa: toccando uno a uno tutti i nomi si accende "Tutti (comune)".
- Impostazioni → Regole: i decimali si leggono con la virgola (0,30).
- Archivio sul computer con la finestra stretta: la colonna Costo non copre più i Grammi (si nascondono Voto e Durata).
- **Conti, solo per chi usa la regola "L'acquisto si divide subito in parti uguali"**: una stampa comune faceva ripagare il
  filamento già diviso all'acquisto. Con quella regola i saldi cambiano; con "Chi la usa rimborsa a grammi" restano uguali.

### Da sapere
- Non si vedono i colori dipinti a pennello e i fori fatti con "parti negative": quando succede l'app lo scrive.
- Serve un browser aggiornato.

## 1.3.0 — 28 dicembre 2026

### Aggiunto
- **Chi la paga**: in Registra stampa si toccano i nomi dei soci tra cui dividere la stampa. Uno solo: è sua, come prima.
  Alcuni (per esempio un regalo fatto in due): filamento e corrente si dividono in parti uguali tra loro. **Tutti**: è la
  stampa comune di prima. Vale anche per bozze, .3mf, Ristampa e per correggere una stampa già registrata.
- Una stampa divisa si riconosce ovunque ("Anna + Bruno"): Home, Archivio (anche filtrando per socio), Conti, resoconto
  del mese ed Excel. Nelle Statistiche e nelle spese "in base all'uso" le ore contano a ciascuno per la sua parte.

### Modificato
- "È un regalo o è per altri" è una casella a parte: si può indicare anche per una stampa divisa o comune.
- "Chi l'ha lanciata" compare quando la stampa è divisa: chi la lancia può non essere tra chi la paga.
- Nell'Excel dei conti la colonna "Per tutti" del foglio Stampe diventa "Divisa tra".

## 1.2.0 — 21 dicembre 2026

### Aggiunto
- **Secondo AMS** (Impostazioni → Posizioni della stampante, gestore e amministratore): **+ Aggiungi AMS** crea un
  gruppo con quattro posizioni (B1–B4, come le chiama Bambu Studio). Nel Magazzino e nella Home le posizioni in
  stampante sono divise per gruppo: AMS 1, AMS 2, Esterno.
- **Posizioni montate / smontate**: una posizione o un AMS intero si smonta (per esempio il supporto esterno, che con il
  Filament Track Switch non si può usare, o un AMS in assistenza) e si rimonta com'era, con lo stesso nome. Se dentro
  c'è una bobina l'app chiede conferma e la rimette in magazzino con il suo spool.
- **Ugelli**: leggendo un .3mf l'app compila "Quale ugello" (sinistro, destro o entrambi); in Statistiche → La macchina
  ci sono ore e stampe per ugello.

### Modificato
- Leggendo un .3mf, per ogni colore l'app propone prima le bobine montate in stampante, poi quelle in magazzino.
- Ogni posizione ha un gruppo, che si cambia insieme al nome ("Modifica").

### Corretto
- Archivio sul computer: la colonna Costo non è più tagliata.

## 1.1.2 — 15 dicembre 2026

### Dietro le quinte
- Tutte le librerie del server sono scritte con la versione esatta, anche quelle che arrivano insieme alle
  principali: ogni installazione usa le stesse, e gli avvisi di sicurezza di GitHub le controllano tutte.
- Nell'app non cambia niente.

## 1.1.1 — 2 dicembre 2026

### Corretto
- **Resoconto del mese in PDF dal computer**: la stampa usciva vuota (solo "Caricamento…"), perché il foglio, più
  stretto dello schermo, faceva ridisegnare la pagina come su un telefono proprio mentre si stampava. Ora il PDF
  contiene tutto il resoconto, con i margini di pagina.

## 1.1.0 — 27 novembre 2026

### Aggiunto
- **Chiusura dei conti** (Conti → Chiusura dei conti, per l'amministratore): i saldi di un giorno diventano un
  punto fermo. Stampe, spese e pagamenti di prima non si cambiano più nei numeri (note, voto e foto sì); le spese
  "in base all'uso" comprate dopo si dividono con le ore stampate dopo la chiusura. L'ultima chiusura si può
  riaprire.
- **Paga** (Conti → Per pareggiare): importo, causale da copiare e il modo in cui chi riceve preferisce essere
  pagato; poi "Ho pagato" registra il pagamento da confermare.
- **Come pagarmi** (Impostazioni → Il tuo account): IBAN, PayPal, Satispay o altro, visibile agli altri soci quando
  devono pagarti.
- **Scarica Excel** (Conti): i conti in un foglio di calcolo con le formule che spiegano ogni cifra (filamento,
  corrente, saldi), anche solo per il periodo scelto.
- **Resoconto del mese** (Conti): una pagina con saldi, stampe, spese, pagamenti ed estratto del mese, da
  stampare o salvare in PDF.
- **"Stampata ✓"** nella Home, per una prenotazione finita senza stampa: apre Registra già compilata con giorno,
  ora, durata, descrizione e bobine della prenotazione.

## 1.0.0 — 26 novembre 2026

Prima versione pubblica, come progetto open source **3d-co-printer** (licenza AGPL-3.0).

### Cosa c'è
- **Conti tra soci**: filamento a grammi e corrente a ore per ogni stampa, spese comuni divise in parti uguali,
  per ore stampate o a carico di uno, bobine pagate da tutto il gruppo, saldo progressivo con i pagamenti minimi
  per pareggiare, estratto conto in parole, regole con la data da cui valgono.
- **Magazzino**: bobine, spool, posizioni della stampante configurabili, grammi rimasti, chi ha comprato cosa.
- **Archivio stampe** con foto, video, file 3D e lettura dei `.gcode.3mf` di Bambu Studio; bozze; stampe per tutti.
- **Prenotazioni** su più giorni, orari vietati, materiali da preparare.
- **Soci**: primo avvio guidato, inviti personali, soci che entrano ed escono senza riscrivere i conti, dispositivi
  collegati.
- **Statistiche**, registro delle modifiche, backup giornaliero, copia dei dati in un clic, tema chiaro e scuro,
  layout per telefono e per computer.

### Modificato
- Un database di prima della 0.10 che non aveva mai salvato le regole riceve ora le regole predefinite (ospita la
  prima persona) e l'aspetto predefinito: nel codice non c'è più niente di un gruppo in particolare.

## Prima della 1.0.0

L'app è nata nel novembre 2026 per un gruppo di tre amici che condividono una stampante, ed è cresciuta per
dodici versioni (0.1–0.12) in un repository privato, usata ogni giorno da loro. La 1.0.0 è la prima versione
pubblica: da qui il registro delle modifiche è completo.
