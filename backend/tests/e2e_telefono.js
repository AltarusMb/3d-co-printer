// Prova "da telefono" (Playwright, Pixel 7, touch) di tutti i flussi che scrivono dati: magazzino (bobine,
// spool, associazioni, slot in stampante, esaurimento, eliminazione), stampe, spese, pagamenti,
// prenotazioni, impostazioni (regole e gestore), creazione accesso. Da lanciare a ogni versione prima del NAS.
// Uso: app avviata su 127.0.0.1:8799 con database vuoto, Anna/Bruno con password "prova-<nome>"
// e Carla senza accesso (vedi tests/avvia_e2e.py); poi:  NODE_PATH=<cartella con playwright>/node_modules node e2e_telefono.js
const {chromium, devices}=require('playwright');
const U=process.env.E2E_URL||'http://127.0.0.1:8799';
const FOTO=process.env.E2E_FOTO||'.';
const esiti=[]; const ok=(n,c,x='')=>esiti.push(`${c?'OK  ':'KO  '} ${n}${x?' — '+x:''}`);
(async()=>{const b=await chromium.launch();
const nuovaPagina=async()=>{const ctx=await b.newContext({...devices['Pixel 7'],locale:'it-IT'}); const p=await ctx.newPage();
  p.errori=[]; p.attesi=[]; p.on('pageerror',e=>p.errori.push(e.message));
  p.on('response',async r=>{ const u=r.url(); if(u.includes('/api/')&&r.status()>=400&&!u.endsWith('/api/me')){ const t=r.status()+' '+u.replace(/^.*\/api/,'/api')+' '+(await r.text()).slice(0,120); (p.atteso&&p.atteso(r)?p.attesi:p.errori).push(t);} });
  return p;};
const sessione=async(nome)=>{const p=await nuovaPagina();
  await p.goto(U+'/'); await p.waitForTimeout(700); await p.fill('#a-nome',nome); await p.fill('#a-pw','prova-'+nome); await p.tap('#f-accesso button[type=submit]'); await p.waitForTimeout(1000); return p;};
const api=(p,path)=>p.evaluate(async(x)=>(await fetch('/api'+x)).json(),path);
const aperto=(p)=>p.evaluate(()=>document.querySelector('#dialogo').open);
const salva=async(p)=>{ await p.tap('#dialogo-form button[type=submit]'); await p.waitForTimeout(900); return !(await aperto(p)); };
const vai=async(p,h)=>{ await p.goto(U+'/#/'+h); await p.waitForTimeout(900); };
const bobina=async(p,colore)=>(await api(p,'/bobine?archiviate=true')).bobine.find(x=>x.colore_nome===colore);

// ===== Bruno (gestore) =====
let m=await sessione('Bruno');
await vai(m,'bobine');
ok('Magazzino: 5 slot sempre mostrati in ordine', (await m.$$eval('.slot figcaption b',e=>e.map(x=>x.textContent))).join(',')==='A1,A2,A3,A4,Esterno');
// 1. nuova bobina con NUOVO spool (prezzo con la virgola)
await m.tap('#b-nuova'); await m.waitForTimeout(400);
ok('Nuova bobina: prezzo abilitato', !(await m.$eval('#bo-prezzo',e=>e.disabled)));
await m.selectOption('#bo-mat','PETG'); await m.fill('#bo-colnome','Nero'); await m.fill('#bo-prezzo','22,50');
await m.tap('#bo-spool-modo [data-v=nuovo]'); await m.waitForTimeout(200);
ok('Scelta "Nuovo" mostra i campi dello spool', await m.isVisible('#ns-marca'));
await m.screenshot({path:FOTO+'/e2e_nuova_bobina.png'});
ok('Bruno: salva bobina + nuovo spool', await salva(m), m.errori.join(' | '));
let petg=await bobina(m,'Nero');
ok('Bobina "PETG Nero" a 22.50 con spool', petg && petg.nome==='PETG Nero' && petg.prezzo==='22.50' && !!petg.spool, JSON.stringify(petg&&[petg.nome,petg.prezzo,petg.spool]));
// 2. ricarica senza spool
await m.tap('#b-nuova'); await m.waitForTimeout(400);
await m.selectOption('#bo-mat','PLA'); await m.fill('#bo-var','Matte'); await m.fill('#bo-colnome','Bianco'); await m.fill('#bo-prezzo','19.9');
ok('Bruno: salva ricarica senza spool', await salva(m), m.errori.join(' | '));
let pla=await bobina(m,'Bianco');
ok('Ricarica senza spool, non caricabile', pla && !pla.spool && !pla.caricabile);
// 3. spool separato
await vai(m,'bobine'); await m.tap('#m-schede [data-s=spool]'); await m.waitForTimeout(700);
await m.tap('#b-nuova'); await m.waitForTimeout(400);
await m.fill('#sp-marca','Sunlu'); await m.fill('#sp-mod','Plastica 1 kg');
ok('Bruno: salva spool separato', await salva(m), m.errori.join(' | '));
let k=(await api(m,'/spool')).contatori;
ok('Contatori spool 2 totali / 1 occupato / 1 disponibile', k.totali===2&&k.occupati===1&&k.disponibili===1, JSON.stringify(k));
await m.screenshot({path:FOTO+'/e2e_spool.png'});
// 4. associa lo spool libero alla ricarica
await m.tap('#m-schede [data-s=materiali]'); await m.waitForTimeout(700);
await m.tap(`[data-associa="${pla.id}"]`); await m.waitForTimeout(400);
ok('Associa: proposto solo lo spool libero', (await m.$$eval('#as-spool option',e=>e.map(x=>x.textContent))).every(t=>t.includes('Sunlu')));
ok('Bruno: salva associazione', await salva(m), m.errori.join(' | '));
k=(await api(m,'/spool')).contatori; ok('Dopo l\'associazione 0 disponibili', k.disponibili===0&&k.occupati===2, JSON.stringify(k));
// 5. A1 ← PETG nero
await vai(m,'bobine'); await m.tap('[data-slot="A1"]'); await m.waitForTimeout(400);
await m.selectOption('#sl-mat',petg.id); ok('Bruno: carica PETG in A1', await salva(m), m.errori.join(' | '));
let pos=await api(m,'/posizioni'); ok('A1 contiene PETG Nero', pos.slot[0].materiale&&pos.slot[0].materiale.id===petg.id);
// 6. A1 ← PLA bianco: serve la conferma di sostituzione
await vai(m,'bobine'); await m.tap('[data-slot="A1"]'); await m.waitForTimeout(400);
await m.selectOption('#sl-mat',pla.id);
m.atteso=(r)=>r.status()===409&&r.url().includes('/posizioni/');
await m.tap('#dialogo-form button[type=submit]'); await m.waitForTimeout(1000);
const testo=await m.textContent('#dialogo-form');
ok('Avviso di sostituzione', await aperto(m) && testo.includes('A1 contiene PETG Nero') && testo.includes('tornerà in magazzino'), testo.slice(0,160));
await m.screenshot({path:FOTO+'/e2e_sostituzione.png'});
await m.tap('[data-chiudi]'); await m.waitForTimeout(400);
pos=await api(m,'/posizioni'); ok('Annulla: A1 invariato', pos.slot[0].materiale.id===petg.id);
await m.tap('[data-slot="A1"]'); await m.waitForTimeout(400); await m.selectOption('#sl-mat',pla.id);
await m.tap('#dialogo-form button[type=submit]'); await m.waitForTimeout(1000);
ok('Bruno: conferma sostituzione', await salva(m), m.errori.join(' | '));
m.atteso=null;
pos=await api(m,'/posizioni'); petg=await bobina(m,'Nero');
ok('A1 = PLA, PETG in magazzino con il suo spool', pos.slot[0].materiale.id===pla.id && !petg.slot && !!petg.spool);
// 7. modifica PETG: variante → nome composto
await vai(m,'bobine'); await m.tap(`[data-modifica="${petg.id}"]`); await m.waitForTimeout(400);
await m.fill('#bo-var','HF'); ok('Bruno: salva modifica bobina', await salva(m), m.errori.join(' | '));
ok('Nome ricomposto "PETG HF Nero"', (await bobina(m,'Nero')).nome==='PETG HF Nero');
await vai(m,'home'); await m.screenshot({path:FOTO+'/e2e_home.png'});
ok('Home: In stampante + In magazzino', (await m.textContent('#vista')).includes('In stampante') && (await m.textContent('#vista')).includes('In magazzino'));

// ===== Carla: crea l'accesso dall'app =====
let a=await nuovaPagina();
await a.goto(U+'/'); await a.waitForTimeout(700); await a.tap('[data-s=crea]'); await a.waitForTimeout(300);
await a.selectOption('#a-nome','Carla'); await a.fill('#a-pw','password-carla'); await a.fill('#a-pw2','password-carla'); await a.tap('#f-accesso button[type=submit]'); await a.waitForTimeout(1200);
ok('Carla: crea accesso dall\'app', (await api(a,'/me')).nome==='Carla');
await vai(a,'bobine');
ok('Carla (non gestore): slot non modificabili', (await a.$$('[data-slot]')).length===0);
await a.tap(`[data-modifica="${pla.id}"]`); await a.waitForTimeout(400);
ok('Carla: prezzo bloccato sulla bobina di Bruno', await a.$eval('#bo-prezzo',e=>e.disabled));
await a.fill('#bo-dove','Box asciutto'); await a.selectOption('#bo-asc','da_asciugare');
ok('Carla: salva dove e asciugatura', await salva(a), a.errori.join(' | '));
pla=await bobina(a,'Bianco'); ok('Dove e asciugatura salvati', pla.dove==='Box asciutto'&&pla.stato_asciugatura==='da_asciugare');
// bobina sua inserita per errore → Elimina
await vai(a,'bobine'); await a.tap('#b-nuova'); await a.waitForTimeout(400);
await a.fill('#bo-colnome','Rosso'); await a.fill('#bo-marca','Sunlu'); await a.uncheck('#bo-bambu'); await a.fill('#bo-prezzo','15');
ok('Carla: salva bobina non originale', await salva(a), a.errori.join(' | '));
const rossa=await bobina(a,'Rosso'); ok('Marker "originale Bambu" = no', rossa && rossa.originale_bambu===false && rossa.marca==='Sunlu');
await vai(a,'bobine'); await a.tap(`[data-elimina="${rossa.id}"]`); await a.waitForTimeout(400);
ok('Carla: elimina bobina mai usata', await salva(a), a.errori.join(' | '));
ok('Bobina eliminata', !(await bobina(a,'Rosso')));
// stampa con grammi con la virgola sul PETG
await vai(a,'registra'); await a.selectOption('[data-campo=bobina_id]',petg.id);
await a.fill('[data-campo=grammi]','42,5'); await a.fill('#r-ore','1'); await a.fill('#r-min','30'); await a.fill('#r-desc','Portachiavi'); await a.waitForTimeout(700);
await a.tap('#r-salva'); await a.waitForTimeout(1200);
const st=await api(a,'/stampe'); ok('Carla: stampa registrata (42,5 g, 1h30)', st.length===1 && st[0].consumi[petg.id]==='42.5', JSON.stringify(st.map(x=>[x.descrizione,x.consumi]))+' '+a.errori.join(' | '));
// spesa, pagamento, prenotazione
await vai(a,'conti'); await a.tap('#c-spesa'); await a.waitForTimeout(400);
await a.fill('#sp-desc','Colla stick'); await a.fill('#sp-imp','6,90'); ok('Carla: salva spesa', await salva(a), a.errori.join(' | '));
await vai(a,'conti');
const paga=await a.$('[data-paga]'); if (paga) { await paga.tap(); await a.waitForTimeout(400); ok('Carla: salva "Ho pagato"', await salva(a), a.errori.join(' | ')); } else ok('Carla: pulsante Ho pagato presente', false);
await vai(a,'prenota'); await a.tap('#p-nuova'); await a.waitForTimeout(400);
await a.fill('#pr-desc','Ingranaggi'); ok('Carla: salva prenotazione', await salva(a), a.errori.join(' | '));
ok('Prenotazione presente', (await api(a,'/prenotazioni')).length===1);

// ===== Bruno: conferma esaurimento del PETG (in magazzino) =====
await vai(m,'bobine'); await m.tap(`[data-esaurita="${petg.id}"]`); await m.waitForTimeout(400);
ok('Esaurimento: la conferma spiega che lo spool torna disponibile', (await m.textContent('#dialogo-form')).includes('torna disponibile'));
ok('Bruno: conferma esaurimento', await salva(m), m.errori.join(' | '));
k=(await api(m,'/spool')).contatori; ok('Spool del PETG di nuovo disponibile', k.disponibili===1, JSON.stringify(k));
ok('PETG esaurito ma nello storico', (await bobina(m,'Nero')).stato==='esaurito' && (await api(m,'/stampe')).length===1);
await m.tap('#b-filtri [data-f=esaurite]'); await m.waitForTimeout(600);
await m.tap(`[data-ripristina="${petg.id}"]`); await m.waitForTimeout(800);
ok('Bruno: ripristina bobina esaurita', (await bobina(m,'Nero')).stato==='attivo', m.errori.join(' | '));

// ===== Anna (admin): regole e gestore =====
let z=await sessione('Anna'); await vai(z,'impostazioni');
await z.fill('#i-kwh','0,28'); await z.tap('#f-regole button[type=submit]'); await z.waitForTimeout(1000);
ok('Anna: regole salvate con 0,28 €/kWh', (await api(z,'/regole')).prezzo_kwh==='0.28', z.errori.join(' | '));
await vai(z,'impostazioni'); ok('Regole: il costo della corrente si legge con la virgola', (await z.inputValue('#i-kwh'))==='0,28');
await vai(z,'impostazioni'); await z.selectOption('#i-gestore','Carla'); await z.tap('#f-gestore button[type=submit]'); await z.waitForTimeout(900);
ok('Anna: gestore cambiato in Carla', (await api(a,'/posizioni')).gestore==='Carla', z.errori.join(' | '));
await vai(z,'impostazioni'); await z.selectOption('#i-gestore','Bruno'); await z.tap('#f-gestore button[type=submit]'); await z.waitForTimeout(900);
ok('Anna: gestore di nuovo Bruno', (await api(z,'/posizioni')).gestore==='Bruno');
// Chi ha comprato cosa (Conti) e filtro "Comprate da" (Magazzino)
await vai(z,'conti'); await z.tap('[data-acquisti="Bruno"] summary'); await z.waitForTimeout(400);
const acqTesto=await z.textContent('[data-acquisti="Bruno"]');
ok('Conti: Bruno, filamento anticipato e già rimborsato', acqTesto.includes('anticipato') && acqTesto.includes('Già rimborsato') && acqTesto.includes('PLA Matte Bianco'), acqTesto.replace(/\s+/g,' ').slice(0,180));
await vai(z,'bobine'); await z.selectOption('#b-chi','Bruno'); await z.waitForTimeout(700);
ok('Magazzino: filtro Comprate da Bruno', (await z.textContent('#vista')).includes('Bruno: 2 bobine') , (await z.$$eval('.bobina .nome',e=>e.map(x=>x.textContent))).join(','));
await z.selectOption('#b-chi',''); await z.waitForTimeout(500);
// Bruno non può eliminare la stampa di Carla: niente ✕
await vai(m,'conti'); await m.tap('#c-stampe summary'); await m.waitForTimeout(900);
ok('Bruno: stampa di Carla in elenco ma senza ✕', (await m.$$('#c-stampe .riga')).length===1 && !(await m.$('#c-stampe [data-elimina-stampa]')));
// Anna (admin) elimina la stampa di Carla da Conti → Stampe registrate
await vai(z,'conti'); await z.tap('#c-stampe summary'); await z.waitForTimeout(900);
const x=await z.$('#c-stampe [data-elimina-stampa]');
if (x) { await x.tap(); await z.waitForTimeout(400); ok('Anna: elimina stampa altrui', await salva(z), z.errori.join(' | ')); }
else ok('Anna: ✕ sulla stampa di Carla', false);
ok('Stampa eliminata, grammi tornati alla bobina', (await api(z,'/stampe')).length===0 && (await bobina(z,'Nero')).grammi_rimasti==='1000');
// Anna elimina uno spool libero
await vai(z,'bobine'); await z.tap('#m-schede [data-s=spool]'); await z.waitForTimeout(700);
const prima=(await api(z,'/spool')).spool.length; const del=await z.$('[data-elimina-spool]');
if (del) { await del.tap(); await z.waitForTimeout(400); ok('Anna: elimina spool libero', await salva(z), z.errori.join(' | ')); }
else ok('Anna: pulsante Elimina spool', false);
ok('Spool eliminato', (await api(z,'/spool')).spool.length===prima-1);
// Bruno conferma il pagamento
await vai(m,'conti'); const conf=await m.$('[data-conferma]');
if (conf) { await conf.tap(); await m.waitForTimeout(800); ok('Bruno: conferma pagamento', (await api(m,'/pagamenti'))[0].confermato===true); } else ok('Bruno: pagamento da confermare visibile', false);

// ===== Bozze: Carla simula, solo lui la vede, poi conferma "Stampata" =====
await vai(a,'registra'); await a.selectOption('[data-campo=bobina_id]',petg.id);
await a.fill('[data-campo=grammi]','50'); await a.fill('#r-ore','2'); await a.fill('#r-desc','Vaso di prova'); await a.waitForTimeout(600);
await a.tap('#r-bozza'); await a.waitForTimeout(1200);
ok('Carla: salva bozza', (await api(a,'/bozze')).length===1, a.errori.join(' | '));
ok('Bozza fuori dai conti e invisibile agli altri', (await api(a,'/stampe')).length===0 && (await api(m,'/bozze')).length===0 && (await api(z,'/bozze')).length===0);
await vai(a,'home');
ok('Home di Carla: "Le mie bozze"', (await a.textContent('#vista')).includes('Le mie bozze'));
await vai(m,'home'); ok('Home di Bruno: nessuna bozza', !(await m.textContent('#vista')).includes('Le mie bozze'));
await a.tap('[data-bozza]'); await a.waitForTimeout(1000);
ok('Bozza riaperta con i dati', (await a.$eval('#r-desc',e=>e.value))==='Vaso di prova' && (await a.$eval('[data-campo=grammi]',e=>e.value))==='50');
await a.screenshot({path:FOTO+'/e2e_bozza.png'});
await a.fill('[data-campo=grammi]','46'); await a.waitForTimeout(400);
await a.tap('#r-conferma'); await a.waitForTimeout(400);
ok('Carla: conferma "Stampata"', await salva(a), a.errori.join(' | '));
let def=await api(z,'/stampe');
ok('Bozza diventata definitiva con i grammi reali', def.length===1 && def[0].consumi[petg.id]==='46' && (await api(a,'/bozze')).length===0, JSON.stringify(def.map(x=>x.consumi)));
// ===== Stampa comune: Bruno stampa un pezzo per la stampante =====
await vai(m,'registra'); await m.tap('#r-paga [data-tutti]'); await m.waitForTimeout(200);
ok('Comune: "Chi l\'ha lanciata" e nota divisione', (await m.isVisible('#r-lancia')) && (await m.textContent('#r-paga-nota')).includes('parti uguali'));
await m.selectOption('[data-campo=bobina_id]',pla.id); await m.fill('[data-campo=grammi]','30'); await m.fill('#r-desc','Supporto bobina'); await m.waitForTimeout(800);
ok('Anteprima: quota a testa', (await m.textContent('#r-costo')).includes('a testa'));
await m.screenshot({path:FOTO+'/e2e_comune.png'});
await m.tap('#r-salva'); await m.waitForTimeout(1200);
def=await api(z,'/stampe'); const com=def.find(x=>x.comune);
ok('Stampa comune salvata', !!com && com.descrizione==='Supporto bobina', m.errori.join(' | '));
await vai(z,'home'); ok('Home: etichetta Comune', (await z.textContent('#vista')).includes('lanciata da Bruno'));

// ===== 0.8: scheda dettagliata, Archivio, pagina della stampa, modifica =====
ok('Barra: 5 voci con Archivio, senza Conti', (await a.$$eval('#barra a',e=>e.filter(x=>x.offsetParent!==null).map(x=>x.dataset.tab))).join(',')==='home,prenota,registra,archivio,bobine');
await vai(a,'registra'); await a.fill('#r-desc','Porta-cuffie'); await a.selectOption('[data-campo=bobina_id]',pla.id);
await a.fill('[data-campo=grammi]','64'); await a.fill('#r-ore','3'); await a.fill('#r-min','15'); await a.fill('#r-ora','21:30');
await a.tap('#r-altri'); await a.fill('#r-dest','regalo a Luca');
await a.tap('#r-esito [data-v=parziale]'); await a.selectOption('#r-motivo','layer_shift');
await a.tap('#r-tecnica summary'); await a.fill('#t-piatto','Textured PEI'); await a.selectOption('#t-ugd','0.4'); await a.fill('#t-layer','0,2'); await a.selectOption('#t-sup','albero');
await a.tap('#r-altro summary'); await a.fill('#r-note','Rifare con più pareti'); await a.tap('#r-voto [data-v="4"]');
await a.fill('#r-etichetta','casa'); await a.press('#r-etichetta','Enter'); await a.waitForTimeout(500);
ok('Fine calcolata dall\'ora di inizio', (await a.textContent('#r-fine')).includes('00:45'), await a.textContent('#r-fine'));
await a.tap('#r-salva'); await a.waitForTimeout(1300);
let pc=(await api(a,'/stampe?limite=1000')).find(x=>x.descrizione==='Porta-cuffie');
ok('Carla: salva scheda dettagliata', !!pc && pc.esito==='parziale' && pc.motivo_fallimento==='layer_shift' && pc.voto===4 && pc.etichette.join()==='casa'
   && pc.per_altri && pc.destinatario==='regalo a Luca' && pc.tecnica.layer_mm==='0.2' && pc.tecnica.supporti==='albero' && pc.ora_inizio==='21:30', JSON.stringify(pc&&[pc.esito,pc.tecnica])+' '+a.errori.join(' | '));
await vai(a,'archivio');
ok('Archivio: tutte le stampe definitive', (await a.$$('.scheda-stampa')).length===(await api(a,'/stampe?limite=1000')).length);
await a.selectOption('#a-esito','parziale'); await a.waitForTimeout(800);
ok('Archivio: filtro per esito', (await a.$$('.scheda-stampa')).length===1);
await a.screenshot({path:FOTO+'/e2e_archivio.png'});
await a.tap('.scheda-stampa'); await a.waitForTimeout(1000);
const det=await a.textContent('#vista');
ok('Pagina stampa: dati tecnici, note, motivo', det.includes('Porta-cuffie') && det.includes('Layer shift') && det.includes('0,2 mm') && det.includes('Rifare con più pareti') && /fine .*00:45/.test(det));
await a.tap('#s-modifica'); await a.waitForTimeout(1000);
ok('Modifica: scheda precompilata', (await a.$eval('#r-desc',e=>e.value))==='Porta-cuffie' && (await a.$eval('#t-layer',e=>e.value))==='0,2');
await a.fill('#r-note','Rifare con 3 pareti'); await a.fill('[data-campo=grammi]','70'); await a.tap('#r-salva'); await a.waitForTimeout(1300);
pc=(await api(a,'/stampe?limite=1000')).find(x=>x.descrizione==='Porta-cuffie');
ok('Carla: modifica salvata e ricalcolata', pc.note==='Rifare con 3 pareti' && pc.consumi[pla.id]==='70' && !!pc.modificata, a.errori.join(' | '));
ok('Modifica nel registro', (await api(z,'/registro')).some(r=>r.azione==='stampa modificata'));
await vai(m,'stampa/'+pc.id); ok('Bruno: niente Modifica sulla stampa di Carla', !(await m.$('#s-modifica')));
await vai(z,'stampa/'+pc.id); ok('Anna (admin): può modificare', !!(await z.$('#s-modifica')));

// ===== 0.8.2: allegati (foto, file 3D), galleria, import .3mf con scelta dei piatti, Ristampa =====
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
await vai(a,'stampa/'+pc.id);
await a.setInputFiles('#s-file',[{name:'foto.png',mimeType:'image/png',buffer:PNG},{name:'pezzo.stl',mimeType:'model/stl',buffer:Buffer.from('solid x\nendsolid x\n')}]);
await a.waitForSelector('#g-scorri img',{timeout:15000}).catch(()=>{}); await a.waitForTimeout(600);
let det2=await api(a,'/stampe/'+pc.id);
ok('Carla: carica foto e .stl', det2.allegati.length===2 && det2.copertina===det2.allegati.find(x=>x.tipo==='foto').id, JSON.stringify(det2.allegati.map(x=>[x.nome,x.tipo]))+' '+a.errori.join(' | '));
ok('Galleria e sezione File', await a.isVisible('#g-scorri img') && (await a.textContent('#vista')).includes('pezzo.stl'));
await a.screenshot({path:FOTO+'/e2e_galleria.png'});
await vai(m,'home'); await vai(m,'stampa/'+pc.id); await m.waitForSelector('#g-scorri img',{timeout:10000}).catch(()=>{});
ok('Bruno vede la galleria ma non può eliminare i file di Carla', await m.isVisible('#g-scorri img') && !(await m.$('[data-elimina-allegato]')));
await vai(a,'stampa/'+pc.id); const stl=det2.allegati.find(x=>x.tipo==='modello').id;
await a.tap(`[data-elimina-allegato="${stl}"]`); await a.waitForTimeout(400);
ok('Carla: elimina il file .stl', await salva(a) && (await api(a,'/stampe/'+pc.id)).allegati.length===1, a.errori.join(' | '));
await vai(a,'archivio'); ok('Archivio: copertina con la foto', !!(await a.$('.scheda-stampa .copertina img')));
const F3MF=process.env.E2E_3MF;
if (F3MF) {
  const bozzePrima=(await api(a,'/bozze')).length;
  await vai(a,'registra'); await a.setInputFiles('#r-3mf',F3MF);
  await a.waitForSelector('#r-3mf-piatti [data-piatto]',{timeout:30000}).catch(()=>{});
  const piatti=(await a.$$('#r-3mf-piatti [data-piatto]')).length;
  ok('Import .3mf: piatti con anteprima', piatti>=2 && (await a.$$('#r-3mf-piatti img')).length===piatti, `${piatti} piatti `+a.errori.join(' | '));
  await a.screenshot({path:FOTO+'/e2e_import_3mf.png',fullPage:true});
  for (const c of await a.$$('#r-3mf-piatti [data-piatto]')) await c.check();
  await a.waitForTimeout(300);
  ok('Più piatti: "Unisci" e "Salva N bozze"', await a.isVisible('#r-3mf-unisci-box') && await a.isVisible('#r-3mf-bozze'));
  await a.tap('#r-3mf-bozze'); await a.waitForTimeout(2000);
  const bozze=await api(a,'/bozze');
  ok('Una bozza per piatto, ognuna col suo .3mf', bozze.length===bozzePrima+piatti && bozze.slice(0,piatti).every(b=>b.allegati.some(x=>x.nome.endsWith('.3mf')&&x.piatto)), a.errori.join(' | '));
  // un solo piatto → compila la scheda e salva come stampa
  await vai(a,'registra'); await a.setInputFiles('#r-3mf',F3MF);
  await a.waitForSelector('#r-3mf-piatti [data-piatto="2"]',{timeout:30000});
  await a.check('#r-3mf-piatti [data-piatto="2"]'); await a.waitForTimeout(200); await a.tap('#r-3mf-compila'); await a.waitForTimeout(800);
  ok('Compila: tempo e tecnica dal piatto 2', (await a.$eval('#r-ore',e=>e.value))==='1' && (await a.$eval('#r-min',e=>e.value))==='48' && (await a.$eval('#t-layer',e=>e.value))==='0,16', [await a.$eval('#r-ore',e=>e.value),await a.$eval('#r-min',e=>e.value)].join(':'));
  await a.tap('#r-salva'); await a.waitForTimeout(1500);
  ok('Dopo il salvataggio si apre la pagina della stampa', (await a.evaluate(()=>location.hash)).startsWith('#/stampa/'));
  const nuova=await api(a,'/stampe/'+decodeURIComponent((await a.evaluate(()=>location.hash)).split('/')[2]));
  ok('Stampa dal piatto 2 con .3mf e copertina', nuova.allegati.some(x=>x.piatto===2) && !!nuova.copertina && nuova.tecnica.profilo, JSON.stringify(nuova.tecnica));
  await a.tap('#s-ristampa'); await a.waitForTimeout(1500);
  ok('Ristampa: si apre una nuova bozza', (await a.textContent('h1'))==='Bozza' && (await api(a,'/bozze')).length===bozzePrima+piatti+1);
} else esiti.push('--   Import .3mf non provato: imposta E2E_3MF con il percorso di un .gcode.3mf');
await vai(z,'impostazioni'); ok('Impostazioni: spazio dei file', (await z.textContent('#vista')).includes('Spazio usato'));

// ===== 0.9.0: orari vietati, prenotazioni su più giorni con materiali, preparazione, spese correggibili, file nella scheda, note =====
const iso=(d)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const domani=iso(new Date(Date.now()+864e5));
await vai(m,'impostazioni'); await m.tap('#b-orario'); await m.waitForTimeout(400);
await m.fill('#ov-dalle','23:00'); await m.fill('#ov-alle','07:00'); await m.fill('#ov-nota','Si dorme');
ok('Bruno (ospite): aggiunge orario vietato', await salva(m) && (await api(m,'/orari-vietati')).orari.length===1, m.errori.join(' | '));
await vai(a,'impostazioni'); ok('Carla: vede la fascia ma non la modifica', (await a.textContent('#vista')).includes('23:00–07:00') && !(await a.$('#b-orario')));
await vai(a,'prenota'); await a.tap('#p-nuova'); await a.waitForTimeout(700);
await a.fill('#pr-data',domani); await a.fill('#pr-ini','23:30'); await a.fill('#pr-ore','2'); await a.fill('#pr-desc','Elmo');
a.atteso=(r)=>r.status()===409&&r.url().includes('/prenotazioni');
ok('Prenotazione in orario vietato rifiutata', !(await salva(a)) && a.attesi.some(t=>t.includes('Si dorme')), a.attesi.join(' | '));
a.atteso=null;
await a.fill('#pr-ini','20:00'); await a.fill('#pr-ore','30'); await a.fill('#pr-min','0'); await a.waitForTimeout(200);
ok('Fine calcolata su più giorni', (await a.textContent('#pr-calcolo')).includes('alle 02:00'), await a.textContent('#pr-calcolo'));
await a.tap('#pr-mat summary'); await a.check(`#pr-mat [data-bob="${pla.id}"]`); await a.fill(`#pr-mat [data-g="${pla.id}"]`,'120');
ok('Carla: salva prenotazione di 30 ore con materiale', await salva(a), a.errori.join(' | '));
let lunga=(await api(a,'/prenotazioni')).find(p=>p.descrizione==='Elmo');
ok('Prenotazione lunga con materiale richiesto', !!lunga && lunga.inizio===`${domani}T20:00` && lunga.materiali.length===1 && lunga.materiali[0].grammi==='120', JSON.stringify(lunga&&[lunga.inizio,lunga.fine,lunga.materiali]));
await vai(a,'home'); await vai(a,'prenota'); await a.tap(`[data-g="${domani}"]`); await a.waitForTimeout(600);
await a.tap(`.lista [data-pren="${lunga.id}"]`); await a.waitForTimeout(400);
ok('Dettaglio della prenotazione dalla vista del giorno', (await a.textContent('#dialogo-form')).includes('30 h 00 min'));
await a.tap('#pd-modifica'); await a.waitForTimeout(800); await a.fill('#pr-desc','Elmo v2');
ok('Carla: modifica prenotazione', await salva(a) && (await api(a,'/prenotazioni')).some(p=>p.id===lunga.id&&p.descrizione==='Elmo v2'), a.errori.join(' | '));
lunga=(await api(m,'/prenotazioni')).find(p=>p.id===lunga.id);
if (lunga.stato==='da_preparare') { await vai(m,'home'); ok('Home del gestore: materiali da preparare', !!(await m.$(`[data-rifiuta="${lunga.id}"]`))); }
await vai(m,'home'); await vai(m,'prenota'); await m.tap(`[data-g="${domani}"]`); await m.waitForTimeout(600);
await m.tap(`.lista [data-pren="${lunga.id}"]`); await m.waitForTimeout(400);
await m.tap(`#dialogo-form [data-rifiuta="${lunga.id}"]`); await m.waitForTimeout(400); await m.fill('#pp-nota','Il PLA bianco serve a me');
ok('Bruno (gestore): rifiuta i materiali con nota', await salva(m) && (await api(a,'/prenotazioni')).find(p=>p.id===lunga.id).stato==='rifiutato', m.errori.join(' | '));
await vai(a,'home'); await vai(a,'prenota'); await a.tap(`[data-g="${domani}"]`); await a.waitForTimeout(600);
await a.tap(`.lista [data-cancella="${lunga.id}"]`); await a.waitForTimeout(400);
ok('Carla: cancella dalla vista del giorno (con conferma)', await salva(a) && !(await api(a,'/prenotazioni')).some(p=>p.id===lunga.id), a.errori.join(' | '));
// spese correggibili
await vai(a,'conti'); const colla=(await api(a,'/spese')).find(s=>s.descrizione==='Colla stick');
await a.tap(`[data-modifica-spesa="${colla.id}"]`); await a.waitForTimeout(400); await a.fill('#sp-imp','7,50');
ok('Carla: corregge la spesa', await salva(a) && (await api(a,'/spese')).find(s=>s.id===colla.id).importo==='7.50', a.errori.join(' | '));
await vai(a,'conti'); await a.tap(`[data-annulla-spesa="${colla.id}"]`); await a.waitForTimeout(400);
ok('Carla: annulla la spesa (resta barrata)', await salva(a) && (await api(a,'/spese')).find(s=>s.id===colla.id).annullata===true && !!(await a.$('#c-spese .riga.annullata')), a.errori.join(' | '));
// file dentro la scheda: nuova stampa (in attesa) e modifica (subito)
await vai(a,'registra'); await a.selectOption('[data-campo=bobina_id]',pla.id); await a.fill('[data-campo=grammi]','12'); await a.fill('#r-desc','Gancio con foto');
await a.tap('#r-file summary'); await a.setInputFiles('#r-file-input',{name:'gancio.png',mimeType:'image/png',buffer:PNG});
await a.waitForSelector('#r-file-elenco .file-voce',{timeout:15000}).catch(()=>{});
await a.tap('#r-salva'); await a.waitForTimeout(1500);
const gancio=(await api(a,'/stampe?limite=1000')).find(x=>x.descrizione==='Gancio con foto');
ok('Nuova stampa con foto caricata dalla scheda', !!gancio && gancio.allegati.length===1 && gancio.copertina===gancio.allegati[0].id, a.errori.join(' | '));
await vai(a,'stampa/'+gancio.id); await a.tap('#s-modifica'); await a.waitForTimeout(1000);
await a.setInputFiles('#r-file-input',{name:'schema.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF\n')});
await a.waitForSelector('#r-file-elenco .file-voce:nth-of-type(2)',{timeout:15000}).catch(()=>{});   // niente waitForFunction: la regola di sicurezza della pagina vieta "eval"
ok('Modifica stampa: file aggiunto subito', (await api(a,'/stampe/'+gancio.id)).allegati.length===2, a.errori.join(' | '));
// note di sviluppo: solo l'amministratore
ok('Carla: niente box Note sviluppo', !(await a.$('#note-sv-btn')));
await vai(z,'home'); await z.tap('#note-sv-btn'); await z.waitForTimeout(500); await z.fill('#note-sv-testo','Prova nota dal telefono');
await z.tap('#note-sv-salva'); await z.waitForTimeout(900);
// ===== 0.9.2: bobina "pagata da tutti" (società, in parti uguali) =====
if (await z.$('#note-sv.aperto')) await z.tap('#note-sv-btn');        // il box note resta aperto finché non lo si chiude
await vai(z,'home'); await vai(z,'bobine'); await z.tap('#m-schede [data-s=materiali]'); await z.waitForTimeout(600); await z.tap('#b-nuova'); await z.waitForTimeout(500);
await z.selectOption('#bo-mat','PLA'); await z.fill('#bo-colnome','Oro'); await z.fill('#bo-prezzo','24,00');
await z.selectOption('#bo-chi','Tutti'); await z.waitForTimeout(200);
ok('Pagata da tutti: tipo Comune bloccato e spiegazione', await z.isVisible('#bo-tutti-nota') && await z.$eval('#bo-tipo',e=>e.disabled&&e.value==='1'));
ok('Anna: salva bobina pagata da tutti', await salva(z), z.errori.join(' | '));
const oro=await bobina(z,'Oro');
ok('Bobina della società, comune, registrata da Anna', !!oro && oro.societa && oro.comune && oro.pagata_da==='Anna', JSON.stringify(oro&&[oro.societa,oro.comune,oro.pagata_da]));
await vai(z,'bobine'); await z.selectOption('#b-chi','Tutti'); await z.waitForTimeout(700);
ok('Magazzino: filtro "Tutti (società)"', (await z.$$('.bobina')).length===1 && (await z.textContent('.bobina')).includes('pagata da tutti'));
await z.selectOption('#b-chi',''); await z.waitForTimeout(500);
await vai(z,'conti'); await z.tap('[data-acquisti="Tutti"] summary'); await z.waitForTimeout(300);
ok('Conti: "Tutti (società)" in Chi ha comprato cosa', (await z.textContent('[data-acquisti="Tutti"]')).includes('8,00 € a testa'));

// ===== 0.9.1: cruscotto in Home, Conti più chiari, Statistiche =====
await vai(a,'home'); await a.waitForSelector('#h-numeri .riquadro',{timeout:8000}).catch(()=>{});
ok('Home: "La stampante in numeri" con 4 riquadri e Chi stampa', (await a.$$('#h-numeri .riquadro')).length===4 && (await a.$$('#h-numeri .chi-stampa .riga')).length>=3);
await a.tap('#h-periodo [data-v=mese]'); await a.waitForTimeout(800);
ok('Cruscotto: periodo "Questo mese" scelto e ricordato', (await a.getAttribute('#h-periodo [data-v=mese]','aria-pressed'))==='true' && (await a.evaluate(()=>localStorage.getItem('periodo-stat')))==='mese', a.errori.join(' | '));
await vai(a,'conti');
ok('Conti: "Il tuo conto" con il perché', (await a.textContent('#c-mio')).includes('Il tuo conto') && (await a.$$('#c-mio .perche .riga')).length>0);
ok('Conti: Chi spende e come per i 3 soci', (await a.$$('#c-riepilogo details')).length===3);
const nEstratto=(await a.$$('#c-estratto .evento')).length;
await a.selectOption('#e-tipo','stampa'); await a.waitForTimeout(900);
ok('Estratto conto: filtro per tipo', nEstratto>0 && (await a.$$('#c-estratto .evento')).length>0 && (await a.$$('#c-estratto .tipo-spesa')).length===0, `${nEstratto} voci`);
await a.selectOption('#e-tipo',''); await a.waitForTimeout(700);
const parg=await a.$('details.pareggio summary .flex1');
if (parg) { await parg.tap(); await a.waitForTimeout(300); ok('Per pareggiare: la riga si apre col perché', await a.evaluate(()=>document.querySelector('details.pareggio').open)); }
await a.tap('#c-periodo [data-v=mese]'); await a.waitForTimeout(900);
ok('Conti: periodo "Questo mese"', (await a.textContent('#vista')).includes('restano quelli di sempre'), a.errori.join(' | '));
await a.tap('#c-periodo [data-v=sempre]'); await a.waitForTimeout(700);
await vai(a,'statistiche');
ok('Statistiche: riquadri, bobine e macchina', (await a.$$('.riquadro')).length===4 && (await a.textContent('#vista')).includes('Ore di stampa totali'), a.errori.join(' | '));
ok('Anna: salva nota di sviluppo', (await api(z,'/note')).some(n=>n.testo==='Prova nota dal telefono'&&n.pagina==='home'), z.errori.join(' | '));

// ===== 0.9.3: correzioni della rianalisi, "Hai stampato?", annullo dei pagamenti, copia dei dati =====
const posta=(p,path,corpo)=>p.evaluate(async([x,c])=>{const r=await fetch('/api'+x,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(c||{})}); return {stato:r.status, dati:await r.json().catch(()=>null)};},[path,corpo]);
// a nome di altri solo l'amministratore
await vai(a,'registra'); await a.tap('#r-paga [data-v=Anna]'); await a.tap('#r-paga [data-v=Carla]'); await a.waitForTimeout(200);
ok('Carla: tra chi paga deve restare anche lei', (await a.$$eval('#r-paga [data-v][aria-pressed=true]',e=>e.map(x=>x.dataset.v))).sort().join(',')==='Anna,Carla' && !(await a.isVisible('#r-lancia')));
await vai(z,'registra'); await z.tap('#r-paga [data-v=Bruno]'); await z.tap('#r-paga [data-v=Carla]'); await z.waitForTimeout(200);
ok('Toccati tutti i nomi: si accende "Tutti (comune)"', (await z.getAttribute('#r-paga [data-tutti]','aria-pressed'))==='true' && (await z.textContent('#r-paga-nota')).includes('per tutti'));
await z.tap('#r-paga [data-v=Carla]'); await z.waitForTimeout(200); ok('Tolto un nome: non è più comune', (await z.getAttribute('#r-paga [data-tutti]','aria-pressed'))==='false');
await vai(z,'home'); await vai(z,'registra'); await z.tap('#r-paga [data-v=Carla]'); await z.tap('#r-paga [data-v=Anna]'); await z.waitForTimeout(200);
ok('Anna (admin): può registrarla a carico di un altro', (await z.$$eval('#r-paga [data-v][aria-pressed=true]',e=>e.map(x=>x.dataset.v))).join()==='Carla' && (await z.$$('#r-chi .scelta')).length===3);
// 0.10.1: anche il gestore della stampante registra stampe per gli altri
await vai(m,'registra'); ok('Bruno (gestore): può scegliere tutti i soci', (await m.$$('#r-chi .scelta')).length===3);
await m.tap('#r-paga [data-v=Carla]'); await m.tap('#r-paga [data-v=Bruno]'); await m.selectOption('[data-campo=bobina_id]',pla.id); await m.fill('[data-campo=grammi]','3'); await m.fill('#r-desc','Lanciata da Bruno per Carla');
await m.waitForTimeout(600); await m.tap('#r-salva'); await m.waitForTimeout(1500);
const perCarla=(await api(m,'/stampe?limite=1000')).find(x=>x.descrizione==='Lanciata da Bruno per Carla');
ok('Bruno (gestore): salva una stampa a nome di Carla', !!perCarla && perCarla.chi==='Carla' && perCarla.creata_da==='Bruno', m.errori.join(' | '));
// 1.3.0: un regalo fatto in due (Carla e Anna), poi corretto in "tutti" e di nuovo in due
await vai(a,'home'); await vai(a,'registra'); await a.selectOption('[data-campo=bobina_id]',pla.id); await a.fill('[data-campo=grammi]','20'); await a.fill('#r-ore','2'); await a.fill('#r-desc','Regalo in due');
await a.tap('#r-paga [data-v=Anna]'); await a.tap('#r-altri'); await a.fill('#r-dest','Luca'); await a.waitForTimeout(900);
ok('In due: nota e anteprima con la quota', (await a.textContent('#r-paga-nota')).includes('a metà tra Anna e Carla') && (await a.textContent('#r-costo')).includes('Divisa tra Anna e Carla') && (await a.textContent('#r-costo')).includes('a testa'), await a.textContent('#r-costo'));
await a.screenshot({path:FOTO+'/e2e_in_due.png',fullPage:true});
await a.tap('#r-salva'); await a.waitForTimeout(1500);
const inDue=async()=>(await api(z,'/stampe?limite=1000')).find(x=>x.descrizione==='Regalo in due');
let due=await inDue();
ok('In due: salvata con i soci scelti e il destinatario', !!due && due.soci.join()==='Anna,Carla' && !due.comune && due.destinatario==='Luca', JSON.stringify(due&&due.soci)+' '+a.errori.join(' | '));
ok('In due: la pagina della stampa dice tra chi', (await a.textContent('#vista')).includes('Anna e Carla') && (await a.textContent('#vista')).includes('a testa'));
await vai(z,'home'); ok('Home: "Anna + Carla"', (await z.textContent('#vista')).includes('Anna + Carla'));
await vai(z,'archivio'); await z.selectOption('#a-chi','Anna'); await z.waitForTimeout(700);
ok('Archivio: filtrando Anna compare anche quella in due', (await z.textContent('#vista')).includes('Regalo in due')); await z.selectOption('#a-chi',''); await z.waitForTimeout(500);
await vai(z,'statistiche'); ok('Statistiche: spiega le stampe divise', (await z.textContent('#vista')).includes('divisa tra alcuni soci'));
await vai(a,'stampa/'+due.id); await a.tap('#s-modifica'); await a.waitForTimeout(900);
ok('Modifica: ritrova i due scelti', (await a.$$eval('#r-paga [data-v][aria-pressed=true]',e=>e.map(x=>x.dataset.v))).sort().join(',')==='Anna,Carla');
await a.tap('#r-paga [data-tutti]'); await a.waitForTimeout(500); await a.tap('#r-salva'); await a.waitForTimeout(1300); due=await inDue();
ok('Modifica: da due a tutti', due.comune && !due.soci.length, a.errori.join(' | '));
await vai(a,'stampa/'+due.id); await a.tap('#s-modifica'); await a.waitForTimeout(900); await a.tap('#r-paga [data-v=Bruno]'); await a.waitForTimeout(500); await a.tap('#r-salva'); await a.waitForTimeout(1300); due=await inDue();
ok('Modifica: da tutti a due togliendo un nome', !due.comune && due.soci.join()==='Anna,Carla', a.errori.join(' | '));
// più grammi di quelli rimasti: l'app chiede conferma prima di salvare
await vai(a,'registra'); await a.selectOption('[data-campo=bobina_id]',pla.id); await a.fill('[data-campo=grammi]','5000'); await a.fill('#r-desc','Troppo filamento');
await a.waitForTimeout(700); await a.tap('#r-salva'); await a.waitForTimeout(1200);
ok('Grammi oltre il residuo: conferma prima di salvare', await aperto(a) && (await a.textContent('#dialogo-form')).includes('ne restano'), a.errori.join(' | '));
await a.tap('#dialogo-form [data-chiudi]'); await a.waitForTimeout(300);
ok('Annullando non si salva niente', !(await api(a,'/stampe?limite=1000')).some(x=>x.descrizione==='Troppo filamento'));
// una stampa fatta con una bobina poi esaurita si modifica ancora, e la bobina resta nella scheda
const viola=(await posta(a,'/bobine',{materiale:'PLA',marca:'Sunlu',colore_nome:'Viola',prezzo:'15',grammi:1000})).dati.id;
const stViola=(await posta(a,'/stampe',{consumi:[{bobina_id:viola,grammi:'30'}],ore:'1',descrizione:'Staffa viola'})).dati.id;
ok('Carla: esaurisce la sua bobina viola', (await posta(a,`/bobine/${viola}/esaurita`,{conferma:true})).stato===200);
await vai(a,'stampa/'+stViola); await a.tap('#s-modifica'); await a.waitForTimeout(1000);
ok('Modifica: la bobina esaurita resta scelta', (await a.$eval('[data-campo=bobina_id]',e=>e.value))===viola && (await a.$eval('[data-campo=bobina_id]',e=>e.selectedOptions[0].textContent)).includes('esaurita'));
await a.fill('#r-desc','Staffa viola corretta'); await a.tap('#r-salva'); await a.waitForTimeout(1500);
const violaDopo=await api(a,'/stampe/'+stViola);
ok('Carla: salva la stampa con la bobina esaurita', violaDopo.descrizione==='Staffa viola corretta' && violaDopo.consumi[viola]==='30', a.errori.join(' | '));
// "Hai stampato?": prenotazione passata senza stampa
const giorniFa=(n,ora)=>{const d=new Date(Date.now()-n*864e5); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}T${ora}`;};
const passata=await posta(a,'/prenotazioni',{inizio:giorniFa(6,'10:00'),fine:giorniFa(6,'12:00'),descrizione:'Prova passata'});
await vai(a,'home');
ok('Home: "Hai stampato?" per la prenotazione passata', passata.stato===201 && await a.isVisible(`#h-da-registrare [data-non-stampata="${passata.dati.id}"]`), JSON.stringify(passata));
await a.tap(`[data-non-stampata="${passata.dati.id}"]`); await a.waitForTimeout(1000);
ok('Carla: "Non stampata" toglie l\'avviso', !(await a.$('#h-da-registrare')) && (await api(a,'/riepilogo')).da_registrare.length===0, a.errori.join(' | '));
// pagamento confermato per sbaglio: lo annulla chi ha ricevuto
const pagSbagliato=(await posta(a,'/pagamenti',{controparte:'Bruno',importo:'3',verso:'ricevuto'})).dati.id;
await vai(m,'conti'); ok('Bruno (ha pagato): nessun pulsante per annullare', !(await m.$(`[data-annulla-pagamento="${pagSbagliato}"]`)));
await vai(a,'conti'); await a.tap(`[data-annulla-pagamento="${pagSbagliato}"]`); await a.waitForTimeout(400);
ok('Carla: annulla il pagamento (resta barrato)', await salva(a) && (await api(a,'/pagamenti')).find(p=>p.id===pagSbagliato).annullato===true && !!(await a.$('#c-pagamenti .riga.annullata')), a.errori.join(' | '));
// copia dei dati: solo l'amministratore
await vai(a,'impostazioni'); ok('Carla: niente "Copia dei dati"', !(await a.$('#i-esporta')));
await vai(z,'impostazioni');
const zip=await z.evaluate(async()=>{const r=await fetch('/api/esporta?allegati=false'); const b=new Uint8Array(await r.arrayBuffer()); return {stato:r.status,tipo:r.headers.get('content-type'),firma:String.fromCharCode(b[0],b[1]),lung:b.length};});
ok('Anna: "Copia dei dati" con due scelte e zip scaricabile', (await z.$$('#i-esporta a.bottone')).length===2 && zip.stato===200 && zip.firma==='PK' && zip.lung>1000, JSON.stringify(zip));
// intestazioni di sicurezza: la pagina funziona con la regola che vieta il codice in linea
const intest=await z.evaluate(async()=>{const r=await fetch('/'); return [r.headers.get('content-security-policy'),r.headers.get('x-frame-options')];});
ok('Intestazioni di sicurezza sulla pagina', (intest[0]||'').includes("script-src 'self'") && intest[1]==='DENY');

