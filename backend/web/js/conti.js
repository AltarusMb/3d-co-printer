"use strict";
// App Stampante 3D condivisa — Conti.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Conti ----------

// 0.9.1: Conti più chiari. Si mostra meglio quello che il motore calcola già (regole e database invariati).
const PERCHE_DEBITI = { filamento: T`Filamento delle bobine degli altri o di tutti`, corrente: T`Corrente delle tue stampe, a chi ospita`,
  spesa: T`Tua parte delle spese comuni`, bobina: T`Tua parte delle bobine comuni`, pagamento: T`Pagamenti che hai ricevuto`,
  riporto: T`Riporto della chiusura dei conti` };
const PERCHE_CREDITI = { filamento: T`Filamento tuo o di tutti usato dagli altri (tua quota)`, corrente: T`Corrente delle stampe degli altri (ospiti tu)`,
  spesa: T`Spese comuni che hai anticipato: parte degli altri`, bobina: T`Bobine comuni: parte degli altri`, pagamento: T`Pagamenti che hai fatto`,
  riporto: T`Riporto della chiusura dei conti` };
const CAUSALE_BREVE = { filamento: T`filamento`, corrente: T`corrente`, spesa: T`spese comuni`, bobina: T`bobine comuni`, pagamento: T`pagamenti` };
const TIPO_EVENTO = { stampa: T`Stampa`, spesa: T`Spesa`, pagamento: T`Pagamento`, bobina: T`Bobina`, corrente: T`Corrente` };
const PERIODI_CONTI = { sempre: T`Sempre`, mese: T`Questo mese`, scorso: T`Mese scorso` };
let periodoConti = "sempre";
let filtriEstratto = { socio: "", tipo: "", mese: "" };
let quantiEstratto = 25;

function intervalloConti(p) {
  const d = new Date(), primo = new Date(d.getFullYear(), d.getMonth(), 1);
  if (p === "mese") return { dal: isoLocale(primo), al: oggi() };
  if (p === "scorso") return { dal: isoLocale(new Date(d.getFullYear(), d.getMonth() - 1, 1)), al: isoLocale(new Date(primo - 864e5)) };
  return null;
}
const fraseMese = (m) => { const [a, mm] = m.split("-"); return `${T`gennaio,febbraio,marzo,aprile,maggio,giugno,luglio,agosto,settembre,ottobre,novembre,dicembre`.split(",")[Number(mm) - 1]} ${a}`; };

// Il dettaglio di un debito tra due persone, per causale (al netto)
function dettaglioTra(d, da, a, importo) {
  const voci = Object.entries(d.tra[`${da}|${a}`] || {});
  const somma = voci.reduce((x, [, v]) => x + num(v), 0);
  const nome = (k, v) => num(v) >= 0 ? ({ filamento: T`Filamento (bobine di ${a} o di tutti)`, corrente: T`Corrente (${a} ospita la stampante)`, spesa: T`Spese comuni pagate da ${a}`,
    bobina: T`Bobine comuni comprate da ${a}`, pagamento: T`Pagamenti già ricevuti da ${da}` }[k] || k)
    : ({ filamento: T`meno il filamento (di ${da} o di tutti) usato da ${a}`, corrente: T`meno la corrente di ${a} (${da} ospita)`, spesa: T`meno spese pagate da ${da}`,
      bobina: T`meno bobine comuni di ${da}`, pagamento: T`meno pagamenti fatti da ${da}` }[k] || k);
  return `<div class="pila minimo" style="padding:4px 0 2px">
    ${voci.length ? voci.map(([k, v]) => `<div class="riga tra"><span>${esc(nome(k, v))}</span><span class="importo">${eur(Math.abs(num(v)))}</span></div>`).join("") : `<span class="tenue">${T`Nessun movimento diretto tra voi due.`}</span>`}
    ${Math.abs(somma - num(importo)) > 0.05 ? `<p class="tenue">${T`Tra ${esc(da)} e ${esc(a)} direttamente: ${eur(somma)}. Il resto (${eur(num(importo) - somma)}) arriva dai conti con l'altro socio${d.chiusura ? ` ${T`o dal riporto della chiusura`}` : ""}: il pareggio usa il minor numero di pagamenti.`}</p>`
      : Math.abs(somma - num(importo)) >= 0.005 ? `<p class="tenue">${T`Le voci sommano ${eur(somma)}: la differenza di ${eur(Math.abs(num(importo) - somma))} è un arrotondamento al centesimo.`}</p>` : ""}</div>`;
}

function righeEvento(e) {
  const gruppi = {};
  for (const r of e.righe) (gruppi[`${r.debitore}→${r.creditore}`] ||= []).push(r);
  return Object.entries(gruppi).map(([k, rr]) => `<div class="riga tra minimo"><span>${esc(k.replace("→", " → "))}</span>
    <span class="tenue">${rr.map((r) => `${CAUSALE_BREVE[r.causale] || tr(r.causale)} ${eur(r.importo)}`).join(" · ")}</span></div>`).join("");
}

function sottotitoloEvento(e) {
  const RIP = { uguale: T`divisa in parti uguali`, uso: T`divisa in base alle ore stampate` };
  if (e.tipo === "stampa") return `${e.comune ? T`Stampa comune, lanciata da ${esc(e.chi)}` : (e.soci || []).length ? `${T`Divisa tra ${esc(elencoNomi(e.soci))}`}${lanciataDaAltri(e) ? `, ${T`lanciata da ${esc(e.chi)}`}` : ""}` : T`Stampata da ${esc(e.chi)}`}${e.totale ? ` · ${T`costo ${eur(e.totale)}`}` : ""}`;
  if (e.tipo === "spesa") return `${T`Pagata da ${esc(e.chi)}`} · ${eur(e.totale)} · ${RIP[e.ripartizione] || T`a carico di ${esc(e.ripartizione)}`}`;
  if (e.tipo === "pagamento") { const r = e.righe[0]; return r ? T`${esc(r.creditore)} ha dato ${eur(r.importo)} a ${esc(r.debitore)}` : ""; }
  if (e.tipo === "bobina") return T`Comprata da ${esc(e.chi)}, divisa all'acquisto`;
  return "";
}

