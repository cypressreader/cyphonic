"""python3 build.py <folder of pictures from shots.sh> <out.html>: the 'my style' page of looks for the artist page"""
import base64, io, json, os, sys
from PIL import Image
H = os.path.dirname(os.path.abspath(__file__)); D = sys.argv[1]
def pic(n, w):
    im = Image.open(f'{D}/{n}.png').convert('RGB'); im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    b = io.BytesIO(); im.save(b, 'WEBP', quality=80); return 'data:image/webp;base64,' + base64.b64encode(b.getvalue()).decode()
TABS = [
 ['look', 'Whole look', 'Four ways to open the page. Choose one.', 'The top of the page decides how the whole thing feels, and today it is the plainest part: a small circle and a line of gray text. I’d go with the big photo. It is the simplest of the four and works for almost every artist.'],
 ['play', 'Ways to play', 'Radio, Essentials, Only them and Every album.', 'Today these look like a settings list. They are the reason the page exists, so they should look like music.'],
 ['alb', 'Albums', 'How the covers are shown.', 'The covers are the best-looking thing on the page. I’d add the newest album on top and leave the row itself as it is.'],
 ['song', 'Songs and you', 'Top songs, your history and their influences.', 'This half scrolls like a phone book today. Shorter blocks with more character would fix that.'],
 ['one', 'One album', 'The page you get when you tap a cover. Choose one.', 'Both make the cover the star. I’d go with the color one, because every album then gets a page that feels like its own.'],
 ['fold', 'Open Fold', 'The wide screen.', 'Today the phone page is stretched, with a lot of empty space beside the photo.'],
]
C = [  # id, tab, picture, today, title, now, change, who, uses, watch out, size, pick
 ['W1', 'look', 'photo', 'today', 'The big photo', 'A small round photo with a line of text beside it.', 'The photo fills the top of the screen and fades into the page, with the name large over it and one round play button for the radio.', 'Spotify opens its artist pages with a large photo.', 'The artist photo Cyren already finds.', 'Some photos crop badly, and a few artists have none. Those would get the cover of their best-known album.', 'Medium', 1],
 ['W2', 'look', 'wall', 'today', 'The wall of covers', 'The covers only start halfway down.', 'All their covers lie tilted behind the photo, like posters on a bedroom wall.', '', 'The covers that are already on the page.', 'A newer artist with two albums would show the same covers again and again.', 'Medium', 0],
 ['W3', 'look', 'color', 'today', 'The color of their album', 'Every artist’s page has the same dark background.', 'The page takes its color from their most popular album, with the photo large and centered.', 'Apple Music and Spotify both tint pages from the cover.', 'The cover’s own colors.', 'Black and white covers give a gray page.', 'Medium', 0],
 ['W4', 'look', 'poster', 'today', 'The concert poster', 'The name is small, in the corner.', 'The name is huge, over a black and white photo on paper, with one orange dot.', '', 'The artist photo, turned black and white.', 'Long names need smaller letters, and the light paper is bright at night. The boldest of the four.', 'Bigger', 0],
 ['P1', 'play', 'tiles', 'today', 'Four colored tiles', 'One green button, then three gray rows.', 'Four tiles of the same size, each with its own color and the artist’s own covers peeking out.', '', 'Their covers and photo.', 'The shuffle button for Essentials would move inside Essentials.', 'Medium', 1],
 ['P2', 'play', 'round', 'today', 'Four round buttons', 'The ways to play take up half the first screen.', 'One short row of round buttons, so the albums move up.', '', 'The icons already there.', 'The explanations go away, so “Only them” is less clear the first time.', 'Small', 0],
 ['P3', 'play', 'facts', 'today', 'Three big numbers', 'How many albums they have is not shown.', 'Albums, years of music and songs you liked, as three large numbers.', '', 'The album list and your likes.', 'It pushes the play buttons down a little.', 'Small', 0],
 ['P4', 'play', 'bar', 'today2', 'Play stays in reach', 'Scroll down and only the name and the X stay.', 'The small photo, the name and a play button stay at the top while you scroll.', 'Spotify keeps its play button in view while you scroll.', 'Nothing new.', '', 'Small', 1],
 ['A1', 'alb', 'feat', 'today', 'The newest album first', 'New music hides somewhere in the row.', 'A wide card with the newest album, its color and a play button, above the rest.', 'Apple Music shows the latest release near the top.', 'The album list.', 'For an artist who stopped in 1982, I’d show their best-known album instead.', 'Small', 1],
 ['A2', 'alb', 'time', 'today2', 'A timeline', 'Most popular first, with the year in small gray text.', 'The albums run along a line from first to newest, with large years.', '', 'The same list that “Every album, in order” uses.', 'The most popular album is no longer the first one you see.', 'Medium', 0],
 ['A3', 'alb', 'disc', 'today2', 'Records in their sleeves', 'Plain square covers.', 'A record peeks out of each sleeve, and could slide out when you tap.', '', 'Drawn in the app, no pictures needed.', 'Fewer albums fit on the screen.', 'Medium', 0],
 ['S1', 'song', 'chart', 'today2', 'Top songs as a chart', 'Five songs in a plain list.', 'Large numbers, four songs at a time, and you swipe sideways for the next four.', 'Apple Music swipes its top songs sideways in the same way.', 'The songs already there.', 'The ⋯ menu moves to a long press.', 'Small', 1],
 ['S2', 'song', 'you', 'today2', 'You and the artist', 'A sentence and a row of tiny covers.', 'A card with your likes, plays and the month you first heard them, a fan of the covers you liked, and a tap that plays those songs.', '', 'Your own history in Cyren.', 'It only shows once you have liked or played them.', 'Medium', 1],
 ['S3', 'song', 'inf', 'today2', 'Where the sound comes from', 'Small circles marked “Their influences”.', 'Tall portraits you can swipe through. Tap one to open that artist’s page.', '', 'The influences and photos already there.', '', 'Small', 1],
 ['O1', 'one', 'albcolor', 'albtoday', 'The page takes the cover’s color', 'A small cover on the same dark page as everything else.', 'A large centered cover, with its color washing down behind the songs.', 'Apple Music and Spotify both do this.', 'The cover’s own colors.', '', 'Small', 1],
 ['O2', 'one', 'albdisc', 'albtoday', 'The record slides out', 'A small cover beside two lines of text.', 'The record sits half out of its sleeve, with a label in the cover’s color, and spins while the album plays.', '', 'Drawn in the app.', 'It stays still if your phone is set to reduce motion.', 'Medium', 0],
 ['F1', 'fold', 'fold', 'foldtoday', 'Two sides, like an open book', 'One column, with empty space beside the photo.', 'The photo, the name and the ways to play stay on the left. Albums and songs scroll on the right.', '', 'Nothing new.', 'It follows whichever look you choose for the top.', 'Medium', 1],
]
P = {n: pic(n, 900 if n.startswith('fold') else 520) for n in sorted({c[2] for c in C} | {c[3] for c in C} | {'all', 'all2', 'all3'})}
K = ['id', 'tab', 'img', 'was', 'title', 'today', 'change', 'like', 'uses', 'risk', 'size', 'pick']
t = open(H + '/template.html').read(); d = json.dumps({'tabs': TABS, 'items': [dict(zip(K, c)) for c in C], 'pics': P}, ensure_ascii=False).replace('<', '\\u003c')
assert '/*DATA*/null' in t; open(sys.argv[2], 'w').write(t.replace('/*DATA*/null', d)); print(len(C), 'ideas', len(d) // 1024, 'KB')
