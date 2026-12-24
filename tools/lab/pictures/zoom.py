"""python zoom.py out.jpg key cx cy r name...: the same square of the photo and of several pictures of the avatar in the photo's light; cx, cy, r as shares of the head box."""
import cv2,json,glob,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad'; out,k,cx,cy,r,*names=sys.argv[1:]; cx,cy,r=map(float,(cx,cy,r)); row=[]
p=cv2.imread(sorted(glob.glob(f'{S}/photos/real/{k}*'))[0])
x0,y0,x1,y1=json.load(open(f'{S}/build/scan/shots/{names[0]}_{k}_match.json'))['head']
for i in [p]+[cv2.imread(f'{S}/build/scan/shots/{n}_{k}_match.png') if '@' not in n else cv2.imread(f"{S}/build/scan/shots/{n.split('@')[0]}_{k}_match_{n.split('@')[1]}.png") for n in names]:
    if i is None: row.append(np.zeros((600,600,3),np.uint8)); continue
    h,w=i.shape[:2]; bx,by=(x0+(x1-x0)*cx)*w,(y0+(y1-y0)*cy)*h; q=r*(y1-y0)*h
    c=i[int(by-q):int(by+q),int(bx-q):int(bx+q)]; row.append(cv2.resize(c,(600,600),interpolation=cv2.INTER_CUBIC))
cv2.imwrite(out,np.hstack(row),[1,92])
