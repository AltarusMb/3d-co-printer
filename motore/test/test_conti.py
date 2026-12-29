"""Test del motore dei conti. Avvio: python3 -m unittest -v (dalla cartella motore)."""
import unittest
from datetime import date
from decimal import Decimal as D

from conti_stampante import (
    Bobina, Stampa, Spesa, Pagamento, Regole, Dati,
    euro, costo_stampa, chi_paga, movimenti, saldi, pareggio, serve_pareggio,
    grammi_rimasti, valore_magazzino_comune, valore_quota,
)

SOCI = ("Anna", "Bruno", "Carla")


def regole(**kw):
    base = dict(persone=SOCI, ospite="Bruno")
    base.update(kw)
    return Regole(**base)


def bobine_base():
    return [
        Bobina("petg", "PETG nero", "PETG", "28", 1000, pagata_da="Bruno", data_acquisto=date(2026, 11, 1)),
        Bobina("pla", "PLA bianco", "PLA", "22", 1000, pagata_da="Carla", data_acquisto=date(2026, 11, 1)),
        Bobina("asa", "ASA grigio", "ASA", "34", 1000, pagata_da="Anna", comune=False),
        Bobina("tpu", "TPU", "TPU", "38", 1000, pagata_da="Carla", comune=False),
    ]


def tot(s):
    return sum(s.values())


class TestCostoStampa(unittest.TestCase):
    def test_esempio_del_documento(self):
        # 65 g di PETG comune a 28 €/kg + 2 h × 0,35 kW × 0,30 €/kWh = 1,82 + 0,21 = 2,03
        b = {x.id: x for x in bobine_base()}
        s = Stampa("s1", date(2026, 11, 2), "Anna", {"petg": 65}, "2")
        c = costo_stampa(s, b, regole())
        self.assertEqual(c["filamento"], D("1.82"))
        self.assertEqual(c["corrente"], D("0.21"))
        self.assertEqual(c["totale"], D("2.03"))
        self.assertEqual(c["da_rimborsare"], D("2.03"))

    def test_bobina_personale_propria_paga_solo_corrente(self):
        b = {x.id: x for x in bobine_base()}
        s = Stampa("s1", date(2026, 11, 2), "Anna", {"asa": 100}, "2")
        c = costo_stampa(s, b, regole())
        self.assertEqual(c["filamento"], D("3.40"))
        self.assertEqual(c["da_rimborsare"], D("0.21"))

    def test_ospite_non_paga_corrente_a_se_stesso(self):
        b = {x.id: x for x in bobine_base()}
        s = Stampa("s1", date(2026, 11, 2), "Bruno", {"pla": 100}, "3")
        c = costo_stampa(s, b, regole())
        self.assertEqual(c["da_rimborsare"], D("2.20"))   # solo il PLA ad Carla

    def test_stampa_multicolore(self):
        b = {x.id: x for x in bobine_base()}
        s = Stampa("s1", date(2026, 11, 2), "Carla", {"petg": 50, "pla": 50}, "1")
        c = costo_stampa(s, b, regole())
        self.assertEqual(c["filamento"], D("2.50"))       # 1,40 + 1,10
        self.assertEqual(c["da_rimborsare"], D("1.51"))   # PETG a Bruno + corrente 0,105


