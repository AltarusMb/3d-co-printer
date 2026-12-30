"use strict";
// App Stampante 3D condivisa — Registra stampa: nuova, bozza, stampa comune, modifica, importazione .3mf.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Registra stampa (nuova, bozza, stampa comune, modifica) ----------
// Bozza: simulazione che vede solo chi la crea, fuori dai conti finché non si conferma "Stampata".
// Chi la paga (1.3.0): un socio, alcuni (es. un regalo fatto in due, diviso in parti uguali) o tutti (stampa comune).
// "Per altri" è solo un'indicazione (regalo, vendita): non cambia chi paga.
// 0.8: scheda dettagliata con sezione tecnica e note facoltative; le stampe definitive si modificano.

const MOTIVI = { si_stacca: T`Si stacca dal piatto`, spaghetti: T`Spaghetti`, intasamento: T`Intasamento ugello`, layer_shift: T`Layer shift`,
  filamento_finito: T`Filamento finito`, supporti: T`Problema con i supporti`, altro: T`Altro` };
const SUPPORTI = { no: T`Nessuno`, normali: T`Normali`, albero: T`Ad albero` };
const PIATTI = ["Textured PEI", "Smooth PEI", "Cool Plate", "Engineering Plate", "High Temp Plate"];

let schedaDaAprire = null;         // id della bozza o della stampa da riaprire in "Registra"
const apriScheda = (id) => { schedaDaAprire = id; if (location.hash === "#/registra") vai(); else location.hash = "#/registra"; };
const apriBozza = apriScheda;
// 1.1.0: "Stampata ✓" dalla prenotazione: Registra si apre già compilata con i dati della prenotazione
let daPrenotazione = null;
const apriDaPrenotazione = (p) => { daPrenotazione = p; if (location.hash === "#/registra") vai(); else location.hash = "#/registra"; };
const oraAdesso = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

