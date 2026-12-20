#!/usr/bin/env python3
"""Builds the 'Listening Booth' review page for Cyren from the panels' out-*.json files.
   python3 build.py  ->  index.html beside this file"""
import json, base64, io, os, html, sys
from PIL import Image
R = os.path.dirname(os.path.abspath(__file__)) + '/'
TABS = [  # key, prefix, tab label, file
    ('look', 'L', 'Look', 'out-visual.json', 'How Cyren looks beside the top music apps'),
    ('pick', 'P', 'Song picking', 'out-engine.json', 'Which songs a station chooses'),
    ('flow', 'F', 'Flow', 'out-flow.json', 'How one song hands off to the next'),
    ('sound', 'S', 'Sound', 'out-audio.json', 'Audio quality and getting the right recording'),
    ('cur', 'C', 'Curation', 'out-curation.json', 'Stations that feel made by a music expert'),
]
IMP = {'H': 'Big difference', 'M': 'Good to have', 'L': 'Small polish'}
SIZ = {'S': 'Quick', 'M': 'A day or so', 'L': 'A bigger job'}


def crop(shot, box):
    p = R + 'shots/' + shot
    if not shot or not os.path.exists(p):
        return ''
    im = Image.open(p).convert('RGB')
    s = 2 if im.width in (780, 1768) or im.width > 1000 else 1  # shots are taken at 2x
    if im.width in (780,): s = 2
    if box:
        x, y, w, h = [max(0, int(v * s)) for v in box]
        im = im.crop((x, y, min(im.width, x + w), min(im.height, y + h)))
    else:
        im = im.crop((0, 0, im.width, min(im.height, int(im.width * 1.25))))
    W = min(im.width, 720)
    if im.width > W:
        im = im.resize((W, round(im.height * W / im.width)), Image.LANCZOS)
    if im.height > 900:
        im = im.crop((0, 0, im.width, 900))
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=66, optimize=True)
    return 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode()


data = {'tabs': [], 'items': []}
for key, pre, label, f, sub in TABS:
    if not os.path.exists(R + f):
        print('missing', f, file=sys.stderr)
        continue
    d = json.load(open(R + f))
    data['tabs'].append({'k': key, 'label': label, 'sub': sub, 'experts': d.get('experts', ''), 'verdict': d.get('verdict', ''),
                         'how': d.get('how', ''), 'good': d.get('good', []), 'limits': d.get('limits', []), 'walk': d.get('walk', [])})
    for n, it in enumerate(d['items'], 1):
        data['items'].append({'id': f'{pre}{n}', 'tab': key, 'pick': bool(it.get('pick')), 'title': it['title'], 'screen': it.get('screen', ''),
                              'today': it.get('today', ''), 'change': it.get('change', ''), 'uses': it.get('uses', ''), 'like': it.get('like', ''),
                              'risk': it.get('risk', ''), 'imp': IMP.get(it.get('impact', 'M'), ''), 'size': SIZ.get(it.get('size', 'M'), ''),
                              'img': crop(it.get('shot', ''), it.get('crop'))})
J = json.dumps(data, ensure_ascii=False).replace('<', '\\u003c')
page = open(R + 'template.html', encoding='utf8').read().replace('/*DATA*/null', J)
open(R + 'index.html', 'w', encoding='utf8').write(page)
print(len(data['items']), 'items,', sum(1 for i in data['items'] if i['pick']), 'picks,', sum(1 for i in data['items'] if i['img']), 'pictures,', len(page) // 1024, 'KB')
