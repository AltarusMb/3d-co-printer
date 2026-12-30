// Prova "da telefono" (Playwright, Pixel 7) di un'app APPENA INSTALLATA: primo avvio guidato, gruppo di quattro
// persone con nomi qualsiasi, inviti personali, un quinto socio che entra dopo, uno che esce, dispositivi collegati.
// Serve a controllare che niente dia per scontati tre soci o i nomi del gruppo d'origine.
// Uso: app avviata con  python tests/avvia_e2e.py --vuoto  (127.0.0.1:8798, codice "prova-avvio"); poi
//      NODE_PATH=<cartella con playwright>/node_modules node e2e_gruppi.js
const {chromium, devices}=require('playwright');
const U=process.env.E2E_URL_VUOTO||'http://127.0.0.1:8798';
const esiti=[]; const ok=(n,c,x='')=>esiti.push(`${c?'OK  ':'KO  '} ${n}${x?' — '+x:''}`);
process.on('unhandledRejection',(e)=>{ console.log(esiti.join('\n')); console.log('KO   La prova si è fermata: '+String(e.message||e).split('\n').slice(0,3).join(' ')); process.exit(1); });
(async()=>{const b=await chromium.launch();
const nuovaPagina=async()=>{const ctx=await b.newContext({...devices['Pixel 7'],locale:'it-IT'}); await ctx.grantPermissions(['clipboard-read','clipboard-write']).catch(()=>{}); const p=await ctx.newPage();
  p.errori=[]; p.on('pageerror',e=>p.errori.push(e.message));
  p.on('response',async r=>{ const u=r.url(); if(u.includes('/api/')&&r.status()>=400&&!u.endsWith('/api/me')&&!(p.atteso&&p.atteso(r))) p.errori.push(r.status()+' '+u.replace(/^.*\/api/,'/api')+' '+(await r.text()).slice(0,120)); });
  return p;};
const api=(p,path)=>p.evaluate(async(x)=>(await fetch('/api'+x)).json(),path);
const posta=(p,path,corpo)=>p.evaluate(async([x,c])=>{const r=await fetch('/api'+x,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(c||{})}); return {stato:r.status, dati:await r.json().catch(()=>null)};},[path,corpo]);
const aperto=(p)=>p.evaluate(()=>document.querySelector('#dialogo').open);
const salva=async(p)=>{ await p.tap('#dialogo-form button[type=submit]'); await p.waitForTimeout(1100); };
const chiudi=async(p)=>{ if(await aperto(p)){ await p.tap('#dialogo-form [data-chiudi]'); await p.waitForTimeout(300);} };
// (se l'indirizzo è lo stesso di prima il browser non ridisegna: lo si chiede all'app)
const vai=async(p,h)=>{ const prima=p.url(); await p.goto(U+'/#/'+h); if(prima===U+'/#/'+h) await p.evaluate(()=>vai()); await p.waitForTimeout(1000); };
const d1=new Date(Date.now()-864e5); const ieri=`${d1.getFullYear()}-${String(d1.getMonth()+1).padStart(2,'0')}-${String(d1.getDate()).padStart(2,'0')}`;

// ===== primo avvio guidato: Giulia crea il gruppo =====
const g=await nuovaPagina();
await g.goto(U+'/'); await g.waitForTimeout(1200);
ok('App appena installata: primo avvio guidato al posto dell\'ingresso', (await g.textContent('#vista')).includes('Crea il tuo gruppo') && !(await g.$('#f-accesso')));
// 1.5.0: lo stesso primo avvio con il telefono in inglese (senza creare niente)
{ const ctx=await b.newContext({...devices['Pixel 7'],locale:'en-GB'}); const e=await ctx.newPage(); await e.goto(U+'/'); await e.waitForTimeout(1200); const t=await e.innerText('#vista');
  ok('Primo avvio in inglese', t.includes('Create your group') && !/\b(gruppo|soci|stampante|corrente|valuta|tuo)\b/i.test(t), t.replace(/\s+/g,' ').slice(0,200));
  const larghi=await e.$$eval('#av-altri input',x=>x.map(i=>i.offsetWidth)); ok('Primo avvio: il nome dei soci ha spazio', larghi[0]>150 && larghi[1]<80, larghi.join());
  await e.screenshot({path:(process.env.E2E_FOTO||'.')+'/e2e_en_avvio.png',fullPage:true});
  await e.fill('#av-codice','sbagliato'); await e.fill('#av-nome','Giulia'); await e.fill('#av-pw','password-di-giulia'); await e.fill('#av-pw2','password-di-giulia'); await e.fill('#av-altri [data-i="0"][data-k=nome]','Hamid');
  await e.tap('#f-avvio button[type=submit]'); await e.waitForTimeout(800); ok('Primo avvio in inglese: errore tradotto', (await e.textContent('#avviso')).startsWith('Wrong first start code'), await e.textContent('#avviso')); await ctx.close(); }
{ const f=require('path').join(__dirname,'nomi_privati.txt');      // elenco privato: nella copia pubblica non c'è
  if(require('fs').existsSync(f)){ const v=require('fs').readFileSync(f,'utf8').split('\n').map(s=>s.trim()).filter(s=>s&&!s.startsWith('#')); const t=await g.content();
    ok('Aspetto generico: nessun nome o foto del gruppo d\'origine', !v.some(x=>t.includes(x))); } }
await g.fill('#av-codice','sbagliato'); await g.fill('#av-marchio','Lab di prova'); await g.fill('#av-valuta','CHF');
await g.fill('#av-nome','Giulia'); await g.fill('#av-pw','password-di-giulia'); await g.fill('#av-pw2','password-di-giulia');
await g.fill('#av-altri [data-i="0"][data-k=nome]','Hamid');
await g.tap('#av-aggiungi'); await g.fill('#av-altri [data-i="1"][data-k=nome]','Irene');
await g.tap('#av-aggiungi'); await g.fill('#av-altri [data-i="2"][data-k=nome]','Luca');
ok('Chi ospita: si sceglie tra i nomi scritti', (await g.$$eval('#av-ospite option',e=>e.map(x=>x.textContent))).join(',')==='Giulia,Hamid,Irene,Luca');
await g.selectOption('#av-ospite','Hamid');
g.atteso=(r)=>r.status()===403&&r.url().endsWith('/api/avvio');
await g.tap('#f-avvio button[type=submit]'); await g.waitForTimeout(1200);
ok('Codice sbagliato: il gruppo non si crea', (await api(g,'/avvio')).da_configurare===true && (await g.textContent('#avviso')).includes('Codice'));
g.atteso=null;
await g.fill('#av-codice','prova-avvio'); await g.tap('#f-avvio button[type=submit]'); await g.waitForTimeout(2500);
ok('Giulia: crea il gruppo ed entra da amministratrice', (await api(g,'/me')).nome==='Giulia' && (await api(g,'/me')).admin===1, g.errori.join(' | '));
ok('Dopo la creazione: finestra con i tre link d\'invito', await aperto(g) && (await g.$$('#dialogo-form [data-copia-invito]')).length===3);
await chiudi(g);
let soci=await api(g,'/persone');
ok('Quattro soci, tre con l\'invito da mandare', soci.map(p=>p.nome).join(',')==='Giulia,Hamid,Irene,Luca' && soci.filter(p=>p.invito).length===3);
const regole=await api(g,'/regole'); const asp=await api(g,'/aspetto');
ok('Regole di partenza: ospita Hamid; nome del gruppo e valuta scelti', regole.ospite==='Hamid' && asp.marchio==='Lab di prova' && asp.valuta==='CHF');
g.atteso=(r)=>r.status()===409; ok('Il primo avvio non si può ripetere', (await posta(g,'/avvio',{codice:'prova-avvio',nome:'Altro',password:'password-qualsiasi',soci:[{nome:'X'}]})).stato===409); await g.waitForTimeout(200); g.atteso=null;

// ===== Hamid entra dal suo link d'invito =====
const invitoHamid=soci.find(p=>p.nome==='Hamid').invito;
const h=await nuovaPagina();
await h.goto(U+'/#/invito/'+invitoHamid); await h.waitForTimeout(1200);
ok('Link d\'invito: saluta per nome e chiede solo la password', (await h.textContent('#vista')).includes('Ciao Hamid') && !!(await h.$('#inv-pw')) && !(await h.$('#a-nome')));
await h.fill('#inv-pw','password-di-hamid'); await h.fill('#inv-pw2','password-di-hamid'); await h.tap('#f-invito button[type=submit]'); await h.waitForTimeout(2000);
ok('Hamid: crea l\'accesso dal link ed entra', (await api(h,'/me')).nome==='Hamid' && (await h.textContent('#vista')).includes('Ciao Hamid'), h.errori.join(' | '));
const riuso=await nuovaPagina(); riuso.atteso=(r)=>r.status()===404;
await riuso.goto(U+'/#/invito/'+invitoHamid); await riuso.waitForTimeout(1200);
ok('Il link d\'invito vale una volta sola', !!(await riuso.$('#inv-errore')) && !(await riuso.$('#inv-pw')));
await riuso.tap('#inv-ingresso'); await riuso.waitForTimeout(1000);
ok('Schermata di ingresso: nessun nome da scegliere (gli altri hanno un invito)', !!(await riuso.$('#f-accesso')) && !(await riuso.$('#a-schede')));

// ===== in quattro: bobina pagata da tutti, stampa comune, testi sulle quote =====
await vai(g,'bobine'); await g.tap('#b-nuova'); await g.waitForTimeout(500);
await g.selectOption('#bo-mat','PLA'); await g.fill('#bo-colnome','Nero'); await g.fill('#bo-prezzo','40'); await g.selectOption('#bo-chi','Tutti'); await g.waitForTimeout(200);
await g.tap('#dialogo-form details summary'); await g.fill('#bo-data',ieri);          // comprata ieri: prima che entri il quinto socio
ok('Bobina di tutti in quattro: "diviso tra gli altri 3"', (await g.textContent('#bo-tutti-nota')).includes('diviso tra gli altri 3'));
await salva(g);
const nero=(await api(g,'/bobine')).bobine.find(x=>x.colore_nome==='Nero');
ok('Giulia: salva la bobina pagata da tutti', !!nero && nero.societa, g.errori.join(' | '));
await vai(h,'registra'); ok('Hamid (gestore): può registrare per tutti e quattro', (await h.$$('#r-paga [data-v]')).length===4 && (await h.$$('#r-chi .scelta')).length===4);
await h.fill('[data-campo=grammi]','100'); await h.fill('#r-desc','Gancio di Hamid'); await h.fill('#r-data',ieri); await h.waitForTimeout(900);
ok('Costo in quattro: "un quarto a ciascuno degli altri" e valuta CHF', (await h.textContent('#r-costo')).includes('un quarto a ciascuno degli altri') && (await h.textContent('#r-costo')).includes('CHF'));
await h.tap('#r-salva'); await h.waitForTimeout(1500);
let saldi=(await api(g,'/conti')).saldi;
ok('Saldi in quattro: Hamid deve 1 a ciascuno degli altri tre', JSON.stringify(saldi)===JSON.stringify({Giulia:'1.00',Hamid:'-3.00',Irene:'1.00',Luca:'1.00'}), JSON.stringify(saldi));
await vai(g,'conti'); ok('Conti: quattro soci in "Chi spende e come"', (await g.$$('#c-riepilogo details')).length===4);
await vai(g,'home'); ok('Home: quattro avatar e quattro righe in "Chi stampa"', (await g.$$('.testata .avatar')).length===4);

// ===== un quinto socio entra oggi: i conti di prima non cambiano =====
await vai(g,'impostazioni'); await g.tap('#so-nuovo'); await g.waitForTimeout(400);
await g.fill('#so-nome','Marta'); await salva(g); await g.waitForTimeout(600);
ok('Giulia: aggiunge Marta e riceve il link d\'invito', await aperto(g) && (await g.inputValue('#inv-link')).includes('/#/invito/'), g.errori.join(' | '));
const linkMarta=await g.inputValue('#inv-link'); await chiudi(g);
saldi=(await api(g,'/conti')).saldi;
ok('Con Marta i conti di prima non cambiano', saldi.Hamid==='-3.00' && saldi.Giulia==='1.00' && saldi.Marta==='0.00', JSON.stringify(saldi));
const m=await nuovaPagina();
await m.goto(linkMarta); await m.waitForTimeout(1200);
await m.fill('#inv-pw','password-di-marta'); await m.fill('#inv-pw2','password-di-marta'); await m.tap('#f-invito button[type=submit]'); await m.waitForTimeout(2000);
ok('Marta: entra dal link', (await api(m,'/me')).nome==='Marta', m.errori.join(' | '));
await vai(m,'registra'); ok('Marta: parte da lei sola', (await m.$$eval('#r-paga [aria-pressed=true]',e=>e.map(x=>x.dataset.v))).join(',')==='Marta');
ok('Marta non è amministratrice: niente sezione Soci', (await vai(m,'impostazioni'), !(await m.$('#i-soci'))));
// spesa di oggi in parti uguali: in cinque
ok('Spesa di oggi divisa in cinque', (await posta(g,'/spese',{importo:'10',descrizione:'Colla',ripartizione:'uguale'})).stato===201 && (await api(g,'/conti')).saldi.Marta==='-2.00');

// ===== Luca esce dal gruppo; Irene (mai entrata) si elimina =====
await vai(g,'impostazioni'); await g.tap('[data-socio-azioni="Luca"]'); await g.waitForTimeout(400);
await g.tap('#dialogo-form [data-az=esce]'); await g.waitForTimeout(400); await g.fill('#so-giorno',ieri); await salva(g);   // ultimo giorno: ieri
soci=await api(g,'/persone');
ok('Giulia: fa uscire Luca (resta nei conti)', soci.find(p=>p.nome==='Luca').attivo===false && (await api(g,'/conti')).saldi.Luca!==undefined, g.errori.join(' | '));
await vai(g,'registra'); ok('Luca non si sceglie più per le stampe nuove', (await g.$$eval('#r-paga [data-v]',e=>e.map(x=>x.dataset.v))).join(',')==='Giulia,Hamid,Irene,Marta');
await vai(g,'impostazioni'); await g.tap('[data-socio-azioni="Hamid"]'); await g.waitForTimeout(400);
g.atteso=(r)=>r.status()===409;
await g.tap('#dialogo-form [data-az=esce]'); await g.waitForTimeout(400); await salva(g);
ok('Chi ospita la stampante non può uscire finché ha l\'incarico', (await api(g,'/persone')).find(p=>p.nome==='Hamid').attivo===true && (await g.textContent('#avviso')).includes('ospita'));
g.atteso=null; await chiudi(g);
await vai(g,'impostazioni'); await g.tap('[data-socio-azioni="Luca"]'); await g.waitForTimeout(400);
await g.tap('#dialogo-form [data-az=rientra]'); await g.waitForTimeout(1200);
ok('Giulia: fa rientrare Luca', (await api(g,'/persone')).find(p=>p.nome==='Luca').attivo===true, g.errori.join(' | '));
await vai(g,'impostazioni'); await g.tap('[data-socio-azioni="Hamid"]'); await g.waitForTimeout(400);
await g.tap('#dialogo-form [data-az=admin]'); await g.waitForTimeout(1200);
ok('Giulia: rende Hamid amministratore', (await api(g,'/persone')).find(p=>p.nome==='Hamid').admin===1, g.errori.join(' | '));
await h.reload(); await h.waitForTimeout(1200);                     // il ruolo nuovo vale dal prossimo caricamento della pagina
await vai(h,'impostazioni'); ok('Hamid ora vede la sezione Soci', !!(await h.$('#i-soci')));

// ===== dispositivi collegati =====
const g2=await nuovaPagina();
await g2.goto(U+'/'); await g2.waitForTimeout(1000); await g2.fill('#a-nome','giulia'); await g2.fill('#a-pw','password-di-giulia'); await g2.tap('#f-accesso button[type=submit]'); await g2.waitForTimeout(1500);
ok('Giulia entra anche da un secondo dispositivo', (await api(g2,'/me')).nome==='Giulia', g2.errori.join(' | '));
await vai(g,'impostazioni');
ok('Dispositivi collegati: due, uno è "questo"', (await g.$$('#i-dispositivi .lista .riga')).length===2 && (await g.$$('#i-dispositivi [data-chiudi-sessione]')).length===1);
await g.tap('#i-dispositivi [data-chiudi-sessione]'); await g.waitForTimeout(1200);
ok('Giulia: esce dall\'altro dispositivo', (await api(g,'/sessioni')).length===1 && (await g2.evaluate(async()=>(await fetch('/api/me')).status))===401, g.errori.join(' | '));
// il proprio colore
await vai(m,'impostazioni'); await m.evaluate(()=>{const i=document.querySelector('#b-mio-colore'); i.value='#aa5500'; i.dispatchEvent(new Event('change',{bubbles:true}));}); await m.waitForTimeout(1000);
ok('Marta: cambia il proprio colore', (await api(m,'/persone')).find(p=>p.nome==='Marta').colore.toLowerCase()==='#aa5500', m.errori.join(' | '));

// 0.10.2: "Il tuo colore" su una riga sua, sotto il nome (prima si sovrapponevano)
const sovrapposti=await m.evaluate(()=>{const n=document.querySelector('#b-mio-colore').closest('.lista').querySelector('b').getBoundingClientRect(), c=document.querySelector('label[for=b-mio-colore]').getBoundingClientRect(); return !(c.top>=n.bottom||c.bottom<=n.top||c.left>=n.right||c.right<=n.left);});
ok('Il tuo colore non si sovrappone al nome', !sovrapposti);
// 0.10.2: un socio che ha creato l'accesso ma non ha tracce si elimina dall'app
await vai(g,'impostazioni'); await g.tap('[data-socio-azioni="Marta"]'); await g.waitForTimeout(400);
ok("Marta (ha l'accesso, nessuna traccia): c'è Elimina", !!(await g.$('#dialogo-form [data-az=elimina]')));
await g.tap('#dialogo-form [data-az=elimina]'); await g.waitForTimeout(400); await salva(g);
ok('Giulia: elimina Marta', !(await api(g,'/persone')).some(p=>p.nome==='Marta') && (await m.evaluate(async()=>(await fetch('/api/me')).status))===401, g.errori.join(' | '));
m.errori=m.errori.filter(e=>!e.startsWith('401'));
await vai(g,'impostazioni'); await g.tap('[data-socio-azioni="Giulia"]'); await g.waitForTimeout(400);
ok("Per sé stessi Elimina non c'è", !(await g.$('#dialogo-form [data-az=elimina]'))); await chiudi(g);

for (const p of [g,h,m]) if (p.errori.length) esiti.push('KO   Errori registrati: '+p.errori.join(' | '));
console.log(esiti.join('\n'));
console.log(`\n${esiti.filter(x=>x.startsWith('OK')).length} OK, ${esiti.filter(x=>x.startsWith('KO')).length} KO`);
await b.close(); process.exit(esiti.some(x=>x.startsWith('KO'))?1:0);})();
