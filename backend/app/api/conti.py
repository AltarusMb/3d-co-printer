"""Conti: spese, pagamenti, chi ha comprato cosa, saldi ed estratto conto, statistiche."""
from __future__ import annotations

from conti_stampante import costo_stampa, euro, grammi_rimasti, pareggio, saldi, serve_pareggio
from datetime import date, timedelta
from decimal import Decimal
from fastapi import Depends, HTTPException
from typing import Literal

from ..comune import eur, nuovo_id
from ..db import adesso, registra
from ..schemi import PagamentoIn, SpesaIn
from ..servizi import carica_dati, carica_regole, movimenti_storici


def monta(app, nucleo) -> None:
    controlla_socio, db, utente = nucleo.controlla_socio, nucleo.db, nucleo.utente

    # --- spese ---

    def _puo_correggere_spesa(r, u) -> bool:
        return bool(u["admin"]) or u["nome"] in (r["creata_da"], r["pagata_da"])

    @app.get("/api/spese")
    def elenco_spese(u=Depends(utente), c=Depends(db)):
        return [dict(r) | {"annullata": bool(r["annullata"]), "puo_correggere": _puo_correggere_spesa(r, u)}
                for r in c.execute("SELECT * FROM spese ORDER BY data DESC, rowid DESC")]

    def _spesa(c, spid: str, u):
        r = c.execute("SELECT * FROM spese WHERE id = ?", (spid,)).fetchone()
        if not r:
            raise HTTPException(404, "Spesa non trovata")
        if not _puo_correggere_spesa(r, u):
            raise HTTPException(403, "La corregge chi l'ha inserita o pagata (o l'amministratore)")
        if r["annullata"]:
            raise HTTPException(409, "La spesa è già annullata")
        return r

    @app.put("/api/spese/{spid}")
    def modifica_spesa(spid: str, dati: SpesaIn, u=Depends(utente), c=Depends(db)):
        r = _spesa(c, spid, u)
        # chi non fa più parte del gruppo resta valido dove c'era già (si corregge una spesa di allora)
        chi = controlla_socio(c, dati.pagata_da or r["pagata_da"], anche_ex=(dati.pagata_da or r["pagata_da"]) == r["pagata_da"])
        if dati.ripartizione not in (None, "uso", "uguale"):
            controlla_socio(c, dati.ripartizione, anche_ex=dati.ripartizione == r["ripartizione"])
        dopo = {"data": (dati.data or date.fromisoformat(r["data"])).isoformat(), "pagata_da": chi,
                "importo": str(dati.importo), "descrizione": dati.descrizione, "ripartizione": dati.ripartizione}
        c.execute("UPDATE spese SET data=?, pagata_da=?, importo=?, descrizione=?, ripartizione=?, modificata=? WHERE id=?",
                  (*dopo.values(), adesso(), spid))
        registra(c, u["nome"], "spesa modificata", {"id": spid, "prima": {k: r[k] for k in dopo}, "dopo": dopo})
        return {"ok": True}

    @app.post("/api/spese/{spid}/annulla")
    def annulla_spesa(spid: str, u=Depends(utente), c=Depends(db)):
        """Non si cancella: resta nell'elenco barrata e non conta più nei conti."""
        r = _spesa(c, spid, u)
        c.execute("UPDATE spese SET annullata = 1, annullata_da = ?, modificata = ? WHERE id = ?", (u["nome"], adesso(), spid))
        registra(c, u["nome"], "spesa annullata", dict(r))
        return {"ok": True}

    @app.post("/api/spese", status_code=201)
    def nuova_spesa(dati: SpesaIn, u=Depends(utente), c=Depends(db)):
        chi = controlla_socio(c, dati.pagata_da or u["nome"])
        if dati.ripartizione not in (None, "uso", "uguale"):
            controlla_socio(c, dati.ripartizione)
        spid = nuovo_id("sp")
        c.execute("INSERT INTO spese(id, data, pagata_da, importo, descrizione, ripartizione, creata_da) VALUES (?,?,?,?,?,?,?)",
                  (spid, (dati.data or date.today()).isoformat(), chi, str(dati.importo), dati.descrizione,
                   dati.ripartizione, u["nome"]))
        registra(c, u["nome"], "nuova spesa", {"id": spid, **dati.model_dump()})
        return {"id": spid}

    # --- pagamenti ---

    @app.get("/api/pagamenti")
    def elenco_pagamenti(u=Depends(utente), c=Depends(db)):
        return [dict(r) | {"confermato": bool(r["confermato"]), "annullato": bool(r["annullato"]),
                           "puo_annullare": bool(r["confermato"]) and (bool(u["admin"]) or r["a"] == u["nome"])}
                for r in c.execute("SELECT * FROM pagamenti ORDER BY data DESC, rowid DESC")]

    @app.post("/api/pagamenti", status_code=201)
    def nuovo_pagamento(dati: PagamentoIn, u=Depends(utente), c=Depends(db)):
        altro = controlla_socio(c, dati.controparte, anche_ex=True)       # con chi è uscito si può ancora pareggiare
        if altro == u["nome"]:
            raise HTTPException(422, "Non puoi pagare te stesso")
        da, a, conf = (u["nome"], altro, 0) if dati.verso == "dato" else (altro, u["nome"], 1)
        pid = nuovo_id("pg")
        c.execute("INSERT INTO pagamenti(id, data, da, a, importo, confermato) VALUES (?,?,?,?,?,?)",
                  (pid, (dati.data or date.today()).isoformat(), da, a, str(dati.importo), conf))
        registra(c, u["nome"], "nuovo pagamento", {"id": pid, "da": da, "a": a, "importo": dati.importo,
                                                   "confermato": bool(conf)})
        return {"id": pid, "confermato": bool(conf)}

    @app.post("/api/pagamenti/{pid}/conferma")
    def conferma_pagamento(pid: str, u=Depends(utente), c=Depends(db)):
        r = c.execute("SELECT * FROM pagamenti WHERE id = ?", (pid,)).fetchone()
        if not r:
            raise HTTPException(404, "Pagamento non trovato")
        if r["a"] != u["nome"]:
            raise HTTPException(403, "Lo conferma solo chi riceve i soldi")
        if r["annullato"]:
            raise HTTPException(409, "Il pagamento è stato annullato: se serve, registratene uno nuovo")
        c.execute("UPDATE pagamenti SET confermato = 1 WHERE id = ?", (pid,))
        registra(c, u["nome"], "pagamento confermato", {"id": pid})
        return {"ok": True}

    @app.post("/api/pagamenti/{pid}/annulla")
    def annulla_pagamento_confermato(pid: str, u=Depends(utente), c=Depends(db)):
        """Un pagamento già confermato (es. "Ho ricevuto" con l'importo sbagliato) lo annulla chi ha ricevuto
        i soldi o l'amministratore: resta visibile barrato, esce dai conti e il registro ne tiene traccia.
        Torna "non confermato", così anche la versione precedente dell'app non lo conta."""
        r = c.execute("SELECT * FROM pagamenti WHERE id = ?", (pid,)).fetchone()
        if not r:
            raise HTTPException(404, "Pagamento non trovato")
        if r["annullato"]:
            raise HTTPException(409, "Il pagamento è già annullato")
        if not r["confermato"]:
            raise HTTPException(409, f"Non è ancora confermato: lo può togliere {r['da']}, che l'ha inserito")
        if r["a"] != u["nome"] and not u["admin"]:
            raise HTTPException(403, f"Lo annulla {r['a']}, che ha ricevuto i soldi (o l'amministratore)")
        c.execute("UPDATE pagamenti SET confermato = 0, annullato = 1, annullato_da = ?, annullato_il = ? WHERE id = ?",
                  (u["nome"], adesso(), pid))
        registra(c, u["nome"], "pagamento confermato annullato", dict(r))
        return {"ok": True}

    @app.delete("/api/pagamenti/{pid}")
    def annulla_pagamento(pid: str, u=Depends(utente), c=Depends(db)):
        r = c.execute("SELECT * FROM pagamenti WHERE id = ?", (pid,)).fetchone()
        if not r:
            raise HTTPException(404, "Pagamento non trovato")
        if r["confermato"] or r["annullato"] or r["da"] != u["nome"]:
            raise HTTPException(403, "Si può annullare solo un proprio pagamento non ancora confermato")
        c.execute("DELETE FROM pagamenti WHERE id = ?", (pid,))
        registra(c, u["nome"], "pagamento annullato", dict(r))
        return {"ok": True}

    # --- conti ---

    @app.get("/api/acquisti")
    def acquisti(u=Depends(utente), c=Depends(db)):
        """Chi ha comprato cosa: bobine comuni e personali, spese, e quanto è già tornato indietro.

        Con le bobine comuni "a consumo" l'acquisto entra nei conti solo quando qualcuno le usa:
        qui si vede l'anticipo e quanto resta da recuperare. Con "parti uguali" si vede la quota
        già addebitata agli altri.
        """
        regole, dati = carica_regole(c), carica_dati(c)
        mov = movimenti_storici(c, dati)
        stato = {r["id"]: r["stato"] for r in c.execute("SELECT id, stato FROM bobine")}
        out = {p: {"bobine_comuni": [], "bobine_personali": [], "spese": [],
                   "rimborsato_filamento": Decimal(0), "quota_bobine_dagli_altri": Decimal(0)} for p in regole.persone}
        societa = []
        for b in sorted(dati.bobine, key=lambda x: (x.data_acquisto or date.min, x.nome)):
            if b.societa:
                residuo = max(grammi_rimasti(b, dati.stampe), Decimal(0)) * b.prezzo_grammo
                societa.append({"id": b.id, "nome": b.nome, "prezzo": eur(b.prezzo), "data": b.data_acquisto.isoformat() if b.data_acquisto else None,
                                "stato": stato.get(b.id), "valore_rimasto": eur(residuo)})
                continue
            if b.pagata_da not in out:
                continue
            residuo = max(grammi_rimasti(b, dati.stampe), Decimal(0)) * b.prezzo_grammo
            out[b.pagata_da]["bobine_comuni" if b.comune else "bobine_personali"].append(
                {"id": b.id, "nome": b.nome, "prezzo": eur(b.prezzo), "data": b.data_acquisto.isoformat() if b.data_acquisto else None,
                 "stato": stato.get(b.id), "valore_rimasto": eur(residuo)})
        for sp in sorted(dati.spese, key=lambda x: x.data):
            if sp.pagata_da in out:
                out[sp.pagata_da]["spese"].append({"id": sp.id, "descrizione": sp.descrizione, "importo": eur(sp.importo),
                                                   "data": sp.data.isoformat(), "ripartizione": sp.ripartizione})
        for m in mov:
            if m.creditore in out and m.causale == "filamento":
                out[m.creditore]["rimborsato_filamento"] += m.importo
            elif m.creditore in out and m.causale == "bobina":
                out[m.creditore]["quota_bobine_dagli_altri"] += m.importo
        totale = lambda voci, k: eur(sum((Decimal(v[k]) for v in voci), Decimal(0)))
        return {"regola_bobine_comuni": regole.bobine_comuni,
                "societa": {"bobine": societa, "totale": totale(societa, "prezzo"), "quota_a_testa": eur(sum((Decimal(x["prezzo"]) / len(regole.attivi(date.fromisoformat(x["data"]) if x["data"] else None)) for x in societa), Decimal(0))),
                            "rimasto": totale([x for x in societa if x["stato"] == "attivo"], "valore_rimasto")},
                "persone": [
            {"nome": p, **v,
             "totale_bobine_comuni": totale(v["bobine_comuni"], "prezzo"),
             "rimasto_bobine_comuni": totale([x for x in v["bobine_comuni"] if x["stato"] == "attivo"], "valore_rimasto"),
             "totale_bobine_personali": totale(v["bobine_personali"], "prezzo"),
             "totale_spese": totale(v["spese"], "importo"),
             "rimborsato_filamento": eur(v["rimborsato_filamento"]),
             "quota_bobine_dagli_altri": eur(v["quota_bobine_dagli_altri"])}
            for p, v in out.items()]}

    def _costo_esatto(c, st, b) -> tuple:
        """Filamento e corrente di una stampa senza arrotondare (i totali si arrotondano una volta sola)."""
        r = carica_regole(c, st.data)
        fil = sum((b[k].prezzo_grammo * g for k, g in st.consumi.items()), Decimal(0))
        return fil, (st.ore * r.consumo_kw * r.prezzo_kwh if r.corrente == "ore" else Decimal(0))

    def _quadra(righe: dict) -> dict:
        """Arrotonda le righe di un evento al centesimo in modo che la loro somma sia il totale arrotondato
        (0,89 diviso tra tre: 0,30 + 0,30 + 0,29, non 3 × 0,30). Il centesimo va alle righe che l'arrotondamento
        ha spostato di più; i saldi non cambiano, perché il motore arrotonda solo i totali."""
        tonde = {k: euro(v) for k, v in righe.items()}
        resto = euro(sum(righe.values(), Decimal(0))) - sum(tonde.values(), Decimal(0))
        passo = Decimal("0.01") if resto > 0 else Decimal("-0.01")
        for k in sorted(righe, key=lambda k: (righe[k] - tonde[k]) * passo, reverse=True):
            if resto == 0:
                break
            tonde[k] += passo
            resto -= passo
        return tonde

    def _quadra_per_causale(righe: dict) -> dict:
        """Righe (debitore, creditore, causale) di un evento: quadra ogni causale per conto suo."""
        out: dict = {}
        for ca in dict.fromkeys(k[2] for k in righe):
            out.update(_quadra({k: v for k, v in righe.items() if k[2] == ca}))
        return {k: out[k] for k in righe}

    @app.get("/api/conti")
    def conti(dal: date | None = None, al: date | None = None, u=Depends(utente), c=Depends(db)):
        """Saldi e pareggio, più (0.9.1) il perché di ogni saldo, il riepilogo per socio (di tasca / consumato)
        e l'estratto conto "in parole". Regole e calcoli sono quelli del motore: qui si raggruppa soltanto."""
        regole, dati = carica_regole(c), carica_dati(c)
        mov = movimenti_storici(c, dati, dal, al)
        s = saldi(mov, regole.persone)
        persone = list(regole.persone)
        dentro = lambda d: d is not None and (dal is None or d >= dal) and (al is None or d <= al)
        per_causale: dict = {}
        for m in mov:
            if m.causale != "pagamento":
                per_causale[m.causale] = per_causale.get(m.causale, Decimal(0)) + m.importo

        # perché: per ognuno, crediti e debiti per causale (i pagamenti a parte)
        zero = lambda: {k: Decimal(0) for k in ("filamento", "corrente", "spesa", "bobina", "pagamento")}
        crediti, debiti = {p: zero() for p in persone}, {p: zero() for p in persone}
        tra: dict = {}                                  # "A|B" → {causale: quanto A deve a B, al netto}
        for m in mov:
            crediti[m.creditore][m.causale] += m.importo
            debiti[m.debitore][m.causale] += m.importo
            for a, b, segno in ((m.debitore, m.creditore, 1), (m.creditore, m.debitore, -1)):
                voce = tra.setdefault(f"{a}|{b}", zero())
                voce[m.causale] += segno * m.importo

        # di tasca e consumato (stesso periodo)
        b = dati.bobine_per_id()
        padroni = lambda bo: regole.attivi(bo.data_acquisto) if bo.societa else (bo.pagata_da,)   # della società: i soci di allora
        tasca = {p: {"bobine": Decimal(0), "spese": Decimal(0), "pagamenti": Decimal(0)} for p in persone}
        usato = {p: {"filamento": Decimal(0), "corrente": Decimal(0), "spese": Decimal(0)} for p in persone}
        for bo in dati.bobine:
            if dentro(bo.data_acquisto):
                for p in padroni(bo):                                          # della società: in parti uguali
                    if p in tasca:
                        tasca[p]["bobine"] += bo.prezzo / len(padroni(bo))
        for pg in dati.pagamenti:
            if pg.confermato and dentro(pg.data) and pg.da in tasca:
                tasca[pg.da]["pagamenti"] += pg.importo
        costi = {}
        for st in dati.stampe:
            if not dentro(st.data):
                continue
            costi[st.id] = costo_stampa(st, b, carica_regole(c, st.data))
            fil, cor = _costo_esatto(c, st, b)
            tra_chi = regole.attivi(st.data) if st.comune else (st.chi,)      # stampa comune: i soci di quel giorno
            for p in tra_chi:
                if p in usato:
                    usato[p]["filamento"] += fil / len(tra_chi)
                    usato[p]["corrente"] += cor / len(tra_chi)
        quote_spesa: dict = {}
        for m in mov:
            if m.causale == "spesa":
                quote_spesa.setdefault(m.rif, {})[m.debitore] = quote_spesa.get(m.rif, {}).get(m.debitore, Decimal(0)) + m.importo
        for sp in dati.spese:
            if not dentro(sp.data):
                continue
            if sp.pagata_da in tasca:
                tasca[sp.pagata_da]["spese"] += sp.importo
            q = quote_spesa.get(sp.id, {})
            for p, v in q.items():
                usato[p]["spese"] += v
            if sp.pagata_da in usato:                    # la parte di chi ha pagato non è un movimento
                usato[sp.pagata_da]["spese"] += sp.importo - sum(q.values(), Decimal(0))
        rimasto = {p: Decimal(0) for p in persone}
        attive = {r["id"] for r in c.execute("SELECT id FROM bobine WHERE stato = 'attivo'")}
        for bo in dati.bobine:
            if bo.id in attive:
                for p in padroni(bo):
                    if p in rimasto:
                        rimasto[p] += max(grammi_rimasti(bo, dati.stampe), Decimal(0)) * bo.prezzo_grammo / len(padroni(bo))

        # estratto conto in parole: un evento per stampa, spesa, pagamento, acquisto (rif del motore)
        stampe = {st.id: st for st in dati.stampe}
        spese = {sp.id: sp for sp in dati.spese}
        pagamenti = {pg.id: pg for pg in dati.pagamenti}
        eventi: dict = {}
        for m in mov:
            if m.rif in stampe:
                st = stampe[m.rif]
                tipo, titolo, chi = "stampa", st.descrizione or "Stampa", st.chi
            elif m.rif in spese:
                sp = spese[m.rif]
                tipo, titolo, chi = "spesa", sp.descrizione, sp.pagata_da
            elif m.rif in pagamenti:
                pg = pagamenti[m.rif]
                tipo, titolo, chi = "pagamento", "Pagamento", pg.da
            elif m.rif in b:
                tipo, titolo, chi = "bobina", b[m.rif].nome, b[m.rif].pagata_da
            else:
                tipo, titolo, chi = "corrente", "Corrente a forfait", regole.ospite
            e = eventi.setdefault(m.rif, {"rif": m.rif, "data": m.data.isoformat(), "tipo": tipo, "titolo": titolo, "chi": chi,
                                          "comune": bool(tipo == "stampa" and stampe[m.rif].comune), "righe": {}})
            k = (m.debitore, m.creditore, m.causale)
            e["righe"][k] = e["righe"].get(k, Decimal(0)) + m.importo
        estratto = []
        for e in sorted(eventi.values(), key=lambda x: (x["data"], x["rif"]), reverse=True):
            righe = [{"debitore": d, "creditore": cr, "causale": ca, "importo": eur(v)} for (d, cr, ca), v in _quadra_per_causale(e["righe"]).items()]
            extra = {}
            if e["tipo"] == "stampa":
                extra = {"totale": eur(costi[e["rif"]]["totale"]) if e["rif"] in costi else None}
            elif e["tipo"] == "spesa":
                sp = spese[e["rif"]]
                extra = {"totale": eur(sp.importo), "ripartizione": sp.ripartizione or regole.ripartizione_spese}
            estratto.append({**{k: v for k, v in e.items() if k != "righe"}, "righe": righe, **extra})

        return {
            "saldi": {p: str(v) for p, v in s.items()},
            "pareggio": [{"da": d, "a": a, "importo": str(i)} for d, a, i in pareggio(s)],
            "serve_pareggio": serve_pareggio(s, regole),
            "per_causale": {k: eur(v) for k, v in per_causale.items()},
            "movimenti": [{"data": m.data.isoformat(), "debitore": m.debitore, "creditore": m.creditore,
                           "importo": eur(m.importo), "causale": m.causale, "rif": m.rif} for m in mov],
            "perche": {p: {"crediti": {k: eur(v) for k, v in crediti[p].items() if v},
                           "debiti": {k: eur(v) for k, v in debiti[p].items() if v}} for p in persone},
            "tra": {k: {ca: eur(v) for ca, v in voce.items() if euro(v) != 0} for k, voce in tra.items()},
            "riepilogo": [{"nome": p, "saldo": str(s[p]),
                           "di_tasca": {k: eur(v) for k, v in tasca[p].items()}, "di_tasca_totale": eur(sum(tasca[p].values())),
                           "consumato": {k: eur(v) for k, v in usato[p].items()}, "consumato_totale": eur(sum(usato[p].values())),
                           "ancora_in_bobina": eur(rimasto[p])} for p in persone],
            "estratto": estratto,
            "ospite": regole.ospite,
        }

    # --- statistiche (0.9.1): cruscotto in Home e pagina Statistiche. Solo stampe definitive; nessun dato nuovo ---
    def _dal_periodo(periodo: str) -> date | None:
        oggi = date.today()
        return {"mese": oggi.replace(day=1), "30": oggi - timedelta(days=29), "anno": oggi.replace(month=1, day=1)}.get(periodo)

    @app.get("/api/statistiche")
    def statistiche(periodo: Literal["mese", "30", "anno", "sempre"] = "sempre", u=Depends(utente), c=Depends(db)):
        dati = carica_dati(c)
        b = dati.bobine_per_id()
        dal = _dal_periodo(periodo)
        extra = {r["id"]: r for r in c.execute("SELECT id, motivo_fallimento, ora_inizio FROM stampe WHERE bozza = 0")}
        stampe = [st for st in dati.stampe if dal is None or st.data >= dal]
        persone = list(carica_regole(c).persone)
        D = Decimal
        tot = {"stampe": len(stampe), "riuscite": sum(1 for s in stampe if s.esito == "riuscita"), "ore": D(0), "grammi": D(0),
               "filamento": D(0), "corrente": D(0)}
        per_socio = {p: {"nome": p, "stampe": 0, "ore": D(0), "grammi": D(0), "costo": D(0), "fallite": 0} for p in persone + ["Comuni"]}
        per_bobina, per_materiale, per_mese, motivi, per_giorno = {}, {}, {}, {}, {}
        for s in stampe:
            fil, cor = _costo_esatto(c, s, b)
            g = sum(s.consumi.values(), D(0))
            tot["ore"] += s.ore; tot["grammi"] += g; tot["filamento"] += fil; tot["corrente"] += cor
            k = "Comuni" if s.comune else s.chi
            if k in per_socio:
                v = per_socio[k]
                v["stampe"] += 1; v["ore"] += s.ore; v["grammi"] += g; v["costo"] += fil + cor
                v["fallite"] += s.esito in ("fallita", "parziale")
            for bid, gr in s.consumi.items():
                per_bobina[bid] = per_bobina.get(bid, D(0)) + gr
                mat = b[bid].materiale or "?"
                per_materiale[mat] = per_materiale.get(mat, D(0)) + gr
            mese = s.data.strftime("%Y-%m")
            m = per_mese.setdefault(mese, {"mese": mese, "stampe": 0, "ore": D(0), "grammi": D(0), "costo": D(0)})
            m["stampe"] += 1; m["ore"] += s.ore; m["grammi"] += g; m["costo"] += fil + cor
            if s.esito in ("fallita", "parziale"):
                mot = extra.get(s.id)["motivo_fallimento"] if extra.get(s.id) else None
                motivi[mot or "non_indicato"] = motivi.get(mot or "non_indicato", 0) + 1
            per_giorno[s.data] = per_giorno.get(s.data, 0) + 1
        stato = {r["id"]: r for r in c.execute("SELECT id, colore, stato FROM bobine")}
        lunga = max(stampe, key=lambda s: s.ore, default=None)
        giorno_top = max(per_giorno.items(), key=lambda x: (x[1], x[0]), default=None)
        fallite = sum(1 for s in stampe if s.esito in ("fallita", "parziale"))
        ore_macchina = sum((s.ore for s in dati.stampe), D(0))
        allegati = c.execute("SELECT count(*), coalesce(sum(dimensione), 0) FROM allegati WHERE completo = 1").fetchone()
        ore_txt = lambda x: str(x.quantize(D("0.01")))
        return {
            "periodo": periodo, "dal": dal.isoformat() if dal else (min((s.data for s in dati.stampe), default=None) or date.today()).isoformat(),
            "totali": {"stampe": tot["stampe"], "riuscite": tot["riuscite"],
                       "riuscite_pct": round(100 * tot["riuscite"] / tot["stampe"]) if tot["stampe"] else None,
                       "ore": ore_txt(tot["ore"]), "giorni": len(per_giorno), "grammi": ore_txt(tot["grammi"]),
                       "filamento": eur(tot["filamento"]), "corrente": eur(tot["corrente"]), "costo": eur(tot["filamento"] + tot["corrente"])},
            "per_materiale": [{"materiale": k, "grammi": ore_txt(v)} for k, v in sorted(per_materiale.items(), key=lambda x: -x[1])],
            "per_socio": [{**v, "ore": ore_txt(v["ore"]), "grammi": ore_txt(v["grammi"]), "costo": eur(v["costo"])}
                          for v in per_socio.values() if v["stampe"] or v["nome"] != "Comuni"],
            "per_bobina": [{"id": bid, "nome": b[bid].nome, "materiale": b[bid].materiale, "colore": stato[bid]["colore"] if bid in stato else None,
                            "grammi": ore_txt(g), "rimasti": ore_txt(max(grammi_rimasti(b[bid], dati.stampe), D(0))), "totale": b[bid].grammi,
                            "stato": stato[bid]["stato"] if bid in stato else None}
                           for bid, g in sorted(per_bobina.items(), key=lambda x: -x[1])],
            "per_mese": [{**m, "ore": ore_txt(m["ore"]), "grammi": ore_txt(m["grammi"]), "costo": eur(m["costo"])} for m in sorted(per_mese.values(), key=lambda x: x["mese"])],
            "fallimenti": {"numero": fallite, "pct": round(100 * fallite / len(stampe)) if stampe else None,
                           "motivi": [{"motivo": k, "volte": v} for k, v in sorted(motivi.items(), key=lambda x: -x[1])]},
            "curiosita": {"piu_lunga": {"id": lunga.id, "descrizione": lunga.descrizione, "ore": ore_txt(lunga.ore), "chi": lunga.chi} if lunga else None,
                          "durata_media": ore_txt(tot["ore"] / len(stampe)) if stampe else None,
                          "giorno_top": {"data": giorno_top[0].isoformat(), "stampe": giorno_top[1]} if giorno_top else None,
                          "comuni": sum(1 for s in stampe if s.comune), "personali": sum(1 for s in stampe if not s.comune)},
            "macchina": {"ore_totali": ore_txt(ore_macchina), "stampe_totali": len(dati.stampe)},
            "file": {"numero": allegati[0], "byte": allegati[1]},
        }

    nucleo.pubblica(locals())
