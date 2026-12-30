# Contributing

*[Italiano più sotto](#contribuire)*

Thank you for helping! Bug reports, ideas, translations and code are all welcome.

- **Bugs and ideas:** open an issue with the templates provided. For security problems, read
  [SECURITY.md](SECURITY.md) instead.
- **Code:** open a pull request against `main`. On your first pull request a bot asks you to accept the
  Contributor License Agreement ([CLA.md](CLA.md)) with a comment; it is needed only once.
- **Language:** issues and pull requests may be written in English or Italian. The code (names, comments)
  is in Italian. Every visible text is written in Italian inside `` T`…` `` and translated in
  `backend/web/lingue/en.js`; `python tests/testi_lingue.py` (from `backend/`) lists what is missing. A new language is
  a copy of that file plus one line in `index.html`.

## Running it locally

Requirements: Python 3.12 or newer; Node.js and Playwright only for the end-to-end tests.

```bash
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r backend/requirements.txt
cd backend && python tests/avvia_e2e.py --vuoto       # empty app on http://127.0.0.1:8798, first-start code "prova-avvio"
```

`python tests/avvia_e2e.py` (without `--vuoto`) starts a test app on port 8799 with a sample group (Anna,
Bruno, Carla; password `prova-<name>`). Databases are created in your home folder.

## Tests

```bash
cd motore && python -m unittest                         # accounting engine
cd backend && python -m unittest discover -s tests -t .  # API, database upgrades, module wiring
cd backend && python tests/prova_ritorno.py              # previous version works on the upgraded database
```

End-to-end "phone" tests (Playwright, Pixel 7 emulation): start the matching test app, then

```bash
npm install playwright && npx playwright install chromium
NODE_PATH=./node_modules node backend/tests/e2e_telefono.js   # needs: python tests/avvia_e2e.py
NODE_PATH=./node_modules node backend/tests/e2e_gruppi.js     # needs: python tests/avvia_e2e.py --vuoto
```

GitHub Actions runs the unit tests and the rollback test on every push.

## Ground rules for changes

- **The accounting engine** (`motore/`) stays pure Python with `Decimal` and no dependencies. A change to how
  money is split needs a test that shows the old and the new behaviour.
- **Database upgrades only add** (new tables, new columns with a default or NULL), never rename or drop: the
  previous version must keep working on the upgraded database. `tests/prova_ritorno.py` checks it.
- **Rules have a "valid from" date:** never rewrite past accounts.
- **No group-specific data in the code** (names, prices, photos): they belong in the database or in `dati/`.
- **Interface:** no libraries and no build step; always `esc()` text coming from data; no inline JavaScript
  in HTML; accept the Italian decimal comma (`22,50`).
- **Every action that changes data** is written to the change log (`registra(...)`).
- **Versions:** `backend/app/__init__.py`, `backend/web/js/avvio.js` and the `CACHE` counter in
  `backend/web/sw.js` change together, with an entry in `backend/CHANGELOG.md`.

The code is organised in one module per area: `backend/app/api/<area>.py` on the server (each with a
`monta(app, nucleo)` function) and `backend/web/js/<area>.js` in the interface.

---

# Contribuire

Grazie dell'aiuto! Segnalazioni di difetti, idee, traduzioni e codice sono tutti benvenuti.

- **Difetti e idee:** apri una segnalazione (issue) con i modelli proposti. Per i problemi di sicurezza leggi
  invece [SECURITY.md](SECURITY.md).
- **Codice:** apri una pull request verso `main`. Alla prima pull request un bot ti chiede di accettare l'accordo
  per chi contribuisce ([CLA.md](CLA.md)) con un commento; serve una volta sola.
- **Lingua:** segnalazioni e pull request in italiano o in inglese. Il codice (nomi, commenti) è in italiano. Ogni
  testo visibile si scrive in italiano dentro `` T`…` `` e si traduce in `backend/web/lingue/en.js`;
  `python tests/testi_lingue.py` (da `backend/`) elenca ciò che manca. Una lingua nuova è una copia di quel file più una
  riga in `index.html`.

## Avviarla sul proprio computer

Serve Python 3.12 o più recente; Node.js e Playwright solo per le prove "da telefono".

```bash
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r backend/requirements.txt
cd backend && python tests/avvia_e2e.py --vuoto       # app vuota su http://127.0.0.1:8798, codice del primo avvio "prova-avvio"
```

`python tests/avvia_e2e.py` (senza `--vuoto`) avvia un'app di prova sulla porta 8799 con un gruppo di esempio
(Anna, Bruno, Carla; password `prova-<nome>`). I database si creano nella cartella home.

## Test

```bash
cd motore && python -m unittest                         # motore dei conti
cd backend && python -m unittest discover -s tests -t .  # API, aggiornamenti del database, collegamenti tra moduli
cd backend && python tests/prova_ritorno.py              # la versione precedente funziona sul database aggiornato
```

Prove "da telefono" (Playwright, Pixel 7 simulato): avvia l'app di prova giusta, poi

```bash
npm install playwright && npx playwright install chromium
NODE_PATH=./node_modules node backend/tests/e2e_telefono.js   # serve: python tests/avvia_e2e.py
NODE_PATH=./node_modules node backend/tests/e2e_gruppi.js     # serve: python tests/avvia_e2e.py --vuoto
```

GitHub Actions lancia i test e la prova di ritorno a ogni push.

## Regole per le modifiche

- **Il motore dei conti** (`motore/`) resta Python puro con `Decimal`, senza dipendenze. Se cambia il modo di
  dividere i soldi, serve un test che mostri il prima e il dopo.
- **Gli aggiornamenti del database aggiungono soltanto** (tabelle nuove, colonne nuove con un valore predefinito o
  NULL), mai rinominare o togliere: la versione precedente deve funzionare sul database aggiornato.
  `tests/prova_ritorno.py` lo controlla.
- **Le regole hanno una data "valide dal":** i conti passati non si riscrivono mai.
- **Niente dati di un gruppo nel codice** (nomi, prezzi, foto): stanno nel database o in `dati/`.
- **Interfaccia:** nessuna libreria e nessuna compilazione; sempre `esc()` sui testi che arrivano dai dati; niente
  JavaScript in linea nell'HTML; accettare la virgola italiana (`22,50`).
- **Ogni azione che cambia i dati** finisce nel registro (`registra(...)`).
- **Versioni:** `backend/app/__init__.py`, `backend/web/js/avvio.js` e il contatore `CACHE` in
  `backend/web/sw.js` cambiano insieme, con una voce in `backend/CHANGELOG.md`.

Il codice è diviso in un modulo per area: `backend/app/api/<area>.py` nel server (ognuno con una funzione
`monta(app, nucleo)`) e `backend/web/js/<area>.js` nell'interfaccia.
