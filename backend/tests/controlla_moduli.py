"""Controllo statico dei moduli dell'API: nessun nome scollegato.

Dopo la divisione in moduli (0.9.4) un nome può mancare senza che nessuno se ne accorga finché non si tocca
proprio quella riga. Qui si controlla, con le tabelle dei simboli del compilatore di Python, che:
  1. in app/main.py, app/comune.py, app/schemi.py e app/api/*.py ogni nome usato sia definito o importato;
  2. ogni nucleo.<nome> usato in un'area sia davvero pubblicato dal nucleo o da un'altra area.
Lo lancia anche la suite dei test (TestModuli). Uso:  python tests/controlla_moduli.py
"""
import ast
import builtins
import glob
import os
import symtable
import sys

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILE = [os.path.join(BACKEND, "app", f) for f in ("main.py", "comune.py", "schemi.py")] + \
    sorted(glob.glob(os.path.join(BACKEND, "app", "api", "*.py")))
DEL_MODULO = {"__file__", "__name__", "__doc__", "__package__", "__spec__", "__builtins__"}


def scollegati(percorso: str) -> list:
    """Nomi letti come globali ma mai definiti nel modulo (né predefiniti di Python)."""
    codice = open(percorso, encoding="utf-8").read()
    tavola = symtable.symtable(codice, percorso, "exec")
    globali = {s.get_name() for s in tavola.get_symbols() if s.is_assigned() or s.is_imported() or s.is_namespace()}
    noti = globali | set(dir(builtins)) | DEL_MODULO
    out = []

    def visita(t):
        for s in t.get_symbols():
            if s.is_global() and s.is_referenced() and s.get_name() not in noti:
                out.append(f"{os.path.basename(percorso)}: '{s.get_name()}' in {t.get_name()}() riga {t.get_lineno()}")
        for figlio in t.get_children():
            visita(figlio)
    for figlio in tavola.get_children():
        visita(figlio)
    return out


def nomi_del_nucleo() -> tuple:
    """(pubblicati, usati): pubblicati = funzioni e COSTANTI al primo livello di crea_app e di ogni monta,
    più i valori passati a Nucleo(...); usati = {nome: [dove]} per ogni nucleo.<nome>."""
    pubblicati, usati = set(), {}
    for percorso in FILE:
        albero = ast.parse(open(percorso, encoding="utf-8").read())
        for f in [n for n in albero.body if isinstance(n, ast.FunctionDef) and n.name in ("crea_app", "monta")]:
            for st in f.body:
                if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    pubblicati.add(st.name)
                elif isinstance(st, ast.Assign):
                    for bersaglio in st.targets:
                        for n in ast.walk(bersaglio):
                            if isinstance(n, ast.Name) and n.id.isupper():
                                pubblicati.add(n.id)
        for n in ast.walk(albero):
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "Nucleo":
                pubblicati |= {k.arg for k in n.keywords}
            if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == "nucleo" and n.attr != "pubblica":
                usati.setdefault(n.attr, []).append(f"{os.path.basename(percorso)}:{n.lineno}")
    return pubblicati, usati


def problemi() -> list:
    out = [x for f in FILE for x in scollegati(f)]
    pubblicati, usati = nomi_del_nucleo()
    out += [f"nucleo.{nome} non è pubblicato da nessuno ({', '.join(dove[:3])})" for nome, dove in sorted(usati.items()) if nome not in pubblicati]
    return out


if __name__ == "__main__":
    trovati = problemi()
    print("\n".join(trovati) or f"OK: {len(FILE)} moduli, nessun nome scollegato")
    sys.exit(1 if trovati else 0)
