/* Obsidian Craft multiplayer server. No packages needed:  node server.js
   Options (environment): PORT=8080  SEED=123  CHEATS=1 (everyone may use commands)
   ADMIN_KEY=secret (players who type this key get commands)  MAX_PLAYERS=10 */
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=+process.env.PORT||8080, CHEATS=process.env.CHEATS==='1', KEY=process.env.ADMIN_KEY||'', MAX=+process.env.MAX_PLAYERS||10;
const FILE=path.join(__dirname,'server-world.json'), GAME=path.join(__dirname,'Obsidian-Craft.html');
let world={seed:+process.env.SEED||Math.floor(Math.random()*1e6),edits:{},clock:.3,weather:'clear'};
if(fs.existsSync(FILE))world=JSON.parse(fs.readFileSync(FILE,'utf8')); // a damaged file stops the server instead of being overwritten
let changed=false;world.chests=world.chests||{};
const host=()=>{for(const p of players.values())if(p.joined&&p.x!==undefined)return p;};
function save(){if(!changed)return;fs.writeFileSync(FILE+'.tmp',JSON.stringify(world));fs.renameSync(FILE+'.tmp',FILE);changed=false;}
const players=new Map();let nextId=1;
const server=http.createServer((req,res)=>{
  if(req.url.split('?')[0]!=='/'){res.writeHead(404);return res.end('Not found');}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});fs.createReadStream(GAME).pipe(res);});
function frame(data,op=1){const len=data.length;let h;if(len<126)h=Buffer.from([128|op,len]);else if(len<65536){h=Buffer.alloc(4);h[0]=128|op;h[1]=126;h.writeUInt16BE(len,2);}else{h=Buffer.alloc(10);h[0]=128|op;h[1]=127;h.writeBigUInt64BE(BigInt(len),2);}return Buffer.concat([h,data]);}
const send=(p,msg)=>{if(!p.sock.destroyed)p.sock.write(frame(Buffer.from(JSON.stringify(msg))));};
const broadcast=(msg,except)=>{for(const p of players.values())if(p!==except&&p.joined)send(p,msg);};
const num=(v,lim=1e6)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=lim;
const clean=(s,n)=>String(s??'').replace(/[\u0000-\u001f<>]/g,'').trim().slice(0,n);
function handle(p,m){
  if(!m||typeof m!=='object')return;
  if(m.t==='hello'&&!p.joined){p.joined=true;p.name=clean(m.name,16)||'Player'+p.id;p.cheats=CHEATS||(!!KEY&&m.key===KEY);
    send(p,{t:'welcome',id:p.id,seed:world.seed,edits:world.edits,chests:world.chests,clock:world.clock,weather:world.weather,cheats:p.cheats});broadcast({t:'chat',text:p.name+' joined the game'},p);return;}
  if(!p.joined)return;
  if(m.t==='pos'){if(num(m.x)&&num(m.y,500)&&num(m.z)&&num(m.yaw,1e9)&&num(m.pitch,4))Object.assign(p,{x:m.x,y:m.y,z:m.z,yaw:m.yaw,pitch:m.pitch});}
  else if(m.t==='blocks'&&Array.isArray(m.list)){const out=[];
    for(const b of m.list.slice(0,8000)){if(!Array.isArray(b))continue;const[x,y,z,v]=b;
      if(![x,y,z,v].every(Number.isInteger)||y<1||y>=80||v<0||v>120||Math.abs(x)>1e5||Math.abs(z)>1e5)continue;
      if(!p.cheats){if(p.budget<1||p.x===undefined||Math.hypot(x-p.x,y-p.y,z-p.z)>10)continue;p.budget--;}
      const k=(x>>4)+','+(z>>4),i=(y*16+(z&15))*16+(x&15);(world.edits[k]||(world.edits[k]={}))[i]=v;out.push([x,y,z,v]);}
    if(out.length){changed=true;broadcast({t:'blocks',list:out},p);}}
  else if(m.t==='mobs'&&p===host()&&Array.isArray(m.list))broadcast({t:'mobs',list:m.list.slice(0,40).filter(a=>Array.isArray(a)&&a.length===7&&typeof a[1]==='string'&&[0,2,3,4,5,6].every(i=>num(a[i])))},p);
  else if(m.t==='arrow'&&p===host()&&Array.isArray(m.a)&&m.a.length===6&&m.a.every(v=>num(v)))broadcast({t:'arrow',a:m.a},p);
  else if(m.t==='boom'&&p===host()&&Array.isArray(m.p)&&m.p.length===3&&m.p.every(v=>num(v)))broadcast({t:'boom',p:m.p},p);
  else if(m.t==='hit'&&num(m.id,1e9)&&num(m.dmg,20)&&m.dmg>0){const h=host();if(h&&h!==p)send(h,{t:'hit',id:m.id,dmg:m.dmg});}
  else if(m.t==='chest'&&typeof m.k==='string'&&/^-?\d{1,6},\d{1,2},-?\d{1,6}$/.test(m.k)&&Array.isArray(m.items)&&m.items.length===27){
    const[x,y,z]=m.k.split(',').map(Number);if(!p.cheats&&(p.x===undefined||Math.hypot(x-p.x,y-p.y,z-p.z)>10))return;
    const items=m.items.map(s=>s&&typeof s.id==='string'&&/^[a-z_]{1,24}$/.test(s.id)&&Number.isInteger(s.n)&&s.n>0&&s.n<=64?{id:s.id,n:s.n}:null);
    if(!world.chests[m.k]&&Object.keys(world.chests).length>=5000)return;world.chests[m.k]=items;changed=true;broadcast({t:'chest',k:m.k,items},p);}
  else if(m.t==='chat'){const text=clean(m.text,200);if(text&&p.talk>0){p.talk--;broadcast({t:'chat',text:p.name+': '+text});}}
  else if(m.t==='env'&&p.cheats){if(num(m.clock,1))world.clock=m.clock;if(['clear','rain','snow'].includes(m.weather))world.weather=m.weather;changed=true;broadcast({t:'env',clock:world.clock,weather:world.weather});}
}
server.on('upgrade',(req,sock)=>{
  const key=req.headers['sec-websocket-key'];if(!key||players.size>=MAX)return sock.destroy();
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');
  const p={id:nextId++,sock,joined:false,budget:30,talk:5};players.set(p.id,p);let buf=Buffer.alloc(0);
  const drop=()=>{if(!players.delete(p.id))return;sock.destroy();if(p.joined){broadcast({t:'leave',id:p.id});broadcast({t:'chat',text:p.name+' left the game'});}};
  sock.on('data',d=>{buf=Buffer.concat([buf,d]);
    while(buf.length>=2){const fin=buf[0]&128,op=buf[0]&15,masked=buf[1]&128;let len=buf[1]&127,off=2;
      if(len===126){if(buf.length<4)return;len=buf.readUInt16BE(2);off=4;}else if(len===127){if(buf.length<10)return;len=Number(buf.readBigUInt64BE(2));off=10;}
      if(!masked||!fin||len>400000)return drop();if(buf.length<off+4+len)return;
      const mask=buf.subarray(off,off+4),data=Buffer.from(buf.subarray(off+4,off+4+len));for(let i=0;i<len;i++)data[i]^=mask[i&3];buf=buf.subarray(off+4+len);
      if(op===8)return drop();if(op===9){sock.write(frame(data,10));continue;}if(op!==1)continue;
      try{handle(p,JSON.parse(data.toString()));}catch(e){console.error('Bad message from',p.name,e.message);}}});
  sock.on('close',drop);sock.on('error',drop);});