class TestStampaComune(unittest.TestCase):
    """Oggetto stampato per tutti (es. un pezzo per la stampante): costo diviso in 3."""

    def test_costo_diviso_in_tre(self):
        b = {x.id: x for x in bobine_base()}
        # 300 g di PETG di Bruno (8,40) + 6 h di corrente (0,63) = 9,03 → 3,01 a testa
        s = Stampa("c1", date(2026, 11, 12), "Carla", {"petg": 300}, "6", comune=True)
        c = costo_stampa(s, b, regole())
        self.assertEqual((c["totale"], c["quota_a_testa"], c["da_rimborsare"]), (D("9.03"), D("3.01"), D("3.01")))
        s_ = saldi(movimenti(Dati(bobine=bobine_base(), stampe=[s]), regole()), SOCI)
        self.assertEqual(s_, {"Anna": D("-3.01"), "Bruno": D("6.02"), "Carla": D("-3.01")})
        self.assertEqual(tot(s_), 0)

    def test_bobina_personale_in_stampa_comune(self):
        # l'ASA personale di Anna usata per tutti: gli altri due gli rimborsano la loro parte
        s = Stampa("c1", date(2026, 11, 12), "Anna", {"asa": 300}, "0", comune=True)
        s_ = saldi(movimenti(Dati(bobine=bobine_base(), stampe=[s]), regole()), SOCI)
        self.assertEqual(s_, {"Anna": D("6.80"), "Bruno": D("-3.40"), "Carla": D("-3.40")})

    def test_ore_comuni_non_contano_nell_uso(self):
        st = [Stampa("s1", date(2026, 11, 2), "Anna", {"asa": 1}, "3"),
              Stampa("c1", date(2026, 11, 2), "Carla", {"asa": 1}, "10", comune=True)]
        sp = [Spesa("sp1", date(2026, 11, 3), "Bruno", "30", "Ugello", "uso")]
        mov = [m for m in movimenti(Dati(bobine=bobine_base(), stampe=st, spese=sp), regole()) if m.causale == "spesa"]
        self.assertEqual([(m.debitore, m.importo) for m in mov], [("Anna", D("30"))])   # Carla 0 ore di uso proprio


class TestStampaTraAlcuniSoci(unittest.TestCase):
    """1.3.0: una stampa si divide tra i soci scelti (es. un regalo fatto in due). 3,00 € di filamento, 0,42 di corrente."""
    def conti(self, bobine, s, **kw):
        s_ = saldi(movimenti(Dati(bobine=bobine, stampe=[s]), regole(**kw)), SOCI)
        self.assertEqual(tot(s_), 0)
        return s_

    def stampa(self, bid="b", chi="Anna", soci=("Anna", "Carla")):
        return Stampa("s1", date(2026, 12, 20), chi, {bid: 100}, "4", soci=soci)

    def bobina(self, di="Bruno", **kw):
        return Bobina("b", "PLA", "PLA", "30", 1000, pagata_da=di, data_acquisto=date(2026, 11, 1), **kw)

    def test_a_meta_con_la_bobina_dell_ospite(self):
        s, b = self.stampa(), self.bobina()
        self.assertEqual(self.conti([b], s), {"Anna": D("-1.71"), "Bruno": D("3.42"), "Carla": D("-1.71")})
        c = costo_stampa(s, {"b": b}, regole())
        self.assertEqual((c["totale"], c["quota_a_testa"], c["soci"], c["tra"]), (D("3.42"), D("1.71"), 2, ["Anna", "Carla"]))
        self.assertEqual((c["dovuti"], c["da_rimborsare"], c["comune"]), ({"Anna": D("1.71"), "Carla": D("1.71")}, D("1.71"), False))

    def test_con_la_bobina_di_uno_dei_due(self):
        # Carla rimborsa ad Anna mezza bobina; a Bruno va solo la corrente, metà per uno
        self.assertEqual(self.conti([self.bobina("Anna")], self.stampa()), {"Anna": D("1.29"), "Bruno": D("0.42"), "Carla": D("-1.71")})

    def test_con_la_bobina_pagata_da_tutti(self):
        # a Bruno torna il suo terzo (1,00) più la corrente; tra Anna e Carla i debiti si annullano
        s, b = self.stampa(), self.bobina(societa=True)
        self.assertEqual(self.conti([b], s), {"Anna": D("-0.71"), "Bruno": D("1.42"), "Carla": D("-0.71")})
        self.assertEqual({(m.debitore, m.creditore) for m in movimenti(Dati(bobine=[b], stampe=[s]), regole())}, {("Anna", "Bruno"), ("Carla", "Bruno")})

    def test_chi_la_lancia_puo_non_pagarla(self):
        s, b = self.stampa(chi="Bruno"), self.bobina()
        self.assertEqual(self.conti([b], s), {"Anna": D("-1.71"), "Bruno": D("3.42"), "Carla": D("-1.71")})
        self.assertEqual(costo_stampa(s, {"b": b}, regole())["da_rimborsare"], D("0.00"))
        self.assertEqual(chi_paga(s, regole()), ("Anna", "Carla"))

    def test_bobine_gia_divise_all_acquisto(self):
        mov = movimenti(Dati(bobine=[self.bobina()], stampe=[self.stampa()]), regole(bobine_comuni="parti_uguali"))
        self.assertEqual({m.causale for m in mov if m.rif == "s1"}, {"corrente"})

    def test_uno_solo_e_come_una_stampa_sua_e_tutti_come_la_comune(self):
        for b in (self.bobina(), self.bobina("Anna"), self.bobina(societa=True)):
            self.assertEqual(self.conti([b], self.stampa(soci=("Anna",))), self.conti([b], self.stampa(soci=())))
            comune = Stampa("s1", date(2026, 12, 20), "Anna", {"b": 100}, "4", comune=True)
            self.assertEqual(self.conti([b], self.stampa(soci=SOCI)), self.conti([b], comune))

    def test_le_ore_contano_meta_per_uno_nelle_spese(self):
        sola = Stampa("s2", date(2026, 12, 20), "Bruno", {"b": 1}, "2")
        d = Dati(bobine=[self.bobina()], stampe=[self.stampa(), sola], spese=[Spesa("sp", date(2026, 12, 21), "Bruno", "30", "Ugello", "uso")])
        self.assertEqual({m.debitore: m.importo for m in movimenti(d, regole()) if m.causale == "spesa"}, {"Anna": D("10"), "Carla": D("10")})

    def test_nome_sconosciuto(self):
        with self.assertRaises(ValueError):
            Dati(bobine=[self.bobina()], stampe=[self.stampa(soci=("Anna", "Zoe"))]).verifica(regole())


