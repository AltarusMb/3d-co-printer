"use strict";
// App Stampante 3D condivisa — Impostazioni.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Impostazioni ----------

const VOCI_CORRENTE = { ore: T`In base alle ore di stampa`, forfait: T`Cifra fissa al mese` };
const VOCI_BOBINE = { a_consumo: T`Chi la usa rimborsa a grammi`, parti_uguali: T`L'acquisto si divide subito in parti uguali` };
const VOCI_SPESE = { uso: T`In base alle ore stampate da ciascuno`, uguale: T`In parti uguali` };

async function impostazioni() {
  const [r, pos, spazio, ov, sessioni, elenco] = await Promise.all([api("GET", "/regole"), api("GET", "/posizioni"), api("GET", "/allegati/spazio").catch(() => null),
    api("GET", "/orari-vietati"), api("GET", "/sessioni").catch(() => []), api("GET", "/persone")]);
  gestoreNome = pos.gestore;
  persone = elenco;
  const sel = (nome, voci, attuale) => `<select id="i-${nome}" name="${nome}">${Object.entries(voci).map(([k, t]) => `<option value="${k}" ${k === attuale ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  const watt = Math.round(num(r.consumo_kw) * 1000);
  const co = r.consumo;
  const eurOra = (w, kwh) => (w ? (num(w) / 1000 * num(kwh)).toLocaleString(LOCALE, { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ` ${aspetto.valuta}/ora` : "—");
  vista.innerHTML = `
    <h1>${T`Impostazioni`}</h1>
    <section><h2>${T`Regole dei conti`}</h2>
    ${io.admin ? `
      <form class="carta" id="f-regole" style="display:flex;flex-direction:column;gap:14px">
        <div class="campo"><label for="i-ospite">${T`Chi ospita la stampante`}</label><select id="i-ospite" name="ospite">${sociAttivi(r.ospite).map((p) => `<option ${p.nome === r.ospite ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}</select></div>
        <div class="campo"><label for="i-kwh">${T`Costo corrente ${esc(aspetto.valuta)}/kWh`}</label><input id="i-kwh" name="prezzo_kwh" type="text" min="0" max="5" step="0.001" inputmode="decimal" value="${esc(conVirgola(r.prezzo_kwh))}" required></div>
        <p class="minimo tenue">${T`Il costo totale per kWh della bolletta di chi ospita (energia + oneri + tasse).`}</p>
        <fieldset class="consumo-box">
          <legend>${T`Consumo della stampante`}</legend>
          <div class="griglia2">
            <div class="campo"><label for="i-ws">${T`Stimato (W)`}</label><input id="i-ws" name="stimato_w" type="text" min="1" max="5000" step="1" inputmode="numeric" value="${esc(co.stimato_w)}" required>
              <span class="minimo tenue" id="o-stimato"></span></div>
            <div class="campo"><label for="i-wm">${T`Misurato (W)`}</label><input id="i-wm" name="misurato_w" type="text" min="1" max="5000" step="1" inputmode="numeric" value="${esc(co.misurato_w ?? "")}" placeholder="${T`presa smart`}">
              <span class="minimo tenue" id="o-misurato"></span></div>
          </div>
          <div class="campo"><label for="i-mil">${T`Misurato il`}</label><input id="i-mil" name="misurato_il" type="date" value="${esc(co.misurato_il || "")}"></div>
          <div><label>${T`Nei conti si usa`}</label>
            <div class="scelte" style="grid-template-columns:1fr 1fr" id="i-fonte">
              <button type="button" class="scelta" data-v="stimato" aria-pressed="${co.fonte === "stimato"}">${T`Stimato`}</button>
              <button type="button" class="scelta" data-v="misurato" aria-pressed="${co.fonte === "misurato"}">${T`Misurato`}</button></div></div>
          <p class="minimo tenue">${T`La misura vera si legge su una presa smart (Shelly, Tapo…) durante una stampa normale: conviene la media di
            una stampa intera, compreso il riscaldamento del piatto e della camera.`}</p>
        </fieldset>
        <div class="campo"><label for="i-corrente">${T`Rimborso della corrente`}</label>${sel("corrente", VOCI_CORRENTE, r.corrente)}</div>
        <div class="campo" id="c-forfait" ${r.corrente === "forfait" ? "" : "hidden"}><label for="i-forfait">${T`Forfait mensile totale (${esc(aspetto.valuta)})`}</label><input id="i-forfait" name="forfait_mensile" type="text" min="0" step="0.01" value="${esc(conVirgola(r.forfait_mensile))}"></div>
        <div class="campo"><label for="i-bobine_comuni">${T`Bobine comuni`}</label>${sel("bobine_comuni", VOCI_BOBINE, r.bobine_comuni)}</div>
        <div class="campo"><label for="i-ripartizione_spese">${T`Ricambi e spese comuni`}</label>${sel("ripartizione_spese", VOCI_SPESE, r.ripartizione_spese)}</div>
        <div class="campo"><label for="i-soglia">${T`Soglia per pareggiare (${esc(aspetto.valuta)})`}</label><input id="i-soglia" name="soglia_pareggio" type="text" min="0" step="1" value="${esc(conVirgola(r.soglia_pareggio))}"></div>
        <div class="campo"><label for="i-dal">${T`Valide dal`}</label><input id="i-dal" name="valide_dal" type="date" value="${oggi()}" required></div>
        <p class="minimo tenue">${T`Le stampe e le spese prima di questa data restano calcolate con le regole di allora: cambiare tariffa non riscrive i conti passati.`}</p>
        <button class="primario pieno" type="submit">${T`Salva le regole`}</button>
      </form>` : `
      <div class="lista">
        <div class="riga tra"><span>${T`Chi ospita`}</span><b>${esc(r.ospite)}</b></div>
        <div class="riga tra"><span>${T`Costo corrente`}</span><b>${eur(r.prezzo_kwh)}/kWh</b></div>
        <div class="riga tra"><span>${T`Consumo stimato`}</span><b>${co.stimato_w} W · ${eurOra(co.stimato_w, r.prezzo_kwh)}</b></div>
        <div class="riga tra"><span>${T`Consumo misurato`}</span><b>${co.misurato_w ? `${co.misurato_w} W · ${eurOra(co.misurato_w, r.prezzo_kwh)}` : T`non ancora misurato`}</b></div>
        <div class="riga tra"><span>${T`Nei conti si usa`}</span><b>${co.fonte === "misurato" ? T`il misurato` : T`lo stimato`}</b></div>
        <div class="riga tra"><span>${T`Rimborso corrente`}</span><b>${esc(VOCI_CORRENTE[r.corrente])}</b></div>
        <div class="riga tra"><span>${T`Bobine comuni`}</span><b>${esc(VOCI_BOBINE[r.bobine_comuni])}</b></div>
        <div class="riga tra"><span>${T`Spese comuni`}</span><b>${esc(VOCI_SPESE[r.ripartizione_spese])}</b></div>
        <div class="riga tra"><span>${T`Soglia pareggio`}</span><b>${eur(r.soglia_pareggio)}</b></div>
      </div><p class="minimo tenue" style="margin-top:6px">${T`Le regole le modifica l'amministratore.`}</p>`}
    </section>
    ${r.storico.length > 1 ? `<details class="carta"><summary>${T`Storico delle regole (${r.storico.length})`}</summary>
      <div class="lista" style="margin-top:10px">${r.storico.slice().reverse().map((v) => `
        <div class="piccolo"><b>${v.dal === "2000-01-01" ? T`Dall'inizio` : T`Dal ${fmtData(v.dal)}`}</b>${v.chi ? ` · ${esc(v.chi === "sistema" ? T`sistema` : v.chi)}` : ""}
        <div class="minimo tenue">${eur(v.valori.prezzo_kwh)}/kWh · ${v.consumo?.fonte === "misurato" ? T`${Math.round(num(v.valori.consumo_kw) * 1000)} W misurati` : T`${Math.round(num(v.valori.consumo_kw) * 1000)} W stimati`} · ${T`ospite ${esc(v.valori.ospite)}`} · ${T`soglia ${eur(v.valori.soglia_pareggio)}`}</div></div>`).join("")}</div></details>` : ""}
    <section><h2>${T`Magazzino`}</h2>
      ${io.admin ? `<form class="carta" id="f-gestore" style="display:flex;flex-direction:column;gap:12px">
        <div class="campo"><label for="i-gestore">${T`Gestore della stampante`}</label><select id="i-gestore" name="gestore">${sociAttivi(pos.gestore).map((p) => `<option ${p.nome === pos.gestore ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}</select></div>
        <p class="minimo tenue">${T`Solo il gestore cambia i materiali nelle posizioni della stampante: è chi ha accesso fisico alla stampante.`}</p>
        <button type="submit">${T`Salva il gestore`}</button></form>`
      : `<div class="lista"><div class="riga tra"><span>${T`Gestore della stampante`}</span><b>${esc(pos.gestore)}</b></div></div>
        <p class="minimo tenue" style="margin-top:6px">${T`Solo il gestore cambia i materiali in stampante; lo sceglie l'amministratore.`}</p>`}
      ${sezionePosti(pos)}
    </section>
    <section><h2>${T`Prenotazioni: orari vietati`}</h2>
      <div class="lista">${ov.orari.length ? ov.orari.map((o) => `
        <div class="riga"><span class="campione-vietato ${o.materiali.length ? "parziale" : ""}"></span>
          <div class="flex1"><b>${esc(o.dalle)}–${esc(o.alle)}</b> <span class="piccolo">${o.giorni === "1234567" ? T`tutti i giorni` : [...o.giorni].map((g) => GIORNI_ISO[Number(g) - 1]).join(", ")}</span>
            <div class="minimo tenue">${o.materiali.length ? T`Solo con ${o.materiali.map(esc).join(", ")}` : T`Per tutte le stampe`}${o.nota ? " · " + esc(o.nota) : ""} · ${T`da ${esc(o.creato_da)}`}</div></div>
          ${ov.puo_modificare ? `<button type="button" class="chip" data-togli-orario="${o.id}" aria-label="${T`Togli la fascia ${esc(o.dalle)}–${esc(o.alle)}`}">✕</button>` : ""}</div>`).join("")
        : `<div class="vuoto">${T`Nessun orario vietato: si può iniziare a stampare a qualsiasi ora.`}</div>`}</div>
      ${ov.puo_modificare ? `<button type="button" id="b-orario" style="margin-top:8px">${T`+ Aggiungi fascia`}</button>` : ""}
      <p class="minimo tenue" style="margin-top:6px">${T`Nelle fasce non si può <b>iniziare</b> una stampa; una iniziata prima può continuare. Le decide chi ospita la stampante (${esc(r.ospite)}) o l'amministratore.`}</p>
    </section>
    ${io.admin ? sezioneSoci() : ""}
    ${spazio ? `<section><h2>${T`Foto, video e file`}</h2><div class="lista">
      <div class="riga tra"><span>${T`Spazio usato`}</span><b>${T`${fmtByte(spazio.byte)} in ${spazio.file} file`}</b></div>
      <div class="riga tra"><span>${T`Libero sul NAS`}</span><b>${fmtByte(spazio.liberi)}</b></div>
      <div class="riga tra"><span>${T`Limite per file`}</span><b>${spazio.limite_mb} MB</b></div></div>
      <p class="minimo tenue" style="margin-top:6px">${T`I file stanno in dati/allegati sul NAS: va incluso nel backup del NAS (il backup dell'app copia solo il database).`}</p></section>` : ""}
    ${io.admin ? `<section id="i-esporta"><h2>${T`Copia dei dati`}</h2>
      <div class="riga" style="gap:10px;flex-wrap:wrap"><a class="bottone" href="/api/esporta" download>${T`Scarica tutto (database e file)`}</a><a class="bottone" href="/api/esporta?allegati=false" download>${T`Solo il database`}</a></div>
      <p class="minimo tenue" style="margin-top:6px">${T`Uno zip con tutti i dati dell'app, da conservare fuori dal NAS. Con molti video può essere grande. Solo per l'amministratore.`}</p></section>` : ""}
    <section><h2>${T`Aspetto`}</h2><div class="lista"><div class="riga tra"><span>${T`Layout su questo dispositivo`}</span><button type="button" id="b-layout">${ICONA_SCHERMO} ${esc(LAYOUT[leggiLayout()])}${leggiLayout() === "auto" ? ` (${layoutAttuale() === "pc" ? "PC" : T`telefono`})` : ""}</button></div></div>
      ${io.admin ? `<form class="carta pila" id="f-aspetto" style="margin-top:12px">
        <p class="etichetta-sezione">${T`Per tutti i soci`}</p>
        <div><label>${T`Immagine di copertina`}</label>
          <div class="anteprima-copertina${classeCopertina()}" id="as-anteprima"${stileCopertina()}>${aspetto.copertina ? "" : `<span class="minimo">${T`Nessuna immagine: si vede il logo`}</span>`}</div>
          <div class="riga" style="gap:10px;margin-top:8px;flex-wrap:wrap"><label class="bottone" for="as-file">${aspetto.copertina ? T`Cambia immagine` : T`Scegli un'immagine`}</label>
            <input type="file" id="as-file" accept="image/*" hidden>${aspetto.copertina ? `<button type="button" id="as-togli">${T`Togli`}</button>` : ""}</div>
          <p class="minimo tenue" style="margin-top:6px">${T`Si vede in cima alla Home e nella schermata di ingresso.`}</p>
          <p class="minimo tenue" id="as-misure">${T`<b>Dimensione ideale:</b> orizzontale, 1920 × 1080 px (16:9), con il soggetto nella parte alta: la Home ne mostra solo una fascia.
            <b>Peso massimo:</b> ${COPERTINA_MAX_MB} MB, JPEG, PNG o WebP. Le immagini più grandi di 1920 px vengono ridotte da sole prima di essere salvate.`}</p></div>
        <div class="griglia2">
          <div class="campo"><label for="as-marchio">${T`Nome in alto`}</label><input id="as-marchio" name="marchio" maxlength="24" value="${esc(tr(aspetto.marchio))}" required></div>
          <div class="campo"><label for="as-valuta">${T`Valuta`}</label><input id="as-valuta" name="valuta" maxlength="4" value="${esc(aspetto.valuta)}" required></div></div>
        <div class="campo"><label for="as-titolo">${T`Titolo`}</label><input id="as-titolo" name="titolo" maxlength="40" value="${esc(tr(aspetto.titolo))}" required></div>
        <div class="campo"><label for="as-descrizione">${T`Frase nella schermata di ingresso`}</label><input id="as-descrizione" name="descrizione" maxlength="160" value="${esc(tr(aspetto.descrizione))}"></div>
        <button type="submit">${T`Salva l'aspetto`}</button></form>` : ""}</section>
    <section><h2>${T`Il tuo account`}</h2>
      <div class="lista"><div class="riga"><span class="avatar" style="background:${coloreDi(io.nome)};box-shadow:none">${iniziali(io.nome)}</span>
        <div class="flex1"><b>${esc(io.nome)}</b><div class="minimo tenue">${io.admin ? T`Amministratore` : T`Socio`}</div></div></div>
        <div class="riga tra"><label class="piccolo" for="b-mio-colore" style="margin:0">${T`Il tuo colore`}</label><input type="color" id="b-mio-colore" value="${coloreDi(io.nome)}"></div></div>
      <form class="carta pila" id="f-come-pagarmi" style="margin-top:10px">
        <div class="campo"><label for="i-come-pagarmi">${T`Come pagarmi`}</label><input id="i-come-pagarmi" name="come_pagarmi" maxlength="200" placeholder="${T`Es. IBAN IT60…, paypal.me/nome, Satispay 333…`}" value="${esc((persone.find((p) => p.nome === io.nome) || {}).come_pagarmi || "")}"></div>
        <p class="minimo tenue">${T`Lo vedono gli altri soci quando devono pagarti (Conti → Per pareggiare → Paga). Lascia vuoto per toglierlo.`}</p>
        <button type="submit">${T`Salva`}</button></form>
      <div class="riga" style="gap:10px;margin-top:10px"><button type="button" id="b-pw">${T`Cambia password`}</button><button type="button" id="b-esci">${T`Esci`}</button></div>
      <div class="carta campo" style="margin-top:10px"><label for="i-lingua">${T`Lingua dell'app su questo dispositivo`}</label>${sceltaLingua("i-lingua")}</div>
      ${sezioneDispositivi(sessioni)}
    </section>
    ${firmaVersione(true)}`;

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
        ospite: fd.get("ospite"), prezzo_kwh: decimale(fd.get("prezzo_kwh"), T`Costo corrente`),
        consumo_stimato_w: Number(intero(fd.get("stimato_w"), T`Consumo stimato`)),
        consumo_misurato_w: fd.get("misurato_w") ? Number(intero(fd.get("misurato_w"), T`Consumo misurato`)) : null,
        misurato_il: fd.get("misurato_il") || null, fonte_consumo: fonte,
        corrente: fd.get("corrente"), forfait_mensile: fd.get("forfait_mensile") ? decimale(fd.get("forfait_mensile"), T`Forfait`) : "0", bobine_comuni: fd.get("bobine_comuni"),
        ripartizione_spese: fd.get("ripartizione_spese"), soglia_pareggio: decimale(fd.get("soglia_pareggio"), T`Soglia`), valide_dal: fd.get("valide_dal"),
      });
      avviso(T`Regole salvate`); impostazioni();
    } catch (err) { avviso(err.message, true); } finally { b.disabled = false; }
  };
  const fg = $("#f-gestore");
  if (fg) fg.onsubmit = async (e) => {
    e.preventDefault();
    try { await api("PUT", "/gestore", { nome: new FormData(fg).get("gestore") }); avviso(T`Gestore salvato`); impostazioni(); }
    catch (err) { avviso(err.message, true); }
  };
  $("#b-orario")?.addEventListener("click", () => dialogoOrario());
  vista.onclick = (e) => {
    const oid = e.target.closest("[data-togli-orario]")?.dataset.togliOrario;
    if (oid) return dialogo(T`Togliere la fascia?`, "", async () => { await api("DELETE", `/orari-vietati/${oid}`); avviso(T`Fascia tolta`); impostazioni(); }, T`Togli`);
    if (gestisciSoci(e) || gestisciDispositivi(e) || gestisciPosti(e, pos)) return;
  };
  $("#f-come-pagarmi").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("PUT", `/persone/${encodeURIComponent(io.nome)}`, { come_pagarmi: new FormData(e.target).get("come_pagarmi") || "" }); persone = await api("GET", "/persone"); avviso(T`Salvato`); }
    catch (err) { avviso(err.message, true); }
  };
  $("#b-mio-colore").onchange = async (e) => {
    try { await api("PUT", `/persone/${encodeURIComponent(io.nome)}`, { colore: e.target.value }); avviso(T`Colore cambiato`); impostazioni(); }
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
      try { applica(await api("PUT", "/aspetto", { marchio: fd.get("marchio").trim(), titolo: fd.get("titolo").trim(), descrizione: fd.get("descrizione").trim(), valuta: fd.get("valuta").trim() }), T`Aspetto salvato`); }
      catch (err) { avviso(err.message, true); }
    };
    $("#as-file").onchange = async (e) => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      try {
        if (file.size > COPERTINA_MAX_MB * 1024 * 1024) throw new Error(T`Immagine troppo pesante (${fmtByte(file.size)}): al massimo ${COPERTINA_MAX_MB} MB`);
        const jpeg = await preparaCopertina(file);
        if (!jpeg) throw new Error(T`Non riesco a leggere questa immagine: prova con una foto JPEG o PNG`);
        applica(await inviaGrezzo("PUT", "/aspetto/copertina", jpeg), T`Immagine di copertina cambiata`);
      } catch (err) { avviso(err.message, true); }
    };
    $("#as-togli")?.addEventListener("click", () => dialogo(T`Togliere l'immagine di copertina?`, `<p class="piccolo">${T`La Home e la schermata di ingresso tornano al logo, per tutti i soci.`}</p>`,
      async () => { applica(await api("DELETE", "/aspetto/copertina"), T`Immagine tolta`); }, T`Togli`));
  }
  $("#b-esci").onclick = async () => { await api("POST", "/logout"); io = null; mostraAccesso(); };
  $("#b-pw").onclick = () => dialogo(T`Cambia password`, `
      <div class="campo"><label for="pw-v">${T`Password attuale`}</label><input id="pw-v" name="vecchia" type="password" autocomplete="current-password" required></div>
      <div class="campo"><label for="pw-n">${T`Nuova password (almeno 10 caratteri)`}</label><input id="pw-n" name="nuova" type="password" minlength="10" autocomplete="new-password" required></div>`,
    async (fd) => { await api("POST", "/password", { vecchia: fd.get("vecchia"), nuova: fd.get("nuova") }); avviso(T`Password cambiata`); });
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
  dialogo(T`Nuovo orario vietato`, `
    <div><label>${T`Giorni`}</label><div class="scelte giorni-settimana" id="ov-giorni">${GIORNI_ISO.map((g, i) => `<button type="button" class="scelta" data-v="${i + 1}" aria-pressed="true">${g}</button>`).join("")}</div></div>
    <div class="griglia2">
      <div class="campo"><label for="ov-dalle">${T`Dalle`}</label><input id="ov-dalle" name="dalle" type="time" value="23:00" required></div>
      <div class="campo"><label for="ov-alle">${T`Alle§fascia`}</label><input id="ov-alle" name="alle" type="time" value="07:00" required></div></div>
    <p class="minimo tenue">${T`Se "alle" è prima di "dalle", la fascia passa la mezzanotte (es. 23:00–07:00).`}</p>
    <div><label>${T`Solo per questi materiali`} <span class="minimo tenue">${T`(nessuno = tutte le stampe)`}</span></label>
      <div class="riga" style="flex-wrap:wrap;gap:10px;margin-top:6px">${FAMIGLIE.filter((f) => f !== FAMIGLIA_ALTRO).map((f) => `<label class="spunta"><input type="checkbox" name="materiali" value="${f}"> ${f}</label>`).join("")}</div></div>
    <div class="campo"><label for="ov-nota">${T`Nota`}</label><input id="ov-nota" name="nota" maxlength="120" placeholder="${T`Es. si dorme / fumi dell'ABS`}"></div>`,
    async (fd) => {
      const giorni = $$("#ov-giorni .scelta[aria-pressed=true]").map((b) => b.dataset.v).join("");
      if (!giorni) throw new Error(T`Scegli almeno un giorno`);
      await api("POST", "/orari-vietati", { giorni, dalle: fd.get("dalle"), alle: fd.get("alle"), materiali: fd.getAll("materiali"), nota: fd.get("nota") || null });
      avviso(T`Fascia aggiunta`); impostazioni();
    }, T`Aggiungi`);
  $("#ov-giorni").onclick = (e) => { const b = e.target.closest(".scelta"); if (b) b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true")); };
}
