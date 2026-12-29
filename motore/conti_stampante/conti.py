"""Calcoli: costo di una stampa, movimenti, saldi, pareggio, magazzino, quote.

Convenzione dei saldi: positivo = deve RICEVERE soldi, negativo = deve DARE.
I calcoli interni sono esatti; si arrotonda al centesimo solo alla fine.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from .modelli import Bobina, Dati, Regole, Stampa

CENT = Decimal("0.01")
ZERO = Decimal("0")


def euro(x) -> Decimal:
    """Arrotonda al centesimo (0,005 -> 0,01)."""
    return Decimal(str(x)).quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Movimento:
    """Un debito: `debitore` deve `importo` a `creditore`."""
    data: date
    debitore: str
    creditore: str
    importo: Decimal
    causale: str          # "filamento", "corrente", "bobina", "spesa", "pagamento"
    rif: str              # id dell'oggetto che l'ha generato


def _nel_periodo(d: date, dal: date | None, al: date | None) -> bool:
    return (dal is None or d >= dal) and (al is None or d <= al)


def _corrente_stampa(stampa: Stampa, regole: Regole) -> Decimal:
    if regole.corrente != "ore":
        return ZERO
    return stampa.ore * regole.consumo_kw * regole.prezzo_kwh


def _divisa_all_acquisto(b: Bobina, regole: Regole) -> bool:
    """Bobina comune già divisa tra tutti quando è stata comprata (regola "parti_uguali"): usarla non crea altri debiti."""
    return b.comune and not b.societa and regole.bobine_comuni == "parti_uguali"


def _filamento_addebitato(b: Bobina, chi: str, regole: Regole) -> bool:
    """Il filamento di questa bobina va rimborsato a qualcuno?"""
    if b.societa:
        return True                                   # della società: chi la usa rimborsa gli altri (vedi movimenti)
    if b.pagata_da == chi:
        return False                                  # è roba tua: niente da rimborsare
    if b.comune:
        return regole.bobine_comuni == "a_consumo"    # con "parti_uguali" è già diviso all'acquisto
    return True                                       # bobina personale di un altro socio


def costo_stampa(stampa: Stampa, bobine: dict, regole: Regole) -> dict:
    """Costo di una stampa, come lo mostra la schermata "Registra stampa".

    - filamento: valore del filamento usato (tutte le bobine)
    - corrente: stima della corrente (0 se il metodo è "forfait")
    - totale: costo reale della stampa
    - da_rimborsare: quanto chi stampa deve effettivamente ad altri soci
    - tra, dovuti: solo per una stampa divisa tra alcuni soci: chi la paga e quanto ciascuno deve agli altri
    """
    if stampa.soci:
        return _costo_tra_soci(stampa, bobine, regole)
    filamento = ZERO
    da_rimborsare = ZERO
    dettaglio = []
    chi_divide = _chi_divide(stampa, regole)           # tra chi si divide il costo: i soci di quel giorno, o chi stampa
    n = Decimal(len(chi_divide))
    for bid, grammi in stampa.consumi.items():
        b = bobine[bid]
        valore = b.prezzo_grammo * grammi
        filamento += valore
        if b.societa:                     # comprata in parti uguali: chi la usa paga la parte degli altri
            padroni = _padroni(b, regole)
            if stampa.comune and set(padroni) == set(chi_divide):
                dovuto = ZERO             # bobina di tutti per un oggetto di tutti: nessuno deve niente
            elif stampa.chi in chi_divide:
                dovuto = valore / n * sum(1 for o in padroni if o != stampa.chi) / len(padroni)
            else:
                dovuto = ZERO
            addebito = dovuto > 0
            da_rimborsare += dovuto
        elif stampa.comune:               # ognuno rimborsa la sua parte a chi ha comprato la bobina
            addebito = b.pagata_da != stampa.chi and not _divisa_all_acquisto(b, regole)
            if addebito:
                da_rimborsare += valore / n
        else:
            addebito = _filamento_addebitato(b, stampa.chi, regole)
            if addebito:
                da_rimborsare += valore
        dettaglio.append({"bobina": b.nome, "grammi": grammi, "valore": euro(valore),
                          "a": ("Società" if b.societa else b.pagata_da) if addebito else None})
    corrente = _corrente_stampa(stampa, regole)
    if stampa.chi != regole.ospite:
        da_rimborsare += corrente / n if stampa.comune else corrente
    totale = filamento + corrente
    return {
        "filamento": euro(filamento),
        "corrente": euro(corrente),
        "totale": euro(totale),
        "totale_esatto": totale.quantize(Decimal("0.000001")),   # per sommare più stampe arrotondando una volta sola
        "da_rimborsare": euro(da_rimborsare),
        "comune": stampa.comune,
        "quota_a_testa": euro(totale / n) if stampa.comune else None,
        "soci": len(chi_divide) if stampa.comune else None,
        "dettaglio": dettaglio,
    }


def _chi_divide(stampa: Stampa, regole: Regole) -> tuple:
    """Tra chi si divide il costo di una stampa: i soci di quel giorno se è comune, quelli scelti se è divisa
    tra alcuni, altrimenti chi stampa."""
    if stampa.comune:
        return regole.attivi(stampa.data)
    return stampa.soci or (stampa.chi,)


chi_paga = _chi_divide        # nome pubblico: serve anche a statistiche e resoconti


def _debiti_tra_soci(stampa: Stampa, bobine: dict, regole: Regole) -> list:
    """Stampa divisa tra alcuni soci (es. un regalo fatto in due): ognuno di loro paga una parte uguale del
    filamento a chi ha comprato la bobina e della corrente a chi ospita. [(debitore, creditore, importo, causale)]"""
    tra = stampa.soci
    k = Decimal(len(tra))
    out = []
    for bid, grammi in stampa.consumi.items():
        b = bobine[bid]
        if _divisa_all_acquisto(b, regole):
            continue
        padroni = _padroni(b, regole)
        parte = b.prezzo_grammo * grammi / k / len(padroni)
        for p in tra:
            for o in padroni:
                if p == o or (o in tra and p in padroni):
                    continue                          # roba sua, o due che si devono la stessa cifra a vicenda
                out.append((p, o, parte, "filamento"))
    corrente = _corrente_stampa(stampa, regole) / k
    out.extend((p, regole.ospite, corrente, "corrente") for p in tra if p != regole.ospite)
    return [x for x in out if x[2] > 0]


def _costo_tra_soci(stampa: Stampa, bobine: dict, regole: Regole) -> dict:
    debiti = _debiti_tra_soci(stampa, bobine, regole)
    dovuti = {p: sum((x[2] for x in debiti if x[0] == p), ZERO) for p in stampa.soci}
    filamento, dettaglio = ZERO, []
    for bid, grammi in stampa.consumi.items():
        b = bobine[bid]
        valore = b.prezzo_grammo * grammi
        filamento += valore
        una = Stampa(stampa.id, stampa.data, stampa.chi, {bid: grammi}, "0", soci=stampa.soci)
        addebito = bool(_debiti_tra_soci(una, bobine, regole))
        dettaglio.append({"bobina": b.nome, "grammi": grammi, "valore": euro(valore),
                          "a": ("Società" if b.societa else b.pagata_da) if addebito else None})
    corrente = _corrente_stampa(stampa, regole)
    totale = filamento + corrente
    return {
        "filamento": euro(filamento), "corrente": euro(corrente), "totale": euro(totale),
        "totale_esatto": totale.quantize(Decimal("0.000001")),
        "da_rimborsare": euro(dovuti.get(stampa.chi, ZERO)),
        "comune": False, "quota_a_testa": euro(totale / len(stampa.soci)), "soci": len(stampa.soci),
        "tra": list(stampa.soci), "dovuti": {p: euro(v) for p, v in dovuti.items()},
        "dettaglio": dettaglio,
    }


def _padroni(b: Bobina, regole: Regole) -> tuple:
    """A chi va rimborsato il filamento di una bobina: chi l'ha pagata, oppure (bobina della società) i soci
    del giorno dell'acquisto, in parti uguali."""
    return regole.attivi(b.data_acquisto) if b.societa else (b.pagata_da,)


