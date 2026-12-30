// Schermate del README (docs/img), sempre con dati finti: gruppo di prova Anna, Bruno, Carla. Una lingua per volta:
//   1. python tests/avvia_e2e.py --vuoto          (server nuovo: il gruppo lo crea questo script)
//   2. NODE_PATH=<cartella con playwright>/node_modules node backend/tests/schermate.js it|en [cartella]
const { chromium } = require('playwright');
const path = require('path');
const f3d = require('./file3d.js');
const U = process.env.E2E_URL_VUOTO || 'http://127.0.0.1:8798';
const L = process.argv[2] === 'en' ? 'en' : 'it', DOVE = process.argv[3] || path.join(__dirname, '..', '..', 'docs', 'img');
const t = (it, en) => (L === 'en' ? en : it);
const giorno = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

(async () => {
  const b = await chromium.launch();
  const lingua = { locale: L === 'en' ? 'en-GB' : 'it-IT' };
  const tel = await b.newContext({ ...lingua, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await tel.newPage(), errori = [];
  p.on('pageerror', (e) => errori.push(e.message));
  await p.goto(U + '/');
  const api = async (metodo, dove, corpo) => {
    const r = await p.evaluate(async ([m, d, c]) => { const x = await fetch('/api' + d, { method: m, headers: { 'Content-Type': 'application/json' }, body: c && JSON.stringify(c) }); return [x.status, await x.text()]; }, [metodo, dove, corpo]);
    if (r[0] >= 400) throw new Error(`${metodo} ${dove}: ${r.join(' ')}`);
    return r[1] ? JSON.parse(r[1]) : null;
  };
  await api('POST', '/avvio', { codice: 'prova-avvio', marchio: t('Laboratorio', 'The Workshop'), titolo: t('La nostra stampante', 'Our printer'), nome: 'Anna', colore: '#2F5DA8', password: 'prova-schermate',
    soci: [{ nome: 'Bruno', colore: '#8A4FBF', dal: giorno(-60) }, { nome: 'Carla', colore: '#13838F', dal: giorno(-60) }], ospite: 'Bruno' });

  await api('PUT', '/gestore', { nome: 'Anna' });
  const bobina = async (materiale, variante, marca, nome, colore, prezzo, pagata_da, slot) => {
    const { id } = await api('POST', '/bobine', { materiale, variante, marca, colore_nome: nome, colore, prezzo, pagata_da, data_acquisto: giorno(-40), stato_asciugatura: 'pronto',
      spool: { modo: 'nuovo', nuovo: { marca, proprietario: 'comune' } } });
    if (slot !== undefined) await api('PUT', '/posizioni/' + (await api('GET', '/posizioni')).slot[slot].id, { materiale_id: id });
    return id;
  };
  const arancio = await bobina('PLA', 'Matte', 'Bambu Lab', t('Arancio', 'Orange'), '#E0651F', '21.90', 'Anna', 0);
  const acqua = await bobina('PLA', 'Basic', 'Bambu Lab', t('Verde acqua', 'Teal'), '#1F8A85', '19.90', 'Bruno', 1);
  const giallo = await bobina('PETG', 'HF', 'Bambu Lab', t('Giallo', 'Yellow'), '#F2B93B', '22.50', 'Carla', 2);
  const bianco = await bobina('PLA', null, 'Sunlu', t('Bianco', 'White'), '#F4F1EA', '15.90', 'Anna', 3);
  await bobina('TPU', '95A', 'Sunlu', t('Nero', 'Black'), '#2A2622', '24.00', 'Bruno');
  await bobina('ASA', null, 'Polymaker', t('Grigio', 'Grey'), '#8C8F93', '28.50', 'Carla');

  for (const [g, chi, titolo, ore, consumi, altro] of [
    [-24, 'Bruno', t('Supporto cuffie', 'Headphone stand'), 6.5, [[bianco, 168]], { voto: 5 }],
    [-19, 'Anna', t('Organizer da scrivania', 'Desk organiser'), 9.25, [[acqua, 212], [arancio, 34]], { voto: 4 }],
    [-15, 'Carla', t('Ganci per bicicletta', 'Bike wall hooks'), 5, [[giallo, 143]], { voto: 5 }],
    [-11, 'Carla', t('Vaso ritorto', 'Twisted vase'), 4.5, [[arancio, 96]], { esito: 'fallita', motivo_fallimento: 'si_stacca' }],
    [-10, 'Carla', t('Vaso ritorto', 'Twisted vase'), 7.75, [[acqua, 121], [arancio, 74]], { voto: 5 }],
    [-6, 'Anna', t('Scatola per ugelli', 'Nozzle box'), 3.5, [[bianco, 88]], { comune: true }],
    [-3, 'Bruno', t('Lampada a fasce', 'Striped lamp'), 11, [[bianco, 240], [arancio, 62]], { voto: 4 }],
    [-1, 'Anna', t('Porta spezie', 'Spice rack'), 8.25, [[giallo, 226]], { voto: 5 }],
  ]) await api('POST', '/stampe', { data: giorno(g), chi, descrizione: titolo, ore, consumi: consumi.map(([bobina_id, grammi]) => ({ bobina_id, grammi })), ...altro });
  await api('POST', '/spese', { data: giorno(-20), importo: '36.00', descrizione: t('Piatto di ricambio', 'Spare build plate'), ripartizione: 'uguale', pagata_da: 'Carla' });
  await api('POST', '/prenotazioni', { inizio: giorno(1) + 'T18:00:00', fine: giorno(1) + 'T23:30:00', descrizione: t('Portavasi da balcone', 'Balcony planter') });

  await p.reload();      // la pagina rilegge nome e titolo del gruppo
  // via il pulsante delle note (lo vede solo l'amministratore) e il contorno del pulsante attivo
  const foto = async (q, nome) => { await q.waitForTimeout(900); await q.addStyleTag({ content: '#note-sv-btn { display: none !important }' }); await q.evaluate(() => document.activeElement?.blur()); await q.screenshot({ path: path.join(DOVE, `${nome}.${L}.png`) }); };
  for (const [h, nome] of [['home', 'home'], ['conti', 'conti'], ['bobine', 'magazzino']]) { await p.goto(U + '/#/' + h); await foto(p, nome); }
  await p.goto(U + '/#/archivio'); await p.waitForTimeout(900);
  await p.setInputFiles('#a-3d-file', { name: t('vaso-ritorto.3mf', 'twisted-vase.3mf'), mimeType: 'model/3mf', buffer: f3d.vaso() });
  await p.waitForTimeout(2500); await foto(p, '3d');
  const pc = await b.newContext({ ...lingua, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, storageState: await tel.storageState() });
  const q = await pc.newPage(); q.on('pageerror', (e) => errori.push(e.message));
  await q.goto(U + '/#/home'); await foto(q, 'computer');
  await b.close();
  console.log(errori.length ? 'ERRORI: ' + errori.join(' | ') : `Schermate ${L} in ${DOVE}`);
  process.exit(errori.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
