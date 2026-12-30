"use strict";
// App Stampante 3D condivisa — soci: primo avvio guidato, inviti personali, gestione dei soci, dispositivi collegati.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

const COLORI_SOCI = ["#2F5DA8", "#8A4FBF", "#13838F", "#B4531C", "#1F6F5C", "#A8324A", "#6B7A12", "#5A5F6B"];
const linkInvito = (codice) => `${location.origin}/#/invito/${encodeURIComponent(codice)}`;

// Il link d'invito da mandare a un socio (messaggio, email…): lo apre e sceglie la sua password.
function mostraInvito(nome, codice, premessa = "") {
  const link = linkInvito(codice);
  const f = pannello(T`Invito per ${nome}`, `
    ${premessa ? `<p class="piccolo">${premessa}</p>` : ""}
    <p class="piccolo">${T`Manda questo link a <b>${esc(nome)}</b>: lo apre, sceglie la sua password ed entra. Vale 14 giorni e una volta sola.`}</p>
    <div class="campo"><label for="inv-link">${T`Link d'invito`}</label><input id="inv-link" readonly value="${esc(link)}"></div>
    <button type="button" class="primario" id="inv-copia">${T`Copia il link`}</button>`);
  $("#inv-link", f).onclick = (e) => e.target.select();
  $("#inv-copia", f).onclick = async () => {
    try { await navigator.clipboard.writeText(link); avviso(T`Link copiato`); }
    catch { $("#inv-link", f).select(); avviso(T`Seleziona il link e copialo a mano`, true); }
  };
}

// ---------- chi apre un link d'invito: sceglie solo la password ----------

async function mostraAccessoConInvito(codice) {
  $("#barra").hidden = true; document.body.classList.add("senza-barra");
  const vaiAllIngresso = () => { history.replaceState(null, "", "/#/home"); mostraAccesso(); };
  let nome;
  try { nome = (await api("GET", `/invito/${encodeURIComponent(codice)}`)).nome; }
  catch (err) {
    vista.innerHTML = `<div class="accesso-eroe${classeCopertina()}"${stileCopertina()}></div>
      <div class="accesso carta pila"><div class="riga tra">${immagineMarchio("orizzontale")}<span class="marchio">${esc(tr(aspetto.marchio))}</span></div><h1>${esc(tr(aspetto.titolo))}</h1>
        <p class="debito piccolo" id="inv-errore">${esc(err.message)}</p>
        <button type="button" id="inv-ingresso">${T`Vai alla schermata di ingresso`}</button></div>`;
    $("#inv-ingresso").onclick = vaiAllIngresso;
    return;
  }
  vista.innerHTML = `<div class="accesso-eroe${classeCopertina()}"${stileCopertina()}></div>
    <div class="accesso carta" style="display:flex;flex-direction:column;gap:14px">
      <div class="riga tra">${immagineMarchio("orizzontale")}<span class="marchio">${esc(tr(aspetto.marchio))}</span></div>
      <h1>${T`Ciao ${esc(nome)}`}</h1>
      <p class="tenue piccolo">${T`Sei stato invitato in «${esc(tr(aspetto.titolo))}». Scegli la tua password: la prossima volta entri con il nome <b>${esc(nome)}</b>.`}</p>
      <form id="f-invito" style="display:flex;flex-direction:column;gap:14px">
        <div class="campo"><label for="inv-pw">${T`Password (almeno 10 caratteri)`}</label><input id="inv-pw" name="password" type="password" minlength="10" autocomplete="new-password" required></div>
        <div class="campo"><label for="inv-pw2">${T`Ripeti la password`}</label><input id="inv-pw2" name="password2" type="password" minlength="10" autocomplete="new-password" required></div>
        <button class="primario pieno" type="submit">${T`Crea il mio accesso ed entra`}</button>
      </form></div>
    ${firmaVersione()}
    <p class="lingua-ingresso">${sceltaLingua("a-lingua")}</p>`;
  $("#f-invito").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (fd.get("password") !== fd.get("password2")) return avviso(T`Le due password non coincidono`, true);
    try {
      await api("POST", "/registrazione", { nome, password: fd.get("password"), codice });
      avviso(T`Benvenuto ${nome}!`);
      io = null; history.replaceState(null, "", "/#/home"); vai();
    } catch (err) { avviso(err.message, true); }
  };
}

// ---------- primo avvio guidato: app appena installata, nessun socio nel database ----------

function mostraPrimoAvvio() {
  $("#barra").hidden = true; document.body.classList.add("senza-barra");
  let altri = [{ nome: "", colore: COLORI_SOCI[1] }];
  vista.innerHTML = `
    <div class="accesso carta" style="display:flex;flex-direction:column;gap:14px;margin-top:18px">
      <div class="riga tra">${immagineMarchio("orizzontale")}<span class="marchio">${T`Primo avvio`}</span></div>
      <h1>${T`Crea il tuo gruppo`}</h1>
      <p class="tenue piccolo">${T`L'app è appena stata installata. Chi compila questa pagina diventa l'amministratore; gli altri riceveranno un link d'invito. Tutto si può cambiare dopo, in Impostazioni.`}</p>
      <form id="f-avvio" style="display:flex;flex-direction:column;gap:14px">
        <div class="campo"><label for="av-codice">${T`Codice per il primo avvio`}</label><input id="av-codice" name="codice" autocomplete="off" required>
          <span class="minimo tenue">${T`È scritto nel registro (log) del container, alla riga "Codice per il primo avvio". Serve a evitare che lo faccia qualcun altro.`}</span></div>
        <div class="griglia2">
          <div class="campo"><label for="av-marchio">${T`Nome del gruppo`}</label><input id="av-marchio" name="marchio" maxlength="24" placeholder="${T`Es. Lab di via Roma`}"></div>
          <div class="campo"><label for="av-valuta">${T`Valuta`}</label><input id="av-valuta" name="valuta" maxlength="4" value="€" required></div></div>
        <fieldset class="consumo-box"><legend>${T`Tu (amministratore)`}</legend>
          <div class="griglia2">
            <div class="campo"><label for="av-nome">${T`Il tuo nome`}</label><input id="av-nome" name="nome" maxlength="24" autocomplete="username" required></div>
            <div class="campo"><label for="av-colore">${T`Colore`}</label><input id="av-colore" name="colore" type="color" value="${COLORI_SOCI[0]}"></div></div>
          <div class="campo"><label for="av-pw">${T`Password (almeno 10 caratteri)`}</label><input id="av-pw" name="password" type="password" minlength="10" autocomplete="new-password" required></div>
          <div class="campo"><label for="av-pw2">${T`Ripeti la password`}</label><input id="av-pw2" name="password2" type="password" minlength="10" autocomplete="new-password" required></div>
        </fieldset>
        <fieldset class="consumo-box"><legend>${T`Gli altri soci`}</legend>
          <div class="pila" id="av-altri"></div>
          <button type="button" id="av-aggiungi" style="margin-top:8px">${T`+ Aggiungi socio`}</button>
        </fieldset>
        <div class="campo"><label for="av-ospite">${T`Chi tiene la stampante in casa`}</label><select id="av-ospite" name="ospite"></select>
          <span class="minimo tenue">${T`A lui si rimborsa la corrente delle stampe, ed è lui che cambia i materiali in stampante.`}</span></div>
        <details><summary>${T`Costo della corrente`} <span class="minimo tenue">${T`facoltativo: altrimenti si parte da ${conVirgola("0.30")} /kWh e 350 W`}</span></summary>
          <div class="griglia2" style="margin-top:10px">
            <div class="campo"><label for="av-kwh">${T`Costo per kWh`}</label><input id="av-kwh" name="prezzo_kwh" type="text" inputmode="decimal" placeholder="${conVirgola("0.30")}"></div>
            <div class="campo"><label for="av-w">${T`Consumo medio (W)`}</label><input id="av-w" name="consumo_w" type="text" inputmode="numeric" placeholder="350"></div></div></details>
        <button class="primario pieno" type="submit">${T`Crea il gruppo ed entra`}</button>
      </form></div>
    ${firmaVersione()}
    <p class="lingua-ingresso">${sceltaLingua("a-lingua")}</p>`;
  const disegnaAltri = () => {
    $("#av-altri").innerHTML = altri.map((s, i) => `<div class="riga" style="gap:8px">
      <input class="flex1" data-i="${i}" data-k="nome" maxlength="24" placeholder="${T`Nome del socio`}" aria-label="${T`Nome del socio ${i + 1}`}" value="${esc(s.nome)}" required>
      <input type="color" data-i="${i}" data-k="colore" aria-label="${T`Colore del socio ${i + 1}`}" value="${esc(s.colore)}">
      ${altri.length > 1 ? `<button type="button" data-togli-socio="${i}" aria-label="${T`Togli il socio ${i + 1}`}">✕</button>` : ""}</div>`).join("");
    aggiornaOspite();
  };
  const aggiornaOspite = () => {
    const sel = $("#av-ospite"), prima = sel.value;
    const nomi = [$("#av-nome").value.trim(), ...altri.map((s) => s.nome.trim())].filter(Boolean);
    sel.innerHTML = nomi.map((n) => `<option ${n === prima ? "selected" : ""}>${esc(n)}</option>`).join("");
  };
  disegnaAltri();
  $("#av-nome").oninput = aggiornaOspite;
  $("#av-altri").oninput = (e) => { const i = e.target.dataset.i; if (i !== undefined) { altri[i][e.target.dataset.k] = e.target.value; if (e.target.dataset.k === "nome") aggiornaOspite(); } };
  $("#av-altri").onclick = (e) => { const i = e.target.closest("[data-togli-socio]")?.dataset.togliSocio; if (i !== undefined) { altri.splice(Number(i), 1); disegnaAltri(); } };
  $("#av-aggiungi").onclick = () => { altri.push({ nome: "", colore: COLORI_SOCI[(altri.length + 1) % COLORI_SOCI.length] }); disegnaAltri(); };
  $("#f-avvio").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target), b = $("button[type=submit]", e.target);
    if (fd.get("password") !== fd.get("password2")) return avviso(T`Le due password non coincidono`, true);
    b.disabled = true;
    try {
      const corpo = { codice: fd.get("codice").trim(), marchio: fd.get("marchio").trim() || null, valuta: fd.get("valuta").trim() || null,
        nome: fd.get("nome").trim(), colore: fd.get("colore"), password: fd.get("password"),
        soci: altri.map((s) => ({ nome: s.nome.trim(), colore: s.colore })), ospite: fd.get("ospite") || null,
        prezzo_kwh: fd.get("prezzo_kwh").trim() ? decimale(fd.get("prezzo_kwh"), T`Costo per kWh`) : null,
        consumo_w: fd.get("consumo_w").trim() ? Number(intero(fd.get("consumo_w"), T`Consumo medio`)) : null };
      const r = await api("POST", "/avvio", corpo);
      await caricaAspetto();
      io = null; history.replaceState(null, "", "/#/impostazioni");
      await vai();
      const f = pannello(T`Gruppo creato`, `<p class="piccolo">${T`Benvenuto ${esc(r.nome)}. Manda a ciascuno il suo link: lo apre, sceglie la password ed entra. I link restano in Impostazioni → Soci.`}</p>
        <div class="lista">${r.inviti.map((x) => `<div class="riga"><b class="flex1">${esc(x.nome)}</b><button type="button" class="chip" data-copia-invito="${esc(x.invito)}">${T`Copia il link`}</button></div>`).join("")}</div>`);
      f.onclick = async (ev) => {
        const c = ev.target.closest("[data-copia-invito]")?.dataset.copiaInvito; if (!c) return;
        try { await navigator.clipboard.writeText(linkInvito(c)); avviso(T`Link copiato`); } catch { avviso(T`Copia non riuscita: i link sono in Impostazioni → Soci`, true); }
      };
    } catch (err) { avviso(err.message, true); } finally { b.disabled = false; }
  };
}

// ---------- Impostazioni → Soci (amministratore) ----------

function statoSocio(p) {
  if (p.uscito) return `<span class="debito">${T`Uscito dal gruppo il ${fmtData(p.al)}`}</span> · ${T`i suoi conti restano`}`;
  if (p.al) return `<span class="debito">${T`Esce dal gruppo: ultimo giorno ${fmtData(p.al)}`}</span>`;
  if (p.registrato) return T`Accesso creato` + (p.dal ? ` · ${T`socio dal ${fmtData(p.dal)}`}` : "");
  if (p.invito) return `<span class="debito">${T`Invito da mandare o in attesa`}</span>`;
  if (p.invito_scaduto) return `<span class="debito">${T`Invito scaduto`}</span>`;
  return `<span class="debito">${T`Non ha ancora creato l'accesso`}</span>`;
}

function sezioneSoci() {
  return `<section id="i-soci"><div class="riga tra"><h2>${T`Soci`}</h2><button type="button" id="so-nuovo">${T`+ Aggiungi socio`}</button></div>
    <div class="lista">${persone.map((p) => `
      <div class="riga" style="flex-wrap:wrap" data-socio="${esc(p.nome)}"><span class="avatar" style="background:${coloreDi(p.nome)};box-shadow:none;${p.uscito ? "opacity:.45" : ""}">${iniziali(p.nome)}</span>
        <div class="flex1"><b>${esc(p.nome)}</b>${p.admin ? ` <span class="minimo tenue">· ${T`amministratore`}</span>` : ""}
          <div class="minimo tenue">${statoSocio(p)}</div></div>
        <button type="button" class="chip" data-socio-azioni="${esc(p.nome)}" aria-label="${T`Azioni per ${esc(p.nome)}`}">${T`Gestisci`}</button></div>`).join("")}</div>
    <p class="minimo tenue" style="margin-top:6px">${T`Un socio nuovo divide spese e stampe comuni dal giorno in cui entra: i conti di prima non cambiano. Chi esce non paga più le spese di dopo, ma il suo saldo resta finché non si pareggia.`}</p></section>`;
}

function dialogoNuovoSocio() {
  const usati = new Set(persone.map((p) => p.colore.toLowerCase()));
  const colore = COLORI_SOCI.find((c) => !usati.has(c.toLowerCase())) || COLORI_SOCI[persone.length % COLORI_SOCI.length];
  dialogo(T`Nuovo socio`, `
    <div class="griglia2">
      <div class="campo"><label for="so-nome">${T`Nome`}</label><input id="so-nome" name="nome" maxlength="24" required></div>
      <div class="campo"><label for="so-colore">${T`Colore`}</label><input id="so-colore" name="colore" type="color" value="${colore}"></div></div>
    <div class="campo"><label for="so-dal">${T`Socio dal`}</label><input id="so-dal" name="dal" type="date" value="${oggi()}" required></div>
    <p class="minimo tenue">${T`Da questo giorno <b>compreso</b> divide con gli altri spese comuni e stampe comuni (anche quelle già registrate con questa data). Le bobine "pagate da tutti" comprate prima restano di chi c'era: se le usa, le rimborsa.`}</p>`,
    async (fd) => {
      const r = await api("POST", "/persone", { nome: fd.get("nome").trim(), colore: fd.get("colore"), dal: fd.get("dal") || null });
      persone = await api("GET", "/persone");
      avviso(T`${r.nome} aggiunto`);
      await impostazioni();
      setTimeout(() => mostraInvito(r.nome, r.invito), 50);       // dopo la chiusura di questa finestra
    }, T`Aggiungi`);
}

function azioniSocio(nome) {
  const p = persone.find((x) => x.nome === nome); if (!p) return;
  const mio = p.nome === io.nome;
  const f = pannello(p.nome, `
    <p class="minimo tenue">${statoSocio(p)}</p>
    <div class="riga tra"><label for="so-col" style="margin:0">${T`Colore`}</label><input id="so-col" type="color" value="${coloreValido(p.colore, "#888888")}"></div>
    <div class="pila">
      ${!p.al && !p.registrato ? `<button type="button" class="primario" data-az="invito">${p.invito ? T`Mostra il link d'invito` : T`Crea un nuovo invito`}</button>` : ""}
      ${!p.al && p.registrato && !mio ? `<button type="button" data-az="reimposta">${T`Reimposta l'accesso (password dimenticata)`}</button>` : ""}
      ${!p.al && !mio ? `<button type="button" data-az="admin">${p.admin ? T`Togli il ruolo di amministratore` : T`Rendi amministratore`}</button>` : ""}
      ${!p.al && !mio ? `<button type="button" data-az="esce">${T`Esce dal gruppo…`}</button>` : ""}
      ${p.al ? `<button type="button" data-az="rientra">${p.uscito ? T`Rientra nel gruppo` : T`Annulla l'uscita`}</button>` : ""}
      ${!mio ? `<button type="button" data-az="elimina">${T`Elimina (aggiunto per errore)`}</button>` : ""}
    </div>`);
  const fatto = async (messaggio) => { persone = await api("GET", "/persone"); avviso(messaggio); await impostazioni(); };
  $("#so-col", f).onchange = async (e) => {
    try { await api("PUT", `/persone/${encodeURIComponent(nome)}`, { colore: e.target.value }); persone = await api("GET", "/persone"); avviso(T`Colore cambiato`); impostazioni(); }
    catch (err) { avviso(err.message, true); }
  };
  f.onclick = async (e) => {
    const az = e.target.closest("[data-az]")?.dataset.az; if (!az) return;
    const u = `/persone/${encodeURIComponent(nome)}`;
    try {
      if (az === "invito") {
        const codice = p.invito || (await api("POST", u + "/invito")).invito;
        if (!p.invito) persone = await api("GET", "/persone");
        mostraInvito(nome, codice);
      } else if (az === "reimposta") {
        dialogo(T`Reimpostare l'accesso di ${nome}?`, `<p class="piccolo">${T`${esc(nome)} verrà disconnesso da tutti i dispositivi. Poi gli mandi il link d'invito con cui sceglie una password nuova. Stampe e conti restano.`}</p>`,
          async () => { const r = await api("POST", u + "/reimposta"); await fatto(T`Accesso reimpostato`); setTimeout(() => mostraInvito(nome, r.invito, T`Accesso reimpostato.`), 50); }, T`Reimposta`);
      } else if (az === "admin") {
        await api("PUT", u, { admin: !p.admin }); $("#dialogo").close(); await fatto(p.admin ? T`${nome} non è più amministratore` : T`${nome} è amministratore`);
      } else if (az === "esce") {
        dialogo(T`${nome} esce dal gruppo?`, `<p class="piccolo">${T`Da domani ${esc(nome)} non può più entrare e non divide più spese e stampe comuni. Le sue stampe, le sue bobine e il suo saldo restano: con lui si può ancora pareggiare. Si può annullare con "Rientra nel gruppo".`}</p>
          <div class="campo"><label for="so-giorno">${T`Ultimo giorno da socio`}</label><input id="so-giorno" name="giorno" type="date" value="${oggi()}" max="${oggi()}" required></div>`,
          async (fd) => { await api("POST", u + "/esce", { giorno: fd.get("giorno") || null }); await fatto(T`${nome} è uscito dal gruppo`); }, T`Conferma l'uscita`);
      } else if (az === "rientra") {
        await api("POST", u + "/rientra"); $("#dialogo").close(); await fatto(T`${nome} è di nuovo socio`);
      } else if (az === "elimina") {
        dialogo(T`Eliminare ${nome}?`, `<p class="piccolo">${T`Solo per un socio aggiunto per errore, che non ha stampe, bobine, spese o pagamenti. Sparisce del tutto.`}</p>`,
          async () => { await api("DELETE", u); await fatto(T`${nome} eliminato`); }, T`Elimina`);
      }
    } catch (err) { avviso(err.message, true); }
  };
}

