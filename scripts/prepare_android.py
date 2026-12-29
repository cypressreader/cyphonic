#!/usr/bin/env python3
"""
Runs right after `npx cap add android` (on GitHub's build machine, or here for a local build).
It adds CyPhonic's own Android code, launcher icon, permissions and version number to the freshly
generated Android project, and writes this repository's name into the page so the app knows where
to look for updates.

Strict on purpose: if anything looks different from what it expects, it stops with a clear message
instead of quietly producing a broken app.
"""
import glob
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, 'android', 'app')
MAIN = os.path.join(APP, 'src', 'main')
RES = os.path.join(MAIN, 'res')
PKG_DIR = os.path.join(MAIN, 'java', 'com', 'cyphonic', 'app')
NATIVE = os.path.join(ROOT, 'native')
BUILD = os.environ.get('BUILD_NUMBER', '1').strip() or '1'
LABEL = os.environ.get('APP_LABEL', '').strip() or '1.0'
REPO = os.environ.get('GITHUB_REPOSITORY', '').strip() or os.environ.get('CP_REPO', '').strip()
NIGHT_SLATE = (0x0B, 0x12, 0x0E)
CYPRESS_DEEP = '#121212'


def news(label):
    """One version's section of whats-new.txt, as the page's What's new wants it. '* text | button | place' is a thing
    to try (place is a name in the page's NEWSA), '## Name' starts a group, and the group 'Web version' stays out of the app."""
    out, on, web = [], False, False
    with open(os.path.join(ROOT, 'whats-new.txt'), encoding='utf-8') as f:
        for line in (x.strip() for x in f.read().split('\n')):
            if line == label:
                on = True
            elif on and re.fullmatch(r'\d+\.\d+(\.\d+)?[a-z]?', line):
                break
            elif on and line:
                line = re.sub(r'"([^"]*)"', '\u201c\\1\u201d', line).replace("'", '\u2019')
                if line.startswith('##'):
                    name = line.lstrip('# ')
                    web = name == 'Web version'
                    if not web:
                        out.append({'h': name})
                elif line.startswith('*'):
                    x = [y.strip() for y in line[1:].split('|')] + ['', '']
                    out.append({'t': x[0], 'b': x[1], 'a': x[2]})
                elif not web:
                    out.append(re.sub(r'^-\s*', '', line))
    return out


if sys.argv[1:2] == ['--news']:  # only show what the page would get: used by the tests
    print(json.dumps(news(sys.argv[2])))
    sys.exit(0)


def die(msg):
    print('::error::' + msg)
    sys.exit(1)


def say(msg):
    print('  - ' + msg)


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)


def solid_png(path, rgb):
    """Overwrite a PNG with one flat colour, keeping its exact size."""
    with open(path, 'rb') as f:
        head = f.read(33)
    if head[:8] != b'\x89PNG\r\n\x1a\n':
        return False
    w, h = struct.unpack('>II', head[16:24])

    def chunk(tag, data):
        body = tag + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xFFFFFFFF)

    row = b'\x00' + bytes((w + 7) // 8)
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 1, 3, 0, 0, 0))
           + chunk(b'PLTE', bytes(rgb))
           + chunk(b'IDAT', zlib.compress(row * h, 9))
           + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)
    return True


if not os.path.isdir(MAIN):
    die('The Android project is missing. Run `npx cap add android` first.')
if not re.fullmatch(r'\d+', BUILD):
    die('BUILD_NUMBER must be a whole number, got %r.' % BUILD)

# --- 1. CyPhonic's Android code -----------------------------------------------------------
if not os.path.isfile(os.path.join(PKG_DIR, 'MainActivity.java')):
    die('MainActivity.java was not where Capacitor normally puts it (%s). Is the app id still com.cyphonic.app?' % PKG_DIR)
for name in ('MainActivity.java', 'CyPhonicPlugin.java', 'PlayService.java', 'CyWebView.java', 'CyAlarm.java', 'CyWidget.java', 'CyRing.java', 'CyReceiver.java', 'CyFloat.java', 'CyArt.java'):
    copy(os.path.join(NATIVE, name), os.path.join(PKG_DIR, name))
# the screen layout, so the app's web view is CyWebView (keeps YouTube playing with the screen off)
copy(os.path.join(NATIVE, 'capacitor_bridge_layout_main.xml'), os.path.join(RES, 'layout', 'capacitor_bridge_layout_main.xml'))
# the thumbs up and down buttons on the now-playing notification and the lock screen
# plus the Home Screen widget's layout and its entry in Android's widget picker
for kind in ('drawable', 'layout', 'xml'):
    for f in sorted(glob.glob(os.path.join(NATIVE, kind, '*.xml'))):
        copy(f, os.path.join(RES, kind, os.path.basename(f)))
