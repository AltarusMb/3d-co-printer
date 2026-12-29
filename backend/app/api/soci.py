"""Soci: primo avvio guidato, elenco, nuovi soci con invito personale, uscita dal gruppo.
I soci stanno nel database; chi entra o esce non riscrive i conti passati (date `dal` / `al`).
"""
from __future__ import annotations

import json
import secrets

from datetime import date, datetime, timedelta
from decimal import Decimal
from fastapi import Depends, HTTPException, Request, Response

from ..auth import hash_password, nuova_sessione, nuovo_invito
from ..comune import ASPETTO_PREDEFINITO
from ..db import adesso, registra
from ..schemi import AvvioIn, PersonaIn, PersonaModificaIn, UscitaIn
from ..servizi import REGOLE_PREDEFINITE, carica_regole, prepara_regole, soci_attivi


def monta(app, nucleo) -> None:
    db, stato, utente = nucleo.db, nucleo.stato, nucleo.utente

    VIETATI = set(":,/\\#?&<>\"'%")              # un nome finisce in indirizzi e in STAMPANTE_SOCI

    def _nome_pulito(c, nome: str) -> str:
        nome = " ".join(nome.split())
        if not nome or len(nome) > 24 or VIETATI & set(nome):
            raise HTTPException(422, "Nome non valido: da 1 a 24 caratteri, senza : , / # ? & < > \" ' %")
        if nome.lower() in ("tutti", "comuni", "comune", "sistema", "società"):
            raise HTTPException(422, f"'{nome}' è una parola che l'app usa già: scegli un altro nome")
        if c.execute("SELECT 1 FROM persone WHERE lower(nome) = lower(?)", (nome,)).fetchone():
            raise HTTPException(409, f"C'è già un socio che si chiama {nome}")
        return nome

    def _solo_admin(u) -> None:
        if not u["admin"]:
            raise HTTPException(403, "I soci li gestisce l'amministratore")

    def _persona(c, nome: str):
        r = c.execute("SELECT * FROM persone WHERE nome = ?", (nome,)).fetchone()
        if not r:
            raise HTTPException(404, "Socio non trovato")
        return r

    def _nuovo_invito(c, nome: str) -> str:
        codice, scade = nuovo_invito()
        c.execute("UPDATE persone SET invito = ?, invito_scade = ? WHERE nome = ?", (codice, scade, nome))
        return codice

    # --- primo avvio guidato: l'app è appena installata e nel database non c'è nessuno ---

    @app.get("/api/avvio")
    def stato_avvio(c=Depends(db)):
        return {"da_configurare": stato.codice_avvio is not None and not c.execute("SELECT 1 FROM persone").fetchone()}

    @app.post("/api/avvio", status_code=201)
    def primo_avvio(dati: AvvioIn, request: Request, response: Response, c=Depends(db)):
        """Crea il gruppo: chi compila diventa amministratore ed entra subito; gli altri ricevono un invito."""
        if stato.codice_avvio is None or c.execute("SELECT 1 FROM persone").fetchone():
            raise HTTPException(409, "Il gruppo esiste già: i soci si gestiscono in Impostazioni")
        chiavi = nucleo._chiavi_freno(request, "avvio")
        nucleo._controlla_freno(chiavi)
        if not secrets.compare_digest(dati.codice.strip(), stato.codice_avvio):
            nucleo._errore_freno(chiavi)
            raise HTTPException(403, "Codice per il primo avvio errato: è scritto nel registro (log) del container")
        io = _nome_pulito(c, dati.nome)
        c.execute("INSERT INTO persone(nome, colore, pw_hash, admin) VALUES (?,?,?,1)", (io, dati.colore, hash_password(dati.password)))
        inviti = []
        for s in dati.soci:
            nome = _nome_pulito(c, s.nome)
            c.execute("INSERT INTO persone(nome, colore, pw_hash, admin) VALUES (?,?,'',0)", (nome, s.colore))
            inviti.append({"nome": nome, "invito": _nuovo_invito(c, nome)})
        ospite = " ".join((dati.ospite or io).split())
        if ospite not in [io] + [x["nome"] for x in inviti]:
            raise HTTPException(422, f"Chi ospita la stampante ({ospite}) deve essere uno dei soci")
        prepara_regole(c, ospite)
        if dati.prezzo_kwh is not None or dati.consumo_w is not None:      # le stime di partenza, se chi installa le conosce già
            storico = json.loads(c.execute("SELECT valore FROM impostazioni WHERE chiave = 'regole_storico'").fetchone()["valore"])
            if dati.prezzo_kwh is not None:
                storico[0]["valori"]["prezzo_kwh"] = str(dati.prezzo_kwh)
            if dati.consumo_w is not None:
                storico[0]["valori"]["consumo_kw"] = str((Decimal(dati.consumo_w) / 1000).quantize(Decimal("0.001")))
            c.execute("UPDATE impostazioni SET valore = ? WHERE chiave = 'regole_storico'", (json.dumps(storico),))
        c.execute("INSERT OR REPLACE INTO impostazioni(chiave, valore) VALUES ('gestore', ?)", (ospite,))
        aspetto = {k: " ".join(v.split()) for k, v in (("marchio", dati.marchio), ("titolo", dati.titolo), ("valuta", dati.valuta)) if v and v.strip()}
        if aspetto:
            c.execute("INSERT OR REPLACE INTO impostazioni(chiave, valore) VALUES ('aspetto', ?)",
                      (json.dumps({**ASPETTO_PREDEFINITO, **aspetto}, ensure_ascii=False),))
        stato.codice_avvio = None                                           # usato: il primo avvio non si ripete
        token = nuova_sessione(c, io, request.headers.get("user-agent", ""))
        nucleo._biscotto(response, token)
        registra(c, io, "gruppo creato", {"soci": [io] + [x["nome"] for x in inviti], "ospite": ospite})
        return {"nome": io, "inviti": inviti}

    # --- elenco e gestione ---

    @app.get("/api/persone")
    def elenco_persone(u=Depends(utente), c=Depends(db)):
        """Tutti, anche chi è uscito (i suoi conti restano). L'invito in sospeso lo vede solo l'amministratore."""
        oggi = date.today().isoformat()
        ora = datetime.now().isoformat()
        return [{"nome": r["nome"], "colore": r["colore"], "admin": r["admin"], "registrato": bool(r["pw_hash"]),
                 "come_pagarmi": r["come_pagarmi"],
                 "dal": r["dal"], "al": r["al"], "attivo": (r["dal"] is None or r["dal"] <= oggi) and (r["al"] is None or r["al"] >= oggi),
                 "uscito": r["al"] is not None and r["al"] < oggi,
                 "invito": (r["invito"] if u["admin"] and not r["pw_hash"] and r["invito"] and (r["invito_scade"] or "") > ora else None),
                 "invito_scaduto": bool(not r["pw_hash"] and r["invito"] and (r["invito_scade"] or "") <= ora)}
                for r in c.execute("SELECT * FROM persone ORDER BY rowid")]

    @app.post("/api/persone", status_code=201)
    def nuova_persona(dati: PersonaIn, u=Depends(utente), c=Depends(db)):
        """Un socio nuovo divide spese e stampe comuni da `dal` (default oggi): i conti di prima non cambiano."""
        _solo_admin(u)
        nome = _nome_pulito(c, dati.nome)
        dal = dati.dal or date.today()
        if dal > date.today() + timedelta(days=366):
            raise HTTPException(422, "La data di ingresso è troppo avanti")
        c.execute("INSERT INTO persone(nome, colore, pw_hash, admin, dal) VALUES (?,?,'',0,?)", (nome, dati.colore, dal.isoformat()))
        invito = _nuovo_invito(c, nome)
        registra(c, u["nome"], "nuovo socio", {"nome": nome, "dal": dal})
        return {"nome": nome, "invito": invito}

    @app.put("/api/persone/{nome}")
    def modifica_persona(nome: str, dati: PersonaModificaIn, u=Depends(utente), c=Depends(db)):
        """Colore e "come pagarmi" li cambia anche l'interessato; il ruolo di amministratore solo un amministratore."""
        r = _persona(c, nome)
        if nome != u["nome"] or dati.admin is not None:
            _solo_admin(u)
        if dati.come_pagarmi is not None and nome != u["nome"]:
            raise HTTPException(403, "Come ricevere i soldi lo scrive solo l'interessato")
        prima, dopo = {}, {}
        if dati.colore is not None and dati.colore != r["colore"]:
            prima["colore"], dopo["colore"] = r["colore"], dati.colore
            c.execute("UPDATE persone SET colore = ? WHERE nome = ?", (dati.colore, nome))
        if dati.come_pagarmi is not None and (dati.come_pagarmi.strip() or None) != r["come_pagarmi"]:
            nuovo = dati.come_pagarmi.strip() or None
            prima["come_pagarmi"], dopo["come_pagarmi"] = r["come_pagarmi"], nuovo
            c.execute("UPDATE persone SET come_pagarmi = ? WHERE nome = ?", (nuovo, nome))
        if dati.admin is not None and int(dati.admin) != r["admin"]:
            if not dati.admin and not c.execute("SELECT 1 FROM persone WHERE admin = 1 AND nome != ? AND (al IS NULL OR al >= ?)",
                                                (nome, date.today().isoformat())).fetchone():
                raise HTTPException(409, "Serve almeno un amministratore: prima nominane un altro")
            if dati.admin and nome not in soci_attivi(c):
                raise HTTPException(409, f"{nome} non fa più parte del gruppo")
            prima["admin"], dopo["admin"] = bool(r["admin"]), dati.admin
            c.execute("UPDATE persone SET admin = ? WHERE nome = ?", (int(dati.admin), nome))
        if dopo:
            registra(c, u["nome"], "socio modificato", {"nome": nome, "prima": prima, "dopo": dopo})
        return {"ok": True, "modificati": sorted(dopo)}

    @app.post("/api/persone/{nome}/invito")
    def rinnova_invito(nome: str, u=Depends(utente), c=Depends(db)):
        """Un invito nuovo per chi non ha ancora un accesso (il precedente smette di valere)."""
        _solo_admin(u)
        r = _persona(c, nome)
        if r["pw_hash"]:
            raise HTTPException(409, f"{nome} ha già un accesso: per rifarlo usa Reimposta")
        if nome not in soci_attivi(c):
            raise HTTPException(409, f"{nome} non fa più parte del gruppo")
        invito = _nuovo_invito(c, nome)
        registra(c, u["nome"], "invito creato", {"nome": nome})
        return {"nome": nome, "invito": invito}

    @app.post("/api/persone/{nome}/reimposta")
    def reimposta_accesso(nome: str, u=Depends(utente), c=Depends(db)):
        """L'amministratore 'sblocca' un socio che ha perso la password: esce da tutti i dispositivi e
        ricrea l'accesso dal link d'invito che l'amministratore gli manda."""
        if not u["admin"]:
            raise HTTPException(403, "Solo l'amministratore può reimpostare un accesso")
        if nome == u["nome"]:
            raise HTTPException(422, "Per te usa Cambia password")
        _persona(c, nome)
        c.execute("UPDATE persone SET pw_hash = '' WHERE nome = ?", (nome,))
        c.execute("DELETE FROM sessioni WHERE nome = ?", (nome,))
        invito = _nuovo_invito(c, nome)
        registra(c, u["nome"], "accesso reimpostato", {"nome": nome})
        return {"ok": True, "invito": invito}

    def _ruoli_di(c, nome: str) -> list:
        ruoli = []
        if carica_regole(c).ospite == nome:
            ruoli.append("ospita la stampante (Impostazioni → Regole dei conti)")
        if nucleo.gestore_attuale(c) == nome:
            ruoli.append("è il gestore della stampante (Impostazioni → Magazzino)")
        return ruoli

    @app.post("/api/persone/{nome}/esce")
    def esce_dal_gruppo(nome: str, dati: UscitaIn, u=Depends(utente), c=Depends(db)):
        """Da domani (o dal giorno indicato) non divide più spese e stampe comuni e non può più entrare.
        Le sue stampe, le sue bobine e il suo saldo restano: con lui si può ancora pareggiare."""
        _solo_admin(u)
        r = _persona(c, nome)
        if nome == u["nome"]:
            raise HTTPException(422, "Non puoi far uscire te stesso: lo fa un altro amministratore")
        giorno = dati.giorno or date.today()
        if giorno > date.today() or (r["dal"] and giorno.isoformat() < r["dal"]):
            raise HTTPException(422, "L'ultimo giorno da socio va tra il suo ingresso e oggi")
        ruoli = _ruoli_di(c, nome)
        if ruoli:
            raise HTTPException(409, f"{nome} " + " e ".join(ruoli) + ": prima passa l'incarico a un altro")
        if len([p for p in soci_attivi(c) if p != nome]) < 2:
            raise HTTPException(409, "Un gruppo ha almeno due soci")
        if r["admin"] and not c.execute("SELECT 1 FROM persone WHERE admin = 1 AND nome != ? AND (al IS NULL OR al >= ?)",
                                        (nome, date.today().isoformat())).fetchone():
            raise HTTPException(409, "Serve almeno un amministratore: prima nominane un altro")
        c.execute("UPDATE persone SET al = ?, invito = NULL, invito_scade = NULL WHERE nome = ?", (giorno.isoformat(), nome))
        if giorno < date.today():
            c.execute("DELETE FROM sessioni WHERE nome = ?", (nome,))
        registra(c, u["nome"], "socio uscito", {"nome": nome, "ultimo_giorno": giorno})
        return {"ok": True, "al": giorno.isoformat()}

    @app.post("/api/persone/{nome}/rientra")
    def rientra_nel_gruppo(nome: str, u=Depends(utente), c=Depends(db)):
        """Annulla un'uscita (segnata per sbaglio, o il socio è tornato)."""
        _solo_admin(u)
        r = _persona(c, nome)
        if r["al"] is None:
            return {"ok": True}
        c.execute("UPDATE persone SET al = NULL WHERE nome = ?", (nome,))
        registra(c, u["nome"], "socio rientrato", {"nome": nome, "era_uscito_il": r["al"]})
        return {"ok": True}

    @app.delete("/api/persone/{nome}")
    def elimina_persona(nome: str, u=Depends(utente), c=Depends(db)):
        """Solo per un socio aggiunto per errore, che non ha lasciato nessuna traccia. Gli altri 'escono'."""
        _solo_admin(u)
        _persona(c, nome)
        if nome == u["nome"]:
            raise HTTPException(422, "Non puoi eliminare te stesso")
        tracce = [t for t, q in (("bobine", "SELECT 1 FROM bobine WHERE pagata_da = ?"), ("stampe", "SELECT 1 FROM stampe WHERE chi = ? OR creata_da = ? OR EXISTS (SELECT 1 FROM json_each(stampe.soci) WHERE value = ?)"),
                                 ("spese", "SELECT 1 FROM spese WHERE pagata_da = ? OR creata_da = ? OR ripartizione = ?"),
                                 ("pagamenti", "SELECT 1 FROM pagamenti WHERE da = ? OR a = ?"), ("prenotazioni", "SELECT 1 FROM prenotazioni WHERE chi = ?"),
                                 ("spool", "SELECT 1 FROM spool WHERE proprietario = ? OR creato_da = ?"))
                  if c.execute(q, (nome,) * q.count("?")).fetchone()]
        if tracce:
            raise HTTPException(409, f"{nome} ha già {', '.join(tracce)}: non si elimina, lo si fa uscire dal gruppo")
        ruoli = _ruoli_di(c, nome)
        if ruoli:
            raise HTTPException(409, f"{nome} " + " e ".join(ruoli) + ": prima passa l'incarico a un altro")
        if len([p for p in soci_attivi(c) if p != nome]) < 2:
            raise HTTPException(409, "Un gruppo ha almeno due soci")
        c.execute("DELETE FROM sessioni WHERE nome = ?", (nome,))
        c.execute("DELETE FROM persone WHERE nome = ?", (nome,))
        registra(c, u["nome"], "socio eliminato", {"nome": nome})
        return {"ok": True}

    nucleo.pubblica(locals())
