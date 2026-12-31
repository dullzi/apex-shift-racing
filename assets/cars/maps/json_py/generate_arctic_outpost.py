#!/usr/bin/env python3
"""Sub-Zero Glacier Research Outpost -> arctic_outpost.glb + arctic_outpost_config.json
Blender : blender --background --python generate_arctic_outpost.py -- OUTDIR
Python  : python generate_arctic_outpost.py OUTDIR   (cukup numpy; scipy/pillow opsional)"""
import numpy as np, json, struct, io, sys, os, zlib
try: from scipy.spatial import cKDTree
except ImportError:
    class cKDTree:
        def __init__(s,p): s.p=np.asarray(p,float)
        def query(s,q,k=1):
            q=np.asarray(q,float); sh=q.shape[:-1]; q=q.reshape(-1,2)
            ks=np.atleast_1d(np.arange(1,k+1) if np.isscalar(k) else k)-1
            D=np.empty((len(q),len(ks))); I=np.empty((len(q),len(ks)),int)
            for a in range(0,len(q),1000):
                d=np.hypot(*(q[a:a+1000,None,:]-s.p[None]).transpose(2,0,1))
                i=np.argsort(d,1)[:,ks] if ks.max()>0 else d.argmin(1)[:,None]
                I[a:a+1000]=i; D[a:a+1000]=np.take_along_axis(d,i,1)
            if np.isscalar(k) and k==1: return D[:,0].reshape(sh),I[:,0].reshape(sh)
            return D.reshape(*sh,-1),I.reshape(*sh,-1)
try: from PIL import Image
except ImportError: Image=None
args=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else ([] if 'bpy' in sys.modules else sys.argv[1:])
OUT=args[0] if args else os.path.dirname(os.path.abspath(__file__))
rng=np.random.default_rng(33)
C=lambda *c:np.array(c,float)
def jpg(a,q=87):
    a=np.clip(a,0,255).astype(np.uint8)
    if Image:
        b=io.BytesIO(); Image.fromarray(a).save(b,'JPEG',quality=q); return b.getvalue()
    h,w=a.shape[:2]; chunk=lambda t,d:struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d))
    raw=b''.join(b'\0'+a[y].tobytes() for y in range(h))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw,6))+chunk(b'IEND',b'')
gl={"asset":{"version":"2.0","generator":"arctic-gen"},"scene":0,"scenes":[{"nodes":[]}],"nodes":[],"meshes":[],"materials":[],"textures":[],"images":[],
 "samplers":[{"wrapS":10497,"wrapT":10497,"magFilter":9729,"minFilter":9987}],"accessors":[],"bufferViews":[],"extensionsUsed":["EXT_mesh_gpu_instancing"]}
BIN=bytearray(); MAT={}; noise_tab={}
def fnoise(n,beta,seed):
    r=np.random.default_rng(seed); f=np.fft.fftfreq(n)*n
    k=np.hypot(*np.meshgrid(f,f)); k[0,0]=1
    a=np.fft.ifft2(np.fft.fft2(r.standard_normal((n,n)))/k**beta).real
    a-=a.min(); return a/a.max()
def nmap(h,s):
    dx=(np.roll(h,-1,1)-np.roll(h,1,1))*s; dy=(np.roll(h,-1,0)-np.roll(h,1,0))*s
    n=np.dstack([-dx,-dy,np.ones_like(h)]); n/=np.linalg.norm(n,axis=2,keepdims=True)
    return jpg(n*127.5+127.5,92)
def rmap(r): return jpg(np.dstack([r*0+255,r*255,r*0]))
def mix(a,b,t): t=t[...,None]; return a*(1-t)+b*t
def speckle(base,amp,seed,n=512,blot=30):
    f=fnoise(n,.6,seed); b=fnoise(n,1.8,seed+1)
    return C(*base)+((f-.5)*amp+(b-.5)*blot)[...,None], f*.6+b*.8
def cobble(n=512,cells=14,seed=4,base=(142,134,124),mortar=(78,72,66),brick=False):
    r=np.random.default_rng(seed)
    if brick:
        rows=8; y,x=np.mgrid[0:n,0:n]/n
        row=(y*rows).astype(int); xx=(x*4+(row%2)*.5+ fnoise(n,2,seed)*.12)%4
        ci=row*4+xx.astype(int); fx=xx%1; fy=(y*rows)%1
        edge=np.minimum(np.minimum(fx,1-fx)*2,np.minimum(fy,1-fy)); h=ss(.02,.14,edge); tone=r.uniform(-26,22,64)[ci%64]
    else:
        pts=(np.stack(np.meshgrid(range(cells),range(cells)),-1).reshape(-1,2)+r.random((cells*cells,2))*.8)/cells
        T=np.concatenate([pts+[i,j] for i in(-1,0,1) for j in(-1,0,1)])
        g=np.stack(np.mgrid[0:n,0:n][::-1],-1)/n
        d,i=cKDTree(T).query(g,k=2)
        h=ss(.004,.018,d[...,1]-d[...,0]); tone=r.uniform(-30,26,len(pts))[i[...,0]%len(pts)]
    f=fnoise(n,.8,seed+9)
    col=C(*base)+(tone+(f-.5)*50)[...,None]
    col=mix(C(*mortar)+((f-.5)*30)[...,None],col,h)
    return jpg(col),nmap(h*2.5+f,1.5)
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def planks(base,seed,n=512,boards=8):
    g=fnoise(n,1.1,seed)[0]; f=fnoise(n,.7,seed+1); y,x=np.mgrid[0:n,0:n]/n
    b=(x*boards).astype(int); tone=np.random.default_rng(seed).uniform(-18,18,boards)[b]
    gap=ss(0,.06,np.minimum((x*boards)%1,1-(x*boards)%1))
    col=(C(*base)+(tone+(np.tile(g,(n,1))-.5)*60+(f-.5)*34)[...,None])*(.45+.55*gap)[...,None]
    return jpg(col),nmap(gap*2+np.tile(g,(n,1))*1.5,1.2)
def shingles(base,seed,n=512):
    y,x=np.mgrid[0:n,0:n]/n; row=(y*12).astype(int); xx=(x*10+(row%2)*.5)%10
    r=np.random.default_rng(seed); tone=r.uniform(-20,20,144)[(row*10+xx.astype(int))%144]
    fy=(y*12)%1; gap=ss(0,.08,np.minimum(xx%1,1-xx%1)); f=fnoise(n,1,seed)
    col=(C(*base)+(tone+(f-.5)*40)[...,None])*((.55+.45*fy)*(.6+.4*gap))[...,None]
    return jpg(col),nmap(fy*2+gap+f,1.4)
def view(b,target=None):
    while len(BIN)%4: BIN.append(0)
    v={"buffer":0,"byteOffset":len(BIN),"byteLength":len(b)}
    if target: v["target"]=target
    BIN.extend(b); gl["bufferViews"].append(v); return len(gl["bufferViews"])-1
def acc(a,typ,idx=False,mm=False,target=34962):
    a=a.astype(np.uint32 if idx else np.float32)
    o={"bufferView":view(a.tobytes(),34963 if idx else target),"componentType":5125 if idx else 5126,"count":len(a),"type":typ}
    if mm: o["min"]=a.min(0).tolist(); o["max"]=a.max(0).tolist()
    gl["accessors"].append(o); return len(gl["accessors"])-1
def tex(data):
    gl["images"].append({"bufferView":view(data),"mimeType":"image/jpeg" if data[:2]==b"\xff\xd8" else "image/png"})
    gl["textures"].append({"sampler":0,"source":len(gl["images"])-1}); return {"index":len(gl["textures"])-1}
def mat(name,base=None,normal=None,mr=None,color=(1,1,1),rf=.9,mf=0,double=False):
    lin=[float(c)**2.2 for c in color]
    p={"baseColorFactor":[*lin,1],"metallicFactor":mf,"roughnessFactor":1 if mr else rf}
    if base: p["baseColorTexture"]=tex(base)
    if mr: p["metallicRoughnessTexture"]=tex(mr)
    m={"name":name,"pbrMetallicRoughness":p,"doubleSided":double}
    if normal: m["normalTexture"]=tex(normal)
    gl["materials"].append(m); MAT[name]=len(gl["materials"])-1
def prim(part,name):
    V,N_,U,F=part[:4]
    a={"POSITION":acc(V,"VEC3",mm=True),"NORMAL":acc(N_,"VEC3"),"TEXCOORD_0":acc(U,"VEC2")}
    if len(part)>4: a["COLOR_0"]=acc(part[4],"VEC3")
    return {"attributes":a,"indices":acc(F.ravel(),"SCALAR",True),"material":MAT[name]}
