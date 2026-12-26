"""browval.py pack key...: how dark and how warm brows are against the forehead above them, photo / avatar in its light / studio (near face pictures; brow outlines from the face marks)"""
import sys,glob,json,struct,cv2,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/'; pack=sys.argv[1]
lin=lambda v: np.where(v<=.04045,v/12.92,((v+.055)/1.055)**2.4)
BR=[[70,63,105,66,107,55,65,52,53,46],[336,296,334,293,300,276,283,282,295,285]]
for k in sys.argv[2:]:
    G=pack.startswith('@')  # @g1: the pictures of the gallery instead of near.cjs
    box=json.load(open(f'{S}build/gallery/{pack[1:]}/raw/{k}.json'))['crop'] if G else (lambda c: c.get('face',c)['crop'])(json.load(open(f'{S}lab/crops_{k}.json'))); m=np.array(json.load(open(f'{S}lab/marks_{k}.json')))
    p=cv2.imread(sorted(glob.glob(f'{S}photos/real/{k}_*'))[0]); h,w=p.shape[:2]
    ims={'photo':(p,lambda q:q)}
    for l in ('photo','studio'):
        a=cv2.imread(f'{S}build/gallery/{pack[1:]}/raw/{k}_face_{l}.png' if G else f'{S}build/scan/shots/{pack}_{k}_near_face_{l}.png')
        if a is None: continue
        H,W=a.shape[:2]; ims['own '+l]=(a,lambda q,H=H,W=W: np.stack([(q[:,0]/w-box[0])/(box[2]-box[0])*W,(q[:,1]/h-box[1])/(box[3]-box[1])*H],1))
    for n,(im,f) in ims.items():
        out=[]
        for ids in BR:
            q=f(m[ids]); up=q.copy(); up[:,1]-=1.1*(q[:,1].max()-q[:,1].min())
            def mean(poly,part):
                M=np.zeros(im.shape[:2],np.uint8); cv2.fillPoly(M,[np.round(poly).astype(int)],1); v=lin(im[M>0][:,::-1]/255.); y=v@[.2126,.7152,.0722]; s=np.argsort(y); s=s[:max(3,int(len(s)*part))]; return np.log(v[s].mean(0)+.002)
            a,b=mean(q,.5),mean(up,1.); d=a-b; out.append(f'level {d@[.2126,.7152,.0722]:+.2f} warm {(d[0]-d[2])/2:+.2f} rosy {(d[0]+d[2])/4-d[1]/2:+.2f}')
        print(k,n.ljust(10),' | '.join(out))
