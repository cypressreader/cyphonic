# does a station really send sound? one short request each, first bytes only
import json,random,ssl,urllib.request,concurrent.futures as F,re,collections,sys
A=json.load(open('all.json'));random.seed(7)
def hit(u):
    try:
        r=urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'Mozilla/5.0 (Linux; Android 14)','Range':'bytes=0-4095'}),timeout=9);t=(r.headers.get('content-type') or '').lower();b=r.read(600)
        return 'sound' if ('audio' in t or 'ogg' in t or 'mpegurl' in t or b[:3]==b'ID3' or (len(b)>1 and b[0]==255 and b[1]&0xe0==0xe0)) and len(b)>50 else 'no sound '+t[:20]
    except Exception as e:return 'err '+(str(getattr(e,'code','')) or type(e).__name__)
H=lambda s:s['url_resolved'].startswith('https:');C=lambda s:bool(re.search('mp3|aac',s['codec'] or '',re.I))
hs={re.sub(r'^https?://([^/:]+).*',r'\1',s['url_resolved']) for s in A if H(s)}
G={'plays now':[s['url_resolved'] for s in A if H(s) and C(s) and not s['hls']],
'http, asked as https':['https'+s['url_resolved'][4:] for s in A if not H(s) and C(s) and not s['hls'] and not re.match(r'http://[^/]+:\d+',s['url_resolved'])],
'http with a port, as https':['https'+s['url_resolved'][4:] for s in A if not H(s) and C(s) and not s['hls'] and re.match(r'http://[^/]+:\d+',s['url_resolved'])],
'hls sound':[s['url_resolved'] for s in A if H(s) and s['hls'] and 'H.264' not in s['codec']]}
J=[(k,u) for k,v in G.items() for u in random.sample(v,min(220,len(v)))]
R=collections.defaultdict(collections.Counter)
with F.ThreadPoolExecutor(48) as p:
    for (k,u),r in zip(J,p.map(lambda j:hit(j[1]),J)):R[k][r]+=1
for k,c in R.items():print(k,'of',len(G[k]),dict(c.most_common(7)))
