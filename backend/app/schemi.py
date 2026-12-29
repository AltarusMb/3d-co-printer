"""Dati in ingresso dell'API: cosa accetta ogni richiesta e con quali limiti (Pydantic)."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from pydantic import BaseModel, Field
from typing import Literal


class LoginIn(BaseModel):
    nome: str
    password: str


class RegistrazioneIn(BaseModel):
    nome: str
    password: str = Field(min_length=10, max_length=200)
    codice: str | None = None


class PasswordIn(BaseModel):
    vecchia: str
    nuova: str = Field(min_length=10, max_length=200)


ASCIUGATURA = Literal["pronto", "da_asciugare", "non_verificato"]
HEX = r"^#[0-9a-fA-F]{6}$"


class SpoolIn(BaseModel):
    marca: str = Field(min_length=1, max_length=40)
    modello: str | None = Field(default=None, max_length=40)
    materiale_costruttivo: Literal["plastica", "cartone", "altro"] | None = None
    riutilizzabile: bool = True
    compatibilita_ams: Literal["si", "no", "da_verificare"] = "da_verificare"
    proprietario: str | None = None          # None = chi lo crea; "comune" = di tutti
    data_acquisizione: date | None = None
    prezzo: Decimal | None = Field(default=None, ge=0, le=500)
    note: str | None = Field(default=None, max_length=200)


class SpoolModificaIn(BaseModel):
    marca: str | None = Field(default=None, min_length=1, max_length=40)
    modello: str | None = Field(default=None, max_length=40)
    materiale_costruttivo: Literal["plastica", "cartone", "altro"] | None = None
    riutilizzabile: bool | None = None
    compatibilita_ams: Literal["si", "no", "da_verificare"] | None = None
    proprietario: str | None = None
    data_acquisizione: date | None = None
    prezzo: Decimal | None = Field(default=None, ge=0, le=500)
    note: str | None = Field(default=None, max_length=200)


class SceltaSpool(BaseModel):
    """Alla creazione di una bobina: nessuno spool, uno spool libero esistente o uno nuovo (specifica §3)."""
    modo: Literal["nessuno", "esistente", "nuovo"] = "nessuno"
    spool_id: str | None = None
    nuovo: SpoolIn | None = None


class BobinaIn(BaseModel):
    materiale: str = Field(min_length=1, max_length=20)            # famiglia: PLA, PETG…
    variante: str | None = Field(default=None, max_length=30)
    marca: str = Field(min_length=1, max_length=40)
    originale_bambu: bool = False
    colore_nome: str = Field(min_length=1, max_length=30)
    colore: str | None = Field(default=None, pattern=HEX)
    sku: str | None = Field(default=None, max_length=40)
    prezzo: Decimal = Field(ge=0, le=500)
    grammi: int = Field(default=1000, gt=0, le=10000)
    pagata_da: str | None = None
    comune: bool = True
    data_acquisto: date | None = None
    stato_asciugatura: ASCIUGATURA = "non_verificato"
    ultima_asciugatura: date | None = None
    dove: str | None = Field(default=None, max_length=40)
    note: str | None = Field(default=None, max_length=300)
    spool: SceltaSpool = SceltaSpool()


class BobinaModificaIn(BaseModel):
    materiale: str | None = Field(default=None, min_length=1, max_length=20)
    variante: str | None = Field(default=None, max_length=30)
    marca: str | None = Field(default=None, min_length=1, max_length=40)
    originale_bambu: bool | None = None
    colore_nome: str | None = Field(default=None, min_length=1, max_length=30)
    colore: str | None = Field(default=None, pattern=HEX)
    sku: str | None = Field(default=None, max_length=40)
    prezzo: Decimal | None = Field(default=None, ge=0, le=500)
    grammi: int | None = Field(default=None, gt=0, le=10000)
    pagata_da: str | None = None
    comune: bool | None = None
    data_acquisto: date | None = None
    stato_asciugatura: ASCIUGATURA | None = None
    ultima_asciugatura: date | None = None
    dove: str | None = Field(default=None, max_length=40)
    note: str | None = Field(default=None, max_length=300)


# prezzo, grammi, proprietà e famiglia spostano i conti: li cambia solo chi ha comprato o l'admin
CAMPI_ECONOMICI = {"prezzo", "grammi", "pagata_da", "comune", "materiale", "societa"}
TUTTI = "Tutti"          # "Pagata da tutti": comprata dalla società in parti uguali (bobine.societa = 1)
CAMPI_NOME = {"materiale", "variante", "colore_nome"}


class ConfermaIn(BaseModel):
    conferma: bool = False


class CorrezioneIn(BaseModel):
    motivo: str = Field(min_length=3, max_length=200)


class PosizioneIn(BaseModel):
    materiale_id: str | None = None          # None = svuota lo slot
    sostituisci: bool = False                # conferma esplicita se lo slot è occupato


class PostoIn(BaseModel):
    """Una posizione della stampante (0.11.0): nome libero, es. "A1", "B3", "Esterno"; gruppo (1.2.0) es. "AMS 2"."""
    nome: str = Field(min_length=1, max_length=20)
    gruppo: str | None = Field(default=None, max_length=20)


class PostoModificaIn(BaseModel):
    nome: str | None = Field(default=None, min_length=1, max_length=20)
    gruppo: str | None = Field(default=None, max_length=20)      # "" = senza gruppo


class MontatoIn(BaseModel):
    montato: bool
    conferma: bool = False                   # smontare una posizione con dentro una bobina


class GruppoMontatoIn(MontatoIn):
    gruppo: str = Field(min_length=1, max_length=20)


class SpostaPostoIn(BaseModel):
    verso: Literal["su", "giu"]


class GestoreIn(BaseModel):
    nome: str


class PersonaIn(BaseModel):
    """Un socio nuovo, aggiunto dall'amministratore (0.10.1). `dal` = da che giorno divide spese e stampe comuni."""
    nome: str = Field(min_length=1, max_length=24)
    colore: str = Field(default="#888888", pattern=HEX)
    dal: date | None = None


