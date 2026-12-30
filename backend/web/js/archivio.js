"use strict";
// App Stampante 3D condivisa — Archivio e pagina della stampa.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Archivio stampe ----------
// Telefono: schede una sotto l'altra. PC: filtri sempre visibili a lato e tabella ordinabile.

let filtriArchivio = { testo: "", chi: "", esito: "", materiale: "", etichetta: "", periodo: "" };
let ordineArchivio = { k: "data", giu: true };
const PERIODI = { "30": T`Ultimi 30 giorni`, mese: T`Questo mese`, anno: T`Quest'anno` };
const fmtDurata = (ore) => { const m = Math.round(num(ore) * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`; };
const etichettaEsito = (e) => `<span class="esito esito-${esc(e)}">${esc(ESITI[e] || e)}</span>`;
function copertinaStampa(s, lato = 64) {
  // copertina scelta, prima foto/video o anteprima del .3mf; altrimenti i rocchetti dei colori usati
  const a = s.copertina && (s.allegati || []).find((x) => x.id === s.copertina);
  if (a) return `<div class="copertina foto"><img src="${a.miniatura ? urlAllegato(a.id, "miniatura") : urlAllegato(a.id)}" alt="" loading="lazy"></div>`;
  const colori = Object.values(s.bobine || {}).map((b) => b.colore).slice(0, 3);
  return `<div class="copertina">${(colori.length ? colori : [null]).map((c) => rocchetto(c, 1, colori.length > 1 ? lato * 0.7 : lato)).join("")}</div>`;
}
const COLONNE_ARCHIVIO = [
  ["data", T`Data`, (s) => `${s.data} ${s.ora_inizio || ""}`],
  ["descrizione", T`Stampa`, (s) => (s.descrizione || "").toLowerCase()],
  ["chi", T`Chi`, (s) => (s.comune ? "~comune" : nomeStampa(s)).toLowerCase()],
  ["esito", T`Esito`, (s) => Object.keys(ESITI).indexOf(s.esito)],
  ["grammi", T`Grammi`, (s) => num(s.grammi)],
  ["ore", T`Durata`, (s) => num(s.ore)],
  ["voto", T`Voto`, (s) => s.voto || 0],
  ["costo", T`Costo`, (s) => num(s.costo?.totale)],
];

async function archivio() {
  const tutte = await api("GET", "/stampe?limite=1000");
  const pc = layoutAttuale() === "pc";
  const materiali = [...new Set(tutte.flatMap((s) => Object.values(s.bobine || {}).map((b) => b.materiale)))].sort();
  const etichette = [...new Set(tutte.flatMap((s) => s.etichette || []))].sort();
  const f = filtriArchivio;
  const da = f.periodo === "30" ? isoLocale(new Date(Date.now() - 30 * 864e5)) : f.periodo === "mese" ? oggi().slice(0, 8) + "01" : f.periodo === "anno" ? oggi().slice(0, 5) + "01-01" : "";
  const testo = f.testo.toLowerCase();
  const elenco = tutte.filter((s) => (!f.chi || (f.chi === "comune" ? s.comune : !s.comune && ((s.soci || []).length ? s.soci.includes(f.chi) : s.chi === f.chi)))
    && (!f.esito || s.esito === f.esito) && (!f.etichetta || (s.etichette || []).includes(f.etichetta))
    && (!f.materiale || Object.values(s.bobine || {}).some((b) => b.materiale === f.materiale))
    && (!da || s.data >= da)
    && (!testo || [s.descrizione, s.note, s.autore_modello, s.destinatario, ...(s.etichette || [])].some((x) => (x || "").toLowerCase().includes(testo))));
  if (pc) {
    const chiave = (COLONNE_ARCHIVIO.find((c) => c[0] === ordineArchivio.k) || COLONNE_ARCHIVIO[0])[2];
    elenco.sort((a, b) => { const x = chiave(a), y = chiave(b); return (x < y ? -1 : x > y ? 1 : 0) * (ordineArchivio.giu ? -1 : 1); });
  }
  const sel = (id, valore, voci, tutte_, etichetta) => `${pc ? `<label for="${id}">${etichetta}</label>` : ""}<select id="${id}" aria-label="${etichetta}"><option value="">${tutte_}</option>${voci.map(([k, s]) => `<option value="${esc(k)}" ${k === valore ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>`;
  const totale = elenco.reduce((x, s) => x + num(s.costo?.totale_esatto ?? s.costo?.totale), 0);   // arrotondato una volta sola, come le Statistiche
  const filtri = `
    <input id="a-cerca" type="search" placeholder="${T`Cerca per titolo, note, etichetta…`}" value="${esc(f.testo)}">
    <div class="filtri-archivio">
      ${sel("a-chi", f.chi, [...persone.map((p) => [p.nome, p.nome]), ["comune", T`Comuni§stampe`]], T`Tutti§filtro`, T`Chi`)}
      ${sel("a-esito", f.esito, Object.entries(ESITI), T`Ogni esito`, T`Esito`)}
      ${sel("a-mat", f.materiale, materiali.map((m) => [m, m]), T`Ogni materiale`, T`Materiale`)}
      ${sel("a-per", f.periodo, Object.entries(PERIODI), T`Sempre`, T`Periodo`)}
      ${etichette.length ? sel("a-et", f.etichetta, etichette.map((e) => [e, e]), T`Ogni etichetta`, T`Etichetta`) : ""}
    </div>
    <p class="minimo tenue">${nStampe(elenco.length)}${elenco.length ? ` · ${eur(totale)}` : ""}${Object.values(f).some(Boolean) ? ` · <a href="#" id="a-azzera">${T`togli i filtri`}</a>` : ""}</p>`;
  const vuoto = `<div class="carta vuoto">${tutte.length ? T`Nessuna stampa con questi filtri.` : T`Ancora nessuna stampa. <a href="#/registra">Registra la prima</a>`}</div>`;
  const schede = elenco.length ? `<div class="archivio">${elenco.map((s) => `
      <a class="carta scheda-stampa" href="#/stampa/${encodeURIComponent(s.id)}">
        ${copertinaStampa(s)}
        <div class="flex1">
          <div class="nome">${esc(s.descrizione || T`Stampa`)}</div>
          <div class="minimo tenue">${s.comune ? `<span class="etichetta comune">${T`Comune`}</span> ` : ""}${esc(nomeStampa(s))} · ${fmtData(s.data)}${s.ora_inizio ? " " + esc(s.ora_inizio) : ""}</div>
          <div class="riga" style="gap:6px;margin-top:6px;flex-wrap:wrap">${etichettaEsito(s.esito)}<span class="minimo tenue">${fmtG(s.grammi)} g · ${fmtDurata(s.ore)}</span>${s.voto ? `<span class="minimo voto">${"★".repeat(s.voto)}</span>` : ""}</div>
        </div>
        <span class="importo">${s.costo ? eur(s.costo.totale) : "—"}</span></a>`).join("")}</div>` : vuoto;
  const tabella = elenco.length ? `<div class="carta tabella-contenitore"><table class="tabella">
      <thead><tr><th></th>${COLONNE_ARCHIVIO.map(([k, t]) => `<th data-ord="${k}" class="${["grammi", "ore", "costo"].includes(k) ? "num" : ""}" aria-sort="${ordineArchivio.k === k ? (ordineArchivio.giu ? "descending" : "ascending") : "none"}">${t}${ordineArchivio.k === k ? (ordineArchivio.giu ? " ▾" : " ▴") : ""}</th>`).join("")}</tr></thead>
      <tbody>${elenco.map((s) => `<tr data-href="#/stampa/${encodeURIComponent(s.id)}" tabindex="0">
        <td>${copertinaStampa(s, 30)}</td>
        <td class="nowrap">${fmtData(s.data)}<div class="minimo tenue">${s.ora_inizio ? esc(s.ora_inizio) : ""}</div></td>
        <td><b>${esc(s.descrizione || T`Stampa`)}</b>${(s.etichette || []).length ? `<div class="minimo tenue">${s.etichette.map(esc).join(" · ")}</div>` : ""}</td>
        <td class="nowrap">${s.comune ? `<span class="etichetta comune">${T`Comune`}</span> ` : ""}${esc(nomeStampa(s))}</td>
        <td>${etichettaEsito(s.esito)}</td>
        <td class="num nowrap">${fmtG(s.grammi)} g</td>
        <td class="num nowrap">${fmtDurata(s.ore)}</td>
        <td class="voto nowrap">${s.voto ? "★".repeat(s.voto) : ""}</td>
        <td class="num importo">${s.costo ? eur(s.costo.totale) : "—"}</td></tr>`).join("")}</tbody></table></div>` : vuoto;
  vista.innerHTML = `
    <div class="riga tra"><h1>${T`Archivio`}</h1><span class="riga" style="gap:8px"><button type="button" id="a-3d">${T`Apri un file 3D`}</button><a class="bottone primario" href="#/registra">${T`+ Stampa`}</a></span></div>
    <input type="file" id="a-3d-file" accept=".3mf" hidden>
    ${pc ? `<div class="archivio-pc"><aside class="carta filtri-lato">${filtri}</aside><div>${tabella}</div></div>` : `${filtri}${schede}`}`;
  // "Apri un file 3D": guarda un .3mf del dispositivo senza caricarlo sul NAS
  $("#a-3d").onclick = () => $("#a-3d-file").click();
  $("#a-3d-file").onchange = (e) => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    if (!/\.3mf$/i.test(file.name)) return avviso(T`Scegli un file .3mf`, true);
    apri3D(file.name, file);
  };
  let t;
  $("#a-cerca").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { f.testo = e.target.value; archivio().then(() => { const c = $("#a-cerca"); c.focus(); c.setSelectionRange(c.value.length, c.value.length); }); }, 300); };
  for (const [id, k] of [["#a-chi", "chi"], ["#a-esito", "esito"], ["#a-mat", "materiale"], ["#a-per", "periodo"], ["#a-et", "etichetta"]]) {
    $(id)?.addEventListener("change", (e) => { f[k] = e.target.value; archivio(); });
  }
  $("#a-azzera")?.addEventListener("click", (e) => { e.preventDefault(); filtriArchivio = { testo: "", chi: "", esito: "", materiale: "", etichetta: "", periodo: "" }; archivio(); });
  vista.onclick = (e) => {
    const th = e.target.closest("th[data-ord]");
    if (th) { const k = th.dataset.ord; ordineArchivio = { k, giu: ordineArchivio.k === k ? !ordineArchivio.giu : true }; archivio(); return; }
    const tr = e.target.closest("tr[data-href]"); if (tr) location.hash = tr.dataset.href;
  };
  vista.onkeydown = (e) => { const tr = e.target.closest?.("tr[data-href]"); if (tr && e.key === "Enter") location.hash = tr.dataset.href; };
}

