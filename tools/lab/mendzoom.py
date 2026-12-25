# mendzoom.py key x0 y0 x1 y1 (shares of the view) …: photo | cut-out with the added parts in red, enlarged
import cv2,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/lab/'
a=sys.argv[1:]; t=[]
for i in range(0,len(a),5):
    k=a[i]; x0,y0,x1,y1=[float(v) for v in a[i+1:i+5]]; im=cv2.imread(S+f'mend_{k}.png'); n=im.shape[0]
    c=[im[int(y0*n):int(y1*n),int(x0*n)+o:int(x1*n)+o] for o in (0,n)]; c=[cv2.resize(q,(480,int(480*q.shape[0]/q.shape[1])),interpolation=cv2.INTER_CUBIC) for q in c]
    r=np.hstack(c); cv2.putText(r,k,(8,28),0,.9,(0,255,255),2); t.append(r)
H=max(r.shape[0] for r in t); t=[cv2.copyMakeBorder(r,0,H-r.shape[0],0,0,0) for r in t]
if len(t)%2: t.append(np.zeros_like(t[0]))
cv2.imwrite(S+'mz.jpg',np.vstack([np.hstack(t[i:i+2]) for i in range(0,len(t),2)]),[1,90])
