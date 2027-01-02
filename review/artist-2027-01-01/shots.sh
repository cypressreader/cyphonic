# photographs every look: bash shots.sh [LK=photo,wall]   (real covers and photos, kept in the scratchpad)
cd "$(dirname "$0")/../.."; python3 - <<P
s=open('tests/run.js').read();i=s.index("  tests['art1: looking up")
open('tests/_l$$.js','w').write(s[:i]+open('review/artist-2027-01-01/shots.js').read()+s[i:])
P
NODE_NO_WARNINGS=1 NODE_USE_ENV_PROXY=1 timeout 110 node tests/_l$$.js --only='LOOK real'; rm -f tests/_l$$.js