def mesh(name,prims): gl["meshes"].append({"name":name,"primitives":prims}); return len(gl["meshes"])-1
def vnormals(V,F):
    fn=np.cross(V[F[:,1]]-V[F[:,0]],V[F[:,2]]-V[F[:,0]]); n=np.zeros_like(V)
    for k in range(3): np.add.at(n,F[:,k],fn)
    return n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-9)
def part(V,F,U=None):
    V=np.array(V,float); F=np.array(F)
    if U is None: U=np.c_[V[:,0]+V[:,2],-V[:,1]]/2
    return [V,vnormals(V,F),np.array(U,float),F]
def cbox(sx,sy,sz,c=(0,0,0),b=.08,tile=2.0):
    """kotak chamfer: tiap vertex memakai normal muka utamanya sehingga tepi tampak membulat"""
    h=np.array([sx,sy,sz])/2; b=min(b,h.min()*.45); V=[];N_=[];U=[];ids={}
    for cx in(-1,1):
      for cy in(-1,1):
        for cz in(-1,1):
          sg=np.array([cx,cy,cz])
          for ax in range(3):
              p=sg*(h-b); p[ax]=sg[ax]*h[ax]; n=np.zeros(3); n[ax]=sg[ax]
              ids[(cx,cy,cz,ax)]=len(V); V.append(p+c); N_.append(n)
              uv=[(p[2],-p[1]),(p[0],p[2]),(p[0],-p[1])][ax]; U.append(np.array(uv)/tile)
    F=[]
    def quad(q): F.extend([(q[0],q[1],q[2]),(q[0],q[2],q[3])])
    sq=[(-1,-1),(1,-1),(1,1),(-1,1)]
    for ax in range(3):
        u,v=(ax+1)%3,(ax+2)%3
        for sg in(-1,1):
            q=[]
            for a_,b_ in sq:
                k=[0,0,0]; k[ax]=sg; k[u]=a_; k[v]=b_; q.append(ids[(*k,ax)])
            quad(q)
        for a_,b_ in sq:   # tepi sejajar ax
            q=[]
            for t,fa in((-1,u),(1,u),(1,v),(-1,v)):
                k=[0,0,0]; k[ax]=t; k[u]=a_; k[v]=b_; q.append(ids[(*k,fa)])
            quad(q)
    for cx in(-1,1):
      for cy in(-1,1):
        for cz in(-1,1): F.append(tuple(ids[(cx,cy,cz,a_)] for a_ in range(3)))
    V=np.array(V); F=np.array(F)
    out=np.einsum('ij,ij->i',np.cross(V[F[:,1]]-V[F[:,0]],V[F[:,2]]-V[F[:,0]]),V[F].mean(1)-c)
    F[out<0]=F[out<0][:,::-1]
    return [V,np.array(N_),np.array(U),F]
def rot(a): return np.array([[np.cos(a),0,np.sin(a)],[0,1,0],[-np.sin(a),0,np.cos(a)]])
def xf(p,pos=(0,0,0),yaw=0,pitch=0,roll=0):
    cx,sx=np.cos(pitch),np.sin(pitch); cz,sz=np.cos(roll),np.sin(roll)
    M_=rot(yaw)@np.array([[1,0,0],[0,cx,-sx],[0,sx,cx]])@np.array([[cz,-sz,0],[sz,cz,0],[0,0,1]])
    return [p[0]@M_.T+pos,p[1]@M_.T,*p[2:]]
def cyl(r0,r1,h,n=12,c=(0,0,0),cap=True,tile=1.0):
    V=[];F=[];U=[]
    for j,(r,y) in enumerate(((r0,0),(r1,h))):
        for i in range(n+1):
            a_=i/n*6.2832; V.append((np.cos(a_)*r+c[0],y+c[1],np.sin(a_)*r+c[2])); U.append((i/n*3,-y/tile))
    for i in range(n): F+=[(i,i+n+1,i+1),(i+1,i+n+1,i+n+2)]
    if cap and r1>.01:
        k=len(V); V.append((c[0],h+c[1],c[2])); U.append((0,0))
        F+=[(k,n+1+i+1,n+1+i) for i in range(n)]
    return part(V,F,U)
def quad(pts,uv=((0,1),(1,1),(1,0),(0,0))): return part(pts,[(0,1,2),(0,2,3)],uv)
def merge(parts):
    off=0; Fs=[]
    for p in parts: Fs.append(p[3]+off); off+=len(p[0])
    return [np.concatenate([p[k] for p in parts]) for k in range(3)]+[np.concatenate(Fs)]
def ico(level):
    t=(1+5**.5)/2
    V=[np.array(v,float)/np.linalg.norm(v) for v in [(-1,t,0),(1,t,0),(-1,-t,0),(1,-t,0),(0,-1,t),(0,1,t),(0,-1,-t),(0,1,-t),(t,0,-1),(t,0,1),(-t,0,-1),(-t,0,1)]]
    F=[(0,11,5),(0,5,1),(0,1,7),(0,7,10),(0,10,11),(1,5,9),(5,11,4),(11,10,2),(10,7,6),(7,1,8),(3,9,4),(3,4,2),(3,2,6),(3,6,8),(3,8,9),(4,9,5),(2,4,11),(6,2,10),(8,6,7),(9,8,1)]
    for _ in range(level):
        ch={}; G=[]
        def m(a,b):
            k=(min(a,b),max(a,b))
            if k not in ch: v=V[a]+V[b]; V.append(v/np.linalg.norm(v)); ch[k]=len(V)-1
            return ch[k]
        for a,b,c in F:
            x,y,z=m(a,b),m(b,c),m(c,a); G+=[(a,x,z),(b,y,x),(c,z,y),(x,y,z)]
        F=G
    return np.array(V),np.array(F)
def leaves(n,rad,size,flat=1.0):
    V=[];F=[]
    for i in range(n):
        d=rng.standard_normal(3); d/=np.linalg.norm(d); d[1]=abs(d[1])*flat
        c=d*rad*rng.uniform(.4,1); u=rng.standard_normal(3); u*=size/np.linalg.norm(u); v=np.cross(u,d); v*=size*.6/np.linalg.norm(v)
        k=len(V); V+=[c-u,c-v,c+u,c+v]; F+=[(k,k+1,k+2),(k,k+2,k+3)]
    return part(V,F)
def grid_faces(r,c):
    g=np.arange(r*c).reshape(r,c); a,b,cc,d=g[:-1,:-1].ravel(),g[:-1,1:].ravel(),g[1:,:-1].ravel(),g[1:,1:].ravel()
    return np.r_[np.stack([a,b,cc],1),np.stack([b,d,cc],1)]
def vnoise(x,z,scale,seed):
    if seed not in noise_tab: noise_tab[seed]=np.random.default_rng(seed).random((256,256))
    t=noise_tab[seed]; x=np.asarray(x)/scale; z=np.asarray(z)/scale
    xi=np.floor(x).astype(int); zi=np.floor(z).astype(int); fx=x-xi; fz=z-zi
    fx=fx*fx*(3-2*fx); fz=fz*fz*(3-2*fz); g=lambda a,b:t[a%256,b%256]
    return (g(xi,zi)*(1-fx)+g(xi+1,zi)*fx)*(1-fz)+(g(xi,zi+1)*(1-fx)+g(xi+1,zi+1)*fx)*fz
FONT={'H':'10001 10001 11111 10001 10001','A':'01110 10001 11111 10001 10001','C':'01111 10000 10000 10000 01111','E':'11111 10000 11110 10000 11111','F':'11111 10000 11110 10000 10000',
'G':'01111 10000 10111 10001 01111','I':'11111 00100 00100 00100 11111','L':'10000 10000 10000 10000 11111','M':'10001 11011 10101 10001 10001','O':'01110 10001 10001 10001 01110',
'P':'11110 10001 11110 10000 10000','R':'11110 10001 11110 10010 10001','S':'01111 10000 01110 00001 11110','T':'11111 00100 00100 00100 00100','U':'10001 10001 10001 10001 01110',' ':'00000 00000 00000 00000 00000'}
def glow(name,strength=1.6):
    m=gl["materials"][MAT[name]]; m["emissiveTexture"]=m["pbrMetallicRoughness"]["baseColorTexture"]
    m["emissiveFactor"]=[1,1,1]; m.setdefault("extensions",{})["KHR_materials_emissive_strength"]={"emissiveStrength":strength}
    if "KHR_materials_emissive_strength" not in gl["extensionsUsed"]: gl["extensionsUsed"].append("KHR_materials_emissive_strength")
def signtex(text,bg,fg):
    g=np.zeros((9,len(text)*6+3))
    for k,ch in enumerate(text):
        for y,row in enumerate(FONT[ch].split()): g[y+2,2+k*6:7+k*6]=[int(c) for c in row]
    g=np.kron(g,np.ones((12,6))); return jpg(mix(np.ones((*g.shape,3))*C(*bg),C(*fg),g))
