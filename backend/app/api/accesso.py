"""Accesso: creare il proprio accesso (con invito), entrare, uscire, password, dispositivi collegati."""
from __future__ import annotations

import os
import secrets

from datetime import date, datetime
from fastapi import Depends, HTTPException, Request, Response

from ..auth import hash_password, id_sessione, nuova_sessione, verifica_password
from ..comune import COOKIE, Freno
from ..db import registra
from ..schemi import LoginIn, PasswordIn, RegistrazioneIn


def monta(app, nucleo) -> None:
    _sotto_lock, codice_invito, db = nucleo._sotto_lock, nucleo.codice_invito, nucleo.db
    secure, utente = nucleo.secure, nucleo.utente

    SOCIO_OGGI = "(al IS NULL OR al >= date('now', 'localtime'))"          # chi fa ancora parte del gruppo

    @app.get("/api/registrazione")
    def stato_registrazione(c=Depends(db)):
        """Chi può creare il proprio accesso scegliendo il nome dall'elenco. Chi ha un invito personale
        (soci aggiunti dall'app, accessi reimpostati) non compare: entra dal suo link."""
        liberi = [r["nome"] for r in c.execute(
            f"SELECT nome FROM persone WHERE pw_hash = '' AND invito IS NULL AND {SOCIO_OGGI} ORDER BY rowid")]
        return {"nomi_liberi": liberi, "serve_codice": codice_invito is not None}

    # Tentativi sbagliati: al massimo MAX_TENTATIVI per lo stesso nome dallo stesso indirizzo e quattro volte
    # tanti dallo stesso indirizzo in tutto, in un quarto d'ora (0.9.3: prima c'era un'attesa di 1 s presa
    # dentro il lock del database, che fermava l'app per tutti).
    MAX_TENTATIVI = int(os.environ.get("STAMPANTE_MAX_TENTATIVI", "5"))
    freno = Freno()
    app.state.freno = freno

    def _chiavi_freno(request: Request, nome: str) -> dict:
        ip = request.client.host if request.client else "?"
        return {f"{ip}|{nome.strip().lower()}": MAX_TENTATIVI, ip: MAX_TENTATIVI * 4}

    def _controlla_freno(chiavi: dict) -> None:
        attesa = freno.attesa(chiavi)
        if attesa:
            minuti = max(1, round(attesa / 60))
            raise HTTPException(429, f"Troppi tentativi sbagliati: riprova tra {minuti} minut{'o' if minuti == 1 else 'i'}",
                                headers={"Retry-After": str(attesa)})

    def _errore_freno(chiavi: dict) -> None:
        freno.errore(chiavi)

    def _biscotto(response: Response, token: str) -> None:
        response.set_cookie(COOKIE, token, httponly=True, secure=secure, samesite="lax", max_age=30 * 24 * 3600)

    def _dispositivo(request: Request) -> str:
        return request.headers.get("user-agent", "")

    def _token(request: Request) -> str:
        auth = request.headers.get("authorization", "")
        return request.cookies.get(COOKIE) or (auth[7:] if auth.lower().startswith("bearer ") else "")

    @app.get("/api/invito/{codice}")
    def leggi_invito(codice: str, request: Request, c=Depends(db)):
        """Chi apre il link d'invito vede per chi è (e sceglie solo la password)."""
        chiavi = _chiavi_freno(request, "invito")
        _controlla_freno(chiavi)
        r = c.execute(f"SELECT nome FROM persone WHERE invito = ? AND invito_scade > ? AND pw_hash = '' AND {SOCIO_OGGI}",
                      (codice, datetime.now().isoformat())).fetchone()
        if not r:
            freno.errore(chiavi)
            raise HTTPException(404, "Invito non valido o scaduto: chiedine uno nuovo all'amministratore")
        return {"nome": r["nome"]}

    @app.post("/api/registrazione")
    def registrazione(dati: RegistrazioneIn, request: Request, response: Response, c=Depends(db)):
        chiavi = _chiavi_freno(request, dati.nome)
        _controlla_freno(chiavi)
        r = c.execute(f"SELECT nome, pw_hash, invito, invito_scade, {SOCIO_OGGI} AS socio FROM persone WHERE nome = ?", (dati.nome,)).fetchone()
        if not r or not r["socio"]:
            raise HTTPException(422, "Nome non previsto tra i soci")
        if r["pw_hash"]:
            freno.errore(chiavi)
            raise HTTPException(409, f"{dati.nome} ha già creato il suo accesso: usa Entra")
        if r["invito"]:                           # invito personale: serve quello, e non deve essere scaduto
            if not secrets.compare_digest(dati.codice or "", r["invito"]) or (r["invito_scade"] or "") <= datetime.now().isoformat():
                freno.errore(chiavi)
                raise HTTPException(403, "Invito non valido o scaduto: chiedine uno nuovo all'amministratore")
        elif codice_invito and not secrets.compare_digest(dati.codice or "", codice_invito):
            freno.errore(chiavi)
            raise HTTPException(403, "Codice d'invito errato")
        c.execute("UPDATE persone SET pw_hash = ?, invito = NULL, invito_scade = NULL WHERE nome = ?", (hash_password(dati.password), dati.nome))
        token = nuova_sessione(c, dati.nome, _dispositivo(request))
        _biscotto(response, token)
        registra(c, dati.nome, "accesso creato")
        return {"nome": dati.nome, "token": token}

    @app.post("/api/login")
    def login(dati: LoginIn, request: Request, response: Response):
        """La password si controlla FUORI dal lock del database: un tentativo (giusto o sbagliato) non ferma gli altri."""
        chiavi = _chiavi_freno(request, dati.nome)
        _controlla_freno(chiavi)
        r = _sotto_lock(lambda c: c.execute(
            f"SELECT nome, pw_hash, {SOCIO_OGGI} AS socio FROM persone WHERE lower(nome) = lower(?) OR lower(email) = lower(?)",
            (dati.nome, dati.nome)).fetchone())
        if not r or not verifica_password(dati.password, r["pw_hash"]):
            freno.errore(chiavi)
            raise HTTPException(401, "Nome o password errati")
        if not r["socio"]:
            raise HTTPException(403, "Non fai più parte del gruppo: l'accesso è chiuso")
        freno.riuscito(next(iter(chiavi)))

        def entra(c):
            token = nuova_sessione(c, r["nome"], _dispositivo(request))
            registra(c, r["nome"], "login")
            return token
        token = _sotto_lock(entra)
        _biscotto(response, token)
        return {"nome": r["nome"], "token": token}

    @app.post("/api/logout")
    def logout(request: Request, response: Response, c=Depends(db)):
        c.execute("DELETE FROM sessioni WHERE token = ?", (_token(request),))
        response.delete_cookie(COOKIE)
        return {"ok": True}

    @app.get("/api/me")
    def me(u=Depends(utente)):
        return u

    @app.post("/api/password")
    def cambia_password(dati: PasswordIn, request: Request, u=Depends(utente), c=Depends(db)):
        chiavi = _chiavi_freno(request, u["nome"])
        _controlla_freno(chiavi)
        r = c.execute("SELECT pw_hash FROM persone WHERE nome = ?", (u["nome"],)).fetchone()
        if not verifica_password(dati.vecchia, r["pw_hash"]):
            freno.errore(chiavi)
            raise HTTPException(403, "Password attuale errata")
        c.execute("UPDATE persone SET pw_hash = ? WHERE nome = ?", (hash_password(dati.nuova), u["nome"]))
        # chiude tutte le altre sessioni aperte con la vecchia password
        c.execute("DELETE FROM sessioni WHERE nome = ? AND token != ?", (u["nome"], _token(request)))
        registra(c, u["nome"], "password cambiata")
        return {"ok": True}

    # --- dispositivi collegati (0.10.1): ognuno vede dove è entrato e può chiudere gli accessi che non usa ---

    def _descrivi_dispositivo(ua: str | None) -> str:
        """Dall'intestazione del browser a due parole leggibili ("Chrome su Android"). Solo indicativo."""
        if not ua:
            return "Accesso precedente all'aggiornamento"   # sessioni nate prima della 0.10.1: il browser non era annotato
        sistema = next((nome for chiave, nome in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"),
                                                   ("Mac OS", "Mac"), ("Linux", "Linux")) if chiave in ua), "")
        browser = next((nome for chiave, nome in (("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"),
                                                   ("Safari/", "Safari")) if chiave in ua), "")
        return " su ".join(x for x in (browser, sistema) if x) or "Dispositivo sconosciuto"

    @app.get("/api/sessioni")
    def mie_sessioni(u=Depends(utente), c=Depends(db)):
        return [{"id": id_sessione(r["token"]), "questa": id_sessione(r["token"]) == u["sessione"], "creata": r["creata"],
                 "ultimo_uso": r["ultimo_uso"], "scade": r["scade"], "dispositivo": _descrivi_dispositivo(r["dispositivo"])}
                for r in c.execute("SELECT * FROM sessioni WHERE nome = ? AND scade > ? ORDER BY ultimo_uso DESC, rowid DESC",
                                   (u["nome"], datetime.now().isoformat()))]

    @app.delete("/api/sessioni/{sid}")
    def chiudi_sessione(sid: str, u=Depends(utente), c=Depends(db)):
        """Chiude uno dei PROPRI accessi (quelli di un altro socio li chiude l'amministratore con Reimposta)."""
        token = next((r["token"] for r in c.execute("SELECT token FROM sessioni WHERE nome = ?", (u["nome"],)) if id_sessione(r["token"]) == sid), None)
        if not token:
            raise HTTPException(404, "Accesso non trovato")
        c.execute("DELETE FROM sessioni WHERE token = ?", (token,))
        registra(c, u["nome"], "dispositivo scollegato")
        return {"ok": True, "questa": sid == u["sessione"]}

    @app.post("/api/sessioni/chiudi-le-altre")
    def chiudi_le_altre(request: Request, u=Depends(utente), c=Depends(db)):
        n = c.execute("DELETE FROM sessioni WHERE nome = ? AND token != ?", (u["nome"], _token(request))).rowcount
        if n:
            registra(c, u["nome"], "altri dispositivi scollegati", {"quanti": n})
        return {"chiuse": n}

    nucleo.pubblica(locals())
