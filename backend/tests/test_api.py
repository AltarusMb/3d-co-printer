"""Test delle API. Avvio (dalla cartella backend): python -m unittest -v"""
import os
import unittest
from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.main import crea_app
from conti_stampante import euro

# Il gruppo di prova: tre soci, il primo amministratore, il secondo ospita la stampante (0.10.0: nel codice
# dell'app non c'è più nessun nome; un database nuovo si prepara con STAMPANTE_SOCI).
SOCI_DI_PROVA = "Anna:#2F5DA8:admin,Bruno:#8A4FBF:ospite,Carla:#13838F"
os.environ["STAMPANTE_SOCI"] = SOCI_DI_PROVA
PW = {"Anna": "pw-anna", "Bruno": "pw-bruno", "Carla": "pw-carla"}


class Base(unittest.TestCase):
    def setUp(self):
        self.app = crea_app(":memory:", cookie_secure=False)
        conn = self.app.state.conn
        for nome, col, adm in (("Anna", "#2F5DA8", 1), ("Bruno", "#B4531C", 0), ("Carla", "#1F6F5C", 0)):
            conn.execute("UPDATE persone SET pw_hash = ? WHERE nome = ?", (hash_password(PW[nome]), nome))
        conn.commit()
        self.c = {n: self._login(n) for n in PW}

    def _login(self, nome):
        cl = TestClient(self.app)
        r = cl.post("/api/login", json={"nome": nome, "password": PW[nome]})
        self.assertEqual(r.status_code, 200, r.text)
        return cl

    def bobina(self, chi="Bruno", **kw):
        dati = {"materiale": "PETG", "marca": "Bambu Lab", "colore_nome": "Nero", "prezzo": "28", "grammi": 1000, "comune": True}
        dati.update(kw)
        r = self.c[chi].post("/api/bobine", json=dati)
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()["id"]


class TestAccesso(Base):
    def test_senza_login_401(self):
        self.assertEqual(TestClient(self.app).get("/api/riepilogo").status_code, 401)

    def test_password_errata(self):
        r = TestClient(self.app).post("/api/login", json={"nome": "Carla", "password": "no"})
        self.assertEqual(r.status_code, 401)

    def test_me(self):
        self.assertEqual(self.c["Carla"].get("/api/me").json()["nome"], "Carla")

    def test_logout(self):
        cl = self.c["Carla"]
        cl.post("/api/logout")
        self.assertEqual(cl.get("/api/me").status_code, 401)


    def test_cambio_password(self):
        cl = self.c["Carla"]
        self.assertEqual(cl.post("/api/password", json={"vecchia": "no", "nuova": "nuova-password-1"}).status_code, 403)
        self.assertEqual(cl.post("/api/password", json={"vecchia": "pw-carla", "nuova": "corta"}).status_code, 422)
        self.assertEqual(cl.post("/api/password", json={"vecchia": "pw-carla", "nuova": "nuova-password-1"}).status_code, 200)
        r = TestClient(self.app).post("/api/login", json={"nome": "carla", "password": "nuova-password-1"})
        self.assertEqual(r.status_code, 200)

    def test_interfaccia_servita(self):
        r = TestClient(self.app).get("/")
        self.assertEqual(r.status_code, 200)

    def test_icone_collegate(self):
        """Pagina, manifest e service worker usano le stesse icone, con lo stesso ?v= (le icone restano in cache 7 giorni)."""
        import re
        cl = TestClient(self.app)
        manifest = cl.get("/manifest.webmanifest").json()
        self.assertEqual((manifest["name"], manifest["short_name"]), ("Spoolcrew", "Spoolcrew"))
        self.assertEqual([i["purpose"] for i in manifest["icons"]], ["any", "any", "maskable"])
        nella_pagina = re.findall(r'"(/icone/[^"]+)"', cl.get("/").text)
        self.assertEqual(len(nella_pagina), 3)
        indirizzi = nella_pagina + [i["src"] for i in manifest["icons"]] + re.findall(r'"(/icone/[^"]+)"', cl.get("/sw.js").text)
        for indirizzo in indirizzi:
            r = cl.get(indirizzo)
            self.assertEqual(r.status_code, 200, indirizzo)
            self.assertTrue(r.headers["content-type"].startswith("image/"), indirizzo)
        self.assertEqual(len({i.partition("?v=")[2] for i in indirizzi}), 1, indirizzi)
        self.assertNotIn("", {i.partition("?v=")[2] for i in indirizzi})


    def test_backup(self):
        import os, tempfile
        from app.db import backup
        with tempfile.TemporaryDirectory() as d:
            nome = backup(self.app.state.conn, d)
            self.assertTrue(os.path.getsize(nome) > 0)


class TestRegistrazioneEVersione(unittest.TestCase):
    def setUp(self):
        self.app = crea_app(":memory:", cookie_secure=False)

    def test_primo_accesso_dall_app(self):
        cl = TestClient(self.app)
        self.assertEqual(cl.get("/api/registrazione").json()["nomi_liberi"], ["Anna", "Bruno", "Carla"])
        # finché non crea l'accesso non si entra, nemmeno con password vuota
        self.assertEqual(cl.post("/api/login", json={"nome": "Bruno", "password": ""}).status_code, 401)
        r = cl.post("/api/registrazione", json={"nome": "Bruno", "password": "password-bruno"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(cl.get("/api/me").json()["nome"], "Bruno")
        self.assertEqual(TestClient(self.app).get("/api/registrazione").json()["nomi_liberi"], ["Anna", "Carla"])
        # nessuno può "rubare" un accesso già creato
        r = TestClient(self.app).post("/api/registrazione", json={"nome": "Bruno", "password": "altra-password"})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(TestClient(self.app).post("/api/registrazione", json={"nome": "Luca", "password": "password-luca"}).status_code, 422)

    def test_reimposta_solo_admin(self):
        m, a = TestClient(self.app), TestClient(self.app)
        m.post("/api/registrazione", json={"nome": "Anna", "password": "password-anna"})
        a.post("/api/registrazione", json={"nome": "Carla", "password": "password-carla"})
        self.assertEqual(a.post("/api/persone/Anna/reimposta").status_code, 403)
        r = m.post("/api/persone/Carla/reimposta")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(a.get("/api/me").status_code, 401)            # sessione chiusa
        # 0.10.1: l'accesso si ricrea solo dal link d'invito che l'amministratore manda (non più scegliendo il nome)
        nuovo = TestClient(self.app)
        self.assertNotIn("Carla", nuovo.get("/api/registrazione").json()["nomi_liberi"])
        self.assertEqual(nuovo.post("/api/registrazione", json={"nome": "Carla", "password": "password-carla-2"}).status_code, 403)
        self.assertEqual(nuovo.get(f"/api/invito/{r.json()['invito']}").json(), {"nome": "Carla"})
        self.assertEqual(nuovo.post("/api/registrazione", json={"nome": "Carla", "password": "password-carla-2", "codice": r.json()["invito"]}).status_code, 200)
        self.assertEqual(nuovo.get("/api/me").json()["nome"], "Carla")
        self.assertEqual(TestClient(self.app).get(f"/api/invito/{r.json()['invito']}").status_code, 404)   # usa e getta

    def test_versione_allineata_e_cache(self):
        import os, re
        from app import __version__
        web = os.path.join(os.path.dirname(__file__), "..", "web")
        with open(os.path.join(web, "js", "avvio.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertEqual(re.search(r'const VERSIONE_APP = "([^"]+)"', js).group(1), __version__,
                         "VERSIONE_APP in web/js/avvio.js va aggiornata insieme a __version__")
        cl = TestClient(self.app)
        r = cl.get("/")
        self.assertIn("no-cache", r.headers["cache-control"])
        # la pagina carica TUTTI i file di web/js (0.9.4: l'interfaccia è divisa per area), ognuno con la versione,
        # con base.js per primo e avvio.js per ultimo
        caricati = re.findall(r'<script src="/js/([a-z]+)\.js\?v=([^"]+)"></script>', r.text)
        self.assertEqual(sorted(n for n, _ in caricati), sorted(f[:-3] for f in os.listdir(os.path.join(web, "js")) if f.endswith(".js")))
        self.assertEqual({v for _, v in caricati}, {__version__})
        self.assertEqual((caricati[0][0], caricati[-1][0]), ("base", "avvio"))
        for nome, _ in caricati:
            self.assertIn("no-cache", cl.get(f"/js/{nome}.js?v={__version__}").headers["cache-control"])
        self.assertEqual(cl.get("/api/versione").headers["cache-control"], "no-store")

    def test_lingue(self):
        """1.5.0: ogni testo segnato con T`…` (e gli errori del server già tradotti) ha la sua traduzione; niente testi fuori
        da T`…` nei file già completi. Per vedere l'elenco: python tests/testi_lingue.py"""
        from tests import testi_lingue
        mancanti, sbagliati, inutili, nudi = testi_lingue.controlla("en")
        self.assertEqual(mancanti, {}, "senza traduzione inglese")
        self.assertEqual(sbagliati, [], "la traduzione usa un valore {n} che la frase italiana non ha")
        self.assertEqual(inutili, [], "traduzioni di frasi che non esistono più")
        self.assertEqual(nudi, {}, "testi visibili fuori da T`…`")
        r = TestClient(self.app).get("/lingue/en.js")
        self.assertEqual(r.status_code, 200)
        self.assertIn("no-cache", r.headers["cache-control"])

    def test_novita_in_inglese(self):
        import os
        from app import __version__
        with open(os.path.join(os.path.dirname(__file__), "..", "web", "lingue", "novita.en.md"), encoding="utf-8") as f:
            self.assertIn(f"## {__version__} ", f.read(), "le novità di questa versione vanno scritte anche in web/lingue/novita.en.md")

    def test_lettore_3d(self):
        """1.4.0: il Web Worker del visualizzatore sta in web/lavoro/ (non lo carica index.html) e la regola di sicurezza lo ammette."""
        import os
        from app import __version__
        web = os.path.join(os.path.dirname(__file__), "..", "web")
        with open(os.path.join(web, "js", "visualizzatore.js"), encoding="utf-8") as f:
            self.assertIn('new Worker("/lavoro/lettore.js?v=" + encodeURIComponent(VERSIONE_APP))', f.read())
        r = TestClient(self.app).get(f"/lavoro/lettore.js?v={__version__}")
        self.assertEqual(r.status_code, 200)
        self.assertIn("javascript", r.headers["content-type"])
        self.assertIn("no-cache", r.headers["cache-control"])
        self.assertIn("worker-src 'self'", r.headers["content-security-policy"])

    def test_versione_e_changelog(self):
        from app import __version__
        cl = TestClient(self.app)
        self.assertEqual(cl.get("/api/versione").json()["versione"], __version__)
        testo = cl.get("/api/changelog").json()["testo"]
        self.assertIn(__version__, testo)


class TestStampeEConti(Base):
    def test_esempio_documento(self):
        petg = self.bobina()
        r = self.c["Anna"].post("/api/stampe/anteprima",
                                    json={"consumi": [{"bobina_id": petg, "grammi": 65}], "ore": 2})
        self.assertEqual(r.json()["totale"], "2.03")
        r = self.c["Anna"].post("/api/stampe", json={"consumi": [{"bobina_id": petg, "grammi": 65}],
                                                         "ore": 2, "descrizione": "Staffa"})
        self.assertEqual(r.status_code, 201)
        s = self.c["Carla"].get("/api/conti").json()["saldi"]
        self.assertEqual(s, {"Anna": "-2.03", "Bruno": "2.03", "Carla": "0.00"})

    def test_ciclo_pareggio_con_conferma(self):
        petg = self.bobina()
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": petg, "grammi": 500}], "ore": 10})
        rie = self.c["Carla"].get("/api/riepilogo").json()
        self.assertEqual(rie["mio_saldo"], "-15.05")          # 14,00 + 1,05 di corrente
        self.assertEqual(rie["pareggio"], [{"da": "Carla", "a": "Bruno", "importo": "15.05"}])
        p = self.c["Carla"].post("/api/pagamenti", json={"controparte": "Bruno", "importo": "15.05",
                                                          "verso": "dato"}).json()
        self.assertFalse(p["confermato"])
        self.assertEqual(self.c["Carla"].get("/api/riepilogo").json()["mio_saldo"], "-15.05")
        # solo Bruno può confermare
        self.assertEqual(self.c["Carla"].post(f"/api/pagamenti/{p['id']}/conferma").status_code, 403)
        self.assertEqual(self.c["Bruno"].post(f"/api/pagamenti/{p['id']}/conferma").status_code, 200)
        self.assertEqual(self.c["Carla"].get("/api/riepilogo").json()["mio_saldo"], "0.00")

    def test_ricevuto_e_gia_confermato(self):
        p = self.c["Bruno"].post("/api/pagamenti", json={"controparte": "Carla", "importo": "5",
                                                          "verso": "ricevuto"}).json()
        self.assertTrue(p["confermato"])

    def test_bobina_archiviata_non_usabile(self):
        b = self.bobina()
        self.c["Bruno"].post(f"/api/bobine/{b}/esaurita", json={"conferma": True})
        r = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 5}], "ore": 1})
        self.assertEqual(r.status_code, 422)

    def test_elimina_solo_chi_registra(self):
        b = self.bobina()
        sid = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 5}],
                                                         "ore": 1}).json()["id"]
        self.assertEqual(self.c["Bruno"].delete(f"/api/stampe/{sid}").status_code, 403)
        self.assertEqual(self.c["Carla"].delete(f"/api/stampe/{sid}").status_code, 200)

    def test_magazzino(self):
        b = self.bobina()
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 800}], "ore": 1})
        dati = self.c["Carla"].get("/api/bobine").json()
        self.assertEqual(dati["bobine"][0]["grammi_rimasti"], "200")
        self.assertTrue(dati["bobine"][0]["quasi_finita"])
        self.assertEqual(dati["valore_magazzino_comune"], "5.60")

    def test_ultime_stampe_in_home_le_piu_recenti(self):
        """Con più di 5 stampe nello stesso giorno, in Home deve comparire l'ultima registrata."""
        b = self.bobina()
        for i in range(6):
            self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 1}], "ore": 1,
                                                       "descrizione": f"Stampa {i}", "data": "2026-11-13"})
        titoli = [s["descrizione"] for s in self.c["Carla"].get("/api/riepilogo").json()["ultime_stampe"]]
        self.assertEqual(titoli, ["Stampa 5", "Stampa 4", "Stampa 3", "Stampa 2", "Stampa 1"])
        # una stampa con l'ora di inizio dello stesso giorno viene prima di quelle senza ora
        self.c["Bruno"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 1}], "ore": 1,
                                                   "descrizione": "Con ora", "data": "2026-11-13", "ora_inizio": "08:00"})
        self.assertEqual(self.c["Carla"].get("/api/riepilogo").json()["ultime_stampe"][0]["descrizione"], "Con ora")
        # una stampa di un giorno successivo va in cima
        self.c["Bruno"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 1}], "ore": 1,
                                                   "descrizione": "Del 14", "data": "2026-11-14"})
        self.assertEqual(self.c["Carla"].get("/api/riepilogo").json()["ultime_stampe"][0]["descrizione"], "Del 14")

    def test_chi_ha_comprato_cosa(self):
        """Filamenti a consumo: l'acquisto è un anticipo che torna con l'uso; spese comuni divise."""
        b1, b2 = self.bobina(colore_nome="Nero"), self.bobina(colore_nome="Bianco")           # Bruno, 28 € l'una
        self.bobina(colore_nome="ABS", comune=False)                                          # personale
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b1, "grammi": 500}], "ore": 1})
        self.c["Bruno"].post("/api/stampe", json={"consumi": [{"bobina_id": b2, "grammi": 100}], "ore": 1})   # sua: non si rimborsa
        self.c["Bruno"].post("/api/spese", json={"importo": "8,99".replace(",", "."), "descrizione": "Gel di silice", "ripartizione": "uguale"})
        a = self.c["Carla"].get("/api/acquisti").json()
        self.assertEqual(a["regola_bobine_comuni"], "a_consumo")
        m = next(p for p in a["persone"] if p["nome"] == "Bruno")
        self.assertEqual((len(m["bobine_comuni"]), m["totale_bobine_comuni"]), (2, "56.00"))
        self.assertEqual((len(m["bobine_personali"]), m["totale_bobine_personali"]), (1, "28.00"))
        self.assertEqual(m["rimborsato_filamento"], "14.00")             # 500 g usati da Carla
        self.assertEqual(m["rimasto_bobine_comuni"], "39.20")            # 14,00 + 25,20 ancora in magazzino
        self.assertEqual((m["totale_spese"], m["spese"][0]["ripartizione"]), ("8.99", "uguale"))
        self.assertEqual(next(p for p in a["persone"] if p["nome"] == "Carla")["bobine_comuni"], [])

    def test_spesa_in_base_all_uso(self):
        b = self.bobina(chi="Anna", comune=False, materiale="ASA")
        self.c["Anna"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 1}], "ore": 3})
        self.c["Bruno"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 1}], "ore": 1})
        self.c["Bruno"].post("/api/spese", json={"importo": "20", "descrizione": "Ugello"})
        per = self.c["Bruno"].get("/api/conti").json()["per_causale"]
        self.assertEqual(per["spesa"], "15.00")   # 20 × 3/4 a carico di Anna


class TestModificaBobina(Base):
    def test_dove_chiunque_prezzo_solo_proprietario(self):
        b = self.bobina(chi="Bruno")
        self.assertEqual(self.c["Carla"].put(f"/api/bobine/{b}", json={"dove": "Box asciutto"}).status_code, 200)
        self.assertEqual(self.c["Carla"].put(f"/api/bobine/{b}", json={"prezzo": "10"}).status_code, 403)
        self.assertEqual(self.c["Bruno"].put(f"/api/bobine/{b}", json={"prezzo": "30"}).status_code, 200)
        self.assertEqual(self.c["Anna"].put(f"/api/bobine/{b}", json={"prezzo": "29"}).status_code, 200)   # admin
        dati = self.c["Carla"].get("/api/bobine").json()["bobine"][0]
        self.assertEqual((dati["dove"], dati["prezzo"]), ("Box asciutto", "29"))
        reg = [r for r in self.c["Carla"].get("/api/registro").json() if r["azione"] == "bobina modificata"]
        self.assertEqual(len(reg), 3)

    def test_grammi_non_sotto_il_consumato(self):
        b = self.bobina()
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 600}], "ore": 1})
        self.assertEqual(self.c["Bruno"].put(f"/api/bobine/{b}", json={"grammi": 500}).status_code, 422)

    def test_ripristina_bobina(self):
        b = self.bobina()
        self.c["Bruno"].post(f"/api/bobine/{b}/esaurita", json={"conferma": True})
        self.assertEqual(self.c["Bruno"].get("/api/bobine").json()["bobine"], [])
        self.assertEqual(self.c["Carla"].post(f"/api/bobine/{b}/ripristina").status_code, 403)   # né sua, né gestore, né admin
        self.assertEqual(self.c["Bruno"].post(f"/api/bobine/{b}/ripristina").status_code, 200)
        self.assertEqual(len(self.c["Bruno"].get("/api/bobine").json()["bobine"]), 1)


class TestPrenotazioniERegole(Base):
    def test_sovrapposizione(self):
        a = {"inizio": "2026-11-10T18:00", "fine": "2026-11-10T23:00", "descrizione": "Casco"}
        r = self.c["Bruno"].post("/api/prenotazioni", json=a)
        self.assertEqual(r.status_code, 201)
        self.assertTrue(r.json()["obbligatoria"])
        b = {"inizio": "2026-11-10T22:00", "fine": "2026-11-11T01:00"}
        self.assertEqual(self.c["Carla"].post("/api/prenotazioni", json=b).status_code, 409)
        c = {"inizio": "2026-11-10T23:00", "fine": "2026-11-11T01:00"}
        r = self.c["Carla"].post("/api/prenotazioni", json=c)
        self.assertEqual(r.status_code, 201)
        self.assertFalse(r.json()["obbligatoria"])

    def test_cambio_tariffa_non_riscrive_il_passato(self):
        petg = self.bobina()
        # stampa del 1° novembre con la tariffa iniziale (0,30 €/kWh)
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": petg, "grammi": 1}], "ore": 10, "data": "2026-11-01"})
        r = self.c["Anna"].put("/api/regole", json={"prezzo_kwh": "0.20", "valide_dal": "2026-11-05"})
        self.assertEqual(r.status_code, 200, r.text)
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": petg, "grammi": 1}], "ore": 10, "data": "2026-11-06"})
        corr = self.c["Carla"].get("/api/conti").json()["per_causale"]["corrente"]
        self.assertEqual(corr, "1.75")          # 10 h × 0,35 × 0,30 = 1,05  +  10 h × 0,35 × 0,20 = 0,70
        stampe = self.c["Carla"].get("/api/stampe").json()
        self.assertEqual(sorted(x["costo"]["corrente"] for x in stampe), ["0.70", "1.05"])
        self.assertEqual(len(self.c["Carla"].get("/api/regole").json()["storico"]), 2)

    def test_consumo_stimato_e_misurato(self):
        m = self.c["Anna"]
        r = m.get("/api/regole").json()["consumo"]
        self.assertEqual((r["stimato_w"], r["fonte"]), (350, "stimato"))
        # misura inserita ma si continua a usare la stima
        m.put("/api/regole", json={"consumo_stimato_w": 350, "consumo_misurato_w": 280, "misurato_il": "2026-11-10", "fonte_consumo": "stimato"})
        self.assertEqual(m.get("/api/regole").json()["consumo_kw"], "0.350")
        # si passa alla misura reale
        m.put("/api/regole", json={"consumo_stimato_w": 350, "consumo_misurato_w": 280, "fonte_consumo": "misurato"})
        r = m.get("/api/regole").json()
        self.assertEqual((r["consumo_kw"], r["consumo"]["misurato_w"], r["consumo"]["fonte"]), ("0.280", 280, "misurato"))
        # "misurato" senza misura: rifiutato
        self.assertEqual(m.put("/api/regole", json={"consumo_misurato_w": None, "fonte_consumo": "misurato"}).status_code, 422)

    def test_regole_ospite_valido(self):
        self.assertEqual(self.c["Anna"].put("/api/regole", json={"ospite": "Luca"}).status_code, 422)

    def test_regole_solo_admin(self):
        self.assertEqual(self.c["Carla"].put("/api/regole", json={"prezzo_kwh": "0.25"}).status_code, 403)
        r = self.c["Anna"].put("/api/regole", json={"prezzo_kwh": "0.25"})
        self.assertEqual(r.json()["prezzo_kwh"], "0.25")
        self.assertEqual(self.c["Carla"].get("/api/regole").json()["ospite"], "Bruno")

    def test_registro(self):
        self.bobina()
        azioni = [r["azione"] for r in self.c["Carla"].get("/api/registro").json()]
        self.assertIn("nuova bobina", azioni)


