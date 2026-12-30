"use strict";
// App Stampante 3D condivisa — Statistiche e cruscotto della Home.
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Statistiche (0.9.1): cruscotto in Home e pagina dedicata. Solo stampe definitive. ----------
const PERIODI_STAT = [["mese", T`Questo mese`], ["30", T`30 giorni`], ["sempre", T`Sempre`]];   // array: l'ordine conta ("30" in un oggetto andrebbe primo)
const leggiPeriodoStat = () => { try { return localStorage.getItem("periodo-stat") || "sempre"; } catch { return "sempre"; } };
const salvaPeriodoStat = (p) => { try { localStorage.setItem("periodo-stat", p); } catch { /* facoltativo */ } };
const fmtOreBrevi = (ore) => { const m = Math.round(num(ore) * 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? " " + String(m % 60).padStart(2, "0") : ""}`; };
const nomeSocioStat = (n) => (n === "Comuni" ? T`Comuni` : esc(n));      // "Comuni" è la voce delle stampe per tutti
const MOTIVI_STAT = () => ({ ...MOTIVI, non_indicato: T`Motivo non indicato` });

function sceltaPeriodoStat(id, attuale) {
  return `<div class="scelte periodo" id="${id}" style="grid-template-columns:repeat(3,minmax(0,1fr))">${PERIODI_STAT.map(([k, t]) =>
    `<button type="button" class="scelta" data-v="${k}" aria-pressed="${k === attuale}">${t}</button>`).join("")}</div>`;
}

function riquadriNumeri(s) {
  const t = s.totali;
  return `<div class="riquadri">
    <div class="riquadro"><span class="etichetta-sezione">${T`Stampe`}</span><b>${t.stampe}</b><span class="minimo tenue">${t.riuscite_pct === null ? T`nessuna` : T`${t.riuscite_pct}% riuscite`}</span></div>
    <div class="riquadro"><span class="etichetta-sezione">${T`Ore di stampa`}</span><b>${fmtOreBrevi(t.ore)}</b><span class="minimo tenue">${t.giorni === 1 ? T`${t.giorni} giorno con stampe` : T`${t.giorni} giorni con stampe`}</span></div>
    <div class="riquadro"><span class="etichetta-sezione">${T`Filamento`}</span><b>${fmtG(Math.round(num(t.grammi)))} g</b><span class="minimo tenue">${s.per_materiale.map((m) => `${esc(m.materiale)} ${fmtG(Math.round(num(m.grammi)))}`).join(" · ") || "—"}</span></div>
    <div class="riquadro"><span class="etichetta-sezione">${T`Costo`}</span><b>${eur(t.costo)}</b><span class="minimo tenue">${T`${eur(t.filamento)} filamento + ${eur(t.corrente)} corrente`}</span></div></div>`;
}

function chiStampa(s) {
  const soci = s.per_socio.filter((x) => x.stampe || x.nome !== "Comuni");
  const max = Math.max(1, ...soci.map((x) => num(x.ore)));
  return `<div class="lista chi-stampa">${soci.map((x) => `
    <div class="riga"><span class="nome-socio piccolo"><b>${nomeSocioStat(x.nome)}</b></span>
      <div class="flex1"><div class="barra-saldo"><div style="width:${Math.round(num(x.ore) / max * 100)}%;background:${x.nome === "Comuni" ? "var(--inchiostro)" : coloreDi(x.nome)}"></div></div>
      <div class="minimo tenue" style="margin-top:3px">${nStampe(x.stampe)} · ${fmtOreBrevi(x.ore)} · ${fmtG(Math.round(num(x.grammi)))} g</div></div></div>`).join("")}</div>`;
}

// Riquadro della Home: si ridisegna da solo quando cambia il periodo
async function cruscottoHome() {
  const box = $("#h-numeri"); if (!box) return;
  const periodo = leggiPeriodoStat();
  let s;
  try { s = await api("GET", `/statistiche?periodo=${periodo}`); } catch { box.hidden = true; return; }
  if (box !== $("#h-numeri") || !box.isConnected) return;     // nel frattempo la schermata è cambiata
  box.innerHTML = `<div class="riga tra"><h2>${T`La stampante in numeri`}</h2><a href="#/statistiche" class="piccolo">${T`Tutte le statistiche →`}</a></div>
    ${sceltaPeriodoStat("h-periodo", periodo)}${riquadriNumeri(s)}
    <p class="etichetta-sezione" style="margin-top:4px">${T`Chi stampa`}</p>${chiStampa(s)}`;
  $("#h-periodo").onclick = (e) => { const v = e.target.closest("[data-v]")?.dataset.v; if (v) { salvaPeriodoStat(v); cruscottoHome(); } };
}

async function statistiche() {
  const periodo = leggiPeriodoStat();
  const s = await api("GET", `/statistiche?periodo=${periodo}`);
  const maxMese = Math.max(1, ...s.per_mese.map((m) => num(m.grammi)));
  const maxMat = Math.max(1, ...s.per_materiale.map((m) => num(m.grammi)));
  const c = s.curiosita, f = s.fallimenti;
  vista.innerHTML = `
    <h1>${T`Statistiche`}</h1>
    ${sceltaPeriodoStat("st-periodo", periodo)}
    <p class="minimo tenue" style="margin-top:-12px">${periodo === "sempre" ? T`Dal ${fmtData(s.dal)}` : T`Dal ${fmtData(s.dal)} a oggi`} · ${T`solo stampe definitive (le bozze non contano).`}</p>
    ${riquadriNumeri(s)}
    <div class="colonne"><div>
      <section><h2>${T`Chi stampa`}</h2>
        <div class="lista">${s.per_socio.map((x) => `<div class="riga"><span class="punto" style="background:${x.nome === "Comuni" ? "var(--inchiostro)" : coloreDi(x.nome)}"></span>
          <div class="flex1 piccolo"><b>${nomeSocioStat(x.nome)}</b><div class="minimo tenue">${nStampe(x.stampe)} · ${fmtOreBrevi(x.ore)} · ${fmtG(Math.round(num(x.grammi)))} g${x.fallite ? ` · <span class="debito">${x.fallite === 1 ? T`${x.fallite} non riuscita` : T`${x.fallite} non riuscite`}</span>` : ""}</div></div>
          <span class="importo piccolo">${eur(x.costo)}</span></div>`).join("")}</div>
        ${c.condivise ? `<p class="minimo tenue" style="margin-top:6px">${T`Una stampa divisa tra alcuni soci conta per ognuno di loro; ore, grammi e costo per la sua parte.`}</p>` : ""}</section>
      <section><h2>${T`Bobine più usate`}</h2>
        <div class="lista">${s.per_bobina.map((b) => `<div class="riga">${rocchetto(b.colore, num(b.rimasti) / (b.totale || 1000), 40)}
          <div class="flex1 piccolo"><b>${esc(b.nome)}</b><div class="minimo tenue">${T`usati ${fmtG(Math.round(num(b.grammi)))} g · restano ${fmtG(Math.round(num(b.rimasti)))} g`}${b.stato === "esaurito" ? ` · ${T`esaurita`}` : ""}</div></div></div>`).join("") || `<div class="vuoto">${T`Nessuna stampa.`}</div>`}</div></section>
      <section><h2>${T`Per materiale`}</h2>
        <div class="carta pila grafico">${s.per_materiale.map((m) => `<div class="barra-grafico"><span class="minimo"><b>${esc(m.materiale)}</b></span>
          <div class="barra-saldo"><div style="width:${Math.round(num(m.grammi) / maxMat * 100)}%;background:var(--accento)"></div></div><span class="minimo importo">${fmtG(Math.round(num(m.grammi)))} g</span></div>`).join("") || `<p class="minimo tenue">${T`Nessun dato.`}</p>`}</div></section>
    </div><div>
      <section><h2>${T`Mese per mese`}</h2>
        <div class="carta pila grafico">${s.per_mese.map((m) => `<div class="barra-grafico"><span class="minimo"><b>${fraseMese(m.mese).replace(/ \d+$/, "").slice(0, 3)}</b> ${m.mese.slice(2, 4)}</span>
          <div class="barra-saldo"><div style="width:${Math.round(num(m.grammi) / maxMese * 100)}%;background:var(--accento)"></div></div>
          <span class="minimo importo">${fmtG(Math.round(num(m.grammi)))} g · ${m.stampe} · ${eur(m.costo)}</span></div>`).join("") || `<p class="minimo tenue">${T`Nessun dato.`}</p>`}
          <p class="minimo tenue">${T`Grammi, numero di stampe e costo di ogni mese.`}</p></div></section>
      <section><h2>${T`Stampe non riuscite`}</h2>
        <div class="carta pila">${f.numero ? `<p class="piccolo">${T`<b>${f.numero}</b> su ${s.totali.stampe} (${f.pct}%) fallite o parziali`}</p>
          ${f.motivi.map((m) => `<div class="riga tra minimo"><span>${esc(MOTIVI_STAT()[m.motivo] || m.motivo)}</span><b>${m.volte}</b></div>`).join("")}`
          : `<p class="piccolo">${T`Nessuna stampa fallita nel periodo.`}</p>`}</div></section>
      <section><h2>${T`Curiosità`}</h2>
        <div class="lista">
          ${c.piu_lunga ? `<div class="riga tra" data-apri-stampa="${esc(c.piu_lunga.id)}" style="cursor:pointer"><span>${T`Stampa più lunga`}</span><b>${fmtOreBrevi(c.piu_lunga.ore)} · ${esc(c.piu_lunga.descrizione || c.piu_lunga.chi)}</b></div>` : ""}
          ${c.durata_media ? `<div class="riga tra"><span>${T`Durata media`}</span><b>${fmtOreBrevi(c.durata_media)}</b></div>` : ""}
          ${c.giorno_top ? `<div class="riga tra"><span>${T`Giorno con più stampe`}</span><b>${fmtData(c.giorno_top.data)} · ${c.giorno_top.stampe}</b></div>` : ""}
          <div class="riga tra"><span>${c.condivise ? T`Comuni / tra alcuni soci / personali` : T`Comuni / personali`}</span><b>${c.comuni}${c.condivise ? ` / ${c.condivise}` : ""} / ${c.personali}</b></div></div></section>
      <section><h2>${T`La macchina`}</h2>
        <div class="lista">
          <div class="riga tra"><span>${T`Ore di stampa totali`}</span><b>${fmtOreBrevi(s.macchina.ore_totali)}</b></div>
          <div class="riga tra"><span>${T`Stampe in tutto`}</span><b>${s.macchina.stampe_totali}</b></div>
          ${(s.macchina.per_ugello || []).some((u) => u.ugello !== "non_indicato" && u.stampe) ? s.macchina.per_ugello.filter((u) => u.stampe).map((u) => `<div class="riga tra"><span>${{ sinistro: T`Ugello sinistro`, destro: T`Ugello destro`, non_indicato: T`Ugello non indicato` }[u.ugello]}</span><b>${fmtOreBrevi(u.ore)} · ${nStampe(u.stampe)}</b></div>`).join("") : ""}
          <div class="riga tra"><span>${T`Foto, video e file`}</span><b>${s.file.numero} · ${fmtByte(s.file.byte)}</b></div></div>
        <p class="minimo tenue" style="margin-top:6px">${T`Le ore totali (da sempre) serviranno per i promemoria di manutenzione. Per ugello: dalla scheda tecnica della stampa (compilata dal .3mf); una stampa con tutti e due gli ugelli conta per entrambi.`}</p></section>
    </div></div>`;
  $("#st-periodo").onclick = (e) => { const v = e.target.closest("[data-v]")?.dataset.v; if (v) { salvaPeriodoStat(v); statistiche(); } };
  vista.onclick = (e) => { const sa = e.target.closest("[data-apri-stampa]")?.dataset.apriStampa; if (sa) location.hash = `#/stampa/${encodeURIComponent(sa)}`; };
}
