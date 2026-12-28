const fs=require('fs'),tj=require('./tj/package/dist/topojson-client.js'),C=JSON.parse(fs.readFileSync('wa/package/countries-50m.json'));
fs.writeFileSync('page/borders.json',JSON.stringify(tj.mesh(C,C.objects.countries,(a,b)=>a!==b).coordinates.map(l=>l.map(([x,y])=>[+x.toFixed(2),+y.toFixed(2)]).flat())));console.log(fs.statSync('page/borders.json').size>>10,'KB')
