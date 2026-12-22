// measured contrast of player text over chosen covers. args: look width css-file
const http=require('http'),fs=require('fs'),path=require('path');
const RQ=require('module').createRequire('/home/user/cyphonic/tests/run.js');
const {chromium}=RQ('playwright');
const WWW='/home/user/cyphonic/www',mock=RQ('./mock');
const [look,W,css]=[process.argv[2]||'dark',+(process.argv[3]||390),process.argv[4]];
const TY={'.html':'text/html; charset=utf-8','.woff2':'font/woff2','.png':'image/png','.json':'application/json','.webp':'image/webp'};
const srv=http.createServer((q,s)=>{const p=path.join(WWW,decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/,'/index.html'));if(!p.startsWith(WWW)||!fs.existsSync(p)){s.writeHead(404);return s.end()}s.writeHead(200,{'content-type':TY[path.extname(p)]||'application/octet-stream'});s.end(fs.readFileSync(p))});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const svg=f=>`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">${f}</svg>`;
const R=(c)=>`<rect width="600" height="600" fill="${c}"/>`;
const COV={white:R('#fbfaf8')+'<circle cx="300" cy="300" r="60" fill="#222"/>',yellow:R('#f4c81e'),gray:R('#9a9a9a'),cream:R('#f3e7d8')+'<rect y="330" width="600" height="90" fill="#f0b41c"/>',pink:R('#f59ac0'),red:R('#b3202a'),dark:R('#14161c')+'<circle cx="300" cy="300" r="90" fill="#2a4a80"/>',real:'REAL'};
const real=()=>fs.readFileSync(path.join(__dirname,'banana.jpg'));
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const BASE='http://127.0.0.1:'+srv.address().port+'/';
const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
const ctx=await b.newContext({viewport:{width:W,height:W>600?904:844},deviceScaleFactor:1,hasTouch:true,locale:'en-US',colorScheme:look,reducedMotion:'reduce'});
await mock.install(ctx,{audioSeconds:60,years:true});let cur='white';
await ctx.route(/^https:\/\/art\.test\//,r=>r.fulfill(COV[cur]==='REAL'?{status:200,headers:{'access-control-allow-origin':'*'},contentType:'image/jpeg',body:real()}:{status:200,headers:{'access-control-allow-origin':'*'},contentType:'image/svg+xml',body:svg(COV[cur])}));
await ctx.addInitScript(t=>{window.__CYTEST=t},{fast:true});
const page=await ctx.newPage();
await page.goto(BASE+'#start');await page.fill('#q','dreams');await page.waitForSelector('#results [data-pick]');await page.locator('#results .row',{hasText:'Dreams'}).first().click();await page.waitForFunction(()=>document.getElementById('title').textContent==='Dreams');
if(css)await page.addStyleTag({content:fs.readFileSync(css,'utf8')});
await page.goto(BASE+'#playing');await sleep(500);
const out={};
for(cur of Object.keys(COV)){
 const body=COV[cur]==='REAL'?'data:image/jpeg;base64,'+real().toString('base64'):'data:image/svg+xml;base64,'+Buffer.from(svg(COV[cur])).toString('base64');
 await page.evaluate(async u=>{TINT.k='';document.getElementById('blur').style.backgroundImage=`url("${u}")`;const i=document.querySelector('#art img');if(i)i.src=u;artTint(u)},body);
 if(W>600){await page.evaluate(()=>{const t=document.getElementById('tabLy');t&&t.click();let l=document.querySelector('#pLy .lyrics');if(!l){const p=document.getElementById('pLy');p.innerHTML='<div class="lyrics"></div>';l=p.firstChild}l.innerHTML='<p class="on">Help me if you can</p>'+'<p>It is just that this is not the way</p>'.repeat(9)})}
 await page.evaluate(async([u,fx])=>{if(!fx)return;const i=new Image();i.src=u;await i.decode();const c=document.createElement('canvas');c.width=c.height=12;const x=c.getContext('2d');x.drawImage(i,0,0,12,12);const d=x.getImageData(0,0,12,12).data,g=[];for(let k=0;k<d.length;k+=4)g.push(Math.sqrt(.2126*d[k]**2+.7152*d[k+1]**2+.0722*d[k+2]**2)/255);g.sort((a,b)=>a-b);const m=Math.max(g[108],.5);const v=Math.min(.68,Math.max(.1,1-.35/m));document.documentElement.classList.add('x1');document.documentElement.style.setProperty('--vd',v.toFixed(2));window.__vd=v},[body,!!css]);
 await sleep(1700);
 await page.screenshot({path:`p-${look}-${W}-${cur}${css?'-fix':''}.png`});
 const els=await page.evaluate(()=>{const o=[];const w=document.createTreeWalker(document.querySelector('#v-playing'),4);const cv=document.createElement('canvas').getContext('2d',{willReadFrequently:true});const cc=c=>{cv.clearRect(0,0,1,1);cv.fillStyle=c;cv.fillRect(0,0,1,1);const d=cv.getImageData(0,0,1,1).data;return [d[0],d[1],d[2],d[3]/255]};let n;while(n=w.nextNode()){const t=n.textContent.trim();if(!t)continue;const p=n.parentElement;if(!p.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;const r=document.createRange();r.selectNodeContents(n);const b=r.getBoundingClientRect();if(p.closest('.vh')||p.closest('[disabled]'))continue;if(b.width<4||b.height<4||b.top<0||b.bottom>innerHeight||b.right>innerWidth)continue;let op=1;for(let e=p;e;e=e.parentElement)op*=+getComputedStyle(e).opacity;const s=getComputedStyle(p);const f=cc(s.color);f[3]*=op;o.push({t:t.slice(0,32),x:b.x,y:b.y,w:b.width,h:b.height,f,fs:parseFloat(s.fontSize),fw:s.fontWeight,id:p.id||p.className||p.parentElement.id||p.tagName})}return o});
 await page.addStyleTag({content:'#v-playing *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}#v-playing svg{visibility:hidden!important}'}).then(h=>page.__h=h);
 await sleep(500);
 await page.screenshot({path:'bg.png'});
 await page.evaluate(h=>h.remove(),page.__h);
 const u='data:image/png;base64,'+fs.readFileSync('bg.png').toString('base64');
 const res=await page.evaluate(async([u,els])=>{const i=new Image();i.src=u;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);const lin=v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4},Y=(r,g,b)=>.2126*lin(r)+.7152*lin(g)+.0722*lin(b);return els.map(e=>{const d=x.getImageData(e.x,e.y,Math.max(1,e.w),Math.max(1,e.h)).data;const cr=[];for(let k=0;k<d.length;k+=4){const B=[d[k],d[k+1],d[k+2]],F=B.map((v,j)=>v*(1-e.f[3])+e.f[j]*e.f[3]);const a=Y(...F),b=Y(...B);cr.push((Math.max(a,b)+.05)/(Math.min(a,b)+.05))}cr.sort((a,b)=>a-b);return {t:e.t,id:e.id,fs:e.fs,fw:e.fw,mid:+cr[cr.length>>1].toFixed(2),low:+cr[Math.floor(cr.length*.05)].toFixed(2)}})},[u,els]);
 const sb=await page.evaluate(async u=>{const i=new Image();i.src=u;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);const d=x.getImageData(0,0,i.width,30).data;const lin=v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4};let m=0,s=0;for(let k=0;k<d.length;k+=4){const y=.2126*lin(d[k])+.7152*lin(d[k+1])+.0722*lin(d[k+2]);m=Math.max(m,y);s+=y}return {whiteOnMean:+(1.05/(s/(d.length/4)+.05)).toFixed(2),whiteOnBrightest:+(1.05/(m+.05)).toFixed(2)}},u);
 out[cur]=res;
 const cls=await page.evaluate(()=>document.documentElement.className);
 const fail=res.filter(e=>e.mid<((e.fs>=24||(e.fs>=18.6&&+e.fw>=700))?3:4.5));
 console.log(`== ${look} ${W} ${cur} [${cls}] statusbar ${JSON.stringify(sb)} text ${res.length} fail ${fail.length} min ${Math.min(...res.map(e=>e.mid))}`);
 if(process.env.V)for(const e of res.slice(0,30))console.log('  ',e.mid,e.low,e.fs,e.fw,e.id,'|',e.t);
}
await b.close();srv.close()})().catch(e=>{console.error(e);process.exit(1)});
