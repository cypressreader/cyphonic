const {chromium}=require('playwright');
const BG='#180609';
// concentric outlines of a thick stroke: the look of the series
const con=(d,w,c,step=8,o='')=>{let s='';for(let k=0,x=w;x>1;k++,x-=step){s+=`<path d="${d}" fill="none" stroke="${c}" stroke-opacity="1" stroke-width="${x}" ${o}/><path d="${d}" fill="none" stroke="${BG}" stroke-width="${x-(k?3.4:7)}" ${o}/>`}return s};
const R='stroke-linecap="round" stroke-linejoin="round"';
const phones=(cx,cy,r,c)=>{const a=`M${cx-r} ${cy+30} V${cy} A${r} ${r} 0 0 1 ${cx+r} ${cy} V${cy+30}`;return con(a,44,c,9,R)+con(`M${cx-r+4} ${cy+48} V${cy+112}`,72,c,9,R)+con(`M${cx+r-4} ${cy+48} V${cy+112}`,72,c,9,R)};
const wrap=(g,glow)=>`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640"><defs><radialGradient id="b"><stop offset="0" stop-color="#34101a"/><stop offset="1" stop-color="#100406"/></radialGradient><filter id="g" filterUnits="userSpaceOnUse" x="0" y="0" width="640" height="640"><feGaussianBlur stdDeviation="9"/></filter><filter id="k" filterUnits="userSpaceOnUse" x="0" y="0" width="640" height="640"><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 1.6 0 0 0 -.25"/></filter></defs><rect width="640" height="640" fill="url(#b)"/><g filter="url(#k)"><g id="a">${g}</g></g><g style="mix-blend-mode:screen" opacity=".6" filter="url(#g)">${g}</g></svg>`;
const C='#ff6f82',A='#ffb36b';
const heart='M320 470 C190 380 150 310 172 250 C196 186 286 190 320 262 C354 190 444 186 468 250 C490 310 450 380 320 470';

// a pair of headphones: slim band, big cups with an inner cushion
const hp=(cx,cy,r,c)=>{const y=cy+70,h=62;const cup=(x,t)=>`<g transform="rotate(${t} ${x} ${y+30})">`+con(`M${x} ${y} v${h}`,96,c,13,R)+`</g>`;
 return con(`M${cx-r} ${y} V${cy} A${r} ${r} 0 0 1 ${cx+r} ${cy} V${y}`,34,c,11,R)+cup(cx-r,8)+cup(cx+r,-8)};
const flip=g=>`<g transform="rotate(180 320 320)">${g}</g>`;
const opts={
 A:hp(232,262,128,C)+hp(408,322,128,A),
 B:hp(320,232,190,C)+(()=>{const g=hp(320,372,92,A);return `<g transform="translate(320 400) scale(.84) translate(-320 -372)">${g}</g>`})(),
 C:`<g transform="translate(0 -14)">`+hp(320,212,176,C)+`</g>`+[0,1,2,3,4].map(k=>{const q=[30,62,92,62,30][k],x=320+(k-2)*38;return con(`M${x} ${330-q} V${330+q}`,20,A,9,R)}).join(''),
 D:hp(222,270,120,C)+hp(430,270,120,A)};
(async()=>{const b=await chromium.launch(),p=await b.newPage({viewport:{width:640,height:640}});await p.setContent('<body style="margin:0">'+wrap(`<g transform="translate(0 12)">${opts.A}</g>`));await p.screenshot({path:'lt640.png'});await b.close();return;
await p.setContent('<body style="margin:0;background:#111;display:flex;flex-wrap:wrap">'+Object.values(opts).map(g=>wrap(g).replace(/id="(\w)"/g,'id="$1"')).join('')+Object.values(opts).map(g=>`<div style="width:640px;height:110px"><div style="zoom:.16;width:640px">${wrap(g)}</div></div>`).join(''));
await p.screenshot({path:'ltart.png'});await b.close()})();