// ===== 0.10.0: aspetto dell'app scelto dall'amministratore (nome, valuta, immagine di copertina) =====
await vai(a,'impostazioni'); ok('Carla: niente modulo "Aspetto" dell\'amministratore', !(await a.$('#f-aspetto')));
await vai(z,'impostazioni');
ok('Aspetto: indicati dimensione ideale e peso massimo della copertina', (await z.textContent('#as-misure')).includes('1920 × 1080') && (await z.textContent('#as-misure')).includes('25 MB'));
ok('Anna: aspetto generico di partenza (nessun nome del gruppo nel codice)', (await z.inputValue('#as-marchio'))==='Stampante 3D' && (await z.inputValue('#as-valuta'))==='€' && !(await z.$('#as-togli')));
await z.fill('#as-marchio','Lab di prova'); await z.fill('#as-valuta','CHF'); await z.tap('#f-aspetto button[type=submit]'); await z.waitForTimeout(1200);
let asp=await api(z,'/aspetto');
ok('Anna: salva nome e valuta', asp.marchio==='Lab di prova' && asp.valuta==='CHF', z.errori.join(' | '));
await vai(z,'home');
ok('Home: nome in alto e importi con la nuova valuta', (await z.textContent('.testata .marchio'))==='Lab di prova' && (await z.textContent('.saldo .grande')).includes('CHF'));
await vai(z,'impostazioni'); await z.fill('#as-valuta','€'); await z.tap('#f-aspetto button[type=submit]'); await z.waitForTimeout(1200);
await z.setInputFiles('#as-file',{name:'copertina.png',mimeType:'image/png',buffer:PNG}); await z.waitForSelector('#as-togli',{timeout:15000}).catch(()=>{});
asp=await api(z,'/aspetto');
ok('Anna: carica l\'immagine di copertina', !!asp.copertina && asp.valuta==='€', z.errori.join(' | '));
await vai(z,'home');
ok('Home: testata con la copertina', ((await z.getAttribute('.testata','style'))||'').includes('/api/aspetto/copertina?v='+asp.copertina));
ok('Copertina servita come JPEG', await z.evaluate(async(v)=>{const r=await fetch('/api/aspetto/copertina?v='+v); return r.status===200 && r.headers.get('content-type')==='image/jpeg';},asp.copertina));
await vai(z,'impostazioni'); await z.tap('#as-togli'); await z.waitForTimeout(400);
ok('Anna: toglie la copertina', await salva(z) && (await api(z,'/aspetto')).copertina===null, z.errori.join(' | '));
await vai(z,'home'); ok('Home: senza copertina resta lo sfondo neutro', !(await z.getAttribute('.testata','style')));

