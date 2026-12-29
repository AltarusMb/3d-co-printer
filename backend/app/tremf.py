"""Lettura dei file .3mf di Bambu Studio (anche .gcode.3mf): piatti, tempi, grammi, impostazioni.

Il .3mf è un archivio zip. Da Bambu Studio contiene, per ogni piatto:
- Metadata/slice_info.config  → tempo stimato (prediction, secondi), peso, filamenti (tipo, colore, grammi)
  — presente solo se il file è stato "affettato" (slicing);
- Metadata/model_settings.config → nome del piatto e file dell'anteprima;
- Metadata/plate_N.png → anteprima del piatto;
- Metadata/project_settings.config (JSON) → piatto, ugello, layer, riempimento, supporti, profilo, temperature.

Il file arriva da un socio: si legge solo come dati, con limiti di dimensione, senza eseguire nulla.
"""
from __future__ import annotations

import json
import re
import zipfile
import zlib
import xml.etree.ElementTree as ET

MAX_CONFIG = 8 * 1024 * 1024          # un file di configurazione non supera qualche MB
MAX_ANTEPRIMA = 4 * 1024 * 1024
PIATTI_BAMBU = {"Textured PEI Plate": "Textured PEI", "Smooth PEI Plate": "Smooth PEI", "Cool Plate": "Cool Plate",
                "High Temp Plate": "High Temp Plate", "Engineering Plate": "Engineering Plate",
                "Supertack Plate": "Cool Plate SuperTack"}
TEMP_PIATTO = {"Textured PEI Plate": "textured_plate_temp", "Smooth PEI Plate": "hot_plate_temp", "High Temp Plate": "hot_plate_temp",
               "Cool Plate": "cool_plate_temp", "Engineering Plate": "eng_plate_temp", "Supertack Plate": "supertack_plate_temp"}


class File3mfNonValido(ValueError):
    pass


def _leggi(z: zipfile.ZipFile, nome: str, massimo: int = MAX_CONFIG) -> bytes | None:
    try:
        info = z.getinfo(nome)
    except KeyError:
        return None
    if info.file_size > massimo:
        raise File3mfNonValido(f"{nome} troppo grande")
    try:
        return z.read(info)
    except (zipfile.BadZipFile, zlib.error, EOFError, OSError) as e:
        raise File3mfNonValido("Il file .3mf è danneggiato") from e


def _meta(el) -> dict:
    return {m.get("key"): m.get("value") for m in el.findall("metadata")}


def _numero(v, tipo=float):
    try:
        return tipo(str(v).strip().rstrip("%").split(",")[0])
    except (TypeError, ValueError):
        return None


def _elemento(lista, i):
    return lista[i] if isinstance(lista, list) and 0 <= i < len(lista) else None