def _mesi(dal: date, al: date) -> list:
    out, a, m = [], dal.year, dal.month
    while (a, m) <= (al.year, al.month):
        out.append((a, m))
        a, m = (a + 1, 1) if m == 12 else (a, m + 1)
    return out


def _ore_per_persona(dati: Dati, regole: Regole, dal, al) -> dict:
    ore = {p: ZERO for p in regole.persone}
    for s in dati.stampe:
        if _nel_periodo(s.data, dal, al) and not s.comune:   # le stampe comuni non sono "uso" di nessuno
            tra = _chi_divide(s, regole)                      # divisa tra alcuni: a ciascuno la sua parte di ore
            for p in tra:
                ore[p] += s.ore / len(tra)
    return ore


def movimenti(dati: Dati, regole: Regole, dal: date | None = None,
              al: date | None = None, ore_dal: date | None = None) -> list:
    """Tutti i debiti nati nel periodo [dal, al] (estremi inclusi; None = senza limite).

    Saldo progressivo = nessun periodo. Chiusura mensile = dal/al sul mese.
    `ore_dal`: le spese "in base all'uso" si dividono con le ore stampate da quel giorno in poi
    (dopo una chiusura del pareggio: le ore dalla chiusura); None = tutto lo storico.
    """
    dati.verifica(regole)
    bobine = dati.bobine_per_id()
    persone = regole.persone
    n = Decimal(len(persone))
    mov: list = []

    def debito(d, deb, cred, imp, causale, rif):
        if deb != cred and imp > 0:
            mov.append(Movimento(d, deb, cred, imp, causale, rif))

    # 1. Stampe: filamento a chi ha pagato la bobina, corrente all'ospite
    for s in dati.stampe:
        if not _nel_periodo(s.data, dal, al):
            continue
        if s.comune:
            # stampa comune (oggetto per tutti): filamento e corrente divisi in parti uguali tra i soci di quel giorno
            soci = regole.attivi(s.data)
            k = Decimal(len(soci))
            for bid, grammi in s.consumi.items():
                b = bobine[bid]
                if _divisa_all_acquisto(b, regole):
                    continue
                padroni = _padroni(b, regole)
                if b.societa and set(padroni) == set(soci):
                    continue              # bobina di tutti per un oggetto di tutti: si pareggia da sola
                for p in soci:            # (se i soci sono cambiati dall'acquisto: ognuno la sua parte a ogni padrone)
                    for o in padroni:
                        debito(s.data, p, o, b.prezzo_grammo * grammi / k / len(padroni), "filamento", s.id)
            corrente = _corrente_stampa(s, regole)
            for p in soci:
                debito(s.data, p, regole.ospite, corrente / k, "corrente", s.id)
            continue
        if s.soci:                        # divisa tra i soci scelti
            for deb, cred, imp, causale in _debiti_tra_soci(s, bobine, regole):
                debito(s.data, deb, cred, imp, causale, s.id)
            continue
        for bid, grammi in s.consumi.items():
            b = bobine[bid]
            if b.societa:                 # pagata in parti uguali: chi la usa dà a ciascuno degli altri la sua quota
                padroni = _padroni(b, regole)
                for p in padroni:
                    debito(s.data, s.chi, p, b.prezzo_grammo * grammi / len(padroni), "filamento", s.id)
            elif _filamento_addebitato(b, s.chi, regole):
                debito(s.data, s.chi, b.pagata_da, b.prezzo_grammo * grammi, "filamento", s.id)
        debito(s.data, s.chi, regole.ospite, _corrente_stampa(s, regole), "corrente", s.id)

    # 2. Bobine comuni "parti_uguali": l'acquisto si divide subito tra tutti
    if regole.bobine_comuni == "parti_uguali":
        for b in dati.bobine:
            if b.comune and not b.societa and b.data_acquisto and _nel_periodo(b.data_acquisto, dal, al):
                soci = regole.attivi(b.data_acquisto)
                for p in soci:
                    debito(b.data_acquisto, p, b.pagata_da, b.prezzo / len(soci), "bobina", b.id)

    # 3. Corrente a forfait: ogni mese ciascuno paga la sua parte all'ospite
    if regole.corrente == "forfait" and regole.forfait_mensile > 0:
        date_stampe = [s.data for s in dati.stampe if _nel_periodo(s.data, dal, al)]
        inizio = dal or (min(date_stampe) if date_stampe else None)
        fine = al or (max(date_stampe) if date_stampe else None)
        if inizio and fine:
            for (a, m) in _mesi(inizio, fine):
                soci = regole.attivi(date(a, m, 1))
                for p in soci:
                    debito(date(a, m, 1), p, regole.ospite, regole.forfait_mensile / len(soci),
                           "corrente", f"forfait-{a}-{m:02d}")

    # 4. Spese comuni
    ore = _ore_per_persona(dati, regole, ore_dal, None)   # l'uso: tutto lo storico, o dall'ultima chiusura
    for sp in dati.spese:
        if not _nel_periodo(sp.data, dal, al):
            continue
        rip = sp.ripartizione or regole.ripartizione_spese
        soci = regole.attivi(sp.data)                   # una spesa la dividono i soci di quel giorno
        ore_tot = sum(ore[p] for p in soci)
        if rip == "uguale" or (rip == "uso" and ore_tot == 0):
            quote = {p: sp.importo / len(soci) for p in soci}
        elif rip == "uso":
            quote = {p: sp.importo * ore[p] / ore_tot for p in soci}
        else:
            quote = {rip: sp.importo}
        for p, q in quote.items():
            debito(sp.data, p, sp.pagata_da, q, "spesa", sp.id)

    # 5. Pagamenti confermati: chi riceve "restituisce" a chi paga
    for pg in dati.pagamenti:
        if pg.confermato and _nel_periodo(pg.data, dal, al):
            debito(pg.data, pg.a, pg.da, pg.importo, "pagamento", pg.id)

    return mov


