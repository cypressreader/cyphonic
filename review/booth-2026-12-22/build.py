#!/usr/bin/env python3
"""Builds the 22 Dec 'Listening Booth' review page from the six panels' out-*.json files.
   python3 build.py <evidence folder holding frames/ and shots/>  ->  <evidence folder>/index.html"""
import json, base64, io, os, sys
from PIL import Image
R = os.path.dirname(os.path.abspath(__file__)) + '/'
E = os.path.join(sys.argv[1], '')
TABS = [  # key, prefix, label, what it covers
    ('use', 'U', 'Everyday use', 'Finding your way, wording and page order'),
    ('look', 'L', 'Look', 'Every screen, folded and open'),
    ('access', 'R', 'Readability', 'Can everyone read it and reach it'),
    ('music', 'M', 'Song picking', 'Which songs play, and why'),
    ('play', 'P', 'Playback', 'From pressing play to the last note'),
    ('build', 'H', 'Under the hood', 'Speed, battery, storage and outages'),
]
# the same finding from two panels is shown once
DUP = {'access3', 'use6', 'look3', 'look8', 'access8', 'look13', 'use10'}
MERGE = json.load(open(R + 'merge.json'))  # fuller wording for merged cards, and 'first' = the order of Fix these first
IMP = {'H': 'Big difference', 'M': 'Good to have', 'L': 'Small polish'}
SIZ = {'S': 'Quick', 'M': 'A day or so', 'L': 'A bigger job'}


def crop(shot, box):
    p = next((E + d + shot for d in ('frames/', 'shots/') if shot and os.path.exists(E + d + shot)), '')
    if not p:
        return ''
    im = Image.open(p).convert('RGB')
    if box:
        x, y, w, h = [max(0, int(v)) for v in box]
        im = im.crop((x, y, min(im.width, x + w), min(im.height, y + h)))
    else:
        im = im.crop((0, 0, im.width, min(im.height, im.width)))
    if im.width > 640:
        im = im.resize((640, round(im.height * 640 / im.width)), Image.LANCZOS)
    im = im.crop((0, 0, im.width, min(im.height, 800)))
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=68, optimize=True)
    return 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode()


YOU = [("David's", 'your'), ('his recording', 'your recording'), ('and his full history', 'and your full history'), ('the way his own', 'the way your own'), ('if he uses', 'if you use'), ('his call', 'your call'), ('with him:', 'with you:'), ('David did', 'you did'),
       ('against his rule','against your rule'), ('opposite of his rule', 'opposite of your rule'), ('David skipped', 'You skipped'), ('David stops', 'you stop'), ('about a second and a half and leaves', 'about a second and a half and leave'), ('David scrolls', 'you scroll'), ('David goes past the row and never swipes', 'you go past the row and never swipe'),
       ('David likes', 'you like'), ('David has', 'you have'), ('David says', 'you say'), ('David finds', 'you find'), ('David', 'you')]


def you(v):  # the panels wrote about David; the page speaks to the reader
    if isinstance(v, list): return [you(x) for x in v]
    if isinstance(v, dict): return {k: you(x) for k, x in v.items()}
    if not isinstance(v, str): return v
    for a, b in YOU: v = v.replace(a, b)
    return v[:1].upper() + v[1:] if v[:3] == 'you' else v.replace('. you', '. You')


data = {'tabs': [], 'items': [], 'first': MERGE['first']}
for key, pre, label, sub in TABS:
    f = R + f'out-{key}.json'
    if not os.path.exists(f):
        print('missing', key)
        continue
    d = json.load(open(f))
    d = {**d, 'items': [{**i, **{k: you(i.get(k)) for k in ('title', 'today', 'change', 'risk')}} for i in d['items']], 'how': you(d.get('how')), 'limits': you(d.get('limits', []))}
    t = lambda k: d.get(k) or ''
    data['tabs'].append({'k': key, 'label': label, 'sub': sub, 'experts': t('experts'), 'verdict': t('verdict'), 'how': t('how'),
                         'good': d.get('good', []), 'limits': d.get('limits', [])})
    for n, it in enumerate(d['items'], 1):
        if key + str(n) in DUP:
            continue
        it = {**it, **MERGE['cards'].get(pre + str(n), {})}
        data['items'].append({'id': pre + str(n), 'tab': key, 'pick': bool(it.get('pick')), 'bug': it.get('kind') == 'bug',
                              'sure': it.get('confidence') == 'proved', **{k: it.get(k) or '' for k in ('title', 'screen', 'today', 'change', 'uses', 'like', 'risk')},
                              'imp': IMP.get(it.get('impact'), ''), 'size': SIZ.get(it.get('size'), ''), 'img': crop(it.get('shot'), it.get('crop'))})
ids = {i['id'] for i in data['items']}
assert all(i in ids for i in data['first']) or not os.path.exists(R + 'out-music.json'), 'unknown id in first'
data['first'] = [i for i in data['first'] if i in ids]
page = open(R + 'template.html', encoding='utf8').read().replace('/*DATA*/null', json.dumps(data, ensure_ascii=False).replace('<', '\\u003c'))
open(E + 'index.html', 'w', encoding='utf8').write(page)
print(len(ids), 'cards,', len(data['first']), 'first,', sum(i['bug'] for i in data['items']), 'bugs,', sum(1 for i in data['items'] if i['img']), 'pictures,', len(page) // 1024, 'KB')
