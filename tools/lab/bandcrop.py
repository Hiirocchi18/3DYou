"""bandcrop.py out.jpg pack key:x0,y0,x1,y1 ...: a part of the face crop (shares) in photo | photo light | studio, from near.cjs or @gallery"""
import sys,glob,json,cv2,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/'; out,pack=sys.argv[1:3]; rows=[]; G=pack.startswith('@')
for a in sys.argv[3:]:
    k,b=a.split(':'); X0,Y0,X1,Y1=[float(v) for v in b.split(',')]
    box=json.load(open(f'{S}build/gallery/{pack[1:]}/raw/{k}.json'))['crop'] if G else (lambda c: c.get('face',c)['crop'])(json.load(open(f'{S}lab/crops_{k}.json')))
    p=cv2.imread(sorted(glob.glob(f'{S}photos/real/{k}_*'))[0]); h,w=p.shape[:2]; bw,bh=box[2]-box[0],box[3]-box[1]
    r=[p[max(0,int((box[1]+Y0*bh)*h)):int((box[1]+Y1*bh)*h),max(0,int((box[0]+X0*bw)*w)):int((box[0]+X1*bw)*w)]]
    for l in ('photo','studio'):
        i=cv2.imread(f'{S}build/gallery/{pack[1:]}/raw/{k}_face_{l}.png' if G else f'{S}build/scan/shots/{pack}_{k}_near_face_{l}.png'); H,W=i.shape[:2]; r.append(i[int(Y0*H):int(Y1*H),int(X0*W):int(X1*W)])
    rows.append(np.hstack([cv2.resize(i,(int(i.shape[1]*600/i.shape[0]),600),interpolation=cv2.INTER_AREA if i.shape[0]>600 else cv2.INTER_CUBIC) for i in r]))
W=max(r.shape[1] for r in rows); cv2.imwrite(f'{S}lab/{out}',np.vstack([np.pad(r,((0,0),(0,W-r.shape[1]),(0,0)),constant_values=255) for r in rows]),[cv2.IMWRITE_JPEG_QUALITY,92])
