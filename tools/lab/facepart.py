"""facepart.py out.jpg gallery key:x0,y0,x1,y1 ...: a part of the face picture (shares) in photo | photo light | studio, the photo aligned by padding"""
import sys,glob,json,cv2,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/'; out,g=sys.argv[1:3]; rows=[]
for a in sys.argv[3:]:
    k,b=a.split(':'); f=[float(v) for v in b.split(',')]; box=json.load(open(f'{S}build/gallery/{g}/raw/{k}.json'))['crop']; p=cv2.imread(sorted(glob.glob(f'{S}photos/real/{k}_*'))[0]); h,w=p.shape[:2]
    X0,Y0,X1,Y1=[int(v) for v in (box[0]*w,box[1]*h,box[2]*w,box[3]*h)]; P=max(0,-X0,-Y0,X1-w,Y1-h); q=cv2.copyMakeBorder(p,P,P,P,P,cv2.BORDER_CONSTANT,value=(255,255,255)); face=q[Y0+P:Y1+P,X0+P:X1+P]
    ims=[face]+[cv2.imread(f'{S}build/gallery/{g}/raw/{k}_face_{l}.png') for l in ('photo','studio')]; r=[]
    for i in ims:
        H,W=i.shape[:2]; c=i[int(f[1]*H):int(f[3]*H),int(f[0]*W):int(f[2]*W)]; r.append(cv2.resize(c,(int(520*(f[2]-f[0])/(f[3]-f[1])*W/H) if i is not face else int(520*(f[2]-f[0])/(f[3]-f[1])),520),interpolation=cv2.INTER_AREA if c.shape[0]>520 else cv2.INTER_CUBIC))
    rows.append(np.hstack(r))
W=max(r.shape[1] for r in rows); cv2.imwrite(f'{S}lab/{out}',np.vstack([np.pad(r,((0,0),(0,W-r.shape[1]),(0,0)),constant_values=255) for r in rows]),[cv2.IMWRITE_JPEG_QUALITY,92])
