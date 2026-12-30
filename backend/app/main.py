"""API dell'app Stampante 3D condivisa.

Avvio in locale:  uvicorn app.main:crea_app --factory --reload   (dalla cartella backend)
Documentazione interattiva: /docs

Qui c'è solo il nucleo (database, lock, utente che chiede, pagina e intestazioni). Gli indirizzi dell'API
stanno in app/api/, un modulo per area; i dati in ingresso in app/schemi.py; costanti e strumenti in
app/comune.py.
"""
from __future__ import annotations

import html
import os
import secrets
import sqlite3
import threading

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from . import __version__
from .api import AREE
from .auth import utente_da_token
from .comune import COOKIE, CSP, Nucleo, soci_da_ambiente
from .db import DB_PATH, connetti
from .servizi import carica_regole, prepara_regole, soci_attivi


def crea_app(db_path: str | None = None, cookie_secure: bool | None = None, cartella_allegati: str | None = None) -> FastAPI:
    # documentazione delle API (/docs) solo se richiesta: in produzione resta spenta
    docs = os.environ.get("STAMPANTE_DOCS") == "1"
    app = FastAPI(title="Stampante 3D condivisa", version=__version__,
                  docs_url="/docs" if docs else None, redoc_url=None,
                  openapi_url="/openapi.json" if docs else None)
    conn = connetti(db_path)
    app.state.conn = conn
    lock = threading.Lock()
    secure = (os.environ.get("STAMPANTE_COOKIE_SECURE", "1") == "1") if cookie_secure is None else cookie_secure
    codice_invito = os.environ.get("STAMPANTE_CODICE_INVITO") or None
    changelog = os.environ.get("STAMPANTE_CHANGELOG",
                               os.path.join(os.path.dirname(__file__), "..", "CHANGELOG.md"))

    # I soci stanno nel database (0.10.0: nel codice non c'è più nessun nome). STAMPANTE_SOCI serve a
    # preparare un database nuovo: aggiunge chi manca, senza cambiare chi c'è già. Finché non creano il
    # loro accesso hanno la password vuota e non possono entrare.
    soci = soci_da_ambiente()
    for nome, colore, admin, _ in soci:
        conn.execute("INSERT INTO persone(nome, colore, pw_hash, admin) VALUES (?,?,'',?) ON CONFLICT(nome) DO NOTHING",
                     (nome, colore, admin))
    # Regole di partenza e gestore si scrivono nel database appena il gruppo esiste (poi si cambiano dall'app).
    prepara_regole(conn, next((nome for nome, _, _, ospite in soci if ospite), None))
    # Database senza nessuno: il gruppo si crea dall'app, al primo avvio guidato. Chi lo fa deve conoscere
    # questo codice (scritto qui nel registro del container, o scelto con STAMPANTE_CODICE_AVVIO): così il
    # primo che arriva sull'indirizzo non può prendersi l'app.
    codice_avvio = None
    if conn.execute("SELECT count(*) FROM persone").fetchone()[0] >= 2:
        try:
            conn.execute("INSERT OR IGNORE INTO impostazioni(chiave, valore) VALUES ('gestore', ?)", (carica_regole(conn).ospite,))
        except ValueError as e:                   # regole incoerenti: l'app parte lo stesso e lo dice
            print(f"Regole dei conti da sistemare in Impostazioni: {e}", flush=True)
    elif not conn.execute("SELECT 1 FROM persone").fetchone():
        codice_avvio = os.environ.get("STAMPANTE_CODICE_AVVIO") or secrets.token_hex(4)
        print(f"Nessun gruppo nel database: aprire l'app e seguire il primo avvio. First start code / Codice per il primo avvio: {codice_avvio}", flush=True)
    app.state.codice_avvio = codice_avvio
    conn.commit()

    def db():
        with lock:
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def utente(request: Request, c=Depends(db)) -> dict:
        token = request.cookies.get(COOKIE)
        auth = request.headers.get("authorization", "")
        if not token and auth.lower().startswith("bearer "):
            token = auth[7:]
        u = utente_da_token(c, token)
        if not u:
            raise HTTPException(401, "Accesso richiesto")
        return u

    def persone(c) -> list:
        return [r["nome"] for r in c.execute("SELECT nome FROM persone ORDER BY rowid")]

    def controlla_socio(c, nome: str, anche_ex: bool = False) -> str:
        """Il nome di un socio di oggi. Con `anche_ex` vale anche chi è uscito dal gruppo (i suoi conti restano)."""
        if nome not in persone(c):
            raise HTTPException(422, f"'{nome}' non è un socio")
        if not anche_ex and nome not in soci_attivi(c):
            raise HTTPException(422, f"{nome} non fa più parte del gruppo")
        return nome

    # I vincoli del Magazzino stanno anche nel database (indici unici e trigger): se scattano,
    # la richiesta viene annullata per intero e il socio vede il motivo.
    @app.exception_handler(sqlite3.IntegrityError)
    async def vincolo_violato(request: Request, exc: sqlite3.IntegrityError):
        testo = str(exc)
        if "associazione_attiva" in testo or "associazioni.spool_id" in testo or "associazioni.materiale_id" in testo:
            testo = "Lo spool o la bobina hanno già un'associazione attiva"
        elif "posizioni.materiale_id" in testo:
            testo = "La bobina è già in un'altra posizione"
        return JSONResponse({"detail": testo}, status_code=409)

    # --- stato del servizio (senza accesso) ---

    @app.get("/api/salute")
    def salute():
        return {"ok": True, "versione": __version__}

    @app.get("/api/versione")
    def versione():
        return {"versione": __version__}

    @app.get("/api/changelog")
    def leggi_changelog():
        try:
            with open(changelog, encoding="utf-8") as f:
                return {"versione": __version__, "testo": f.read()}
        except OSError:
            return {"versione": __version__, "testo": "Registro delle modifiche non disponibile."}

    # --- strumenti per le aree: il database fuori dalla dipendenza `db` (richieste asincrone, accesso, file) ---
    percorso_db = db_path or DB_PATH

    async def _in_lock(fn):
        """Per le richieste asincrone: il lock del database (threading.Lock) si prende in un thread a parte.
        Prenderlo direttamente nell'event loop lo bloccava: se intanto una richiesta normale aveva il lock e
        doveva ancora chiudere la sua dipendenza `db` (che passa dall'event loop), il server restava fermo per
        sempre (0.8.2: caricamento di un timelapse bloccato e app che non rispondeva più)."""
        return await run_in_threadpool(_sotto_lock, fn)

    def _sotto_lock(fn):
        with lock:
            try:
                risultato = fn(conn)
                conn.commit()
                return risultato
            except Exception:
                conn.rollback()
                raise

    def _utente_da_richiesta(request: Request, c) -> dict:
        token = request.cookies.get(COOKIE)
        auth = request.headers.get("authorization", "")
        if not token and auth.lower().startswith("bearer "):
            token = auth[7:]
        u = utente_da_token(c, token)
        if not u:
            raise HTTPException(401, "Accesso richiesto")
        return u

    # Le aree dell'API (app/api/): ognuna registra i suoi indirizzi e pubblica nel nucleo le funzioni
    # che servono alle altre. L'ordine è quello di sempre (conta per l'avvio: pulizia degli allegati, backup).
    nucleo = Nucleo(cartella_allegati=cartella_allegati, codice_invito=codice_invito, conn=conn, db_path=db_path, stato=app.state,
                    lock=lock, percorso_db=percorso_db, secure=secure)
    nucleo.pubblica(locals())
    for area in AREE:
        area.monta(app, nucleo)

    # Cache: pagina, codice e stile vanno sempre ricontrollati (Cloudflare e il telefono non devono
    # tenere versioni vecchie); font e immagini possono restare in cache una settimana.
    @app.middleware("http")
    async def intestazioni_cache(request: Request, call_next):
        risposta = await call_next(request)
        percorso = request.url.path
        if percorso.startswith(("/api/allegati/", "/api/aspetto/copertina")) and \
                risposta.headers.get("Cache-Control", "").startswith(("private", "public")):
            pass                                  # file con indirizzo proprio: la cache la decide chi li serve
        elif percorso.startswith("/api/"):
            risposta.headers["Cache-Control"] = "no-store"
        elif percorso.startswith(("/font/", "/img/", "/icone/")):
            risposta.headers["Cache-Control"] = "public, max-age=604800"
        else:
            risposta.headers["Cache-Control"] = "no-cache, must-revalidate"
        # Intestazioni di sicurezza (0.9.3): niente codice da altri siti, niente app dentro una cornice altrui.
        risposta.headers.setdefault("X-Content-Type-Options", "nosniff")
        risposta.headers.setdefault("X-Frame-Options", "DENY")
        risposta.headers.setdefault("Referrer-Policy", "same-origin")
        if not percorso.startswith(("/docs", "/openapi.json")):     # la documentazione (solo in sviluppo) usa un CDN
            risposta.headers.setdefault("Content-Security-Policy", CSP)
        return risposta

    # interfaccia web (cartella web/), servita per ultima così non copre le API
    web = os.environ.get("STAMPANTE_WEB", os.path.join(os.path.dirname(__file__), "..", "web"))

    @app.get("/", include_in_schema=False)
    @app.get("/index.html", include_in_schema=False)
    def pagina():
        """La pagina con il numero di versione negli indirizzi degli script e di stile.css: a ogni versione
        cambiano gli indirizzi e nessuna cache (telefono o Cloudflare) può servire i file vecchi."""
        marchio = _sotto_lock(nucleo.leggi_aspetto)["marchio"]
        with open(os.path.join(web, "index.html"), encoding="utf-8") as f:
            return HTMLResponse(f.read().replace("__VERSIONE__", __version__).replace("__MARCHIO__", html.escape(marchio)))

    if os.path.isdir(web):
        app.mount("/", StaticFiles(directory=web, html=True), name="web")

    return app
