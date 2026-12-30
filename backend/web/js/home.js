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
  const frase = s < 0 ? miei.map((p) => T`Devi ${eur(p.importo)} a ${esc(p.a)}`).join(" · ")
    : s > 0 ? miei.map((p) => T`${esc(p.da)} ti deve ${eur(p.importo)}`).join(" · ") : T`Sei in pari con tutti.`;
  vista.innerHTML = `
    <header class="testata${classeCopertina()}"${stileCopertina()}>
      <div class="avatars">${sociAttivi().map((p) => `<span class="avatar" style="background:${coloreDi(p.nome)}" title="${esc(p.nome)}">${iniziali(p.nome)}</span>`).join("")}</div>
      <a class="ingranaggio" href="#/impostazioni" aria-label="${T`Impostazioni`}">${ICONA_INGRANAGGIO}</a>
      <button type="button" class="pulsante-layout" id="h-layout" aria-label="${T`Cambia visualizzazione: telefono o PC`}">${ICONA_SCHERMO}<span>${layoutAttuale() === "pc" ? "PC" : T`Telefono`}</span></button>
      <span class="marchio">${esc(tr(aspetto.marchio))}</span>
      <p class="saluto">${T`Ciao ${esc(io.nome)}`}</p>
      <h1>${esc(tr(aspetto.titolo))}</h1>
    </header>
    ${d.serve_pareggio ? `<div class="banner">${T`Qualcuno ha superato la soglia: è il momento di pareggiare. <a href="#/conti">Vai ai conti</a>`}</div>` : ""}
    ${d.da_preparare.length ? `<section class="da-preparare">
      <div class="riga tra"><h2>${T`Materiali da preparare`}</h2><span class="minimo tenue">${T`Sei il gestore`}</span></div>
      <div class="lista">${d.da_preparare.map((p) => `
        <div class="riga" style="flex-wrap:wrap"><span class="barretta" style="background:${coloreDi(p.chi)}"></span>
          <div class="flex1" data-pren="${esc(p.id)}" style="cursor:pointer"><div style="font-weight:600;font-size:14px">${esc(p.chi)} · ${fmtData(p.inizio)} ${fmtOra(p.inizio)}</div>
            <div class="minimo">${T`Da caricare: ${p.mancanti.length ? p.mancanti.map((m) => esc(m.nome)).join(", ") : T`verifica la configurazione (cambia prima un'altra stampa)`}`}</div></div>
          <button type="button" class="primario" data-pronto="${esc(p.id)}">${T`Pronto ✓`}</button><button type="button" data-rifiuta="${esc(p.id)}">${T`Rifiuta`}</button></div>`).join("")}</div>
    </section>` : ""}
    ${(d.da_registrare || []).length ? `<section class="da-preparare" id="h-da-registrare">
      <div class="riga tra"><h2>${T`Hai stampato?`}</h2><span class="minimo tenue">${T`Prenotazioni passate senza stampa`}</span></div>
      <div class="lista">${d.da_registrare.map((p) => `
        <div class="riga" style="flex-wrap:wrap"><span class="barretta" style="background:${coloreDi(p.chi)}"></span>
          <div class="flex1"><div style="font-weight:600;font-size:14px">${esc(p.descrizione || T`Stampa`)}</div>
            <div class="minimo tenue">${fmtData(p.inizio)} ${fmtOra(p.inizio)} → ${p.inizio.slice(0, 10) === p.fine.slice(0, 10) ? "" : fmtData(p.fine) + " "}${fmtOra(p.fine)}${p.bozza_id ? ` · ${T`c'è la bozza`}` : ""}</div></div>
          <button type="button" class="primario" data-registra-pren="${esc(p.id)}">${T`Stampata ✓`}</button><button type="button" data-non-stampata="${esc(p.id)}">${T`Non stampata`}</button></div>`).join("")}</div>
    </section>` : ""}
    <section class="cruscotto" id="h-numeri"><div class="riga tra"><h2>${T`La stampante in numeri`}</h2></div><p class="minimo tenue">${T`Caricamento…`}</p></section>
    <div class="colonne">
      <div>
        <div class="carta saldo" style="display:flex;flex-direction:column;gap:10px">
          <p class="etichetta-sezione">${T`Il tuo saldo`}</p>
          <p class="grande ${s < 0 ? "debito" : s > 0 ? "credito" : ""}">${eurSegno(s)}</p>
          <p class="piccolo" style="color:var(--testo2)">${frase}</p>
          <a href="#/conti" class="piccolo">${T`Vedi i conti →`}</a>
        </div>
        <a class="scura" href="https://bambulab.com/${LINGUA}/download" target="_blank" rel="noopener">
          <div><div class="minimo">${T`Stato, telecamera e comandi`}</div><div style="font-weight:600;font-size:16px">${T`Apri Bambu Handy`}</div></div>
          <span class="freccia" aria-hidden="true">↗</span>
        </a>
        ${sezioneStampante(pos)}
        <section>
          <div class="riga tra"><h2>${T`In magazzino`}</h2><a href="#/bobine" class="piccolo">${T`Magazzino`}</a></div>
          ${inMagazzino.length ? `<div class="carta magazzino">${inMagazzino.map((b) => `
            <figure>${rocchetto(b.colore, num(b.grammi_rimasti) / b.grammi, 52)}
              <figcaption><b>${esc(b.dove || b.materiale)}</b><br>${esc(b.nome)}<br><span class="${b.quasi_finita ? "debito" : "tenue"}">${fmtG(Math.round(num(b.grammi_rimasti)))} g${b.spool ? "" : ` · ${T`senza spool`}`}</span></figcaption></figure>`).join("")}</div>`
          : `<div class="carta vuoto">${mag.bobine.length ? T`Tutte le bobine sono in stampante.` : T`Nessuna bobina. <a href="#/bobine">Aggiungine una</a>`}</div>`}
        </section>
        <section>
          <div class="riga tra"><h2>${T`Prossime prenotazioni`}</h2><a href="#/prenota" class="piccolo">${T`Tutte`}</a></div>
          <div class="lista">${d.prossime_prenotazioni.length ? d.prossime_prenotazioni.map(rigaPrenotazione).join("") : `<div class="vuoto">${T`Nessuna prenotazione: stampante libera.`}</div>`}</div>
        </section>
      </div>
      <div>
        ${bozze.length ? `<section>
          <div class="riga tra"><h2>${T`Le mie bozze`}</h2><span class="minimo tenue">${T`Le vedi solo tu`}</span></div>
          <div class="lista">${bozze.map((bz) => `
            <div class="riga"><span class="etichetta bozza">${T`Bozza`}</span>
              <div class="flex1"><div style="font-weight:600">${esc(bz.descrizione || T`Stampa`)}${bz.comune ? ` <span class="etichetta comune">${T`Comune`}</span>` : (bz.soci || []).length ? ` <span class="etichetta">${esc(nomeStampa(bz))}</span>` : ""}</div>
              <div class="minimo tenue">${Object.entries(bz.consumi).map(([k, g]) => `${esc(bz.bobine[k]?.nome || T`bobina eliminata§nome`)} ${fmtG(g)} g`).join(", ") || T`nessuna bobina`}${bz.costo ? ` · ${eur(bz.costo.totale)}` : ""}</div>
              ${(bz.avvisi || []).map((a) => `<div class="minimo debito">${esc(tr(a))}</div>`).join("")}</div>
              <button type="button" class="chip" data-bozza="${esc(bz.id)}">${T`Apri`}</button></div>`).join("")}</div>
        </section>` : ""}
        <section>
          <div class="riga tra"><h2>${T`Ultime stampe`}</h2><a href="#/archivio" class="piccolo">${T`Archivio`}</a></div>
          <div class="lista">${d.ultime_stampe.length ? d.ultime_stampe.map((st) => `
            <div class="riga"><span class="punto" style="background:${coloreStampa(st)}"></span>
              <div class="flex1" data-apri-stampa="${esc(st.id)}" style="cursor:pointer"><div style="font-weight:600">${st.comune ? `<span class="etichetta comune">${T`Comune`}</span> ` : `${esc(nomeStampa(st))} · `}${esc(st.descrizione || T`Stampa`)}</div>
              <div class="minimo ${st.esito === "riuscita" ? "tenue" : "debito"}">${fmtData(st.data)} · ${fmtG(st.grammi)} g · ${ESITI[st.esito]}${lanciataDaAltri(st) ? ` · ${T`lanciata da ${esc(st.chi)}`}` : ""}</div></div>
              <span class="importo">${eur(st.costo)}</span>${bottoneEliminaStampa(st)}</div>`).join("") : `<div class="vuoto">${T`Ancora nessuna stampa registrata.`}</div>`}</div>
        </section>
        <a class="bottone" href="#/impostazioni" style="align-self:center">${ICONA_INGRANAGGIO} ${T`Impostazioni`}</a>
        ${firmaVersione(true)}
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
    if (ns) { api("POST", `/prenotazioni/${encodeURIComponent(ns)}/non-stampata`).then(() => { avviso(T`Segnata come non stampata`); home(); }).catch((err) => avviso(err.message, true)); return; }
    gestisciPrenotazione(e, [...d.prossime_prenotazioni, ...d.da_preparare], home);
  };
  vista.onkeydown = (e) => { if (e.key === "Enter" && e.target.dataset.pren) gestisciPrenotazione(e, [...d.prossime_prenotazioni, ...d.da_preparare], home); };
}

// Una stampa registrata per errore la elimina chi l'ha registrata o l'amministratore:
// i conti si ricalcolano da soli (la stampa resta nel registro).
const puoEliminareStampa = (st) => io.admin || st.creata_da === io.nome;
const bottoneEliminaStampa = (st) => puoEliminareStampa(st)
  ? `<button type="button" class="chip" data-elimina-stampa="${esc(st.id)}" aria-label="${T`Elimina stampa`}">✕</button>` : "";
function gestisciEliminaStampa(e, elenco, poi) {
  const id = e.target.closest("[data-elimina-stampa]")?.dataset.eliminaStampa; if (!id) return false;
  const st = elenco.find((x) => x.id === id) || {};
  dialogo(T`Eliminare la stampa?`, `<p class="piccolo">${T`<b>${esc(nomeStampa(st) || "")} · ${esc(st.descrizione || T`Stampa`)}</b> del ${st.data ? fmtData(st.data) : ""}.
    La stampa sparisce dai conti (filamento e corrente vengono ricalcolati) e i grammi tornano alla bobina. Resta traccia nel registro.`}</p>`,
    async () => { await api("DELETE", `/stampe/${encodeURIComponent(id)}`); avviso(T`Stampa eliminata`); poi(); }, T`Elimina`);
  return true;
}