class TestMagazzino(Base):
    """Criteri di accettazione della specifica Magazzino (§10). Gestore = Bruno."""

    def spool(self, chi="Bruno", **kw):
        r = self.c[chi].post("/api/spool", json={"marca": "Bambu Lab", **kw})
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()["id"]

    def carica(self, slot, bid, chi="Bruno", **kw):
        return self.c[chi].put(f"/api/posizioni/{slot}", json={"materiale_id": bid, **kw})

    def bob(self, bid, chi="Carla"):
        return next(b for b in self.c[chi].get("/api/bobine?archiviate=true").json()["bobine"] if b["id"] == bid)

    def contatori(self):
        return self.c["Carla"].get("/api/spool").json()["contatori"]

    def test_01_ricarica_senza_spool(self):
        b = self.bobina(colore_nome="Rosso")
        d = self.bob(b)
        self.assertIsNone(d["spool"])
        self.assertFalse(d["caricabile"])
        self.assertEqual(d["nome"], "PETG Rosso")
        r = self.carica("A1", b)
        self.assertEqual(r.status_code, 409)
        self.assertIn("non ha uno spool", r.json()["detail"])

    def test_02_spool_separato_e_associazione(self):
        b = self.bobina()
        s = self.spool(chi="Carla")
        self.assertEqual(self.contatori(), {"totali": 1, "occupati": 0, "disponibili": 1, "dismessi": 0})
        r = self.c["Carla"].post(f"/api/bobine/{b}/spool", json={"modo": "esistente", "spool_id": s})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.contatori(), {"totali": 1, "occupati": 1, "disponibili": 0, "dismessi": 0})
        sp = self.c["Carla"].get("/api/spool").json()["spool"][0]
        self.assertEqual((sp["stato"], sp["materiale"]["id"]), ("occupato", b))
        self.assertTrue(self.bob(b)["caricabile"])

    def test_03_nuovo_spool_contestuale(self):
        r = self.c["Bruno"].post("/api/bobine", json={
            "materiale": "PLA", "variante": "Matte", "marca": "Bambu Lab", "colore_nome": "Bianco", "prezzo": "22,5".replace(",", "."),
            "spool": {"modo": "nuovo", "nuovo": {"marca": "Bambu Lab", "riutilizzabile": True}}})
        self.assertEqual(r.status_code, 201, r.text)
        b, s = r.json()["id"], r.json()["spool_id"]
        self.assertTrue(s)
        self.assertEqual(self.bob(b)["spool"]["id"], s)
        self.assertEqual(len(self.c["Carla"].get("/api/spool").json()["spool"]), 1)
        # i due record sono distinti: la creazione è atomica, uno spool sbagliato annulla anche la bobina
        r = self.c["Bruno"].post("/api/bobine", json={"materiale": "PLA", "marca": "X", "colore_nome": "Blu", "prezzo": "10",
                                                      "spool": {"modo": "esistente", "spool_id": s}})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(len(self.c["Carla"].get("/api/bobine").json()["bobine"]), 1)

    def test_04_spool_occupato_rifiutato(self):
        s = self.spool()
        b1, b2 = self.bobina(colore_nome="Nero"), self.bobina(colore_nome="Bianco")
        self.assertEqual(self.c["Bruno"].post(f"/api/bobine/{b1}/spool", json={"modo": "esistente", "spool_id": s}).status_code, 200)
        self.assertEqual(self.c["Bruno"].post(f"/api/bobine/{b2}/spool", json={"modo": "esistente", "spool_id": s}).status_code, 409)
        # cambio ordinario di spool a bobina già montata: rifiutato
        s2 = self.spool()
        self.assertEqual(self.c["Bruno"].post(f"/api/bobine/{b1}/spool", json={"modo": "esistente", "spool_id": s2}).status_code, 409)
        # il vincolo vale anche scrivendo direttamente nel database
        import sqlite3
        with self.assertRaises(sqlite3.IntegrityError):
            self.app.state.conn.execute("INSERT INTO associazioni(materiale_id, spool_id, montato_at, chi) VALUES (?,?,'x','x')", (b2, s))
        with self.assertRaises(sqlite3.IntegrityError):
            self.app.state.conn.execute("INSERT INTO associazioni(materiale_id, spool_id, montato_at, chi) VALUES (?,?,'x','x')", (b1, s2))
        self.app.state.conn.rollback()

    def test_05_zero_grammi_non_libera(self):
        b = self.bobina(grammi=100)
        s = self.spool()
        self.c["Bruno"].post(f"/api/bobine/{b}/spool", json={"modo": "esistente", "spool_id": s})
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 100}], "ore": 1})
        self.assertEqual(self.bob(b)["grammi_rimasti"], "0")
        self.assertEqual(self.contatori()["occupati"], 1)            # a 0 g lo spool resta occupato
        self.assertEqual(self.c["Bruno"].post(f"/api/bobine/{b}/esaurita", json={}).status_code, 422)   # serve la conferma
        self.assertEqual(self.c["Carla"].post(f"/api/bobine/{b}/esaurita", json={"conferma": True}).status_code, 403)
        r = self.c["Bruno"].post(f"/api/bobine/{b}/esaurita", json={"conferma": True})
        self.assertEqual((r.status_code, r.json()["spool_liberato"]), (200, s))
        self.assertEqual(self.contatori(), {"totali": 1, "occupati": 0, "disponibili": 1, "dismessi": 0})
        self.assertEqual(self.bob(b)["stato"], "esaurito")             # resta nello storico
        self.assertEqual(len(self.c["Carla"].get("/api/stampe").json()), 1)

    def test_05b_spool_non_riutilizzabile_dismesso(self):
        r = self.c["Bruno"].post("/api/bobine", json={"materiale": "PLA", "marca": "Sunlu", "colore_nome": "Nero", "prezzo": "15",
                                                      "spool": {"modo": "nuovo", "nuovo": {"marca": "Sunlu", "riutilizzabile": False,
                                                                                            "materiale_costruttivo": "cartone"}}})
        self.c["Bruno"].post(f"/api/bobine/{r.json()['id']}/esaurita", json={"conferma": True})
        self.assertEqual(self.contatori(), {"totali": 0, "occupati": 0, "disponibili": 0, "dismessi": 1})

    def test_06_togli_da_ams_conserva_spool(self):
        b = self.bobina()
        s = self.spool()
        self.c["Bruno"].post(f"/api/bobine/{b}/spool", json={"modo": "esistente", "spool_id": s})
        self.assertEqual(self.carica("A2", b).status_code, 200)
        self.assertEqual(self.bob(b)["slot"], "A2")
        self.assertEqual(self.carica("A2", None).status_code, 200)
        d = self.bob(b)
        self.assertIsNone(d["slot"])
        self.assertEqual(d["spool"]["id"], s)
        # una bobina caricata non perde lo spool nemmeno scrivendo nel database
        self.carica("A3", b)
        import sqlite3
        with self.assertRaises(sqlite3.IntegrityError):
            self.app.state.conn.execute("UPDATE associazioni SET liberato_at = 'x' WHERE materiale_id = ?", (b,))
        self.app.state.conn.rollback()

    def test_07_sostituzione_con_conferma(self):
        nero, bianco = self.bobina(materiale="PLA", colore_nome="Nero"), self.bobina(colore_nome="Bianco")
        for b in (nero, bianco):
            self.c["Bruno"].post(f"/api/bobine/{b}/spool", json={"modo": "nuovo", "nuovo": {"marca": "Bambu Lab"}})
        self.carica("A1", nero)
        v = self.c["Bruno"].get("/api/posizioni").json()["config_versione"]
        r = self.carica("A1", bianco)
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()["detail"], "A1 contiene PLA Nero. Vuoi sostituirlo con PETG Bianco? "
                                             "PLA Nero tornerà in magazzino, mantenendo il suo spool.")
        pos = self.c["Bruno"].get("/api/posizioni").json()
        self.assertEqual((pos["slot"][0]["materiale"]["id"], pos["config_versione"]), (nero, v))   # Annulla: nulla cambia
        r = self.carica("A1", bianco, sostituisci=True)
        self.assertEqual((r.status_code, r.json()["tornata_in_magazzino"]), (200, "PLA Nero"))
        pos = self.c["Bruno"].get("/api/posizioni").json()
        self.assertEqual([p["slot"] for p in pos["slot"]], ["A1", "A2", "A3", "A4", "Esterno"])
        self.assertEqual(pos["slot"][0]["materiale"]["id"], bianco)
        self.assertEqual(pos["config_versione"], v + 1)
        self.assertIsNotNone(self.bob(nero)["spool"])                     # il nero tiene il suo spool
        # spostamento da uno slot all'altro: lo slot di partenza si svuota
        self.carica("Esterno", bianco)
        pos = self.c["Bruno"].get("/api/posizioni").json()["slot"]
        self.assertIsNone(pos[0]["materiale"])
        self.assertEqual(pos[4]["materiale"]["id"], bianco)

    def test_08_solo_gestore(self):
        b = self.bobina()
        self.c["Bruno"].post(f"/api/bobine/{b}/spool", json={"modo": "nuovo", "nuovo": {"marca": "Bambu Lab"}})
        for chi in ("Carla", "Anna"):                                 # anche l'admin (Decisioni D4)
            self.assertEqual(self.carica("A1", b, chi=chi).status_code, 403)
        self.assertFalse(self.c["Carla"].get("/api/posizioni").json()["sono_gestore"])
        self.assertEqual(self.carica("A1", b).status_code, 200)
        # una bobina ancora in stampante la può esaurire solo il gestore
        self.assertEqual(self.c["Anna"].post(f"/api/bobine/{b}/esaurita", json={"conferma": True}).status_code, 403)
        r = self.c["Bruno"].post(f"/api/bobine/{b}/esaurita", json={"conferma": True})
        self.assertEqual(r.json()["slot_liberato"], "A1")
        # cambio di gestore: solo l'admin
        self.assertEqual(self.c["Bruno"].put("/api/gestore", json={"nome": "Carla"}).status_code, 403)
        self.assertEqual(self.c["Anna"].put("/api/gestore", json={"nome": "Carla"}).status_code, 200)
        self.assertTrue(self.c["Carla"].get("/api/posizioni").json()["sono_gestore"])

    def test_13_originale_bambu(self):
        a = self.bobina(originale_bambu=True)
        b = self.bobina(marca="Sunlu", originale_bambu=False)
        self.assertTrue(self.bob(a)["originale_bambu"])
        self.assertFalse(self.bob(b)["originale_bambu"])
        self.c["Carla"].put(f"/api/bobine/{b}", json={"originale_bambu": True, "stato_asciugatura": "da_asciugare"})
        d = self.bob(b)
        self.assertEqual((d["originale_bambu"], d["stato_asciugatura"], d["marca"]), (True, "da_asciugare", "Sunlu"))

    def test_nome_composto_e_famiglia_protetta(self):
        b = self.bobina(chi="Bruno")
        self.assertEqual(self.c["Carla"].put(f"/api/bobine/{b}", json={"materiale": "PLA"}).status_code, 403)
        self.c["Carla"].put(f"/api/bobine/{b}", json={"variante": "Silk", "colore_nome": "Oro"})
        self.assertEqual(self.bob(b)["nome"], "PETG Silk Oro")

    def test_elimina_solo_se_mai_usata(self):
        usata, nuova = self.bobina(colore_nome="A"), self.bobina(colore_nome="B")
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": usata, "grammi": 5}], "ore": 1})
        self.c["Bruno"].post(f"/api/bobine/{nuova}/spool", json={"modo": "nuovo", "nuovo": {"marca": "Bambu Lab"}})
        self.assertEqual(self.c["Bruno"].delete(f"/api/bobine/{usata}").status_code, 409)
        self.assertEqual(self.c["Carla"].delete(f"/api/bobine/{nuova}").status_code, 403)
        self.assertEqual(self.c["Bruno"].delete(f"/api/bobine/{nuova}").status_code, 200)
        self.assertEqual(self.contatori()["disponibili"], 1)             # lo spool torna libero

    def test_admin_elimina_stampe_bobine_spool(self):
        """L'amministratore corregge gli errori: stampe, bobine (anche caricate) e spool."""
        z = self.c["Anna"]
        b = self.bobina(chi="Carla", colore_nome="Prova")
        sid = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 12}], "ore": 1}).json()["id"]
        stampa = self.c["Carla"].get("/api/stampe").json()[0]
        self.assertEqual((stampa["creata_da"], stampa["bobine"][b]["nome"]), ("Carla", "PETG Prova"))
        # bobina usata: neanche l'admin la elimina finché c'è la stampa, ma il messaggio dice cosa fare
        r = z.delete(f"/api/bobine/{b}")
        self.assertEqual(r.status_code, 409)
        self.assertIn("prima elimina quella stampa", r.json()["detail"])
        self.assertEqual(self.c["Bruno"].delete(f"/api/stampe/{sid}").status_code, 403)
        self.assertEqual(z.delete(f"/api/stampe/{sid}").status_code, 200)              # admin elimina la stampa altrui
        self.assertEqual(z.get("/api/conti").json()["saldi"]["Bruno"], "0.00")
        # ora la bobina si elimina, anche se è caricata in stampante (lo slot si svuota)
        self.c["Carla"].post(f"/api/bobine/{b}/spool", json={"modo": "nuovo", "nuovo": {"marca": "Bambu Lab"}})
        self.carica("A3", b)
        self.assertEqual(self.c["Carla"].delete(f"/api/bobine/{b}").status_code, 409)   # il proprietario no: è in stampante
        r = z.delete(f"/api/bobine/{b}")
        self.assertEqual((r.status_code, r.json()["slot_liberato"]), (200, "A3"))
        self.assertIsNone(z.get("/api/posizioni").json()["slot"][2]["materiale"])
        # spool: solo l'admin lo elimina, e non se è occupato
        s = self.c["Carla"].get("/api/spool").json()["spool"][0]["id"]
        self.assertEqual(self.c["Carla"].delete(f"/api/spool/{s}").status_code, 403)
        b2 = self.bobina(colore_nome="Altra")
        self.c["Bruno"].post(f"/api/bobine/{b2}/spool", json={"modo": "esistente", "spool_id": s})
        self.assertEqual(z.delete(f"/api/spool/{s}").status_code, 409)
        self.c["Bruno"].post(f"/api/bobine/{b2}/esaurita", json={"conferma": True})
        self.assertEqual(z.delete(f"/api/spool/{s}").status_code, 200)
        self.assertEqual(z.get("/api/spool").json()["spool"], [])
        azioni = [r["azione"] for r in z.get("/api/registro").json()]
        for a in ("stampa eliminata", "bobina eliminata", "spool eliminato"):
            self.assertIn(a, azioni)

    def test_spool_dismesso_e_correzione(self):
        b = self.bobina()
        s = self.spool(chi="Carla")
        self.c["Carla"].post(f"/api/bobine/{b}/spool", json={"modo": "esistente", "spool_id": s})
        self.assertEqual(self.c["Carla"].post(f"/api/spool/{s}/dismetti").status_code, 409)       # occupato
        self.assertEqual(self.c["Carla"].post(f"/api/bobine/{b}/correzione", json={"motivo": "spool sbagliato"}).status_code, 403)
        self.assertEqual(self.c["Anna"].post(f"/api/bobine/{b}/correzione", json={"motivo": "spool sbagliato"}).status_code, 200)
        self.assertEqual(self.c["Bruno"].put(f"/api/spool/{s}", json={"modello": "X"}).status_code, 403)       # non è suo
        self.assertEqual(self.c["Bruno"].post(f"/api/spool/{s}/dismetti").status_code, 200)        # il gestore sì
        self.assertEqual(self.c["Bruno"].post(f"/api/bobine/{b}/spool", json={"modo": "esistente", "spool_id": s}).status_code, 409)
        azioni = [r["azione"] for r in self.c["Carla"].get("/api/registro").json()]
        self.assertIn("correzione amministrativa", azioni)


class TestStampeComuniEBozze(Base):
    def test_stampa_comune_divisa_in_tre(self):
        petg = self.bobina()                                      # Bruno, 28 €/kg
        r = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": petg, "grammi": 300}], "ore": 6,
                                                      "comune": True, "descrizione": "Porta-bobine"})
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual((r.json()["costo"]["quota_a_testa"], r.json()["costo"]["da_rimborsare"]), ("3.01", "3.01"))
        self.assertEqual(self.c["Anna"].get("/api/conti").json()["saldi"], {"Anna": "-3.01", "Bruno": "6.02", "Carla": "-3.01"})
        st = self.c["Anna"].get("/api/stampe").json()[0]
        self.assertTrue(st["comune"])
        self.assertTrue(self.c["Anna"].get("/api/riepilogo").json()["ultime_stampe"][0]["comune"])

    def test_bozza_privata_e_fuori_dai_conti(self):
        petg = self.bobina(grammi=200)
        r = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": petg, "grammi": 250}], "ore": 2,
                                                      "bozza": True, "descrizione": "Prova vaso"})
        self.assertEqual(r.status_code, 201)
        bid = r.json()["id"]
        self.assertTrue(r.json()["avvisi"] and "ne restano 200" in r.json()["avvisi"][0])   # avviso, non blocco
        # invisibile a tutti tranne Carla, nemmeno l'admin; fuori da conti, stampe, grammi e registro
        self.assertEqual(len(self.c["Carla"].get("/api/bozze").json()), 1)
        self.assertEqual(self.c["Anna"].get("/api/bozze").json(), [])
        self.assertEqual(self.c["Anna"].get("/api/stampe").json(), [])
        self.assertEqual(self.c["Anna"].get("/api/conti").json()["saldi"]["Carla"], "0.00")
        self.assertEqual(self.c["Carla"].get("/api/bobine").json()["bobine"][0]["grammi_rimasti"], "200")
        self.assertEqual(self.c["Carla"].get("/api/riepilogo").json()["mie_bozze"], 1)
        self.assertNotIn("nuova stampa", [x["azione"] for x in self.c["Anna"].get("/api/registro").json()])
        # gli altri non la toccano (per loro non esiste)
        corpo = {"consumi": [{"bobina_id": petg, "grammi": 150}], "ore": 2, "bozza": True}
        self.assertEqual(self.c["Anna"].put(f"/api/stampe/{bid}", json=corpo).status_code, 404)
        self.assertEqual(self.c["Anna"].delete(f"/api/stampe/{bid}").status_code, 404)
        # Carla la corregge e poi conferma "Stampata" con i valori reali
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{bid}", json=corpo).status_code, 200)
        r = self.c["Carla"].put(f"/api/stampe/{bid}", json={**corpo, "consumi": [{"bobina_id": petg, "grammi": 160}], "bozza": False})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.c["Carla"].get("/api/bozze").json(), [])
        st = self.c["Anna"].get("/api/stampe").json()
        self.assertEqual((len(st), st[0]["consumi"][petg]), (1, "160"))
        self.assertEqual(self.c["Carla"].get("/api/bobine").json()["bobine"][0]["grammi_rimasti"], "40")
        self.assertIn("nuova stampa", [x["azione"] for x in self.c["Anna"].get("/api/registro").json()])
        # una stampa definitiva non si "modifica" come bozza
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{bid}", json=corpo).status_code, 409)

    def test_bozza_eliminata_e_bobina_eliminabile(self):
        b = self.bobina(chi="Carla")
        bid = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 10}], "ore": 1, "bozza": True}).json()["id"]
        self.assertFalse(self.c["Carla"].get("/api/bobine").json()["bobine"][0]["usata"])   # una bozza non "usa" la bobina
        self.assertEqual(self.c["Carla"].delete(f"/api/bobine/{b}").status_code, 200)
        self.assertEqual(self.c["Carla"].get("/api/bozze").json()[0]["consumi"], {})
        self.assertEqual(self.c["Carla"].delete(f"/api/stampe/{bid}").status_code, 200)
        self.assertEqual(self.c["Carla"].get("/api/bozze").json(), [])


