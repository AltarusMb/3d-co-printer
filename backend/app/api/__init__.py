"""Le aree dell'API: ognuna ha una funzione monta(app, nucleo) che registra i suoi indirizzi."""
from . import accesso, soci, riepilogo, magazzino, stampe, allegati, conti, prenotazioni, amministrazione, aspetto

AREE = (accesso, soci, riepilogo, magazzino, stampe, allegati, conti, prenotazioni, amministrazione, aspetto)
