"""draw.py poses.json out.jpg: every variant's arms and legs over the photo, one row per person"""
import cv2,json,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad'
d=json.load(open(sys.argv[1])); rows=[]
L=[(11,13),(13,15),(12,14),(14,16),(11,12),(11,23),(12,24),(23,24),(23,25),(25,27),(24,26),(26,28)]
for k,r in d.items():
    im=cv2.imread(f"{S}/photos/real/{r['file']}"); row=[]
    good=[o for o in r['out'] if 'pts' in o]
    P0=np.array([o['pts'] for o in good])[:,11:17,:2].reshape(-1,2); lo=P0.min(0)-90*im.shape[0]/1440; hi=P0.max(0)+90*im.shape[0]/1440
    x0,y0=np.maximum(0,lo).astype(int); x1,y1=np.minimum([im.shape[1],im.shape[0]],hi).astype(int)
    for o in r['out']:
        c=im.copy()
        if 'pts' in o:
            P=[(int(x),int(y)) for x,y,v in o['pts']]
            t=max(1,int(im.shape[0]/500))
            for a,b in L: cv2.line(c,P[a],P[b],(0,255,0) if a%2 else (0,0,255),t)
            for i in (13,14,15,16): cv2.circle(c,P[i],t*2,(255,255,0),-1)
        c=c[y0:y1,x0:x1]; z=320/c.shape[0]; c=cv2.resize(c,None,fx=z,fy=z); cv2.putText(c,o['name'],(5,18),0,.55,(0,255,255),2); row.append(c)
    w=max(c.shape[1] for c in row); rows.append(np.hstack([cv2.copyMakeBorder(c,0,0,0,w-c.shape[1],cv2.BORDER_CONSTANT) for c in row]))
W=max(r.shape[1] for r in rows); cv2.imwrite(sys.argv[2],np.vstack([cv2.copyMakeBorder(r,0,6,0,W-r.shape[1],cv2.BORDER_CONSTANT) for r in rows]),[1,88])
