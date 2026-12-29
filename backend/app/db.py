"""Database SQLite: schema, connessione e registro delle modifiche."""
from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime

DB_PATH = os.environ.get("STAMPANTE_DB", os.path.join(os.path.dirname(__file__), "..", "dati", "stampante.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS persone(
  nome TEXT PRIMARY KEY, email TEXT UNIQUE, colore TEXT NOT NULL,
  pw_hash TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessioni(
  token TEXT PRIMARY KEY, nome TEXT NOT NULL REFERENCES persone(nome), scade TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bobine(
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, materiale TEXT NOT NULL, colore TEXT,
  prezzo TEXT NOT NULL, grammi INTEGER NOT NULL, pagata_da TEXT NOT NULL REFERENCES persone(nome),
  comune INTEGER NOT NULL, data_acquisto TEXT NOT NULL, posizione TEXT,
  archiviata INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS stampe(
  id TEXT PRIMARY KEY, data TEXT NOT NULL, chi TEXT NOT NULL REFERENCES persone(nome),
  ore TEXT NOT NULL, esito TEXT NOT NULL, descrizione TEXT, creata_da TEXT NOT NULL, creata TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS consumi(
  stampa_id TEXT NOT NULL REFERENCES stampe(id) ON DELETE CASCADE,
  bobina_id TEXT NOT NULL REFERENCES bobine(id), grammi TEXT NOT NULL,
  PRIMARY KEY(stampa_id, bobina_id));
CREATE TABLE IF NOT EXISTS spese(
  id TEXT PRIMARY KEY, data TEXT NOT NULL, pagata_da TEXT NOT NULL REFERENCES persone(nome),
  importo TEXT NOT NULL, descrizione TEXT NOT NULL, ripartizione TEXT);
CREATE TABLE IF NOT EXISTS pagamenti(
  id TEXT PRIMARY KEY, data TEXT NOT NULL, da TEXT NOT NULL REFERENCES persone(nome),
  a TEXT NOT NULL REFERENCES persone(nome), importo TEXT NOT NULL, confermato INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS prenotazioni(
  id TEXT PRIMARY KEY, chi TEXT NOT NULL REFERENCES persone(nome),
  inizio TEXT NOT NULL, fine TEXT NOT NULL, descrizione TEXT, materiale TEXT);
CREATE TABLE IF NOT EXISTS impostazioni(chiave TEXT PRIMARY KEY, valore TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS registro(
  id INTEGER PRIMARY KEY AUTOINCREMENT, quando TEXT NOT NULL, chi TEXT NOT NULL,
  azione TEXT NOT NULL, dettaglio TEXT);
"""


# Posizioni fisiche della stampante, sempre in quest'ordine (vedi Specifiche/Decisioni_Magazzino_0.6.md, D5)
SLOT = ("AMS 1", "AMS 2", "AMS 3", "AMS 4", "SUPPORTO")
# 0.11.0: le posizioni si configurano (tabella `posti`); un database nuovo parte da questi nomi, cambiabili.
# La vecchia tabella `posizioni` (con i 5 SLOT fissi da un vincolo CHECK) resta per il ritorno alla 0.10.2.
# 1.2.0: nomi come in Bambu Studio (A1–A4 = primo AMS) e gruppi.
POSTI_PREDEFINITI = ("A1", "A2", "A3", "A4", "Esterno")
GRUPPO_ESTERNO = "Esterno"
VERSIONE_SCHEMA = 13

# 0.6 — Magazzino: inventario spool, associazioni bobina↔spool, posizioni fisiche.
# I vincoli più importanti stanno nel database, non solo nell'interfaccia.
MIGRAZIONE_1 = f"""
ALTER TABLE bobine ADD COLUMN variante TEXT;
ALTER TABLE bobine ADD COLUMN marca TEXT;
ALTER TABLE bobine ADD COLUMN originale_bambu INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bobine ADD COLUMN colore_nome TEXT;
ALTER TABLE bobine ADD COLUMN sku TEXT;
ALTER TABLE bobine ADD COLUMN stato_asciugatura TEXT NOT NULL DEFAULT 'non_verificato';
ALTER TABLE bobine ADD COLUMN ultima_asciugatura TEXT;
ALTER TABLE bobine ADD COLUMN stato TEXT NOT NULL DEFAULT 'attivo';
ALTER TABLE bobine ADD COLUMN dove TEXT;
ALTER TABLE bobine ADD COLUMN note TEXT;
ALTER TABLE bobine ADD COLUMN creata TEXT;
ALTER TABLE bobine ADD COLUMN modificata TEXT;

CREATE TABLE spool(
  id TEXT PRIMARY KEY, marca TEXT NOT NULL, modello TEXT, materiale_costruttivo TEXT,
  riutilizzabile INTEGER NOT NULL DEFAULT 1,
  compatibilita_ams TEXT NOT NULL DEFAULT 'da_verificare' CHECK (compatibilita_ams IN ('si','no','da_verificare')),
  proprietario TEXT REFERENCES persone(nome),          -- NULL = comune
  data_acquisizione TEXT, prezzo TEXT, dismesso_at TEXT, note TEXT,
  creato TEXT NOT NULL, creato_da TEXT NOT NULL);

CREATE TABLE associazioni(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  materiale_id TEXT NOT NULL REFERENCES bobine(id),
  spool_id TEXT NOT NULL REFERENCES spool(id),
  montato_at TEXT NOT NULL, chi TEXT NOT NULL,
  liberato_at TEXT, chi_fine TEXT,
  motivo_fine TEXT CHECK (motivo_fine IS NULL OR motivo_fine IN ('esaurimento','correzione','eliminazione')),
  nota_fine TEXT);
-- un'associazione attiva per spool e una per materiale
CREATE UNIQUE INDEX associazione_attiva_spool ON associazioni(spool_id) WHERE liberato_at IS NULL;
CREATE UNIQUE INDEX associazione_attiva_materiale ON associazioni(materiale_id) WHERE liberato_at IS NULL;

CREATE TABLE posizioni(
  slot TEXT PRIMARY KEY CHECK (slot IN ({",".join(f"'{s}'" for s in SLOT)})),
  ordine INTEGER NOT NULL,
  materiale_id TEXT UNIQUE REFERENCES bobine(id),
  aggiornata TEXT, da TEXT);
{chr(10).join(f"INSERT INTO posizioni(slot, ordine) VALUES ('{s}', {i});" for i, s in enumerate(SLOT, 1))}

CREATE TRIGGER associazione_valida BEFORE INSERT ON associazioni
WHEN NEW.liberato_at IS NULL BEGIN
  SELECT RAISE(ABORT, 'La bobina non è attiva')
    WHERE (SELECT stato FROM bobine WHERE id = NEW.materiale_id) IS NOT 'attivo';
  SELECT RAISE(ABORT, 'Lo spool è dismesso')
    WHERE (SELECT dismesso_at FROM spool WHERE id = NEW.spool_id) IS NOT NULL;
END;
CREATE TRIGGER associazione_non_caricata BEFORE UPDATE OF liberato_at ON associazioni
WHEN NEW.liberato_at IS NOT NULL BEGIN
  SELECT RAISE(ABORT, 'La bobina è ancora in stampante: prima va tolta dal gestore')
    WHERE EXISTS (SELECT 1 FROM posizioni WHERE materiale_id = NEW.materiale_id);
END;
CREATE TRIGGER posizione_con_spool BEFORE UPDATE OF materiale_id ON posizioni
WHEN NEW.materiale_id IS NOT NULL BEGIN
  SELECT RAISE(ABORT, 'In stampante va solo una bobina su spool')
    WHERE NOT EXISTS (SELECT 1 FROM associazioni WHERE materiale_id = NEW.materiale_id AND liberato_at IS NULL);
  SELECT RAISE(ABORT, 'La bobina non è attiva')
    WHERE (SELECT stato FROM bobine WHERE id = NEW.materiale_id) IS NOT 'attivo';
END;
CREATE TRIGGER spool_dismesso_libero BEFORE UPDATE OF dismesso_at ON spool
WHEN NEW.dismesso_at IS NOT NULL BEGIN
  SELECT RAISE(ABORT, 'Lo spool è occupato da una bobina')
    WHERE EXISTS (SELECT 1 FROM associazioni WHERE spool_id = NEW.id AND liberato_at IS NULL);
END;
"""

VARIANTI = ("Basic", "Matte", "Silk", "CF", "HF", "Translucent", "Galaxy", "Marble")


def componi_nome(famiglia: str | None, variante: str | None, colore_nome: str | None) -> str:
    """Il nome della bobina non si scrive a mano: "PLA Basic Nero" (Decisioni E1)."""
    return " ".join(p.strip() for p in (famiglia, variante, colore_nome) if p and p.strip())[:60] or "Bobina"


def _converti_bobina_vecchia(r: sqlite3.Row) -> dict:
    """Bobine della 0.4 → campi del Magazzino (Decisioni D2). Esempio: "PLA basic nero"."""
    parole = (r["nome"] or "").split()
    variante = next((v for v in VARIANTI if v.lower() in (p.lower() for p in parole)), None)
    resto = [p for p in parole if p.lower() not in {(r["materiale"] or "").lower(), (variante or "").lower()}]
    colore_nome = " ".join(resto).strip() or r["nome"]
    bambu = variante == "Basic"
    vecchia = r["posizione"]
    note = f"Prima della 0.6 era in: {vecchia}. Dati convertiti in automatico: verificare marca e originale." if vecchia \
        else "Dati convertiti in automatico: verificare marca e originale."
    return {"variante": variante, "colore_nome": colore_nome[:1].upper() + colore_nome[1:],
            "marca": "Bambu Lab" if bambu else "Da verificare", "originale_bambu": int(bambu),
            "dove": vecchia if vecchia and not vecchia.upper().startswith("AMS") and vecchia != "Bobina esterna" else None,
            "note": note, "stato": "archiviato" if r["archiviata"] else "attivo"}


def _migrazione_1(conn: sqlite3.Connection) -> None:
    _esegui(conn, MIGRAZIONE_1)
    ora = adesso()
    for r in conn.execute("SELECT * FROM bobine").fetchall():
        nuovi = _converti_bobina_vecchia(r)
        conn.execute("UPDATE bobine SET nome=?, variante=?, colore_nome=?, marca=?, originale_bambu=?, dove=?, note=?, "
                     "stato=?, posizione=NULL, creata=?, modificata=? WHERE id=?",
                     (componi_nome(r["materiale"], nuovi["variante"], nuovi["colore_nome"]), nuovi["variante"],
                      nuovi["colore_nome"], nuovi["marca"], nuovi["originale_bambu"], nuovi["dove"],
                      nuovi["note"], nuovi["stato"], ora, ora, r["id"]))
    # il gestore (chi cambia fisicamente i materiali) parte da chi ospita la stampante
    regole = conn.execute("SELECT valore FROM impostazioni WHERE chiave = 'regole_storico'").fetchone()
    ospite = json.loads(regole["valore"])[-1]["valori"].get("ospite") if regole else None
    if ospite and conn.execute("SELECT 1 FROM persone WHERE nome = ?", (ospite,)).fetchone():
        conn.execute("INSERT OR IGNORE INTO impostazioni(chiave, valore) VALUES ('gestore', ?)", (ospite,))
    # altrimenti il gestore si sceglie quando ci sono soci e regole (migrazione 8 o avvio dell'app)
    conn.execute("INSERT OR IGNORE INTO impostazioni(chiave, valore) VALUES ('config_versione', '0')")


# 0.10.0 — niente di "nostro" nel codice: soci, regole di partenza, nome e immagine dell'app stanno nei dati.
# Solo righe in più in `impostazioni`: la versione precedente continua a funzionare con questo database.
#
# Prima della 0.10 le regole e il nome dell'app erano scritti nel codice. Un database di allora che non ha mai
# salvato le regole dall'app riceve qui, una volta, le regole predefinite (ospite: la prima persona) e
# l'aspetto predefinito, con i nomi dei suoi soci nella frase della schermata di ingresso.
# (Fino alla 0.12 qui c'erano le scelte del gruppo d'origine; dalla 1.0.0 il codice non ne contiene più.)


def _migrazione_8(conn: sqlite3.Connection) -> None:
    from .comune import ASPETTO_PREDEFINITO
    from .servizi import REGOLE_PREDEFINITE
    nomi = [r["nome"] for r in conn.execute("SELECT nome FROM persone ORDER BY rowid")]
    if not nomi:
        return                                    # database nuovo: nessuna eredità, si parte dai valori generici
    regole = conn.execute("SELECT valore FROM impostazioni WHERE chiave = 'regole_storico'").fetchone()
    if regole:
        storico = json.loads(regole["valore"])
    else:                                         # regole mai salvate dall'app: valevano quelle del codice
        vecchie = conn.execute("SELECT valore FROM impostazioni WHERE chiave = 'regole'").fetchone()   # 0.1-0.3
        storico = [{"dal": "2000-01-01", "valori": json.loads(vecchie["valore"]) if vecchie else {"ospite": nomi[0], **REGOLE_PREDEFINITE}, "chi": "sistema"}]
        conn.execute("INSERT INTO impostazioni(chiave, valore) VALUES ('regole_storico', ?)", (json.dumps(storico),))
    ospite = storico[-1]["valori"].get("ospite")
    if ospite in nomi:
        conn.execute("INSERT OR IGNORE INTO impostazioni(chiave, valore) VALUES ('gestore', ?)", (ospite,))
    elenco = nomi[0] if len(nomi) == 1 else ", ".join(nomi[:-1]) + " e " + nomi[-1]
    aspetto = {**ASPETTO_PREDEFINITO, "descrizione": f"Conti, bobine e prenotazioni della stampante di {elenco}."}
    conn.execute("INSERT OR IGNORE INTO impostazioni(chiave, valore) VALUES ('aspetto', ?)", (json.dumps(aspetto, ensure_ascii=False),))
    # (la foto di copertina, che stava tra i file dell'app, l'ha copiata nei dati la 0.10.0 al primo avvio)


# 0.7 — stampe comuni (costo diviso tra i soci) e bozze (simulazioni visibili solo a chi le crea)
MIGRAZIONE_2 = """
ALTER TABLE stampe ADD COLUMN comune INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stampe ADD COLUMN bozza INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stampe ADD COLUMN confermata TEXT;
"""


# 0.8 — scheda stampa dettagliata per l'Archivio: ora di inizio, per chi, sezione tecnica, note…
MIGRAZIONE_3 = """
ALTER TABLE stampe ADD COLUMN ora_inizio TEXT;
ALTER TABLE stampe ADD COLUMN per_altri INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stampe ADD COLUMN destinatario TEXT;
ALTER TABLE stampe ADD COLUMN tecnica TEXT;
ALTER TABLE stampe ADD COLUMN note TEXT;
ALTER TABLE stampe ADD COLUMN motivo_fallimento TEXT;
ALTER TABLE stampe ADD COLUMN voto INTEGER;
ALTER TABLE stampe ADD COLUMN etichette TEXT;
ALTER TABLE stampe ADD COLUMN link_modello TEXT;
ALTER TABLE stampe ADD COLUMN autore_modello TEXT;
ALTER TABLE stampe ADD COLUMN modificata TEXT;
"""


# 0.8.2 — allegati (foto, video, file 3D). stampa_id vuoto = caricamento in corso, non ancora collegato.
MIGRAZIONE_4 = """
CREATE TABLE allegati(
  id TEXT PRIMARY KEY,
  stampa_id TEXT REFERENCES stampe(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('foto','video','modello','altro')),
  nome TEXT NOT NULL, mime TEXT NOT NULL, dimensione INTEGER NOT NULL, ricevuti INTEGER NOT NULL DEFAULT 0,
  file TEXT NOT NULL, miniatura TEXT, copertina INTEGER NOT NULL DEFAULT 0, piatto INTEGER,
  caricato_da TEXT NOT NULL, caricato TEXT NOT NULL, completo INTEGER NOT NULL DEFAULT 0);
CREATE INDEX allegati_stampa ON allegati(stampa_id);
"""


# 0.9.0 — prenotazioni con materiali (fase C del Magazzino), orari vietati, spese correggibili, note di sviluppo
# 0.9.2 — bobine comprate dalla società (pagate da tutti in parti uguali)
MIGRAZIONE_6 = """
ALTER TABLE bobine ADD COLUMN societa INTEGER NOT NULL DEFAULT 0;
"""

# 0.9.3 — pagamenti confermati annullabili (restano visibili, barrati) e prenotazioni passate "chiuse"
# (non stampata). Solo colonne in più: la versione precedente continua a funzionare con questo database.
MIGRAZIONE_7 = """
ALTER TABLE pagamenti ADD COLUMN annullato INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pagamenti ADD COLUMN annullato_da TEXT;
ALTER TABLE pagamenti ADD COLUMN annullato_il TEXT;
ALTER TABLE prenotazioni ADD COLUMN chiusa TEXT;
"""

MIGRAZIONE_5 = """
ALTER TABLE prenotazioni ADD COLUMN bozza_id TEXT;
ALTER TABLE prenotazioni ADD COLUMN creata TEXT;
ALTER TABLE prenotazioni ADD COLUMN modificata TEXT;
CREATE TABLE richieste_materiali(
  prenotazione_id TEXT NOT NULL REFERENCES prenotazioni(id) ON DELETE CASCADE,
  bobina_id TEXT NOT NULL REFERENCES bobine(id),
  grammi TEXT,
  PRIMARY KEY (prenotazione_id, bobina_id));
CREATE TABLE preparazioni(
  prenotazione_id TEXT PRIMARY KEY REFERENCES prenotazioni(id) ON DELETE CASCADE,
  stato TEXT NOT NULL CHECK (stato IN ('pronto','rifiutato')),
  config_versione INTEGER, da TEXT NOT NULL, quando TEXT NOT NULL, nota TEXT);
CREATE TABLE orari_vietati(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  giorni TEXT NOT NULL DEFAULT '1234567', dalle TEXT NOT NULL, alle TEXT NOT NULL,
  materiali TEXT, nota TEXT, creato_da TEXT NOT NULL, creato TEXT NOT NULL);
ALTER TABLE spese ADD COLUMN creata_da TEXT;
ALTER TABLE spese ADD COLUMN annullata INTEGER NOT NULL DEFAULT 0;
ALTER TABLE spese ADD COLUMN annullata_da TEXT;
ALTER TABLE spese ADD COLUMN modificata TEXT;
UPDATE spese SET creata_da = pagata_da WHERE creata_da IS NULL;
CREATE TABLE note_sviluppo(
  id INTEGER PRIMARY KEY AUTOINCREMENT, testo TEXT NOT NULL, pagina TEXT, url TEXT, versione TEXT, contesto TEXT,
  stato TEXT NOT NULL DEFAULT 'aperta' CHECK (stato IN ('aperta','in_lavorazione','fatta','scartata')),
  risposta TEXT, autore TEXT, creato TEXT NOT NULL, aggiornato TEXT NOT NULL);
"""


# 0.10.1 — soci gestiti dall'app (entrano, escono, invito personale) e dispositivi collegati.
# Solo colonne in più. `dal` / `al`: da che giorno e fino a che giorno (compreso) uno è socio; vuoti = da
# sempre / lo è ancora. Ciò che si divide tra tutti si divide tra i soci di quel giorno (motore, `presenze`).
# Attenzione al ritorno indietro: una versione precedente non conosce queste date e, se nel frattempo è
# entrato o uscito qualcuno, ridividerebbe i conti tra tutti.
MIGRAZIONE_9 = """
ALTER TABLE persone ADD COLUMN dal TEXT;
ALTER TABLE persone ADD COLUMN al TEXT;
ALTER TABLE persone ADD COLUMN invito TEXT;
ALTER TABLE persone ADD COLUMN invito_scade TEXT;
ALTER TABLE sessioni ADD COLUMN creata TEXT;
ALTER TABLE sessioni ADD COLUMN ultimo_uso TEXT;
ALTER TABLE sessioni ADD COLUMN dispositivo TEXT;
"""


# 0.11.0 — Posizioni della stampante configurabili. `slot_vecchio` lega i primi cinque posti alla vecchia
# tabella `posizioni`, che l'app tiene allineata finché serve al ritorno indietro.
MIGRAZIONE_10 = """
CREATE TABLE posti(
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  ordine INTEGER NOT NULL,
  attivo INTEGER NOT NULL DEFAULT 1,
  materiale_id TEXT UNIQUE REFERENCES bobine(id),
  aggiornata TEXT, da TEXT,
  slot_vecchio TEXT UNIQUE);
"""


# 1.1.0 — chiusura del pareggio (punto fermo con i saldi di quel giorno) e "come pagarmi" di ogni socio.
MIGRAZIONE_11 = """
CREATE TABLE chiusure(
  id TEXT PRIMARY KEY,
  fino_al TEXT NOT NULL,
  creata TEXT NOT NULL,
  chi TEXT NOT NULL,
  saldi TEXT NOT NULL,
  riaperta TEXT, riaperta_da TEXT);
ALTER TABLE persone ADD COLUMN come_pagarmi TEXT;
"""


# 1.2.0 — posizioni raggruppate (AMS 1, AMS 2, Esterno…) e "montata / smontata" (es. il supporto esterno, che con il
# Filament Track Switch non si usa). Una posizione smontata resta con nome, ordine e storia, e si rimonta com'era.
MIGRAZIONE_12 = """
ALTER TABLE posti ADD COLUMN gruppo TEXT;
ALTER TABLE posti ADD COLUMN montato INTEGER NOT NULL DEFAULT 1;
UPDATE posti SET gruppo = 'Esterno' WHERE slot_vecchio = 'SUPPORTO';
UPDATE posti SET gruppo = 'AMS 1' WHERE slot_vecchio IS NOT NULL AND slot_vecchio != 'SUPPORTO';
"""


# 1.3.0 — stampa divisa tra alcuni soci (es. un regalo fatto in due): elenco JSON dei nomi. NULL = come prima (tutti se
# è comune, altrimenti chi stampa). Una versione precedente ignora la colonna: la stampa risulta tutta di `chi`.
MIGRAZIONE_13 = """
ALTER TABLE stampe ADD COLUMN soci TEXT;
"""


def _migrazione_10(conn: sqlite3.Connection, nuovo: bool) -> None:
    """Copia i cinque slot di oggi nella tabella nuova, con le bobine che contengono. Un database appena creato
    prende i nomi generici; uno che esisteva già tiene i suoi (AMS 1–4, SUPPORTO)."""
    _esegui(conn, MIGRAZIONE_10)
    for i, r in enumerate(conn.execute("SELECT * FROM posizioni ORDER BY ordine").fetchall()):
        nome = POSTI_PREDEFINITI[i] if nuovo and i < len(POSTI_PREDEFINITI) else r["slot"]
        conn.execute("INSERT INTO posti(id, nome, ordine, materiale_id, aggiornata, da, slot_vecchio) VALUES (?,?,?,?,?,?,?)",
                     (f"posto-{i + 1}", nome, i + 1, r["materiale_id"], r["aggiornata"], r["da"], r["slot"]))


def _esegui(conn: sqlite3.Connection, script: str) -> None:
    """Un'istruzione alla volta (executescript farebbe COMMIT e romperebbe la transazione);
    complete_statement riconosce anche i blocchi BEGIN…END dei trigger."""
    blocco = ""
    for riga in script.splitlines(keepends=True):
        if riga.lstrip().startswith("--"):
            continue
        blocco += riga
        if sqlite3.complete_statement(blocco):
            conn.execute(blocco)
            blocco = ""


def migra(conn: sqlite3.Connection, path: str) -> None:
    """Porta lo schema all'ultima versione. Prima fa una copia del database (se ha dati)."""
    versione = conn.execute("PRAGMA user_version").fetchone()[0]
    if versione >= VERSIONE_SCHEMA:
        return
    if path != ":memory:" and conn.execute("SELECT count(*) FROM bobine").fetchone()[0]:
        cartella = os.environ.get("STAMPANTE_BACKUP") or os.path.join(os.path.dirname(os.path.abspath(path)), "backup")
        os.makedirs(cartella, exist_ok=True)
        dest = sqlite3.connect(os.path.join(cartella, f"prima-migrazione-v{VERSIONE_SCHEMA}-{datetime.now():%Y-%m-%d-%H%M%S}.db"))
        with dest:
            conn.backup(dest)
        dest.close()
    livello = conn.isolation_level
    conn.isolation_level = None                    # transazione gestita a mano: tutto o niente
    try:
        conn.execute("BEGIN IMMEDIATE")
        if versione < 1:
            _migrazione_1(conn)
        if versione < 2:
            _esegui(conn, MIGRAZIONE_2)
        if versione < 3:
            _esegui(conn, MIGRAZIONE_3)
        if versione < 4:
            _esegui(conn, MIGRAZIONE_4)
        if versione < 5:
            _esegui(conn, MIGRAZIONE_5)
        if versione < 6:
            _esegui(conn, MIGRAZIONE_6)
        if versione < 7:
            _esegui(conn, MIGRAZIONE_7)
        if versione < 8:
            _migrazione_8(conn)
        if versione < 9:
            _esegui(conn, MIGRAZIONE_9)
        if versione < 10:
            _migrazione_10(conn, nuovo=versione == 0 and not conn.execute("SELECT 1 FROM bobine LIMIT 1").fetchone())
        if versione < 11:
            _esegui(conn, MIGRAZIONE_11)
        if versione < 12:
            _esegui(conn, MIGRAZIONE_12)
        if versione < 13:
            _esegui(conn, MIGRAZIONE_13)
        conn.execute(f"PRAGMA user_version = {VERSIONE_SCHEMA}")
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.isolation_level = livello


def connetti(path: str | None = None) -> sqlite3.Connection:
    path = path or DB_PATH
    if path != ":memory:":
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    if os.environ.get("STAMPANTE_WAL") == "1":   # sul NAS (volume Docker) sì; su cartelle di rete/OneDrive no
        conn.execute("PRAGMA journal_mode = WAL")
    conn.executescript(SCHEMA)
    migra(conn, path)
    return conn


def adesso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def registra(conn: sqlite3.Connection, chi: str, azione: str, dettaglio=None) -> None:
    """Ogni modifica finisce nel registro: chiunque dei soci può vedere chi ha fatto cosa."""
    conn.execute("INSERT INTO registro(quando, chi, azione, dettaglio) VALUES (?,?,?,?)",
                 (adesso(), chi, azione, json.dumps(dettaglio, ensure_ascii=False, default=str)))


def backup(conn: sqlite3.Connection, cartella: str, tieni: int = 14) -> str:
    """Copia coerente del database (API di backup di SQLite) e tiene le ultime `tieni` copie."""
    os.makedirs(cartella, exist_ok=True)
    nome = os.path.join(cartella, f"stampante-{datetime.now():%Y-%m-%d}.db")
    dest = sqlite3.connect(nome)
    with dest:
        conn.backup(dest)
    dest.close()
    copie = sorted(f for f in os.listdir(cartella) if f.startswith("stampante-") and f.endswith(".db"))
    for vecchia in copie[:-tieni]:
        os.remove(os.path.join(cartella, vecchia))
    return nome