async function conti() {
  const int = intervalloConti(periodoConti);
  const q = int ? `?dal=${int.dal}&al=${int.al}` : "";
  const [d, dp, pagamenti, acq, spese] = await Promise.all([api("GET", "/conti"), int ? api("GET", "/conti" + q) : null,
    api("GET", "/pagamenti"), api("GET", "/acquisti"), api("GET", "/spese")]);
  const per = dp || d;                           // riepilogo ed estratto del periodo scelto
  const RIP_SPESA = { uguale: T`in parti uguali`, uso: T`in base all'uso` };
  const massimo = Math.max(1, ...Object.values(d.saldi).map((v) => Math.abs(num(v))));
  const inAttesa = pagamenti.filter((p) => !p.confermato && !p.annullato);
  const pagFatti = pagamenti.filter((p) => p.confermato || p.annullato);
  const s = num(d.saldi[io.nome] || 0);
  const miei = d.pareggio.filter((p) => p.da === io.nome || p.a === io.nome);
  const mioPerche = d.perche[io.nome] || { crediti: {}, debiti: {} };
  const vociPerche = [...Object.entries(mioPerche.crediti).map(([k, v]) => [PERCHE_CREDITI[k] || k, num(v)]),
    ...Object.entries(mioPerche.debiti).map(([k, v]) => [PERCHE_DEBITI[k] || k, -num(v)])].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const frase = s < 0 ? miei.map((p) => T`Devi ${eur(p.importo)} a ${esc(p.a)}`).join(" · ")
    : s > 0 ? T`Ti devono ${eur(s)}: ${miei.map((p) => `${esc(p.da)} ${eur(p.importo)}`).join(", ")}` : T`Sei in pari con tutti.`;
  const maxRiep = Math.max(1, ...per.riepilogo.flatMap((r) => [num(r.di_tasca_totale), num(r.consumato_totale)]));
  const mesi = [...new Set(per.estratto.map((e) => e.data.slice(0, 7)))];
  const coinvolge = (e, p) => e.chi === p || e.righe.some((r) => r.debitore === p || r.creditore === p);
  const estratto = per.estratto.filter((e) => (!filtriEstratto.socio || coinvolge(e, filtriEstratto.socio))
    && (!filtriEstratto.tipo || e.tipo === filtriEstratto.tipo) && (!filtriEstratto.mese || e.data.startsWith(filtriEstratto.mese)));
  vista.innerHTML = `
    <div class="riga tra"><h1>${T`Conti`}</h1><button type="button" id="c-spesa">${T`+ Spesa`}</button></div>
    <div class="colonne"><div>
    <div class="carta saldo pila" id="c-mio">
      <p class="etichetta-sezione">${T`Il tuo conto`}</p>
      <p class="grande ${s < 0 ? "debito" : s > 0 ? "credito" : ""}">${eurSegno(s)}</p>
      <p class="piccolo"><b>${frase}</b></p>
      ${vociPerche.length ? `<div class="pila minimo perche">${vociPerche.map(([t, v]) => `<div class="riga tra"><span>${esc(t)}</span><span class="importo ${v < 0 ? "debito" : "credito"}">${eurSegno(v)}</span></div>`).join("")}
        ${Math.abs(vociPerche.reduce((x, [, v]) => x + v, 0) - s) >= 0.005 ? `<p class="tenue">${T`La somma delle voci differisce di un centesimo dal saldo: arrotondamenti.`}</p>` : ""}</div>` : ""}
      <p class="minimo tenue">${T`Positivo = devi ricevere. Il filamento delle bobine comuni si paga a grammi, quando si usa.`}</p>
    </div>
    <div class="carta" style="display:flex;flex-direction:column;gap:14px">
      <p class="tenue piccolo">${T`Saldo di ciascuno`}</p>
      ${Object.entries(d.saldi).map(([p, v]) => `
        <div><div class="riga tra piccolo"><b>${esc(p)}</b><span class="importo ${num(v) < 0 ? "debito" : num(v) > 0 ? "credito" : ""}">${eurSegno(v)}</span></div>
        <div class="barra-saldo" style="margin-top:4px"><div style="width:${Math.round(Math.abs(num(v)) / massimo * 100)}%;background:${coloreDi(p)}"></div></div></div>`).join("")}
    </div>
    <section><h2>${T`Per pareggiare`}</h2><div class="lista">${d.pareggio.length ? d.pareggio.map((p) => `
      <details class="pareggio"><summary class="riga"><div class="flex1"><b>${esc(p.da)} → ${esc(p.a)}</b><div class="minimo tenue">${T`Tocca per il perché`}</div></div><span class="importo">${eur(p.importo)}</span>
      ${p.da === io.nome ? `<button type="button" class="primario" data-paga="${esc(p.a)}" data-imp="${esc(p.importo)}">${T`Paga`}</button>`
        : p.a === io.nome ? `<button type="button" data-ricevuto="${esc(p.da)}" data-imp="${esc(p.importo)}">${T`Ho ricevuto`}</button>` : ""}</summary>
      ${dettaglioTra(d, p.da, p.a, p.importo)}</details>`).join("")
      : `<div class="vuoto">${T`Tutti in pari.`}</div>`}</div></section>
    ${inAttesa.length ? `<section><h2>${T`Pagamenti da confermare`}</h2><div class="lista">${inAttesa.map((p) => `
      <div class="riga"><div class="flex1"><b>${esc(p.da)} → ${esc(p.a)}</b><div class="minimo tenue">${T`${fmtData(p.data)} · conta quando ${esc(p.a)} conferma`}</div></div>
      <span class="importo">${eur(p.importo)}</span>
      ${p.a === io.nome ? `<button type="button" class="primario" data-conferma="${esc(p.id)}">${T`Conferma`}</button>` : p.da === io.nome ? `<button type="button" data-annulla="${esc(p.id)}">${T`Annulla`}</button>` : ""}</div>`).join("")}</div></section>` : ""}
    ${d.chiusura || io.admin ? `<section id="c-chiusura"><h2>${T`Chiusura dei conti`}</h2><div class="carta pila">
      ${d.chiusura ? `<p class="piccolo">${T`<b>Conti chiusi al ${fmtData(d.chiusura.fino_al)}</b> (da ${esc(d.chiusura.chi)}). Quello che è successo prima non cambia più: i saldi di allora entrano qui come riporto.`}</p>
        <div class="minimo tenue">${T`Riporto: ${Object.entries(d.chiusura.riporto).map(([p, v]) => `${esc(p)} ${eurSegno(v)}`).join(" · ")}`}</div>` : `<p class="piccolo">${T`I conti non sono mai stati chiusi: ogni correzione di una stampa o di una spesa vecchia cambia ancora i saldi.`}</p>`}
      ${io.admin ? `<div class="riga" style="gap:8px;flex-wrap:wrap"><button type="button" id="c-chiudi">${T`Chiudi i conti…`}</button>${d.chiusura ? `<button type="button" id="c-riapri" data-id="${esc(d.chiusura.id)}">${T`Riapri l'ultima chiusura`}</button>` : ""}</div>
        <p class="minimo tenue">${T`Di solito si chiude dopo aver pareggiato: da quel giorno le spese "in base all'uso" si dividono con le ore stampate dopo la chiusura.`}</p>` : ""}
    </div></section>` : ""}
    </div><div>
    <div class="riga" style="gap:8px;flex-wrap:wrap;margin-bottom:14px" id="c-documenti">
      <button type="button" id="c-excel">${T`Scarica Excel`}</button><button type="button" id="c-resoconto">${T`Resoconto del mese`}</button></div>
    <div class="scelte periodo" id="c-periodo" style="grid-template-columns:repeat(3,minmax(0,1fr))">${Object.entries(PERIODI_CONTI).map(([k, t]) => `<button type="button" class="scelta" data-v="${k}" aria-pressed="${k === periodoConti}">${t}</button>`).join("")}</div>
    ${int ? `<p class="minimo tenue" style="margin-top:-12px">${T`Riepilogo ed estratto dal ${fmtData(int.dal)} al ${fmtData(int.al)}. Il tuo conto e il pareggio restano quelli di sempre.`}</p>` : ""}
    <section><h2>${T`Chi spende e come`}</h2>
      <div class="lista" id="c-riepilogo">${per.riepilogo.map((r) => `
        <details class="riepilogo-socio"><summary class="pila" style="gap:6px">
          <div class="riga tra"><b><span class="punto" style="background:${coloreDi(r.nome)};display:inline-block;margin-right:6px"></span>${esc(r.nome)}</b>
            <span class="importo ${num(r.saldo) < 0 ? "debito" : num(r.saldo) > 0 ? "credito" : ""}">${eurSegno(r.saldo)}</span></div>
          <div class="barra-doppia"><span class="minimo">${T`Di tasca`}</span><div class="barra-saldo"><div style="width:${Math.round(num(r.di_tasca_totale) / maxRiep * 100)}%;background:${coloreDi(r.nome)}"></div></div><span class="minimo importo">${eur(r.di_tasca_totale)}</span></div>
          <div class="barra-doppia"><span class="minimo">${T`Consumato`}</span><div class="barra-saldo"><div style="width:${Math.round(num(r.consumato_totale) / maxRiep * 100)}%;background:${coloreDi(r.nome)};opacity:.45"></div></div><span class="minimo importo">${eur(r.consumato_totale)}</span></div></summary>
          <div class="griglia2 minimo" style="margin-top:8px">
            <div class="pila" style="gap:2px"><b>${T`Di tasca`}</b><span>${T`Bobine ${eur(r.di_tasca.bobine)}`}</span><span>${T`Spese comuni ${eur(r.di_tasca.spese)}`}</span><span>${T`Pagamenti fatti ${eur(r.di_tasca.pagamenti)}`}</span></div>
            <div class="pila" style="gap:2px"><b>${T`Consumato`}</b><span>${T`Filamento usato ${eur(r.consumato.filamento)}`}</span><span>${T`Corrente ${eur(r.consumato.corrente)}`}</span><span>${T`Quota spese ${eur(r.consumato.spese)}`}</span></div></div>
          ${num(r.ancora_in_bobina) ? `<p class="minimo tenue" style="margin-top:6px">${T`Ancora nelle sue bobine: ${eur(r.ancora_in_bobina)} di filamento, che rientra quando gli altri lo usano.`}</p>` : ""}</details>`).join("")}</div>
      <p class="minimo tenue" style="margin-top:6px">${T`<b>Di tasca</b>: bobine e spese comprate, pagamenti fatti. <b>Consumato</b>: filamento usato (anche delle proprie bobine), corrente delle proprie stampe, quota delle spese comuni. La differenza non è il saldo: il filamento ancora in bobina non entra nei conti finché qualcuno non lo usa.`}</p></section>
    <section><div class="riga tra"><h2>${T`Estratto conto`}</h2><span class="minimo tenue">${T`${estratto.length} voci`}</span></div>
      <div class="filtri-estratto">
        <select id="e-socio" aria-label="${T`Socio`}"><option value="">${T`Tutti`}</option>${persone.map((p) => `<option ${filtriEstratto.socio === p.nome ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}</select>
        <select id="e-tipo" aria-label="${T`Tipo`}"><option value="">${T`Tutto`}</option>${Object.entries(TIPO_EVENTO).map(([k, t]) => `<option value="${k}" ${filtriEstratto.tipo === k ? "selected" : ""}>${t}</option>`).join("")}</select>
        <select id="e-mese" aria-label="${T`Mese`}"><option value="">${T`Tutti i mesi`}</option>${mesi.map((m) => `<option value="${m}" ${filtriEstratto.mese === m ? "selected" : ""}>${fraseMese(m)}</option>`).join("")}</select></div>
      <div class="lista" id="c-estratto">${estratto.slice(0, quantiEstratto).map((e) => `
        <div class="evento" ${e.tipo === "stampa" ? `data-apri-stampa="${esc(e.rif)}" role="button" tabindex="0"` : ""}>
          <div class="riga tra"><span class="piccolo"><span class="etichetta tipo-${e.tipo}">${TIPO_EVENTO[e.tipo]}</span> <b>${esc(e.tipo === "pagamento" ? T`Pagamento` : tr(e.titolo))}</b></span><span class="minimo tenue nowrap">${fmtData(e.data)}</span></div>
          <div class="minimo tenue">${sottotitoloEvento(e)}</div>
          ${e.tipo === "pagamento" ? "" : righeEvento(e)}</div>`).join("") || `<div class="vuoto">${T`Nessun movimento.`}</div>`}</div>
      ${estratto.length > quantiEstratto ? `<button type="button" id="e-altri" style="margin-top:8px">${T`Mostra altri ${Math.min(25, estratto.length - quantiEstratto)}`}</button>` : ""}
      ${d.chiusura && !int ? `<p class="minimo tenue" style="margin-top:6px">${T`Prima del ${fmtData(d.chiusura.fino_al)} compreso: conti chiusi, nel riporto.`}</p>` : ""}</section>
    ${pagFatti.length ? `<section><div class="riga tra"><h2>${T`Pagamenti`}</h2><span class="minimo tenue">${T`${pagFatti.filter((p) => !p.annullato).length} validi`}</span></div>
      <div class="lista" id="c-pagamenti">${pagFatti.slice(0, 30).map((p) => `
        <div class="riga ${p.annullato ? "annullata" : ""}"><span class="punto" style="background:${coloreDi(p.da)}"></span>
          <div class="flex1 piccolo"><b>${esc(p.da)} → ${esc(p.a)}</b>
            <div class="minimo tenue">${fmtData(p.data)}${p.annullato ? ` · ${T`annullato da ${esc(p.annullato_da)}`}` : ""}</div></div>
          <span class="importo piccolo">${eur(p.importo)}</span>
          ${p.puo_annullare ? `<button type="button" class="chip" data-annulla-pagamento="${esc(p.id)}" aria-label="${T`Annulla pagamento`}">✕</button>` : ""}</div>`).join("")}</div>
      <p class="minimo tenue" style="margin-top:6px">${T`Un pagamento sbagliato lo annulla chi ha ricevuto i soldi (o l'amministratore): resta barrato ma non conta più.`}</p></section>` : ""}
    <section><div class="riga tra"><h2>${T`Spese comuni`}</h2><span class="minimo tenue">${T`${spese.filter((x) => !x.annullata).length} attive`}</span></div>
      <div class="lista" id="c-spese">${spese.length ? spese.slice(0, 30).map((x) => `
        <div class="riga ${x.annullata ? "annullata" : ""}"><span class="punto" style="background:${coloreDi(x.pagata_da)}"></span>
          <div class="flex1 piccolo"><b>${esc(x.descrizione)}</b>
            <div class="minimo tenue">${fmtData(x.data)} · ${T`pagata da ${esc(x.pagata_da)}`} · ${RIP_SPESA[x.ripartizione] || (x.ripartizione ? T`a carico di ${esc(x.ripartizione)}` : T`regola generale`)}${x.annullata ? ` · ${T`annullata da ${esc(x.annullata_da)}`}` : x.modificata ? ` · ${T`corretta`}` : ""}</div></div>
          <span class="importo piccolo">${eur(x.importo)}</span>
          ${x.puo_correggere && !x.annullata ? `<button type="button" class="chip" data-modifica-spesa="${esc(x.id)}">${T`Modifica`}</button><button type="button" class="chip" data-annulla-spesa="${esc(x.id)}" aria-label="${T`Annulla spesa`}">✕</button>` : ""}</div>`).join("")
        : `<div class="vuoto">${T`Nessuna spesa comune.`}</div>`}</div>
      <p class="minimo tenue" style="margin-top:6px">${T`La corregge o la annulla chi l'ha inserita o pagata (o l'amministratore). Una spesa annullata resta barrata ma non conta più.`}</p></section>
    ${sezioneAcquisti(acq)}
    <details class="carta" id="c-stampe"><summary>${T`Stampe registrate`}</summary><p class="minimo" style="margin-top:8px">${T`<a href="#/archivio">Apri l'Archivio</a> per cercare, filtrare e vedere i dettagli.`}</p><div class="lista" style="margin-top:10px"><div class="vuoto">${T`Apri per caricare…`}</div></div></details>
    <details class="carta" id="c-registro"><summary>${T`Registro: chi ha fatto cosa`}</summary><div class="lista" style="margin-top:10px"><div class="vuoto">${T`Apri per caricare…`}</div></div></details>
    </div></div>`;

  let stampe = [];
  const caricaStampe = async () => {
    stampe = await api("GET", "/stampe?limite=200");
    $("#c-stampe .lista").innerHTML = stampe.map((st) => `
      <div class="riga"><span class="punto" style="background:${coloreStampa(st)}"></span>
        <div class="flex1 piccolo"><b>${st.comune ? `<span class="etichetta comune">${T`Comune`}</span> ` : `${esc(nomeStampa(st))} · `}${esc(st.descrizione || T`Stampa`)}</b>
          <div class="minimo tenue">${fmtData(st.data)} · ${Object.entries(st.consumi).map(([k, g]) => `${esc(st.bobine?.[k]?.nome || k)} ${fmtG(g)} g`).join(", ")} · ${ESITI[st.esito]}${lanciataDaAltri(st) ? ` · ${T`lanciata da ${esc(st.chi)}`}` : ""}${st.costo?.quota_a_testa ? ` · ${T`${eur(st.costo.quota_a_testa)} a testa`}` : ""}${st.creata_da && st.creata_da !== st.chi ? ` · ${T`registrata da ${esc(st.creata_da)}`}` : ""}</div></div>
        <span class="importo piccolo">${eur(st.costo.totale)}</span>${bottoneEliminaStampa(st)}</div>`).join("") || `<div class="vuoto">${T`Nessuna stampa.`}</div>`;
  };
  $("#c-stampe").addEventListener("toggle", (e) => { if (e.target.open) caricaStampe().catch((err) => avviso(err.message, true)); });
  $("#c-periodo").onclick = (e) => { const v = e.target.closest("[data-v]")?.dataset.v; if (v && v !== periodoConti) { periodoConti = v; filtriEstratto.mese = ""; quantiEstratto = 25; conti(); } };
  ["socio", "tipo", "mese"].forEach((k) => { $(`#e-${k}`).onchange = (e) => { filtriEstratto[k] = e.target.value; quantiEstratto = 25; conti(); }; });
  $("#e-altri")?.addEventListener("click", () => { quantiEstratto += 25; conti(); });
  vista.onclick = async (e) => {
    if (gestisciEliminaStampa(e, stampe, conti)) return;
    const sa = e.target.closest("[data-apri-stampa]")?.dataset.apriStampa;
    if (sa && !e.target.closest("button")) { location.hash = `#/stampa/${encodeURIComponent(sa)}`; return; }
    const t = e.target.closest("button"); if (!t) return;
    if (t.closest("summary")) e.preventDefault();          // i pulsanti nella riga del pareggio non aprono il dettaglio
    try {
      if (t.dataset.paga) await dialogoPaga(t.dataset.paga, t.dataset.imp);
      else if (t.id === "c-excel") location.href = "/api/conti/excel" + q + (TESTI ? (q ? "&" : "?") + "lingua=" + LINGUA : "");
      else if (t.id === "c-resoconto") { meseResoconto = (int ? int.dal : oggi()).slice(0, 7); location.hash = "#/resoconto"; }
      else if (t.id === "c-chiudi") dialogoChiusura(d);
      else if (t.id === "c-riapri") dialogo(T`Riaprire la chiusura?`, `<p class="piccolo">${T`I conti tornano a calcolarsi su tutto lo storico e le stampe e le spese di prima del ${fmtData(d.chiusura.fino_al)} si possono di nuovo correggere. Le spese "in base all'uso" tornano a dividersi con tutte le ore.`}</p>`,
        async () => { await api("POST", `/chiusure/${encodeURIComponent(t.dataset.id)}/riapri`); avviso(T`Chiusura riaperta`); conti(); }, T`Riapri`);
      else if (t.dataset.ricevuto) dialogoPagamento("ricevuto", t.dataset.ricevuto, t.dataset.imp);
      else if (t.dataset.conferma) { await api("POST", `/pagamenti/${encodeURIComponent(t.dataset.conferma)}/conferma`); avviso(T`Pagamento confermato`); conti(); }
      else if (t.dataset.annulla) { await api("DELETE", `/pagamenti/${encodeURIComponent(t.dataset.annulla)}`); avviso(T`Pagamento annullato`); conti(); }
      else if (t.dataset.annullaPagamento) {
        const x = pagamenti.find((y) => y.id === t.dataset.annullaPagamento);
        dialogo(T`Annullare il pagamento?`, `<p class="piccolo">${T`<b>${esc(x.da)} → ${esc(x.a)}</b>, ${eur(x.importo)} del ${fmtData(x.data)}. Esce dai conti (i saldi si ricalcolano) ma resta visibile barrato e nel registro. Se l'importo era sbagliato, registratene poi uno nuovo.`}</p>`,
          async () => { await api("POST", `/pagamenti/${encodeURIComponent(x.id)}/annulla`); avviso(T`Pagamento annullato`); conti(); }, T`Annulla pagamento`);
      }
      else if (t.id === "c-spesa") dialogoSpesa();
      else if (t.dataset.modificaSpesa) dialogoSpesa(spese.find((x) => x.id === t.dataset.modificaSpesa));
      else if (t.dataset.annullaSpesa) {
        const x = spese.find((y) => y.id === t.dataset.annullaSpesa);
        dialogo(T`Annullare la spesa?`, `<p class="piccolo">${T`<b>${esc(x.descrizione)}</b>, ${eur(x.importo)} pagata da ${esc(x.pagata_da)}. Esce dai conti (i saldi si ricalcolano) ma resta visibile barrata e nel registro.`}</p>`,
          async () => { await api("POST", `/spese/${encodeURIComponent(x.id)}/annulla`); avviso(T`Spesa annullata`); conti(); }, T`Annulla spesa`);
      }
    } catch (err) { avviso(err.message, true); }
  };
  vista.onkeydown = (e) => { const sa = e.key === "Enter" && e.target.dataset?.apriStampa; if (sa) location.hash = `#/stampa/${encodeURIComponent(sa)}`; };
  $("#c-registro").addEventListener("toggle", async (e) => {
    if (!e.target.open) return;
    const reg = await api("GET", "/registro?limite=50");
    $("#c-registro .lista").innerHTML = reg.map((r) => `<div class="piccolo"><b>${esc(r.chi)}</b> · ${esc(tr(r.azione))}<div class="minimo tenue">${fmtData(r.quando)} ${fmtOra(r.quando)}</div></div>`).join("") || `<div class="vuoto">${T`Vuoto.`}</div>`;
  }, { once: true });
}

// Chi ha comprato cosa. I filamenti comuni si pagano a consumo: l'acquisto è un anticipo che torna
// con l'uso degli altri. I materiali a uso comune (spese T`in parti uguali`) si dividono subito.
function sezioneAcquisti(acq) {
  const aConsumo = acq.regola_bobine_comuni === "a_consumo";
  const RIP = { uguale: T`divisa in parti uguali`, uso: T`divisa in base all'uso` };
  const righe = acq.persone.filter((p) => p.bobine_comuni.length || p.bobine_personali.length || p.spese.length);
  const soc = acq.societa || { bobine: [] };
  const voce = (testo, dx, nota = "") => `<div class="riga tra minimo"><span class="flex1">${testo}${nota ? ` <span class="tenue">· ${nota}</span>` : ""}</span><span class="importo">${dx}</span></div>`;
  return `<section><h2>${T`Chi ha comprato cosa`}</h2>
    ${righe.length || soc.bobine.length ? `<div class="lista">${righe.map((p) => {
      const comuni = num(p.totale_bobine_comuni);
      const sintesi = [p.bobine_comuni.length ? `${p.bobine_comuni.length === 1 ? T`${1} bobina comune` : T`${p.bobine_comuni.length} bobine comuni`} ${eur(comuni)}` : "",
        p.bobine_personali.length ? `${p.bobine_personali.length === 1 ? T`${1} personale` : T`${p.bobine_personali.length} personali`} ${eur(p.totale_bobine_personali)}` : "",
        p.spese.length ? `${p.spese.length === 1 ? T`${1} spesa` : T`${p.spese.length} spese`} ${eur(p.totale_spese)}` : ""].filter(Boolean).join(" · ");
      return `<details class="acquisti" data-acquisti="${esc(p.nome)}"><summary class="riga">
          <span class="punto" style="background:${coloreDi(p.nome)}"></span>
          <span class="flex1"><b>${esc(p.nome)}</b><span class="minimo tenue" style="display:block;font-weight:400">${sintesi}</span></span></summary>
        <div class="pila" style="margin-top:10px">
          ${comuni ? `<div class="carta piccolo" style="padding:10px 12px">${aConsumo
            ? `${T`Filamento comune <b>anticipato ${eur(comuni)}</b>: torna man mano che gli altri lo usano.
               Già rimborsato <b>${eur(p.rimborsato_filamento)}</b> · ancora in magazzino <b>${eur(p.rimasto_bobine_comuni)}</b>.`}`
            : `${T`Filamento comune ${eur(comuni)} diviso all'acquisto: gli altri gli devono <b>${eur(p.quota_bobine_dagli_altri)}</b>.`}`}</div>` : ""}
          ${p.bobine_comuni.length ? `<div><p class="etichetta-sezione">${T`Bobine comuni`}</p>${p.bobine_comuni.map((b) =>
            voce(esc(b.nome), eur(b.prezzo), [b.data ? fmtData(b.data) : "", b.stato === "attivo" ? T`restano ${eur(b.valore_rimasto)}` : T`esaurita`].filter(Boolean).join(" · "))).join("")}</div>` : ""}
          ${p.bobine_personali.length ? `<div><p class="etichetta-sezione">${T`Bobine personali (non si dividono)`}</p>${p.bobine_personali.map((b) =>
            voce(esc(b.nome), eur(b.prezzo), [b.data ? fmtData(b.data) : "", b.stato === "attivo" ? "" : T`esaurita`].filter(Boolean).join(" · "))).join("")}</div>` : ""}
          ${p.spese.length ? `<div><p class="etichetta-sezione">${T`Spese e materiali a uso comune`}</p>${p.spese.map((s) =>
            voce(esc(s.descrizione), eur(s.importo), [fmtData(s.data), RIP[s.ripartizione] || (s.ripartizione ? T`a carico di ${esc(s.ripartizione)}` : T`regola generale`)].join(" · "))).join("")}</div>` : ""}
        </div></details>`;
    }).join("")}${soc.bobine.length ? `<details class="acquisti" data-acquisti="Tutti"><summary class="riga">
          <span class="punto" style="background:var(--inchiostro)"></span>
          <span class="flex1"><b>${T`Tutti (società)`}</b><span class="minimo tenue" style="display:block;font-weight:400">${soc.bobine.length === 1 ? T`${1} bobina` : T`${soc.bobine.length} bobine`} ${eur(soc.totale)} · ${T`${eur(soc.quota_a_testa)} a testa`}</span></span></summary>
        <div class="pila" style="margin-top:10px">
          <div class="carta piccolo" style="padding:10px 12px">${T`Comprate insieme e pagate in parti uguali. Chi le usa per una stampa sua paga il filamento a grammi, ${quotaAgliAltri()}; ancora in magazzino <b>${eur(soc.rimasto)}</b>.`}</div>
          <div>${soc.bobine.map((b) => voce(esc(b.nome), eur(b.prezzo), [b.data ? fmtData(b.data) : "", b.stato === "attivo" ? T`restano ${eur(b.valore_rimasto)}` : T`esaurita`].filter(Boolean).join(" · "))).join("")}</div>
        </div></details>` : ""}</div>` : `<div class="carta vuoto">${T`Nessun acquisto registrato.`}</div>`}
    <p class="minimo tenue" style="margin-top:6px">${aConsumo ? T`Filamenti: ognuno paga quello che usa, a grammi.` + " " : ""}${T`Materiali a uso comune: divisi come indicato nella spesa.`}</p></section>`;
}

// Paga (1.1.0): importo, a chi, causale da copiare e come preferisce ricevere i soldi chi riceve
async function dialogoPaga(altro, importo) {
  persone = await api("GET", "/persone");          // "come pagarmi" può essere cambiato dopo l'accesso
  const chi = persone.find((p) => p.nome === altro) || {};
  const causale = T`${tr(aspetto.marchio)}: pareggio del ${dataLunga(oggi())}`;
  dialogo(T`Paga ${altro}`, `
    <div class="campo"><label for="pg-imp">${T`Importo (${esc(aspetto.valuta)})`}</label><input id="pg-imp" name="importo" type="text" inputmode="decimal" value="${esc(conVirgola(num(importo)))}" required></div>
    <div class="campo"><label>${T`Come preferisce ricevere i soldi ${esc(altro)}`}</label>
      ${chi.come_pagarmi ? `<div class="riga" style="gap:8px"><code class="flex1 copiabile" id="pg-come">${esc(chi.come_pagarmi)}</code><button type="button" class="chip" data-copia="pg-come">${T`Copia`}</button></div>`
        : `<p class="minimo tenue">${T`${esc(altro)} non l'ha ancora scritto (Impostazioni → Il tuo account → Come pagarmi): chiediglielo.`}</p>`}</div>
    <div class="campo"><label>${T`Causale§pagamento`}</label><div class="riga" style="gap:8px"><code class="flex1 copiabile" id="pg-causale">${esc(causale)}</code><button type="button" class="chip" data-copia="pg-causale">${T`Copia`}</button></div></div>
    <p class="minimo tenue">${T`Fai il pagamento con la tua banca o app, poi tocca "Ho pagato": conta quando ${esc(altro)} lo conferma.`}</p>`,
    async (fd) => { await api("POST", "/pagamenti", { controparte: altro, importo: decimale(fd.get("importo"), T`Importo`), verso: "dato" }); avviso(T`Pagamento registrato: aspetta la conferma`); conti(); }, T`Ho pagato`);
  $("#dialogo-form").onclick = async (e) => {
    const id = e.target.closest("[data-copia]")?.dataset.copia; if (!id) return;
    try { await navigator.clipboard.writeText($("#" + id).textContent); avviso(T`Copiato`); }
    catch { avviso(T`Selezionalo e copialo a mano`, true); }
  };
}

function dialogoChiusura(d) {
  dialogo(T`Chiudi i conti`, `
    <p class="piccolo">${T`I saldi di quel giorno diventano un punto fermo: stampe, spese e pagamenti con quella data o prima non si cambiano più (note, voto e foto sì). Si può riaprire.`}</p>
    <div class="campo"><label for="ch-fino">${T`Conti chiusi fino al (compreso)`}</label><input id="ch-fino" name="fino_al" type="date" value="${oggi()}" max="${oggi()}" required></div>
    <div class="lista">${Object.entries(d.saldi).map(([p, v]) => `<div class="riga tra piccolo"><span>${esc(p)}</span><span class="importo">${eurSegno(v)}</span></div>`).join("")}</div>
    <p class="minimo tenue">${T`Sono i saldi di oggi: con una data precedente l'app usa quelli di quel giorno. Di solito si chiude dopo aver pareggiato, quando sono tutti vicini a zero.`}</p>`,
    async (fd) => { const r = await api("POST", "/chiusure", { fino_al: fd.get("fino_al") }); avviso(T`Conti chiusi al ${fmtData(r.fino_al)}`); conti(); }, T`Chiudi i conti`);
}

// ---------- Resoconto del mese (1.1.0): pagina da stampare o salvare in PDF dal browser ----------
let meseResoconto = null;

const dataBreve = (iso) => (TESTI ? `${Number(iso.slice(8, 10))}\u00a0${MESI[iso.slice(5, 7) - 1]}` : `${iso.slice(8, 10)}/${iso.slice(5, 7)}`);          // 27/11: non va a capo nelle tabelle
const dataLunga = (iso) => (TESTI ? `${Number(iso.slice(8, 10))} ${MESI[iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}` : iso.slice(0, 10).split("-").reverse().join("/"));   // 27/11/2026 · 27 Nov 2026

async function resoconto() {
  const mese = meseResoconto || oggi().slice(0, 7);
  const [r, stampe, spese, pagamenti] = await Promise.all([api("GET", `/resoconto?mese=${mese}`), api("GET", "/stampe?limite=1000"), api("GET", "/spese"), api("GET", "/pagamenti")]);
  const per = await api("GET", `/conti?dal=${r.dal}&al=${r.al}`);
  const nelMese = (x) => x.data >= r.dal && x.data <= r.al;
  const st = stampe.filter(nelMese).sort((a, b) => a.data.localeCompare(b.data));
  const sp = spese.filter((x) => nelMese(x) && !x.annullata);
  const pg = pagamenti.filter((x) => nelMese(x) && x.confermato && !x.annullato);
  const totSt = st.reduce((x, s) => x + num(s.costo?.totale_esatto ?? s.costo?.totale), 0);
  const mesi = []; for (let d = new Date(); mesi.length < 12; d.setMonth(d.getMonth() - 1)) mesi.push(isoLocale(new Date(d.getFullYear(), d.getMonth(), 1)).slice(0, 7));
  const soci = Object.keys(r.saldi_fine);
  vista.innerHTML = `
    <div class="riga tra no-stampa" style="gap:8px;flex-wrap:wrap"><a href="#/conti">${T`← Conti`}</a>
      <select id="rs-mese" aria-label="${T`Mese`}">${mesi.map((m) => `<option value="${m}" ${m === mese ? "selected" : ""}>${fraseMese(m)}</option>`).join("")}</select>
      <button type="button" class="primario" id="rs-stampa">${T`Stampa o salva PDF`}</button></div>
    <article class="resoconto">
    <h1>${esc(tr(aspetto.marchio))} — ${fraseMese(mese)}</h1>
    <p class="minimo tenue">${T`Resoconto dal ${dataLunga(r.dal)} al ${dataLunga(r.al)} · creato il ${dataLunga(oggi())} da ${esc(io.nome)}`}${r.chiusura ? ` · ${T`conti chiusi al ${dataLunga(r.chiusura.fino_al)}`}` : ""}</p>
    <section><h2>${T`Saldi`}</h2><table class="tabella-resoconto"><thead><tr><th>${T`Socio`}</th><th class="num">${T`Inizio mese`}</th><th class="num">${T`Fine mese`}</th><th class="num">${T`Differenza`}</th></tr></thead>
      <tbody>${soci.map((p) => { const a = num(r.saldi_inizio[p] || 0), b = num(r.saldi_fine[p]); return `<tr><td>${esc(p)}</td><td class="num">${eurSegno(a)}</td><td class="num">${eurSegno(b)}</td><td class="num">${eurSegno(b - a)}</td></tr>`; }).join("")}</tbody></table>
      <p class="minimo tenue">${T`Positivo = deve ricevere; negativo = deve dare.`}</p></section>
    <section><h2>${T`Stampe (${st.length})`}</h2>${st.length ? `<table class="tabella-resoconto"><thead><tr><th>${T`Data`}</th><th>${T`Chi`}</th><th>${T`Stampa`}</th><th class="num">${T`Grammi`}</th><th class="num">${T`Costo`}</th></tr></thead>
      <tbody>${st.map((s) => `<tr><td class="nowrap">${dataBreve(s.data)}</td><td>${s.comune ? T`Tutti` : esc(nomeStampa(s))}</td><td>${esc(s.descrizione || T`Stampa`)}</td><td class="num">${fmtG(Math.round(num(s.grammi)))}</td><td class="num">${s.costo ? eur(s.costo.totale) : "—"}</td></tr>`).join("")}
      <tr class="totale"><td colspan="4">${T`Totale`}</td><td class="num">${eur(totSt)}</td></tr></tbody></table>` : `<p class="tenue">${T`Nessuna stampa.`}</p>`}</section>
    <section><h2>${T`Spese comuni (${sp.length})`}</h2>${sp.length ? `<table class="tabella-resoconto"><tbody>${sp.map((x) => `<tr><td class="nowrap">${dataBreve(x.data)}</td><td>${esc(x.descrizione)}</td><td>${esc(x.pagata_da)}</td><td class="num">${eur(x.importo)}</td></tr>`).join("")}</tbody></table>` : `<p class="tenue">${T`Nessuna spesa.`}</p>`}</section>
    <section><h2>${T`Pagamenti (${pg.length})`}</h2>${pg.length ? `<table class="tabella-resoconto"><tbody>${pg.map((x) => `<tr><td class="nowrap">${dataBreve(x.data)}</td><td>${esc(x.da)} → ${esc(x.a)}</td><td class="num">${eur(x.importo)}</td></tr>`).join("")}</tbody></table>` : `<p class="tenue">${T`Nessun pagamento.`}</p>`}</section>
    <section><h2>${T`Chi spende e come`}</h2><table class="tabella-resoconto"><thead><tr><th>${T`Socio`}</th><th class="num">${T`Di tasca`}</th><th class="num">${T`Consumato`}</th></tr></thead>
      <tbody>${per.riepilogo.map((x) => `<tr><td>${esc(x.nome)}</td><td class="num">${eur(x.di_tasca_totale)}</td><td class="num">${eur(x.consumato_totale)}</td></tr>`).join("")}</tbody></table></section>
    <section><h2>${T`Estratto conto`}</h2>${per.estratto.length ? per.estratto.slice().reverse().map((e) => `<div class="evento-resoconto"><div class="riga tra piccolo"><b>${esc(e.tipo === "pagamento" ? T`Pagamento` : tr(e.titolo))}</b><span class="tenue nowrap">${dataBreve(e.data)}</span></div>
      <div class="minimo tenue">${sottotitoloEvento(e)}</div>${e.tipo === "pagamento" ? "" : righeEvento(e)}</div>`).join("") : `<p class="tenue">${T`Nessun movimento.`}</p>`}</section>
    </article>`;
  $("#rs-mese").onchange = (e) => { meseResoconto = e.target.value; resoconto(); };
  $("#rs-stampa").onclick = () => window.print();
}

function dialogoPagamento(verso, altro, importo) {
  const testo = verso === "dato" ? T`Hai dato i soldi a ${esc(altro)}? Il pagamento conta quando ${esc(altro)} lo conferma.`
    : T`Hai ricevuto i soldi da ${esc(altro)}? Il pagamento conta subito.`;
  dialogo(verso === "dato" ? T`Ho pagato` : T`Ho ricevuto`, `<p class="piccolo">${testo}</p>
    <div class="campo"><label for="pg-imp">${T`Importo (${esc(aspetto.valuta)})`}</label><input id="pg-imp" name="importo" type="text" min="0.01" step="0.01" inputmode="decimal" value="${esc(conVirgola(importo))}" required></div>`,
    async (fd) => { await api("POST", "/pagamenti", { controparte: altro, importo: decimale(fd.get("importo"), T`Importo`), verso }); avviso(T`Pagamento registrato`); conti(); });
}

function dialogoSpesa(sp = null) {
  const chi = sp ? sp.pagata_da : io.nome, rip = sp?.ripartizione || "";
  dialogo(sp ? T`Correggi la spesa` : T`Nuova spesa comune`, `
    <div class="campo"><label for="sp-desc">${T`Descrizione`}</label><input id="sp-desc" name="descrizione" maxlength="200" placeholder="${T`Es. ugello ${conVirgola("0.4")} di ricambio`}" value="${esc(sp?.descrizione || "")}" required></div>
    <div class="griglia2">
      <div class="campo"><label for="sp-imp">${T`Importo (${esc(aspetto.valuta)})`}</label><input id="sp-imp" name="importo" type="text" min="0.01" step="0.01" inputmode="decimal" value="${sp ? esc(conVirgola(num(sp.importo))) : ""}" required></div>
      <div class="campo"><label for="sp-data">${T`Data`}</label><input id="sp-data" name="data" type="date" value="${sp ? esc(sp.data) : oggi()}"></div>
    </div>
    <div class="campo"><label for="sp-chi">${T`Pagata da`}</label><select id="sp-chi" name="pagata_da">${sociAttivi(chi).map((p) => `<option ${p.nome === chi ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}</select></div>
    <div class="campo"><label for="sp-rip">${T`Come si divide`}</label><select id="sp-rip" name="ripartizione">
      <option value="">${T`Regola generale (in base all'uso)`}</option><option value="uguale" ${rip === "uguale" ? "selected" : ""}>${T`In parti uguali`}</option>
      ${sociAttivi(rip).map((p) => `<option value="${esc(p.nome)}" ${rip === p.nome ? "selected" : ""}>${T`Tutta a carico di ${esc(p.nome)} (danno)`}</option>`).join("")}</select></div>
    ${sp ? `<p class="minimo tenue">${T`Il registro tiene il prima e il dopo; i saldi si ricalcolano.`}</p>` : ""}`,
    async (fd) => {
      const corpo = { descrizione: fd.get("descrizione"), importo: decimale(fd.get("importo"), T`Importo`), data: fd.get("data") || null,
        pagata_da: fd.get("pagata_da"), ripartizione: fd.get("ripartizione") || null };
      if (sp) await api("PUT", `/spese/${encodeURIComponent(sp.id)}`, corpo); else await api("POST", "/spese", corpo);
      avviso(sp ? T`Spesa corretta` : T`Spesa registrata`); conti();
    }, T`Salva`);
}
