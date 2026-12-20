"""Cyren's nightly listen (7.6): measures songs that no free source has measured yet.

Asks Cyren's server for the songs your group played or lined up whose tempo, energy, key and mood nobody knows
(new releases: AcousticBrainz stopped in 2022), listens to each one's 30-second preview with Essentia (the same
toolkit AcousticBrainz used), and sends the numbers back. Run by .github/workflows/sound-nightly.yml.

  python3 measure.py               the real run, inside GitHub Actions: it shows the server the ID GitHub signs for this job
  python3 measure.py a.mp3 b.mp3   measures local files and prints the numbers (no server)
"""
import base64, json, os, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request

API = os.environ.get('CYREN_API', 'https://cypressreader.com/Cyren/api/')
MODELS = os.environ.get('CYREN_MODELS', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'models'))
MAX = int(os.environ.get('MAX_SONGS', '300'))
FEEL_MAX = int(os.environ.get('MAX_FEEL', '400'))  # 7.7: Gemini's free tier allows a few hundred a day
UA = {'User-Agent': 'Cyren-nightly/1'}


def get(url, data=None, headers=None, timeout=30):
    h = dict(UA, **(headers or {}))
    if isinstance(data, bytes):
        h.setdefault('Content-Type', 'text/plain')  # 7.8: a clip goes as it is (the server hands it to Google unread)
    elif data is not None:
        data = json.dumps(data).encode(); h['Content-Type'] = 'application/json'
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h), timeout=timeout) as r:
        return r.read()


def preview(t, a):
    """a 30-second clip: Apple's first, Deezer's if Apple has none (each asked twice; a busy answer is common)"""
    q = urllib.parse.quote(a + ' ' + t)
    norm = lambda s: ''.join(ch for ch in s.lower() if ch.isalnum())
    fits = lambda an, tn: norm(a) in norm(an or '') and norm(t)[:12] in norm(tn or '')
    for n in range(2):
        try:
            for r in json.loads(get('https://itunes.apple.com/search?media=music&entity=song&limit=10&term=' + q)).get('results', []):
                if r.get('previewUrl') and fits(r.get('artistName'), r.get('trackName')):
                    return r['previewUrl']
            break
        except Exception as e:
            print('  Apple:', type(e).__name__, str(e)[:80]); time.sleep(3)
    for n in range(2):
        try:
            for r in json.loads(get('https://api.deezer.com/search?limit=10&q=' + q)).get('data', []):
                if r.get('preview') and fits((r.get('artist') or {}).get('name'), r.get('title')):
                    return r['preview']
            break
        except Exception as e:
            print('  Deezer:', type(e).__name__, str(e)[:80]); time.sleep(3)
    print('  no clip found for', repr(t[:40]))
    return ''


