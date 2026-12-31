# Guida d'installazione

*[Read in English](install.md) · [Passo per passo su un NAS Synology](synology.it.md) · [su Proxmox](proxmox.it.md)*

Spoolcrew è un solo container Docker, con un database SQLite in una cartella a scelta. Va bene qualsiasi
macchina con Docker: un server di casa, un NAS (Synology, QNAP, Unraid…), un Raspberry Pi 4/5 (a 64 bit) o un
VPS. Chiede poco: circa 100 MB di memoria e lo spazio per foto e video delle stampe.

## 1. Cartella e permessi

```bash
mkdir -p spoolcrew/dati && cd spoolcrew
curl -O https://raw.githubusercontent.com/spoolcrew/spoolcrew/main/docker-compose.yml
id -u; id -g          # i numeri del tuo utente e del tuo gruppo
```

Il container non gira come amministratore: usa l'utente e il gruppo di `PUID` e `PGID` (di solito `1000:1000`),
che devono poter scrivere in `dati/`. Se i tuoi numeri sono diversi, crea un file `.env` accanto al compose:

```
PUID=1026
PGID=100
TZ=Europe/Rome
```

Su un NAS Synology sono i numeri dell'utente proprietario della cartella condivisa (`id` da una sessione SSH).

## 2. Primo avvio

```bash
docker compose up -d && sleep 5
docker compose logs | grep -i "primo avvio"
```

Nel registro compare una riga come `Codice per il primo avvio: 3f9a12bc`. Apri l'app nel browser, scrivi il
codice e compila il modulo: nome del gruppo, soci, chi ospita la stampante, valuta. Tu diventi l'amministratore;
ogni altro socio riceve un **link d'invito personale** (vale una volta sola, per 14 giorni) da mandargli in chat
o per email. Per scegliere tu il codice, metti `STAMPANTE_CODICE_AVVIO` nel file `.env`.

Poi, in **Impostazioni**: le regole dei conti (potenza della stampante, prezzo al kWh, soglia di pareggio), le
posizioni della stampante, chi la gestisce, il nome, il titolo e l'immagine di copertina dell'app.

## 3. HTTPS

L'accesso è protetto da un cookie che, di norma, viaggia **solo su HTTPS** (`STAMPANTE_COOKIE_SECURE=1`).

- **Solo nella rete di casa, senza HTTPS:** metti `COOKIE_SECURE=0` nel file `.env` e apri
  `http://<indirizzo-del-server>:8080`. Non esporre così l'app su internet.
- **Cloudflare Tunnel** (nessuna porta aperta sul router): crea un tunnel e un nome pubblico che punta a
  `http://<indirizzo-del-server>:8080`. Cloudflare Access (per esempio un PIN via email solo per i tuoi soci)
  aggiunge una seconda serratura davanti all'app.
- **Caddy** come proxy, con i certificati automatici (un dominio che punta al tuo IP pubblico e le porte 80/443
  inoltrate al server):

  ```
  stampante.esempio.it {
      reverse_proxy 127.0.0.1:8080
  }
  ```

Qualsiasi altro proxy (nginx, Traefik, quello del NAS) funziona allo stesso modo: inoltra alla porta 8080 e passa
le solite intestazioni `X-Forwarded-*`.

## 4. Backup

- Ogni giorno l'app copia il database in `dati/backup/` e tiene le ultime 14 copie. Prima di ogni aggiornamento
  del database salva anche una copia `prima-migrazione-…`.
- Quelle copie stanno sullo stesso disco del database: salva **tutta la cartella `dati/`** anche altrove (ci sono
  anche gli allegati in `dati/allegati/` e l'immagine di copertina in `dati/aspetto/`). Su un NAS, il suo
  programma di backup è la strada più semplice.
- L'amministratore può scaricare tutto (database e allegati) in uno zip da **Impostazioni → Copia dei dati**.

Per ripristinare: ferma il container, metti la copia al posto di `dati/stampante.db` (cancella
`stampante.db-wal` e `stampante.db-shm` se ci sono), riavvia.

## 5. Aggiornare e tornare indietro

```bash
docker compose pull && docker compose up -d
```

Con `:latest` arriva sempre l'ultima versione; con una versione fissa (`ghcr.io/spoolcrew/spoolcrew:1.7.0`)
cambi tu il numero nel compose. Gli aggiornamenti del database partono da soli all'avvio, dopo una copia di
sicurezza.

Gli aggiornamenti del database **aggiungono** soltanto tabelle e colonne, quindi la versione precedente continua a
funzionare sul database aggiornato: per tornare indietro metti il numero della versione precedente nel compose e
lancia `docker compose up -d`. Le novità di ogni versione sono nell'app (**Novità**, in fondo alla Home).

### Se usavi 3d-co-printer

Fino alla versione 1.4.0 il progetto si chiamava **3d-co-printer**. La vecchia immagine, `ghcr.io/altarusmb/3d-co-printer`,
resta scaricabile ma **non riceve più aggiornamenti**, nemmeno con `:latest`. Per passare a Spoolcrew cambia solo la riga
`image:` del tuo `docker-compose.yml`:

```yaml
    image: ghcr.io/spoolcrew/spoolcrew:latest
```

poi lancia `docker compose pull && docker compose up -d`. Il resto rimane com'è: la cartella, il nome del servizio, `.env` e
soprattutto `dati/`, dove restano i tuoi dati. Per tornare indietro rimetti `ghcr.io/altarusmb/3d-co-printer:1.4.0`.

## 6. Impostazioni

| Variabile | Predefinito | Significato |
|---|---|---|
| `PUID`, `PGID` | `1000` | utente e gruppo del container (proprietari di `dati/`) |
| `TZ` | `Europe/Rome` | fuso orario (date di stampe e prenotazioni) |
| `COOKIE_SECURE` | `1` | `1` = accesso solo via HTTPS; `0` = http semplice nella rete di casa |
| `STAMPANTE_CODICE_AVVIO` | casuale | codice del primo avvio guidato |
| `STAMPANTE_SOCI` | — | in alternativa al primo avvio: i soci di un database nuovo, es. `Anna:#2F5DA8:admin,Bruno:#8A4FBF:ospite,Carla` (`admin` = amministratore, `ospite` = ospita la stampante) |
| `STAMPANTE_MAX_ALLEGATO_MB` | `200` | dimensione massima di una foto, un video o un file |
| `STAMPANTE_MAX_TENTATIVI` | `5` | password sbagliate permesse in 15 minuti prima di una pausa |

Le variabili che iniziano con `STAMPANTE_` vanno nell'elenco `environment:` del compose; `PUID`, `PGID`, `TZ` e
`COOKIE_SECURE` il compose di esempio le legge dal file `.env`.

## Se qualcosa non va

- **Il container si riavvia / "Permission denied" nel registro:** `PUID:PGID` non può scrivere in `dati/`
  (`sudo chown -R 1000:1000 dati`, con i tuoi numeri).
- **La pagina di ingresso si ricarica senza farti entrare:** sei su http semplice con `COOKIE_SECURE=1`.
- **Dopo un aggiornamento il telefono mostra la versione vecchia:** l'app si ricarica da sola quando vede un server
  più nuovo; se un proxy o una CDN tiene in cache le pagine, escludi l'indirizzo dell'app dalla cache.
