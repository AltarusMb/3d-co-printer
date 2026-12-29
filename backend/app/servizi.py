"""Ponte tra database e motore dei conti."""
from __future__ import annotations

import json
from datetime import date, timedelta
from decimal import Decimal

from conti_stampante import Bobina, Dati, Pagamento, Regole, Spesa, Stampa, euro, movimenti, saldi

CAMPI_REGOLE = ("ospite", "consumo_kw", "prezzo_kwh", "corrente", "forfait_mensile",
                "bobine_comuni", "soglia_pareggio", "ripartizione_spese")
# Regole con cui parte un gruppo nuovo (poi l'amministratore le cambia in Impostazioni, con "valide dal").
# Manca "ospite": è una persona del gruppo, scelta al primo avvio. I numeri sono stime ragionevoli:
# consumo medio di una stampante chiusa e costo della corrente; il resto sono le scelte più semplici.
REGOLE_PREDEFINITE = {"consumo_kw": "0.35", "prezzo_kwh": "0.30", "corrente": "ore", "forfait_mensile": "0",
                      "bobine_comuni": "a_consumo", "soglia_pareggio": "20", "ripartizione_spese": "uso"}


def _d(s: str) -> date:
    return date.fromisoformat(s[:10])


def _persone(conn) -> tuple:
    return tuple(r["nome"] for r in conn.execute("SELECT nome FROM persone ORDER BY rowid"))


def _presenze(conn) -> dict:
    """{nome: (dal, al)} per chi è entrato dopo l'inizio o è uscito (0.10.1); gli altri sono soci da sempre."""
    giorno = lambda t: date.fromisoformat(t[:10]) if t else None
    return {r["nome"]: (giorno(r["dal"]), giorno(r["al"]))
            for r in conn.execute("SELECT nome, dal, al FROM persone WHERE dal IS NOT NULL OR al IS NOT NULL")}


def regole_con(conn, valori: dict) -> Regole:
    """Le regole (di un certo periodo) con i soci e le date in cui lo sono stati."""
    return Regole(persone=_persone(conn), presenze=_presenze(conn), **valori)


def soci_attivi(conn, giorno: date | None = None) -> tuple:
    """I soci di un certo giorno (default oggi), nell'ordine in cui sono entrati."""
    g = (giorno or date.today()).isoformat()
    return tuple(r["nome"] for r in conn.execute(
        "SELECT nome FROM persone WHERE (dal IS NULL OR dal <= ?) AND (al IS NULL OR al >= ?) ORDER BY rowid", (g, g)))


def storico_regole(conn) -> list:
    """Le regole cambiano nel tempo: [{"dal": "AAAA-MM-GG", "valori": {...}, "chi": ...}, ...] in ordine.

    Ogni stampa, spesa o pagamento si calcola con le regole valide nel suo giorno, così un
    cambio di tariffa non riscrive i conti passati.
    """
    r = conn.execute("SELECT valore FROM impostazioni WHERE chiave = 'regole_storico'").fetchone()
    if r:
        return json.loads(r["valore"])
    # Di norma non si arriva qui: le regole iniziali si scrivono nel database appena ci sono i soci
    # (prepara_regole). Resta come riserva: regole predefinite, ospite la prima persona.
    return [{"dal": "2000-01-01", "valori": _regole_di_partenza(conn, None), "chi": "sistema"}]


def _regole_di_partenza(conn, ospite: str | None) -> dict:
    vecchie = conn.execute("SELECT valore FROM impostazioni WHERE chiave = 'regole'").fetchone()   # versione 0.1-0.3
    if vecchie:
        return json.loads(vecchie["valore"])
    nomi = _persone(conn)
    return {"ospite": ospite if ospite in nomi else (nomi[0] if nomi else ""), **REGOLE_PREDEFINITE}


