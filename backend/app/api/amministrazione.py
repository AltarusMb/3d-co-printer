"""Amministrazione: note di sviluppo, regole dei conti, registro, copia dei dati, backup giornaliero."""
from __future__ import annotations

import json
import os
import secrets
import sqlite3
import tempfile
import threading
import time
import zipfile

from datetime import date
from fastapi import Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from .. import __version__
from ..comune import Flusso, ORE_MINIME_PRENOTAZIONE
from ..db import adesso, backup, registra
from ..schemi import NotaIn, NotaModificaIn, RegoleIn
from ..servizi import CAMPI_REGOLE, carica_regole, info_consumo, salva_regole, storico_regole


def monta(app, nucleo) -> None:
    _sotto_lock, _utente_da_richiesta, conn, controlla_socio, db = nucleo._sotto_lock, nucleo._utente_da_richiesta, nucleo.conn, nucleo.controlla_socio, nucleo.db
    db_path, lock, percorso_db, utente = nucleo.db_path, nucleo.lock, nucleo.percorso_db, nucleo.utente

    # --- note di sviluppo (solo amministratore): appunti per chi sviluppa, scritti dal box fluttuante ---
    percorso_note = os.environ.get("STAMPANTE_NOTE") or os.path.join(
        os.path.dirname(os.path.abspath(percorso_db)) if percorso_db != ":memory:" else tempfile.mkdtemp(prefix="note-"),
        "_note", "NOTE_SVILUPPO.md")   # fuori dalla cartella allegati, che la pulizia dei file orfani svuota
    app.state.file_note = percorso_note
    STATI_NOTA = {"aperta": "Da fare", "in_lavorazione": "In lavorazione", "fatta": "Fatte", "scartata": "Scartate"}

    def solo_admin(u):
        if not u["admin"]:
            raise HTTPException(403, "Solo per l'amministratore")

    def _scrivi_markdown_note(c) -> None:
        note = [dict(r) for r in c.execute("SELECT * FROM note_sviluppo ORDER BY id")]
        aperte = sum(1 for n in note if n["stato"] in ("aperta", "in_lavorazione"))
        righe = ["# Note di sviluppo — App Stampante 3D", "",
                 "Scritte dall'amministratore dal box fluttuante dell'app. File rigenerato a ogni nota: non modificarlo a mano",
                 "(lo stato si cambia con PATCH /api/note/<id>).", "",
                 f"**{aperte} da fare** su {len(note)} note · aggiornato {adesso()}", ""]
        for stato, titolo in STATI_NOTA.items():
            gruppo = [n for n in note if n["stato"] == stato]
            if not gruppo:
                continue
            righe += [f"## {titolo} ({len(gruppo)})", ""]
            for n in (reversed(gruppo) if stato in ("fatta", "scartata") else gruppo):
                ctx = json.loads(n["contesto"] or "{}")
                dettagli = [f"{k}: {v}" for k, v in ctx.items() if v not in (None, "", [])]
                righe.append(f"### #{n['id']} · {n['creato']} · {n['pagina'] or '?'} · v{n['versione'] or '?'}")
                if dettagli:
                    righe.append(f"*{' · '.join(dettagli)}*  ")
                if n["url"]:
                    righe.append(f"`{n['url']}`")
                righe += ["", n["testo"].strip(), ""]
                if n["risposta"]:
                    righe += [f"> **Risposta ({n['aggiornato']}):** {n['risposta'].strip()}", ""]
        try:
            os.makedirs(os.path.dirname(percorso_note), exist_ok=True)
            with open(percorso_note, "w", encoding="utf-8") as f:
                f.write("\n".join(righe))
        except OSError as e:                      # il file è una comodità: la nota resta comunque nel database
            print(f"Note di sviluppo: file non scritto ({e})", flush=True)

    @app.get("/api/note")
    def elenco_note(u=Depends(utente), c=Depends(db)):
        solo_admin(u)
        return [dict(r) | {"contesto": json.loads(r["contesto"] or "{}")}
                for r in c.execute("SELECT * FROM note_sviluppo ORDER BY id DESC LIMIT 300")]

    @app.post("/api/note", status_code=201)
    def nuova_nota(dati: NotaIn, u=Depends(utente), c=Depends(db)):
        solo_admin(u)
        if not dati.testo.strip():
            raise HTTPException(422, "La nota è vuota")
        ora = adesso()
        nid = c.execute("INSERT INTO note_sviluppo(testo, pagina, url, versione, contesto, autore, creato, aggiornato) VALUES (?,?,?,?,?,?,?,?)",
                        (dati.testo.strip(), (dati.pagina or "")[:60], (dati.url or "")[:400], __version__,
                         json.dumps(dati.contesto or {}, ensure_ascii=False)[:4000], u["nome"], ora, ora)).lastrowid
        _scrivi_markdown_note(c)
        return {"id": nid}

    @app.patch("/api/note/{nid}")
    def modifica_nota(nid: int, dati: NotaModificaIn, u=Depends(utente), c=Depends(db)):
        """Lo sviluppo segna una nota come presa in carico, fatta o scartata, con una risposta."""
        solo_admin(u)
        valori = dati.model_dump(exclude_none=True)
        if not valori:
            return {"ok": True}
        insiemi = ", ".join(f"{k} = ?" for k in valori)
        if c.execute(f"UPDATE note_sviluppo SET {insiemi}, aggiornato = ? WHERE id = ?", (*valori.values(), adesso(), nid)).rowcount == 0:
            raise HTTPException(404, "Nota non trovata")
        _scrivi_markdown_note(c)
        return {"ok": True}

    # --- regole e registro ---

    @app.get("/api/regole")
    def leggi_regole(u=Depends(utente), c=Depends(db)):
        r = carica_regole(c)
        return {k: str(getattr(r, k)) for k in CAMPI_REGOLE} | {
            "ore_minime_prenotazione": str(ORE_MINIME_PRENOTAZIONE),
            "consumo": info_consumo(c),
            "storico": storico_regole(c)}

    @app.put("/api/regole")
    def modifica_regole(dati: RegoleIn, u=Depends(utente), c=Depends(db)):
        if not u["admin"]:
            raise HTTPException(403, "Le regole le cambia solo l'amministratore")
        campi_consumo = {"consumo_stimato_w", "consumo_misurato_w", "misurato_il", "fonte_consumo"}
        valori = dati.model_dump(exclude_none=True, exclude={"valide_dal"} | campi_consumo)
        inviati = dati.model_dump(exclude_unset=True)
        consumo = None
        if campi_consumo & inviati.keys():
            consumo = {"stimato_w": dati.consumo_stimato_w, "fonte": dati.fonte_consumo,
                       "misurato_il": dati.misurato_il.isoformat() if dati.misurato_il else None}
            if "consumo_misurato_w" in inviati:
                consumo["misurato_w"] = dati.consumo_misurato_w      # anche None: misura cancellata
            valori.pop("consumo_kw", None)
        if "ospite" in valori:
            controlla_socio(c, valori["ospite"])
        nucleo.richiedi_aperto(c, dati.valide_dal or date.today(), "regole che valgono da quel giorno")
        try:
            r = salva_regole(c, valori, dati.valide_dal, u["nome"], consumo)
        except ValueError as e:
            raise HTTPException(422, str(e))
        registra(c, u["nome"], "regole modificate", {"valide_dal": dati.valide_dal or date.today(), **valori,
                                                     **({"consumo": consumo} if consumo else {})})
        return {k: str(getattr(r, k)) for k in CAMPI_REGOLE}

    @app.get("/api/registro")
    def leggi_registro(limite: int = 100, u=Depends(utente), c=Depends(db)):
        return [dict(r) for r in c.execute("SELECT * FROM registro ORDER BY id DESC LIMIT ?",
                                           (max(1, min(limite, 1000)),))]

    # --- esportazione dei dati (0.9.3): l'amministratore scarica uno zip con il database e gli allegati ---
    # Lo zip si scrive mentre viene spedito: né memoria né disco in più (il container ha 256 MB e /tmp è in RAM).
    # La copia del database non contiene le sessioni aperte. Per ripristinare: backend/prova_ripristino.py.

    LEGGIMI_ESPORTA = (
        "Copia dei dati dell'app Stampante 3D condivisa.\r\n\r\n"
        "stampante.db   il database (conti, bobine, stampe, prenotazioni, registro)\r\n"
        "allegati/      foto, video e file delle stampe\r\n\r\n"
        "Per ripristinare: fermare il container, mettere stampante.db e la cartella allegati nella\r\n"
        "cartella dati dell'app (al posto di quelli presenti) e riavviare. Tutti dovranno rientrare con\r\n"
        "la propria password. Per controllare prima una copia: backend/prova_ripristino.py <questo zip>.\r\n")

    @app.get("/api/esporta")
    def esporta_dati(request: Request, allegati: bool = True):
        cartella = tempfile.gettempdir() if percorso_db == ":memory:" else os.path.dirname(os.path.abspath(percorso_db))
        copia = os.path.join(cartella, f"esporta-{secrets.token_hex(6)}.tmp")

        def prepara(c):
            u = _utente_da_richiesta(request, c)
            if not u["admin"]:
                raise HTTPException(403, "I dati li esporta solo l'amministratore")
            dest = sqlite3.connect(copia)
            try:
                with dest:
                    c.backup(dest)
                dest.execute("DELETE FROM sessioni")       # chi apre la copia non deve trovare accessi aperti
                dest.commit()
            finally:
                dest.close()
            file = [x for r in c.execute("SELECT file, miniatura FROM allegati WHERE completo = 1")
                    for x in (r["file"], r["miniatura"]) if x] if allegati else []
            registra(c, u["nome"], "dati esportati", {"allegati": allegati, "file": len(file)})
            return file
        try:
            file = _sotto_lock(prepara)
        except Exception:
            if os.path.exists(copia):
                os.remove(copia)
            raise

        def genera():
            flusso = Flusso()
            try:
                with zipfile.ZipFile(flusso, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
                    z.writestr("LEGGIMI.txt", LEGGIMI_ESPORTA + f"\r\nVersione dell'app: {__version__} - esportato il {adesso()}\r\n")
                    voci = [("stampante.db", copia, zipfile.ZIP_DEFLATED)] + [
                        ("allegati/" + rel.replace(os.sep, "/"), nucleo._percorso(rel), zipfile.ZIP_STORED) for rel in dict.fromkeys(file)]
                    for nome, percorso, compressione in voci:
                        try:
                            info = zipfile.ZipInfo.from_file(percorso, nome)
                            sorgente = open(percorso, "rb")
                        except OSError:
                            continue                       # file tolto nel frattempo: si salta
                        info.compress_type = compressione
                        with sorgente, z.open(info, "w", force_zip64=True) as dentro:
                            while blocco := sorgente.read(1024 * 1024):
                                dentro.write(blocco)
                                yield flusso.prendi()
                        yield flusso.prendi()
                yield flusso.prendi()
            finally:
                if os.path.exists(copia):
                    os.remove(copia)
        nome = f"stampante3d-dati-{date.today().isoformat()}.zip"
        return StreamingResponse(genera(), media_type="application/zip",
                                 headers={"Content-Disposition": f'attachment; filename="{nome}"'})

    # backup giornaliero del database (sul NAS: STAMPANTE_BACKUP=/dati/backup)
    cartella_backup = os.environ.get("STAMPANTE_BACKUP")
    if cartella_backup and db_path != ":memory:":
        def ciclo_backup():
            while True:
                try:
                    with lock:
                        backup(conn, cartella_backup)
                except Exception as e:          # un backup fallito non deve fermare l'app
                    print(f"Backup non riuscito: {e}", flush=True)
                time.sleep(24 * 3600)
        threading.Thread(target=ciclo_backup, daemon=True, name="backup").start()

    nucleo.pubblica(locals())
