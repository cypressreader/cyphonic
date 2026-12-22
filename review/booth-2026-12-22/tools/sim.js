// node sim.js <stationId> <seeds|> <variant>  : real app code, real public data (disk-cached), stand-in audio
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
let chromium;try{({chromium}=require('/home/user/cyphonic/node_modules/playwright'))}catch(e){({chromium}=require('playwright'))}
const REPO='/home/user/cyphonic',WWW=REPO+'/www',mock=require(REPO+'/tests/mock');
const [,,ID='S06',SEEDS='',VAR='base']=process.argv,PATCH=require('./patch.js')[VAR]||(s=>s);
const LISTF=process.env.LIST||'/tmp/claude-0/s/931458803330/scratchpad/z/S06.json';
const TY={'.html':'text/html; charset=utf-8','.woff2':'font/woff2','.png':'image/png','.json':'application/json','.webp':'image/webp'};
const srv=http.createServer((q,s)=>{const p=path.join(WWW,decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/,'/index.html'));if(!p.startsWith(WWW)||!fs.existsSync(p)){s.writeHead(404);return s.end()}let b=fs.readFileSync(p);if(p.endsWith('index.html'))b=PATCH(b.toString());s.writeHead(200,{'content-type':TY[path.extname(p)]||'application/octet-stream'});s.end(b)});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let net=0,last={};
async function real(u,o={}){const f='cache/'+crypto.createHash('md5').update(u+(o.body||'')).digest('hex');if(fs.existsSync(f))return JSON.parse(fs.readFileSync(f,'utf8'));
 const h=new URL(u).host,gap=h.includes('itunes')?3000:350,w=Math.max(0,(last[h]||0)+gap-Date.now());last[h]=Date.now()+w;if(w)await sleep(w);net++;
 for(let i=0;i<3;i++){try{const r=await fetch(u,{...o,headers:{'user-agent':'music-app-review/1.0','content-type':'application/json'}});const x={status:r.status,body:await r.text()};if(r.status===200){fs.writeFileSync(f,JSON.stringify(x));return x}if(r.status===429||r.status===403)await sleep(8000);else{console.log('HTTP',r.status,u.slice(0,200),x.body.slice(0,160));return x}}catch(e){await sleep(1500)}}return {status:503,body:'{}'}}
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const b=await chromium.launch().catch(()=>chromium.launch({executablePath:'/opt/pw-browsers/chromium'}));
 const ctx=await b.newContext({viewport:{width:390,height:844},locale:'en-US'});await mock.install(ctx,{audioSeconds:60});
 const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*'},ff=async(r,u,o)=>{if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:cors});const x=await real(u,o);return r.fulfill({status:x.status,headers:cors,contentType:'application/json',body:x.body}).catch(()=>{})};
 for(const re of [/^https:\/\/itunes\.apple\.com\//,/^https:\/\/((labs\.)?api\.listenbrainz|acousticbrainz)\.org\//])await ctx.route(re,r=>ff(r,r.request().url(),r.request().method()==='POST'?{method:'POST',body:r.request().postData()}:{}));
 await ctx.route(/cypressreader\.com\/Cyren\/api\//,r=>{const u=r.request().url(),m=u.match(/api\/dz\/(.*)$/);if(m)return ff(r,'https://api.deezer.com/'+m[1]);return r.fulfill({status:404,headers:cors,contentType:'application/json',body:'{}'})});
 await ctx.route(/cyphonic\/onair\//,r=>r.fulfill({status:200,headers:cors,contentType:'application/json',body:fs.readFileSync(LISTF)}));
 await ctx.addInitScript(()=>{window.__CYTEST={}});
 await ctx.addInitScript(s=>{if(!localStorage.getItem('cyphonic.v1'))localStorage.setItem('cyphonic.v1',s)},process.env.STORE||'{}');
 const page=await ctx.newPage();page.on('pageerror',e=>console.log('ERR',String(e).slice(0,300)));
 await page.goto('http://127.0.0.1:'+srv.address().port+'/');await sleep(1000);
 await page.evaluate(([id,s])=>{DB.tok='x';DB.on=1;if(s)window.__seeds=s.split('|');if(id.startsWith('plain:')){startStation({type:'artist',a:id.slice(6)})}else playAir(id)},[ID,SEEDS]);if(process.env.DIAL)await page.evaluate(([d,k])=>{const st=curSt();st.energy=+d;if(k)st.kw={[k]:-1}},[process.env.DIAL,process.env.KW||'']);
 if(process.env.LEARN){await sleep(1500)}
 if(SEEDS){await sleep(300);await page.evaluate(([id,s])=>{const st=curSt();st.seeds=s.split('|').map(a=>({type:'artist',a}));st.queue=[];st.now=null;delete RT[st.id];au.pause();openStation(st,true)},[ID,SEEDS])}
 for(let i=0;i<100;i++){await sleep(1000);const q=await page.evaluate(()=>{const s=curSt(),r=RT[s.id];return [r.loading,r.cands.size,s.queue.length]});if(i>12&&!q[0])break;if(i%15===0)console.log('wait',i,q.join())}
 await sleep(3000);
 const o=await page.evaluate(async()=>{const st=curSt(),rt=RT[st.id];
  const HV=/\b(metal|metalcore|hard rock|nu metal|hardcore|industrial|grunge|post grunge|rap rock|djent|deathcore)\b/i,tg=a=>(CACHE.get('atag',artistKey(a))||[]);
  const sum=[],pool=[...rt.cands.values()],C={};const hv=c=>{const T=tg(c.a),n=T.reduce((s,x)=>s+x[1],0),h=T.filter(x=>HV.test(x[0])).reduce((s,x)=>s+x[1],0);return n?h/n:null};
  for(const c of pool){C[c.src]=(C[c.src]||0)+1}
  const R=[];const save0={ai:st.ai,plays:st.plays};let n=0,hvN=0,seeds={},off={};const now=st.now;
  for(let r=0;r<25;r++){st.queue=[];st.ai=0;st.rc=0;st.plays=9;fillQueue(st,16);for(const q of st.queue){n++;const h=hv(q);if(h!=null&&h>=.34){hvN++;off[q.a+' - '+q.t+' ['+q.src+'/'+q.by+'] '+((q.it||{}).g||'no Apple kind')]=(off[q.a+' - '+q.t+' ['+q.src+'/'+q.by+'] '+((q.it||{}).g||'no Apple kind')]||0)+1}}if(r<1)R.push(st.queue.map(q=>q.a+' - '+q.t+' ['+q.src+'/'+q.by+'] '+whyText(st,q)+' | '+((q.it||{}).g||'-')+' | '+tg(q.a).slice(0,4).map(x=>x[0])))}
  const W={};for(let i=0;i<1;i++)for(const c of pool){}
  const P={};let pn=0;{const L=st.air?AIRD.st[st.air].s.map(x=>x[1]):st.seeds.map(x=>x.a);for(const k of new Set(L.map(a=>artistKey(a)))){const T=CACHE.get('atag',k);if(!T||!T.length)continue;const s=T.reduce((a,x)=>a+x[1],0);for(const [g,c] of T)P[g]=(P[g]||0)+c/s;pn++}for(const g in P)P[g]/=pn}
  const fitS={n:0,un:0,off:0,L:{}};for(let r=0;r<20;r++){st.queue=[];st.ai=0;st.rc=0;fillQueue(st,16);for(const q of st.queue){if(q.src==='air'||q.src==='own'||q.src==='seed')continue;fitS.n++;const f=tagFit(P,artistKey(q.a));if(f==null){fitS.un++;continue}if(f<.12){fitS.off++;const k=q.a+' - '+q.t+' <'+q.by+'> '+tg(q.a).slice(0,2).map(x=>x[0]);fitS.L[k]=(fitS.L[k]||0)+1}}}fitS.L=Object.entries(fitS.L).sort((a,b)=>b[1]-a[1]).slice(0,14).map(x=>x.join(' x'));fitS.top=Object.entries(P).sort((a,b)=>b[1]-a[1]).slice(0,8).map(x=>x[0]+' '+x[1].toFixed(2));fitS.known=pn;
  const why={};for(let r=0;r<10;r++){st.queue=[];st.ai=0;fillQueue(st,16);for(const q of st.queue){const w=whyText(st,q).replace(/For fans of .*/,'For fans of <song or artist>').replace(/Track \d+ of.*/,'Track N of album').replace(/^Deep cut from.*/,'Deep cut from album').replace(/You liked their .*/,'You liked their X');why[w]=(why[w]||0)+1}}
  const uniq=new Set(pool.map(c=>artistKey(c.a))),recs=pool.filter(c=>c.r);
  const cache={artists:uniq.size,withTags:[...uniq].filter(a=>(CACHE.get('atag',a)||[]).length).length,asked:[...uniq].filter(a=>CACHE.get('atag',a)!==undefined).length,recs:recs.length,pop:recs.filter(c=>CACHE.get('pop',c.r)!==undefined).length,mood:recs.filter(c=>CACHE.get('md',c.r)!==undefined).length,atagN:Object.keys(CACHE.ns('atag')).length,popN:Object.keys(CACHE.ns('pop')).length};
  const loud=pool.filter(c=>(hv(c)||0)>=.5&&sndOf(c)&&!sndOf(c).est).slice(0,25).map(c=>c.a+' - '+c.t+' energy '+sndOf(c).en),outs=pool.filter(c=>/^(The Outsider|Chop Suey!|Duality|Blind|Be Quiet and Drive)/.test(c.t)).map(c=>c.a+' '+c.t+' '+JSON.stringify(sndOf(c)));
  const learn={};{const k='System of a Down',ak=artistKey(k);const s0=JSON.stringify(st.aw||null);const u=aiDo(st,{actions:[{do:'less_artist',name:k,level:0}]});learn.tellCyren={claimsChange:!!u,before:s0,after:JSON.stringify(st.aw||null),global:(DB.artists[ak]||{}).w};
   learn.kwG=st.kw;const bw=(DB.artists[artistKey(st.now?st.now.a:'')]||{}).w||0,nm=st.now&&st.now.a;const M=skM(st)===DB.skipped;learn.skipGoesTo=M?'the whole app':'this station'}
  return {learn,fitS,why,cache,loud,outs,name:st.name,sk:st.sk,seeds:st.seeds.map(s=>s.a),g:st.g,rng:rng(st),auto:isAuto(st),pool:pool.length,noIt:pool.filter(c=>!c.it).length,noTag:pool.filter(c=>!tg(c.a).length).length,C,heavyInPool:pool.filter(c=>(hv(c)||0)>=.34).length,n,hvN,off:Object.entries(off).sort((a,b)=>b[1]-a[1]).slice(0,30),R,seedTags:st.seeds.map(s=>[s.a,tg(s.a)]),
   probe:['System of a Down','A Perfect Circle','Tool','Korn','Nine Inch Nails','Slipknot'].map(a=>[a,tg(a),pool.filter(c=>artistKey(c.a)===artistKey(a)).map(c=>c.t+'/'+c.src+'/'+c.by+'/'+c.rank+'/'+((c.it||{}).g||'-'))])}});
 console.log(JSON.stringify(o,null,1));console.log('network calls',net);await b.close();srv.close()})();
