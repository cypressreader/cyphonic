# node icons.js (writes icons/*.png into the folder it runs in), then: python3 build.py <that folder>/icons <out.html>
import base64, glob, io, json, os, sys
from PIL import Image
H = os.path.dirname(os.path.abspath(__file__))
def uri(f, n):
    b = io.BytesIO(); Image.open(f).convert('RGB').resize((n, n), Image.LANCZOS).save(b, 'WEBP', quality=86); return 'data:image/webp;base64,' + base64.b64encode(b.getvalue()).decode()
s = open(H + '/template.html').read().replace('/*IM*/{}', json.dumps({os.path.basename(f)[:-4]: uri(f, 560) for f in glob.glob(sys.argv[1] + '/*.png') if 'sheet' not in f}))
for k in ('trip', 'blend', 'blind'): s = s.replace(f'/*{k}*/', uri(f'{H}/../../www/covers/x-{k}.webp', 156))
open(sys.argv[2], 'w').write(s)