def prepara_regole(conn, ospite: str | None = None) -> bool:
    """Scrive nel database le regole di partenza, se non ci sono ancora e il gruppo esiste (almeno due
    persone). `ospite` = chi tiene la stampante; se manca, la prima persona. Dalla 0.10.0 le regole non
    hanno più un valore scritto nel codice: stanno sempre nel database, con il loro "valide dal"."""
    if conn.execute("SELECT 1 FROM impostazioni WHERE chiave = 'regole_storico'").fetchone() or len(_persone(conn)) < 2:
        return False
    valori = _regole_di_partenza(conn, ospite)
    regole_con(conn, valori)                                    # valida prima di salvare
    conn.execute("INSERT INTO impostazioni(chiave, valore) VALUES ('regole_storico', ?)",
                 (json.dumps([{"dal": "2000-01-01", "valori": valori, "chi": "sistema"}]),))
    return True


def carica_regole(conn, giorno: date | None = None) -> Regole:
    """Regole valide in un certo giorno (default: oggi)."""
    giorno = (giorno or date.today()).isoformat()
    storico = storico_regole(conn)
    valide = storico[0]
    for voce in storico:
        if voce["dal"] <= giorno:
            valide = voce
    return regole_con(conn, valide["valori"])


def info_consumo(conn, giorno: date | None = None) -> dict:
    """Consumo stimato e misurato della stampante e quale dei due si usa nei conti."""
    giorno = (giorno or date.today()).isoformat()
    valide = storico_regole(conn)[0]
    for voce in storico_regole(conn):
        if voce["dal"] <= giorno:
            valide = voce
    w = round(float(valide["valori"]["consumo_kw"]) * 1000)
    return valide.get("consumo") or {"stimato_w": w, "misurato_w": None, "misurato_il": None, "fonte": "stimato"}


def salva_regole(conn, valori: dict, dal: date | None = None, chi: str = "", consumo: dict | None = None) -> Regole:
    """Nuove regole valide da `dal` (default oggi). Le precedenti restano per i giorni prima.

    `consumo` (facoltativo): {"stimato_w", "misurato_w", "misurato_il", "fonte"}; il consumo usato
    nei conti diventa quello misurato se la fonte è "misurato", altrimenti lo stimato.
    """
    dal = dal or date.today()
    if consumo is not None:
        consumo = {**info_consumo(conn, dal), **{k: v for k, v in consumo.items() if v is not None or k == "misurato_w"}}
        if consumo["fonte"] == "misurato" and not consumo.get("misurato_w"):
            raise ValueError("Per usare il consumo misurato bisogna inserire i watt misurati")
        w = consumo["misurato_w"] if consumo["fonte"] == "misurato" else consumo["stimato_w"]
        valori = {**valori, "consumo_kw": str((Decimal(str(w)) / 1000).quantize(Decimal("0.001")))}
    attuali = {k: str(getattr(carica_regole(conn, dal), k)) for k in CAMPI_REGOLE}
    attuali.update({k: str(v) for k, v in valori.items() if k in CAMPI_REGOLE and v is not None})
    regole = regole_con(conn, attuali)                          # valida prima di salvare
    storico = [v for v in storico_regole(conn) if v["dal"] != dal.isoformat()]
    voce = {"dal": dal.isoformat(), "valori": attuali, "chi": chi}
    if consumo is None:      # consumo_kw passato direttamente: lo si riporta sulla fonte in uso
        consumo = dict(info_consumo(conn, dal))
        consumo["misurato_w" if consumo["fonte"] == "misurato" else "stimato_w"] = round(float(attuali["consumo_kw"]) * 1000)
    voce["consumo"] = consumo
    storico.append(voce)
    storico.sort(key=lambda v: v["dal"])
    conn.execute("INSERT OR REPLACE INTO impostazioni(chiave, valore) VALUES ('regole_storico', ?)",
                 (json.dumps(storico),))
    return regole


def movimenti_storici(conn, dati: Dati, dal: date | None = None, al: date | None = None,
                      ore_dal: date | None = None) -> list:
    """Movimenti calcolati periodo per periodo, ognuno con le sue regole."""
    storico = storico_regole(conn)
    out = []
    for i, voce in enumerate(storico):
        inizio = None if i == 0 else date.fromisoformat(voce["dal"])
        fine = date.fromisoformat(storico[i + 1]["dal"]) - timedelta(days=1) if i + 1 < len(storico) else None
        if dal and (inizio is None or inizio < dal):
            inizio = dal
        if al and (fine is None or fine > al):
            fine = al
        if inizio and fine and inizio > fine:
            continue
        out.extend(movimenti(dati, regole_con(conn, voce["valori"]), inizio, fine, ore_dal))
    return out


