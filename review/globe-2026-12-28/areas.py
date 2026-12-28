# Natural Earth shapefiles in ne/ (public domain) -> page/names.json, states.json, cities.json, shore.json
import struct,json,math,os,sys
def dbf(f,want):
    b=open(f,'rb').read();n,h,r=struct.unpack('<IHH',b[4:12]);F={};i=32;o=1
    while b[i]!=13:
        k=b[i:i+11].split(b'\0')[0].decode().lower();F[k]=(o,b[i+16]);o+=b[i+16];i+=32
    return [{k:b[h+j*r+F[k][0]:h+j*r+F[k][0]+F[k][1]].decode('utf8','replace').strip('\0 ') for k in want} for j in range(n)]
def shp(f):
    b=open(f,'rb').read();p=100;R=[]
    while p<len(b):
        l=struct.unpack('>i',b[p+4:p+8])[0]*2;c=b[p+8:p+8+l];p+=8+l
        if struct.unpack('<i',c[:4])[0]==0:R.append([]);continue
        a,n=struct.unpack('<ii',c[36:44]);s=list(struct.unpack(f'<{a}i',c[44:44+4*a]))+[n];q=struct.unpack(f'<{2*n}d',c[44+4*a:44+4*a+16*n]);R.append([[(q[2*i],q[2*i+1]) for i in range(s[k],s[k+1])] for k in range(a)])
    return R
def dp(p,e):
    if len(p)<3:return p
    keep=[False]*len(p);keep[0]=keep[-1]=True;st=[(0,len(p)-1)]
    while st:
        a,b=st.pop();m=0;j=0;cs=math.cos(math.radians(p[a][1]));ax,ay=p[a];dx=(p[b][0]-ax)*cs;dy=p[b][1]-ay;l=math.hypot(dx,dy)
        for i in range(a+1,b):
            x=(p[i][0]-ax)*cs;y=p[i][1]-ay;d=math.hypot(x,y) if l<1e-9 else abs(dy*x-dx*y)/l
            if d>m:m=d;j=i
        if m>e:keep[j]=True;st+=[(a,j),(j,b)]
    return [q for q,k in zip(p,keep) if k]
def enc(p): # whole numbers, each point as the step from the one before
    o=[];x=y=0
    for a,b in p:
        a=round(a*1000);b=round(b*1000);o+=[a-x,b-y];x=a;y=b
    return o
D='ne/ne_10m_';f=lambda s:(f'{D}{s}/ne_10m_{s}.shp',f'{D}{s}/ne_10m_{s}.dbf');num=lambda s,d=0:float(s) if s.replace('.','').replace('-','').isdigit() else d
def save(n,o):json.dump(o,open(f'page/{n}.json','w'),separators=(',',':'),ensure_ascii=False);print(n,os.path.getsize(f'page/{n}.json')>>10,'KB')
a,b=f('admin_1_states_provinces_lines');S={}
for g,r in zip(shp(a),dbf(b,['min_zoom'])):
    k=str(math.ceil(min(9,num(r['min_zoom'],7))));
    for l in g:
        q=dp(l,.008);S.setdefault(k,[]).append(enc(q))
save('states',S);print({k:len(v) for k,v in S.items()})
a,b=f('urban_areas');C=[]
for g,r in zip(shp(a),dbf(b,['area_sqkm'])):
    if num(r['area_sqkm'])>=12 and g:
        q=dp(g[0][:len(g[0])//2+1],.006)[:-1]+dp(g[0][len(g[0])//2:],.006)
        if len(q)>4:C.append(enc(q))
save('cities',C);print(len(C),sum(map(len,C))//2)
save('shore',{'c':[enc(q) for g in shp(f('coastline')[0]) for l in g for q in [dp(l,.008)] if len(q)>3],'b':[enc(dp(l,.008)) for g in shp(f('admin_0_boundary_lines_land')[0]) for l in g]})
N=[];AL=[]
for r in dbf('ne/ne_50m_admin_0_countries/ne_50m_admin_0_countries.dbf',['name','min_label','label_x','label_y','labelrank','iso_a2_eh']):N.append([r['name'],0,round(num(r['label_y']),2),round(num(r['label_x']),2),num(r['min_label'],5),r['iso_a2_eh']])
for r in dbf(f('admin_1_states_provinces')[1],['name','name_en','name_alt','min_label','latitude','longitude','adm0_a3','iso_a2']):
    n=r['name_en'] or r['name'];m=num(r['min_label'],9)
    if n: AL.append([r['iso_a2'],n,r['name'],r['name_alt']])
    if n and m<=11 and num(r['latitude'],99)!=99:N.append([n,1,round(num(r['latitude']),2),round(num(r['longitude']),2),min(m,8.8),r['iso_a2']])
json.dump(AL,open('admin.json','w'));N.sort(key=lambda r:(r[4],r[1]));save('names',N);print(len(N),N[:3],[x for x in N if x[1]][:3])
save('land',[enc(q) for g in shp(f('land')[0]) for l in g for q in [dp(l[:len(l)//2+1],.008)[:-1]+dp(l[len(l)//2:],.008)] if len(q)>4])
