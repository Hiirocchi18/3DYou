"""python parts.py out.jpg size key:x0,y0,x1,y1[:name] ...: rows of the same part (shares of the photo) of the photo and of nb (or name) in the photo's and in studio light"""
import cv2,glob,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad'; out,size,*rows=sys.argv[1:]; size=int(size); sheet=[]
for r in rows:
    k,box,*rest=r.split(':'); names=(rest[0].split(',') if rest else ['nb']); x0,y0,x1,y1=map(float,box.split(',')); row=[]
    files=[sorted(glob.glob(f'{S}/photos/real/{k}*'))[0]]+[f'{S}/build/scan/shots/{n}_{k}_match{l}.png' for n in names for l in ('','_studio')]
    for f in files:
        i=cv2.imread(f)
        if i is None: row.append(np.zeros((size,size,3),np.uint8)); continue
        h,w=i.shape[:2]; c=i[int(y0*h):int(y1*h),int(x0*w):int(x1*w)]; s=size/max(c.shape[:2]); c=cv2.resize(c,None,fx=s,fy=s,interpolation=cv2.INTER_CUBIC if s>1 else cv2.INTER_AREA); t=np.zeros((size,size,3),np.uint8); t[:c.shape[0],:c.shape[1]]=c; cv2.putText(t,k,(6,size-8),0,.6,(0,0,255),2); row.append(t)
    sheet.append(np.hstack(row))
cv2.imwrite(out,np.vstack(sheet),[1,90])