// Clic nella sezione Soci di Impostazioni: true se l'ha gestito.
function gestisciSoci(e) {
  if (e.target.closest("#so-nuovo")) { dialogoNuovoSocio(); return true; }
  const nome = e.target.closest("[data-socio-azioni]")?.dataset.socioAzioni;
  if (nome) { azioniSocio(nome); return true; }
  return false;
}

// ---------- Impostazioni → Il tuo account: dispositivi collegati ----------

function sezioneDispositivi(sessioni) {
  if (!sessioni.length) return "";
  const dispositivo = (d) => { const [b, so] = d.split(" su "); return so ? T`${b} su ${so}` : tr(d); };     // "Chrome su Android"
  const quando = (iso) => (iso ? `${fmtData(iso)} ${fmtOra(iso)}` : "—");
  return `<div id="i-dispositivi" style="margin-top:14px"><p class="etichetta-sezione">${T`Dispositivi collegati`}</p>
    <div class="lista">${sessioni.map((s) => `<div class="riga"><div class="flex1 piccolo"><b>${esc(dispositivo(s.dispositivo))}</b>${s.questa ? ` <span class="etichetta comune">${T`questo`}</span>` : ""}
      <div class="minimo tenue">${s.creata ? T`Entrato ${quando(s.creata)}` + " · " : ""}${T`ultimo uso ${quando(s.ultimo_uso)}`}</div></div>
      ${s.questa ? "" : `<button type="button" class="chip" data-chiudi-sessione="${esc(s.id)}">${T`Esci`}</button>`}</div>`).join("")}</div>
    ${sessioni.length > 1 ? `<button type="button" id="b-esci-altri" style="margin-top:8px">${T`Esci dagli altri dispositivi`}</button>` : ""}
    <p class="minimo tenue" style="margin-top:6px">${T`Sono i telefoni e i computer da cui sei entrato. Se ne vedi uno che non riconosci, esci da lì e cambia la password.`}</p></div>`;
}

function gestisciDispositivi(e) {
  const sid = e.target.closest("[data-chiudi-sessione]")?.dataset.chiudiSessione;
  if (sid) { api("DELETE", `/sessioni/${encodeURIComponent(sid)}`).then(() => { avviso(T`Dispositivo scollegato`); impostazioni(); }).catch((err) => avviso(err.message, true)); return true; }
  if (e.target.closest("#b-esci-altri")) { api("POST", "/sessioni/chiudi-le-altre").then((r) => { avviso(r.chiuse === 1 ? T`Uscito da un altro dispositivo` : T`Uscito da ${r.chiuse} dispositivi`); impostazioni(); }).catch((err) => avviso(err.message, true)); return true; }
  return false;
}