// ===== 0.11.0: posizioni della stampante configurabili (gestore e amministratore) =====
await vai(a,'impostazioni'); ok("Carla (né gestore né admin): niente sezione Posizioni", !(await a.$('#i-posti')));
await vai(m,'impostazioni'); ok("Bruno (gestore): sezione Posizioni con i cinque posti", (await m.$$('#i-posti .lista .riga')).length===5);
await m.tap('#b-posto-nuovo'); await m.waitForTimeout(400); await m.fill('#po-nome','Rullo');
ok("Bruno: aggiunge la posizione Rullo", await salva(m) && (await api(m,'/posizioni')).slot.map(p=>p.slot).join(',')==='A1,A2,A3,A4,Esterno,Rullo', m.errori.join(' | '));
let rullo=(await api(m,'/posizioni')).slot.find(p=>p.slot==='Rullo').id;
await vai(m,'impostazioni'); await m.tap(`[data-posto-nome="${rullo}"]`); await m.waitForTimeout(400); await m.fill('#po-nome','Rullo laterale');
ok("Bruno: rinomina in Rullo laterale", await salva(m) && (await api(m,'/posizioni')).slot.some(p=>p.slot==='Rullo laterale'), m.errori.join(' | '));
await vai(m,'impostazioni'); await m.tap(`[data-posto-su="${rullo}"]`); await m.waitForTimeout(1200);
ok("Bruno: sposta Rullo laterale prima di Esterno", (await api(m,'/posizioni')).slot.map(p=>p.slot).slice(-2).join(',')==='Rullo laterale,Esterno', m.errori.join(' | '));
await vai(m,'bobine'); ok("Magazzino: la posizione nuova compare tra quelle in stampante", (await m.$$eval('.slot figcaption b',e=>e.map(x=>x.textContent))).includes('Rullo laterale'));
await vai(m,'impostazioni'); await m.tap(`[data-posto-togli="${rullo}"]`); await m.waitForTimeout(400);
ok("Bruno: toglie la posizione vuota", await salva(m) && !(await api(m,'/posizioni')).slot.some(p=>p.id===rullo), m.errori.join(' | '));
await vai(z,'impostazioni'); ok("Anna (amministratrice): vede la sezione Posizioni", !!(await z.$('#i-posti')));

