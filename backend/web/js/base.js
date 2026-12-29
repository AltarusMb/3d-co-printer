"use strict";
// App Stampante 3D condivisa — strumenti comuni: testi e numeri, richieste al server, avvisi, finestre, layout telefono/PC.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const vista = $("#vista");
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const num = (v) => Number(String(v ?? "").replace(",", ".")) || 0;
// Numeri scritti a mano: accetta la virgola italiana (22,50) e dà un errore chiaro se non è un numero.
const decimale = (v, etichetta) => {
  const t = String(v ?? "").trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(`${etichetta}: scrivi un numero, es. 22,50`);
  return t;
};
const conVirgola = (v) => String(v ?? "").replace(".", ",");      // un numero del server dentro un campo da modificare
const intero = (v, etichetta) => String(Math.round(Number(decimale(v, etichetta))));
// grammi all'italiana: 144,36 g (fino a due decimali, senza zeri inutili)
const fmtG = (v) => num(v).toLocaleString("it-IT", { maximumFractionDigits: 2 });
// Come si presenta l'app: nome in alto, titolo, frase d'ingresso, valuta, copertina. Arriva dal server
// (/api/aspetto, scelto dall'amministratore in Impostazioni); questi sono i valori finché non risponde.
let aspetto = { marchio: "Stampante 3D", titolo: "La nostra stampante", descrizione: "Conti, bobine e prenotazioni della stampante condivisa.", valuta: "€", copertina: null };
const eur = (v) => num(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + aspetto.valuta;
const eurSegno = (v) => (num(v) > 0 ? "+" : num(v) < 0 ? "−" : "") + eur(Math.abs(num(v)));
const isoLocale = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const oggi = () => isoLocale(new Date());
const GIORNI = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
const MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
const fmtData = (iso) => { const d = new Date(iso.length <= 10 ? iso + "T12:00" : iso); return `${GIORNI[d.getDay()]} ${d.getDate()} ${MESI[d.getMonth()]}`; };
const fmtOra = (iso) => iso.slice(11, 16);
const ESITI = { riuscita: "Riuscita", parziale: "Parziale", fallita: "Fallita", annullata: "Annullata" };
const CAUSALI = { filamento: "Filamento", corrente: "Corrente a chi ospita", spesa: "Ricambi e spese", bobina: "Bobine comuni" };

let io = null;            // {nome, colore, admin}
let versione = "";        // versione dell'app, dal server
let persone = [];         // [{nome, colore, admin, attivo, dal, al…}]: tutti, anche chi è uscito dal gruppo (i suoi conti restano)
// I soci di oggi, per le scelte (chi stampa, chi ha pagato…). `anche` = un nome da tenere comunque
// nell'elenco, perché è già scritto nel dato che si sta correggendo.
const sociAttivi = (anche) => persone.filter((p) => p.attivo !== false || p.nome === anche);
const coloreDi = (nome) => { const c = persone.find((p) => p.nome === nome)?.colore || "#888888"; return /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#888888"; };
// Stampa divisa tra alcuni soci (1.3.0): "Anna + Bruno", e un pallino con i colori di tutti e due.
const nomeStampa = (s) => ((s.soci || []).length ? s.soci.join(" + ") : s.chi);
const elencoNomi = (l) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} e ${l[l.length - 1]}`);
const coloreStampa = (s) => { const n = (s.soci || []).length; return n ? `linear-gradient(90deg, ${s.soci.map((p, i) => `${coloreDi(p)} ${i * 100 / n}% ${(i + 1) * 100 / n}%`).join(", ")})` : coloreDi(s.chi); };
const lanciataDaAltri = (s) => s.comune || ((s.soci || []).length > 0 && !s.soci.includes(s.chi));
const iniziali = (n) => esc(n.slice(0, 3));
const coloreValido = (c, alt = "#B9AC9C") => (/^#[0-9a-fA-F]{6}$/.test(c || "") ? c : alt);

// Disegno di una bobina: l'anello colorato è il filamento rimasto.
function rocchetto(colore, frazione, lato = 44) {
  const r = 14.5, giro = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frazione));
  return `<svg class="rocchetto" width="${lato}" height="${lato}" viewBox="0 0 44 44" aria-hidden="true">
    <circle cx="22" cy="22" r="21" fill="var(--flangia)"/>
    <circle cx="22" cy="22" r="${r}" fill="none" stroke="var(--vuoto)" stroke-width="10"/>
    <circle cx="22" cy="22" r="${r}" fill="none" stroke="${coloreValido(colore)}" stroke-width="10"
      stroke-dasharray="${(giro * f).toFixed(1)} ${giro.toFixed(1)}" transform="rotate(-90 22 22)"/>
    <circle cx="22" cy="22" r="19.5" fill="none" stroke="var(--bordo-rocchetto)" stroke-width="1"/>
    <circle cx="22" cy="22" r="9.5" fill="none" stroke="var(--bordo-rocchetto)" stroke-width="1"/>
    <circle cx="22" cy="22" r="7.5" fill="var(--carta)"/>
    <circle cx="22" cy="22" r="2.6" fill="var(--flangia)"/>
  </svg>`;
}
const ICONA_INGRANAGGIO = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
// Immagine di copertina (testata della Home e schermata di ingresso): la carica l'amministratore; se manca,
// resta lo sfondo neutro dello stile. Conviene quadrata o poco più larga: regge anche la testata del PC.
const stileCopertina = () => (aspetto.copertina ? ` style="background-image:url('/api/aspetto/copertina?v=${encodeURIComponent(aspetto.copertina)}')"` : "");
async function caricaAspetto() {
  try { aspetto = { ...aspetto, ...(await api("GET", "/aspetto")) }; } catch { /* resta quello che c'è */ }
  $$(".marchio-barra").forEach((el) => (el.textContent = aspetto.marchio));
}
// Quote tra i soci, in parole, per qualsiasi numero di persone (prima c'era scritto "un terzo" e "gli altri due").
const quotaInParole = () => ({ 2: "metà", 3: "un terzo", 4: "un quarto", 5: "un quinto", 6: "un sesto" })[sociAttivi().length] || `1/${sociAttivi().length}`;
const quotaAgliAltri = () => (sociAttivi().length === 2 ? "metà all'altro socio" : `${quotaInParole()} a ciascuno degli altri`);
const divisoTraGliAltri = () => (sociAttivi().length === 2 ? "per metà all'altro socio" : sociAttivi().length === 3 ? "diviso tra gli altri due" : `diviso tra gli altri ${sociAttivi().length - 1}`);

// ---------- comunicazione con il server ----------

async function api(metodo, percorso, corpo) {
  const r = await fetch("/api" + percorso, {
    method: metodo, credentials: "same-origin",
    headers: corpo ? { "Content-Type": "application/json" } : {},
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dati = (r.headers.get("content-type") || "").includes("json") ? await r.json() : null;
  if (r.status === 401 && percorso !== "/login") { io = null; mostraAccesso(); throw new Error("Accesso richiesto"); }
  if (!r.ok) {
    const d = dati?.detail;
    const errore = new Error(typeof d === "string" ? d : Array.isArray(d) ? d.map((x) => x.msg).join("; ") : "Errore " + r.status);
    errore.status = r.status;     // es. 409 = serve una conferma (sostituzione di uno slot)
    throw errore;
  }
  return dati;
}

let timerAvviso;
function avviso(testo, errore = false) {
  const a = $("#avviso");
  a.textContent = testo; a.className = errore ? "errore" : ""; a.hidden = false;
  clearTimeout(timerAvviso); timerAvviso = setTimeout(() => (a.hidden = true), 3500);
}

function dialogo(titolo, corpo, alConferma, testoOk = "Conferma") {
  const d = $("#dialogo"), f = $("#dialogo-form");
  f.innerHTML = `<h2>${esc(titolo)}</h2>${corpo}
    <div class="griglia2"><button type="button" data-chiudi>Annulla</button><button class="primario" type="submit">${esc(testoOk)}</button></div>`;
  $("[data-chiudi]", f).onclick = () => d.close();
  f.onclick = null;                  // via eventuali gestori lasciati da pannello()
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = $(".primario", f); b.disabled = true;
    try { await alConferma(new FormData(f)); d.close(); } catch (err) { avviso(err.message, true); } finally { b.disabled = false; }
  };
  d.showModal();
}

// ---------- layout: telefono o PC (scelta salvata su questo dispositivo) ----------
// "auto" = PC sugli schermi larghi (da 1024 px), telefono sugli altri. Cambia solo l'impaginazione.
const LAYOUT = { auto: "Automatico", telefono: "Telefono", pc: "PC" };
const ICONA_SCHERMO = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="14" height="10" rx="1.5"/><path d="M6 18h6M9 14v4"/><rect x="17" y="8" width="5" height="12" rx="1"/></svg>`;
const largo = window.matchMedia("(min-width: 1024px)");
const leggiLayout = () => { try { return localStorage.getItem("layout") || "auto"; } catch { return "auto"; } };
const layoutAttuale = () => document.documentElement.dataset.layout || "telefono";
function applicaLayout() {
  const pref = leggiLayout();
  const nuovo = pref === "pc" || (pref === "auto" && largo.matches) ? "pc" : "telefono";
  const cambiato = document.documentElement.dataset.layout !== nuovo;
  document.documentElement.dataset.layout = nuovo;
  return cambiato;
}
function scegliLayout(pref) {
  try { localStorage.setItem("layout", pref); } catch { /* storage non disponibile: vale fino alla chiusura */ }
  applicaLayout();
  if (io) vai();
}
// Durante la stampa la pagina si restringe al foglio: non è un telefono, e ridisegnare ora svuoterebbe il PDF (1.1.1)
const inStampa = window.matchMedia("print");
let stampando = false;
window.addEventListener("beforeprint", () => { stampando = true; });
window.addEventListener("afterprint", () => { stampando = false; applicaLayout(); });
largo.addEventListener("change", () => { if (stampando || inStampa.matches) return; if (applicaLayout() && io) vai(); });
applicaLayout();
function dialogoLayout() {
  let scelta = leggiLayout();
  dialogo("Telefono o PC", `<p class="piccolo">Come mostrare l'app <b>su questo dispositivo</b> (gli altri non cambiano).</p>
    <div class="scelte" id="l-scelte">${Object.entries(LAYOUT).map(([k, s]) => `<button type="button" class="scelta" data-v="${k}" aria-pressed="${k === scelta}">${s}</button>`).join("")}</div>
    <p class="minimo tenue">Automatico: layout PC sugli schermi larghi (da 1024 px), telefono sugli altri. Ora stai usando il layout <b>${layoutAttuale() === "pc" ? "PC" : "telefono"}</b>.</p>`,
    async () => { scegliLayout(scelta); avviso(`Layout: ${LAYOUT[scelta]}`); }, "Applica");
  $("#l-scelte").onclick = (e) => {
    const v = e.target.closest("[data-v]")?.dataset.v; if (!v) return;
    scelta = v; $$("#l-scelte .scelta").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.v === v)));
  };
}

// Una finestra con solo "Chiudi" e pulsanti propri (stesso <dialog> di dialogo()).
function pannello(titolo, corpo) {
  const d = $("#dialogo"), f = $("#dialogo-form");
  f.innerHTML = `<h2>${esc(titolo)}</h2>${corpo}<button type="button" data-chiudi>Chiudi</button>`;
  $("[data-chiudi]", f).onclick = () => d.close();
  f.onsubmit = (e) => e.preventDefault();
  if (!d.open) d.showModal();
  return f;
}
const chiudiPoi = (fn) => { $("#dialogo").close(); fn(); };
