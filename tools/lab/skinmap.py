"""skinmap.py out.jpg x0,y0,x1,y1 columns names...: that part (shares) of the skin maps, side by side with their names"""
import sys,cv2,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/lab/'; out,box,cols=sys.argv[1],[float(v) for v in sys.argv[2].split(',')],int(sys.argv[3]); t=[]
for n in sys.argv[4:]:
    b=np.fromfile(S+f'map_{n}.bin',np.uint8); w,h=np.frombuffer(b[:8].tobytes(),np.uint32); im=b[8:].reshape(h,w,4)[:,:,[2,1,0]]
    c=im[int(box[1]*h):int(box[3]*h),int(box[0]*w):int(box[2]*w)]; c=cv2.rotate(c,cv2.ROTATE_90_CLOCKWISE) if box[0]>.7 else c; c=cv2.resize(c,(380,int(380*c.shape[0]/c.shape[1])),interpolation=cv2.INTER_AREA); cv2.putText(c,n,(6,20),0,.6,(255,255,255),2); cv2.putText(c,n,(6,20),0,.6,(0,0,0),1); t.append(c)
while len(t)%cols: t.append(np.full_like(t[0],255))
cv2.imwrite(S+out,np.vstack([np.hstack(t[i:i+cols]) for i in range(0,len(t),cols)]),[cv2.IMWRITE_JPEG_QUALITY,90])
