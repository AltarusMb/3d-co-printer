"""FACOLTATIVO: di norma ognuno crea il proprio accesso dall'app ("Crea il tuo accesso").
Questo script serve solo se si vuole assegnare una password da riga di comando.

Uso:
  python crea_utenti.py                 password casuale a ogni socio che non ha ancora un accesso
  python crea_utenti.py --reset <nome>  nuova password casuale per quel socio (password dimenticata)

I soci sono quelli già presenti nel database (al primo avvio li crea la variabile STAMPANTE_SOCI).
Le password vengono stampate UNA volta sola: annotale o consegnale subito.
"""
import secrets
import sys

from app.auth import hash_password
from app.db import connetti, registra

conn = connetti()
soci = conn.execute("SELECT nome, pw_hash FROM persone ORDER BY rowid").fetchall()
if not soci:
    sys.exit("Nel database non ci sono soci: avvia l'app una volta con STAMPANTE_SOCI (vedi INSTALLAZIONE_NAS.md)")

if len(sys.argv) == 3 and sys.argv[1] == "--reset":
    nome = sys.argv[2]
    if nome not in [r["nome"] for r in soci]:
        sys.exit(f"'{nome}' non esiste. Nomi validi: " + ", ".join(r["nome"] for r in soci))
    pw = secrets.token_urlsafe(9)
    conn.execute("UPDATE persone SET pw_hash = ? WHERE nome = ?", (hash_password(pw), nome))
    conn.execute("DELETE FROM sessioni WHERE nome = ?", (nome,))   # esce da tutti i dispositivi
    registra(conn, "sistema", "password reimpostata", {"nome": nome})
    conn.commit()
    print(f"{nome}: nuova password {pw}")
    sys.exit(0)

for r in soci:
    if r["pw_hash"]:
        print(f"{r['nome']}: ha già un accesso, lasciato com'è")
        continue
    pw = secrets.token_urlsafe(9)
    conn.execute("UPDATE persone SET pw_hash = ? WHERE nome = ?", (hash_password(pw), r["nome"]))
    registra(conn, "sistema", "accesso creato da riga di comando", {"nome": r["nome"]})
    print(f"{r['nome']}: password iniziale {pw}")
conn.commit()
