"""part.py port pack key x0,y0,x1,y1 lights withouts(/-separated) out.jpg: a part of the photo and the same part of the avatar, enlarged. The dev page
only cuts right when the picture is at least as wide as the photo, so more is drawn at the sides and cut off here."""
import sys,glob,os,subprocess,cv2,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/'; port,pack,k,box,lights,wo,out=sys.argv[1:8]; EXP=os.environ.get('EXP','4')
x0,y0,x1,y1=[float(v) for v in box.split(',')]; p=cv2.imread(sorted(glob.glob(f'{S}photos/real/{k}_*'))[0]); h,w=p.shape[:2]
H=700; cw,ch=(x1-x0)*w,(y1-y0)*h; W=round(H*cw/ch); wide=max(1,(w/h)*1.02/(cw/ch)); m=(x0+x1)/2; e0,e1=m-(x1-x0)/2*wide,m+(x1-x0)/2*wide; WW=round(H*(e1-e0)*w/ch)
r=subprocess.run(['node','part.cjs',pack,k,f'{e0},{y0},{e1},{y1}',lights,wo],cwd=S+'build/scan',env={**os.environ,'PORT':port,'SIZE':f'{WW},{H}','EXP':EXP},capture_output=True,text=True); print(r.stdout[-300:],r.stderr[-300:])
c=p[max(0,int(y0*h)):int(y1*h),max(0,int(x0*w)):int(x1*w)]; row=[cv2.resize(c,(W,H),interpolation=cv2.INTER_AREA if c.shape[0]>H else cv2.INTER_CUBIC)]
for l in lights.split(','):
    for i,_ in enumerate(wo.split('/')):
        a=cv2.imread(f'{S}build/scan/shots/{pack}_{k}_part_{l}_{i}.png')
        if a is None: continue
        o=(a.shape[1]-W)//2; row.append(a[:,o:o+W])
cv2.imwrite(f'{S}lab/{out}',np.hstack(row),[cv2.IMWRITE_JPEG_QUALITY,92]); print(out,W,H,WW)