stat = sorted(glob.glob(os.path.join(ROOT, 'icons', 'stat', 'drawable-*dpi', 'ic_stat_cyphonic.png')))
if len(stat) != 5:
    die('Expected 5 notification icons in icons/stat, found %d. Run `npm run icons`.' % len(stat))
for f in stat:
    copy(f, os.path.join(RES, os.path.basename(os.path.dirname(f)), 'ic_stat_cyphonic.png'))
say('Android code copied')

# --- 2. permissions and the play service ---------------------------------------------------
MANIFEST = os.path.join(MAIN, 'AndroidManifest.xml')
man = open(MANIFEST, encoding='utf-8').read()
extra = open(os.path.join(NATIVE, 'AndroidManifest.extra.xml'), encoding='utf-8').read()
perms = re.findall(r'^\s*<uses-permission[^>]*/>\s*$', extra, flags=re.M)
service = re.search(r'<application>(.*)</application>', extra, flags=re.S)
if not perms or not service:
    die('native/AndroidManifest.extra.xml has no permissions or no <application> part.')
if 'com.cyphonic.app.PlayService' not in man:
    if man.count('</application>') != 1 or man.count('</manifest>') != 1:
        die('The generated AndroidManifest.xml does not look as expected.')
    man = man.replace('</application>', service.group(1).rstrip() + '\n    </application>', 1)
    man = man.replace('</manifest>', '\n'.join(p.rstrip() for p in perms) + '\n</manifest>', 1)
# Cyren in Android's share menu: share a song from another app and a station starts from it
if 'android.intent.action.SEND' not in man:
    if man.count('</activity>') < 1:
        die('Could not find the main activity in AndroidManifest.xml.')
    share = ('        <intent-filter>\n            <action android:name="android.intent.action.SEND" />\n'
             '            <category android:name="android.intent.category.DEFAULT" />\n'
             '            <data android:mimeType="text/plain" />\n        </intent-filter>\n        ')
    man = man.replace('</activity>', share + '</activity>', 1)
# 11.1.1: a link a friend sent (https://cypressreader.com/Cyren/#lt=... and the playlist, blend and station links) opens in the app. Only the app's own
# page, never anything under it. autoVerify makes Android check https://cypressreader.com/.well-known/assetlinks.json (in the CyPress repo,
# docs/.well-known) against the signing key; without that the link opens the website, as before.
if 'android.intent.action.VIEW' not in man:
    links = ('    <intent-filter android:autoVerify="true">\n            <action android:name="android.intent.action.VIEW" />\n'
             '            <category android:name="android.intent.category.DEFAULT" />\n            <category android:name="android.intent.category.BROWSABLE" />\n'
             '            <data android:scheme="https" />\n            <data android:host="cypressreader.com" />\n'
             '            <data android:path="/Cyren/" />\n            <data android:path="/Cyren" />\n        </intent-filter>\n        ')
    man = man.replace('</activity>', links + '</activity>', 1)
if 'enableOnBackInvokedCallback' not in man:
    man, n = re.subn(r'<application\b', '<application\n        android:enableOnBackInvokedCallback="true"', man, count=1)
    if n != 1:
        die('Could not find <application> in AndroidManifest.xml.')
open(MANIFEST, 'w', encoding='utf-8').write(man)
for need in ('android.intent.action.SEND', 'android:autoVerify="true"', 'REQUEST_INSTALL_PACKAGES', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'com.cyphonic.app.PlayService', 'com.cyphonic.app.CyWidget', 'com.cyphonic.app.CyAlarm', 'com.cyphonic.app.CyRing', 'com.cyphonic.app.CyReceiver', 'ACCESS_NETWORK_STATE', 'USE_EXACT_ALARM', 'SYSTEM_ALERT_WINDOW', '.fileprovider'):
    if need not in man:
        die('AndroidManifest.xml is missing %s after preparing it.' % need)
say('manifest prepared')

# --- 3. version number ----------------------------------------------------------------------
GRADLE = os.path.join(APP, 'build.gradle')
g = open(GRADLE, encoding='utf-8').read()
g2, n1 = re.subn(r'versionCode\s*=?\s*\d+', 'versionCode %s' % BUILD, g, count=1)
g2, n2 = re.subn(r'versionName\s*=?\s*"[^"]*"', 'versionName "%s"' % LABEL, g2, count=1)
if n1 != 1 or n2 != 1:
    die('Could not set the version number in build.gradle (versionCode found: %d, versionName found: %d).' % (n1, n2))
