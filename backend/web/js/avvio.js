"use strict";
// App Stampante 3D condivisa — navigazione tra le schermate e avvio (va caricato per ultimo).
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- testi fissi di index.html (menu e titolo della scheda) ----------
document.title = tr(document.title);
$$("[data-t]").forEach((e) => { e.textContent = tr(e.dataset.t); });
$$("[data-t-aria]").forEach((e) => e.setAttribute("aria-label", tr(e.dataset.tAria)));

// ---------- navigazione ----------

const VISTE = { home, registra, conti, resoconto, bobine, magazzino: bobine, archivio, stampa, prenota, novita, impostazioni, statistiche };

async function vai() {
  if (!io) {
    try { io = await api("GET", "/me"); persone = await api("GET", "/persone"); } catch { return; }
  }
  // indirizzi "#/vista" oppure "#/vista/parametro" (es. #/stampa/st-123)
  const [nome, parametro] = (location.hash.replace(/^#\//, "") || "home").split("/").map(decodeURIComponent);
  const f = VISTE[nome] || home;
  boxNote();
  $("#barra").hidden = false; document.body.classList.remove("senza-barra");
  const tab = nome === "stampa" ? "archivio" : nome === "resoconto" ? "conti" : nome;
  $$("#barra a").forEach((a) => a.classList.toggle("attivo", a.dataset.tab === tab));
  vista.innerHTML = `<p class="tenue">${T`Caricamento…`}</p>`;
  vista.onclick = null; vista.onkeydown = null;
  try { await f(parametro); } catch (e) { if (io) vista.innerHTML = `<div class="carta">${esc(e.message)}</div>`; }
  vista.classList.remove("entra"); void vista.offsetWidth; vista.classList.add("entra");
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", vai);

// ---------- avvio ----------

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
// Versione di questo file: se il server è più nuovo, il telefono sta usando una copia vecchia
// (cache del browser o di Cloudflare) e la si ricarica una volta da zero.
const VERSIONE_APP = "1.7.0";
async function controllaVersione() {
  const pronto = caricaAspetto();             // insieme alla versione; lo si aspetta prima di disegnare
  try {
    const v = await api("GET", "/versione");
    versione = v.versione;
    if (v.versione !== VERSIONE_APP) {
      let gia = null;
      try { gia = sessionStorage.getItem("ricarica"); } catch { /* storage non disponibile */ }
      if (gia !== v.versione) {
        try { sessionStorage.setItem("ricarica", v.versione); } catch { /* ignora */ }
        try {   // pulizia "best effort": se fallisce si ricarica comunque
          if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
          const reg = await navigator.serviceWorker?.getRegistration();
          await reg?.update();
        } catch { /* ignora */ }
        location.replace(`/?v=${encodeURIComponent(v.versione)}${location.hash}`);
        return false;
      }
    }
  } catch { /* offline: si prosegue con quello che c'è */ }
  await pronto;
  return true;
}
controllaVersione().then((procedi) => { if (procedi) vai(); });
