"""On the air, the listening part of the DJ order (30 Dec): hears a 30-second clip of every song on tonight's lists that has not been heard before, and notes its speed,
energy, key, mood and style, with the same free toolkit (Essentia) as the nightly listen (scripts/sound/measure.py). No server, no key: Deezer's clip, or Apple's when Deezer has none.

  python3 hear.py want.json sound.json      want: [[key, title, artist], ...]; sound: {key: [day, beats a minute, energy 1-10, key (1-24, as DJs count them; 0 unknown), happy minus sad, [style, strength, ...]]}
                                            (a song with no clip: [day], asked about again after two weeks)
MINUTES (25): how long it may take; what is left is heard another night, and its place is chosen by style meanwhile"""
import json, multiprocessing as mp, os, sys, tempfile, time, urllib.parse
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'sound'))
import measure as M
DAY = int(time.time() // 86400)
clamp = lambda x, a, b: max(a, min(b, x))
flat = lambda s: ''.join(ch for ch in s.lower() if ch.isalnum())
PC = {'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8, 'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11}


def camelot(k, scale):
    """the app's own camelot(): 1-12 round the circle of fifths, 12 more for a major key"""
    if k not in PC:
        return 0
    major = scale != 'minor'
    return ((PC[k] if major else PC[k] + 3) % 12 * 7) % 12 + 1 + (12 if major else 0)


def energy(m):
    """the app's own abSnd() and abFeel(): mostly how the recording feels, a third of it beats and loudness"""
    bpm = m['bpm'] / 2 if m['bpm'] > 165 else m['bpm']
    e = .5 * m['loud'] + .3 * clamp((bpm - 60) / 100, 0, 1) + .2 * clamp(m['dn'] - .8, 0, 1)
    s = 1 + 9 * clamp((e - .1) / .85, 0, 1) ** 1.6
    raw = .3 * (1 - m['rl']) + .2 * (1 - m['ac']) + .15 * m['ag'] + .15 * (1 - m['sd']) + .2 * clamp((m['on'] - 1.5) / 4, 0, 1)
    if m['rl'] > .8 and bpm >= 138:
        bpm /= 2
    return round(bpm, 1), round(.35 * s + .65 * (1 + 9 * clamp((raw - .1) / .7, 0, 1)), 1)


class Ear(M.Ear):
    def __init__(self):
        super().__init__()
        head = lambda n: self.es.TensorflowPredict2D(graphFilename=os.path.join(M.MODELS, 'mood_%s-discogs-effnet-1.pb' % n), output='model/Softmax')
        self.relaxed, self.aggressive, self.acoustic = head('relaxed'), head('aggressive'), head('acoustic')

    def hear(self, path):
        es = self.es
        x = es.MonoLoader(filename=path, sampleRate=44100)()
        if len(x) < 44100 * 5:
            return None
        p, _ = es.MusicExtractor(lowlevelStats=['mean'], rhythmStats=['mean'], tonalStats=['mean'])(path)
        kk, ks, _ = es.KeyExtractor()(x)
        x16 = es.MonoLoader(filename=path, sampleRate=16000, resampleQuality=4)()
        e = self.emb(x16)
        at = lambda h, i: float(h(e)[:, i].mean())
        m = {'bpm': float(p['rhythm.bpm']), 'loud': float(p['lowlevel.average_loudness']), 'dn': float(p['rhythm.danceability']), 'on': float(p['rhythm.onset_rate']),
             'rl': at(self.relaxed, 1), 'ag': at(self.aggressive, 0), 'ac': at(self.acoustic, 0), 'sd': at(self.sad, 1)}
        bpm, en = energy(m)
        return [bpm, en, camelot(kk, ks), round(at(self.happy, 0) - m['sd'], 2), self.styles(x16)]


def clip(t, a):
    first = a.split(',')[0].split(' & ')[0]
    for n, who in enumerate([a, first] if first != a else [a, a]):  # 'AVICII, ALOE BLACC' finds nothing, 'AVICII' does
        q = urllib.parse.quote(who + ' ' + t)
        try:
            j = json.loads(M.get('https://api.deezer.com/search?limit=10&q=' + q))
            if 'data' in j:  # over its limit Deezer answers with an error instead
                for r in j['data']:
                    an, tn = flat((r.get('artist') or {}).get('name') or ''), flat(r.get('title') or '')
                    if r.get('preview') and an and (an in flat(a) or flat(a) in an) and flat(t.split('(')[0])[:12] in tn:
                        return r['preview']
                continue
        except Exception:
            pass
        time.sleep(2)
    return M.preview(t, a)


EAR = None


def one(x):
    global EAR
    k, t, a = x
    try:
        EAR = EAR or Ear()
        u = clip(t, a)
        if not u:
            return k, [DAY]
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, 'c' + (os.path.splitext(urllib.parse.urlparse(u).path)[1] or '.mp3'))
            with open(f, 'wb') as fh:
                fh.write(M.get(u))
            m = EAR.hear(f)
        return k, [DAY] + (m or [])
    except Exception as e:
        print('  could not hear', repr(t[:40]), type(e).__name__, str(e)[:80])
        return k, None


def main(want, sound):
    know = {}
    if os.path.exists(sound):
        with open(sound) as fh:
            know = json.load(fh)
    L = [x for x in json.load(open(want)) if x[0] not in know or (len(know[x[0]]) == 1 and DAY - know[x[0]][0] >= 14)]
    end, n = time.time() + float(os.environ.get('MINUTES', '25')) * 60, 0
    print('%d songs to hear' % len(L), flush=True)
    with mp.Pool(int(os.environ.get('EARS', os.cpu_count() or 2)), maxtasksperchild=150) as P:
        for k, v in P.imap_unordered(one, L):
            if v:
                know[k] = v; n += len(v) > 1
            if time.time() > end:
                print('out of time; the rest is heard another night'); P.terminate(); break
    on = {x[0] for x in json.load(open(want))}
    know = {k: v if k not in on or len(v) == 1 else [DAY] + v[1:] for k, v in know.items()}
    know = {k: v for k, v in know.items() if DAY - v[0] < 120}  # what left the lists four months ago is forgotten
    with open(sound, 'w') as fh:
        json.dump(know, fh, separators=(',', ':'), ensure_ascii=False)
    print('heard %d, %d known in all' % (n, sum(len(v) > 1 for v in know.values())))


if __name__ == '__main__':
    main(*sys.argv[1:3])
