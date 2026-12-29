# python3 build.py <folder with c.json and land.json (data.py makes c.json)> <out.html>
import base64, io, os, sys, json
from PIL import Image
H = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(H, '../../www/covers'); A = []
for n in ['air-S05', 'air-S02', 'air-S11', 'air-S17', 'air-S10', 'air-S08']:
    b = io.BytesIO(); Image.open(f'{C}/{n}.webp').convert('RGB').resize((400, 400), Image.LANCZOS).save(b, 'WEBP', quality=78)
    A.append('data:image/webp;base64,' + base64.b64encode(b.getvalue()).decode())
t = open(H + '/template.html').read()
for k, v in [('/*DATA*/{}', open(sys.argv[1] + '/c.json').read()), ('/*LAND*/[]', open(sys.argv[1] + '/land.json').read()), ('/*ART*/[]', json.dumps(A))]:
    assert k in t; t = t.replace(k, v)
open(sys.argv[2], 'w').write(t)
