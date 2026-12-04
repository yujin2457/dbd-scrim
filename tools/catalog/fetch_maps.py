# 맵 사진: 위키 맵 문서의 대표 이미지를 받아 320px webp로 저장하고 catalog.json의 맵 항목에 icon을 붙인다.
#   python3 fetch_maps.py ../../icons ../../data/catalog.json
import json, re, io, os, sys, urllib.request, urllib.parse
from PIL import Image
UA = {'User-Agent': 'dbd-scrim-fan-site/0.1 (non-commercial fan stats page)'}
OUT, CAT = sys.argv[1], sys.argv[2]
cat = json.load(open(CAT))
slug = lambda s: re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')
entries = list(cat['maps'].values())
names = [e['en'].split(' - ', 1)[1] for e in entries]
src = {}
for i in range(0, len(names), 40):
    q = urllib.parse.urlencode({'action': 'query', 'titles': '|'.join(names[i:i+40]), 'prop': 'pageimages', 'piprop': 'original', 'redirects': 1, 'format': 'json'})
    d = json.loads(urllib.request.urlopen(urllib.request.Request('https://deadbydaylight.wiki.gg/api.php?' + q, headers=UA), timeout=60).read())
    back = {}
    for k in ('normalized', 'redirects'):
        for n in d['query'].get(k, []): back[n['to']] = back.get(n['from'], n['from'])
    for p in d['query']['pages'].values():
        if p.get('original'): src[back.get(p['title'], p['title'])] = p['original']['source']
os.makedirs(f'{OUT}/maps', exist_ok=True)
for e, n in zip(entries, names):
    if n not in src: continue
    path = f'maps/{slug(n)}.webp'
    if not os.path.exists(f'{OUT}/{path}'):
        img = Image.open(io.BytesIO(urllib.request.urlopen(urllib.request.Request(src[n], headers=UA), timeout=60).read())).convert('RGB')
        img.thumbnail((360, 360), Image.LANCZOS)
        img.save(f'{OUT}/{path}', 'WEBP', quality=82, method=4)
    e['icon'] = 'icons/' + path
json.dump(cat, open(CAT, 'w'), ensure_ascii=False, indent=1)
print('maps with image:', sum(1 for e in entries if e.get('icon')), '/', len(entries))
