/* harness: reuses the repo's stand-ins (read only) */
const http=require('http'),fs=require('fs'),path=require('path');const REPO='/home/user/cyphonic',WWW=REPO+'/www';
module.paths.push(REPO+'/node_modules');let chromium;try{({chromium}=require('playwright'))}catch(e){({chromium}=require(REPO+'/node_modules/playwright'))}
const mock=require(REPO+'/tests/mock'),src=fs.readFileSync(REPO+'/tests/run.js','utf8');
const cut=(a,b)=>{const i=src.indexOf(a);return src.slice(i,src.indexOf(b,i))};
const code=cut('const ytVid =','async function ytOpen');
const {ytAnswer,ytNative,ytFakeApi}=new Function(code+';return {ytAnswer,ytNative,ytFakeApi}')();
const TY={'.html':'text/html; charset=utf-8','.woff2':'font/woff2','.png':'image/png','.json':'application/json','.webp':'image/webp'};
const srv=http.createServer((q,s)=>{const p=path.join(WWW,decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/,'/index.html'));if(!fs.existsSync(p)){s.writeHead(404);return s.end()}s.writeHead(200,{'content-type':TY[path.extname(p)]||'application/octet-stream'});s.end(fs.readFileSync(p))});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
module.exports=async fn=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const BASE='http://127.0.0.1:'+srv.address().port+'/';
 const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
 const open=async(t,m)=>{const ctx=await b.newContext({viewport:{width:390,height:844},hasTouch:true,locale:'en-US',colorScheme:'dark'});await mock.install(ctx,Object.assign({audioSeconds:30},m||{}));
  await ctx.addInitScript(t=>{window.__CYTEST=t},Object.assign({fast:true,ytStall:1500},t||{}));await ctx.addInitScript(ytNative);
  await ctx.addInitScript(()=>{window.__ka=[];window.Capacitor.Plugins.CyPhonic.playing=a=>{window.__ka.push([Math.round(performance.now()),a.playing,a.title,a.pos,a.dur]);return Promise.resolve()}});
  await ctx.route(/^https:\/\/www\.youtube\.com\/iframe_api/,x=>x.fulfill({status:200,contentType:'text/javascript',body:ytFakeApi}));
  const page=await ctx.newPage();page.on('pageerror',e=>console.log('PAGE ERROR',String(e).slice(0,200)));await page.goto(BASE);
  await page.evaluate(()=>{window.__v=(id,title,len,ch)=>({videoRenderer:{videoId:id,title:{runs:[{text:title}]},lengthText:{simpleText:len},ownerText:{runs:[{text:ch}]},ownerBadges:[]}})});
  await page.evaluate(f=>{const mk=new Function('return '+f)();window.__ytAnswer=q=>{const s=window.__cy.curSt(),tr=s&&(s.queue.concat(s.now?[s.now]:[])).find(x=>q===x.a+' '+x.t)||{t:q,a:q};return mk(tr.t,tr.a)}},ytAnswer.toString().replace(/ytVid\(/g,'window.__v('));
  return {ctx,page}};
 const start=async page=>{await page.fill('#q','dreams');await page.waitForSelector('#results [data-pick]');await page.locator('#results .row[data-ty=song]').first().click();await page.waitForFunction(()=>window.__cy.au.yt&&!window.__cy.au.paused&&window.__cy.au.currentTime>.05&&window.__cy.au.duration>0,null,{timeout:8000});await page.waitForFunction(()=>{const q=window.__cy.curSt().queue[0];return q&&q.it&&(window.__cy.CACHE.get('yt',q.k)||[]).length},null,{timeout:8000}).catch(()=>console.log('no next'))};
 try{await fn({open,start,sleep,BASE})}catch(e){console.log('ERR',e.stack.slice(0,600))}await b.close();srv.close()};