class PersonaModificaIn(BaseModel):
    colore: str | None = Field(default=None, pattern=HEX)
    admin: bool | None = None
    come_pagarmi: str | None = Field(default=None, max_length=200)    # IBAN, PayPal.me, Satispay… ("" = togli)


class ChiusuraIn(BaseModel):
    """Chiusura del pareggio (1.1.0): i conti fino a quel giorno (compreso) non cambiano più."""
    fino_al: date | None = None              # default oggi


class UscitaIn(BaseModel):
    giorno: date | None = None               # ultimo giorno da socio (default oggi)


class AvvioIn(BaseModel):
    """Primo avvio guidato: chi installa l'app crea il gruppo (0.10.1)."""
    codice: str = Field(min_length=1, max_length=64)                       # scritto nel registro del container
    marchio: str | None = Field(default=None, max_length=24)
    titolo: str | None = Field(default=None, max_length=40)
    valuta: str | None = Field(default=None, max_length=4)
    nome: str = Field(min_length=1, max_length=24)                         # l'amministratore: chi sta compilando
    colore: str = Field(default="#2F5DA8", pattern=HEX)
    password: str = Field(min_length=10, max_length=200)
    soci: list[PersonaIn] = Field(min_length=1, max_length=20)            # gli altri (almeno uno)
    ospite: str | None = None                                              # chi tiene la stampante (default: l'amministratore)
    prezzo_kwh: Decimal | None = Field(default=None, ge=0, le=5)
    consumo_w: int | None = Field(default=None, gt=0, le=5000)


class ConsumoIn(BaseModel):
    bobina_id: str
    grammi: Decimal = Field(gt=0, le=10000)


MOTIVI_FALLIMENTO = ("si_stacca", "spaghetti", "intasamento", "layer_shift", "filamento_finito", "supporti", "altro")


class TecnicaIn(BaseModel):
    """Sezione tecnica facoltativa (salvata come JSON: aggiungere voci non tocca il database)."""
    piatto: str | None = Field(default=None, max_length=40)
    ugello_diametro: Literal["0.2", "0.4", "0.6", "0.8"] | None = None
    ugello_lato: Literal["sinistro", "destro", "entrambi"] | None = None
    layer_mm: Decimal | None = Field(default=None, gt=0, le=2)
    riempimento_pct: int | None = Field(default=None, ge=0, le=100)
    riempimento_tipo: str | None = Field(default=None, max_length=30)
    supporti: Literal["no", "normali", "albero"] | None = None
    profilo: str | None = Field(default=None, max_length=60)
    piatti: int | None = Field(default=None, ge=1, le=50)
    temp_ugello: int | None = Field(default=None, ge=0, le=400)
    temp_piatto: int | None = Field(default=None, ge=0, le=150)
    impostazioni: str | None = Field(default=None, max_length=500)


