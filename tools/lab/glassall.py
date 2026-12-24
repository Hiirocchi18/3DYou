"""glassall.py out.png keys...: the lab pictures of traced glasses side by side (photo and outline only)"""
import os,sys
from PIL import Image
S='/tmp/claude-0/s/339152170138/scratchpad/lab/'; ims=[]
for k in sys.argv[2:]:
    f=S+f'glass_{k}.png' if os.path.exists(S+f'glass_{k}.png') else S+f'glassdebug_{k}.png'
    if os.path.exists(f): i=Image.open(f).convert('RGB'); ims.append(i.crop((0,0,i.width,min(i.height,800))))
out=Image.new('RGB',(sum(i.width for i in ims)+10*len(ims),800)); x=0
for i in ims: out.paste(i,(x,0)); x+=i.width+10
k=min(1,2100/out.width); out=out.resize((int(out.width*k),int(out.height*k)),Image.LANCZOS); out.save(S+sys.argv[1]); print(out.size)
