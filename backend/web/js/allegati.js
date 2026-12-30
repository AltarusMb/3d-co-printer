"use strict";
// App Stampante 3D condivisa — allegati: caricamento a pezzi di foto, video e file 3D.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Allegati: foto, video, file 3D (0.8.2) ----------
// Si caricano "a pezzi" da 8 MB direttamente sul NAS; la miniatura (foto ridotta o primo fotogramma
// del video) la prepara il telefono, così il server resta leggero.

const ACCETTA = "image/*,video/*,.3mf,.stl,.step,.stp,.obj,.gcode,.pdf";
const fmtByte = (n) => (n >= 1e9 ? (n / 1e9).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + " GB"
  : n >= 1e6 ? (n / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + " MB" : Math.max(1, Math.round(n / 1e3)) + " kB");
const urlAllegato = (id, cosa = "file") => `/api/allegati/${encodeURIComponent(id)}/${cosa}`;

async function inviaGrezzo(metodo, percorso, blob) {
  const r = await fetch("/api" + percorso, { method: metodo, credentials: "same-origin", headers: { "Content-Type": "application/octet-stream" }, body: blob });
  const d = (r.headers.get("content-type") || "").includes("json") ? await r.json() : null;
  if (!r.ok) { const e = new Error(typeof d?.detail === "string" ? tr(d.detail) : T`Errore ${r.status}`); e.status = r.status; throw e; }
  return d;
}

async function creaMiniatura(file) {
  try {
    let sorgente, w, h, url;
    if (file.type.startsWith("image/")) {
      sorgente = await createImageBitmap(file); w = sorgente.width; h = sorgente.height;
    } else if (file.type.startsWith("video/")) {
      url = URL.createObjectURL(file);
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
      await new Promise((ok, ko) => { v.onloadeddata = ok; v.onerror = ko; setTimeout(ko, 8000); });
      v.currentTime = Math.min(1, (v.duration || 2) / 10);
      await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 3000); });
      sorgente = v; w = v.videoWidth; h = v.videoHeight;
    } else return null;
    if (!w || !h) return null;
    const k = Math.min(1, 640 / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext("2d").drawImage(sorgente, 0, 0, c.width, c.height);
    if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
    return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.8));
  } catch { return null; }          // es. foto HEIC che il browser non sa aprire: niente miniatura, il file si carica lo stesso
}

async function caricaFile(file, stampaId, avanzamento = () => {}) {
  if (!file.size) throw new Error(T`${file.name}: file vuoto`);
  const inizio = await api("POST", "/allegati", { nome: file.name, dimensione: file.size, stampa_id: stampaId || null });
  for (let da = 0; da < file.size; da += inizio.pezzo) {
    await inviaGrezzo("PUT", `/allegati/${encodeURIComponent(inizio.id)}/pezzo?offset=${da}`, file.slice(da, da + inizio.pezzo));
    avanzamento(Math.min(1, (da + inizio.pezzo) / file.size));
  }
  const fine = await api("POST", `/allegati/${encodeURIComponent(inizio.id)}/fine`);
  if (inizio.tipo === "foto" || inizio.tipo === "video") {
    const min = await creaMiniatura(file);
    if (min && min.size <= 1024 * 1024) { try { await inviaGrezzo("PUT", `/allegati/${encodeURIComponent(inizio.id)}/miniatura`, min); } catch { /* resta senza */ } }
  }
  return fine;                       // { allegato, analisi (solo per i .3mf) }
}

async function caricaPiuFile(files, stampaId, contenitore) {
  let ok = 0, errori = 0;
  for (const file of files) {
    const riga = document.createElement("div");
    riga.className = "caricamento";
    riga.innerHTML = `<div class="riga tra minimo"><span>${esc(file.name)}</span><span>${fmtByte(file.size)}</span></div><div class="avanzamento"><div></div></div>`;
    contenitore.append(riga);
    try {
      await caricaFile(file, stampaId, (f) => { riga.querySelector(".avanzamento div").style.width = Math.round(f * 100) + "%"; });
      riga.classList.add("fatto"); ok++;
    } catch (e) {
      errori++;
      riga.insertAdjacentHTML("beforeend", `<p class="minimo debito">${esc(e.message)}</p>`);
    }
  }
  if (ok) avviso(ok === 1 ? T`File caricato` : T`${ok} file caricati`);
  return { ok, errori };
}

function ingrandisci(src, nome) {
  let d = $("#lightbox");
  if (!d) { d = document.createElement("dialog"); d.id = "lightbox"; d.className = "lightbox"; document.body.append(d); d.onclick = () => d.close(); }
  d.innerHTML = `<img src="${esc(src)}" alt="${esc(nome)}"><button type="button" class="chiudi" aria-label="${T`Chiudi`}">✕</button>`;
  d.showModal();
}
