const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 10000;
const rooms = new Map();
const suits = ['♠', '♥', '♦', '♣'];
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const games = ['cards', 'blackjack', 'poker', 'lowcard', 'dice', 'coin'];

const DATA_DIR = process.env.KASINO_DATA_DIR || (process.env.RENDER_DISK_PATH || '/data');
const ORG_FILE = path.join(DATA_DIR, 'organizations.json');

const PLACE_DATA = {
 'la-laguna':{name:'San Cristóbal de La Laguna',type:'municipio',city:'Tenerife',country:'España',lat:28.4881,lng:-16.3159,cost:1200,rep:300},
 'santa-cruz':{name:'Santa Cruz de Tenerife',type:'municipio',city:'Tenerife',country:'España',lat:28.4636,lng:-16.2518,cost:1500,rep:350},
 'tacoronte':{name:'Tacoronte',type:'municipio',city:'Tenerife',country:'España',lat:28.4769,lng:-16.4102,cost:900,rep:250},
 'tegueste':{name:'Tegueste',type:'municipio',city:'Tenerife',country:'España',lat:28.5236,lng:-16.3347,cost:800,rep:220},
 'el-rosario':{name:'El Rosario',type:'municipio',city:'Tenerife',country:'España',lat:28.407,lng:-16.355,cost:950,rep:250},
 'candelaria':{name:'Candelaria',type:'municipio',city:'Tenerife',country:'España',lat:28.3548,lng:-16.3705,cost:1000,rep:260},
 'adeje':{name:'Adeje',type:'municipio',city:'Tenerife',country:'España',lat:28.1227,lng:-16.726,cost:1300,rep:300},
 'arona':{name:'Arona',type:'municipio',city:'Tenerife',country:'España',lat:28.0996,lng:-16.681,cost:1400,rep:320},
 'tenerife-city':{name:'Tenerife',type:'ciudad',city:'Tenerife',country:'España',lat:28.2916,lng:-16.6291,cost:12000,rep:1800,needs:4},
 'alcobendas':{name:'Alcobendas',type:'municipio',city:'Madrid',country:'España',lat:40.5475,lng:-3.6419,cost:1800,rep:400},
 'getafe':{name:'Getafe',type:'municipio',city:'Madrid',country:'España',lat:40.3083,lng:-3.7327,cost:1900,rep:420},
 'leganes':{name:'Leganés',type:'municipio',city:'Madrid',country:'España',lat:40.3272,lng:-3.7635,cost:1750,rep:400},
 'hospitalet':{name:'L’Hospitalet de Llobregat',type:'municipio',city:'Barcelona',country:'España',lat:41.3597,lng:2.1003,cost:1900,rep:420},
 'badalona':{name:'Badalona',type:'municipio',city:'Barcelona',country:'España',lat:41.4500,lng:2.2474,cost:1800,rep:400},
 'sabadell':{name:'Sabadell',type:'municipio',city:'Barcelona',country:'España',lat:41.5486,lng:2.1074,cost:1750,rep:400},
 'las-palmas':{name:'Las Palmas de Gran Canaria',type:'municipio',city:'Gran Canaria',country:'España',lat:28.1235,lng:-15.4363,cost:2600,rep:500},
 'madrid':{name:'Madrid',type:'ciudad',city:'Comunidad de Madrid',country:'España',lat:40.4168,lng:-3.7038,cost:35000,rep:5000,needs:3},
 'barcelona':{name:'Barcelona',type:'ciudad',city:'Cataluña',country:'España',lat:41.3874,lng:2.1686,cost:40000,rep:6000,needs:3},
 'spain':{name:'España',type:'país',city:'Europa',country:'España',lat:40.0,lng:-3.7,cost:250000,rep:30000,needs:3},
 'portugal':{name:'Portugal',type:'país',city:'Europa',country:'Portugal',lat:39.5,lng:-8.0,cost:300000,rep:35000,needs:3},
 'france':{name:'Francia',type:'país',city:'Europa',country:'Francia',lat:46.2,lng:2.2,cost:450000,rep:50000,needs:7},
 'italy':{name:'Italia',type:'país',city:'Europa',country:'Italia',lat:42.8,lng:12.5,cost:450000,rep:50000,needs:7},
 'uk':{name:'Reino Unido',type:'país',city:'Europa',country:'Reino Unido',lat:54.0,lng:-2.0,cost:500000,rep:60000,needs:7}
};

