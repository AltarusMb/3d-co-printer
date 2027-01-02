<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/spoolcrew_testata_scuro.svg">
    <img src="docs/img/spoolcrew_testata_chiaro.svg" alt="Spoolcrew" width="440">
  </picture>
</h1>

<p align="center"><em>La stampante in comune, i conti chiari.</em></p>

*[Read in English](README.md)*

**[Prova la demo →](https://demo.spoolcrew.com)** L'app vera con dati finti, che gira tutta nel tuo browser: niente da installare,
nessun account, e quello che scrivi non esce dal tuo dispositivo. La prima apertura scarica circa 10 MB.

Una piccola web app, da installare in casa propria, per un gruppo di persone che **condivide una stampante 3D**:
chi ha stampato cosa, chi deve quanto a chi, quali bobine sono in stampante, chi ha prenotato le prossime ore.
Gira in un container Docker su un server di casa, un NAS o un Raspberry Pi, e si usa dal browser di qualsiasi
telefono o computer.

L'app della stampante continua a fare quello che sa fare meglio (stato, telecamera, comandi). Questa si occupa
di quello che succede *tra* le persone che la condividono.

| Home | Conti | Magazzino | Visualizzatore 3D |
|:---:|:---:|:---:|:---:|
| <img src="docs/img/home.it.png" alt="Home" width="200"> | <img src="docs/img/conti.it.png" alt="Conti" width="200"> | <img src="docs/img/magazzino.it.png" alt="Magazzino" width="200"> | <img src="docs/img/3d.it.png" alt="Visualizzatore 3D" width="200"> |

<p align="center"><img src="docs/img/computer.it.png" alt="La Home sul computer" width="820"></p>

*Dati di esempio: Anna, Bruno e Carla non sono persone vere.*

## Cosa fa

- **Conti tra soci.** Ogni stampa ha un costo: il filamento (a grammi, dal prezzo della bobina) e la corrente
  (ore × potenza × prezzo al kWh, rimborsata a chi ospita la stampante). L'app tiene un saldo progressivo per
  ognuno e, superata una soglia, propone i pagamenti minimi per pareggiare. Le spese comuni (un ugello, un box
  asciutto) si dividono in parti uguali, in base alle ore stampate, oppure le paga uno solo (un danno). Un
  estratto conto in parole spiega ogni centesimo.
- **Magazzino.** Bobine comprate da un socio, comuni, oppure **pagate da tutto il gruppo**; spool vuoti; quale
  bobina sta in quale posizione della stampante (le posizioni si configurano). I grammi rimasti si aggiornano
  a ogni stampa.
- **Archivio stampe.** Ogni stampa con bobine, grammi, durata, esito, note, voto, etichette, foto, video e file
  3D. I file `.gcode.3mf` di Bambu Studio si leggono per compilare la scheda (piatti, grammi, durata). Con le
  bozze si simula il costo di una stampa prima di confermarla.
- **Visualizzatore 3D.** Un `.3mf` si guarda nel browser, anche dal telefono: dai progetti si vede la forma
  originale, dai `.gcode.3mf` il pezzo si ricostruisce dal percorso dell'ugello, con i colori dei filamenti, le
  misure e un cursore **strato per strato**. Un file del proprio dispositivo si guarda senza caricarlo. Nessuna
  libreria e nessun servizio esterno.
- **Prenotazioni.** Un calendario di chi stampa quando (anche su più giorni), con gli **orari vietati** decisi da
  chi ospita la stampante e i materiali che servono, così chi gestisce la stampante li prepara.
- **Soci.** Un primo avvio guidato crea il gruppo; chi entra dopo riceve un link d'invito personale, usa e getta.
  Chi esce conserva la sua storia; le regole (prezzi, potenza, soglia) cambiano con una data "valide dal", quindi
  i conti passati non si riscrivono mai.
- **Statistiche, registro e backup.** Ore di stampa, grammi per materiale, percentuale di riuscita, il registro di
  chi ha cambiato cosa, un backup giornaliero del database e l'esportazione dei dati in un clic.

Layout per telefono e a due colonne per computer, tema chiaro e scuro. L'interfaccia è in italiano e in inglese.

## Avvio rapido (Docker)

```bash
mkdir -p spoolcrew/dati && cd spoolcrew
curl -O https://raw.githubusercontent.com/spoolcrew/spoolcrew/main/docker-compose.yml
echo "PUID=$(id -u)" > .env && echo "PGID=$(id -g)" >> .env   # l'app gira con il tuo utente
echo "COOKIE_SECURE=0" >> .env      # solo per http semplice nella rete di casa: con HTTPS si salta
docker compose up -d && sleep 5
docker compose logs | grep -i "primo avvio"   # il codice per il primo avvio
```

Poi si apre `http://<indirizzo-del-server>:8080`, si scrive il codice e si crea il gruppo (soci, chi ospita la
stampante, valuta). Se il codice non compare, si aspetta qualche secondo e si ripete l'ultimo comando.

`COOKIE_SECURE=0` nel file `.env` permette di entrare con http semplice: quell'installazione non va mai esposta su
internet. HTTPS, utenti e permessi del NAS, backup, aggiornamenti e tutte le impostazioni sono nella
**[guida d'installazione](docs/installazione.md)**. Su un NAS Synology c'è la
**[guida passo per passo](docs/synology.it.md)**, e una per **[Proxmox](docs/proxmox.it.md)**.

## Come funzionano i conti

| Voce | Chi paga | A chi vanno i soldi |
|---|---|---|
| Filamento di una stampa personale | chi stampa | chi ha comprato la bobina (niente se è sua) |
| Filamento di una bobina pagata dal gruppo | chi stampa | agli altri soci, in parti uguali |
| Corrente | chi stampa | chi ospita la stampante |
| Una stampa "per tutti" | divisa tra i soci di quel giorno | come sopra |
| Una stampa divisa tra alcuni soci (es. un regalo fatto in due) | in parti uguali tra loro | come sopra |
| Spese comuni | in parti uguali, per ore stampate o uno solo | chi ha pagato |

Le regole si salvano con il giorno da cui valgono: cambiare il prezzo della corrente non cambia le stampe
passate. Il motore dei conti (`motore/`) è Python puro con `Decimal`, senza dipendenze, e ha i suoi test.

## Com'è fatto

```
motore/       motore dei conti (Python puro, nessuna dipendenza) e i suoi test
backend/app/  il server: FastAPI + SQLite, un modulo per area in app/api/
backend/web/  l'interfaccia: HTML, CSS e JavaScript semplici, nessuna libreria e nessuna compilazione
backend/tests test unitari, due prove "da telefono" (Playwright), prova di ritorno alla versione precedente
docs/         guida d'installazione
```

Come avviarla senza Docker, i test e i passi di un rilascio sono in [CONTRIBUTING.md](CONTRIBUTING.md).

## Contatti

- **Errori e idee:** apri una [segnalazione](https://github.com/spoolcrew/spoolcrew/issues) nelle Issues.
- **Domande, fablab e associazioni:** scrivi a [hello@spoolcrew.com](mailto:hello@spoolcrew.com).
- **Problemi di sicurezza:** segnalali in privato, come spiegato in [SECURITY.md](SECURITY.md).

## Licenza

Copyright © 2026 Maurizio Barbato.

Spoolcrew è software libero: si può ridistribuire e modificare secondo la **GNU Affero General Public
License versione 3** ([LICENSE](LICENSE)). Chi offre una versione modificata come servizio ad altre persone deve
dare loro il codice sorgente.

I contributi si accettano con un accordo per chi contribuisce ([CLA.md](CLA.md)), accettato una volta sola con un
commento alla prima pull request. I font Inter e Space Grotesk sono distribuiti con la SIL Open Font License
([backend/web/font/OFL.txt](backend/web/font/OFL.txt)). Le librerie Python che l'app usa (FastAPI, Starlette, Uvicorn,
Pydantic, HTTPX e le loro dipendenze) non fanno parte di questo repository: si installano da PyPI con le loro
licenze permissive (MIT, BSD, MPL-2.0).

*Nessun legame con Bambu Lab o con altri produttori di stampanti.*
