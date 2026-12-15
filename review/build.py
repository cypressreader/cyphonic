import json, base64, html, io, os, re
from PIL import Image
R = '/tmp/claude-0/s/441600044224/scratchpad/review/'
E = html.escape
# tab key, tab label, heading, one-line lead, json file, screenshot(s) [(file, crop height)]
TABS = [
 ('settings', 'Settings', 'Settings that feel like a short list', 'Today it is one long scroll of switches and paragraphs.', 'out-settings.json', [('light/tour-settings.png', 1500), ('light/tour-station.png', 1500)]),
 ('taste', 'Your taste', 'Thumbs lists that stay tidy', 'They get more cluttered the more you use the app.', 'out-taste.json', [('dark/tour-taste.png', 844), ('dark/tour-liked.png', 844)]),
 ('discovery', 'Discovery', 'New ways to find music', 'Ideas that fit free forever: no keys, no accounts.', 'out-discovery.json', [('dark/main-start-390-full.png', 1500)]),
 ('flow', 'Getting around', 'Things you did not ask about', 'How the app is laid out and what is missing.', 'out-product.json', [('dark/main-stations-390-full.png', 1500), ('dark/main-car-390.png', 844)]),
 ('look', 'Look', 'Type, spacing and color', 'Mostly the Fold screen and consistency.', 'out-visual.json', [('light/main-start-884.png', 904), ('light/main-playing-884.png', 904)]),
 ('words', 'Wording', 'Fewer and plainer words', 'Including what a brand-new person sees.', 'out-copy.json', [('copy/first-390.png', 844), ('copy/first-lib-390.png', 844)]),
 ('access', 'Ease of use', 'Large text, touch and screen readers', 'Checked against the real app.', 'out-a11y.json', []),
 ('engine', 'Under the hood', 'Keeping your music and data safe', 'Reliability, battery and privacy.', 'out-eng.json', []),
]
SKIP = set(json.load(open(R + 'skip.json'))) if os.path.exists(R + 'skip.json') else set()
def img(path, ch):
    p = R + path
    if not os.path.exists(p): return ''
    im = Image.open(p).convert('RGB'); im = im.crop((0, 0, im.width, min(im.height, ch)))
    w = 390 if im.width <= 400 else 720
    im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    b = io.BytesIO(); im.save(b, 'JPEG', quality=62, optimize=True)
    cls = 'shot wide' if w > 400 else 'shot'
    return f'<img class="{cls}" alt="How this looks today" src="data:image/jpeg;base64,{base64.b64encode(b.getvalue()).decode()}">'

PRON=[(r"Tell David when full songs stop working","Say when full songs stop working"),(r"David's","your"),(r"\bDavid (taps|loves|skips)\b",lambda m:"you "+m.group(1)[:-1]),(r"\bDavid does\b","you do"),(r"\bDavid has\b","you have"),(r"\bDavid\b","you"),
 (r"\b([Hh])e has\b",lambda m:("Y" if m.group(1)=="H" else "y")+"ou have"),(r"\b([Hh])e is\b",lambda m:("Y" if m.group(1)=="H" else "y")+"ou are"),
 (r"\bhe (usually |already |actually )?(plays|loves|dislikes|switches|scrolls|recognizes|opens|uses)\b",lambda m:"you "+(m.group(1) or "")+{"plays":"play","loves":"love","dislikes":"dislike","switches":"switch","scrolls":"scroll","recognizes":"recognize","opens":"open","uses":"use"}[m.group(2)]),
 (r"\bHe\b","You"),(r"\bhe\b","you"),(r"\bhis\b","your"),(r"\bHis\b","Your"),(r"\bhim\b","you"),(r"A heavy user with hundreds of thumbs up has","After hundreds of thumbs up there are"),(r"a listener never gets","you never get"),(r"For someone months in, rediscovering your","Months in, rediscovering your")]
def fix(o):
    if isinstance(o,str):
        for a,b in PRON:o=re.sub(a,b,o)
        return o[:1].upper()+o[1:] if o[:3]=="you" else o
    if isinstance(o,list):return [fix(x) for x in o]
    if isinstance(o,dict):return {k:fix(v) for k,v in o.items()}
    return o
