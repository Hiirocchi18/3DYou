"""python match.py out.jpg part[:height] name_key... : pairs of the same region, photo left and rendering right."""
import cv2, glob, json, numpy as np, sys
S='/tmp/claude-0/s/339152170138/scratchpad'
out, part, *names = sys.argv[1:]
part, H = (part.split(':')+['700'])[:2]; H=int(H)
cells=[]
for n in names:
    key=n.rsplit('_',1)[1]
    photo=cv2.imread(glob.glob(f'{S}/photos/real/{key}_*.jpg')[0]); shot=cv2.imread(f'{S}/build/scan/shots/{n}_match.png')
    b=json.load(open(f'{S}/build/scan/shots/{n}_match.json'))[part]
    m={'head':0.35,'hands':0.12,'feet':0.12,'trunk':0.25,'body':0.06}[part]
    # margins in pixels of the photo, so the crop keeps its shape
    w,h=photo.shape[1],photo.shape[0]; bw,bh=(b[2]-b[0])*w,(b[3]-b[1])*h; g=m*max(bw,bh)
    box=[max(0,(b[0]*w-g)/w),max(0,(b[1]*h-g)/h),min(1,(b[2]*w+g)/w),min(1,(b[3]*h+g)/h)]
    pair=[]
    for i in (photo,shot):
        iw,ih=i.shape[1],i.shape[0]
        c=i[int(box[1]*ih):int(box[3]*ih),int(box[0]*iw):int(box[2]*iw)]
        k=H/c.shape[0]; pair.append(cv2.resize(c,(int(c.shape[1]*k),H),interpolation=cv2.INTER_AREA if k<1 else cv2.INTER_CUBIC))
    w0=min(p.shape[1] for p in pair); cells.append(np.hstack([p[:,:w0] for p in pair]+[np.full((H,12,3),255,np.uint8)]))
# two pairs to a row
rows=[cells[i:i+2] for i in range(0,len(cells),2)]; W=max(sum(c.shape[1] for c in r) for r in rows)
sheet=[]
for r in rows:
    line=np.hstack(r); sheet.append(np.hstack([line,np.full((H,W-line.shape[1],3),255,np.uint8)]))
cv2.imwrite(out,np.vstack(sheet),[1,92]); print(out,np.vstack(sheet).shape)
