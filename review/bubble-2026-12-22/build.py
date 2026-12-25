# python3 build.py <out.html>: puts four of Cyren's station pictures into template.html
import base64, io, json, os, sys
from PIL import Image
H = os.path.dirname(os.path.abspath(__file__)); A = []
for k in ('S01', 'S06', 'S08', 'X1'):
    b = io.BytesIO(); Image.open(f'{H}/../../www/covers/air-{k}.webp').convert('RGB').resize((400, 400)).save(b, 'WEBP', quality=80)
    A.append('data:image/webp;base64,' + base64.b64encode(b.getvalue()).decode())
open(sys.argv[1], 'w').write(open(H + '/template.html').read().replace('/*ART*/[]', json.dumps(A)))
