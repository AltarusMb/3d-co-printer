"""Testi da tradurre (1.5.0): li cerca nell'interfaccia e nel server e dice quali mancano in web/lingue/<lingua>.js.

Nell'interfaccia un testo si scrive in italiano dentro T`…`: la frase, con {0} {1}… al posto dei valori, è la chiave
del dizionario. I messaggi d'errore del server restano in italiano e li traduce l'interfaccia, riconoscendo la frase.

  python tests/testi_lingue.py            elenca i testi senza traduzione e le traduzioni che non servono più
  python tests/testi_lingue.py --nudi     elenca anche i testi visibili non ancora dentro T`…`
Uso: dalla cartella backend. Lo lancia anche test_api.py.
"""
import ast
import glob
import json
import os
import re
import sys

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
WEB = os.path.join(BASE, "web")
# File in cui tutti i testi visibili devono stare dentro T`…`: tutti gli script.
COMPLETI = sorted(os.path.basename(f)[:-3] for f in glob.glob(os.path.join(WEB, "js", "*.js")))
# Moduli del server i cui messaggi d'errore devono essere nel dizionario.
SERVER_COMPLETI = None          # tutti


# Testi che non sono scritti in un T`…` ma passano da tr(): valori predefiniti e parole composte dal server.
DINAMICI = ["Stampante 3D", "La nostra stampante", "Conti, bobine e prenotazioni della stampante condivisa.", "Esterno",
            "Dispositivo sconosciuto", "Accesso precedente all'aggiornamento", "{0}: servono {1} g ma ne restano {2} g",
            "preparazione pronto", "preparazione rifiutato", "Corrente a forfait", "ore", "forfait", "a_consumo", "parti_uguali", "uso", "uguale",
            "filamento", "corrente", "spesa", "bobina", "pagamento"]


class Modello:
    """Un template literal: pezzi di testo, espressioni tra un pezzo e l'altro, se è un T`…`."""
    def __init__(self, inizio, fine, pezzi, espressioni, tradotto):
        self.inizio, self.fine, self.pezzi, self.espressioni, self.tradotto = inizio, fine, pezzi, espressioni, tradotto


def _salta_stringa(s, i):
    q = s[i]
    i += 1
    while s[i] != q:
        i += 2 if s[i] == "\\" else 1
    return i + 1


def _salta_regex(s, i):
    i, classe = i + 1, False
    while s[i] != "/" or classe:
        if s[i] == "\\":
            i += 1
        elif s[i] == "[":
            classe = True
        elif s[i] == "]":
            classe = False
        i += 1
    return i + 1


def leggi_codice(s, i=0, annidato=False):
    """I template di primo livello da `i` alla fine (o alla graffa che chiude un'espressione). Restituisce (modelli, dove si ferma)."""
    trovati, graffe, prima = [], 0, ""
    while i < len(s):
        c = s[i]
        if c in "\"'":
            i, prima = _salta_stringa(s, i), '"'
            continue
        if c == "/" and s[i + 1:i + 2] == "/":
            i = s.find("\n", i)
            i = len(s) if i < 0 else i
            continue
        if c == "/" and s[i + 1:i + 2] == "*":
            i = s.index("*/", i) + 2
            continue
        if c == "/" and (prima in "(,=:[!&|?{};>+" or not prima):
            i, prima = _salta_regex(s, i), "/"
            continue
        if c == "`":
            m = leggi_modello(s, i)
            trovati.append(m)
            i, prima = m.fine, "`"
            continue
        if c == "{":
            graffe += 1
        elif c == "}":
            if annidato and graffe == 0:
                return trovati, i
            graffe -= 1
        if not c.isspace():
            prima = c
        i += 1
    return trovati, i