class TestSchedaEArchivio(Base):
    """0.8.0: scheda stampa dettagliata, pagina della stampa, modifica con registro."""

    def scheda(self, b, **kw):
        return {"consumi": [{"bobina_id": b, "grammi": 120}], "ore": "3.5", "descrizione": "Porta-cuffie",
                "data": "2026-11-13", "ora_inizio": "21:30", **kw}

    def test_scheda_completa_e_dettaglio(self):
        b = self.bobina()
        r = self.c["Carla"].post("/api/stampe", json=self.scheda(b,
            esito="parziale", motivo_fallimento="layer_shift", voto=4, etichette=["casa", " Casa ", "regalo"],
            per_altri=True, destinatario="Luca", note="Riuscita a metà", link_modello="https://makerworld.com/x/1",
            autore_modello="Mario", tecnica={"piatto": "Textured PEI", "ugello_diametro": "0.4", "ugello_lato": "sinistro",
                                             "layer_mm": "0.2", "riempimento_pct": 15, "supporti": "albero", "piatti": 1}))
        self.assertEqual(r.status_code, 201, r.text)
        d = self.c["Anna"].get(f"/api/stampe/{r.json()['id']}").json()
        self.assertEqual((d["ora_inizio"], d["esito"], d["motivo_fallimento"], d["voto"]), ("21:30", "parziale", "layer_shift", 4))
        self.assertEqual(d["etichette"], ["casa", "regalo"])                  # doppioni tolti
        self.assertEqual((d["per_altri"], d["destinatario"]), (True, "Luca"))
        self.assertEqual(d["tecnica"]["supporti"], "albero")
        self.assertEqual(d["tecnica"]["layer_mm"], "0.2")
        self.assertEqual(d["bobine"][b]["materiale"], "PETG")
        self.assertTrue(d["costo"]["totale"])
        self.assertTrue(d["puo_modificare"])                                  # admin
        self.assertFalse(self.c["Bruno"].get(f"/api/stampe/{r.json()['id']}").json()["puo_modificare"])
        # campi non validi: rifiutati
        self.assertEqual(self.c["Carla"].post("/api/stampe", json=self.scheda(b, voto=6)).status_code, 422)
        self.assertEqual(self.c["Carla"].post("/api/stampe", json=self.scheda(b, ora_inizio="25:00")).status_code, 422)
        self.assertEqual(self.c["Carla"].post("/api/stampe", json=self.scheda(b, link_modello="javascript:alert(1)")).status_code, 422)

    def test_motivo_solo_se_fallita_e_regalo_anche_se_comune(self):
        b = self.bobina()
        sid = self.c["Carla"].post("/api/stampe", json=self.scheda(b, motivo_fallimento="spaghetti", comune=True,
                                                                  per_altri=True, destinatario="X")).json()["id"]
        d = self.c["Carla"].get(f"/api/stampe/{sid}").json()
        self.assertEqual((d["motivo_fallimento"], d["per_altri"], d["destinatario"]), (None, True, "X"))     # 1.3.0: un regalo può farlo tutto il gruppo

    def test_modifica_stampa_definitiva_con_registro(self):
        b = self.bobina()
        sid = self.c["Carla"].post("/api/stampe", json=self.scheda(b)).json()["id"]
        corpo = self.scheda(b, consumi=[{"bobina_id": b, "grammi": 140}], note="Rifatta la base", voto=5)
        self.assertEqual(self.c["Bruno"].put(f"/api/stampe/{sid}", json=corpo).status_code, 403)
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{sid}", json={**corpo, "bozza": True}).status_code, 409)
        r = self.c["Carla"].put(f"/api/stampe/{sid}", json=corpo)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.c["Carla"].get("/api/bobine").json()["bobine"][0]["grammi_rimasti"], "860")   # conti ricalcolati
        reg = next(x for x in self.c["Anna"].get("/api/registro").json() if x["azione"] == "stampa modificata")
        import json as _j
        cambi = _j.loads(reg["dettaglio"])["cambi"]
        self.assertEqual(sorted(cambi), ["consumi", "note", "voto"])
        self.assertEqual(cambi["consumi"]["prima"][b], "120")
        self.assertEqual(self.c["Anna"].put(f"/api/stampe/{sid}", json={**corpo, "voto": 3}).status_code, 200)   # admin
        self.assertIsNotNone(self.c["Carla"].get(f"/api/stampe/{sid}").json()["modificata"])

    def test_bozza_dettaglio_privato(self):
        b = self.bobina()
        sid = self.c["Carla"].post("/api/stampe", json=self.scheda(b, bozza=True)).json()["id"]
        self.assertEqual(self.c["Carla"].get(f"/api/stampe/{sid}").status_code, 200)
        self.assertEqual(self.c["Anna"].get(f"/api/stampe/{sid}").status_code, 404)
        self.assertEqual(len(self.c["Anna"].get("/api/stampe?limite=1000").json()), 0)


def crea_3mf(percorso_o_buffer, due_piatti=True, affettato=True):
    """Piccolo .gcode.3mf finto con la stessa struttura di quelli di Bambu Studio."""
    import io, json, struct, zipfile, zlib
    def png(colore):
        riga = b"\x00" + bytes(colore) * 4
        dati = zlib.compress(riga * 4)
        blocco = lambda tipo, d: struct.pack(">I", len(d)) + tipo + d + struct.pack(">I", zlib.crc32(tipo + d) & 0xFFFFFFFF)
        return b"\x89PNG\r\n\x1a\n" + blocco(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0)) + blocco(b"IDAT", dati) + blocco(b"IEND", b"")
    piatto = lambda i, sec, peso, fid, tipo, col, g: (
        f'<plate><metadata key="index" value="{i}"/><metadata key="prediction" value="{sec}"/><metadata key="weight" value="{peso}"/>'
        f'<metadata key="support_used" value="true"/><object identify_id="1" name="Pezzo{i}.stl" skipped="false"/>'
        f'<filament id="{fid}" tray_info_idx="GFA00" type="{tipo}" color="{col}" used_g="{g}"/></plate>')
    slice_info = '<?xml version="1.0"?><config>' + piatto(1, 7635, 25.01, 2, "PLA", "#898989", 25.01) + \
        (piatto(2, 6464, 53.45, 1, "PETG", "#000000", 53.45) if due_piatti else "") + "</config>"
    model = '<?xml version="1.0"?><config><plate><metadata key="plater_id" value="1"/><metadata key="plater_name" value="Samurai"/>' \
            '<metadata key="thumbnail_file" value="Metadata/plate_1.png"/></plate>' + \
            ('<plate><metadata key="plater_id" value="2"/><metadata key="plater_name" value=""/></plate>' if due_piatti else "") + '</config>'
    progetto = {"printer_model": "Bambu Lab X2D", "curr_bed_type": "Textured PEI Plate", "nozzle_diameter": ["0.4", "0.4"],
                "layer_height": "0.16", "sparse_infill_density": "9%", "sparse_infill_pattern": "gyroid", "enable_support": "1",
                "support_type": "tree(auto)", "print_settings_id": "0.16mm Standard @BBL X2D", "filament_type": ["PETG", "PLA"],
                "nozzle_temperature": ["250", "220"], "textured_plate_temp": ["70", "55"]}
    buf = percorso_o_buffer if percorso_o_buffer is not None else io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("3D/3dmodel.model", "<model/>")
        if affettato:
            z.writestr("Metadata/slice_info.config", slice_info)
        z.writestr("Metadata/model_settings.config", model)
        z.writestr("Metadata/project_settings.config", json.dumps(progetto))
        z.writestr("Metadata/plate_1.png", png((128, 128, 128)))
        if due_piatti:
            z.writestr("Metadata/plate_2.png", png((0, 0, 0)))
    return buf.getvalue() if isinstance(buf, io.BytesIO) else None


class TestAllegati(Base):
    """0.8.2: foto, video e file 3D, caricati a pezzi; lettura dei .3mf con scelta dei piatti; Ristampa."""

    def carica(self, chi, nome, dati, stampa_id=None, pezzo=7):
        cl = self.c[chi]
        r = cl.post("/api/allegati", json={"nome": nome, "dimensione": len(dati), "stampa_id": stampa_id})
        self.assertEqual(r.status_code, 201, r.text)
        aid = r.json()["id"]
        for i in range(0, len(dati), pezzo):
            r = cl.put(f"/api/allegati/{aid}/pezzo?offset={i}", content=dati[i:i + pezzo])
            self.assertEqual(r.status_code, 200, r.text)
        r = cl.post(f"/api/allegati/{aid}/fine")
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def stampa(self, chi="Carla", **kw):
        b = self.bobina(chi="Bruno")
        r = self.c[chi].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 10}], "ore": 1, "descrizione": "Vaso", **kw})
        return r.json()["id"]

    def test_caricamento_a_pezzi_e_file(self):
        sid = self.stampa()
        foto = b"\xff\xd8\xff" + b"x" * 50
        a = self.carica("Bruno", "Foto.JPG", foto, sid)["allegato"]       # chiunque aggiunge a una stampa definitiva
        self.assertEqual((a["tipo"], a["mime"], a["in_linea"]), ("foto", "image/jpeg", True))
        r = self.c["Anna"].get(f"/api/allegati/{a['id']}/file")
        self.assertEqual((r.status_code, r.content), (200, foto))
        self.assertTrue(r.headers["content-disposition"].startswith("inline"))
        self.assertEqual(r.headers["x-content-type-options"], "nosniff")
        self.assertTrue(r.headers["cache-control"].startswith("private"))
        # salto nel file (video): richiesta parziale
        r = self.c["Anna"].get(f"/api/allegati/{a['id']}/file", headers={"Range": "bytes=3-9"})
        self.assertEqual((r.status_code, r.content), (206, foto[3:10]))
        # i file 3D non si aprono nel browser: si scaricano
        s = self.carica("Carla", "pezzo.stl", b"solid x\nendsolid x\n", sid)["allegato"]
        r = self.c["Bruno"].get(f"/api/allegati/{s['id']}/file")
        self.assertTrue(r.headers["content-disposition"].startswith("attachment"))
        self.assertEqual(r.headers["content-type"], "application/octet-stream")
        d = self.c["Bruno"].get(f"/api/stampe/{sid}").json()
        self.assertEqual([x["tipo"] for x in d["allegati"]], ["foto", "modello"])
        self.assertEqual(d["copertina"], a["id"])
        self.assertEqual(self.c["Carla"].get("/api/allegati/spazio").json()["file"], 2)

    def test_limiti_e_pezzi_sbagliati(self):
        cl = self.c["Carla"]
        self.assertEqual(cl.post("/api/allegati", json={"nome": "virus.exe", "dimensione": 10}).status_code, 415)
        self.assertEqual(cl.post("/api/allegati", json={"nome": "pagina.html", "dimensione": 10}).status_code, 415)
        self.assertEqual(cl.post("/api/allegati", json={"nome": "lungo.mp4", "dimensione": 201 * 1024 * 1024}).status_code, 413)
        aid = cl.post("/api/allegati", json={"nome": "a.png", "dimensione": 10}).json()["id"]
        self.assertEqual(cl.put(f"/api/allegati/{aid}/pezzo?offset=5", content=b"12345").status_code, 409)   # fuori ordine
        self.assertEqual(self.c["Bruno"].put(f"/api/allegati/{aid}/pezzo?offset=0", content=b"12345").status_code, 404)  # non suo
        self.assertEqual(cl.put(f"/api/allegati/{aid}/pezzo?offset=0", content=b"1" * 11).status_code, 413)
        cl.put(f"/api/allegati/{aid}/pezzo?offset=0", content=b"12345")
        self.assertEqual(cl.post(f"/api/allegati/{aid}/fine").status_code, 409)                              # mancano pezzi
        self.assertEqual(self.c["Bruno"].get(f"/api/allegati/{aid}/file").status_code, 404)                 # caricamento altrui

    def test_permessi_bozze_e_eliminazione(self):
        bozza = self.stampa(bozza=True)
        self.assertEqual(self.c["Bruno"].post("/api/allegati", json={"nome": "x.png", "dimensione": 3, "stampa_id": bozza}).status_code, 404)
        a = self.carica("Carla", "x.png", b"\x89PN", bozza)["allegato"]
        self.assertEqual(self.c["Anna"].get(f"/api/allegati/{a['id']}/file").status_code, 404)          # bozza privata
        sid = self.stampa()
        f = self.carica("Bruno", "y.png", b"\x89PNG", sid)["allegato"]
        self.assertEqual(self.c["Anna"].put(f"/api/allegati/{f['id']}/copertina").status_code, 200)     # admin
        self.assertEqual(self.c["Anna"].delete(f"/api/allegati/{f['id']}").status_code, 200)
        g = self.carica("Bruno", "z.png", b"\x89PNG", sid)["allegato"]
        self.assertEqual(self.c["Carla"].delete(f"/api/allegati/{g['id']}").status_code, 200)              # autore della stampa
        h = self.carica("Carla", "w.png", b"\x89PNG", sid)["allegato"]
        self.assertEqual(self.c["Bruno"].delete(f"/api/allegati/{h['id']}").status_code, 403)              # né suo né la stampa
        import os
        percorso = os.path.join(self.app.state.allegati, self.app.state.conn.execute("SELECT file FROM allegati WHERE id = ?", (h["id"],)).fetchone()[0])
        self.assertTrue(os.path.exists(percorso))
        self.assertEqual(self.c["Carla"].delete(f"/api/stampe/{sid}").status_code, 200)                    # via la stampa, via i file
        self.assertFalse(os.path.exists(percorso))
        self.assertIn("allegato aggiunto", [x["azione"] for x in self.c["Anna"].get("/api/registro").json()])

    def test_pulizia_file_orfani(self):
        """Un file senza riga (caricamento interrotto) e vecchio di un giorno si toglie; gli altri restano."""
        import os, time
        sid = self.stampa()
        a = self.carica("Carla", "buono.jpg", b"\xff\xd8\xffx", sid)["allegato"]
        base = self.app.state.allegati
        os.makedirs(os.path.join(base, "zz"), exist_ok=True)
        vecchio, recente = os.path.join(base, "zz", "orfano.mp4"), os.path.join(base, "zz", "in-corso.mp4")
        for f in (vecchio, recente):
            open(f, "wb").close()
        due_giorni_fa = time.time() - 2 * 24 * 3600
        os.utime(vecchio, (due_giorni_fa, due_giorni_fa))
        buono = os.path.join(base, self.app.state.conn.execute("SELECT file FROM allegati WHERE id = ?", (a["id"],)).fetchone()[0])
        os.utime(buono, (due_giorni_fa, due_giorni_fa))          # vecchio ma collegato a una stampa: resta
        tolti = self.app.state.pulisci_file_orfani()
        self.assertEqual(tolti, [os.path.normpath("zz/orfano.mp4")])
        self.assertTrue(os.path.exists(recente) and os.path.exists(buono))

    def test_miniatura(self):
        sid = self.stampa()
        a = self.carica("Carla", "video.mp4", b"\x00\x00\x00\x18ftypmp42" + b"0" * 30, sid)["allegato"]
        self.assertFalse(a["miniatura"])
        self.assertEqual(self.c["Carla"].put(f"/api/allegati/{a['id']}/miniatura", content=b"GIF89a").status_code, 415)
        self.assertEqual(self.c["Bruno"].put(f"/api/allegati/{a['id']}/miniatura", content=b"\xff\xd8\xffmin").status_code, 403)
        self.assertEqual(self.c["Carla"].put(f"/api/allegati/{a['id']}/miniatura", content=b"\xff\xd8\xffmin").status_code, 200)
        r = self.c["Bruno"].get(f"/api/allegati/{a['id']}/miniatura")
        self.assertEqual((r.status_code, r.headers["content-type"]), (200, "image/jpeg"))
        self.assertEqual(self.c["Bruno"].get(f"/api/stampe/{sid}").json()["copertina"], a["id"])

    def test_3mf_piatti_proposte_e_una_scheda_per_piatto(self):
        grigio = self.bobina(chi="Bruno", materiale="PLA", colore_nome="Grigio", colore="#808080")
        nero = self.bobina(chi="Bruno", materiale="PETG", colore_nome="Nero", colore="#000000")
        self.bobina(chi="Bruno", materiale="PLA", colore_nome="Nero", colore="#000000")
        r = self.carica("Carla", "Samurai_Incense.gcode.3mf", crea_3mf(None))
        a, an = r["allegato"], r["analisi"]
        self.assertEqual((an["progetto"], an["affettato"], an["stampante"], len(an["piatti"])), ("Samurai Incense", True, "Bambu Lab X2D", 2))
        p1, p2 = an["piatti"]
        self.assertEqual((p1["nome"], p1["secondi"], p1["grammi"], p1["oggetti"]), ("Samurai", 7635, 25.01, ["Pezzo1.stl"]))
        self.assertEqual(p1["filamenti"][0]["proposta"]["bobina_id"], grigio)          # PLA e colore più vicino
        self.assertEqual(p2["filamenti"][0]["proposta"]["bobina_id"], nero)
        self.assertEqual((p1["tecnica"]["temp_ugello"], p1["tecnica"]["temp_piatto"], p1["tecnica"]["supporti"]), (220, 55, "albero"))
        self.assertEqual(self.c["Carla"].get(f"/api/allegati/{a['id']}/piatto/2").content[:4], b"\x89PNG")
        self.assertEqual(self.c["Bruno"].get(f"/api/allegati/{a['id']}/piatto/1").status_code, 404)      # caricamento di Carla
        # una scheda per piatto: due bozze, lo stesso file collegato a entrambe
        ids = []
        for p, b in ((p1, grigio), (p2, nero)):
            r = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": p["grammi"]}], "ore": p["secondi"] / 3600,
                                                          "descrizione": f"Samurai - piatto {p['indice']}", "bozza": True,
                                                          "tecnica": p["tecnica"], "allegati": [a["id"]], "piatto": p["indice"]})
            self.assertEqual(r.status_code, 201, r.text)
            ids.append(r.json()["id"])
        d1, d2 = (self.c["Carla"].get(f"/api/stampe/{i}").json() for i in ids)
        self.assertEqual((d1["allegati"][0]["piatto"], d2["allegati"][0]["piatto"]), (1, 2))
        self.assertEqual((d1["copertina"], d2["copertina"]), (d1["allegati"][0]["id"], d2["allegati"][0]["id"]))
        self.assertEqual(self.c["Carla"].get(f"/api/allegati/{d2['allegati'][0]['id']}/miniatura").content[:4], b"\x89PNG")
        self.assertEqual(d1["tecnica"]["profilo"], "0.16mm Standard @BBL X2D")
        # eliminare la prima bozza non tocca il file della seconda
        self.assertEqual(self.c["Carla"].delete(f"/api/stampe/{ids[0]}").status_code, 200)
        self.assertEqual(self.c["Carla"].get(f"/api/allegati/{d2['allegati'][0]['id']}/file").status_code, 200)

    def test_3mf_non_valido_e_non_affettato(self):
        r = self.carica("Carla", "rotto.3mf", b"non sono uno zip")
        self.assertIn("errore", r["analisi"])
        rotto = bytearray(crea_3mf(None))
        i = rotto.find(b"Metadata/slice_info.config") + 200      # dentro i dati compressi o salvati: CRC sbagliato
        rotto[i:i + 4] = b"XXXX"
        self.assertIn("errore", self.carica("Carla", "danneggiato.3mf", bytes(rotto))["analisi"])
        an = self.carica("Carla", "progetto.3mf", crea_3mf(None, affettato=False))["analisi"]
        self.assertEqual((an["affettato"], [p["nome"] for p in an["piatti"]], an["piatti"][0]["secondi"]), (False, ["Samurai", ""], 0))

    def test_ristampa_crea_una_bozza(self):
        sid = self.stampa(chi="Bruno", tecnica={"piatto": "Textured PEI"}, etichette=["casa"])
        self.carica("Bruno", "progetto.3mf", crea_3mf(None), sid)
        self.carica("Bruno", "foto.jpg", b"\xff\xd8\xffx", sid)
        r = self.c["Carla"].post(f"/api/stampe/{sid}/ristampa")
        self.assertEqual(r.status_code, 201, r.text)
        b = self.c["Carla"].get(f"/api/stampe/{r.json()['id']}").json()
        self.assertEqual((b["bozza"], b["chi"], b["descrizione"], b["tecnica"]["piatto"], b["etichette"]), (True, "Carla", "Vaso", "Textured PEI", ["casa"]))
        self.assertEqual([x["tipo"] for x in b["allegati"]], ["modello"])               # solo i file 3D, non le foto
        self.assertEqual(self.c["Anna"].get(f"/api/stampe/{r.json()['id']}").status_code, 404)        # bozza privata


