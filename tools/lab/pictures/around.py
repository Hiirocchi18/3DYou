"""around.py out.jpg name light count keys...: the pictures of around.cjs, one row per person"""
import cv2,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/build/scan/shots/'; out,name,light,count=sys.argv[1:5]; rows=[]
for k in sys.argv[5:]:
    r=[cv2.imread(f'{S}{name}_{k}_around_{light}_{n}.png') for n in range(int(count))]; rows.append(np.hstack([i for i in r if i is not None]))
w=min(r.shape[1] for r in rows); a=np.vstack([r[:,:w] for r in rows]); s=min(1,2000/a.shape[1]); a=cv2.resize(a,None,fx=s,fy=s,interpolation=cv2.INTER_AREA); cv2.imwrite(out,a,[1,92]); print(a.shape)
