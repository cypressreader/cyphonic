// the globe's icon in the style of the other covers: nested fine lines, one bright outline, a soft glow on near black
const {chromium}=require('playwright'),fs=require('fs');(async()=>{const b=await chromium.launch(),p=await b.newPage({viewport:{width:1200,height:1200}});const land=JSON.parse(fs.readFileSync('page/world.json')).land;
const out=await p.evaluate(async land=>{const N=1280,RAD=Math.PI/180,res={};
const mk=()=>{const c=document.createElement('canvas');c.width=c.height=N;return [c,c.getContext('2d')]};
const big=land.filter(r=>{let a=0;for(let i=0;i<r.length-3;i+=2)a+=(r[i]*r[i+3]-r[i+2]*r[i+1])*Math.cos(r[i+1]*RAD);return Math.abs(a)/2>60});
const smooth=r=>{let P=[];for(let i=0;i<r.length;i+=2)P.push([r[i],r[i+1]]);/* round the coast so it reads small */const o=[];for(let i=0;i<P.length;i++){let x=0,y=0,w=0;for(let k=-2;k<=2;k++){const q=P[(i+k+P.length)%P.length];if(Math.abs(q[0]-P[i][0])>25)continue;const g=[.4,.24,.06][Math.abs(k)];x+=q[0]*g;y+=q[1]*g;w+=g}o.push([x/w,y/w])}return o};
const G=big.map(smooth);
const one=(name,o)=>{const [c,x]=mk(),cx=o.cx||N/2,cy=o.cy||N/2,R=o.R||N*.36,la=o.la*RAD,lo=o.lo*RAD;
 const g=x.createRadialGradient(cx,cy,R*.1,cx,cy,N*.62);g.addColorStop(0,o.bg);g.addColorStop(1,'#030606');x.fillStyle=g;x.fillRect(0,0,N,N);
 const [L,y]=mk();y.lineJoin=y.lineCap='round';
 const pr=(l,a)=>{l=l*RAD-lo;a*=RAD;const ca=Math.cos(a),X=ca*Math.sin(l),Y=Math.cos(la)*Math.sin(a)-Math.sin(la)*ca*Math.cos(l),Z=Math.sin(la)*Math.sin(a)+Math.cos(la)*ca*Math.cos(l);return[X,Y,Z]};
 const col=o.col(y,cx,cy,R);
 /* the sea: many fine circles seen as latitude lines */
 y.strokeStyle=col;y.lineWidth=2.2;y.globalAlpha=.42;for(let a=-84;a<=84;a+=o.step||7){y.beginPath();let on=0;for(let l=-180;l<=180;l+=2){const [X,Y,Z]=pr(l+o.lo,a);if(Z<0){on=0;continue}on?y.lineTo(cx+R*X,cy-R*Y):y.moveTo(cx+R*X,cy-R*Y);on=1}y.stroke()}y.globalAlpha=1;
 const path=new Path2D();for(const r of G){let on=0,vis=0;for(const [l,a] of r)if(pr(l,a)[2]>0)vis++;if(!vis)continue;for(const [l,a] of r){let [X,Y,Z]=pr(l,a);if(Z<0){const m=Math.hypot(X,Y)||1;X/=m;Y/=m}on?path.lineTo(cx+R*X,cy-R*Y):path.moveTo(cx+R*X,cy-R*Y);on=1}path.closePath()}
 /* the land: nested outlines, like the heart and the record */
 y.save();y.beginPath();y.arc(cx,cy,R,0,7);y.clip();y.globalCompositeOperation='destination-out';y.fill(path,'evenodd');y.globalCompositeOperation='source-over';
 const [Q,q]=mk();q.lineJoin='round';q.save();q.clip(path,'evenodd');const d=o.d||15;for(let k=9;k>=1;k--){q.globalCompositeOperation='source-over';q.strokeStyle='#fff';q.lineWidth=2*k*d+3;q.stroke(path);q.globalCompositeOperation='destination-out';q.lineWidth=2*k*d-3;q.stroke(path)}q.restore();q.globalCompositeOperation='source-in';q.fillStyle=col;q.fillRect(0,0,N,N);y.globalAlpha=.8;y.drawImage(Q,0,0);y.globalAlpha=1;
 y.strokeStyle=o.edge?o.edge(y,cx,cy,R):col;y.lineWidth=6.5;y.stroke(path);y.restore();
 y.strokeStyle=o.edge?o.edge(y,cx,cy,R):col;y.lineWidth=7;y.beginPath();y.arc(cx,cy,R,0,7);y.stroke();if(o.more)o.more(y,cx,cy,R,col);
 x.globalCompositeOperation='lighter';for(const [bl,al] of [[34,.55],[12,.5]]){x.filter=`blur(${bl}px)`;x.globalAlpha=al;x.drawImage(L,0,0)}x.filter='none';x.globalAlpha=1;x.drawImage(L,0,0);
 for(const [l,a,s] of o.pts||[]){const [X,Y,Z]=pr(l,a);if(Z<.1)continue;const px=cx+R*X,py=cy-R*Y;let h=x.createRadialGradient(px,py,0,px,py,s*4.2);h.addColorStop(0,'#ffc979cc');h.addColorStop(.3,'#ffc97955');h.addColorStop(1,'#ffc97900');x.fillStyle=h;x.beginPath();x.arc(px,py,s*4.2,0,7);x.fill();x.globalCompositeOperation='source-over';x.fillStyle='#ffe0a6';x.beginPath();x.arc(px,py,s,0,7);x.fill();x.globalCompositeOperation='lighter'}
 const [F,f]=(()=>{const c=document.createElement('canvas');c.width=c.height=640;return[c,c.getContext('2d')]})();f.imageSmoothingQuality='high';f.drawImage(c,0,0,640,640);res[name]=F.toDataURL('image/webp',.9)};
const A=[[-74,40.7,17],[-99,19.4,12],[-118,34,11],[-46,-23,15],[-74,4.7,9]],E=[[2.3,48.8,17],[-3.7,40.4,11],[3.4,6.5,13],[37,-1.3,11],[28,-26,10],[37.6,55.7,9]];
const flat=k=>()=>k;
one('lights',{la:18,lo:-78,bg:'#0a2b2e',col:flat('#58d6dc'),pts:A});
one('dusk',{la:16,lo:12,bg:'#1c2226',col:(y,cx,cy,R)=>{const g=y.createLinearGradient(cx-R,cy-R*.35,cx+R,cy+R*.35);g.addColorStop(0,'#58d6dc');g.addColorStop(.44,'#58d6dc');g.addColorStop(.58,'#ff7d6e');g.addColorStop(.78,'#7a6bff');g.addColorStop(1,'#5a55d8');return g},pts:E.filter(p=>p[0]>20).concat([[31,30,12],[45,33,9]])});
one('waves',{la:18,lo:-78,R:1280*.27,step:9,d:13,bg:'#0a2b2e',col:flat('#58d6dc'),pts:A.map(([l,a,s])=>[l,a,s*.8]),more:(y,cx,cy,R)=>{y.strokeStyle='#ffc979';y.lineWidth=7;for(const k of [1.24,1.46,1.68])for(const s of [0,Math.PI]){y.beginPath();y.arc(cx,cy,R*k,s-.5,s+.5);y.stroke()}}});
one('phones',{la:16,lo:12,R:1280*.27,cy:1280*.54,step:9,d:13,bg:'#0a2b2e',col:flat('#58d6dc'),pts:E.map(([l,a,s])=>[l,a,s*.75]),more:(y,cx,cy,R)=>{y.strokeStyle='#ff8a7a';for(let k=0;k<4;k++){y.lineWidth=k===0||k===3?6:3;y.beginPath();y.arc(cx,cy,R*(1.18+k*.065),Math.PI*1.03,Math.PI*1.97);y.stroke()}for(const s of [-1,1])for(let k=0;k<5;k++){y.lineWidth=k?3:6.5;const w=R*.36-k*24,h=R*.78-k*24;if(w<6)continue;y.beginPath();y.roundRect(cx+s*R*1.28-w/2,cy+R*.16-h/2,w,h,w/2);y.stroke()}}});
return res},land);for(const k in out)fs.writeFileSync(`ic-${k}.webp`,Buffer.from(out[k].split(',')[1],'base64'));await b.close()})();
