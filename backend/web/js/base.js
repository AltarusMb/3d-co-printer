"use strict";
// App Stampante 3D condivisa — strumenti comuni: testi e numeri, richieste al server, avvisi, finestre, layout telefono/PC.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- lingua (1.5.0) ----------
// Nel codice i testi sono in italiano, dentro T`…`: la frase intera, con {0} {1}… al posto dei valori, è la chiave del
// dizionario (web/lingue/<lingua>.js, caricato prima di questo file). Se una traduzione manca si vede l'italiano.
// Una parola che in un'altra lingua cambia secondo il contesto: T`Comuni§bobine` (in italiano ciò che segue § non si vede).
// La lingua è una scelta di questo dispositivo: quella di Impostazioni, o quella del browser; chi non ha né italiano né
// un'altra lingua disponibile vede l'inglese. Per aggiungerne una: un file in web/lingue/ e la sua riga in index.html.
const LINGUE_APP = { it: "Italiano", ...Object.fromEntries(Object.entries(LINGUE).map(([k, l]) => [k, l.nome])) };
const LINGUA = (() => {
  let scelta = null; try { scelta = localStorage.getItem("lingua"); } catch { /* storage non disponibile */ }
  return [scelta, ...(navigator.languages || [navigator.language])].map((l) => String(l || "").slice(0, 2).toLowerCase()).find((l) => LINGUE_APP[l]) || "en";
})();
const TESTI = LINGUE[LINGUA]?.testi || null;      // null = italiano
const LOCALE = LINGUE[LINGUA]?.locale || "it-IT";
function T(pezzi, ...valori) {
  const k = TESTI && pezzi.reduce((t, p, i) => `${t}{${i - 1}}${p}`).replace(/\s+/g, " ").trim();
  const t = k ? TESTI[k] : undefined;
  return t === undefined ? pezzi.reduce((x, p, i) => x + valori[i - 1] + p).replace(/§\w+$/, "") : t.replace(/\{(\d+)\}/g, (_, i) => valori[i]);
}
// Un testo che arriva già composto (errori del server, valori predefiniti): si riconosce la frase e la si traduce.
let modelliTesti = null;
function tr(testo) {
  if (!TESTI || typeof testo !== "string") return testo;
  if (TESTI[testo] !== undefined) return TESTI[testo];
  modelliTesti ||= Object.entries(TESTI).filter(([k]) => /\{\d+\}/.test(k) && k.replace(/\{\d+\}/g, "").length >= 8 && !/<\w/.test(k)).sort((a, b) => b[0].length - a[0].length)
    .map(([k, t]) => [new RegExp("^" + k.split(/\{\d+\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.*?)") + "$", "s"), t]);
  for (const [r, t] of modelliTesti) { const m = r.exec(testo); if (m) return t.replace(/\{(\d+)\}/g, (_, i) => { const v = m[Number(i) + 1]; return TESTI[v] ?? v.replace("tutti i giorni", TESTI["tutti i giorni"]); }); }
  return testo;
}
const sceltaLingua = (id) => `<select id="${id}" data-lingua aria-label="Lingua / Language">${Object.entries(LINGUE_APP).map(([k, n]) => `<option value="${k}" ${k === LINGUA ? "selected" : ""}>${n}</option>`).join("")}</select>`;
document.addEventListener("change", (e) => {
  if (!e.target.matches("[data-lingua]")) return;
  try { localStorage.setItem("lingua", e.target.value); } catch { return; }
  location.reload();
});
document.documentElement.lang = LINGUA;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const vista = $("#vista");
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const num = (v) => Number(String(v ?? "").replace(",", ".")) || 0;
// Numeri scritti a mano: accetta la virgola italiana (22,50) e dà un errore chiaro se non è un numero.
// Dove si usa il punto, "1,500" può voler dire 1500: invece di indovinare si chiede di riscriverlo.
const VIRGOLA = (1.5).toLocaleString(LOCALE).includes(",");
const decimale = (v, etichetta) => {
  const t = String(v ?? "").trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(T`${etichetta}: scrivi un numero, es. ${conVirgola("22.50")}`);
  if (!VIRGOLA && /\d,\d{3}$/.test(String(v).trim())) throw new Error(T`${etichetta}: scrivi il numero senza separatore delle migliaia`);
  return t;
};
const conVirgola = (v) => (VIRGOLA ? String(v ?? "").replace(".", ",") : String(v ?? ""));      // un numero del server dentro un campo da modificare
const intero = (v, etichetta) => String(Math.round(Number(decimale(v, etichetta))));
// grammi: 144,36 g (fino a due decimali, senza zeri inutili)
const fmtG = (v) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
// Come si presenta l'app: nome in alto, titolo, frase d'ingresso, valuta, copertina. Arriva dal server
// (/api/aspetto, scelto dall'amministratore in Impostazioni); questi sono i valori finché non risponde.
let aspetto = { marchio: "Stampante 3D", titolo: "La nostra stampante", descrizione: "Conti, bobine e prenotazioni della stampante condivisa.", valuta: "€", copertina: null };
const eur = (v) => {
  const n = num(v).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return VIRGOLA || /[A-Za-z]/.test(aspetto.valuta) ? `${n} ${aspetto.valuta}` : n.startsWith("-") ? `-${aspetto.valuta}${n.slice(1)}` : aspetto.valuta + n;   // 19,76 € · €19.76 · 19.76 CHF
};
const nStampe = (n) => (n === 1 ? T`${n} stampa` : T`${n} stampe`);
const eurSegno = (v) => (num(v) > 0 ? "+" : num(v) < 0 ? "−" : "") + eur(Math.abs(num(v)));
const isoLocale = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const oggi = () => isoLocale(new Date());
const GIORNI = T`dom,lun,mar,mer,gio,ven,sab`.split(",");
const MESI = T`gen,feb,mar,apr,mag,giu,lug,ago,set,ott,nov,dic`.split(",");
const fmtData = (iso) => { const d = new Date(iso.length <= 10 ? iso + "T12:00" : iso); return `${GIORNI[d.getDay()]} ${d.getDate()} ${MESI[d.getMonth()]}`; };
const fmtOra = (iso) => iso.slice(11, 16);
const ESITI = { riuscita: T`Riuscita`, parziale: T`Parziale`, fallita: T`Fallita`, annullata: T`Annullata` };
const CAUSALI = { filamento: T`Filamento`, corrente: T`Corrente a chi ospita`, spesa: T`Ricambi e spese`, bobina: T`Bobine comuni` };

let io = null;            // {nome, colore, admin}
let versione = "";        // versione dell'app, dal server
let persone = [];         // [{nome, colore, admin, attivo, dal, al…}]: tutti, anche chi è uscito dal gruppo (i suoi conti restano)
// I soci di oggi, per le scelte (chi stampa, chi ha pagato…). `anche` = un nome da tenere comunque
// nell'elenco, perché è già scritto nel dato che si sta correggendo.
const sociAttivi = (anche) => persone.filter((p) => p.attivo !== false || p.nome === anche);
const coloreDi = (nome) => { const c = persone.find((p) => p.nome === nome)?.colore || "#888888"; return /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#888888"; };
// Stampa divisa tra alcuni soci (1.3.0): "Anna + Bruno", e un pallino con i colori di tutti e due.
const nomeStampa = (s) => ((s.soci || []).length ? s.soci.join(" + ") : s.chi);
const elencoNomi = (l) => (l.length < 2 ? l.join("") : T`${l.slice(0, -1).join(", ")} e ${l[l.length - 1]}`);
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
const classeCopertina = () => (aspetto.copertina ? "" : " senza-foto");      // senza immagine: il segno grande (stile.css)
// Il marchio del progetto (non il nome del gruppo): "orizzontale" = segno e scritta, "segno" = solo il segno; chiaro o scuro secondo il tema.
const immagineMarchio = (tipo) => `<picture class="logo-app"><source media="(prefers-color-scheme: dark)" srcset="/img/spoolcrew_${tipo}_scuro.svg?v=1"><img src="/img/spoolcrew_${tipo}_chiaro.svg?v=1" alt="Spoolcrew"></picture>`;
const firmaVersione = (novita) => `<p class="minimo tenue firma">${immagineMarchio("segno")}<span>Spoolcrew ${esc(versione)}${novita ? ` · <a href="#/novita">${T`Novità`}</a>` : ""}</span></p>`;
const stileCopertina = () => (aspetto.copertina ? ` style="background-image:url('/api/aspetto/copertina?v=${encodeURIComponent(aspetto.copertina)}')"` : "");
async function caricaAspetto() {
  try { aspetto = { ...aspetto, ...(await api("GET", "/aspetto")) }; } catch { /* resta quello che c'è */ }
  $$(".marchio-barra").forEach((el) => (el.textContent = tr(aspetto.marchio)));
}
// Quote tra i soci, in parole, per qualsiasi numero di persone (prima c'era scritto "un terzo" e "gli altri due").
const quotaInParole = () => ({ 2: T`metà`, 3: T`un terzo`, 4: T`un quarto`, 5: T`un quinto`, 6: T`un sesto` })[sociAttivi().length] || `1/${sociAttivi().length}`;
const quotaAgliAltri = () => (sociAttivi().length === 2 ? T`metà all'altro socio` : T`${quotaInParole()} a ciascuno degli altri`);
const divisoTraGliAltri = () => (sociAttivi().length === 2 ? T`per metà all'altro socio` : sociAttivi().length === 3 ? T`diviso tra gli altri due` : T`diviso tra gli altri ${sociAttivi().length - 1}`);

// ---------- comunicazione con il server ----------

async function api(metodo, percorso, corpo) {
  const r = await fetch("/api" + percorso, {
    method: metodo, credentials: "same-origin",
    headers: corpo ? { "Content-Type": "application/json" } : {},
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dati = (r.headers.get("content-type") || "").includes("json") ? await r.json() : null;
  if (r.status === 401 && percorso !== "/login") { io = null; mostraAccesso(); throw new Error(T`Accesso richiesto`); }
  if (!r.ok) {
    const d = dati?.detail;
    const originale = typeof d === "string" ? d : Array.isArray(d) ? d.map((x) => x.msg).join("; ") : "";
    const errore = new Error(tr(originale) || T`Errore ${r.status}`);
    errore.originale = originale; // in italiano, com'è scritto nel server: per riconoscere un errore preciso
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

function dialogo(titolo, corpo, alConferma, testoOk = T`Conferma`) {
  const d = $("#dialogo"), f = $("#dialogo-form");
  f.innerHTML = `<h2>${esc(titolo)}</h2>${corpo}
    <div class="griglia2"><button type="button" data-chiudi>${T`Annulla`}</button><button class="primario" type="submit">${esc(testoOk)}</button></div>`;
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
const LAYOUT = { auto: T`Automatico`, telefono: T`Telefono`, pc: "PC" };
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
  dialogo(T`Telefono o PC`, `<p class="piccolo">${T`Come mostrare l'app <b>su questo dispositivo</b> (gli altri non cambiano).`}</p>
    <div class="scelte" id="l-scelte">${Object.entries(LAYOUT).map(([k, s]) => `<button type="button" class="scelta" data-v="${k}" aria-pressed="${k === scelta}">${s}</button>`).join("")}</div>
    <p class="minimo tenue">${T`Automatico: layout PC sugli schermi larghi (da 1024 px), telefono sugli altri. Ora stai usando il layout <b>${layoutAttuale() === "pc" ? "PC" : T`telefono`}</b>.`}</p>`,
    async () => { scegliLayout(scelta); avviso(T`Layout: ${LAYOUT[scelta]}`); }, T`Applica`);
  $("#l-scelte").onclick = (e) => {
    const v = e.target.closest("[data-v]")?.dataset.v; if (!v) return;
    scelta = v; $$("#l-scelte .scelta").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.v === v)));
  };
}

// Una finestra con solo "Chiudi" e pulsanti propri (stesso <dialog> di dialogo()).
function pannello(titolo, corpo) {
  const d = $("#dialogo"), f = $("#dialogo-form");
  f.innerHTML = `<h2>${esc(titolo)}</h2>${corpo}<button type="button" data-chiudi>${T`Chiudi`}</button>`;
  $("[data-chiudi]", f).onclick = () => d.close();
  f.onsubmit = (e) => e.preventDefault();
  if (!d.open) d.showModal();
  return f;
}
const chiudiPoi = (fn) => { $("#dialogo").close(); fn(); };