function loadOrgData(){
  try{
    const d=JSON.parse(fs.readFileSync(ORG_FILE,'utf8'));
    return {
      orgs:d.orgs||{},
      territories:d.territories||{},
      wars:d.wars||[],
      alliances:d.alliances||[],
      notifications:d.notifications||[]
    };
  }catch{
    return {orgs:{},territories:{},wars:[],alliances:[],notifications:[]};
  }
}

let orgData=loadOrgData();

function saveOrgData(){
  try{
    fs.mkdirSync(DATA_DIR,{recursive:true});
    fs.writeFileSync(ORG_FILE+'.tmp',JSON.stringify(orgData));
    fs.renameSync(ORG_FILE+'.tmp',ORG_FILE);
  }catch(err){
    console.error('No se pudo guardar organizaciones:',err.message);
  }
}

function json(res,status,data){
  res.writeHead(status,{
    'Content-Type':'application/json; charset=utf-8',
    'Cache-Control':'no-store'
  });
  res.end(JSON.stringify(data));
  return true;
}

function readBody(req){
  return new Promise((resolve,reject)=>{
    let raw='';
    req.on('data',c=>{
      raw+=c;
      if(raw.length>12000)reject(new Error('Solicitud demasiado grande'));
    });
    req.on('end',()=>{
      try{resolve(JSON.parse(raw||'{}'));}
      catch{reject(new Error('JSON no válido'));}
    });
    req.on('error',reject);
  });
}

function clean(v,max=40){
  return String(v||'').trim().replace(/[<>]/g,'').slice(0,max);
}

function orgPublic(o,playerKey=''){
  const ranks=o.memberRanks||{};
  return {
    id:o.id,
    name:o.name,
    tag:o.tag,
    level:o.level,
    rep:o.rep,
    members:o.members.length,
    missions:o.missions,
    territories:o.territories,
    leader:o.leader,
    myRank:ranks[playerKey]||(playerKey===o.leader?'Líder':''),
    roster:o.members.map(key=>({
      playerKey:key,
      rank:ranks[key]||(key===o.leader?'Líder':'Recluta')
    }))
  };
}

function warPublic(w){
  return {
    id:w.id,
    from:w.from,
    to:w.to,
    fromName:orgData.orgs[w.from]?.name||'Organización',
    toName:orgData.orgs[w.to]?.name||'Organización',
    fromTag:orgData.orgs[w.from]?.tag||'???',
    toTag:orgData.orgs[w.to]?.tag||'???',
    attack:w.attack||0,
    defense:w.defense||0,
    endsAt:w.endsAt,
    status:w.status||'active',
    winner:w.winner||null,
    createdAt:w.createdAt
  };
}

function addOrgNotice(orgId,title,message){
  orgData.notifications=orgData.notifications||[];
  orgData.notifications.push({
    id:randomUUID(),
    orgId,
    title,
    message,
    createdAt:Date.now()
  });
  orgData.notifications=orgData.notifications.slice(-150);
}

