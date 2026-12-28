# python3 build.py <out.html>: ten of Cyren's own station pictures stand in for covers
import base64, io, json, os, sys
from PIL import Image
H = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(H, '../../www/covers'); A = []
for n in ['air-S05', 'air-S02', 'air-S08', 'air-S11', 'air-S01', 'air-S17', 'air-S14', 'air-S03', 'air-S10', 'air-S19']:
    b = io.BytesIO(); Image.open(f'{C}/{n}.webp').convert('RGB').resize((400, 400), Image.LANCZOS).save(b, 'WEBP', quality=78)
    A.append('data:image/webp;base64,' + base64.b64encode(b.getvalue()).decode())
t = open(H + '/template.html').read(); assert '/*ART*/[]' in t
open(sys.argv[1], 'w').write(t.replace('/*ART*/[]', json.dumps(A)))