IMP = {'H': 'Big difference', 'M': 'Good to have', 'L': 'Small polish'}
EFF = {'S': 'Quick', 'M': 'A day or so', 'L': 'A bigger job'}
secs, nav, ids, total = [], [], [], 0
for k, label, h, lead, f, shots in TABS:
    if not os.path.exists(R + f): continue
    recs = fix(json.load(open(R + f))); cards = []
    for i, r in enumerate(recs):
        rid = f'{k}-{i+1}'
        if rid in SKIP: continue
        ids.append(rid); total += 1
        cards.append(f'''<article class="rec" id="r-{rid}" data-id="{rid}" data-t="{E(r['title'], True)}">
<div class="tags"><span class="tag i{r['impact']}">{IMP.get(r['impact'], '')}</span><span class="tag">{EFF.get(r['effort'], '')}</span><span class="area">{E(r['area'])}</span></div>
<h2>{E(r['title'])}</h2>
<p class="lab">Today</p><p>{E(r['problem'])}</p>
<p class="lab">The idea</p><p class="idea">{E(r['idea'])}</p>
<p class="why">{E(r['why'])}</p>
<div class="pick" role="radiogroup" aria-label="Your answer for: {E(r['title'], True)}">
<button role="radio" aria-checked="false" data-c="yes">Accept</button><button role="radio" aria-checked="false" data-c="change">Accept with changes</button><button role="radio" aria-checked="false" data-c="no">Deny</button></div>
<label class="note" hidden>What should change?<textarea rows="3" placeholder="Type what you would do differently"></textarea></label>
</article>''')
    pics = ''.join(img(p, c) for p, c in shots)
    nav.append((k, label, len(cards)))
    secs.append(f'<section class="view" id="v-{k}" hidden><h1>{E(h)}</h1><p class="sub">{E(lead)}</p>' + (f'<details class="today"><summary>See how it looks today</summary><div class="shots">{pics}</div></details>' if pics else '') + ''.join(cards) + '<a class="next" href="#NEXT">NEXTLABEL</a></section>')
keys = [k for k, _, _ in nav] + ['answers']
for i, s in enumerate(secs):
    nk = keys[i + 1]; nl = 'Next: ' + (nav[i + 1][1] if i + 1 < len(nav) else 'My answers')
    secs[i] = s.replace('#NEXT', '#' + nk).replace('NEXTLABEL', nl)
