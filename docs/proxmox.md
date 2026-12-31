# Spoolcrew on Proxmox VE

*[Leggi in italiano](proxmox.it.md) · [General guide](install.md)*

On Proxmox the app runs inside an LXC container with Debian, and in Docker inside that. Tested on Proxmox VE 9.3
with Debian 13. Time: about fifteen minutes.

## 1. The Debian template

In the Proxmox interface: your node → **local** storage → **CT Templates** → **Templates**, pick
`debian-13-standard` and press **Download**. If it is already there, skip this step.

## 2. The container

Press **Create CT** at the top right and move from one tab to the next with **Next**:

- **General:** Hostname `spoolcrew`, a password for `root` (you need it to enter the console),
  **Unprivileged container** and **Nesting** ticked, as they already are.
- **Template:** the Debian you just downloaded.
- **Disks:** 8 GB are enough to start (photos and videos of the prints take space: you can grow it later).
- **CPU:** 1 core. **Memory:** 512 MB.
- **Network:** IPv4 on DHCP, or a fixed address of your network.
- **DNS:** leave as it is. **Confirm:** press Finish.

Select the container in the list on the left and press **Start**.

## 3. Docker

Open the **Console** tab of the container, sign in as `root` with the password you chose and run:

```bash
apt update && apt install -y curl
curl -fsSL https://get.docker.com | sh
```

## 4. Spoolcrew

```bash
mkdir -p /opt/spoolcrew/dati && cd /opt/spoolcrew
chown 1000:1000 dati          # the app does not run as root: it writes as user 1000
curl -O https://raw.githubusercontent.com/spoolcrew/spoolcrew/main/docker-compose.yml
echo "COOKIE_SECURE=0" > .env # only for plain http on your home network: remove it if you use HTTPS
docker compose up -d && sleep 5
docker compose logs | grep -i "primo avvio"
hostname -I                   # the address of the container
```

Open `http://<container-address>:8080`, type the code and create your group. After a restart of the container
or of Proxmox, the app comes back by itself.

## 5. Updating, going back, backup

- **Updating:** `cd /opt/spoolcrew && docker compose pull && docker compose up -d`. To go back, put a fixed
  version in the `image:` line of the compose file (see the [general guide](install.md)).
- **Backup:** the Proxmox backup of the container (Datacenter → Backup) includes `dati` too. Before an update,
  a **Snapshot** of the container lets you go back in one click.

## If something goes wrong

- **Docker does not start, or `docker compose up` says "permission denied":** check under **Options → Features**
  of the container that **nesting** is on, and that Proxmox is up to date (`apt update && apt full-upgrade` on
  the node, then restart the container).
- **"Permission denied" in the app log:** `chown -R 1000:1000 /opt/spoolcrew/dati`.
- **The sign-in page reloads without letting you in:** you are on plain http without `COOKIE_SECURE=0`.
