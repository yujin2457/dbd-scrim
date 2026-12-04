import json, re, time, urllib.request, urllib.parse, io, os, sys
from PIL import Image
UA = {'User-Agent': 'dbd-scrim-fan-site/0.1 (non-commercial fan stats page)'}
API = 'https://deadbydaylight.wiki.gg/api.php'
cat = json.load(open('catalog_en.json'))
OUT = sys.argv[1]
def get(url):
    for a in range(4):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()
        except Exception as e:
            time.sleep(2 * (a + 1)); err = e
    raise err
files = sorted({e['iconFile'] for k, v in cat.items() for e in v if e.get('iconFile')})
urls = {}
for i in range(0, len(files), 50):
    chunk = files[i:i+50]
    q = urllib.parse.urlencode({'action': 'query', 'titles': '|'.join('File:' + f for f in chunk), 'prop': 'imageinfo', 'iiprop': 'url', 'format': 'json'})
    d = json.loads(get(API + '?' + q))
    norm = {n['to']: n['from'] for n in d['query'].get('normalized', [])}
    for p in d['query']['pages'].values():
        if 'imageinfo' in p:
            t = norm.get(p['title'], p['title'])
            urls[t[5:]] = p['imageinfo'][0]['url']
    time.sleep(0.3)
print('urls', len(urls), 'of', len(files), flush=True)
slug = lambda s: re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')
from concurrent.futures import ThreadPoolExecutor
jobs = []
for k, v in cat.items():
    if k == 'maps': continue
    os.makedirs(f'{OUT}/{k}', exist_ok=True)
    for e in v:
        f = e.get('iconFile'); u = urls.get(f) or urls.get(f.replace('_', ' ')) if f else None
        if not u: e['icon'] = None; continue
        path = f'{k}/{slug(e["en"])}.webp'
        e['icon'] = 'icons/' + path
        if not os.path.exists(f'{OUT}/{path}'): jobs.append((u, path))
print('to fetch', len(jobs), flush=True)
def work(j):
    u, path = j
    try:
        img = Image.open(io.BytesIO(get(u))).convert('RGBA')
        img.thumbnail((96, 96), Image.LANCZOS)
        img.save(f'{OUT}/{path}', 'WEBP', quality=88, method=4)
    except Exception as ex:
        print('fail', path, ex, flush=True)
with ThreadPoolExecutor(6) as ex:
    for n, _ in enumerate(ex.map(work, jobs)):
        if n % 200 == 0: print(n, flush=True)
done = len(jobs)
json.dump(cat, open('catalog_en_icons.json', 'w'), ensure_ascii=False, indent=1)
print('done', done)