class TestMovimentiESaldi(unittest.TestCase):
    def dati(self):
        return Dati(bobine=bobine_base(), stampe=[
            Stampa("s1", date(2026, 11, 2), "Anna", {"petg": 65}, "2"),
            Stampa("s2", date(2026, 11, 3), "Carla", {"pla": 42}, "1.5"),
            Stampa("s3", date(2026, 11, 4), "Bruno", {"pla": 30}, "1", esito="fallita"),
            Stampa("s4", date(2026, 11, 5), "Anna", {"tpu": 20}, "0.5"),
        ])

    def test_saldi_sommano_a_zero(self):
        r = regole()
        s = saldi(movimenti(self.dati(), r), r.persone)
        self.assertEqual(tot(s), 0)

    def test_saldi_attesi(self):
        r = regole()
        s = saldi(movimenti(self.dati(), r), r.persone)
        # Anna: PETG 1,82 + corrente 0,21 + TPU 0,76 + corrente 0,0525 -> -2,8425
        self.assertEqual(s["Anna"], D("-2.84"))
        # Carla: riceve PLA da Bruno 0,66 e TPU 0,76; paga corrente 0,1575 -> +1,2625
        self.assertEqual(s["Carla"], D("1.26"))
        # Bruno: riceve PETG 1,82 + corrente 0,42; paga PLA 0,66 -> +1,58
        self.assertEqual(s["Bruno"], D("1.58"))

    def test_pareggio_azzera(self):
        r = regole()
        d = self.dati()
        s = saldi(movimenti(d, r), r.persone)
        for i, (da, a, imp) in enumerate(pareggio(s)):
            d.pagamenti.append(Pagamento(f"p{i}", date(2026, 11, 30), da, a, imp))
        s2 = saldi(movimenti(d, r), r.persone)
        self.assertTrue(all(v == 0 for v in s2.values()), s2)

    def test_pagamento_non_confermato_non_conta(self):
        r = regole()
        d = self.dati()
        prima = saldi(movimenti(d, r), r.persone)
        d.pagamenti.append(Pagamento("p1", date(2026, 11, 30), "Anna", "Bruno", "2", confermato=False))
        self.assertEqual(saldi(movimenti(d, r), r.persone), prima)

    def test_periodo_mensile(self):
        r = regole()
        d = self.dati()
        d.stampe.append(Stampa("s5", date(2026, 12, 1), "Carla", {"petg": 100}, "1"))
        nov = saldi(movimenti(d, r, date(2026, 11, 1), date(2026, 11, 30)), r.persone)
        tutto = saldi(movimenti(d, r), r.persone)
        self.assertEqual(nov["Carla"], D("1.26"))
        self.assertNotEqual(nov, tutto)


