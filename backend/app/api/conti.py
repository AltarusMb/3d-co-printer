"""Conti: spese, pagamenti, chi ha comprato cosa, saldi ed estratto conto, statistiche."""
from __future__ import annotations

from conti_stampante import chi_paga, costo_stampa, euro, grammi_rimasti, pareggio, saldi, serve_pareggio
import json
from datetime import date, timedelta
from decimal import Decimal
from fastapi import Depends, HTTPException
from typing import Literal

from ..comune import eur, nuovo_id
from ..db import adesso, registra
from ..lingue import traduttore
from ..schemi import ChiusuraIn, PagamentoIn, SpesaIn
from ..servizi import carica_dati, carica_regole, chiusura_attiva, movimenti_aperti, movimenti_storici, saldi_correnti, storico_regole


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

    # --- chiusura del pareggio (1.1.0): prima di quel giorno (compreso) i conti non cambiano più ---

    def richiedi_aperto(c, giorno, cosa: str) -> None:
        ch = chiusura_attiva(c)
        if ch and giorno is not None and (giorno if isinstance(giorno, date) else date.fromisoformat(str(giorno)[:10])) <= ch["fino_al"]:
            raise HTTPException(409, f"Conti chiusi al {ch['fino_al']:%d/%m/%Y}: non si possono aggiungere o cambiare {cosa}. "
                                     "Se serve, l'amministratore riapre la chiusura (Conti).")

    @app.get("/api/chiusure")
    def elenco_chiusure(u=Depends(utente), c=Depends(db)):
        att = chiusura_attiva(c)
        return {"attiva": att and {**att, "fino_al": att["fino_al"].isoformat(), "saldi": {k: str(v) for k, v in att["saldi"].items()}},
                "pagamenti_da_confermare": c.execute("SELECT count(*) FROM pagamenti WHERE confermato = 0 AND annullato = 0").fetchone()[0],
                "elenco": [{**{k: r[k] for k in ("id", "fino_al", "creata", "chi", "riaperta", "riaperta_da")}, "saldi": json.loads(r["saldi"])}
                           for r in c.execute("SELECT * FROM chiusure ORDER BY creata DESC")]}

    @app.post("/api/chiusure", status_code=201)
    def nuova_chiusura(dati: ChiusuraIn, u=Depends(utente), c=Depends(db)):
        if not u["admin"]:
            raise HTTPException(403, "I conti li chiude l'amministratore")
        fino = dati.fino_al or date.today()
        if fino > date.today():
            raise HTTPException(422, "Non si chiudono i conti di giorni che devono ancora venire")
        att = chiusura_attiva(c)
        if att and fino <= att["fino_al"]:
            raise HTTPException(409, f"I conti sono già chiusi al {att['fino_al']:%d/%m/%Y}")
        n = c.execute("SELECT count(*) FROM pagamenti WHERE confermato = 0 AND annullato = 0").fetchone()[0]
        if n:
            raise HTTPException(409, f"Ci sono {n} pagament{'o' if n == 1 else 'i'} da confermare: prima si confermano o si tolgono")
        regole, dati_ = carica_regole(c), carica_dati(c)
        mov, riporto, _ = movimenti_aperti(c, dati_, al=fino)
        tutti = list(dict.fromkeys(list(regole.persone) + list(riporto)))
        s = saldi(mov, tutti)
        s = {p: euro(s.get(p, Decimal(0)) + riporto.get(p, Decimal(0))) for p in tutti}
        cid = nuovo_id("ch")
        c.execute("INSERT INTO chiusure(id, fino_al, creata, chi, saldi) VALUES (?,?,?,?,?)",
                  (cid, fino.isoformat(), adesso(), u["nome"], json.dumps({k: str(v) for k, v in s.items()})))
        registra(c, u["nome"], "conti chiusi", {"id": cid, "fino_al": fino.isoformat(), "saldi": {k: str(v) for k, v in s.items()}})
        return {"id": cid, "fino_al": fino.isoformat(), "saldi": {k: str(v) for k, v in s.items()}}

    @app.post("/api/chiusure/{cid}/riapri")
    def riapri_chiusura(cid: str, u=Depends(utente), c=Depends(db)):
        if not u["admin"]:
            raise HTTPException(403, "La chiusura la riapre l'amministratore")
        att = chiusura_attiva(c)
        if not att or att["id"] != cid:
            raise HTTPException(409, "Si riapre solo l'ultima chiusura")
        c.execute("UPDATE chiusure SET riaperta = ?, riaperta_da = ? WHERE id = ?", (adesso(), u["nome"], cid))
        registra(c, u["nome"], "chiusura riaperta", {"id": cid, "fino_al": att["fino_al"].isoformat()})
        return {"ok": True}

    @app.put("/api/spese/{spid}")
    def modifica_spesa(spid: str, dati: SpesaIn, u=Depends(utente), c=Depends(db)):
        r = _spesa(c, spid, u)
        # chi non fa più parte del gruppo resta valido dove c'era già (si corregge una spesa di allora)
        chi = controlla_socio(c, dati.pagata_da or r["pagata_da"], anche_ex=(dati.pagata_da or r["pagata_da"]) == r["pagata_da"])
        if dati.ripartizione not in (None, "uso", "uguale"):
            controlla_socio(c, dati.ripartizione, anche_ex=dati.ripartizione == r["ripartizione"])
        dopo = {"data": (dati.data or date.fromisoformat(r["data"])).isoformat(), "pagata_da": chi,
                "importo": str(dati.importo), "descrizione": dati.descrizione, "ripartizione": dati.ripartizione}
        conta = lambda x: (x["data"][:10], x["pagata_da"], Decimal(str(x["importo"])).normalize(), x["ripartizione"])
        if conta(dict(r)) != conta(dopo):
            richiedi_aperto(c, min(r["data"][:10], dopo["data"]), "data, importo, chi ha pagato e divisione di questa spesa")
        c.execute("UPDATE spese SET data=?, pagata_da=?, importo=?, descrizione=?, ripartizione=?, modificata=? WHERE id=?",
                  (*dopo.values(), adesso(), spid))
        registra(c, u["nome"], "spesa modificata", {"id": spid, "prima": {k: r[k] for k in dopo}, "dopo": dopo})
        return {"ok": True}

    @app.post("/api/spese/{spid}/annulla")
    def annulla_spesa(spid: str, u=Depends(utente), c=Depends(db)):
        """Non si cancella: resta nell'elenco barrata e non conta più nei conti."""
        r = _spesa(c, spid, u)
        richiedi_aperto(c, r["data"], "questa spesa")
        c.execute("UPDATE spese SET annullata = 1, annullata_da = ?, modificata = ? WHERE id = ?", (u["nome"], adesso(), spid))
        registra(c, u["nome"], "spesa annullata", dict(r))
        return {"ok": True}

    @app.post("/api/spese", status_code=201)
    def nuova_spesa(dati: SpesaIn, u=Depends(utente), c=Depends(db)):
        chi = controlla_socio(c, dati.pagata_da or u["nome"])
        if dati.ripartizione not in (None, "uso", "uguale"):
            controlla_socio(c, dati.ripartizione)
        richiedi_aperto(c, dati.data or date.today(), "spese con quella data")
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
        richiedi_aperto(c, dati.data or date.today(), "pagamenti con quella data")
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
        richiedi_aperto(c, r["data"], "questo pagamento")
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
        richiedi_aperto(c, r["data"], "questo pagamento")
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
        ch = chiusura_attiva(c) if dal is None and al is None else None
        if ch:                                          # dopo una chiusura: riporto + quello che è successo dopo
            mov, riporto, _ = movimenti_aperti(c, dati)
            s, _ = saldi_correnti(c, dati, regole.persone)
            dal = ch["fino_al"] + timedelta(days=1)
        else:
            att = chiusura_attiva(c)
            dopo_chiusura = att["fino_al"] + timedelta(days=1) if att else None
            mov = movimenti_storici(c, dati, dal, al, ore_dal=dopo_chiusura if dopo_chiusura and dal and dal >= dopo_chiusura else None)
            s, riporto = saldi(mov, regole.persone), {}
        persone = list(dict.fromkeys(list(regole.persone) + list(riporto)))
        dentro = lambda d: d is not None and (dal is None or d >= dal) and (al is None or d <= al)
        per_causale: dict = {}
        for m in mov:
            if m.causale != "pagamento":
                per_causale[m.causale] = per_causale.get(m.causale, Decimal(0)) + m.importo

        # perché: per ognuno, crediti e debiti per causale (i pagamenti a parte)
        zero = lambda: {k: Decimal(0) for k in ("filamento", "corrente", "spesa", "bobina", "pagamento", "riporto")}
        crediti, debiti = {p: zero() for p in persone}, {p: zero() for p in persone}
        tra: dict = {}                                  # "A|B" → {causale: quanto A deve a B, al netto}
        for p, v in riporto.items():                    # il saldo portato dalla chiusura
            if v > 0:
                crediti[p]["riporto"] += v
            elif v < 0:
                debiti[p]["riporto"] -= v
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
            tra_chi = chi_paga(st, regole)                  # comune: i soci di quel giorno; divisa: quelli scelti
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
                                          "comune": bool(tipo == "stampa" and stampe[m.rif].comune),
                                          "soci": list(stampe[m.rif].soci) if tipo == "stampa" else [], "righe": {}})
            k = (m.debitore, m.creditore, m.causale)
            e["righe"][k] = e["righe"].get(k, Decimal(0)) + m.importo
        # nello stesso giorno contano l'ora d'inizio o, se manca, quella della registrazione (se fatta quel giorno)
        momenti = {r["id"]: r["ora_inizio"] or (r["creata"][11:16] if r["creata"][:10] == r["data"] else "")
                   for r in c.execute("SELECT id, data, ora_inizio, creata FROM stampe")}
        estratto = []
        for e in sorted(eventi.values(), key=lambda x: (x["data"], momenti.get(x["rif"], ""), x["rif"]), reverse=True):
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
            "chiusura": ch and {"id": ch["id"], "fino_al": ch["fino_al"].isoformat(), "chi": ch["chi"], "creata": ch["creata"],
                                "riporto": {k: str(v) for k, v in riporto.items()}},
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
            # divisa tra alcuni soci: la stampa conta per ognuno di loro, ore grammi e costo per la sua parte
            nomi = ("Comuni",) if s.comune else s.soci or (s.chi,)
            for k in (x for x in nomi if x in per_socio):
                v, q = per_socio[k], len(nomi)
                v["stampe"] += 1; v["ore"] += s.ore / q; v["grammi"] += g / q; v["costo"] += (fil + cor) / q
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
        # per ugello (1.2.0): dalla scheda tecnica; una stampa con entrambi gli ugelli conta le sue ore per tutti e due
        lato = {}
        for r in c.execute("SELECT id, tecnica FROM stampe WHERE bozza = 0"):
            try:
                lato[r["id"]] = (json.loads(r["tecnica"]) if r["tecnica"] else {}).get("ugello_lato")
            except ValueError:
                lato[r["id"]] = None
        per_ugello = {k: {"ugello": k, "stampe": 0, "ore": D(0)} for k in ("sinistro", "destro", "non_indicato")}
        for s in dati.stampe:
            v = lato.get(s.id)
            for k in (("sinistro", "destro") if v == "entrambi" else (v,) if v in ("sinistro", "destro") else ("non_indicato",)):
                per_ugello[k]["stampe"] += 1
                per_ugello[k]["ore"] += s.ore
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
                          "comuni": sum(1 for s in stampe if s.comune), "condivise": sum(1 for s in stampe if s.soci),
                          "personali": sum(1 for s in stampe if not s.comune and not s.soci)},
            "macchina": {"ore_totali": ore_txt(ore_macchina), "stampe_totali": len(dati.stampe),
                         "per_ugello": [{**v, "ore": ore_txt(v["ore"])} for v in per_ugello.values()]},
            "file": {"numero": allegati[0], "byte": allegati[1]},
        }

    # --- saldi a un certo giorno e resoconto del mese (1.1.0) ---

    def saldi_al(c, dati, persone, giorno: date) -> dict:
        """Saldi alla fine di `giorno`: dopo l'ultima chiusura riporto + movimenti, prima lo storico com'è oggi."""
        ch = chiusura_attiva(c)
        if ch and giorno >= ch["fino_al"]:
            mov, riporto, _ = movimenti_aperti(c, dati, al=giorno)
        else:
            mov, riporto = movimenti_storici(c, dati, None, giorno), {}
        tutti = list(dict.fromkeys(list(persone) + list(riporto)))
        s = saldi(mov, tutti)
        return {p: euro(s.get(p, Decimal(0)) + riporto.get(p, Decimal(0))) for p in tutti}

    @app.get("/api/resoconto")
    def resoconto(mese: str, u=Depends(utente), c=Depends(db)):
        """Resoconto di un mese (AAAA-MM): saldi a inizio e fine mese; stampe, spese, pagamenti ed estratto si
        prendono dagli altri indirizzi, filtrati sul mese."""
        try:
            inizio = date.fromisoformat(mese + "-01")
        except ValueError:
            raise HTTPException(422, "Mese nel formato AAAA-MM")
        fine = (inizio.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
        if inizio > date.today():
            raise HTTPException(422, "Il mese non è ancora cominciato")
        fine = min(fine, date.today())
        regole, dati = carica_regole(c), carica_dati(c)
        ch = chiusura_attiva(c)
        return {"mese": mese, "dal": inizio.isoformat(), "al": fine.isoformat(),
                "saldi_inizio": {k: str(v) for k, v in saldi_al(c, dati, regole.persone, inizio - timedelta(days=1)).items()},
                "saldi_fine": {k: str(v) for k, v in saldi_al(c, dati, regole.persone, fine).items()},
                "chiusura": ch and {"fino_al": ch["fino_al"].isoformat(), "chi": ch["chi"]}}

    # --- Esporta in Excel (1.1.0): i conti in un foglio di calcolo, con le formule che spiegano ogni cifra ---

    @app.get("/api/conti/excel")
    def esporta_excel(dal: date | None = None, al: date | None = None, lingua: str = "it", u=Depends(utente), c=Depends(db)):
        from io import BytesIO
        from fastapi.responses import Response
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter

        t = traduttore(lingua)                    # i testi; i numeri e le formule sono gli stessi in ogni lingua
        GIORNO, giorno = ("dd/mm/yyyy", "%d/%m/%Y") if t.italiano else ("yyyy-mm-dd", "%Y-%m-%d")
        regole, dati = carica_regole(c), carica_dati(c)
        asp = nucleo.leggi_aspetto(c)
        valuta = asp.get("valuta") or "€"
        ch = chiusura_attiva(c) if dal is None and al is None else None
        if ch:
            mov, riporto, _ = movimenti_aperti(c, dati)
            dal_eff = ch["fino_al"] + timedelta(days=1)
        else:
            mov, riporto, dal_eff = movimenti_storici(c, dati, dal, al), {}, dal
        dentro = lambda d: d is not None and (dal_eff is None or d >= dal_eff) and (al is None or d <= al)
        persone = list(dict.fromkeys(list(regole.persone) + list(riporto)))
        b = dati.bobine_per_id()
        stampe = {s.id: s for s in dati.stampe}
        spese = {s.id: s for s in dati.spese}

        wb = Workbook()
        EUR = f'#,##0.00 "{valuta}";-#,##0.00 "{valuta}"'
        testata = PatternFill("solid", fgColor="1F2937")
        chiaro = PatternFill("solid", fgColor="F3F0E8")

        def foglio(nome, colonne, larghezze, primo=False):
            ws = wb.active if primo else wb.create_sheet()
            ws.title = nome
            if colonne:
                ws.append(colonne)
                for i, w in enumerate(larghezze, 1):
                    ws.column_dimensions[get_column_letter(i)].width = w
                    cella = ws.cell(1, i)
                    cella.font, cella.fill = Font(bold=True, color="FFFFFF"), testata
                    cella.alignment = Alignment(vertical="center", wrap_text=True)
                ws.freeze_panes = "A2"
            return ws

        def formato(ws, colonne_euro, da=2):
            for col in colonne_euro:
                for r in range(da, ws.max_row + 1):
                    ws[f"{col}{r}"].number_format = EUR

        periodo = (t("dal {0}", dal_eff.strftime(giorno)) if dal_eff else t("dall'inizio")) + " " + (t("al {0}", al.strftime(giorno)) if al else t("a oggi"))
        # Leggimi
        ws = foglio(t("Leggimi"), None, None, primo=True)
        ws.column_dimensions["A"].width = 110
        righe = [
            (t("{0} — conti {1}", t(asp.get("marchio") or "Stampante 3D"), periodo), Font(bold=True, size=14)),
            (t("Creato il {0} da {1}. Le cifre sono le stesse dell'app; le formule mostrano come nascono.", date.today().strftime(giorno), u["nome"]), None),
            ("", None),
            (t("Come si calcola"), Font(bold=True, size=12)),
            (t("• Filamento di una stampa = grammi × prezzo al grammo della bobina (prezzo ÷ grammi della bobina). Foglio Stampe, colonna I."), None),
            (t("• Corrente di una stampa = ore × potenza della stampante (kW) × prezzo della corrente (€/kWh), con le regole valide quel giorno. Colonna M."), None),
            (t("• Il filamento lo rimborsa chi stampa a chi ha comprato la bobina; una bobina pagata da tutti, ai soci di allora in parti uguali."), None),
            (t("• La corrente va a chi ospita la stampante. Una stampa per tutti si divide tra i soci di quel giorno, una fatta in più soci tra loro."), None),
            (t("• Le spese comuni si dividono in parti uguali, in base alle ore stampate, oppure le paga uno solo (foglio Spese)."), None),
            (t("• Ogni debito è una riga del foglio Movimenti: chi deve, a chi, quanto e perché. Un pagamento confermato è un debito al contrario."), None),
            (t("• Saldo di ciascuno (foglio Saldi) = riporto della chiusura + quanto gli devono − quanto deve. La somma dei saldi è sempre zero."), None),
            ("  " + t("Positivo = deve ricevere; negativo = deve dare."), None),
        ]
        if ch:
            righe.append((t("• I conti sono chiusi al {0}: quello che è successo prima è nel riporto (foglio Saldi, colonna B).", ch["fino_al"].strftime(giorno)), None))
        for testo, font in righe:
            ws.append([testo])
            if font:
                ws.cell(ws.max_row, 1).font = font

        # Stampe: una riga per bobina usata
        ws = foglio(t("Stampe"), [t("Data"), t("Stampa"), t("Chi"), t("Divisa tra"), t("Bobina"), t("Comprata da"), t("Grammi"), t("Prezzo al grammo"),
                               t("Filamento"), t("Ore"), t("kW"), t("Prezzo kWh"), t("Corrente")],
                    [11, 34, 12, 20, 26, 16, 9, 14, 13, 8, 7, 11, 12])
        for s in sorted((s for s in dati.stampe if dentro(s.data)), key=lambda x: x.data):
            r_ = carica_regole(c, s.data)
            consumi = list(s.consumi.items()) or [(None, Decimal(0))]
            for i, (bid, g) in enumerate(consumi):
                bo = b.get(bid)
                riga = ws.max_row + 1
                da = (t("Tutti") if bo and bo.societa else bo.pagata_da) if bo else ""
                valori = [s.data, s.descrizione or t("Stampa"), s.chi, t("Tutti").lower() if s.comune else ", ".join(s.soci), bo.nome if bo else "", da,
                          float(g), float(bo.prezzo_grammo) if bo else 0, f"=G{riga}*H{riga}"]
                if i == 0:
                    kw, kwh = (float(r_.consumo_kw), float(r_.prezzo_kwh)) if r_.corrente == "ore" else (0, 0)
                    valori += [float(s.ore), kw, kwh, f"=J{riga}*K{riga}*L{riga}"]
                ws.append(valori)
                ws.cell(riga, 1).number_format = GIORNO
                ws.cell(riga, 8).number_format = f'0.0000 "{valuta}"'
        fine_st = ws.max_row
        ws.append([t("Totale"), "", "", "", "", "", f"=SUM(G2:G{fine_st})", "", f"=SUM(I2:I{fine_st})", f"=SUM(J2:J{fine_st})", "", "", f"=SUM(M2:M{fine_st})"])
        for col in range(1, 14):
            ws.cell(ws.max_row, col).font, ws.cell(ws.max_row, col).fill = Font(bold=True), chiaro
        formato(ws, ["I", "L", "M"])

        # Spese
        ws = foglio(t("Spese"), [t("Data"), t("Descrizione"), t("Pagata da"), t("Importo"), t("Divisa")], [11, 40, 14, 12, 26])
        for sp in sorted((s for s in dati.spese if dentro(s.data)), key=lambda x: x.data):
            rip = sp.ripartizione or regole.ripartizione_spese
            ws.append([sp.data, sp.descrizione, sp.pagata_da, float(sp.importo),
                       {"uso": t("in base alle ore stampate"), "uguale": t("in parti uguali")}.get(rip) or t("tutta a carico di {0}", rip)])
            ws.cell(ws.max_row, 1).number_format = GIORNO
        formato(ws, ["D"])

        # Pagamenti
        ws = foglio(t("Pagamenti"), [t("Data"), t("Da"), t("A"), t("Importo"), t("Stato")], [11, 14, 14, 12, 16])
        for pg in sorted((p for p in dati.pagamenti if dentro(p.data)), key=lambda x: x.data):
            ws.append([pg.data, pg.da, pg.a, float(pg.importo), t("confermato") if pg.confermato else t("da confermare (non conta)")])
            ws.cell(ws.max_row, 1).number_format = GIORNO
        formato(ws, ["D"])

        # Movimenti
        ws = foglio(t("Movimenti"), [t("Data"), t("Per cosa"), t("Causale"), t("Chi deve"), t("A chi"), t("Importo")], [11, 40, 12, 14, 14, 13])
        for m in sorted(mov, key=lambda x: (x.data, x.rif)):
            if m.rif in stampe:
                cosa = stampe[m.rif].descrizione or t("Stampa")
            elif m.rif in spese:
                cosa = spese[m.rif].descrizione
            elif m.rif in b:
                cosa = b[m.rif].nome
            elif m.causale == "pagamento":
                cosa = t("Pagamento")
            else:
                cosa = t("Corrente a forfait")
            ws.append([m.data, cosa, t(m.causale), m.debitore, m.creditore, float(m.importo)])
            ws.cell(ws.max_row, 1).number_format = GIORNO
        formato(ws, ["F"])
        ultima = max(ws.max_row, 2)

        # Saldi, con le formule
        ws = foglio(t("Saldi"), [t("Socio"), t("Riporto della chiusura"), t("Gli devono"), t("Deve"), t("Saldo"), t("Saldo nell'app")], [16, 16, 13, 13, 13, 14])
        s, mv = saldi(mov, persone), t("Movimenti")
        mv = mv if mv.isalpha() else f"'{mv}'"         # nelle formule un nome con spazi va tra apici
        for i, p in enumerate(persone, 2):
            ws.append([p, float(riporto.get(p, 0)), f"=SUMIF({mv}!E2:E{ultima},A{i},{mv}!F2:F{ultima})",
                       f"=SUMIF({mv}!D2:D{ultima},A{i},{mv}!F2:F{ultima})", f"=B{i}+C{i}-D{i}",
                       float(euro(s.get(p, Decimal(0)) + riporto.get(p, Decimal(0))))])
        n = len(persone) + 1
        ws.append([t("Totale"), f"=SUM(B2:B{n})", f"=SUM(C2:C{n})", f"=SUM(D2:D{n})", f"=ROUND(SUM(E2:E{n}),2)", f"=SUM(F2:F{n})"])
        for col in range(1, 7):
            ws.cell(ws.max_row, col).font, ws.cell(ws.max_row, col).fill = Font(bold=True), chiaro
        ws.append([])
        ws.append([t("La colonna Saldo è calcolata dalle formule; \"Saldo nell'app\" è quello che mostra l'app (arrotondato una volta sola: al massimo un centesimo di differenza). Il totale dei saldi è zero.")])
        formato(ws, ["B", "C", "D", "E", "F"])

        # Regole
        ws = foglio(t("Regole"), [t("Valide dal"), t("Chi ospita"), t("Potenza kW"), t("Prezzo kWh"), t("Corrente"), t("Bobine comuni"), t("Spese"), t("Soglia pareggio")],
                    [12, 14, 11, 11, 10, 14, 12, 14])
        for v in storico_regole(c):
            x = v["valori"]
            ws.append([t("dall'inizio") if v["dal"] == "2000-01-01" else date.fromisoformat(v["dal"]), x.get("ospite"),
                       float(Decimal(x["consumo_kw"])), float(Decimal(x["prezzo_kwh"])), t(x.get("corrente") or ""),
                       t(x.get("bobine_comuni") or ""), t(x.get("ripartizione_spese") or ""), float(Decimal(x["soglia_pareggio"]))])
            ws.cell(ws.max_row, 1).number_format = GIORNO
        formato(ws, ["D", "H"])

        buf = BytesIO()
        wb.save(buf)
        nome = f"{'conti' if t.italiano else 'accounts'}-{date.today():%Y-%m-%d}.xlsx"
        registra(c, u["nome"], "conti esportati in Excel", {"dal": dal_eff and dal_eff.isoformat(), "al": al and al.isoformat()})
        return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{nome}"'})

    nucleo.pubblica(locals())