# 9.0: the Fold's hinge position (for the half-open layout) comes from androidx.window
if 'androidx.window:window-java' not in g2:
    g2, n3 = re.subn(r'(dependencies\s*\{)', r'\1\n    implementation "androidx.window:window-java:1.3.0"', g2, count=1)
    if n3 != 1:
        die('Could not add the hinge library to build.gradle.')
open(GRADLE, 'w', encoding='utf-8').write(g2)
say('version %s (build %s)' % (LABEL, BUILD))

# --- 4. launcher icon: the waveform tree on Cypress Deep -------------------------------------
ICONS = os.path.join(ROOT, 'icons', 'res')
count = 0
for d in sorted(glob.glob(os.path.join(ICONS, 'mipmap-*dpi'))):
    for f in sorted(os.listdir(d)):
        copy(os.path.join(d, f), os.path.join(RES, os.path.basename(d), f))
        count += 1
if count != 20:
    die('Expected 20 icon files in icons/res, found %d. Run `npm run icons`.' % count)
adaptive = ('<?xml version="1.0" encoding="utf-8"?>\n'
            '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
            '    <background android:drawable="@color/ic_launcher_background"/>\n'
            '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
            '    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>\n'
            '</adaptive-icon>\n')
for name in ('ic_launcher.xml', 'ic_launcher_round.xml'):
    with open(os.path.join(RES, 'mipmap-anydpi-v26', name), 'w', encoding='utf-8') as f:
        f.write(adaptive)
with open(os.path.join(RES, 'values', 'ic_launcher_background.xml'), 'w', encoding='utf-8') as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">%s</color>\n</resources>\n' % CYPRESS_DEEP)
for old in glob.glob(os.path.join(RES, 'drawable*', 'ic_launcher_*')):
    os.remove(old)
say('icon installed')

# --- 5. launch screen: plain Night Slate instead of Capacitor's logo ----------------------------
n = 0
for f in glob.glob(os.path.join(RES, '**', 'splash*.png'), recursive=True):
    if solid_png(f, NIGHT_SLATE):
        n += 1
sty = os.path.join(RES, 'values', 'styles.xml')
sx = open(sty, encoding='utf-8').read()
if 'cy_splash' not in sx:
    sx2, k = re.subn(r'(<style name="AppTheme\.NoActionBarLaunch"[^>]*>)',
                     r'\1\n        <item name="windowSplashScreenBackground">@color/cy_splash</item>', sx, count=1)
    if k == 1:
        open(sty, 'w', encoding='utf-8').write(sx2)
        with open(os.path.join(RES, 'values', 'cy_splash.xml'), 'w', encoding='utf-8') as f:
            f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="cy_splash">#121212</color>\n</resources>\n')
say('launch screen set (%d pictures)' % n)

# --- 6. where the app looks for updates ----------------------------------------------------------
PAGE = os.path.join(ROOT, 'www', 'index.html')
h = open(PAGE, encoding='utf-8').read()
if "const APP_LABEL='%s';" % LABEL not in h:
    die("APP_LABEL in the build (%s) is not the APP_LABEL in www/index.html." % LABEL)
# What is new in this version goes into the page, so the app can show it after an update without fetching anything.
notes = news(LABEL)
h, k = re.subn(r'const NEWS=\[.*\];', lambda m: 'const NEWS=' + json.dumps(notes, ensure_ascii=False).replace('<', '\\u003c') + ';', h, count=1)
if k != 1:
    die('www/index.html has no NEWS line to fill in.')
open(PAGE, 'w', encoding='utf-8').write(h)
say('%d lines about what is new in %s' % (len(notes), LABEL))

if REPO:
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', REPO):
        die('Repository name looks wrong: %r' % REPO)
    h2, k = re.subn(r"const CP_REPO='[^']*';", "const CP_REPO='%s';" % REPO, h, count=1)
    if k != 1:
        die('www/index.html has no CP_REPO line to fill in.')
    open(PAGE, 'w', encoding='utf-8').write(h2)
    say('updates come from github.com/%s' % REPO)
else:
    say('no repository name given: this build cannot update itself')
# the page's rule list names its scripts by fingerprint, and the lines above changed one of them, with or without a repository name
if subprocess.run(['node', os.path.join(ROOT, 'scripts', 'csp.js')]).returncode or \
        subprocess.run(['node', os.path.join(ROOT, 'scripts', 'csp.js'), '--check']).returncode:
    die('The fingerprints in www/index.html could not be renewed, so the app would not open.')
print('Android project prepared.')
