"""python near.py out.jpg what keys... -- names...: a row per person: the photo's crop, then the avatar's (near.cjs) for every name, in each light"""
import cv2,json,glob,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad'; a=sys.argv[1:]; out,what=a[:2]; i=a.index('--'); keys,names=a[2:i],a[i+1:]; rows=[]
for k in keys:
    c=json.load(open(f'{S}/lab/crops_{k}.json'))[what]; W,H=c['size']; x0,y0,x1,y1=c['crop']
    p=cv2.imread(sorted(glob.glob(f'{S}/photos/real/{k}*'))[0]); h,w=p.shape[:2]
    m=np.float32([[W/((x1-x0)*w),0,-x0*w*W/((x1-x0)*w)],[0,H/((y1-y0)*h),-y0*h*H/((y1-y0)*h)]])
    row=[cv2.warpAffine(p,m,(W,H),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)]
    for n in names:
        for l in ('photo','studio'):
            r=cv2.imread(f'{S}/build/scan/shots/{n}_{k}_near_{what}_{l}.png'); row.append(np.zeros((H,W,3),np.uint8) if r is None else cv2.resize(r,(W,H)))
    rows.append(np.hstack(row))
cv2.imwrite(out,np.vstack(rows),[1,92]); print(np.vstack(rows).shape)