// ===== 1.2.0: secondo AMS, posizioni smontate =====
{
const rivai=async(p,h)=>{ await vai(p,'home'); await vai(p,h); };
await rivai(m,'impostazioni'); await m.tap('#b-posto-ams'); await m.waitForTimeout(400);
ok('Bruno: aggiunge il secondo AMS (B1–B4)', await salva(m) && (await api(m,'/posizioni')).slot.filter(p=>p.gruppo==='AMS 2').map(p=>p.slot).join(',')==='B1,B2,B3,B4', m.errori.join(' | '));
await rivai(m,'bobine');
ok('Magazzino: posizioni divise per gruppo', (await m.$$eval('.gruppo-slot .etichetta-sezione',e=>e.map(x=>x.textContent))).join(',')==='AMS 1,AMS 2,Esterno');
const est=(await api(m,'/posizioni')).slot.find(p=>p.slot==='Esterno');
m.atteso=(r)=>r.status()===409&&r.url().includes('/montato');
await rivai(m,'impostazioni'); await m.tap(`[data-posto-montato="${est.id}"]`); await m.waitForTimeout(1200);
if (await aperto(m)) await salva(m);                       // dentro c'era una bobina: conferma
await m.waitForTimeout(600); m.atteso=null; m.attesi=[];
ok('Bruno: smonta il supporto esterno', !(await api(m,'/posizioni')).slot.some(p=>p.id===est.id) && (await api(m,'/posizioni')).tutte.find(p=>p.id===est.id).montato===false, m.errori.join(' | '));
await rivai(m,'bobine');
ok('Magazzino: il supporto smontato non compare', !(await m.$$eval('.slot figcaption b',e=>e.map(x=>x.textContent))).includes('Esterno'));
await rivai(m,'impostazioni'); await m.tap(`[data-posto-montato="${est.id}"]`); await m.waitForTimeout(1200);
ok('Bruno: rimonta il supporto esterno com\'era', (await api(m,'/posizioni')).slot.some(p=>p.id===est.id&&p.slot==='Esterno'), m.errori.join(' | '));
await rivai(m,'impostazioni'); await m.tap('[data-gruppo-montato="AMS 2"]'); await m.waitForTimeout(1200);
ok('Bruno: smonta tutto l\'AMS 2', !(await api(m,'/posizioni')).slot.some(p=>p.gruppo==='AMS 2'), m.errori.join(' | '));
// una stampa con l'ugello indicato (senza .3mf): le righe per ugello compaiono solo se almeno una stampa lo indica
const bobU=(await api(z,'/bobine')).bobine.find(b=>b.stato==='attivo');
const conU=await posta(z,'/stampe',{consumi:[{bobina_id:bobU.id,grammi:'5'}],ore:'1',descrizione:'Prova ugello destro',tecnica:{ugello_lato:'destro'}});
await rivai(z,'statistiche');
ok('Statistiche: ore per ugello nella sezione macchina', conU.stato===201 && (await z.textContent('#vista')).includes('Ugello destro'), JSON.stringify(conU.stato));
}