class TestRegoleAlternative(unittest.TestCase):
    def test_bobine_comuni_parti_uguali(self):
        r = regole(bobine_comuni="parti_uguali")
        d = Dati(bobine=bobine_base(), stampe=[
            Stampa("s1", date(2026, 11, 2), "Anna", {"petg": 500}, "0")])
        s = saldi(movimenti(d, r), r.persone)
        # PETG 28 € (Bruno) e PLA 22 € (Carla) divisi in tre; la stampa non addebita filamento.
        # Esatti: Anna -16,666…, Bruno +11,333…, Carla +5,333…: ognuno entro 1 cent, somma zero.
        esatti = {"Anna": D(-50) / 3, "Bruno": D(34) / 3, "Carla": D(16) / 3}
        for p, v in esatti.items():
            self.assertLessEqual(abs(s[p] - v), D("0.01"), p)
        self.assertEqual(tot(s), 0)

    def test_stampa_comune_con_bobina_gia_divisa_all_acquisto(self):
        r = regole(bobine_comuni="parti_uguali")
        d = Dati(bobine=bobine_base(), stampe=[Stampa("s1", date(2026, 11, 2), "Anna", {"petg": 500}, "0", comune=True)])
        self.assertEqual([m for m in movimenti(d, r) if m.rif == "s1"], [])      # il PETG è già stato diviso: non si ripaga
        c = costo_stampa(d.stampe[0], d.bobine_per_id(), r)
        self.assertEqual((c["da_rimborsare"], c["dettaglio"][0]["a"]), (D("0.00"), None))
        d.stampe[0] = Stampa("s1", date(2026, 11, 2), "Anna", {"petg": 500}, "0", comune=True)
        self.assertTrue([m for m in movimenti(d, regole()) if m.causale == "filamento"])     # "a consumo": come prima

    def test_corrente_forfait(self):
        r = regole(corrente="forfait", forfait_mensile="9")
        d = Dati(bobine=bobine_base(), stampe=[
            Stampa("s1", date(2026, 11, 2), "Anna", {"asa": 10}, "5")])
        s = saldi(movimenti(d, r, date(2026, 11, 1), date(2026, 12, 31)), r.persone)
        # 2 mesi × 3 € a testa per Anna e Carla -> Bruno riceve 12 €
        self.assertEqual(s, {"Anna": D("-6.00"), "Bruno": D("12.00"), "Carla": D("-6.00")})

    def test_spesa_in_parti_uguali_e_danno(self):
        r = regole()
        d = Dati(bobine=bobine_base(), spese=[
            Spesa("x1", date(2026, 11, 10), "Anna", "18", "Ugello 0,4", ripartizione="uguale"),
            Spesa("x2", date(2026, 11, 11), "Bruno", "30", "Piatto rigato", ripartizione="Carla"),
        ])
        s = saldi(movimenti(d, r), r.persone)
        self.assertEqual(s, {"Anna": D("12.00"), "Bruno": D("24.00"), "Carla": D("-36.00")})

    def test_spesa_in_base_all_uso(self):
        r = regole()
        d = Dati(bobine=bobine_base(), stampe=[
            Stampa("s1", date(2026, 11, 2), "Anna", {"asa": 1}, "3"),
            Stampa("s2", date(2026, 11, 2), "Carla", {"tpu": 1}, "1"),
        ], spese=[Spesa("x1", date(2026, 11, 10), "Bruno", "20", "Ugello")])   # regola di default: "uso"
        r0 = regole(prezzo_kwh="0")   # togliamo la corrente per leggere solo la spesa
        s = saldi(movimenti(d, r0), r0.persone)
        self.assertEqual(s, {"Anna": D("-15.00"), "Bruno": D("20.00"), "Carla": D("-5.00")})

    def test_soglia_pareggio(self):
        r = regole()
        self.assertFalse(serve_pareggio({"Anna": D("-19.99"), "Bruno": D("19.99"), "Carla": D("0")}, r))
        self.assertTrue(serve_pareggio({"Anna": D("-20"), "Bruno": D("20"), "Carla": D("0")}, r))


