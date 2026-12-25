# python3 build.py <out.html>: two made-up covers that fill the frame (as most albums do) and two of Cyren's station pictures
import base64, io, json, math, os, sys
from PIL import Image, ImageDraw
H = os.path.dirname(os.path.abspath(__file__)); A = []
def put(im):
    b = io.BytesIO(); im.convert('RGB').resize((400, 400), Image.LANCZOS).save(b, 'WEBP', quality=82)
    A.append('data:image/webp;base64,' + base64.b64encode(b.getvalue()).decode())
def fade(a, b, n=800):
    im = Image.new('RGB', (1, n)); [im.putpixel((0, y), tuple(round(p + (q - p) * y / n) for p, q in zip(a, b))) for y in range(n)]; return im.resize((n, n))
im = fade((250, 176, 92), (214, 72, 84)); d = ImageDraw.Draw(im); d.ellipse((250, 170, 550, 470), fill=(255, 236, 190))
for i, c in enumerate([(176, 58, 92), (122, 44, 96), (66, 32, 82)]):
    d.polygon([(0, 800)] + [(x, 470 + i * 95 + 46 * math.sin(x / 95 + i * 1.9)) for x in range(0, 801, 8)] + [(800, 800)], fill=c)
put(im)
im = Image.new('RGB', (800, 800), (38, 92, 140)); d = ImageDraw.Draw(im)
for r, c in [(620, (62, 138, 178)), (470, (120, 188, 196)), (330, (238, 222, 178)), (190, (232, 122, 84)), (80, (38, 60, 96))]: d.ellipse((230 - r, 560 - r, 230 + r, 560 + r), fill=c)
put(im)
for k in ('S01', 'X1'): put(Image.open(f'{H}/../../www/covers/air-{k}.webp'))
open(sys.argv[1], 'w').write(open(H + '/template.html').read().replace('/*ART*/[]', json.dumps(A)))