// ===== 1.1.0: come pagarmi, Paga, chiusura dei conti, Excel, resoconto del mese, "Stampata ✓" =====
{
const pagine={Anna:z,Bruno:m,Carla:a};
const rivai=async(p,h)=>{ await vai(p,'home'); await vai(p,h); };   // stesso indirizzo: il browser non ridisegna
const cancella=(pg,path)=>pg.evaluate(async(x)=>(await fetch('/api'+x,{method:'DELETE'})).status,path);
await rivai(m,'impostazioni'); await m.fill('#i-come-pagarmi','IBAN IT00 PROVA'); await m.tap('#f-come-pagarmi button[type=submit]'); await m.waitForTimeout(1000);
ok('Bruno: salva "Come pagarmi"', (await api(m,'/persone')).find(p=>p.nome==='Bruno').come_pagarmi==='IBAN IT00 PROVA', m.errori.join(' | '));
await rivai(a,'conti'); await a.evaluate(async()=>dialogoPaga('Bruno','1.50')); await a.waitForTimeout(400);
const testoPaga=await a.textContent('#dialogo-form');
ok('Paga: mostra come pagare Bruno e la causale', testoPaga.includes('IBAN IT00 PROVA') && testoPaga.includes('pareggio del'), testoPaga.slice(0,200));
const primaPag=(await api(a,'/pagamenti')).length;
ok('Carla: "Ho pagato" dal pulsante Paga', await salva(a) && (await api(a,'/pagamenti')).length===primaPag+1, a.errori.join(' | '));
for (const pg of (await api(a,'/pagamenti')).filter(x=>!x.confermato&&!x.annullato)) await cancella(pagine[pg.da],'/pagamenti/'+pg.id);
// chiusura dei conti (Anna, amministratrice), stampa bloccata, riapertura
await rivai(z,'conti'); await z.tap('#c-chiudi'); await z.waitForTimeout(400);
ok('Anna: chiude i conti', await salva(z) && !!(await api(z,'/chiusure')).attiva, z.errori.join(' | '));
await rivai(a,'conti'); ok('Conti: "Conti chiusi al" e il riporto', (await a.textContent('#c-chiusura')).includes('Conti chiusi al'));
a.atteso=(r)=>r.status()===409;
const bloccata=await posta(a,'/stampe',{consumi:[{bobina_id:(await api(a,'/bobine')).bobine.find(b=>b.stato==='attivo').id,grammi:'5'}],ore:'1'});
ok('Una stampa di oggi dentro i conti chiusi è rifiutata', bloccata.stato===409 && (bloccata.dati.detail||'').includes('Conti chiusi'), JSON.stringify(bloccata));
await a.waitForTimeout(400); a.atteso=null; a.attesi=[];
await rivai(z,'conti'); await z.tap('#c-riapri'); await z.waitForTimeout(400);
ok('Anna: riapre la chiusura', await salva(z) && !(await api(z,'/chiusure')).attiva, z.errori.join(' | '));
// Excel e resoconto del mese
await rivai(a,'conti');
const [scarico]=await Promise.all([a.waitForEvent('download',{timeout:15000}), a.tap('#c-excel')]);
ok('Carla: scarica l\'Excel dei conti', scarico.suggestedFilename().endsWith('.xlsx'), scarico.suggestedFilename());
await rivai(a,'conti'); await a.tap('#c-resoconto'); await a.waitForTimeout(1500);
ok('Resoconto del mese: saldi, stampe ed estratto', (await a.isVisible('.resoconto h1')) && (await a.$$('.resoconto .tabella-resoconto')).length>=2 && (await a.isVisible('#rs-stampa')), a.errori.join(' | '));
// "Stampata ✓": Registra si apre già compilata dalla prenotazione
const bob=(await api(a,'/bobine')).bobine.find(b=>b.stato==='attivo');
const pass2=await posta(a,'/prenotazioni',{inizio:giorniFa(5,'10:00'),fine:giorniFa(5,'11:30'),descrizione:'Da prenotazione',materiali:[{bobina_id:bob.id,grammi:'25'}]});
await rivai(a,'home'); await a.tap(`[data-registra-pren="${pass2.dati.id}"]`); await a.waitForTimeout(1500);
const comp=await a.evaluate(()=>({d:$('#r-desc').value,data:$('#r-data').value,o:$('#r-ore').value,mi:$('#r-min').value,g:$('[data-campo=grammi]').value,b:$('[data-campo=bobina_id]').value}));
ok('"Stampata ✓": Registra già compilata dalla prenotazione', comp.d==='Da prenotazione' && comp.data===giorniFa(5,'').slice(0,10) && comp.o==='1' && comp.mi==='30' && comp.g==='25' && comp.b===bob.id, JSON.stringify(comp));
await a.tap('#r-salva'); await a.waitForTimeout(1500);
ok('Carla: salva la stampa e l\'avviso sparisce', (await api(a,'/riepilogo')).da_registrare.length===0 && (await api(a,'/stampe')).some(s=>s.descrizione==='Da prenotazione'), a.errori.join(' | '));
}

