"use strict";
// App Stampante 3D condivisa — schermata di ingresso e creazione dell'accesso.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

let schedaAccesso = "entra";
async function mostraAccesso() {
  boxNote();
  $("#barra").hidden = true; document.body.classList.add("senza-barra");
  // chi arriva da un link d'invito sceglie solo la password; un'app appena installata parte dal primo avvio guidato
  const invito = location.hash.match(/^#\/invito\/([^/?]+)/);
  if (invito) return mostraAccessoConInvito(decodeURIComponent(invito[1]));
  try { if ((await api("GET", "/avvio")).da_configurare) return mostraPrimoAvvio(); } catch { /* il server risponderà al login */ }
  let reg = { nomi_liberi: [], serve_codice: false };
  try { reg = await api("GET", "/registrazione"); } catch { /* il server risponderà al login */ }
  if (!reg.nomi_liberi.length) schedaAccesso = "entra";
  const crea = schedaAccesso === "crea";
  vista.innerHTML = `
    <div class="accesso-eroe"${stileCopertina()}${aspetto.copertina ? ' role="img" aria-label="Immagine di copertina"' : ""}></div>
    <div class="accesso carta" style="display:flex;flex-direction:column;gap:14px">
      <span class="marchio">${esc(aspetto.marchio)}</span>
      <h1>${esc(aspetto.titolo)}</h1>
      <p class="tenue piccolo">${esc(aspetto.descrizione)}</p>
      ${reg.nomi_liberi.length ? `<div class="scelte" style="grid-template-columns:1fr 1fr" id="a-schede">
        <button type="button" class="scelta" data-s="entra" aria-pressed="${!crea}">Entra</button>
        <button type="button" class="scelta" data-s="crea" aria-pressed="${crea}">Crea il tuo accesso</button></div>` : ""}
      <form id="f-accesso" style="display:flex;flex-direction:column;gap:14px">
      ${crea ? `
        <p class="piccolo">Primo accesso? Scegli il tuo nome e imposta la tua password.</p>
        <div class="campo"><label for="a-nome">Chi sei</label><select id="a-nome" name="nome" required>
          ${reg.nomi_liberi.map((n) => `<option>${esc(n)}</option>`).join("")}</select></div>
        <div class="campo"><label for="a-pw">Password (almeno 10 caratteri)</label><input id="a-pw" name="password" type="password" minlength="10" autocomplete="new-password" required></div>
        <div class="campo"><label for="a-pw2">Ripeti la password</label><input id="a-pw2" name="password2" type="password" minlength="10" autocomplete="new-password" required></div>
        ${reg.serve_codice ? `<div class="campo"><label for="a-cod">Codice d'invito</label><input id="a-cod" name="codice" autocomplete="off" required></div>` : ""}
        <button class="primario pieno" type="submit">Crea accesso ed entra</button>`
      : `
        <div class="campo"><label for="a-nome">Nome</label><input id="a-nome" name="nome" autocomplete="username" required></div>
        <div class="campo"><label for="a-pw">Password</label><input id="a-pw" name="password" type="password" autocomplete="current-password" required></div>
        <button class="primario pieno" type="submit">Entra</button>
        ${reg.nomi_liberi.length ? "" : '<p class="minimo tenue">Password dimenticata? Chiedi all\'amministratore di reimpostare il tuo accesso.</p>'}`}
      </form>
    </div>
    <p class="minimo tenue" style="text-align:center">Versione ${esc(versione)}</p>`;
  $("#a-schede")?.addEventListener("click", (e) => {
    const sc = e.target.closest("[data-s]")?.dataset.s; if (sc) { schedaAccesso = sc; mostraAccesso(); }
  });
  $("#f-accesso").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      if (crea) {
        if (fd.get("password") !== fd.get("password2")) return avviso("Le due password non coincidono", true);
        await api("POST", "/registrazione", { nome: fd.get("nome"), password: fd.get("password"), codice: fd.get("codice") || null });
        avviso(`Benvenuto ${fd.get("nome")}!`);
      } else {
        await api("POST", "/login", { nome: fd.get("nome").trim(), password: fd.get("password") });
      }
      io = null; schedaAccesso = "entra"; location.hash = "#/home";
      controllaVersione().then((procedi) => { if (procedi) vai(); });
    } catch (err) { avviso(err.message, true); }
  };
}
