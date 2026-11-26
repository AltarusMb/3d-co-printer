# 3d-co-printer — immagine Docker (amd64 e arm64). Fuso orario e utente si scelgono nel compose.
FROM python:3.12-slim

LABEL org.opencontainers.image.title="3d-co-printer" \
      org.opencontainers.image.description="Self-hosted app for a group sharing a 3D printer: accounts, spools, prints, bookings" \
      org.opencontainers.image.source="https://github.com/AltarusMb/3d-co-printer" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TZ=UTC \
    STAMPANTE_DB=/dati/stampante.db \
    STAMPANTE_BACKUP=/dati/backup \
    STAMPANTE_MOTORE=/app/motore \
    STAMPANTE_WEB=/app/backend/web \
    STAMPANTE_WAL=1 \
    STAMPANTE_COOKIE_SECURE=1

WORKDIR /app/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY motore/conti_stampante /app/motore/conti_stampante
COPY backend/app ./app
COPY backend/web ./web
COPY backend/crea_utenti.py backend/CHANGELOG.md ./
COPY LICENSE /app/LICENSE

# nessun privilegio di amministratore dentro il container (utente e gruppo veri: "user:" nel compose)
RUN mkdir -p /dati && chmod 777 /dati
USER 1000:1000

EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=5s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/salute')" || exit 1

CMD ["uvicorn", "app.main:crea_app", "--factory", "--host", "0.0.0.0", "--port", "8000", \
     "--proxy-headers", "--forwarded-allow-ips", "*"]
