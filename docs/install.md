# Installation guide

*[Leggi in italiano](installazione.md) · [Step by step on a Synology NAS](synology.md) · [on Proxmox](proxmox.md)*

Spoolcrew runs as a single Docker container with a SQLite database in a folder of your choice. Any machine
that runs Docker works: a home server, a NAS (Synology, QNAP, Unraid…), a Raspberry Pi 4/5 (64-bit) or a VPS.
It needs little: about 100 MB of RAM and some disk space for photos and videos of prints.

## 1. Folder and permissions

```bash
mkdir -p spoolcrew/dati && cd spoolcrew
curl -O https://raw.githubusercontent.com/spoolcrew/spoolcrew/main/docker-compose.yml
id -u; id -g          # your user and group numbers
```

The container does not run as root: it uses the user and group set by `PUID` and `PGID` (default `1000:1000`),
who must be able to write in `dati/`. If your numbers are different, create a `.env` file next to the compose
file:

```
PUID=1026
PGID=100
TZ=Europe/Rome
```

On a Synology NAS the numbers are those of the user that owns the shared folder (`id` in an SSH session).

## 2. First start

```bash
docker compose up -d && sleep 5
docker compose logs | grep -i "primo avvio"
```

The log shows a line like `Codice per il primo avvio: 3f9a12bc` (code for the first start). Open the app in a
browser, enter the code and fill in the form: group name, members, who hosts the printer, currency. You become
the administrator; every other member gets a **personal invite link** (valid once, for 14 days) to send by chat
or email. To choose the code yourself, set `STAMPANTE_CODICE_AVVIO` in `.env`.

Then, in **Settings**: the accounting rules (printer power, price per kWh, settling threshold),
the printer slots, who handles the printer, the name, title and cover picture of the app.

## 3. HTTPS

Logins are protected by a cookie that, by default, is sent **only over HTTPS** (`STAMPANTE_COOKIE_SECURE=1`).

- **Only on your home network, without HTTPS:** put `COOKIE_SECURE=0` in `.env` and open
  `http://<server-address>:8080`. Do not expose this setup to the internet.
- **Cloudflare Tunnel** (no open ports on your router): create a tunnel and a public hostname pointing to
  `http://<server-address>:8080`. Cloudflare Access (e.g. one-time PIN by email for your members only) adds a
  second lock in front of the app.
- **Caddy** as a reverse proxy, with automatic certificates (a domain pointing to your public IP and ports
  80/443 forwarded to the server):

  ```
  printer.example.com {
      reverse_proxy 127.0.0.1:8080
  }
  ```

Any other reverse proxy (nginx, Traefik, the NAS's own) works the same way: forward to port 8080 and pass the
usual `X-Forwarded-*` headers.

## 4. Backups

- Every day the app copies the database to `dati/backup/` and keeps the last 14 copies. Before every database
  upgrade it also saves a `prima-migrazione-…` copy.
- Those copies sit on the same disk as the database: back up the **whole `dati/` folder** elsewhere too (it also
  contains attachments in `dati/allegati/` and the cover picture in `dati/aspetto/`). On a NAS, its backup
  tool is the simplest way.
- The administrator can download everything (database and attachments) as a zip from **Settings → Copy of the
  data**.

To restore: stop the container, put the backup copy in place of `dati/stampante.db` (delete `stampante.db-wal`
and `stampante.db-shm` if present), start again.

## 5. Updates and going back

```bash
docker compose pull && docker compose up -d
```

With `:latest` you always get the newest version; with a fixed version (`ghcr.io/spoolcrew/spoolcrew:1.7.0`)
you change the number in the compose file yourself. Database upgrades run automatically at start, after a
backup copy.

Database upgrades only **add** tables and columns, so the previous version keeps working on the upgraded
database: to go back, put the previous version number in the compose file and run `docker compose up -d`.
What is new in each version is in the app (**What's new**, at the bottom of the home page).

### Coming from 3d-co-printer

Until version 1.4.0 the project was called **3d-co-printer**. The old image, `ghcr.io/altarusmb/3d-co-printer`, stays
available but **no longer receives updates**, not even with `:latest`. To move to Spoolcrew, change only the `image:` line
in your `docker-compose.yml`:

```yaml
    image: ghcr.io/spoolcrew/spoolcrew:latest
```

then run `docker compose pull && docker compose up -d`. Keep everything else as it is: the folder, the service name, `.env`
and above all `dati/`, where your data stays. To go back, restore `ghcr.io/altarusmb/3d-co-printer:1.4.0`.

## 6. Settings

| Variable | Default | Meaning |
|---|---|---|
| `PUID`, `PGID` | `1000` | user and group of the container (owners of `dati/`) |
| `TZ` | `Europe/Rome` | time zone (dates of prints and bookings) |
| `COOKIE_SECURE` | `1` | `1` = login only over HTTPS; `0` = plain http on the home network |
| `STAMPANTE_CODICE_AVVIO` | random | code for the guided first start |
| `STAMPANTE_SOCI` | — | alternative to the first start: members of a new database, e.g. `Anna:#2F5DA8:admin,Bruno:#8A4FBF:ospite,Carla` (`admin` = administrator, `ospite` = hosts the printer) |
| `STAMPANTE_MAX_ALLEGATO_MB` | `200` | maximum size of a photo, video or file |
| `STAMPANTE_MAX_TENTATIVI` | `5` | wrong passwords allowed in 15 minutes before a pause |

Variables starting with `STAMPANTE_` go in the compose file's `environment:` list; `PUID`, `PGID`, `TZ` and
`COOKIE_SECURE` are read from `.env` by the example compose file.

## Troubleshooting

- **The container restarts / "Permission denied" in the log:** `dati/` is not writable by `PUID:PGID`
  (`sudo chown -R 1000:1000 dati`, with your numbers).
- **The login page reloads without logging in:** you are on plain http with `COOKIE_SECURE=1`.
- **The phone shows an old version after an update:** the app reloads itself when it notices a newer server;
  if a proxy or CDN caches pages, exclude the app's address from caching.
