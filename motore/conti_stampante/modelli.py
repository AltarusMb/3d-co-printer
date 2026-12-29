"""Strutture dati del motore. Importi sempre in Decimal (mai float)."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

ESITI = ("riuscita", "parziale", "fallita", "annullata")


def _dec(v) -> Decimal:
    """Converte in Decimal passando da str, così 0.1 resta 0.1."""
    return v if isinstance(v, Decimal) else Decimal(str(v))


@dataclass(frozen=True)
class Bobina:
    id: str
    nome: str
    materiale: str
    prezzo: Decimal            # prezzo pagato per la bobina intera
    grammi: int                # grammi netti di filamento
    pagata_da: str             # chi l'ha comprata (e quindi va rimborsato)
    comune: bool = True        # True = scorta comune, False = personale di pagata_da
    data_acquisto: date | None = None
    societa: bool = False      # comprata dalla società, pagata in parti uguali (pagata_da = chi l'ha registrata)

    def __post_init__(self):
        object.__setattr__(self, "prezzo", _dec(self.prezzo))
        if self.grammi <= 0:
            raise ValueError(f"Bobina {self.id}: i grammi devono essere > 0")
        if self.prezzo < 0:
            raise ValueError(f"Bobina {self.id}: prezzo negativo")

    @property
    def prezzo_grammo(self) -> Decimal:
        return self.prezzo / Decimal(self.grammi)


@dataclass(frozen=True)
class Stampa:
    id: str
    data: date
    chi: str
    consumi: dict              # {id_bobina: grammi} — più bobine per stampe multicolore
    ore: Decimal
    esito: str = "riuscita"
    descrizione: str = ""
    comune: bool = False       # oggetto per tutti (es. pezzi per la stampante): costo diviso tra i soci
    soci: tuple = ()           # tra chi si divide (es. un regalo fatto in due); vuoto = tutti se è comune, se no `chi`

    def __post_init__(self):
        object.__setattr__(self, "ore", _dec(self.ore))
        object.__setattr__(self, "soci", () if self.comune else tuple(dict.fromkeys(self.soci or ())))
        object.__setattr__(self, "consumi", {k: _dec(v) for k, v in self.consumi.items()})
        if self.esito not in ESITI:
            raise ValueError(f"Stampa {self.id}: esito '{self.esito}' non valido {ESITI}")
        if self.ore < 0 or any(g < 0 for g in self.consumi.values()):
            raise ValueError(f"Stampa {self.id}: ore o grammi negativi")


@dataclass(frozen=True)
class Spesa:
    """Spesa comune: ricambi, manutenzione, accessori.

    ripartizione:
      "uguale"  -> divisa in parti uguali tra tutti
      "uso"     -> divisa in proporzione alle ore stampate da ciascuno
      "<nome>"  -> tutta a carico di quella persona (es. un danno)
      None      -> si usa la regola generale (Regole.ripartizione_spese)
    """
    id: str
    data: date
    pagata_da: str
    importo: Decimal
    descrizione: str
    ripartizione: str | None = None

    def __post_init__(self):
        object.__setattr__(self, "importo", _dec(self.importo))
        if self.importo < 0:
            raise ValueError(f"Spesa {self.id}: importo negativo")


@dataclass(frozen=True)
class Pagamento:
    """Soldi passati di mano da `da` ad `a` per pareggiare."""
    id: str
    data: date
    da: str
    a: str
    importo: Decimal
    confermato: bool = True    # conta solo quando chi riceve conferma

    def __post_init__(self):
        object.__setattr__(self, "importo", _dec(self.importo))
        if self.importo <= 0:
            raise ValueError(f"Pagamento {self.id}: importo deve essere > 0")


@dataclass(frozen=True)
class Regole:
    """Le scelte da concordare tra i soci, tutte modificabili."""
    persone: tuple
    ospite: str                                  # chi tiene la stampante e paga la corrente
    consumo_kw: Decimal = Decimal("0.35")        # consumo medio in stampa (da misurare)
    prezzo_kwh: Decimal = Decimal("0.30")
    corrente: str = "ore"                        # "ore" | "forfait"
    forfait_mensile: Decimal = Decimal("0")      # corrente totale al mese se "forfait"
    bobine_comuni: str = "a_consumo"             # "a_consumo" | "parti_uguali"
    soglia_pareggio: Decimal = Decimal("20")
    ripartizione_spese: str = "uso"              # "uso" | "uguale" (i danni: nome di chi rompe)
    # Quando ciascuno è socio: {nome: (dal, al)}, None = senza limite; chi manca lo è sempre stato.
    # Serve quando qualcuno entra o esce: ciò che si divide tra tutti si divide tra i soci DI QUEL GIORNO,
    # così un nuovo socio non riscrive i conti di prima e chi è uscito non paga le spese di dopo.
    presenze: dict = field(default_factory=dict)

    def attivi(self, giorno: date | None) -> tuple:
        """I soci in un certo giorno, nell'ordine di `persone` (tutti, se il giorno non si sa o non c'era nessuno)."""
        if giorno is None or not self.presenze:
            return self.persone
        out = tuple(p for p in self.persone
                    if (self.presenze.get(p, (None, None))[0] is None or self.presenze[p][0] <= giorno)
                    and (self.presenze.get(p, (None, None))[1] is None or giorno <= self.presenze[p][1]))
        return out or self.persone

    def __post_init__(self):
        if self.ripartizione_spese not in ("uso", "uguale"):
            raise ValueError("ripartizione_spese deve essere 'uso' o 'uguale'")
        for nome in ("consumo_kw", "prezzo_kwh", "forfait_mensile", "soglia_pareggio"):
            object.__setattr__(self, nome, _dec(getattr(self, nome)))
        object.__setattr__(self, "persone", tuple(self.persone))
        if len(set(self.persone)) != len(self.persone) or len(self.persone) < 2:
            raise ValueError("Servono almeno 2 persone, senza doppioni")
        if self.ospite not in self.persone:
            raise ValueError(f"L'ospite '{self.ospite}' non è tra le persone")
        if self.corrente not in ("ore", "forfait"):
            raise ValueError("corrente deve essere 'ore' o 'forfait'")
        if self.bobine_comuni not in ("a_consumo", "parti_uguali"):
            raise ValueError("bobine_comuni deve essere 'a_consumo' o 'parti_uguali'")


@dataclass
class Dati:
    """Tutto lo storico: quello che l'app salverà nel database."""
    bobine: list = field(default_factory=list)
    stampe: list = field(default_factory=list)
    spese: list = field(default_factory=list)
    pagamenti: list = field(default_factory=list)

    def bobine_per_id(self) -> dict:
        return {b.id: b for b in self.bobine}

    def verifica(self, regole: Regole) -> None:
        """Controlla che nomi e riferimenti siano coerenti; solleva ValueError."""
        persone = set(regole.persone)
        ids = self.bobine_per_id()
        if len(ids) != len(self.bobine):
            raise ValueError("Id bobina duplicato")
        for b in self.bobine:
            if b.pagata_da not in persone:
                raise ValueError(f"Bobina {b.id}: '{b.pagata_da}' non è un socio")
        for s in self.stampe:
            if s.chi not in persone:
                raise ValueError(f"Stampa {s.id}: '{s.chi}' non è un socio")
            for p in s.soci:
                if p not in persone:
                    raise ValueError(f"Stampa {s.id}: '{p}' non è un socio")
            for bid in s.consumi:
                if bid not in ids:
                    raise ValueError(f"Stampa {s.id}: bobina '{bid}' sconosciuta")
        for sp in self.spese:
            if sp.pagata_da not in persone:
                raise ValueError(f"Spesa {sp.id}: '{sp.pagata_da}' non è un socio")
            if sp.ripartizione not in (None, "uguale", "uso") and sp.ripartizione not in persone:
                raise ValueError(f"Spesa {sp.id}: ripartizione '{sp.ripartizione}' non valida")
        for p in self.pagamenti:
            if p.da not in persone or p.a not in persone or p.da == p.a:
                raise ValueError(f"Pagamento {p.id}: persone non valide")
