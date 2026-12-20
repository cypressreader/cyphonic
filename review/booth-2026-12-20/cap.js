const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require('playwright');
const REPO='/home/user/cyphonic',WWW=REPO+'/www',mock=require(REPO+'/tests/mock');
const OUT=path.resolve(__dirname,'../shots');
const TY={'.html':'text/html; charset=utf-8','.woff2':'font/woff2','.png':'image/png','.json':'application/json','.webp':'image/webp'};
const srv=http.createServer((q,s)=>{const p=path.join(WWW,decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/,'/index.html'));if(!p.startsWith(WWW)||!fs.existsSync(p)){s.writeHead(404);return s.end()}s.writeHead(200,{'content-type':TY[path.extname(p)]||'application/octet-stream'});s.end(fs.readFileSync(p))});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const COV=fs.readdirSync(WWW+'/covers').filter(f=>f.endsWith('.webp'));
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const BASE='http://127.0.0.1:'+srv.address().port+'/';
const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
for(const look of ['dark','light']){
 const ctx=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,locale:'en-US',colorScheme:look});
 await mock.install(ctx,{audioSeconds:60,years:true});
 await ctx.route(/^https:\/\/art\.test\//,r=>{const id=r.request().url().split('/')[3]||'0';let h=0;for(const c of id)h=(h*31+c.charCodeAt(0))>>>0;r.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'image/webp',body:fs.readFileSync(WWW+'/covers/'+COV[h%COV.length])})});
 await ctx.addInitScript(t=>{window.__CYTEST=t},{fast:true});
 const page=await ctx.newPage();page.on('pageerror',e=>console.log('PAGE ERROR',String(e).slice(0,200)));
 const shot=async n=>{await sleep(500);await page.screenshot({path:OUT+'/'+look+'-'+n+'.png'});console.log(look+'-'+n)};
 const full=async n=>{await sleep(400);await page.screenshot({path:OUT+'/'+look+'-'+n+'-full.png',fullPage:true});console.log(look+'-'+n+'-full')};
 const T=async(l,f)=>{try{await f()}catch(e){console.log('  skip '+l+': '+String(e).split('\n')[0].slice(0,160))}};
 await page.goto(BASE);await sleep(1200);
 await T('first',async()=>{await shot('390-first-open')});
 const start=async(q,name)=>{await page.goto(BASE+'#start');await page.fill('#q',q);await page.waitForSelector('#results [data-pick], #results .empty',{timeout:8000});if(q==='dreams')await shot('390-search');await page.locator('#results .row',{hasText:name}).first().click();await page.waitForFunction(n=>document.getElementById('title').textContent===n,name,{timeout:8000})};
 await T('song',async()=>{await start('dreams','Dreams');for(let i=0;i<4;i++){const t=await page.locator('#title').innerText();if(i%2===0)await page.click('#up').catch(()=>{});await page.click('#next');await page.waitForFunction(f=>{const t=document.getElementById('title').textContent;return t&&t!==f&&t!=='Tuning in…'},t,{timeout:10000}).catch(()=>{})}});
 await T('song2',async()=>{await start('let it happen','Let It Happen');await sleep(800);await page.click('#up').catch(()=>{})});
 for(const [w,h] of [[390,844],[884,904]]){
  await page.setViewportSize({width:w,height:h});
  for(const v of ['start','explore','stations','playing']){await T(v+w,async()=>{await page.goto(BASE+'#'+v);await sleep(900);await page.evaluate(()=>scrollTo(0,0));await shot(w+'-'+({start:'home',stations:'library'}[v]||v));if(v!=='playing')await full(w+'-'+({start:'home',stations:'library'}[v]||v))})}
  if(look==='dark'){
   await T('upnext'+w,async()=>{await page.goto(BASE+'#playing');await sleep(500);if(await page.locator('#npUp').isVisible()){await page.click('#npUp');await shot(w+'-upnext');await page.evaluate(()=>{try{closeSheet()}catch(e){}});await page.keyboard.press('Escape').catch(()=>{})}else{await page.evaluate(()=>scrollTo(0,9999));await shot(w+'-player-below')}});
   for(const [n,js] of [['tune',"openSheet('Tune this station',tuneSheet(),null,'tune')"],['settings',"openSheet('Settings',aboutSheet(),null,'about')"],['options',"openSheet('Options',optionsSheet(),null,'opts')"],['history',"openSheet('Listening history',histSheet(),null,'hist')"],['taste',"tOpen('');openSheet('Your taste',tasteSheet(),null,'taste')"],['sleep',"openSheet('Sleep timer',sleepSheet(),null,'sleep')"]])
    await T(n+w,async()=>{await page.goto(BASE+'#playing');await sleep(300);await page.evaluate(js);await page.waitForSelector('#sheet.show',{timeout:4000});await shot(w+'-'+n);await page.evaluate(()=>closeSheet());await sleep(250)});
   await T('station'+w,async()=>{await page.goto(BASE+'#playing');await sleep(300);await page.click('#stBtn');await sleep(500);await shot(w+'-switcher');await page.evaluate(()=>closeSheet())});
  }
 }
 await ctx.close();
}
await b.close();srv.close()})();