class TestMagazzinoEQuote(unittest.TestCase):
    def test_grammi_e_valore_magazzino(self):
        d = Dati(bobine=bobine_base(), stampe=[
            Stampa("s1", date(2026, 11, 2), "Anna", {"petg": 820}, "1")])
        b = d.bobine_per_id()
        self.assertEqual(grammi_rimasti(b["petg"], d.stampe), D(180))
        # PETG 180 g × 0,028 + PLA 1000 g × 0,022 = 5,04 + 22 = 27,04
        self.assertEqual(valore_magazzino_comune(d), D("27.04"))

    def test_valore_quota(self):
        self.assertEqual(valore_quota("900", 3, date(2026, 11, 1), date(2026, 11, 1)), D("300.00"))
        self.assertEqual(valore_quota("900", 3, date(2026, 11, 1), date(2027, 11, 1)), D("240.00"))
        self.assertEqual(valore_quota("900", 3, date(2026, 11, 1), date(2032, 11, 1)), D("0.00"))


class TestValidazione(unittest.TestCase):
    def test_persona_sconosciuta(self):
        d = Dati(bobine=bobine_base(), stampe=[Stampa("s1", date(2026, 11, 2), "Luca", {"pla": 1}, "1")])
        with self.assertRaises(ValueError):
            movimenti(d, regole())

    def test_bobina_sconosciuta(self):
        d = Dati(bobine=bobine_base(), stampe=[Stampa("s1", date(2026, 11, 2), "Carla", {"xx": 1}, "1")])
        with self.assertRaises(ValueError):
            movimenti(d, regole())

    def test_ospite_non_socio(self):
        with self.assertRaises(ValueError):
            Regole(persone=SOCI, ospite="Luca")

    def test_esito_non_valido(self):
        with self.assertRaises(ValueError):
            Stampa("s1", date(2026, 11, 2), "Carla", {"pla": 1}, "1", esito="boh")


if __name__ == "__main__":
    unittest.main()


class TestBobineDellaSocieta(unittest.TestCase):
    """Bobine comprate dalla società (in parti uguali): chi le usa paga a grammi la quota degli altri."""

    def dati(self, *stampe):
        b = [Bobina("soc", "PLA della società", "PLA", "30", 1000, pagata_da="Bruno", societa=True, data_acquisto=date(2026, 11, 2))]
        return Dati(bobine=b, stampe=list(stampe))

    def test_stampa_personale_paga_un_terzo_a_ciascuno(self):
        d = self.dati(Stampa("s1", date(2026, 11, 3), "Anna", {"soc": 300}, "0"))   # 9 € di filamento
        m = [x for x in movimenti(d, regole()) if x.causale == "filamento"]
        self.assertEqual(sorted((x.creditore, euro(x.importo)) for x in m), [("Bruno", D("3.00")), ("Carla", D("3.00"))])
        c = costo_stampa(d.stampe[0], d.bobine_per_id(), regole())
        self.assertEqual((c["da_rimborsare"], c["dettaglio"][0]["a"]), (D("6.00"), "Società"))

    def test_anche_chi_l_ha_registrata_paga(self):
        d = self.dati(Stampa("s1", date(2026, 11, 3), "Bruno", {"soc": 300}, "0"))
        self.assertEqual(saldi(movimenti(d, regole()), SOCI), {"Anna": D("3.00"), "Bruno": D("-6.00"), "Carla": D("3.00")})

    def test_stampa_comune_si_pareggia_da_sola(self):
        d = self.dati(Stampa("s1", date(2026, 11, 3), "Carla", {"soc": 300}, "0", comune=True))
        self.assertEqual([x for x in movimenti(d, regole()) if x.causale == "filamento"], [])
        self.assertEqual(costo_stampa(d.stampe[0], d.bobine_per_id(), regole())["da_rimborsare"], D("0.00"))

    def test_parti_uguali_non_ridivide_l_acquisto(self):
        d = self.dati()
        self.assertEqual(movimenti(d, regole(bobine_comuni="parti_uguali")), [])


