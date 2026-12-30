"use strict";
// App Stampante 3D condivisa — note di sviluppo (box fluttuante dell'amministratore).
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Note di sviluppo: box fluttuante solo per l'amministratore ----------
// Ogni nota salva ora, pagina, versione e contesto; il server tiene anche dati/_note/NOTE_SVILUPPO.md.
const STATI_NOTA = { aperta: T`da fare`, in_lavorazione: T`in lavorazione`, fatta: T`fatta`, scartata: T`scartata` };
function boxNote() {
  const esiste = $("#note-sv-btn");
  if (!io?.admin) { esiste?.remove(); $("#note-sv")?.remove(); return; }
  if (esiste) return;
  const btn = document.createElement("button");
  btn.id = "note-sv-btn"; btn.type = "button"; btn.textContent = T`Note sviluppo`;
  const box = document.createElement("div");
  box.id = "note-sv"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", T`Note di sviluppo`);
  box.innerHTML = `<header><b>${T`Note e indicazioni di sviluppo`}</b><small id="note-sv-dove"></small></header>
    <textarea id="note-sv-testo" maxlength="4000" placeholder="${T`Cosa cambiare, cosa non va, cosa ti piace… (Ctrl+Invio per salvare)`}"></textarea>
    <div class="riga tra" style="padding:6px 12px 10px"><span class="minimo tenue" id="note-sv-esito"></span><button type="button" class="primario" id="note-sv-salva">${T`Salva nota`}</button></div>
    <div class="note-sv-elenco" id="note-sv-elenco"></div>`;
  document.body.append(btn, box);
  const pagina = () => (location.hash.replace(/^#\//, "") || "home").split("/")[0];
  const contesto = () => ({ layout: layoutAttuale(), schermo: `${innerWidth}×${innerHeight}`,
    scheda: location.hash.startsWith("#/stampa/") ? decodeURIComponent(location.hash.split("/")[2] || "") : undefined });
  const carica = async () => {
    try {
      const note = await api("GET", "/note");
      const aperte = note.filter((n) => n.stato === "aperta" || n.stato === "in_lavorazione").length;
      btn.innerHTML = T`Note sviluppo` + (aperte ? ` <b>${aperte}</b>` : "");
      $("#note-sv-elenco").innerHTML = note.length ? note.map((n) => `
        <div class="nota-sv"><div class="riga tra minimo tenue"><span>#${n.id} · ${fmtData(n.creato)} ${fmtOra(n.creato)} · ${esc(n.pagina || "")} · v${esc(n.versione || "")}</span>
          <span class="st-nota ${esc(n.stato)}">${STATI_NOTA[n.stato] || esc(n.stato)}</span></div>
          <div class="testo-nota">${esc(n.testo)}</div>${n.risposta ? `<div class="risposta-nota">${esc(n.risposta)}</div>` : ""}</div>`).join("")
        : `<p class="minimo tenue" style="padding:8px 0">${T`Ancora nessuna nota.`}</p>`;
    } catch { /* rete assente: riprova alla prossima apertura */ }
  };
  const salva = async () => {
    const area = $("#note-sv-testo"), testo = area.value.trim();
    if (!testo) return area.focus();
    try {
      const r = await api("POST", "/note", { testo, pagina: pagina(), url: location.hash || "#/home", contesto: contesto() });
      area.value = ""; $("#note-sv-esito").textContent = T`Salvata come #${r.id}`;
      setTimeout(() => { if ($("#note-sv-esito")) $("#note-sv-esito").textContent = ""; }, 4000);
      carica();
    } catch (e) { $("#note-sv-esito").textContent = T`Non salvata: ${e.message}`; }
  };
  btn.onclick = () => {
    box.classList.toggle("aperto");
    if (box.classList.contains("aperto")) { $("#note-sv-dove").textContent = ` · ${pagina()} · v${versione}`; carica(); $("#note-sv-testo").focus(); }
  };
  $("#note-sv-salva").onclick = salva;
  $("#note-sv-testo").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); salva(); } });
  carica();
}
