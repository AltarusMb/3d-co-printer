"use strict";
// App Stampante 3D condivisa — Magazzino: bobine, spool, posizioni in stampante.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Magazzino: bobine (materiali) e spool ----------
// Regole e scelte: Specifiche/Decisioni_Magazzino_0.6.md

const FAMIGLIA_ALTRO = T`Altro`;      // entra nel nome della bobina ("Altro Verde"), quindi si salva nella lingua di chi la crea
const FAMIGLIE = ["PLA", "PETG", "ABS", "ASA", "TPU", "PA", "PC", FAMIGLIA_ALTRO];
const VARIANTI = ["Basic", "Matte", "Silk", "CF", "HF", "Translucent", "Galaxy", "Marble"];
const MARCHE = ["Bambu Lab", "Sunlu", "eSun", "Polymaker", "Elegoo", "Prusament", "Geeetech"];
const DOVE = [T`Scaffale`, T`Box asciutto`, T`Cassetto`];
const ASCIUGATURA = { pronto: T`Pronto`, da_asciugare: T`Da asciugare`, non_verificato: T`Non verificato` };
const COMPAT = { si: T`Sì`, no: T`No`, da_verificare: T`Da verificare` };
const COSTRUZIONE = { plastica: T`Plastica`, cartone: T`Cartone`, altro: T`Altro` };
const DATALIST = `
  <datalist id="l-marche">${MARCHE.map((m) => `<option value="${esc(m)}">`).join("")}</datalist>
  <datalist id="l-varianti">${VARIANTI.map((m) => `<option value="${esc(m)}">`).join("")}</datalist>
  <datalist id="l-dove">${DOVE.map((m) => `<option value="${esc(m)}">`).join("")}</datalist>`;

let schedaMag = "materiali";
let filtroBobine = "tutte";
let filtroChi = "";          // "" = comprate da chiunque
let elencoBobine = [];
let elencoSpool = [];
let gestoreNome = "";
const sonoGestore = () => io && io.nome === gestoreNome;

// --- posizioni della stampante: quelle configurate in Impostazioni (0.11.0), nel loro ordine ---

function casellaSlot(p, gestore) {
  const b = p.materiale;
  return `<figure class="slot ${b ? "" : "libero"}" ${gestore ? `data-slot="${esc(p.slot)}" role="button" tabindex="0" aria-label="${T`Cambia ${esc(p.slot)}`}"` : ""}>
    ${b ? rocchetto(b.colore, num(b.grammi_rimasti) / b.grammi, 52) : '<span class="slot-vuoto" aria-hidden="true"></span>'}
    <figcaption><b>${esc(tr(p.slot))}</b><br>${b ? `${esc(b.nome)}<br><span class="${b.quasi_finita ? "debito" : "tenue"}">${fmtG(Math.round(num(b.grammi_rimasti)))} g</span>` : `<span class="tenue">${T`Vuoto`}</span>`}</figcaption></figure>`;
}

// 1.2.0: le posizioni montate divise per gruppo (AMS 1, AMS 2, Esterno…), nell'ordine delle posizioni
function gruppiDi(posti) {
  const g = [];
  for (const p of posti) {
    const nome = p.gruppo || "";
    const ultimo = g[g.length - 1];
    if (ultimo && ultimo.nome === nome) ultimo.posti.push(p); else g.push({ nome, posti: [p] });
  }
  return g;
}

function sezioneStampante(pos) {
  const gruppi = gruppiDi(pos.slot);
  const conNomi = gruppi.some((g) => g.nome);
  return `<section><div class="riga tra"><h2>${T`In stampante`}</h2>
      <span class="minimo tenue">${pos.sono_gestore ? T`Tocca uno slot per cambiarlo` : T`Li cambia ${esc(pos.gestore)}`}</span></div>
    <div class="carta pila gruppi-slot">${gruppi.map((g) => `<div class="gruppo-slot">${conNomi ? `<p class="etichetta-sezione">${esc(g.nome ? tr(g.nome) : T`Altre`)}</p>` : ""}
      <div class="slot-griglia">${g.posti.map((p) => casellaSlot(p, pos.sono_gestore)).join("")}</div></div>`).join("")}</div></section>`;
}

// clic (o Invio) su uno slot: solo il gestore li vede attivi; il server controlla comunque
function collegaSlot(pos, poi) {
  const apri = (e) => {
    const s = e.target.closest("[data-slot]")?.dataset.slot;
    if (!s || (e.type === "keydown" && e.key !== "Enter")) return false;
    dialogoSlot(s, pos, poi); return true;
  };
  $$("[data-slot]").forEach((el) => { el.onclick = apri; el.onkeydown = apri; });
}