def spline(cp,n=80):
    N=len(cp); return np.array([.5*(2*cp[i]+(cp[(i+1)%N]-cp[i-1])*t+(2*cp[i-1]-5*cp[i]+4*cp[(i+1)%N]-cp[(i+2)%N])*t*t+(3*cp[i]-cp[i-1]-3*cp[(i+1)%N]+cp[(i+2)%N])*t**3) for i in range(N) for t in np.arange(n)/n])
def smooth(a,w):
    k=np.ones(w)/w; return np.stack([np.convolve(np.r_[a[-w:,i],a[:,i],a[:w,i]],k,'same')[w:-w] for i in range(a.shape[1])],1)
def length(d): return np.r_[0,np.cumsum(np.linalg.norm(np.diff(np.r_[d,d[:1]],axis=0),axis=1))]
def protomesh(name,groups): return mesh(name,[prim(merge(v),k) for k,v in groups.items()])
def proto(name,grp,groups): PROTO[name]=(grp,protomesh(name,groups))
def inst(name,pos,yaw=0,sc=1.0):
    INST.setdefault((name,int(pos[0]//200),int(pos[2]//200)),[]).append((pos,(0,np.sin(yaw/2),0,np.cos(yaw/2)),np.ones(3)*sc))
def node(name,grp,m=None,**kw):
    n={"name":name,**kw}
    if m is not None: n["mesh"]=m
    gl["nodes"].append(n); GROUPS.setdefault(grp,[]).append(len(gl["nodes"])-1)
def ball(r,c,sc=(1,1,1),lv=1,jit=0):
    V,F=ico(lv); V=V*(1+rng.uniform(-jit,jit,len(V)))[:,None]*r*np.array(sc)+c; return part(V,F)
# ---------- textures (1024) ----------
def pbr(name,col,h,ns,r,mf=0,**kw): mat(name,jpg(col),nmap(h,ns),rmap(np.clip(r,.03,1)),mf=mf,**kw)
def grain(n=1024): return fnoise(n,.45,1),fnoise(n,1.4,2),fnoise(n,2.1,3)
fine,mid,big=grain(); n=1024
u=np.linspace(0,1,n)[None,:].repeat(n,0); v=np.linspace(0,1,n,endpoint=False)[:,None].repeat(n,1)
ruts=sum(np.exp(-((u-c-(big-.5)*.05)/.022)**2) for c in(.2,.31,.64,.76))
col=C(176,188,208)+((fine-.5)*34+(mid-.5)*30)[...,None]; col=mix(col,C(112,130,160),np.clip(ruts*.6,0,.7))
pbr("packed_snow",col,fine*.5+mid*.5-ruts*.5+np.sin(v*700)*ruts*.06,1.8,.72+(big-.5)*.3-ruts*.22)
def cracks(count,seed,wide):
    r=np.random.default_rng(seed); c=np.zeros((n,n))
    for i in range(count):
        k=int(r.integers(80,420)); a=np.cumsum(r.normal(0,.2,k))+r.random()*6.28
        px=((r.random()*n+np.cumsum(np.cos(a))*1.7).astype(int))%n; py=((r.random()*n+np.cumsum(np.sin(a))*1.7).astype(int))%n
        c[py,px]=1
        if i<wide: c[py,(px+1)%n]=1; c[(py+1)%n,px]=1
    return c
cr=cracks(70,5,14); frost=np.clip((big-.52)*3,0,1)
col=mix(mix(C(10,24,40)+((mid-.5)*26)[...,None],C(140,185,210),cr*.7),C(170,190,212),frost*.45)
pbr("black_ice",col,cr*-.6+frost*.4+mid*.3,1.0,.04+frost*.3)
cr2=cracks(110,9,30)
col=mix(C(52,132,176)+((mid-.5)*90+(fine-.5)*20)[...,None],C(208,238,248),cr2*.8)
pbr("glacial_ice",col,mid*2+big*3-cr2,2.0,.14+frost*.3+fine*.05,double=True)
rime=np.clip((mid*.7+fine*.7-.75)*3,0,1)
pbr("frosted_steel",mix(C(92,104,118)+((fine-.5)*30)[...,None],C(205,218,232),rime),rime+fine*.2,1.5,.34+rime*.5,mf=.7,double=True)
dune=fnoise(n,2.4,11); wind=fnoise(n,1.2,12)[0]
col=C(198,208,226)+((dune-.5)*40+(fine-.5)*18+(np.tile(wind,(n,1))-.5)*16)[...,None]
pbr("snow_ground",col,dune*5+fine*.4+np.tile(wind,(n,1)),1.6,.85+(fine-.5)*.1)
ridg=1-np.abs(fnoise(n,1.7,14)*2-1)
col=mix(C(44,46,56)+((mid-.5)*60+(fine-.5)*40)[...,None],C(186,198,216),np.clip((big-.56)*4+(ridg-.93)*5,0,1))
pbr("basalt_rock",col,ridg*4+mid*4+fine,1.6,.88+(fine-.5)*.1,double=True)
y_,x_=np.mgrid[0:256,0:256]/256
mat("red_white",jpg(mix(np.ones((256,256,3))*C(196,34,30),C(235,238,244),((y_*4)%1<.5).astype(float))),rf=.55,double=True)
mat("chevron",jpg(mix(np.ones((256,256,3))*C(200,30,28),C(240,242,246),(((x_+np.abs(y_-.5))*3)%1<.45).astype(float))),rf=.5,double=True)
for nm,col_,rf,mf in [("orange",(.95,.42,.05),.45,0),("white_panel",(.86,.89,.93),.4,.1),("dark_metal",(.16,.18,.21),.45,.7),("rubber",(.04,.04,.05),.9,0),
 ("pipe_insulation",(.62,.64,.68),.3,.8),("crate_blue",(.1,.25,.45),.55,.2),("crate_red",(.5,.1,.08),.55,.2),("window_dark",(.08,.12,.18),.05,.5),("bladder",(.22,.25,.2),.6,0),("mountain",(1,1,1),.9,0)]:
    mat(nm,color=col_,rf=rf,mf=mf,double=True)
for nm,c_,st_ in(("lamp_amber",(255,180,80),5),("window_yellow",(255,208,110),2.2),("flare_red",(255,60,40),6),("beacon_red",(255,30,30),5),("ice_glow",(40,170,235),1.1),("fissure_cyan",(30,230,255),2.6)):
    mat(nm,jpg(np.ones((8,8,3))*C(*c_)),rf=.4,double=True); glow(nm,st_)
mat("sign_start",signtex("START",(20,22,30),(120,235,255)),rf=.4,double=True); glow("sign_start")

# ---------- track & shortcuts ----------
CP=np.array([(-650,0,-420),(-350,0,-432),(0,0,-420),(330,0,-428),(520,2,-390),(625,6,-295),(585,10,-190),(450,14,-175),(210,18,-182),(105,21,-122),(205,24,-62),(450,28,-58),(625,32,-12),(598,37,82),(450,40,102),(120,44,100),(-90,45,140),(-150,44,250),(-60,42,360),(90,40,390),(320,40,388),(505,40,405),(575,40,480),(500,40,560),(300,39,562),(20,35,565),(-190,31,520),(-295,28,425),(-440,25,455),(-565,22,385),(-550,20,285),(-440,18,270),(-335,16,188),(-420,14,120),(-600,12,135),(-695,10,35),(-722,8,-90),(-700,5,-215),(-765,2,-325)],float)
dense=smooth(spline(CP),31)
for _ in range(2): dense[:,[0,2]]*=5000/length(dense)[-1]
SC=dense[:,0].max()/CP[:,0].max()
s=length(dense); L=s[-1]; M=int(L/2); S=np.arange(M)*L/M
P=np.stack([np.interp(S,s,np.r_[dense[:,i],dense[0,i]]) for i in range(3)],1)
def frame(P,closed=True):
    T=(np.roll(P,-1,0)-np.roll(P,1,0)) if closed else np.gradient(P,axis=0)
    T/=np.linalg.norm(T,axis=1,keepdims=True); R=np.cross(T,[0,1,0]); R/=np.linalg.norm(R,axis=1,keepdims=True); return T,R
T,R=frame(P)
head=np.unwrap(np.arctan2(T[:,2],T[:,0]))
curv=smooth((np.angle(np.exp(1j*(np.roll(head,-1)-np.roll(head,1))))/(2*L/M))[:,None],9)[:,0]
track=cKDTree(P[:,[0,2]])
def idx(x,z): return int(track.query([x*SC,z*SC])[1])
lake=(P[:,2]<-385*SC)
bridges=[idx(-20,565),idx(-640,130)]
W=np.where(lake,26.,23.)
for b in bridges: W[(np.arange(b-30,b+31))%M]=16
W=smooth(W[:,None],25)[:,0]; hw=W/2
corner=np.abs(curv)>1/110; corner=np.array([corner[(i+np.arange(-8,9))%M].any() for i in range(M)])
def shortcut(a,b,via,width):
    ia,ib=idx(*a),idx(*b)
    pts=[P[ia]-T[ia]*30,P[ia]]+[np.array([x*SC,0,z*SC]) for x,z in via]+[P[ib],P[ib]+T[ib]*30]
    lens=np.r_[0,np.cumsum([np.linalg.norm((pts[k+1]-pts[k])[[0,2]]) for k in range(len(pts)-1)])]
    for k in range(2,len(pts)-2): pts[k][1]=P[ia,1]+(P[ib,1]-P[ia,1])*(lens[k]-lens[1])/(lens[-2]-lens[1])
    d=[]
    for k in range(1,len(pts)-2):
        p0,p1,p2,p3=pts[k-1:k+3]
        for t in np.linspace(0,1,60,endpoint=False): d.append(.5*(2*p1+(p2-p0)*t+(2*p0-5*p1+4*p2-p3)*t*t+(3*p1-p0-3*p2+p3)*t**3))
    d=np.array(d+[P[ib]]); q=np.r_[0,np.cumsum(np.linalg.norm(np.diff(d,axis=0),axis=1))]; m=int(q[-1]/2)
    Q=np.stack([np.interp(np.linspace(0,q[-1],m),q,d[:,k]) for k in range(3)],1); t,r=frame(Q,False)
    return {"ia":ia,"ib":ib,"P":Q,"T":t,"R":r,"w":width,"len":float(q[-1]),"saved":float(((ib-ia)%M)*L/M-q[-1])}
SH={"A":shortcut((390,-178),(400,-60),[(318,-168),(282,-120),(322,-70)],8),
    "B":shortcut((235,389),(235,563),[(295,425),(300,475),(295,525)],9),
    "C":shortcut((-295,425),(-335,188),[(-285,370),(-300,300),(-318,240)],7)}
for k,q in SH.items():
    m=len(q["P"]); q["gap"]=None
    if k=="B":   # ramp + celah
        t=np.linspace(0,1,m); up=np.where((t>.3)&(t<=.45),(t-.3)/.15*3,0); arc=np.where((t>.45)&(t<.62),3*(1-(t-.45)/.17)+4*np.sin((t-.45)/.17*np.pi),0)
        q["P"][:,1]+=up+arc; q["gap"]=(int(m*.45),int(m*.60))

ALL=np.concatenate([P]+[q["P"] for q in SH.values()])
AHW=np.concatenate([hw]+[np.full(len(q["P"]),q["w"]/2) for q in SH.values()])
AY=ALL[:,1].copy()
o=M
for k,q in SH.items():
    if q["gap"]: AY[o:o+len(q["P"])]=np.interp(np.arange(len(q["P"])),[0,len(q["P"])-1],q["P"][[0,-1],1])
    o+=len(q["P"])
allt=cKDTree(ALL[:,[0,2]])
def clear(x,z):   # jarak dari tepi jalan terdekat
    d,i=allt.query(np.stack([x,z],-1),k=[1,2,3,4,5,6]); return (d-AHW[i]).min(-1)
def inside(x,z):
    px,pz=P[:,0],P[:,2]; qx,qz=np.roll(px,-1),np.roll(pz,-1)
    c=(pz>z)!=(qz>z); return bool(((x<(qx-px)*(z-pz)/(qz-pz+1e-9)+px)&c).sum()%2)

STATIC={}; INST={}; PROTO={}; GRP=["MainTrack"]; GROUPS={}
def add(m,p,pos=(0,0,0),yaw=0,**kw): STATIC.setdefault((GRP[0],m),[]).append(xf(p,pos,yaw,**kw))
def yawv(t): return float(np.arctan2(t[0],t[2]))
def qy(a): return [0,float(np.sin(a/2)),0,float(np.cos(a/2))]
def beam(m,a,b,r,n_=6):
    a=np.array(a,float); d=np.array(b,float)-a; l=np.linalg.norm(d); d/=l
    c=cyl(r,r,l,n_,cap=False); x=np.cross([0,1,0],d); k=d[1]
    if np.linalg.norm(x)<1e-6: Mx=np.eye(3)*[1,np.sign(k),1]
    else:
        K=np.array([[0,-x[2],x[1]],[x[2],0,-x[0]],[-x[1],x[0],0]]); Mx=np.eye(3)+K+K@K/(1+k)
    add(m,[c[0]@Mx.T+a,c[1]@Mx.T,c[2],c[3]])
def ribbon(m,pts,offs,hs,tile,norm=False,uw=.25):
    """pts=(P,R); offs: list fungsi/angka offset lateral"""
    Pp,Rr=pts; m_=len(Pp); q=np.r_[0,np.cumsum(np.linalg.norm(np.diff(Pp,axis=0),axis=1))]
    V=np.stack([Pp+Rr*np.broadcast_to(o,m_)[:,None]+[0,h,0] for o,h in zip(offs,hs)],1).reshape(-1,3)
    U=np.stack([np.stack([np.full(m_,k/(len(offs)-1) if norm else k*uw),q/tile],1) for k in range(len(offs))],1).reshape(-1,2)
    F=grid_faces(m_,len(offs)); nn=vnormals(V,F)
    if nn[:,1].sum()<0: F=F[:,::-1]; nn=-nn
    STATIC.setdefault((GRP[0],m),[]).append([V,nn,U,F])
loop=lambda a:np.r_[a,a[:1]]
# jalan utama
ribbon("packed_snow",(loop(P),loop(R)),[loop(hw)*f for f in np.linspace(-1,1,11)],[.04+.08*(1-f*f) for f in np.linspace(-1,1,11)],26,True)
for sg in(-1,1):   # tanggul salju berpahat
    off=[sg*(loop(hw)+o) for o in(0,.9,2,3.3,4.6)]
    bump=1+(vnoise(loop(P)[:,0],loop(P)[:,2]+sg*50,7,40)-.5)*.9
    V=[loop(P)+loop(R)*o[:,None]+np.c_[0*bump,h*bump,0*bump] for o,h in zip(off,(0,.75,1.25,.7,-.6))]
    V=np.stack(V,1).reshape(-1,3); F=grid_faces(M+1,5); nn=vnormals(V,F)
    if nn[:,1].sum()<0: F=F[:,::-1]; nn=-nn
    keep=np.ones(M+1,bool)
    for q in SH.values():
        for e in(q["ia"],q["ib"]): keep[(np.arange(e-18,e+19))%M]=False
    keep[M]=keep[0]; F=F[keep[F//5].all(1)]
    STATIC.setdefault(("MainTrack","snow_ground"),[]).append([V,nn,V[:,[0,2]]/14,F])
# jalan tikus
GRP[0]="Shortcuts"
for k,q in SH.items():
    m=len(q["P"]); h=q["w"]/2; cuts=[(0,m)] if not q["gap"] else [(0,q["gap"][0]+1),(q["gap"][1],m)]
    for a,b in cuts:
        ribbon({"A":"glacial_ice","B":"packed_snow","C":"frosted_steel"}[k],(q["P"][a:b],q["R"][a:b]),[-h,0,h],[.14,.17,.14],9,True)
        for sg in(-1,1): ribbon("red_white" if k=="B" else "dark_metal",(q["P"][a:b],q["R"][a:b]),[sg*h,sg*(h+.35)],[.14,.45],3)
# gua es biru (A)
def vault(m,q,a,b,rad,hgt,jit,tile,seed):
    nu=b-a; nv=18; V=[]
    for u_ in range(nu):
        p=q["P"][a+u_]; r=q["R"][a+u_]
        for k in range(nv+1):
            th=np.pi*k/nv; nz=(vnoise(np.array((a+u_)*2.0+k*.4),np.array(k*3.1),4.5,seed)-.5)*jit
            V.append(p+r*np.cos(th)*(rad+nz)+[0,np.sin(th)*(hgt+nz)-.6,0])
    V=np.array(V); F=grid_faces(nu,nv+1); U=np.array([[k/nv*5,u_*2/tile] for u_ in range(nu) for k in range(nv+1)])
    STATIC.setdefault((GRP[0],m),[]).append([V,vnormals(V,F),U,F])
qa=SH["A"]; ma=len(qa["P"]); a0,a1=int(ma*.14),int(ma*.86)
vault("glacial_ice",qa,a0,a1,6.2,7,1.6,9,51); vault("basalt_rock",qa,a0,a1,13,17,6,14,52); vault("snow_ground",qa,a0+2,a1-2,11,20,5,14,53)
for u_ in range(a0+3,a1-2,5):
    p=qa["P"][u_]; r=qa["R"][u_]
    for sg in(-1,1):
        add("ice_glow",cbox(.18,.18,4.5,b=.05),p+r*sg*5.2+[0,.5,0],yawv(qa["T"][u_]))
for u_ in(int(ma*.06),int(ma*.1),int(ma*.9),int(ma*.94)):
    for sg in(-1,1):
        p=qa["P"][u_]+qa["R"][u_]*sg*5; add("dark_metal",cyl(.05,.05,1,6),p); add("flare_red",ball(.2,(0,1.15,0),lv=1),p)
# parit pipa (C)
qc=SH["C"]; mc=len(qc["P"])
for a in range(6,mc-8,3):
    p=qc["P"][a]; r=qc["R"][a]; y=yawv(qc["T"][a])
    for sg in(-1,1):
        add("frosted_steel",cbox(.4,3.2,6.1,b=.08),p+r*sg*4.2+[0,1.4,0],y); add("dark_metal",cbox(.25,3.6,.35,b=.04),p+r*sg*3.95+[0,1.6,0],y)
for sg,h_,rr in((-1,3.5,.55),(-1,4.6,.35),(1,3.6,.45)):
    for a in range(6,mc-12,4): beam("pipe_insulation",qc["P"][a]+qc["R"][a]*sg*4.5+[0,h_,0],qc["P"][a+4]+qc["R"][a+4]*sg*4.5+[0,h_,0],rr,10)
p=qc["P"][mc//2]; y=yawv(qc["T"][mc//2]); r=qc["R"][mc//2]   # jembatan stasiun
add("frosted_steel",cbox(40,.6,7,b=.2),p+[0,7.5,0],y)
for sg in(-1,1):
    for z in(-3.3,3.3): add("dark_metal",cbox(40,.12,.12,b=.03),p+rot(y)@[0,8.9,z],y)
    add("dark_metal",cbox(1.2,8,1.2,b=.25),p+r*sg*7.5+[0,3.5,0],y)
    for x in np.arange(-19,20,2.4): add("dark_metal",cbox(.09,1.1,.09,b=.02),p+rot(y)@[x,8.35,sg*3.3],y)
# helipad + ramp (B)
qb=SH["B"]; mb=len(qb["P"]); p=qb["P"][int(mb*.72)]; base=float(np.interp(.72,[0,1],qb["P"][[0,-1],1]))
add("dark_metal",cyl(19,20,.5,40),(p[0],base-.42,p[2]))
for a in np.linspace(0,6.283,40,endpoint=False): add("lamp_amber",ball(.22,(0,0,0),lv=0),(p[0]+18*np.cos(a),base+.2,p[2]+18*np.sin(a)))
for x,w_,d_ in((-4,1.2,12),(4,1.2,12),(0,7,1.2)): add("white_panel",cbox(w_,.06,d_,b=.02),(p[0]+x,base+.16,p[2]))
for a in range(int(mb*.3),int(mb*.45),2):
    for sg in(-1,1):
        q_=qb["P"][a]+qb["R"][a]*sg*4.8; add("orange",cbox(.3,q_[1]-base+1.2,.3,b=.06),(q_[0],(q_[1]+base)/2,q_[2]))

# ---------- trackside: tiang salju, chevron, pagar, jembatan es, terowongan ----------
GRP[0]="MainTrack"
def pm(name,grp,groups): PROTO[name]=(grp,protomesh(name,groups))
pm("marker","MainTrack",{"orange":[cyl(.09,.06,4,8)],"white_panel":[cyl(.1,.1,.35,8,(0,3.3,0))],"lamp_amber":[ball(.13,(0,4.05,0),lv=1)]})
pm("chevron","MainTrack",{"chevron":[cbox(.15,1.5,2.4,(0,1.7,0),.04,tile=2.4)],"dark_metal":[cbox(.12,1.4,.12,(0,.6,0),.03)]})
pm("fence","MainTrack",{"dark_metal":[cbox(.14,1.5,.14,(0,.75,0),.04)],"orange":[cbox(.05,.14,4.1,(0,h,2),.02) for h in(.6,.95,1.3)]})
busy=[q[k] for q in SH.values() for k in("ia","ib")]
def nearjoin(i): return any(min((i-e)%M,(e-i)%M)<20 for e in busy)
for i in range(0,M,2):
    y=yawv(T[i])
    for sg in(-1,1):
        if nearjoin(i): continue
        if i%8==0: inst("marker",P[i]+R[i]*sg*(hw[i]+2.2)+[0,.6,0],y)
        if corner[i] and i%6==0 and sg==(-1 if curv[i]>0 else 1): inst("chevron",P[i]+R[i]*sg*(hw[i]+5),y+(np.pi if sg>0 else 0))
        if lake[i] or (i//150)%3==0: inst("fence",P[i]+R[i]*sg*(hw[i]+5.6),y)
for b in bridges:   # jembatan es
    for i in range(b-30,b+31,3):
        for sg in(-1,1):
            p=P[i%M]+R[i%M]*sg*(hw[i%M]+.6); y=yawv(T[i%M])
            add("red_white",cbox(.45,1.1,6.2,b=.1),p+[0,.5,0],y); add("glacial_ice",cbox(.8,9,6.2,b=.3),p+[0,-5,0],y)
tunnels=[idx(-90,140),idx(-700,-215)]
for t_ in tunnels:
    q={"P":P[np.arange(t_-22,t_+23)%M],"R":R[np.arange(t_-22,t_+23)%M]}
    vault("frosted_steel",q,0,45,14.5,9,0,5,61); vault("snow_ground",q,0,45,18,13,5,14,62)
    for a in range(0,45,5):
        p=q["P"][a]; y=yawv(T[(t_-22+a)%M])
        for k in range(10):
            t0,t1=k/10*np.pi,(k+1)/10*np.pi; r=q["R"][a]
            beam("dark_metal",p+r*np.cos(t0)*14.2+[0,np.sin(t0)*8.7-.6,0],p+r*np.cos(t1)*14.2+[0,np.sin(t1)*8.7-.6,0],.3)
        add("lamp_amber",cbox(2.5,.15,.4,b=.05),p+[0,8,0],y)
    for a in np.arange(-12,13,1.3):   # icicle di mulut terowongan
        for e in(0,44):
            h=rng.uniform(.6,2); y0=np.sqrt(max(0,1-(a/14.5)**2))*9-.6
            add("glacial_ice",cyl(0.01,.22,h,6,cap=False),q["P"][e]+q["R"][e]*a+[0,y0-h,0])
st=idx(-250,-430)
for sg in(-1,1): add("frosted_steel",cbox(.8,10,.8,b=.2),P[st]+R[st]*sg*(hw[st]+1.5)+[0,4.5,0],yawv(T[st]))
add("frosted_steel",cbox(W[st]+4,.7,.7,b=.15),P[st]+[0,9.5,0],yawv(T[st]))
add("sign_start",quad([(6,0,0),(-6,0,0),(-6,2.4,0),(6,2.4,0)]),P[st]+[0,6.8,0],yawv(T[st]))

# ---------- hazards ----------
GRP[0]="Hazards"; HZ=[]
def hz(type_,p,r,**eff): HZ.append({"id":f"{type_}_{len(HZ)}","type":type_,"position":[round(float(a),2) for a in p],"radius":r,**eff}); return HZ[-1]
ends=np.where(np.diff(corner.astype(int))==-1)[0]
for c in list(ends)[::max(1,len(ends)//9)]+[idx(-100,-420),idx(150,-425)]:
    i=(int(c)+6)%M; h=hz("black_ice",P[i],9,gripMultiplier=.35,roughness=.04)
    V=[P[i]+[0,.17,0]]; n_=30
    for k in range(n_):
        a=k/n_*6.283; rr=rng.uniform(.75,1.15); j=(i+int(round(np.cos(a)*rr*14/(L/M))))%M
        V.append(P[j]+R[j]*np.sin(a)*rr*min(8,hw[j]-1.5)+[0,.17,0])
    V=np.array(V); F=np.array([(0,1+(k+1)%n_,1+k) for k in range(n_)])
    if vnormals(V,F)[:,1].sum()<0: F=F[:,::-1]
    node(f"Hazard_{h['id']}","Hazards",mesh(h["id"],[prim([V,np.tile([0.,1,0],(len(V),1)),V[:,[0,2]]/18,F],"black_ice")]))
for x,z,sg in((-500,-422,1),(100,-423,1),(-250,520,-1),(-690,40,1)):
    i=idx(x,z); hz("crosswind_gust",P[i],60,direction=[round(float(a),3) for a in R[i]*sg],force_mps2=3.2,period_s=7,duty=.55)
for t_ in tunnels:
    i=(t_+28)%M
    for kind,o in(("falling_icicles",-4),("snowbank_collapse",hw[i]-3)):
        p=P[i]+R[i]*o; h=hz(kind,p,4,speed_factor=.82 if kind=="falling_icicles" else .65,snow_burst=True)
        parts={"glacial_ice":[xf(cyl(.02,.3,rng.uniform(.8,1.6),6),(rng.uniform(-2,2),.05,rng.uniform(-3,3)),roll=rng.uniform(1.2,1.9),yaw=rng.random()*6) for _ in range(14)]} if kind=="falling_icicles" else {"snow_ground":[ball(rng.uniform(.6,1.5),(rng.uniform(-2.5,2.5),0,rng.uniform(-3,3)),(1,.6,1),2,.2) for _ in range(9)]}
        node(f"Hazard_{h['id']}",  "Hazards",protomesh(h["id"],parts),translation=p.tolist())
gate=protomesh("gate",{"red_white":[cbox(3.4,.3,.18,(0,1.1,0),.05,tile=1.2),cbox(3.4,.3,.18,(0,.6,0),.05,tile=1.2)],"dark_metal":[cbox(.14,1.4,.14,(x,.7,0),.03) for x in(-1.7,1.7)]})
drum=protomesh("drum",{"orange":[cyl(.45,.45,1.15,14)],"white_panel":[cyl(.47,.47,.18,14,(0,.5,0))]})
pylon=protomesh("pylon",{"red_white":[cyl(.3,.22,1.5,14,tile=1.5)],"lamp_amber":[ball(.18,(0,1.6,0))]})
for k,q in SH.items():
    i=max(8,int(len(q["P"])*.09)); p=q["P"][i]; y=yawv(q["T"][i])
    for n_,x in enumerate((-q["w"]/4,q["w"]/4)):
        pos=p+q["R"][i]*x+[0,.15,0]; h=hz("breakable_gate",pos,2,speed_factor=.88,shortcut=k)
        node(f"Hazard_{h['id']}","Hazards",gate,translation=pos.tolist(),rotation=qy(y))
    for sg in(-1,1):
        for n_ in range(3):
            pos=p+q["R"][i]*sg*(q["w"]/2+1+n_*.3)+q["T"][i]*n_*1.3; node(f"Drum_{k}_{sg}_{n_}","Hazards",drum,translation=pos.tolist())
    pos=q["P"][i+6]+[0,.15,0]; h=hz("retractable_pylon",pos,1.2,speed_factor=.4,period_s=5,shortcut=k)
    node(f"Hazard_{h['id']}","Hazards",pylon,translation=pos.tolist())

# ---------- terrain ----------
def ridged(x,z,sc,sd): return 1-np.abs(vnoise(x,z,sc,sd)*2-1)
crev=[(P[b,0],P[b,2],yawv(R[b])) for b in bridges]+[(qb["P"][int(mb*.53),0],qb["P"][int(mb*.53),2],yawv(qb["R"][int(mb*.53)]))]
def height(x,z):
    x=np.asarray(x,float); z=np.asarray(z,float)
    d,i=allt.query(np.stack([x,z],-1),k=[1,2,3,4,5,6]); e=(d-AHW[i]).min(-1)
    base=AY[i[...,0]]; 
    _,far=allt.query(np.stack([x,z],-1),k=list(range(1,900,45)))
    soft=AY[far].mean(-1)
    nat=soft-2+(vnoise(x,z,110,1)*22+ridged(x,z,48,2)**2*11+ridged(x,z,17,3)*3-9)*ss(8,70,e)
    nat=np.where((z<-375*SC)&(np.abs(x+40)<760*SC),-.45+ss(45,90,e)*ss(-540*SC,-620*SC,z)*18,nat)
    t=ss(6,30,e); h=(base-.6)*(1-t)+nat*t
    for cx,cz,a in crev:
        al=(x-cx)*np.sin(a)+(z-cz)*np.cos(a); ac=(x-cx)*np.cos(a)-(z-cz)*np.sin(a)
        cut=ss(9,6,np.abs(ac))*ss(46,26,np.abs(al)); h=h*(1-cut)+(base-14)*cut
    return h
G=4.5; gx=np.arange(P[:,0].min()-260,P[:,0].max()+260,G); gz=np.arange(P[:,2].min()-260,P[:,2].max()+260,G); X,Z=np.meshgrid(gx,gz)
TV=np.stack([X,height(X,Z),Z],-1).reshape(-1,3); TF=grid_faces(len(gz),len(gx)); TN=vnormals(TV,TF)
if TN[:,1].sum()<0: TF=TF[:,::-1]; TN=-TN
fn_=np.cross(TV[TF[:,1]]-TV[TF[:,0]],TV[TF[:,2]]-TV[TF[:,0]]); fn_/=np.maximum(np.linalg.norm(fn_,axis=1,keepdims=True),1e-9)
c_=TV[TF].mean(1)
kind=np.where(np.abs(fn_[:,1])<.74,np.where(np.abs(fn_[:,0])>np.abs(fn_[:,2]),1,2),0)
kind=np.where((c_[:,2]<-375*SC)&(c_[:,1]<0)&(np.abs(c_[:,0]+40)<760*SC),4,kind)
for name,m,ks,grp in(("snow","snow_ground",[0],"Infield"),("rock","basalt_rock",[1,2,3],"Infield"),("lake","black_ice",[4],"Outfield")):
    sel=np.isin(kind,ks); key=TF[sel].ravel()*5+np.repeat(kind[sel],3); uq,inv=np.unique(key,return_inverse=True); vi=uq//5; k_=uq%5; V=TV[vi]
    uv=np.where(((k_==1)|(k_==2))[:,None],np.c_[np.where(k_==1,V[:,2],V[:,0]),-V[:,1]]/13,V[:,[0,2]]/(30 if m=="black_ice" else 16))
    node("Terrain_"+name,grp,mesh("terrain_"+name,[prim([V,TN[vi],uv,inv.reshape(-1,3)],m)]))

# ---------- retakan cyan, kristal, jembatan mesh ----------
def put(x,z): GRP[0]="Infield" if inside(x,z) else "Outfield"
for cx,cz,a in crev:
    put(cx,cz); d=np.array([np.sin(a),0,np.cos(a)]); y0=float(AY[allt.query([cx,cz])[1]])-13.6
    for k in range(-20,21,2): add("fissure_cyan",cbox(rng.uniform(.8,3),.2,4,b=.05),np.array([cx,y0,cz])+d*k*2+[rng.uniform(-2,2),0,0],a)
def fissure(x,z,ln):
    a=rng.random()*6.28; pts=[np.array([x,z])]
    for k in range(int(ln/5)): a+=rng.normal(0,.5); pts.append(pts[-1]+[np.cos(a)*5,np.sin(a)*5])
    pts=np.array(pts)
    if clear(pts[:,0],pts[:,1]).min()<10: return False
    V3=np.c_[pts[:,0],height(pts[:,0],pts[:,1])+.35,pts[:,1]]; t,r=frame(V3,False); w=np.sin(np.linspace(.1,3.04,len(V3)))*1.3
    put(x,z); ribbon("fissure_cyan",(V3,r),[-w,w],[0,0],9); 
    for sg in(-1,1): ribbon("glacial_ice",(V3,r),[sg*w,sg*(w+1.6)],[0,.7],9)
    m_=len(V3)//2; add("frosted_steel",cbox(6.5,.18,3,b=.05),V3[m_]+[0,1,0],yawv(t[m_])+np.pi/2)
    return True
made=0
for _ in range(3000):
    if made>=28: break
    x=rng.uniform(gx[0]+80,gx[-1]-80); z=rng.uniform(-330*SC,gz[-1]-80)
    made+=fissure(x,z,rng.uniform(30,80))

# ---------- stasiun riset & yard logistik ----------
taken=[]
def spot(x,z,r,search=160):
    for k in range(400):
        a=k*2.4; d=search*np.sqrt(k/400); px,pz=x*SC+np.cos(a)*d,z*SC+np.sin(a)*d
        if float(clear(px,pz))>r+8 and all(np.hypot(px-u_,pz-w_)>r+q for u_,w_,q in taken):
            hs=height(np.array([px,px-r*.7,px+r*.7,px,px]),np.array([pz,pz,pz,pz-r*.7,pz+r*.7]))
            if np.ptp(hs)>r*.7: continue
            taken.append((px,pz,r)); put(px,pz); return np.array([px,float(hs.mean()),pz])
dishes=[]
dV=[];dF=[]
for j in range(7):
    for k in range(25):
        rr=j/6*6; a=k/24*6.283; dV.append((rr*np.cos(a),rr*np.sin(a),rr*rr*.07))
dV=np.array(dV); dF=grid_faces(7,25)
dish=protomesh("dish",{"white_panel":[part(dV,dF)],"dark_metal":[cbox(.25,.25,3.4,(0,0,1.7),.06),ball(.5,(0,0,3.5))]})
def dome(p,r):
    V,F=ico(2); keep=(V[F][:,:,1].mean(1)>-.02); F=F[keep]
    add("white_panel",[V*r*.985,V,V[:,[0,2]]*r/4,F],p)
    for a,b in {tuple(sorted((f[i],f[(i+1)%3]))) for f in F for i in range(3)}: beam("orange" if (a+b)%5==0 else "dark_metal",p+V[a]*r,p+V[b]*r,.14,6)
    for k in range(10):
        a=k*.628; add("window_yellow",cbox(1.4,.9,.35,b=.1),p+[np.cos(a)*r*.95,2,np.sin(a)*r*.95],np.pi/2-a)
    add("dark_metal",cyl(r*1.04,r*1.04,6,28),p+[0,-5.8,0])
def pod(p,y,col):
    Q=rot(y)
    add(col,cbox(11,3.6,4.6,(0,2.8,0),.7,4),p,y)
    for x in(-4.5,4.5):
        for z in(-1.8,1.8): add("dark_metal",cyl(.18,.18,4,8),p+Q@[x,-3,z])
    for x in np.arange(-4,4.1,2):
        for z in(-2.32,2.32): add("window_yellow",cbox(1.1,.9,.08,b=.02),p+Q@[x,3,z],y)
    add("snow_ground",cbox(10.6,.35,4.3,(0,4.7,0),.17,8),p,y)
for cx,cz in((150,250),(420,200),(-230,30),(330,490),(-420,340),(80,20)):
    c=spot(cx,cz,13)
    if c is None: continue
    dome(c,rng.uniform(9,13))
    for k in range(4):
        p=spot(cx+np.cos(k*1.7)*34/SC,cz+np.sin(k*1.7)*34/SC,7,50)
        if p is None: continue
        pod(p,float(rng.random()*6),["orange","white_panel"][k%2])
        a=p+[0,2,0]; b=c+[0,2,0]; d=b-a; l=np.linalg.norm(d)
        if l<70 and float(clear(np.linspace(a[0],b[0],20),np.linspace(a[2],b[2],20)).min())>4:
            put(*((a+b)/2)[[0,2]]); mid_=(a+b)/2; add("frosted_steel",cbox(1.8,.2,l,b=.06),mid_,yawv(d/l),pitch=-float(np.arcsin(d[1]/l)))
            for sg in(-1,1): beam("dark_metal",a+np.array([d[2],0,-d[0]])/l*sg+[0,1,0],b+np.array([d[2],0,-d[0]])/l*sg+[0,1,0],.07)
for cx,cz in((230,230),(-260,-40),(470,510),(-520,210),(520,-10)):
    p=spot(cx,cz,9)
    if p is None: continue
    add("frosted_steel",cyl(1.6,.8,7,10),p); k=len(dishes); dishes.append(f"Dish_{k}")
    node(f"Dish_{k}",GRP[0],dish,translation=(p+[0,9,0]).tolist())
def snowcat(p,y):
    Q=rot(y)
    for sg in(-1,1):
        add("rubber",cbox(.9,1,5.6,(sg*1.6,.55,0),.45),p,y)
        for z in(-1.9,-.6,.7,2): add("dark_metal",xf(cyl(.36,.36,1,10),(0,0,0),roll=np.pi/2),p+Q@[sg*1.6+.5,.55,z],y)
    add("orange",cbox(2.7,1,4.6,(0,1.5,0),.3),p,y); add("orange",cbox(2.5,1.4,2.2,(0,2.65,.7),.35),p,y)
    add("window_dark",cbox(2.56,.75,1.9,(0,2.8,.75),.1),p,y); add("lamp_amber",cbox(.5,.2,.3,(0,3.45,.7),.08),p,y)
    add("dark_metal",cbox(3.6,.8,.25,(0,.7,3.3),.1),p,y)
def container(p,y,c): 
    add(c,cbox(6.1,2.6,2.45,(0,1.3,0),.12),p,y)
    for x in np.arange(-2.8,2.9,.55): add(c,cbox(.14,2.3,2.55,(x,1.3,0),.04),p,y)
    add("snow_ground",cbox(6,.35,2.4,(0,2.75,0),.17,8),p,y)
pm("drum_i","Infield",{"orange":[cyl(.45,.45,1.15,10)],"dark_metal":[cyl(.47,.47,.1,10,(0,.35,0)),cyl(.47,.47,.1,10,(0,.75,0))]})
pm("mast","Infield",{"frosted_steel":[cyl(.14,.06,14,6)],"beacon_red":[ball(.25,(0,14.1,0))]})
legs=[xf(cbox(.18,18.2,.18,(0,9,0),.04),(sx*.8,0,sz*.8),roll=sx*.045,pitch=-sz*.045) for sx in(-1,1) for sz in(-1,1)]
pm("flood","Infield",{"frosted_steel":legs+[cbox(1.5,.1,1.5,(0,h,0),.03) for h in(3,7,11,15)]+[cbox(3.2,.3,.5,(0,18.2,0),.08)],"lamp_amber":[cbox(.6,.45,.3,(x,17.8,0),.1) for x in(-1.2,0,1.2)]})
floods=[]
for cx,cz in((200,310),(-300,80),(-200,200),(400,480),(250,20),(-480,200)):
    for k in range(14):
        p=spot(cx,cz,5,120)
        if p is None: continue
        y=float(rng.random()*6)
        if k%4==0: snowcat(p,y)
        elif k%4==1: add("bladder",ball(1,(0,.8,0),(3.6,1.1,2.4),3,.02),p,y)
        else:
            container(p,y,["crate_blue","crate_red","orange"][k%3])
            for n_ in range(5): inst("drum_i",p+rot(y)@[-2+n_*1.0,0,2.3],y)
for i in range(0,M,95):
    j=(i+10)%M; p=P[j]+R[j]*(1 if i%190 else -1)*(hw[j]+11)
    if float(clear(p[0],p[2]))>7: inst("flood",np.array([p[0],float(height(p[0],p[2]))-.2,p[2]]),yawv(T[j])); floods.append([round(float(a),1) for a in P[j]+[0,8,0]])
# scatter: kristal es, batu, gumuk
for k in range(3):
    pm(f"shard{k}","Infield",{"glacial_ice":[xf(cyl(rng.uniform(.3,.6),.02,rng.uniform(1.4,3.6),5,cap=False),(rng.uniform(-.8,.8),-.2,rng.uniform(-.8,.8)),roll=rng.uniform(-.45,.45),pitch=rng.uniform(-.45,.45)) for _ in range(6)]})
    pm(f"rock{k}","Infield",{"basalt_rock":[ball(1,(0,0,0),(1,.7,1),2,.3)]})
    pm(f"dune{k}","Infield",{"snow_ground":[ball(1,(0,0,0),(2.6,.55,1.4),3,.08)]})
def scatter(count,name,cond,smin,smax,margin,dy=0):
    n_=0
    while n_<count:
        xs=rng.uniform(gx[0]+10,gx[-1]-10,3000); zs=rng.uniform(gz[0]+10,gz[-1]-10,3000); e=clear(xs,zs); hs=height(xs,zs)
        ok=(e>margin)&cond(xs,zs,hs)
        for x,z,h in zip(xs[ok],zs[ok],hs[ok]):
            if n_>=count: return
            if any(np.hypot(x-a,z-b)<r+2 for a,b,r in taken): continue
            inst(name,np.array([x,h+dy,z]),rng.random()*6,rng.uniform(smin,smax)); n_+=1
for k in range(3):
    scatter(550,f"shard{k}",lambda x,z,h:vnoise(x,z,70,41)>.52,.5,2.4,7)
    scatter(650,f"rock{k}",lambda x,z,h:vnoise(x,z,55,42)>.45,.5,3,8,-.3)
    scatter(700,f"dune{k}",lambda x,z,h:h>0,.6,2.6,9,-.2)
for x,z in((-600,500),(700,250),(-100,-150),(640,560),(-750,300)): inst("mast",spot(x,z,4,200),0,rng.uniform(1.4,2.2))

# ---------- outfield: rak gletser, menara radio, pegunungan ----------
GRP[0]="Outfield"
cx0,cz0=float(P[:,0].mean()),float(P[:,2].mean())
rx,rz=np.ptp(P[:,0])/2+230,np.ptp(P[:,2])/2+230
for k in range(70):
    a=k/70*6.283+rng.normal(0,.03); x,z=cx0+np.cos(a)*rx*1.12,cz0+np.sin(a)*rz*1.12
    add("glacial_ice",ball(1,(0,0,0),(rng.uniform(35,65),rng.uniform(16,42),rng.uniform(20,35)),3,.14),(x,-4,z),float(np.pi/2-a))
for a in(.4,1.9,3.5,5.2):
    x,z=cx0+np.cos(a)*rx,cz0+np.sin(a)*rz; y=float(height(np.clip(x,gx[0],gx[-1]),np.clip(z,gz[0],gz[-1])))
    for sx,sz in((-1,-1),(1,-1),(1,1),(-1,1)): beam("frosted_steel",(x+sx*6,y-4,z+sz*6),(x+sx*.6,y+90,z+sz*.6),.35)
    for h in range(8,88,8):
        w=6-5.4*h/90; c=[(x-w,y+h,z-w),(x+w,y+h,z-w),(x+w,y+h,z+w),(x-w,y+h,z+w)]
        for j in range(4): beam("orange" if (h//8)%2 else "white_panel",c[j],c[(j+1)%4],.18,4)
    for h in(45,91): add("beacon_red",ball(1.1,(0,0,0)),(x,y+h,z))
na,nr=420,34; A,Rr=np.meshgrid(np.linspace(0,2*np.pi,na+1),np.linspace(0,1,nr))
rad_=1.2+Rr*1.0; MX=cx0+np.cos(A)*rx*rad_; MZ=cz0+np.sin(A)*rz*rad_
MY=-12+np.sin(np.clip(Rr*1.2,0,1)*np.pi)**.8*(50+170*ridged(MX,MZ,260,21)**2+110*ridged(MX,MZ,105,22)**2+35*ridged(MX,MZ,40,23)+12*ridged(MX,MZ,16,24))
MY[:,-1]=MY[:,0]
MV=np.stack([MX,MY,MZ],-1).reshape(-1,3); MF=grid_faces(nr,na+1); MN=vnormals(MV,MF)
if MN[:,1].sum()<0: MF=MF[:,::-1]; MN=-MN
sn=ss(.38,.72,MN[:,1]+(vnoise(MV[:,0],MV[:,2],19,25)-.5)*.6)
col=np.array([.022,.026,.045])*(1-sn[:,None])+np.array([.62,.7,.85])*sn[:,None]
node("Mountains","Outfield",mesh("mountains",[prim([MV,MN,MV[:,[0,2]]/60,MF,col],"mountain")]))

# ---------- export ----------
for (grp,m),parts in STATIC.items(): node(f"{grp}_{m}",grp,mesh(f"{grp}_{m}",[prim(merge(parts),m)]))
for (name,cx,cz),lst in INST.items():
    grp,msh=PROTO[name]
    attr={k:acc(np.array([l[j] for l in lst]),t) for j,(k,t) in enumerate((("TRANSLATION","VEC3"),("ROTATION","VEC4"),("SCALE","VEC3")))}
    node(f"Inst_{name}_{cx}_{cz}",grp,msh,extensions={"EXT_mesh_gpu_instancing":{"attributes":attr}})
COLS=["MainTrack","Shortcuts","Hazards","Infield","Outfield"]
for grp in COLS:
    gl["nodes"].append({"name":"COL_"+grp,"children":GROUPS.get(grp,[])}); gl["scenes"][0]["nodes"].append(len(gl["nodes"])-1)
gl["buffers"]=[{"byteLength":len(BIN)}]
while len(BIN)%4: BIN.append(0)
js=json.dumps(gl,separators=(',',':')).encode(); js+=b' '*(-len(js)%4)
os.makedirs(OUT,exist_ok=True); GLB=os.path.join(OUT,'arctic_outpost.glb')
with open(GLB,'wb') as f:
    f.write(struct.pack('<III',0x46546C67,2,28+len(js)+len(BIN))+struct.pack('<II',len(js),0x4E4F534A)+js+struct.pack('<II',len(BIN),0x004E4942)+BIN)
r3=lambda a:[round(float(v_),3) for v_ in a]
def pose(i): i%=M; return {"position":r3(P[i]+[0,.2,0]),"forward":r3(T[i]),"yaw_rad":round(yawv(T[i]),4)}
def line(Pp,Tt,Rr,w,step): return [{"p":r3(Pp[i]),"f":r3(Tt[i]),"r":r3(Rr[i]),"w":round(float(w[i]),2)} for i in range(0,len(Pp),step)]
sm=lambda i:round(float(((i-st)%M)*L/M),1)
sun=np.array([-.8,.2,-.3]); sun/=np.linalg.norm(sun)
cks=[{"id":k,"s_m":k*450,"half_width_m":round(float(hw[(st+int(k*450/L*M))%M]+4),1),**pose(st+int(k*450/L*M))} for k in range(int(L//450)+1)]
def bypass(q): return [c["id"] for c in cks if 0<((int(c["s_m"]/L*M)+st-q["ia"])%M)<(q["ib"]-q["ia"])%M]
names={"A":"Blue Ice Cavern Cut","B":"Helipad Jump Ramp","C":"Fuel Pipe Trench"}
cfg={"name":"Sub-Zero Glacier Research Outpost","schema_version":"1.0","model":"arctic_outpost.glb","units":"meter","up_axis":"Y",
"collections":COLS,
"track":{"length_m":round(float(L),1),"width_range_m":[round(float(W.min()),1),round(float(W.max()),1)],"min_corner_radius_m":round(float(1/np.abs(curv).max()),1),"elevation_range_m":r3([P[:,1].min(),P[:,1].max()])},
"spawnPoint":pose(st-8),"checkpointInterval_m":450,"checkpoints":cks,
"shortcuts":[{"id":k,"name":names[k],"width_m":q["w"],"length_m":round(q["len"],1),"saved_m":round(q["saved"],1),
 "entryS":sm(q["ia"]),"exitS":sm(q["ib"]),"entryZ":round(float(P[q["ia"],2]),2),"exitZ":round(float(P[q["ib"],2]),2),"entry":r3(P[q["ia"]]),"exit":r3(P[q["ib"]]),
 "gripMultiplier":{"A":.5,"B":.65,"C":.8}[k],"jump":({"takeoff":r3(q["P"][q["gap"][0]]),"landing":r3(q["P"][q["gap"][1]]),"min_speed_kmh":90} if q["gap"] else None),
 "bypassedCheckpoints":bypass(q),"centerline":line(q["P"],q["T"],q["R"],np.full(len(q["P"]),q["w"]),2)} for k,q in SH.items()],
"hazards":HZ,
"road":{"material":"packed_snow","roughness":0.72,"metalness":0.0,"gripMultiplier":0.7,"normalScale":1.0,
 "lakeStraight":{"gripMultiplier":0.5,"lateralGripMultiplier":0.42,"fromS":sm(idx(-600,-420)),"toS":sm(idx(400,-425))}},
"surfaces":{"packed_snow":{"grip":0.7,"roughness":0.72},"black_ice":{"grip":0.35,"roughness":0.04},"glacial_ice":{"grip":0.5,"roughness":0.14},"frosted_steel":{"grip":0.8,"roughness":0.34},"snowbank":{"grip":0.4,"roughness":0.85}},
"lighting":{"toneMapping":"ACESFilmicToneMapping","exposure":1.05,"sun":{"direction_to_sun":r3(sun),"color":"#c8a8ff","intensity":1.9,"shadowMapSize":2048,"shadowHalfSize_m":85},
 "hemisphere":{"sky":"#7f9cff","ground":"#3a3f66","intensity":1.0},"ibl":{"zenith":[0.012,0.02,0.07],"horizon":[0.24,0.2,0.46],"ground":[0.05,0.07,0.12],"aurora":[0.05,0.75,0.45],"environmentIntensity":1.1},
 "floodlights":{"color":"#ffab55","intensity":900,"range_m":60,"active":8,"positions":floods}},
"fog":{"type":"FogExp2","color":"#4a4f80","density":0.0019},
"bloom":{"strength":0.45,"radius":0.5,"threshold":0.92},
"ssr":{"materials":["black_ice"],"steps":40},"ssao":{"radius_m":1.3,"intensity":1.0},
"antialias":{"msaaSamples":4,"smaa":True,"maxPixelRatio":2},
"effects":{"snow":{"count":5000,"box_m":[90,30,90],"wind":[9,-2.2,3]},"spin":dishes,"spin_rad_s":0.35,"steamVents":[r3([u_,float(height(u_,w_))+1,w_]) for u_,w_,r in taken[:8]]},
"centerline":line(P,T,R,W,2)}
json.dump(cfg,open(os.path.join(OUT,'arctic_outpost_config.json'),'w'),separators=(',',':'))
gap=min(np.linalg.norm(P[i]-P[j]) for i in range(0,M,5) for j in range(0,M,5) if min((i-j)%M,(j-i)%M)>80)
print(json.dumps(cfg["track"]),"gap",round(float(gap),1),[(q["id"],q["saved_m"],q["bypassedCheckpoints"]) for q in cfg["shortcuts"]],"hazards",len(HZ),"inst",sum(map(len,INST.values())),f"MB {len(BIN)/1e6:.1f}")
try: import bpy
except ImportError: bpy=None
if bpy:
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=GLB)
    for root in [o for o in bpy.data.objects if o.name.startswith("COL_")]:
        col=bpy.data.collections.new(root.name[4:]); bpy.context.scene.collection.children.link(col)
        for o in [root,*root.children_recursive]:
            for c in list(o.users_collection): c.objects.unlink(o)
            col.objects.link(o)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT,'arctic_outpost.blend'))
    print("Blender collections",[c.name for c in bpy.context.scene.collection.children])