class TestNovita090(Base):
    """0.9.0: prenotazioni su più giorni, orari vietati, materiali richiesti, spese correggibili, note di sviluppo."""

    def pren(self, chi="Carla", inizio="2030-03-04T10:00", fine="2030-03-04T12:00", **kw):
        return self.c[chi].post("/api/prenotazioni", json={"inizio": inizio, "fine": fine, **kw})

    def in_stampante(self, bid, slot="A1"):
        s = self.c["Bruno"].post("/api/spool", json={"marca": "Bambu Lab"}).json()["id"]
        self.assertEqual(self.c["Bruno"].post(f"/api/bobine/{bid}/spool", json={"modo": "esistente", "spool_id": s}).status_code, 200)
        self.assertEqual(self.c["Bruno"].put(f"/api/posizioni/{slot}", json={"materiale_id": bid}).status_code, 200)

    def una(self, pid, chi="Carla"):
        return next(p for p in self.c[chi].get("/api/prenotazioni?dal=2030-01-01").json() if p["id"] == pid)

    def test_piu_giorni_e_modifica(self):
        r = self.pren(inizio="2030-03-04T20:00", fine="2030-03-06T08:00", descrizione="Elmo")
        self.assertEqual(r.status_code, 201, r.text)
        self.assertTrue(r.json()["obbligatoria"])
        pid = r.json()["id"]
        self.assertEqual(self.pren(chi="Bruno", inizio="2030-03-05T10:00", fine="2030-03-05T11:00").status_code, 409)
        self.assertEqual(self.pren(inizio="2030-03-01T10:00", fine="2030-03-09T10:00").status_code, 422)   # più di 7 giorni
        # la modifica non si scontra con sé stessa; solo chi l'ha fatta o l'admin
        corpo = {"inizio": "2030-03-04T21:00", "fine": "2030-03-06T09:00", "descrizione": "Elmo v2"}
        self.assertEqual(self.c["Bruno"].put(f"/api/prenotazioni/{pid}", json=corpo).status_code, 403)
        self.assertEqual(self.c["Carla"].put(f"/api/prenotazioni/{pid}", json=corpo).status_code, 200)
        self.assertEqual(self.una(pid)["fine"], "2030-03-06T09:00")
        self.assertEqual(self.c["Anna"].put(f"/api/prenotazioni/{pid}", json=corpo).status_code, 200)

    def test_orari_vietati(self):
        # li decide chi ospita (Bruno) o l'admin, non gli altri
        fascia = {"dalle": "23:00", "alle": "07:00", "nota": "Si dorme"}
        self.assertEqual(self.c["Carla"].post("/api/orari-vietati", json=fascia).status_code, 403)
        self.assertEqual(self.c["Bruno"].post("/api/orari-vietati", json=fascia).status_code, 201)
        self.assertEqual(self.c["Bruno"].post("/api/orari-vietati", json={"dalle": "25:00", "alle": "07:00"}).status_code, 422)
        # vietato INIZIARE nella fascia (anche dopo mezzanotte), ma una stampa iniziata prima può proseguire
        r = self.pren(inizio="2030-03-04T23:30", fine="2030-03-05T03:00")
        self.assertEqual(r.status_code, 409)
        self.assertIn("Si dorme", r.json()["detail"])
        self.assertEqual(self.pren(inizio="2030-03-05T02:00", fine="2030-03-05T05:00").status_code, 409)
        self.assertEqual(self.pren(inizio="2030-03-04T18:00", fine="2030-03-05T09:00").status_code, 201)
        # fascia solo per un materiale e solo in certi giorni (2030-03-09 è sabato)
        self.assertEqual(self.c["Anna"].post("/api/orari-vietati", json={
            "giorni": "67", "dalle": "08:00", "alle": "12:00", "materiali": ["ABS"]}).status_code, 201)
        abs_ = self.bobina(materiale="ABS")
        self.assertEqual(self.pren(inizio="2030-03-09T09:00", fine="2030-03-09T10:00", materiali=[{"bobina_id": abs_}]).status_code, 409)
        self.assertEqual(self.pren(inizio="2030-03-09T10:00", fine="2030-03-09T11:00").status_code, 201)   # senza ABS sì
        self.assertEqual(self.pren(inizio="2030-03-11T09:00", fine="2030-03-11T10:00", materiali=[{"bobina_id": abs_}]).status_code, 201)
        el = self.c["Carla"].get("/api/orari-vietati").json()
        self.assertFalse(el["puo_modificare"])
        self.assertEqual(len(el["orari"]), 2)
        self.assertEqual(self.c["Bruno"].delete(f"/api/orari-vietati/{el['orari'][0]['id']}").status_code, 200)

    def test_materiali_e_preparazione(self):
        petg = self.bobina(colore_nome="Nero", grammi=100)
        rosso = self.bobina(colore_nome="Rosso")
        self.in_stampante(petg)
        pid = self.pren(materiali=[{"bobina_id": petg, "grammi": "150"}]).json()["id"]
        p = self.una(pid)
        self.assertEqual(p["stato"], "presenti")
        self.assertIn("servono 150", p["avvisi"][0])
        # una richiesta di un materiale non caricato: da preparare, e chi viene dopo non risulta "presenti"
        p2 = self.pren(inizio="2030-03-05T10:00", fine="2030-03-05T11:00", materiali=[{"bobina_id": rosso}]).json()["id"]
        p3 = self.pren(inizio="2030-03-06T10:00", fine="2030-03-06T11:00", materiali=[{"bobina_id": petg}]).json()["id"]
        self.assertEqual(self.una(p2)["stato"], "da_preparare")
        self.assertEqual(self.una(p2)["mancanti"][0]["nome"], "PETG Rosso")
        self.assertEqual(self.una(p3)["stato"], "da_preparare")
        # il gestore lo vede in Home; gli altri no
        self.assertEqual([x["id"] for x in self.c["Bruno"].get("/api/riepilogo").json()["da_preparare"]], [p2, p3])
        self.assertEqual(self.c["Carla"].get("/api/riepilogo").json()["da_preparare"], [])
        # Pronto solo dal gestore e solo con il materiale davvero in stampante
        self.assertEqual(self.c["Anna"].post(f"/api/prenotazioni/{p2}/preparazione", json={"stato": "pronto"}).status_code, 403)
        self.assertEqual(self.c["Bruno"].post(f"/api/prenotazioni/{p2}/preparazione", json={"stato": "pronto"}).status_code, 409)
        self.in_stampante(rosso, "A2")
        self.assertEqual(self.c["Bruno"].post(f"/api/prenotazioni/{p2}/preparazione", json={"stato": "pronto"}).status_code, 200)
        self.assertEqual(self.una(p2)["stato"], "pronto")
        # se poi cambia la configurazione, il "pronto" decade e torna la verifica
        self.c["Bruno"].put("/api/posizioni/A3", json={"materiale_id": None})
        self.c["Bruno"].put("/api/posizioni/A2", json={"materiale_id": None})
        self.assertEqual(self.una(p2)["stato"], "da_preparare")
        # rifiuto con nota
        self.assertEqual(self.c["Bruno"].post(f"/api/prenotazioni/{p3}/preparazione",
                                               json={"stato": "rifiutato", "nota": "Il nero è finito"}).status_code, 200)
        p = self.una(p3)
        self.assertEqual((p["stato"], p["preparazione"]["nota"]), ("rifiutato", "Il nero è finito"))
        # bobina esaurita non si chiede; bobina sconosciuta nemmeno
        self.assertEqual(self.pren(inizio="2030-03-07T10:00", fine="2030-03-07T11:00", materiali=[{"bobina_id": "xx"}]).status_code, 422)

    def test_prenotazione_da_bozza(self):
        petg = self.bobina()
        bz = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": petg, "grammi": 50}], "ore": 2,
                                                        "bozza": True, "descrizione": "Vaso"}).json()["id"]
        self.assertEqual(self.pren(bozza_id=bz).status_code, 201)
        self.assertEqual(self.pren(chi="Bruno", inizio="2030-03-05T10:00", fine="2030-03-05T11:00", bozza_id=bz).status_code, 422)

    def test_spese_correggibili(self):
        sp = self.c["Bruno"].post("/api/spese", json={"importo": "30", "descrizione": "Piatto PEI"}).json()["id"]
        prima = self.c["Carla"].get("/api/conti").json()["saldi"]
        self.assertEqual(self.c["Carla"].put(f"/api/spese/{sp}", json={"importo": "36", "descrizione": "x"}).status_code, 403)
        self.assertEqual(self.c["Bruno"].put(f"/api/spese/{sp}", json={"importo": "36", "descrizione": "Piatto PEI liscio"}).status_code, 200)
        e = next(x for x in self.c["Bruno"].get("/api/spese").json() if x["id"] == sp)
        self.assertEqual((e["importo"], e["descrizione"], e["puo_correggere"]), ("36", "Piatto PEI liscio", True))
        self.assertNotEqual(self.c["Carla"].get("/api/conti").json()["saldi"], prima)
        # annullata: resta nell'elenco ma esce dai conti
        self.assertEqual(self.c["Anna"].post(f"/api/spese/{sp}/annulla").status_code, 200)
        self.assertEqual(self.c["Anna"].post(f"/api/spese/{sp}/annulla").status_code, 409)
        self.assertTrue(next(x for x in self.c["Carla"].get("/api/spese").json() if x["id"] == sp)["annullata"])
        self.assertEqual(set(self.c["Carla"].get("/api/conti").json()["saldi"].values()), {"0.00"})
        azioni = [r["azione"] for r in self.c["Anna"].get("/api/registro").json()]
        self.assertIn("spesa modificata", azioni)
        self.assertIn("spesa annullata", azioni)

    def test_note_sviluppo_solo_admin(self):
        import os
        self.assertEqual(self.c["Carla"].get("/api/note").status_code, 403)
        self.assertEqual(self.c["Carla"].post("/api/note", json={"testo": "ciao"}).status_code, 403)
        r = self.c["Anna"].post("/api/note", json={"testo": "Il pulsante è troppo piccolo", "pagina": "conti",
                                                      "url": "#/conti", "contesto": {"layout": "telefono"}})
        self.assertEqual(r.status_code, 201)
        nid = r.json()["id"]
        self.assertEqual(self.c["Anna"].patch(f"/api/note/{nid}", json={"stato": "fatta", "risposta": "Ingrandito"}).status_code, 200)
        n = self.c["Anna"].get("/api/note").json()[0]
        self.assertEqual((n["stato"], n["risposta"], n["contesto"]["layout"]), ("fatta", "Ingrandito", "telefono"))
        md = open(self.app.state.file_note, encoding="utf-8").read()
        self.assertIn("Il pulsante è troppo piccolo", md)
        self.assertIn("Ingrandito", md)
        self.assertEqual(self.c["Anna"].patch("/api/note/999", json={"stato": "fatta"}).status_code, 404)
        self.assertTrue(os.path.exists(self.app.state.file_note))


class TestContiEStatistiche091(Base):
    """0.9.1: il perché dei saldi, di tasca / consumato, estratto in parole, statistiche."""

    def prepara(self):
        nero = self.bobina(chi="Bruno", materiale="PLA", colore_nome="Nero", prezzo="20", grammi=1000)   # 0,02 €/g
        rosso = self.bobina(chi="Carla", materiale="PETG", colore_nome="Rosso", prezzo="30", grammi=1000)
        st = lambda chi, corpo: self.assertEqual(self.c[chi].post("/api/stampe", json=corpo).status_code, 201)
        st("Anna", {"consumi": [{"bobina_id": nero, "grammi": 100}], "ore": 2, "descrizione": "Vaso"})
        st("Carla", {"consumi": [{"bobina_id": rosso, "grammi": 50}], "ore": 1, "esito": "fallita", "motivo_fallimento": "spaghetti"})
        st("Bruno", {"consumi": [{"bobina_id": nero, "grammi": 30}], "ore": 1, "comune": True, "descrizione": "Supporto"})
        st("Anna", {"consumi": [{"bobina_id": nero, "grammi": 999}], "ore": 9, "bozza": True})          # bozza: non conta
        self.c["Bruno"].post("/api/spese", json={"importo": "30", "descrizione": "Piatto", "ripartizione": "uguale"})
        return nero, rosso

    def test_perche_tasca_consumato_estratto(self):
        nero, rosso = self.prepara()
        d = self.c["Carla"].get("/api/conti").json()
        # il perché di Anna: filamento del Vaso a Bruno (2 €) + 1/3 del Supporto, corrente, 1/3 del piatto
        self.assertEqual(d["perche"]["Anna"]["debiti"]["spesa"], "10.00")
        self.assertEqual(d["tra"]["Anna|Bruno"]["spesa"], "10.00")
        self.assertEqual(d["tra"]["Bruno|Anna"]["spesa"], "-10.00")
        r = {x["nome"]: x for x in d["riepilogo"]}
        self.assertEqual(r["Bruno"]["di_tasca"], {"bobine": "20.00", "spese": "30.00", "pagamenti": "0.00"})
        self.assertEqual(r["Carla"]["di_tasca"]["bobine"], "30.00")
        self.assertEqual(r["Anna"]["consumato"]["filamento"], "2.20")      # 100 g + 30/3 g a 0,02
        self.assertEqual(r["Anna"]["consumato"]["spese"], "10.00")
        self.assertEqual(r["Bruno"]["consumato"]["spese"], "10.00")           # la sua parte della spesa che ha pagato
        self.assertEqual(r["Bruno"]["ancora_in_bobina"], "17.40")             # 870 g rimasti
        # chi non ha prestato nulla: saldo = − consumato (meno la roba sua)
        self.assertEqual(Decimal(r["Anna"]["saldo"]), -Decimal(r["Anna"]["consumato_totale"]))
        tipi = [e["tipo"] for e in d["estratto"]]
        self.assertEqual(sorted(tipi), ["spesa", "stampa", "stampa", "stampa"])   # anche la fallita di Carla: corrente a chi ospita
        sp = next(e for e in d["estratto"] if e["tipo"] == "spesa")
        self.assertEqual((sp["totale"], sp["ripartizione"], len(sp["righe"])), ("30.00", "uguale", 2))
        com = next(e for e in d["estratto"] if e["tipo"] == "stampa" and e["comune"])
        self.assertEqual(com["titolo"], "Supporto")

    def test_statistiche(self):
        nero, rosso = self.prepara()
        s = self.c["Carla"].get("/api/statistiche").json()
        t = s["totali"]
        self.assertEqual((t["stampe"], t["riuscite"], t["riuscite_pct"], t["giorni"], t["grammi"], t["ore"]), (3, 2, 67, 1, "180.00", "4.00"))
        self.assertEqual(s["per_materiale"], [{"materiale": "PLA", "grammi": "130.00"}, {"materiale": "PETG", "grammi": "50.00"}])
        soci = {x["nome"]: x for x in s["per_socio"]}
        self.assertEqual((soci["Comuni"]["stampe"], soci["Carla"]["fallite"]), (1, 1))
        self.assertEqual(s["fallimenti"]["motivi"], [{"motivo": "spaghetti", "volte": 1}])
        self.assertEqual(s["per_bobina"][0]["nome"], "PLA Nero")
        self.assertEqual(s["curiosita"]["piu_lunga"]["descrizione"], "Vaso")
        self.assertEqual(s["macchina"]["ore_totali"], "4.00")
        self.assertEqual(self.c["Carla"].get("/api/statistiche?periodo=mese").json()["totali"]["stampe"], 3)
        self.assertEqual(self.c["Carla"].get("/api/statistiche?periodo=boh").status_code, 422)


class TestBobineDellaSocieta092(Base):
    """0.9.2: bobine "pagate da tutti" (comprate dalla società in parti uguali)."""

    def test_nuova_bobina_pagata_da_tutti(self):
        bid = self.bobina(chi="Carla", pagata_da="Tutti", prezzo="30", grammi=1000)
        b = next(x for x in self.c["Carla"].get("/api/bobine").json()["bobine"] if x["id"] == bid)
        self.assertEqual((b["societa"], b["comune"], b["pagata_da"]), (True, True, "Carla"))
        # Anna usa 300 g (9 €): ne deve 3 a Bruno e 3 ad Carla
        self.c["Anna"].post("/api/stampe", json={"consumi": [{"bobina_id": bid, "grammi": 300}], "ore": 0})
        d = self.c["Carla"].get("/api/conti").json()
        self.assertEqual(d["saldi"], {"Anna": "-6.00", "Bruno": "3.00", "Carla": "3.00"})
        r = {x["nome"]: x for x in d["riepilogo"]}
        self.assertEqual({p: r[p]["di_tasca"]["bobine"] for p in r}, {"Anna": "10.00", "Bruno": "10.00", "Carla": "10.00"})
        acq = self.c["Carla"].get("/api/acquisti").json()
        self.assertEqual((acq["societa"]["totale"], acq["societa"]["quota_a_testa"], len(acq["societa"]["bobine"])), ("30.00", "10.00", 1))
        self.assertEqual(next(p for p in acq["persone"] if p["nome"] == "Carla")["bobine_comuni"], [])
        # anteprima: il rimborso va "alla società"
        c = self.c["Bruno"].post("/api/stampe/anteprima", json={"consumi": [{"bobina_id": bid, "grammi": 300}], "ore": 0}).json()
        self.assertEqual((c["da_rimborsare"], c["dettaglio"][0]["a"]), ("6.00", "Società"))

    def test_correggere_una_bobina_in_pagata_da_tutti(self):
        bid = self.bobina(chi="Bruno", prezzo="30")
        self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": bid, "grammi": 300}], "ore": 0})
        self.assertEqual(self.c["Carla"].get("/api/conti").json()["saldi"]["Bruno"], "9.00")
        # solo chi l'ha comprata o l'admin cambia la proprietà
        self.assertEqual(self.c["Carla"].put(f"/api/bobine/{bid}", json={"pagata_da": "Tutti"}).status_code, 403)
        self.assertEqual(self.c["Anna"].put(f"/api/bobine/{bid}", json={"pagata_da": "Tutti"}).status_code, 200)
        d = self.c["Carla"].get("/api/conti").json()
        self.assertEqual(d["saldi"], {"Anna": "3.00", "Bruno": "3.00", "Carla": "-6.00"})     # i conti passati si ricalcolano
        reg = [r for r in self.c["Anna"].get("/api/registro").json() if r["azione"] == "bobina modificata"]
        self.assertTrue(reg)
        # e si torna indietro
        self.assertEqual(self.c["Anna"].put(f"/api/bobine/{bid}", json={"pagata_da": "Bruno"}).status_code, 200)
        self.assertEqual(self.c["Carla"].get("/api/conti").json()["saldi"]["Bruno"], "9.00")