class Ear:
    def __init__(self):
        import essentia
        essentia.log.infoActive = False; essentia.log.warningActive = False
        import essentia.standard as es
        self.es = es
        self.emb = es.TensorflowPredictEffnetDiscogs(graphFilename=os.path.join(MODELS, 'discogs-effnet-bs64-1.pb'), output='PartitionedCall:1')
        self.act = es.TensorflowPredictEffnetDiscogs(graphFilename=os.path.join(MODELS, 'discogs-effnet-bs64-1.pb'))  # 8.0: the same model's 400 styles (shoegaze, soft rock, tribal house...)
        self.happy = es.TensorflowPredict2D(graphFilename=os.path.join(MODELS, 'mood_happy-discogs-effnet-1.pb'), output='model/Softmax')
        self.sad = es.TensorflowPredict2D(graphFilename=os.path.join(MODELS, 'mood_sad-discogs-effnet-1.pb'), output='model/Softmax')
        # 20 Dec review (C4): singing or instrumental, and how much a song demands attention. Both heads are optional: a night without the files hears as before
        head = lambda n: es.TensorflowPredict2D(graphFilename=os.path.join(MODELS, n), output='model/Softmax') if os.path.exists(os.path.join(MODELS, n)) else None
        self.voice = head('voice_instrumental-discogs-effnet-1.pb'); self.engage = head('engagement_2c-discogs-effnet-1.pb')

    def voice_of(self, e):
        """vo: how sure the model is that someone sings (0-100); eg: how engaging, attention-taking, it finds the song (0-100)"""
        out = {}
        try:
            if self.voice is not None:
                out['vo'] = int(round(float(self.voice(e)[:, 1].mean()) * 100))  # classes: instrumental, voice
            if self.engage is not None:
                out['eg'] = int(round(float(self.engage(e)[:, 1].mean()) * 100))  # classes: not engaging, engaging
        except Exception as x:
            print('  voice head failed', type(x).__name__, str(x)[:80])
        return out

    def voice_only(self, path):
        x16 = self.es.MonoLoader(filename=path, sampleRate=16000, resampleQuality=4)()
        return self.voice_of(self.emb(x16)) if len(x16) >= 16000 * 5 else {}

    def hear(self, path):
        """the numbers AcousticBrainz kept, so the app treats them the same way: bpm, average loudness,
        danceability, replay gain, key, scale, and happy minus sad"""
        es = self.es
        x = es.MonoLoader(filename=path, sampleRate=44100)()
        if len(x) < 44100 * 5:
            return None
        p, _ = es.MusicExtractor(lowlevelStats=['mean'], rhythmStats=['mean'], tonalStats=['mean'])(path)
        kk, ks, _ = es.KeyExtractor()(x)  # its key is the one AcousticBrainz kept; the extractor's own picked Bb major for "Happy" (F minor)
        bpm, loud, dn, rg = p['rhythm.bpm'], p['lowlevel.average_loudness'], p['rhythm.danceability'], p['metadata.audio_properties.replay_gain']
        x16 = es.MonoLoader(filename=path, sampleRate=16000, resampleQuality=4)()
        e = self.emb(x16)
        hp = float(self.happy(e)[:, 0].mean()); sd = float(self.sad(e)[:, 1].mean())
        out = {'bpm': round(float(bpm), 1), 'loud': round(loud, 3), 'dn': round(float(dn), 3), 'rg': round(float(rg), 1),
               'kk': kk, 'ks': ks, 'md': round(hp - sd, 2), 'sy': self.styles(x16)}
        out.update(self.voice_of(e))
        return out

    def styles(self, x16):
        """8.0, how it sounds: the ten strongest of the model's 400 styles as [number, strength 0-100, ...]. Two songs sound alike
        when these overlap (tried on 16 songs: Three Seed sat next to Lazy Eye and Only Shallow, and furthest from Baba O'Riley)"""
        a = self.act(x16).mean(axis=0)
        out = []
        for i in sorted(range(len(a)), key=lambda i: -a[i])[:10]:
            if a[i] >= 0.03:
                out += [int(i), int(round(float(a[i]) * 100))]
        return out

    def styles_of(self, path):
        x16 = self.es.MonoLoader(filename=path, sampleRate=16000, resampleQuality=4)()
        return self.styles(x16) if len(x16) >= 16000 * 5 else []


def feel(path, s, state):
    """7.7: Gemini listens to the same clip, through Cyren's server (which holds the key): feel, version, a few words, what it is about"""
    if state['stop'] or state['n'] >= FEEL_MAX:
        return None
    mime = 'audio/mpeg' if path.endswith('.mp3') else 'audio/mp4'
    small = path + '.g.mp3'
    try:  # 7.8: Google hears audio at a low rate anyway; a one-channel 32 kbps copy is a quarter the size, and Cyren's server's computing time per song (the free plan allows 10 ms) shrinks with it
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-ac', '1', '-ar', '16000', '-b:a', '32k', small], check=True, timeout=60)
        if os.path.getsize(small) > 20000:
            path, mime = small, 'audio/mpeg'
    except Exception:
        pass
    with open(path, 'rb') as fh:
        body = base64.b64encode(fh.read())
    if path == small:
        os.remove(small)
    url = API + 'snd/feel?' + urllib.parse.urlencode({'t': s['t'], 'a': s['a'], 'mime': mime, 'm': os.environ.get('FEEL_MODEL', '')})
    for n in range(3):
        try:
            state['n'] += 1
            x = json.loads(get(url, body, auth(), timeout=130))
            print('  Gemini (%s): %s, %s' % (x.get('m', '?'), ', '.join(x.get('fl') or []), x.get('v')))
            time.sleep(4)  # well inside the free tier's requests a minute
            return x
        except urllib.error.HTTPError as e:
            print('  Gemini:', e.code, e.read()[:160].decode('utf-8', 'replace'))
            if e.code == 429:
                if n:
                    state['stop'] = True; print('  Gemini is out of requests for today; the rest get their feel on a later night')
                    return None
                time.sleep(65)
            elif e.code == 503:
                time.sleep(30)  # 7.8: Cloudflare refusing Cyren's server for a while (error 1102, 18 Dec): wait, then try again
            elif e.code == 400:
                return None
            else:
                time.sleep(5)
        except Exception as e:
            print('  Gemini:', type(e).__name__); time.sleep(5)
    return None


