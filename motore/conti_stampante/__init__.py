"""Motore dei conti per una stampante 3D condivisa tra più persone.

Modulo indipendente: nessun database, nessuna rete. Riceve bobine, stampe,
spese e pagamenti e restituisce costi, movimenti, saldi e pagamenti di pareggio.
Le scelte ancora da decidere tra i soci sono impostazioni in `Regole`.
"""
from .modelli import Bobina, Stampa, Spesa, Pagamento, Regole, Dati
from .conti import (
    euro, costo_stampa, chi_paga, movimenti, saldi, pareggio, serve_pareggio,
    grammi_rimasti, valore_magazzino_comune, valore_quota, Movimento,
)

__all__ = [
    "Bobina", "Stampa", "Spesa", "Pagamento", "Regole", "Dati", "Movimento",
    "euro", "costo_stampa", "chi_paga", "movimenti", "saldi", "pareggio", "serve_pareggio",
    "grammi_rimasti", "valore_magazzino_comune", "valore_quota",
]
__version__ = "0.1.0"