// ===== 1.5.0: app in inglese (dalla lingua del telefono, o scelta in Impostazioni) =====
{ const ctx=await b.newContext({...devices['Pixel 7'],locale:'en-US'}); const e=await ctx.newPage(); const er=[]; e.on('pageerror',x=>er.push(x.message));
  await e.goto(U+'/'); await e.waitForTimeout(900); let t=await e.textContent('#vista');
  ok('Inglese: schermata di ingresso', t.includes('Our printer') && t.includes('Sign in') && !/Entra|Versione/.test(t) && (await e.evaluate(()=>document.documentElement.lang))==='en', t.replace(/\s+/g,' ').slice(0,160));
  await e.screenshot({path:FOTO+'/e2e_en_ingresso.png'});
  await e.fill('#a-nome','Anna'); await e.fill('#a-pw','sbagliata-sbagliata'); await e.tap('#f-accesso button[type=submit]'); await e.waitForTimeout(700);
  ok('Inglese: errore del server tradotto', (await e.textContent('#avviso'))==='Wrong name or password', await e.textContent('#avviso'));
  await e.fill('#a-pw','prova-Anna'); await e.tap('#f-accesso button[type=submit]'); await e.waitForTimeout(1800); t=(await e.innerText('#vista'))+(await e.innerText('#barra'));
  ok('Inglese: Home tradotta', ['Hi Anna','YOUR BALANCE','THE PRINTER IN NUMBERS','LATEST PRINTS','Archive'].every(x=>t.toLowerCase().includes(x.toLowerCase())), t.replace(/\s+/g,' ').slice(0,300));
  const italiano=t.match(/\b(stampa|stampe|bobina|bobine|saldo|prenotazioni|nessuna|corrente|magazzino|riuscita|dom|lun|mer|gio|ven|gen|mag|giu|lug|ago|dic)\b/gi)||[];
  ok('Inglese: nella Home non resta italiano', !italiano.length, [...new Set(italiano)].join(','));
  ok('Inglese: importi con il punto e la valuta davanti', /€\d+\.\d\d/.test(t) && !/\d,\d\d €/.test(t));
  await e.screenshot({path:FOTO+'/e2e_en_home.png',fullPage:true});
  const n=await e.evaluate(()=>{ const f=(v)=>{ try { return decimale(v,'X'); } catch(x) { return x.message; } }; return [f('22.50'),f('22,5'),f('1,500'),f('abc'),eur(-3.5),eurSegno(-3.5),tr('Troppi tentativi sbagliati: riprova tra 5 minuti'),tr('Frase mai tradotta')]; });
  ok('Inglese: numeri scritti a mano', n[0]==='22.50' && n[1]==='22.5' && n[2].includes('thousands') && n[3].includes('e.g. 22.50') && n[4]==='-€3.50' && n[5]==='−€3.50', JSON.stringify(n));
  ok('Inglese: errori composti, e in italiano se manca la traduzione', n[6]==='Too many failed attempts: try again in 5 min' && n[7]==='Frase mai tradotta');
  // passo 2: le pagine di tutti i giorni. Tolti i dati scritti dai soci, non deve restare italiano
  const resto=async(dove='#vista')=>{ const dati=await e.evaluate(async()=>{ const out=new Set(); const giu=(x)=>{ if(typeof x==='string'){ if(x.length>2) out.add(x); } else if(x&&typeof x==='object') Object.values(x).forEach(giu); };
      for(const u of ['/stampe?limite=1000','/bobine?archiviate=true','/spool','/prenotazioni','/bozze','/posizioni','/persone','/aspetto','/orari-vietati']) giu(await (await fetch('/api'+u)).json().catch(()=>null)); return [...out]; });
    let x=await e.innerText(dove); const attributi=await e.$$eval(dove+' [placeholder], '+dove+' [aria-label]',l=>l.map(i=>(i.getAttribute('placeholder')||'')+' '+(i.getAttribute('aria-label')||'')).join(' ')); x+=' '+attributi;
    for(const d of dati.sort((p,q)=>q.length-p.length)) x=x.split(d).join(' ').split(d.toUpperCase()).join(' ');
    return [...new Set(x.match(/\b(il|lo|gli|una|uno|della|dello|dei|del|di|con|non|si|che|sono|nel|nella|dal|dalla|alla|bobina|bobine|stampa|stampe|stampante|grammi|tutti|nessun\w*|scegli|salva|aggiungi|elimina|modifica|piatto|colore|prezzo|marca|bozza|durata|inizio|fine|ore|giorno|libero|occupato|esaurit\w+|magazzino|comune|comuni)\b|[àèìòù]/gi)||[])].join(','); };
  const inglese=async(nome,dove)=>{ const r=await resto(dove); ok('Inglese: '+nome+' senza italiano', !r, r); await e.screenshot({path:FOTO+'/e2e_en_'+nome.toLowerCase().replace(/\W+/g,'_')+'.png',fullPage:true}); };
  const pagina=async(h)=>{ await e.goto(U+'/#/'+h); await e.waitForTimeout(1000); };
  await pagina('registra'); await e.$$eval('#vista details',l=>l.forEach(x=>{x.open=true;})); await e.fill('[data-campo=grammi]','12.5'); await e.fill('#r-ore','1'); await e.fill('#r-desc','Bracket'); await e.waitForTimeout(900);
  ok('Inglese: costo in anteprima', /€\d+\.\d\d/.test(await e.innerText('#r-costo')), await e.innerText('#r-costo')); await inglese('Registra');
  await e.tap('#r-salva'); await e.waitForTimeout(1500); const nuovaEn=(await api(e,'/stampe?limite=1000')).find(x=>x.descrizione==='Bracket');
  ok('Inglese: stampa salvata con 12.5 g', nuovaEn && Number(Object.values(nuovaEn.consumi)[0])===12.5 && (await e.textContent('#avviso')).startsWith('Print saved: €'), await e.textContent('#avviso')); await inglese('Pagina della stampa');
  await pagina('archivio'); await inglese('Archivio');
  await pagina('bobine'); await inglese('Magazzino');
  await e.tap('#b-nuova'); await e.waitForTimeout(400); await e.tap('#bo-spool-modo [data-v=nuovo]'); await inglese('Nuova bobina','#dialogo');
  await e.selectOption('#bo-mat','Other'); await e.fill('#bo-colnome','Teal'); await e.fill('#bo-prezzo','21.90'); ok('Inglese: salva bobina di famiglia "Other"', await salva(e), er.join(' | '));
  const teal=await bobina(e,'Teal'); ok('Inglese: nome della bobina senza italiano, prezzo salvato giusto', teal && teal.nome==='Other Teal' && teal.prezzo==='21.90', JSON.stringify(teal&&[teal.nome,teal.prezzo]));
  await e.tap('#m-schede [data-s=spool]'); await e.waitForTimeout(700); await inglese('Spool');
  await pagina('prenota'); await inglese('Prenota'); await e.tap('#p-nuova'); await e.waitForTimeout(700); await e.$$eval('#dialogo details',l=>l.forEach(x=>{x.open=true;})); await inglese('Prenota finestra','#dialogo'); await e.tap('#dialogo-form [data-chiudi]');
  await pagina('stampa/'+pc.id); { const f3=require('./file3d.js'); await pagina('archivio'); await e.setInputFiles('#a-3d-file',{name:'p.3mf',mimeType:'model/3mf',buffer:f3.progetto()}); await e.waitForFunction(()=>['pronto','errore'].includes(document.querySelector('#vista3d')?.dataset.stato),null,{timeout:30000}).catch(()=>{}); await e.waitForTimeout(300);
    const v=await e.innerText('#vista3d'); ok('Inglese: visualizzatore 3D', v.includes('2 parts: show or hide') && v.includes("Holes made with negative parts aren't shown") && v.includes('Close'), v.replace(/\s+/g,' ')); await e.screenshot({path:FOTO+'/e2e_en_3d.png'}); await e.tap('#v3-chiudi'); await e.waitForTimeout(200);
    await e.setInputFiles('#a-3d-file',{name:'x.3mf',mimeType:'model/3mf',buffer:f3.finto()}); await e.waitForTimeout(1200); ok('Inglese: errore del lettore 3D tradotto', (await e.innerText('#vista3d')).includes("This isn't a valid .3mf file")); await e.tap('#v3-chiudi'); await e.waitForTimeout(200); }
  // passo 3: i soldi, le impostazioni e il resto
  const apriTutto=()=>e.$$eval('#vista details',l=>l.forEach(x=>{x.open=true;})).then(()=>e.waitForTimeout(700));
  await pagina('conti'); await apriTutto(); await inglese('Conti');
  await e.tap('#c-spesa'); await e.waitForTimeout(400); await inglese('Nuova spesa','#dialogo'); await e.fill('#sp-desc','Spare nozzle'); await e.fill('#sp-imp','12.90'); ok('Inglese: salva una spesa da 12.90', await salva(e) && (await api(e,'/spese')).some(x=>x.descrizione==='Spare nozzle'&&Number(x.importo)===12.9), er.join(' | '));
  const spEn=(await api(e,'/spese')).find(x=>x.descrizione==='Spare nozzle'); await e.evaluate(async(i)=>{ await fetch('/api/spese/'+i,{method:'DELETE'}); },spEn.id);
  await pagina('resoconto'); await inglese('Resoconto'); await pagina('statistiche'); await inglese('Statistiche');
  await pagina('impostazioni'); await apriTutto(); await inglese('Impostazioni');
  await e.tap('#b-orario'); await e.waitForTimeout(400); await inglese('Orario vietato','#dialogo'); await e.tap('#dialogo-form [data-chiudi]'); await e.waitForTimeout(200);
  await e.tap('#b-pw'); await e.waitForTimeout(400); await inglese('Cambia password','#dialogo'); await e.tap('#dialogo-form [data-chiudi]'); await e.waitForTimeout(200);
  await pagina('novita'); ok('Inglese: novità in inglese', (await e.innerText('#vista')).includes("What's new") && (await e.innerText('#vista')).includes('View in 3D'));
  ok('Inglese: il pulsante delle note', (await e.innerText('#note-sv-btn')).startsWith('Dev notes'));
  await e.evaluate(async(i)=>{ await fetch('/api/stampe/'+i,{method:'DELETE'}); },nuovaEn.id); await e.evaluate(async(i)=>{ await fetch('/api/bobine/'+i,{method:'DELETE'}); },teal.id);
  await e.goto(U+'/#/impostazioni'); await e.waitForSelector('#i-lingua'); await e.selectOption('#i-lingua','it'); await e.waitForTimeout(1800); await e.goto(U+'/#/home'); await e.waitForTimeout(1200);
  ok('Lingua cambiata in Impostazioni: resta italiano', (await e.innerText('#vista')).includes('Ciao Anna') && (await e.reload().then(()=>e.waitForTimeout(1500)).then(()=>e.innerText('#vista'))).includes('Ciao Anna'));
  ok('Inglese: nessun errore nelle pagine', !er.length, er.join(' | ')); await ctx.close();
  const cd=await b.newContext({locale:'de-DE'}); const d=await cd.newPage(); await d.goto(U+'/'); await d.waitForTimeout(800); ok('Un\'altra lingua del browser: inglese', (await d.textContent('#vista')).includes('Sign in')); await cd.close(); }