def leggi_modello(s, i):
    inizio, pezzi, espressioni, testo = i, [], [], ""
    tradotto = i > 0 and s[i - 1] == "T" and not re.match(r"[\w$.]", s[i - 2:i - 1] or " ")
    i += 1
    while s[i] != "`":
        if s[i] == "\\":
            testo += s[i:i + 2]
            i += 2
        elif s.startswith("${", i):
            _, fine = leggi_codice(s, i + 2, annidato=True)
            pezzi.append(testo)
            espressioni.append(s[i + 2:fine])
            testo, i = "", fine + 1
        else:
            testo += s[i]
            i += 1
    pezzi.append(testo)
    return Modello(inizio, i + 1, pezzi, espressioni, tradotto)


def chiave(pezzi):
    """La frase com'è nel dizionario: spazi semplici, {0} {1}… al posto dei valori."""
    t = "".join(p + (f"{{{n}}}" if n < len(pezzi) - 1 else "") for n, p in enumerate(pezzi))
    return re.sub(r"\s+", " ", t.replace("\\`", "`").replace("\\n", " ").replace("\\'", "'").replace('\\"', '"')).strip()


def tutti_i_modelli(s):
    fuori = []
    for m in leggi_codice(s)[0]:
        fuori.append(m)
        for e in m.espressioni:
            fuori += tutti_i_modelli(e)
    return fuori


def leggi(percorso):
    with open(percorso, encoding="utf-8") as f:
        return f.read()


def testi_interfaccia():
    """{chiave: file} di tutti i T`…` e degli attributi data-t di index.html."""
    trovati = {}
    for f in sorted(glob.glob(os.path.join(WEB, "js", "*.js"))):
        for m in tutti_i_modelli(leggi(f)):
            if m.tradotto:
                trovati.setdefault(chiave(m.pezzi), os.path.basename(f))
    for t in re.findall(r'data-t(?:-aria)?="([^"]+)"', leggi(os.path.join(WEB, "index.html"))):
        trovati.setdefault(t, "index.html")
    return trovati


def testi_server(moduli=None):
    """{chiave: file} dei messaggi d'errore (HTTPException e File3mfNonValido) scritti nel server."""
    trovati = {}
    for f in sorted(glob.glob(os.path.join(BASE, "app", "**", "*.py"), recursive=True)):
        nome = os.path.relpath(f, os.path.join(BASE, "app")).replace(os.sep, "/")
        if moduli is not None and nome not in moduli:
            continue
        for x in ast.walk(ast.parse(leggi(f))):
            if not (isinstance(x, ast.Call) and getattr(x.func, "id", "") in ("HTTPException", "File3mfNonValido")):
                continue
            for a in list(x.args) + [k.value for k in x.keywords if k.arg == "detail"]:
                for t in _frasi(a):
                    trovati.setdefault(t, nome)
    return trovati


def _frasi(a):
    if isinstance(a, ast.Constant) and isinstance(a.value, str):
        return [re.sub(r"\s+", " ", a.value).strip()]
    if isinstance(a, ast.JoinedStr):
        t, n = "", 0
        for v in a.values:
            if isinstance(v, ast.Constant):
                t += v.value
            else:
                t += f"{{{n}}}"
                n += 1
        return [re.sub(r"\s+", " ", t).strip()]
    if isinstance(a, ast.IfExp):
        return _frasi(a.body) + _frasi(a.orelse)
    return []


def testi_composti():
    """{chiave: file}: le voci del registro (registra(c, chi, "azione", …)) e i testi dell'Excel (t("…") in api/conti.py)."""
    trovati = {}
    for f in glob.glob(os.path.join(BASE, "app", "**", "*.py"), recursive=True):
        for x in ast.walk(ast.parse(leggi(f))):
            if not isinstance(x, ast.Call):
                continue
            nome = getattr(x.func, "id", "")
            if nome == "registra" and len(x.args) > 2:
                trovati.update(dict.fromkeys(_frasi(x.args[2]), "registro"))
            elif nome == "t" and x.args and f.endswith("conti.py"):
                trovati.update(dict.fromkeys(_frasi(x.args[0]), "Excel"))
    return trovati


