import json,re,urllib.request,unicodedata,sys,os
from PIL import Image,ImageDraw,ImageFilter
import random
UA={'User-Agent':'dbd-scrim-fan-site/0.1 (non-commercial fan stats page)'}
u=json.load(open('portraits.json'))
names=json.load(open('killer_names.json'))
norm=lambda s:re.sub(r'[^a-z]','',unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower())
slug=lambda s:re.sub(r'[^a-z0-9]+','-',s.lower()).strip('-')
def get(url,path):
    if not os.path.exists(path): open(path,'wb').write(urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=60).read())
    return Image.open(path)
S=512
def synth_bg():
    random.seed(7)
    bg=Image.new('RGB',(S,S))
    px=bg.load()
    for y in range(S):
        for x in range(S):
            dx,dy=(x-S*.5)/S,(y-S*.35)/S; r=(dx*dx+dy*dy)**.5
            t=max(0,1-r*1.6)
            px[x,y]=(int(14+30*t),int(18+38*t),int(26+50*t))
    fog=Image.new('L',(S,S),0); d=ImageDraw.Draw(fog)
    for _ in range(90):
        x=random.randint(-40,S+40); y=random.randint(int(S*.78),S+40); rr=random.randint(30,90)
        d.ellipse([x-rr,y-rr,x+rr,y+rr],fill=random.randint(60,150))
    for _ in range(40):
        x=random.randint(0,S); y=random.randint(0,int(S*.6)); rr=random.randint(40,110)
        d.ellipse([x-rr,y-rr,x+rr,y+rr],fill=random.randint(8,22))
    fog=fog.filter(ImageFilter.GaussianBlur(40))
    red=Image.new('RGB',(S,S),(170,30,20)); smoke=Image.new('RGB',(S,S),(70,80,95))
    fl=fog.point(lambda v:v if v>30 else 0)
    bg=Image.composite(red,bg,fl.point(lambda v:min(200,int(v*0.9))))
    return bg
def brackets(im):
    d=ImageDraw.Draw(im); L,w,m=int(S*.07),max(2,S//160),int(S*.035); c=(225,225,225)
    for (x,y,sx,sy) in [(m,m,1,1),(S-m,m,-1,1),(m,S-m,1,-1),(S-m,S-m,-1,-1)]:
        d.line([(x,y),(x+sx*L,y)],fill=c,width=w); d.line([(x,y),(x,y+sy*L)],fill=c,width=w)
    return im
os.makedirs('raw_portraits',exist_ok=True)
res={}
for en in names:
    key=norm(en)
    pn=[k for k in u if k.endswith('_Portrait.png') and norm(k.split('_')[1])==key]
    assert len(pn)==1,(en,pn)
    kid=pn[0][:3]
    a=f'{kid}_charPreview_portrait.png'
    if a in u:
        im=get(u[a],'raw_portraits/'+a).convert('RGB').resize((S,S),Image.LANCZOS); kind='A'
    else:
        p=get(u[pn[0]],'raw_portraits/'+pn[0]).convert('RGBA').resize((int(S*1.08),int(S*1.08)),Image.LANCZOS)
        bg=synth_bg().convert('RGBA'); bg.alpha_composite(p,((S-p.width)//2,S-p.height)); im=brackets(bg.convert('RGB')); kind='synth'
    out=f'../../icons/killers/{slug(en)}.webp'; im.resize((256,256),Image.LANCZOS).save(out,'WEBP',quality=82)
    res[en]=kind; print(en,kid,kind)
json.dump(res,open('portrait_kinds.json','w'))
