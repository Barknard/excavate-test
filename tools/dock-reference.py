"""Independent one-shift trailer reference for level, open ground.

Run with Python 3, numpy and scipy. The search is constrained to several
three-arc-per-gear families. Its shortest feasible result is an upper
bound, not a proof that every shorter manoeuvre is impossible. Units are
metres, seconds and radians. These are game profiles.
"""
import json, math, sys
from pathlib import Path
from math import sin,cos,sqrt,atan2,tan
import numpy as np
from scipy.optimize import minimize
# Keep the geometry separate from the planner and its centre/pin offsets.
profiles=dict(cabover=(5.35,14.64),longnose=(6.55,14.64),tandem=(5.48,6.84),tridem=(6.20,7.51))
pin=-1.12

def step(p,d,k,L):
 # Exact constant-curvature arc. For articulation b, integrate
 # db/ds=k-sin(b)/L via the half-angle substitution.
 x,z,h,b=p
 angle=d*k*.5
 travel=d if angle==0 else d*sin(angle)/angle
 x+=travel*sin(h+angle)
 z+=travel*cos(h+angle)
 u=tan(.5*b)
 v=1/L
 r=v*v-k*k
 if abs(r)<1e-12:c,t=1,d*.5
 elif r>0:
  a=sqrt(r)
  c,t=math.cosh(a*d*.5),math.sinh(a*d*.5)/a
 else:
  a=sqrt(-r)
  c,t=cos(a*d*.5),sin(a*d*.5)/a
 b=2*atan2((c-v*t)*u+k*t,c+v*t-k*t*u)
 return x,z,h+angle*2,b

def verify(path,radius,wheelbase,target):
 # Re-integrate with independent small mid-steps. Track maximum articulation.
 x,z,h,b,peak=0.,pin,0.,0.,0.
 for d,k in path:
  n=math.ceil(abs(d)/.015)
  if not n:continue
  q=d/n
  for _ in range(n):
   x+=q*sin(h+.5*q*k);z+=q*cos(h+.5*q*k);h+=q*k
   b+=q*(k-sin(b+.5*q*(k-sin(b)/wheelbase))/wheelbase)
   peak=max(peak,abs(b))
 return math.hypot(x-pin*sin(h)-target[0],z-pin*cos(h)-target[1]),abs(h-target[2]),abs(b),peak

def best(name,target,fast=False):
 R,L=profiles[name]
 x,z,face=target
 sign=1 if x>=0 else -1
 goal=(x+pin*sin(face),z+pin*cos(face),face,0)
 def error(t):
  a=(0,pin,0,0)
  b=goal
  for j in range(3):
   a=step(a,t[j],t[j+6]/R,L);b=step(b,t[5-j],t[11-j]/R,L)
  return np.array([a[0]-b[0],a[1]-b[1],L*(a[2]-b[2]), L*(a[3]-b[3])])
 def clear(t):
  a=(0,pin,0,0)
  b=goal
  ab=[]
  for j in range(3):
   a=step(a,t[j],t[j+6]/R,L);b=step(b,t[5-j],t[11-j]/R,L)
   ab.extend([1.445-abs(a[3]),1.445-abs(b[3])])
  return np.array(ab)
 cost=lambda v:sum(v[:6])
 opts=None
 run=max(5.,(R*L*max(.2,abs(x))*25)**(1/3))
 # Forward and reverse lengths, then six signed curvature fractions.
 patterns=[[-.65,.7,.38,-.33,.7,-.55],[-.8,.35,-.65,.65,-.35,.8],[.45,-1,.37,-.37,1,-.45],[0,0,0,0,0,0],[-.5,1,-.4,-.4,1,-.5]]
 for bend in patterns[:2 if fast else None]:
  init=np.array([run/3]*3+[max(3.,run-z)/3]*3+[sign*k for k in bend])
  m=minimize(cost,init,method='SLSQP',bounds=[(.025,36)]*6+[(-.98,.98)]*6,
   constraints=[dict(type='eq',fun=error),dict(type='ineq',fun=clear)],
   options=dict(maxiter=135,ftol=1e-8))
  if not m.success or np.max(np.abs(error(m.x)))>.001:continue
  path=[[float(m.x[j])*(1 if j<3 else -1),float(m.x[j+6])/R] for j in range(6)]
  residual=verify(path,R,L,target)
  if max(residual[:3])>.001 or residual[3]>1.446:continue
  q=dict(name=name,target=target,metres=float(m.fun),path=path,residual=residual)
  if opts is None or q['metres']<opts['metres']:opts=q
 return opts

if __name__=='__main__':
 cases=[[3,0,0],[2,1,0],[4,-1,0],[.85,0,0],[1.25,.15,0],[2,.25,.13],[3,0,.26],[3,1,-.18]]
 out=[]
 for p in profiles:
  for target in cases[:1 if '--sample' in sys.argv else None]:
   q=best(p,target,'--fast' in sys.argv)
   if q is None:
    print('No exact reference',p,target,flush=True)
    continue
   print(p,target,round(q['metres'],3),[(round(d,2),round(k*profiles[p][0],2)) for d,k in q['path']],flush=True)
   out.append(q)
 if '--out' in sys.argv:
  Path(sys.argv[sys.argv.index('--out')+1]).write_text(json.dumps(out,indent=2),encoding='utf8')