class StampaIn(BaseModel):
    chi: str | None = None
    data: date | None = None
    ora_inizio: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    consumi: list[ConsumoIn] = Field(min_length=1, max_length=16)
    ore: Decimal = Field(ge=0, le=500)
    esito: Literal["riuscita", "parziale", "fallita", "annullata"] = "riuscita"
    descrizione: str = Field(default="", max_length=200)      # il titolo della stampa
    comune: bool = False         # oggetto per tutti: costo diviso in parti uguali
    soci: list[str] | None = Field(default=None, max_length=50)   # tra chi si divide (1.3.0); vuoto = `chi` o, se comune, tutti
    bozza: bool = False          # simulazione: la vede solo chi la crea e non conta nei conti
    per_altri: bool = False      # regalo o vendita: solo un'etichetta, il costo resta a chi la paga
    destinatario: str | None = Field(default=None, max_length=60)
    tecnica: TecnicaIn | None = None
    note: str | None = Field(default=None, max_length=2000)
    motivo_fallimento: Literal[MOTIVI_FALLIMENTO] | None = None
    voto: int | None = Field(default=None, ge=1, le=5)
    etichette: list[str] = Field(default_factory=list, max_length=10)
    link_modello: str | None = Field(default=None, max_length=300, pattern=r"^https?://\S+$")
    autore_modello: str | None = Field(default=None, max_length=60)
    allegati: list[str] = Field(default_factory=list, max_length=30)   # file caricati da collegare (es. il .3mf)
    piatto: int | None = Field(default=None, ge=1, le=99)             # piatto del .3mf a cui si riferisce


class AllegatoIn(BaseModel):
    nome: str = Field(min_length=1, max_length=200)
    dimensione: int = Field(gt=0)
    stampa_id: str | None = None


class SpesaIn(BaseModel):
    data: date | None = None
    importo: Decimal = Field(gt=0, le=5000)
    descrizione: str = Field(min_length=1, max_length=200)
    ripartizione: str | None = None
    pagata_da: str | None = None


class PagamentoIn(BaseModel):
    controparte: str
    importo: Decimal = Field(gt=0, le=5000)
    verso: Literal["dato", "ricevuto"]
    data: date | None = None


class RichiestaMaterialeIn(BaseModel):
    bobina_id: str
    grammi: Decimal | None = Field(default=None, gt=0, le=10000)


class PrenotazioneIn(BaseModel):
    inizio: datetime
    fine: datetime
    descrizione: str = Field(default="", max_length=120)
    materiale: str | None = Field(default=None, max_length=20)
    materiali: list[RichiestaMaterialeIn] = Field(default_factory=list, max_length=16)   # facoltativi
    bozza_id: str | None = None


class PreparazioneIn(BaseModel):
    stato: Literal["pronto", "rifiutato"]
    nota: str | None = Field(default=None, max_length=300)


ORA = r"^([01]\d|2[0-3]):[0-5]\d$"


class OrarioVietatoIn(BaseModel):
    giorni: str = Field(default="1234567", pattern=r"^[1-7]{1,7}$")    # 1 = lunedì … 7 = domenica
    dalle: str = Field(pattern=ORA)
    alle: str = Field(pattern=ORA)                                       # può passare la mezzanotte
    materiali: list[str] = Field(default_factory=list, max_length=10)   # vuoto = per tutte le stampe
    nota: str | None = Field(default=None, max_length=120)


class AspettoIn(BaseModel):
    """Come si presenta l'app (Impostazioni → Aspetto, solo amministratore). Ciò che manca resta com'è."""
    marchio: str | None = Field(default=None, min_length=1, max_length=24)        # la scritta piccola in alto
    titolo: str | None = Field(default=None, min_length=1, max_length=40)
    descrizione: str | None = Field(default=None, max_length=160)                  # frase della schermata di ingresso
    valuta: str | None = Field(default=None, min_length=1, max_length=4)          # simbolo: €, CHF, £…


class NotaIn(BaseModel):
    testo: str = Field(min_length=1, max_length=4000)
    pagina: str | None = Field(default=None, max_length=60)
    url: str | None = Field(default=None, max_length=400)
    contesto: dict | None = None


class NotaModificaIn(BaseModel):
    stato: Literal["aperta", "in_lavorazione", "fatta", "scartata"] | None = None
    risposta: str | None = Field(default=None, max_length=4000)


class RegoleIn(BaseModel):
    ospite: str | None = None
    consumo_kw: Decimal | None = Field(default=None, ge=0, le=5)
    prezzo_kwh: Decimal | None = Field(default=None, ge=0, le=5)
    corrente: Literal["ore", "forfait"] | None = None
    forfait_mensile: Decimal | None = Field(default=None, ge=0)
    bobine_comuni: Literal["a_consumo", "parti_uguali"] | None = None
    soglia_pareggio: Decimal | None = Field(default=None, ge=0)
    ripartizione_spese: Literal["uso", "uguale"] | None = None
    valide_dal: date | None = None
    # consumo della stampante: stima e misura reale (presa smart), e quale usare
    consumo_stimato_w: int | None = Field(default=None, gt=0, le=5000)
    consumo_misurato_w: int | None = Field(default=None, gt=0, le=5000)
    misurato_il: date | None = None
    fonte_consumo: Literal["stimato", "misurato"] | None = None
