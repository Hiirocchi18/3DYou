"""eyemeasure.py name keys...: linear colours of iris and white in the photo, in the photo's light and in studio light (near.cjs pictures of 'eyes'), all as blurred as the photo"""
import cv2,json,glob,sys,numpy as np
S='/tmp/claude-0/s/339152170138/scratchpad'; name=sys.argv[1]
lin=lambda s: np.where(s/255<=.04045,s/255/12.92,((s/255+.055)/1.055)**2.4)
ratios={}
for k in sys.argv[2:]:
    table={}
    c=json.load(open(f'{S}/lab/crops_{k}.json'))['eyes']; W,H=c['size']; x0,y0,x1,y1=c['crop']; m=json.load(open(f'{S}/lab/eyemarks_{k}.json')); w,h=m['width'],m['height']
    p=cv2.imread(sorted(glob.glob(f'{S}/photos/real/{k}*'))[0]); ph,pw=p.shape[:2]; scale=W/((x1-x0)*w)
    M=np.float32([[W/((x1-x0)*pw),0,-x0*pw*W/((x1-x0)*pw)],[0,H/((y1-y0)*ph),-y0*ph*H/((y1-y0)*ph)]])
    pics={'photo':cv2.warpAffine(p,M,(W,H),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)}
    for l in ('photo','studio'):
        r=cv2.imread(f'{S}/build/scan/shots/{name}_{k}_near_eyes_{l}.png'); 
        if r is not None: pics['as '+l]=cv2.resize(r,(W,H))
    print(k,'scale',round(scale,1))
    pics={n:lin(v[:,:,::-1].astype(float)) for n,v in pics.items()}
    pics={n:(v if n=='photo' else cv2.GaussianBlur(v,(0,0),max(.1,.8*scale))) for n,v in pics.items()}
    yy,xx=np.mgrid[:H,:W]+.5
    for e,name2 in zip(m['eyes'],('r','l')):
        to=lambda q:((q[0]-x0)/(x1-x0)*W,(q[1]-y0)/(y1-y0)*H); cx,cy=to(e['iris']); r=e['radius']/(x1-x0)*W
        ring=np.float32([to(q) for q in e['opening']]); inside=np.zeros((H,W),np.uint8); cv2.fillPoly(inside,[np.int32(np.round(ring*16))],1,shift=4); d=cv2.distanceTransform(inside,cv2.DIST_L2,5); q=np.hypot(xx-cx,yy-cy)/r
        iris=(d>.22*r)&(q>.45)&(q<.85); white=(d>.22*r)&(q>1.2); out=cv2.distanceTransform(1-inside,cv2.DIST_L2,5); skin=(out>.55*r)&(out<1.3*r)&(yy>cy)
        for part,mask in (('iris',iris),('white',white),('skin',skin)):
            if mask.sum()<20: print('  ',name2,part,'-'); continue
            for n,v in pics.items(): table.setdefault((n,part),[]).append(v[mask].mean(0))
            print('  ',name2,'%-5s'%part,'  '.join('%s %s'%(n,' '.join('%.3f'%z for z in v[mask].mean(0))) for n,v in pics.items()))
    if ('as studio','skin') not in table: continue
    m2=lambda n,part: np.mean(table[(n,part)],0) if (n,part) in table else np.full(3,np.nan)
    for part in ('iris','white'):
        a=[m2(n,part)/m2(n,'skin') for n in ('photo','as photo','as studio')]; ratios.setdefault(part,[]).append(a[0]/a[2])
        print('   => %-5s against skin:'%part,'  '.join(' '.join('%.2f'%z for z in q) for q in a),'  wanted x',' '.join('%.2f'%z for z in a[0]/a[2]))
for part,l in ratios.items(): print(part,'median wanted factor',np.nanmedian(np.array(l),0).round(2))
