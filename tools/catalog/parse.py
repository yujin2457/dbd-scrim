import re, json
L = open('Datatable_Loadout.lua', encoding='utf-8').read()
D = open('Datatable.lua', encoding='utf-8').read()
I = open('Datatable_Icons.lua', encoding='utf-8').read()

def block(src, name):
    i = src.index(name + ' = {')
    depth = 0
    for j in range(i, len(src)):
        c = src[j]
        if c == '{': depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0: return src[i:j+1]
def strip_comments(s):
    return re.sub(r'--\[\[.*?\]\]|--[^\n]*', '', s, flags=re.S)

def keyed(src, name):
    b = strip_comments(block(src, name))
    out = {}
    for m in re.finditer(r'\[\s*"((?:[^"\\]|\\.)*)"\s*\]\s*=\s*\{([^\n]*)', b):
        out[m.group(1).replace('\\"', '"')] = m.group(2)
    return out
def num(body, key):
    m = re.search(r'\b' + key + r'\s*=\s*(-?\d+)', body); return int(m.group(1)) if m else None
def flag(body, key):
    return re.search(r'\b' + key + r'\s*=\s*true', body) is not None
def s(body, key):
    m = re.search(r'\b' + key + r'\s*=\s*["\']([^"\']*)["\']', body); return m.group(1) if m else None

icons = {}
ib = strip_comments(block(I, 'p.icons'))
for m in re.finditer(r'\[\s*"((?:[^"\\]|\\.)*)"\s*\]\s*=\s*(\{[^\n]*|"[^"]*")', ib):
    k, v = m.group(1).replace('\\"', '"'), m.group(2)
    if v.startswith('"'): icons[k] = ('alias', v.strip('"'))
    else:
        f = s(v, 'iconFile')
        if f: icons[k] = ('file', f)
def icon_of(name, depth=0):
    e = icons.get(name)
    if not e or depth > 3: return None
    return e[1] if e[0] == 'file' else icon_of(e[1], depth + 1)

# killers
kb = strip_comments(block(D, 'killers'))
killers = {}
for m in re.finditer(r'\{id\s*=\s*(\d+),\s*name\s*=\s*"([^"]+)"', kb):
    killers[int(m.group(1))] = m.group(2)
cat = {'killers': [], 'killerPerks': [], 'survivorPerks': [], 'killerAddons': [], 'items': [], 'itemAddons': [], 'offerings': [], 'maps': []}
for kid, n in sorted(killers.items()):
    cat['killers'].append({'en': 'The ' + n, 'id': kid, 'iconFile': icon_of(n)})
for n, b in keyed(L, 'p.perks').items():
    if flag(b, 'unused'): continue
    ct = s(b, 'charType')
    cat['killerPerks' if ct == 'K' else 'survivorPerks'].append({'en': n, 'iconFile': icon_of(n)})
for n, b in keyed(L, 'p.items').items():
    if flag(b, 'unused') or flag(b, 'deprecated'): continue
    cat['items'].append({'en': n, 'rarity': num(b, 'rarity'), 'category': num(b, 'category'), 'iconFile': icon_of(n)})
for n, b in keyed(L, 'p.offerings').items():
    if flag(b, 'unused') or flag(b, 'deprecated'): continue
    cat['offerings'].append({'en': n, 'rarity': num(b, 'rarity'), 'iconFile': icon_of(n)})
for n, b in keyed(L, 'p.addons').items():
    if flag(b, 'unused') or flag(b, 'deprecated') or flag(b, 'unusedVisible'): continue
    k = num(b, 'killer')
    if k: cat['killerAddons'].append({'en': n, 'rarity': num(b, 'rarity'), 'killer': 'The ' + killers.get(k, '?'), 'iconFile': icon_of(n)})
    else: cat['itemAddons'].append({'en': n, 'rarity': num(b, 'rarity'), 'category': num(b, 'itemsCategory'), 'iconFile': icon_of(n)})
rb = strip_comments(block(D, 'realms'))
realms = {int(m.group(1)): m.group(2) for m in re.finditer(r'\{id\s*=\s*(\d+),\s*name\s*=\s*"([^"]+)"', rb)}
mb = strip_comments(block(D, 'maps'))
for m in re.finditer(r'\{id\s*=\s*(\d+),\s*name\s*=\s*"([^"]+)"[^\n]*?realm\s*=\s*(\d+)', mb):
    cat['maps'].append({'en': m.group(2), 'realm': realms.get(int(m.group(3)))})
json.dump(cat, open('catalog_en.json', 'w'), ensure_ascii=False, indent=1)
for k, v in cat.items():
    print(k, len(v), 'no icon:', sum(1 for e in v if k != 'maps' and not e.get('iconFile')))
