"""seen.py gallery key...: one sheet per person (seen_<key>.jpg): photo, avatar in the photo's light, studio, three sides; below the face three times and two heads"""
import os,sys,glob,json,cv2,numpy as np
S=os.environ.get('S',os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); g=sys.argv[1]
def fit(im,h,w=None):
    s=h/im.shape[0]
    if w: s=min(s,w/im.shape[1])
    im=cv2.resize(im,(max(1,int(im.shape[1]*s)),max(1,int(im.shape[0]*s))),interpolation=cv2.INTER_AREA if s<1 else cv2.INTER_CUBIC)
    c=np.full((h,w or im.shape[1],3),255,np.uint8); c[:im.shape[0],:im.shape[1]]=im; return c
for k in sys.argv[2:]:
    d=f'{S}/build/gallery/{g}/raw/{k}'; j=json.load(open(d+'.json')); p=cv2.imread(sorted(glob.glob(f'{S}/photos/real/{k}*'))[0]); H,W=p.shape[:2]
    rd=lambda n: cv2.imread(f'{d}_{n}.png')
    # the body's box with a margin, the same in photo and avatar
    x0,y0,x1,y1=j['body']; mx,my=(x1-x0)*0.12+0.01,(y1-y0)*0.03+0.01; x0,y0,x1,y1=max(0,x0-mx),max(0,y0-my),min(1,x1+mx),min(1,y1+my)
    cut=lambda im:(lambda h,w: im[int(y0*h):int(y1*h),int(x0*w):int(x1*w)])(*im.shape[:2])
    top=[fit(cut(p),620),fit(cut(rd("photo_photo")),620),fit(cut(rd("photo_studio")),620)]
    for o in ('full_60','full_180','full_-60'):
        im=rd(o)
        if im is not None: top.append(fit(im,620,300))
    c=j['crop']; X0,Y0,X1,Y1=[int(v) for v in (c[0]*W,c[1]*H,c[2]*W,c[3]*H)]
    pad=np.full((Y1-Y0,X1-X0,3),255,np.uint8); a=p[max(0,Y0):min(H,Y1),max(0,X0):min(W,X1)]; pad[max(0,-Y0):max(0,-Y0)+a.shape[0],max(0,-X0):max(0,-X0)+a.shape[1]]=a
    low=[fit(pad,480),fit(rd('face_photo'),480),fit(rd('face_studio'),480)]+[fit(im,480) for im in (rd('head_45'),rd('head_-45')) if im is not None]
    r1,r2=np.hstack(top),np.hstack(low); w=max(r1.shape[1],r2.shape[1]); r1,r2=[np.hstack([r,np.full((r.shape[0],w-r.shape[1],3),255,np.uint8)]) for r in (r1,r2)]
    out=np.vstack([r1,r2]); s=min(1,1900/out.shape[1]); cv2.imwrite(f'{S}/lab/seen_{k}.jpg',cv2.resize(out,None,fx=s,fy=s,interpolation=cv2.INTER_AREA),[cv2.IMWRITE_JPEG_QUALITY,90]); print(k,out.shape)
