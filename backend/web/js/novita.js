"use strict";
// App Stampante 3D condivisa — Novità (registro delle modifiche).
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.

// ---------- Novità (changelog) ----------

function markdown(testo) {
  // Markdown essenziale: titoli, elenchi, grassetto, codice. Tutto il testo è prima "escapato".
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
  let html = "", lista = false;
  for (const riga of testo.split("\n")) {
    const li = riga.match(/^\s*[-*] (.*)$/);
    const cont = !li && lista && /^\s{2,}\S/.test(riga);
    if (cont) { html = html.replace(/<\/li>$/, " " + inline(riga.trim()) + "</li>"); continue; }
    if (!li && lista) { html += "</ul>"; lista = false; }
    if (li) { if (!lista) { html += "<ul>"; lista = true; } html += `<li>${inline(li[1])}</li>`; }
    else if (riga.startsWith("### ")) html += `<h3>${inline(riga.slice(4))}</h3>`;
    else if (riga.startsWith("## ")) html += `<h2 style="margin-top:18px">${inline(riga.slice(3))}</h2>`;
    else if (riga.startsWith("# ")) html += `<h1>${inline(riga.slice(2))}</h1>`;
    else if (riga.trim()) html += `<p class="piccolo">${inline(riga)}</p>`;
  }
  return html + (lista ? "</ul>" : "");
}

async function novita() {
  const d = await api("GET", "/changelog");
  if (TESTI) {       // in un'altra lingua: le novità dalla 1.4.0 in poi (web/lingue/novita.<lingua>.md); se il file manca, il registro italiano
    try { const r = await fetch(`/lingue/novita.${LINGUA}.md?v=${encodeURIComponent(VERSIONE_APP)}`); if (r.ok) d.testo = await r.text(); } catch { /* resta l'italiano */ }
  }
  vista.innerHTML = `<p class="tenue piccolo">${T`Versione installata: <b>${esc(d.versione)}</b>`}</p>
    <div class="carta changelog">${markdown(d.testo)}</div>
    <a href="#/home" class="piccolo">${T`← Torna alla Home`}</a>`;
}
