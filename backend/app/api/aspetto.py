"""Aspetto: nome in alto, titolo, frase di ingresso, valuta e immagine di copertina dell'app.
Niente di tutto questo sta nel codice: lo sceglie l'amministratore e resta nei dati (0.10.0).
"""
from __future__ import annotations

import json
import os
import tempfile

from fastapi import Depends, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from ..comune import ASPETTO_PREDEFINITO
from ..db import registra
from ..schemi import AspettoIn


def monta(app, nucleo) -> None:
    _in_lock, _utente_da_richiesta, db = nucleo._in_lock, nucleo._utente_da_richiesta, nucleo.db
    percorso_db, utente = nucleo.percorso_db, nucleo.utente

    # La copertina sta in dati/aspetto/copertina.jpg (fuori da dati/allegati, che la pulizia dei file orfani svuota).
    # La prepara il telefono (JPEG ridotto): il server controlla solo che sia un JPEG e che non sia enorme.
    MAX_COPERTINA = 3 * 1024 * 1024
    cartella = os.environ.get("STAMPANTE_ASPETTO") or (
        os.path.join(os.path.dirname(os.path.abspath(percorso_db)), "aspetto") if percorso_db != ":memory:"
        else tempfile.mkdtemp(prefix="aspetto-"))
    file_copertina = os.path.join(cartella, "copertina.jpg")
    app.state.aspetto = cartella

    def leggi_aspetto(c) -> dict:
        """Valori scelti dall'amministratore sopra quelli predefiniti, più la copertina (None = nessuna:
        l'app mostra uno sfondo neutro). Il numero cambia a ogni immagine nuova, così nessuna cache serve la vecchia."""
        r = c.execute("SELECT valore FROM impostazioni WHERE chiave = 'aspetto'").fetchone()
        scelti = {k: v for k, v in (json.loads(r["valore"]) if r else {}).items() if k in ASPETTO_PREDEFINITO and v}
        try:
            copertina = int(os.path.getmtime(file_copertina))
        except OSError:
            copertina = None
        return {**ASPETTO_PREDEFINITO, **scelti, "copertina": copertina}

    # (La 0.10.0 copiava qui, una volta, la foto che prima stava tra i file dell'app: fatto, tolto nella 0.10.1.)

    @app.get("/api/aspetto")
    def aspetto(c=Depends(db)):
        """Senza accesso: serve anche alla schermata di ingresso."""
        return leggi_aspetto(c)

    @app.put("/api/aspetto")
    def modifica_aspetto(dati: AspettoIn, u=Depends(utente), c=Depends(db)):
        if not u["admin"]:
            raise HTTPException(403, "L'aspetto dell'app lo cambia solo l'amministratore")
        prima = {k: v for k, v in leggi_aspetto(c).items() if k != "copertina"}
        nuovi = {k: " ".join(v.split()) for k, v in dati.model_dump(exclude_none=True).items()}
        for k in ("marchio", "titolo", "valuta"):
            if k in nuovi and not nuovi[k]:
                raise HTTPException(422, "Il testo non può essere vuoto")
        dopo = {**prima, **nuovi}
        if dopo != prima:
            c.execute("INSERT OR REPLACE INTO impostazioni(chiave, valore) VALUES ('aspetto', ?)", (json.dumps(dopo, ensure_ascii=False),))
            registra(c, u["nome"], "aspetto modificato", {"prima": {k: prima[k] for k in nuovi}, "dopo": nuovi})
        return leggi_aspetto(c)

    def _scrivi_copertina(dati: bytes) -> None:
        os.makedirs(cartella, exist_ok=True)
        provvisorio = file_copertina + ".tmp"
        with open(provvisorio, "wb") as f:
            f.write(dati)
        os.replace(provvisorio, file_copertina)        # mai un file scritto a metà

    def _solo_admin(request: Request, c) -> dict:
        u = _utente_da_richiesta(request, c)
        if not u["admin"]:
            raise HTTPException(403, "L'immagine di copertina la cambia solo l'amministratore")
        return u

    @app.put("/api/aspetto/copertina")
    async def carica_copertina(request: Request):
        lung = int(request.headers.get("content-length") or 0)
        if lung <= 0 or lung > MAX_COPERTINA:
            raise HTTPException(413, f"Immagine troppo grande (al massimo {MAX_COPERTINA // (1024 * 1024)} MB)")
        dati = await request.body()                    # letto prima di prendere il lock
        if dati[:3] != b"\xff\xd8\xff":
            raise HTTPException(415, "La copertina deve essere un'immagine JPEG")
        u = await _in_lock(lambda c: _solo_admin(request, c))
        await run_in_threadpool(_scrivi_copertina, dati)
        return await _in_lock(lambda c: (registra(c, u["nome"], "copertina cambiata", {"byte": len(dati)}), leggi_aspetto(c))[1])

    @app.delete("/api/aspetto/copertina")
    def togli_copertina(u=Depends(utente), c=Depends(db)):
        if not u["admin"]:
            raise HTTPException(403, "L'immagine di copertina la cambia solo l'amministratore")
        try:
            os.remove(file_copertina)
            registra(c, u["nome"], "copertina tolta")
        except OSError:
            pass
        return leggi_aspetto(c)

    @app.get("/api/aspetto/copertina")
    def vedi_copertina():
        """Senza accesso (è lo sfondo della schermata di ingresso). L'indirizzo porta ?v=<numero>, quindi può
        restare in cache a lungo: a ogni immagine nuova il numero cambia."""
        if not os.path.isfile(file_copertina):
            raise HTTPException(404, "Nessuna immagine di copertina")
        return FileResponse(file_copertina, media_type="image/jpeg",
                            headers={"Cache-Control": "public, max-age=604800", "X-Content-Type-Options": "nosniff"})

    nucleo.pubblica(locals())