class TestSociCheEntranoEdEscono(unittest.TestCase):
    """0.10.1: ciò che si divide tra tutti si divide tra i soci di quel giorno. Dario entra il 1/12,
    Carla esce il 31/12: i conti di prima non cambiano e chi è uscito non paga le spese di dopo."""
    QUATTRO = SOCI + ("Dario",)
    PRESENZE = {"Dario": (date(2026, 12, 1), None), "Carla": (None, date(2026, 12, 31))}

    def regole(self, **kw):
        return Regole(persone=self.QUATTRO, ospite="Bruno", presenze=self.PRESENZE, consumo_kw="0", **kw)

    def test_soci_di_un_giorno(self):
        r = self.regole()
        self.assertEqual(r.attivi(date(2026, 11, 10)), SOCI)
        self.assertEqual(r.attivi(date(2026, 12, 10)), self.QUATTRO)
        self.assertEqual(r.attivi(date(2027, 1, 10)), ("Anna", "Bruno", "Dario"))
        self.assertEqual(r.attivi(None), self.QUATTRO)
        self.assertEqual(regole().attivi(date(2026, 11, 10)), SOCI)          # senza presenze: tutti, sempre

    def test_stampa_comune_divisa_tra_i_soci_di_quel_giorno(self):
        petg = Bobina("petg", "PETG", "PETG", "30", 1000, pagata_da="Bruno", data_acquisto=date(2026, 11, 1))
        prima = Stampa("s1", date(2026, 11, 10), "Anna", {"petg": 400}, "1", comune=True)      # 12 € in tre
        dopo = Stampa("s2", date(2026, 12, 10), "Anna", {"petg": 400}, "1", comune=True)       # 12 € in quattro
        s = saldi(movimenti(Dati(bobine=[petg], stampe=[prima]), self.regole()), self.QUATTRO)
        self.assertEqual(s, {"Anna": D("-4.00"), "Bruno": D("8.00"), "Carla": D("-4.00"), "Dario": D("0.00")})
        s = saldi(movimenti(Dati(bobine=[petg], stampe=[dopo]), self.regole()), self.QUATTRO)
        self.assertEqual(s, {"Anna": D("-3.00"), "Bruno": D("9.00"), "Carla": D("-3.00"), "Dario": D("-3.00")})
        b = {"petg": petg}
        self.assertEqual((costo_stampa(prima, b, self.regole())["quota_a_testa"], costo_stampa(prima, b, self.regole())["soci"]), (D("4.00"), 3))
        self.assertEqual((costo_stampa(dopo, b, self.regole())["quota_a_testa"], costo_stampa(dopo, b, self.regole())["soci"]), (D("3.00"), 4))

    def test_spese_tra_i_soci_di_quel_giorno(self):
        uguale = lambda giorno: Spesa("x", giorno, "Anna", "12", "Ugello", "uguale")
        s = saldi(movimenti(Dati(spese=[uguale(date(2026, 11, 10))]), self.regole()), self.QUATTRO)
        self.assertEqual(s, {"Anna": D("8.00"), "Bruno": D("-4.00"), "Carla": D("-4.00"), "Dario": D("0.00")})
        s = saldi(movimenti(Dati(spese=[uguale(date(2027, 1, 10))]), self.regole()), self.QUATTRO)      # Carla è uscita
        self.assertEqual(s, {"Anna": D("8.00"), "Bruno": D("-4.00"), "Carla": D("0.00"), "Dario": D("-4.00")})
        # in base all'uso: contano le ore dei soci di quel giorno (Carla ha stampato molto, ma non c'è più)
        pla = Bobina("pla", "PLA", "PLA", "0", 1000, pagata_da="Anna", data_acquisto=date(2026, 11, 1))
        stampe = [Stampa("a", date(2026, 12, 5), "Carla", {"pla": 1}, "30"), Stampa("b", date(2026, 12, 6), "Dario", {"pla": 1}, "9"),
                  Stampa("c", date(2026, 12, 7), "Bruno", {"pla": 1}, "3")]
        d = Dati(bobine=[pla], stampe=stampe, spese=[Spesa("x", date(2027, 1, 10), "Anna", "12", "Piatto")])
        s = saldi(movimenti(d, self.regole()), self.QUATTRO)
        self.assertEqual(s, {"Anna": D("12.00"), "Bruno": D("-3.00"), "Carla": D("0.00"), "Dario": D("-9.00")})

    def test_bobina_di_tutti_e_dei_soci_del_giorno_dell_acquisto(self):
        soc = Bobina("soc", "PLA", "PLA", "30", 1000, pagata_da="Anna", data_acquisto=date(2026, 11, 1), societa=True)   # pagata da Anna, Bruno, Carla
        di_dario = Stampa("s1", date(2026, 12, 10), "Dario", {"soc": 300}, "1")              # 9 €: non l'ha pagata, la rimborsa tutta
        m = movimenti(Dati(bobine=[soc], stampe=[di_dario]), self.regole())
        self.assertEqual(sorted((x.creditore, euro(x.importo)) for x in m), [("Anna", D("3.00")), ("Bruno", D("3.00")), ("Carla", D("3.00"))])
        self.assertEqual(costo_stampa(di_dario, {"soc": soc}, self.regole())["da_rimborsare"], D("9.00"))
        di_anna = Stampa("s2", date(2026, 12, 10), "Anna", {"soc": 300}, "1")                # l'ha pagata per un terzo
        self.assertEqual(costo_stampa(di_anna, {"soc": soc}, self.regole())["da_rimborsare"], D("6.00"))
        # stampa comune in quattro con la bobina dei primi tre: Dario deve il suo quarto, un terzo a ciascuno
        comune = Stampa("s3", date(2026, 12, 10), "Anna", {"soc": 400}, "1", comune=True)    # 12 €
        s = saldi(movimenti(Dati(bobine=[soc], stampe=[comune]), self.regole()), self.QUATTRO)
        self.assertEqual(s, {"Anna": D("1.00"), "Bruno": D("1.00"), "Carla": D("1.00"), "Dario": D("-3.00")})
        self.assertEqual(costo_stampa(comune, {"soc": soc}, self.regole())["da_rimborsare"], D("2.00"))   # Anna: 1 a Bruno, 1 a Carla
        # con gli stessi soci di allora (prima del 1/12) si pareggia da sola, come sempre
        allora = Stampa("s4", date(2026, 11, 10), "Anna", {"soc": 400}, "1", comune=True)
        self.assertEqual(movimenti(Dati(bobine=[soc], stampe=[allora]), self.regole()), [])


class TestOreDallaChiusura(unittest.TestCase):
    def test_spese_in_base_all_uso_con_le_ore_da_un_giorno(self):
        b = bobine_base()
        stampe = [Stampa("s1", date(2026, 11, 2), "Anna", {"petg": 10}, "6"),
                  Stampa("s2", date(2026, 11, 20), "Carla", {"petg": 10}, "2")]
        spese = [Spesa("sp", date(2026, 11, 21), "Bruno", "30", "Ugello", "uso")]
        d = Dati(bobine=b, stampe=stampe, spese=spese)
        tutto = {m.debitore: m.importo for m in movimenti(d, regole()) if m.causale == "spesa"}
        self.assertEqual(tutto, {"Anna": D("22.5"), "Carla": D("7.5")})        # 6 h e 2 h su tutto lo storico
        dopo = {m.debitore: m.importo for m in movimenti(d, regole(), ore_dal=date(2026, 11, 10)) if m.causale == "spesa"}
        self.assertEqual(dopo, {"Carla": D("30")})                              # dal 10/11 ha stampato solo Carla
