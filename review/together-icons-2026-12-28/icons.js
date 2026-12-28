const {chromium}=require('playwright'),fs=require('fs');
const BG='#1a070c',C='#ff6f82',A='#ffb36b',R='stroke-linecap="round" stroke-linejoin="round"',B='stroke-linecap="butt" stroke-linejoin="round"';
// a thick line drawn as concentric outlines, and what is under it hidden: the look of the series
const con=(d,w,c,step=11,o=R)=>{let s='';for(let k=0,x=w;x>3;k++,x-=step)s+=`<path d="${d}" fill="none" stroke="${c}" stroke-width="${x}" ${o}/><path d="${d}" fill="none" stroke="${BG}" stroke-width="${x-(k?3.6:7.5)}" ${o}/>`;return s};
const cir=(x,y,r,c,step=11,to=8)=>{let s=`<circle cx="${x}" cy="${y}" r="${r}" fill="${BG}"/>`;for(let k=0,q=r;q>to;k++,q-=step)s+=`<circle cx="${x}" cy="${y}" r="${q}" fill="none" stroke="${c}" stroke-width="${k?1.9:4}"/>`;return s};
const g=(t,x)=>`<g transform="${t}">${x}</g>`;
const cup=(x,y,t,c,w=96,h=62)=>g(`rotate(${t} ${x} ${y+h/2})`,con(`M${x} ${y} v${h}`,w,c,13));
const band=(cx,cy,r,c,y=cy+70)=>con(`M${cx-r} ${y} V${cy} A${r} ${r} 0 0 1 ${cx+r} ${cy} V${y}`,34,c);
const hp=(cx,cy,r,c)=>band(cx,cy,r,c)+cup(cx-r,cy+70,8,c)+cup(cx+r,cy+70,-8,c);
// one half of a heart: a band whose long side runs down to the point
const half=(c)=>con('M320 250 C300 160 190 128 134 196 C84 258 118 330 236 446',36,c)+g('rotate(-14 312 262)',con('M310 246 v34',0.1,c));
const O={
now:g('translate(0 12)',hp(232,262,128,C)+hp(408,322,128,A)),
// one pair for two: half each, with the sound between
share:(()=>{const h=(c,id,x)=>`<clipPath id="${id}"><rect x="${x}" width="320" height="640"/></clipPath><g clip-path="url(#${id})">${band(320,270,190,c)}</g>`;
 return h(C,'s1',0)+h(A,'s2',320)+cup(130,340,8,C,104,76)+cup(510,340,-8,A,104,76)+[-2,-1,0,1,2].map(k=>{const q=[34,74,112,74,34][k+2];return k?con(`M${320+k*46} ${372-q} V${372+q}`,26,k<0?C:A,9):`<g>${con(`M320 ${372-q} V${372+q}`,26,'#ff9177',9)}</g>`}).join('')})(),
// far apart, one song: two places and the sound between them
pins:(()=>{const pin=(x,y,k,c)=>g(`translate(${x} ${y}) scale(${k})`,(()=>{const d='M0 170 C-40 100 -104 60 -104 -10 A104 104 0 0 1 104 -10 C104 60 40 100 0 170 Z';let s=`<path d="${d}" fill="${BG}" stroke="${c}" stroke-width="5"/>`;for(const q of [.88,.76,.64])s+=`<path transform="translate(0 -10) scale(${q}) translate(0 10)" d="${d}" fill="none" stroke="${c}" stroke-width="${2.2/q}"/>`;return s+cir(0,-10,44,c,11,8)})());
 let w='';for(let k=0;k<5;k++)w+=`<path d="M172 ${500+k*3} C 250 ${600-k*26} 390 ${560-k*26} 468 ${402+k*3}" fill="none" stroke="url(#ca)" stroke-width="${k%4?2.2:4}"/>`;return w+pin(172,316,1,C)+pin(468,218,1,A)})(),
buds:(()=>{const bud=(x,t,f,c)=>g(`translate(${x} 0) rotate(${t} 0 320) scale(${f} 1)`,con('M34 232 V486',62,c,11)+g('rotate(-24 0 214)',(()=>{let s='';for(let k=0,q=1;q>.14;k++,q-=.15)s+=`<ellipse cx="0" cy="214" rx="${92*q}" ry="${78*q}" fill="${k?'none':BG}" stroke="${c}" stroke-width="${k?2.1:4.5}"/>`;return s})()));return bud(190,-7,1,C)+bud(450,7,-1,A)})(),
notes:(()=>{const n=(x,y,c)=>g(`rotate(-20 ${x} ${y})`,(()=>{let s='';for(let k=0,q=1;q>.12;k++,q-=.19)s+=`<ellipse cx="${x}" cy="${y}" rx="${78*q}" ry="${58*q}" fill="${k?'none':BG}" stroke="${c}" stroke-width="${k?2:4}"/>`;return s})());
 return con('M250 452 V178',30,C,10)+con('M494 398 V124',30,A,10)+`<clipPath id="n1"><rect width="372" height="640"/></clipPath><clipPath id="n2"><rect x="372" width="268" height="640"/></clipPath><g clip-path="url(#n1)">${con('M250 178 L494 124',60,C)}</g><g clip-path="url(#n2)">${con('M250 178 L494 124',60,A)}</g>`+n(188,462,C)+n(432,408,A)})(),
disc:(()=>{const arm=(c)=>con('M556 92 L548 250 L448 344',24,c,8)+cir(556,92,44,c,11,8)+g('rotate(48 440 352)',con('M440 334 v30',40,c,10));
 return cir(320,320,206,'#ff94a2',13,86)+cir(320,320,66,C,14,8)+arm(C)+g('rotate(180 320 320)',arm(A))})(),
people:(()=>{const p=(x,y,k,c)=>g(`translate(${x} ${y}) scale(${k})`,(()=>{const body='M-150 250 C-150 120 -80 92 0 92 C80 92 150 120 150 250 Z';let s=`<path d="${body}" fill="${BG}" stroke="${c}" stroke-width="4.5"/>`;for(let q=.86;q>.15;q-=.14)s+=`<path transform="translate(0 250) scale(${q}) translate(0 -250)" d="${body}" fill="none" stroke="${c}" stroke-width="${2/q}"/>`;
 return s+cir(0,-20,86,c,13,10)+con('M-98 -20 A98 98 0 0 1 98 -20',22,c,8)+con('M-100 -14 v26',46,c,11)+con('M100 -14 v26',46,c,11)})());return p(222,282,.98,C)+p(424,318,.98,A)})(),
phones:(()=>{const ph=(x,c,t)=>{const r=(k)=>`<rect x="${x+k}" y="${130+k}" width="${170-2*k}" height="${380-2*k}" rx="${34-k*.7}" fill="${k?'none':BG}" stroke="${c}" stroke-width="${k?2:4.5}"/>`;return g(`rotate(${t} ${x+85} 320)`,[0,11,21,30].map(r).join(''))};
 let w='';const f=(a)=>{let d='';for(let x=70;x<=570;x+=6){const e=Math.sin((x-70)/500*Math.PI);d+=(d?'L':'M')+x+' '+(320+Math.sin((x-70)/500*Math.PI*5)*a*e).toFixed(1)}return d};
 w=`<path d="${f(110)}" fill="none" stroke="${BG}" stroke-width="40"/>`;for(let a=110;a>=-110;a-=22)w+=`<path d="${f(a)}" fill="none" stroke="url(#ca)" stroke-width="${Math.abs(a)===110?4.5:2.2}"/>`;return ph(70,C,-6)+ph(400,A,6)+w})(),
// two halves: each pair of headphones is one side of the heart
half:(()=>{const h=c=>con('M296 238 C278 150 178 118 124 184 C74 248 104 326 226 440',36,c)+g('rotate(-10 294 250)',con('M294 232 v44',74,c,12))+g('rotate(-46 252 462)',con('M252 436 v52',88,c,13));return g('translate(-6 12)',h(C))+g('translate(646 12) scale(-1 1)',h(A))})(),
// woven: two whole pairs, leaning in and crossing
weave:(()=>{const r=92,h=(c)=>band(0,0,r,c,112)+cup(-r,108,0,c,80,54)+cup(r,108,0,c,80,54);const L=x=>g('translate(230 236) rotate(-43)',x),Q=x=>g('translate(410 236) rotate(43)',x);return g('translate(320 320) scale(1.2) translate(-320 -298)',L(h(C))+Q(h(A)))})()};
const wrap=(x,n)=>`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640"><defs><linearGradient id="ca" gradientUnits="userSpaceOnUse" x1="70" x2="570" y1="0" y2="0"><stop offset=".3" stop-color="${C}"/><stop offset=".7" stop-color="${A}"/></linearGradient><radialGradient id="b"><stop offset="0" stop-color="#34101a"/><stop offset="1" stop-color="#100406"/></radialGradient><filter id="g" filterUnits="userSpaceOnUse" x="0" y="0" width="640" height="640"><feGaussianBlur stdDeviation="9"/></filter></defs><rect width="640" height="640" fill="url(#b)"/><g>${x}</g><g style="mix-blend-mode:screen" opacity=".6" filter="url(#g)">${x}</g></svg>`;
(async()=>{fs.mkdirSync('icons',{recursive:true});const b=await chromium.launch(),p=await b.newPage({viewport:{width:640,height:640}});
for(const [k,x] of Object.entries(O)){await p.setContent('<body style="margin:0">'+wrap(x));await p.screenshot({path:`icons/${k}.png`})}await b.close()})();
