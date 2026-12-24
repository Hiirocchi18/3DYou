"""python sheet.py out.jpg prefix key... : per person the photo, its face, and the pictures of a run."""
import cv2, glob, numpy as np, sys, json
out, prefix, *keys = sys.argv[1:]; H = 620
S='/tmp/claude-0/s/339152170138/scratchpad'
def fit(i, h=H): return cv2.resize(i,(int(i.shape[1]*h/i.shape[0]),h),interpolation=cv2.INTER_AREA)
rows=[]
for k in keys:
    p=cv2.imread(glob.glob(f'{S}/photos/real/{k}_*.jpg')[0])
    rows.append([fit(p)]+[fit(cv2.imread(f)) for f in sorted(glob.glob(f'shots/{prefix}{k}_*.png'))])
w=max(sum(i.shape[1] for i in r) for r in rows)
sheet=[]
for r in rows:
    line=np.hstack(r); sheet.append(np.hstack([line,np.full((H,w-line.shape[1],3),255,np.uint8)]))
cv2.imwrite(out,np.vstack(sheet),[1,90])
