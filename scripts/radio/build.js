/* The radio globe's stations. Gathers every open list there is, finds out which stations really play over a safe address, gives each a place, and writes small files
   the app fetches from the 'radio' branch (see .github/workflows/radio.yml):
     world.json   every place and how many stations it has (the first thing the globe needs)
     names.json   the stations' names by place, for the search box
     c/<0-f>.json stations that are not in radio-browser.info, by id (a listening party sends only the id)
     s/<n>.json   the stations themselves, a few hundred to a file (a place with more than 500 goes on in the files after its first): { "<place>": [[name, address, kinds, picture, id], ...] }
   Lists: radio-browser.info (public domain), IPRD (iprd-org), Wikidata (CC0) and extra.json here (stations found by hand; "must" ones have to play or the job says so).
   OUT=folder (default out/radio); LIMIT=n tries only n of the uncertain addresses; PREV=folder with the last published files; RB=file, the first list from a file */
/* names are looked up on Node's helper threads, four of them unless told: a few dead names then held up everybody else's (28 Dec 2026: 33 of 35,603 played). Said before anything uses them */
process.env.UV_THREADPOOL_SIZE='256';process.env.RES_OPTIONS='timeout:3 attempts:2';
const fs=require('fs'),path=require('path'),crypto=require('crypto');const OUT=process.env.OUT||'out/radio',LIMIT=+process.env.LIMIT||1e9,HERE=__dirname;
const cities=require('all-the-cities');const UA='Mozilla/5.0 (Linux; Android 15) station-list-check';
const get=async(u,type='json',ms=180000)=>{for(let i=0;;i++)try{const r=await fetch(u,{headers:{'user-agent':'station-list-check/1.0',accept:type==='csv'?'text/csv':'*/*'},signal:AbortSignal.timeout(ms)});if(!r.ok)throw Error(r.status+' '+u);return type==='json'?await r.json():await r.text()}catch(e){if(i>=3)throw e;await new Promise(r=>setTimeout(r,8000*(i+1)))}};
const bare=u=>String(u||'').trim().replace(/^https?:\/\//i,'').replace(/\/;?$/,'').toLowerCase(),nn=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim();
const SOUND=/mp3|aac|mpeg/i,SLOW=new Set(),WHY=new Map();
/* does this address send sound? the first few bytes are enough */
async function plays(u,hops=0){const ac=new AbortController(),t=setTimeout(()=>{SLOW.add(u);ac.abort()},11000);WHY.set(u,'net');try{const r=await fetch(u,{headers:{'user-agent':UA},signal:ac.signal,redirect:'follow'});WHY.set(u,r.status);if(!r.ok||!/^https:/.test(r.url))return null;const ct=(r.headers.get('content-type')||'').toLowerCase(),rd=r.body.getReader();let b=Buffer.alloc(0);while(b.length<900){const {value,done}=await rd.read();if(done)break;b=Buffer.concat([b,Buffer.from(value)])}ac.abort();
  const s=b.toString('latin1');if(/#EXTM3U/.test(s)&&/#EXT-X-/.test(s))return /RESOLUTION=/.test(s)?null:{u,h:1};
  if(/#EXTM3U|\[playlist\]/i.test(s)||/x-scpls|x-mpegurl/.test(ct)&&/https?:\/\//.test(s)){const m=s.match(/https?:\/\/[^\s"']+/);return m&&hops<2?plays(m[0].replace(/^http:/,'https:'),hops+1):null}
  if(b.length<300||/html|json|text\/plain|video/.test(ct))return null;const mp=b.slice(0,3).toString()==='ID3'||b.some((x,i)=>x===255&&(b[i+1]&0xe0)===0xe0);return /audio\/(mpeg|mp3|aac|aacp|x-aac|x-mpeg)|octet-stream/.test(ct)&&mp?{u}:null}catch(e){return null}finally{clearTimeout(t);ac.abort()}}
const pool=async(L,n,f)=>{let i=0;await Promise.all(Array.from({length:n},async()=>{while(i<L.length){const k=i++;await f(L[k],k)}}))};
const KIND=[['Pop',/\b(pop|top ?40|hits?|charts?|adult contemporary|80s|90s)\b/],['Rock',/rock|metal|indie|alternative|punk/],['Jazz & soul',/jazz|blues|soul|funk|r&b|rnb|swing/],['Classical',/classical|klassik|clasica|classique|opera|orchest/],['Dance',/dance|house|techno|electro|trance|edm|\bdj\b|lounge|chill/],['Latin',/latin|salsa|cumbia|reggaeton|bachata|merengue|vallenato|regional mexican|norte|banda|ranchera|sertanejo|samba|mpb|folklore|tango|cuarteto/],['Country & folk',/country|folk|bluegrass|americana|celtic/],['News & talk',/news|talk|noticias|sport|information|nachrichten|public radio|npr/]];
const rgn=new Intl.DisplayNames(['en'],{type:'region'}),cn=c=>{try{return rgn.of(c)}catch(e){return ''}};
(async()=>{
 const T0=Date.now(),say=(...a)=>console.log(`[${Math.round((Date.now()-T0)/1000)}s]`,...a);
 /* 1. the lists */
 let RBL;if(process.env.RB)RBL=JSON.parse(fs.readFileSync(process.env.RB));else for(const h of ['de1','fi1','at1','de2'])try{RBL=await get(`https://${h}.api.radio-browser.info/json/stations?hidebroken=true&limit=200000`);break}catch(e){say('list server',h,e.message)}
 if(!RBL||RBL.length<30000)throw Error('radio-browser gave '+(RBL&&RBL.length)+' stations; nothing is written');
 const IP=(await get('https://iprd-org.github.io/iprd/site_data/metadata/catalog.json').catch(e=>(say('IPRD:',e.message),{stations:[]}))).stations||[];
 const wq='SELECT ?sLabel ?u ?cc ?c WHERE { ?s wdt:P963 ?u . OPTIONAL{?s wdt:P17 ?k. ?k wdt:P297 ?cc} OPTIONAL{?s wdt:P159 ?loc. OPTIONAL{?loc wdt:P625 ?c}} SERVICE wikibase:label { bd:serviceParam wikibase:language "en,es,de,fr,pt,it,mul". } }';
 const WD=(await get('https://query.wikidata.org/sparql?format=json&query='+encodeURIComponent(wq),'json',60000).then(j=>j.results.bindings,e=>(say('Wikidata:',e.message),[]))).filter(w=>w.cc);
 say('radio-browser',RBL.length,'IPRD',IP.length,'Wikidata',WD.length);
 const XT=JSON.parse(fs.readFileSync(path.join(HERE,'extra.json')));
 /* 2. sure ones, and ones to try */
 const S=[],TRY=[],have=new Set();
 for(const s of RBL){const cc=String(s.countrycode||'').toUpperCase(),u=(s.url_resolved||s.url||'').trim();if(!/^[A-Z]{2}$/.test(cc)||!s.name||/H\.26|FLV/i.test(s.codec||''))continue;
  const o={n:s.name,cc,g:s.tags||'',st:s.state||'',c:+s.clickcount||0,id:s.stationuuid,f:/^https:\/\/[^\s"'<>]{4,150}$/.test(s.favicon||'')?s.favicon:'',...(s.geo_lat!=null&&s.geo_long!=null?{la:+s.geo_lat,lo:+s.geo_long}:{})};have.add(bare(u));have.add(bare(s.url));
  if(/^https:/i.test(u)&&(s.hls||SOUND.test(s.codec||''))){o.u=u;if(+s.hls)o.h=1;S.push(o)}else TRY.push([o,[u.replace(/^http:/i,'https:')]])}
 let a=0;const cid={};for(const k of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')for(const l of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'){const n=cn(k+l);if(n&&n!==k+l)cid[n.toLowerCase()]=k+l}
 const hash=(cc,u)=>`c-${cc}-${crypto.createHash('sha1').update(bare(u)).digest('hex').slice(0,10)}`;
 for(const s of IP){const cc=String(s.id||'').slice(0,2).toUpperCase(),L=(s.streams||[]).map(x=>x.url).filter(u=>/^https?:/i.test(u||'')&&!have.has(bare(u)));if(!cn(cc)||cn(cc)===cc||!L.length||!s.name)continue;for(const u of L)have.add(bare(u));a++;
  TRY.push([{n:s.name,cc,g:(s.genres||[]).concat(s.tags||[]).join(','),st:'',c:0,id:hash(cc,L[0]),f:''},L.slice(0,3).map(u=>u.replace(/^http:/i,'https:'))])}
 for(const w of WD){const u=w.u.value,cc=w.cc.value;if(have.has(bare(u))||/youtube|\/watch|\.html?$/.test(u)||!/^https?:/.test(u))continue;have.add(bare(u));const m=w.c&&/Point\(([-\d.]+) ([-\d.]+)\)/.exec(w.c.value);TRY.push([{n:w.sLabel.value,cc,g:'',st:'',c:0,id:hash(cc,u),f:'',...(m?{lo:+m[1],la:+m[2]}:{})},[u.replace(/^http:/,'https:')]])}
 for(const x of XT)TRY.unshift([{n:x.n,cc:x.cc,g:x.g||'',st:x.t||'',c:x.must?1e6:50,id:hash(x.cc,x.u[0]),f:x.f||'',la:x.la,lo:x.lo,must:x.must},x.u]);
 say('sure',S.length,'to try',TRY.length,'(IPRD new',a+')');
 /* the same sound server many times over is asked gently: the list is mixed, so one server's stations are far apart */
 const X=TRY.slice(0,XT.length).concat(TRY.slice(XT.length).map(t=>[crypto.createHash('md5').update(t[1][0]).digest('hex'),t]).sort((p,q)=>p[0]<q[0]?-1:1).map(t=>t[1])).slice(0,LIMIT+XT.length);
 let ok=0,done=0;const bad=[];const late=[],one=async([o,L],i,again)=>{let r=null;for(const u of L)if((r=await plays(u)))break;if(!r&&o.must)for(let i=0;i<3&&!r;i++){await new Promise(q=>setTimeout(q,6000));r=await plays(L[0])}
  if(++done%4000===0)say('tried',done,'play',ok,'slow',late.length);if(!r){if(!again&&!o.must&&L.some(u=>SLOW.has(u)))late.push([o,L]);if(o.must){bad.push(o.n);o.u=L[0];S.push(o)}return}ok++;o.u=r.u;if(r.h)o.h=1;S.push(o)};await pool(X,Math.min(180,X.length),one);
 /* who took too long gets a second try, with fewer at once */
 const ok1=ok;await pool(late.slice(),120,(x,i)=>one(x,i,1));say('second try',late.length,'play',ok-ok1);if(X.length>2000&&ok<X.length*.1)throw Error(`Only ${ok} of ${X.length} played: something is wrong with the trying, not with the stations`);
 say('tried',X.length,'play',ok);
 /* radio-browser's own word that a station works can be days old, or true only from where it asked (28 Dec: LV26 Radio Río Tercero never played on David's phone). Each is asked here too;
    only one that does not answer at all, twice and minutes apart, is left out. A refusal (401, 403) can mean 'only in our country', and an unusual kind of sound is still sound: those stay */
 const gone=u=>{const w=WHY.get(u);return w==='net'||w===404||w===410||w>=500},Q=S.slice(0,S.length-ok-bad.length).filter(s=>!s.must).slice(0,LIMIT).map(s=>[crypto.createHash('md5').update(s.u).digest('hex'),s]).sort((p,q)=>p[0]<q[0]?-1:1).map(t=>t[1]);
 let no=[];await pool(Q,180,async s=>{if(!await plays(s.u)&&gone(s.u))no.push(s)});say('asked again',Q.length,'silent',no.length);const n2=no;no=[];await pool(n2,100,async s=>{if(!await plays(s.u)&&gone(s.u))no.push(s)});
 const RS={};for(const s of no){const w=SLOW.has(s.u)?'slow':WHY.get(s.u);RS[w]=(RS[w]||0)+1}say('left out',no.length,JSON.stringify(RS));if(Q.length>2000&&no.length>Q.length*.3)throw Error('too many are silent: something is wrong with the asking');
 {const X2=new Set(no);for(let i=S.length;i--;)if(X2.has(S[i]))S.splice(i,1)}
 /* 3. a place for each: its position, else the town or state its listing names, else a town in its own name, else only the country */
 const KM=(a,b,c,d)=>{const r=Math.PI/180;return Math.hypot((d-b)*r*Math.cos((a+c)/2*r),(c-a)*r)*6371},G={},TW={};
 for(const c of cities){const [lo,la]=c.loc.coordinates;(G[Math.floor(la)+','+Math.floor(lo)]=G[Math.floor(la)+','+Math.floor(lo)]||[]).push([c.name,la,lo,c.population,c.country]);const w=nn(c.name),k=c.country+w;if(w.length>1&&(!TW[k]||TW[k].population<c.population))TW[k]=c}
 const near=(la,lo,km)=>{const o=[],w=Math.ceil(km/111),wl=Math.min(6,Math.ceil(km/111/Math.max(.2,Math.cos(la*Math.PI/180))));for(let i=-w;i<=w;i++)for(let j=-wl;j<=wl;j++)for(const c of G[(Math.floor(la)+i)+','+(Math.floor(lo)+j)]||[]){const k=KM(la,lo,c[1],c[2]);if(k<=km)o.push([...c,k])}return o};
 const plain=t=>nn(t).replace(/\b(state|province|region|provincia|estado|departamento|oblast|county|city|district|bundesland|prefecture|de|del|of|la region)\b/g,' ').replace(/ +/g,' ').trim(),ST={};
 for(const [cc,n,a,b] of JSON.parse(fs.readFileSync(path.join(HERE,'places.json'))))for(const x of [n,a,...String(b).split('|')]){const w=plain(x);if(w&&!ST[cc+w])ST[cc+w]=n}
 const US=Object.fromEntries('al:Alabama,ak:Alaska,az:Arizona,ar:Arkansas,ca:California,co:Colorado,ct:Connecticut,de:Delaware,fl:Florida,ga:Georgia,hi:Hawaii,id:Idaho,il:Illinois,in:Indiana,ia:Iowa,ks:Kansas,ky:Kentucky,la:Louisiana,me:Maine,md:Maryland,ma:Massachusetts,mi:Michigan,mn:Minnesota,ms:Mississippi,mo:Missouri,mt:Montana,ne:Nebraska,nv:Nevada,nh:New Hampshire,nj:New Jersey,nm:New Mexico,ny:New York,nc:North Carolina,nd:North Dakota,oh:Ohio,ok:Oklahoma,or:Oregon,pa:Pennsylvania,ri:Rhode Island,sc:South Carolina,sd:South Dakota,tn:Tennessee,tx:Texas,ut:Utah,vt:Vermont,va:Virginia,wa:Washington,wv:West Virginia,wi:Wisconsin,wy:Wyoming'.split(',').map(x=>x.split(':')));
 const words=s=>{const cc=s.cc,W=String(s.st).split(/[,;\\/()|-]/);for(const x of W){const w=nn(x);if(w&&TW[cc+w]&&TW[cc+w].population>=15000&&!ST[cc+plain(x)])return{t:TW[cc+w]}}for(const x of [s.st,...W]){const w=plain(x),v=nn(x);if(w&&ST[cc+w])return{s:ST[cc+w]};if(cc==='US'&&US[v])return{s:US[v]};if(v&&TW[cc+v])return{t:TW[cc+v]}}return{}};
 /* a town in the name ("Radio Bogotá"): only towns whose name is hardly ever heard on stations of other countries, so no Victoria and no Esperanza */
 const by={};for(const s of S){const W=nn(s.n).split(' ');for(let i=0;i<W.length;i++)for(let l=1;l<4&&i+l<=W.length;l++){const w=W.slice(i,i+l).join(' ');if(w.length>4){const o=by[w]=by[w]||{};o[s.cc]=(o[s.cc]||0)+1}}}
 const named=s=>{const W=nn(s.n).split(' ');let b=null;for(let l=3;l>0&&!b;l--)for(let i=0;i+l<=W.length;i++){const w=W.slice(i,i+l).join(' '),c=w.length>4&&TW[s.cc+w];if(!c||c.population<30000||/^\d/.test(w))continue;const o=by[w],all=Object.values(o).reduce((x,y)=>x+y,0);if(o[s.cc]/all>=.9&&all<400&&(!b||c.population>b.population))b=c}return b};
 const key=s=>s.la.toFixed(2)+','+s.lo.toFixed(2),pos=s=>s.la!=null&&s.lo!=null&&Math.abs(s.la)<=90&&Math.abs(s.lo)<=180&&!(Math.abs(s.la)<.01&&Math.abs(s.lo)<.01),cnt={};for(const s of S)if(pos(s))cnt[key(s)]=(cnt[key(s)]||0)+1;
 const P={},V={},seen=new Set(),how={pos:0,words:0,name:0,only:0};const put=(nm,s,la,lo)=>{const pk=nm?nm+'|'+s.cc:la.toFixed(1)+','+lo.toFixed(1)+'|'+s.cc,p=P[pk]=P[pk]||{n:nm,cc:s.cc,x:0,y:0,s:[]};p.x+=la;p.y+=lo;p.s.push(s)};
 S.sort((a,b)=>b.c-a.c||(a.n<b.n?-1:1));
 for(const s of S){s.n=s.n.replace(/[\s_]+/g,' ').replace(/^[^\p{L}\d]+/u,'').trim().slice(0,60);if(s.n.length<2)continue;const uk=bare(s.u),d1='u'+uk,d2='n'+s.cc+nn(s.n)+(pos(s)?key(s):s.st);if(seen.has(d1)||seen.has(d2))continue;seen.add(d1);seen.add(d2);
  const t=nn(s.g).replace(/ /g,' ')+' '+s.g.toLowerCase()+' '+nn(s.n);s.k=0;KIND.forEach(([,r],i)=>{if(r.test(t))s.k|=1<<i});if(s.h)s.k|=256;
  if(s.must){put(s.st,s,s.la,s.lo);how.pos++;continue}
  if(pos(s)&&!(cnt[key(s)]>=12&&!near(s.la,s.lo,4).some(c=>c[3]>=100000))){const c=near(s.la,s.lo,30).filter(c=>c[4]===s.cc);let nm='';if(c.length){c.sort((a,b)=>b[3]/(4+b[5])**1.6-a[3]/(4+a[5])**1.6);nm=c[0][0]}if(nm||near(s.la,s.lo,60).some(c=>c[4]===s.cc)){put(nm,s,s.la,s.lo);how.pos++;continue}}
  const w=words(s),c=w.t||named(s);if(c){how[w.t?'words':'name']++;put(c.name,s,c.loc.coordinates[1],c.loc.coordinates[0]);continue}
  how.only++;const vk=s.cc+'|'+(w.s||''),v=V[vk]=V[vk]||{n:w.s||cn(s.cc),cc:s.cc,l:w.s?1:0,s:[]};v.s.push(s)}
 /* one network may not fill the top of a list */
 const mix=L=>{const n={},a=[],z=[];for(const s of L){const k=nn(s.n).replace(/ /g,'').slice(0,5);(n[k]=(n[k]||0)+1)<=6?a.push(s):z.push(s)}return a.concat(z)};
 const PL=[...Object.values(P).map(p=>({...p,la:p.x/p.s.length,lo:p.y/p.s.length})),...Object.values(V)].filter(p=>cn(p.cc)&&cn(p.cc)!==p.cc);for(const p of PL)p.s=mix(p.s);PL.sort((a,b)=>b.s.length-a.s.length);
 /* 4. the files: a country's places go together, about 500 stations to a file; a longer list is a file of its own */
 const iso=[...new Set(PL.map(p=>p.cc))].sort(),F=[];let cur=null;for(const cc of iso)for(const p of PL.filter(p=>p.cc===cc)){const ix=PL.indexOf(p),row=s=>[s.n,s.u,s.k,s.f.length<=120?s.f:'',s.id];/* a long list: 500 to a file, one after the other */if(p.s.length>500){p.f=F.length;for(let i=0;i<p.s.length;i+=500)F.push({cc,n:500,o:{[ix]:p.s.slice(i,i+500).map(row)}});cur=null;continue}if(!cur||cur.cc!==cc&&cur.n>150||cur.n+p.s.length>500&&cur.n){cur={cc,n:0,o:{}};F.push(cur)}p.f=F.length-1;cur.n+=p.s.length;cur.o[ix]=p.s.map(row)}
 const book={};for(const p of PL)for(const s of p.s)if(s.id.startsWith('c-')){const k=s.id.slice(5,6);(book[k]=book[k]||{})[s.id]=[s.n,s.u,cn(s.cc),s.g.split(',').filter(Boolean).slice(0,3).join(', ')]}
 const total=PL.reduce((a,p)=>a+p.s.length,0),AR=PL.filter(p=>p.cc==='AR').reduce((a,p)=>a+p.s.length,0);
 fs.rmSync(OUT,{recursive:true,force:true});fs.mkdirSync(OUT+'/s',{recursive:true});const w=(f,o)=>{fs.writeFileSync(`${OUT}/${f}`,JSON.stringify(o));return fs.statSync(`${OUT}/${f}`).size>>10};
 const at=new Date().toISOString();const kc=p=>{const o=KIND.map((_,i)=>p.s.filter(s=>s.k>>i&1).length);while(o.length&&!o[o.length-1])o.pop();return o};
 const d='v/'+at.slice(0,16).replace(/\D/g,'')+'/';
 const k1=w('world.json',{v:1,at,d,n:total,kinds:KIND.map(k=>k[0]),iso,cc:iso.map(cn),p:PL.map(p=>[p.n,iso.indexOf(p.cc),p.s.length,p.f,kc(p),...(p.la!=null?[+p.la.toFixed(2),+p.lo.toFixed(2)]:[p.l])])});
 const k2=w('names.json',{at,p:PL.map(p=>p.s.map(s=>s.n).join('\n'))});F.forEach((f,i)=>w(`s/${i}.json`,{at,p:f.o}));fs.mkdirSync(OUT+'/c');for(const k in book)w(`c/${k}.json`,book[k]);
 /* the same files in a folder of their own for this list; those at the top are for 11.0, which knows no folders. The workflow adds last week's folder */
 fs.mkdirSync(`${OUT}/${d}`,{recursive:true});fs.cpSync(OUT+'/s',`${OUT}/${d}s`,{recursive:true});fs.copyFileSync(OUT+'/names.json',`${OUT}/${d}names.json`);
 say('stations',total,'places',PL.filter(p=>p.la!=null).length,'countries',iso.length,'Argentina',AR,'placed',JSON.stringify(how),'files',F.length,'world.json',k1+'KB','names.json',k2+'KB');
 const rep={at,total,argentina:AR,leftOut:RS,placed:how,tried:X.length,play:ok,mustFailed:bad};fs.writeFileSync(OUT+'/report.json',JSON.stringify(rep,null,1));
 if(bad.length)console.log('::warning title=A wanted station did not answer::'+bad.join(', '));
 /* a bad day at one of the lists must not empty the globe */
 const old=process.env.PREV&&fs.existsSync(process.env.PREV+'/world.json')?JSON.parse(fs.readFileSync(process.env.PREV+'/world.json')).n:0;if(total<Math.max(30000,old*.8))throw Error(`only ${total} stations (last time ${old}); not published`);
 process.exit(0)
})().catch(e=>{console.error(e);process.exit(1)});
