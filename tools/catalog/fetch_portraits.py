import json,re,unicodedata,os,sys
from PIL import Image
u=json.load(open('portraits.json'));names=json.load(open('killer_names.json'))
OUT=sys.argv[1] if len(sys.argv)>1 else '../../icons/killers'; os.makedirs('raw_portraits',exist_ok=True)
norm=lambda s:re.sub(r'[^a-z]','',unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower())
slug=lambda s:re.sub(r'[^a-z0-9]+','-',s.lower()).strip('-')
import urllib.request
W,H=404,493
bg0=Image.open('killer_bg.png').convert('RGBA').resize((W,H),Image.LANCZOS)
for en in names:
    pn=[k for k in u if k.endswith('_Portrait.png') and norm(k.split('_')[1])==norm(en)][0]
    p='raw_portraits/'+pn
    if not os.path.exists(p): open(p,'wb').write(urllib.request.urlopen(urllib.request.Request(u[pn],headers={'User-Agent':'dbd-scrim-fan-site/0.1'})).read())
    im=Image.open(p).convert('RGBA'); bb=im.getbbox(); im=im.crop(bb)
    ph=int(H*0.88); pw=int(im.width*ph/im.height)
    if pw<int(W*0.80): pw=int(W*0.80); ph=int(im.height*pw/im.width)
    im=im.resize((pw,ph),Image.LANCZOS)
    mw,mh=int(W*0.90),int(H*0.90)
    if pw>mw: l=(pw-mw)//2; im=im.crop((l,0,l+mw,ph)); pw=mw
    if ph>mh: im=im.crop((0,ph-mh,pw,ph)); ph=mh
    bg=bg0.copy(); bg.alpha_composite(im,((W-pw)//2,int(H*0.948)-ph))
    bg.convert('RGB').resize((240,293),Image.LANCZOS).save(f'{OUT}/{slug(en)}.webp','WEBP',quality=85)
