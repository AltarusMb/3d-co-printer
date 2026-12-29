"""Prenotazioni: più giorni, orari vietati, materiali richiesti, stampe non registrate.
Scelte in Specifiche/Decisioni_Prenotazioni_0.9.md.
"""
from __future__ import annotations

import json

from conti_stampante import grammi_rimasti
from datetime import date, datetime, timedelta
from decimal import Decimal
from fastapi import Depends, HTTPException

from ..comune import ORE_MINIME_PRENOTAZIONE, nuovo_id
from ..db import adesso, registra
from ..schemi import OrarioVietatoIn, PrenotazioneIn, PreparazioneIn
from ..servizi import carica_dati, carica_regole


def monta(app, nucleo) -> None:
    db, utente = nucleo.db, nucleo.utente

    # --- prenotazioni (0.9.0): più giorni, orari vietati, materiali richiesti e preparazione ---
    # Fase C del Magazzino (Specifiche/Decisioni_Magazzino_0.6.md §5) e Specifiche/Decisioni_Prenotazioni_0.9.md.

    MAX_DURATA = timedelta(days=7)

    def _famiglie(c, ids) -> set:
        return {(r["materiale"] or "").lower() for r in c.execute(
            f"SELECT materiale FROM bobine WHERE id IN ({','.join('?' * len(ids))})", list(ids))} if ids else set()

    def _orario_vietato(c, inizio: datetime, famiglie: set):
        """La regola che vieta di INIZIARE a quell'ora (una stampa lunga iniziata prima può continuare)."""
        ora, giorno = inizio.strftime("%H:%M"), str(inizio.isoweekday())
        ieri = str((inizio - timedelta(days=1)).isoweekday())
        for r in c.execute("SELECT * FROM orari_vietati ORDER BY id"):
            materiali = {m.lower() for m in json.loads(r["materiali"] or "[]")}
            if materiali and not (materiali & famiglie):
                continue
            if r["dalle"] < r["alle"]:
                dentro = giorno in r["giorni"] and r["dalle"] <= ora < r["alle"]
            else:                       # fascia a cavallo della mezzanotte (es. 23:00–07:00)
                dentro = (giorno in r["giorni"] and ora >= r["dalle"]) or (ieri in r["giorni"] and ora < r["alle"])
            if dentro:
                return r
        return None

    def _descrivi_orario(r) -> str:
        nomi = "lun mar mer gio ven sab dom".split()
        giorni = "tutti i giorni" if r["giorni"] == "1234567" else ", ".join(nomi[int(g) - 1] for g in r["giorni"])
        mat = json.loads(r["materiali"] or "[]")
        return f"{r['dalle']}–{r['alle']} ({giorni}{', solo ' + ', '.join(mat) if mat else ''})"

    def _firma(b) -> tuple:
        return tuple((b[k] or "").strip().lower() for k in ("materiale", "variante", "marca", "colore_nome"))

    def _stati_materiali(c, righe: list) -> dict:
        """Stato dei materiali per ogni prenotazione, calcolato ogni volta (verifica dinamica):
        nessuno · presenti · da_preparare · pronto · rifiutato. Se una prenotazione precedente richiede un
        cambio, quelle dopo non risultano "presenti": la configurazione di allora non sarà più quella di oggi."""
        caricate = nucleo.bobine_in_stampante(c)
        bob = {r["id"]: r for r in c.execute("SELECT * FROM bobine")}
        firme = {_firma(bob[i]) for i in caricate if i in bob}
        config = int(nucleo.impostazione(c, "config_versione", "0"))
        adesso_iso = datetime.now().isoformat(timespec="minutes")
        out, cambio_prima = {}, False
        for p in sorted(righe, key=lambda x: x["inizio"]):
            req = [r["bobina_id"] for r in c.execute("SELECT bobina_id FROM richieste_materiali WHERE prenotazione_id = ?", (p["id"],))]
            prep = c.execute("SELECT * FROM preparazioni WHERE prenotazione_id = ?", (p["id"],)).fetchone()
            mancanti = [b for b in req if b not in caricate and not (b in bob and _firma(bob[b]) in firme)]
            if not req:
                stato = "nessuno"
            elif prep and prep["stato"] == "rifiutato":
                stato = "rifiutato"
            elif prep and prep["stato"] == "pronto" and prep["config_versione"] == config and not mancanti:
                stato = "pronto"
            elif not mancanti and not cambio_prima:
                stato = "presenti"
            else:
                stato = "da_preparare"
            if p["fine"] >= adesso_iso and req and mancanti:
                cambio_prima = True
            out[p["id"]] = {"stato": stato, "mancanti": [{"id": b, "nome": bob[b]["nome"] if b in bob else b} for b in mancanti],
                            "preparazione": dict(prep) if prep else None}
        return out

    def _prenotazioni_json(c, righe: list) -> list:
        stati = _stati_materiali(c, righe)
        dati = carica_dati(c)
        b = dati.bobine_per_id()
        out = []
        for p in righe:
            d = dict(p)
            materiali, avvisi = [], []
            for r in c.execute("SELECT r.bobina_id, r.grammi, x.nome, x.colore, x.materiale FROM richieste_materiali r "
                               "JOIN bobine x ON x.id = r.bobina_id WHERE r.prenotazione_id = ?", (p["id"],)):
                materiali.append({"bobina_id": r["bobina_id"], "nome": r["nome"], "colore": r["colore"],
                                  "materiale": r["materiale"], "grammi": r["grammi"]})
                if r["grammi"] and r["bobina_id"] in b:
                    rim = grammi_rimasti(b[r["bobina_id"]], dati.stampe)
                    if Decimal(r["grammi"]) > rim:
                        avvisi.append(f"{r['nome']}: servono {r['grammi']} g ma ne restano {rim} g")
            d.update(materiali=materiali, avvisi=avvisi, **stati[p["id"]])
            out.append(d)
        return out

    def _controlla_prenotazione(c, dati: PrenotazioneIn, u, pid: str | None = None):
        if dati.fine <= dati.inizio:
            raise HTTPException(422, "La fine deve essere dopo l'inizio")
        if dati.fine - dati.inizio > MAX_DURATA:
            raise HTTPException(422, "Una prenotazione dura al massimo 7 giorni")
        ini, fin = dati.inizio.isoformat(timespec="minutes"), dati.fine.isoformat(timespec="minutes")
        conflitto = c.execute("SELECT chi, inizio, fine FROM prenotazioni WHERE inizio < ? AND fine > ? AND id IS NOT ?",
                              (fin, ini, pid)).fetchone()
        if conflitto:
            raise HTTPException(409, f"Fascia già prenotata da {conflitto['chi']} ({conflitto['inizio']} → {conflitto['fine']})")
        ids = [m.bobina_id for m in dati.materiali]
        for bid in ids:
            r = c.execute("SELECT nome, stato FROM bobine WHERE id = ?", (bid,)).fetchone()
            if not r:
                raise HTTPException(422, f"Bobina '{bid}' sconosciuta")
            if r["stato"] != "attivo":
                raise HTTPException(422, f"{r['nome']} è esaurita")
        if dati.bozza_id:
            bz = c.execute("SELECT bozza, creata_da FROM stampe WHERE id = ?", (dati.bozza_id,)).fetchone()
            if not bz or not bz["bozza"] or bz["creata_da"] != u["nome"]:
                raise HTTPException(422, "Bozza non trovata")
        famiglie = _famiglie(c, ids) | ({dati.materiale.lower()} if dati.materiale else set())
        vietato = _orario_vietato(c, dati.inizio, famiglie)
        if vietato:
            raise HTTPException(409, f"Non si può iniziare alle {dati.inizio.strftime('%H:%M')}: fascia vietata "
                                     f"{_descrivi_orario(vietato)}{' · ' + vietato['nota'] if vietato['nota'] else ''}")
        return ini, fin

    def _scrivi_richieste(c, pid: str, dati: PrenotazioneIn) -> None:
        c.execute("DELETE FROM richieste_materiali WHERE prenotazione_id = ?", (pid,))
        visti = set()
        for m in dati.materiali:
            if m.bobina_id not in visti:
                visti.add(m.bobina_id)
                c.execute("INSERT INTO richieste_materiali(prenotazione_id, bobina_id, grammi) VALUES (?,?,?)",
                          (pid, m.bobina_id, str(m.grammi) if m.grammi is not None else None))

    @app.get("/api/prenotazioni")
    def elenco_prenotazioni(dal: date | None = None, u=Depends(utente), c=Depends(db)):
        inizio = (dal or date.today()).isoformat()
        righe = c.execute("SELECT * FROM prenotazioni WHERE fine >= ? ORDER BY inizio", (inizio,)).fetchall()
        return _prenotazioni_json(c, righe)

    @app.post("/api/prenotazioni", status_code=201)
    def nuova_prenotazione(dati: PrenotazioneIn, u=Depends(utente), c=Depends(db)):
        ini, fin = _controlla_prenotazione(c, dati, u)
        pid = nuovo_id("pr")
        c.execute("INSERT INTO prenotazioni(id, chi, inizio, fine, descrizione, materiale, bozza_id, creata) VALUES (?,?,?,?,?,?,?,?)",
                  (pid, u["nome"], ini, fin, dati.descrizione, dati.materiale, dati.bozza_id, adesso()))
        _scrivi_richieste(c, pid, dati)
        registra(c, u["nome"], "nuova prenotazione", {"id": pid, "inizio": ini, "fine": fin, "materiali": len(dati.materiali)})
        ore = Decimal((dati.fine - dati.inizio).total_seconds()) / 3600
        return {"id": pid, "obbligatoria": ore > ORE_MINIME_PRENOTAZIONE}

    @app.put("/api/prenotazioni/{pid}")
    def modifica_prenotazione(pid: str, dati: PrenotazioneIn, u=Depends(utente), c=Depends(db)):
        r = c.execute("SELECT * FROM prenotazioni WHERE id = ?", (pid,)).fetchone()
        if not r:
            raise HTTPException(404, "Prenotazione non trovata")
        if r["chi"] != u["nome"] and not u["admin"]:
            raise HTTPException(403, "La modifica solo chi l'ha fatta (o l'amministratore)")
        ini, fin = _controlla_prenotazione(c, dati, u, pid)
        prima = sorted(x["bobina_id"] for x in c.execute("SELECT bobina_id FROM richieste_materiali WHERE prenotazione_id = ?", (pid,)))
        c.execute("UPDATE prenotazioni SET inizio=?, fine=?, descrizione=?, materiale=?, bozza_id=?, modificata=? WHERE id=?",
                  (ini, fin, dati.descrizione, dati.materiale, dati.bozza_id, adesso(), pid))
        _scrivi_richieste(c, pid, dati)
        if sorted({m.bobina_id for m in dati.materiali}) != prima:
            c.execute("DELETE FROM preparazioni WHERE prenotazione_id = ?", (pid,))   # materiali cambiati: va rivista
        registra(c, u["nome"], "prenotazione modificata", {"id": pid, "prima": {"inizio": r["inizio"], "fine": r["fine"]},
                                                          "dopo": {"inizio": ini, "fine": fin}})
        return {"ok": True}

    @app.delete("/api/prenotazioni/{pid}")
    def elimina_prenotazione(pid: str, u=Depends(utente), c=Depends(db)):
        r = c.execute("SELECT * FROM prenotazioni WHERE id = ?", (pid,)).fetchone()
        if not r:
            raise HTTPException(404, "Prenotazione non trovata")
        if r["chi"] != u["nome"] and not u["admin"]:
            raise HTTPException(403, "Può cancellarla solo chi l'ha fatta")
        c.execute("DELETE FROM prenotazioni WHERE id = ?", (pid,))
        registra(c, u["nome"], "prenotazione cancellata", dict(r))
        return {"ok": True}

    GIORNI_DA_REGISTRARE = 14

    def _da_registrare(c, u) -> list:
        """Prenotazioni finite da poco (di chi chiede) senza una stampa registrata in quei giorni: l'app
        chiede "hai stampato?" finché non si registra la stampa o si risponde "non stampata"."""
        ora = datetime.now()
        righe = c.execute("SELECT * FROM prenotazioni WHERE chi = ? AND fine < ? AND fine >= ? AND chiusa IS NULL ORDER BY inizio",
                          (u["nome"], ora.isoformat(timespec="minutes"),
                           (ora - timedelta(days=GIORNI_DA_REGISTRARE)).isoformat(timespec="minutes"))).fetchall()
        senza = [p for p in righe if not c.execute(
            "SELECT 1 FROM stampe WHERE bozza = 0 AND (chi = ? OR creata_da = ? OR EXISTS (SELECT 1 FROM json_each(stampe.soci) WHERE value = ?)) AND substr(data, 1, 10) BETWEEN ? AND ?",
            (u["nome"], u["nome"], u["nome"], p["inizio"][:10], p["fine"][:10])).fetchone()]
        out = _prenotazioni_json(c, senza)
        for p in out:                               # la bozza collegata serve solo se esiste ancora
            if p.get("bozza_id") and not c.execute("SELECT 1 FROM stampe WHERE id = ? AND bozza = 1 AND creata_da = ?",
                                                   (p["bozza_id"], u["nome"])).fetchone():
                p["bozza_id"] = None
        return out

    @app.post("/api/prenotazioni/{pid}/non-stampata")
    def prenotazione_non_stampata(pid: str, u=Depends(utente), c=Depends(db)):
        """Risposta a "hai stampato?": la prenotazione è passata senza una stampa da registrare."""
        r = c.execute("SELECT * FROM prenotazioni WHERE id = ?", (pid,)).fetchone()
        if not r:
            raise HTTPException(404, "Prenotazione non trovata")
        if r["chi"] != u["nome"] and not u["admin"]:
            raise HTTPException(403, "Risponde solo chi l'ha fatta (o l'amministratore)")
        c.execute("UPDATE prenotazioni SET chiusa = 'non_stampata' WHERE id = ?", (pid,))
        registra(c, u["nome"], "prenotazione senza stampa", {"id": pid, "chi": r["chi"], "inizio": r["inizio"], "fine": r["fine"]})
        return {"ok": True}

    @app.post("/api/prenotazioni/{pid}/preparazione")
    def preparazione(pid: str, dati: PreparazioneIn, u=Depends(utente), c=Depends(db)):
        """Il gestore conferma di aver preparato i materiali (Pronto) o rifiuta la richiesta, con una nota."""
        nucleo.richiedi_gestore(c, u)
        r = c.execute("SELECT * FROM prenotazioni WHERE id = ?", (pid,)).fetchone()
        if not r:
            raise HTTPException(404, "Prenotazione non trovata")
        if dati.stato == "pronto":
            mancanti = _stati_materiali(c, [r])[pid]["mancanti"]
            if mancanti:
                raise HTTPException(409, "Mancano ancora in stampante: " + ", ".join(m["nome"] for m in mancanti)
                                    + ". Mettili negli slot e poi conferma.")
        c.execute("INSERT OR REPLACE INTO preparazioni(prenotazione_id, stato, config_versione, da, quando, nota) VALUES (?,?,?,?,?,?)",
                  (pid, dati.stato, int(nucleo.impostazione(c, "config_versione", "0")), u["nome"], adesso(), (dati.nota or "").strip() or None))
        registra(c, u["nome"], "preparazione " + dati.stato, {"prenotazione": pid, "chi": r["chi"], "nota": dati.nota})
        return {"ok": True}

    # orari vietati: li gestiscono chi ospita / il gestore e l'amministratore
    def puo_gestire_orari(c, u) -> bool:
        return bool(u["admin"]) or u["nome"] in (nucleo.gestore_attuale(c), carica_regole(c).ospite)

    @app.get("/api/orari-vietati")
    def elenco_orari(u=Depends(utente), c=Depends(db)):
        return {"puo_modificare": puo_gestire_orari(c, u), "gestore": nucleo.gestore_attuale(c),
                "orari": [dict(r) | {"materiali": json.loads(r["materiali"] or "[]"), "descrizione": _descrivi_orario(r)}
                          for r in c.execute("SELECT * FROM orari_vietati ORDER BY id")]}

    @app.post("/api/orari-vietati", status_code=201)
    def nuovo_orario(dati: OrarioVietatoIn, u=Depends(utente), c=Depends(db)):
        if not puo_gestire_orari(c, u):
            raise HTTPException(403, "Gli orari vietati li decidono chi ospita la stampante e l'amministratore")
        if dati.dalle == dati.alle:
            raise HTTPException(422, "Inizio e fine della fascia coincidono")
        giorni = "".join(sorted(set(dati.giorni)))
        oid = c.execute("INSERT INTO orari_vietati(giorni, dalle, alle, materiali, nota, creato_da, creato) VALUES (?,?,?,?,?,?,?)",
                        (giorni, dati.dalle, dati.alle, json.dumps([m.strip() for m in dati.materiali if m.strip()]) if dati.materiali else None,
                         (dati.nota or "").strip() or None, u["nome"], adesso())).lastrowid
        registra(c, u["nome"], "orario vietato aggiunto", {"id": oid, **dati.model_dump()})
        return {"id": oid}

    @app.delete("/api/orari-vietati/{oid}")
    def elimina_orario(oid: int, u=Depends(utente), c=Depends(db)):
        if not puo_gestire_orari(c, u):
            raise HTTPException(403, "Gli orari vietati li decidono chi ospita la stampante e l'amministratore")
        r = c.execute("SELECT * FROM orari_vietati WHERE id = ?", (oid,)).fetchone()
        if not r:
            raise HTTPException(404, "Fascia non trovata")
        c.execute("DELETE FROM orari_vietati WHERE id = ?", (oid,))
        registra(c, u["nome"], "orario vietato tolto", dict(r))
        return {"ok": True}

    nucleo.pubblica(locals())