function dialogoSlot(slot, pos, poi) {
  const posto = pos.slot.find((p) => p.slot === slot);
  const attuale = posto.materiale;
  const caricabili = elencoBobine.filter((b) => b.caricabile && (!attuale || b.id !== attuale.id));
  const senzaSpool = elencoBobine.filter((b) => b.stato === "attivo" && !b.spool).length;
  dialogo(slot, `
    <p class="piccolo">${attuale ? `${T`Ora c'è <b>${esc(attuale.nome)}</b> (${esc(attuale.marca || "")}).`}` : T`Ora è vuoto.`}</p>
    <div class="campo"><label for="sl-mat">${T`Cosa c'è adesso in ${esc(slot)}`}</label><select id="sl-mat" name="materiale_id">
      ${attuale ? `<option value="${esc(attuale.id)}" selected>${T`Lascia ${esc(attuale.nome)}`}</option><option value="">${T`Vuoto (torna in magazzino con il suo spool)`}</option>` : `<option value="">${T`Vuoto`}</option>`}
      ${caricabili.map((b) => `<option value="${esc(b.id)}">${esc(b.nome)} · ${esc(b.marca || "")} · ${fmtG(Math.round(num(b.grammi_rimasti)))} g${b.slot ? ` · ${T`ora in ${esc(b.slot)}`}` : ""}</option>`).join("")}
    </select></div>
    ${senzaSpool ? `<p class="minimo tenue">${senzaSpool === 1 ? T`Una ricarica senza spool non compare: prima va montata su uno spool (Magazzino → Associa spool).` : T`${senzaSpool} ricariche senza spool non compaiono: prima vanno montate su uno spool (Magazzino → Associa spool).`}</p>` : ""}
    <p class="minimo tenue">${T`Conferma solo dopo aver cambiato davvero il materiale nella stampante.`}</p>`,
    async (fd) => {
      const mid = fd.get("materiale_id") || null;
      if (attuale && mid === attuale.id) return;
      try {
        await api("PUT", `/posizioni/${encodeURIComponent(posto.id)}`, { materiale_id: mid });
        avviso(mid ? T`${slot} aggiornato` : T`${slot} svuotato`); poi();
      } catch (err) {
        if (err.status !== 409 || !/Vuoi sostituirlo/.test(err.originale)) throw err;
        // slot occupato: serve la conferma esplicita (la finestra si riapre dopo la chiusura di questa)
        setTimeout(() => dialogo(T`Sostituire in ${slot}?`, `<p class="piccolo">${esc(err.message)}</p>`, async () => {
          const r = await api("PUT", `/posizioni/${encodeURIComponent(posto.id)}`, { materiale_id: mid, sostituisci: true });
          avviso(T`${slot} aggiornato · ${r.tornata_in_magazzino} in magazzino`); poi();
        }, T`Conferma`), 0);
      }
    }, T`Conferma`);
}

// --- Impostazioni → Posizioni della stampante (gestore e amministratore) ---

function sezionePosti(pos) {
  if (!pos.puo_configurare) return "";
  const tutte = pos.tutte || pos.slot;
  const montate = tutte.filter((p) => p.montato).length;
  const gruppi = gruppiDi(tutte);
  const riga = (p, i) => `<div class="riga ${p.montato ? "" : "smontata"}"><div class="flex1"><b>${esc(tr(p.slot))}</b>
        <div class="minimo tenue">${p.montato ? (p.materiale ? esc(p.materiale.nome) : T`Vuota`) : T`Smontata`}</div></div>
      <button type="button" class="chip" data-posto-su="${esc(p.id)}" aria-label="${T`Sposta ${esc(p.slot)} in su`}" ${i === 0 ? "disabled" : ""}>↑</button>
      <button type="button" class="chip" data-posto-giu="${esc(p.id)}" aria-label="${T`Sposta ${esc(p.slot)} in giù`}" ${i === tutte.length - 1 ? "disabled" : ""}>↓</button>
      <button type="button" class="chip" data-posto-nome="${esc(p.id)}">${T`Modifica`}</button>
      <button type="button" class="chip" data-posto-montato="${esc(p.id)}" data-v="${p.montato ? "0" : "1"}" ${p.montato && montate === 1 ? "disabled" : ""}>${p.montato ? T`Smonta` : T`Rimonta`}</button>
      ${p.materiale || !p.montato || montate === 1 ? "" : `<button type="button" class="chip" data-posto-togli="${esc(p.id)}">${T`Togli`}</button>`}</div>`;
  let i = 0;
  return `<div id="i-posti" style="margin-top:14px"><p class="etichetta-sezione">${T`Posizioni della stampante`}</p>
    ${gruppi.map((g) => {
      const tutteSmontate = g.posti.every((p) => !p.montato);
      return `<div class="gruppo-posti">${g.nome ? `<div class="riga tra" style="margin:10px 0 4px"><b class="piccolo">${esc(tr(g.nome))}</b>
        <button type="button" class="chip" data-gruppo-montato="${esc(g.nome)}" data-v="${tutteSmontate ? "1" : "0"}">${tutteSmontate ? T`Rimonta ${esc(tr(g.nome))}` : T`Smonta ${esc(tr(g.nome))}`}</button></div>` : ""}
      <div class="lista">${g.posti.map((p) => riga(p, i++)).join("")}</div></div>`;
    }).join("")}
    <div class="riga" style="gap:8px;margin-top:8px;flex-wrap:wrap"><button type="button" id="b-posto-ams">${T`+ Aggiungi AMS`}</button><button type="button" id="b-posto-nuovo">${T`+ Aggiungi posizione`}</button></div>
    <p class="minimo tenue" style="margin-top:6px">${T`I posti dove si mettono le bobine nella stampante, divisi per gruppo (AMS 1 = A1–A4, AMS 2 = B1–B4, Esterno). Una posizione <b>smontata</b> (es. il supporto esterno, che con il Filament Track Switch non si usa) sparisce dal Magazzino e si rimonta com'era. Cosa c'è dentro lo cambia il gestore dal Magazzino.`}</p></div>`;
}

function dialogoNomePosto(titolo, posto, salva) {
  const gruppi = [...new Set(((pos_ultime || {}).tutte || []).map((p) => p.gruppo).filter(Boolean))];
  dialogo(titolo, `<div class="campo"><label for="po-nome">${T`Nome`}</label><input id="po-nome" name="nome" maxlength="20" value="${esc(posto?.slot || "")}" required></div>
    <div class="campo"><label for="po-gruppo">${T`Gruppo`}</label><input id="po-gruppo" name="gruppo" maxlength="20" list="l-gruppi" placeholder="${T`Es. AMS 2, Esterno`}" value="${esc(posto?.gruppo || "")}">
      <datalist id="l-gruppi">${gruppi.map((g) => `<option value="${esc(g)}">`).join("")}</datalist></div>`,
    async (fd) => { await salva((fd.get("nome") || "").trim(), (fd.get("gruppo") || "").trim()); impostazioni(); }, T`Salva`);
}
let pos_ultime = null;

// Clic nella sezione Posizioni di Impostazioni: true se l'ha gestito.
function gestisciPosti(e, pos) {
  pos_ultime = pos;
  const d = e.target.closest("[data-posto-su],[data-posto-giu],[data-posto-nome],[data-posto-togli],[data-posto-montato],[data-gruppo-montato],#b-posto-nuovo,#b-posto-ams");
  if (!d) return false;
  const tutte = pos.tutte || pos.slot;
  const posto = (id) => tutte.find((p) => p.id === id);
  const nomeDi = (id) => posto(id)?.slot || "";
  const fai = async (promessa, messaggio) => { try { await promessa; avviso(messaggio); impostazioni(); } catch (err) { avviso(err.message, true); } };
  // smontare con dentro una bobina chiede conferma (il server lo dice con un 409)
  const monta = async (url, corpo, messaggio) => {
    try { await api("POST", url, corpo); avviso(messaggio); impostazioni(); }
    catch (err) {
      if (err.status !== 409 || !/Confermi/.test(err.message)) return avviso(err.message, true);
      setTimeout(() => dialogo(T`Smontare?`, `<p class="piccolo">${esc(err.message)}</p>`,
        async () => { await api("POST", url, { ...corpo, conferma: true }); avviso(messaggio); impostazioni(); }, T`Smonta`), 0);
    }
  };
  if (d.id === "b-posto-nuovo") dialogoNomePosto(T`Nuova posizione`, null, async (nome, gruppo) => { await api("POST", "/posti", { nome, gruppo: gruppo || null }); avviso(T`${nome} aggiunta`); });
  else if (d.id === "b-posto-ams") dialogo(T`Aggiungere un AMS?`, `<p class="piccolo">${T`Crea un gruppo nuovo con quattro posizioni (B1–B4 per il secondo AMS), prima del supporto esterno. Si possono rinominare dopo.`}</p>`,
    async () => { const r = await api("POST", "/posti/ams"); avviso(T`${r.gruppo} aggiunto: ${r.posizioni.join(", ")}`); impostazioni(); }, T`Aggiungi`);
  else if (d.dataset.postoSu) fai(api("POST", `/posti/${d.dataset.postoSu}/sposta`, { verso: "su" }), T`Ordine cambiato`);
  else if (d.dataset.postoGiu) fai(api("POST", `/posti/${d.dataset.postoGiu}/sposta`, { verso: "giu" }), T`Ordine cambiato`);
  else if (d.dataset.postoNome) { const id = d.dataset.postoNome; dialogoNomePosto(T`Modifica ${nomeDi(id)}`, posto(id), async (nome, gruppo) => { await api("PUT", `/posti/${id}`, { nome, gruppo }); avviso(T`Posizione salvata`); }); }
  else if (d.dataset.postoMontato) monta(`/posti/${d.dataset.postoMontato}/montato`, { montato: d.dataset.v === "1" }, d.dataset.v === "1" ? T`${nomeDi(d.dataset.postoMontato)} rimontata` : T`${nomeDi(d.dataset.postoMontato)} smontata`);
  else if (d.dataset.gruppoMontato) monta("/gruppi/montato", { gruppo: d.dataset.gruppoMontato, montato: d.dataset.v === "1" }, d.dataset.v === "1" ? T`${d.dataset.gruppoMontato} rimontato` : T`${d.dataset.gruppoMontato} smontato`);
  else if (d.dataset.postoTogli) { const id = d.dataset.postoTogli; dialogo(T`Togliere ${nomeDi(id)}?`, `<p class="piccolo">${T`La posizione sparisce per sempre (per toglierla solo per un po' usa "Smonta"). Si può sempre aggiungerne una nuova.`}</p>`,
    async () => { await api("DELETE", `/posti/${id}`); avviso(T`Posizione tolta`); impostazioni(); }, T`Togli`); }
  return true;
}

// --- schermata Magazzino ---

async function bobine() {
  const [d, sp, pos] = await Promise.all([api("GET", "/bobine?archiviate=true"), api("GET", "/spool"), api("GET", "/posizioni")]);
  elencoBobine = d.bobine; elencoSpool = sp.spool; gestoreNome = pos.gestore;
  const attive = d.bobine.filter((b) => b.stato === "attivo");
  const elenco = d.bobine.filter((b) => (!filtroChi || (filtroChi === "Tutti" ? b.societa : !b.societa && b.pagata_da === filtroChi)) && (filtroBobine === "esaurite" ? b.stato !== "attivo" : b.stato === "attivo" && (filtroBobine === "tutte"
    || (filtroBobine === "magazzino" && !b.slot) || (filtroBobine === "comuni" && b.comune) || (filtroBobine === "mie" && !b.comune && b.pagata_da === io.nome))));
  const totaleChi = elenco.reduce((s, b) => s + num(b.prezzo), 0);
  const k = sp.contatori;
  const materiali = schedaMag === "materiali", nomeFiltro = filtroChi === "Tutti" ? T`Tutti` : esc(filtroChi);
  vista.innerHTML = `
    <div class="riga tra"><h1>${T`Magazzino`}</h1><button type="button" class="primario" id="b-nuova">${materiali ? T`+ Bobina` : T`+ Spool`}</button></div>
    ${sezioneStampante(pos)}
    <div class="scelte" style="grid-template-columns:1fr 1fr" id="m-schede">
      <button type="button" class="scelta" data-s="materiali" aria-pressed="${materiali}">${T`Bobine (${attive.length})`}</button>
      <button type="button" class="scelta" data-s="spool" aria-pressed="${!materiali}">${T`Spool (${k.totali})`}</button></div>
    ${materiali ? `
      <div class="riga" id="b-filtri" style="flex-wrap:wrap;gap:6px">${[["tutte", T`Tutte`], ["magazzino", T`In magazzino`], ["comuni", T`Comuni§bobine`], ["mie", T`Mie`], ["esaurite", T`Esaurite`]].map(([f, t]) =>
        `<button type="button" class="scelta chip" data-f="${f}" aria-pressed="${f === filtroBobine}">${t}</button>`).join("")}</div>
      <div class="campo"><label for="b-chi">${T`Comprate da`}</label><select id="b-chi">
        <option value="">${T`Chiunque`}</option>${persone.map((p) => `<option ${p.nome === filtroChi ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}
        <option value="Tutti" ${filtroChi === "Tutti" ? "selected" : ""}>${T`Tutti (società)`}</option></select></div>
      ${filtroChi ? `<div class="carta piccolo">${(elenco.length === 1 ? T`${nomeFiltro}: ${elenco.length} bobina in questo elenco, pagata <b>${eur(totaleChi)}</b>.` : T`${nomeFiltro}: ${elenco.length} bobine in questo elenco, pagate <b>${eur(totaleChi)}</b>.`) + " " + T`Dettaglio in <a href="#/conti">Conti → Chi ha comprato cosa</a>.`}</div>`
        : `<div class="carta piccolo">${T`Valore del filamento comune in magazzino: <b>${eur(d.valore_magazzino_comune)}</b>`}</div>`}
      ${elenco.length ? `<div class="bobine">${elenco.map(cartaBobina).join("")}</div>` : `<div class="carta vuoto">${T`Nessuna bobina qui.`}</div>`}`
    : `
      <div class="carta contatori">
        <div><span class="grande">${k.totali}</span><span class="minimo tenue">${T`totali`}</span></div>
        <div><span class="grande">${k.occupati}</span><span class="minimo tenue">${T`occupati`}</span></div>
        <div><span class="grande credito">${k.disponibili}</span><span class="minimo tenue">${T`disponibili`}</span></div></div>
      ${k.dismessi ? `<p class="minimo tenue">${k.dismessi === 1 ? T`Più ${k.dismessi} dismesso (non più utilizzabile).` : T`Più ${k.dismessi} dismessi (non più utilizzabili).`}</p>` : ""}
      <div class="lista">${elencoSpool.length ? elencoSpool.map(cartaSpool).join("") : `<div class="vuoto">${T`Nessuno spool. Aggiungine uno o crealo insieme a una bobina.`}</div>`}</div>`}`;

  collegaSlot(pos, bobine);
  $("#m-schede").onclick = (e) => { const s = e.target.closest("[data-s]")?.dataset.s; if (s) { schedaMag = s; bobine(); } };
  $("#b-filtri")?.addEventListener("click", (e) => { const f = e.target.closest("[data-f]")?.dataset.f; if (f) { filtroBobine = f; bobine(); } });
  $("#b-chi")?.addEventListener("change", (e) => { filtroChi = e.target.value; bobine(); });
  $("#b-nuova").onclick = () => (materiali ? dialogoBobina() : dialogoSpool());   // senza argomenti (non passare l'evento del clic)
  vista.onclick = async (e) => {
    const t = e.target.closest("button"); if (!t || !t.dataset) return;
    const b = elencoBobine.find((x) => x.id === (t.dataset.modifica || t.dataset.associa || t.dataset.esaurita || t.dataset.ripristina || t.dataset.elimina || t.dataset.correzione));
    const s = elencoSpool.find((x) => x.id === (t.dataset.modSpool || t.dataset.dismetti || t.dataset.ripSpool || t.dataset.eliminaSpool));
    try {
      if (t.dataset.modifica) dialogoBobina(b);
      else if (t.dataset.associa) dialogoAssocia(b);
      else if (t.dataset.esaurita) dialogoEsaurita(b);
      else if (t.dataset.ripristina) { await api("POST", `/bobine/${encodeURIComponent(b.id)}/ripristina`); avviso(T`Bobina di nuovo disponibile`); bobine(); }
      else if (t.dataset.elimina) dialogo(T`Eliminare ${b.nome}?`, b.usata
        ? `<p class="piccolo">${T`È stata usata in almeno una stampa: per non sbagliare i conti si elimina solo dopo aver eliminato quelle stampe (Conti → Stampe registrate). Se invece è solo finita, usa <b>Esaurita</b>.`}</p>`
        : `<p class="piccolo">${T`Non è mai stata usata in una stampa: viene cancellata del tutto. Non si può annullare.` + (b.spool ? ` ${T`Il suo spool torna disponibile.`}` : "") + (b.slot ? ` ${T`Viene tolta anche da <b>${esc(b.slot)}</b>.`}` : "")}</p>`,
        async () => { await api("DELETE", `/bobine/${encodeURIComponent(b.id)}`); avviso(T`Bobina eliminata`); bobine(); }, b.usata ? T`Prova a eliminare` : T`Elimina`);
      else if (t.dataset.eliminaSpool) dialogo(T`Eliminare lo spool?`, `<p class="piccolo">${T`${esc(s.marca)}${s.modello ? " " + esc(s.modello) : ""} viene cancellato del tutto (per uno spool inserito per errore). Se è solo rovinato, meglio <b>Dismetti</b>. Non si può annullare.`}</p>`,
        async () => { await api("DELETE", `/spool/${encodeURIComponent(s.id)}`); avviso(T`Spool eliminato`); bobine(); }, T`Elimina`);
      else if (t.dataset.correzione) dialogo(T`Correggere lo spool di ${b.nome}?`, `
        <p class="piccolo">${T`Correzione amministrativa: scioglie il legame tra la bobina e lo spool ${esc(b.spool.marca)} (per esempio se è stato associato per errore). Resta nel registro.`}</p>
        <div class="campo"><label for="co-motivo">${T`Motivo`}</label><input id="co-motivo" name="motivo" minlength="3" maxlength="200" required></div>`,
        async (fd) => { await api("POST", `/bobine/${encodeURIComponent(b.id)}/correzione`, { motivo: fd.get("motivo") }); avviso(T`Associazione sciolta`); bobine(); }, T`Correggi`);
      else if (t.dataset.modSpool) dialogoSpool(s);
      else if (t.dataset.dismetti) dialogo(T`Dismettere lo spool?`, `<p class="piccolo">${T`${esc(s.marca)}${s.modello ? " " + esc(s.modello) : ""} non verrà più proposto per nuove bobine. Si può ripristinare.`}</p>`,
        async () => { await api("POST", `/spool/${encodeURIComponent(s.id)}/dismetti`); avviso(T`Spool dismesso`); bobine(); }, T`Dismetti`);
      else if (t.dataset.ripSpool) { await api("POST", `/spool/${encodeURIComponent(s.id)}/ripristina`); avviso(T`Spool di nuovo utilizzabile`); bobine(); }
    } catch (err) { avviso(err.message, true); }
  };
}

function cartaBobina(b) {
  const mia = b.pagata_da === io.nome || io.admin;
  const puoEsaurire = mia || sonoGestore();
  const attiva = b.stato === "attivo";
  return `<div class="carta bobina">
    <div class="riga" style="align-items:flex-start">${rocchetto(b.colore, num(b.grammi_rimasti) / b.grammi, 64)}
      <div class="flex1"><div class="nome">${esc(b.nome)}</div>
        <div class="minimo tenue">${esc(b.marca || "")}${b.originale_bambu ? ` <span class="etichetta bambu">${T`Originale Bambu`}</span>` : ""}</div>
        <div class="minimo tenue">${(b.societa ? T`Comune · pagata da tutti` : (b.comune ? T`Comune§bobina` : T`Di ${esc(b.pagata_da)}`) + " · " + T`comprata da ${esc(b.pagata_da)}`) + ` · ${eur(b.prezzo_kg)}/kg`}</div>
        <div class="minimo">${b.spool ? T`Su spool ${esc(b.spool.marca)}${b.spool.modello ? " " + esc(b.spool.modello) : ""}` : `<span class="debito">${T`Ricarica senza spool`}</span>`}
          ${T`· asciugatura: ${esc(ASCIUGATURA[b.stato_asciugatura] || "—")}`}</div>
        ${b.dove && !b.slot ? `<div class="minimo tenue">${T`In magazzino: ${esc(b.dove)}`}</div>` : ""}
        ${b.note ? `<div class="minimo tenue">${esc(b.note)}</div>` : ""}</div>
      ${b.slot ? `<span class="etichetta ams">${esc(b.slot)}</span>` : attiva ? "" : `<span class="etichetta">${T`Esaurita`}</span>`}</div>
    <div class="riga tra" style="flex-wrap:wrap;gap:8px">
      <span class="piccolo"><b class="importo" style="font-size:18px">${fmtG(Math.round(num(b.grammi_rimasti)))} g</b> <span class="tenue">${T`di ${b.grammi}§totale`}</span>${b.quasi_finita && attiva ? ` · <b class="debito">${T`quasi finita`}</b>` : ""}</span>
      <span class="riga" style="gap:6px;flex-wrap:wrap">
        ${attiva ? `<button type="button" class="chip" data-modifica="${esc(b.id)}">${T`Modifica`}</button>
          ${!b.spool ? `<button type="button" class="chip" data-associa="${esc(b.id)}">${T`Associa spool`}</button>` : ""}
          ${puoEsaurire ? `<button type="button" class="chip" data-esaurita="${esc(b.id)}">${T`Esaurita`}</button>` : ""}`
        : puoEsaurire ? `<button type="button" class="chip" data-ripristina="${esc(b.id)}">${T`Ripristina`}</button>` : ""}
        ${io.admin || (!b.usata && mia && !b.slot) ? `<button type="button" class="chip" data-elimina="${esc(b.id)}">${T`Elimina`}</button>` : ""}
        ${io.admin && attiva && b.spool && !b.slot ? `<button type="button" class="chip" data-correzione="${esc(b.id)}">${T`Correggi spool`}</button>` : ""}
      </span></div></div>`;
}

function cartaSpool(s) {
  const mio = io.admin || (s.proprietario ? s.proprietario === io.nome : s.creato_da === io.nome);
  const puoDismettere = mio || sonoGestore();
  const stato = { occupato: T`Occupato`, libero: T`Libero`, dismesso: T`Dismesso` }[s.stato];
  return `<div class="riga" style="flex-wrap:wrap">
    <span class="etichetta ${s.stato === "occupato" ? "ams" : s.stato === "libero" ? "libero" : ""}">${stato}</span>
    <div class="flex1"><b>${esc(s.marca)}${s.modello ? " " + esc(s.modello) : ""}</b>
      <div class="minimo tenue">${s.materiale ? T`Con ${esc(s.materiale.nome)}` : s.stato === "libero" ? T`Disponibile` : T`Non più utilizzabile`}
        · ${s.riutilizzabile ? T`riutilizzabile` : T`non riutilizzabile`}${s.materiale_costruttivo ? " · " + esc(COSTRUZIONE[s.materiale_costruttivo]) : ""}
        · AMS: ${esc(COMPAT[s.compatibilita_ams])} · ${s.comune ? T`comune§bobina` : T`di ${esc(s.proprietario)}`}</div>
      ${s.note ? `<div class="minimo tenue">${esc(s.note)}</div>` : ""}</div>
    <span class="riga" style="gap:6px">
      ${mio ? `<button type="button" class="chip" data-mod-spool="${esc(s.id)}">${T`Modifica`}</button>` : ""}
      ${puoDismettere && s.stato === "libero" ? `<button type="button" class="chip" data-dismetti="${esc(s.id)}">${T`Dismetti`}</button>` : ""}
      ${puoDismettere && s.stato === "dismesso" ? `<button type="button" class="chip" data-rip-spool="${esc(s.id)}">${T`Ripristina`}</button>` : ""}
      ${io.admin && s.stato !== "occupato" ? `<button type="button" class="chip" data-elimina-spool="${esc(s.id)}">${T`Elimina`}</button>` : ""}</span></div>`;
}

// --- campi dello spool, usati in T`Nuovo spool`, in "Nuova bobina → Nuovo" e in "Associa spool" ---

function campiSpool(p, s = null) {
  const proprietario = s ? (s.comune ? "comune" : s.proprietario) : io.nome;
  const opz = (voci, attuale) => Object.entries(voci).map(([k, t]) => `<option value="${k}" ${k === attuale ? "selected" : ""}>${esc(t)}</option>`).join("");
  return `
    <div class="griglia2">
      <div class="campo"><label for="${p}-marca">${T`Marca spool`}</label><input id="${p}-marca" name="${p}_marca" list="l-marche" maxlength="40" value="${esc(s?.marca ?? "Bambu Lab")}"></div>
      <div class="campo"><label for="${p}-mod">${T`Modello`}</label><input id="${p}-mod" name="${p}_modello" maxlength="40" value="${esc(s?.modello ?? "")}" placeholder="${T`facoltativo`}"></div></div>
    <div class="griglia2">
      <div class="campo"><label for="${p}-riu">${T`Riutilizzabile`}</label><select id="${p}-riu" name="${p}_riutilizzabile">
        <option value="1" ${!s || s.riutilizzabile ? "selected" : ""}>${T`Sì`}</option><option value="0" ${s && !s.riutilizzabile ? "selected" : ""}>${T`No (si butta)`}</option></select></div>
      <div class="campo"><label for="${p}-cos">${T`Fatto di`}</label><select id="${p}-cos" name="${p}_materiale_costruttivo">
        <option value="">—</option>${opz(COSTRUZIONE, s?.materiale_costruttivo)}</select></div></div>
    <div class="griglia2">
      <div class="campo"><label for="${p}-ams">${T`Va nell'AMS`}</label><select id="${p}-ams" name="${p}_compatibilita_ams">${opz(COMPAT, s?.compatibilita_ams ?? "da_verificare")}</select></div>
      <div class="campo"><label for="${p}-prop">${T`Di chi è`}</label><select id="${p}-prop" name="${p}_proprietario">
        ${sociAttivi(proprietario).map((x) => `<option ${x.nome === proprietario ? "selected" : ""}>${esc(x.nome)}</option>`).join("")}
        <option value="comune" ${proprietario === "comune" ? "selected" : ""}>${T`Comune§bobina`}</option></select></div></div>`;
}

function spoolDaForm(fd, p) {
  const marca = (fd.get(`${p}_marca`) || "").trim();
  if (!marca) throw new Error(T`Marca dello spool: scrivila (es. Bambu Lab)`);
  return { marca, modello: (fd.get(`${p}_modello`) || "").trim() || null, riutilizzabile: fd.get(`${p}_riutilizzabile`) !== "0",
    materiale_costruttivo: fd.get(`${p}_materiale_costruttivo`) || null, compatibilita_ams: fd.get(`${p}_compatibilita_ams`),
    proprietario: fd.get(`${p}_proprietario`) || null };
}

// pulsanti "Nessuno / Esistente / Nuovo": mostra la parte giusta del modulo
function sceltaSpool(gruppo, iniziale, parti) {
  let modo = iniziale;
  const mostra = () => {
    $$(`#${gruppo} .scelta`).forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.v === modo)));
    for (const [k, id] of Object.entries(parti)) { const el = $(id); if (el) el.hidden = k !== modo; }
  };
  $(`#${gruppo}`).onclick = (e) => { const v = e.target.closest(".scelta:not(:disabled)")?.dataset.v; if (v) { modo = v; mostra(); } };
  mostra();
  return () => modo;
}

const opzioniSpoolLiberi = (liberi) => liberi.map((s) => `<option value="${esc(s.id)}">${esc(s.marca)}${s.modello ? " " + esc(s.modello) : ""} · ${s.comune ? T`comune§bobina` : T`di ${esc(s.proprietario)}`}${s.riutilizzabile ? "" : ` · ${T`non riutilizzabile`}`}</option>`).join("");

function dialogoBobina(b = null) {
  const mia = !b || b.pagata_da === io.nome || io.admin;   // i campi che toccano i conti
  const blocco = mia ? "" : "disabled";
  const v = (k, alt = "") => esc(b ? b[k] ?? alt : alt);
  const famiglie = [...FAMIGLIE];
  if (b && !famiglie.includes(b.materiale)) famiglie.push(b.materiale);
  const liberi = elencoSpool.filter((s) => s.stato === "libero");
  dialogo(b ? T`Modifica ${b.nome}` : T`Nuova bobina`, `${DATALIST}
    <div class="griglia2">
      <div class="campo"><label for="bo-mat">${T`Famiglia`}</label><select id="bo-mat" name="materiale" ${blocco}>${famiglie.map((m) => `<option value="${esc(m)}" ${b && b.materiale === m ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></div>
      <div class="campo"><label for="bo-var">${T`Variante`}</label><input id="bo-var" name="variante" list="l-varianti" maxlength="30" value="${v("variante")}" placeholder="${T`Basic, Matte…`}"></div></div>
    <div class="griglia2">
      <div class="campo"><label for="bo-colnome">${T`Colore`}</label><input id="bo-colnome" name="colore_nome" maxlength="30" value="${v("colore_nome")}" placeholder="${T`Es. Nero`}" required></div>
      <div class="campo"><label for="bo-col">${T`Tinta`}</label><input id="bo-col" name="colore" type="color" value="${coloreValido(b?.colore, "#1E1F22")}"></div></div>
    <div class="campo"><label for="bo-marca">${T`Marca`}</label><input id="bo-marca" name="marca" list="l-marche" maxlength="40" value="${v("marca", "Bambu Lab")}" required></div>
    <label class="spunta"><input type="checkbox" id="bo-bambu" name="originale_bambu" ${(b ? b.originale_bambu : true) ? "checked" : ""}> ${T`Originale Bambu Lab`}</label>
    <p class="minimo tenue" style="margin-top:-8px">${T`Solo un'indicazione: non garantisce il riconoscimento automatico nell'AMS.`}</p>
    ${b && !mia ? `<p class="minimo tenue">${T`Famiglia, prezzo, grammi e proprietà li può cambiare solo ${esc(b.pagata_da)} (o l'amministratore).`}</p>` : ""}
    <div class="griglia2">
      <div class="campo"><label for="bo-prezzo">${T`Prezzo pagato (${esc(aspetto.valuta)})`}</label><input id="bo-prezzo" name="prezzo" type="text" inputmode="decimal" value="${esc(conVirgola(b?.prezzo ?? ""))}" ${blocco} required></div>
      <div class="campo"><label for="bo-g">${T`Grammi netti`}</label><input id="bo-g" name="grammi" type="text" inputmode="numeric" value="${v("grammi", 1000)}" ${blocco} required></div></div>
    <div class="griglia2">
      <div class="campo"><label for="bo-chi">${T`Comprata da`}</label><select id="bo-chi" name="pagata_da" ${blocco}>${sociAttivi(b?.pagata_da).map((p) => `<option ${!b?.societa && p.nome === (b ? b.pagata_da : io.nome) ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}
        <option value="Tutti" ${b?.societa ? "selected" : ""}>${T`Tutti (società, in parti uguali)`}</option></select></div>
      <div class="campo"><label for="bo-tipo">${T`Tipo`}</label><select id="bo-tipo" name="comune" ${blocco}>
        <option value="1" ${!b || b.comune ? "selected" : ""}>${T`Comune§bobina`}</option><option value="0" ${b && !b.comune ? "selected" : ""}>${T`Personale`}</option></select></div></div>
    <p class="minimo tenue" id="bo-tutti-nota" ${b?.societa ? "" : "hidden"}>${T`Pagata da tutti: chi la usa per una stampa sua paga il filamento a grammi, ${divisoTraGliAltri()}. In una stampa comune non si deve niente.`}</p>
    <div class="griglia2">
      <div class="campo"><label for="bo-asc">${T`Asciugatura`}</label><select id="bo-asc" name="stato_asciugatura">${Object.entries(ASCIUGATURA).map(([k, t]) =>
        `<option value="${k}" ${k === (b?.stato_asciugatura ?? "non_verificato") ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="campo"><label for="bo-ultasc">${T`Asciugata il`}</label><input id="bo-ultasc" name="ultima_asciugatura" type="date" value="${v("ultima_asciugatura")}"></div></div>
    <div class="campo"><label for="bo-dove">${T`Dove in magazzino`}</label><input id="bo-dove" name="dove" list="l-dove" maxlength="40" value="${v("dove")}" placeholder="${T`Es. Box asciutto`}"></div>
    <details ${b && (b.sku || b.note) ? "open" : ""}><summary>${T`Altri dati`}</summary>
      <div class="campo" style="margin-top:10px"><label for="bo-sku">${T`Codice prodotto (SKU)`}</label><input id="bo-sku" name="sku" maxlength="40" value="${v("sku")}"></div>
      <div class="campo" style="margin-top:10px"><label for="bo-data">${T`Data di acquisto`}</label><input id="bo-data" name="data_acquisto" type="date" value="${v("data_acquisto", oggi())}" ${blocco}></div>
      <div class="campo" style="margin-top:10px"><label for="bo-note">${T`Note`}</label><textarea id="bo-note" name="note" maxlength="300" rows="2">${v("note")}</textarea></div></details>
    ${b ? "" : `<fieldset class="consumo-box"><legend>${T`Spool`}</legend>
      <div class="scelte" id="bo-spool-modo">
        <button type="button" class="scelta" data-v="nessuno">${T`Nessuno`}</button>
        <button type="button" class="scelta" data-v="esistente" ${liberi.length ? "" : "disabled"}>${T`Esistente`}</button>
        <button type="button" class="scelta" data-v="nuovo">${T`Nuovo`}</button></div>
      <p class="minimo tenue" id="bo-spool-nessuno">${T`Ricarica senza spool: resta in magazzino e non si può caricare in stampante finché non la monti su uno spool.`}</p>
      <div id="bo-spool-esistente" class="campo"><label for="bo-spool-id">${T`Spool libero`}</label><select id="bo-spool-id" name="spool_id">${opzioniSpoolLiberi(liberi)}</select></div>
      <div id="bo-spool-nuovo" class="pila">${campiSpool("ns")}</div></fieldset>`}`,
    async (fd) => {
      const testo = (k) => (fd.get(k) || "").trim() || null;
      const corpo = { variante: testo("variante"), colore_nome: testo("colore_nome"), colore: fd.get("colore"), marca: testo("marca"),
        originale_bambu: fd.get("originale_bambu") === "on", stato_asciugatura: fd.get("stato_asciugatura"),
        ultima_asciugatura: fd.get("ultima_asciugatura") || null, dove: testo("dove"), sku: testo("sku"), note: testo("note") };
      if (!corpo.colore_nome) throw new Error(T`Colore: scrivi il nome del colore (es. Nero)`);
      if (!corpo.marca) throw new Error(T`Marca: scrivi la marca del filamento`);
      if (mia) Object.assign(corpo, { materiale: fd.get("materiale"), prezzo: decimale(fd.get("prezzo"), T`Prezzo`),
        grammi: Number(intero(fd.get("grammi"), T`Grammi`)), pagata_da: fd.get("pagata_da"), comune: fd.get("pagata_da") === "Tutti" || fd.get("comune") === "1",
        data_acquisto: fd.get("data_acquisto") || null });
      if (b) { await api("PUT", `/bobine/${encodeURIComponent(b.id)}`, corpo); avviso(T`Bobina aggiornata`); }
      else {
        const modo = modoSpool();
        corpo.spool = modo === "esistente" ? { modo, spool_id: fd.get("spool_id") } : modo === "nuovo" ? { modo, nuovo: spoolDaForm(fd, "ns") } : { modo };
        await api("POST", "/bobine", corpo);
        avviso(modo === "nuovo" ? T`Bobina e spool aggiunti` : T`Bobina aggiunta`);
      }
      bobine();
    }, b ? T`Salva` : T`Aggiungi`);
  const modoSpool = b ? null : sceltaSpool("bo-spool-modo", "nessuno",
    { nessuno: "#bo-spool-nessuno", esistente: "#bo-spool-esistente", nuovo: "#bo-spool-nuovo" });
  // "Pagata da tutti": è per forza una bobina comune
  const tutti = () => {
    const si = $("#bo-chi").value === "Tutti";
    $("#bo-tutti-nota").hidden = !si;
    if (si) $("#bo-tipo").value = "1";
    if (!$("#bo-chi").disabled) $("#bo-tipo").disabled = si;
  };
  $("#bo-chi").addEventListener("change", tutti); tutti();
}

function dialogoAssocia(b) {
  const liberi = elencoSpool.filter((s) => s.stato === "libero");
  dialogo(T`Spool per ${b.nome}`, `${DATALIST}
    <div class="scelte" style="grid-template-columns:1fr 1fr" id="as-modo">
      <button type="button" class="scelta" data-v="esistente" ${liberi.length ? "" : "disabled"}>${T`Spool libero`}</button>
      <button type="button" class="scelta" data-v="nuovo">${T`Nuovo spool`}</button></div>
    <div id="as-esistente" class="campo"><label for="as-spool">${T`Spool libero`}</label><select id="as-spool" name="spool_id">${opzioniSpoolLiberi(liberi)}</select></div>
    <div id="as-nuovo" class="pila">${campiSpool("as")}</div>
    <p class="minimo tenue">${T`Lo spool resta legato a questa bobina finché non ne confermi l'esaurimento, anche quando torna in magazzino.`}</p>`,
    async (fd) => {
      const modo = modoAssocia();
      await api("POST", `/bobine/${encodeURIComponent(b.id)}/spool`, modo === "esistente" ? { modo, spool_id: fd.get("spool_id") } : { modo, nuovo: spoolDaForm(fd, "as") });
      avviso(T`Spool associato`); bobine();
    }, T`Associa`);
  const modoAssocia = sceltaSpool("as-modo", liberi.length ? "esistente" : "nuovo", { esistente: "#as-esistente", nuovo: "#as-nuovo" });
}

function dialogoSpool(s = null) {
  dialogo(s ? T`Modifica spool` : T`Nuovo spool`, `${DATALIST}${campiSpool("sp", s)}
    <div class="griglia2">
      <div class="campo"><label for="sp-prezzo">${T`Prezzo (${esc(aspetto.valuta)})`}</label><input id="sp-prezzo" name="prezzo" type="text" inputmode="decimal" value="${esc(conVirgola(s?.prezzo ?? ""))}" placeholder="${T`se comprato a parte`}"></div>
      <div class="campo"><label for="sp-data">${T`Preso il`}</label><input id="sp-data" name="data_acquisizione" type="date" value="${esc(s?.data_acquisizione ?? "")}"></div></div>
    <p class="minimo tenue" style="margin-top:-6px">${T`Il prezzo dello spool è solo un promemoria: non entra nei conti.`}</p>
    <div class="campo"><label for="sp-note">${T`Note`}</label><input id="sp-note" name="note" maxlength="200" value="${esc(s?.note ?? "")}"></div>`,
    async (fd) => {
      const corpo = { ...spoolDaForm(fd, "sp"), prezzo: fd.get("prezzo") ? decimale(fd.get("prezzo"), T`Prezzo`) : null,
        data_acquisizione: fd.get("data_acquisizione") || null, note: (fd.get("note") || "").trim() || null };
      if (s) { await api("PUT", `/spool/${encodeURIComponent(s.id)}`, corpo); avviso(T`Spool aggiornato`); }
      else { await api("POST", "/spool", corpo); avviso(T`Spool aggiunto`); }
      schedaMag = "spool"; bobine();
    }, s ? T`Salva` : T`Aggiungi`);
}

function dialogoEsaurita(b) {
  const spool = b.spool ? (b.spool.riutilizzabile ? T`Lo spool ${esc(b.spool.marca)} torna disponibile per un'altra bobina.`
    : T`Lo spool ${esc(b.spool.marca)} non è riutilizzabile: viene dismesso.`) : "";
  const slot = b.slot ? (sonoGestore() ? ` ${T`Viene tolta anche da <b>${esc(b.slot)}</b>: confermalo solo se l'hai davvero tolta.`}`
    : ` ${T`È ancora in <b>${esc(b.slot)}</b>: la toglie e conferma ${esc(gestoreNome)}.`}`) : "";
  dialogo(T`${b.nome} è finita?`, `<p class="piccolo">${T`Conferma esaurimento e rimozione: la bobina diventa <b>esaurita</b> e resta nello storico (le stampe e i conti non cambiano).`} ${spool}${slot}</p>`,
    async () => {
      await api("POST", `/bobine/${encodeURIComponent(b.id)}/esaurita`, { conferma: true });
      avviso(T`Bobina esaurita`); bobine();
    }, T`Sì, esaurita`);
}