setInterval(()=>{world.clock=(world.clock+.1/600)%1;
  const list=[...players.values()].filter(p=>p.joined&&p.x!==undefined).map(p=>({id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,pitch:p.pitch}));
  broadcast({t:'players',list,clock:world.clock,host:host()?.id||0});},100);
setInterval(()=>{for(const p of players.values()){p.budget=30;p.talk=5;}},1000);
setInterval(save,10000);
/* wheat grows on the server so everyone sees the same thing (ids must match the game) */
const CROP1=27,CROP3=27+2;
setInterval(()=>{const out=[];for(const k in world.edits){const[cx,cz]=k.split(',').map(Number);for(const i in world.edits[k]){const v=world.edits[k][i];if(v>=CROP1&&v<CROP3&&Math.random()<.2){world.edits[k][i]=v+1;out.push([cx*16+i%16,i/256|0,cz*16+(i/16|0)%16,v+1]);}}}if(out.length){changed=true;broadcast({t:'blocks',list:out});}},5000);
for(const s of['SIGINT','SIGTERM'])process.on(s,()=>{changed=true;save();process.exit(0);});
server.listen(PORT,()=>{console.log('Obsidian Craft server running.');console.log('On this computer:  http://localhost:'+PORT);
  for(const list of Object.values(require('os').networkInterfaces()))for(const n of list)if(n.family==='IPv4'&&!n.internal)console.log('Friends on the same Wi-Fi:  http://'+n.address+':'+PORT);});
