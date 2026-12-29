"use strict";
// App Stampante 3D condivisa — Home.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Home ----------

async function home() {
  const [d, mag, pos] = await Promise.all([api("GET", "/riepilogo"), api("GET", "/bobine"), api("GET", "/posizioni")]);
  const bozze = d.mie_bozze ? await api("GET", "/bozze") : [];
  elencoBobine = mag.bobine; gestoreNome = pos.gestore;
  const inMagazzino = mag.bobine.filter((b) => !b.slot).slice(0, 8);
  const s = num(d.mio_saldo);
  const miei = d.pareggio.filter((p) => p.da === io.nome || p.a === io.nome);
  const frase = s < 0 ? miei.map((p) => `Devi ${eur(p.importo)} a ${esc(p.a)}`).join(" · ")
    : s > 0 ? miei.map((p) => `${esc(p.da)} ti deve ${eur(p.importo)}`).join(" · ") : "Sei in pari con tutti.";
  vista.innerHTML = `
    <header class="testata"${stileCopertina()}>
      <div class="avatars">${sociAttivi().map((p) => `<span class="avatar" style="background:${coloreDi(p.nome)}" title="${esc(p.nome)}">${iniziali(p.nome)}</span>`).join("")}</div>
      <a class="ingranaggio" href="#/impostazioni" aria-label="Impostazioni">${ICONA_INGRANAGGIO}</a>
      <button type="button" class="pulsante-layout" id="h-layout" aria-label="Cambia visualizzazione: telefono o PC">${ICONA_SCHERMO}<span>${layoutAttuale() === "pc" ? "PC" : "Telefono"}</span></button>
      <span class="marchio">${esc(aspetto.marchio)}</span>
      <p class="saluto">Ciao ${esc(io.nome)}</p>
      <h1>${esc(aspetto.titolo)}</h1>
    </header>
    ${d.serve_pareggio ? `<div class="banner">Qualcuno ha superato la soglia: è il momento di pareggiare. <a href="#/conti">Vai ai conti</a></div>` : ""}
    ${d.da_preparare.length ? `<section class="da-preparare">
      <div class="riga tra"><h2>Materiali da preparare</h2><span class="minimo tenue">Sei il gestore</span></div>
      <div class="lista">${d.da_preparare.map((p) => `
        <div class="riga" style="flex-wrap:wrap"><span class="barretta" style="background:${coloreDi(p.chi)}"></span>
          <div class="flex1" data-pren="${esc(p.id)}" style="cursor:pointer"><div style="font-weight:600;font-size:14px">${esc(p.chi)} · ${fmtData(p.inizio)} ${fmtOra(p.inizio)}</div>
            <div class="minimo">Da caricare: ${p.mancanti.length ? p.mancanti.map((m) => esc(m.nome)).join(", ") : "verifica la configurazione (cambia prima un'altra stampa)"}</div></div>
          <button type="button" class="primario" data-pronto="${esc(p.id)}">Pronto ✓</button><button type="button" data-rifiuta="${esc(p.id)}">Rifiuta</button></div>`).join("")}</div>
    </section>` : ""}
    ${(d.da_registrare || []).length ? `<section class="da-preparare" id="h-da-registrare">
      <div class="riga tra"><h2>Hai stampato?</h2><span class="minimo tenue">Prenotazioni passate senza stampa</span></div>
      <div class="lista">${d.da_registrare.map((p) => `
        <div class="riga" style="flex-wrap:wrap"><span class="barretta" style="background:${coloreDi(p.chi)}"></span>
          <div class="flex1"><div style="font-weight:600;font-size:14px">${esc(p.descrizione || "Stampa")}</div>
            <div class="minimo tenue">${fmtData(p.inizio)} ${fmtOra(p.inizio)} → ${p.inizio.slice(0, 10) === p.fine.slice(0, 10) ? "" : fmtData(p.fine) + " "}${fmtOra(p.fine)}${p.bozza_id ? " · c'è la bozza" : ""}</div></div>
          <button type="button" class="primario" data-registra-pren="${esc(p.id)}">Stampata ✓</button><button type="button" data-non-stampata="${esc(p.id)}">Non stampata</button></div>`).join("")}</div>
    </section>` : ""}
    <section class="cruscotto" id="h-numeri"><div class="riga tra"><h2>La stampante in numeri</h2></div><p class="minimo tenue">Caricamento…</p></section>
    <div class="colonne">
      <div>
        <div class="carta saldo" style="display:flex;flex-direction:column;gap:10px">
          <p class="etichetta-sezione">Il tuo saldo</p>
          <p class="grande ${s < 0 ? "debito" : s > 0 ? "credito" : ""}">${eurSegno(s)}</p>
          <p class="piccolo" style="color:var(--testo2)">${frase}</p>
          <a href="#/conti" class="piccolo">Vedi i conti →</a>
        </div>
        <a class="scura" href="https://bambulab.com/it/download" target="_blank" rel="noopener">
          <div><div class="minimo">Stato, telecamera e comandi</div><div style="font-weight:600;font-size:16px">Apri Bambu Handy</div></div>
          <span class="freccia" aria-hidden="true">↗</span>
        </a>
        ${sezioneStampante(pos)}
        <section>
          <div class="riga tra"><h2>In magazzino</h2><a href="#/bobine" class="piccolo">Magazzino</a></div>
          ${inMagazzino.length ? `<div class="carta magazzino">${inMagazzino.map((b) => `
            <figure>${rocchetto(b.colore, num(b.grammi_rimasti) / b.grammi, 52)}
              <figcaption><b>${esc(b.dove || b.materiale)}</b><br>${esc(b.nome)}<br><span class="${b.quasi_finita ? "debito" : "tenue"}">${fmtG(Math.round(num(b.grammi_rimasti)))} g${b.spool ? "" : " · senza spool"}</span></figcaption></figure>`).join("")}</div>`
          : `<div class="carta vuoto">${mag.bobine.length ? "Tutte le bobine sono in stampante." : 'Nessuna bobina. <a href="#/bobine">Aggiungine una</a>'}</div>`}
        </section>
        <section>
          <div class="riga tra"><h2>Prossime prenotazioni</h2><a href="#/prenota" class="piccolo">Tutte</a></div>
          <div class="lista">${d.prossime_prenotazioni.length ? d.prossime_prenotazioni.map(rigaPrenotazione).join("") : '<div class="vuoto">Nessuna prenotazione: stampante libera.</div>'}</div>
        </section>
      </div>
      <div>
        ${bozze.length ? `<section>
          <div class="riga tra"><h2>Le mie bozze</h2><span class="minimo tenue">Le vedi solo tu</span></div>
          <div class="lista">${bozze.map((bz) => `
            <div class="riga"><span class="etichetta bozza">Bozza</span>
              <div class="flex1"><div style="font-weight:600">${esc(bz.descrizione || "Stampa")}${bz.comune ? ' <span class="etichetta comune">Comune</span>' : (bz.soci || []).length ? ` <span class="etichetta">${esc(nomeStampa(bz))}</span>` : ""}</div>
              <div class="minimo tenue">${Object.entries(bz.consumi).map(([k, g]) => `${esc(bz.bobine[k]?.nome || "bobina eliminata")} ${fmtG(g)} g`).join(", ") || "nessuna bobina"}${bz.costo ? ` · ${eur(bz.costo.totale)}` : ""}</div>
              ${(bz.avvisi || []).map((a) => `<div class="minimo debito">${esc(a)}</div>`).join("")}</div>
              <button type="button" class="chip" data-bozza="${esc(bz.id)}">Apri</button></div>`).join("")}</div>
        </section>` : ""}
        <section>
          <div class="riga tra"><h2>Ultime stampe</h2><a href="#/archivio" class="piccolo">Archivio</a></div>
          <div class="lista">${d.ultime_stampe.length ? d.ultime_stampe.map((st) => `
            <div class="riga"><span class="punto" style="background:${coloreStampa(st)}"></span>
              <div class="flex1" data-apri-stampa="${esc(st.id)}" style="cursor:pointer"><div style="font-weight:600">${st.comune ? '<span class="etichetta comune">Comune</span> ' : `${esc(nomeStampa(st))} · `}${esc(st.descrizione || "Stampa")}</div>
              <div class="minimo ${st.esito === "riuscita" ? "tenue" : "debito"}">${fmtData(st.data)} · ${fmtG(st.grammi)} g · ${ESITI[st.esito]}${lanciataDaAltri(st) ? ` · lanciata da ${esc(st.chi)}` : ""}</div></div>
              <span class="importo">${eur(st.costo)}</span>${bottoneEliminaStampa(st)}</div>`).join("") : '<div class="vuoto">Ancora nessuna stampa registrata.</div>'}</div>
        </section>
        <a class="bottone" href="#/impostazioni" style="align-self:center">${ICONA_INGRANAGGIO} Impostazioni</a>
        <p class="minimo tenue" style="text-align:center">Versione ${esc(versione)} · <a href="#/novita">Novità</a></p>
      </div>
    </div>`;
  collegaSlot(pos, home);
  cruscottoHome();
  $("#h-layout").onclick = () => dialogoLayout();
  vista.onclick = (e) => {
    if (gestisciEliminaStampa(e, d.ultime_stampe, home)) return;
    const bz = e.target.closest("[data-bozza]")?.dataset.bozza; if (bz) return apriBozza(bz);
    const sa = e.target.closest("[data-apri-stampa]")?.dataset.apriStampa; if (sa) { location.hash = `#/stampa/${encodeURIComponent(sa)}`; return; }
    const rp = e.target.closest("[data-registra-pren]")?.dataset.registraPren;
    if (rp) { const p = d.da_registrare.find((x) => x.id === rp); if (p?.bozza_id) return apriBozza(p.bozza_id); apriDaPrenotazione(p); return; }
    const ns = e.target.closest("[data-non-stampata]")?.dataset.nonStampata;
    if (ns) { api("POST", `/prenotazioni/${encodeURIComponent(ns)}/non-stampata`).then(() => { avviso("Segnata come non stampata"); home(); }).catch((err) => avviso(err.message, true)); return; }
    gestisciPrenotazione(e, [...d.prossime_prenotazioni, ...d.da_preparare], home);
  };
  vista.onkeydown = (e) => { if (e.key === "Enter" && e.target.dataset.pren) gestisciPrenotazione(e, [...d.prossime_prenotazioni, ...d.da_preparare], home); };
}

// Una stampa registrata per errore la elimina chi l'ha registrata o l'amministratore:
// i conti si ricalcolano da soli (la stampa resta nel registro).
const puoEliminareStampa = (st) => io.admin || st.creata_da === io.nome;
const bottoneEliminaStampa = (st) => puoEliminareStampa(st)
  ? `<button type="button" class="chip" data-elimina-stampa="${esc(st.id)}" aria-label="Elimina stampa">✕</button>` : "";
function gestisciEliminaStampa(e, elenco, poi) {
  const id = e.target.closest("[data-elimina-stampa]")?.dataset.eliminaStampa; if (!id) return false;
  const st = elenco.find((x) => x.id === id) || {};
  dialogo("Eliminare la stampa?", `<p class="piccolo"><b>${esc(nomeStampa(st) || "")} · ${esc(st.descrizione || "Stampa")}</b> del ${st.data ? fmtData(st.data) : ""}.
    La stampa sparisce dai conti (filamento e corrente vengono ricalcolati) e i grammi tornano alla bobina. Resta traccia nel registro.</p>`,
    async () => { await api("DELETE", `/stampe/${encodeURIComponent(id)}`); avviso("Stampa eliminata"); poi(); }, "Elimina");
  return true;
}
