"use strict";
// App Stampante 3D condivisa — Impostazioni.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Impostazioni ----------

const VOCI_CORRENTE = { ore: "In base alle ore di stampa", forfait: "Cifra fissa al mese" };
const VOCI_BOBINE = { a_consumo: "Chi la usa rimborsa a grammi", parti_uguali: "L'acquisto si divide subito in parti uguali" };
const VOCI_SPESE = { uso: "In base alle ore stampate da ciascuno", uguale: "In parti uguali" };

async function impostazioni() {
  const [r, pos, spazio, ov, sessioni, elenco] = await Promise.all([api("GET", "/regole"), api("GET", "/posizioni"), api("GET", "/allegati/spazio").catch(() => null),
    api("GET", "/orari-vietati"), api("GET", "/sessioni").catch(() => []), api("GET", "/persone")]);
  gestoreNome = pos.gestore;
  persone = elenco;
  const sel = (nome, voci, attuale) => `<select id="i-${nome}" name="${nome}">${Object.entries(voci).map(([k, t]) => `<option value="${k}" ${k === attuale ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  const watt = Math.round(num(r.consumo_kw) * 1000);
  const co = r.consumo;
  const eurOra = (w, kwh) => (w ? (num(w) / 1000 * num(kwh)).toLocaleString("it-IT", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ` ${aspetto.valuta}/ora` : "—");
  vista.innerHTML = `
    <h1>Impostazioni</h1>
    <section><h2>Regole dei conti</h2>
    ${io.admin ? `
      <form class="carta" id="f-regole" style="display:flex;flex-direction:column;gap:14px">
        <div class="campo"><label for="i-ospite">Chi ospita la stampante</label><select id="i-ospite" name="ospite">${sociAttivi(r.ospite).map((p) => `<option ${p.nome === r.ospite ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}</select></div>
        <div class="campo"><label for="i-kwh">Costo corrente ${esc(aspetto.valuta)}/kWh</label><input id="i-kwh" name="prezzo_kwh" type="text" min="0" max="5" step="0.001" inputmode="decimal" value="${esc(conVirgola(r.prezzo_kwh))}" required></div>
        <p class="minimo tenue">Il costo totale per kWh della bolletta di chi ospita (energia + oneri + tasse).</p>
        <fieldset class="consumo-box">
          <legend>Consumo della stampante</legend>
          <div class="griglia2">
            <div class="campo"><label for="i-ws">Stimato (W)</label><input id="i-ws" name="stimato_w" type="text" min="1" max="5000" step="1" inputmode="numeric" value="${esc(co.stimato_w)}" required>
              <span class="minimo tenue" id="o-stimato"></span></div>
            <div class="campo"><label for="i-wm">Misurato (W)</label><input id="i-wm" name="misurato_w" type="text" min="1" max="5000" step="1" inputmode="numeric" value="${esc(co.misurato_w ?? "")}" placeholder="presa smart">
              <span class="minimo tenue" id="o-misurato"></span></div>
          </div>
          <div class="campo"><label for="i-mil">Misurato il</label><input id="i-mil" name="misurato_il" type="date" value="${esc(co.misurato_il || "")}"></div>
          <div><label>Nei conti si usa</label>
            <div class="scelte" style="grid-template-columns:1fr 1fr" id="i-fonte">
              <button type="button" class="scelta" data-v="stimato" aria-pressed="${co.fonte === "stimato"}">Stimato</button>
              <button type="button" class="scelta" data-v="misurato" aria-pressed="${co.fonte === "misurato"}">Misurato</button></div></div>
          <p class="minimo tenue">La misura vera si legge su una presa smart (Shelly, Tapo…) durante una stampa normale: conviene la media di
            una stampa intera, compreso il riscaldamento del piatto e della camera.</p>
        </fieldset>
        <div class="campo"><label for="i-corrente">Rimborso della corrente</label>${sel("corrente", VOCI_CORRENTE, r.corrente)}</div>
        <div class="campo" id="c-forfait" ${r.corrente === "forfait" ? "" : "hidden"}><label for="i-forfait">Forfait mensile totale (${esc(aspetto.valuta)})</label><input id="i-forfait" name="forfait_mensile" type="text" min="0" step="0.01" value="${esc(conVirgola(r.forfait_mensile))}"></div>
        <div class="campo"><label for="i-bobine_comuni">Bobine comuni</label>${sel("bobine_comuni", VOCI_BOBINE, r.bobine_comuni)}</div>
        <div class="campo"><label for="i-ripartizione_spese">Ricambi e spese comuni</label>${sel("ripartizione_spese", VOCI_SPESE, r.ripartizione_spese)}</div>
        <div class="campo"><label for="i-soglia">Soglia per pareggiare (${esc(aspetto.valuta)})</label><input id="i-soglia" name="soglia_pareggio" type="text" min="0" step="1" value="${esc(conVirgola(r.soglia_pareggio))}"></div>
        <div class="campo"><label for="i-dal">Valide dal</label><input id="i-dal" name="valide_dal" type="date" value="${oggi()}" required></div>
        <p class="minimo tenue">Le stampe e le spese prima di questa data restano calcolate con le regole di allora: cambiare tariffa non riscrive i conti passati.</p>
        <button class="primario pieno" type="submit">Salva le regole</button>
      </form>` : `
      <div class="lista">
        <div class="riga tra"><span>Chi ospita</span><b>${esc(r.ospite)}</b></div>
        <div class="riga tra"><span>Costo corrente</span><b>${eur(r.prezzo_kwh)}/kWh</b></div>
        <div class="riga tra"><span>Consumo stimato</span><b>${co.stimato_w} W · ${eurOra(co.stimato_w, r.prezzo_kwh)}</b></div>
        <div class="riga tra"><span>Consumo misurato</span><b>${co.misurato_w ? `${co.misurato_w} W · ${eurOra(co.misurato_w, r.prezzo_kwh)}` : "non ancora misurato"}</b></div>
        <div class="riga tra"><span>Nei conti si usa</span><b>${co.fonte === "misurato" ? "il misurato" : "lo stimato"}</b></div>
        <div class="riga tra"><span>Rimborso corrente</span><b>${esc(VOCI_CORRENTE[r.corrente])}</b></div>
        <div class="riga tra"><span>Bobine comuni</span><b>${esc(VOCI_BOBINE[r.bobine_comuni])}</b></div>
        <div class="riga tra"><span>Spese comuni</span><b>${esc(VOCI_SPESE[r.ripartizione_spese])}</b></div>
        <div class="riga tra"><span>Soglia pareggio</span><b>${eur(r.soglia_pareggio)}</b></div>
      </div><p class="minimo tenue" style="margin-top:6px">Le regole le modifica l'amministratore.</p>`}
    </section>
    ${r.storico.length > 1 ? `<details class="carta"><summary>Storico delle regole (${r.storico.length})</summary>
      <div class="lista" style="margin-top:10px">${r.storico.slice().reverse().map((v) => `
        <div class="piccolo"><b>Dal ${v.dal === "2000-01-01" ? "inizio" : fmtData(v.dal)}</b>${v.chi ? ` · ${esc(v.chi)}` : ""}
        <div class="minimo tenue">${eur(v.valori.prezzo_kwh)}/kWh · ${Math.round(num(v.valori.consumo_kw) * 1000)} W ${v.consumo?.fonte === "misurato" ? "misurati" : "stimati"} · ospite ${esc(v.valori.ospite)} · soglia ${eur(v.valori.soglia_pareggio)}</div></div>`).join("")}</div></details>` : ""}
    <section><h2>Magazzino</h2>
      ${io.admin ? `<form class="carta" id="f-gestore" style="display:flex;flex-direction:column;gap:12px">
        <div class="campo"><label for="i-gestore">Gestore della stampante</label><select id="i-gestore" name="gestore">${sociAttivi(pos.gestore).map((p) => `<option ${p.nome === pos.gestore ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}</select></div>
        <p class="minimo tenue">Solo il gestore cambia i materiali nelle posizioni della stampante: è chi ha accesso fisico alla stampante.</p>
        <button type="submit">Salva il gestore</button></form>`
      : `<div class="lista"><div class="riga tra"><span>Gestore della stampante</span><b>${esc(pos.gestore)}</b></div></div>
        <p class="minimo tenue" style="margin-top:6px">Solo il gestore cambia i materiali in stampante; lo sceglie l'amministratore.</p>`}
      ${sezionePosti(pos)}
    </section>
    <section><h2>Prenotazioni: orari vietati</h2>
      <div class="lista">${ov.orari.length ? ov.orari.map((o) => `
        <div class="riga"><span class="campione-vietato ${o.materiali.length ? "parziale" : ""}"></span>
          <div class="flex1"><b>${esc(o.dalle)}–${esc(o.alle)}</b> <span class="piccolo">${o.giorni === "1234567" ? "tutti i giorni" : [...o.giorni].map((g) => GIORNI_ISO[Number(g) - 1]).join(", ")}</span>
            <div class="minimo tenue">${o.materiali.length ? "Solo con " + o.materiali.map(esc).join(", ") : "Per tutte le stampe"}${o.nota ? " · " + esc(o.nota) : ""} · da ${esc(o.creato_da)}</div></div>
          ${ov.puo_modificare ? `<button type="button" class="chip" data-togli-orario="${o.id}" aria-label="Togli la fascia ${esc(o.dalle)}–${esc(o.alle)}">✕</button>` : ""}</div>`).join("")
        : '<div class="vuoto">Nessun orario vietato: si può iniziare a stampare a qualsiasi ora.</div>'}</div>
      ${ov.puo_modificare ? '<button type="button" id="b-orario" style="margin-top:8px">+ Aggiungi fascia</button>' : ""}
      <p class="minimo tenue" style="margin-top:6px">Nelle fasce non si può <b>iniziare</b> una stampa; una iniziata prima può continuare. Le decide chi ospita la stampante (${esc(r.ospite)}) o l'amministratore.</p>
    </section>
    ${io.admin ? sezioneSoci() : ""}
    ${spazio ? `<section><h2>Foto, video e file</h2><div class="lista">
      <div class="riga tra"><span>Spazio usato</span><b>${fmtByte(spazio.byte)} in ${spazio.file} file</b></div>
      <div class="riga tra"><span>Libero sul NAS</span><b>${fmtByte(spazio.liberi)}</b></div>
      <div class="riga tra"><span>Limite per file</span><b>${spazio.limite_mb} MB</b></div></div>
      <p class="minimo tenue" style="margin-top:6px">I file stanno in dati/allegati sul NAS: va incluso nel backup del NAS (il backup dell'app copia solo il database).</p></section>` : ""}
    ${io.admin ? `<section id="i-esporta"><h2>Copia dei dati</h2>
      <div class="riga" style="gap:10px;flex-wrap:wrap"><a class="bottone" href="/api/esporta" download>Scarica tutto (database e file)</a><a class="bottone" href="/api/esporta?allegati=false" download>Solo il database</a></div>
      <p class="minimo tenue" style="margin-top:6px">Uno zip con tutti i dati dell'app, da conservare fuori dal NAS. Con molti video può essere grande. Solo per l'amministratore.</p></section>` : ""}
    <section><h2>Aspetto</h2><div class="lista"><div class="riga tra"><span>Layout su questo dispositivo</span><button type="button" id="b-layout">${ICONA_SCHERMO} ${esc(LAYOUT[leggiLayout()])}${leggiLayout() === "auto" ? ` (${layoutAttuale() === "pc" ? "PC" : "telefono"})` : ""}</button></div></div>
      ${io.admin ? `<form class="carta pila" id="f-aspetto" style="margin-top:12px">
        <p class="etichetta-sezione">Per tutti i soci</p>
        <div><label>Immagine di copertina</label>
          <div class="anteprima-copertina" id="as-anteprima"${stileCopertina()}>${aspetto.copertina ? "" : '<span class="minimo">Nessuna immagine: sfondo neutro</span>'}</div>
          <div class="riga" style="gap:10px;margin-top:8px;flex-wrap:wrap"><label class="bottone" for="as-file">${aspetto.copertina ? "Cambia immagine" : "Scegli un'immagine"}</label>
            <input type="file" id="as-file" accept="image/*" hidden>${aspetto.copertina ? '<button type="button" id="as-togli">Togli</button>' : ""}</div>
          <p class="minimo tenue" style="margin-top:6px">Si vede in cima alla Home e nella schermata di ingresso.</p>
          <p class="minimo tenue" id="as-misure"><b>Dimensione ideale:</b> orizzontale, 1920 × 1080 px (16:9), con il soggetto nella parte alta: la Home ne mostra solo una fascia.
            <b>Peso massimo:</b> ${COPERTINA_MAX_MB} MB, JPEG, PNG o WebP. Le immagini più grandi di 1920 px vengono ridotte da sole prima di essere salvate.</p></div>
        <div class="griglia2">
          <div class="campo"><label for="as-marchio">Nome in alto</label><input id="as-marchio" name="marchio" maxlength="24" value="${esc(aspetto.marchio)}" required></div>
          <div class="campo"><label for="as-valuta">Valuta</label><input id="as-valuta" name="valuta" maxlength="4" value="${esc(aspetto.valuta)}" required></div></div>
        <div class="campo"><label for="as-titolo">Titolo</label><input id="as-titolo" name="titolo" maxlength="40" value="${esc(aspetto.titolo)}" required></div>
        <div class="campo"><label for="as-descrizione">Frase nella schermata di ingresso</label><input id="as-descrizione" name="descrizione" maxlength="160" value="${esc(aspetto.descrizione)}"></div>
        <button type="submit">Salva l'aspetto</button></form>` : ""}</section>
    <section><h2>Il tuo account</h2>
      <div class="lista"><div class="riga"><span class="avatar" style="background:${coloreDi(io.nome)};box-shadow:none">${iniziali(io.nome)}</span>
        <div class="flex1"><b>${esc(io.nome)}</b><div class="minimo tenue">${io.admin ? "Amministratore" : "Socio"}</div></div></div>
        <div class="riga tra"><label class="piccolo" for="b-mio-colore" style="margin:0">Il tuo colore</label><input type="color" id="b-mio-colore" value="${coloreDi(io.nome)}"></div></div>
      <form class="carta pila" id="f-come-pagarmi" style="margin-top:10px">
        <div class="campo"><label for="i-come-pagarmi">Come pagarmi</label><input id="i-come-pagarmi" name="come_pagarmi" maxlength="200" placeholder="Es. IBAN IT60…, paypal.me/nome, Satispay 333…" value="${esc((persone.find((p) => p.nome === io.nome) || {}).come_pagarmi || "")}"></div>
        <p class="minimo tenue">Lo vedono gli altri soci quando devono pagarti (Conti → Per pareggiare → Paga). Lascia vuoto per toglierlo.</p>
        <button type="submit">Salva</button></form>
      <div class="riga" style="gap:10px;margin-top:10px"><button type="button" id="b-pw">Cambia password</button><button type="button" id="b-esci">Esci</button></div>
      ${sezioneDispositivi(sessioni)}
    </section>
    <p class="minimo tenue" style="text-align:center">Versione ${esc(versione)} · <a href="#/novita">Novità</a></p>`;

  $("#i-corrente")?.addEventListener("change", (e) => { $("#c-forfait").hidden = e.target.value !== "forfait"; });
  let fonte = co.fonte;
  const aggiornaOrari = () => {
    if (!$("#i-ws")) return;
    $("#o-stimato").textContent = "≈ " + eurOra($("#i-ws").value, $("#i-kwh").value);
    $("#o-misurato").textContent = $("#i-wm").value ? "≈ " + eurOra($("#i-wm").value, $("#i-kwh").value) : "";
  };
  ["#i-ws", "#i-wm", "#i-kwh"].forEach((id) => $(id)?.addEventListener("input", aggiornaOrari));
  aggiornaOrari();
  $("#i-fonte")?.addEventListener("click", (e) => {
    const v = e.target.closest("[data-v]")?.dataset.v; if (!v) return;
    fonte = v; $$("#i-fonte .scelta").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === v)));
  });
  const f = $("#f-regole");
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    const b = $("button[type=submit]", f); b.disabled = true;
    try {
      await api("PUT", "/regole", {
        ospite: fd.get("ospite"), prezzo_kwh: decimale(fd.get("prezzo_kwh"), "Costo corrente"),
        consumo_stimato_w: Number(intero(fd.get("stimato_w"), "Consumo stimato")),
        consumo_misurato_w: fd.get("misurato_w") ? Number(intero(fd.get("misurato_w"), "Consumo misurato")) : null,
        misurato_il: fd.get("misurato_il") || null, fonte_consumo: fonte,
        corrente: fd.get("corrente"), forfait_mensile: fd.get("forfait_mensile") ? decimale(fd.get("forfait_mensile"), "Forfait") : "0", bobine_comuni: fd.get("bobine_comuni"),
        ripartizione_spese: fd.get("ripartizione_spese"), soglia_pareggio: decimale(fd.get("soglia_pareggio"), "Soglia"), valide_dal: fd.get("valide_dal"),
      });
      avviso("Regole salvate"); impostazioni();
    } catch (err) { avviso(err.message, true); } finally { b.disabled = false; }
  };
  const fg = $("#f-gestore");
  if (fg) fg.onsubmit = async (e) => {
    e.preventDefault();
    try { await api("PUT", "/gestore", { nome: new FormData(fg).get("gestore") }); avviso("Gestore salvato"); impostazioni(); }
    catch (err) { avviso(err.message, true); }
  };
  $("#b-orario")?.addEventListener("click", () => dialogoOrario());
  vista.onclick = (e) => {
    const oid = e.target.closest("[data-togli-orario]")?.dataset.togliOrario;
    if (oid) return dialogo("Togliere la fascia?", "", async () => { await api("DELETE", `/orari-vietati/${oid}`); avviso("Fascia tolta"); impostazioni(); }, "Togli");
    if (gestisciSoci(e) || gestisciDispositivi(e) || gestisciPosti(e, pos)) return;
  };
  $("#f-come-pagarmi").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("PUT", `/persone/${encodeURIComponent(io.nome)}`, { come_pagarmi: new FormData(e.target).get("come_pagarmi") || "" }); persone = await api("GET", "/persone"); avviso("Salvato"); }
    catch (err) { avviso(err.message, true); }
  };
  $("#b-mio-colore").onchange = async (e) => {
    try { await api("PUT", `/persone/${encodeURIComponent(io.nome)}`, { colore: e.target.value }); avviso("Colore cambiato"); impostazioni(); }
    catch (err) { avviso(err.message, true); }
  };
  $("#b-layout").onclick = () => dialogoLayout();
  // Aspetto dell'app (amministratore): nome, titolo, frase, valuta e immagine di copertina, per tutti i soci
  const fa = $("#f-aspetto");
  if (fa) {
    const applica = (nuovo, messaggio) => { aspetto = { ...aspetto, ...nuovo }; $$(".marchio-barra").forEach((el) => (el.textContent = aspetto.marchio)); avviso(messaggio); impostazioni(); };
    fa.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(fa);
      try { applica(await api("PUT", "/aspetto", { marchio: fd.get("marchio").trim(), titolo: fd.get("titolo").trim(), descrizione: fd.get("descrizione").trim(), valuta: fd.get("valuta").trim() }), "Aspetto salvato"); }
      catch (err) { avviso(err.message, true); }
    };
    $("#as-file").onchange = async (e) => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      try {
        if (file.size > COPERTINA_MAX_MB * 1024 * 1024) throw new Error(`Immagine troppo pesante (${fmtByte(file.size)}): al massimo ${COPERTINA_MAX_MB} MB`);
        const jpeg = await preparaCopertina(file);
        if (!jpeg) throw new Error("Non riesco a leggere questa immagine: prova con una foto JPEG o PNG");
        applica(await inviaGrezzo("PUT", "/aspetto/copertina", jpeg), "Immagine di copertina cambiata");
      } catch (err) { avviso(err.message, true); }
    };
    $("#as-togli")?.addEventListener("click", () => dialogo("Togliere l'immagine di copertina?", '<p class="piccolo">La Home e la schermata di ingresso tornano allo sfondo neutro, per tutti i soci.</p>',
      async () => { applica(await api("DELETE", "/aspetto/copertina"), "Immagine tolta"); }, "Togli"));
  }
  $("#b-esci").onclick = async () => { await api("POST", "/logout"); io = null; mostraAccesso(); };
  $("#b-pw").onclick = () => dialogo("Cambia password", `
      <div class="campo"><label for="pw-v">Password attuale</label><input id="pw-v" name="vecchia" type="password" autocomplete="current-password" required></div>
      <div class="campo"><label for="pw-n">Nuova password (almeno 10 caratteri)</label><input id="pw-n" name="nuova" type="password" minlength="10" autocomplete="new-password" required></div>`,
    async (fd) => { await api("POST", "/password", { vecchia: fd.get("vecchia"), nuova: fd.get("nuova") }); avviso("Password cambiata"); });
}

// La copertina si riduce sul telefono (lato lungo al massimo 1920 px, JPEG): il server riceve un file leggero.
// Il limite qui sotto vale per il file scelto, prima della riduzione (quello del server, dopo, è 3 MB).
const COPERTINA_MAX_MB = 25;
async function preparaCopertina(file) {
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1920 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
  } catch { return null; }
}

function dialogoOrario() {
  dialogo("Nuovo orario vietato", `
    <div><label>Giorni</label><div class="scelte giorni-settimana" id="ov-giorni">${GIORNI_ISO.map((g, i) => `<button type="button" class="scelta" data-v="${i + 1}" aria-pressed="true">${g}</button>`).join("")}</div></div>
    <div class="griglia2">
      <div class="campo"><label for="ov-dalle">Dalle</label><input id="ov-dalle" name="dalle" type="time" value="23:00" required></div>
      <div class="campo"><label for="ov-alle">Alle</label><input id="ov-alle" name="alle" type="time" value="07:00" required></div></div>
    <p class="minimo tenue">Se "alle" è prima di "dalle", la fascia passa la mezzanotte (es. 23:00–07:00).</p>
    <div><label>Solo per questi materiali <span class="minimo tenue">(nessuno = tutte le stampe)</span></label>
      <div class="riga" style="flex-wrap:wrap;gap:10px;margin-top:6px">${FAMIGLIE.filter((f) => f !== "Altro").map((f) => `<label class="spunta"><input type="checkbox" name="materiali" value="${f}"> ${f}</label>`).join("")}</div></div>
    <div class="campo"><label for="ov-nota">Nota</label><input id="ov-nota" name="nota" maxlength="120" placeholder="Es. si dorme / fumi dell'ABS"></div>`,
    async (fd) => {
      const giorni = $$("#ov-giorni .scelta[aria-pressed=true]").map((b) => b.dataset.v).join("");
      if (!giorni) throw new Error("Scegli almeno un giorno");
      await api("POST", "/orari-vietati", { giorni, dalle: fd.get("dalle"), alle: fd.get("alle"), materiali: fd.getAll("materiali"), nota: fd.get("nota") || null });
      avviso("Fascia aggiunta"); impostazioni();
    }, "Aggiungi");
  $("#ov-giorni").onclick = (e) => { const b = e.target.closest(".scelta"); if (b) b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true")); };
}
