"use strict";
// App Stampante 3D condivisa — lettore dei .3mf per il visualizzatore 3D (1.4.0). È un Web Worker: lavora a parte, così la
// pagina resta fluida. Sta fuori da web/js/ perché non lo carica index.html ma visualizzatore.js.
// Riceve {blob, piatto, modo}; risponde {avanzamento}, {errore, vuoto} oppure {ok, modo, modi, piatti, piatto, …}.
//   modo "stampa":  dal G-code (.gcode.3mf). Pareti esterne unite strato per strato in una superficie continua.
//   modo "modello": dalla forma dei progetti (.3mf di Bambu Studio e generici).
// Il file arriva da un socio: è solo dati, con limiti contati mentre si legge. Non lascia mai il dispositivo.
//
// G-code: un tratto = 16 byte: x1 y1 x2 y2 z (uint16, 1/200 mm) · altezza, larghezza (1/100 mm) · filamento · tipo · 2 liberi.
const MAX_TESTO = 600e6, MAX_TRIANGOLI = 4e6, MAX_TRATTI = 3e6, MAX_INTERNI = 5e6, SCALA = 200, BORDO = 20;
const PARETE = 0, FACCIA = 1, SUPPORTO = 2, TORRE = 3, INTERNO = 4, SALTA = 255;
const TIPI = { "Outer wall": PARETE, "Overhang wall": PARETE, "Top surface": FACCIA, "Bottom surface": FACCIA, "Ironing": SALTA,
  "Support": SUPPORTO, "Support interface": SUPPORTO, "Support transition": SUPPORTO, "Brim": SUPPORTO, "Skirt": SUPPORTO,
  "Prime tower": TORRE, "Custom": SALTA };
const COPRIBILI = new Set(["Inner wall", "Gap infill", "Floating vertical shell"]), MAPPA = 600, PASSO = 0.5;   // pareti interne: si disegnano solo se restano scoperte

async function indice(blob) {
  const coda = new Uint8Array(await blob.slice(Math.max(0, blob.size - 65557)).arrayBuffer()), d = new DataView(coda.buffer);
  let p = coda.length - 22;
  while (p >= 0 && d.getUint32(p, true) !== 0x06054b50) p--;
  if (p < 0) throw new Error("Non è un file .3mf valido");
  const n = d.getUint16(p + 10, true), dim = d.getUint32(p + 12, true), da = d.getUint32(p + 16, true);
  if (n === 0xffff || da === 0xffffffff) throw new Error("File .3mf di un formato non gestito (ZIP64)");
  if (da + dim > blob.size || dim > 16e6) throw new Error("Il file .3mf è danneggiato");
  const c = new DataView(await blob.slice(da, da + dim).arrayBuffer()), f = new Map(), td = new TextDecoder();
  for (let i = 0, q = 0; i < n; i++) {
    if (q + 46 > dim || c.getUint32(q, true) !== 0x02014b50) throw new Error("Il file .3mf è danneggiato");
    const ln = c.getUint16(q + 28, true);
    f.set(td.decode(new Uint8Array(c.buffer, q + 46, ln)), { met: c.getUint16(q + 10, true), comp: c.getUint32(q + 20, true), dim: c.getUint32(q + 24, true), off: c.getUint32(q + 42, true) });
    q += 46 + ln + c.getUint16(q + 30, true) + c.getUint16(q + 32, true);
  }
  return f;
}
async function flusso(blob, v) {
  const t = new DataView(await blob.slice(v.off, v.off + 30).arrayBuffer());
  if (t.byteLength < 30 || t.getUint32(0, true) !== 0x04034b50) throw new Error("Il file .3mf è danneggiato");
  const da = v.off + 30 + t.getUint16(26, true) + t.getUint16(28, true), s = blob.slice(da, da + v.comp).stream();
  if (v.met === 0) return s;
  if (v.met !== 8) throw new Error("Compressione non gestita");
  return s.pipeThrough(new DecompressionStream("deflate-raw"));
}

class Tratti {               // cresce a blocchi, senza raddoppiare la memoria
  constructor() { this.blocchi = []; this.n = 0; this.nuovo(); }
  nuovo() { const b = new ArrayBuffer(16 * 65536); this.blocchi.push(b); this.a = new Uint16Array(b); this.b = new Uint8Array(b); this.k = 0; }
  metti(x1, y1, x2, y2, z, h, w, f, t) {
    if (this.k === 65536) this.nuovo();
    const i = this.k * 8, j = this.k * 16, q = (v) => Math.max(0, Math.min(65535, Math.round((v + BORDO) * SCALA)));
    this.a[i] = q(x1); this.a[i + 1] = q(y1); this.a[i + 2] = q(x2); this.a[i + 3] = q(y2); this.a[i + 4] = Math.max(0, Math.min(65535, Math.round(z * SCALA)));
    this.b[j + 10] = Math.min(255, Math.round(h * 100)); this.b[j + 11] = Math.min(255, Math.round(w * 100)); this.b[j + 12] = f; this.b[j + 13] = t;
    this.k++; this.n++;
  }
  unisci() {
    const r = new Uint8Array(this.n * 16);
    this.blocchi.forEach((b, i) => r.set(i === this.blocchi.length - 1 ? new Uint8Array(b, 0, this.k * 16) : new Uint8Array(b), i * 16 * 65536));
    this.blocchi = []; return r.buffer;
  }
}

