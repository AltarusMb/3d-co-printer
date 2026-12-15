# Novità dell'app

Registro delle modifiche dell'app Stampante 3D condivisa. La versione più recente è in alto.
Si consulta anche dall'app: Home → in fondo, "Novità".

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