class TestCorrezioni093(Base):
    """0.9.3: difetti della rianalisi del 18/11, limite ai tentativi, stampe a nome di altri, stampe non
    registrate, esportazione dei dati."""

    def stampa(self, da, b, grammi="100", **kw):
        return self.c[da].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": grammi}], "ore": "2", "descrizione": "staffa", **kw})

    def test_stampa_con_bobina_esaurita_si_modifica(self):
        b, b2 = self.bobina(), self.bobina(colore_nome="Rosso")
        corpo = {"consumi": [{"bobina_id": b, "grammi": "100"}], "ore": "2", "descrizione": "staffa"}
        sid = self.stampa("Carla", b).json()["id"]
        for x in (b, b2):
            self.assertEqual(self.c["Bruno"].post(f"/api/bobine/{x}/esaurita", json={"conferma": True}).status_code, 200)
        r = self.c["Carla"].put(f"/api/stampe/{sid}", json={**corpo, "note": "solo una nota", "voto": 5})
        self.assertEqual(r.status_code, 200, r.text)
        s = self.c["Carla"].get(f"/api/stampe/{sid}").json()
        self.assertEqual((s["note"], s["voto"], s["consumi"]), ("solo una nota", 5, {b: "100"}))
        self.assertEqual(self.c["Carla"].post(f"/api/stampe/anteprima?stampa={sid}", json=corpo).status_code, 200)
        # una bobina esaurita che NON era nella stampa resta vietata, e così in una stampa nuova
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{sid}", json={**corpo, "consumi": [{"bobina_id": b2, "grammi": "5"}]}).status_code, 422)
        self.assertEqual(self.stampa("Carla", b).status_code, 422)
        self.assertEqual(self.c["Carla"].post("/api/stampe/anteprima", json=corpo).status_code, 422)

    def test_pagamento_confermato_si_annulla(self):
        saldi = lambda: self.c["Anna"].get("/api/conti").json()["saldi"]
        prima = saldi()
        pid = self.c["Bruno"].post("/api/pagamenti", json={"controparte": "Carla", "importo": "500", "verso": "ricevuto"}).json()["id"]
        self.assertEqual(saldi()["Carla"], "500.00")
        self.assertEqual(self.c["Carla"].post(f"/api/pagamenti/{pid}/annulla").status_code, 403)    # non chi ha pagato
        self.assertEqual(self.c["Bruno"].post(f"/api/pagamenti/{pid}/annulla").status_code, 200)    # chi ha ricevuto
        self.assertEqual(saldi(), prima)
        p = [x for x in self.c["Carla"].get("/api/pagamenti").json() if x["id"] == pid][0]
        self.assertEqual((p["annullato"], p["confermato"], p["annullato_da"], p["puo_annullare"]), (True, False, "Bruno", False))
        self.assertEqual(self.c["Bruno"].post(f"/api/pagamenti/{pid}/annulla").status_code, 409)    # già annullato
        self.assertEqual(self.c["Bruno"].post(f"/api/pagamenti/{pid}/conferma").status_code, 409)   # non torna valido
        self.assertEqual(self.c["Carla"].delete(f"/api/pagamenti/{pid}").status_code, 403)          # e resta la traccia
        # l'amministratore annulla anche quelli degli altri; uno non ancora confermato si toglie come prima
        pid2 = self.c["Bruno"].post("/api/pagamenti", json={"controparte": "Carla", "importo": "7", "verso": "ricevuto"}).json()["id"]
        self.assertEqual(self.c["Anna"].post(f"/api/pagamenti/{pid2}/annulla").status_code, 200)
        pid3 = self.c["Carla"].post("/api/pagamenti", json={"controparte": "Bruno", "importo": "7", "verso": "dato"}).json()["id"]
        self.assertEqual(self.c["Anna"].post(f"/api/pagamenti/{pid3}/annulla").status_code, 409)
        self.assertEqual(self.c["Carla"].delete(f"/api/pagamenti/{pid3}").status_code, 200)
        azioni = [r["azione"] for r in self.c["Carla"].get("/api/registro").json()]
        self.assertEqual(azioni.count("pagamento confermato annullato"), 2)

    def test_grammi_oltre_il_residuo(self):
        b = self.bobina(grammi=200)
        self.assertEqual(self.stampa("Carla", b, "150").json()["avvisi"], [])
        r = self.stampa("Carla", b, "500")
        self.assertEqual(r.status_code, 201)                                # non blocca: il peso dichiarato non è esatto
        self.assertEqual(r.json()["avvisi"], ["PETG Nero: servono 500 g ma ne restano 50 g"])
        bob = self.c["Carla"].get("/api/bobine").json()["bobine"][0]
        self.assertEqual((bob["grammi_rimasti"], bob["quasi_finita"]), ("0", True))   # mai un residuo negativo
        # modificando quella stessa stampa il residuo si conta senza di lei
        corpo = {"consumi": [{"bobina_id": b, "grammi": "40"}], "ore": "2"}
        self.assertEqual(self.c["Carla"].post(f"/api/stampe/anteprima?stampa={r.json()['id']}", json=corpo).json()["avvisi"], [])

    def test_bobina_di_tutti_resta_comune(self):
        b = self.bobina(chi="Anna", pagata_da="Tutti")
        self.assertEqual(self.c["Anna"].put(f"/api/bobine/{b}", json={"comune": False}).status_code, 200)
        bob = self.c["Anna"].get("/api/bobine").json()["bobine"][0]
        self.assertEqual((bob["societa"], bob["comune"]), (True, True))
        # tornando a un socio può diventare personale
        self.assertEqual(self.c["Anna"].put(f"/api/bobine/{b}", json={"pagata_da": "Anna", "comune": False}).status_code, 200)
        bob = self.c["Anna"].get("/api/bobine").json()["bobine"][0]
        self.assertEqual((bob["societa"], bob["comune"]), (False, False))

    def test_limite_ai_tentativi_di_accesso(self):
        cl = TestClient(self.app)
        for _ in range(5):
            self.assertEqual(cl.post("/api/login", json={"nome": "Carla", "password": "sbagliata"}).status_code, 401)
        r = cl.post("/api/login", json={"nome": "carla", "password": PW["Carla"]})      # anche con quella giusta
        self.assertEqual(r.status_code, 429)
        self.assertIn("Troppi tentativi", r.json()["detail"])
        self.assertTrue(int(r.headers["retry-after"]) > 0)
        self.assertEqual(cl.post("/api/login", json={"nome": "Bruno", "password": PW["Bruno"]}).status_code, 200)   # gli altri entrano
        self.assertEqual(self.c["Carla"].get("/api/me").status_code, 200)               # e chi era dentro resta dentro
        self.app.state.freno._errori.clear()                                              # passato il quarto d'ora
        self.assertEqual(cl.post("/api/login", json={"nome": "Carla", "password": PW["Carla"]}).status_code, 200)
        # un accesso riuscito azzera il conto degli errori
        for _ in range(4):
            cl.post("/api/login", json={"nome": "Carla", "password": "sbagliata"})
        self.assertEqual(cl.post("/api/login", json={"nome": "Carla", "password": PW["Carla"]}).status_code, 200)
        for _ in range(4):
            self.assertEqual(cl.post("/api/login", json={"nome": "Carla", "password": "sbagliata"}).status_code, 401)
        # anche la password attuale sbagliata in "Cambia password" è frenata
        for _ in range(5):
            self.assertEqual(self.c["Bruno"].post("/api/password", json={"vecchia": "no", "nuova": "nuova-password-1"}).status_code, 403)
        self.assertEqual(self.c["Bruno"].post("/api/password", json={"vecchia": PW["Bruno"], "nuova": "nuova-password-1"}).status_code, 429)

    def test_intestazioni_di_sicurezza(self):
        for percorso in ("/", "/api/salute", "/js/base.js"):
            h = TestClient(self.app).get(percorso).headers
            self.assertEqual((h["x-content-type-options"], h["x-frame-options"], h["referrer-policy"]), ("nosniff", "DENY", "same-origin"), percorso)
            self.assertIn("script-src 'self'", h["content-security-policy"])
            self.assertIn("frame-ancestors 'none'", h["content-security-policy"])
        # l'interfaccia non deve avere codice in linea, altrimenti la regola la blocca
        import os, re
        web = os.path.join(os.path.dirname(__file__), "..", "web")
        with open(os.path.join(web, "index.html"), encoding="utf-8") as f:
            self.assertEqual(re.findall(r"<script(?![^>]*\bsrc=)", f.read()), [])
        for nome in sorted(os.listdir(os.path.join(web, "js"))):
            with open(os.path.join(web, "js", nome), encoding="utf-8") as f:
                self.assertEqual(re.findall(r"\son(?:click|change|submit|input|load|error)=", f.read()), [], nome)

    def test_stampa_a_nome_di_altri_solo_admin_e_gestore(self):
        b = self.bobina()
        r = self.stampa("Carla", b, chi="Anna")
        self.assertEqual(r.status_code, 403)
        self.assertIn("Anna", r.json()["detail"])
        self.assertIn("Bruno", r.json()["detail"])                                  # dice chi può farlo: il gestore
        self.assertEqual(self.c["Carla"].post("/api/stampe/anteprima", json={"chi": "Bruno", "consumi": [{"bobina_id": b, "grammi": "1"}], "ore": "1"}).status_code, 403)
        sid = self.stampa("Anna", b, chi="Carla").json()["id"]                 # l'amministratore sì
        self.assertEqual(self.c["Carla"].get(f"/api/stampe/{sid}").json()["chi"], "Carla")
        # 0.10.1: anche il gestore della stampante (ha la macchina in casa e lancia le stampe degli altri)
        r = self.stampa("Bruno", b, chi="Carla")
        self.assertEqual(r.status_code, 201, r.text)
        s = self.c["Carla"].get(f"/api/stampe/{r.json()['id']}").json()
        self.assertEqual((s["chi"], s["creata_da"]), ("Carla", "Bruno"))
        self.assertEqual(self.c["Bruno"].post("/api/stampe/anteprima", json={"chi": "Anna", "consumi": [{"bobina_id": b, "grammi": "1"}], "ore": "1"}).status_code, 200)
        # il permesso segue il gestore: se l'amministratore lo cambia, passa al nuovo
        self.assertEqual(self.c["Anna"].put("/api/gestore", json={"nome": "Carla"}).status_code, 200)
        self.assertEqual(self.stampa("Bruno", b, chi="Carla").status_code, 403)
        self.assertEqual(self.stampa("Carla", b, chi="Bruno").status_code, 201)
        self.assertEqual(self.c["Anna"].put("/api/gestore", json={"nome": "Bruno"}).status_code, 200)
        # una stampa già intestata a un altro (registrata prima della 0.9.3) si corregge senza cambiarle intestatario
        mia = self.stampa("Carla", b).json()["id"]
        self.app.state.conn.execute("UPDATE stampe SET chi = 'Bruno' WHERE id = ?", (mia,)); self.app.state.conn.commit()
        corpo = {"consumi": [{"bobina_id": b, "grammi": "100"}], "ore": "2"}
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{mia}", json={**corpo, "chi": "Bruno", "voto": 4}).status_code, 200)
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{mia}", json={**corpo, "chi": "Anna"}).status_code, 403)

    def test_prenotazioni_passate_senza_stampa(self):
        from datetime import datetime, timedelta
        b = self.bobina()
        ieri = datetime.now() - timedelta(days=1)
        t = lambda d: d.isoformat(timespec="minutes")
        conn = self.app.state.conn
        for pid, chi, ini in (("pr-a", "Carla", ieri), ("pr-b", "Carla", ieri - timedelta(days=3)), ("pr-m", "Bruno", ieri - timedelta(days=5)),
                              ("pr-v", "Carla", ieri - timedelta(days=40))):
            conn.execute("INSERT INTO prenotazioni(id, chi, inizio, fine, descrizione) VALUES (?,?,?,?,?)", (pid, chi, t(ini), t(ini + timedelta(hours=2)), "Vaso"))
        conn.commit()
        da = lambda chi: [p["id"] for p in self.c[chi].get("/api/riepilogo").json()["da_registrare"]]
        self.assertEqual(da("Carla"), ["pr-b", "pr-a"])                  # le sue, non quelle di altri né le vecchie
        self.assertEqual(da("Bruno"), ["pr-m"])
        # registrando la stampa di quel giorno l'avviso sparisce da solo
        self.assertEqual(self.stampa("Carla", b, data=ieri.date().isoformat()).status_code, 201)
        self.assertEqual(da("Carla"), ["pr-b"])
        # oppure si risponde "non stampata" (solo chi l'ha fatta o l'amministratore)
        self.assertEqual(self.c["Bruno"].post("/api/prenotazioni/pr-b/non-stampata").status_code, 403)
        self.assertEqual(self.c["Carla"].post("/api/prenotazioni/pr-b/non-stampata").status_code, 200)
        self.assertEqual(da("Carla"), [])
        self.assertEqual(self.c["Anna"].post("/api/prenotazioni/pr-m/non-stampata").status_code, 200)
        self.assertEqual(da("Bruno"), [])
        self.assertEqual(self.c["Carla"].post("/api/prenotazioni/boh/non-stampata").status_code, 404)

    def test_esportazione_dei_dati(self):
        import io, os, sqlite3, tempfile, zipfile
        b = self.bobina()
        sid = self.stampa("Carla", b).json()["id"]
        foto = b"\xff\xd8\xff" + os.urandom(3000)
        aid = self.c["Carla"].post("/api/allegati", json={"nome": "foto.jpg", "dimensione": len(foto), "stampa_id": sid}).json()["id"]
        self.assertEqual(self.c["Carla"].put(f"/api/allegati/{aid}/pezzo?offset=0", content=foto).status_code, 200)
        self.assertEqual(self.c["Carla"].post(f"/api/allegati/{aid}/fine").status_code, 200)
        self.assertEqual(self.c["Carla"].get("/api/esporta").status_code, 403)               # solo l'amministratore
        self.assertEqual(TestClient(self.app).get("/api/esporta").status_code, 401)
        r = self.c["Anna"].get("/api/esporta")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIn("stampante3d-dati-", r.headers["content-disposition"])
        z = zipfile.ZipFile(io.BytesIO(r.content))
        self.assertIsNone(z.testzip())
        nomi = z.namelist()
        self.assertEqual(nomi[:2], ["LEGGIMI.txt", "stampante.db"])
        dentro = [n for n in nomi if n.startswith("allegati/")]
        self.assertEqual(len(dentro), 1)
        self.assertEqual(z.read(dentro[0]), foto)
        with tempfile.TemporaryDirectory() as d:
            z.extract("stampante.db", d)
            copia = sqlite3.connect(os.path.join(d, "stampante.db"))
            self.assertEqual(copia.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(copia.execute("SELECT count(*) FROM sessioni").fetchone()[0], 0)   # nessun accesso aperto nella copia
            self.assertEqual(copia.execute("SELECT count(*) FROM stampe").fetchone()[0], 1)
            copia.close()
        self.assertEqual(self.c["Anna"].get("/api/me").status_code, 200)                  # le sessioni vere restano
        solo_db = zipfile.ZipFile(io.BytesIO(self.c["Anna"].get("/api/esporta?allegati=false").content))
        self.assertEqual(solo_db.namelist(), ["LEGGIMI.txt", "stampante.db"])
        self.assertEqual([f for f in os.listdir(tempfile.gettempdir()) if f.startswith("esporta-")], [])   # niente copie lasciate in giro
        self.assertIn("dati esportati", [x["azione"] for x in self.c["Carla"].get("/api/registro").json()])


class TestGruppoGenerico010(unittest.TestCase):
    """0.10.0: nel codice non c'è più niente del gruppo d'origine. Soci, regole di partenza, nome dell'app e
    copertina stanno nei dati; un gruppo nuovo parte da valori generici, quello d'origine non cambia."""

    def app_con(self, soci, percorso=":memory:"):
        from unittest import mock
        with mock.patch.dict(os.environ, {"STAMPANTE_SOCI": soci}):
            app = crea_app(percorso, cookie_secure=False)
        self.addCleanup(app.state.conn.close)
        return app

    def entra(self, app, nome):
        app.state.conn.execute("UPDATE persone SET pw_hash = ? WHERE nome = ?", (hash_password("password-di-prova"), nome))
        app.state.conn.commit()
        cl = TestClient(app)
        self.assertEqual(cl.post("/api/login", json={"nome": nome, "password": "password-di-prova"}).status_code, 200)
        return cl

    def test_gruppo_nuovo_di_due_persone(self):
        app = self.app_con("Anna:#111111:admin, Bruno:#222222:ospite")
        anna, bruno = self.entra(app, "Anna"), self.entra(app, "Bruno")
        self.assertEqual([(p["nome"], p["colore"], p["admin"]) for p in anna.get("/api/persone").json()], [("Anna", "#111111", 1), ("Bruno", "#222222", 0)])
        regole = anna.get("/api/regole").json()
        self.assertEqual((regole["ospite"], regole["prezzo_kwh"], regole["soglia_pareggio"], regole["ore_minime_prenotazione"]), ("Bruno", "0.30", "20", "3"))
        self.assertEqual(len(regole["storico"]), 1)                       # le regole di partenza stanno nel database
        self.assertEqual(anna.get("/api/posizioni").json()["gestore"], "Bruno")
        # aspetto generico: nessun nome, nessuna foto
        asp = TestClient(app).get("/api/aspetto").json()                  # anche senza accesso (schermata di ingresso)
        self.assertEqual(asp, {"marchio": "Stampante 3D", "titolo": "La nostra stampante",
                               "descrizione": "Conti, bobine e prenotazioni della stampante condivisa.", "valuta": "€", "copertina": None})
        self.assertEqual(TestClient(app).get("/api/aspetto/copertina").status_code, 404)
        pagina = TestClient(app).get("/").text
        self.assertIn('<span class="marchio-barra solo-pc">Stampante 3D</span>', pagina)
        self.assertNotIn("__MARCHIO__", pagina)
        # i conti funzionano in due: bobina pagata da tutti, chi la usa dà la metà all'altro; corrente a chi ospita
        b = anna.post("/api/bobine", json={"materiale": "PLA", "marca": "X", "colore_nome": "Nero", "prezzo": "20", "pagata_da": "Tutti"}).json()["id"]
        self.assertEqual(anna.post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": "100"}], "ore": "0"}).status_code, 201)
        self.assertEqual(bruno.get("/api/conti").json()["saldi"], {"Anna": "-1.00", "Bruno": "1.00"})

    def test_senza_ospite_indicato_ospita_il_primo(self):
        app = self.app_con("Anna:#111111:admin,Bruno,Carla:#333333")
        anna = self.entra(app, "Anna")
        self.assertEqual(anna.get("/api/regole").json()["ospite"], "Anna")
        self.assertEqual([p["colore"] for p in anna.get("/api/persone").json()], ["#111111", "#888888", "#333333"])

    def test_database_vuoto_senza_soci_parte_lo_stesso(self):
        app = self.app_con("")
        cl = TestClient(app)
        self.assertEqual(cl.get("/api/salute").status_code, 200)
        self.assertEqual(cl.get("/api/registrazione").json()["nomi_liberi"], [])
        self.assertEqual(cl.get("/").status_code, 200)
        self.assertEqual(cl.get("/api/aspetto").json()["marchio"], "Stampante 3D")

    def test_i_soci_gia_presenti_non_cambiano(self):
        import tempfile
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            percorso = os.path.join(d, "g.db")
            app = self.app_con("Anna:#111111:admin,Bruno:#222222:ospite", percorso)
            anna = self.entra(app, "Anna")
            self.assertEqual(anna.put("/api/regole", json={"prezzo_kwh": "0.41", "valide_dal": "2020-01-01"}).status_code, 200)
            app.state.conn.close()
            # riavvio con la variabile cambiata: colori e ruoli di chi c'è restano, chi manca viene aggiunto
            app = self.app_con("Anna:#999999,Bruno:#999999:admin,Carla:#333333:ospite", percorso)
            anna = self.entra(app, "Anna")
            self.assertEqual([(p["nome"], p["colore"], p["admin"]) for p in anna.get("/api/persone").json()],
                             [("Anna", "#111111", 1), ("Bruno", "#222222", 0), ("Carla", "#333333", 0)])
            regole = anna.get("/api/regole").json()
            self.assertEqual((regole["ospite"], regole["prezzo_kwh"]), ("Bruno", "0.41"))      # regole già scelte: intoccate

    def vecchio_database(self, d, con_regole=None):
        """Un database com'era prima della 0.10 (schema di partenza, soci già dentro, regole mai salvate)."""
        import sqlite3, json
        from app.db import SCHEMA
        percorso = os.path.join(d, "origine.db")
        v = sqlite3.connect(percorso)
        v.executescript(SCHEMA)
        v.execute("INSERT INTO persone(nome, colore, pw_hash, admin) VALUES ('Anna','#2F5DA8','',1),('Bruno','#8A4FBF','',0),('Carla','#13838F','',0)")
        v.execute("INSERT INTO bobine VALUES ('bob-1','PLA basic nero','PLA','#000000','20',1000,'Bruno',1,'2026-11-01',NULL,0)")
        v.execute("INSERT INTO stampe VALUES ('st-1','2026-11-02','Carla','10','riuscita','', 'Carla','2026-11-02T10:00')")
        v.execute("INSERT INTO consumi VALUES ('st-1','bob-1','100')")
        if con_regole:
            v.execute("INSERT INTO impostazioni VALUES ('regole_storico', ?)", (json.dumps(con_regole),))
        v.commit(); v.close()
        return percorso

    def test_database_di_prima_della_010(self):
        import tempfile
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            app = self.app_con("", self.vecchio_database(d))              # nessuna variabile: i soci sono già nei dati
            cl = self.entra(app, "Anna")
            regole = cl.get("/api/regole").json()                           # le predefinite, ospite la prima persona
            self.assertEqual({k: regole[k] for k in ("ospite", "consumo_kw", "prezzo_kwh", "corrente", "bobine_comuni", "soglia_pareggio", "ripartizione_spese")},
                             {"ospite": "Anna", "consumo_kw": "0.35", "prezzo_kwh": "0.30", "corrente": "ore", "bobine_comuni": "a_consumo",
                              "soglia_pareggio": "20", "ripartizione_spese": "uso"})
            self.assertEqual(cl.get("/api/posizioni").json()["gestore"], "Anna")
            # 100 g a 0,02 €/g a Bruno (la bobina è sua) + 10 h × 0,35 kW × 0,30 €/kWh = 1,05 ad Anna (ospita)
            self.assertEqual(cl.get("/api/conti").json()["saldi"], {"Anna": "1.05", "Bruno": "2.00", "Carla": "-3.05"})
            asp = cl.get("/api/aspetto").json()
            self.assertEqual((asp["marchio"], asp["titolo"], asp["valuta"]), ("Stampante 3D", "La nostra stampante", "€"))
            self.assertEqual(asp["descrizione"], "Conti, bobine e prenotazioni della stampante di Anna, Bruno e Carla.")
            # la foto (copiata nei dati dalla 0.10.0, che la trovava tra i file dell'app) è quella in dati/aspetto:
            # resta al riavvio; tolta dall'amministratore, non ritorna
            self.assertIsNone(asp["copertina"])
            foto = b"\xff\xd8\xff\xe0" + b"la nostra foto" * 40
            os.makedirs(os.path.join(d, "aspetto"))
            with open(os.path.join(d, "aspetto", "copertina.jpg"), "wb") as f:
                f.write(foto)
            app.state.conn.close()
            app = self.app_con("", os.path.join(d, "origine.db"))
            cl = self.entra(app, "Anna")
            self.assertEqual(TestClient(app).get("/api/aspetto/copertina").content, foto)
            self.assertEqual(cl.delete("/api/aspetto/copertina").json()["copertina"], None)
            app.state.conn.close()
            app = self.app_con("", os.path.join(d, "origine.db"))
            self.assertIsNone(TestClient(app).get("/api/aspetto").json()["copertina"])

    def test_regole_gia_salvate_non_si_toccano(self):
        import tempfile
        mie = [{"dal": "2000-01-01", "chi": "Anna", "valori": {"ospite": "Carla", "consumo_kw": "0.2", "prezzo_kwh": "0.5", "corrente": "ore",
                                                                    "forfait_mensile": "0", "bobine_comuni": "a_consumo", "soglia_pareggio": "50", "ripartizione_spese": "uguale"}}]
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            app = self.app_con("", self.vecchio_database(d, mie))
            regole = self.entra(app, "Anna").get("/api/regole").json()
            self.assertEqual((regole["ospite"], regole["prezzo_kwh"], regole["soglia_pareggio"], len(regole["storico"])), ("Carla", "0.5", "50", 1))


class TestAspetto010(Base):
    """0.10.0: nome, titolo, valuta e immagine di copertina li sceglie l'amministratore, per tutti."""
    JPEG = b"\xff\xd8\xff\xe0" + b"immagine di prova" * 50

    def test_testi_e_valuta(self):
        self.assertEqual(self.c["Carla"].put("/api/aspetto", json={"marchio": "Mio"}).status_code, 403)
        r = self.c["Anna"].put("/api/aspetto", json={"marchio": "  Lab <b>3D</b> ", "valuta": "CHF"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual((r.json()["marchio"], r.json()["valuta"], r.json()["titolo"]), ("Lab <b>3D</b>", "CHF", "La nostra stampante"))
        self.assertEqual(TestClient(self.app).get("/api/aspetto").json()["valuta"], "CHF")
        self.assertIn("Lab &lt;b&gt;3D&lt;/b&gt;", TestClient(self.app).get("/").text)       # nella pagina, senza poter iniettare codice
        for sbagliato in ({"marchio": "   "}, {"marchio": "x" * 25}, {"valuta": ""}, {"valuta": "EURO!"}, {"titolo": "t" * 41}):
            self.assertEqual(self.c["Anna"].put("/api/aspetto", json=sbagliato).status_code, 422, sbagliato)
        self.assertEqual(self.c["Anna"].put("/api/aspetto", json={"descrizione": ""}).json()["descrizione"],
                         "Conti, bobine e prenotazioni della stampante condivisa.")          # vuota = quella predefinita
        self.assertIn("aspetto modificato", [x["azione"] for x in self.c["Carla"].get("/api/registro").json()])

    def test_immagine_di_copertina(self):
        cl, nessuno = self.c["Anna"], TestClient(self.app)
        self.assertIsNone(nessuno.get("/api/aspetto").json()["copertina"])
        self.assertEqual(nessuno.get("/api/aspetto/copertina").status_code, 404)
        self.assertEqual(self.c["Carla"].put("/api/aspetto/copertina", content=self.JPEG).status_code, 403)
        self.assertEqual(nessuno.put("/api/aspetto/copertina", content=self.JPEG).status_code, 401)
        self.assertEqual(cl.put("/api/aspetto/copertina", content=b"\x89PNG non va bene").status_code, 415)
        self.assertEqual(cl.put("/api/aspetto/copertina", content=b"\xff\xd8\xff" + b"0" * (3 * 1024 * 1024)).status_code, 413)
        r = cl.put("/api/aspetto/copertina", content=self.JPEG)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIsNotNone(r.json()["copertina"])
        vista = nessuno.get(f"/api/aspetto/copertina?v={r.json()['copertina']}")              # anche senza accesso
        self.assertEqual((vista.status_code, vista.content, vista.headers["content-type"]), (200, self.JPEG, "image/jpeg"))
        self.assertIn("public", vista.headers["cache-control"])                                # ha la versione nell'indirizzo
        self.assertEqual(self.c["Carla"].delete("/api/aspetto/copertina").status_code, 403)
        self.assertIsNone(cl.delete("/api/aspetto/copertina").json()["copertina"])
        self.assertEqual(nessuno.get("/api/aspetto/copertina").status_code, 404)
        self.assertEqual(cl.delete("/api/aspetto/copertina").status_code, 200)                 # già tolta: nessun errore
        azioni = [x["azione"] for x in cl.get("/api/registro").json()]
        self.assertEqual((azioni.count("copertina cambiata"), azioni.count("copertina tolta")), (1, 1))

    def test_nel_codice_non_c_e_niente_del_gruppo_d_origine(self):
        """I nomi da cercare stanno in tests/nomi_privati.txt, che resta nel repository privato (nella copia pubblica
        il file non c'è e il controllo si salta)."""
        import glob, re
        elenco = os.path.join(os.path.dirname(__file__), "nomi_privati.txt")
        if not os.path.exists(elenco):
            self.skipTest("nessun elenco di nomi privati")
        vietati = [r.strip() for r in open(elenco, encoding="utf-8") if r.strip() and not r.startswith("#")]
        radice = os.path.join(os.path.dirname(__file__), "..")
        file = glob.glob(os.path.join(radice, "app", "**", "*.py"), recursive=True) + glob.glob(os.path.join(radice, "web", "**", "*.*"), recursive=True) \
            + glob.glob(os.path.join(radice, "..", "motore", "conti_stampante", "*.py")) + [os.path.join(radice, "crea_utenti.py")]
        trovati = []
        for percorso in file:
            if not percorso.endswith((".py", ".js", ".html", ".css", ".webmanifest")):
                continue
            with open(percorso, encoding="utf-8") as f:
                testo = f.read()
            trovati += [f"{os.path.basename(percorso)}: {m}" for m in re.findall("|".join(map(re.escape, vietati)), testo)]
        self.assertEqual(trovati, [])


class TestSoci0101(Base):
    """0.10.1: soci gestiti dall'app. Chi entra non riscrive i conti di prima, chi esce non paga le spese di dopo."""

    def test_nuovo_socio_con_invito_personale(self):
        self.assertEqual(self.c["Carla"].post("/api/persone", json={"nome": "Dario"}).status_code, 403)
        for sbagliato in ("  ", "Da:rio", "x" * 25, "bruno", "Tutti"):
            self.assertIn(self.c["Anna"].post("/api/persone", json={"nome": sbagliato}).status_code, (409, 422), sbagliato)
        r = self.c["Anna"].post("/api/persone", json={"nome": " Dario ", "colore": "#AA5500"})
        self.assertEqual(r.status_code, 201, r.text)
        invito = r.json()["invito"]
        elenco = {p["nome"]: p for p in self.c["Anna"].get("/api/persone").json()}
        self.assertEqual((elenco["Dario"]["colore"], elenco["Dario"]["registrato"], elenco["Dario"]["attivo"], elenco["Dario"]["invito"]),
                         ("#AA5500", False, True, invito))
        self.assertIsNone({p["nome"]: p for p in self.c["Carla"].get("/api/persone").json()}["Dario"]["invito"])   # il link lo vede solo l'admin
        nuovo = TestClient(self.app)
        self.assertNotIn("Dario", nuovo.get("/api/registrazione").json()["nomi_liberi"])     # non lo può prendere chiunque
        self.assertEqual(nuovo.post("/api/registrazione", json={"nome": "Dario", "password": "password-dario"}).status_code, 403)
        self.assertEqual(nuovo.post("/api/registrazione", json={"nome": "Dario", "password": "password-dario", "codice": "sbagliato"}).status_code, 403)
        self.assertEqual(nuovo.get("/api/invito/sbagliato").status_code, 404)
        self.assertEqual(nuovo.get(f"/api/invito/{invito}").json(), {"nome": "Dario"})
        # un invito nuovo annulla il precedente
        secondo = self.c["Anna"].post("/api/persone/Dario/invito").json()["invito"]
        self.assertEqual(nuovo.post("/api/registrazione", json={"nome": "Dario", "password": "password-dario", "codice": invito}).status_code, 403)
        self.assertEqual(nuovo.post("/api/registrazione", json={"nome": "Dario", "password": "password-dario", "codice": secondo}).status_code, 200)
        self.assertEqual(nuovo.get("/api/me").json()["nome"], "Dario")
        self.assertEqual(self.c["Anna"].post("/api/persone/Dario/invito").status_code, 409)   # ha già un accesso
        # invito scaduto
        r = self.c["Anna"].post("/api/persone", json={"nome": "Elena"})
        self.app.state.conn.execute("UPDATE persone SET invito_scade = '2020-01-01T00:00:00' WHERE nome = 'Elena'"); self.app.state.conn.commit()
        self.assertEqual(TestClient(self.app).get(f"/api/invito/{r.json()['invito']}").status_code, 404)
        self.assertEqual(TestClient(self.app).post("/api/registrazione", json={"nome": "Elena", "password": "password-elena", "codice": r.json()["invito"]}).status_code, 403)
        self.assertTrue({p["nome"]: p for p in self.c["Anna"].get("/api/persone").json()}["Elena"]["invito_scaduto"])

    def test_chi_entra_non_riscrive_i_conti_di_prima(self):
        from datetime import date, timedelta
        ieri, oggi = (date.today() - timedelta(days=1)).isoformat(), date.today().isoformat()
        b = self.bobina(prezzo="30")                                                     # di Bruno
        corpo = lambda giorno: {"consumi": [{"bobina_id": b, "grammi": "300"}], "ore": "0", "comune": True, "data": giorno}
        self.assertEqual(self.c["Bruno"].post("/api/stampe", json=corpo(ieri)).status_code, 201)             # 9 € in tre
        self.assertEqual(self.c["Anna"].post("/api/spese", json={"importo": "12", "descrizione": "Ugello", "ripartizione": "uguale", "data": ieri}).status_code, 201)
        prima = self.c["Anna"].get("/api/conti").json()["saldi"]
        self.assertEqual(prima, {"Anna": "5.00", "Bruno": "2.00", "Carla": "-7.00"})
        self.assertEqual(self.c["Anna"].post("/api/persone", json={"nome": "Dario"}).status_code, 201)    # entra oggi
        dopo = self.c["Anna"].get("/api/conti").json()["saldi"]
        self.assertEqual(dopo, {**prima, "Dario": "0.00"})                                # niente di ieri è stato ridiviso
        # da oggi divide in quattro: 12 € di stampa comune → 3 a testa; anteprima coerente
        ant = self.c["Bruno"].post("/api/stampe/anteprima", json={**corpo(oggi), "consumi": [{"bobina_id": b, "grammi": "400"}]}).json()
        self.assertEqual((ant["quota_a_testa"], ant["soci"]), ("3.00", 4))
        self.assertEqual(self.c["Bruno"].post("/api/stampe", json={**corpo(oggi), "consumi": [{"bobina_id": b, "grammi": "400"}]}).status_code, 201)
        self.assertEqual(self.c["Anna"].get("/api/conti").json()["saldi"], {"Anna": "2.00", "Bruno": "11.00", "Carla": "-10.00", "Dario": "-3.00"})
        # con una data d'ingresso passata, entra da allora (scelta dell'amministratore)
        self.assertEqual(self.c["Anna"].post("/api/persone", json={"nome": "Elena", "dal": "2099-01-01"}).status_code, 422)

    def test_chi_esce_resta_nei_conti_ma_non_paga_dopo(self):
        from datetime import date, timedelta
        ieri = date.today() - timedelta(days=1)
        self.assertEqual(self.c["Anna"].post("/api/persone", json={"nome": "Dario", "dal": (ieri - timedelta(days=30)).isoformat()}).status_code, 201)
        self.assertEqual(self.c["Anna"].post("/api/spese", json={"importo": "12", "descrizione": "Ugello", "ripartizione": "uguale", "data": ieri.isoformat()}).status_code, 201)
        saldi = lambda: self.c["Anna"].get("/api/conti").json()["saldi"]
        self.assertEqual(saldi(), {"Anna": "9.00", "Bruno": "-3.00", "Carla": "-3.00", "Dario": "-3.00"})
        # vincoli: non sé stessi, non chi ospita o gestisce la stampante, solo l'amministratore
        self.assertEqual(self.c["Carla"].post("/api/persone/Dario/esce", json={}).status_code, 403)
        self.assertEqual(self.c["Anna"].post("/api/persone/Anna/esce", json={}).status_code, 422)
        r = self.c["Anna"].post("/api/persone/Bruno/esce", json={})
        self.assertEqual(r.status_code, 409)
        self.assertIn("ospita", r.json()["detail"])
        self.assertEqual(self.c["Anna"].post("/api/persone/Carla/esce", json={"giorno": ieri.isoformat()}).status_code, 200)   # ieri l'ultimo giorno
        self.assertEqual(saldi(), {"Anna": "9.00", "Bruno": "-3.00", "Carla": "-3.00", "Dario": "-3.00"})                      # i suoi conti restano
        self.assertEqual(self.c["Carla"].get("/api/me").status_code, 401)                                                           # ma non entra più
        r = TestClient(self.app).post("/api/login", json={"nome": "Carla", "password": PW["Carla"]})
        self.assertEqual((r.status_code, "non fai più parte" in r.json()["detail"].lower()), (403, True))
        elenco = {p["nome"]: p for p in self.c["Anna"].get("/api/persone").json()}
        self.assertEqual((elenco["Carla"]["attivo"], elenco["Carla"]["uscito"], elenco["Carla"]["al"]), (False, True, ieri.isoformat()))
        # una spesa di oggi si divide tra i tre rimasti
        self.assertEqual(self.c["Anna"].post("/api/spese", json={"importo": "9", "descrizione": "Colla", "ripartizione": "uguale"}).status_code, 201)
        self.assertEqual(saldi(), {"Anna": "15.00", "Bruno": "-6.00", "Carla": "-3.00", "Dario": "-6.00"})
        # non lo si sceglie più per cose nuove, ma con lui si pareggia ancora
        b = self.bobina()
        self.assertEqual(self.c["Anna"].post("/api/stampe", json={"chi": "Carla", "consumi": [{"bobina_id": b, "grammi": "1"}], "ore": "1"}).status_code, 422)
        self.assertEqual(self.c["Anna"].post("/api/spese", json={"importo": "5", "descrizione": "x", "pagata_da": "Carla"}).status_code, 422)
        self.assertEqual(self.c["Anna"].put("/api/gestore", json={"nome": "Carla"}).status_code, 422)
        self.assertEqual(self.c["Anna"].post("/api/pagamenti", json={"controparte": "Carla", "importo": "3", "verso": "ricevuto"}).status_code, 201)
        self.assertEqual(saldi()["Carla"], "0.00")
        # rientra: torna socio e può entrare
        self.assertEqual(self.c["Anna"].post("/api/persone/Carla/rientra").status_code, 200)
        self.assertEqual(TestClient(self.app).post("/api/login", json={"nome": "Carla", "password": PW["Carla"]}).status_code, 200)
        azioni = [x["azione"] for x in self.c["Anna"].get("/api/registro").json()]
        self.assertTrue({"nuovo socio", "socio uscito", "socio rientrato"} <= set(azioni))

    def test_amministratori_colore_ed_eliminazione(self):
        self.assertEqual(self.c["Carla"].put("/api/persone/Carla", json={"colore": "#123456"}).status_code, 200)       # il proprio colore
        self.assertEqual(self.c["Carla"].put("/api/persone/Bruno", json={"colore": "#123456"}).status_code, 403)
        self.assertEqual(self.c["Carla"].put("/api/persone/Carla", json={"admin": True}).status_code, 403)
        self.assertEqual(self.c["Anna"].put("/api/persone/Anna", json={"admin": False}).status_code, 409)        # resta almeno un admin
        self.assertEqual(self.c["Anna"].put("/api/persone/Carla", json={"admin": True}).status_code, 200)
        self.assertEqual(self.c["Carla"].get("/api/me").json()["admin"], 1)
        self.assertEqual(self.c["Carla"].put("/api/persone/Anna", json={"admin": False}).status_code, 200)
        self.assertEqual(self.c["Anna"].post("/api/persone", json={"nome": "Dario"}).status_code, 403)
        # eliminare: solo chi non ha lasciato tracce
        self.assertEqual(self.c["Carla"].post("/api/persone", json={"nome": "Sbaglio"}).status_code, 201)
        self.assertEqual(self.c["Carla"].delete("/api/persone/Sbaglio").status_code, 200)
        self.assertNotIn("Sbaglio", [p["nome"] for p in self.c["Carla"].get("/api/persone").json()])
        self.bobina(chi="Anna")
        r = self.c["Carla"].delete("/api/persone/Anna")
        self.assertEqual(r.status_code, 409)
        self.assertIn("bobine", r.json()["detail"])
        self.assertEqual(self.c["Carla"].delete("/api/persone/Carla").status_code, 422)

    def test_dispositivi_collegati(self):
        telefono = TestClient(self.app, headers={"user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36"})
        self.assertEqual(telefono.post("/api/login", json={"nome": "Carla", "password": PW["Carla"]}).status_code, 200)
        mie = telefono.get("/api/sessioni").json()
        self.assertEqual(len(mie), 2)
        questa = [s for s in mie if s["questa"]]
        self.assertEqual((len(questa), questa[0]["dispositivo"]), (1, "Chrome su Android"))
        self.assertTrue(all(len(s["id"]) == 16 and s["creata"] for s in mie))
        self.assertNotIn("token", mie[0])
        altra = [s for s in mie if not s["questa"]][0]["id"]
        self.assertEqual(self.c["Bruno"].delete(f"/api/sessioni/{altra}").status_code, 404)        # non quelle degli altri
        self.assertEqual(telefono.delete(f"/api/sessioni/{altra}").json(), {"ok": True, "questa": False})
        self.assertEqual(self.c["Carla"].get("/api/me").status_code, 401)
        self.assertEqual(telefono.get("/api/me").status_code, 200)
        # "esci dagli altri dispositivi"
        pc = self._login("Carla")
        self.assertEqual(telefono.post("/api/sessioni/chiudi-le-altre").json(), {"chiuse": 1})
        self.assertEqual((pc.get("/api/me").status_code, telefono.get("/api/me").status_code), (401, 200))
        self.assertEqual(telefono.delete(f"/api/sessioni/{questa[0]['id']}").json()["questa"], True)
        self.assertEqual(telefono.get("/api/me").status_code, 401)


class TestCorrezioni0102(Base):
    """0.10.2: estratto che quadra, costi dell'Archivio come le Statistiche, Elimina per chi ha l'accesso, accessi vecchi."""

    def test_estratto_quadra_con_il_totale(self):
        mia = self.bobina(chi="Anna", materiale="PLA", prezzo="8.9", grammi=1000)          # 100 g = 0,89 €
        r = self.c["Anna"].post("/api/stampe", json={"consumi": [{"bobina_id": mia, "grammi": 100}], "ore": 1, "comune": True, "descrizione": "Gancio"})
        self.assertEqual(r.status_code, 201, r.text)
        e = next(x for x in self.c["Carla"].get("/api/conti").json()["estratto"] if x["titolo"] == "Gancio")
        fil = sorted(x["importo"] for x in e["righe"] if x["causale"] == "filamento")
        cor = sorted(x["importo"] for x in e["righe"] if x["causale"] == "corrente")
        self.assertEqual(fil, ["0.29", "0.30"])      # Bruno e Carla ad Anna: 2/3 di 0,89 = 0,59, non 0,60
        self.assertEqual(cor, ["0.03", "0.04"])      # Anna e Carla a Bruno: 2/3 di 0,105 = 0,07, non 0,08

    def test_estratto_in_ordine_di_ora(self):
        """1.4.0: più stampe nello stesso giorno, dalla più recente."""
        b = self.bobina(chi="Anna")
        for ora in ("20:00", "00:35", "23:10", "09:15", "14:40"):
            r = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 10}], "ore": 1, "data": "2026-11-20", "ora_inizio": ora, "descrizione": ora})
            self.assertEqual(r.status_code, 201, r.text)
        e = [x["titolo"] for x in self.c["Anna"].get("/api/conti").json()["estratto"] if x["tipo"] == "stampa"]
        self.assertEqual(e, ["23:10", "20:00", "14:40", "09:15", "00:35"])

    def test_costo_esatto_per_l_archivio(self):
        nero = self.bobina(chi="Bruno", materiale="PLA", prezzo="20", grammi=1000)          # 100 g = 2 € + 1 h di corrente 0,105
        for _ in range(2):
            self.assertEqual(self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": nero, "grammi": 100}], "ore": 1}).status_code, 201)
        stampe = self.c["Carla"].get("/api/stampe").json()
        self.assertEqual([s["costo"]["totale"] for s in stampe], ["2.11", "2.11"])            # 4,22 sommando gli arrotondati
        somma = sum(Decimal(s["costo"]["totale_esatto"]) for s in stampe)
        self.assertEqual(str(euro(somma)), self.c["Carla"].get("/api/statistiche").json()["totali"]["costo"])   # 4,21 in entrambi

    def test_elimina_socio_con_accesso_ma_senza_tracce(self):
        invito = self.c["Anna"].post("/api/persone", json={"nome": "Dario"}).json()["invito"]
        dario = TestClient(self.app)
        self.assertEqual(dario.post("/api/registrazione", json={"nome": "Dario", "password": "password-dario", "codice": invito}).status_code, 200)
        self.assertEqual(self.c["Anna"].delete("/api/persone/Dario").json(), {"ok": True})
        self.assertEqual(dario.get("/api/me").status_code, 401)
        self.assertNotIn("Dario", [p["nome"] for p in self.c["Anna"].get("/api/persone").json()])

    def test_accesso_precedente_all_aggiornamento(self):
        self.app.state.conn.execute("UPDATE sessioni SET dispositivo = NULL WHERE nome = 'Carla'"); self.app.state.conn.commit()
        self.assertEqual(self.c["Carla"].get("/api/sessioni").json()[0]["dispositivo"], "Accesso precedente all'aggiornamento")


class TestPosti0110(Base):
    """0.11.0: posizioni della stampante configurabili; la vecchia tabella `posizioni` resta allineata (ritorno indietro)."""

    def caricabile(self, **kw):
        b = self.bobina(**kw)
        self.c["Bruno"].post(f"/api/bobine/{b}/spool", json={"modo": "nuovo", "nuovo": {"marca": "Bambu Lab"}})
        return b

    def posti(self, chi="Carla"):
        return self.c[chi].get("/api/posizioni").json()["slot"]

    def vecchia(self):
        return {r["slot"]: r["materiale_id"] for r in self.app.state.conn.execute("SELECT slot, materiale_id FROM posizioni")}

    def test_nomi_di_partenza_e_permessi(self):
        self.assertEqual([p["slot"] for p in self.posti()], ["A1", "A2", "A3", "A4", "Esterno"])
        pos = self.c["Carla"].get("/api/posizioni").json()
        self.assertFalse(pos["puo_configurare"])
        self.assertTrue(self.c["Anna"].get("/api/posizioni").json()["puo_configurare"])      # amministratrice
        self.assertTrue(self.c["Bruno"].get("/api/posizioni").json()["puo_configurare"])     # gestore
        self.assertEqual(self.c["Carla"].post("/api/posti", json={"nome": "Rullo"}).status_code, 403)
        r = self.c["Anna"].post("/api/posti", json={"nome": "  Rullo   laterale "})
        self.assertEqual((r.status_code, r.json()["nome"]), (201, "Rullo laterale"))
        rullo = r.json()["id"]
        self.assertEqual(self.c["Bruno"].post("/api/posti", json={"nome": "a1"}).status_code, 409)   # nome già usato
        self.assertEqual(self.c["Bruno"].post("/api/posti", json={"nome": ""}).status_code, 422)
        self.assertEqual(self.c["Bruno"].put(f"/api/posti/{rullo}", json={"nome": "Esterno"}).status_code, 409)
        self.assertEqual(self.c["Bruno"].put(f"/api/posti/{rullo}", json={"nome": "Rullo"}).json()["nome"], "Rullo")
        self.assertEqual(self.c["Bruno"].post(f"/api/posti/{rullo}/sposta", json={"verso": "su"}).json()["cambiato"], True)
        self.assertEqual([p["slot"] for p in self.posti()], ["A1", "A2", "A3", "A4", "Rullo", "Esterno"])
        primo = self.posti()[0]["id"]
        self.assertFalse(self.c["Bruno"].post(f"/api/posti/{primo}/sposta", json={"verso": "su"}).json()["cambiato"])
        self.assertEqual(self.c["Carla"].delete(f"/api/posti/{rullo}").status_code, 403)
        self.assertEqual(self.c["Anna"].delete(f"/api/posti/{rullo}").json(), {"ok": True})
        self.assertNotIn("Rullo", [p["slot"] for p in self.posti()])
        azioni = [r["azione"] for r in self.c["Carla"].get("/api/registro?limite=10").json()]
        for a in ("posizione aggiunta", "posizione rinominata", "posizione spostata", "posizione tolta"):
            self.assertIn(a, azioni)

    def test_non_si_toglie_un_posto_pieno_ne_l_ultimo(self):
        b = self.caricabile()
        self.assertEqual(self.c["Bruno"].put("/api/posizioni/A2", json={"materiale_id": b}).status_code, 200)
        r = self.c["Bruno"].delete("/api/posti/posto-2")
        self.assertEqual(r.status_code, 409)
        self.assertIn("non è vuota", r.json()["detail"])
        for pid in ("posto-1", "posto-3", "posto-4", "posto-5"):
            self.assertEqual(self.c["Bruno"].delete(f"/api/posti/{pid}").status_code, 200)
        self.c["Bruno"].put("/api/posizioni/A2", json={"materiale_id": None})
        self.assertEqual(self.c["Bruno"].delete("/api/posti/posto-2").status_code, 409)       # ne resta almeno una

    def test_vecchia_tabella_allineata(self):
        nero, bianco = self.caricabile(colore_nome="Nero"), self.caricabile(colore_nome="Bianco")
        self.c["Bruno"].put("/api/posizioni/A1", json={"materiale_id": nero})
        self.assertEqual(self.vecchia()["AMS 1"], nero)                    # la 0.10.2 la vede in AMS 1
        self.c["Anna"].put("/api/posti/posto-1", json={"nome": "Sinistra"})
        self.assertEqual(self.posti()[0]["slot"], "Sinistra")
        self.assertEqual(next(b for b in self.c["Carla"].get("/api/bobine").json()["bobine"] if b["id"] == nero)["slot"], "Sinistra")
        rullo = self.c["Bruno"].post("/api/posti", json={"nome": "Rullo"}).json()["id"]
        self.c["Bruno"].put(f"/api/posizioni/{rullo}", json={"materiale_id": nero})            # spostata in un posto nuovo
        self.assertIsNone(self.vecchia()["AMS 1"])                         # per la 0.10.2 torna in magazzino
        self.assertIsNone(self.posti()[0]["materiale"])
        self.c["Bruno"].put("/api/posizioni/Esterno", json={"materiale_id": bianco})
        self.assertEqual(self.vecchia()["SUPPORTO"], bianco)
        r = self.c["Bruno"].put("/api/posizioni/Esterno", json={"materiale_id": nero, "sostituisci": True})
        self.assertEqual(r.json()["tornata_in_magazzino"], "PETG Bianco")
        self.assertEqual((self.vecchia()["SUPPORTO"], next(p for p in self.posti() if p["slot"] == "Esterno")["materiale"]["id"]), (nero, nero))
        self.c["Bruno"].post(f"/api/bobine/{nero}/esaurita", json={"conferma": True})
        self.assertEqual(self.vecchia()["SUPPORTO"], None)
        self.assertTrue(all(p["materiale"] is None for p in self.posti()))

    def test_prenotazione_vede_le_bobine_nei_posti_nuovi(self):
        b = self.caricabile()
        rullo = self.c["Bruno"].post("/api/posti", json={"nome": "Rullo"}).json()["id"]
        self.c["Bruno"].put(f"/api/posizioni/{rullo}", json={"materiale_id": b})
        r = self.c["Carla"].post("/api/prenotazioni", json={"inizio": "2030-03-04T10:00", "fine": "2030-03-04T12:00",
                                                            "materiali": [{"bobina_id": b}]})
        p = next(x for x in self.c["Carla"].get("/api/prenotazioni?dal=2030-01-01").json() if x["id"] == r.json()["id"])
        self.assertEqual(p["stato"], "presenti")


class TestConti110(Base):
    """1.1.0: chiusura del pareggio, dati chiusi, "come pagarmi", Excel, resoconto del mese."""

    def setUp(self):
        super().setUp()
        from datetime import timedelta
        self.oggi = date.today()
        self.ieri = (self.oggi - timedelta(days=1)).isoformat()
        self.prima = (self.oggi - timedelta(days=3)).isoformat()
        self.nero = self.bobina(chi="Bruno", materiale="PLA", prezzo="20", grammi=1000)            # 0,02 €/g

    def stampa(self, chi, grammi, ore, data=None, **kw):
        corpo = {"consumi": [{"bobina_id": self.nero, "grammi": grammi}], "ore": ore, **kw}
        if data:
            corpo["data"] = data
        return self.c[chi].post("/api/stampe", json=corpo)

    def saldi(self, chi="Carla"):
        return self.c[chi].get("/api/conti").json()["saldi"]

    def test_chiusura_ferma_i_conti_e_le_spese_dopo_contano_le_ore_nuove(self):
        self.assertEqual(self.stampa("Carla", "100", "2", self.prima).status_code, 201)
        prima = self.saldi()
        self.assertEqual(self.c["Carla"].post("/api/chiusure", json={"fino_al": self.ieri}).status_code, 403)
        self.assertEqual(self.c["Anna"].post("/api/chiusure", json={"fino_al": "2099-01-01"}).status_code, 422)
        # un pagamento da confermare impedisce la chiusura
        pid = self.c["Carla"].post("/api/pagamenti", json={"controparte": "Bruno", "importo": "1", "verso": "dato"}).json()["id"]
        r = self.c["Anna"].post("/api/chiusure", json={"fino_al": self.ieri})
        self.assertEqual(r.status_code, 409)
        self.assertIn("da confermare", r.json()["detail"])
        self.c["Carla"].delete(f"/api/pagamenti/{pid}")
        r = self.c["Anna"].post("/api/chiusure", json={"fino_al": self.ieri})
        self.assertEqual((r.status_code, r.json()["saldi"]), (201, prima))
        self.assertEqual(self.c["Anna"].post("/api/chiusure", json={"fino_al": self.ieri}).status_code, 409)   # già chiusi
        d = self.c["Carla"].get("/api/conti").json()
        self.assertEqual((d["saldi"], d["chiusura"]["fino_al"], d["chiusura"]["riporto"]), (prima, self.ieri, prima))
        self.assertEqual(d["estratto"], [])                                  # dopo la chiusura non è successo niente
        # dopo la chiusura: Bruno stampa 3 ore, Anna compra un ugello "in base all'uso": lo paga solo Bruno
        self.assertEqual(self.stampa("Bruno", "10", "3").status_code, 201)
        self.assertEqual(self.c["Anna"].post("/api/spese", json={"importo": "30", "descrizione": "Ugello", "ripartizione": "uso"}).status_code, 201)
        s = self.saldi()
        self.assertEqual(Decimal(s["Bruno"]), Decimal(prima["Bruno"]) - 30)    # le ore di Carla di prima non contano più
        self.assertEqual(Decimal(s["Anna"]), Decimal(prima["Anna"]) + 30)
        self.assertEqual(sum(Decimal(v) for v in s.values()), 0)
        self.assertEqual(self.c["Carla"].get("/api/conti").json()["perche"]["Carla"]["debiti"]["riporto"], str(-Decimal(prima["Carla"])))
        # riaprire: torna il calcolo su tutto lo storico (l'ugello si divide anche con le ore di Carla)
        ch = self.c["Anna"].get("/api/chiusure").json()["attiva"]["id"]
        self.assertEqual(self.c["Carla"].post(f"/api/chiusure/{ch}/riapri").status_code, 403)
        self.assertEqual(self.c["Anna"].post(f"/api/chiusure/{ch}/riapri").json(), {"ok": True})
        self.assertIsNone(self.c["Anna"].get("/api/chiusure").json()["attiva"])
        self.assertNotEqual(self.saldi()["Bruno"], s["Bruno"])
        azioni = [r["azione"] for r in self.c["Carla"].get("/api/registro?limite=20").json()]
        self.assertIn("conti chiusi", azioni)
        self.assertIn("chiusura riaperta", azioni)

    def test_dati_chiusi(self):
        sid = self.stampa("Carla", "100", "2", self.prima).json()["id"]
        spid = self.c["Anna"].post("/api/spese", json={"importo": "9", "descrizione": "Colla", "data": self.prima}).json()["id"]
        pid = self.c["Bruno"].post("/api/pagamenti", json={"controparte": "Carla", "importo": "1", "verso": "ricevuto", "data": self.prima}).json()["id"]
        self.c["Anna"].post("/api/chiusure", json={"fino_al": self.ieri})
        r = self.stampa("Carla", "5", "1", self.prima)
        self.assertEqual(r.status_code, 409)
        self.assertIn("Conti chiusi", r.json()["detail"])
        st = self.c["Carla"].get(f"/api/stampe/{sid}").json()
        base = {"consumi": [{"bobina_id": self.nero, "grammi": "100"}], "ore": "2", "data": self.prima, "chi": "Carla"}
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{sid}", json={**base, "note": "ok", "voto": 4}).status_code, 200)   # note e voto sì
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{sid}", json={**base, "ore": "3"}).status_code, 409)
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{sid}", json={**base, "data": self.oggi.isoformat()}).status_code, 409)
        self.assertEqual(self.c["Carla"].delete(f"/api/stampe/{sid}").status_code, 409)
        self.assertEqual(st["descrizione"], self.c["Carla"].get(f"/api/stampe/{sid}").json()["descrizione"])
        self.assertEqual(self.c["Anna"].put(f"/api/spese/{spid}", json={"importo": "9", "descrizione": "Colla vinilica", "data": self.prima}).status_code, 200)
        self.assertEqual(self.c["Anna"].put(f"/api/spese/{spid}", json={"importo": "10", "descrizione": "Colla", "data": self.prima}).status_code, 409)
        self.assertEqual(self.c["Anna"].post(f"/api/spese/{spid}/annulla").status_code, 409)
        self.assertEqual(self.c["Anna"].post("/api/spese", json={"importo": "5", "descrizione": "X", "data": self.prima}).status_code, 409)
        self.assertEqual(self.c["Bruno"].post(f"/api/pagamenti/{pid}/annulla").status_code, 409)
        self.assertEqual(self.c["Anna"].put("/api/regole", json={"prezzo_kwh": "0.4", "valide_dal": self.ieri}).status_code, 409)
        self.assertEqual(self.c["Anna"].put("/api/regole", json={"prezzo_kwh": "0.4", "valide_dal": self.oggi.isoformat()}).status_code, 200)
        # una bozza vecchia non si conferma dentro i conti chiusi; con la data di oggi sì
        bz = self.stampa("Carla", "5", "1", bozza=True).json()["id"]
        conferma = {"consumi": [{"bobina_id": self.nero, "grammi": "5"}], "ore": "1", "bozza": False}
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{bz}", json={**conferma, "data": self.prima}).status_code, 409)
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{bz}", json={**conferma, "data": self.oggi.isoformat()}).status_code, 200)

    def test_come_pagarmi(self):
        self.assertEqual(self.c["Bruno"].put("/api/persone/Bruno", json={"come_pagarmi": "  IT60 X054 2811 1010 0000 0123 456  "}).status_code, 200)
        self.assertEqual(self.c["Anna"].put("/api/persone/Bruno", json={"come_pagarmi": "altro"}).status_code, 403)     # nemmeno l'admin
        elenco = {p["nome"]: p for p in self.c["Carla"].get("/api/persone").json()}
        self.assertEqual(elenco["Bruno"]["come_pagarmi"], "IT60 X054 2811 1010 0000 0123 456")
        self.assertIsNone(elenco["Carla"]["come_pagarmi"])
        self.c["Bruno"].put("/api/persone/Bruno", json={"come_pagarmi": ""})
        self.assertIsNone({p["nome"]: p for p in self.c["Carla"].get("/api/persone").json()}["Bruno"]["come_pagarmi"])

    def test_excel_in_inglese(self):
        """1.5.0: l'Excel in un'altra lingua ha gli stessi numeri, le stesse formule e le stesse celle; cambiano solo le parole."""
        import io
        from openpyxl import load_workbook
        b = self.bobina(chi="Anna")
        for corpo in ({"descrizione": "Vaso"}, {"descrizione": "Gancio", "comune": True}):
            r = self.c["Carla"].post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 37.5}], "ore": 2.5, **corpo})
            self.assertEqual(r.status_code, 201, r.text)
        self.c["Bruno"].post("/api/spese", json={"descrizione": "Ugello", "importo": 12.9})
        def leggi(coda):
            r = self.c["Anna"].get("/api/conti/excel" + coda)
            self.assertEqual(r.status_code, 200, r.text)
            return load_workbook(io.BytesIO(r.content)), r.headers["content-disposition"]
        (it, nome_it), (en, nome_en), (boh, _) = leggi(""), leggi("?lingua=en"), leggi("?lingua=../x")
        self.assertEqual(it.sheetnames, ["Leggimi", "Stampe", "Spese", "Pagamenti", "Movimenti", "Saldi", "Regole"])
        self.assertEqual(en.sheetnames, ["Read me", "Prints", "Expenses", "Payments", "Entries", "Balances", "Rules"])
        self.assertEqual(boh.sheetnames, it.sheetnames)                    # lingua che non esiste: italiano
        self.assertIn("conti-", nome_it)
        self.assertIn("accounts-", nome_en)
        numeri = 0
        for a, z in zip(it.worksheets, en.worksheets):
            self.assertEqual(a.dimensions, z.dimensions)
            for ra, rz in zip(a.iter_rows(), z.iter_rows()):
                for ca, cz in zip(ra, rz):
                    if isinstance(ca.value, str) and ca.value.startswith("="):
                        self.assertEqual(ca.value.replace("Movimenti", "Entries"), cz.value)
                        numeri += 1
                    elif not isinstance(ca.value, str):
                        self.assertEqual(ca.value, cz.value)
                        numeri += ca.value is not None
        self.assertGreater(numeri, 40)
        testo = " ".join(str(c.value) for ws in en.worksheets for r in ws.iter_rows() for c in r if isinstance(c.value, str) and not c.value.startswith("="))
        self.assertNotRegex(testo, r"\b(della|corrente|filamento|stampa|bobina|chi|tutti|dall|spesa)\b")

    def test_excel_con_le_formule(self):
        import io
        from openpyxl import load_workbook
        self.stampa("Carla", "100", "2")
        self.c["Anna"].post("/api/spese", json={"importo": "30", "descrizione": "Ugello", "ripartizione": "uguale"})
        r = self.c["Carla"].get("/api/conti/excel")
        self.assertEqual(r.status_code, 200)
        self.assertIn("spreadsheetml", r.headers["content-type"])
        wb = load_workbook(io.BytesIO(r.content))
        self.assertEqual(wb.sheetnames, ["Leggimi", "Stampe", "Spese", "Pagamenti", "Movimenti", "Saldi", "Regole"])
        stampe = list(wb["Stampe"].iter_rows(min_row=2, values_only=True))
        self.assertEqual((stampe[0][6], stampe[0][7], stampe[0][8], stampe[0][12]), (100, 0.02, "=G2*H2", "=J2*K2*L2"))
        saldi = {r[0]: r for r in wb["Saldi"].iter_rows(min_row=2, max_row=4, values_only=True)}
        app = self.saldi()
        self.assertEqual({k: f"{v[5]:.2f}" for k, v in saldi.items()}, app)
        self.assertTrue(saldi["Anna"][2].startswith("=SUMIF(Movimenti!"))
        mov = list(wb["Movimenti"].iter_rows(min_row=2, values_only=True))
        # ricalcolo delle formule "a mano": gli devono − deve = saldo dell'app
        for nome in ("Anna", "Bruno", "Carla"):
            calcolato = sum(m[5] for m in mov if m[4] == nome) - sum(m[5] for m in mov if m[3] == nome)
            self.assertAlmostEqual(calcolato, float(app[nome]), places=2)
        self.assertEqual(self.c["Carla"].get("/api/conti/excel?dal=2020-01-01&al=2020-12-31").status_code, 200)

    def test_resoconto_del_mese(self):
        self.stampa("Carla", "100", "2")
        mese = self.oggi.strftime("%Y-%m")
        r = self.c["Bruno"].get(f"/api/resoconto?mese={mese}").json()
        self.assertEqual(r["saldi_fine"], self.saldi())
        self.assertTrue(all(Decimal(v) == 0 for v in r["saldi_inizio"].values()))
        self.assertEqual(self.c["Bruno"].get("/api/resoconto?mese=2099-01").status_code, 422)
        self.assertEqual(self.c["Bruno"].get("/api/resoconto?mese=boh").status_code, 422)


