"""Costanti e piccoli strumenti comuni a tutta l'API (niente che tocchi il database)."""
from __future__ import annotations

import os
import secrets
import threading
import time

from conti_stampante import euro
from decimal import Decimal


COOKIE = "stampante_sessione"


def soci_da_ambiente() -> list:
    """I soci con cui preparare un database nuovo: STAMPANTE_SOCI="Nome:#colore[:admin][:ospite],…"
    (es. "Anna:#2F5DA8:admin,Bruno:#8A4FBF:ospite,Carla:#13838F"). Restituisce [(nome, colore, admin, ospite)].

    Dalla 0.10.0 nel codice non c'è più nessun nome: i soci stanno nel database. La variabile aggiunge
    soltanto chi manca (non cambia né toglie chi c'è già) e serve al primo avvio; senza, un database vuoto
    resta senza soci."""
    out = []
    for voce in os.environ.get("STAMPANTE_SOCI", "").split(","):
        parti = [p.strip() for p in voce.split(":")]
        if not parti[0]:
            continue
        ruoli = {p.lower() for p in parti[2:]}
        out.append((parti[0], parti[1] if len(parti) > 1 and parti[1] else "#888888", int("admin" in ruoli), "ospite" in ruoli))
    return out


# Prenotazione consigliata per le stampe più lunghe di queste ore (per ora una costante dell'app).
ORE_MINIME_PRENOTAZIONE = Decimal("3")
# Come si presenta l'app finché l'amministratore non lo cambia in Impostazioni → Aspetto. Niente di
# specifico di un gruppo: nome in alto, titolo, frase della schermata di ingresso, simbolo della valuta.
ASPETTO_PREDEFINITO = {"marchio": "Stampante 3D", "titolo": "La nostra stampante",
                       "descrizione": "Conti, bobine e prenotazioni della stampante condivisa.", "valuta": "€"}
# Tutto dallo stesso sito: l'app non carica niente da fuori. Gli stili in linea servono all'interfaccia
# (colori dei soci e delle bobine); "blob:" serve alle miniature dei video preparate dal telefono.
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
       "media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; "
       "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
SOGLIA_QUASI_FINITA = Decimal("250")


def eur(v) -> str:
    return str(euro(v))


def nuovo_id(prefisso: str) -> str:
    return f"{prefisso}-{secrets.token_hex(5)}"


class Freno:
    """Limite ai tentativi sbagliati (password, codice d'invito): dopo `massimo` errori in `finestra`
    secondi quella chiave resta bloccata finché gli errori non escono dalla finestra. In memoria: un
    riavvio azzera tutto. Non usa il database, così un tentativo sbagliato non rallenta gli altri soci."""

    def __init__(self, finestra: int = 900):
        self.finestra = finestra
        self._errori: dict = {}
        self._lock = threading.Lock()

    def attesa(self, chiavi: dict) -> int:
        """Secondi da aspettare (0 = si può provare). `chiavi` = {chiave: massimo errori}."""
        ora, attesa = time.time(), 0
        with self._lock:
            for chiave, massimo in chiavi.items():
                recenti = [t for t in self._errori.get(chiave, []) if t > ora - self.finestra]
                if recenti:
                    self._errori[chiave] = recenti
                else:
                    self._errori.pop(chiave, None)
                if len(recenti) >= massimo:
                    attesa = max(attesa, int(recenti[-massimo] + self.finestra - ora) + 1)
        return attesa

    def errore(self, chiavi: dict) -> None:
        with self._lock:
            for chiave in chiavi:
                self._errori.setdefault(chiave, []).append(time.time())

    def riuscito(self, chiave: str) -> None:
        with self._lock:
            self._errori.pop(chiave, None)


class Flusso:
    """Destinazione "senza ritorno" per scrivere uno zip mentre lo si spedisce (esportazione dei dati):
    in memoria resta solo il pezzo non ancora inviato."""

    def __init__(self):
        self._buf, self._pos = bytearray(), 0

    def write(self, dati) -> int:
        self._buf += dati
        self._pos += len(dati)
        return len(dati)

    def tell(self) -> int:
        return self._pos

    def flush(self) -> None:
        pass

    def prendi(self) -> bytes:
        dati = bytes(self._buf)
        self._buf.clear()
        return dati


class Nucleo:
    """Quello che le aree dell'API hanno in comune: la connessione al database, il lock, l'utente che chiede
    e le funzioni che un'area mette a disposizione delle altre. Ogni area (app/api/<area>.py) riceve il
    nucleo in monta(app, nucleo) e alla fine vi pubblica le proprie funzioni: chi le usa da un'altra area
    scrive nucleo.<nome>, e il nome viene cercato al momento dell'uso (l'ordine dei moduli non conta)."""

    def __init__(self, **valori):
        self.__dict__.update(valori)

    def pubblica(self, nomi: dict) -> None:
        """Mette a disposizione funzioni e COSTANTI definite da un'area (non le variabili di passaggio)."""
        for nome, valore in nomi.items():
            if nome not in ("app", "nucleo") and (callable(valore) or nome.isupper()):
                setattr(self, nome, valore)
