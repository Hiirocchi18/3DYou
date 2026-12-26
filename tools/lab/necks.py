"""necks.py out.jpg gallery key:x0,y0,x1,y1 ...: the same part (shares of the picture) of photo, photo light, studio, one row each"""
import sys,glob,json,cv2,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/'; out,g=sys.argv[1:3]; rows=[]
for a in sys.argv[3:]:
    k,b=a.split(':'); x0,y0,x1,y1=[float(v) for v in b.split(',')]
    ims=[cv2.imread(sorted(glob.glob(f'{S}photos/real/{k}_*'))[0])]+[cv2.imread(f'{S}build/gallery/{g}/raw/{k}_photo_{l}.png') for l in ('photo','studio')]
    r=[]
    for i in ims:
        h,w=i.shape[:2]; c=i[int(y0*h):int(y1*h),int(x0*w):int(x1*w)]; r.append(cv2.resize(c,(int(c.shape[1]*520/c.shape[0]),520),interpolation=cv2.INTER_AREA if c.shape[0]>520 else cv2.INTER_CUBIC))
    rows.append(np.hstack(r))
W=max(r.shape[1] for r in rows); cv2.imwrite(f'{S}lab/{out}',np.vstack([np.pad(r,((0,0),(0,W-r.shape[1]),(0,0)),constant_values=255) for r in rows]),[cv2.IMWRITE_JPEG_QUALITY,90])
