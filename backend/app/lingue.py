"""Testi in un'altra lingua per ciò che compone il server (1.5.0): oggi solo l'Excel dei conti.

Il dizionario è quello dell'interfaccia (web/lingue/<lingua>.js, un oggetto JSON tra le righe TESTI e FINE), così ogni
frase si traduce una volta sola. Gli errori invece restano in italiano: li traduce l'interfaccia (js/base.js, tr()).
"""
from __future__ import annotations

import json
import os
import re

WEB = os.environ.get("STAMPANTE_WEB", os.path.join(os.path.dirname(__file__), "..", "web"))


def traduttore(lingua: str | None):
    """t("Creato il {0} da {1}", giorno, nome): la frase tradotta con i valori al loro posto. Se la lingua o la frase non
    ci sono, resta l'italiano."""
    testi: dict = {}
    if lingua and re.fullmatch(r"[a-z]{2}", lingua) and lingua != "it":
        try:
            with open(os.path.join(WEB, "lingue", lingua + ".js"), encoding="utf-8") as f:
                s = f.read()
            testi = json.loads(s[s.index("/* TESTI */") + 11:s.index("/* FINE */")])
        except (OSError, ValueError):
            testi = {}

    def t(frase: str, *valori) -> str:
        return re.sub(r"\{(\d+)\}", lambda m: str(valori[int(m[1])]), testi.get(frase, frase))

    t.italiano = not testi
    return t
