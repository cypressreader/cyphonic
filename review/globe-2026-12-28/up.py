import json,re,sys,concurrent.futures as F
src=open('probe.py').read().split('H=lambda')[0];exec(src)
L=[(s['stationuuid'],'https'+s['url_resolved'][4:]) for s in A if s['url_resolved'].startswith('http:') and re.search('mp3|aac',s['codec'] or '',re.I) and not s['hls'] and not re.match(r'http://[^/]+:\d+',s['url_resolved'])]
random.shuffle(L);ok=[]
with F.ThreadPoolExecutor(64) as p:
    for (i,u),r in zip(L,p.map(lambda x:hit(x[1]),L)):
        if r=='sound':ok.append([i,u])
json.dump(ok,open('up.json','w'));print('https works',len(ok),'of',len(L))
