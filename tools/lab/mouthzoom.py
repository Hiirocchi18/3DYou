# mouthzoom.py <gallery> <key> [zoom]: the mouth in the photo, in the photo's light and in the studio
import cv2,numpy as np,glob,json,sys,struct
S='/tmp/claude-0/s/339152170138/scratchpad/'
g,k=sys.argv[1:3]; R=f'{S}build/gallery/{g}/raw/'
ph=cv2.imread(glob.glob(S+f'photos/real/{k}*')[0]); j=json.load(open(f'{R}{k}.json')); h,w=ph.shape[:2]; c=j['crop']
f=ph[max(0,int(c[1]*h)):int(c[3]*h),max(0,int(c[0]*w)):int(c[2]*w)]
N=1800
ims=[cv2.resize(f,(N,N),interpolation=cv2.INTER_CUBIC)]+[cv2.resize(cv2.imread(f'{R}{k}_face_{t}.png'),(N,N),interpolation=cv2.INTER_CUBIC) for t in ('photo','studio')]
x0,y0,x1,y1=[float(v)*N for v in sys.argv[3].split(',')] if len(sys.argv)>3 else (.3*N,.5*N,.7*N,.8*N)
row=np.hstack([i[int(y0):int(y1),int(x0):int(x1)] for i in ims]); s=1950/row.shape[1]; row=cv2.resize(row,None,fx=s,fy=s,interpolation=cv2.INTER_AREA)
cv2.imwrite(S+'lab/mz.png',row); print(row.shape)
