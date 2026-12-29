"""Usato da prova_ritorno.py: apre un database con il codice di UNA versione dell'app e ne stampa lo stato.

Uso:  python _guida_ritorno.py <cartella backend di quella versione> <database> <fase>
Fasi: popola (dati di partenza) · nuove (usa le funzioni dell'ultima versione) · stato (JSON con saldi e conteggi).
Usa solo API che esistono da tempo, così lo stesso file guida sia la versione nuova sia la precedente.
"""
import json
import os
import sys
from datetime import date, datetime, timedelta

backend, db, fase = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, backend)
os.environ.pop("STAMPANTE_BACKUP", None)
os.environ.pop("STAMPANTE_MOTORE", None)
# gruppo di prova per un database nuovo (le versioni fino alla 0.9.4 avevano gli stessi nomi nel codice)
os.environ.setdefault("STAMPANTE_SOCI", "Anna:#2F5DA8:admin,Bruno:#8A4FBF:ospite,Carla:#13838F")

from fastapi.testclient import TestClient  # noqa: E402

from app import __version__  # noqa: E402
from app.auth import hash_password  # noqa: E402
from app.main import crea_app  # noqa: E402

app = crea_app(db, cookie_secure=False, cartella_allegati=os.path.join(os.path.dirname(db), "allegati"))
conn = app.state.conn
PW = "prova-di-ritorno"
nomi = [r["nome"] for r in conn.execute("SELECT nome FROM persone ORDER BY rowid")]
admin = conn.execute("SELECT nome FROM persone WHERE admin = 1").fetchone()["nome"]
conn.execute("UPDATE persone SET pw_hash = ?", (hash_password(PW),))     # è una copia: password di prova per tutti
conn.commit()


def cliente(nome):
    cl = TestClient(app)
    r = cl.post("/api/login", json={"nome": nome, "password": PW})
    assert r.status_code == 200, (nome, r.status_code, r.text)
    return cl


def ok(r, atteso=(200, 201)):
    assert r.status_code in atteso, (r.request.method, str(r.request.url), r.status_code, r.text[:300])
    return r.json()


c = {n: cliente(n) for n in nomi}
altri = [n for n in nomi if n != admin]

if fase == "popola":
    a, b = altri[0], altri[1]
    bob = ok(c[a].post("/api/bobine", json={"materiale": "PLA", "marca": "Bambu Lab", "colore_nome": "Nero", "prezzo": "22,50".replace(",", "."),
                                           "grammi": 1000, "spool": {"modo": "nuovo", "nuovo": {"marca": "Bambu Lab"}}}))["id"]
    tutti = ok(c[admin].post("/api/bobine", json={"materiale": "PETG", "marca": "Sunlu", "colore_nome": "Bianco", "prezzo": "18", "pagata_da": "Tutti"}))["id"]
    ok(c[b].post("/api/stampe", json={"consumi": [{"bobina_id": bob, "grammi": "120.5"}], "ore": "3.5", "descrizione": "Staffa"}))
    ok(c[a].post("/api/stampe", json={"consumi": [{"bobina_id": tutti, "grammi": "80"}], "ore": "2", "descrizione": "Vaso", "comune": True}))
    ok(c[admin].post("/api/stampe", json={"consumi": [{"bobina_id": tutti, "grammi": "40"}], "ore": "1", "descrizione": "Bozza", "bozza": True}))
    ok(c[admin].post("/api/spese", json={"importo": "30", "descrizione": "Ugello"}))
    ok(c[b].post("/api/pagamenti", json={"controparte": a, "importo": "5", "verso": "dato"}))
    ok(c[a].post("/api/pagamenti", json={"controparte": admin, "importo": "3", "verso": "ricevuto"}))
    domani = datetime.now().replace(hour=10, minute=0, second=0, microsecond=0) + timedelta(days=1)
    ok(c[b].post("/api/prenotazioni", json={"inizio": domani.isoformat(timespec="minutes"), "fine": (domani + timedelta(hours=4)).isoformat(timespec="minutes"),
                                            "descrizione": "Scatola", "materiali": [{"bobina_id": bob, "grammi": "200"}]}))
    ok(c[admin].put("/api/regole", json={"prezzo_kwh": "0.32", "valide_dal": date.today().isoformat()}))

