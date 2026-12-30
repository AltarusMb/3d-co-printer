"use strict";
// App Stampante 3D condivisa — visualizzatore 3D dei .3mf (1.4.0).
// Script normale (nessuna libreria): i file di web/js/ si caricano in ordine da index.html e condividono i nomi.
// La lettura del file sta in web/lavoro/lettore.js (Web Worker); qui ci sono la finestra e il disegno in WebGL2.
// Si usa con apri3D(nome, sorgente, {piatto, id}): sorgente è l'indirizzo di un allegato o un File del dispositivo.
// Tutto sta dentro una funzione per non mescolare i nomi con gli altri script: fuori c'è solo apri3D.

const apri3D = (() => {
// ---------- disegno ----------
// Tre passaggi: 1. il modello, con i bordi lisci (colore, direzione della superficie, profondità);
// 2. le ombre negli incavi, a mezza risoluzione; 3. le due cose insieme sullo schermo. Si ridisegna solo quando cambia qualcosa.
const LUCE = `
uniform vec3 colori[32]; uniform vec3 dx, su, dietro;      // assi della telecamera
vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
vec3 luce(vec3 base, vec3 N, vec3 V, float lucido){
  if (dot(N, V) < 0.) N = -N;
  vec3 b = lin(mix(base, vec3(.5,.52,.55), .17));
  vec3 L1 = normalize(-.55*dx + .75*su + .65*dietro), L2 = normalize(.9*dx + .1*su + .35*dietro);
  float cielo = .5 + .5*N.z;
  vec3 l = mix(vec3(.17,.165,.16), vec3(.29,.305,.33), cielo) + vec3(1.,.97,.92)*.66*max(dot(N,L1),0.) + vec3(.8,.9,1.)*.16*max(dot(N,L2),0.);
  float s = pow(max(dot(N, normalize(L1+V)), 0.), 34.)*.13 + pow(1.-max(dot(N,V),0.), 4.)*.07;
  return pow(min(b*l + s*lucido, 1.), vec3(1./2.2));
}`;

const VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 v;                 // x: 0 inizio, 1 fine · y: lato (-1..1) · z: 0 basso, 1 alto
layout(location=1) in vec4 ab; layout(location=2) in float zz; layout(location=3) in vec2 hw; layout(location=4) in uvec2 ft;
uniform mat4 m; uniform vec3 centro, occhio; uniform uint nascondi; uniform float cima; uniform vec3 colori[32];
centroid out vec3 vN, vC, vP; flat out float vL;
void main(){
  vN = vec3(0.,0.,1.); vC = vec3(0.); vP = vec3(0.); vL = 1.;
  if (((nascondi >> ft.y) & 1u) == 1u) { gl_Position = vec4(2.,2.,2.,1.); return; }
  vec2 a = ab.xy/200.-20., b = ab.zw/200.-20., d = b-a; float l = max(length(d), 1e-5); d /= l; vec2 n = vec2(-d.y, d.x);
  float h = hw.x/100., w = hw.y/100.; bool piano = v.y != 0.;
  vec2 p = mix(a, b, v.x) + (piano ? n*v.y*w*.55 + d*(v.x*2.-1.)*w*.3 : vec2(0.));
  vec3 q = vec3(p, zz/200. - (1.-v.z)*h) - centro; if (cima == 0. && ft.y == 1u) q.z -= .01;
  if (cima == 0. && ft.y == 1u && zz/200. - h < .03 && occhio.z + centro.z < 0.) q.z -= h;      // guardando da sotto, la faccia d'appoggio
  vP = q; vC = colori[min(ft.x, 31u)];
  if (ft.y != 1u && cima == 0.) { vec3 L = vec3(n, 0.); if (dot(L, occhio - q) < 0.) L = -L; vN = normalize(L + vec3(0.,0.,.35)); vC = mix(vC, vec3(.55,.75,.6), .5); vL = .2; }
  gl_Position = m*vec4(q, 1.);
}`;
const VW = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 v;                 // x: 0 inizio, 1 fine · y: 0 parete, 1 bordo superiore · z: 0 giù/dentro, 1 su/fuori
layout(location=1) in vec4 alto; layout(location=2) in vec4 basso; layout(location=3) in float zz; layout(location=4) in vec2 hf;
layout(location=5) in vec3 n1; layout(location=6) in vec3 n2; layout(location=7) in vec3 n3; layout(location=8) in vec3 n4;
uniform mat4 m; uniform vec3 centro; uniform vec3 colori[32];
centroid out vec3 vN, vC, vP; flat out float vL;
void main(){
  vec2 su = mix(alto.xy, alto.zw, v.x)/200.-20., giu = mix(basso.xy, basso.zw, v.x)/200.-20.; vec3 a = mix(n1, n2, v.x), b = mix(n3, n4, v.x), q;
  float z = zz/200., h = hf.x/100.; vL = 1.;
  if (v.y == 0.) { q = vec3(v.z > .5 ? su : giu, z - (1.-v.z)*h*1.12); vN = v.z > .5 ? a : b; }
  else { q = vec3(su - (1.-v.z)*.5*normalize(a.xy + 1e-5), z - .012); vN = v.z > .5 ? a : vec3(0.,0.,1.); }
  vP = q - centro; vC = colori[int(min(hf.y, 31.))]; gl_Position = m*vec4(vP, 1.);
}`;
const VM = `#version 300 es
precision highp float; layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in float c;
uniform mat4 m; uniform vec3 centro; uniform vec3 colori[32]; centroid out vec3 vN, vC, vP; flat out float vL;
void main(){ vP = p - centro; vN = n; vC = colori[int(min(c, 31.))]; vL = 1.; gl_Position = m*vec4(vP, 1.); }`;
const FS = `#version 300 es
precision highp float; centroid in vec3 vN, vC, vP; flat in float vL;   // centroid: sui triangoli sottilissimi la luce non si calcola fuori dal bordo
 uniform vec3 occhio; layout(location=0) out vec4 o; layout(location=1) out vec4 dir;${LUCE}
void main(){ vec3 N = normalize(vN); if (dot(N, occhio - vP) < 0.) N = -N; dir = vec4(N*.5+.5, 1.); o = vec4(luce(vC, normalize(vN), normalize(occhio - vP), vL), 1.); }`;
const VQ = `#version 300 es
out vec2 t; void main(){ t = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(t*2.-1., 0., 1.); }`;
const VPIANO = `#version 300 es
precision highp float; uniform mat4 m; uniform vec4 piano; out vec2 t;
void main(){ t = vec2(gl_VertexID & 1, gl_VertexID >> 1)*2.-1.; gl_Position = m*vec4(t*piano.xy, piano.z, 1.); }`;
const FPIANO = `#version 300 es
precision highp float; in vec2 t; uniform vec3 tinta; layout(location=0) out vec4 o; layout(location=1) out vec4 dir; void main(){ float a = 1. - smoothstep(.35, 1., length(t)); if (a < .01) discard; dir = vec4(.5,.5,1.,1.); o = vec4(tinta*a*.75, a*.75); }`;
// ombre negli incavi (occlusione ambientale) ricavate dalla profondità
const FAO = `#version 300 es
precision highp float; precision highp int; uniform highp sampler2D prof; uniform sampler2D dir; uniform vec4 lente; uniform float raggio; uniform vec3 dx, su, dietro; out vec4 o;
// Si leggono sempre pixel interi (texelFetch): a metà strada tra due pixel ogni scheda grafica arrotonda a modo suo e vengono strisce.
ivec2 G; float z(ivec2 p){ float d = texelFetch(prof, p, 0).r*2.-1.; return 2.*lente.z*lente.w/(lente.w+lente.z-d*(lente.w-lente.z)); }
vec3 pos(ivec2 p){ p = clamp(p, ivec2(0), G-1); float d = z(p); return vec3(((vec2(p)+.5)/vec2(G)*2.-1.)*lente.xy*d, -d); }
void main(){
  G = textureSize(prof, 0); ivec2 c = min(ivec2(gl_FragCoord.xy)*2, G-1);
  if (texelFetch(prof, c, 0).r >= .99999) { o = vec4(1.); return; }
  vec3 p = pos(c), M = texelFetch(dir, c, 0).xyz*2.-1.; float ln = length(M); if (ln < .3) { o = vec4(1.); return; } M /= ln;
  vec3 N = vec3(dot(M,dx), dot(M,su), dot(M,dietro));
  ivec2 q4 = ivec2(gl_FragCoord.xy) & 3; float gira = float((q4.x*5 + q4.y*7 + ((q4.x ^ q4.y) << 2)) & 15)/16.*6.2832, occ = 0.;
  for (int i = 0; i < 20; i++) {
    float k = sqrt((float(i)+.5)/20.), an = gira + float(i)*2.39996; vec2 s = vec2(cos(an), sin(an))*k*raggio/(-p.z)/lente.xy*.5*vec2(G);
    vec3 d = pos(c + ivec2(round(s)))-p; float dd = dot(d,d), l = sqrt(dd)+1e-4; occ += max(dot(d,N)/l - .09, 0.) * smoothstep(1., 0., dd/(raggio*raggio*1.6));
  }
  o = vec4(clamp(1. - occ/20.*2.2, 0., 1.));
}`;
const FFINE = `#version 300 es
precision highp float; precision highp int; in vec2 t; uniform sampler2D tinta, ombra; uniform highp sampler2D prof; uniform float forza; uniform vec4 lente; out vec4 o;
float z(ivec2 p){ float d = texelFetch(prof, p, 0).r*2.-1.; return 2.*lente.z*lente.w/(lente.w+lente.z-d*(lente.w-lente.z)); }
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy), G = textureSize(prof, 0), H = textureSize(ombra, 0); vec4 k = texelFetch(tinta, c, 0); float a = 1.;
  if (forza > 0. && k.a > 0.) { float d0 = z(c), s = 0., w = 0.; vec2 m = gl_FragCoord.xy*.5-.5; ivec2 b = ivec2(floor(m));
    for (int x = -2; x <= 3; x++) for (int y = -2; y <= 3; y++) { ivec2 q = clamp(b + ivec2(x, y), ivec2(0), H-1); vec2 e = vec2(q)-m; float p = exp(-dot(e,e)*.22 - abs(z(min(q*2, G-1)) - d0)/(d0*.006)) + 1e-5; s += texelFetch(ombra, q, 0).r*p; w += p; }
    a = mix(1., s/w, forza); }
  o = vec4(k.rgb*a, k.a);
}`;
const FORMA = new Float32Array([0,0,0, 1,0,0, 1,0,1, 0,0,0, 1,0,1, 0,0,1,  0,-1,1, 1,-1,1, 1,1,1, 0,-1,1, 1,1,1, 0,1,1]);
const FORMA_W = new Float32Array([0,0,0, 1,0,0, 1,0,1, 0,0,0, 1,0,1, 0,0,1,  0,1,0, 1,1,0, 1,1,1, 0,1,0, 1,1,1, 0,1,1]);

function per(a, b) { const r = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[i * 4 + j] += b[i * 4 + k] * a[k * 4 + j]; return r; }

class Scena {
  constructor(tela) {
    this.tela = tela; this.dati = null; this.chiesto = false; this.dita = new Map(); this.nascondi = 12; this.via = new AbortController(); const s = { signal: this.via.signal };
    this.gl = tela.getContext("webgl2", { antialias: false, depth: false, alpha: true, powerPreference: "high-performance" });
    if (!this.gl) throw new Error(T`Questo dispositivo non può mostrare il 3D (WebGL2 non disponibile)`);
    this.prepara(); this.reimposta();
    tela.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.perso = true; }, s);
    tela.addEventListener("webglcontextrestored", () => { this.perso = false; this.prepara(); if (this.dati) this.carica(this.dati); }, s);
    tela.addEventListener("pointerdown", (e) => { try { tela.setPointerCapture(e.pointerId); } catch { /* puntatore già finito */ } this.dita.set(e.pointerId, [e.clientX, e.clientY]); this.mosso = 0; }, s);
    tela.addEventListener("pointermove", (e) => this.muovi(e), s);
    const su = (e) => {
      if (!this.dita.delete(e.pointerId) || e.type !== "pointerup" || this.mosso > 8) return;
      const ora = performance.now(), v = this.tocco; this.tocco = [ora, e.clientX, e.clientY];
      if (v && ora - v[0] < 350 && Math.hypot(v[1] - e.clientX, v[2] - e.clientY) < 30) { this.tocco = null; this.reimposta(); }
    };
    tela.addEventListener("pointerup", su, s); tela.addEventListener("pointercancel", su, s);
    tela.addEventListener("contextmenu", (e) => e.preventDefault(), s);
    tela.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)); }, { ...s, passive: false });
    tela.addEventListener("keydown", (e) => {
      const k = { ArrowLeft: [0.15, 0], ArrowRight: [-0.15, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[e.key];
      if (k) { e.preventDefault(); this.giro += k[0]; this.alza = Math.max(-1.55, Math.min(1.55, this.alza + k[1])); this.disegna(); }
      else if (e.key === "+" || e.key === "-") this.zoom(e.key === "+" ? 0.85 : 1.18); else if (e.key === "0") this.reimposta();
    }, s);
    this.scuro = matchMedia("(prefers-color-scheme: dark)").matches; this.oss = new ResizeObserver(() => this.disegna()); this.oss.observe(tela);
  }
  programma(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, x] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(t); gl.shaderSource(s, x); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(T`Grafica 3D: ${gl.getShaderInfoLog(s)}`); gl.attachShader(p, s); }
    gl.linkProgram(p); const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i < n; i++) { const k = gl.getActiveUniform(p, i).name.replace("[0]", ""); u[k] = gl.getUniformLocation(p, k); }
    return { p, u };
  }
  prepara() {
    const gl = this.gl; this.P = this.programma(VS, FS); this.PW = this.programma(VW, FS); this.PM = this.programma(VM, FS); this.PP = this.programma(VPIANO, FPIANO); this.PA = this.programma(VQ, FAO); this.PF = this.programma(VQ, FFINE);
    const b = (d) => { const x = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, x); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return x; };
    this.forma = b(FORMA); this.formaW = b(FORMA_W); this.A = this.gruppo(); this.B = this.gruppo(); this.C = this.gruppo(); this.W = this.gruppoW(); this.vuoto = gl.createVertexArray();
    this.T = { vao: gl.createVertexArray(), buf: gl.createBuffer() }; gl.bindVertexArray(this.T.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.T.buf);
    for (const [i, n, t, o, norm] of [[0, 3, gl.FLOAT, 0, false], [1, 3, gl.SHORT, 12, true], [2, 1, gl.UNSIGNED_BYTE, 18, false]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, norm, 20, o); }
    this.lx = this.ly = 0; this.superfici = null; gl.clearColor(0, 0, 0, 0);
  }
  gruppoW() {
    const gl = this.gl, vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.formaW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    [[1, 4, gl.UNSIGNED_SHORT, 0], [2, 4, gl.UNSIGNED_SHORT, 8], [3, 1, gl.UNSIGNED_SHORT, 16], [4, 2, gl.UNSIGNED_BYTE, 18], [5, 3, gl.SHORT, 20, 1], [6, 3, gl.SHORT, 26, 1], [7, 3, gl.SHORT, 32, 1], [8, 3, gl.SHORT, 38, 1]].forEach(([i, n, t, o, norm]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, !!norm, 44, o); gl.vertexAttribDivisor(i, 1); });
    return { vao, buf };
  }
  tele(W, H) {                                // superfici di lavoro: disegno con bordi lisci, poi colore e profondità leggibili
    if (this.superfici && this.lx === W && this.ly === H) return; const gl = this.gl, v = this.superfici; if (v) { v.r.forEach((x) => gl.deleteRenderbuffer(x)); v.t.forEach((x) => gl.deleteTexture(x)); v.f.forEach((x) => gl.deleteFramebuffer(x)); }
    this.lx = W; this.ly = H; const n = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), rb = (f) => { const x = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, x); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, f, W, H); return x; };
    const tx = (f, w, h, fl) => { const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.texStorage2D(gl.TEXTURE_2D, 1, f, w, h); for (const [k, q] of [[gl.TEXTURE_MIN_FILTER, fl], [gl.TEXTURE_MAG_FILTER, fl], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, q); return x; };
    const fb = (c, d, r) => { const x = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, x); if (r) { gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, c); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.RENDERBUFFER, r); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); } else { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c, 0); if (d) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d, 0); } if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error(T`Grafica 3D non gestita da questo dispositivo`); return x; };
    const r = [rb(gl.RGBA8), rb(gl.DEPTH_COMPONENT24), rb(gl.RGBA8)], t = [tx(gl.RGBA8, W, H, gl.LINEAR), tx(gl.DEPTH_COMPONENT24, W, H, gl.NEAREST), tx(gl.R8, Math.ceil(W / 2), Math.ceil(H / 2), gl.NEAREST), tx(gl.RGBA8, W, H, gl.NEAREST)];
    this.superfici = { r, t, f: [fb(r[0], r[1], r[2]), fb(t[0], t[1]), fb(t[2]), fb(t[3])] };
  }
  gruppo() {
    const gl = this.gl, vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.forma); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    [[1, 4, gl.UNSIGNED_SHORT, 0], [2, 1, gl.UNSIGNED_SHORT, 8], [3, 2, gl.UNSIGNED_BYTE, 10]].forEach(([i, n, t, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, false, 16, o); gl.vertexAttribDivisor(i, 1); });
    gl.enableVertexAttribArray(4); gl.vertexAttribIPointer(4, 2, gl.UNSIGNED_BYTE, 16, 12); gl.vertexAttribDivisor(4, 1);
    return { vao, buf };
  }
  carica(d) {
    const gl = this.gl; this.dati = d; this.centro = [(d.min[0] + d.max[0]) / 2, (d.min[1] + d.max[1]) / 2, d.max[2] / 2]; this.nB = 0;
    this.raggio = Math.max(1, Math.hypot(d.max[0] - d.min[0], d.max[1] - d.min[1], d.max[2]) / 2);
    const c = new Float32Array(96).fill(0.6); d.colori.slice(0, 32).forEach((k, i) => { for (let j = 0; j < 3; j++) c[i * 3 + j] = parseInt(k.slice(1 + j * 2, 3 + j * 2), 16) / 255; }); this.tinte = c;
    const metti = (g, b) => { gl.bindBuffer(gl.ARRAY_BUFFER, g.buf); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(b || 0), gl.STATIC_DRAW); };
    metti(this.T, d.triangoli); metti(this.A, d.pelle); metti(this.C, d.extra); metti(this.W, d.pareti);
    if (gl.getError() === gl.OUT_OF_MEMORY) throw new Error(T`Memoria insufficiente per mostrare questo modello`);
    if (d.strati) this.taglia(this.strato && this.strato <= d.strati.length ? this.strato : d.strati.length);
    this.disegna();
  }
  taglia(n) {                                 // mostra i primi n strati; dell'ultimo anche l'interno
    const d = this.dati, gl = this.gl; this.strato = n; const da = n > 1 ? d.strati[n - 2].dentro : 0, a = d.strati[n - 1].dentro; this.nB = n < d.strati.length ? a - da : 0;
    if (this.nB) { gl.bindBuffer(gl.ARRAY_BUFFER, this.B.buf); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(d.dentro, da * 16, this.nB * 16), gl.DYNAMIC_DRAW); }
    this.disegna();
  }
  reimposta() { this.giro = Math.PI + 0.6; this.alza = 0.5; this.dist = 1; this.sposta = [0, 0]; this.disegna(); }
  zoom(k) { this.dist = Math.max(0.04, Math.min(4, this.dist * k)); this.disegna(); }
  muovi(e) {
    const p = this.dita.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; this.mosso += Math.abs(dx) + Math.abs(dy);
    const scala = this.dist * this.raggio * 2.6 / this.tela.clientHeight;
    if (this.dita.size === 1 && !(e.buttons & 6) && !e.shiftKey) { this.giro += dx * 0.009; this.alza = Math.max(-1.55, Math.min(1.55, this.alza + dy * 0.009)); }
    else if (this.dita.size === 1) { this.sposta[0] -= dx * scala; this.sposta[1] += dy * scala; }
    else if (this.dita.size === 2) {
      const o = [...this.dita].find(([id]) => id !== e.pointerId)[1], prima = Math.hypot(p[0] - o[0], p[1] - o[1]), dopo = Math.hypot(e.clientX - o[0], e.clientY - o[1]);
      this.sposta[0] -= dx * scala / 2; this.sposta[1] += dy * scala / 2; if (prima > 10 && dopo > 10) this.zoom(prima / dopo);
    }
    this.dita.set(e.pointerId, [e.clientX, e.clientY]); this.disegna();
  }
  disegna() {
    if (this.chiesto) return; this.chiesto = true;
    requestAnimationFrame((t) => {
      this.chiesto = false; const dt = t - (this.prima || 0); this.prima = t;       // se muovendo si va piano, le ombre aspettano che ci si fermi
      if (this.dita.size && dt < 400) { this.media = (this.media || 16) * 0.8 + dt * 0.2; if (this.media > 32) this.semplice = true; }
      this.ora(); clearTimeout(this.riposo); if (this.semplice) this.riposo = setTimeout(() => { this.semplice = false; this.media = 16; this.ora(); }, 200);
    });
  }
  ora() {
    const gl = this.gl, d = this.dati, t = this.tela; if (!gl || this.perso || !d) return;
    const k = Math.min(2, devicePixelRatio || 1), W = Math.max(1, Math.round(t.clientWidth * k)), H = Math.max(1, Math.round(t.clientHeight * k)); if (t.width !== W || t.height !== H) { t.width = W; t.height = H; }
    const ca = Math.cos(this.alza), sa = Math.sin(this.alza), cg = Math.cos(this.giro), sg = Math.sin(this.giro);
    const avanti = [-sg * ca, -cg * ca, -sa], dx = [avanti[1], -avanti[0], 0], l = Math.hypot(dx[0], dx[1]) || 1; dx[0] /= l; dx[1] /= l;
    const su = [dx[1] * avanti[2], -dx[0] * avanti[2], dx[0] * avanti[1] - dx[1] * avanti[0]];
    const f = 1 / Math.tan(0.35), asp = W / H, D = this.raggio * 2.75 * this.dist * Math.max(1, 0.95 / asp), R = this.raggio;
    const b = [0, 1, 2].map((i) => dx[i] * this.sposta[0] + su[i] * this.sposta[1]), o = b.map((v, i) => v - avanti[i] * D);
    const n = Math.max(R * 0.01, D - R * 1.6 - Math.hypot(...b)), F = D + R * 2 + Math.hypot(...b), dot = (a) => a[0] * o[0] + a[1] * o[1] + a[2] * o[2];
    const vista = [dx[0], su[0], -avanti[0], 0, dx[1], su[1], -avanti[1], 0, dx[2], su[2], -avanti[2], 0, -dot(dx), -dot(su), dot(avanti), 1];
    const pr = [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (F + n) / (n - F), -1, 0, 0, 2 * F * n / (n - F), 0];
    this.tele(W, H); const S = this.superfici, M = per(pr, vista), q = d.strati ? d.strati[this.strato - 1] : {};
    gl.bindFramebuffer(gl.FRAMEBUFFER, S.f[0]); gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const usa = (P) => { gl.useProgram(P.p); const u = P.u; gl.uniformMatrix4fv(u.m, false, M); gl.uniform3fv(u.centro, this.centro); gl.uniform3fv(u.occhio, o); gl.uniform3fv(u.colori, this.tinte); gl.uniform3fv(u.dx, dx); gl.uniform3fv(u.su, su); gl.uniform3fv(u.dietro, avanti.map((v) => -v)); return u; };
    if (q.pareti) { usa(this.PW); gl.bindVertexArray(this.W.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 12, q.pareti); }
    if (d.pezzi) { usa(this.PM); gl.bindVertexArray(this.T.vao); 
      // due pezzi sulla stessa superficie (es. un logo a intarsio): si vede quello che viene dopo nell'elenco, come fa lo slicer
      gl.enable(gl.POLYGON_OFFSET_FILL); d.pezzi.forEach((p, i) => { if (!p.spento) { gl.polygonOffset(-0.25 * Math.min(i, 12), -3 * Math.min(i, 12)); gl.drawArrays(gl.TRIANGLES, p.da, p.n); } }); gl.disable(gl.POLYGON_OFFSET_FILL); }
    const u = usa(this.P); gl.uniform1ui(u.nascondi, this.nascondi); gl.uniform1f(u.cima, 0); const tratti = (g, n) => { if (n) { gl.bindVertexArray(g.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 12, n); } };
    tratti(this.A, q.pelle); if ((this.nascondi & 12) !== 12) tratti(this.C, q.extra); if (this.nB) { gl.uniform1f(u.cima, 1); tratti(this.B, this.nB); }
    gl.bindVertexArray(this.vuoto);
    if (this.alza > 0.02) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE); gl.useProgram(this.PP.p); gl.uniformMatrix4fv(this.PP.u.m, false, M); gl.uniform3fv(this.PP.u.tinta, this.scuro ? [0.34, 0.32, 0.3] : [0.97, 0.95, 0.92]); gl.uniform4f(this.PP.u.piano, (d.max[0] - d.min[0]) / 2 + R * 0.7, (d.max[1] - d.min[1]) / 2 + R * 0.7, -this.centro[2] - 0.02, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disable(gl.BLEND); }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, S.f[0]); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, S.f[1]); gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.readBuffer(gl.COLOR_ATTACHMENT1); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, S.f[3]); gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.disable(gl.DEPTH_TEST); const lega = (i, t, l) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); if (l) gl.uniform1i(l, i); };
    if (!this.semplice) { gl.bindFramebuffer(gl.FRAMEBUFFER, S.f[2]); gl.viewport(0, 0, Math.ceil(W / 2), Math.ceil(H / 2)); lega(2, null); gl.useProgram(this.PA.p); lega(0, S.t[1], this.PA.u.prof); lega(1, S.t[3], this.PA.u.dir); gl.uniform3fv(this.PA.u.dx, dx); gl.uniform3fv(this.PA.u.su, su); gl.uniform3fv(this.PA.u.dietro, avanti.map((v) => -v)); gl.uniform4f(this.PA.u.lente, asp / f, 1 / f, n, F); gl.uniform1f(this.PA.u.raggio, R * 0.13 * Math.min(1, Math.sqrt(this.dist))); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.useProgram(this.PF.p); lega(0, S.t[1], this.PF.u.prof); lega(1, S.t[0], this.PF.u.tinta); lega(2, S.t[2], this.PF.u.ombra); gl.uniform4f(this.PF.u.lente, asp / f, 1 / f, n, F); gl.uniform1f(this.PF.u.forza, this.semplice ? 0 : 0.85); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  chiudi() { clearTimeout(this.riposo); this.via.abort(); this.oss.disconnect(); this.dati = null; this.gl?.getExtension("WEBGL_lose_context")?.loseContext(); this.gl = null; }
}