// ===== 1.4.0: visualizzatore 3D (dal G-code, dai progetti, da un file del telefono mai caricato) =====
const f3d=require('./file3d.js');
const esito3d=async(p)=>{ await p.waitForFunction(()=>['pronto','errore'].includes(document.querySelector('#vista3d')?.dataset.stato),null,{timeout:60000}).catch(()=>{}); await p.waitForTimeout(150);
  return p.evaluate(()=>({stato:document.querySelector('#vista3d')?.dataset.stato, testo:document.querySelector('#v3-stato')?.textContent.trim(), misure:document.querySelector('#v3-misure')?.textContent, comandi:document.querySelector('#v3-comandi')?.textContent.replace(/\s+/g,' ')||''})); };
const scegli3d=async(p,id,v)=>{ await p.selectOption(id,v); await p.waitForTimeout(80); return esito3d(p); };
const colore3d=(p)=>p.$$eval('.v3-colori .punto',e=>e.map(x=>x.getAttribute('style')).join(' '));
// quanti pixel del modello si vedono e di che colore sono in media (la tela va letta nello stesso fotogramma: si passa dalla schermata)
const media3d=async(p)=>{ const b=(await p.locator('#v3-tela').screenshot()).toString('base64'); return p.evaluate(async(b)=>{ const i=new Image(); i.src='data:image/png;base64,'+b; await i.decode(); const c=document.createElement('canvas'); c.width=i.width; c.height=i.height; const x=c.getContext('2d'); x.drawImage(i,0,0); const d=x.getImageData(0,0,c.width,c.height).data; let r=0,v=0,bl=0; for(let k=0;k<d.length;k+=4){ const m=Math.max(d[k],d[k+1],d[k+2]),n=Math.min(d[k],d[k+1],d[k+2]); if(m-n<60) continue; if(d[k]===m) r++; else if(d[k+1]===m) v++; else bl++; } return {rossi:r,verdi:v,blu:bl}; },b); };
await vai(a,'stampa/'+pc.id);
await a.setInputFiles('#s-file',[{name:'cubo.gcode.3mf',mimeType:'model/3mf',buffer:f3d.gcode()},{name:'vuoto.3mf',mimeType:'model/3mf',buffer:f3d.senzaNiente()},{name:'altro.stl',mimeType:'model/stl',buffer:Buffer.from('solid x\nendsolid x\n')}]);
await a.waitForSelector('[data-vedi3d]',{timeout:15000}).catch(()=>{}); await a.waitForTimeout(500);
ok('"Vedi in 3D" solo sui .3mf', (await a.$$('[data-vedi3d]')).length===2, a.errori.join(' | '));
const det3=await api(a,'/stampe/'+pc.id), idCubo=det3.allegati.find(x=>x.nome==='cubo.gcode.3mf').id, idVuoto=det3.allegati.find(x=>x.nome==='vuoto.3mf').id;
await a.tap(`[data-vedi3d="${idCubo}"]`); let v3=await esito3d(a);
ok('3D dal G-code: misure e strati giusti', v3.stato==='pronto' && v3.misure==='20 × 20 × 10 mm' && v3.comandi.includes('Strato 50 di 50'), JSON.stringify(v3)+a.errori.join(' | '));
ok('3D dal G-code: colore del filamento caricato all\'avvio (blu)', (await colore3d(a)).includes('#0000FF') && !(await colore3d(a)).includes('#FF0000'), await colore3d(a));
let px=await media3d(a); ok('3D: il pezzo blu è disegnato davvero', px.blu>3000 && px.rossi<500, JSON.stringify(px));
await a.screenshot({path:FOTO+'/e2e_3d_gcode.png'});
await a.$eval('#v3-strato',e=>{ e.value=10; e.dispatchEvent(new Event('input')); }); await a.waitForTimeout(200);
const px2=await media3d(a); ok('3D: il cursore taglia agli strati scelti', (await a.textContent('#v3-quale')).includes('Strato 10 di 50 · altezza 2 mm') && px2.blu>300 && px2.blu<px.blu, JSON.stringify(px2));
v3=await scegli3d(a,'#v3-piatto','2'); ok('3D: secondo piatto, con i supporti da accendere', v3.misure==='30 × 30 × 2 mm' && v3.comandi.includes('Supporti') && (await colore3d(a)).includes('#FF0000'), JSON.stringify(v3));
await a.tap('[data-tipo3d="2"]'); ok('3D: supporti accesi', await a.isChecked('[data-tipo3d="2"]'));
await a.goBack(); await a.waitForTimeout(300);
ok('Indietro chiude il modello, non la pagina', !(await a.$('#vista3d')) && (await a.evaluate(()=>location.hash))==='#/stampa/'+encodeURIComponent(pc.id) && await a.isVisible('[data-vedi3d]'));
await a.tap(`[data-vedi3d="${idVuoto}"]`); v3=await esito3d(a); ok('3D: file senza forma né G-code spiegato', v3.stato==='errore' && v3.testo.includes('non c\'è niente da mostrare') && await a.isVisible('#v3-stato img'), JSON.stringify(v3));
await a.tap('#v3-chiudi'); await a.waitForTimeout(300); ok('Chiudi chiude il modello', !(await a.$('#vista3d')));
// un file del telefono: si guarda senza mandare nulla al server
await vai(a,'archivio'); const rete=[]; const conta=(r)=>rete.push(r.method()+' '+r.url().replace(U,'')); a.on('request',conta);
const locale=async(nome,buffer)=>{ await a.setInputFiles('#a-3d-file',{name:nome,mimeType:'model/3mf',buffer}); return esito3d(a); };
const via=async()=>{ await a.tap('#v3-chiudi'); await a.waitForTimeout(200); };
v3=await locale('progetto.3mf',f3d.progetto());
ok('Progetto: si vede solo il piatto 1, parte negativa esclusa', v3.misure==='20 × 20 × 30 mm' && v3.comandi.includes('2 pezzi') && v3.comandi.includes('parti negative'), JSON.stringify(v3));
ok('Progetto: nomi dei pezzi come testo, mai come codice', v3.comandi.includes('Base <b>grande</b>') && !(await a.$('.v3-pezzi b')));
// il pezzo segue il dito: il cubetto verde sta davanti, verso chi guarda, quindi trascinando a destra deve andare a destra (1.5.0)
const verde3d=async()=>{ const b=(await a.locator('#v3-tela').screenshot()).toString('base64'); return a.evaluate(async(b)=>{ const i=new Image(); i.src='data:image/png;base64,'+b; await i.decode(); const c=document.createElement('canvas'); c.width=i.width; c.height=i.height; const x=c.getContext('2d'); x.drawImage(i,0,0); const d=x.getImageData(0,0,c.width,c.height).data; let n=0,sx=0; for(let k=0;k<d.length;k+=4) if(d[k+1]-Math.max(d[k],d[k+2])>40){ n++; sx+=(k/4)%c.width; } return n?sx/n/c.width:-1; },b); };
const cdp3=await a.context().newCDPSession(a), q3=await a.locator('#v3-tela').boundingBox();
const trascina3d=async(dx)=>{ const x=q3.x+q3.width/2, y=q3.y+q3.height/2, t=(type,x)=>cdp3.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]}); await t('touchStart',x); for(let i=1;i<=6;i++) await t('touchMove',x+dx*i/6); await t('touchEnd'); await a.waitForTimeout(400); };
const g0=await verde3d(); await trascina3d(60); const g1=await verde3d(); await trascina3d(-120); const g2=await verde3d(); await trascina3d(60);
ok('3D: il pezzo segue il dito, a destra e a sinistra', g0>0 && g1>g0+0.02 && g2>0 && g2<g0-0.02, JSON.stringify([g0,g1,g2]));
// il modello segue il dito: il cubetto verde sta davanti, trascinando a destra va a destra, in giù va in giù
{ const verde=async()=>{ const b=(await a.locator('#v3-tela').screenshot()).toString('base64'); return a.evaluate(async(b)=>{ const i=new Image(); i.src='data:image/png;base64,'+b; await i.decode(); const c=document.createElement('canvas'); c.width=i.width; c.height=i.height; const x=c.getContext('2d'); x.drawImage(i,0,0); const d=x.getImageData(0,0,c.width,c.height).data; let sx=0,sy=0,n=0; for(let k=0;k<d.length;k+=4) if(d[k+1]-Math.max(d[k],d[k+2])>50){ n++; sx+=(k/4)%c.width; sy+=Math.floor(k/4/c.width); } return [sx/n,sy/n]; },b); };
  const t=await a.locator('#v3-tela').boundingBox(), cx=t.x+t.width/2, cy=t.y+t.height/2; const trascina=async(dx,dy)=>{ await a.mouse.move(cx,cy); await a.mouse.down(); await a.mouse.move(cx+dx,cy+dy,{steps:4}); await a.mouse.up(); await a.waitForTimeout(250); };
  const v0=await verde(); await trascina(35,0); const v1=await verde(); await trascina(-35,0); await trascina(0,30); const v2=await verde(); await trascina(0,-30);
  ok('3D: trascinando il modello segue il dito', v1[0]>v0[0]+5 && v2[1]>v0[1]+5, JSON.stringify([v0,v1,v2].map(q=>q.map(Math.round)))); }