def testi_lettore():
    """{chiave: file} dei messaggi di web/lavoro/lettore.js (errori e avvisi del visualizzatore 3D): li traduce chi li riceve."""
    s = leggi(os.path.join(WEB, "lavoro", "lettore.js"))
    trovati = re.findall(r'(?:Error|avvisi\.add)\("([^"]+)"\)', s) + re.findall(r'[?:\[] "([A-Z][^"]*[a-z] [^"]*)"', s)
    return dict.fromkeys(trovati + ["Pezzo {0}", "Modello molto grande: l'interno degli ultimi strati non è mostrato"], "lettore.js")


def dizionario(lingua):
    """Le coppie di web/lingue/<lingua>.js: il file contiene un oggetto JSON tra le righe TESTI e FINE."""
    s = leggi(os.path.join(WEB, "lingue", lingua + ".js"))
    return json.loads(s[s.index("/* TESTI */") + 11:s.index("/* FINE */")])


def segnaposti(t):
    return sorted(set(re.findall(r"\{\d+\}", t)))


def testi_nudi(nome):
    """Testi visibili rimasti fuori da T`…` in uno script: tra i tag, negli attributi, negli avvisi e nelle finestre."""
    s, fuori = leggi(os.path.join(WEB, "js", nome + ".js")), []
    parola = re.compile(r"[A-Za-zàèéìòù]{3,}")
    for m in tutti_i_modelli(s):
        if m.tradotto or not re.search(r"<\w", "".join(m.pezzi)):
            continue
        html = "\x00".join(m.pezzi)
        for t in re.split(r"<[^>]*>", html):
            if parola.search(t) and "=" not in t:
                fuori.append(" ".join(t.replace("\x00", "…").split()))
        fuori += [v for v in re.findall(r'(?:placeholder|aria-label|title|alt)="([^"]*)"', html) if parola.search(v)]
    fuori += re.findall(r'(?:avviso|pannello|dialogo|Error)\((["`][^"`]{3,}["`])', s)
    return [t for t in fuori if t not in ESENTI]


ESENTI = {"Spoolcrew", "Spoolcrew ……", "PC", "…kWh", "3MF", "Lingua / Language", "https://makerworld.com/…", "… · …… · AMS: … · …", "…/kWh · … · … · …", "… W", "…/kWh"}


def controlla(lingua="en"):
    """(mancanti, segnaposti sbagliati, inutili, nudi)"""
    d, ui, sv = dizionario(lingua), testi_interfaccia(), testi_server(SERVER_COMPLETI)
    mancanti = {k: f for k, f in {**sv, **testi_composti(), **testi_lettore(), **ui, **dict.fromkeys(DINAMICI, "valore predefinito")}.items() if k not in d}
    sbagliati = [k for k, v in d.items() if not set(segnaposti(v)) <= set(segnaposti(k))]
    dinamici = set(testi_server()) | set(testi_composti()) | set(testi_lettore()) | set(DINAMICI)
    inutili = [k for k in d if k not in ui and k not in dinamici]
    return mancanti, sbagliati, inutili, {n: t for n in COMPLETI if (t := testi_nudi(n))}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    mancanti, sbagliati, inutili, nudi = controlla()
    print(f"{len(dizionario('en'))} testi nel dizionario inglese")
    for titolo, voci in (("SENZA TRADUZIONE", [f"{f}: {json.dumps(k, ensure_ascii=False)}" for k, f in mancanti.items()]),
                         ("VALORI {0} DIVERSI", sbagliati), ("NON SERVONO PIÙ", inutili)):
        if voci:
            print(f"\n{titolo} ({len(voci)})", *voci, sep="\n  ")
    if "--nudi" in sys.argv:
        for f in sorted(glob.glob(os.path.join(WEB, "js", "*.js"))):
            t = testi_nudi(os.path.basename(f)[:-3])
            if t:
                print(f"\n{os.path.basename(f)}: {len(t)} testi fuori da T", *t[:400], sep="\n  ")
    elif nudi:
        print("\nTESTI FUORI DA T NEI FILE COMPLETI", nudi)
