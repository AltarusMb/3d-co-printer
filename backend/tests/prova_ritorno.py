"""Prova di ritorno: prima di un rilascio, verifica che si possa tornare alla versione precedente.

Sullo stesso database fa girare, in ordine:
  1. la versione PRECEDENTE (presa dall'etichetta git, es. v0.9.2) → stato A
  2. la versione NUOVA (questa cartella): migra il database → stato B, che deve avere gli stessi conti di A
  3. la versione NUOVA che usa le sue funzioni nuove → stato C
  4. di nuovo la versione PRECEDENTE, sul database ormai migrato → stato D, che deve avere gli stessi conti di C

Se il passo 4 fallisce, la versione nuova ha cambiato il database in un modo che la vecchia non regge:
il rilascio non deve uscire (regola: le migrazioni aggiungono soltanto).

Uso (dalla cartella backend):
  python tests/prova_ritorno.py                      # database di prova creato dalla versione precedente
  python tests/prova_ritorno.py --db copia.db        # parte da una COPIA del database vero (non viene modificata)
  python tests/prova_ritorno.py --precedente v0.9.2  # etichetta diversa dall'ultima
"""
import argparse
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

QUI = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(QUI)
RADICE = os.path.dirname(BACKEND)
GUIDA = os.path.join(QUI, "_guida_ritorno.py")
UGUALI = ("saldi", "pareggio", "stampe", "bobine", "spese", "prenotazioni")


def git(*argomenti, testo=True):
    return subprocess.run(["git", *argomenti], cwd=RADICE, check=True, capture_output=True, text=testo).stdout


def guida(backend, db, fase):
    r = subprocess.run([sys.executable, "-X", "utf8", GUIDA, backend, db, fase], capture_output=True, text=True, encoding="utf-8")
    righe = [x for x in r.stdout.splitlines() if x.startswith("STATO ")]
    if r.returncode != 0 or not righe:
        print(r.stdout[-2000:], r.stderr[-4000:], sep="\n")
        raise SystemExit(f"KO: fase '{fase}' con il codice in {backend}")
    return json.loads(righe[-1][6:])


def confronta(nome, x, y):
    diversi = [k for k in UGUALI if x[k] != y[k]]
    for k in diversi:
        print(f"   {k}: {x[k]}  ≠  {y[k]}")
    if diversi:
        raise SystemExit(f"KO: {nome}")
    print(f"OK  {nome}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", help="copia del database vero da cui partire (resta intatta)")
    ap.add_argument("--precedente", help="etichetta git della versione precedente (default: l'ultima)")
    ap.add_argument("--se-possibile", action="store_true",
                    help="senza una versione precedente (es. la prima uscita pubblica) non è un errore")
    a = ap.parse_args()
    sys.path.insert(0, BACKEND)
    from app import __version__ as questa
    # la più recente tra le etichette di ALTRE versioni (dopo il rilascio l'ultima etichetta è questa stessa versione)
    etichette = [e for e in git("tag", "--list", "v*", "--sort=-v:refname").split() if e != f"v{questa}"]
    if not (a.precedente or etichette) and a.se_possibile:
        print("Nessuna versione precedente con cui provare il ritorno: prova saltata")
        return
    if not (a.precedente or etichette):
        raise SystemExit("KO: nessuna etichetta git di una versione precedente (servono le etichette: git fetch --tags)")
    etichetta = a.precedente or etichette[0]
    lavoro = tempfile.mkdtemp(prefix="prova-ritorno-", dir=os.path.expanduser("~"))     # fuori da OneDrive
    try:
        with tarfile.open(fileobj=io.BytesIO(git("archive", etichetta, "backend", "motore", testo=False))) as t:
            t.extractall(os.path.join(lavoro, "precedente"))
        vecchio = os.path.join(lavoro, "precedente", "backend")
        db = os.path.join(lavoro, "dati", "prova.db")
        os.makedirs(os.path.dirname(db))
        if a.db:
            shutil.copyfile(a.db, db)
            print(f"Parto da una copia di {a.db}")
        stato_a = guida(vecchio, db, "stato" if a.db else "popola")
        print(f"1. versione precedente {stato_a['versione']} (schema {stato_a['schema']}): {stato_a['stampe']} stampe, saldi {stato_a['saldi']}")
        stato_b = guida(BACKEND, db, "stato")
        print(f"2. versione nuova {stato_b['versione']} (schema {stato_b['schema']}): database migrato")
        if stato_a["versione"] == stato_b["versione"]:
            raise SystemExit(f"KO: l'etichetta {etichetta} è la stessa versione di questa cartella ({stato_b['versione']})")
        confronta("dopo la migrazione i conti sono identici", stato_a, stato_b)
        stato_c = guida(BACKEND, db, "nuove")
        print(f"3. versione nuova, usate le funzioni nuove: {stato_c['stampe']} stampe, saldi {stato_c['saldi']}")
        stato_d = guida(vecchio, db, "stato")
        print(f"4. di nuovo la {stato_d['versione']} sul database della {stato_c['versione']} (schema {stato_d['schema']}): si apre")
        confronta("tornando indietro i conti restano quelli della versione nuova", stato_c, stato_d)
        for s in (stato_b, stato_c, stato_d):
            if s["integrita"] != "ok":
                raise SystemExit(f"KO: database rovinato ({s['integrita']})")
        print(f"\nPROVA DI RITORNO SUPERATA: dalla {stato_c['versione']} si torna alla {stato_d['versione']} senza perdere dati")
    finally:
        shutil.rmtree(lavoro, ignore_errors=True)


if __name__ == "__main__":
    main()