def _tecnica(ps: dict, filamento_id: int | None) -> dict:
    """Impostazioni del progetto → campi della sezione tecnica dell'app."""
    t: dict = {}
    letto = ps.get("curr_bed_type")
    if letto:
        t["piatto"] = PIATTI_BAMBU.get(letto, letto)[:40]
    ugelli = ps.get("nozzle_diameter")
    diam = _elemento(ugelli, 0) if isinstance(ugelli, list) else ugelli
    if diam is not None and str(_numero(diam)) in ("0.2", "0.4", "0.6", "0.8"):
        t["ugello_diametro"] = str(_numero(diam))
    layer = _numero(ps.get("layer_height"))
    if layer and 0 < layer <= 2:
        t["layer_mm"] = str(layer)
    infill = _numero(ps.get("sparse_infill_density"), int)
    if infill is not None and 0 <= infill <= 100:
        t["riempimento_pct"] = infill
    if ps.get("sparse_infill_pattern"):
        t["riempimento_tipo"] = str(ps["sparse_infill_pattern"])[:30]
    if "enable_support" in ps:
        attivo = str(ps.get("enable_support")) in ("1", "true", "True")
        tipo = str(ps.get("support_type") or "")
        t["supporti"] = ("albero" if tipo.startswith("tree") else "normali") if attivo else "no"
    if ps.get("print_settings_id"):
        t["profilo"] = str(ps["print_settings_id"])[:60]
    # temperature del filamento usato: gli array hanno un valore (o un gruppo di valori) per filamento
    tipi = ps.get("filament_type")
    n = len(tipi) if isinstance(tipi, list) and tipi else 0
    if filamento_id and n:
        i = filamento_id - 1
        tu = ps.get("nozzle_temperature")
        if isinstance(tu, list) and len(tu) >= n:
            v = _numero(_elemento(tu, i * (len(tu) // n)), int)
            if v and 0 < v <= 400:
                t["temp_ugello"] = v
        chiave = TEMP_PIATTO.get(letto or "")
        tp = ps.get(chiave) if chiave else None
        if isinstance(tp, list) and len(tp) >= n:
            v = _numero(_elemento(tp, i * (len(tp) // n)), int)
            if v is not None and 0 <= v <= 150:
                t["temp_piatto"] = v
    t["piatti"] = 1
    return t


def analizza(percorso: str, nome_file: str = "") -> dict:
    """Restituisce {"progetto", "affettato", "stampante", "piatti": [...]} oppure solleva File3mfNonValido."""
    try:
        z = zipfile.ZipFile(percorso)
    except (zipfile.BadZipFile, OSError) as e:
        raise File3mfNonValido("Non è un file .3mf valido") from e
    with z:
        nomi = set(z.namelist())
        if not any(n.startswith("3D/") or n.startswith("Metadata/") for n in nomi):
            raise File3mfNonValido("Non è un file .3mf valido")
        ps: dict = {}
        grezzo = _leggi(z, "Metadata/project_settings.config")
        if grezzo:
            try:
                ps = json.loads(grezzo)
            except (ValueError, UnicodeDecodeError):
                ps = {}
        nomi_piatti, anteprime = {}, {}
        ms = _leggi(z, "Metadata/model_settings.config")
        if ms:
            try:
                for p in ET.fromstring(ms).findall("plate"):
                    m = _meta(p)
                    i = _numero(m.get("plater_id"), int)
                    if i:
                        nomi_piatti[i] = (m.get("plater_name") or "").strip()
                        if m.get("thumbnail_file") in nomi:
                            anteprime[i] = m["thumbnail_file"]
            except ET.ParseError:
                pass
        piatti = []
        si = _leggi(z, "Metadata/slice_info.config")
        if si:
            try:
                radice = ET.fromstring(si)
            except ET.ParseError as e:
                raise File3mfNonValido("Dati di slicing illeggibili") from e
            for p in radice.findall("plate"):
                m = _meta(p)
                i = _numero(m.get("index"), int) or len(piatti) + 1
                filamenti = []
                for f in p.findall("filament"):
                    fid = _numero(f.get("id"), int)
                    codice = (f.get("tray_info_idx") or "").strip()
                    filamenti.append({"id": fid, "tipo": (f.get("type") or "").strip(), "colore": (f.get("color") or "").strip()[:9],
                                      "grammi": _numero(f.get("used_g")) or 0.0, "codice": codice,
                                      "originale_bambu": codice.startswith("GF")})
                # ugello di ogni filamento (1.2.0): filament_maps ha un valore per filamento del progetto, 1 = sinistro
                # (principale), 2 = destro, secondo Bambu Studio
                mappe = (m.get("filament_maps") or "").split()
                lati = {"1": "sinistro", "2": "destro"}
                for f in filamenti:
                    if f["id"] and len(mappe) >= f["id"]:
                        f["ugello"] = lati.get(mappe[f["id"] - 1])
                usati = {f.get("ugello") for f in filamenti if f.get("ugello") and f["grammi"] > 0}
                principale = max(filamenti, key=lambda x: x["grammi"])["id"] if filamenti else None
                piatti.append({"indice": i, "nome": nomi_piatti.get(i, ""),
                               "oggetti": [o.get("name") for o in p.findall("object") if o.get("skipped") != "true" and o.get("name")],
                               "secondi": _numero(m.get("prediction"), int) or 0, "grammi": _numero(m.get("weight")) or 0.0,
                               "supporti": m.get("support_used") == "true", "filamenti": filamenti,
                               "anteprima": f"Metadata/plate_{i}.png" in nomi or i in anteprime,
                               "switch": m.get("has_filament_switcher") == "true",
                               "tecnica": {**_tecnica(ps, principale),
                                           **({"ugello_lato": "entrambi" if len(usati) > 1 else usati.pop()} if usati else {})}})
        affettato = bool(piatti)
        if not piatti:                       # progetto mai affettato: solo nomi e anteprime
            for i in sorted(nomi_piatti) or [1]:
                piatti.append({"indice": i, "nome": nomi_piatti.get(i, ""), "oggetti": [], "secondi": 0, "grammi": 0.0,
                               "supporti": None, "filamenti": [], "anteprima": f"Metadata/plate_{i}.png" in nomi or i in anteprime,
                               "tecnica": _tecnica(ps, None)})
        progetto = re.sub(r"(\.gcode)?\.3mf$", "", nome_file, flags=re.I).replace("_", " ").strip() or "Progetto"
        return {"progetto": progetto[:120], "affettato": affettato, "stampante": str(ps.get("printer_model") or "")[:60],
                "piatti": sorted(piatti, key=lambda x: x["indice"])}


def anteprima(percorso: str, indice: int) -> bytes | None:
    """PNG dell'anteprima del piatto (None se manca)."""
    try:
        with zipfile.ZipFile(percorso) as z:
            for nome in (f"Metadata/plate_{indice}.png", f"Metadata/plate_{indice}_small.png"):
                dati = _leggi(z, nome, MAX_ANTEPRIMA)
                if dati and dati[:8] == b"\x89PNG\r\n\x1a\n":
                    return dati
    except (zipfile.BadZipFile, OSError, File3mfNonValido):
        return None
    return None
