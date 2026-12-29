"""Stampe: registrazione, bozze, stampe comuni, scheda dettagliata, Archivio, Ristampa.
Scelte in Specifiche/Decisioni_Stampe_0.7.md e Decisioni_Archivio_0.8.md.
"""
from __future__ import annotations

import json

from conti_stampante import Stampa, costo_stampa, grammi_rimasti
from datetime import date
from decimal import Decimal
from fastapi import Depends, HTTPException

from ..comune import nuovo_id
from ..db import adesso, registra
from ..schemi import StampaIn
from ..servizi import carica_dati, carica_regole, soci_stampa


def monta(app, nucleo) -> None:
    controlla_socio, db, utente = nucleo.controlla_socio, nucleo.db, nucleo.utente

    # --- stampe ---
    # Stampa comune: oggetto per tutti, costo diviso in parti uguali (motore, Stampa.comune).
    # Stampa divisa tra alcuni soci (1.3.0): `soci` = chi la paga, in parti uguali; `chi` = chi l'ha lanciata.
    # Bozza: simulazione visibile solo a chi la crea; non entra nei conti né nei grammi finché non
    # si conferma "Stampata" (Specifiche/Decisioni_Stampe_0.7.md).
    # Scheda dettagliata e Archivio: Specifiche/Decisioni_Archivio_0.8.md.

    CAMPI_SCHEDA = ("ora_inizio", "per_altri", "destinatario", "tecnica", "note", "motivo_fallimento", "voto",
                    "etichette", "link_modello", "autore_modello")

    def _stampa_da_input(c, dati: StampaIn, u, sid="anteprima", riga=None) -> Stampa:
        """`riga` = la stampa che si sta modificando (None se è nuova): le sue bobine restano valide anche
        se nel frattempo sono esaurite, e resta valido il socio a cui era intestata."""
        comune, soci = _soci_da_input(c, dati, u, riga)
        if len(soci) == 1:                       # la paga uno solo: è una stampa sua, come sempre
            dati, soci = dati.model_copy(update={"chi": soci[0]}), ()
        chi = controlla_socio(c, dati.chi or u["nome"], anche_ex=bool(riga) and riga["chi"] == (dati.chi or u["nome"]))
        # A nome di un altro socio registrano solo l'amministratore e il gestore della stampante, che ha la
        # macchina in casa e spesso lancia le stampe degli altri (0.10.1, nota di sviluppo del 19/11).
        gestore = nucleo.gestore_attuale(c)
        if chi != u["nome"] and not u["admin"] and u["nome"] != gestore and not (riga and riga["chi"] == chi):
            raise HTTPException(403, f"Una stampa a nome di {chi} la registra {chi}, il gestore della stampante ({gestore}) o l'amministratore")
        gia = {x["bobina_id"] for x in c.execute("SELECT bobina_id FROM consumi WHERE stampa_id = ?", (riga["id"],))} \
            if riga and not riga["bozza"] else set()
        for cons in dati.consumi:
            r = c.execute("SELECT nome, stato FROM bobine WHERE id = ?", (cons.bobina_id,)).fetchone()
            if not r:
                raise HTTPException(422, f"Bobina '{cons.bobina_id}' sconosciuta")
            if r["stato"] != "attivo" and cons.bobina_id not in gia:
                raise HTTPException(422, f"{r['nome']} è esaurita: per usarla va prima ripristinata nel Magazzino")
        consumi: dict = {}
        for cons in dati.consumi:
            consumi[cons.bobina_id] = consumi.get(cons.bobina_id, Decimal(0)) + cons.grammi
        return Stampa(sid, dati.data or date.today(), chi, consumi, dati.ore, dati.esito, dati.descrizione, comune, soci)

    def _soci_da_input(c, dati: StampaIn, u, riga) -> tuple:
        """(comune, tra chi si divide). Scelti tutti i soci di quel giorno = stampa comune."""
        if dati.comune or not dati.soci:
            return dati.comune, ()
        gia = soci_stampa(riga) if riga and not riga["bozza"] else ()      # in una stampa già registrata restano validi
        nomi = {controlla_socio(c, n, anche_ex=True) for n in dati.soci}
        attivi = carica_regole(c, dati.data or date.today()).attivi(dati.data or date.today())
        for n in nomi:
            if len(nomi) > 1 and n not in attivi and n not in gia:
                raise HTTPException(422, f"{n} non era socio il giorno di questa stampa")
        if len(nomi) > 1 and u["nome"] not in nomi and not u["admin"] and u["nome"] != nucleo.gestore_attuale(c) and nomi != set(gia):
            raise HTTPException(403, "Una stampa pagata solo da altri la registra uno di loro, il gestore della stampante o l'amministratore")
        if len(nomi) > 1 and nomi == set(attivi):
            return True, ()
        return False, tuple(p for p in carica_regole(c).persone if p in nomi)

    def _scheda_da_input(dati: StampaIn) -> dict:
        """I campi descrittivi della scheda, pronti per il database."""
        etichette, viste = [], set()
        for e in dati.etichette:
            e = " ".join(e.split())[:30]
            if e and e.lower() not in viste:
                viste.add(e.lower()); etichette.append(e)
        tecnica = dati.tecnica.model_dump(exclude_none=True, mode="json") if dati.tecnica else {}
        testo = lambda v: (v or "").strip() or None
        return {"ora_inizio": dati.ora_inizio, "per_altri": int(dati.per_altri),
                "destinatario": testo(dati.destinatario) if dati.per_altri else None,
                "tecnica": json.dumps(tecnica, ensure_ascii=False) if tecnica else None,
                "note": testo(dati.note),
                "motivo_fallimento": dati.motivo_fallimento if dati.esito in ("fallita", "parziale") else None,
                "voto": dati.voto, "etichette": json.dumps(etichette, ensure_ascii=False) if etichette else None,
                "link_modello": testo(dati.link_modello), "autore_modello": testo(dati.autore_modello)}

    def _costo_json(costo: dict) -> dict:
        return {k: (str(v) if isinstance(v, Decimal) else v) for k, v in costo.items() if k not in ("dettaglio", "dovuti")} | {
            "dovuti": {p: str(v) for p, v in costo.get("dovuti", {}).items()},
            "dettaglio": [{**d, "grammi": str(d["grammi"]), "valore": str(d["valore"])} for d in costo["dettaglio"]]}

    def _avvisi_grammi(c, st: Stampa) -> list:
        """Stampa che usa più filamento di quanto ne resta: solo un avviso, non blocca (il peso dichiarato
        di una bobina non è mai esatto). Il residuo si conta senza questa stessa stampa."""
        dati = carica_dati(c)
        b = dati.bobine_per_id()
        altre = [x for x in dati.stampe if x.id != st.id]
        out = []
        for bid, g in st.consumi.items():
            if bid in b:
                rim = max(grammi_rimasti(b[bid], altre), Decimal(0))
                if g > rim:
                    out.append(f"{b[bid].nome}: servono {g:f} g ma ne restano {rim:f} g")
        return out

    def _scrivi_stampa(c, sid: str, st: Stampa, u, bozza: bool, nuova: bool, scheda: dict, conferma: bool = False) -> None:
        campi = ", ".join(CAMPI_SCHEDA)
        soci_db = json.dumps(st.soci, ensure_ascii=False) if st.soci else None
        valori_scheda = tuple(scheda[k] for k in CAMPI_SCHEDA)
        if nuova:
            c.execute(f"INSERT INTO stampe(id, data, chi, ore, esito, descrizione, creata_da, creata, comune, soci, bozza, confermata, {campi}) "
                      f"VALUES (?,?,?,?,?,?,?,?,?,?,?,?,{','.join('?' * len(CAMPI_SCHEDA))})",
                      (sid, st.data.isoformat(), st.chi, str(st.ore), st.esito, st.descrizione, u["nome"], adesso(),
                       int(st.comune), soci_db, int(bozza), None if bozza else adesso()) + valori_scheda)
        else:
            c.execute(f"UPDATE stampe SET data=?, chi=?, ore=?, esito=?, descrizione=?, comune=?, soci=?, bozza=?, modificata=?, "
                      f"{', '.join(k + '=?' for k in CAMPI_SCHEDA)} WHERE id=?",
                      (st.data.isoformat(), st.chi, str(st.ore), st.esito, st.descrizione, int(st.comune), soci_db, int(bozza),
                       adesso()) + valori_scheda + (sid,))
            if conferma:                       # la bozza diventa definitiva adesso
                c.execute("UPDATE stampe SET confermata = ? WHERE id = ?", (adesso(), sid))
            c.execute("DELETE FROM consumi WHERE stampa_id = ?", (sid,))
        for bid, g in st.consumi.items():
            c.execute("INSERT INTO consumi(stampa_id, bobina_id, grammi) VALUES (?,?,?)", (sid, bid, str(g)))

    def _riga_stampa(c, sid: str, u):
        """Una stampa che chi chiede può vedere: definitiva, oppure una sua bozza."""
        r = c.execute("SELECT * FROM stampe WHERE id = ?", (sid,)).fetchone()
        if not r or (r["bozza"] and r["creata_da"] != u["nome"]):   # le bozze altrui non esistono
            raise HTTPException(404, "Stampa non trovata")
        return r

    def _stampa_json(c, r, bc: tuple) -> dict:
        """Scheda di una stampa per elenchi, Archivio e dettaglio. bc = (bobine del motore, colori)."""
        b, colori = bc
        consumi = {x["bobina_id"]: Decimal(x["grammi"]) for x in c.execute("SELECT * FROM consumi WHERE stampa_id = ?", (r["id"],))}
        st = Stampa(r["id"], date.fromisoformat(r["data"][:10]), r["chi"], consumi, Decimal(r["ore"]), r["esito"],
                    r["descrizione"] or "", bool(r["comune"]), soci_stampa(r))
        validi = bool(consumi) and all(k in b for k in consumi)
        d = {"id": r["id"], "data": r["data"][:10], "ora_inizio": r["ora_inizio"], "chi": r["chi"], "ore": r["ore"],
             "esito": r["esito"], "descrizione": r["descrizione"], "creata_da": r["creata_da"], "creata": r["creata"],
             "modificata": r["modificata"], "comune": bool(r["comune"]), "soci": list(st.soci), "bozza": bool(r["bozza"]),
             "per_altri": bool(r["per_altri"]), "destinatario": r["destinatario"], "voto": r["voto"],
             "etichette": json.loads(r["etichette"]) if r["etichette"] else [],
             "motivo_fallimento": r["motivo_fallimento"], "note": r["note"],
             "link_modello": r["link_modello"], "autore_modello": r["autore_modello"],
             "tecnica": json.loads(r["tecnica"]) if r["tecnica"] else {},
             "consumi": {k: str(v) for k, v in consumi.items()},
             "bobine": {k: {"nome": b[k].nome, "materiale": b[k].materiale,
                            "colore": colori.get(k)} for k in consumi if k in b},
             "grammi": str(sum(consumi.values(), Decimal(0))),
             "costo": _costo_json(costo_stampa(st, b, carica_regole(c, st.data))) if validi else None}
        allegati = nucleo._allegati_di(c, r["id"])
        d["allegati"] = [nucleo._allegato_json(a) for a in allegati]
        d["copertina"] = nucleo._copertina(allegati)
        if r["bozza"]:
            d["avvisi"] = _avvisi_grammi(c, st) if validi else []
        return d

    def _bobine_e_colori(c) -> tuple:
        return carica_dati(c).bobine_per_id(), {r["id"]: r["colore"] for r in c.execute("SELECT id, colore FROM bobine")}

    @app.post("/api/stampe/anteprima")
    def anteprima_stampa(dati: StampaIn, stampa: str | None = None, u=Depends(utente), c=Depends(db)):
        """`stampa` = id della stampa che si sta modificando (le sue bobine esaurite restano valide)."""
        riga = _riga_stampa(c, stampa, u) if stampa else None
        st = _stampa_da_input(c, dati, u, stampa or "anteprima", riga)
        return _costo_json(costo_stampa(st, carica_dati(c).bobine_per_id(), carica_regole(c, st.data))) | {
            "avvisi": _avvisi_grammi(c, st)}

    @app.get("/api/stampe")
    def elenco_stampe(limite: int = 50, u=Depends(utente), c=Depends(db)):
        """Stampe definitive, dalla più recente (per l'Archivio fino a 1000)."""
        b = _bobine_e_colori(c)
        righe = c.execute("SELECT * FROM stampe WHERE bozza = 0 ORDER BY data DESC, ora_inizio DESC, creata DESC, rowid DESC LIMIT ?",
                          (max(1, min(limite, 1000)),)).fetchall()
        return [_stampa_json(c, r, b) for r in righe]

    @app.get("/api/stampe/{sid}")
    def dettaglio_stampa(sid: str, u=Depends(utente), c=Depends(db)):
        r = _riga_stampa(c, sid, u)
        d = _stampa_json(c, r, _bobine_e_colori(c))
        d["puo_modificare"] = r["creata_da"] == u["nome"] or (bool(u["admin"]) and not r["bozza"])
        return d

    @app.get("/api/bozze")
    def mie_bozze(u=Depends(utente), c=Depends(db)):
        """Le bozze di chi chiede: nessuno vede quelle degli altri, nemmeno l'amministratore."""
        b = _bobine_e_colori(c)
        return [_stampa_json(c, r, b) for r in
                c.execute("SELECT * FROM stampe WHERE bozza = 1 AND creata_da = ? ORDER BY creata DESC", (u["nome"],)).fetchall()]

    def _economia(c, data, chi, ore, comune, soci, consumi) -> tuple:
        """Ciò che di una stampa conta nei conti (dopo una chiusura non cambia più)."""
        return (str(data)[:10], chi, Decimal(str(ore)).normalize(), bool(comune), tuple(sorted(soci)),
                tuple(sorted((k, Decimal(str(v)).normalize()) for k, v in consumi.items())))

    def _economia_salvata(c, r) -> tuple:
        consumi = {x["bobina_id"]: x["grammi"] for x in c.execute("SELECT * FROM consumi WHERE stampa_id = ?", (r["id"],))}
        return _economia(c, r["data"], r["chi"], r["ore"], r["comune"], soci_stampa(r), consumi)

    @app.post("/api/stampe", status_code=201)
    def nuova_stampa(dati: StampaIn, u=Depends(utente), c=Depends(db)):
        sid = nuovo_id("st")
        st = _stampa_da_input(c, dati, u, sid)
        if not dati.bozza:
            nucleo.richiedi_aperto(c, st.data, "stampe con quella data")
        _scrivi_stampa(c, sid, st, u, dati.bozza, nuova=True, scheda=_scheda_da_input(dati))
        nucleo._collega_allegati(c, sid, dati.allegati, u, dati.piatto)
        costo = costo_stampa(st, carica_dati(c).bobine_per_id(), carica_regole(c, st.data))
        if not dati.bozza:                     # le bozze sono private: nel registro solo quando si confermano
            registra(c, u["nome"], "nuova stampa", {"id": sid, "chi": st.chi, "comune": st.comune, "soci": list(st.soci), "costo": costo["totale"]})
        return {"id": sid, "bozza": dati.bozza, "costo": _costo_json(costo), "avvisi": _avvisi_grammi(c, st)}

    @app.put("/api/stampe/{sid}")
    def modifica_stampa(sid: str, dati: StampaIn, u=Depends(utente), c=Depends(db)):
        """Bozza: la modifica solo chi l'ha creata; con bozza=false diventa definitiva ("Stampata ✓").
        Stampa definitiva: la modifica chi l'ha registrata o l'amministratore, non torna bozza,
        e il registro tiene il prima e il dopo di ogni campo cambiato."""
        r = _riga_stampa(c, sid, u)
        if not r["bozza"]:
            if r["creata_da"] != u["nome"] and not u["admin"]:
                raise HTTPException(403, f"La modifica solo {r['creata_da']} (che l'ha registrata) o l'amministratore")
            if dati.bozza:
                raise HTTPException(409, "Una stampa definitiva non torna bozza")
        prima = _stampa_json(c, r, _bobine_e_colori(c))
        st = _stampa_da_input(c, dati, u, sid, r)
        conferma = bool(r["bozza"]) and not dati.bozza
        if conferma:
            nucleo.richiedi_aperto(c, st.data, "stampe con quella data")
        elif not r["bozza"] and _economia_salvata(c, r) != _economia(c, st.data, st.chi, st.ore, st.comune, st.soci, st.consumi):
            nucleo.richiedi_aperto(c, min(date.fromisoformat(r["data"][:10]), st.data),
                                   "grammi, bobine, ore, data e chi di questa stampa (note, voto e foto sì)")
        _scrivi_stampa(c, sid, st, u, dati.bozza, nuova=False, scheda=_scheda_da_input(dati), conferma=conferma)
        nucleo._collega_allegati(c, sid, dati.allegati, u, dati.piatto)
        costo = costo_stampa(st, carica_dati(c).bobine_per_id(), carica_regole(c, st.data))
        if conferma:
            registra(c, u["nome"], "nuova stampa", {"id": sid, "chi": st.chi, "comune": st.comune, "soci": list(st.soci),
                                                    "costo": costo["totale"], "da_bozza": True})
        elif not r["bozza"]:
            dopo = _stampa_json(c, c.execute("SELECT * FROM stampe WHERE id = ?", (sid,)).fetchone(), _bobine_e_colori(c))
            chiavi = ("data", "ora_inizio", "chi", "ore", "esito", "descrizione", "comune", "soci", "per_altri", "destinatario",
                      "consumi", "tecnica", "note", "motivo_fallimento", "voto", "etichette", "link_modello", "autore_modello")
            diff = {k: {"prima": prima[k], "dopo": dopo[k]} for k in chiavi if prima[k] != dopo[k]}
            if diff:
                registra(c, u["nome"], "stampa modificata", {"id": sid, "titolo": dopo["descrizione"], "cambi": diff,
                                                             "costo_prima": (prima["costo"] or {}).get("totale"),
                                                             "costo_dopo": costo["totale"]})
        return {"id": sid, "bozza": dati.bozza, "costo": _costo_json(costo), "avvisi": _avvisi_grammi(c, st)}

    @app.delete("/api/stampe/{sid}")
    def elimina_stampa(sid: str, u=Depends(utente), c=Depends(db)):
        r = _riga_stampa(c, sid, u)
        if r["bozza"]:                         # bozza: solo chi l'ha creata, senza traccia (era privata)
            nucleo._rimuovi_allegati_stampa(c, sid)
            c.execute("DELETE FROM stampe WHERE id = ?", (sid,))
            return {"ok": True}
        if r["creata_da"] != u["nome"] and not u["admin"]:
            raise HTTPException(403, "Può eliminarla solo chi l'ha registrata")
        nucleo.richiedi_aperto(c, date.fromisoformat(r["data"][:10]), "questa stampa")
        nucleo._rimuovi_allegati_stampa(c, sid)
        c.execute("DELETE FROM stampe WHERE id = ?", (sid,))
        registra(c, u["nome"], "stampa eliminata", dict(r))
        return {"ok": True}

    @app.post("/api/stampe/{sid}/ristampa", status_code=201)
    def ristampa(sid: str, u=Depends(utente), c=Depends(db)):
        """Nuova BOZZA (di chi la chiede) con gli stessi dati e gli stessi file 3D: si corregge e si conferma "Stampata"."""
        r = _riga_stampa(c, sid, u)
        attive = {x["id"] for x in c.execute("SELECT id FROM bobine WHERE stato = 'attivo'")}
        consumi = [x for x in c.execute("SELECT * FROM consumi WHERE stampa_id = ?", (sid,)) if x["bobina_id"] in attive]
        if not consumi:
            raise HTTPException(409, "Le bobine di questa stampa non sono più nel magazzino attivo")
        # chi la rifà resta tra chi la paga solo se c'era: se no la bozza è sua, e la divide lui come vuole
        gruppo = soci_stampa(r)
        soci = r["soci"] if u["nome"] in gruppo and set(gruppo) <= set(carica_regole(c).attivi(date.today())) else None
        nuova = nuovo_id("st")
        c.execute("INSERT INTO stampe(id, data, chi, ore, esito, descrizione, creata_da, creata, comune, bozza, per_altri, destinatario, "
                  "tecnica, etichette, link_modello, autore_modello, soci) VALUES (?,?,?,?, 'riuscita', ?,?,?,?,1,?,?,?,?,?,?,?)",
                  (nuova, date.today().isoformat(), u["nome"], r["ore"], r["descrizione"], u["nome"], adesso(), r["comune"],
                   r["per_altri"], r["destinatario"], r["tecnica"], r["etichette"], r["link_modello"], r["autore_modello"], soci))
        for x in consumi:
            c.execute("INSERT INTO consumi(stampa_id, bobina_id, grammi) VALUES (?,?,?)", (nuova, x["bobina_id"], x["grammi"]))
        modelli = [a["id"] for a in nucleo._allegati_di(c, sid) if a["tipo"] == "modello"]
        nucleo._collega_allegati(c, nuova, modelli, u, None)
        return {"id": nuova, "bobine_saltate": len(list(c.execute("SELECT 1 FROM consumi WHERE stampa_id = ?", (sid,)))) - len(consumi)}

    nucleo.pubblica(locals())