# --- chiusura del pareggio (1.1.0): un punto fermo con data; i conti di prima non cambiano più ---

def chiusura_attiva(conn) -> dict | None:
    """L'ultima chiusura non riaperta: {"id", "fino_al" (date), "saldi" {nome: Decimal}, "chi", "creata"}."""
    r = conn.execute("SELECT * FROM chiusure WHERE riaperta IS NULL ORDER BY fino_al DESC, creata DESC LIMIT 1").fetchone()
    if not r:
        return None
    return {"id": r["id"], "fino_al": date.fromisoformat(r["fino_al"]), "chi": r["chi"], "creata": r["creata"],
            "saldi": {k: Decimal(v) for k, v in json.loads(r["saldi"]).items()}}


def movimenti_aperti(conn, dati: Dati, al: date | None = None) -> tuple:
    """(movimenti dopo l'ultima chiusura, riporto dei saldi alla chiusura, chiusura o None)."""
    ch = chiusura_attiva(conn)
    if not ch:
        return movimenti_storici(conn, dati, None, al), {}, None
    dopo = ch["fino_al"] + timedelta(days=1)
    return movimenti_storici(conn, dati, dopo, al, ore_dal=dopo), ch["saldi"], ch


def saldi_correnti(conn, dati: Dati, persone) -> tuple:
    """Saldi di oggi: riporto dell'ultima chiusura + movimenti dopo. Restituisce (saldi, chiusura o None)."""
    mov, riporto, ch = movimenti_aperti(conn, dati)
    tutti = list(dict.fromkeys(list(persone) + list(riporto)))
    s = saldi(mov, tutti)
    return {p: euro(s.get(p, Decimal(0)) + riporto.get(p, Decimal(0))) for p in tutti}, ch


def conti_chiusi_al(conn) -> date | None:
    ch = chiusura_attiva(conn)
    return ch["fino_al"] if ch else None


def soci_stampa(r) -> tuple:
    """Tra chi si divide una stampa (riga della tabella `stampe`); vuoto = tutti se è comune, altrimenti `chi`."""
    return tuple(json.loads(r["soci"])) if r["soci"] and not r["comune"] else ()


def carica_dati(conn) -> Dati:
    bobine = [Bobina(r["id"], r["nome"], r["materiale"], Decimal(r["prezzo"]), r["grammi"],
                     r["pagata_da"], bool(r["comune"]), _d(r["data_acquisto"]), bool(r["societa"]))
              for r in conn.execute("SELECT * FROM bobine")]
    consumi: dict = {}
    for r in conn.execute("SELECT * FROM consumi"):
        consumi.setdefault(r["stampa_id"], {})[r["bobina_id"]] = Decimal(r["grammi"])
    # le bozze (simulazioni) non contano: né nei conti né nei grammi del magazzino
    stampe = [Stampa(r["id"], _d(r["data"]), r["chi"], consumi.get(r["id"], {}), Decimal(r["ore"]),
                     r["esito"], r["descrizione"] or "", bool(r["comune"]), soci_stampa(r))
              for r in conn.execute("SELECT * FROM stampe WHERE bozza = 0 ORDER BY data, creata")]
    spese = [Spesa(r["id"], _d(r["data"]), r["pagata_da"], Decimal(r["importo"]), r["descrizione"],
                   r["ripartizione"])
             for r in conn.execute("SELECT * FROM spese WHERE annullata = 0")]   # le spese annullate non contano
    pagamenti = [Pagamento(r["id"], _d(r["data"]), r["da"], r["a"], Decimal(r["importo"]),
                           bool(r["confermato"]))
                 for r in conn.execute("SELECT * FROM pagamenti WHERE annullato = 0")]   # gli annullati non contano
    return Dati(bobine=bobine, stampe=stampe, spese=spese, pagamenti=pagamenti)
