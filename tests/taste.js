/* The listening exam (25 Dec review): six test stations, three times each, played by the real app on saved public answers. It reports songs that do not
   fit, repeats, and how often a station plays its own artist; it never fails a build.
     TASTE=/folder/with/lab.js/and/saved/answers node tests/taste.js        (N=30 songs, CONC=3 at a time, KEEP=/folder for the full lists)
   The saved answers (about 100 MB) are other services' data, so they live outside this public repository. Without them the exam says so and stops. */
const fs=require('fs'),os=require('os'),path=require('path'),{spawnSync}=require('child_process');
const D=process.env.TASTE||'',ROOT=path.join(__dirname,'..'),N=+process.env.N||30,OUT=process.env.KEEP||fs.mkdtempSync(path.join(os.tmpdir(),'taste-'));
if(!D||!fs.existsSync(path.join(D,'lab.js'))){console.log('taste: skipped, no saved answers here (set TASTE to their folder)');process.exit(0)}
const SIX=['artist:Radiohead','artist:Miles Davis','artist:Kendrick Lamar','artist:Bad Bunny','artist:The Supremes','tag:Hip Hop|1990'];
fs.mkdirSync(OUT,{recursive:true});const jobs=path.join(OUT,'jobs.txt');fs.writeFileSync(jobs,SIX.flatMap(s=>[1,2,3].map(i=>`${s}\tSEED=${i}\tTAG=${i}`)).join('\n'));
const r=spawnSync(process.execPath,[path.join(D,'lab.js')],{env:{...process.env,WWW:path.join(ROOT,'www'),REPO:ROOT,JOBS:jobs,OUT,N:String(N),OFFLINE:'1',CONC:process.env.CONC||'3'},encoding:'utf8',maxBuffer:1e8});
const nk=s=>String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/^the /,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim(),bare=t=>nk(String(t).replace(/\s*[([][^)\]]*[)\]]/g,'').replace(/\s+-\s+.*$/,''));
const mid=L=>L.slice().sort((a,b)=>a-b)[L.length>>1];
for(const s of SIX){const R=[];for(const f of fs.readdirSync(OUT))if(f.endsWith('.json'))try{const j=JSON.parse(fs.readFileSync(path.join(OUT,f),'utf8'));if(j.spec===s&&j.songs.length)R.push(j)}catch(e){}
 if(!R.length){console.log(`${s}: nothing played`);continue}
 const star=/^artist:/.test(s)?nk(s.slice(7)):'',by=(x)=>star&&nk(x.artist).includes(star);
 const S=R.map(j=>{const L=j.songs,seen=new Set(),rep=[];for(const x of L){const k=nk(x.artist).split(' ').slice(0,2).join(' ')+'|'+bare(x.title);if(seen.has(k))rep.push(x);seen.add(k)}
  let gap=0,g=0;for(const x of L){g=by(x)?0:g+1;gap=Math.max(gap,g)}const off=L.filter(x=>!by(x)&&(x.stray||x.fit===0));
  return {n:L.length,off,rep,gap,star:L.filter(by).length,art:new Set(L.map(x=>nk(x.artist))).size,relax:L.filter(x=>x.relax).length}});
 console.log(`${s}: of ${N} songs (middle of ${S.length} runs): ${mid(S.map(x=>x.off.length))} that do not fit, ${mid(S.map(x=>x.rep.length))} repeats, ${mid(S.map(x=>x.art))} artists${star?`, theirs ${mid(S.map(x=>x.star))}, longest wait ${mid(S.map(x=>x.gap))}`:''}${S.some(x=>x.n<N)?`, STOPPED EARLY at ${Math.min(...S.map(x=>x.n))}`:''}${mid(S.map(x=>x.relax))?`, ${mid(S.map(x=>x.relax))} picked for want of better`:''}`);
 const c={};for(const x of S)for(const y of [...x.off,...x.rep])c[y.artist+' - '+y.title]=(c[y.artist+' - '+y.title]||0)+1;for(const k of Object.keys(c).filter(k=>c[k]>1||S.length<2).slice(0,6))console.log('   '+k)}
if(r.status)console.log(String(r.stderr||'').slice(-500));console.log('taste: a report only, it blocks nothing. Lists: '+OUT);
