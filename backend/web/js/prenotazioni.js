"use strict";
// App Stampante 3D condivisa — prenotazioni: righe, dettaglio, calendario, materiali richiesti.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// Stato dei materiali richiesti (calcolato dal server ogni volta, Magazzino fase C)
const STATO_MAT = { presenti: T`Materiali in stampante`, da_preparare: T`Da preparare`, pronto: T`Pronto ✓`, rifiutato: T`Rifiutato` };
const statoMateriali = (p) => (STATO_MAT[p.stato] ? `<span class="etichetta stato-${esc(p.stato)}">${STATO_MAT[p.stato]}</span>` : "");
const isoMinuti = (d) => `${isoLocale(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const puoGestirePren = (p) => p.chi === io.nome || io.admin;

function rigaPrenotazione(p) {
  const stessoGiorno = p.inizio.slice(0, 10) === p.fine.slice(0, 10);
  const mat = p.materiali || [];
  return `<div class="riga"><span class="barretta" style="background:${coloreDi(p.chi)}"></span>
    <div class="flex1" data-pren="${esc(p.id)}" style="cursor:pointer" role="button" tabindex="0" aria-label="${T`Dettagli della prenotazione di ${esc(p.chi)}`}">
    <div style="font-weight:600;font-size:14px">${esc(p.chi)} · ${esc(p.descrizione || T`Stampa`)}</div>
    <div class="minimo tenue">${fmtData(p.inizio)} ${fmtOra(p.inizio)} → ${stessoGiorno ? "" : fmtData(p.fine) + " "}${fmtOra(p.fine)}${p.materiale ? " · " + esc(p.materiale) : ""}</div>
    ${mat.length ? `<div class="riga minimo" style="gap:4px;margin-top:4px;flex-wrap:wrap">${mat.map((m) => `<span class="punto" style="background:${coloreValido(m.colore)}" title="${esc(m.nome)}"></span>`).join("")}
      <span class="tenue">${mat.length === 1 ? esc(mat[0].nome) : T`${mat.length} materiali`}</span> ${statoMateriali(p)}</div>` : ""}</div>
    ${puoGestirePren(p) ? `<button type="button" data-cancella="${esc(p.id)}" aria-label="${T`Cancella prenotazione`}">✕</button>` : ""}</div>`;
}

// Click su una prenotazione (riga o blocco): dettaglio, cancella, Pronto/Rifiuta del gestore.
function gestisciPrenotazione(e, elenco, poi) {
  const t = e.target.closest("[data-cancella], [data-pren], [data-pronto], [data-rifiuta]"); if (!t) return false;
  const p = elenco.find((x) => x.id === (t.dataset.cancella || t.dataset.pren || t.dataset.pronto || t.dataset.rifiuta)); if (!p) return false;
  if (t.dataset.cancella) cancellaPrenotazione(p, poi);
  else if (t.dataset.pronto) preparaPrenotazione(p, "pronto", poi);
  else if (t.dataset.rifiuta) preparaPrenotazione(p, "rifiutato", poi);
  else dettaglioPrenotazione(p, poi);
  return true;
}

function cancellaPrenotazione(p, poi) {
  dialogo(T`Cancellare la prenotazione?`, `<p class="piccolo"><b>${esc(p.chi)} · ${esc(p.descrizione || T`Stampa`)}</b>, ${fmtData(p.inizio)} ${fmtOra(p.inizio)} → ${fmtData(p.fine)} ${fmtOra(p.fine)}.</p>`,
    async () => { await api("DELETE", `/prenotazioni/${encodeURIComponent(p.id)}`); avviso(T`Prenotazione cancellata`); poi(); }, T`Cancella`);
}

async function preparaPrenotazione(p, stato, poi) {
  if (stato === "pronto") {
    try { await api("POST", `/prenotazioni/${encodeURIComponent(p.id)}/preparazione`, { stato }); avviso(T`Segnata come pronta`); if ($("#dialogo").open) $("#dialogo").close(); poi(); }
    catch (err) { avviso(err.message, true); }
    return;
  }
  dialogo(T`Rifiutare la richiesta?`, `<p class="piccolo">${T`${esc(p.chi)} vedrà che i materiali non si possono preparare, con la tua nota.`}</p>
    <div class="campo"><label for="pp-nota">${T`Perché`}</label><input id="pp-nota" name="nota" maxlength="300" placeholder="${T`Es. il PETG nero è finito`}" required></div>`,
    async (fd) => { await api("POST", `/prenotazioni/${encodeURIComponent(p.id)}/preparazione`, { stato, nota: fd.get("nota") }); avviso(T`Richiesta rifiutata`); poi(); }, T`Rifiuta`);
}

function dettaglioPrenotazione(p, poi) {
  const mancanti = new Set((p.mancanti || []).map((m) => m.id));
  const gest = io.nome === gestoreNome && p.materiali?.length;
  const pr = p.preparazione;
  const f = pannello(p.descrizione || T`Prenotazione`, `
    <div class="lista">
      <div class="riga tra"><span>${T`Chi`}</span><b>${esc(p.chi)}</b></div>
      <div class="riga tra"><span>${T`Inizio`}</span><b>${fmtData(p.inizio)} ${fmtOra(p.inizio)}</b></div>
      <div class="riga tra"><span>${T`Fine`}</span><b>${fmtData(p.fine)} ${fmtOra(p.fine)}</b></div>
      <div class="riga tra"><span>${T`Durata`}</span><b>${fmtDurata((new Date(p.fine) - new Date(p.inizio)) / 36e5)}</b></div>
      ${p.materiale ? `<div class="riga tra"><span>${T`Materiale`}</span><b>${esc(p.materiale)}</b></div>` : ""}</div>
    ${p.materiali?.length ? `<div><div class="riga tra"><p class="etichetta-sezione">${T`Materiali richiesti`}</p>${statoMateriali(p)}</div>
      <div class="lista">${p.materiali.map((m) => `<div class="riga">${rocchetto(m.colore, 1, 28)}<span class="flex1 piccolo">${esc(m.nome)}</span>
        <span class="minimo ${mancanti.has(m.bobina_id) ? "debito" : "tenue"}">${m.grammi ? fmtG(m.grammi) + " g · " : ""}${mancanti.has(m.bobina_id) ? T`da caricare` : T`in stampante`}</span></div>`).join("")}</div></div>` : ""}
    ${(p.avvisi || []).map((a) => `<p class="minimo debito">${T`Attenzione: ${esc(a)}.`}</p>`).join("")}
    ${pr ? `<p class="minimo ${pr.stato === "rifiutato" ? "debito" : "tenue"}">${pr.stato === "pronto" ? T`Preparato da ${esc(pr.da)}, ${fmtData(pr.quando)} ${fmtOra(pr.quando)}` : T`Rifiutato da ${esc(pr.da)}, ${fmtData(pr.quando)} ${fmtOra(pr.quando)}`}${pr.nota ? ` · «${esc(pr.nota)}»` : ""}</p>` : ""}
    ${gest ? `<div class="griglia2"><button type="button" class="primario" data-pronto="${esc(p.id)}">${T`Pronto ✓`}</button><button type="button" data-rifiuta="${esc(p.id)}">${T`Rifiuta`}</button></div>` : ""}
    ${puoGestirePren(p) ? `<div class="griglia2"><button type="button" id="pd-modifica">${T`Modifica`}</button><button type="button" data-cancella="${esc(p.id)}">${T`Cancella`}</button></div>` : ""}`);
  f.onclick = (e) => {
    if (e.target.id === "pd-modifica") return chiudiPoi(() => dialogoPrenotazione(p, poi));
    if (e.target.closest("[data-pronto]")) return preparaPrenotazione(p, "pronto", poi);
    if (e.target.closest("[data-rifiuta]")) return chiudiPoi(() => preparaPrenotazione(p, "rifiutato", poi));
    if (e.target.closest("[data-cancella]")) return chiudiPoi(() => cancellaPrenotazione(p, poi));
  };
}

// ---------- Prenotazioni ----------

let giornoScelto = oggi();
const GIORNI_ISO = [...GIORNI.slice(1), GIORNI[0]];     // 1 = lunedì (come il server)
// "23:00–07:00 (tutti i giorni, solo ABS)": come la descrive il server, ma nella lingua dell'app
const descriviFascia = (o) => { const mat = o.materiali || [];
  return `${o.dalle}–${o.alle} (${o.giorni === "1234567" ? T`tutti i giorni` : [...String(o.giorni)].map((g) => GIORNI_ISO[g - 1]).join(", ")}${mat.length ? `, ${T`solo ${mat.join(", ")}`}` : ""})`; };
const oraDecimale = (hhmm) => num(hhmm.slice(0, 2)) + num(hhmm.slice(3, 5)) / 60;
// Le fasce in cui non si può INIZIARE una stampa, per un giorno (una fascia notturna si spezza su due giorni).
function zoneVietate(g, orari) {
  const gs = ((new Date(g + "T12:00").getDay() + 6) % 7) + 1, ieri = gs === 1 ? 7 : gs - 1, z = [];
  for (const o of orari) {
    if (o.dalle < o.alle) { if (o.giorni.includes(String(gs))) z.push([oraDecimale(o.dalle), oraDecimale(o.alle), o]); }
    else {
      if (o.giorni.includes(String(gs))) z.push([oraDecimale(o.dalle), 24, o]);
      if (o.giorni.includes(String(ieri))) z.push([0, oraDecimale(o.alle), o]);
    }
  }
  return z;
}

async function prenota() {
  const [elenco, regole, ov] = await Promise.all([api("GET", "/prenotazioni"), api("GET", "/regole"), api("GET", "/orari-vietati")]);
  gestoreNome = ov.gestore;
  const giorni = [...Array(14)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return isoLocale(d); });
  if (!giorni.includes(giornoScelto)) giornoScelto = giorni[0];
  const delGiorno = (g) => elenco.filter((p) => p.inizio.slice(0, 10) <= g && p.fine.slice(0, 10) >= g);
  const scelte = delGiorno(giornoScelto);
  const zone = zoneVietate(giornoScelto, ov.orari);
  vista.innerHTML = `
    <h1>${T`Prenotazioni`}</h1>
    <div class="giorni" id="p-giorni">${giorni.map((g) => { const d = new Date(g + "T12:00"); return `
      <button type="button" class="giorno ${delGiorno(g).length ? "occupato" : ""}" data-g="${g}" aria-pressed="${g === giornoScelto}" aria-label="${fmtData(g)}">
        <span class="minimo">${GIORNI[d.getDay()]}</span><b>${d.getDate()}</b></button>`; }).join("")}</div>
    <section><h2>${fmtData(giornoScelto)}</h2>
      <div class="linea-giorno">${zone.map(([a, b, o]) => `<div class="vietato ${o.materiali.length ? "parziale" : ""}" style="left:${a / 24 * 100}%;width:${(b - a) / 24 * 100}%" title="${T`Non si inizia: ${esc(o.descrizione)}`}"></div>`).join("")}
      ${scelte.map((p) => {
        const ini = p.inizio.slice(0, 10) < giornoScelto ? 0 : oraDecimale(p.inizio.slice(11, 16));
        const fin = p.fine.slice(0, 10) > giornoScelto ? 24 : oraDecimale(p.fine.slice(11, 16));
        return `<button type="button" class="blocco" data-pren="${esc(p.id)}" style="left:${ini / 24 * 100}%;width:${Math.max(2, (fin - ini) / 24 * 100)}%;background:${coloreDi(p.chi)}" aria-label="${esc(p.chi)} ${fmtOra(p.inizio)}–${fmtOra(p.fine)}">${esc(p.chi)}</button>`;
      }).join("")}${giornoScelto === oggi() ? `<div class="ora-ora" style="left:${(new Date().getHours() + new Date().getMinutes() / 60) / 24 * 100}%"></div>` : ""}</div>
      <div class="scala-ore"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
      ${zone.length ? `<p class="minimo tenue" style="margin-top:4px"><span class="campione-vietato"></span> ${T`Non si inizia: ${[...new Set(zone.map(([, , o]) => esc(descriviFascia(o)) + (o.nota ? " · " + esc(o.nota) : "")))].join("; ")}`}</p>` : ""}</section>
    <div class="lista">${scelte.length ? scelte.map(rigaPrenotazione).join("") : `<div class="vuoto">${T`Nessuna prenotazione: stampante libera.`}</div>`}</div>
    <button type="button" class="primario pieno" id="p-nuova">${T`Prenota una fascia`}</button>
    <div class="carta piccolo"><b>${T`Regole`}</b><p class="tenue" style="margin-top:4px">${T`Prenota le stampe oltre ${num(regole.ore_minime_prenotazione)} ore (anche su più giorni, fino a 7). Se la stampante è libera e nessuno ha prenotato, si stampa.`}
      ${ov.orari.length ? T`Negli orari vietati non si può iniziare una stampa; una iniziata prima può continuare.` : ""} ${T`Orari e materiali con fumi li decide ${esc(regole.ospite)}.`}${ov.puo_modificare ? ` (<a href="#/impostazioni">${T`Impostazioni → Prenotazioni`}</a>)` : ""}
      ${T`Se scegli i materiali, ${esc(ov.gestore)} li prepara e li segna come pronti.`}</p></div>`;

  $("#p-giorni").onclick = (e) => { const g = e.target.closest("[data-g]")?.dataset.g; if (g) { giornoScelto = g; prenota(); } };
  $("#p-nuova").onclick = () => dialogoPrenotazione();
  vista.onclick = (e) => gestisciPrenotazione(e, elenco, prenota);
  vista.onkeydown = (e) => { if (e.key === "Enter" && e.target.dataset.pren) gestisciPrenotazione(e, elenco, prenota); };
}

// Nuova o modifica: giorno + ora di inizio + durata (o ora di fine), da una bozza, materiali facoltativi.
async function dialogoPrenotazione(p = null, poi = prenota) {
  const [{ bobine: bob }, bozze, ov] = await Promise.all([api("GET", "/bobine"), api("GET", "/bozze").catch(() => []), api("GET", "/orari-vietati").catch(() => ({ orari: [] }))]);
  const scelti = new Map((p?.materiali || []).map((m) => [m.bobina_id, m.grammi ? String(num(m.grammi)).replace(".", ",") : ""]));
  const ini = p ? p.inizio : `${giornoScelto}T18:00`;
  const durata = p ? Math.round((new Date(p.fine) - new Date(p.inizio)) / 60000) : 240;
  const fineIniziale = p ? p.fine : isoMinuti(new Date(new Date(ini).getTime() + durata * 60000));
  let modo = "durata";
  dialogo(p ? T`Modifica prenotazione` : T`Prenota una fascia`, `
    ${bozze.length ? `<div class="campo"><label for="pr-bozza">${T`Da una bozza`}</label><select id="pr-bozza" name="bozza_id"><option value="">${T`— nessuna —`}</option>
      ${bozze.map((b) => `<option value="${esc(b.id)}" ${p?.bozza_id === b.id ? "selected" : ""}>${esc(b.descrizione || T`Bozza`)} · ${fmtDurata(b.ore)}</option>`).join("")}</select>
      <span class="minimo tenue">${T`Compila durata, descrizione e materiali dalla simulazione.`}</span></div>` : ""}
    <div class="griglia2">
      <div class="campo"><label for="pr-data">${T`Giorno`}</label><input id="pr-data" name="data" type="date" min="${oggi()}" value="${ini.slice(0, 10)}" required></div>
      <div class="campo"><label for="pr-ini">${T`Ora di inizio`}</label><input id="pr-ini" name="inizio" type="time" value="${ini.slice(11, 16)}" required></div>
    </div>
    <div class="scelte" style="grid-template-columns:1fr 1fr" id="pr-modo">
      <button type="button" class="scelta" data-v="durata" aria-pressed="true">${T`Durata`}</button>
      <button type="button" class="scelta" data-v="fine" aria-pressed="false">${T`Data e ora di fine`}</button></div>
    <div class="griglia2" id="pr-durata">
      <div class="campo"><label for="pr-ore">${T`Ore`}</label><input id="pr-ore" type="text" inputmode="numeric" value="${Math.floor(durata / 60)}"></div>
      <div class="campo"><label for="pr-min">${T`Minuti`}</label><input id="pr-min" type="text" inputmode="numeric" value="${durata % 60}"></div></div>
    <div class="griglia2" id="pr-fine-box" hidden>
      <div class="campo"><label for="pr-gfine">${T`Giorno di fine`}</label><input id="pr-gfine" type="date" value="${fineIniziale.slice(0, 10)}"></div>
      <div class="campo"><label for="pr-ofine">${T`Alle`}</label><input id="pr-ofine" type="time" value="${fineIniziale.slice(11, 16)}"></div></div>
    <p class="piccolo" id="pr-calcolo"></p>
    ${ov.orari.length ? `<p class="minimo tenue">${T`Non si inizia: ${ov.orari.map((o) => esc(descriviFascia(o)) + (o.nota ? " · " + esc(o.nota) : "")).join("; ")}. Una stampa iniziata prima può continuare.`}</p>` : ""}
    <div class="campo"><label for="pr-desc">${T`Cosa stampi`}</label><input id="pr-desc" name="descrizione" maxlength="120" value="${esc(p?.descrizione || "")}"></div>
    <details id="pr-mat" ${scelti.size ? "open" : ""}><summary><b>${T`Materiali`}</b> <span class="minimo tenue">${T`facoltativi · li prepara ${esc(ov.gestore || T`il gestore`)}`}</span></summary>
      <div class="lista scelta-materiali" style="margin-top:8px">${bob.map((b) => `
        <div class="riga materiale-voce"><label class="riga flex1" style="gap:8px"><input type="checkbox" data-bob="${esc(b.id)}" ${scelti.has(b.id) ? "checked" : ""}>
          ${rocchetto(b.colore, num(b.grammi_rimasti) / b.grammi, 28)}<span class="flex1 minimo"><b>${esc(b.nome)}</b><br><span class="tenue">${`${b.slot ? T`in ${esc(b.slot)}` : T`in magazzino`} · ${T`restano ${fmtG(Math.round(num(b.grammi_rimasti)))} g`}`}</span></span></label>
          <input class="grammi-pren" data-g="${esc(b.id)}" type="text" inputmode="decimal" placeholder="g" value="${esc(scelti.get(b.id) || "")}" aria-label="${T`Grammi di ${esc(b.nome)}`}"></div>`).join("") || `<div class="vuoto">${T`Nessuna bobina nel magazzino.`}</div>`}</div></details>`,
    async () => {
      const t = calcola();
      if (!t) throw new Error(T`Indica giorno e ora di inizio`);
      const materiali = $$("#pr-mat [data-bob]:checked").map((x) => {
        const g = $(`#pr-mat [data-g="${x.dataset.bob}"]`).value.trim();
        return { bobina_id: x.dataset.bob, grammi: g ? decimale(g, T`Grammi`) : null };
      });
      const corpo = { inizio: isoMinuti(t.inizio), fine: isoMinuti(t.fine), descrizione: $("#pr-desc").value.trim(),
        materiale: p?.materiale || null, materiali, bozza_id: $("#pr-bozza")?.value || null };
      const r = p ? await api("PUT", `/prenotazioni/${encodeURIComponent(p.id)}`, corpo) : await api("POST", "/prenotazioni", corpo);
      avviso(p ? T`Prenotazione modificata` : r.obbligatoria ? T`Prenotazione salvata` : T`Salvata (per stampe brevi non serve, ma va bene)`);
      giornoScelto = corpo.inizio.slice(0, 10); poi();
    }, p ? T`Salva` : T`Prenota`);

  function calcola() {
    const g = $("#pr-data").value, o = $("#pr-ini").value;
    if (!g || !o) return null;
    const inizio = new Date(`${g}T${o}`);
    const fine = modo === "durata" ? new Date(inizio.getTime() + (num($("#pr-ore").value) * 60 + num($("#pr-min").value)) * 60000)
      : new Date(`${$("#pr-gfine").value}T${$("#pr-ofine").value || "00:00"}`);
    return isNaN(fine) ? null : { inizio, fine };
  }
  const mostra = () => {
    const t = calcola(), el = $("#pr-calcolo"); if (!el) return;
    if (!t) { el.textContent = ""; return; }
    const ore = (t.fine - t.inizio) / 36e5;
    el.innerHTML = ore <= 0 ? `<span class="debito">${T`La fine deve essere dopo l'inizio.`}</span>`
      : `${T`Finisce <b>${fmtData(isoLocale(t.fine))} alle ${isoMinuti(t.fine).slice(11)}</b> · ${fmtDurata(ore)}`}${ore > 168 ? ` · <span class="debito">${T`massimo 7 giorni`}</span>` : ""}`;
  };
  $("#pr-modo").onclick = (e) => {
    const v = e.target.closest("[data-v]")?.dataset.v; if (!v || v === modo) return;
    const t = calcola();
    modo = v;
    $$("#pr-modo .scelta").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === v)));
    $("#pr-durata").hidden = v !== "durata"; $("#pr-fine-box").hidden = v !== "fine";
    if (t && v === "fine") { const f = isoMinuti(t.fine); $("#pr-gfine").value = f.slice(0, 10); $("#pr-ofine").value = f.slice(11); }
    if (t && v === "durata") { const m = Math.max(0, Math.round((t.fine - t.inizio) / 60000)); $("#pr-ore").value = Math.floor(m / 60); $("#pr-min").value = m % 60; }
    mostra();
  };
  ["#pr-data", "#pr-ini", "#pr-ore", "#pr-min", "#pr-gfine", "#pr-ofine"].forEach((s) => $(s).addEventListener("input", mostra));
  $("#pr-mat").addEventListener("input", (e) => { const id = e.target.dataset.g; if (id && e.target.value.trim()) $(`#pr-mat [data-bob="${id}"]`).checked = true; });
  $("#pr-bozza")?.addEventListener("change", (e) => {
    const bz = bozze.find((b) => b.id === e.target.value); if (!bz) return;
    const m = Math.round(num(bz.ore) * 60);
    if (modo !== "durata") $("#pr-modo [data-v=durata]").click();
    $("#pr-ore").value = Math.floor(m / 60); $("#pr-min").value = m % 60;
    if (!$("#pr-desc").value.trim()) $("#pr-desc").value = bz.descrizione || "";
    $$("#pr-mat [data-bob]").forEach((x) => { x.checked = x.dataset.bob in bz.consumi; });
    $$("#pr-mat [data-g]").forEach((x) => { x.value = bz.consumi[x.dataset.g] ? String(num(bz.consumi[x.dataset.g])).replace(".", ",") : ""; });
    if (Object.keys(bz.consumi).length) $("#pr-mat").open = true;
    mostra();
  });
  mostra();
}
