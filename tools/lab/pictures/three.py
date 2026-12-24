"""python three.py out.jpg part height name keys...: photo, avatar in the photo's light, avatar in studio light."""
import cv2,json,glob,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad'; out,part,H,name,*keys=sys.argv[1:]; H=int(H); rows=[]
for k in keys:
    p=cv2.imread(sorted(glob.glob(f'{S}/photos/real/{k}*'))[0]); x0,y0,x1,y1=json.load(open(f'{S}/build/scan/shots/{name}_{k}_match.json'))[part]
    row=[]
    for i in [p]+[cv2.imread(f'{S}/build/scan/shots/{name}_{k}_match{e}.png') for e in ('','_studio')]:
        if i is None: i=np.zeros_like(p)
        h,w=i.shape[:2]; cx,cy=(x0+x1)/2*w,(y0+y1)/2*h; rx,ry=(x1-x0)*w*.62,(y1-y0)*h*.56
        if part=='head': rx=ry=max(rx,ry)*1.25
        q=i[int(max(0,cy-ry)):int(min(h,cy+ry)),int(max(0,cx-rx)):int(min(w,cx+rx))]; row.append(cv2.resize(q,(int(H*q.shape[1]/q.shape[0]),H),interpolation=cv2.INTER_AREA if q.shape[0]>H else cv2.INTER_CUBIC))
    rows.append(np.hstack(row))
if part!='head': rows=[np.hstack(rows)]
W=max(r.shape[1] for r in rows); cv2.imwrite(out,np.vstack([np.pad(r,((0,0),(0,W-r.shape[1]),(0,0))) for r in rows]),[1,90])