class Interprete {
  constructor() {
    this.x = this.y = this.z = this.e = 0; this.h = 0.2; this.w = 0.42; this.fil = 0; this.primo = null; this.tipo = SALTA; this.rel = true; this.finito = false;
    this.pelle = new Tratti(); this.dentro = new Tratti(); this.extra = new Tratti(); this.pareti = new Tratti(); this.strati = []; this.colori = []; this.usati = new Set(); this.presenti = new Set();
    this.min = [1e9, 1e9]; this.max = [-1e9, -1e9, 0]; this.letti = 0; this.originali = 0; this.senzaInterni = false; this.pend = null; this.copri = false; this.mappa = new Int32Array(MAPPA * MAPPA); this.giroM = 1; this.attesa = []; this.nuovi = []; this.td = new TextDecoder();
  }
  // tratti quasi allineati diventano uno solo (scarto massimo 0,012 mm): meno lavoro per il telefono
  scarica() {
    const p = this.pend; if (!p) return; this.pend = null;
    if (p.t < SUPPORTO || p.t === INTERNO) { const n = Math.ceil(Math.hypot(p.x2 - p.x1, p.y2 - p.y1) / 0.4); for (let i = 0; i <= n; i++) { const g = this.casella(p, n ? i / n : 0); if (g >= 0) this.mappa[g] = this.giroM; } if (p.c) this.nuovi.push(p); }
    if (p.t === INTERNO) {
      if (this.strati.length === 1) this.pelle.metti(p.x1, p.y1, p.x2, p.y2, p.z, p.h, p.w, p.f, FACCIA);     // il primo strato si vede tutto da sotto
      if (this.dentro.n >= MAX_INTERNI) { this.senzaInterni = true; return; }
      this.dentro.metti(p.x1, p.y1, p.x2, p.y2, p.z, p.h, p.w, p.f, p.t);
    } else {
      if (this.pelle.n + this.extra.n + this.pareti.n >= MAX_TRATTI) throw new Error("Modello troppo complesso da mostrare qui");
      (p.t === PARETE ? this.pareti : p.t >= SUPPORTO ? this.extra : this.pelle).metti(p.x1, p.y1, p.x2, p.y2, p.z, p.h, p.w, p.f, p.t);
    }
  }
  casella(p, t) { const x = Math.floor((p.x1 + (p.x2 - p.x1) * t + BORDO) / PASSO), y = Math.floor((p.y1 + (p.y2 - p.y1) * t + BORDO) / PASSO); return x >= 0 && y >= 0 && x < MAPPA && y < MAPPA ? y * MAPPA + x : -1; }
  scoperte() {                                // le pareti interne dello strato prima che questo strato non ha coperto
    for (const p of this.attesa) if ([0.1, 0.5, 0.9].some((t) => { const g = this.casella(p, t); return g >= 0 && this.mappa[g] !== this.giroM; }) && this.pelle.n < MAX_TRATTI) this.pelle.metti(p.x1, p.y1, p.x2, p.y2, p.z, p.h, p.w, p.f, FACCIA);
    this.attesa = this.nuovi; this.nuovi = []; this.giroM++;
  }
  tratto(x1, y1, x2, y2) {
    this.originali++;
    const p = this.pend, t = this.tipo;
    if (p && p.t === t && p.c === this.copri && p.f === this.fil && p.z === this.z && p.h === this.h && Math.abs(p.w - this.w) < 0.06 && p.x2 === x1 && p.y2 === y1 && p.via.length < 40) {
      const dx = x2 - p.x1, dy = y2 - p.y1, l = Math.hypot(dx, dy);
      if (l > 1e-6 && dx * (p.x2 - p.x1) + dy * (p.y2 - p.y1) > 0 && (x2 - x1) * dx + (y2 - y1) * dy > 0) {
        let bene = Math.abs((x1 - p.x1) * dy - (y1 - p.y1) * dx) / l < 0.012;
        for (let i = 0; bene && i < p.via.length; i += 2) bene = Math.abs((p.via[i] - p.x1) * dy - (p.via[i + 1] - p.y1) * dx) / l < 0.012;
        if (bene) { p.via.push(x1, y1); p.x2 = x2; p.y2 = y2; return this.misura(x2, y2, t); }
      }
    }
    this.scarica();
    this.pend = { x1, y1, x2, y2, z: this.z, h: this.h, w: this.w, f: this.fil, t, c: this.copri, via: [] };
    this.usati.add(this.fil); this.presenti.add(t);
    this.misura(x1, y1, t); this.misura(x2, y2, t);
  }
  misura(x, y, t) {
    if (t !== PARETE) return; const m = this.w / 2;
    if (x - m < this.min[0]) this.min[0] = x - m; if (x + m > this.max[0]) this.max[0] = x + m;
    if (y - m < this.min[1]) this.min[1] = y - m; if (y + m > this.max[1]) this.max[1] = y + m;
    if (this.z > this.max[2]) this.max[2] = this.z;
  }
  arco(x2, y2, i, j, orario) {
    const x1 = this.x, y1 = this.y, cx = x1 + i, cy = y1 + j, r = Math.hypot(i, j);
    let a = Math.atan2(y1 - cy, x1 - cx), da = Math.atan2(y2 - cy, x2 - cx) - a;
    if (orario && da >= -1e-9) da -= 2 * Math.PI; if (!orario && da <= 1e-9) da += 2 * Math.PI;
    const n = Math.max(1, Math.min(180, Math.ceil(Math.abs(da) / (2 * Math.acos(Math.max(0.5, 1 - 0.02 / Math.max(r, 0.03)))))));
    let px = x1, py = y1;
    for (let k = 1; k <= n; k++) { const qx = k === n ? x2 : cx + r * Math.cos(a + da * k / n), qy = k === n ? y2 : cy + r * Math.sin(a + da * k / n); this.tratto(px, py, qx, qy); px = qx; py = qy; }
  }
  chiudiStrato() { this.scarica(); this.scoperte(); const s = this.strati[this.strati.length - 1]; if (s) { s.pelle = this.pelle.n; s.dentro = this.dentro.n; s.extra = this.extra.n; s.pareti = this.pareti.n; } }
  commento(s) {
    if (s.startsWith("; FEATURE: ")) { const n = s.slice(11).trim(); this.tipo = n in TIPI ? TIPI[n] : INTERNO; this.copri = COPRIBILI.has(n); }
    else if (s.startsWith("; CHANGE_LAYER")) { this.chiudiStrato(); this.strati.push({ z: 0, pelle: this.pelle.n, dentro: this.dentro.n, extra: this.extra.n, pareti: this.pareti.n }); }
    else if (s.startsWith("; Z_HEIGHT: ")) { const v = +s.slice(12); if (this.strati.length && Number.isFinite(v)) this.strati[this.strati.length - 1].z = v; }
    else if (s.startsWith("; LAYER_HEIGHT: ")) { const v = +s.slice(16); if (v > 0 && v < 2) this.h = v; }
    else if (s.startsWith("; filament_colour = ")) this.colori = s.slice(20).split(";").map((c) => (/^#[0-9a-f]{6}/i.exec(c.trim()) || ["#9AA0A6"])[0]);
    else if (s.startsWith("; filament: ") && this.primo === null) { this.primo = parseInt(s.slice(12), 10) - 1; if (this.primo >= 0) this.fil = Math.min(31, this.primo); }
    else if (s.startsWith("; MACHINE_END_GCODE_START")) this.finito = true;
  }
  riga(b, da, a) {
    while (da < a && (b[da] === 32 || b[da] === 9)) da++;       // il codice d'avvio della stampante è rientrato
    if (da >= a) return;
    const c = b[da];
    if (c === 59) {
      if (b[da + 1] !== 32) return;
      if (b[da + 2] === 76 && b[da + 3] === 73) { const v = +this.testo(b, da + 14, a); if (v > 0 && v < 3) this.w = v; return; }   // LINE_WIDTH, frequentissima
      const k = b[da + 2]; if (k === 70 || k === 67 || k === 90 || k === 76 || k === 77 || k === 102) this.commento(this.testo(b, da, Math.min(a, da + 4000)));
      return;
    }
    if (c === 84) { const n = parseInt(this.testo(b, da + 1, a), 10); if (n >= 0 && n < 32) { this.scarica(); this.fil = n; } return; }
    if (c === 77) { if (b[da + 1] === 56 && a - da >= 3 && !(b[da + 3] >= 48 && b[da + 3] <= 57)) { if (b[da + 2] === 51) this.rel = true; else if (b[da + 2] === 50) this.rel = false; } return; }
    if (c !== 71) return;
    let p = da + 1, g = 0, cifre = 0;
    while (p < a && b[p] >= 48 && b[p] <= 57) { g = g * 10 + b[p++] - 48; cifre++; }
    if (!cifre || b[p] === 46 || !(g <= 3 || g === 92)) return;
    let X = NaN, Y = NaN, Z = NaN, E = NaN, I = 0, J = 0;
    while (p < a) {
      const l = b[p++]; if (l === 59) break; if (l === 32 || l === 13) continue;
      let seg = 1, v = 0, d = 0, num = false;
      if (b[p] === 45) { seg = -1; p++; } else if (b[p] === 43) p++;
      for (; p < a; p++) { const k = b[p]; if (k >= 48 && k <= 57) { v = v * 10 + k - 48; d *= 10; num = true; } else if (k === 46 && !d) d = 1; else break; }
      if (!num) continue; v = seg * v / (d || 1);
      if (l === 88) X = v; else if (l === 89) Y = v; else if (l === 90) Z = v; else if (l === 69) E = v; else if (l === 73) I = v; else if (l === 74) J = v;
    }
    if (g === 92) { if (E === E) this.e = E; return; }
    const nx = X === X ? X : this.x, ny = Y === Y ? Y : this.y; if (Z === Z) this.z = Z;
    let est = 0; if (E === E) { est = this.rel ? E : E - this.e; this.e = E; }
    if (!(Math.abs(nx) < 2000 && Math.abs(ny) < 2000 && Math.abs(this.z) < 2000)) throw new Error("G-code con misure non valide");
    if (est > 0 && this.tipo !== SALTA && this.strati.length && (nx !== this.x || ny !== this.y)) {
      if (g >= 2) this.arco(nx, ny, I, J, g === 2); else this.tratto(this.x, this.y, nx, ny);
    }
    this.x = nx; this.y = ny;
  }
  testo(b, da, a) { let s = ""; if (a - da > 60) return this.td.decode(b.subarray(da, a)); for (let i = da; i < a; i++) s += String.fromCharCode(b[i]); return s; }
}

// Dalle pareti esterne a una superficie continua. Per ogni tratto: bordo esterno in alto, punto corrispondente sul bordo
// dello strato sotto, e le normali vere (con la pendenza) ai quattro angoli. 44 byte: 8 uint16 xy, z, altezza, filamento, 4 normali int16
// (con normali a 8 bit sulle curve si vedevano strisce verticali).
function superficie(buf, strati) {
  const A = new Uint16Array(buf), B = new Uint8Array(buf), n = A.length / 8, out = new ArrayBuffer(n * 44), U = new Uint16Array(out), U8 = new Uint8Array(out), S = new Int16Array(out);
  const LATO = 220, C = 1.5, testa = new Int32Array(LATO * LATO), PI = 0.05;
  const sx = new Float32Array(n * 2), sy = new Float32Array(n * 2), N = new Float32Array(n * 6), nx = new Float32Array(n), ny = new Float32Array(n), lung = new Float32Array(n), M = new Float32Array(n * 6);
  const X = (i) => A[i] / SCALA, cella = (v) => Math.max(0, Math.min(LATO - 1, (v / C) | 0));
  let prossimo = new Int32Array(1024), chi = new Int32Array(1024), usate = 0, sotto = false;
  for (let s = 0, da = 0; s < strati.length; s++) {
    const a = strati[s].pareti; if (a === da) continue;
    // 1. percorsi: tratti attaccati uno all'altro
    const perc = []; for (let i = da, p = da; i < a; i++) if (i + 1 === a || A[i * 8 + 2] !== A[i * 8 + 8] || A[i * 8 + 3] !== A[i * 8 + 9]) { perc.push(p, i + 1); p = i + 1; }
    // 2. fasce orizzontali per il conteggio pari/dispari: dice da che parte è il pieno
    const fasce = new Map(); for (let i = da; i < a; i++) { const y1 = X(i * 8 + 1), y2 = X(i * 8 + 3); for (let k = Math.floor(Math.min(y1, y2)); k <= Math.floor(Math.max(y1, y2)); k++) { let f = fasce.get(k); if (!f) fasce.set(k, f = []); f.push(i); } }
    const dentro = (x, y) => { let c = 0; for (const i of fasce.get(Math.floor(y)) || []) { const y1 = X(i * 8 + 1), y2 = X(i * 8 + 3); if ((y1 > y) !== (y2 > y) && x < X(i * 8) + (y - y1) / (y2 - y1) * (X(i * 8 + 2) - X(i * 8))) c ^= 1; } return c; };
    for (let q = 0; q < perc.length; q += 2) {
      const i0 = perc[q], i1 = perc[q + 1], m = i1 - i0; let voti = 0;
      const prove = Math.min(5, m);
      for (let v = 0; v < prove; v++) {
        const i = i0 + Math.floor((v + 0.5) * m / prove), dx = X(i * 8 + 2) - X(i * 8), dy = X(i * 8 + 3) - X(i * 8 + 1), l = Math.hypot(dx, dy) || 1, mx = X(i * 8) + dx * 0.47, my = X(i * 8 + 1) + dy * 0.47 + 0.0013;
        voti += dentro(mx - dy / l * PI, my + dx / l * PI) - dentro(mx + dy / l * PI, my - dx / l * PI);
      }
      const verso = voti >= 0 ? 1 : -1;       // 1: pieno a sinistra, quindi fuori a destra
      for (let i = i0; i < i1; i++) { const dx = X(i * 8 + 2) - X(i * 8), dy = X(i * 8 + 3) - X(i * 8 + 1), l = Math.hypot(dx, dy) || 1; lung[i] = l; nx[i] = dy / l * verso; ny[i] = -dx / l * verso; }
      const chiuso = m > 2 && Math.hypot(X(i0 * 8) - X((i1 - 1) * 8 + 2), X(i0 * 8 + 1) - X((i1 - 1) * 8 + 3)) < 0.35;
      for (let i = i0; i < i1; i++) for (let e = 0; e < 2; e++) {
        const j = e ? (i + 1 < i1 ? i + 1 : chiuso ? i0 : i) : (i > i0 ? i - 1 : chiuso ? i1 - 1 : i), c = nx[i] * nx[j] + ny[i] * ny[j], r = B[i * 16 + 11] / 200;
        const li = lung[i] + 1e-3, lj = lung[j] + 1e-3; let ax = (nx[i] * lj + nx[j] * li) / (li + lj) * 2, ay = (ny[i] * lj + ny[j] * li) / (li + lj) * 2; const l = Math.hypot(ax, ay); if (l < 0.5) { ax = nx[i]; ay = ny[i]; } else { ax /= l; ay /= l; }
        const k = r / Math.max(0.5, ax * nx[i] + ay * ny[i]), v = i * 2 + e; sx[v] = X(i * 8 + e * 2) + ax * k; sy[v] = X(i * 8 + 1 + e * 2) + ay * k;
        const liscio = c > 0.72; N[v * 3] = liscio ? ax : nx[i]; N[v * 3 + 1] = liscio ? ay : ny[i]; N[v * 3 + 2] = 0;
      }
    }
    // 3. il punto più vicino sul bordo dello strato sotto, dalla stessa parte del pezzo
    for (let i = da; i < a; i++) {
      const h = B[i * 16 + 10] / 100, o = i * 22, zq = A[i * 8 + 4];
      for (let e = 0; e < 2; e++) {
        const v = i * 2 + e, px = sx[v], py = sy[v], hx = N[v * 3], hy = N[v * 3 + 1]; let best = 2.25, bi = -1, bt = 0;
        if (sotto) { const cx = cella(px), cy = cella(py);
          for (let gx = Math.max(0, cx - 1); gx <= Math.min(LATO - 1, cx + 1); gx++) for (let gy = Math.max(0, cy - 1); gy <= Math.min(LATO - 1, cy + 1); gy++)
            for (let k = testa[gy * LATO + gx]; k; k = prossimo[k]) {
              const j = chi[k]; if (nx[j] * nx[i] + ny[j] * ny[i] < 0.35) continue;
              const x1 = sx[j * 2], y1 = sy[j * 2], dx = sx[j * 2 + 1] - x1, dy = sy[j * 2 + 1] - y1, l2 = dx * dx + dy * dy, t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0, ex = x1 + dx * t - px, ey = y1 + dy * t - py, d = ex * ex + ey * ey;
              if (d < best) { best = d; bi = j; bt = t; }
            } }
        let qx = px, qy = py, bx = hx, by = hy, bz = 0, w = 0;
        if (bi >= 0) { const j = bi * 2; qx = sx[j] + (sx[j + 1] - sx[j]) * bt; qy = sy[j] + (sy[j + 1] - sy[j]) * bt; w = (qx - px) * hx + (qy - py) * hy; }
        const l = Math.hypot(h, w) || 1, ux = hx * h / l, uy = hy * h / l, uz = w / l; bx = ux; by = uy; bz = uz;
        if (bi >= 0) { const j = bi * 6, mx = N[j] + (N[j + 3] - N[j]) * bt, my = N[j + 1] + (N[j + 4] - N[j + 1]) * bt, mz = N[j + 2] + (N[j + 5] - N[j + 2]) * bt, ml = Math.hypot(mx, my, mz) || 1; if ((mx * ux + my * uy + mz * uz) / ml > 0.6) { bx = mx / ml; by = my / ml; bz = mz / ml; } }
        U[o + e * 2] = Math.round(px * SCALA); U[o + 1 + e * 2] = Math.round(py * SCALA); U[o + 4 + e * 2] = Math.round(qx * SCALA); U[o + 5 + e * 2] = Math.round(qy * SCALA);
        // la normale di questo strato, un po' ammorbidita con quella sotto, serve anche allo strato sopra
        let fx = ux + bx * 0.6, fy = uy + by * 0.6, fz = uz + bz * 0.6; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
        S[o + 16 + e * 3] = bx * 32767; S[o + 17 + e * 3] = by * 32767; S[o + 18 + e * 3] = bz * 32767; N2[e * 3] = fx; N2[e * 3 + 1] = fy; N2[e * 3 + 2] = fz;
      }
      U[o + 8] = zq; U8[i * 44 + 18] = B[i * 16 + 10]; U8[i * 44 + 19] = B[i * 16 + 12];
      N.set(N2, i * 6);
    }
    // 3b. le pendenze oscillano un po' da un tratto all'altro: si ammorbidiscono lungo la parete, lasciando vivi gli spigoli
    for (let giro = 0; giro < 1; giro++) {
      for (let q = 0; q < perc.length; q += 2) { const i0 = perc[q], i1 = perc[q + 1], tot = (i1 - i0) * 2, base = i0 * 6;
        for (let v = 0; v < tot; v++) { const o = base + v * 3, x = N[o], y = N[o + 1], z = N[o + 2]; let a1 = x * 2, a2 = y * 2, a3 = z * 2;
          for (const k of [v - 2, v - 1, v + 1, v + 2]) { if (k < 0 || k >= tot) continue; const r = base + k * 3, d = Math.hypot(sx[i0 * 2 + k] - sx[i0 * 2 + v], sy[i0 * 2 + k] - sy[i0 * 2 + v]), c = N[r] * x + N[r + 1] * y + N[r + 2] * z; if (c < 0.9 || d > 2) continue; const w = 1 - d / 2; a1 += N[r] * w; a2 += N[r + 1] * w; a3 += N[r + 2] * w; }
          const l = Math.hypot(a1, a2, a3) || 1; M[o] = a1 / l; M[o + 1] = a2 / l; M[o + 2] = a3 / l; } }
      N.set(M.subarray(da * 6, a * 6), da * 6);
    }
    for (let i = da; i < a; i++) for (let k = 0; k < 6; k++) S[i * 22 + 10 + k] = N[i * 6 + k] * 32767;
    // 4. la griglia di questo strato, per quello sopra
    testa.fill(0); usate = 0; sotto = true;
    for (let i = da; i < a; i++) {
      const x1 = sx[i * 2], y1 = sy[i * 2], dx = sx[i * 2 + 1] - x1, dy = sy[i * 2 + 1] - y1, passi = Math.ceil(Math.hypot(dx, dy) / (C * 0.5)); let u = -1;
      for (let k = 0; k <= passi; k++) { const t = passi ? k / passi : 0, g = cella(y1 + dy * t) * LATO + cella(x1 + dx * t); if (g === u) continue; u = g; usate++;
        if (usate >= chi.length) { const p = new Int32Array(chi.length * 2), c = new Int32Array(chi.length * 2); p.set(prossimo); c.set(chi); prossimo = p; chi = c; }
        chi[usate] = i; prossimo[usate] = testa[g]; testa[g] = usate; }
    }
    da = a;
  }
  return out;
}
const N2 = new Float32Array(6);

// ---------- G-code ----------
async function leggiStampa(blob, z, piatti, scelto) {
  const piatto = piatti.includes(scelto) ? scelto : piatti[0], v = z.get(`Metadata/plate_${piatto}.gcode`);
  const r = (await flusso(blob, v)).getReader(), it = new Interprete(); let resto = new Uint8Array(0), letti = 0, ultimo = 0;
  for (;;) {
    const { done, value } = await r.read(); if (done) break;
    letti += value.length; if (letti > MAX_TESTO) { r.cancel().catch(() => {}); throw new Error("File troppo grande da aprire"); }
    let b = value; if (resto.length) { b = new Uint8Array(resto.length + value.length); b.set(resto); b.set(value, resto.length); }
    let da = 0;
    for (let a; !it.finito && (a = b.indexOf(10, da)) >= 0; da = a + 1) if (a > da) it.riga(b, da, a);
    if (it.finito) { r.cancel().catch(() => {}); break; }
    resto = b.slice(da); if (resto.length > 4e6) throw new Error("G-code illeggibile");
    const ora = performance.now(); if (ora - ultimo > 150) { ultimo = ora; postMessage({ avanzamento: Math.min(0.99, letti / (v.dim || letti)) }); }
  }
  if (!it.finito && resto.length) it.riga(resto, 0, resto.length);
  it.chiudiStrato(); it.chiudiStrato();      // la seconda volta: sopra l'ultimo strato non c'è niente
  if (!it.pelle.n && !it.pareti.n) throw new Error("Nel G-code non ci sono tratti da mostrare");
  if (it.max[2] === 0) { it.min = [0, 0]; it.max = [256, 256, it.strati[it.strati.length - 1].z || 1]; }
  const pelle = it.pelle.unisci(), dentro = it.dentro.unisci(), extra = it.extra.unisci(), pareti = superficie(it.pareti.unisci(), it.strati);
  return [{ piatto, pelle, dentro, extra, pareti, strati: it.strati, colori: it.colori, usati: [...it.usati].sort((a, b) => a - b), tipi: [...it.presenti],
    min: it.min, max: it.max, avvisi: it.senzaInterni ? ["Modello molto grande: l'interno degli ultimi strati non è mostrato"] : [] }, [pelle, dentro, extra, pareti]];
}

// ---------- progetti: la forma vera, dai triangoli ----------
const TAVOLOZZA = ["#E0651F", "#2F5DA8", "#2F7A3A", "#8A4FBF", "#D9A514", "#13838F", "#B0361F", "#6B6056"];
const TESTI = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" }, UNITA = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const ATTR = (t, n) => { const m = new RegExp("(?:^|\\s)" + n + '="([^"]*)"').exec(t); return m ? m[1] : null; };
const pulito = (s) => (s == null ? s : s.replace(/&(amp|lt|gt|quot|apos);/g, (x) => TESTI[x]));
const esadecimale = (c) => (/^#[0-9a-f]{6}/i.exec(c || "") || [null])[0];
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], matrice = (s) => { const a = s ? s.trim().split(/\s+/).map(Number) : ID; return a.length === 12 && a.every(Number.isFinite) ? a : ID; };
const componi = (a, b) => { const r = []; for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j] + (i === 3 ? b[9 + j] : 0)); return r; };

async function testo(blob, v, conto) {
  const r = (await flusso(blob, v)).getReader(), td = new TextDecoder(), p = [];
  for (;;) { const { done, value } = await r.read(); if (done) break; conto.n += value.length; if (conto.n > MAX_TESTO / 2) { r.cancel().catch(() => {}); throw new Error("File troppo grande da aprire"); } p.push(td.decode(value, { stream: true })); }
  p.push(td.decode()); return p.join("");
}
async function haForma(blob, z) {             // c'è almeno un triangolo? (i .gcode.3mf di Bambu Studio non ne hanno)
  let letti = 0;
  for (const [, v] of [...z].filter(([n]) => /\.model$/i.test(n)).sort((a, b) => b[1].dim - a[1].dim).slice(0, 20)) {
    const r = (await flusso(blob, v)).getReader(), td = new TextDecoder(); let coda = "";
    for (;;) { const { done, value } = await r.read(); if (done) break; letti += value.length; const t = coda + td.decode(value, { stream: true }); if (t.includes("<triangle ")) { r.cancel().catch(() => {}); return true; } coda = t.slice(-12); if (letti > MAX_TESTO / 2) { r.cancel().catch(() => {}); return false; } }
  }
  return false;
}
function maglia(x) {
  const V = [], T = []; let m; const rv = /<vertex\s([^>]*?)\/?>/g, rt = /<triangle\s([^>]*?)\/?>/g, v3 = /^x="([^"]+)" y="([^"]+)" z="([^"]+)"/, t3 = /^v1="(\d+)" v2="(\d+)" v3="(\d+)"/;
  while ((m = rv.exec(x))) { const k = v3.exec(m[1]) || [0, ATTR(m[1], "x"), ATTR(m[1], "y"), ATTR(m[1], "z")]; V.push(+k[1], +k[2], +k[3]); }
  while ((m = rt.exec(x))) { const k = t3.exec(m[1]) || [0, ATTR(m[1], "v1") ?? NaN, ATTR(m[1], "v2") ?? NaN, ATTR(m[1], "v3") ?? NaN]; T.push(+k[1], +k[2], +k[3]); if (T.length > MAX_TRIANGOLI * 3) throw new Error("Modello troppo complesso da mostrare qui"); }
  const n = V.length / 3; for (const v of V) if (!(Math.abs(v) < 1e6)) throw new Error("Il modello contiene misure non valide");
  for (const t of T) if (!(t < n)) throw new Error("Il modello è danneggiato");
  return { V, T };
}
function modello(x) {
  const mt = new Map(), og = new Map(), it = []; let m; const rb = /<(?:\w+:)?basematerials\s([^>]*)>([\s\S]*?)<\/(?:\w+:)?basematerials>/g;
  while ((m = rb.exec(x))) mt.set(ATTR(m[1], "id"), [...m[2].matchAll(/displaycolor="([^"]*)"/g)].map((k) => esadecimale(k[1])));
  const ro = /<object\s([^>]*)>/g;
  while ((m = ro.exec(x))) {
    const fine = x.indexOf("</object>", ro.lastIndex); if (fine < 0) throw new Error("Il modello è danneggiato");
    const c = x.slice(ro.lastIndex, fine), o = { nome: pulito(ATTR(m[1], "name")), tipo: ATTR(m[1], "type"), pid: ATTR(m[1], "pid"), pi: +(ATTR(m[1], "pindex") || 0), comp: [] };
    if (c.includes("<mesh")) o.mesh = maglia(c);
    else for (const k of c.matchAll(/<component\s([^>]*?)\/?>/g)) o.comp.push({ file: ATTR(k[1], "p:path"), id: ATTR(k[1], "objectid"), t: matrice(ATTR(k[1], "transform")) });
    og.set(ATTR(m[1], "id"), o); ro.lastIndex = fine;
  }
  for (const k of x.matchAll(/<item\s([^>]*?)\/?>/g)) it.push({ id: ATTR(k[1], "objectid"), t: matrice(ATTR(k[1], "transform")), stampa: ATTR(k[1], "printable") !== "0" });
  return { mt, og, it, unita: UNITA[ATTR((/<model\s([^>]*)>/.exec(x) || [])[1] || "", "unit") || "millimeter"] || 1, dipinto: x.includes("paint_color=") };
}
// posizioni e normali per il disegno: lisce sulle curve, nette sugli spigoli
function sfaccetta({ V, T }, t, P, S, da) {     // un vertice = 20 byte: xyz float, normale int16, colore, 1 libero
  const n = V.length / 3, W = new Float32Array(V.length), A = new Float32Array(V.length), F = new Float32Array(T.length);
  for (let i = 0; i < n; i++) { const x = V[i * 3], y = V[i * 3 + 1], w = V[i * 3 + 2]; for (let j = 0; j < 3; j++) W[i * 3 + j] = x * t[j] + y * t[3 + j] + w * t[6 + j] + t[9 + j]; }
  // vertici ripetuti nello stesso punto (capita spesso nei modelli fatti per unioni e tagli): contano come uno solo
  const bit = Math.max(4, Math.ceil(Math.log2(n * 2 + 1))), massa = (1 << bit) - 1, tab = new Int32Array(1 << bit), U = new Int32Array(n), q = (v) => Math.round(v * 1000) | 0;
  for (let i = 0; i < n; i++) {
    const x = q(W[i * 3]), y = q(W[i * 3 + 1]), w = q(W[i * 3 + 2]); let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(w, 83492791); h = (h ^ (h >>> 15)) & massa;
    for (;;) { const k = tab[h] - 1; if (k < 0) { tab[h] = i + 1; U[i] = i; break; } if (q(W[k * 3]) === x && q(W[k * 3 + 1]) === y && q(W[k * 3 + 2]) === w) { U[i] = k; break; } h = (h + 1) & massa; }
  }
  const sottile = new Uint8Array(T.length / 3);
  for (let i = 0; i < T.length; i += 3) {
    const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3, ux = W[b] - W[a], uy = W[b + 1] - W[a + 1], uz = W[b + 2] - W[a + 2], vx = W[c] - W[a], vy = W[c + 1] - W[a + 1], vz = W[c + 2] - W[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1; F[i] = x / l; F[i + 1] = y / l; F[i + 2] = z / l;
    // ogni faccia pesa quanto l'angolo che occupa nel vertice: con l'area, le strisce lunghe e sottili sporcano le curve
    const wx = vx - ux, wy = vy - uy, wz = vz - uz, lu = Math.hypot(ux, uy, uz) || 1, lv = Math.hypot(vx, vy, vz) || 1, lw = Math.hypot(wx, wy, wz) || 1, ac = (v) => Math.acos(Math.max(-1, Math.min(1, v)));
    const pa = ac((ux * vx + uy * vy + uz * vz) / (lu * lv)), pb = ac(-(ux * wx + uy * wy + uz * wz) / (lu * lw)), pc = Math.max(0, Math.PI - pa - pb);
    // un triangolo alto pochi millesimi ha una direzione casuale: pesa quasi niente e prende la luce dai vicini
    const alto = l / Math.max(lu, lv, lw), fido = Math.min(1, alto / 0.05) ** 2; if (alto < 0.02) sottile[i / 3] = 1;
    for (const [j, w] of [[0, pa], [1, pb], [2, pc]]) { const k = U[T[i + j]] * 3; A[k] += F[i] * w * fido; A[k + 1] += F[i + 1] * w * fido; A[k + 2] += F[i + 2] * w * fido; }
  }
  for (let i = 0; i < T.length; i++) {
    const v = T[i] * 3, m = U[T[i]] * 3, f = i - (i % 3), o = (da + i) * 5; let x = A[m], y = A[m + 1], z = A[m + 2]; const l = Math.hypot(x, y, z); if (l > 1e-6) { x /= l; y /= l; z /= l; }
    if (l <= 1e-6 || !sottile[f / 3] && x * F[f] + y * F[f + 1] + z * F[f + 2] < 0.8) { x = F[f]; y = F[f + 1]; z = F[f + 2]; }
    P[o] = W[v]; P[o + 1] = W[v + 1]; P[o + 2] = W[v + 2]; S[o * 2 + 6] = x * 32767; S[o * 2 + 7] = y * 32767; S[o * 2 + 8] = z * 32767;
  }
}
async function leggiModello(blob, z, scelto) {
  const conto = { n: 0 }, leggi = async (n) => (z.has(n) ? testo(blob, z.get(n), conto) : null), cache = new Map(), avvisi = new Set();
  const mod = async (n) => { n = n.replace(/^\//, ""); if (!cache.has(n)) { const x = await leggi(n); if (x == null) throw new Error("Il modello è incompleto"); cache.set(n, modello(x)); postMessage({ avanzamento: Math.min(0.9, cache.size / (cache.size + 2)) }); } return cache.get(n); };
  const rel = await leggi("_rels/.rels"), radice = (rel && [...rel.matchAll(/<Relationship\s([^>]*)>/g)].map((k) => k[1]).filter((k) => /3dmodel"/.test(k)).map((k) => ATTR(k, "Target"))[0]) || "3D/3dmodel.model";
  let ps = {}; try { ps = JSON.parse(await leggi("Metadata/project_settings.config") || "{}") || {}; } catch { /* senza impostazioni: restano i colori del modello */ }
  const ms = await leggi("Metadata/model_settings.config") || "", col = Array.isArray(ps.filament_colour) ? ps.filament_colour.map(esadecimale) : [];
  const est = new Map(), tipi = new Map(), nomi = new Map(), piatti = new Map(), meta = (s, k) => { const m = new RegExp('<metadata key="' + k + '" value="([^"]*)"').exec(s); return m ? pulito(m[1]) : null; };
  for (const o of ms.matchAll(/<object id="(\d+)">([\s\S]*?)<\/object>/g)) {
    const testa = o[2].split("<part ")[0]; est.set(o[1], meta(testa, "extruder")); nomi.set(o[1], meta(testa, "name"));
    for (const p of o[2].matchAll(/<part id="(\d+)"([^>]*)>([\s\S]*?)<\/part>/g)) { const k = o[1] + "/" + p[1]; est.set(k, meta(p[3], "extruder")); nomi.set(k, meta(p[3], "name")); tipi.set(k, ATTR(p[2], "subtype") || "normal_part"); }
  }
  for (const p of ms.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    const i = parseInt(meta(p[1], "plater_id"), 10), v = new Set(); if (!(i > 0)) continue;
    for (const k of p[1].matchAll(/<model_instance>([\s\S]*?)<\/model_instance>/g)) v.add(meta(k[1], "object_id") + "#" + (meta(k[1], "instance_id") || "0"));
    if (v.size) piatti.set(i, v);             // un piatto vuoto non si propone
  }
  const numeri = [...piatti.keys()].sort((a, b) => a - b), piatto = piatti.has(scelto) ? scelto : numeri[0] ?? null, qui = piatti.get(piatto);
  const main = await mod(radice), pezzi = [], contate = new Map(); let tri = 0, passi = 0;
  const scendi = async (m, id, t, top, prof) => {
    if (prof > 8 || ++passi > 20000) throw new Error("La struttura del modello non è valida");
    const o = m.og.get(id); if (!o) throw new Error("Il modello è incompleto");
    for (const c of o.comp) await scendi(c.file ? await mod(c.file) : m, c.id, componi(c.t, t), top, prof + 1);
    if (!o.mesh || !o.mesh.T.length || o.tipo === "support") return;
    const k = top + "/" + id, tipo = tipi.get(k) || "normal_part";
    if (tipo !== "normal_part") { if (tipo === "negative_part") avvisi.add("I fori fatti con parti negative non si vedono"); return; }
    tri += o.mesh.T.length / 3; if (tri > MAX_TRIANGOLI) throw new Error("Modello troppo complesso da mostrare qui");
    const e = Math.max(0, parseInt(est.get(k) || est.get(top) || "0", 10) || 0), bm = m.mt.get(o.pid); let c = (e && col[e - 1]) || (bm && bm[o.pi]) || (!e && col[0]);
    if (!c && e) { c = TAVOLOZZA[(e - 1) % TAVOLOZZA.length]; avvisi.add("Colori indicativi: il file non dice quelli dei filamenti"); }
    pezzi.push({ nome: nomi.get(k) || o.nome || nomi.get(top) || "Pezzo " + (pezzi.length + 1), colore: c || "#9AA0A6", mesh: o.mesh, t });
  };
  const u = main.unita, scala = [u, 0, 0, 0, u, 0, 0, 0, u, 0, 0, 0];
  for (const i of main.it) { const n = contate.get(i.id) || 0; contate.set(i.id, n + 1); if (i.stampa && (!qui || qui.has(i.id + "#" + n))) await scendi(main, i.id, componi(i.t, scala), i.id, 0); }
  if (!pezzi.length) throw new Error(numeri.length ? "In questo piatto non ci sono pezzi da mostrare" : "In questo file non c'è una forma da mostrare");
  if ([...cache.values()].some((m) => m.dipinto)) avvisi.add("I colori dipinti a pennello non si vedono");
  const triangoli = new ArrayBuffer(tri * 60), P = new Float32Array(triangoli), S = new Int16Array(triangoli), B = new Uint8Array(triangoli), colori = [...new Set(pezzi.map((p) => p.colore))].slice(0, 32); let da = 0;
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (const p of pezzi) {
    const n = p.mesh.T.length, c = Math.max(0, colori.indexOf(p.colore)); sfaccetta(p.mesh, p.t, P, S, da);
    for (let i = da; i < da + n; i++) { B[i * 20 + 18] = c; for (let j = 0; j < 3; j++) { const v = P[i * 5 + j]; if (v < min[j]) min[j] = v; if (v > max[j]) max[j] = v; } }
    p.da = da; p.n = n; delete p.mesh; delete p.t; da += n;
  }
  if (!(max[0] - min[0] < 1e5 && max[1] - min[1] < 1e5 && max[2] - min[2] < 1e5)) throw new Error("Il modello contiene misure non valide");
  for (let i = 2; i < P.length; i += 5) P[i] -= min[2]; max[2] -= min[2];                    // appoggiato sul piano
  return [{ piatti: numeri, piatto, triangoli, pezzi, colori, usati: colori.map((_, i) => i), min: min.slice(0, 2), max, avvisi: [...avvisi] }, [triangoli]];
}

async function leggi(blob, scelto, modo) {
  if (typeof DecompressionStream === "undefined") throw new Error("Questo browser è troppo vecchio per vedere i modelli in 3D: aggiornalo, oppure scarica il file");
  const z = await indice(blob), conGcode = [...z.keys()].map((n) => /^Metadata\/plate_(\d+)\.gcode$/.exec(n)).filter(Boolean).map((m) => +m[1]).sort((a, b) => a - b);
  const modi = []; if (await haForma(blob, z)) modi.push("modello"); if (conGcode.length) modi.push("stampa");
  if (!modi.length) { const e = new Error("In questo file non c'è niente da mostrare in 3D: né la forma né il G-code"); e.vuoto = true; throw e; }
  if (!modi.includes(modo)) modo = modi[0];
  const [d, passa] = modo === "stampa" ? await leggiStampa(blob, z, conGcode, scelto) : await leggiModello(blob, z, scelto);
  postMessage({ ok: true, modo, modi, piatti: conGcode, ...d }, passa);
}
onmessage = (e) => leggi(e.data.blob, e.data.piatto, e.data.modo).catch((err) => postMessage({ vuoto: !!err.vuoto,
  errore: err instanceof TypeError || err.name === "DataError" ? "Il file .3mf è danneggiato" : err instanceof RangeError ? "Memoria insufficiente per aprire questo modello" : err.message }));