async function orgApi(req,res,url){
  if(req.method==='GET'&&url.pathname==='/api/organizations'){
    let changed=false;

    for(const w of (orgData.wars||[])){
      if(w.status==='active'&&Date.now()>=w.endsAt){
        w.status='finished';
        w.winner=w.attack===w.defense?'draw':w.attack>w.defense?w.from:w.to;
        const winner=w.winner==='draw'?null:orgData.orgs[w.winner];

        if(winner){
          winner.rep+=500;
          winner.level=1+Math.floor(winner.rep/1000);
          addOrgNotice(
            winner.id,
            '¡GUERRA GANADA!',
            `Habéis ganado la guerra y recibido 500 de reputación.`
          );
          const loserId=winner.id===w.from?w.to:w.from;
          addOrgNotice(
            loserId,
            'Guerra finalizada',
            'Vuestra organización ha perdido la guerra. ¡Preparad la revancha!'
          );
        }else{
          addOrgNotice(w.from,'Empate en la guerra','La guerra ha terminado en empate.');
          addOrgNotice(w.to,'Empate en la guerra','La guerra ha terminado en empate.');
        }
        changed=true;
      }
    }

    if(changed)saveOrgData();

    const player=String(url.searchParams.get('playerKey')||'').slice(0,100);
    const mine=Object.values(orgData.orgs).find(o=>o.members.includes(player));
    const notices=(orgData.notifications||[])
      .filter(n=>n.orgId===mine?.id&&n.createdAt>Date.now()-7*86400000)
      .slice(-12)
      .reverse();

    return json(res,200,{
      organizations:Object.values(orgData.orgs).map(o=>orgPublic(o,player)),
      territories:orgData.territories,
      places:PLACE_DATA,
      wars:(orgData.wars||[])
        .filter(w=>w.status==='active'||w.createdAt>Date.now()-7*86400000)
        .map(warPublic),
      alliances:orgData.alliances||[],
      notifications:notices
    });
  }

  if(req.method!=='POST')return false;

  let b;
  try{b=await readBody(req);}
  catch(e){
    json(res,400,{error:e.message});
    return true;
  }

  const player=clean(b.playerKey,100);
  if(player.length<8){
    json(res,400,{error:'Identificador de jugador no válido'});
    return true;
  }

  if(url.pathname==='/api/organizations/create'){
    const name=clean(b.name,24);
    const tag=clean(b.tag,5).toUpperCase();

    if(name.length<3||tag.length<3){
      json(res,400,{error:'Nombre o etiqueta demasiado cortos'});
      return true;
    }

    if(Object.values(orgData.orgs).some(o=>o.tag===tag)){
      json(res,409,{error:'Esa etiqueta ya está ocupada'});
      return true;
    }

    const id=randomUUID();
    const o={
      id,name,tag,level:1,rep:0,members:[player],
      memberRanks:{[player]:'Líder'},
      leader:player,
      missions:0,
      territories:[],
      createdAt:Date.now()
    };

    orgData.orgs[id]=o;
    saveOrgData();
    json(res,201,{organization:orgPublic(o,player)});
    return true;
  }

  const o=orgData.orgs[clean(b.orgId,80)];
  if(!o){
    json(res,404,{error:'Organización no encontrada'});
    return true;
  }

  if(url.pathname==='/api/organizations/join'){
    if(o.members.includes(player)){
      json(res,200,{organization:orgPublic(o,player)});
      return true;
    }
    if(o.members.length>=30){
      json(res,400,{error:'La organización está llena'});
      return true;
    }
    o.members.push(player);
    o.memberRanks=o.memberRanks||{};
    o.memberRanks[player]='Recluta';
    saveOrgData();
    json(res,200,{organization:orgPublic(o,player)});
    return true;
  }

  if(!o.members.includes(player)){
    json(res,403,{error:'Debes pertenecer a la organización'});
    return true;
  }

  o.memberRanks=o.memberRanks||{};
  if(!o.memberRanks[o.leader])o.memberRanks[o.leader]='Líder';

  if(url.pathname==='/api/organizations/rank'){
    if(player!==o.leader){
      json(res,403,{error:'Solo el líder puede cambiar los rangos'});
      return true;
    }

    const target=clean(b.targetKey,100);
    const rank=clean(b.rank,20);
    const allowed=['Recluta','Miembro','Oficial','Capitán','General'];

    if(!o.members.includes(target)||target===o.leader||!allowed.includes(rank)){
      json(res,400,{error:'Rango o miembro no válido'});
      return true;
    }

    o.memberRanks[target]=rank;
    saveOrgData();
    json(res,200,{organization:orgPublic(o,player)});
    return true;
  }

  if(url.pathname==='/api/organizations/war/declare'){
    const targetId=clean(b.targetOrgId,80);
    const target=orgData.orgs[targetId];

    if(!target||target.id===o.id){
      json(res,400,{error:'Organización rival no válida'});
      return true;
    }

    if(o.leader!==player&&o.memberRanks[player]!=='General'){
      json(res,403,{error:'Solo el líder o un general pueden declarar guerras'});
      return true;
    }

    const active=(orgData.wars||[]).find(w=>
      w.status==='active'&&
      (w.from===o.id||w.to===o.id||w.from===target.id||w.to===target.id)
    );

    if(active){
      json(res,409,{error:'Una de estas organizaciones ya está en guerra'});
      return true;
    }

    if((orgData.alliances||[]).some(a=>
      a.status==='active'&&
      ((a.a===o.id&&a.b===target.id)||(a.a===target.id&&a.b===o.id))
    )){
      json(res,409,{error:'No puedes declarar la guerra a una organización aliada'});
      return true;
    }

    const war={
      id:randomUUID(),
      from:o.id,
      to:target.id,
      attack:0,
      defense:0,
      status:'active',
      createdAt:Date.now(),
      endsAt:Date.now()+24*60*60*1000,
      contributors:{}
    };

    orgData.wars.push(war);
    addOrgNotice(
      target.id,
      '¡TU ORGANIZACIÓN ESTÁ SIENDO ATACADA!',
      `${o.name} [${o.tag}] ha declarado la guerra. ¡Defended vuestra organización!`
    );
    addOrgNotice(
      o.id,
      'Guerra declarada',
      `La guerra contra ${target.name} [${target.tag}] ha comenzado.`
    );

    saveOrgData();
    json(res,201,{war:warPublic(war)});
    return true;
  }

  if(url.pathname==='/api/organizations/war/contribute'){
    const war=(orgData.wars||[]).find(w=>
      w.id===clean(b.warId,80)&&w.status==='active'
    );

    if(!war){
      json(res,404,{error:'Guerra no encontrada o finalizada'});
      return true;
    }

    if(Date.now()>=war.endsAt){
      war.status='finished';
      war.winner=war.attack===war.defense?'draw':war.attack>war.defense?war.from:war.to;
      saveOrgData();
      json(res,400,{error:'La guerra ya ha terminado'});
      return true;
    }

    const side=war.from===o.id?'attack':war.to===o.id?'defense':null;

    if(!side){
      json(res,403,{error:'Tu organización no participa en esta guerra'});
      return true;
    }

    const now=Date.now();
    war.contributors=war.contributors||{};
    const key=`${o.id}:${player}`;
    const last=war.contributors[key]||0;

    if(now-last<60*1000){
      json(res,429,{error:'Espera un minuto para volver a contribuir'});
      return true;
    }

    war.contributors[key]=now;
    const points=Math.max(10,Math.min(50,Number(b.points)||25));
    war[side]=(war[side]||0)+points;
    o.rep+=Math.floor(points/2);
    o.level=1+Math.floor(o.rep/1000);

    saveOrgData();
    json(res,200,{war:warPublic(war),earned:points,side});
    return true;
  }

  if(url.pathname==='/api/organizations/war/finish'){
    const war=(orgData.wars||[]).find(w=>w.id===clean(b.warId,80));

    if(!war){
      json(res,404,{error:'Guerra no encontrada'});
      return true;
    }

    if(war.status!=='active'){
      json(res,200,{war:warPublic(war)});
      return true;
    }

    if(Date.now()<war.endsAt){
      json(res,400,{error:'La guerra todavía está en curso'});
      return true;
    }

    war.status='finished';
    war.winner=war.attack===war.defense?'draw':war.attack>war.defense?war.from:war.to;
    const winner=war.winner==='draw'?null:orgData.orgs[war.winner];

    if(winner){
      winner.rep+=500;
      winner.level=1+Math.floor(winner.rep/1000);
      addOrgNotice(winner.id,'¡GUERRA GANADA!',`Habéis ganado la guerra y recibido 500 de reputación.`);
      const loserId=winner.id===war.from?war.to:war.from;
      addOrgNotice(loserId,'Guerra finalizada','Vuestra organización ha perdido la guerra. ¡Preparad la revancha!');
    }else{
      addOrgNotice(war.from,'Empate en la guerra','La guerra ha terminado en empate.');
      addOrgNotice(war.to,'Empate en la guerra','La guerra ha terminado en empate.');
    }

    saveOrgData();
    json(res,200,{war:warPublic(war)});
    return true;
  }

  if(url.pathname==='/api/organizations/alliance/propose'){
    const targetId=clean(b.targetOrgId,80);
    const target=orgData.orgs[targetId];

    if(!target||target.id===o.id){
      json(res,400,{error:'Organización no válida'});
      return true;
    }

    if(player!==o.leader){
      json(res,403,{error:'Solo el líder puede proponer alianzas'});
      return true;
    }

    if((orgData.alliances||[]).some(a=>
      a.status==='active'&&
      ((a.a===o.id&&a.b===target.id)||(a.a===target.id&&a.b===o.id))
    )){
      json(res,409,{error:'Ya sois aliados'});
      return true;
    }

    const pending=(orgData.alliances||[]).find(a=>
      a.status==='pending'&&a.a===o.id&&a.b===target.id
    );

    if(pending){
      json(res,409,{error:'Ya has enviado una solicitud'});
      return true;
    }

    const alliance={
      id:randomUUID(),
      a:o.id,
      b:target.id,
      status:'pending',
      createdAt:Date.now()
    };

    orgData.alliances.push(alliance);
    addOrgNotice(
      target.id,
      'Solicitud de alianza',
      `${o.name} [${o.tag}] quiere formar una alianza con vosotros.`
    );

    saveOrgData();
    json(res,201,{alliance});
    return true;
  }

  if(url.pathname==='/api/organizations/alliance/respond'){
    const alliance=(orgData.alliances||[]).find(a=>
      a.id===clean(b.allianceId,80)&&a.status==='pending'
    );

    if(!alliance||alliance.b!==o.id){
      json(res,404,{error:'Solicitud de alianza no encontrada'});
      return true;
    }

    if(player!==o.leader){
      json(res,403,{error:'Solo el líder puede responder'});
      return true;
    }

    alliance.status=b.accept?'active':'rejected';

    if(b.accept){
      addOrgNotice(alliance.a,'¡Alianza aceptada!',`${o.name} ha aceptado vuestra alianza.`);
    }

    saveOrgData();
    json(res,200,{alliance});
    return true;
  }

  if(url.pathname==='/api/organizations/mission'){
    const now=Date.now();
    const last=o.lastMissionByPlayer?.[player]||0;

    if(now-last<10*60*1000){
      json(res,429,{error:'Este miembro debe esperar 10 minutos entre misiones'});
      return true;
    }

    o.lastMissionByPlayer=o.lastMissionByPlayer||{};
    o.lastMissionByPlayer[player]=now;
    o.missions++;
    o.rep+=100;
    o.level=1+Math.floor(o.rep/1000);

    saveOrgData();
    json(res,200,{organization:orgPublic(o,player),earned:100});
    return true;
  }

  if(url.pathname==='/api/organizations/expand'){
    const placeId=clean(b.placeId,60);
    const place=PLACE_DATA[placeId];

    if(!place){
      json(res,404,{error:'Territorio no disponible'});
      return true;
    }

    const owner=orgData.territories[placeId];

    if(owner){
      json(res,409,{error:'Este territorio ya pertenece a otra organización'});
      return true;
    }

    if(o.territories.length===0&&place.type!=='municipio'){
      json(res,400,{error:'Debes empezar conquistando un municipio'});
      return true;
    }

    if(place.type==='ciudad'&&o.territories.filter(id=>PLACE_DATA[id]?.type==='municipio').length<(place.needs||3)){
      json(res,400,{error:`Necesitas controlar al menos ${place.needs||3} municipios para expandirte a una ciudad`});
      return true;
    }

    if(place.type==='país'&&o.territories.filter(id=>PLACE_DATA[id]?.type==='ciudad').length<(place.needs||5)){
      json(res,400,{error:`Necesitas controlar al menos ${place.needs||5} ciudades para expandirte a un país`});
      return true;
    }

    if(o.level<Math.ceil(place.rep/1000)){
      json(res,400,{error:`Necesitas nivel ${Math.ceil(place.rep/1000)} de organización`});
      return true;
    }

    if(o.rep<place.cost){
      json(res,400,{error:`Necesitas ${place.cost.toLocaleString('es-ES')} puntos de influencia. Completa más misiones de equipo`});
      return true;
    }

    if(o.rep<place.rep){
      json(res,400,{error:`Necesitas ${place.rep.toLocaleString('es-ES')} de reputación de organización`});
      return true;
    }

    orgData.territories[placeId]=o.id;
    o.territories.push(placeId);
    o.rep+=Math.floor(place.rep*.1);
    o.level=1+Math.floor(o.rep/1000);

    saveOrgData();
    json(res,200,{organization:orgPublic(o,player),territories:orgData.territories,place});
    return true;
  }

  return false;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('ok');
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('No se pudo cargar Kasino.');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(data);
    });
    return;
  }

  if (url.pathname.startsWith('/api/organizations')) {
    orgApi(req,res,url)
      .then(done=>{
        if(!done)json(res,404,{error:'Ruta no encontrada'});
      })
      .catch(()=>json(res,500,{error:'Error interno'}));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('No encontrado');
});

