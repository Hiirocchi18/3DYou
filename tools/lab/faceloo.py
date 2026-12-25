import json,numpy as np
P='/tmp/claude-0/s/339152170138/scratchpad/lab/'
A=json.load(open(P+'skinfeat.json')); F=json.load(open(P+'facefeat.json')); now=json.load(open(P+'parts.json'))
keys=sorted([k for k in A if k in F],key=lambda k:A[k]['eye']); y=np.array([A[k]['eye'] for k in keys])
def f(k,n):
    a=A[k]; s=F[k]['steps']; r=np.array(a['red']); w=np.array(a['warm'])
    return {'usual':a['usual'],'rplain':r[4:8].mean(),'fL':s[2]['L'],'fL85':s[4]['L'],'fmean':F[k]['mean'][0],'frg':s[2]['rg'],'frglow':s[1]['rg'],'frb':s[2]['rg']+s[2]['gb'],'frblow':s[1]['rg']+s[1]['gb'],'now':now[k]['end'],'red':now[k]['red'],'spread':s[4]['L']-s[0]['L'],'fchroma':np.hypot(*F[k]['mean'][1:])}[n]
for k in keys: print(k,A[k]['eye'],'now %.0f usual %.0f | face L p15 %.0f p50 %.0f p85 %.0f mean %.0f | rg p30 %.2f p50 %.2f p85 %.2f | rb p30 %.2f p50 %.2f'%(f(k,'now'),f(k,'usual'),F[k]['steps'][0]['L'],f(k,'fL'),f(k,'fL85'),f(k,'fmean'),f(k,'frglow'),f(k,'frg'),F[k]['steps'][4]['rg'],f(k,'frblow'),f(k,'frb')))
def loo(names,skip=()):
    X=np.array([[f(k,n) for n in names]+[1] for k in keys]); use=[i for i,k in enumerate(keys) if k not in skip]; err=[]
    for i in use:
        t=[j for j in use if j!=i]; w=np.ones(len(t))
        for _ in range(8):
            c=np.linalg.lstsq(X[t]*w[:,None]**.5,y[t]*w**.5,rcond=None)[0]; r=y[t]-X[t]@c; w=1/(1+(r/8)**2)
        err.append(np.clip(X[i]@c,27,76)-y[i])
    e=np.array(err); return np.sqrt((e**2).mean()),np.abs(e).max(),e,use
gray=('401','503','502')
e=np.array([f(k,'now')-A[k]['eye'] for k in keys if k not in gray]); print('now rms %.1f'%np.sqrt((e**2).mean()))
for names in [('fL',),('fmean',),('frg',),('frblow',),('fL','frg'),('fL','frb'),('fL','frblow'),('fmean','rplain'),('fL','rplain'),('usual','fL','rplain'),('fL85','frg'),('fL','frg','spread'),('fL','red'),('fmean','red'),('usual','red'),('fL','rplain','frg'),('fL','frb','frg'),('fmean','frb'),('fmean','frg','fchroma')]:
    r,m,e,use=loo(names,gray); print('%-26s rms %.1f worst %.0f'%('+'.join(names),r,m),' '.join(f'{keys[i]}{e[j]:+.0f}' for j,i in enumerate(use) if abs(e[j])>8))
