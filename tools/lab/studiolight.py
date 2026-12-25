# studiolight.py: median lightness and colour of the cheeks and forehead in the pictures of the gallery: photo's light against studio, same camera
import cv2,glob,json,os,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad/'
rows=[]
for g in sys.argv[1:]:
    for f in sorted(glob.glob(f'{S}build/gallery/{g}/raw/*_face_studio.png')):
        k=os.path.basename(f)[:3]; a=f.replace('_studio','_photo')
        if not os.path.exists(a): continue
        A,B=[cv2.cvtColor(cv2.imread(x).astype(np.float32)/255,cv2.COLOR_BGR2Lab) for x in (a,f)]
        h,w=A.shape[:2]; m=np.zeros((h,w),bool); m[int(.42*h):int(.75*h),int(.32*w):int(.68*w)]=True
        # skin: warm and neither lips nor dark
        sk=lambda I:(I[...,1]>4)&(I[...,2]>6)&(I[...,0]>18)&(I[...,1]<32)
        m&=sk(A)&sk(B)
        if m.sum()<2000: continue
        pa,pb=A[m],B[m]; rows.append((g,k,*np.median(pa,0),*np.median(pb,0),np.percentile(pa[:,0],90)-np.percentile(pa[:,0],10),np.percentile(pb[:,0],90)-np.percentile(pb[:,0],10)))
for r in rows: print(r[0],r[1],'photo L %.0f a %.0f b %.0f | studio L %.0f a %.0f b %.0f | spread %.0f %.0f'%r[2:],'| studio lighter by %+.0f'%(r[5]-r[2]))
d=[r[5]-r[2] for r in rows]; print('median',np.median(d),'n',len(d))
