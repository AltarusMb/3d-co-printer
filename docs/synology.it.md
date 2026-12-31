# Spoolcrew su un NAS Synology

*[Read in English](synology.md) · [Guida generale](installazione.md)*

Tutto dall'interfaccia del NAS (DSM 7.2 o più recente), senza terminale. Serve un modello che abbia
**Container Manager** nel Centro pacchetti. Tempo: una decina di minuti.

## 1. Le cartelle

1. Installa **Container Manager** dal Centro pacchetti. La prima volta crea da solo la cartella condivisa `docker`.
2. Apri **File Station**, entra in `docker` e crea la cartella `spoolcrew`.
3. Dentro `spoolcrew` crea la cartella `dati`. **Creala tu, prima di avviare:** se manca la crea Docker come
   amministratore, e l'app non riesce a scriverci.

## 2. Il progetto

1. Apri **Container Manager → Progetto → Crea**.
2. **Nome progetto:** `spoolcrew`. **Percorso:** premi **Imposta percorso** e scegli la cartella `docker/spoolcrew`.
3. **Origine:** scegli **Creare docker-compose.yml**, e incolla questo nel riquadro che compare:

```yaml
services:
  spoolcrew:
    image: ghcr.io/spoolcrew/spoolcrew:1.7.0
    container_name: spoolcrew
    restart: unless-stopped
    user: "1026:100"
    environment:
      - TZ=Europe/Rome
      - STAMPANTE_COOKIE_SECURE=0
    volumes:
      - ./dati:/dati
    ports:
      - "8080:8000"
    read_only: true
    tmpfs:
      - /tmp
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    mem_limit: 256m
```

4. Avanti. Alla domanda sul portale web (Web Station) lascia tutto spento, poi **Fine**: il NAS scarica l'immagine
   e avvia il container.

Quattro righe che potresti dover cambiare:

- `image:` il numero è la versione. L'ultima è scritta nella [pagina delle versioni](https://github.com/spoolcrew/spoolcrew/releases).
- `TZ=` il tuo fuso orario (date di stampe e prenotazioni).
- `user: "1026:100"` sono l'utente e il gruppo che scrivono in `dati`. `1026` è il primo utente creato sul NAS,
  `100` il gruppo `users`: di solito vanno bene così. Se il container non parte, vedi "Se qualcosa non va".
- `"8080:8000"` il primo numero è la porta sul NAS. Se la 8080 è già usata, scegline un'altra (per esempio `8793:8000`).

## 3. Primo avvio

1. **Container Manager → Container → spoolcrew → scheda Log**: cerca la riga
   `First start code / Codice per il primo avvio: …`. Le righe più recenti sono in alto: il codice è tra le prime
   scritte, quindi verso il fondo. (Nel menu a sinistra, "Registro" è un'altra cosa: l'elenco delle immagini.)
2. Apri nel browser `http://<indirizzo-del-NAS>:8080`, scrivi il codice e compila il modulo: nome del gruppo,
   soci, chi ospita la stampante, valuta. Tu diventi l'amministratore; ogni altro socio riceve un link d'invito
   personale.

## 4. Da fuori casa (HTTPS)

Con `STAMPANTE_COOKIE_SECURE=0` l'app funziona in http, ma solo nella rete di casa: non aprirla così su internet.
Per usarla da fuori serve HTTPS:

- **Cloudflare Tunnel** (nessuna porta aperta sul router): un nome pubblico che punta a `http://<indirizzo-del-NAS>:8080`.
- **Proxy inverso del NAS**: Pannello di controllo → Portale di accesso → Avanzate → Proxy inverso, da un nome
  `https` a `http://localhost:8080`, con un certificato del NAS (Pannello di controllo → Sicurezza → Certificato).

Poi metti `STAMPANTE_COOKIE_SECURE=1` nel compose (vedi il punto 5 per come cambiarlo): da quel momento si entra
solo da HTTPS.

## 5. Aggiornare e tornare indietro

1. **Container Manager → Progetto → spoolcrew → Azione → Arresta**.
2. Scheda **Configurazioni YAML**: cambia il numero nella riga `image:` e premi **Salva**.
3. Alla domanda "Selezionare un'azione dopo aver salvato le modifiche" scegli **Creare e avviare il progetto
   (ricostruire l'immagine)** e premi **OK**: il NAS scarica la versione nuova e riavvia.

Il database si aggiorna da solo all'avvio, dopo una copia di sicurezza. Gli aggiornamenti aggiungono soltanto,
quindi per tornare indietro basta rimettere il numero di prima, allo stesso modo.

## 6. Backup

L'app tiene 14 copie giornaliere del database in `dati/backup`, ma sono sullo stesso disco. Aggiungi la cartella
`docker/spoolcrew` a un'attività di **Hyper Backup** verso un altro disco o un servizio cloud: dentro `dati` ci
sono il database, gli allegati e l'immagine di copertina.

## Se qualcosa non va

- **Il container si riavvia e nel registro c'è "Permission denied":** l'utente di `user:` non può scrivere in
  `dati`. In File Station: tasto destro su `dati` → Proprietà → Autorizzazione, e dai lettura e scrittura al tuo
  utente. Se il tuo utente non è il primo creato sul NAS, il suo numero non è 1026: lo leggi con il comando `id`
  da una sessione SSH (Pannello di controllo → Terminale e SNMP), e lo scrivi al posto di `1026`.
- **La pagina di ingresso si ricarica senza farti entrare:** sei in http con `STAMPANTE_COOKIE_SECURE=1`.
- **"Porta già in uso" alla creazione:** cambia il primo numero di `ports:`.