async function stampa(id) {
  const [s, spazio] = await Promise.all([api("GET", `/stampe/${encodeURIComponent(id)}`), api("GET", "/allegati/spazio").catch(() => ({ limite_mb: 200 }))]);
  const t = s.tecnica || {};
  const VOCI_T = [["piatto", T`Piatto§superficie`], ["piatti", T`N. piatti`], ["ugello_diametro", T`Ugello`, (x) => `${conVirgola(x)} mm`],
    ["ugello_lato", T`Quale ugello`, (x) => ({ sinistro: T`Sinistro`, destro: T`Destro`, entrambi: T`Entrambi` }[x] || x)],
    ["layer_mm", T`Layer`, (x) => `${conVirgola(x)} mm`], ["riempimento_pct", T`Riempimento`, (x) => `${x}%${t.riempimento_tipo ? " " + t.riempimento_tipo : ""}`],
    ["supporti", T`Supporti`, (x) => SUPPORTI[x] || x], ["profilo", T`Profilo / velocità`], ["temp_ugello", T`Temp. ugello`, (x) => `${x} °C`],
    ["temp_piatto", T`Temp. piatto`, (x) => `${x} °C`]];
  const righeT = VOCI_T.filter(([k]) => t[k] !== undefined && t[k] !== null && t[k] !== "").map(([k, nome, f]) => `<div class="riga tra piccolo"><span class="tenue">${nome}</span><b>${esc(f ? f(t[k]) : t[k])}</b></div>`);
  const fine = (() => { if (!s.ora_inizio) return ""; const d = new Date(`${s.data}T${s.ora_inizio}`); d.setMinutes(d.getMinutes() + Math.round(num(s.ore) * 60));
    return `${isoLocale(d) === s.data ? "" : fmtData(isoLocale(d)) + " "}${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; })();
  const media = s.allegati.filter((a) => a.tipo === "foto" || a.tipo === "video");
  const altri = s.allegati.filter((a) => a.tipo !== "foto" && a.tipo !== "video");
  const gestisce = (a) => io.admin || a.caricato_da === io.nome || s.creata_da === io.nome;
  const srcMini = (a) => (a.miniatura ? urlAllegato(a.id, "miniatura") : a.tipo === "foto" && a.in_linea ? urlAllegato(a.id) : null);
  const galleria = media.length ? `<section class="carta galleria-sezione">
      <div class="galleria" id="g-scorri">${media.map((a, i) => `<figure class="slide" data-i="${i}">${
        a.tipo === "video" ? `<video src="${urlAllegato(a.id)}" controls preload="metadata" playsinline ${a.miniatura ? `poster="${urlAllegato(a.id, "miniatura")}"` : ""}></video>`
        : srcMini(a) ? `<img src="${a.in_linea ? urlAllegato(a.id) : srcMini(a)}" alt="${esc(a.nome)}" loading="lazy" data-ingrandisci="${esc(a.in_linea ? urlAllegato(a.id) : srcMini(a))}">`
        : `<div class="slide-vuota piccolo">${esc(a.nome)}<br><span class="minimo">${T`Anteprima non disponibile (es. foto HEIC): scaricala per vederla.`}</span></div>`}</figure>`).join("")}</div>
      ${media.length > 1 ? `<div class="striscia" id="g-striscia">${media.map((a, i) => `<button type="button" class="mini" data-vai="${i}" aria-label="${esc(a.nome)}" aria-current="${i === 0}">${srcMini(a) ? `<img src="${srcMini(a)}" alt="" loading="lazy">` : ""}${a.tipo === "video" ? '<span class="play">▶</span>' : ""}</button>`).join("")}</div>` : ""}
      <div class="riga tra minimo" id="g-azioni" style="flex-wrap:wrap;gap:6px"></div></section>` : "";
  const fileHTML = altri.length ? `<section><h2>${T`File`}</h2><div class="lista">${altri.map((a) => `<div class="riga riga-file">
      ${a.miniatura ? `<img class="mini-file" src="${urlAllegato(a.id, "miniatura")}" alt="">` : `<span class="icona-file">${esc((a.nome.split(".").pop() || "").toUpperCase().slice(0, 4))}</span>`}
      <div class="flex1"><b class="piccolo" style="overflow-wrap:anywhere">${esc(a.nome)}</b><div class="minimo tenue">${fmtByte(a.dimensione)}${a.piatto ? ` · ${T`piatto ${a.piatto}`}` : ""} · ${T`caricato da ${esc(a.caricato_da)}`}</div></div>
      <span class="riga azioni-file">${/\.3mf$/i.test(a.nome) ? `<button type="button" class="chip" data-vedi3d="${esc(a.id)}">${T`Vedi in 3D`}</button>` : ""}
      <a class="bottone chip" href="${urlAllegato(a.id)}" download>${T`Scarica`}</a>
      ${gestisce(a) ? `<button type="button" class="chip" data-elimina-allegato="${esc(a.id)}" aria-label="${T`Elimina ${esc(a.nome)}`}">✕</button>` : ""}</span></div>`).join("")}</div></section>` : "";
  vista.innerHTML = `
    <a href="#/archivio" class="piccolo">${T`← Archivio`}</a>
    <div class="dettaglio-stampa">
      <div class="colonna">
        ${galleria}
        <div class="carta pila aggiungi-allegati">
          <div class="riga tra"><b class="piccolo">${T`Foto, video e file`}</b><label class="bottone primario" for="s-file">${T`+ Aggiungi`}</label></div>
          <input type="file" id="s-file" multiple accept="${ACCETTA}" hidden>
          <p class="minimo tenue">${T`Foto, timelapse e video, file .3mf, .stl, .step… fino a ${spazio.limite_mb} MB l'uno. Si caricano sul NAS di casa.`}</p>
          <div id="s-caricamenti" class="pila"></div></div>
        <div class="carta testata-stampa">
          ${copertinaStampa(s, 72)}
          <div class="flex1">
            <h1 style="font-size:24px">${esc(s.descrizione || T`Stampa`)}</h1>
            <div class="riga" style="gap:6px;flex-wrap:wrap;margin-top:8px">${etichettaEsito(s.esito)}
              ${s.comune ? `<span class="etichetta comune">${T`Comune`}</span>` : ""}${s.per_altri ? `<span class="etichetta">${s.destinatario ? T`Per ${esc(s.destinatario)}` : T`Per altri`}</span>` : ""}
              ${s.bozza ? `<span class="etichetta bozza">${T`Bozza`}</span>` : ""}${s.voto ? `<span class="voto">${"★".repeat(s.voto)}${"☆".repeat(5 - s.voto)}</span>` : ""}</div>
          </div></div>
        <div class="lista">
          ${(s.soci || []).length ? `<div class="riga tra piccolo"><span class="tenue">${T`Divisa tra`}</span><b>${esc(elencoNomi(s.soci))}</b></div>` : ""}
          <div class="riga tra piccolo"><span class="tenue">${s.comune || (s.soci || []).length ? T`Lanciata da` : T`Chi`}</span><b>${esc(s.chi)}</b></div>
          <div class="riga tra piccolo"><span class="tenue">${T`Inizio`}</span><b>${fmtData(s.data)} ${s.ora_inizio ? esc(s.ora_inizio) : `<span class="tenue" style="font-weight:400">${T`ora non indicata`}</span>`}</b></div>
          <div class="riga tra piccolo"><span class="tenue">${T`Durata`}</span><b>${fmtDurata(s.ore)}${fine ? ` · ${T`fine ${fine}`}` : ""}</b></div>
          ${Object.entries(s.consumi).map(([k, g]) => `<div class="riga tra piccolo"><span class="riga" style="gap:8px">${rocchetto(s.bobine[k]?.colore, 1, 22)}${esc(s.bobine[k]?.nome || T`bobina eliminata§nome`)}</span><b>${fmtG(g)} g</b></div>`).join("")}
          ${s.costo ? `<div class="riga tra"><span>${T`Costo`}${s.costo.quota_a_testa ? ` · ${T`${eur(s.costo.quota_a_testa)} a testa`}` : ""}</span><span class="importo">${eur(s.costo.totale)}</span></div>` : ""}
          ${s.motivo_fallimento ? `<div class="riga tra piccolo"><span class="tenue">${T`Cosa è andato storto`}</span><b class="debito">${esc(MOTIVI[s.motivo_fallimento] || s.motivo_fallimento)}</b></div>` : ""}
        </div>
        <p class="minimo tenue">${s.creata ? T`Registrata da ${esc(s.creata_da)} il ${fmtData(s.creata)}` : T`Registrata da ${esc(s.creata_da)}`}${s.modificata && !s.bozza ? ` · ${T`modificata il ${fmtData(s.modificata)}`}` : ""}</p>
        ${s.puo_modificare ? `<div class="griglia2"><button type="button" class="primario" id="s-modifica">${s.bozza ? T`Apri la bozza` : T`Modifica`}</button>
          <button type="button" id="s-elimina">${T`Elimina`}</button></div>` : ""}
        ${s.bozza ? "" : `<button type="button" id="s-ristampa">${T`Ristampa: nuova bozza con gli stessi dati`}</button>`}
      </div>
      <div class="colonna">
        ${fileHTML}
        ${righeT.length || t.impostazioni ? `<section><h2>${T`Dettagli tecnici`}</h2><div class="lista">${righeT.join("")}
          ${t.impostazioni ? `<div class="piccolo"><span class="tenue">${T`Impostazioni particolari`}</span><p style="margin-top:4px;white-space:pre-wrap">${esc(t.impostazioni)}</p></div>` : ""}</div></section>` : ""}
        ${s.note ? `<section><h2>${T`Note`}</h2><div class="carta piccolo" style="white-space:pre-wrap">${esc(s.note)}</div></section>` : ""}
        ${s.etichette.length || s.link_modello || s.autore_modello ? `<section><h2>${T`Altro`}</h2><div class="lista">
          ${s.etichette.length ? `<div class="riga" style="flex-wrap:wrap;gap:6px">${s.etichette.map((e) => `<span class="etichetta">${esc(e)}</span>`).join("")}</div>` : ""}
          ${s.link_modello ? `<div class="riga tra piccolo"><span class="tenue">${T`Modello`}</span><a href="${esc(s.link_modello)}" target="_blank" rel="noopener noreferrer">${T`Apri il modello ↗`}</a></div>` : ""}
          ${s.autore_modello ? `<div class="riga tra piccolo"><span class="tenue">${T`Autore`}</span><b>${esc(s.autore_modello)}</b></div>` : ""}</div></section>` : ""}
      </div>
    </div>`;

  // galleria: si scorre col dito (o con la striscia delle miniature); sotto, le azioni sul file mostrato
  const scorri = $("#g-scorri");
  if (scorri) {
    let attuale = 0;
    const azioni = () => {
      const a = media[attuale];
      $("#g-azioni").innerHTML = `<span class="tenue">${media.length > 1 ? `${T`${attuale + 1} di ${media.length}`} · ` : ""}${esc(a.nome)}${s.copertina === a.id ? ` · ${T`copertina`}` : ""}</span>
        <span class="riga" style="gap:6px"><a class="bottone chip" href="${urlAllegato(a.id)}" download>${T`Scarica`}</a>
        ${gestisce(a) && s.copertina !== a.id ? `<button type="button" class="chip" data-copertina="${esc(a.id)}">${T`Copertina`}</button>` : ""}
        ${gestisce(a) ? `<button type="button" class="chip" data-elimina-allegato="${esc(a.id)}">${T`Elimina`}</button>` : ""}</span>`;
      $$("#g-striscia .mini").forEach((m, i) => m.setAttribute("aria-current", String(i === attuale)));
    };
    scorri.addEventListener("scroll", () => {
      const i = Math.round(scorri.scrollLeft / Math.max(1, scorri.clientWidth));
      if (i !== attuale && media[i]) { attuale = i; scorri.querySelectorAll("video").forEach((v) => v.pause()); azioni(); }
    }, { passive: true });
    $("#g-striscia")?.addEventListener("click", (e) => {
      const i = e.target.closest("[data-vai]")?.dataset.vai;
      if (i !== undefined) scorri.scrollTo({ left: Number(i) * scorri.clientWidth, behavior: "smooth" });
    });
    azioni();
  }
  // un .3mf senza anteprima dentro (es. generato da un programma): la sigla al posto dell'immagine rotta
  vista.querySelectorAll(".mini-file").forEach((i) => {
    const sigla = () => { const x = document.createElement("span"); x.className = "icona-file"; x.textContent = "3MF"; i.replaceWith(x); };
    if (i.complete && !i.naturalWidth) sigla(); else i.onerror = sigla;
  });
  $("#s-file").onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    if (!files.length) return;
    const r = await caricaPiuFile(files, s.id, $("#s-caricamenti"));
    if (r.ok && !r.errori) stampa(id);
  };
  vista.onclick = async (e) => {
    const img = e.target.closest("[data-ingrandisci]");
    if (img) return ingrandisci(img.dataset.ingrandisci, img.alt);
    const v3d = e.target.closest("[data-vedi3d]")?.dataset.vedi3d;
    if (v3d) { const a = s.allegati.find((x) => x.id === v3d); return apri3D(a.nome, urlAllegato(a.id), { piatto: a.piatto, id: a.id }); }
    const cop = e.target.closest("[data-copertina]")?.dataset.copertina;
    if (cop) { try { await api("PUT", `/allegati/${encodeURIComponent(cop)}/copertina`); avviso(T`Copertina scelta`); stampa(id); } catch (err) { avviso(err.message, true); } return; }
    const el = e.target.closest("[data-elimina-allegato]")?.dataset.eliminaAllegato;
    if (el) {
      const a = s.allegati.find((x) => x.id === el);
      dialogo(T`Eliminare il file?`, `<p class="piccolo">${T`<b>${esc(a?.nome || "")}</b> viene cancellato dal NAS. Non si può annullare.`}</p>`,
        async () => { await api("DELETE", `/allegati/${encodeURIComponent(el)}`); avviso(T`File eliminato`); stampa(id); }, T`Elimina`);
    }
  };
  $("#s-modifica")?.addEventListener("click", () => apriScheda(s.id));
  $("#s-ristampa")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { const r = await api("POST", `/stampe/${encodeURIComponent(s.id)}/ristampa`); avviso(T`Bozza creata: correggila e, a stampa fatta, tocca Stampata ✓`); apriScheda(r.id); }
    catch (err) { avviso(err.message, true); e.target.disabled = false; }
  });
  $("#s-elimina")?.addEventListener("click", () => dialogo(s.bozza ? T`Eliminare la bozza?` : T`Eliminare la stampa?`,
    `<p class="piccolo">${T`<b>${esc(s.descrizione || T`Stampa`)}</b> del ${fmtData(s.data)}.`} ${s.bozza ? T`È solo una simulazione: sparisce senza lasciare traccia.` : T`Sparisce dai conti (filamento e corrente vengono ricalcolati) e i grammi tornano alla bobina. Resta traccia nel registro.`}${s.allegati.length ? ` ${T`Vengono cancellati anche i suoi ${s.allegati.length} file.`}` : ""}</p>`,
    async () => { await api("DELETE", `/stampe/${encodeURIComponent(s.id)}`); avviso(T`Eliminata`); location.hash = "#/archivio"; }, T`Elimina`));
}
