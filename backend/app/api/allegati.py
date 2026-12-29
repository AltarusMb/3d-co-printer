"""Allegati: foto, video e file 3D caricati a pezzi; lettura dei .3mf."""
from __future__ import annotations

import os
import shutil
import tempfile
import time

from datetime import datetime, timedelta
from fastapi import Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from ..comune import nuovo_id
from ..db import adesso, registra
from ..schemi import AllegatoIn
from ..tremf import File3mfNonValido, analizza as analizza_3mf, anteprima as anteprima_3mf


def monta(app, nucleo) -> None:
    _in_lock, _utente_da_richiesta, cartella_allegati, conn = nucleo._in_lock, nucleo._utente_da_richiesta, nucleo.cartella_allegati, nucleo.conn
    db, percorso_db, utente = nucleo.db, nucleo.percorso_db, nucleo.utente

    # --- allegati: foto, video, file 3D (0.8.2, Specifiche/Decisioni_Archivio_0.8.md) ---
    # Caricamento "a pezzi" scritto direttamente su disco: niente librerie in più, poca memoria
    # (container da 256 MB) e nessun problema col limite di 100 MB per richiesta di Cloudflare.
    # La lettura dei pezzi e lo scaricamento dei file avvengono FUORI dal lock del database.

    ESTENSIONI = {".jpg": ("foto", "image/jpeg"), ".jpeg": ("foto", "image/jpeg"), ".png": ("foto", "image/png"),
                  ".webp": ("foto", "image/webp"), ".gif": ("foto", "image/gif"), ".heic": ("foto", "image/heic"),
                  ".heif": ("foto", "image/heif"), ".mp4": ("video", "video/mp4"), ".m4v": ("video", "video/mp4"),
                  ".mov": ("video", "video/quicktime"), ".webm": ("video", "video/webm"),
                  ".3mf": ("modello", "model/3mf"), ".stl": ("modello", "model/stl"), ".step": ("modello", "model/step"),
                  ".stp": ("modello", "model/step"), ".obj": ("modello", "model/obj"), ".gcode": ("modello", "text/plain"),
                  ".pdf": ("altro", "application/pdf")}
    IN_LINEA = {"image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/quicktime", "video/webm"}
    MAX_ALLEGATO = int(os.environ.get("STAMPANTE_MAX_ALLEGATO_MB", "200")) * 1024 * 1024
    MAX_PEZZO = 16 * 1024 * 1024
    MAX_MINIATURA = 1024 * 1024
    CACHE_FILE = {"Cache-Control": "private, max-age=604800", "X-Content-Type-Options": "nosniff"}
    base_allegati = cartella_allegati or os.environ.get("STAMPANTE_ALLEGATI") or (
        os.path.join(os.path.dirname(os.path.abspath(percorso_db)), "allegati") if percorso_db != ":memory:"
        else tempfile.mkdtemp(prefix="allegati-"))
    os.makedirs(base_allegati, exist_ok=True)
    app.state.allegati = base_allegati

    def _percorso(rel: str) -> str:
        return os.path.join(base_allegati, rel)

    def _rimuovi_file(r) -> None:
        for rel in (r["file"], r["miniatura"]):
            if rel:
                try:
                    os.remove(_percorso(rel))
                except OSError:
                    pass

    def _scrivi_file(rel: str, offset: int | None, dati: bytes) -> None:
        with open(_percorso(rel), "wb" if offset is None else "r+b") as f:
            if offset is not None:
                f.seek(offset)
            f.write(dati)

    def _allegato(c, u, aid: str):
        """Un allegato che chi chiede può vedere (quelli di bozze altrui o caricamenti altrui in corso non esistono)."""
        r = c.execute("SELECT a.*, s.bozza, s.creata_da AS autore_stampa FROM allegati a "
                      "LEFT JOIN stampe s ON s.id = a.stampa_id WHERE a.id = ?", (aid,)).fetchone()
        if not r or (r["stampa_id"] is None and r["caricato_da"] != u["nome"]) or \
                (r["stampa_id"] and r["bozza"] and r["autore_stampa"] != u["nome"]):
            raise HTTPException(404, "Allegato non trovato")
        return r

    def _puo_gestire_allegato(u, r) -> bool:
        return bool(u["admin"]) or r["caricato_da"] == u["nome"] or r["autore_stampa"] == u["nome"]

    def _allegato_json(r) -> dict:
        return {"id": r["id"], "tipo": r["tipo"], "nome": r["nome"], "mime": r["mime"], "dimensione": r["dimensione"],
                "miniatura": bool(r["miniatura"]) or r["nome"].lower().endswith(".3mf"), "in_linea": r["mime"] in IN_LINEA,
                "copertina": bool(r["copertina"]), "piatto": r["piatto"], "caricato_da": r["caricato_da"], "caricato": r["caricato"]}

    def _rgb(colore):
        h = (colore or "").lstrip("#")[:6]
        try:
            return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
        except ValueError:
            return None

    def _con_proposte(c, analisi: dict) -> dict:
        """Per ogni filamento del .3mf propone la bobina attiva più simile: stesso materiale, colore più vicino; a parità di
        materiale, prima tra quelle montate in stampante (1.2.0), poi nel magazzino."""
        caricate = nucleo.bobine_in_stampante(c)
        bobine = [dict(r) for r in c.execute("SELECT id, nome, materiale, colore FROM bobine WHERE stato = 'attivo'")]
        for piatto in analisi["piatti"]:
            for f in piatto["filamenti"]:
                rgb = _rgb(f["colore"])
                distanza = lambda b: sum((x - y) ** 2 for x, y in zip(rgb, _rgb(b["colore"]))) if rgb and _rgb(b["colore"]) else 10 ** 6
                stesso = [b for b in bobine if (b["materiale"] or "").lower() == f["tipo"].lower()]
                in_stampante = [b for b in stesso if b["id"] in caricate]
                scelta = min(in_stampante or stesso or bobine, key=distanza, default=None)
                f["proposta"] = {"bobina_id": scelta["id"], "nome": scelta["nome"], "stesso_materiale": bool(stesso),
                                 "in_stampante": bool(scelta and scelta["id"] in caricate)} if scelta else None
        return analisi

    def _analisi(c, r) -> dict:
        try:
            return _con_proposte(c, analizza_3mf(_percorso(r["file"]), r["nome"]))
        except File3mfNonValido as e:
            return {"errore": str(e)}

    def _collega_allegati(c, sid: str, ids: list, u, piatto: int | None) -> None:
        """Collega a una stampa gli allegati scelti (caricamenti in corso o file di un'altra stampa, es. altri piatti dello
        stesso .3mf): un file già collegato altrove viene duplicato con un collegamento fisso, senza occupare altro spazio."""
        for aid in dict.fromkeys(ids):
            r = _allegato(c, u, aid)
            if not r["completo"]:
                raise HTTPException(409, f"{r['nome']}: caricamento non finito")
            if r["stampa_id"] is None:
                c.execute("UPDATE allegati SET stampa_id = ?, piatto = ? WHERE id = ?", (sid, piatto, aid))
                continue
            if r["stampa_id"] == sid:
                continue
            nuovo = nuovo_id("all")
            rel = os.path.join(nuovo[-2:], nuovo + os.path.splitext(r["file"])[1])
            os.makedirs(os.path.dirname(_percorso(rel)), exist_ok=True)
            try:
                os.link(_percorso(r["file"]), _percorso(rel))
            except OSError:
                shutil.copyfile(_percorso(r["file"]), _percorso(rel))
            c.execute("INSERT INTO allegati(id, stampa_id, tipo, nome, mime, dimensione, ricevuti, file, miniatura, copertina, piatto, "
                      "caricato_da, caricato, completo) VALUES (?,?,?,?,?,?,?,?,NULL,0,?,?,?,1)",
                      (nuovo, sid, r["tipo"], r["nome"], r["mime"], r["dimensione"], r["dimensione"], rel,
                       piatto if piatto is not None else r["piatto"], u["nome"], adesso()))

    def _allegati_di(c, sid: str) -> list:
        return c.execute("SELECT * FROM allegati WHERE stampa_id = ? AND completo = 1 "
                         "ORDER BY CASE tipo WHEN 'foto' THEN 0 WHEN 'video' THEN 1 WHEN 'modello' THEN 2 ELSE 3 END, caricato",
                         (sid,)).fetchall()

    def _copertina(righe) -> str | None:
        esplicita = [r for r in righe if r["copertina"]]
        if esplicita:
            return esplicita[0]["id"]
        for tipo in ("foto", "video"):
            for r in righe:
                if r["tipo"] == tipo and (r["miniatura"] or (tipo == "foto" and r["mime"] in IN_LINEA)):
                    return r["id"]
        return next((r["id"] for r in righe if r["nome"].lower().endswith(".3mf")), None)

    def _rimuovi_allegati_stampa(c, sid: str) -> None:
        for r in c.execute("SELECT * FROM allegati WHERE stampa_id = ?", (sid,)).fetchall():
            _rimuovi_file(r)

    # caricamenti abbandonati da più di un giorno: via (file e righe)
    soglia = (datetime.now() - timedelta(days=1)).isoformat(timespec="seconds")
    for r in conn.execute("SELECT * FROM allegati WHERE (completo = 0 OR stampa_id IS NULL) AND caricato < ?", (soglia,)).fetchall():
        _rimuovi_file(r)
        conn.execute("DELETE FROM allegati WHERE id = ?", (r["id"],))
    conn.commit()

    def pulisci_file_orfani(eta_minima_s: int = 24 * 3600) -> list:
        """File nella cartella allegati che nessuna riga conosce più (es. un caricamento interrotto da un
        riavvio: la riga non è mai stata salvata ma il file vuoto sì). Si tolgono solo se vecchi di un giorno,
        per non toccare un caricamento appena iniziato."""
        noti = {os.path.normpath(x) for r in conn.execute("SELECT file, miniatura FROM allegati") for x in (r["file"], r["miniatura"]) if x}
        limite, tolti = time.time() - eta_minima_s, []
        for cartella, _, nomi in os.walk(base_allegati):
            for nome in nomi:
                assoluto = os.path.join(cartella, nome)
                rel = os.path.normpath(os.path.relpath(assoluto, base_allegati))
                try:
                    if rel not in noti and os.path.getmtime(assoluto) < limite:
                        os.remove(assoluto)
                        tolti.append(rel)
                except OSError:
                    pass
        return tolti

    app.state.pulisci_file_orfani = pulisci_file_orfani
    orfani = pulisci_file_orfani()
    if orfani:
        print(f"Allegati: tolti {len(orfani)} file senza stampa: {', '.join(orfani)}", flush=True)

    @app.post("/api/allegati", status_code=201)
    def nuovo_allegato(dati: AllegatoIn, u=Depends(utente), c=Depends(db)):
        """Inizia un caricamento: poi si mandano i pezzi e si chiude con /fine."""
        est = os.path.splitext(dati.nome.lower())[1]
        if est not in ESTENSIONI:
            raise HTTPException(415, "Tipo di file non ammesso: foto, video, .3mf, .stl, .step, .obj, .gcode o .pdf")
        if dati.dimensione > MAX_ALLEGATO:
            raise HTTPException(413, f"Il file supera il limite di {MAX_ALLEGATO // (1024 * 1024)} MB")
        if dati.stampa_id:
            nucleo._riga_stampa(c, dati.stampa_id, u)        # chiunque aggiunge alle stampe definitive; alle bozze solo l'autore
        tipo, mime = ESTENSIONI[est]
        aid = nuovo_id("all")
        rel = os.path.join(aid[-2:], aid + est)
        os.makedirs(os.path.dirname(_percorso(rel)), exist_ok=True)
        with open(_percorso(rel), "wb") as f:
            f.truncate(0)
        nome = os.path.basename(dati.nome.replace("\\", "/"))[:200]
        c.execute("INSERT INTO allegati(id, stampa_id, tipo, nome, mime, dimensione, file, caricato_da, caricato) VALUES (?,?,?,?,?,?,?,?,?)",
                  (aid, dati.stampa_id, tipo, nome, mime, dati.dimensione, rel, u["nome"], adesso()))
        return {"id": aid, "pezzo": 8 * 1024 * 1024, "tipo": tipo}

    @app.put("/api/allegati/{aid}/pezzo")
    async def pezzo_allegato(aid: str, offset: int, request: Request):
        lung = int(request.headers.get("content-length") or 0)
        if lung <= 0 or lung > MAX_PEZZO:
            raise HTTPException(413, "Pezzo troppo grande")
        dati = await request.body()                 # letto prima di prendere il lock
        if len(dati) != lung:
            raise HTTPException(400, "Pezzo incompleto")

        def controlla(c):
            u = _utente_da_richiesta(request, c)
            r = c.execute("SELECT * FROM allegati WHERE id = ?", (aid,)).fetchone()
            if not r or r["caricato_da"] != u["nome"]:
                raise HTTPException(404, "Caricamento non trovato")
            if r["completo"]:
                raise HTTPException(409, "Caricamento già finito")
            if offset != r["ricevuti"]:
                raise HTTPException(409, f"Atteso il pezzo da {r['ricevuti']} byte")
            if offset + len(dati) > r["dimensione"]:
                raise HTTPException(413, "Il file è più grande di quanto dichiarato")
            return r
        r = await _in_lock(controlla)
        await run_in_threadpool(_scrivi_file, r["file"], offset, dati)
        await _in_lock(lambda c: c.execute("UPDATE allegati SET ricevuti = ? WHERE id = ? AND ricevuti = ?", (offset + len(dati), aid, offset)))
        return {"ricevuti": offset + len(dati)}

    @app.post("/api/allegati/{aid}/fine")
    def fine_allegato(aid: str, u=Depends(utente), c=Depends(db)):
        r = c.execute("SELECT * FROM allegati WHERE id = ?", (aid,)).fetchone()
        if not r or r["caricato_da"] != u["nome"]:
            raise HTTPException(404, "Caricamento non trovato")
        if not r["completo"]:
            if r["ricevuti"] != r["dimensione"] or os.path.getsize(_percorso(r["file"])) != r["dimensione"]:
                raise HTTPException(409, f"Mancano dei pezzi: ricevuti {r['ricevuti']} di {r['dimensione']} byte")
            c.execute("UPDATE allegati SET completo = 1 WHERE id = ?", (aid,))
            if r["stampa_id"]:
                s = c.execute("SELECT bozza, descrizione FROM stampe WHERE id = ?", (r["stampa_id"],)).fetchone()
                if s and not s["bozza"]:
                    registra(c, u["nome"], "allegato aggiunto", {"stampa": r["stampa_id"], "titolo": s["descrizione"], "file": r["nome"]})
        r = _allegato(c, u, aid)
        return {"allegato": _allegato_json(r), "analisi": _analisi(c, r) if r["nome"].lower().endswith(".3mf") else None}

    @app.put("/api/allegati/{aid}/miniatura")
    async def miniatura_allegato(aid: str, request: Request):
        """Miniatura JPEG preparata dal telefono (foto ridotta o primo fotogramma del video)."""
        lung = int(request.headers.get("content-length") or 0)
        if lung <= 0 or lung > MAX_MINIATURA:
            raise HTTPException(413, "Miniatura troppo grande")
        dati = await request.body()
        if dati[:3] != b"\xff\xd8\xff":
            raise HTTPException(415, "La miniatura deve essere un JPEG")

        def controlla(c):
            u = _utente_da_richiesta(request, c)
            r = _allegato(c, u, aid)
            if r["caricato_da"] != u["nome"]:
                raise HTTPException(403, "La miniatura la manda chi ha caricato il file")
            return r
        r = await _in_lock(controlla)
        rel = os.path.join(aid[-2:], aid + "_min.jpg")
        await run_in_threadpool(_scrivi_file, rel, None, dati)
        await _in_lock(lambda c: c.execute("UPDATE allegati SET miniatura = ? WHERE id = ?", (rel, aid)))
        return {"ok": True}

    @app.get("/api/allegati/spazio")
    def spazio_allegati(u=Depends(utente), c=Depends(db)):
        r = c.execute("SELECT count(*) AS n, COALESCE(sum(dimensione), 0) AS byte FROM allegati WHERE completo = 1").fetchone()
        return {"file": r["n"], "byte": r["byte"], "liberi": shutil.disk_usage(base_allegati).free,
                "limite_mb": MAX_ALLEGATO // (1024 * 1024)}

    @app.get("/api/allegati/{aid}/file")
    async def file_allegato(aid: str, request: Request):
        r = await _in_lock(lambda c: _allegato(c, _utente_da_richiesta(request, c), aid))
        if not r["completo"]:
            raise HTTPException(409, "Caricamento non finito")
        # immagini e video si aprono nel browser; tutto il resto si scarica e basta (mai eseguito)
        return FileResponse(_percorso(r["file"]), media_type=r["mime"] if r["mime"] in IN_LINEA else "application/octet-stream",
                            filename=r["nome"], content_disposition_type="inline" if r["mime"] in IN_LINEA else "attachment",
                            headers=CACHE_FILE)

    @app.get("/api/allegati/{aid}/miniatura")
    async def vedi_miniatura(aid: str, request: Request):
        r = await _in_lock(lambda c: _allegato(c, _utente_da_richiesta(request, c), aid))
        if r["miniatura"] and os.path.exists(_percorso(r["miniatura"])):
            return FileResponse(_percorso(r["miniatura"]), media_type="image/jpeg", headers=CACHE_FILE)
        if r["nome"].lower().endswith(".3mf"):
            png = await run_in_threadpool(anteprima_3mf, _percorso(r["file"]), r["piatto"] or 1)
            if png:
                return Response(png, media_type="image/png", headers=CACHE_FILE)
        raise HTTPException(404, "Nessuna miniatura")

    @app.get("/api/allegati/{aid}/piatto/{indice}")
    async def anteprima_piatto(aid: str, indice: int, request: Request):
        r = await _in_lock(lambda c: _allegato(c, _utente_da_richiesta(request, c), aid))
        png = await run_in_threadpool(anteprima_3mf, _percorso(r["file"]), indice) if r["nome"].lower().endswith(".3mf") and r["completo"] else None
        if not png:
            raise HTTPException(404, "Anteprima non disponibile")
        return Response(png, media_type="image/png", headers=CACHE_FILE)

    @app.get("/api/allegati/{aid}/analisi")
    def analisi_allegato(aid: str, u=Depends(utente), c=Depends(db)):
        r = _allegato(c, u, aid)
        if not r["nome"].lower().endswith(".3mf") or not r["completo"]:
            raise HTTPException(422, "Non è un .3mf caricato")
        return _analisi(c, r)

    @app.put("/api/allegati/{aid}/copertina")
    def scegli_copertina(aid: str, u=Depends(utente), c=Depends(db)):
        r = _allegato(c, u, aid)
        if not r["stampa_id"]:
            raise HTTPException(409, "Il file non è ancora collegato a una stampa")
        if not _puo_gestire_allegato(u, r):
            raise HTTPException(403, "La copertina la sceglie chi ha registrato la stampa, chi ha caricato il file o l'amministratore")
        c.execute("UPDATE allegati SET copertina = (id = ?) WHERE stampa_id = ?", (aid, r["stampa_id"]))
        return {"ok": True}

    @app.delete("/api/allegati/{aid}")
    def elimina_allegato(aid: str, u=Depends(utente), c=Depends(db)):
        r = _allegato(c, u, aid)
        if r["stampa_id"] and not _puo_gestire_allegato(u, r):
            raise HTTPException(403, "Lo elimina chi l'ha caricato, chi ha registrato la stampa o l'amministratore")
        c.execute("DELETE FROM allegati WHERE id = ?", (aid,))
        _rimuovi_file(r)
        if r["stampa_id"] and not r["bozza"]:
            registra(c, u["nome"], "allegato eliminato", {"stampa": r["stampa_id"], "file": r["nome"]})
        return {"ok": True}

    nucleo.pubblica(locals())