// ---------- finestra ----------
let scena = null, operaio = null, richiesta = null, aperta = null;
const misura = (v) => v.toLocaleString(LOCALE, { maximumFractionDigits: 1 });

function chiudi() {
  if (!aperta) return; aperta = null;
  richiesta?.abort(); richiesta = null; operaio?.terminate(); operaio = null; scena?.chiudi(); scena = null;
  const d = $("#vista3d"); d.close(); d.remove();
}
window.addEventListener("popstate", chiudi);      // il tasto Indietro chiude il modello, non la pagina
const indietro = () => { if (aperta) history.back(); };

function stato(testo, { errore = false, anteprima = null } = {}) {
  const s = $("#v3-stato"); if (!s) return; s.className = errore ? "v3-stato errore" : "v3-stato"; s.hidden = !testo;
  s.innerHTML = `${anteprima ? `<img src="${esc(anteprima)}" alt="${T`Anteprima del piatto`}">` : ""}<p>${esc(testo)}</p>`; const i = $("img", s); if (i) i.onerror = () => i.remove();
  $("#vista3d").dataset.stato = errore ? "errore" : testo ? "attesa" : "pronto";
}

async function scarica(url, segnale) {
  const r = await fetch(url, { credentials: "same-origin", signal: segnale });
  if (!r.ok) { const d = await r.json().catch(() => null); throw new Error(typeof d?.detail === "string" ? tr(d.detail) : T`Non riesco a scaricare il file`); }
  const tot = Number(r.headers.get("content-length")) || 0, l = r.body.getReader(), p = []; let n = 0, u = 0;
  for (;;) { const { done, value } = await l.read(); if (done) break; p.push(value); n += value.length; if (tot && performance.now() - u > 150) { u = performance.now(); stato(T`Scarico il file… ${Math.min(99, Math.round(n / tot * 100))}%`); } }
  return new Blob(p);
}

