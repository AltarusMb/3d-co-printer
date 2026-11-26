"""Avvia l'app per le prove "da telefono".

  python tests/avvia_e2e.py [percorso_db]            per e2e_telefono.js, su 127.0.0.1:8799
      Database nuovo con il gruppo di prova: Anna (amministratrice) e Bruno (ospita la stampante) con
      password "prova-<nome>", Carla senza accesso (lo crea la prova dall'app).
  python tests/avvia_e2e.py --vuoto [percorso_db]    per e2e_gruppi.js, su 127.0.0.1:8798
      Database vuoto, come un'app appena installata: il gruppo lo crea la prova dal primo avvio guidato,
      con il codice "prova-avvio".
Il database sta nella home, fuori da OneDrive. Uso: dalla cartella backend.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import uvicorn  # noqa: E402

from app.auth import hash_password  # noqa: E402
from app.main import crea_app  # noqa: E402

argomenti = [a for a in sys.argv[1:] if a != "--vuoto"]
vuoto = "--vuoto" in sys.argv[1:]
percorso = argomenti[0] if argomenti else os.path.join(os.path.expanduser("~"), "stampante-e2e-vuoto.db" if vuoto else "stampante-e2e.db")
for f in (percorso, percorso + "-wal", percorso + "-shm", percorso + "-journal"):
    if os.path.exists(f):
        os.remove(f)
os.environ.pop("STAMPANTE_BACKUP", None)
if vuoto:
    os.environ["STAMPANTE_SOCI"] = ""
    os.environ["STAMPANTE_CODICE_AVVIO"] = "prova-avvio"
    os.environ["STAMPANTE_ASPETTO"] = os.path.join(os.path.dirname(percorso), "stampante-e2e-vuoto-aspetto")
else:
    os.environ.setdefault("STAMPANTE_SOCI", "Anna:#2F5DA8:admin,Bruno:#8A4FBF:ospite,Carla:#13838F")   # il gruppo di prova
app = crea_app(percorso, cookie_secure=False)
if not vuoto:
    for nome in ("Anna", "Bruno"):
        app.state.conn.execute("UPDATE persone SET pw_hash = ? WHERE nome = ?", (hash_password("prova-" + nome), nome))
    app.state.conn.commit()
uvicorn.run(app, host="127.0.0.1", port=8798 if vuoto else 8799, log_level="warning")