async function registra() {
  const id = schedaDaAprire; schedaDaAprire = null;
  const pre = id ? null : daPrenotazione; daPrenotazione = null;
  const [{ bobine: tutteBobine, gestore }, scheda] = await Promise.all([api("GET", "/bobine" + (id ? "?archiviate=true" : "")), id ? api("GET", `/stampe/${encodeURIComponent(id)}`) : null]);
  const bozza = scheda && scheda.bozza ? scheda : null;
  const modifica = scheda && !scheda.bozza ? scheda : null;      // stampa definitiva da correggere
  // in una stampa già registrata restano scelte anche le sue bobine ormai esaurite (i grammi non si perdono)
  const elenco = tutteBobine.filter((b) => !b.archiviata || (modifica && b.id in modifica.consumi));
  const urlAnteprima = "/stampe/anteprima" + (scheda ? `?stampa=${encodeURIComponent(scheda.id)}` : "");
  // a nome di altri registrano solo l'amministratore e il gestore della stampante (il server controlla comunque)
  const chiPossibili = sociAttivi(scheda?.chi).filter((p) => io.admin || io.nome === gestore || p.nome === io.nome || p.nome === scheda?.chi);
  if (!elenco.length) {
    vista.innerHTML = `<h1>${T`Registra stampa`}</h1><div class="carta">${T`Prima aggiungi almeno una bobina. <a href="#/bobine">Vai al Magazzino</a>`}</div>`;
    return;
  }
  const attive = new Set(elenco.map((b) => b.id));
  const consumiScheda = scheda ? Object.entries(scheda.consumi).filter(([k]) => attive.has(k)).map(([k, g]) => ({ bobina_id: k, grammi: String(num(g)).replace(".", ",") })) : [];
  const persi = scheda ? Object.keys(scheda.consumi).filter((k) => !attive.has(k)) : [];
  // chi non è amministratore né gestore resta sempre tra chi paga (o lascia com'era una stampa già registrata)
  const perTutti = io.admin || io.nome === gestore;
  const pagatoriScheda = scheda ? (scheda.comune ? sociAttivi().map((p) => p.nome) : (scheda.soci || []).length ? scheda.soci : [scheda.chi]) : [io.nome];
  const pagatori = persone.filter((p) => p.attivo !== false || pagatoriScheda.includes(p.nome));
  const st = { chi: scheda?.chi || io.nome, paga: new Set(pagatoriScheda), comune: !!scheda?.comune, altri: !!scheda?.per_altri, esito: scheda?.esito || "riuscita",
    etichette: [...(scheda?.etichette || [])],
    consumi: consumiScheda.length ? consumiScheda : [{ bobina_id: elenco[0].id, grammi: "" }], allegati: [], piatto: null,
    extra: [] };     // foto/video/file caricati in attesa di salvare (scheda nuova)
  const t = scheda?.tecnica || {};
  const ore = scheda ? num(scheda.ore) : 0;
  const v = (x) => esc(x ?? "");
  const opz = (voci, att, vuota = "—") => `<option value="">${vuota}</option>` + Object.entries(voci).map(([k, s]) => `<option value="${k}" ${k === att ? "selected" : ""}>${esc(s)}</option>`).join("");
  const titolo = modifica ? T`Modifica stampa` : bozza ? T`Bozza` : T`Registra stampa`;
  vista.innerHTML = `
    <div class="riga tra"><h1>${titolo}</h1>${bozza ? `<span class="etichetta bozza">${T`Solo tu la vedi`}</span>` : ""}</div>
    <div class="registra-griglia"><div class="registra-form">
    ${modifica ? "" : `<div class="carta pila importa-3mf" id="r-3mf-box">
      <div class="riga tra" style="flex-wrap:wrap;gap:8px"><div><b>${T`Da Bambu Studio`}</b><div class="minimo tenue">${T`Carica il .3mf: tempo, grammi e dettagli tecnici si compilano da soli, per i piatti che scegli.`}</div></div>
        <button type="button" id="r-3mf-btn">${T`Carica .3mf`}</button></div>
      <input type="file" id="r-3mf" accept=".3mf" hidden>
      <div id="r-3mf-esito" class="pila"></div></div>`}
    ${bozza ? `<div class="banner piccolo">${T`Simulazione: non conta nei conti e non scala il filamento. Quando l'hai stampata, correggi grammi, ore ed esito reali e tocca <b>Stampata ✓</b>.`}</div>` : ""}
    ${modifica ? `<div class="banner piccolo">${T`Stai correggendo una stampa già registrata: i conti si ricalcolano e il registro tiene il prima e il dopo.`}</div>` : ""}
    ${persi.length ? `<p class="minimo debito">${persi.length === 1 ? T`Una bobina di questa stampa non è più nel magazzino attivo: ripristinala o scegline un'altra.` : T`${persi.length} bobine di questa stampa non sono più nel magazzino attivo: ripristinale o scegline altre.`}</p>` : ""}
    <div class="campo"><label for="r-desc">${T`Cosa hai stampato`}</label><input id="r-desc" maxlength="200" placeholder="${T`Es. staffa telecamera`}" value="${v(scheda?.descrizione)}"></div>
    <section><label id="r-paga-etichetta">${T`Chi la paga`}</label><div class="scelte" id="r-paga" role="group" aria-labelledby="r-paga-etichetta">
      ${pagatori.map((p) => `<button type="button" class="scelta" data-v="${esc(p.nome)}">${esc(p.nome)}</button>`).join("")}
      <button type="button" class="scelta tutti" data-tutti>${T`Tutti (comune)`}</button></div>
      <p class="minimo tenue" id="r-paga-nota" style="margin-top:6px"></p></section>
    <section id="r-lancia"><label id="r-chi-etichetta">${T`Chi l'ha lanciata`}</label><div class="scelte" id="r-chi">${chiPossibili.map((p) => `<button type="button" class="scelta" data-v="${esc(p.nome)}">${esc(p.nome)}</button>`).join("")}</div></section>
    <section><label class="riga piccolo" style="gap:8px"><input type="checkbox" id="r-altri" ${st.altri ? "checked" : ""} style="width:20px;height:20px;min-height:0"> ${T`È un regalo o è per altri`}</label>
      <input id="r-dest" maxlength="60" placeholder="${T`Per chi? (es. regalo a Luca)`}" value="${v(scheda?.destinatario)}" style="margin-top:6px" ${st.altri ? "" : "hidden"}></section>
    <section><label>${T`Bobine e grammi usati`}</label><div id="r-consumi" style="display:flex;flex-direction:column;gap:8px"></div>
      <button type="button" id="r-agg" style="margin-top:8px">${T`+ Altra bobina (multicolore)`}</button></section>
    <div class="griglia2">
      <div class="campo"><label for="r-data">${T`Data di inizio`}</label><input id="r-data" type="date" value="${v(modifica ? modifica.data : oggi())}" max="${oggi()}"></div>
      <div class="campo"><label for="r-ora">${T`Ora di inizio`}</label><input id="r-ora" type="time" value="${v(modifica ? modifica.ora_inizio : scheda?.ora_inizio || oraAdesso())}"></div>
    </div>
    <div class="griglia2">
      <div class="campo"><label for="r-ore">${T`Durata: ore`}</label><input id="r-ore" type="text" inputmode="numeric" value="${Math.floor(ore)}"></div>
      <div class="campo"><label for="r-min">${T`Minuti`}</label><input id="r-min" type="text" inputmode="numeric" value="${Math.round((ore % 1) * 60)}"></div>
    </div>
    <p class="minimo tenue" id="r-fine"></p>
    <section><label>${T`Esito`}</label><div class="scelte" style="grid-template-columns:repeat(4,minmax(0,1fr))" id="r-esito">${Object.entries(ESITI).map(([k, s]) => `<button type="button" class="scelta" data-v="${k}">${s}</button>`).join("")}</div>
      <div class="campo" id="r-motivo-box" style="margin-top:8px" hidden><label for="r-motivo">${T`Cosa è andato storto`}</label><select id="r-motivo">${opz(MOTIVI, scheda?.motivo_fallimento, T`— scegli —`)}</select></div></section>
    <details class="carta sezione-scheda" id="r-tecnica" ${Object.keys(t).length ? "open" : ""}><summary>${T`Dettagli tecnici`} <span class="minimo tenue">${T`facoltativi`}</span></summary>
      <div class="pila" style="margin-top:12px">
        <div class="griglia2">
          <div class="campo"><label for="t-piatto">${T`Piatto§superficie`}</label><input id="t-piatto" list="l-piatti" maxlength="40" value="${v(t.piatto)}"><datalist id="l-piatti">${PIATTI.map((p) => `<option value="${esc(p)}">`).join("")}</datalist></div>
          <div class="campo"><label for="t-piatti">${T`N. piatti`}</label><input id="t-piatti" type="text" inputmode="numeric" value="${v(t.piatti)}"></div></div>
        <div class="griglia2">
          <div class="campo"><label for="t-ugd">${T`Ugello (mm)`}</label><select id="t-ugd">${opz(Object.fromEntries(["0.2", "0.4", "0.6", "0.8"].map((x) => [x, conVirgola(x)])), t.ugello_diametro)}</select></div>
          <div class="campo"><label for="t-ugl">${T`Quale ugello`}</label><select id="t-ugl">${opz({ sinistro: T`Sinistro`, destro: T`Destro`, entrambi: T`Entrambi` }, t.ugello_lato)}</select></div></div>
        <div class="griglia2">
          <div class="campo"><label for="t-layer">${T`Layer (mm)`}</label><input id="t-layer" type="text" inputmode="decimal" placeholder="${conVirgola("0.2")}" value="${v(t.layer_mm ? conVirgola(t.layer_mm) : "")}"></div>
          <div class="campo"><label for="t-sup">${T`Supporti`}</label><select id="t-sup">${opz(SUPPORTI, t.supporti)}</select></div></div>
        <div class="griglia2">
          <div class="campo"><label for="t-inf">${T`Riempimento %`}</label><input id="t-inf" type="text" inputmode="numeric" value="${v(t.riempimento_pct)}"></div>
          <div class="campo"><label for="t-inft">${T`Tipo riempimento`}</label><input id="t-inft" maxlength="30" placeholder="${T`Es. gyroid`}" value="${v(t.riempimento_tipo)}"></div></div>
        <div class="griglia2">
          <div class="campo"><label for="t-tu">${T`Temp. ugello °C`}</label><input id="t-tu" type="text" inputmode="numeric" value="${v(t.temp_ugello)}"></div>
          <div class="campo"><label for="t-tp">${T`Temp. piatto °C`}</label><input id="t-tp" type="text" inputmode="numeric" value="${v(t.temp_piatto)}"></div></div>
        <div class="campo"><label for="t-prof">${T`Profilo / velocità`}</label><input id="t-prof" maxlength="60" placeholder="${T`Es. 0.20mm Standard, Silenziosa`}" value="${v(t.profilo)}"></div>
        <div class="campo"><label for="t-imp">${T`Impostazioni particolari`}</label><textarea id="t-imp" rows="2" maxlength="500">${v(t.impostazioni)}</textarea></div>
      </div></details>
    <details class="carta sezione-scheda" id="r-altro" ${scheda && (scheda.note || scheda.voto || scheda.etichette?.length || scheda.link_modello) ? "open" : ""}><summary>${T`Note e altro`} <span class="minimo tenue">${T`facoltativi`}</span></summary>
      <div class="pila" style="margin-top:12px">
        <div class="campo"><label for="r-note">${T`Note`}</label><textarea id="r-note" rows="3" maxlength="2000" placeholder="${T`Cosa ha funzionato, cosa cambiare la prossima volta…`}">${v(scheda?.note)}</textarea></div>
        <div><label>${T`Voto`}</label><div class="stelle" id="r-voto">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" aria-label="${T`${n} stelle`}">★</button>`).join("")}</div></div>
        <div class="campo"><label for="r-etichetta">${T`Etichette`}</label>
          <div class="riga" style="flex-wrap:wrap;gap:6px" id="r-etichette"></div>
          <input id="r-etichetta" maxlength="30" placeholder="${T`Scrivi e premi Invio (es. casa, regalo, ricambio)`}" list="l-etichette" style="margin-top:6px"><datalist id="l-etichette"></datalist></div>
        <div class="campo"><label for="r-link">${T`Link al modello`}</label><input id="r-link" type="url" maxlength="300" placeholder="https://makerworld.com/…" value="${v(scheda?.link_modello)}"></div>
        <div class="campo"><label for="r-autore">${T`Autore del modello`}</label><input id="r-autore" maxlength="60" value="${v(scheda?.autore_modello)}"></div>
      </div></details>
    <details class="carta sezione-scheda" id="r-file" ${scheda?.allegati?.length ? "open" : ""}><summary>${T`Foto, video e file`} <span class="minimo tenue" id="r-file-conta">${scheda?.allegati?.length ? T`${scheda.allegati.length} file` : T`facoltativi`}</span></summary>
      <div class="pila" style="margin-top:12px">
        <div class="file-scheda" id="r-file-elenco"></div>
        <label class="bottone aggiungi-file" for="r-file-input">${T`+ Aggiungi foto, video o file`}</label>
        <input type="file" id="r-file-input" accept="${ACCETTA}" multiple hidden>
        <div class="pila" id="r-file-caricamenti"></div>
        <p class="minimo tenue">${scheda ? T`I file si salvano subito nella scheda.` : T`I file restano in attesa e si collegano alla stampa quando salvi (anche come bozza).`}</p>
      </div></details>
    </div><aside class="registra-lato">
    <div class="carta" id="r-costo"><p class="tenue piccolo">${T`Inserisci i grammi per vedere il costo.`}</p></div>
    ${modifica ? `<button class="primario pieno" type="button" id="r-salva">${T`Salva le modifiche`}</button>
      <button type="button" id="r-annulla">${T`Annulla`}</button>`
    : bozza ? `<button class="primario pieno" type="button" id="r-conferma">${T`Stampata ✓`}</button>
      <div class="griglia2"><button type="button" id="r-bozza">${T`Aggiorna bozza`}</button><button type="button" id="r-elimina-bozza">${T`Elimina bozza`}</button></div>`
    : `<button class="primario pieno" type="button" id="r-salva">${T`Salva stampa`}</button>
      <button type="button" id="r-bozza">${T`Salva come bozza (simulazione)`}</button>`}
    </aside></div>`;

  // etichette già usate, come suggerimenti
  api("GET", "/stampe?limite=1000").then((tutte) => {
    const usate = [...new Set(tutte.flatMap((x) => x.etichette || []))].sort();
    const dl = $("#l-etichette"); if (!dl) return;          // la schermata potrebbe essere già cambiata
    dl.innerHTML = usate.map((e) => `<option value="${esc(e)}">`).join("");
  }).catch(() => {});

  const opzioni = (sel) => elenco.map((b) => `<option value="${esc(b.id)}" ${b.id === sel ? "selected" : ""}>${esc(b.nome)} · ${b.societa ? T`di tutti` : b.comune ? T`comune§bobina` : T`di ${esc(b.pagata_da)}`} · ${b.archiviata ? T`esaurita` : fmtG(Math.round(num(b.grammi_rimasti))) + " g"}</option>`).join("");
  const disegnaConsumi = () => {
    $("#r-consumi").innerHTML = st.consumi.map((c, i) => `
      <div class="consumo">
        ${rocchetto((elenco.find((b) => b.id === c.bobina_id) || {}).colore, 1, 40)}
        <select aria-label="${T`Bobina ${i + 1}`}" data-i="${i}" data-campo="bobina_id">${opzioni(c.bobina_id)}</select>
        <input aria-label="${T`Grammi bobina ${i + 1}`}" data-i="${i}" data-campo="grammi" type="text" inputmode="decimal" placeholder="g" value="${esc(c.grammi)}">
        ${st.consumi.length > 1 ? `<button type="button" data-togli="${i}" aria-label="${T`Togli bobina ${i + 1}`}">✕</button>` : "<span></span>"}
      </div>`).join("");
  };
  const disegnaEtichette = () => {
    $("#r-etichette").innerHTML = st.etichette.map((e, i) => `<button type="button" class="chip etichetta-chip" data-togli-et="${i}" aria-label="${T`Togli ${esc(e)}`}">${esc(e)} ✕</button>`).join("");
  };
  let voto = scheda?.voto || null;
  const disegnaVoto = () => $$("#r-voto button").forEach((b) => b.classList.toggle("acceso", voto && Number(b.dataset.v) <= voto));
  const scegli = (gruppo, valore) => $$(`#${gruppo} .scelta`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === valore)));
  const inPiu = () => st.comune || st.paga.size > 1;          // la dividono in più di uno
  const aggiornaPaga = () => {
    $$("#r-paga [data-v]").forEach((b) => b.setAttribute("aria-pressed", String(st.paga.has(b.dataset.v))));
    $("#r-paga [data-tutti]").setAttribute("aria-pressed", String(st.comune));
    $("#r-lancia").hidden = !inPiu() || chiPossibili.length < 2;     // se la paga uno solo, la stampa è sua
    scegli("r-chi", st.chi);
    const nomi = pagatori.map((p) => p.nome).filter((n) => st.paga.has(n));
    $("#r-paga-nota").textContent = st.comune ? T`Oggetto per tutti (es. pezzi per la stampante): filamento e corrente si dividono in ${sociAttivi().length} parti uguali.`
      : nomi.length > 1 ? nomi.length === 2 ? T`Filamento e corrente si dividono a metà tra ${elencoNomi(nomi)}.` : T`Filamento e corrente si dividono in ${nomi.length} parti uguali tra ${elencoNomi(nomi)}.`
      : pagatori.length > 1 ? T`Tocca un altro nome per dividerla (es. un regalo fatto in due).` : "";
  };
  const toccaPaga = (nome) => {
    if (!st.paga.has(nome)) st.paga.add(nome);
    else if (st.paga.size === 1) return avviso(T`Almeno un socio la deve pagare`, true);
    else if (nome === io.nome && !perTutti) return avviso(T`Tra chi paga ci devi essere anche tu`, true);
    else st.paga.delete(nome);
    const attivi = sociAttivi();                      // scelti tutti a mano: è la stampa comune
    st.comune = attivi.length > 1 && st.paga.size === attivi.length && attivi.every((p) => st.paga.has(p.nome));
    aggiornaPaga(); anteprima();
  };
  const aggiornaEsito = () => { scegli("r-esito", st.esito); $("#r-motivo-box").hidden = !["fallita", "parziale"].includes(st.esito); };
  const aggiornaFine = () => {
    const d = $("#r-data").value, o = $("#r-ora").value, minuti = num($("#r-ore").value) * 60 + num($("#r-min").value);
    if (!d || !o) { $("#r-fine").textContent = ""; return; }
    const fine = new Date(`${d}T${o}`); fine.setMinutes(fine.getMinutes() + minuti);
    $("#r-fine").textContent = minuti ? T`Fine: ${isoLocale(fine) === d ? "" : fmtData(isoLocale(fine)) + " "}alle ${String(fine.getHours()).padStart(2, "0") + ":" + String(fine.getMinutes()).padStart(2, "0")}` : "";
  };
  const intOpt = (sel, etichetta) => { const x = $(sel).value.trim(); return x ? Number(intero(x, etichetta)) : null; };
  const tecnica = () => {
    const testo = (sel) => $(sel).value.trim() || null;
    const out = { piatto: testo("#t-piatto"), ugello_diametro: $("#t-ugd").value || null, ugello_lato: $("#t-ugl").value || null,
      layer_mm: $("#t-layer").value.trim() ? decimale($("#t-layer").value, T`Layer`) : null,
      riempimento_pct: intOpt("#t-inf", T`Riempimento`), riempimento_tipo: testo("#t-inft"), supporti: $("#t-sup").value || null,
      profilo: testo("#t-prof"), piatti: intOpt("#t-piatti", T`N. piatti`), temp_ugello: intOpt("#t-tu", T`Temp. ugello`),
      temp_piatto: intOpt("#t-tp", T`Temp. piatto`), impostazioni: testo("#t-imp") };
    return Object.values(out).some((x) => x !== null) ? out : null;
  };
  const corpo = (comeBozza) => ({
    chi: inPiu() ? st.chi : [...st.paga][0], soci: st.comune ? [] : [...st.paga], data: $("#r-data").value || oggi(), ora_inizio: $("#r-ora").value || null, esito: st.esito,
    descrizione: $("#r-desc").value.trim(), comune: st.comune, per_altri: $("#r-altri").checked,
    destinatario: $("#r-altri").checked ? ($("#r-dest").value.trim() || null) : null, bozza: comeBozza,
    ore: (num($("#r-ore").value) + num($("#r-min").value) / 60).toFixed(4),
    consumi: st.consumi.filter((c) => num(c.grammi) > 0).map((c) => ({ bobina_id: c.bobina_id, grammi: decimale(c.grammi, T`Grammi`) })),
    motivo_fallimento: ["fallita", "parziale"].includes(st.esito) ? ($("#r-motivo").value || null) : null,
    tecnica: tecnica(), note: $("#r-note").value.trim() || null, voto, etichette: st.etichette,
    link_modello: $("#r-link").value.trim() || null, autore_modello: $("#r-autore").value.trim() || null,
    allegati: [...st.allegati, ...st.extra.map((a) => a.id)], piatto: st.piatto,
  });
  let timer;
  const anteprima = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!$("#r-costo")) return;                          // la schermata è già cambiata
      let b;
      try { b = corpo(false); } catch (e) { $("#r-costo").innerHTML = `<p class="debito piccolo">${esc(e.message)}</p>`; return; }
      if (!b.consumi.length) { $("#r-costo").innerHTML = `<p class="tenue piccolo">${T`Inserisci i grammi per vedere il costo.`}</p>`; return; }
      try {
        const c = await api("POST", urlAnteprima, { ...b, tecnica: null });
        if (!$("#r-costo")) return;
        $("#r-costo").innerHTML = `
          <div class="riga tra piccolo tenue"><span>${T`Filamento`}</span><span>${eur(c.filamento)}</span></div>
          <div class="riga tra piccolo tenue"><span>${T`Corrente (stima)`}</span><span>${eur(c.corrente)}</span></div>
          <div class="riga tra" style="margin-top:6px"><b>${T`Costo della stampa`}</b><span class="grande" style="font-size:24px">${eur(c.totale)}</span></div>
          ${c.comune ? `<p class="piccolo" style="margin-top:4px"><b>${T`Stampa comune: ${eur(c.quota_a_testa)} a testa.`}</b></p>` : ""}
          ${c.tra ? `<p class="piccolo" style="margin-top:4px"><b>${T`Divisa tra ${esc(elencoNomi(c.tra))}: ${eur(c.quota_a_testa)} a testa.`}</b></p>` : ""}
          <p class="minimo tenue" style="margin-top:4px">${c.tra ? c.tra.map((p) => T`${esc(p)} deve agli altri ${eur(c.dovuti[p])}`).join(" · ") : c.comune ? T`${esc(st.chi)} deve agli altri la sua parte: ${eur(c.da_rimborsare)}` : T`Di questi, ${esc(b.chi)} deve agli altri ${eur(c.da_rimborsare)}`}${c.dettaglio.filter((x) => x.a).map((x) => x.a === "Società" ? ` · ${T`bobina di tutti`}${c.tra ? "" : `: ${quotaAgliAltri()}`}` : ` · ${T`bobina di ${esc(x.a)}`}`).join("")}.</p>
          ${(c.avvisi || []).map((a) => `<p class="minimo debito" style="margin-top:4px">${T`Attenzione: ${esc(tr(a))}.`}</p>`).join("")}`;
      } catch (e) { if ($("#r-costo")) $("#r-costo").innerHTML = `<p class="debito piccolo">${esc(e.message)}</p>`; }
    }, 300);
  };
  const invia = async (bottone, comeBozza, messaggio, dopo = "#/home") => {
    let b;
    try { b = corpo(comeBozza); } catch (err) { return avviso(err.message, true); }
    if (!b.consumi.length) return avviso(T`Indica almeno i grammi di una bobina`, true);
    bottone.disabled = true;
    try {
      const r = scheda ? await api("PUT", `/stampe/${encodeURIComponent(scheda.id)}`, b) : await api("POST", "/stampe", b);
      avviso(messaggio(r));
      location.hash = typeof dopo === "function" ? dopo(r) : dopo;
    } catch (err) { avviso(err.message, true); } finally { bottone.disabled = false; }
  };
  // Più grammi di quelli che restano in una bobina: si può salvare lo stesso, ma lo si dice prima (0.9.3).
  const avvisiGrammi = async () => {
    try { const b = corpo(false); return b.consumi.length ? (await api("POST", urlAnteprima, { ...b, tecnica: null })).avvisi || [] : []; }
    catch { return []; }                                   // gli errori veri li mostra il salvataggio
  };
  const righeAvvisi = (av) => av.map((a) => `<p class="minimo debito">${esc(a)}.</p>`).join("");
  const salvaConAvviso = async (bottone, ...resto) => {
    const av = await avvisiGrammi();
    if (!av.length) return invia(bottone, false, ...resto);
    dialogo(T`Più filamento di quello che resta`, `<p class="piccolo">${T`Secondo il Magazzino i grammi non bastano:`}</p>${righeAvvisi(av)}
      <p class="minimo tenue">${T`Se i grammi sono quelli veri salva lo stesso: la bobina resterà a 0 g (se è finita, conferma poi l'esaurimento nel Magazzino).`}</p>`,
      async () => { await invia(bottone, false, ...resto); }, T`Salva comunque`);
  };

  if (pre) {                                         // dalla prenotazione: giorno, ora, durata, descrizione, bobine
    const ini = new Date(pre.inizio), fin = new Date(pre.fine), minuti = Math.max(0, Math.round((fin - ini) / 60000));
    $("#r-desc").value = pre.descrizione || "";
    $("#r-data").value = pre.inizio.slice(0, 10); $("#r-ora").value = pre.inizio.slice(11, 16);
    $("#r-ore").value = Math.floor(minuti / 60); $("#r-min").value = minuti % 60;
    const mat = (pre.materiali || []).filter((m) => attive.has(m.bobina_id));
    if (mat.length) st.consumi = mat.map((m) => ({ bobina_id: m.bobina_id, grammi: m.grammi ? String(num(m.grammi)).replace(".", ",") : "" }));
  }
  disegnaConsumi(); disegnaEtichette(); disegnaVoto(); aggiornaPaga(); aggiornaEsito(); aggiornaFine(); anteprima();
  $("#r-paga").onclick = (e) => {
    const x = e.target.closest(".scelta"); if (!x) return;
    if (x.dataset.v) return toccaPaga(x.dataset.v);
    st.comune = !st.comune;                          // "Tutti": di nuovo = torna a chi la registra
    st.paga = new Set(st.comune ? sociAttivi().map((p) => p.nome) : [io.nome]);
    aggiornaPaga(); anteprima();
  };
  $("#r-altri").onchange = (e) => { $("#r-dest").hidden = !e.target.checked; if (e.target.checked) $("#r-dest").focus(); };
  $("#r-chi").onclick = (e) => { const x = e.target.closest(".scelta")?.dataset.v; if (x) { st.chi = x; scegli("r-chi", x); anteprima(); } };
  $("#r-esito").onclick = (e) => { const x = e.target.closest(".scelta")?.dataset.v; if (x) { st.esito = x; aggiornaEsito(); } };
  $("#r-voto").onclick = (e) => { const x = Number(e.target.closest("[data-v]")?.dataset.v); if (x) { voto = voto === x ? null : x; disegnaVoto(); } };
  $("#r-etichette").onclick = (e) => { const i = e.target.closest("[data-togli-et]")?.dataset.togliEt; if (i !== undefined) { st.etichette.splice(Number(i), 1); disegnaEtichette(); } };
  const aggiungiEtichetta = () => {
    const x = $("#r-etichetta").value.trim().replace(/,$/, "").trim();
    if (x && !st.etichette.some((e) => e.toLowerCase() === x.toLowerCase()) && st.etichette.length < 10) { st.etichette.push(x.slice(0, 30)); disegnaEtichette(); }
    $("#r-etichetta").value = "";
  };
  $("#r-etichetta").onkeydown = (e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); aggiungiEtichetta(); } };
  $("#r-etichetta").onchange = aggiungiEtichetta;
  $("#r-consumi").onchange = (e) => { if (e.target.tagName === "SELECT") { disegnaConsumi(); anteprima(); } };
  $("#r-consumi").oninput = (e) => { const i = e.target.dataset.i; if (i !== undefined) { st.consumi[i][e.target.dataset.campo] = e.target.value; anteprima(); } };
  $("#r-consumi").onclick = (e) => { const i = e.target.closest("[data-togli]")?.dataset.togli; if (i !== undefined) { st.consumi.splice(Number(i), 1); disegnaConsumi(); anteprima(); } };
  $("#r-agg").onclick = () => { st.consumi.push({ bobina_id: elenco[0].id, grammi: "" }); disegnaConsumi(); };
  ["#r-ore", "#r-min"].forEach((s) => ($(s).oninput = () => { anteprima(); aggiornaFine(); }));
  ["#r-data", "#r-ora"].forEach((s) => ($(s).oninput = aggiornaFine));
  // --- import da .3mf di Bambu Studio: scelta dei piatti, proposta delle bobine, dettagli tecnici ---
  // Una scheda per piatto (si possono stampare in giorni diversi) oppure "Unisci in una sola stampa".
  // Sempre possibile salvare come bozza (simulazione).
  const box3mf = $("#r-3mf-box");
  if (box3mf) {
    let imp = null;                                  // { allegato, analisi }
    const piattoDi = (i) => imp.analisi.piatti.find((p) => p.indice === i);
    const scelti = () => $$("#r-3mf-piatti [data-piatto]:checked").map((x) => Number(x.dataset.piatto));
    const opzBobine = (sel) => elenco.map((b) => `<option value="${esc(b.id)}" ${b.id === sel ? "selected" : ""}>${esc(b.nome)} · ${fmtG(Math.round(num(b.grammi_rimasti)))} g</option>`).join("");
    const consumiDi = (indici) => {
      const somma = {};
      for (const i of indici) piattoDi(i).filamenti.forEach((f, k) => {
        const sel = $(`#r-3mf-piatti select[data-p="${i}"][data-f="${k}"]`)?.value;
        if (sel && f.grammi > 0) somma[sel] = (somma[sel] || 0) + f.grammi;
      });
      return Object.entries(somma).map(([bobina_id, g]) => ({ bobina_id, grammi: String(Math.round(g * 100) / 100) }));
    };
    const titolo = (indici) => `${imp.analisi.progetto}${indici.length === 1 && imp.analisi.piatti.length > 1 ? ` – ${piattoDi(indici[0]).nome || T`piatto ${indici[0]}`}` : ""}`;
    const riempiTecnica = (t) => {
      const metti = (sel, v) => { if (v !== undefined && v !== null && $(sel)) $(sel).value = String(v); };
      metti("#t-piatto", t.piatto); metti("#t-ugd", t.ugello_diametro); metti("#t-layer", t.layer_mm ? String(t.layer_mm).replace(".", ",") : null);
      metti("#t-inf", t.riempimento_pct); metti("#t-inft", t.riempimento_tipo); metti("#t-sup", t.supporti); metti("#t-prof", t.profilo);
      metti("#t-piatti", t.piatti); metti("#t-tu", t.temp_ugello); metti("#t-tp", t.temp_piatto); metti("#t-ugl", t.ugello_lato);
      $("#r-tecnica").open = true;
    };
    const aggiornaPulsanti = () => {
      const s = scelti(), unisci = $("#r-3mf-unisci")?.checked;
      $("#r-3mf-unisci-box").hidden = s.length < 2;
      $("#r-3mf-azioni").innerHTML = !s.length ? `<p class="minimo tenue">${T`Spunta almeno un piatto.`}</p>`
        : s.length === 1 || unisci ? `<button type="button" class="primario" id="r-3mf-compila">${s.length === 1 ? T`Compila la scheda con il piatto ${s[0]}` : T`Compila la scheda con i ${s.length} piatti`}</button>
            <p class="minimo tenue">${T`Poi controlli e salvi come stampa o come bozza.`}</p>`
        : scheda ? `<p class="minimo tenue">${T`In una bozza già salvata si compila un piatto solo, oppure si uniscono.`}</p>`
        : `<p class="minimo tenue">${T`Una scheda per piatto: ${s.length} stampe, ognuna con il suo tempo, i suoi grammi e la sua anteprima. Chi la paga, data e "è un regalo" vengono dal modulo qui sotto.`}</p>
           <div class="griglia2"><button type="button" class="primario" id="r-3mf-salva">${T`Salva ${s.length} stampe`}</button><button type="button" id="r-3mf-bozze">${T`Salva ${s.length} bozze`}</button></div>`;
    };
    const disegnaPiatti = () => {
      const a = imp.analisi;
      if (a.errore) { $("#r-3mf-esito").innerHTML = `<p class="debito piccolo">${esc(a.errore)}</p>`; return; }
      $("#r-3mf-esito").innerHTML = `
        ${a.affettato ? "" : `<p class="minimo debito">${T`Questo progetto non è stato "affettato": tempo e grammi non ci sono. In Bambu Studio usa "Esporta file G-code del piatto" (.gcode.3mf).`}</p>`}
        <p class="minimo tenue">${`<b>${esc(a.progetto)}</b>${a.stampante ? " · " + esc(a.stampante) : ""} · `}${a.piatti.length === 1 ? T`${a.piatti.length} piatto: scegli quali hai stampato (o vuoi simulare).` : T`${a.piatti.length} piatti: scegli quali hai stampato (o vuoi simulare).`}</p>
        <div class="piatti-3mf" id="r-3mf-piatti">${a.piatti.map((p) => `
          <div class="carta piatto-3mf">
            ${p.anteprima ? `<img src="${urlAllegato(imp.allegato.id, "piatto/" + p.indice)}" alt="${T`Anteprima del piatto ${p.indice}`}">` : '<div class="copertina"></div>'}
            <div class="flex1">
              <label class="spunta"><input type="checkbox" data-piatto="${p.indice}" ${a.piatti.length === 1 ? "checked" : ""}> <b>${T`Piatto ${p.indice}`}${p.nome ? " · " + esc(p.nome) : ""}</b></label>
              <div class="minimo tenue">${p.oggetti.map(esc).join(", ")}</div>
              <div class="minimo">${p.secondi ? fmtDurata(p.secondi / 3600) : T`tempo non indicato`} · ${fmtG(p.grammi)} g${p.supporti ? ` · ${T`con supporti`}` : ""}</div>
              ${p.filamenti.map((f, k) => `<div class="riga filamento-3mf"><span class="punto" style="background:${coloreValido(f.colore)}"></span><span class="minimo nowrap">${esc(f.tipo)} ${fmtG(f.grammi)} g${f.ugello ? ` · ${f.ugello === "sinistro" ? T`sx` : T`dx`}` : ""}</span>
                <select data-p="${p.indice}" data-f="${k}" aria-label="${T`Bobina per ${esc(f.tipo)} del piatto ${p.indice}`}">${opzBobine(f.proposta?.bobina_id)}</select></div>
                ${f.proposta && !f.proposta.stesso_materiale ? `<div class="minimo debito">${T`Nessuna bobina ${esc(f.tipo)} nel magazzino: scegli tu quale usare.`}</div>` : ""}`).join("")}
            </div></div>`).join("")}</div>
        <label class="spunta" id="r-3mf-unisci-box" hidden><input type="checkbox" id="r-3mf-unisci"> ${T`Unisci in una sola stampa (tempi e grammi sommati)`}</label>
        <div class="pila" id="r-3mf-azioni"></div>`;
      aggiornaPulsanti();
    };
    const compila = () => {
      const s = scelti(), piatti = s.map(piattoDi);
      st.consumi = consumiDi(s).map((c) => ({ ...c, grammi: conVirgola(c.grammi) }));
      if (!st.consumi.length) st.consumi = [{ bobina_id: elenco[0].id, grammi: "" }];
      const minuti = Math.round(piatti.reduce((x, p) => x + p.secondi, 0) / 60);
      $("#r-ore").value = Math.floor(minuti / 60); $("#r-min").value = minuti % 60;
      if (!$("#r-desc").value.trim()) $("#r-desc").value = titolo(s);
      riempiTecnica({ ...piatti[0].tecnica, piatti: s.length });
      st.allegati = [imp.allegato.id]; st.piatto = s.length === 1 ? s[0] : null;
      disegnaConsumi(); anteprima(); aggiornaFine();
      $("#r-3mf-esito").innerHTML = `<p class="piccolo credito">${T`Scheda compilata da <b>${esc(imp.allegato.nome)}</b> (${s.length === 1 ? T`piatto ${s[0]}` : T`${s.length} piatti uniti`}): controlla e salva come stampa o come bozza. Il file resterà allegato.`}</p>`;
      $("#r-desc").scrollIntoView({ behavior: "smooth", block: "center" });
    };
    const salvaPiatti = async (comeBozza, bottone) => {
      const s = scelti();
      let base;
      try { base = corpo(comeBozza); } catch (err) { return avviso(err.message, true); }
      bottone.disabled = true;
      let fatte = 0;
      try {
        for (const i of s) {
          const p = piattoDi(i), consumi = consumiDi([i]);
          if (!consumi.length) throw new Error(T`Piatto ${i}: nessun filamento da registrare`);
          await api("POST", "/stampe", { ...base, descrizione: titolo([i]), consumi, ore: (p.secondi / 3600).toFixed(4),
            tecnica: p.tecnica, allegati: [imp.allegato.id, ...st.extra.map((a) => a.id)], piatto: i });
          fatte++;
        }
        avviso(comeBozza ? T`${fatte} bozze salvate: le vedi solo tu` : T`${fatte} stampe salvate`);
        location.hash = comeBozza ? "#/home" : "#/archivio";
      } catch (err) {
        avviso(fatte ? T`${fatte} salvate, poi: ${err.message}` : err.message, true);
      } finally { bottone.disabled = false; }
    };
    $("#r-3mf-btn").onclick = () => $("#r-3mf").click();
    $("#r-3mf").onchange = async (e) => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      if (!/\.3mf$/i.test(file.name)) return avviso(T`Scegli un file .3mf di Bambu Studio`, true);
      $("#r-3mf-esito").innerHTML = `<div class="avanzamento"><div></div></div><p class="minimo tenue">${T`Caricamento di ${esc(file.name)} (${fmtByte(file.size)})…`}</p>`;
      try {
        imp = await caricaFile(file, null, (f) => { const b = $("#r-3mf-esito .avanzamento div"); if (b) b.style.width = Math.round(f * 100) + "%"; });
        if (!imp.analisi) throw new Error(T`Il file non è stato letto`);
        disegnaPiatti();
      } catch (err) { if ($("#r-3mf-esito")) $("#r-3mf-esito").innerHTML = `<p class="debito piccolo">${esc(err.message)}</p>`; }
    };
    box3mf.addEventListener("change", (e) => { if (e.target.matches("[data-piatto], #r-3mf-unisci")) aggiornaPulsanti(); });
    box3mf.addEventListener("click", (e) => {
      const id = e.target.closest("button")?.id;
      if (id === "r-3mf-compila") compila();
      else if (id === "r-3mf-salva") salvaPiatti(false, e.target);
      else if (id === "r-3mf-bozze") salvaPiatti(true, e.target);
    });
  }
  // --- foto, video e file dentro la scheda (0.9.0) ---
  // Scheda già salvata (modifica o bozza): il file va subito nella stampa, con copertina ed elimina.
  // Scheda nuova: caricamento "in attesa", collegato alla stampa al salvataggio.
  let allegatiScheda = scheda?.allegati || [];
  const disegnaFile = () => {
    const el = $("#r-file-elenco"); if (!el) return;
    const tutti = scheda ? allegatiScheda : st.extra;
    const gestisce = (a) => !scheda || io.admin || a.caricato_da === io.nome || scheda.creata_da === io.nome;
    const cop = scheda?.copertina;
    el.innerHTML = tutti.map((a) => {
      const mini = a.miniatura ? urlAllegato(a.id, "miniatura") : a.tipo === "foto" && a.in_linea ? urlAllegato(a.id) : null;
      return `<div class="file-voce">
        ${mini ? `<img src="${mini}" alt="" loading="lazy">` : `<span class="icona-file">${esc((a.nome.split(".").pop() || "").toUpperCase().slice(0, 4))}</span>`}
        <div class="flex1 minimo"><div class="nowrap" style="overflow:hidden;text-overflow:ellipsis">${esc(a.nome)}</div>
          <span class="tenue">${fmtByte(a.dimensione)}${cop === a.id ? ` · ${T`copertina`}` : ""}</span></div>
        ${scheda && gestisce(a) && cop !== a.id && (a.tipo === "foto" || a.tipo === "video") ? `<button type="button" class="chip" data-r-copertina="${esc(a.id)}">${T`Copertina`}</button>` : ""}
        ${gestisce(a) ? `<button type="button" class="chip" data-r-togli="${esc(a.id)}" aria-label="${T`Togli ${esc(a.nome)}`}">✕</button>` : ""}</div>`;
    }).join("");
    $("#r-file-conta").textContent = tutti.length ? T`${tutti.length} file` : T`facoltativi`;
  };
  const ricaricaFile = async () => {
    const s = await api("GET", `/stampe/${encodeURIComponent(scheda.id)}`);
    allegatiScheda = s.allegati; scheda.copertina = s.copertina; disegnaFile();
  };
  disegnaFile();
  $("#r-file-input").onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    if (!files.length) return;
    const box = $("#r-file-caricamenti");
    for (const file of files) {
      const riga = document.createElement("div");
      riga.className = "caricamento";
      riga.innerHTML = `<div class="riga tra minimo"><span>${esc(file.name)}</span><span>${fmtByte(file.size)}</span></div><div class="avanzamento"><div></div></div>`;
      box.append(riga);
      try {
        const r = await caricaFile(file, scheda?.id || null, (f) => { riga.querySelector(".avanzamento div").style.width = Math.round(f * 100) + "%"; });
        riga.remove();
        if (scheda) await ricaricaFile();
        else { st.extra.push(r.allegato); disegnaFile(); }
      } catch (err) { riga.insertAdjacentHTML("beforeend", `<p class="minimo debito">${esc(err.message)}</p>`); }
    }
  };
  $("#r-file").onclick = async (e) => {
    const cop = e.target.closest("[data-r-copertina]")?.dataset.rCopertina;
    if (cop) { try { await api("PUT", `/allegati/${encodeURIComponent(cop)}/copertina`); avviso(T`Copertina scelta`); await ricaricaFile(); } catch (err) { avviso(err.message, true); } return; }
    const tid = e.target.closest("[data-r-togli]")?.dataset.rTogli; if (!tid) return;
    if (!scheda) {           // in attesa: si toglie e si cancella dal NAS
      st.extra = st.extra.filter((a) => a.id !== tid); disegnaFile();
      api("DELETE", `/allegati/${encodeURIComponent(tid)}`).catch(() => {});
      return;
    }
    const a = allegatiScheda.find((x) => x.id === tid) || {};
    dialogo(T`Eliminare il file?`, `<p class="piccolo">${T`<b>${esc(a.nome || "")}</b> viene cancellato dal NAS.`}</p>`,
      async () => { await api("DELETE", `/allegati/${encodeURIComponent(tid)}`); avviso(T`File eliminato`); await ricaricaFile(); }, T`Elimina`);
  };
  if (modifica) {
    $("#r-salva").onclick = (e) => salvaConAvviso(e.target, () => T`Modifiche salvate`, `#/stampa/${encodeURIComponent(modifica.id)}`);
    $("#r-annulla").onclick = () => { location.hash = `#/stampa/${encodeURIComponent(modifica.id)}`; };
  } else if (bozza) {
    $("#r-bozza").onclick = (e) => invia(e.target, true, () => T`Bozza aggiornata`);
    $("#r-conferma").onclick = async () => dialogo(T`È stata stampata?`, `<p class="piccolo">${T`Controlla che grammi, ore ed esito siano quelli <b>reali</b>: la stampa diventa definitiva, la vedono tutti ed entra nei conti${inPiu() ? ` ${T`(divisa in parti uguali)`}` : ""}.`}</p>${righeAvvisi(await avvisiGrammi())}`,
      async () => { await invia($("#r-conferma"), false, (r) => T`Stampa confermata: ${eur(r.costo.totale)}`, (r) => `#/stampa/${encodeURIComponent(r.id)}`); }, T`Sì, stampata`);
    $("#r-elimina-bozza").onclick = () => dialogo(T`Eliminare la bozza?`, `<p class="piccolo">${T`È solo una simulazione: sparisce senza lasciare traccia.`}</p>`,
      async () => { await api("DELETE", `/stampe/${encodeURIComponent(bozza.id)}`); avviso(T`Bozza eliminata`); location.hash = "#/home"; }, T`Elimina`);
  } else {
    $("#r-bozza").onclick = (e) => invia(e.target, true, () => T`Bozza salvata: la vedi solo tu`);
    $("#r-salva").onclick = (e) => salvaConAvviso(e.target, (r) => T`Stampa salvata: ${eur(r.costo.totale)} · aggiungi qui foto e video`, (r) => `#/stampa/${encodeURIComponent(r.id)}`);
  }
}