class TestDueAms0120(Base):
    """1.2.0: posizioni raggruppate, secondo AMS, posizioni montate/smontate, ugelli dal .3mf e nelle statistiche."""

    def caricabile(self, **kw):
        b = self.bobina(**kw)
        self.c["Bruno"].post(f"/api/bobine/{b}/spool", json={"modo": "nuovo", "nuovo": {"marca": "Bambu Lab"}})
        return b

    def pos(self, chi="Carla"):
        return self.c[chi].get("/api/posizioni").json()

    def test_gruppi_e_secondo_ams(self):
        p = self.pos()
        self.assertEqual([(x["slot"], x["gruppo"], x["montato"]) for x in p["tutte"]],
                         [("A1", "AMS 1", True), ("A2", "AMS 1", True), ("A3", "AMS 1", True), ("A4", "AMS 1", True), ("Esterno", "Esterno", True)])
        self.assertEqual(self.c["Carla"].post("/api/posti/ams").status_code, 403)
        r = self.c["Bruno"].post("/api/posti/ams").json()
        self.assertEqual((r["gruppo"], r["posizioni"]), ("AMS 2", ["B1", "B2", "B3", "B4"]))
        self.assertEqual([x["slot"] for x in self.pos()["slot"]], ["A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4", "Esterno"])
        self.assertEqual(self.c["Anna"].post("/api/posti/ams").json()["posizioni"], ["C1", "C2", "C3", "C4"])
        # gruppo e nome si cambiano insieme o da soli
        b1 = self.pos()["slot"][4]["id"]
        self.assertEqual(self.c["Bruno"].put(f"/api/posti/{b1}", json={"gruppo": "Ricambi"}).json()["gruppo"], "Ricambi")
        self.assertEqual(self.c["Bruno"].put(f"/api/posti/{b1}", json={"nome": "B1 bis"}).json()["gruppo"], "Ricambi")
        azioni = [x["azione"] for x in self.c["Carla"].get("/api/registro?limite=10").json()]
        self.assertIn("AMS aggiunto", azioni)
        self.assertIn("posizione spostata in un gruppo", azioni)

    def test_smonta_e_rimonta(self):
        b = self.caricabile()
        self.c["Bruno"].put("/api/posizioni/Esterno", json={"materiale_id": b})
        est = next(x for x in self.pos()["slot"] if x["slot"] == "Esterno")["id"]
        self.assertEqual(self.c["Carla"].post(f"/api/posti/{est}/montato", json={"montato": False}).status_code, 403)
        r = self.c["Bruno"].post(f"/api/posti/{est}/montato", json={"montato": False})
        self.assertEqual(r.status_code, 409)                       # dentro c'è una bobina: serve la conferma
        self.assertIn("magazzino", r.json()["detail"])
        self.assertEqual(self.c["Anna"].post(f"/api/posti/{est}/montato", json={"montato": False, "conferma": True}).json()["cambiate"], ["Esterno"])
        p = self.pos()
        self.assertNotIn("Esterno", [x["slot"] for x in p["slot"]])
        self.assertFalse(next(x for x in p["tutte"] if x["slot"] == "Esterno")["montato"])
        bob = next(x for x in self.c["Carla"].get("/api/bobine").json()["bobine"] if x["id"] == b)
        self.assertIsNone(bob["slot"])                            # tornata in magazzino, con il suo spool
        self.assertIsNotNone(bob["spool"])
        self.assertEqual(self.c["Bruno"].put("/api/posizioni/Esterno", json={"materiale_id": b}).status_code, 409)
        # rimontata: stesso id, stesso nome, stesso posto
        self.c["Bruno"].post(f"/api/posti/{est}/montato", json={"montato": True})
        self.assertEqual([x["id"] for x in self.pos()["slot"]][-1], est)
        self.assertEqual(self.c["Bruno"].put("/api/posizioni/Esterno", json={"materiale_id": b}).status_code, 200)
        # un gruppo intero
        r = self.c["Bruno"].post("/api/gruppi/montato", json={"gruppo": "AMS 1", "montato": False})
        self.assertEqual(r.json()["cambiate"], ["A1", "A2", "A3", "A4"])
        self.assertEqual([x["slot"] for x in self.pos()["slot"]], ["Esterno"])
        self.assertEqual(self.c["Bruno"].post(f"/api/posti/{est}/montato", json={"montato": False, "conferma": True}).status_code, 409)   # almeno una
        self.c["Bruno"].post("/api/gruppi/montato", json={"gruppo": "AMS 1", "montato": True})
        self.assertEqual(len(self.pos()["slot"]), 5)
        self.assertEqual(self.c["Bruno"].post("/api/gruppi/montato", json={"gruppo": "Nessuno", "montato": True}).status_code, 404)

    def test_ugelli_nelle_statistiche(self):
        b = self.bobina()
        for lato, ore in (("sinistro", "2"), ("destro", "1"), ("entrambi", "3"), (None, "1")):
            corpo = {"consumi": [{"bobina_id": b, "grammi": "10"}], "ore": ore}
            if lato:
                corpo["tecnica"] = {"ugello_lato": lato}
            self.assertEqual(self.c["Carla"].post("/api/stampe", json=corpo).status_code, 201)
        u = {x["ugello"]: (x["stampe"], x["ore"]) for x in self.c["Carla"].get("/api/statistiche").json()["macchina"]["per_ugello"]}
        self.assertEqual(u, {"sinistro": (2, "5.00"), "destro": (2, "4.00"), "non_indicato": (1, "1.00")})