const c1=await media3d(a); await a.tap('#vista3d summary'); await a.waitForTimeout(150); await a.tap('[data-pezzo3d="1"]'); await a.waitForTimeout(200); await a.tap('#vista3d summary'); await a.waitForTimeout(200); const c2=await media3d(a);
ok('Progetto: un pezzo si nasconde', c1.verdi>500 && c2.verdi<50, JSON.stringify([c1,c2]));
await a.screenshot({path:FOTO+'/e2e_3d_progetto.png'});
v3=await scegli3d(a,'#v3-piatto','2'); ok('Progetto: piatto 2 con la seconda copia e il cubo', v3.misure==='70 × 30 × 30 mm' && v3.comandi.includes('3 pezzi'), JSON.stringify(v3)); await via();
v3=await locale('generico.3mf',f3d.generico()); ok('3mf generico in centimetri, colore dal materiale', v3.misure==='20 × 20 × 20 mm' && (await colore3d(a)).includes('#123456'), JSON.stringify(v3)); await via();
for (const [nome,frase] of [['finto','Non è un file .3mf valido'],['troncato','Non è un file .3mf valido'],['ciclico','non è valida'],['indiciRotti','danneggiato'],['gonfiato','troppo grande']]) {
  v3=await locale(nome+'.3mf',f3d[nome]()); ok(`3D: file "${nome}" → messaggio chiaro`, v3.stato==='errore' && v3.testo.includes(frase), JSON.stringify(v3)); await via(); }
a.off('request',conta); ok('"Apri un file 3D" non manda nulla al server', rete.every(x=>x.startsWith('GET /lavoro/lettore.js')), [...new Set(rete)].join(' '));
for (let i=0;i<10;i++) { await locale('x.gcode.3mf',f3d.gcode()); await via(); }
v3=await locale('x.gcode.3mf',f3d.gcode()); ok('Dieci aperture di seguito, poi si apre ancora', v3.stato==='pronto', JSON.stringify(v3)); await via();
await vai(m,'home'); await vai(m,'stampa/'+pc.id); await m.tap(`[data-vedi3d="${idCubo}"]`); v3=await esito3d(m); ok('Bruno vede in 3D il file di Carla', v3.misure==='20 × 20 × 10 mm', m.errori.join(' | ')); await m.goBack(); await m.waitForTimeout(200);
ok('Nessun errore dalle pagine del 3D', !a.errori.length && !m.errori.length, a.errori.concat(m.errori).join(' | '));

// ===== 0.8.1: layout PC su schermo largo, e scelta Telefono/PC =====
const ctxPc=await b.newContext({viewport:{width:1440,height:900},locale:'it-IT'}); const w=await ctxPc.newPage(); w.errori=[];
w.on('pageerror',e=>w.errori.push(e.message));
await w.goto(U+'/'); await w.waitForTimeout(700); await w.fill('#a-nome','Bruno'); await w.fill('#a-pw','prova-Bruno'); await w.click('#f-accesso button[type=submit]'); await w.waitForTimeout(1200);
ok('PC: layout automatico "pc"', (await w.evaluate(()=>document.documentElement.dataset.layout))==='pc');
ok('PC: barra laterale con Conti e Impostazioni', await w.isVisible('#barra a[data-tab=conti]') && await w.isVisible('#barra a[data-tab=impostazioni]'));
await w.goto(U+'/#/archivio'); await w.waitForTimeout(1000);
ok('PC: Archivio a tabella', (await w.$$('table.tabella tbody tr')).length===(await api(w,'/stampe?limite=1000')).length);
for (const l of [1100,1280,1366,1440,1600,1912]) { await w.setViewportSize({width:l,height:900}); await w.waitForTimeout(250);
  const t=await w.evaluate(()=>{ const c=document.querySelector('.tabella-contenitore'); return {largo:c.scrollWidth-c.clientWidth, costo:!!document.querySelector('th[data-ord=costo]').offsetWidth, grammi:!!document.querySelector('th[data-ord=grammi]').offsetWidth}; });
  ok(`PC a ${l} px: il Costo non copre i Grammi`, t.largo<=0 && t.costo && t.grammi, JSON.stringify(t)); }
await w.setViewportSize({width:1440,height:900}); await w.waitForTimeout(300);
await w.click('th[data-ord=grammi]'); await w.waitForTimeout(600);
const grammi=await w.$$eval('table.tabella tbody tr td.num:first-of-type',e=>e.map(x=>parseFloat(x.textContent)));
ok('PC: ordinamento per grammi', grammi.every((g,i)=>i===0||grammi[i-1]>=g), grammi.join(','));
await w.click('table.tabella tbody tr'); await w.waitForTimeout(900);
ok('PC: riga apre la pagina della stampa su due colonne', (await w.$$('.dettaglio-stampa .colonna')).length===2);
// 1.1.1: la stampa in PDF dal PC non deve ridisegnare la pagina (il foglio è stretto come un telefono)
await w.goto(U+'/#/resoconto'); await w.waitForTimeout(1500);
const pdf=await w.pdf({format:'A4'});
ok('PC: il resoconto si stampa in PDF senza ridisegnare la pagina', pdf.length>20000 && !!(await w.$('.resoconto h1')) && (await w.evaluate(()=>document.documentElement.dataset.layout))==='pc', `${pdf.length} byte`);
await w.goto(U+'/#/home'); await w.waitForTimeout(900); await w.click('#h-layout'); await w.waitForTimeout(300);
await w.click('#l-scelte [data-v=telefono]'); await w.click('#dialogo-form button[type=submit]'); await w.waitForTimeout(1000);
ok('Scelta "Telefono" su PC: layout telefono e barra in basso', (await w.evaluate(()=>document.documentElement.dataset.layout))==='telefono' && !(await w.isVisible('#barra a[data-tab=conti]')));
ok('La scelta resta dopo il ricaricamento', await w.reload().then(()=>w.waitForTimeout(1000)).then(()=>w.evaluate(()=>document.documentElement.dataset.layout))==='telefono');
if (w.errori.length) esiti.push('KO   Errori PC: '+w.errori.join(' | '));

for (const p of [m,a,z]) if (p.errori.length) esiti.push('KO   Errori registrati: '+p.errori.join(' | '));
console.log(esiti.join('\n'));
console.log(`\n${esiti.filter(x=>x.startsWith('OK')).length} OK, ${esiti.filter(x=>x.startsWith('KO')).length} KO`);
await b.close(); process.exit(esiti.some(x=>x.startsWith('KO'))?1:0);})();