def saldi(movs: list, persone) -> dict:
    """Saldo di ciascuno al centesimo; la somma è sempre esattamente zero."""
    esatti = {p: ZERO for p in persone}
    for m in movs:
        esatti[m.debitore] -= m.importo
        esatti[m.creditore] += m.importo
    arr = {p: euro(v) for p, v in esatti.items()}
    # Scarto di arrotondamento (al massimo pochi centesimi): un centesimo alla
    # volta a chi l'arrotondamento ha penalizzato di più (metodo dei resti maggiori).
    resto = sum(arr.values())
    while resto != 0:
        verso = CENT if resto < 0 else -CENT
        p = max(arr, key=lambda k: (esatti[k] - arr[k]) * (1 if verso > 0 else -1))
        arr[p] += verso
        resto += verso
    return arr


def pareggio(saldi_: dict) -> list:
    """Pagamenti minimi per riportare tutti a zero: [(da, a, importo), ...]."""
    dare = sorted([[p, -v] for p, v in saldi_.items() if v < 0], key=lambda x: -x[1])
    avere = sorted([[p, v] for p, v in saldi_.items() if v > 0], key=lambda x: -x[1])
    out, i, j = [], 0, 0
    while i < len(dare) and j < len(avere):
        imp = min(dare[i][1], avere[j][1])
        if imp > 0:
            out.append((dare[i][0], avere[j][0], imp))
        dare[i][1] -= imp
        avere[j][1] -= imp
        if dare[i][1] == 0:
            i += 1
        if avere[j][1] == 0:
            j += 1
    return out