class TestStampaTraAlcuniSoci130(Base):
    """1.3.0: "Chi la paga" — un socio, alcuni o tutti. Gestore: Bruno (ospite); amministratore: Anna."""
    def corpo(self, soci, b=None, **kw):
        return {"consumi": [{"bobina_id": b or self.b, "grammi": 100}], "ore": 4, "descrizione": "Regalo", "soci": soci, **kw}

    def setUp(self):
        super().setUp()
        self.b = self.bobina()                                    # di Bruno, 28 €/kg

    def saldi(self):
        return self.c["Anna"].get("/api/conti").json()["saldi"]

    def test_regalo_in_due(self):
        r = self.c["Carla"].post("/api/stampe", json=self.corpo(["Carla", "Anna"], per_altri=True, destinatario="Luca"))
        self.assertEqual(r.status_code, 201, r.text)
        costo = r.json()["costo"]                                 # 2,80 + 4 h × 0,105 = 3,22
        self.assertEqual((costo["totale"], costo["quota_a_testa"], costo["tra"]), ("3.22", "1.61", ["Anna", "Carla"]))
        self.assertEqual(costo["dovuti"], {"Anna": "1.61", "Carla": "1.61"})
        self.assertEqual(self.saldi(), {"Anna": "-1.61", "Bruno": "3.22", "Carla": "-1.61"})
        st = self.c["Bruno"].get("/api/stampe").json()[0]
        self.assertEqual((st["soci"], st["chi"], st["comune"], st["per_altri"], st["destinatario"]), (["Anna", "Carla"], "Carla", False, True, "Luca"))
        self.assertEqual(self.c["Bruno"].get("/api/riepilogo").json()["ultime_stampe"][0]["soci"], ["Anna", "Carla"])
        conti = self.c["Anna"].get("/api/conti").json()
        self.assertEqual(conti["estratto"][0]["soci"], ["Anna", "Carla"])
        self.assertEqual({x["nome"]: x["consumato_totale"] for x in conti["riepilogo"]}, {"Anna": "1.61", "Bruno": "0.00", "Carla": "1.61"})
        s = self.c["Anna"].get("/api/statistiche").json()
        self.assertEqual({x["nome"]: (x["stampe"], x["ore"], x["grammi"]) for x in s["per_socio"]},
                         {"Anna": (1, "2.00", "50.00"), "Bruno": (0, "0.00", "0.00"), "Carla": (1, "2.00", "50.00")})
        self.assertEqual((s["curiosita"]["comuni"], s["curiosita"]["condivise"], s["curiosita"]["personali"], s["totali"]["stampe"]), (0, 1, 0, 1))
        voce = next(x for x in self.c["Anna"].get("/api/registro").json() if x["azione"] == "nuova stampa")
        self.assertIn("Anna", str(voce["dettaglio"]))

    def test_uno_solo_e_tutti(self):
        self.c["Anna"].post("/api/stampe", json=self.corpo(["Carla"]))
        st = self.c["Anna"].get("/api/stampe").json()[0]
        self.assertEqual((st["chi"], st["soci"], st["comune"], st["creata_da"]), ("Carla", [], False, "Anna"))
        self.c["Carla"].post("/api/stampe", json=self.corpo(["Bruno", "Anna", "Carla"], descrizione="Per tutti"))
        st = next(x for x in self.c["Anna"].get("/api/stampe").json() if x["descrizione"] == "Per tutti")
        self.assertEqual((st["soci"], st["comune"]), ([], True))

    def test_chi_puo(self):
        self.assertEqual(self.c["Carla"].post("/api/stampe", json=self.corpo(["Anna", "Bruno"])).status_code, 403)
        self.assertEqual(self.c["Carla"].post("/api/stampe", json=self.corpo(["Anna"])).status_code, 403)
        self.assertEqual(self.c["Carla"].post("/api/stampe", json=self.corpo(["Carla", "Zoe"])).status_code, 422)
        r = self.c["Bruno"].post("/api/stampe", json=self.corpo(["Anna", "Carla"]))          # il gestore la lancia per loro
        self.assertEqual((r.status_code, r.json()["costo"]["da_rimborsare"]), (201, "0.00"))
        self.assertEqual(self.saldi(), {"Anna": "-1.61", "Bruno": "3.22", "Carla": "-1.61"})

    def test_modifica_bozza_ristampa_e_chiusura(self):
        sid = self.c["Carla"].post("/api/stampe", json=self.corpo(["Carla"])).json()["id"]
        self.assertEqual(self.saldi()["Carla"], "-3.22")
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{sid}", json=self.corpo(["Carla", "Anna"])).status_code, 200)   # corretta dopo
        self.assertEqual(self.saldi()["Carla"], "-1.61")
        cambi = next(x for x in self.c["Anna"].get("/api/registro").json() if x["azione"] == "stampa modificata")["dettaglio"]
        self.assertIn("soci", str(cambi))
        # Ristampa: chi era tra i due la ritrova divisa, un altro la ritrova sua
        for chi, soci in (("Anna", ["Anna", "Carla"]), ("Bruno", [])):
            nuova = self.c[chi].post(f"/api/stampe/{sid}/ristampa").json()["id"]
            bz = self.c[chi].get(f"/api/stampe/{nuova}").json()
            self.assertEqual((bz["bozza"], bz["soci"]), (True, soci))
        self.assertEqual(self.saldi()["Carla"], "-1.61")                                    # le bozze non contano
        # conti chiusi: non si cambia tra chi si divide, le note sì
        self.assertEqual(self.c["Anna"].post("/api/chiusure", json={}).status_code, 201)
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{sid}", json=self.corpo(["Carla"])).status_code, 409)
        self.assertEqual(self.c["Carla"].put(f"/api/stampe/{sid}", json=self.corpo(["Anna", "Carla"], note="Bello")).status_code, 200)

    def test_chi_paga_una_parte_ha_lasciato_tracce(self):
        self.assertEqual(self.c["Anna"].post("/api/persone", json={"nome": "Dario", "colore": "#445566"}).status_code, 201)
        r = self.c["Anna"].post("/api/stampe", json=self.corpo(["Anna", "Dario"]))
        self.assertEqual(r.status_code, 201, r.text)
        r = self.c["Anna"].delete("/api/persone/Dario")
        self.assertEqual(r.status_code, 409)
        self.assertIn("stampe", r.json()["detail"])
        # non era ancora socio il mese prima
        r = self.c["Anna"].post("/api/stampe", json=self.corpo(["Anna", "Dario"], data=(date.fromordinal(date.today().toordinal() - 30)).isoformat()))
        self.assertEqual(r.status_code, 422)