const wss = new WebSocket.Server({ noServer: true, maxPayload: 16 * 1024 });

server.on('upgrade', (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    socket.destroy();
    return;
  }

  const code = (url.searchParams.get('room') || '').toUpperCase();

  if (url.pathname !== '/ws' || !/^[A-Z0-9]{4,6}$/.test(code)) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, ws =>
    wss.emit('connection', ws, code, url.searchParams.get('name') || 'Jugador')
  );
});

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

function shuffledDeck() {
  const deck = [];
  for (let value = 2; value <= 14; value++) {
    for (const suit of suits) deck.push({ value, rank: ranks[value - 2], suit });
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function pokerRank(cards) {
  const values = cards.map(c => c.value).sort((a, b) => b - a);
  const counts = new Map();

  values.forEach(v => counts.set(v, (counts.get(v) || 0) + 1));

  const groups = [...counts].map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || b.value - a.value);

  const flush = cards.every(c => c.suit === cards[0].suit);
  let straight = values.every((v, i) => i === 0 || values[i - 1] - v === 1);
  let high = values[0];

  if (values.join(',') === '14,5,4,3,2') {
    straight = true;
    high = 5;
  }

  let category = 0, tie = values;

  if (straight && flush) { category = 8; tie = [high]; }
  else if (groups[0].count === 4) { category = 7; tie = [groups[0].value, groups[1].value]; }
  else if (groups[0].count === 3 && groups[1].count === 2) { category = 6; tie = [groups[0].value, groups[1].value]; }
  else if (flush) { category = 5; tie = values; }
  else if (straight) { category = 4; tie = [high]; }
  else if (groups[0].count === 3) {
    category = 3;
    tie = [groups[0].value, ...groups.slice(1).map(g => g.value).sort((a, b) => b - a)];
  }
  else if (groups[0].count === 2 && groups[1].count === 2) {
    category = 2;
    tie = [
      Math.max(groups[0].value, groups[1].value),
      Math.min(groups[0].value, groups[1].value),
      groups[2].value
    ];
  }
  else if (groups[0].count === 2) {
    category = 1;
    tie = [groups[0].value, ...groups.slice(1).map(g => g.value).sort((a, b) => b - a)];
  }

  return { category, tie };
}

function compareArrays(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

function compareDraws(gameType, a, b) {
  if (gameType === 'poker') {
    if (a.poker.category !== b.poker.category) return a.poker.category - b.poker.category;
    return compareArrays(a.poker.tie, b.poker.tie);
  }
  if (gameType === 'lowcard') return b.value - a.value;
  return a.value - b.value;
}

function snapshot(room, viewerId) {
  const players = [...room.players.values()];
  const visibleDraws = {};

  for (const [pid, result] of Object.entries(room.draws)) {
    if (room.gameType === 'poker' && room.phase === 'exchange' && pid !== viewerId) {
      visibleDraws[pid] = { display: '🂠 🂠 🂠 🂠 🂠', detail: 'Cambiando cartas' };
    } else {
      visibleDraws[pid] = result;
    }
  }

  return {
    type: 'state',
    players: players.map(p => ({ id: p.id, name: p.name, money: p.money || 0 })),
    leaderboard: players.map(p => ({ id: p.id, name: p.name, money: p.money || 0 }))
      .sort((a, b) => b.money - a.money),
    hostId: room.hostId,
    phase: room.phase,
    round: room.round,
    gameType: room.gameType,
    draws: visibleDraws,
    exchanged: room.exchanged || {},
    score: room.score,
    winner: room.winner,
    statusText: room.phase === 'exchange'
      ? 'Todos pueden cambiar hasta tres cartas.'
      : room.phase === 'reveal'
      ? 'Ronda terminada.'
      : room.phase === 'playing'
      ? 'Esperando las jugadas.'
      : 'Esperando al anfitrión.'
  };
}

function broadcast(room) {
  for (const p of room.players.values()) send(p.ws, snapshot(room, p.id));
}

function finishRound(room) {
  if (room.phase !== 'playing') return;

  const players = [...room.players.values()];
  if (!players.length || players.some(p => !room.draws[p.id])) return;

  let best = null;
  let winners = [];

  for (const p of players) {
    const result = room.draws[p.id];

    if (best === null) {
      best = result;
      winners = [p];
      continue;
    }

    const comparison = compareDraws(room.gameType, result, best);

    if (comparison > 0) {
      best = result;
      winners = [p];
    } else if (comparison === 0) {
      winners.push(p);
    }
  }

  if (room.gameType === 'blackjack' && best && best.value < 0) winners = [];

  room.winner = winners.length === 1 ? winners[0].id : 'tie';
  if (winners.length === 1) room.score[winners[0].id] = (room.score[winners[0].id] || 0) + 1;

  room.phase = 'reveal';
  broadcast(room);
}

wss.on('connection', (ws, code, rawName) => {
  let room = rooms.get(code);

  if (!room) {
    room = {
      code,
      players: new Map(),
      hostId: null,
      phase: 'waiting',
      round: 1,
      gameType: 'cards',
      deck: [],
      draws: {},
      exchanged: {},
      score: {},
      winner: null
    };
    rooms.set(code, room);
  }

  if (room.players.size >= 8) {
    send(ws, { type: 'error', message: 'La sala está llena (máximo 8 jugadores).' });
    ws.close();
    return;
  }

  const id = randomUUID();
  const name = String(rawName).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 18) || 'Jugador';
  const player = { id, name, ws, money: 250 };

  room.players.set(id, player);
  room.score[id] = 0;

  if (!room.hostId) room.hostId = id;

  ws.id = id;
  ws.roomCode = code;

  send(ws, { type: 'welcome', id, hostId: room.hostId });
  broadcast(room);

  ws.on('message', raw => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'money') {
      const amount = Number(msg.amount);
      if (Number.isFinite(amount) && amount >= 0) {
        player.money = Math.min(amount, 1e15);
        broadcast(room);
      }
      return;
    }

    if (msg.type === 'chooseGame' && id === room.hostId && room.phase === 'waiting' && games.includes(msg.gameType)) {
      room.gameType = msg.gameType;
      broadcast(room);
      return;
    }

    if (msg.type === 'start' && id === room.hostId && room.phase === 'waiting' && room.players.size >= 1) {
      room.phase = 'playing';
      room.draws = {};
      room.exchanged = {};
      room.winner = null;
      room.deck = shuffledDeck();
      broadcast(room);
      return;
    }

    if (msg.type === 'draw' && room.phase === 'playing' && !room.draws[id]) {
      let result;

      if (room.gameType === 'dice') {
        const value = 1 + Math.floor(Math.random() * 6);
        result = { display: '🎲 ' + value, value };
      } else if (room.gameType === 'coin') {
        const value = 1 + Math.floor(Math.random() * 2);
        result = { display: value === 2 ? 'CARA' : 'CRUZ', value };
      } else {
        const count = room.gameType === 'poker' ? 5 : room.gameType === 'blackjack' ? 2 : 1;
        const cards = [];

        for (let i = 0; i < count; i++) {
          if (!room.deck.length) room.deck = shuffledDeck();
          cards.push(room.deck.pop());
        }

        const display = cards.map(c => `${c.rank}${c.suit}`).join(' · ');

        if (room.gameType === 'poker') {
          const poker = pokerRank(cards);
          const names = ['Carta alta', 'Pareja', 'Doble pareja', 'Trío', 'Escalera', 'Color', 'Full', 'Póker', 'Escalera de color'];
          result = { cards, display, value: poker.category, poker, detail: names[poker.category] };
        } else if (room.gameType === 'blackjack') {
          let value = cards.reduce((sum, c) => sum + (c.value === 14 ? 11 : c.value > 10 ? 10 : c.value), 0);
          let aces = cards.filter(c => c.value === 14).length;

          while (value > 21 && aces > 0) {
            value -= 10;
            aces--;
          }

          result = {
            cards,
            display,
            value: value > 21 ? -1 : value,
            detail: value > 21 ? 'Te pasaste' : `${value} puntos`
          };
        } else {
          const c = cards[0];
          result = { cards, display, rank: c.rank, suit: c.suit, value: c.value };
        }
      }

      room.draws[id] = result;

      if (room.gameType === 'poker') {
        if ([...room.players.keys()].every(pid => room.draws[pid])) room.phase = 'exchange';
        broadcast(room);
      } else {
        finishRound(room);
        if (room.phase === 'playing') broadcast(room);
      }
      return;
    }

    if (msg.type === 'exchange' && room.gameType === 'poker' && room.phase === 'exchange' && room.draws[id] && !room.exchanged[id]) {
      const indices = Array.isArray(msg.indices)
        ? [...new Set(msg.indices.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < 5))].slice(0, 3)
        : [];

      const hand = room.draws[id].cards;

      for (const index of indices) {
        if (!room.deck.length) room.deck = shuffledDeck();
        hand[index] = room.deck.pop();
      }

      const poker = pokerRank(hand);
      const names = ['Carta alta', 'Pareja', 'Doble pareja', 'Trío', 'Escalera', 'Color', 'Full', 'Póker', 'Escalera de color'];

      room.draws[id] = {
        cards: hand,
        display: hand.map(c => `${c.rank}${c.suit}`).join(' · '),
        value: poker.category,
        poker,
        detail: names[poker.category]
      };

      room.exchanged[id] = true;

      if ([...room.players.keys()].every(pid => room.exchanged[pid])) {
        room.phase = 'playing';
        finishRound(room);
      }

      broadcast(room);
      return;
    }

    if (msg.type === 'next' && id === room.hostId && room.phase === 'reveal') {
      room.round += 1;
      room.draws = {};
      room.exchanged = {};
      room.winner = null;
      room.phase = 'playing';
      room.deck = shuffledDeck();
      broadcast(room);
    }
  });

  ws.on('close', () => {
    room.players.delete(id);
    delete room.draws[id];
    delete room.score[id];

    if (room.hostId === id) room.hostId = room.players.keys().next().value || null;
    if (room.players.size === 0) {
      rooms.delete(code);
      return;
    }

    if (room.phase === 'playing') finishRound(room);

    if (room.phase === 'exchange' && [...room.players.keys()].every(pid => room.exchanged[pid])) {
      room.phase = 'playing';
      finishRound(room);
    }

    broadcast(room);
  });

  ws.on('error', () => {});
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
});

server.on('close', () => clearInterval(heartbeat));
server.listen(PORT, '0.0.0.0', () => console.log(`Kasino listo en el puerto ${PORT}`));