def serve_pareggio(saldi_: dict, regole: Regole) -> bool:
    """True se qualcuno ha superato la soglia concordata (in dare o in avere)."""
    return any(abs(v) >= regole.soglia_pareggio for v in saldi_.values())


def grammi_rimasti(bobina: Bobina, stampe: list) -> Decimal:
    usati = sum((s.consumi.get(bobina.id, ZERO) for s in stampe), ZERO)
    return Decimal(bobina.grammi) - usati


def valore_magazzino_comune(dati: Dati) -> Decimal:
    tot = ZERO
    for b in dati.bobine:
        if b.comune:
            tot += max(grammi_rimasti(b, dati.stampe), ZERO) * b.prezzo_grammo
    return euro(tot)


def valore_quota(prezzo_stampante, soci: int, data_acquisto: date, data_uscita: date,
                 deprezzamento_annuo="0.20") -> Decimal:
    """Valore della quota di un socio che esce: scende in linea retta ogni anno."""
    prezzo = Decimal(str(prezzo_stampante))
    dep = Decimal(str(deprezzamento_annuo))
    anni = Decimal((data_uscita - data_acquisto).days) / Decimal("365")
    residuo = max(ZERO, Decimal(1) - dep * anni)
    return euro(prezzo / Decimal(soci) * residuo)