class TestPrimoAvvio0101(unittest.TestCase):
    """0.10.1: l'app appena installata, con il database vuoto, si configura dall'app (primo avvio guidato)."""

    def nuova(self):
        from unittest import mock
        with mock.patch.dict(os.environ, {"STAMPANTE_SOCI": "", "STAMPANTE_CODICE_AVVIO": ""}):
            app = crea_app(":memory:", cookie_secure=False)
        self.addCleanup(app.state.conn.close)
        return app

    CORPO = {"nome": "Anna", "colore": "#2F5DA8", "password": "password-di-anna", "marchio": "Lab 3D", "valuta": "CHF",
             "soci": [{"nome": "Bruno", "colore": "#8A4FBF"}, {"nome": "Carla"}, {"nome": "Dario"}], "ospite": "Bruno", "prezzo_kwh": "0.25", "consumo_w": 200}

    def test_gruppo_di_quattro_creato_dall_app(self):
        app = self.nuova()
        cl = TestClient(app)
        self.assertEqual(cl.get("/api/avvio").json(), {"da_configurare": True})
        self.assertTrue(app.state.codice_avvio)
        self.assertEqual(cl.post("/api/avvio", json={**self.CORPO, "codice": "sbagliato"}).status_code, 403)
        for sbagliato in ({"password": "corta"}, {"soci": []}, {"ospite": "Nessuno"}, {"soci": [{"nome": "anna"}]}):
            self.assertIn(cl.post("/api/avvio", json={**self.CORPO, "codice": app.state.codice_avvio, **sbagliato}).status_code, (409, 422), sbagliato)
        self.assertEqual(cl.get("/api/avvio").json(), {"da_configurare": True})               # un tentativo sbagliato non lascia tracce
        r = cl.post("/api/avvio", json={**self.CORPO, "codice": app.state.codice_avvio})
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual((r.json()["nome"], [x["nome"] for x in r.json()["inviti"]]), ("Anna", ["Bruno", "Carla", "Dario"]))
        self.assertEqual(cl.get("/api/me").json()["admin"], 1)                                  # chi configura entra subito, da amministratore
        self.assertEqual(cl.get("/api/avvio").json(), {"da_configurare": False})
        self.assertEqual(TestClient(app).post("/api/avvio", json={**self.CORPO, "codice": "x"}).status_code, 409)   # non si ripete
        regole = cl.get("/api/regole").json()
        self.assertEqual((regole["ospite"], regole["prezzo_kwh"], regole["consumo_kw"]), ("Bruno", "0.25", "0.200"))
        self.assertEqual(cl.get("/api/posizioni").json()["gestore"], "Bruno")
        asp = cl.get("/api/aspetto").json()
        self.assertEqual((asp["marchio"], asp["valuta"], asp["titolo"]), ("Lab 3D", "CHF", "La nostra stampante"))
        # gli altri entrano con il loro invito
        bruno = TestClient(app)
        self.assertEqual(bruno.get("/api/registrazione").json()["nomi_liberi"], [])
        invito = r.json()["inviti"][0]["invito"]
        self.assertEqual(bruno.post("/api/registrazione", json={"nome": "Bruno", "password": "password-di-bruno", "codice": invito}).status_code, 200)
        # in quattro: bobina pagata da tutti, chi la usa dà un quarto a ciascuno degli altri
        b = cl.post("/api/bobine", json={"materiale": "PLA", "marca": "X", "colore_nome": "Nero", "prezzo": "40", "pagata_da": "Tutti"}).json()["id"]
        self.assertEqual(bruno.post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": "100"}], "ore": "0"}).status_code, 201)
        self.assertEqual(cl.get("/api/conti").json()["saldi"], {"Anna": "1.00", "Bruno": "-3.00", "Carla": "1.00", "Dario": "1.00"})

    def test_con_i_soci_gia_indicati_non_c_e_primo_avvio(self):
        from unittest import mock
        with mock.patch.dict(os.environ, {"STAMPANTE_SOCI": "Anna:#111111:admin,Bruno"}):
            app = crea_app(":memory:", cookie_secure=False)
        self.addCleanup(app.state.conn.close)
        self.assertEqual(TestClient(app).get("/api/avvio").json(), {"da_configurare": False})
        self.assertIsNone(app.state.codice_avvio)
        self.assertEqual(TestClient(app).post("/api/avvio", json={**self.CORPO, "codice": "x"}).status_code, 409)


class TestModuli(unittest.TestCase):
    """0.9.4: server diviso in moduli per area. Nessun nome deve restare scollegato (controllo statico)."""

    def test_nessun_nome_scollegato(self):
        from tests.controlla_moduli import problemi
        self.assertEqual(problemi(), [])

    def test_ogni_area_e_montata(self):
        import glob, os
        from app.api import AREE
        file = {os.path.basename(f)[:-3] for f in glob.glob(os.path.join(os.path.dirname(__file__), "..", "app", "api", "*.py"))} - {"__init__"}
        self.assertEqual({a.__name__.split(".")[-1] for a in AREE}, file)


class TestConcorrenza(unittest.TestCase):
    """Server vero con più richieste insieme, come fa il browser: un caricamento a pezzi non deve
    bloccare il server (0.8.2: lock preso nell'event loop → app ferma per sempre)."""

    def test_caricamento_e_altre_richieste_insieme(self):
        import socket, tempfile, threading, time, os
        import httpx, uvicorn
        with tempfile.TemporaryDirectory() as d:
            app = crea_app(os.path.join(d, "c.db"), cookie_secure=False, cartella_allegati=os.path.join(d, "allegati"))
            app.state.conn.execute("UPDATE persone SET pw_hash = ? WHERE nome = 'Carla'", (hash_password("pw-carla"),))
            app.state.conn.commit()
            s = socket.socket(); s.bind(("127.0.0.1", 0)); porta = s.getsockname()[1]; s.close()
            server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=porta, log_level="error"))
            threading.Thread(target=server.run, daemon=True).start()
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.05)
            base = f"http://127.0.0.1:{porta}"
            cl = httpx.Client(base_url=base, timeout=10)
            cl.post("/api/login", json={"nome": "Carla", "password": "pw-carla"})
            cookie = dict(cl.cookies)
            b = cl.post("/api/bobine", json={"materiale": "PLA", "marca": "X", "colore_nome": "Nero", "prezzo": "20"}).json()["id"]
            sid = cl.post("/api/stampe", json={"consumi": [{"bobina_id": b, "grammi": 5}], "ore": 1}).json()["id"]
            errori, fermo = [], threading.Event()

            def altre_richieste():
                with httpx.Client(base_url=base, timeout=10, cookies=cookie) as c2:
                    while not fermo.is_set():
                        try:
                            for p in ("/api/riepilogo", "/api/stampe", f"/api/stampe/{sid}", "/api/bobine"):
                                c2.get(p).raise_for_status()
                        except Exception as e:          # timeout = server bloccato
                            errori.append(repr(e)); return
            richieste = [threading.Thread(target=altre_richieste) for _ in range(3)]
            for t in richieste:
                t.start()
            try:
                dati = os.urandom(300_000)
                for giro in range(15):                  # tanti caricamenti a pezzi mentre le altre richieste girano
                    aid = cl.post("/api/allegati", json={"nome": f"t{giro}.mp4", "dimensione": len(dati), "stampa_id": sid}).json()["id"]
                    for i in range(0, len(dati), 100_000):
                        cl.put(f"/api/allegati/{aid}/pezzo?offset={i}", content=dati[i:i + 100_000]).raise_for_status()
                    cl.post(f"/api/allegati/{aid}/fine").raise_for_status()
                    cl.put(f"/api/allegati/{aid}/miniatura", content=b"\xff\xd8\xff" + b"0" * 100).raise_for_status()
                    cl.get(f"/api/allegati/{aid}/miniatura").raise_for_status()
                    cl.get(f"/api/allegati/{aid}/file", headers={"Range": "bytes=0-99"}).raise_for_status()
            except Exception as e:
                errori.append(repr(e))
            finally:
                fermo.set()
                for t in richieste:
                    t.join(15)
                server.should_exit = True
                cl.close()
            self.assertEqual(errori, [])
            self.assertEqual(len(app.state.conn.execute("SELECT id FROM allegati WHERE completo = 1").fetchall()), 15)
            time.sleep(0.3)
            app.state.conn.close()


class TestMigrazione(unittest.TestCase):
    def test_migrazione_da_04(self):
        """Un database della 0.4.4 viene convertito senza perdere stampe e conti."""
        import os, sqlite3, tempfile
        from app.db import SCHEMA
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "vecchio.db")
            v = sqlite3.connect(path)
            v.executescript(SCHEMA)
            v.execute("INSERT INTO persone(nome, colore, pw_hash, admin) VALUES ('Bruno','#000','',0),('Carla','#111','',0),('Anna','#222','',1)")
            v.execute("INSERT INTO bobine VALUES ('bob-1','PLA basic nero','PLA','#000000','13.25',1000,'Bruno',1,'2026-11-01','AMS 1',0)")
            v.execute("INSERT INTO bobine VALUES ('bob-2','ABS nero','ABS','#000000','17.42',1000,'Bruno',0,'2026-11-01','Scaffale',0)")
            v.execute("INSERT INTO stampe VALUES ('st-1','2026-11-02','Carla','1','riuscita','',  'Carla','2026-11-02T10:00')")
            v.execute("INSERT INTO consumi VALUES ('st-1','bob-1','100')")
            v.commit(); v.close()
            os.environ.pop("STAMPANTE_BACKUP", None)
            app = crea_app(path, cookie_secure=False)
            conn = app.state.conn
            from app.db import VERSIONE_SCHEMA
            self.assertEqual(conn.execute("PRAGMA user_version").fetchone()[0], VERSIONE_SCHEMA)
            st = dict(conn.execute("SELECT comune, bozza FROM stampe WHERE id='st-1'").fetchone())
            self.assertEqual(st, {"comune": 0, "bozza": 0})          # le stampe vecchie restano definitive e personali
            self.assertEqual(len(app.state.conn.execute("SELECT * FROM stampe").fetchall()), 1)
            b1 = dict(conn.execute("SELECT * FROM bobine WHERE id='bob-1'").fetchone())
            self.assertEqual((b1["nome"], b1["variante"], b1["colore_nome"], b1["marca"], b1["originale_bambu"], b1["stato"]),
                             ("PLA Basic Nero", "Basic", "Nero", "Bambu Lab", 1, "attivo"))
            self.assertIn("AMS 1", b1["note"])
            b2 = dict(conn.execute("SELECT * FROM bobine WHERE id='bob-2'").fetchone())
            self.assertEqual((b2["marca"], b2["dove"]), ("Da verificare", "Scaffale"))
            self.assertEqual(conn.execute("SELECT count(*) FROM posizioni WHERE materiale_id IS NOT NULL").fetchone()[0], 0)
            # 0.11.0: un database che esisteva già tiene i nomi dei suoi slot
            self.assertEqual([r[0] for r in conn.execute("SELECT nome FROM posti ORDER BY ordine")], ["AMS 1", "AMS 2", "AMS 3", "AMS 4", "SUPPORTO"])
            self.assertEqual(conn.execute("SELECT valore FROM impostazioni WHERE chiave='gestore'").fetchone()[0], "Bruno")
            self.assertEqual(conn.execute("SELECT grammi FROM consumi").fetchone()[0], "100")
            self.assertTrue(any(f.startswith("prima-migrazione-v") for f in os.listdir(os.path.join(d, "backup"))))
            conn.close()
            # una seconda apertura non rifà la migrazione
            app = crea_app(path, cookie_secure=False)
            self.assertEqual(app.state.conn.execute("SELECT count(*) FROM posizioni").fetchone()[0], 5)
            app.state.conn.close()


if __name__ == "__main__":
    unittest.main()
