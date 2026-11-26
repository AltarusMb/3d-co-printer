"""Prova di ripristino: controlla che una copia dei dati si possa davvero riaprire.

Accetta un backup del database (dati/backup/stampante-AAAA-MM-GG.db) oppure lo zip scaricato da
Impostazioni → "Copia dei dati". Lavora su una copia in una cartella temporanea (fuori da OneDrive):
il file che gli passi non viene modificato.

Uso (dalla cartella backend):  python prova_ripristino.py <backup.db | stampante3d-dati-….zip>
"""
import os
import shutil
import sqlite3
import sys
import tempfile
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.pop("STAMPANTE_BACKUP", None)

from app import __version__  # noqa: E402
from app.main import crea_app  # noqa: E402
from app.servizi import carica_dati, carica_regole, movimenti_storici  # noqa: E402
from conti_stampante import pareggio, saldi  # noqa: E402


def main():
    if len(sys.argv) != 2 or not os.path.isfile(sys.argv[1]):
        raise SystemExit(__doc__)
    origine = sys.argv[1]
    lavoro = tempfile.mkdtemp(prefix="prova-ripristino-", dir=os.path.expanduser("~"))
    problemi = []
    try:
        db = os.path.join(lavoro, "stampante.db")
        if zipfile.is_zipfile(origine):
            with zipfile.ZipFile(origine) as z:
                rotto = z.testzip()
                if rotto:
                    raise SystemExit(f"KO: lo zip è rovinato ({rotto})")
                z.extractall(lavoro)
            if not os.path.isfile(db):
                raise SystemExit("KO: nello zip manca stampante.db")
        else:
            shutil.copyfile(origine, db)
        grezzo = sqlite3.connect(db)
        integrita = grezzo.execute("PRAGMA integrity_check").fetchone()[0]
        schema = grezzo.execute("PRAGMA user_version").fetchone()[0]
        grezzo.close()
        if integrita != "ok":
            raise SystemExit(f"KO: database rovinato ({integrita})")
        print(f"Database integro, schema {schema}")
        con_file = os.path.isdir(os.path.join(lavoro, "allegati"))       # solo lo zip porta con sé gli allegati
        app = crea_app(db, cookie_secure=False, cartella_allegati=os.path.join(lavoro, "allegati"))   # come farebbe il NAS
        c = app.state.conn
        print(f"Aperto con l'app {__version__} (schema {c.execute('PRAGMA user_version').fetchone()[0]})")
        conta = lambda tabella, dove="": c.execute(f"SELECT count(*) FROM {tabella} {dove}").fetchone()[0]
        print(f"Soci: {', '.join(r['nome'] for r in c.execute('SELECT nome FROM persone ORDER BY rowid'))}")
        print(f"Bobine {conta('bobine')} · stampe {conta('stampe', 'WHERE bozza = 0')} (+ {conta('stampe', 'WHERE bozza = 1')} bozze) · "
              f"spese {conta('spese')} · pagamenti {conta('pagamenti')} · prenotazioni {conta('prenotazioni')} · registro {conta('registro')} righe")
        ultima = c.execute("SELECT max(quando) FROM registro").fetchone()[0]
        print(f"Ultima modifica nel registro: {ultima or 'nessuna'}")
        regole, dati = carica_regole(c), carica_dati(c)
        s = saldi(movimenti_storici(c, dati), regole.persone)
        print("Saldi: " + " · ".join(f"{p} {v}" for p, v in s.items()))
        print("Per pareggiare: " + (" · ".join(f"{d} → {a} {i}" for d, a, i in pareggio(s)) or "tutti in pari"))
        if sum(s.values()) != 0:
            problemi.append("la somma dei saldi non è zero")
        allegati = c.execute("SELECT nome, file, dimensione FROM allegati WHERE completo = 1").fetchall()
        if allegati and con_file:
            mancanti = [r["nome"] for r in allegati if not os.path.isfile(os.path.join(lavoro, "allegati", r["file"]))
                        or os.path.getsize(os.path.join(lavoro, "allegati", r["file"])) != r["dimensione"]]
            print(f"Allegati: {len(allegati) - len(mancanti)} di {len(allegati)} presenti e della dimensione giusta")
            if mancanti:
                problemi.append(f"{len(mancanti)} allegati mancanti o incompleti: {', '.join(mancanti[:5])}")
        elif allegati:
            print(f"Allegati: {len(allegati)} nel database; i file non sono in questa copia (stanno in dati/allegati)")
        c.close()
    finally:
        shutil.rmtree(lavoro, ignore_errors=True)
    if problemi:
        raise SystemExit("KO: " + "; ".join(problemi))
    print("\nPROVA DI RIPRISTINO SUPERATA: questa copia si può rimettere al posto dei dati")


if __name__ == "__main__":
    main()
