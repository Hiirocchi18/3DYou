# handstat.py keys…: per hand the median colour of its skin, and what a rule against that median calls foreign (blue), with a picture
import json, sys, numpy as np
from PIL import Image
S='/tmp/claude-0/s/339152170138/scratchpad/lab/hands/'
def dilate(m,n):
    for _ in range(n):
        q=m.copy(); q[1:]|=m[:-1]; q[:-1]|=m[1:]; q[:,1:]|=m[:,:-1]; q[:,:-1]|=m[:,1:]; m=q
    return m
rows=[]
for k in sys.argv[1:]:
    m=json.load(open(S+k+'.json')); d=np.fromfile(S+k+'.f32',np.float32).reshape(m['h'],m['w'],8)
    rgb=np.clip(d[...,4:7],0,1); im=(np.where(rgb<=0.0031308,rgb*12.92,1.055*rgb**(1/2.4)-0.055)*255).astype(np.uint8)
    lv,wa,ro=d[...,0],d[...,1],d[...,2]; sk=d[...,3]>0.5
    for s in (1,2):
        h=d[...,7]==s
        if h.sum()<30: continue
        q=dilate(h,5)&sk
        if q.sum()<40: print(k,'lr'[s-1],'hidden'); continue
        ml,mw,mr=[np.median(v[q]) for v in (lv,wa,ro)]
        dl,dw,dr=lv-ml,wa-mw,ro-mr
        # expected hue at a darkness: a line through the skin of this hand, robustly
        f=q&(((dl<-1.2)&(dw<-0.12))|(dr<-0.10-0.05*np.clip(dl,0,1))|((dl<-1.9)&(dw<0.05)))
        print(k,'lr'[s-1],int(q.sum()),'median',round(float(ml),2),round(float(mw),2),round(float(mr),2),'foreign',int(f.sum()),
          'dl',np.percentile(dl[q],[1,5,25,75,95,99]).round(2),'dw',np.percentile(dw[q],[1,5,25,75,95,99]).round(2),'dr',np.percentile(dr[q],[1,5,25,75,95,99]).round(2))
        ys,xs=np.nonzero(q); y0,y1,x0,x1=max(0,ys.min()-5),ys.max()+6,max(0,xs.min()-5),xs.max()+6
        z=max(1,round(300/max(y1-y0,x1-x0))); a=im[y0:y1,x0:x1]; b=a.copy(); g=q[y0:y1,x0:x1]; b[~g]=b[~g]//4; b[f[y0:y1,x0:x1]]=(30,60,255); c=a.copy(); c[h[y0:y1,x0:x1]]=(c[h[y0:y1,x0:x1]]*0.6+np.array([0,90,0])).astype(np.uint8)
        rows.append([Image.fromarray(v).resize((v.shape[1]*z,v.shape[0]*z),0) for v in (a,b,c)])
if rows:
    cw=max(p.width for r in rows for p in r); H=[max(p.height for p in r) for r in rows]; n=2
    o=Image.new('RGB',(cw*3*n,sum(max(H[i:i+n]) for i in range(0,len(H),n)))); y=0
    for i in range(0,len(rows),n):
        for j,r in enumerate(rows[i:i+n]):
            for t,p in enumerate(r): o.paste(p,((j*3+t)*cw,y))
        y+=max(H[i:i+n])
    o.save(S+'show.png'); print(o.size)
