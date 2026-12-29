"""Magazzino: bobine, spool, associazioni, posizioni in stampante, gestore.
Scelte in Specifiche/Decisioni_Magazzino_0.6.md.
"""
from __future__ import annotations

from conti_stampante import grammi_rimasti, valore_magazzino_comune
from datetime import date
from decimal import Decimal
from fastapi import Depends, HTTPException

from ..comune import SOGLIA_QUASI_FINITA, eur, nuovo_id
from ..db import GRUPPO_ESTERNO, adesso, componi_nome, registra
from ..schemi import (BobinaIn, BobinaModificaIn, CAMPI_ECONOMICI, CAMPI_NOME, ConfermaIn, CorrezioneIn,
    GestoreIn, GruppoMontatoIn, MontatoIn, PosizioneIn, PostoIn, PostoModificaIn, SceltaSpool, SpoolIn, SpoolModificaIn,
    SpostaPostoIn, TUTTI)
from ..servizi import carica_dati, carica_regole


def monta(app, nucleo) -> None:
    controlla_socio, db, utente = nucleo.controlla_socio, nucleo.db, nucleo.utente

    # --- magazzino: bobine (materiali), spool, associazioni, posizioni ---
    # Regole e scelte: Specifiche/Decisioni_Magazzino_0.6.md

    def impostazione(c, chiave: str, alt: str | None = None) -> str | None:
        r = c.execute("SELECT valore FROM impostazioni WHERE chiave = ?", (chiave,)).fetchone()
        return r["valore"] if r else alt

    def gestore_attuale(c) -> str:
        """Chi cambia fisicamente i materiali in stampante (Decisioni D3)."""
        return impostazione(c, "gestore") or carica_regole(c).ospite

    def richiedi_gestore(c, u) -> None:
        """Solo il gestore conferma lo stato fisico della stampante, admin compreso (Decisioni D4)."""
        g = gestore_attuale(c)
        if u["nome"] != g:
            raise HTTPException(403, f"I materiali in stampante li cambia solo il gestore ({g})")

    def _cambia_configurazione(c) -> int:
        v = int(impostazione(c, "config_versione", "0")) + 1
        c.execute("INSERT OR REPLACE INTO impostazioni(chiave, valore) VALUES ('config_versione', ?)", (str(v),))
        return v

    def _bobina(c, bid: str):
        r = c.execute("SELECT * FROM bobine WHERE id = ?", (bid,)).fetchone()
        if not r:
            raise HTTPException(404, "Bobina non trovata")
        return r

    def _spool(c, sid: str):
        r = c.execute("SELECT * FROM spool WHERE id = ?", (sid,)).fetchone()
        if not r:
            raise HTTPException(404, "Spool non trovato")
        return r

    def _associazione_attiva(c, bid: str):
        return c.execute("SELECT * FROM associazioni WHERE materiale_id = ? AND liberato_at IS NULL", (bid,)).fetchone()

    # --- posizioni della stampante (0.11.0: tabella `posti`, configurabile) ---
    # Ogni scrittura passa da qui: per i posti nati dai vecchi slot si aggiorna anche la tabella `posizioni`,
    # così la versione precedente (ritorno indietro) vede le stesse bobine in stampante.

    def _slot_di(c, bid: str) -> str | None:
        r = c.execute("SELECT nome FROM posti WHERE materiale_id = ? AND attivo = 1 AND montato = 1", (bid,)).fetchone()
        return r["nome"] if r else None

    def _togli_bobina(c, bid: str, chi: str) -> None:
        """La bobina esce dalla stampante (esaurita, eliminata, spostata in un altro posto)."""
        ora = adesso()
        c.execute("UPDATE posti SET materiale_id = NULL, aggiornata = ?, da = ? WHERE materiale_id = ?", (ora, chi, bid))
        c.execute("UPDATE posizioni SET materiale_id = NULL, aggiornata = ?, da = ? WHERE materiale_id = ?", (ora, chi, bid))

    def _metti_nel_posto(c, posto, bid, chi: str) -> None:
        ora = adesso()
        c.execute("UPDATE posti SET materiale_id = ?, aggiornata = ?, da = ? WHERE id = ?", (bid, ora, chi, posto["id"]))
        if posto["slot_vecchio"]:
            c.execute("UPDATE posizioni SET materiale_id = ?, aggiornata = ?, da = ? WHERE slot = ?", (bid, ora, chi, posto["slot_vecchio"]))

    def _posto(c, rif: str, anche_smontati: bool = True):
        """Un posto attivo (montato o no), per id o per nome."""
        r = c.execute("SELECT * FROM posti WHERE attivo = 1 AND (id = ? OR nome = ?)", (rif, rif)).fetchone()
        if not r:
            raise HTTPException(404, "Posizione inesistente")
        return r

    def bobine_in_stampante(c) -> set:
        return {r["materiale_id"] for r in c.execute("SELECT materiale_id FROM posti WHERE attivo = 1 AND montato = 1 AND materiale_id IS NOT NULL")}

    def puo_esaurire(c, u, b) -> bool:
        return b["pagata_da"] == u["nome"] or bool(u["admin"]) or u["nome"] == gestore_attuale(c)

    def puo_modificare_spool(u, s) -> bool:
        if u["admin"]:
            return True
        return s["proprietario"] == u["nome"] if s["proprietario"] else s["creato_da"] == u["nome"]

    def _imposta_stato(c, bid: str, stato: str) -> None:
        c.execute("UPDATE bobine SET stato = ?, archiviata = ?, modificata = ? WHERE id = ?",
                  (stato, int(stato != "attivo"), adesso(), bid))

    def _proprietario_spool(c, valore: str | None, u) -> str | None:
        if valore in (None, ""):
            return u["nome"]
        if valore == "comune":
            return None
        return controlla_socio(c, valore)

    def _crea_spool(c, dati: SpoolIn, u) -> str:
        sid = nuovo_id("spl")
        c.execute("INSERT INTO spool(id, marca, modello, materiale_costruttivo, riutilizzabile, compatibilita_ams, "
                  "proprietario, data_acquisizione, prezzo, note, creato, creato_da) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                  (sid, dati.marca.strip(), dati.modello, dati.materiale_costruttivo, int(dati.riutilizzabile),
                   dati.compatibilita_ams, _proprietario_spool(c, dati.proprietario, u),
                   dati.data_acquisizione.isoformat() if dati.data_acquisizione else None,
                   str(dati.prezzo) if dati.prezzo is not None else None, dati.note, adesso(), u["nome"]))
        registra(c, u["nome"], "nuovo spool", {"id": sid, **dati.model_dump()})
        return sid

    def _associa(c, bid: str, scelta: SceltaSpool, u) -> str | None:
        """Collega uno spool (esistente libero o nuovo) a una bobina, nella stessa transazione."""
        if scelta.modo == "nessuno":
            return None
        b = _bobina(c, bid)
        if b["stato"] != "attivo":
            raise HTTPException(409, "La bobina non è attiva")
        if _associazione_attiva(c, bid):
            raise HTTPException(409, "La bobina ha già uno spool: si cambia solo dopo l'esaurimento")
        if scelta.modo == "nuovo":
            if not scelta.nuovo:
                raise HTTPException(422, "Mancano i dati del nuovo spool")
            sid = _crea_spool(c, scelta.nuovo, u)
        else:
            if not scelta.spool_id:
                raise HTTPException(422, "Scegli lo spool")
            s = _spool(c, scelta.spool_id)
            if s["dismesso_at"]:
                raise HTTPException(409, "Lo spool è dismesso")
            if c.execute("SELECT 1 FROM associazioni WHERE spool_id = ? AND liberato_at IS NULL", (s["id"],)).fetchone():
                raise HTTPException(409, "Lo spool è già occupato da un'altra bobina")
            sid = s["id"]
        c.execute("INSERT INTO associazioni(materiale_id, spool_id, montato_at, chi) VALUES (?,?,?,?)",
                  (bid, sid, adesso(), u["nome"]))
        registra(c, u["nome"], "spool associato", {"bobina": bid, "nome": b["nome"], "spool": sid})
        return sid

    def _chiudi_associazione(c, bid: str, u, motivo: str, nota: str | None = None) -> str | None:
        a = _associazione_attiva(c, bid)
        if not a:
            return None
        c.execute("UPDATE associazioni SET liberato_at = ?, chi_fine = ?, motivo_fine = ?, nota_fine = ? WHERE id = ?",
                  (adesso(), u["nome"], motivo, nota, a["id"]))
        s = _spool(c, a["spool_id"])
        if motivo == "esaurimento" and not s["riutilizzabile"] and not s["dismesso_at"]:
            c.execute("UPDATE spool SET dismesso_at = ? WHERE id = ?", (adesso(), s["id"]))   # Decisioni E2
        return a["spool_id"]

    def _spool_json(s, materiale=None) -> dict:
        d = dict(s)
        d["riutilizzabile"] = bool(s["riutilizzabile"])
        d["comune"] = s["proprietario"] is None
        d["stato"] = "dismesso" if s["dismesso_at"] else ("occupato" if materiale else "libero")
        d["materiale"] = materiale
        return d

    def _bobine_json(c, tutte: bool) -> list:
        dati = carica_dati(c)
        b = dati.bobine_per_id()
        usate = {r["bobina_id"] for r in c.execute("SELECT DISTINCT bobina_id FROM consumi JOIN stampe s ON s.id = stampa_id WHERE s.bozza = 0")}
        spool_di = {r["materiale_id"]: r for r in c.execute(
            "SELECT a.materiale_id, s.* FROM associazioni a JOIN spool s ON s.id = a.spool_id WHERE a.liberato_at IS NULL")}
        slot_di = {r["materiale_id"]: r["nome"] for r in c.execute("SELECT nome, materiale_id FROM posti WHERE attivo = 1 AND montato = 1 AND materiale_id IS NOT NULL")}
        righe = c.execute("SELECT * FROM bobine" + ("" if tutte else " WHERE stato = 'attivo'")
                          + " ORDER BY stato = 'attivo' DESC, comune DESC, nome").fetchall()
        out = []
        for r in righe:
            d = dict(r)
            rim = max(grammi_rimasti(b[r["id"]], dati.stampe), Decimal(0))   # mai negativo: oltre il previsto resta 0
            s = spool_di.get(r["id"])
            d.update(comune=bool(r["comune"]), societa=bool(r["societa"]), archiviata=r["stato"] != "attivo", originale_bambu=bool(r["originale_bambu"]),
                     grammi_rimasti=str(rim), quasi_finita=rim < SOGLIA_QUASI_FINITA,
                     prezzo_kg=eur(Decimal(r["prezzo"]) * 1000 / r["grammi"]),
                     spool={"id": s["id"], "marca": s["marca"], "modello": s["modello"],
                            "riutilizzabile": bool(s["riutilizzabile"])} if s else None,
                     slot=slot_di.get(r["id"]), usata=r["id"] in usate,
                     caricabile=r["stato"] == "attivo" and s is not None)
            out.append(d)
        return out

    @app.get("/api/bobine")
    def elenco_bobine(archiviate: bool = False, u=Depends(utente), c=Depends(db)):
        dati = carica_dati(c)
        attive = {r["id"] for r in c.execute("SELECT id FROM bobine WHERE stato = 'attivo'")}
        dati.bobine = [bo for bo in dati.bobine if bo.id in attive]       # le esaurite non contano nel magazzino
        return {"bobine": _bobine_json(c, archiviate), "valore_magazzino_comune": str(valore_magazzino_comune(dati)),
                "gestore": gestore_attuale(c)}

    @app.post("/api/bobine", status_code=201)
    def nuova_bobina(dati: BobinaIn, u=Depends(utente), c=Depends(db)):
        societa = dati.pagata_da == TUTTI
        chi = u["nome"] if societa else controlla_socio(c, dati.pagata_da or u["nome"])   # per la società: chi la registra
        bid = nuovo_id("bob")
        ora = adesso()
        c.execute("INSERT INTO bobine(id, nome, materiale, colore, prezzo, grammi, pagata_da, comune, data_acquisto, "
                  "variante, marca, originale_bambu, colore_nome, sku, stato_asciugatura, ultima_asciugatura, dove, note, "
                  "stato, creata, modificata, societa) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'attivo',?,?,?)",
                  (bid, componi_nome(dati.materiale, dati.variante, dati.colore_nome), dati.materiale.strip(), dati.colore,
                   str(dati.prezzo), dati.grammi, chi, int(dati.comune or societa), (dati.data_acquisto or date.today()).isoformat(),
                   dati.variante, dati.marca.strip(), int(dati.originale_bambu), dati.colore_nome.strip(), dati.sku,
                   dati.stato_asciugatura, dati.ultima_asciugatura.isoformat() if dati.ultima_asciugatura else None,
                   dati.dove, dati.note, ora, ora, int(societa)))
        registra(c, u["nome"], "nuova bobina", {"id": bid, **dati.model_dump(exclude={"spool"})})
        sid = _associa(c, bid, dati.spool, u)
        return {"id": bid, "spool_id": sid}

    @app.put("/api/bobine/{bid}")
    def modifica_bobina(bid: str, dati: BobinaModificaIn, u=Depends(utente), c=Depends(db)):
        """Colore, marca, asciugatura, dove e note li cambia chiunque; prezzo, grammi, proprietà e
        famiglia — che spostano i conti — solo chi l'ha comprata o l'amministratore (Decisioni D8)."""
        r = _bobina(c, bid)
        nuovi = dati.model_dump(exclude_unset=True)
        for k in ("variante", "sku", "dove", "note", "colore"):
            if nuovi.get(k) == "":
                nuovi[k] = None
        if nuovi.get("pagata_da") == TUTTI:              # "Pagata da tutti": resta registrata a nome di chi l'ha inserita
            del nuovi["pagata_da"]
            nuovi.update(societa=True, comune=True)
        elif nuovi.get("pagata_da"):
            nuovi["societa"] = False
        if nuovi.get("societa", bool(r["societa"])) and nuovi.get("comune") is False:
            nuovi["comune"] = True                       # una bobina pagata da tutti è sempre comune
        economici = {k for k in nuovi if k in CAMPI_ECONOMICI and str(nuovi[k]) != str(r[k] if k not in ("comune", "societa") else bool(r[k]))}
        if economici and r["pagata_da"] != u["nome"] and not u["admin"]:
            raise HTTPException(403, f"Prezzo, grammi, proprietà e famiglia li modifica solo {r['pagata_da']} (o l'amministratore)")
        if "pagata_da" in nuovi:
            controlla_socio(c, nuovi["pagata_da"], anche_ex=nuovi["pagata_da"] == r["pagata_da"])
        if "grammi" in nuovi:
            usati = sum(Decimal(x["grammi"]) for x in c.execute("SELECT grammi FROM consumi WHERE bobina_id = ?", (bid,)))
            if nuovi["grammi"] < usati:
                raise HTTPException(422, f"Dalla bobina sono già stati usati {usati} g")
        prima, dopo = {}, {}
        for k, v in nuovi.items():
            valore = int(v) if isinstance(v, bool) else (str(v) if isinstance(v, Decimal) else
                                                          v.isoformat() if isinstance(v, date) else v)
            if r[k] != valore:
                prima[k], dopo[k] = r[k], valore
                c.execute(f"UPDATE bobine SET {k} = ? WHERE id = ?", (valore, bid))   # k viene da un elenco fisso
        if CAMPI_NOME & dopo.keys():
            n = c.execute("SELECT materiale, variante, colore_nome FROM bobine WHERE id = ?", (bid,)).fetchone()
            c.execute("UPDATE bobine SET nome = ? WHERE id = ?", (componi_nome(*n), bid))
        if dopo:
            c.execute("UPDATE bobine SET modificata = ? WHERE id = ?", (adesso(), bid))
            registra(c, u["nome"], "bobina modificata", {"id": bid, "nome": r["nome"], "prima": prima, "dopo": dopo})
        return {"ok": True, "modificati": sorted(dopo)}

    @app.post("/api/bobine/{bid}/spool")
    def associa_spool(bid: str, dati: SceltaSpool, u=Depends(utente), c=Depends(db)):
        """Una ricarica senza spool viene montata su uno spool libero o nuovo."""
        if dati.modo == "nessuno":
            raise HTTPException(422, "Scegli uno spool esistente o creane uno nuovo")
        return {"spool_id": _associa(c, bid, dati, u)}

    @app.post("/api/bobine/{bid}/esaurita")
    def conferma_esaurimento(bid: str, dati: ConfermaIn, u=Depends(utente), c=Depends(db)):
        """Conferma esaurimento e rimozione (specifica §4): mai automatica, nemmeno a 0 g."""
        b = _bobina(c, bid)
        if not dati.conferma:
            raise HTTPException(422, "Serve la conferma esplicita")
        if not puo_esaurire(c, u, b):
            raise HTTPException(403, f"La conferma {b['pagata_da']}, il gestore o l'amministratore")
        if b["stato"] != "attivo":
            raise HTTPException(409, "La bobina è già esaurita")
        slot = _slot_di(c, bid)
        if slot:
            g = gestore_attuale(c)
            if u["nome"] != g:
                raise HTTPException(403, f"La bobina è ancora in {slot}: la toglie e conferma il gestore ({g})")
            _togli_bobina(c, bid, u["nome"])
            _cambia_configurazione(c)
        sid = _chiudi_associazione(c, bid, u, "esaurimento")
        _imposta_stato(c, bid, "esaurito")
        registra(c, u["nome"], "bobina esaurita", {"id": bid, "nome": b["nome"], "spool_liberato": sid, "slot_liberato": slot})
        return {"ok": True, "spool_liberato": sid, "slot_liberato": slot}

    @app.post("/api/bobine/{bid}/ripristina")
    def ripristina_bobina(bid: str, u=Depends(utente), c=Depends(db)):
        b = _bobina(c, bid)
        if not puo_esaurire(c, u, b):
            raise HTTPException(403, f"La ripristina {b['pagata_da']}, il gestore o l'amministratore")
        if b["stato"] == "attivo":
            return {"ok": True}
        _imposta_stato(c, bid, "attivo")
        registra(c, u["nome"], "bobina ripristinata", {"id": bid, "nome": b["nome"]})
        return {"ok": True}

    @app.post("/api/bobine/{bid}/correzione")
    def correzione_amministrativa(bid: str, dati: CorrezioneIn, u=Depends(utente), c=Depends(db)):
        """Scioglie un'associazione sbagliata (eccezionale, solo admin, con motivo nel registro)."""
        if not u["admin"]:
            raise HTTPException(403, "La correzione amministrativa la fa solo l'amministratore")
        b = _bobina(c, bid)
        if not _associazione_attiva(c, bid):
            raise HTTPException(409, "La bobina non ha uno spool")
        if _slot_di(c, bid):
            raise HTTPException(409, "La bobina è in stampante: prima la toglie il gestore")
        sid = _chiudi_associazione(c, bid, u, "correzione", dati.motivo)
        registra(c, u["nome"], "correzione amministrativa", {"id": bid, "nome": b["nome"], "spool": sid, "motivo": dati.motivo})
        return {"ok": True, "spool_liberato": sid}

    @app.delete("/api/bobine/{bid}")
    def elimina_bobina(bid: str, u=Depends(utente), c=Depends(db)):
        """Per bobine inserite per errore e mai usate in una stampa (le altre si esauriscono).
        Chi l'ha comprata la elimina se non è in stampante; l'amministratore anche se è caricata
        (lo slot si svuota). Una bobina usata in stampe non si elimina finché ci sono quelle stampe,
        altrimenti i conti perderebbero il prezzo del filamento (Decisioni D10)."""
        b = _bobina(c, bid)
        if b["pagata_da"] != u["nome"] and not u["admin"]:
            raise HTTPException(403, f"La può eliminare solo {b['pagata_da']} (o l'amministratore)")
        n = c.execute("SELECT count(*) FROM consumi JOIN stampe s ON s.id = stampa_id WHERE bobina_id = ? AND s.bozza = 0",
                      (bid,)).fetchone()[0]
        if n:
            raise HTTPException(409, f"È stata usata in {n} stamp{'a' if n == 1 else 'e'}: prima elimina "
                                     f"{'quella stampa' if n == 1 else 'quelle stampe'} (Conti → Stampe registrate)"
                                     if u["admin"] else
                                     f"È stata usata in {n} stamp{'a' if n == 1 else 'e'}: non si cancella, si conferma l'esaurimento")
        slot = _slot_di(c, bid)
        if slot and not u["admin"]:
            raise HTTPException(409, "La bobina è in stampante: prima la toglie il gestore")
        if slot:
            _togli_bobina(c, bid, u["nome"])
            _cambia_configurazione(c)
        c.execute("DELETE FROM associazioni WHERE materiale_id = ?", (bid,))
        c.execute("DELETE FROM richieste_materiali WHERE bobina_id = ?", (bid,))
        c.execute("DELETE FROM consumi WHERE bobina_id = ?", (bid,))      # restano solo righe di bozze
        c.execute("DELETE FROM bobine WHERE id = ?", (bid,))
        registra(c, u["nome"], "bobina eliminata", {**dict(b), "slot_liberato": slot})
        return {"ok": True, "slot_liberato": slot}

    # --- spool ---

    @app.get("/api/spool")
    def elenco_spool(u=Depends(utente), c=Depends(db)):
        occupati = {r["spool_id"]: {"id": r["id"], "nome": r["nome"], "colore": r["colore"], "marca": r["marca"]}
                    for r in c.execute("SELECT a.spool_id, b.id, b.nome, b.colore, b.marca FROM associazioni a "
                                       "JOIN bobine b ON b.id = a.materiale_id WHERE a.liberato_at IS NULL")}
        elenco = [_spool_json(s, occupati.get(s["id"]))
                  for s in c.execute("SELECT * FROM spool ORDER BY dismesso_at IS NOT NULL, marca, creato")]
        attivi = [s for s in elenco if s["stato"] != "dismesso"]
        return {"spool": elenco, "contatori": {          # Decisioni E3
            "totali": len(attivi), "occupati": sum(s["stato"] == "occupato" for s in attivi),
            "disponibili": sum(s["stato"] == "libero" for s in attivi),
            "dismessi": len(elenco) - len(attivi)}}

    @app.post("/api/spool", status_code=201)
    def nuovo_spool(dati: SpoolIn, u=Depends(utente), c=Depends(db)):
        return {"id": _crea_spool(c, dati, u)}

    @app.put("/api/spool/{sid}")
    def modifica_spool(sid: str, dati: SpoolModificaIn, u=Depends(utente), c=Depends(db)):
        s = _spool(c, sid)
        if not puo_modificare_spool(u, s):
            raise HTTPException(403, "Lo spool lo modifica il proprietario (o l'amministratore)")
        nuovi = dati.model_dump(exclude_unset=True)
        if "proprietario" in nuovi:
            nuovi["proprietario"] = _proprietario_spool(c, nuovi["proprietario"], u)
        prima, dopo = {}, {}
        for k, v in nuovi.items():
            valore = int(v) if isinstance(v, bool) else (str(v) if isinstance(v, Decimal) else
                                                          v.isoformat() if isinstance(v, date) else v)
            if s[k] != valore:
                prima[k], dopo[k] = s[k], valore
                c.execute(f"UPDATE spool SET {k} = ? WHERE id = ?", (valore, sid))   # k viene da un elenco fisso
        if dopo:
            registra(c, u["nome"], "spool modificato", {"id": sid, "prima": prima, "dopo": dopo})
        return {"ok": True, "modificati": sorted(dopo)}

    @app.delete("/api/spool/{sid}")
    def elimina_spool(sid: str, u=Depends(utente), c=Depends(db)):
        """Solo l'amministratore, per spool inseriti per errore; non se è occupato da una bobina."""
        if not u["admin"]:
            raise HTTPException(403, "Gli spool li elimina solo l'amministratore (gli altri possono dismetterli)")
        s = _spool(c, sid)
        occ = c.execute("SELECT b.nome FROM associazioni a JOIN bobine b ON b.id = a.materiale_id "
                        "WHERE a.spool_id = ? AND a.liberato_at IS NULL", (sid,)).fetchone()
        if occ:
            raise HTTPException(409, f"Lo spool è occupato da {occ['nome']}: prima conferma l'esaurimento o correggi lo spool")
        c.execute("DELETE FROM associazioni WHERE spool_id = ?", (sid,))   # solo storico già chiuso
        c.execute("DELETE FROM spool WHERE id = ?", (sid,))
        registra(c, u["nome"], "spool eliminato", dict(s))
        return {"ok": True}

    @app.post("/api/spool/{sid}/dismetti")
    def dismetti_spool(sid: str, u=Depends(utente), c=Depends(db)):
        s = _spool(c, sid)
        if not puo_modificare_spool(u, s) and u["nome"] != gestore_attuale(c):
            raise HTTPException(403, "Lo dismette il proprietario, il gestore o l'amministratore")
        if c.execute("SELECT 1 FROM associazioni WHERE spool_id = ? AND liberato_at IS NULL", (sid,)).fetchone():
            raise HTTPException(409, "Lo spool è occupato: prima va confermato l'esaurimento della bobina")
        c.execute("UPDATE spool SET dismesso_at = ? WHERE id = ?", (adesso(), sid))
        registra(c, u["nome"], "spool dismesso", {"id": sid})
        return {"ok": True}

    @app.post("/api/spool/{sid}/ripristina")
    def ripristina_spool(sid: str, u=Depends(utente), c=Depends(db)):
        s = _spool(c, sid)
        if not puo_modificare_spool(u, s) and u["nome"] != gestore_attuale(c):
            raise HTTPException(403, "Lo ripristina il proprietario, il gestore o l'amministratore")
        c.execute("UPDATE spool SET dismesso_at = NULL WHERE id = ?", (sid,))
        registra(c, u["nome"], "spool ripristinato", {"id": sid})
        return {"ok": True}

    # --- posizioni della stampante: cosa c'è dentro (solo il gestore) e quali sono (gestore e amministratore) ---

    def _posti_json(c, anche_smontati: bool = False) -> list:
        bob = {b["id"]: b for b in _bobine_json(c, False)}
        filtro = "" if anche_smontati else " AND montato = 1"
        return [{"id": r["id"], "slot": r["nome"], "gruppo": r["gruppo"], "montato": bool(r["montato"]),
                 "materiale": bob.get(r["materiale_id"]), "aggiornata": r["aggiornata"], "da": r["da"]}
                for r in c.execute(f"SELECT * FROM posti WHERE attivo = 1{filtro} ORDER BY ordine")]

    @app.get("/api/posizioni")
    def elenco_posizioni(u=Depends(utente), c=Depends(db)):
        """`slot`: le posizioni montate (quelle in cui si mettono le bobine); `tutte`: anche quelle smontate (1.2.0)."""
        g = gestore_attuale(c)
        return {"gestore": g, "sono_gestore": u["nome"] == g, "puo_configurare": u["nome"] == g or bool(u["admin"]),
                "config_versione": int(impostazione(c, "config_versione", "0")), "slot": _posti_json(c),
                "tutte": _posti_json(c, anche_smontati=True)}

    @app.put("/api/posizioni/{rif}")
    def cambia_posizione(rif: str, dati: PosizioneIn, u=Depends(utente), c=Depends(db)):
        posto = _posto(c, rif)
        slot = posto["nome"]
        richiedi_gestore(c, u)
        if not posto["montato"]:
            raise HTTPException(409, f"{slot} è smontata: prima la si rimonta (Impostazioni → Posizioni della stampante)")
        attuale = posto["materiale_id"]
        nome = lambda bid: c.execute("SELECT nome FROM bobine WHERE id = ?", (bid,)).fetchone()["nome"] if bid else None
        if dati.materiale_id == attuale:
            return {"ok": True, "cambiato": False}
        spostata_da = None
        if dati.materiale_id:
            b = _bobina(c, dati.materiale_id)
            if b["stato"] != "attivo":
                raise HTTPException(409, "La bobina non è attiva")
            if not _associazione_attiva(c, b["id"]):
                raise HTTPException(409, f"{b['nome']} non ha uno spool: resta in magazzino finché non la monti su uno spool")
            if attuale and not dati.sostituisci:
                raise HTTPException(409, f"{slot} contiene {nome(attuale)}. Vuoi sostituirlo con {b['nome']}? "
                                         f"{nome(attuale)} tornerà in magazzino, mantenendo il suo spool.")
            spostata_da = _slot_di(c, b["id"])
            _togli_bobina(c, b["id"], u["nome"])      # spostamento da un altro posto (Decisioni E8)
        if attuale:                                    # quella tolta torna in magazzino con il suo spool (E9)
            _togli_bobina(c, attuale, u["nome"])
        _metti_nel_posto(c, posto, dati.materiale_id, u["nome"])
        versione = _cambia_configurazione(c)
        registra(c, u["nome"], "posizione cambiata", {"slot": slot, "prima": nome(attuale), "dopo": nome(dati.materiale_id),
                                                      "spostata_da": spostata_da, "config_versione": versione})
        return {"ok": True, "cambiato": True, "tornata_in_magazzino": nome(attuale), "config_versione": versione}

    def _richiedi_configuratore(c, u) -> None:
        if not (u["admin"] or u["nome"] == gestore_attuale(c)):
            raise HTTPException(403, "Le posizioni della stampante le cambiano il gestore e l'amministratore")

    def _nome_posto_libero(c, nome: str, tranne: str | None = None) -> str:
        nome = " ".join(nome.split())
        if not nome:
            raise HTTPException(422, "Scrivi il nome della posizione")
        if c.execute("SELECT 1 FROM posti WHERE attivo = 1 AND lower(nome) = lower(?) AND id IS NOT ?", (nome, tranne)).fetchone():
            raise HTTPException(409, f"C'è già una posizione che si chiama {nome}")
        return nome

    def _gruppo(testo: str | None) -> str | None:
        g = " ".join((testo or "").split())
        return g or None

    @app.post("/api/posti", status_code=201)
    def nuovo_posto(dati: PostoIn, u=Depends(utente), c=Depends(db)):
        _richiedi_configuratore(c, u)
        nome = _nome_posto_libero(c, dati.nome)
        if c.execute("SELECT count(*) FROM posti WHERE attivo = 1").fetchone()[0] >= 32:
            raise HTTPException(409, "Al massimo 32 posizioni")
        ordine = c.execute("SELECT coalesce(max(ordine), 0) + 1 FROM posti").fetchone()[0]
        pid = nuovo_id("posto")
        c.execute("INSERT INTO posti(id, nome, ordine, gruppo) VALUES (?,?,?,?)", (pid, nome, ordine, _gruppo(dati.gruppo)))
        registra(c, u["nome"], "posizione aggiunta", {"id": pid, "nome": nome, "gruppo": _gruppo(dati.gruppo)})
        return {"id": pid, "nome": nome}

    @app.post("/api/posti/ams", status_code=201)
    def nuovo_ams(u=Depends(utente), c=Depends(db)):
        """Un AMS in più (1.2.0): gruppo "AMS n" con quattro posizioni (B1–B4, C1–C4…), prima del supporto esterno."""
        _richiedi_configuratore(c, u)
        gruppi = {r["gruppo"] for r in c.execute("SELECT DISTINCT gruppo FROM posti WHERE attivo = 1 AND gruppo LIKE 'AMS %'")}
        n = next(i for i in range(1, 27) if f"AMS {i}" not in gruppi)
        lettera = chr(ord("A") + n - 1)
        nomi = [f"{lettera}{i}" for i in range(1, 5)]
        for x in nomi:
            _nome_posto_libero(c, x)
        if c.execute("SELECT count(*) FROM posti WHERE attivo = 1").fetchone()[0] + 4 > 32:
            raise HTTPException(409, "Al massimo 32 posizioni")
        # dopo l'ultima posizione che non è del supporto esterno: l'esterno resta in fondo
        base = c.execute("SELECT coalesce(max(ordine), 0) FROM posti WHERE coalesce(gruppo, '') != ?", (GRUPPO_ESTERNO,)).fetchone()[0]
        c.execute("UPDATE posti SET ordine = ordine + 4 WHERE ordine > ?", (base,))
        ids = []
        for i, x in enumerate(nomi, 1):
            pid = nuovo_id("posto")
            c.execute("INSERT INTO posti(id, nome, ordine, gruppo) VALUES (?,?,?,?)", (pid, x, base + i, f"AMS {n}"))
            ids.append(pid)
        registra(c, u["nome"], "AMS aggiunto", {"gruppo": f"AMS {n}", "posizioni": nomi})
        return {"gruppo": f"AMS {n}", "posizioni": nomi, "ids": ids}

    @app.put("/api/posti/{pid}")
    def rinomina_posto(pid: str, dati: PostoModificaIn, u=Depends(utente), c=Depends(db)):
        """Nome e gruppo di una posizione (anche smontata)."""
        _richiedi_configuratore(c, u)
        posto = _posto(c, pid, anche_smontati=True)
        nome = _nome_posto_libero(c, dati.nome, tranne=posto["id"]) if dati.nome is not None else posto["nome"]
        gruppo = _gruppo(dati.gruppo) if dati.gruppo is not None else posto["gruppo"]
        c.execute("UPDATE posti SET nome = ?, gruppo = ? WHERE id = ?", (nome, gruppo, posto["id"]))
        if nome != posto["nome"]:
            registra(c, u["nome"], "posizione rinominata", {"id": posto["id"], "prima": posto["nome"], "dopo": nome})
        if gruppo != posto["gruppo"]:
            registra(c, u["nome"], "posizione spostata in un gruppo", {"nome": nome, "prima": posto["gruppo"], "dopo": gruppo})
        return {"id": posto["id"], "nome": nome, "gruppo": gruppo}

    def _cambia_montato(c, u, posti: list, montato: bool, conferma: bool) -> list:
        """Smonta o rimonta: una bobina dentro una posizione che si smonta torna in magazzino (solo con conferma)."""
        piene = [p for p in posti if not montato and p["materiale_id"]]
        if piene and not conferma:
            nomi = ", ".join(f"{p['nome']} ({c.execute('SELECT nome FROM bobine WHERE id = ?', (p['materiale_id'],)).fetchone()['nome']})" for p in piene)
            raise HTTPException(409, f"Dentro ci sono bobine: {nomi}. Confermi? Torneranno in magazzino con il loro spool.")
        for p in piene:
            _togli_bobina(c, p["materiale_id"], u["nome"])
        cambiati = [p["nome"] for p in posti if bool(p["montato"]) != montato]
        for p in posti:
            c.execute("UPDATE posti SET montato = ? WHERE id = ?", (int(montato), p["id"]))
        if piene or cambiati:
            _cambia_configurazione(c)
        if cambiati:
            registra(c, u["nome"], "posizioni montate" if montato else "posizioni smontate",
                     {"posizioni": cambiati, "tornate_in_magazzino": [p["materiale_id"] for p in piene]})
        return cambiati

    @app.post("/api/posti/{pid}/montato")
    def monta_posto(pid: str, dati: MontatoIn, u=Depends(utente), c=Depends(db)):
        _richiedi_configuratore(c, u)
        posto = _posto(c, pid, anche_smontati=True)
        if not dati.montato and c.execute("SELECT count(*) FROM posti WHERE attivo = 1 AND montato = 1 AND id != ?", (posto["id"],)).fetchone()[0] == 0:
            raise HTTPException(409, "La stampante ha almeno una posizione montata")
        return {"ok": True, "cambiate": _cambia_montato(c, u, [posto], dati.montato, dati.conferma)}

    @app.post("/api/gruppi/montato")
    def monta_gruppo(dati: GruppoMontatoIn, u=Depends(utente), c=Depends(db)):
        _richiedi_configuratore(c, u)
        posti = c.execute("SELECT * FROM posti WHERE attivo = 1 AND gruppo = ?", (dati.gruppo,)).fetchall()
        if not posti:
            raise HTTPException(404, f"Nessuna posizione nel gruppo {dati.gruppo}")
        ids = {p["id"] for p in posti}
        if not dati.montato and not any(r["id"] not in ids for r in c.execute("SELECT id FROM posti WHERE attivo = 1 AND montato = 1")):
            raise HTTPException(409, "La stampante ha almeno una posizione montata")
        return {"ok": True, "cambiate": _cambia_montato(c, u, posti, dati.montato, dati.conferma)}

    @app.post("/api/posti/{pid}/sposta")
    def sposta_posto(pid: str, dati: SpostaPostoIn, u=Depends(utente), c=Depends(db)):
        _richiedi_configuratore(c, u)
        posto = _posto(c, pid)
        attivi = c.execute("SELECT id, ordine FROM posti WHERE attivo = 1 ORDER BY ordine").fetchall()
        i = [r["id"] for r in attivi].index(posto["id"])
        j = i - 1 if dati.verso == "su" else i + 1
        if not 0 <= j < len(attivi):
            return {"ok": True, "cambiato": False}
        a, b = attivi[i], attivi[j]
        c.execute("UPDATE posti SET ordine = ? WHERE id = ?", (b["ordine"], a["id"]))
        c.execute("UPDATE posti SET ordine = ? WHERE id = ?", (a["ordine"], b["id"]))
        registra(c, u["nome"], "posizione spostata", {"nome": posto["nome"], "verso": dati.verso})
        return {"ok": True, "cambiato": True}

    @app.delete("/api/posti/{pid}")
    def togli_posto(pid: str, u=Depends(utente), c=Depends(db)):
        """Un posto vuoto si toglie: resta nascosto (non cancellato), così il registro lo può ancora nominare."""
        _richiedi_configuratore(c, u)
        posto = _posto(c, pid)
        if posto["materiale_id"]:
            raise HTTPException(409, f"{posto['nome']} non è vuota: prima il gestore toglie la bobina")
        if c.execute("SELECT count(*) FROM posti WHERE attivo = 1").fetchone()[0] <= 1:
            raise HTTPException(409, "La stampante ha almeno una posizione")
        c.execute("UPDATE posti SET attivo = 0 WHERE id = ?", (posto["id"],))
        registra(c, u["nome"], "posizione tolta", {"id": posto["id"], "nome": posto["nome"]})
        return {"ok": True}

    @app.put("/api/gestore")
    def cambia_gestore(dati: GestoreIn, u=Depends(utente), c=Depends(db)):
        if not u["admin"]:
            raise HTTPException(403, "Il gestore lo sceglie l'amministratore")
        controlla_socio(c, dati.nome)
        prima = gestore_attuale(c)
        c.execute("INSERT OR REPLACE INTO impostazioni(chiave, valore) VALUES ('gestore', ?)", (dati.nome,))
        registra(c, u["nome"], "gestore cambiato", {"prima": prima, "dopo": dati.nome})
        return {"gestore": dati.nome}

    nucleo.pubblica(locals())