function comandi(d) {
  const m = [d.max[0] - d.min[0], d.max[1] - d.min[1], d.max[2]].map(misura).join(" × "), box = $("#v3-comandi");
  const scelta = (id, nome, voci, v) => (voci.length < 2 ? "" : `<select id="${id}" aria-label="${nome}">${voci.map(([k, t]) => `<option value="${esc(k)}" ${k === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`);
  const caselle = [[2, T`Supporti e bordi`], [3, T`Torre di spurgo`]].filter(([t]) => (d.tipi || []).includes(t));
  box.innerHTML = `
    <div class="riga v3-riga"><b id="v3-misure">${m} mm</b><span class="riga v3-colori">${d.usati.map((i) => `<span class="punto" style="background:${esc(d.colori[i] || "#9AA0A6")}"></span>`).join("")}</span>
      ${scelta("v3-piatto", T`Piatto`, d.piatti.map((i) => [i, T`Piatto ${i}`]), d.piatto)}
      ${scelta("v3-modo", T`Che cosa mostrare`, d.modi.map((k) => [k, k === "modello" ? T`Modello` : T`Come si stampa`]), d.modo)}</div>
    ${d.strati ? `<label for="v3-strato" class="minimo" id="v3-quale"></label><input type="range" id="v3-strato" min="1" max="${d.strati.length}" value="${scena.strato}">` : ""}
    ${caselle.length ? `<div class="riga v3-riga">${caselle.map(([t, s]) => `<label class="spunta"><input type="checkbox" data-tipo3d="${t}" ${scena.nascondi & (1 << t) ? "" : "checked"}> ${s}</label>`).join("")}</div>` : ""}
    ${(d.pezzi || []).length > 1 ? `<details><summary class="piccolo">${T`${d.pezzi.length} pezzi: mostra o nascondi`}</summary><div class="v3-pezzi">${d.pezzi.map((p, i) => `<label class="spunta"><input type="checkbox" data-pezzo3d="${i}" checked><span class="punto" style="background:${esc(p.colore)}"></span><span>${esc(tr(p.nome))}</span></label>`).join("")}</div></details>` : ""}
    ${d.avvisi.map((a) => `<p class="minimo tenue">${esc(tr(a))}.</p>`).join("")}`;
  const quale = () => { $("#v3-quale").textContent = T`Strato ${scena.strato} di ${d.strati.length} · altezza ${d.strati[scena.strato - 1].z.toLocaleString(LOCALE, { maximumFractionDigits: 2 })} mm`; };
  if (d.strati) { quale(); $("#v3-strato").oninput = (e) => { scena.taglia(Number(e.target.value)); quale(); }; }
  box.onchange = (e) => {
    const t = e.target; if (!scena) return;
    if (t.id === "v3-piatto") carica(Number(t.value), d.modo);
    else if (t.id === "v3-modo") carica(d.piatto, t.value);
    else if (t.dataset.tipo3d) { scena.nascondi ^= 1 << Number(t.dataset.tipo3d); scena.disegna(); }
    else if (t.dataset.pezzo3d) { d.pezzi[Number(t.dataset.pezzo3d)].spento = !t.checked; scena.disegna(); }
  };
  box.hidden = false;
}

function carica(piatto, modo) {
  const questa = aperta; operaio?.terminate(); $("#v3-comandi").hidden = true; stato(T`Preparo il modello…`);
  const w = operaio = new Worker("/lavoro/lettore.js?v=" + encodeURIComponent(VERSIONE_APP));
  const fine = () => { w.terminate(); if (operaio === w) operaio = null; };
  w.onerror = () => { fine(); if (aperta === questa) stato(T`Non riesco a leggere questo file`, { errore: true }); };
  w.onmessage = ({ data: d }) => {
    if (aperta !== questa || operaio !== w) return;
    if (d.avanzamento) return stato(T`Preparo il modello… ${Math.round(d.avanzamento * 100)}%`);
    fine();
    if (d.errore) return stato(tr(d.errore), { errore: true, anteprima: d.vuoto && questa.id ? urlAllegato(questa.id, "piatto/" + (piatto || 1)) : null });
    try { scena ||= new Scena($("#v3-tela")); scena.strato = 0; scena.nascondi = 12; scena.carica(d); scena.reimposta(); comandi(d); stato(""); }
    catch (e) { stato(e.message, { errore: true }); }
  };
  w.postMessage({ blob: questa.blob, piatto, modo });
}

return async function apri(nome, sorgente, { piatto = null, id = null } = {}) {
  if (aperta) return;
  const questa = aperta = { id, blob: null }, d = document.createElement("dialog"); d.id = "vista3d"; d.className = "vista3d"; d.setAttribute("aria-label", T`Modello 3D: ${nome}`);
  d.innerHTML = `<header class="riga tra"><b class="piccolo">${esc(nome)}</b><button type="button" id="v3-chiudi">${T`Chiudi`}</button></header>
    <div class="v3-area"><canvas id="v3-tela" tabindex="0" role="img" aria-label="${T`Modello 3D. Frecce per ruotare, più e meno per ingrandire, zero per la vista iniziale`}"></canvas><div id="v3-stato" role="status"></div></div>
    <footer id="v3-comandi" hidden></footer>`;
  document.body.append(d); d.addEventListener("cancel", (e) => { e.preventDefault(); indietro(); }); $("#v3-chiudi").onclick = () => indietro();
  history.pushState({ vista3d: true }, ""); d.showModal(); stato(T`Apro il file…`);
  try {
    if (typeof sorgente === "string") { richiesta = new AbortController(); questa.blob = await scarica(sorgente, richiesta.signal); } else questa.blob = sorgente;
    if (aperta === questa) carica(piatto, null);
  } catch (e) { if (aperta === questa) stato(e.message, { errore: true }); }
};
})();
