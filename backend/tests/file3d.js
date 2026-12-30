// File .3mf finti per le prove del visualizzatore 3D (1.4.0): cubi di misure note, scritti con la struttura di Bambu Studio.
// Mai usare qui i modelli del gruppo. Uso: const f3d=require('./file3d.js'); f3d.gcode(), f3d.progetto(), …  → Buffer
const zlib = require('zlib');
const TAB = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = TAB[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(voci) {
  const parti = [], centro = []; let off = 0;
  for (const [nome, testo] of Object.entries(voci)) {
    const n = Buffer.from(nome), d = Buffer.from(testo), z = zlib.deflateRawSync(d), t = Buffer.alloc(30), c = Buffer.alloc(46), k = crc(d);
    t.writeUInt32LE(0x04034b50, 0); t.writeUInt16LE(20, 4); t.writeUInt16LE(8, 8); t.writeUInt32LE(k, 14); t.writeUInt32LE(z.length, 18); t.writeUInt32LE(d.length, 22); t.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(k, 16); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    parti.push(t, n, z); centro.push(c, n); off += 30 + n.length + z.length;
  }
  const dir = Buffer.concat(centro), f = Buffer.alloc(22), q = Object.keys(voci).length;
  f.writeUInt32LE(0x06054b50, 0); f.writeUInt16LE(q, 8); f.writeUInt16LE(q, 10); f.writeUInt32LE(dir.length, 12); f.writeUInt32LE(off, 16);
  return Buffer.concat([...parti, dir, f]);
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');   // anteprima del piatto
// un quadrato stampato a strati: lato esterno = lato (la parete, larga 0,4, passa 0,2 mm più dentro)
function percorso(lato, strati, { iniziale = 1, supporti = false } = {}) {
  const a = 100.2, b = 100 + lato - 0.2, r = ['; HEADER_BLOCK_START', '; filament: 1,2', '; HEADER_BLOCK_END', '; filament_colour = #FF0000;#0000FF', '; EXECUTABLE_BLOCK_START', 'M83', `    M620 S${iniziale}A H-1`, `    T${iniziale} H-1`, 'G1 X10 Y10 E5'];
  for (let s = 1; s <= strati; s++) {
    r.push('; CHANGE_LAYER', `; Z_HEIGHT: ${(s * 0.2).toFixed(2)}`, '; LAYER_HEIGHT: 0.2', `G1 Z${(s * 0.2).toFixed(2)}`, `G1 X${a} Y${a}`, '; FEATURE: Outer wall', '; LINE_WIDTH: 0.4',
      `G1 X${b} Y${a} E1`, `G1 X${b} Y${b} E1`, `G1 X${a} Y${b} E1`, `G1 X${a} Y${a} E1`, '; FEATURE: Sparse infill', `G1 X${b} Y${b} E1`);
    if (s === strati) r.push('; FEATURE: Top surface', `G1 X${a} Y${b - 1}`, `G1 X${b} Y${b - 1} E1`);
    if (supporti) r.push('; FEATURE: Support', 'G1 X90 Y90', 'G1 X95 Y90 E1');
  }
  return r.concat('; MACHINE_END_GCODE_START', 'G1 X250 Y250 E9').join('\n') + '\n';
}
const gcode = () => zip({ 'Metadata/plate_1.png': PNG, '3D/3dmodel.model': '<model unit="millimeter"><resources/><build/></model>', 'Metadata/plate_1.gcode': percorso(20, 50), 'Metadata/plate_2.gcode': percorso(30, 10, { iniziale: 0, supporti: true }) });
const cubo = (l) => { const v = []; for (const z of [0, l]) for (const [x, y] of [[0, 0], [l, 0], [l, l], [0, l]]) v.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
  return `<mesh><vertices>${v.join('')}</vertices><triangles>${[[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles></mesh>`; };
const MODELLO = (risorse, costruzione, unita = 'millimeter') => `<?xml version="1.0"?><model unit="${unita}" xmlns:p="x"><resources>${risorse}</resources><build>${costruzione}</build></model>`;
const pezzo = (id, nome, estrusore, tipo = 'normal_part') => `<part id="${id}" subtype="${tipo}"><metadata key="name" value="${nome}"/><metadata key="extruder" value="${estrusore}"/></part>`;
const piatto = (n, istanze) => `<plate><metadata key="plater_id" value="${n}"/>${istanze.map(([o, i]) => `<model_instance><metadata key="object_id" value="${o}"/><metadata key="instance_id" value="${i}"/></model_instance>`).join('')}</plate>`;
// oggetto 9: un cubo da 20 e, sopra, uno da 10 di un altro colore; oggetto 5: cubo da 30. Il 9 sta due volte: piatto 1 e piatto 2
const progetto = () => zip({
  '_rels/.rels': '<Relationships><Relationship Target="/3D/3dmodel.model" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
  '3D/Objects/a.model': MODELLO(`<object id="1" type="model">${cubo(20)}</object><object id="2" type="model">${cubo(10)}</object><object id="3" type="model">${cubo(90)}</object>`, ''),
  '3D/3dmodel.model': MODELLO('<object id="9"><components><component p:path="/3D/Objects/a.model" objectid="1"/><component p:path="/3D/Objects/a.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 20"/><component p:path="/3D/Objects/a.model" objectid="3"/></components></object>' + `<object id="5">${cubo(30)}</object>`,
    '<item objectid="9" transform="1 0 0 0 1 0 0 0 1 50 50 0"/><item objectid="9" transform="1 0 0 0 1 0 0 0 1 400 50 0"/><item objectid="5" transform="1 0 0 0 1 0 0 0 1 440 50 0"/>'),
  'Metadata/project_settings.config': JSON.stringify({ filament_colour: ['#FFFFFF', '#00AA00'] }),
  'Metadata/model_settings.config': `<config><object id="9"><metadata key="name" value="Torre"/><metadata key="extruder" value="1"/>${pezzo(1, 'Base &lt;b&gt;grande&lt;/b&gt;', 1)}${pezzo(2, 'Cima', 2)}${pezzo(3, 'Foro', 1, 'negative_part')}</object><object id="5"><metadata key="name" value="Cubo"/><metadata key="extruder" value="2"/></object>${piatto(1, [[9, 0]])}${piatto(2, [[9, 1], [5, 0]])}</config>`,
});
const generico = () => zip({ '3D/3dmodel.model': MODELLO(`<basematerials id="7"><base name="x" displaycolor="#123456FF"/></basematerials><object id="1" pid="7" pindex="0">${cubo(2)}</object>`, '<item objectid="1"/>', 'centimeter') });
// un vaso a due colori, ritorto: serve alle schermate del README (tests/schermate.js)
const giri = (z0, z1) => { const N = 96, P = 40, v = [], t = [], h = 90, k = (a, b) => a * N + (b % N);
  for (let i = 0; i <= P; i++) for (let j = 0; j < N; j++) { const z = z0 + (z1 - z0) * i / P, u = z / h, a = 2 * Math.PI * j / N, r = 22 + 9 * Math.sin(u * 3.6 + 0.3) + 1.8 * Math.cos(8 * (a + u * 1.5));
    v.push(`<vertex x="${(r * Math.cos(a)).toFixed(3)}" y="${(r * Math.sin(a)).toFixed(3)}" z="${z.toFixed(3)}"/>`); }
  for (let i = 0; i < P; i++) for (let j = 0; j < N; j++) t.push([k(i, j), k(i, j + 1), k(i + 1, j + 1)], [k(i, j), k(i + 1, j + 1), k(i + 1, j)]);
  const c = v.length; v.push(`<vertex x="0" y="0" z="${z0}"/>`, `<vertex x="0" y="0" z="${z1}"/>`);
  for (let j = 0; j < N; j++) t.push([c, k(0, j + 1), k(0, j)], [c + 1, k(P, j), k(P, j + 1)]);
  return `<mesh><vertices>${v.join('')}</vertices><triangles>${t.map((x) => `<triangle v1="${x[0]}" v2="${x[1]}" v3="${x[2]}"/>`).join('')}</triangles></mesh>`; };
const vaso = () => zip({ '3D/3dmodel.model': MODELLO(`<basematerials id="7"><base name="a" displaycolor="#1F8A85FF"/><base name="b" displaycolor="#E0651FFF"/></basematerials><object id="1" pid="7" pindex="0">${giri(0, 58)}</object><object id="2" pid="7" pindex="1">${giri(58, 90)}</object>`, '<item objectid="1"/><item objectid="2"/>') });
const ciclico = () => zip({ '3D/3dmodel.model': MODELLO('<object id="1"><components><component objectid="2"/><component objectid="2"/></components></object><object id="2"><components><component objectid="1"/></components></object>' + `<object id="3">${cubo(2)}</object>`, '<item objectid="1"/>') });
const indiciRotti = () => zip({ '3D/3dmodel.model': MODELLO(`<object id="1">${cubo(2).replace('v3="1"', 'v3="99"')}</object>`, '<item objectid="1"/>') });
const senzaNiente = () => zip({ 'Metadata/plate_1.png': PNG, '3D/3dmodel.model': MODELLO('', '') });
const gonfiato = () => zip({ 'Metadata/plate_1.gcode': Buffer.alloc(620e6, '; niente\n') });
const troncato = () => { const b = gcode(); return b.subarray(0, b.length >> 1); };
module.exports = { vaso, gcode, progetto, generico, ciclico, indiciRotti, senzaNiente, gonfiato, troncato, finto: () => Buffer.from('non sono uno zip '.repeat(50)) };
