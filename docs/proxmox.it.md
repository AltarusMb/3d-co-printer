# Spoolcrew su Proxmox VE

*[Read in English](proxmox.md) · [Guida generale](installazione.md)*

Su Proxmox l'app gira dentro un container LXC con Debian, e lì dentro in Docker. Provata su Proxmox VE 9.3 con
Debian 13. Tempo: un quarto d'ora.

## 1. Il modello di Debian

Nell'interfaccia di Proxmox: il tuo nodo → archivio **local** → **CT Templates** → **Templates**, scegli
`debian-13-standard` e premi **Download**. Se c'è già, salta questo passo.

## 2. Il container

Premi **Crea CT** in alto a destra e passa da una scheda all'altra con **Prossimo**:

- **Generale:** Nome host `spoolcrew`, una password per `root` (serve per entrare nella console),
  **Container non privilegiato** e **Nesting** spuntati, come sono già.
- **Template:** il Debian appena scaricato.
- **Dischi:** 8 GB bastano per partire (foto e video delle stampe occupano spazio: si allarga dopo).
- **CPU:** 1 core. **Memoria:** 512 MB.
- **Rete:** IPv4 su DHCP, oppure un indirizzo fisso della tua rete.
- **DNS:** lascia com'è. **Conferma:** premi Fine.

Seleziona il container nell'elenco a sinistra e premi **Avvia**.

## 3. Docker

Apri la scheda **Console** del container, entra come `root` con la password scelta e lancia:

```bash
apt update && apt install -y curl
curl -fsSL https://get.docker.com | sh
```

## 4. Spoolcrew

```bash
mkdir -p /opt/spoolcrew/dati && cd /opt/spoolcrew
chown 1000:1000 dati          # l'app non gira come root: scrive come utente 1000
curl -O https://raw.githubusercontent.com/spoolcrew/spoolcrew/main/docker-compose.yml
echo "COOKIE_SECURE=0" > .env # solo per http nella rete di casa: toglilo se usi HTTPS
docker compose up -d && sleep 5
docker compose logs | grep -i "primo avvio"
hostname -I                   # l'indirizzo del container
```

Apri `http://<indirizzo-del-container>:8080`, scrivi il codice e crea il gruppo. Dopo un riavvio del container o
di Proxmox l'app riparte da sola.

## 5. Aggiornare, tornare indietro, backup

- **Aggiornare:** `cd /opt/spoolcrew && docker compose pull && docker compose up -d`. Per tornare indietro, una
  versione fissa nella riga `image:` del compose (vedi la [guida generale](installazione.md)).
- **Backup:** il backup di Proxmox del container (Datacenter → Backup) contiene anche `dati`. Prima di un
  aggiornamento, uno **Snapshot** del container permette di tornare indietro in un clic.

## Se qualcosa non va

- **Docker non parte o `docker compose up` dà "permission denied":** controlla in **Opzioni → Funzionalità** del
  container che ci sia **nesting**, e che Proxmox sia aggiornato (`apt update && apt full-upgrade` sul nodo, poi
  riavvia il container).
- **"Permission denied" nel registro dell'app:** `chown -R 1000:1000 /opt/spoolcrew/dati`.
- **La pagina di ingresso si ricarica senza farti entrare:** sei in http senza `COOKIE_SECURE=0`.
