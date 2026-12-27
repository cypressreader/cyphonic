#!/usr/bin/env python3
"""world4 (27 Dec 2026): makes www/fonts/pinyin-1.json, the sounds of the 5,401 everyday Chinese characters used in Taiwan and Hong Kong (the first
part of the Big5 list) plus a few Cantonese ones, so a title with no English name can say how it sounds. Source: the kMandarin lines of
Unihan_Readings.txt, from https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip, under the Unicode License V3, whose text goes into the file.
Run: python3 scripts/pinyin.py Unihan_Readings.txt license.txt
The file is kept for 30 days on the web: when it changes, give it a new name here and in the page (PINY)."""
import json, os, sys, unicodedata
FIX = {'妳': 'ni', '長': 'chang', '地': 'di', '灯': 'deng', '著': 'zhe', '嘅': 'ge', '喺': 'xi', '咗': 'zuo', '嚟': 'li', '啲': 'di', '冇': 'mao', '唔': 'wu', '佢': 'qu', '咁': 'gan', '嗰': 'ge', '哋': 'dei', '畀': 'bi', '攞': 'luo', '諗': 'nian'}
# words in which a character sounds unlike its usual self
WORDS = '音樂yin yue|樂隊yue dui|樂團yue tuan|睡覺shui jiao|重來chong lai|重新chong xin|重逢chong feng|重複chong fu|重生chong sheng|重返chong fan|銀行yin hang|了解liao jie|不了bu liao|目的mu di|著急zhao ji|著迷zhao mi|還給huan gei|歸還gui huan|彈琴tan qin|朝陽zhao yang|便宜pian yi|成長cheng zhang|長大zhang da|生長sheng zhang|隊長dui zhang|淹沒yan mo|沉沒chen mo|出沒chu mo|角色jue se|投降tou xiang|都市du shi|首都shou du|成都cheng du|西藏xi zang|參差cen ci|睡著shui zhao'
def plain(s): return unicodedata.normalize('NFC', ''.join(c for c in unicodedata.normalize('NFD', s) if c not in '\u0300\u0301\u0304\u030c')).lower()
S = {}
for line in open(sys.argv[1], encoding='utf-8'):
    if line.startswith('U+'):
        u, k, v = line.rstrip('\n').split('\t')
        if k == 'kMandarin': S[chr(int(u[2:], 16))] = plain(v.split()[0])
C = []
for hi in range(0xA4, 0xC7):
    for lo in list(range(0x40, 0x7F)) + list(range(0xA1, 0xFF)):
        if hi == 0xC6 and lo > 0x7E: break
        try: C.append(bytes([hi, lo]).decode('big5'))
        except UnicodeDecodeError: pass
G = {}
for c in dict.fromkeys(C + list(FIX)):
    p = FIX.get(c) or S.get(c)
    if p: G.setdefault(p, []).append(c)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'www', 'fonts', 'pinyin-1.json')
json.dump({'license': open(sys.argv[2], encoding='utf-8').read().strip(), 'w': WORDS, 'p': ' '.join(k + ''.join(sorted(v)) for k, v in sorted(G.items()))}, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(sum(map(len, G.values())), 'characters,', len(G), 'sounds,', os.path.getsize(out), 'bytes')
