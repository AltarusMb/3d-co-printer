"""Riepilogo per la Home: saldo, ultime stampe, prossime prenotazioni, avvisi."""
from __future__ import annotations

from conti_stampante import costo_stampa, grammi_rimasti, pareggio, saldi, serve_pareggio
from datetime import datetime
from fastapi import Depends

from ..comune import SOGLIA_QUASI_FINITA
from ..servizi import carica_dati, carica_regole, saldi_correnti


def monta(app, nucleo) -> None:
    db, utente = nucleo.db, nucleo.utente

    # --- riepilogo (Home) ---

    @app.get("/api/riepilogo")
    def riepilogo(u=Depends(utente), c=Depends(db)):
        regole, dati = carica_regole(c), carica_dati(c)
        s, _ = saldi_correnti(c, dati, regole.persone)
        b = dati.bobine_per_id()
        # le più recenti come nell'Archivio: giorno, ora di inizio, poi momento di registrazione
        # (ordinare solo per giorno lasciava fuori le stampe nuove di un giorno con già 5 stampe)
        per_id = {st.id: st for st in dati.stampe}
        ultime = [per_id[r["id"]] for r in c.execute(
            "SELECT id FROM stampe WHERE bozza = 0 ORDER BY data DESC, ora_inizio DESC, creata DESC, rowid DESC LIMIT 5") if r["id"] in per_id]
        autori = {r["id"]: r["creata_da"] for r in c.execute("SELECT id, creata_da FROM stampe")}
        prossime = c.execute("SELECT * FROM prenotazioni WHERE fine >= ? ORDER BY inizio LIMIT 5",
                             (datetime.now().isoformat(timespec="minutes"),)).fetchall()
        attive = {r["id"] for r in c.execute("SELECT id FROM bobine WHERE stato = 'attivo'")}
        quasi_finite = [bo.nome for bo in dati.bobine
                        if bo.id in attive and grammi_rimasti(bo, dati.stampe) < SOGLIA_QUASI_FINITA]
        return {
            "io": u["nome"],
            "mio_saldo": str(s[u["nome"]]),
            "saldi": {p: str(v) for p, v in s.items()},
            "pareggio": [{"da": d, "a": a, "importo": str(i)} for d, a, i in pareggio(s)],
            "serve_pareggio": serve_pareggio(s, regole),
            "ultime_stampe": [{"id": st.id, "data": st.data.isoformat(), "chi": st.chi,
                               "descrizione": st.descrizione, "esito": st.esito, "creata_da": autori.get(st.id), "comune": st.comune, "soci": list(st.soci),
                               "grammi": str(sum(st.consumi.values())),
                               "costo": str(costo_stampa(st, b, carica_regole(c, st.data))["totale"])} for st in ultime],
            "prossime_prenotazioni": nucleo._prenotazioni_json(c, prossime),
            "gestore": nucleo.gestore_attuale(c),
            "da_preparare": [p for p in nucleo._prenotazioni_json(c, c.execute(
                "SELECT * FROM prenotazioni WHERE fine >= ? ORDER BY inizio", (datetime.now().isoformat(timespec="minutes"),)).fetchall())
                if p["stato"] == "da_preparare"] if u["nome"] == nucleo.gestore_attuale(c) else [],
            "da_registrare": nucleo._da_registrare(c, u),
            "bobine_quasi_finite": quasi_finite,
            "mie_bozze": c.execute("SELECT count(*) FROM stampe WHERE bozza = 1 AND creata_da = ?", (u["nome"],)).fetchone()[0],
        }

    nucleo.pubblica(locals())
