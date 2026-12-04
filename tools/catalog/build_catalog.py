import json, re, sys
cat = json.load(open(sys.argv[1]))
kk = json.load(open('ko_killerPerks.json')); ks = json.load(open('ko_survivorPerks.json')); misc = json.load(open('ko_misc.json'))
norm = lambda s: re.sub(r'[^A-Z0-9]', '', s.upper().replace('Â','A').replace('É','E').replace('À','A').replace('FORESEEN', 'FORSEEN'))
def mk(d):
    out = {}
    for k, v in d.items():
        out[norm(k)] = v; out[norm(re.sub(r'^HEX:\s*', '', k))] = v
    return out
nk, ns = mk(kk), mk(ks)
unmatched = []
def ko_perk(en, table):
    for key in (norm(en), norm(re.sub(r'^Hex:\s*', '', en))):
        if key in table: return table[key]
    unmatched.append(en); return None
out = {'_note': '게임 요소 사전. 키는 한글 공식 명칭(나무위키 기준, 없으면 영문). en은 데바데 위키 영문명, icon은 icons/ 아래 경로. 아이콘 출처: deadbydaylight.wiki.gg, 권리는 Behaviour Interactive.'}
def put(kind, name, entry):
    out.setdefault(kind, {})
    if name in out[kind]: name = f"{name} ({entry['en']})"
    out[kind][name] = entry
for i, k in enumerate(cat['killers']):
    ko = misc['killers'][i] if i < len(misc['killers']) else None
    put('killers', ko or k['en'], {'en': k['en'], 'icon': k.get('icon')})
for kind, table in (('killerPerks', nk), ('survivorPerks', ns)):
    for p in sorted(cat[kind], key=lambda e: e['en']):
        ko = ko_perk(p['en'], table)
        put(kind, ko or p['en'], {'en': p['en'], 'icon': p.get('icon')})
for kind in ('killerAddons', 'items', 'itemAddons', 'offerings'):
    for e in sorted(cat[kind], key=lambda e: e['en']):
        ent = {'en': e['en'], 'icon': e.get('icon'), 'rarity': e.get('rarity')}
        if kind in ('items', 'itemAddons'): ent['category'] = e.get('category')
        if kind == 'killerAddons':
            kidx = [k['en'] for k in cat['killers']].index(e['killer']) if e['killer'] in [k['en'] for k in cat['killers']] else None
            ent['killer'] = misc['killers'][kidx] if kidx is not None else e['killer']
        put(kind, e['en'], ent)
for m in cat['maps']:
    ko = misc['maps'].get(m['en'].lower())
    realm = misc['maps'].get((m['realm'] or '').lower()) or m['realm']
    if not ko: unmatched.append('map:' + m['en'])
    put('maps', f"{realm} - {ko or m['en']}", {'en': f"{m['realm']} - {m['en']}"})
json.dump(out, open(sys.argv[2], 'w'), ensure_ascii=False, indent=1)
print('unmatched', len(unmatched), unmatched)
print({k: len(v) for k, v in out.items() if k != '_note'})
