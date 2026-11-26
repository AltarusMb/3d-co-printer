"""Password (scrypt) e sessioni. Davanti all'app può esserci anche un accesso esterno (es. Cloudflare Access)."""
from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import date, datetime, timedelta

DURATA_SESSIONE = timedelta(days=30)
DURATA_INVITO = timedelta(days=14)


def hash_password(pw: str) -> str:
    sale = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=sale, n=2**14, r=8, p=1)
    return f"scrypt${sale.hex()}${h.hex()}"


def verifica_password(pw: str, memorizzato: str) -> bool:
    if not memorizzato:          # socio che non ha ancora creato l'accesso
        return False
    try:
        _, sale, h = memorizzato.split("$")
    except ValueError:
        return False
    calc = hashlib.scrypt(pw.encode(), salt=bytes.fromhex(sale), n=2**14, r=8, p=1)
    return hmac.compare_digest(calc.hex(), h)


def id_sessione(token: str | None) -> str:
    """Nome pubblico di una sessione (per l'elenco dei dispositivi): dal token non si risale mai."""
    return hashlib.sha256((token or "").encode()).hexdigest()[:16]


def nuova_sessione(conn, nome: str, dispositivo: str | None = None) -> str:
    token = secrets.token_urlsafe(32)
    ora = datetime.now()
    conn.execute("DELETE FROM sessioni WHERE scade < ?", (ora.isoformat(),))
    conn.execute("INSERT INTO sessioni(token, nome, scade, creata, ultimo_uso, dispositivo) VALUES (?,?,?,?,?,?)",
                 (token, nome, (ora + DURATA_SESSIONE).isoformat(timespec="seconds"), ora.isoformat(timespec="seconds"),
                  ora.isoformat(timespec="seconds"), (dispositivo or "")[:300] or None))
    return token


def nuovo_invito() -> tuple:
    """(codice, scadenza): l'invito personale per creare il proprio accesso, usa e getta."""
    return secrets.token_urlsafe(9), (datetime.now() + DURATA_INVITO).isoformat(timespec="seconds")


def utente_da_token(conn, token: str | None):
    """Chi sta chiedendo, se la sessione è valida e la persona è ancora socia. Segna l'ultimo uso (al più una volta l'ora)."""
    if not token:
        return None
    ora = datetime.now()
    r = conn.execute(
        "SELECT p.nome, p.email, p.colore, p.admin, s.ultimo_uso FROM sessioni s JOIN persone p ON p.nome = s.nome "
        "WHERE s.token = ? AND s.scade > ? AND (p.al IS NULL OR p.al >= ?)", (token, ora.isoformat(), date.today().isoformat())).fetchone()
    if not r:
        return None
    if not r["ultimo_uso"] or r["ultimo_uso"] < (ora - timedelta(hours=1)).isoformat(timespec="seconds"):
        conn.execute("UPDATE sessioni SET ultimo_uso = ? WHERE token = ?", (ora.isoformat(timespec="seconds"), token))
    return {"nome": r["nome"], "email": r["email"], "colore": r["colore"], "admin": r["admin"], "sessione": id_sessione(token)}
