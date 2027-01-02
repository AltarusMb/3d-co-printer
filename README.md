<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/spoolcrew_testata_scuro.svg">
    <img src="docs/img/spoolcrew_testata_chiaro.svg" alt="Spoolcrew" width="440">
  </picture>
</h1>

<p align="center"><em>Share a 3D printer, not the headaches.</em></p>

*[Leggi in italiano](README.it.md)*

**[Try the live demo →](https://demo.spoolcrew.com)** The real app with sample data, running entirely in your browser: nothing to
install, no account, and nothing you enter leaves your device. The first visit downloads about 10 MB.

A small self-hosted web app for a group of people who **share a 3D printer**: who printed what, who owes
whom, which spools are in the printer, who booked the next few hours. It runs in a Docker container on a home
server, a NAS or a Raspberry Pi, and works from any phone or computer browser.

The printer's own app keeps doing what it does best (status, camera, remote commands). This app takes care of
what happens *between* the people who share it.

> **Languages:** English and Italian, chosen from the browser's language. Adding another one means translating a single
> file, [`backend/web/lingue/en.js`](backend/web/lingue/en.js); contributions are welcome (see [CONTRIBUTING.md](CONTRIBUTING.md)).

| Home | Accounts | Spools and storage | 3D viewer |
|:---:|:---:|:---:|:---:|
| <img src="docs/img/home.en.png" alt="Home" width="200"> | <img src="docs/img/conti.en.png" alt="Accounts" width="200"> | <img src="docs/img/magazzino.en.png" alt="Spools and storage" width="200"> | <img src="docs/img/3d.en.png" alt="3D viewer" width="200"> |

<p align="center"><img src="docs/img/computer.en.png" alt="The home page on a computer" width="820"></p>

*Sample data: Anna, Bruno and Carla are not real people.*

## What it does

- **Shared accounts.** Every print has a cost: filament (by the gram, from the spool's price) and electricity
  (hours × printer power × price per kWh, refunded to whoever hosts the printer). The app keeps a running
  balance for everyone and suggests the fewest payments to settle up once the balance passes a threshold.
  Shared expenses (a new nozzle, a dry box) can be split equally, by hours printed, or charged to one person
  (damage). A plain-language statement explains every euro.
- **Spools and storage.** Spools bought by one member, shared spools, and spools **paid for by the whole group**;
  empty reels; which spool sits in which printer slot (the slots are configurable). Remaining grams update
  with every print.
- **Print archive.** Every print with its spools, grams, time, outcome, notes, rating, tags, photos, videos and
  3D files. Bambu Studio `.gcode.3mf` files can be read to pre-fill a print (plates, grams, time).
  Drafts let you simulate a print's cost before confirming it.
- **3D viewer.** Look at a `.3mf` in the browser, on a phone too: projects show the original shape, sliced
  `.gcode.3mf` files are rebuilt from the toolpath, with filament colours, size and a **layer-by-layer** slider.
  A file on your device can be viewed without uploading it. No external libraries or services.
- **Bookings.** A calendar of who prints when (even over several days), with **quiet hours** set by whoever hosts
  the printer, and the materials each booking needs, so the person handling the printer can prepare them.
- **Members.** A guided first start creates the group; new members join with a personal one-time invite link.
  Members who leave keep their history; rules (prices, power, thresholds) change with a "valid from" date, so
  past accounts are never rewritten.
- **Statistics, history and backups.** Printing hours, grams by material, success rate, a full change log of who
  changed what, a daily database backup and a one-click data export.

Mobile layout for phones, a two-column layout for computers, light and dark theme.

## Quick start (Docker)

```bash
mkdir -p spoolcrew/dati && cd spoolcrew
curl -O https://raw.githubusercontent.com/spoolcrew/spoolcrew/main/docker-compose.yml
echo "PUID=$(id -u)" > .env && echo "PGID=$(id -g)" >> .env   # the app runs as your user
echo "COOKIE_SECURE=0" >> .env      # only for plain http on your home network: skip it if you use HTTPS
docker compose up -d && sleep 5
docker compose logs | grep -i "primo avvio"   # the one-time code for the first start
```

Then open `http://<server-address>:8080`, enter the code and create your group (members, who hosts the printer,
currency). If no code appears, wait a few seconds and repeat the last command.

`COOKIE_SECURE=0` in the `.env` file is what lets you sign in over plain http: never expose that setup to the
internet. On a Synology NAS, follow the **[Synology guide](docs/synology.md)**; on Proxmox, the **[Proxmox guide](docs/proxmox.md)**. See the **[installation guide](docs/install.md)** for HTTPS, NAS users and permissions, backups, updates
and all the settings.

## How the accounts work

| Item | Who pays | Who gets the money |
|---|---|---|
| Filament of a personal print | the person printing | whoever bought the spool (nothing if it's their own) |
| Filament from a spool paid by the group | the person printing | the other members, in equal parts |
| Electricity | the person printing | whoever hosts the printer |
| A print "for everyone" | split among the members of that day | as above |
| A print shared by some members (e.g. a gift made by two) | split equally among them | as above |
| Shared expenses | equally, by hours printed, or one person | whoever paid |

Rules are stored with the date they start from, so changing the price of electricity never changes past prints.
The accounting engine (`motore/`) is plain Python with `Decimal` and no dependencies, and is tested on its own.

## Project layout

```
motore/       accounting engine (pure Python, no dependencies) and its tests
backend/app/  web server: FastAPI + SQLite, one module per area in app/api/
backend/web/  interface: plain HTML, CSS and JavaScript, no libraries and no build step
backend/tests unit tests, two end-to-end "phone" tests (Playwright), rollback test
docs/         installation guide
```

Running it without Docker, the tests and the release checklist are described in [CONTRIBUTING.md](CONTRIBUTING.md).

## Contact

- **Bugs and ideas:** open an [issue](https://github.com/spoolcrew/spoolcrew/issues).
- **Questions, fab labs, makerspaces and associations:** write to [hello@spoolcrew.com](mailto:hello@spoolcrew.com).
- **Security problems:** please report them privately, as described in [SECURITY.md](SECURITY.md).

## License

Copyright © 2026 Maurizio Barbato.

Spoolcrew is free software: you can redistribute it and/or modify it under the terms of the
**GNU Affero General Public License version 3** ([LICENSE](LICENSE)). If you run a modified version as a
service for other people, you must offer them its source code.

Contributions are accepted under a Contributor License Agreement ([CLA.md](CLA.md)), accepted once with a
comment on your first pull request. The fonts Inter and Space Grotesk are distributed under the SIL Open Font
License ([backend/web/font/OFL.txt](backend/web/font/OFL.txt)). The Python libraries the app uses (FastAPI, Starlette,
Uvicorn, Pydantic, HTTPX and their dependencies) are not part of this repository: they are installed from PyPI
under their own permissive licenses (MIT, BSD, MPL-2.0).

*Not affiliated with Bambu Lab or any printer manufacturer.*