def auth():
    """a fresh ID from GitHub for this job (each lasts minutes, the run can take an hour)"""
    tok = json.loads(get(os.environ['ACTIONS_ID_TOKEN_REQUEST_URL'] + '&audience=cyren-snd',
                         headers={'Authorization': 'Bearer ' + os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN']}))['value']
    return {'Authorization': 'Bearer ' + tok}


def compare():
    """trial: how each Gemini model hears a few known songs (prints only, saves nothing)"""
    songs = [('Darkerside', 'David Kushner'), ('Happy', 'Pharrell Williams'), ('Dreams', 'Fleetwood Mac'), ('Someone Like You', 'Adele'), ('Smells Like Teen Spirit', 'Nirvana')]
    with tempfile.TemporaryDirectory() as d:
        for t, a in songs:
            u = preview(t, a)
            f = os.path.join(d, 'c' + (os.path.splitext(urllib.parse.urlparse(u).path)[1] or '.m4a'))
            with open(f, 'wb') as fh:
                fh.write(get(u, timeout=60))
            for m in os.environ['COMPARE'].split(','):
                os.environ['FEEL_MODEL'] = m
                print(t, '|', m, '|', json.dumps(feel(f, {'t': t, 'a': a}, {'n': 0, 'stop': False})))


def save(b):
    """7.8: hand what was heard to Cyren's server; a refusal (error 1102 ended the 18 Dec run and lost its last songs) is
    tried again after a pause, and a run never stops over it: songs not saved stay on the list for another night"""
    for n in range(4):
        try:
            get(API + 'snd/put', b, auth()); return True
        except Exception as e:
            print('  could not save (%s); trying again' % str(e)[:80]); time.sleep(30 * (n + 1))
    print('  could not save %d songs; they stay on the list' % len(b.get('r', {})))
    return False


def main():
    if os.environ.get('COMPARE'):
        return compare()
    if len(sys.argv) > 1:
        ear = Ear()
        for p in sys.argv[1:]:
            print(os.path.basename(p), json.dumps(ear.hear(p)))
        return
    want = json.loads(get(API + 'snd/queue', headers=auth()))['s'][:MAX]
    print(len(want), 'songs to hear')
    if not want:
        return
    ear = Ear(); out = {}; fail = []; t0 = time.time(); gem = {'n': 0, 'stop': False}
    with tempfile.TemporaryDirectory() as d:
        for i, s in enumerate(want):
            v = 0
            try:
                u = preview(s['t'], s['a'])
                if u:
                    ext = os.path.splitext(urllib.parse.urlparse(u).path)[1].lower()
                    f = os.path.join(d, 'p%d%s' % (i, ext if ext in ('.m4a', '.mp3', '.aac') else '.m4a'))  # Essentia knows a file by its ending
                    with open(f, 'wb') as fh:
                        fh.write(get(u, timeout=60))
                    need = s.get('need', 'f') if s.get('fl') else 'f'  # a song heard before only needs its feel (f), its styles (s), or both
                    v = {} if s.get('fl') else (ear.hear(f) or 0)
                    if v != 0 and 's' in need and s.get('fl'):
                        sy = ear.styles_of(f)
                        v.update({'sy': sy} if sy else {'st': s.get('st', 0) + 1})
                    if v != 0 and 'v' in need and s.get('fl'):
                        vo = ear.voice_only(f)
                        v.update(vo if 'vo' in vo else {'vt': s.get('vt', 0) + 1})
                    if v != 0:
                        tried = 'f' in need and not gem['stop'] and gem['n'] < FEEL_MAX
                        g = feel(f, s, gem) if 'f' in need else None
                        if g and g.get('fl') is not None:
                            v.update(g)
                        elif tried:
                            v['ft'] = s.get('ft', 0) + 1  # Gemini could not say: three tries in all
                        if v:
                            v.update({'t': s['t'], 'a': s['a']})  # kept, so the feel can be asked for on a later night
                    os.remove(f)
            except Exception as e:
                print('  could not hear', i, type(e).__name__, str(e)[:120])
                if s.get('n', 0) < 2:
                    fail.append(s['k'])
                    continue  # stays on the list: tried again on the next two nights
            if s.get('fl') and not v:
                continue  # a song heard before keeps its numbers
            out[s['k']] = v
            if len(out) >= 50 and save({'r': out}):
                out = {}
            time.sleep(0.3)
    if out or fail:
        save({'r': out, 'f': fail})
    print('done in %d s; Gemini asked %d times' % (time.time() - t0, gem['n']))


if __name__ == '__main__':
    main()
