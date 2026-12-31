# Spoolcrew on a Synology NAS

*[Leggi in italiano](synology.it.md) · [General guide](install.md)*

Everything from the NAS interface (DSM 7.2 or later), no terminal. You need a model that offers
**Container Manager** in Package Center. Time: about ten minutes.

## 1. Folders

1. Install **Container Manager** from Package Center. The first time, it creates the `docker` shared folder by itself.
2. Open **File Station**, go into `docker` and create the folder `spoolcrew`.
3. Inside `spoolcrew`, create the folder `dati`. **Create it yourself, before starting:** if it is missing, Docker
   creates it as administrator and the app cannot write to it.

## 2. The project

1. Open **Container Manager → Project → Create**.
2. **Project name:** `spoolcrew`. **Path:** press **Set Path** and choose the `docker/spoolcrew` folder.
3. **Source:** choose **Create docker-compose.yml**, and paste this in the box that appears:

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

4. Next. When asked about the web portal (Web Station), leave everything off, then **Done**: the NAS downloads the
   image and starts the container.

Four lines you may need to change:

- `image:` the number is the version. The latest one is on the [releases page](https://github.com/spoolcrew/spoolcrew/releases).
- `user: "1026:100"` is the user and group that write to `dati`. `1026` is the first user created on the NAS,
  `100` is the `users` group: they are usually right. If the container does not start, see "If something goes wrong".
- `TZ=` your time zone (dates of prints and bookings).
- `"8080:8000"` the first number is the port on the NAS. If 8080 is taken, pick another one (for example `8793:8000`).

## 3. First start

1. **Container Manager → Container → spoolcrew → Log tab**: look for the line
   `First start code / Codice per il primo avvio: …`. The newest lines are on top: the code is among the first
   ones written, so near the bottom. (In the left menu, "Registry" is something else: the list of images.)
2. Open `http://<NAS-address>:8080` in your browser, type the code and fill in the form: group name, members,
   who hosts the printer, currency. You become the administrator; every other member gets a personal invitation link.

## 4. From outside your home (HTTPS)

With `STAMPANTE_COOKIE_SECURE=0` the app works over plain http, but only on your home network: do not expose it
to the internet like this. To use it from outside you need HTTPS:

- **Cloudflare Tunnel** (no open ports on the router): a public hostname pointing to `http://<NAS-address>:8080`.
- **The NAS reverse proxy**: Control Panel → Login Portal → Advanced → Reverse Proxy, from an `https` name to
  `http://localhost:8080`, with a certificate of the NAS (Control Panel → Security → Certificate).

Then set `STAMPANTE_COOKIE_SECURE=1` in the compose file (see step 5 for how to change it): from then on, sign-in
works only over HTTPS.

## 5. Updating and going back

1. **Container Manager → Project → spoolcrew → Action → Stop**.
2. **YAML Configuration** tab: change the number in the `image:` line and press **Save**.
3. When asked what to do after saving, choose **Build and start the project (rebuild the image)** and press
   **OK**: the NAS downloads the new version and restarts.

The database updates itself at startup, after a safety copy. Updates only add things, so to go back you just put
the previous number back, the same way.

## 6. Backup

The app keeps 14 daily copies of the database in `dati/backup`, but they sit on the same disk. Add the
`docker/spoolcrew` folder to a **Hyper Backup** task towards another disk or a cloud service: `dati` holds the
database, the attachments and the cover image.

## If something goes wrong

- **The container keeps restarting and the log says "Permission denied":** the user in `user:` cannot write to
  `dati`. In File Station: right-click `dati` → Properties → Permission, and give your user read and write. If your
  user is not the first one created on the NAS, its number is not 1026: read it with the `id` command from an SSH
  session (Control Panel → Terminal & SNMP) and write it in place of `1026`.
- **The sign-in page reloads without letting you in:** you are on plain http with `STAMPANTE_COOKIE_SECURE=1`.
- **"Port already in use" when creating:** change the first number of `ports:`.
