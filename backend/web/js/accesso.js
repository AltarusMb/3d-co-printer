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
    <div class="accesso-eroe${classeCopertina()}"${stileCopertina()}${aspetto.copertina ? ` role="img" aria-label="${T`Immagine di copertina`}"` : ""}></div>
    <div class="accesso carta" style="display:flex;flex-direction:column;gap:14px">
      <div class="riga tra">${immagineMarchio("orizzontale")}<span class="marchio">${esc(tr(aspetto.marchio))}</span></div>
      <h1>${esc(tr(aspetto.titolo))}</h1>
      <p class="tenue piccolo">${esc(tr(aspetto.descrizione))}</p>
      ${reg.nomi_liberi.length ? `<div class="scelte" style="grid-template-columns:1fr 1fr" id="a-schede">
        <button type="button" class="scelta" data-s="entra" aria-pressed="${!crea}">${T`Entra`}</button>
        <button type="button" class="scelta" data-s="crea" aria-pressed="${crea}">${T`Crea il tuo accesso`}</button></div>` : ""}
      <form id="f-accesso" style="display:flex;flex-direction:column;gap:14px">
      ${crea ? `
        <p class="piccolo">${T`Primo accesso? Scegli il tuo nome e imposta la tua password.`}</p>
        <div class="campo"><label for="a-nome">${T`Chi sei`}</label><select id="a-nome" name="nome" required>
          ${reg.nomi_liberi.map((n) => `<option>${esc(n)}</option>`).join("")}</select></div>
        <div class="campo"><label for="a-pw">${T`Password (almeno 10 caratteri)`}</label><input id="a-pw" name="password" type="password" minlength="10" autocomplete="new-password" required></div>
        <div class="campo"><label for="a-pw2">${T`Ripeti la password`}</label><input id="a-pw2" name="password2" type="password" minlength="10" autocomplete="new-password" required></div>
        ${reg.serve_codice ? `<div class="campo"><label for="a-cod">${T`Codice d'invito`}</label><input id="a-cod" name="codice" autocomplete="off" required></div>` : ""}
        <button class="primario pieno" type="submit">${T`Crea accesso ed entra`}</button>`
      : `
        <div class="campo"><label for="a-nome">${T`Nome`}</label><input id="a-nome" name="nome" autocomplete="username" required></div>
        <div class="campo"><label for="a-pw">${T`Password`}</label><input id="a-pw" name="password" type="password" autocomplete="current-password" required></div>
        <button class="primario pieno" type="submit">${T`Entra`}</button>
        ${reg.nomi_liberi.length ? "" : `<p class="minimo tenue">${T`Password dimenticata? Chiedi all'amministratore di reimpostare il tuo accesso.`}</p>`}`}
      </form>
    </div>
    ${firmaVersione()}
    <p class="lingua-ingresso">${sceltaLingua("a-lingua")}</p>`;
  $("#a-schede")?.addEventListener("click", (e) => {
    const sc = e.target.closest("[data-s]")?.dataset.s; if (sc) { schedaAccesso = sc; mostraAccesso(); }
  });
  $("#f-accesso").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      if (crea) {
        if (fd.get("password") !== fd.get("password2")) return avviso(T`Le due password non coincidono`, true);
        await api("POST", "/registrazione", { nome: fd.get("nome"), password: fd.get("password"), codice: fd.get("codice") || null });
        avviso(T`Benvenuto ${fd.get("nome")}!`);
      } else {
        await api("POST", "/login", { nome: fd.get("nome").trim(), password: fd.get("password") });
      }
      io = null; schedaAccesso = "entra"; location.hash = "#/home";
      controllaVersione().then((procedi) => { if (procedi) vai(); });
    } catch (err) { avviso(err.message, true); }
  };
}