elif fase == "nuove":
    # funzioni nate con l'ultima versione: devono lasciare un database che la precedente sa ancora leggere
    a = altri[0]
    pag = [p for p in ok(c[admin].get("/api/pagamenti")) if p["confermato"]]
    if pag:
        ok(c[admin].post(f"/api/pagamenti/{pag[0]['id']}/annulla"))
    ieri = datetime.now() - timedelta(days=1, hours=3)
    conn.execute("INSERT INTO prenotazioni(id, chi, inizio, fine, descrizione) VALUES ('pr-ritorno', ?, ?, ?, 'Passata')",
                 (a, ieri.isoformat(timespec="minutes"), (ieri + timedelta(hours=2)).isoformat(timespec="minutes")))
    conn.commit()
    assert [p["id"] for p in ok(c[a].get("/api/riepilogo"))["da_registrare"]] == ["pr-ritorno"]
    ok(c[a].post("/api/prenotazioni/pr-ritorno/non-stampata"))
    attive = [x for x in ok(c[a].get("/api/bobine"))["bobine"]]
    ok(c[a].post("/api/stampe", json={"consumi": [{"bobina_id": attive[0]["id"], "grammi": "15"}], "ore": "0.5", "descrizione": "Dopo l'aggiornamento"}))
    ok(c[admin].post("/api/spese", json={"importo": "12", "descrizione": "Colla", "ripartizione": "uguale"}))
    # 0.10.0: aspetto scelto dall'amministratore e regole cambiate dall'app
    ok(c[admin].put("/api/aspetto", json={"marchio": "Prova di ritorno", "valuta": "€"}))
    r = c[admin].put("/api/aspetto/copertina", content=b"\xff\xd8\xff\xe0" + b"x" * 500)
    assert r.status_code == 200, r.text
    ok(c[admin].put("/api/regole", json={"soglia_pareggio": "25", "valide_dal": date.today().isoformat()}))
    # 0.11.0: posizioni configurabili; una bobina in un posto vecchio rinominato resta visibile alla versione precedente
    pos = ok(c[admin].get("/api/posizioni"))
    primo = pos["slot"][0]["id"]
    ok(c[admin].post("/api/posti", json={"nome": "Rullo"}))
    ok(c[admin].put(f"/api/posti/{primo}", json={"nome": "Sinistra"}))
    caricabile = next(x for x in ok(c[admin].get("/api/bobine"))["bobine"] if x["caricabile"])
    ok(c[pos["gestore"]].put(f"/api/posizioni/{primo}", json={"materiale_id": caricabile["id"]}))
    # 1.2.0: secondo AMS e una posizione smontata (la versione precedente la mostra ancora, ma si apre)
    ok(c[admin].post("/api/posti/ams"))
    est = next(x for x in ok(c[admin].get("/api/posizioni"))["slot"] if x["slot"] != "Sinistra" and x["materiale"] is None)
    ok(c[admin].post(f"/api/posti/{est['id']}/montato", json={"montato": False}))
    # 1.3.0: divisa tra due soci. In bozza: una definitiva cambierebbe i saldi, perché la versione precedente non
    # conosce la colonna `soci` e la mette tutta a carico di `chi` (limite noto, SVILUPPO.md §8)
    ok(c[a].post("/api/stampe", json={"consumi": [{"bobina_id": attive[0]["id"], "grammi": "10"}], "ore": "1", "descrizione": "In due",
                                      "soci": [a, admin], "bozza": True}))

# stato: tutte le pagine principali devono rispondere, con qualunque socio
for n in nomi:
    for percorso in ("/api/riepilogo", "/api/bobine?archiviate=true", "/api/spool", "/api/posizioni", "/api/stampe?limite=1000", "/api/bozze",
                     "/api/spese", "/api/pagamenti", "/api/acquisti", "/api/prenotazioni", "/api/statistiche", "/api/regole", "/api/registro",
                     "/api/orari-vietati"):
        ok(c[n].get(percorso))
conti = ok(c[admin].get("/api/conti"))
assert sum(round(float(v) * 100) for v in conti["saldi"].values()) == 0, conti["saldi"]
stato = {
    "versione": __version__,
    "schema": conn.execute("PRAGMA user_version").fetchone()[0],
    "integrita": conn.execute("PRAGMA integrity_check").fetchone()[0],
    "saldi": conti["saldi"],
    "pareggio": conti["pareggio"],
    "stampe": len(ok(c[admin].get("/api/stampe?limite=1000"))),
    "bobine": len(ok(c[admin].get("/api/bobine?archiviate=true"))["bobine"]),
    "spese": len(ok(c[admin].get("/api/spese"))),
    "prenotazioni": conn.execute("SELECT count(*) FROM prenotazioni").fetchone()[0],
}
conn.close()
print("STATO " + json.dumps(stato, ensure_ascii=False, sort_keys=True))