navh = ''.join(f'<a href="#{k}">{E(l)} <i data-n="{k}">{n}</i></a>' for k, l, n in nav) + '<a href="#answers">My answers</a>'
ans = '''<section class="view" id="v-answers" hidden><h1>My answers</h1><p class="sub" id="tally"></p>
<p id="saveNote" class="fine">Your answers save as you tap.</p>
<div id="sum"></div>
<button class="next" id="copy" type="button">Copy my answers</button><p class="fine" id="copied" role="status"></p>
<p class="fine">When you are done, tell Claude &ldquo;I answered&rdquo; (or paste the copied answers) and the accepted ones get built.</p></section>'''
page = '''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cyren review: recommendations</title>
<meta name="claude:search" content="A review of the Cyren radio app as a list of recommendations in tabs: settings, taste lists, music discovery, getting around, look, wording, ease of use and reliability. Each card has Accept, Accept with changes and Deny buttons, and a last tab sums up the answers. A dark, phone-friendly decision page.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap">
<style>
:root{--bg:#0a0d0c;--panel:#151a18;--line:#26302c;--ink:#fff;--soft:#b3beb9;--mint:#4DE6A6;--amber:#ffc861;--red:#ff8f8f;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 17px/1.5 Inter,system-ui,sans-serif}
nav.top{position:sticky;top:0;z-index:5;display:flex;gap:8px;overflow-x:auto;padding:10px 16px;background:var(--bg);border-bottom:1px solid var(--line);scrollbar-width:none}
nav.top a{flex:none;padding:10px 16px;border-radius:22px;border:1px solid var(--line);background:var(--panel);color:var(--ink);font-weight:600;font-size:15px;text-decoration:none}
nav.top a i{font-style:normal;font-weight:500;color:var(--soft);margin-left:4px}
nav.top a[aria-current]{background:var(--ink);border-color:var(--ink);color:#0a0d0c}nav.top a[aria-current] i{color:#3c4743}
a:focus-visible,button:focus-visible,textarea:focus-visible,summary:focus-visible{outline:2px solid var(--mint);outline-offset:2px}
.view{max-width:760px;margin:0 auto;padding:24px 16px 56px;display:flex;flex-direction:column;gap:14px}
.view[hidden]{display:none}
h1{margin:0;font-size:32px;line-height:1.15;font-weight:800;text-wrap:balance}
.sub{margin:0 0 6px;font-size:20px;font-weight:600;color:var(--mint)}
.today{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:4px 16px}
.today summary{padding:12px 0;font-weight:600;cursor:pointer}
.shots{display:flex;gap:14px;overflow-x:auto;padding:4px 0 16px}
.shot{flex:none;width:min(300px,70vw);height:auto;border-radius:18px;border:1px solid #2a2f2d}.shot.wide{width:min(560px,86vw)}
.rec{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:6px}
.rec[data-v=yes]{border-color:var(--mint)}.rec[data-v=change]{border-color:var(--amber)}.rec[data-v=no]{border-color:#5a3a3a;opacity:.72}
.rec h2{margin:4px 0 2px;font-size:22px;line-height:1.25;font-weight:700;text-wrap:balance}
.rec p{margin:0;color:#d5ddd9}
.lab{margin-top:8px!important;font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--soft)!important}
.idea{color:var(--ink)!important;font-weight:500}
.why{margin-top:6px!important;color:var(--mint)!important}
.tags{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tag{font-size:13px;font-weight:700;padding:3px 10px;border-radius:99px;border:1px solid var(--line);color:var(--soft)}
.tag.iH{background:var(--mint);border-color:var(--mint);color:#04140e}.tag.iM{color:var(--ink);border-color:#4a5651}
.area{font-size:14px;color:var(--soft)}
.pick{display:grid;grid-template-columns:1fr 1.5fr 1fr;gap:8px;margin-top:12px}
.pick button{min-height:48px;border-radius:12px;border:1px solid #3a4540;background:#0f1412;color:var(--ink);font:600 15px/1.2 inherit;font-family:inherit;padding:6px 8px;cursor:pointer}
.pick button[aria-checked=true][data-c=yes]{background:var(--mint);border-color:var(--mint);color:#04140e}
.pick button[aria-checked=true][data-c=change]{background:var(--amber);border-color:var(--amber);color:#1c1300}
.pick button[aria-checked=true][data-c=no]{background:var(--red);border-color:var(--red);color:#230505}
.note{display:flex;flex-direction:column;gap:6px;margin-top:10px;font-size:15px;font-weight:600}.note[hidden]{display:none}
textarea{width:100%;border-radius:12px;border:1px solid #3a4540;background:#0f1412;color:var(--ink);font:400 16px/1.4 Inter,system-ui,sans-serif;padding:10px 12px;resize:vertical}
.next{align-self:flex-start;margin-top:14px;padding:14px 22px;border-radius:26px;border:0;background:var(--mint);color:#04140e;font:700 17px/1.2 Inter,system-ui,sans-serif;text-decoration:none;cursor:pointer}
.fine{margin:0;font-size:15px;color:var(--soft)}
#sum h3{margin:18px 0 6px;font-size:18px}#sum ul{margin:0;padding-left:20px}#sum li{margin:4px 0;color:#d5ddd9}#sum li a{color:var(--ink)}#sum em{font-style:normal;color:var(--amber)}
</style></head><body>
<nav class="top" aria-label="Review sections">''' + navh + '''</nav>
<main>''' + ''.join(secs) + ans + '''</main>
<script>
{
const KEYS=''' + json.dumps(keys) + ''',LS='cyren-review-1';
let A={};try{A=JSON.parse(localStorage.getItem(LS)||'{}')||{}}catch(e){}
let db=null;const recs=[...document.querySelectorAll('.rec')];
const paint=r=>{const a=A[r.dataset.id]||{};if(a.c)r.dataset.v=a.c;else delete r.dataset.v;
 for(const b of r.querySelectorAll('.pick button')){const on=b.dataset.c===a.c;b.setAttribute('aria-checked',on);b.tabIndex=on||(!a.c&&b.dataset.c==='yes')?0:-1}
 const n=r.querySelector('.note'),t=n.querySelector('textarea');n.hidden=a.c!=='change';if(document.activeElement!==t)t.value=a.n||''};
const tally=()=>{const v=Object.values(A),y=v.filter(a=>a.c==='yes').length,c=v.filter(a=>a.c==='change').length,n=v.filter(a=>a.c==='no').length,left=recs.length-y-c-n;
 document.getElementById('tally').textContent=y+' accepted, '+c+' with changes, '+n+' denied, '+left+' still to answer';
 const s=document.getElementById('sum');s.textContent='';
 for(const[k,h]of[['yes','Accepted'],['change','Accepted with changes'],['no','Denied'],['','Still to answer']]){const L=recs.filter(r=>((A[r.dataset.id]||{}).c||'')===k);if(!L.length)continue;
  const h3=document.createElement('h3');h3.textContent=h+' ('+L.length+')';const ul=document.createElement('ul');
  for(const r of L){const li=document.createElement('li'),a=document.createElement('a');a.href='#'+r.closest('.view').id.slice(2);a.textContent=r.dataset.t;a.onclick=()=>setTimeout(()=>r.scrollIntoView({block:'center'}),60);li.append(a);
   const nt=(A[r.dataset.id]||{}).n;if(k==='change'&&nt){const em=document.createElement('em');em.textContent=' — '+nt;li.append(em)}ul.append(li)}
  s.append(h3,ul)}};
const text=()=>{const out=[];for(const[k,h]of[['yes','ACCEPT'],['change','ACCEPT WITH CHANGES'],['no','DENY']]){const L=recs.filter(r=>(A[r.dataset.id]||{}).c===k);if(!L.length)continue;out.push(h+':');for(const r of L){const nt=(A[r.dataset.id]||{}).n;out.push('- ['+r.dataset.id+'] '+r.dataset.t+(k==='change'&&nt?' -> '+nt:''))}out.push('')}return out.join('\\n').trim()||'No answers yet.'};
const note=m=>{document.getElementById('saveNote').textContent=m};
const keep=id=>{try{localStorage.setItem(LS,JSON.stringify(A))}catch(e){}
 if(db){const a=A[id]||{};db.doc('decisions/'+id).set({choice:a.c||'',note:a.n||'',title:(recs.find(r=>r.dataset.id===id)||{dataset:{}}).dataset.t||'',at:Date.now()}).then(()=>note('Saved. Claude can read your answers.'),()=>note('Could not save online just now. Use Copy my answers.'))}
 tally()};
for(const r of recs){paint(r);
 const g=r.querySelector('.pick');
 g.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const id=r.dataset.id,a=A[id]||(A[id]={});a.c=a.c===b.dataset.c?'':b.dataset.c;paint(r);keep(id);if(a.c==='change')r.querySelector('textarea').focus()});
 g.addEventListener('keydown',e=>{const B=[...g.querySelectorAll('button')],i=B.indexOf(document.activeElement);if(i<0)return;const d=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;if(d){e.preventDefault();B[(i+d+3)%3].focus()}});
 let t;r.querySelector('textarea').addEventListener('input',e=>{const id=r.dataset.id;(A[id]||(A[id]={c:'change'})).n=e.target.value;clearTimeout(t);t=setTimeout(()=>keep(id),700)})}
document.getElementById('copy').onclick=()=>{const s=text(),m=document.getElementById('copied');const ok=()=>{m.textContent='Copied. Paste it into the chat.'},bad=()=>{m.textContent='Copy was blocked. Select the list above and copy it instead.'};try{navigator.clipboard.writeText(s).then(ok,bad)}catch(e){bad()}};
const show=()=>{const h=location.hash.slice(1),k=KEYS.includes(h)?h:KEYS[0];for(const s of document.querySelectorAll('.view'))s.hidden=s.id!=='v-'+k;
 for(const a of document.querySelectorAll('nav.top a')){if(a.getAttribute('href')==='#'+k){a.setAttribute('aria-current','page');a.scrollIntoView({block:'nearest',inline:'center'})}else a.removeAttribute('aria-current')}
 if(k==='answers')tally();scrollTo(0,0)};
addEventListener('hashchange',show);show();tally();
if(window.claude&&claude.use)claude.use('db').then(d=>{if(!d)return;db=d;note('Your answers save as you tap, and Claude can read them.');
 d.collection('decisions').get().then(s=>{if(s.metadata&&s.metadata.fromCache)return;for(const x of s.docs){const v=x.data(),id=x.id;if(!A[id]||!A[id].c)A[id]={c:v.choice||'',n:v.note||''}}for(const r of recs)paint(r);tally();
  for(const id of Object.keys(A)){const sd=s.docs.find(x=>x.id===id),v=sd&&sd.data();if(A[id].c&&(!v||v.choice!==A[id].c||(v.note||'')!==(A[id].n||'')))keep(id)}},()=>{})},()=>{});
}
</script></body></html>'''
os.makedirs(R + 'page', exist_ok=True)
open(R + 'page/index.html', 'w').write(page)
print(total, 'recs', len(page), 'bytes', ids)
