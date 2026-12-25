import json,numpy as np,itertools
A=json.load(open('/tmp/claude-0/s/339152170138/scratchpad/lab/skinfeat.json'))
keys=sorted(A,key=lambda k:A[k]['eye']); y=np.array([A[k]['eye'] for k in keys])
def f(k,name):
    a=A[k]; r=np.array(a['red']); w=np.array(a['warm'])
    return {'usual':a['usual'],'tint':a['tint'],'rplain':r[4:8].mean(),'rlow':r[2],'wlow':w[2],'rwlow':r[2]+w[2],'rwmid':r[4]+w[4],'rwplain':(r+w)[4:8].mean(),'rwmax':(r+w)[1:8].max(),'rmax':r[1:8].max(),
     'tr':max(0,a['all'][2][0]),'tw':a['all'][2][1],'trw':a['all'][2][0]+a['all'][2][1],'mrw':a['all'][5][0]+a['all'][5][1],'orw':a['others'][2][0]+a['others'][2][1],'omw':a['others'][5][0]+a['others'][5][1]}[name]
for k in keys: print(k,A[k]['eye'],'usual %.0f tint %.2f | rlow %.2f wlow %.2f rb %.2f | rbmid %.2f rbplain %.2f | least rb(all) %.2f mid %.2f | others %d least %.2f mid %.2f'%(f(k,'usual'),f(k,'tint'),f(k,'rlow'),f(k,'wlow'),f(k,'rwlow'),f(k,'rwmid'),f(k,'rwplain'),f(k,'trw'),f(k,'mrw'),A[k]['o'],f(k,'orw'),f(k,'omw')))
def loo(names,skip=()):
    X=np.array([[f(k,n) for n in names]+[1] for k in keys]); err=[]
    use=[i for i,k in enumerate(keys) if k not in skip]
    for i in use:
        t=[j for j in use if j!=i]; w=np.ones(len(t))
        for _ in range(8):
            c=np.linalg.lstsq(X[t]*w[:,None]**.5,y[t]*w**.5,rcond=None)[0]; r=y[t]-X[t]@c; w=1/(1+(r/8)**2)
        err.append(np.clip(X[i]@c,27,76)-y[i])
    e=np.array(err); return np.sqrt((e**2).mean()),np.abs(e).max(),e,use
gray=('401','503','502')
for names in [('usual',),('rplain',),('rwlow',),('rwplain',),('usual','rplain'),('usual','rlow'),('usual','rwlow'),('usual','rwmid'),('usual','rwplain'),('usual','rlow','wlow'),('usual','rwlow','tint'),('usual','rwlow','trw'),('usual','rwlow','mrw'),('usual','rwlow','orw'),('usual','rwlow','omw'),('usual','rlow','wlow','tr','tw'),('usual','rwmax'),('usual','rmax'),('usual','rwmax','trw')]:
    r,m,e,use=loo(names,gray); print('%-32s rms %.1f worst %.0f'%('+'.join(names),r,m),' '.join(f'{keys[i]}{e[j]:+.0f}' for j,i in enumerate(use) if abs(e[j])>9))
