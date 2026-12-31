#!/usr/bin/env python3
"""Mediterranean Coastal Highway & Cliffside Market -> coastal_highway.glb + coastal_track_config.json
Blender : blender --background --python generate_coastal_track.py -- OUTDIR   (juga menyimpan .blend ber-collection)
Python  : python generate_coastal_track.py OUTDIR      (cukup numpy; scipy/pillow opsional)"""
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
rng=np.random.default_rng(21)
C=lambda *c:np.array(c,float)
def jpg(a,q=87):
    a=np.clip(a,0,255).astype(np.uint8)
    if Image:
        b=io.BytesIO(); Image.fromarray(a).save(b,'JPEG',quality=q); return b.getvalue()
    h,w=a.shape[:2]; chunk=lambda t,d:struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d))
    raw=b''.join(b'\0'+a[y].tobytes() for y in range(h))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw,6))+chunk(b'IEND',b'')
gl={"asset":{"version":"2.0","generator":"coastal-gen"},"scene":0,"scenes":[{"nodes":[]}],"nodes":[],"meshes":[],"materials":[],"textures":[],"images":[],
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
def glow(name,strength=1.6):
    m=gl["materials"][MAT[name]]; m["emissiveTexture"]=m["pbrMetallicRoughness"]["baseColorTexture"]
    m["emissiveFactor"]=[1,1,1]; m.setdefault("extensions",{})["KHR_materials_emissive_strength"]={"emissiveStrength":strength}
    if "KHR_materials_emissive_strength" not in gl["extensionsUsed"]: gl["extensionsUsed"].append("KHR_materials_emissive_strength")
FONT={'H':'10001 10001 11111 10001 10001','A':'01110 10001 11111 10001 10001','C':'01111 10000 10000 10000 01111','E':'11111 10000 11110 10000 11111','F':'11111 10000 11110 10000 10000',
'G':'01111 10000 10111 10001 01111','I':'11111 00100 00100 00100 11111','L':'10000 10000 10000 10000 11111','M':'10001 11011 10101 10001 10001','O':'01110 10001 10001 10001 01110',
'P':'11110 10001 11110 10000 10000','R':'11110 10001 11110 10010 10001','S':'01111 10000 01110 00001 11110','T':'11111 00100 00100 00100 00100','U':'10001 10001 10001 10001 01110',' ':'00000 00000 00000 00000 00000'}
def signtex(text,bg,fg):
    g=np.zeros((9,len(text)*6+3))
    for k,ch in enumerate(text):
        for y,row in enumerate(FONT[ch].split()): g[y+2,2+k*6:7+k*6]=[int(c) for c in row]
    g=np.kron(g,np.ones((12,6))); return jpg(mix(np.ones((*g.shape,3))*C(*bg),C(*fg),g))
# ---------- textures & materials ----------
def asphalt(n=1024):
    fine=fnoise(n,.35,1); mid=fnoise(n,1.4,2); big=fnoise(n,2,3)
    u=np.linspace(0,1,n)[None,:].repeat(n,0); v=np.linspace(0,1,n,endpoint=False)[:,None].repeat(n,1)
    col=C(86,80,76)+((fine-.5)*60+(mid-.5)*24)[...,None]; r=.76+(big-.5)*.3; hgt=fine*.6+mid*.2
    for _ in range(12):
        cx,cy=rng.random(2); w,h=rng.uniform(.04,.16),rng.uniform(.03,.13)
        m=((np.abs(u-cx)<w)&(np.abs((v-cy+.5)%1-.5)<h)).astype(float); t=rng.choice([-9,-6,7])
        seam=np.clip(m-np.roll(np.roll(m,3,0),3,1),0,1); col=(col+(m*t)[...,None])*(1-.25*seam[...,None]); hgt+=m*.1
    crack=np.zeros((n,n))
    for i in range(60):
        k=int(rng.integers(60,320)); a=np.cumsum(rng.normal(0,.28,k))+rng.random()*6.28
        px=((rng.random()*n+np.cumsum(np.cos(a))*1.6).astype(int))%n; py=((rng.random()*n+np.cumsum(np.sin(a))*1.6).astype(int))%n
        crack[py,px]=1; 
        if i<25: crack[py,(px+1)%n]=1
    col*=1-.5*crack[...,None]; hgt-=crack*1.1
    worn=np.clip((fine+mid*.9-.55)*1.8,0,1)*(1-crack)
    yellow=(np.abs(np.abs(u-.5)-.007)<.0032).astype(float)*worn
    white=((np.abs(np.abs(u-.5)-.25)<.004)&((v*3)%1<.5)|(np.abs(np.abs(u-.5)-.462)<.005)).astype(float)*worn
    col=mix(mix(col,C(214,166,58),yellow*.85),C(224,218,200),white*.8)
    for c in(.14,.37,.63,.86):
        wear=np.exp(-((u-c)/.035)**2); col*=1-.09*wear[...,None]; r-=wear*.14
    e=np.clip((np.abs(u-.5)*2-.86)/.14,0,1); sand=np.clip(e*1.3+((big-.5)*1.6+(fine-.5))*(e>0),0,1)*(e>0)
    col=mix(col,C(196,166,120)+((fine-.5)*55)[...,None],sand*.9)
    return jpg(col),nmap(hgt+sand*.3,1.5),rmap(np.clip(r+sand*.2-(yellow+white)*.15,.3,1))
a=asphalt(); mat("road_asphalt",a[0],a[1],a[2])
def tm(name,t,rf=.9,**kw): mat(name,t[0],t[1],rf=rf,**kw)
def sp(base,amp,seed,s=2,n=512,blot=30):
    c,h=speckle(base,amp,seed,n,blot); return jpg(c),nmap(h,s)
tm("sand",sp((206,176,128),55,20),1); tm("scrub_ground",sp((136,126,74),70,30,2,blot=80),.95)
tm("cliff_rock",sp((184,146,108),75,40,4,blot=80),.9,double=True)
tm("cobble",cobble(base=(170,146,120),mortar=(112,94,76)),.8); tm("stone_wall",cobble(seed=8,base=(198,172,134),mortar=(140,120,96),brick=True),.88)
tm("terracotta_roof",shingles((190,90,52),60),.7,double=True); tm("wood",planks((150,100,60),52),.7,double=True)
for nm,c in(("plaster_ochre",(228,170,92)),("plaster_coral",(222,132,104)),("plaster_cream",(240,224,188)),("plaster_white",(242,238,228))): tm(nm,sp(c,18,70,.6,256,18),.92,double=True)
y_,x_=np.mgrid[0:256,0:256]/256
mat("curb",jpg(mix(np.ones((256,256,3))*C(188,92,58),C(208,200,184),((y_*2)%1<.5).astype(float))+((fnoise(256,.8,80)-.5)*55)[...,None]),rf=.75,double=True)
for nm,c in(("awning_red",(190,50,42)),("awning_blue",(36,90,150))):
    mat(nm,jpg(mix(np.ones((256,256,3))*C(*c),C(238,230,208),((x_*6)%1<.5).astype(float))),rf=.8,double=True)
for nm,col,rf,mf in [("metal_rust",(.45,.3,.22),.55,.7),("metal",(.6,.62,.64),.35,.85),("glass",(.16,.26,.34),.05,.6),("paint_white",(.93,.91,.86),.45,0),
 ("paint_red",(.75,.1,.08),.3,.2),("paint_mint",(.45,.75,.65),.3,.2),("paint_blue",(.1,.3,.6),.4,0),("paint_yellow",(.95,.72,.12),.5,0),("skin",(.78,.55,.4),.8,0),
 ("rubber",(.06,.06,.06),.9,0),("trunk",(.34,.24,.16),.95,0),("foliage_cypress",(.13,.25,.12),.95,0),("foliage_olive",(.42,.5,.32),.9,0),("foliage_bush",(.27,.42,.15),.9,0),
 ("foliage_bougainvillea",(.82,.1,.45),.85,0),("banner_fabric",(.95,.55,.08),.8,0),("sail",(.97,.94,.86),.8,0),("gull",(.95,.95,.94),.8,0)]:
    mat(nm,color=col,rf=rf,mf=mf,double=True)
mat("sea_water",color=(.03,.2,.3),rf=.08,mf=.1)
for nm,t,bg,fg in(("sign_gelato","GELATO",(120,30,70),(255,214,170)),("sign_surf","SURF SHOP",(8,70,100),(150,250,240)),("sign_cafe","CAFFE MARE",(60,30,18),(255,200,90)),
 ("sign_frutta","FRUTTA",(40,80,30),(255,230,120)),("sign_start","COSTA GP",(20,20,24),(250,200,40))):
    mat(nm,signtex(t,bg,fg),rf=.5,double=True); glow(nm)

# ---------- track ----------
CP=np.array([(-500,5,0),(-300,5,-12),(-100,6,8),(110,7,-6),(320,8,0),(455,11,60),(500,20,190),(430,27,285),(300,31,272),(195,34,318),(75,36,352),(-60,34,322),(-185,30,362),(-320,24,335),(-440,17,285),(-545,10,175),(-575,6,60)],float)
def spline(cp,n=80):
    N=len(cp); return np.array([.5*(2*cp[i]+(cp[(i+1)%N]-cp[i-1])*t+(2*cp[i-1]-5*cp[i]+4*cp[(i+1)%N]-cp[(i+2)%N])*t*t+(3*cp[i]-cp[i-1]-3*cp[(i+1)%N]+cp[(i+2)%N])*t**3) for i in range(N) for t in np.arange(n)/n])
def smooth(a,w):
    k=np.ones(w)/w; return np.stack([np.convolve(np.r_[a[-w:,i],a[:,i],a[:w,i]],k,'same')[w:-w] for i in range(a.shape[1])],1)
def length(d): return np.r_[0,np.cumsum(np.linalg.norm(np.diff(np.r_[d,d[:1]],axis=0),axis=1))]
dense=smooth(spline(CP),31)
for _ in range(2): dense[:,[0,2]]*=3200/length(dense)[-1]
s=length(dense); L=s[-1]; M=int(L/1.6); S=np.arange(M)*L/M
P=np.stack([np.interp(S,s,np.r_[dense[:,i],dense[0,i]]) for i in range(3)],1)
T=np.roll(P,-1,0)-np.roll(P,1,0); T/=np.linalg.norm(T,axis=1,keepdims=True)
R=np.cross(T,[0,1,0]); R/=np.linalg.norm(R,axis=1,keepdims=True)
head=np.unwrap(np.arctan2(T[:,2],T[:,0]))
curv=smooth((np.angle(np.exp(1j*(np.roll(head,-1)-np.roll(head,1))))/(2*L/M))[:,None],15)[:,0]
bank=np.clip(curv*2.5,-.06,.06)
village=(P[:,2]>230)&(P[:,0]>-230)&(P[:,0]<260)
W=np.where(village,16.,np.where(P[:,2]<60,24.,21.)); W=smooth(W[:,None],61)[:,0]; W=np.maximum(W,16)
hw=W/2
track=cKDTree(P[:,[0,2]])
corner=np.abs(curv)>1/220; corner=np.array([corner[(i+np.arange(-6,7))%M].any() for i in range(M)])
def at(i,d,dy=0):
    i%=M; return P[i]+R[i]*d+np.array([0,-np.clip(d,-hw[i],hw[i])*bank[i]+dy,0])
def idx(x,z): return int(track.query([x,z])[1])
def yawT(i): return float(np.arctan2(T[i%M,0],T[i%M,2]))
# sisi laut: +1 bila "kanan" mengarah ke selatan
SEA=np.where(R[:,2]<0,1,-1)

# ---------- scene containers ----------
STATIC={}; INST={}; PROTO={}; GRP=["Road"]; GROUPS={}
def add(m,p,pos=(0,0,0),yaw=0,**kw): STATIC.setdefault((GRP[0],m),[]).append(xf(p,pos,yaw,**kw))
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

# ---------- prototypes ----------
fol=[]
for k in range(11):
    f=k/10; fol.append(ball(.95*np.sin(np.pi*(.12+f*.83))+.12,(0,1+f*7.2,0),(1,1.35,1),1,.22))
proto("cypress","Flora",{"trunk":[cyl(.18,.12,1.4,7)],"foliage_cypress":fol})
lv=[]
for c in((0,3,0),(1.1,2.6,.3),(-.9,2.7,-.5),(.2,3.6,-.8),(-.3,2.5,1)):
    g=leaves(90,1.2,.19); g[0]=g[0]+c; lv.append(g)
proto("olive","Flora",{"trunk":[cyl(.3,.17,1.6,7),xf(cyl(.14,.07,1.6,6),(0,1.4,0),roll=.6),xf(cyl(.14,.07,1.6,6),(0,1.4,0),roll=-.6)],"foliage_olive":lv})
proto("bush","Flora",{"foliage_bush":[leaves(90,1,.2)]})
proto("bougain","Flora",{"foliage_bougainvillea":[leaves(90,.8,.15)],"foliage_bush":[leaves(30,.75,.14)]})
for k in range(3): proto(f"rock{k}","Terrain",{"cliff_rock":[ball(1,(0,0,0),(1,.7,1),2,.25)]})
for k,shirt in enumerate(("paint_red","paint_blue","paint_yellow","paint_white")):
    g={shirt:[cyl(.2,.27,.68,8,(0,.82,0))]+[xf(cbox(.1,.62,.1,(0,.28,0),.03),(sg*.26,1.4,0),roll=-sg*(.45 if k%2 else 2.4)) for sg in(-1,1)],
       "rubber":[cbox(.14,.82,.16,(sg*.11,.41,0),.04) for sg in(-1,1)],"skin":[ball(.17,(0,1.68,0))]}
    proto(f"person{k}","Actors",g)
for k,pc in enumerate(("paint_mint","paint_red")):
    wheel=lambda z:xf(cyl(.26,.26,.14,14),(.07,.27,z),roll=np.pi/2)
    proto(f"scooter{k}","Props",{"rubber":[wheel(-.65),wheel(.65),cbox(.3,.12,.7,(0,.93,-.35),.05)],
      pc:[cbox(.48,.45,.85,(0,.58,-.45),.2),cbox(.4,.09,.6,(0,.35,.1),.04),xf(cbox(.46,.85,.12,(0,0,0),.05),(0,.75,.48),pitch=-.22),cbox(.3,.18,.3,(0,.55,.68),.08)],
      "metal":[xf(cyl(.035,.035,.55,6),(0,1.05,.56),pitch=-.22),cbox(.66,.05,.05,(0,1.55,.44),.01),ball(.08,(0,1.45,.52))]})
proto("guardrail","Road",{"metal_rust":[cbox(.12,.85,.14,(0,.4,0),.03),cbox(.08,.3,2.45,(0,.66,1.2),.03)]})
def umbrella(cm):
    g={"metal":[cyl(.035,.035,2.3,6)],cm:[part([(0,2.75,0),(1.45*np.cos(a1),2.2,1.45*np.sin(a1)),(1.45*np.cos(a0),2.2,1.45*np.sin(a0))],[(0,1,2)],[(.5,0),((k+1)/3,1),(k/3,1)]) for k in range(10) for a0,a1 in[(k*.6283,(k+1)*.6283)]],
       "wood":[cyl(.6,.6,.06,16,(0,.74,0)),cyl(.07,.07,.74,8)]+[cbox(.44,.07,.44,(sg*.95,.46,0),.02) for sg in(-1,1)]+[cbox(.06,.55,.44,(sg*1.18,.73,0),.02) for sg in(-1,1)]+[cbox(.36,.44,.36,(sg*.95,.22,0),.04) for sg in(-1,1)]}
    return g
proto("bistro_red","Props",umbrella("awning_red")); proto("bistro_blue","Props",umbrella("awning_blue"))

# ---------- architecture ----------
pads=[]
def room(x,z,r): 
    d,i=track.query([x,z]); return d>hw[i]+r+4.6 and z>-38+r and all(np.hypot(x-a,z-b)>r+c+.5 for a,b,c,_ in pads)
def window(P_,yaw,x,y,z,sh):
    add("glass",cbox(1,1.35,.06,b=.01),P_(x,y,z),yaw)
    for dx,dy,w,h in((0,.72,1.2,.13),(0,-.73,1.3,.14),(-.55,0,.11,1.4),(.55,0,.11,1.4),(0,0,.06,1.35)): add("paint_white",cbox(w,h,.16,b=.03),P_(x+dx,y+dy,z+.04),yaw)
    for sg in(-1,1): add(sh,cbox(.46,1.35,.09,b=.02),P_(x+sg*.86,y,z+.05),yaw)
def villa(x,z,y,yaw,w=9,d=7,floors=2,sign=None,awn=None):
    GRP[0]="Architecture"; pos=np.array([x,y,z]); Q=rot(yaw); P_=lambda a,b,c:pos+Q@np.array([a,b,c])
    pads.append((x,z,np.hypot(w,d)/2,y))
    wall=rng.choice(["plaster_ochre","plaster_coral","plaster_cream","plaster_white"]); sh=rng.choice(["paint_blue","paint_mint","wood"]); h=floors*3.1
    add("stone_wall",cbox(w+.3,6,d+.3,(0,-2.4,0),.15),pos,yaw)
    add(wall,cbox(w,h,d,(0,.6+h/2,0),.18),pos,yaw)
    top=h+.6; rise=1.7
    for sg in(-1,1):
        ang=np.arctan2(rise,d/2+.5); ln=(d/2+.5)/np.cos(ang)
        add("terracotta_roof",cbox(w+1,.2,ln,b=.06),P_(0,top+rise/2,sg*(d/2+.5)/2),yaw,pitch=sg*ang)
    for sx in(-w/2,w/2): add(wall,part([(sx,0,-d/2),(sx,0,d/2),(sx,rise-.1,0)],[(0,1,2)]),P_(0,top,0),yaw)
    add("terracotta_roof",cbox(w+1.05,.22,.3),P_(0,top+rise+.05,0),yaw)
    for f in range(floors):
        yy=2.3+f*3.1
        for xx in(-w*.3,w*.3):
            if f or not sign: window(P_,yaw,xx,yy,d/2+.04,sh)
        for sg in(-1,1):
            Ps=lambda a,b,c,sg=sg: P_(sg*(w/2+c),b,a)
            window(Ps,yaw+sg*np.pi/2,0,yy,.04,sh)
    add("wood",cbox(1.3,2.3,.18,(0,1.75,d/2),.05),pos,yaw)
    if floors>1:
        add("stone_wall",cbox(w*.8,.2,1.3,(0,3.75,d/2+.65),.06),pos,yaw); add("metal_rust",cbox(w*.8,.07,.07,(0,4.75,d/2+1.25),.02),pos,yaw)
        for bx in np.arange(-w*.4,w*.4+.1,.3): add("metal_rust",cbox(.05,.95,.05,(bx,4.3,d/2+1.25),.01),pos,yaw)
    for k in range(int(rng.integers(2,7))): inst("bougain",P_(-w/2+rng.random()*1.6,2+rng.random()*h,d/2+.15),rng.random()*6,rng.uniform(.6,1.1))
    if sign:
        add(sign,quad([(-2.6,0,0),(2.6,0,0),(2.6,.9,0),(-2.6,.9,0)]),P_(0,3.05,d/2+1.45),yaw)
        add("glass",cbox(2.2,2.2,.06),P_(-2.6,1.7,d/2+.03),yaw); add("glass",cbox(2.2,2.2,.06),P_(2.6,1.7,d/2+.03),yaw)
    if awn: add(awn,cbox(w*.96,.07,2.1,b=.02,tile=2.5),P_(0,3.05,d/2+1),yaw,pitch=.22)
def facing(i,side,off):
    p=at(i,side*(hw[i%M]+off)); to=P[i%M]-p; return p[0],p[2],float(P[i%M,1]),float(np.arctan2(to[0],to[2]))
def people(P_,yaw,n,width,y,z):
    for k in range(n): inst(f"person{rng.integers(4)}",P_(-width/2+width*(k+.5)/n+rng.normal(0,.12),y,z+rng.normal(0,.15)),yaw+rng.normal(0,.3),rng.uniform(.92,1.07))

# -- toko, gelato, surf, kafe, kios buah di lintasan desa
shops=[("sign_gelato","awning_red"),("sign_surf","awning_blue"),("sign_cafe","awning_red"),("sign_cafe","awning_blue"),("sign_gelato","awning_blue"),("sign_frutta","awning_red")]
vi=np.where(village)[0]; k=0
for i in range(vi[0]+10,vi[-1],14):
    sign,awn=shops[k%6]; side=-SEA[i] if k%3 else SEA[i]
    x,z,y,yaw=facing(i,side,13)
    if not room(x,z,5.5): continue
    villa(x,z,y,yaw,8.5,6,2,sign,awn); k+=1
    Q=rot(yaw); pos=np.array([x,y,z]); P_=lambda a,b,c:pos+Q@np.array([a,b,c]); GRP[0]="Props"
    add("cobble",cbox(10,1.2,5.6,(0,-.55,5.6),.1),pos,yaw)
    for xx in(-2.9,.2,3.3):
        inst("bistro_red" if "red" in awn else "bistro_blue",P_(xx,.05,6),yaw,1)
        if rng.random()<.8: inst(f"person{rng.integers(4)}",P_(xx-.9,-.25,6),yaw+1.5,.85)
    for n_ in range(int(rng.integers(1,4))): inst(f"scooter{rng.integers(2)}",P_(-4.4+n_*.9,.05,8),yaw+rng.normal(0,.2))
    if sign=="sign_surf":
        for n_ in range(5): add(["paint_yellow","paint_mint","paint_red","paint_blue","paint_white"][n_],ball(1,(0,0,0),(.3,1.15,.07),2),P_(1.6+n_*.62,1.15,3.25),yaw,pitch=-.14)
    if sign=="sign_frutta":
        for n_ in range(3):
            xx=-3+n_*3; add("wood",cbox(2.2,.8,1,(xx,.45,4.2),.06),pos,yaw)
            fc=["paint_yellow","paint_red","foliage_bush"][n_]
            for q in range(28): add(fc,ball(.13,(0,0,0),lv=0),P_(xx-.9+(q%9)*.22,.93+rng.random()*.05,3.9+(q//9)*.27))
# -- villa bertingkat di perbukitan
made=0
for _ in range(4000):
    if made>=90: break
    i=int(rng.choice(vi)) if made<65 else int(rng.integers(M))
    side=-SEA[i] if rng.random()<.8 else SEA[i]
    x,z,y,yaw=facing(i,side,rng.uniform(16,62)); w=rng.uniform(7,11)
    if not room(x,z,w*.65): continue
    d_=track.query([x,z])[0]-hw[i]
    villa(x,z,y+(ss(14,55,d_)*14 if side==-SEA[i] else -1),yaw,w,rng.uniform(6,8),int(rng.integers(1,4))); made+=1
# -- balkon penonton
def stand(i,side):
    x,z,y,yaw=facing(i,side,7.2)
    d,j=track.query([x,z])
    if d<hw[j]+6 or any(np.hypot(x-a,z-b)<c+5 for a,b,c,_ in pads): return
    GRP[0]="Architecture"; pos=np.array([x,y,z]); Q=rot(yaw); P_=lambda a,b,c:pos+Q@np.array([a,b,c])
    pads.append((x,z,5,y))
    add("stone_wall",cbox(11,3,4,(0,.9,-.3),.2),pos,yaw); add("plaster_cream",cbox(11.3,.25,4.3,(0,2.5,-.3),.08),pos,yaw)
    add("metal_rust",cbox(11,.09,.09,(0,3.65,1.65),.02),pos,yaw)
    for bx in np.arange(-5.4,5.5,.6): add("metal_rust",cbox(.06,1.05,.06,(bx,3.1,1.65),.01),pos,yaw)
    for row,zz in enumerate((1.1,-.1,-1.3)): people(P_,yaw,13-row,10,2.62+row*.12,zz)
    add("banner_fabric",quad([(-5,0,0),(5,0,0),(5,1,0),(-5,1,0)]),P_(0,1.2,1.74),yaw)
st=idx(-190,0)
for off in(-40,0,40,80,300,340): stand((st+off)%M,SEA[(st+off)%M]); stand((st+off+20)%M,-SEA[(st+off)%M])
for c in np.where(np.diff(corner.astype(int))==1)[0]: stand(int(c)+15,SEA[int(c)%M])

# ---------- road & edge dressing ----------
GRP[0]="Road"
def runs(mask):
    if mask.all(): return [list(range(M+1))]
    start=int(np.where(~mask)[0][0]); out=[]; cur=[]
    for k in range(M+1):
        i=start+k
        if mask[i%M]: cur.append(i)
        elif cur: out.append(cur+[i]); cur=[]
    return out
def ribbon(m,prof,mask,tile,uw,norm=False):
    for run in runs(mask):
        if len(run)<3: continue
        V=np.array([[at(i,sg_d(i),h) for sg_d,h in prof] for i in run]).reshape(-1,3)
        U=np.array([[(k/(len(prof)-1) if norm else k*uw, i*(L/M)/tile) for k in range(len(prof))] for i in run]).reshape(-1,2)
        F=grid_faces(len(run),len(prof)); n=vnormals(V,F)
        if n[:,1].sum()<0: F=F[:,::-1]; n=-n
        STATIC.setdefault((GRP[0],m),[]).append([V,n,U,F])
ribbon("road_asphalt",[((lambda i,f=f:f*hw[i%M]),.02+.07*(1-f*f)) for f in np.linspace(-1,1,13)],np.ones(M,bool),24,0,True)
edge=lambda sg,o:(lambda i:sg*(hw[i%M]+o))
for sg in(-1,1):
    ribbon("curb",[(edge(sg,o),h) for o,h in((0,.02),(.15,.14),(.6,.16),(.75,.05))],corner|village,3,.33)
    ribbon("sand",[(edge(sg,o),h) for o,h in((0,.015),(.4,.04),(.75,.03))],~(corner|village),5,.2)
    ribbon("cobble",[(edge(sg,o),h) for o,h in((.75,.03),(2,.08),(3.5,.08),(4.6,.05),(4.9,-.7))],np.ones(M,bool),3,.45)
for i in range(M):
    for sg in(-1,1):
        if sg==SEA[i] and not corner[i] and i%2==0:
            add("stone_wall",cbox(.55,1.3,3.25,(0,.3,0),.1),at(i,sg*(hw[i]+4.3)),yawT(i)); add("plaster_cream",cbox(.72,.14,3.27,(0,1.0,0),.05),at(i,sg*(hw[i]+4.3)),yawT(i))
        if (corner[i] or sg==SEA[i]) and i%2==0: inst("guardrail",at(i,sg*(hw[i]+1.5)),yawT(i))
# bendera, gerbang start
GRP[0]="Props"
for i in range(0,M,11):
    for sg in(-1,1):
        if not (village[i] or (i-st)%M<200): continue
        p=at(i,sg*(hw[i]+2.6)); add("metal",cyl(.05,.04,4.6,6),p)
        V=[(x,y,0) for x in np.linspace(0,.8,4) for y in(1.6,4.5)]
        add("banner_fabric" if sg>0 else "awning_blue",part(V,grid_faces(4,2)),p,yawT(i))
for sg in(-1,1): add("metal",cbox(.5,8,.5,(0,3.8,0),.1),at(st,sg*(hw[st]+1)),yawT(st))
add("metal",cbox(W[st]+2.5,.4,.4),at(st,0,7.9),yawT(st))
add("sign_start",quad([(6,0,0),(-6,0,0),(-6,2,0),(6,2,0)]),at(st,0,5.7),yawT(st))
for a_ in range(24):
    for b_ in range(2):
        u0=-hw[st]+a_*W[st]/24; u1=u0+W[st]/24
        add("paint_white" if (a_+b_)%2 else "rubber",quad([(u0,0,b_),(u1,0,b_),(u1,0,b_-1),(u0,0,b_-1)]),at(st,0,.11),yawT(st))

# ---------- terrain (mengikuti spline, pantai organik) ----------
def coast(x): return -48+(vnoise(x,np.zeros_like(x),70,4)-.5)*22
def height(x,z):
    x=np.asarray(x,float); z=np.asarray(z,float)
    d,i=track.query(np.stack([x,z],-1)); e=d-hw[i]; base=P[i,1]-.55
    _,far=track.query(np.stack([x,z],-1),k=np.arange(1,500,25))
    soft=P[far,1].mean(-1)-.6
    inland=soft+ss(12,75,e)*(10+ss(0,300,z)*22+46*vnoise(x,z,140,1)*ss(30,150,e))+(vnoise(x,z,30,2)-.5)*10*ss(10,40,e)+(vnoise(x,z,8,3)-.5)*3*ss(8,25,e)
    t=ss(5,14,e); h=base*(1-t)+inland*t
    for px,pz,r,py in pads:
        w=ss(r+5,r,np.hypot(x-px,z-pz))*ss(4.5,6,e); h=h*(1-w)+(py-.1)*w
    c=coast(x); beach=ss(c+26,c,z)*ss(5,12,e)
    h=h*(1-beach)+(-.3+(vnoise(x,z,9,6)-.3)*3)*beach
    return np.where((z<c)&(e>5),-.3-ss(c,c-35,z)*7,h)
GRP[0]="Terrain"
G=4.2; gx=np.arange(P[:,0].min()-260,P[:,0].max()+260,G); gz=np.arange(-130,P[:,2].max()+280,G); X,Z=np.meshgrid(gx,gz)
jit=ss(20,40,track.query(np.stack([X,Z],-1))[0])
X=X+(vnoise(X,Z,6,8)-.5)*3*jit; Z=Z+(vnoise(X,Z,6,9)-.5)*3*jit
TV=np.stack([X,height(X,Z),Z],-1).reshape(-1,3); TF=grid_faces(len(gz),len(gx))
TN=vnormals(TV,TF)
if TN[:,1].sum()<0: TF=TF[:,::-1]; TN=-TN
fn_=np.cross(TV[TF[:,1]]-TV[TF[:,0]],TV[TF[:,2]]-TV[TF[:,0]]); fn_/=np.maximum(np.linalg.norm(fn_,axis=1,keepdims=True),1e-9)
cy=TV[TF].mean(1)
kind=np.where(fn_[:,1]<.78,np.where(np.abs(fn_[:,0])>np.abs(fn_[:,2]),1,2),np.where(cy[:,1]<2.2,3,0))
for m,ks in(("scrub_ground",[0]),("cliff_rock",[1,2]),("sand",[3])):
    sel=np.isin(kind,ks); key=TF[sel].ravel()*4+np.repeat(kind[sel],3)
    u,inv=np.unique(key,return_inverse=True); vi_=u//4; k_=u%4; V=TV[vi_]
    uv=np.where(((k_==0)|(k_==3))[:,None],V[:,[0,2]]/8,np.where((k_==1)[:,None],np.c_[V[:,2],-V[:,1]]/12,np.c_[V[:,0],-V[:,1]]/12))
    node("Terrain_"+m,"Terrain",mesh(m,[prim([V,TN[vi_],uv,inv.reshape(-1,3)],m)]))
node("Sea_Surface","Sea",mesh("sea",[prim(quad([(-2600,0,200),(2600,0,200),(2600,0,-2600),(-2600,0,-2600)]),"sea_water")]))
# pulau & tanjung di cakrawala
def island(cx,cz,rx,hh,sd):
    V,F=ico(5); V=V.copy(); n=1+(vnoise(V[:,0]*5+sd,V[:,2]*5+V[:,1]*3,1,11)-.5)*.7+(vnoise(V[:,0]*17,V[:,2]*17+V[:,1]*11,1,12)-.5)*.22
    V=V*n[:,None]*[rx,hh,rx*.6]+[cx,-hh*.12,cz]
    STATIC.setdefault(("Terrain","cliff_rock"),[]).append([V,vnormals(V,F),V[:,[0,1]]/45,F])
for k,(cx,cz,rx,hh) in enumerate(((-700,-650,190,75),(-250,-1100,260,110),(520,-850,150,60),(1050,-300,260,130),(-1150,-150,300,140))): island(cx,cz,rx,hh,k*7)

# ---------- scatter vegetasi ----------
def scatter(count,cond,name,smin,smax,dy=-.1,clump=0):
    n=0
    for _ in range(40):
        xs=rng.uniform(gx[0],gx[-1],3000); zs=rng.uniform(-50,gz[-1],3000)
        d,i=track.query(np.c_[xs,zs]); hs=height(xs,zs); e=d-hw[i]
        ok=(e>6)&(hs>.8)&cond(e,xs,zs)
        for x,z,h in zip(xs[ok],zs[ok],hs[ok]):
            if n>=count: return
            if any(np.hypot(x-a,z-b)<c+1.5 for a,b,c,_ in pads): continue
            inst(name,np.array([x,h+dy,z]),rng.random()*6,rng.uniform(smin,smax)); n+=1
scatter(650,lambda e,x,z:(e<120)&(vnoise(x,z,45,31)>.5),"cypress",.7,1.35)
scatter(900,lambda e,x,z:vnoise(x,z,60,32)>.42,"olive",.7,1.3)
scatter(2200,lambda e,x,z:e<150,"bush",.5,1.5,.1)
for k in range(3): scatter(220,lambda e,x,z:e<100,f"rock{k}",.4,2.4)
for x in np.arange(gx[0],gx[-1],3.5):   # batu karang di garis pantai
    z=float(coast(np.array(x)))+rng.uniform(-5,6); d,i=track.query([x,z])
    if d>hw[i]+8: inst(f"rock{rng.integers(3)}",np.array([x,.2,z]),rng.random()*6,rng.uniform(.8,3.2))

# ---------- kapal & camar (node terpisah agar bisa dianimasikan) ----------
def hull():
    V=[];F=[];n=18
    for i in range(n+1):
        t=i/n*2-1; w=1.9*(1-max(t,0)**2.2)*(1-.15*min(t,0)**2)+.05
        V+=[(-w,1.3,t*6),(-w*.75,.1,t*6),(0,-.5,t*6),(w*.75,.1,t*6),(w,1.3,t*6)]
    for i in range(n):
        for j in range(4): a=i*5+j; F+=[(a,a+5,a+1),(a+1,a+5,a+6)]
    return [part(V,F),cbox(2.6,.12,9,(0,1.2,-1.2),.05)]
sailboat=protomesh("sailboat",{"paint_white":hull(),"metal":[cyl(.09,.06,13,8,(0,1.2,.5))],"sail":[part([(0,2.4,.4),(0,13.6,.5),(0,2.4,-4.6)],[(0,1,2)]),part([(0,2.2,.9),(0,11.5,.6),(0,2,5.4)],[(0,1,2)])]})
yacht=protomesh("yacht",{"paint_white":hull()+[cbox(2.8,1.1,4.6,(0,1.8,-.8),.4),cbox(2.1,.9,2.4,(0,2.75,-1.4),.35)],"glass":[cbox(2.84,.4,3.6,(0,1.95,-.6),.1),cbox(2.14,.35,1.9,(0,2.85,-1.2),.08)]})
boats=[]
for k in range(16):
    p=[float(rng.uniform(-550,520)),0.0,float(rng.uniform(-230,-72))]; a=float(rng.uniform(0,6.28))
    node(f"Boat_{k}","Actors",sailboat if k%3 else yacht,translation=p,rotation=[0,float(np.sin(a/2)),0,float(np.cos(a/2))]); boats.append(f"Boat_{k}")
gull=protomesh("gull",{"gull":[part([(0,0,.35),(0,0,-.3),(sg*.6,.18,0),(sg*1.25,.02,-.22)],[(0,1,2),(2,1,3)]) for sg in(-1,1)]})
flocks=[{"center":c,"radius":r,"speed":v} for c,r,v in(([-250,28,-55],40,.25),([180,34,-70],55,-.2),([-20,62,300],45,.3))]
for f,fl in enumerate(flocks):
    for k in range(9):
        a=k*.7; c=fl["center"]; node(f"Gull_{f}_{k}","Actors",gull,translation=[c[0]+fl["radius"]*np.cos(a),c[1]+float(rng.uniform(-4,4)),c[2]+fl["radius"]*np.sin(a)])

# ---------- export ----------
for (grp,m),parts in STATIC.items(): node(f"{grp}_{m}",grp,mesh(f"{grp}_{m}",[prim(merge(parts),m)]))
for (name,cx,cz),lst in INST.items():
    grp,msh=PROTO[name]
    attr={k:acc(np.array([l[j] for l in lst]),t) for j,(k,t) in enumerate((("TRANSLATION","VEC3"),("ROTATION","VEC4"),("SCALE","VEC3")))}
    node(f"Inst_{name}_{cx}_{cz}",grp,msh,extensions={"EXT_mesh_gpu_instancing":{"attributes":attr}})
for grp,kids in GROUPS.items():
    gl["nodes"].append({"name":"COL_"+grp,"children":kids}); gl["scenes"][0]["nodes"].append(len(gl["nodes"])-1)
gl["buffers"]=[{"byteLength":len(BIN)}]
while len(BIN)%4: BIN.append(0)
js=json.dumps(gl,separators=(',',':')).encode(); js+=b' '*(-len(js)%4)
os.makedirs(OUT,exist_ok=True); GLB=os.path.join(OUT,'coastal_highway.glb')
with open(GLB,'wb') as f:
    f.write(struct.pack('<III',0x46546C67,2,28+len(js)+len(BIN))+struct.pack('<II',len(js),0x4E4F534A)+js+struct.pack('<II',len(BIN),0x004E4942)+BIN)
r3=lambda a:[round(float(v),3) for v in a]
def pose(i): i%=M; return {"position":r3(P[i]+[0,.15,0]),"forward":r3(T[i]),"yaw_rad":round(yawT(i),4)}
sun=np.array([-.72,.27,-.45]); sun/=np.linalg.norm(sun)
cfg={"name":"Mediterranean Coastal Highway & Cliffside Market","schema_version":"1.0","model":"coastal_highway.glb","units":"meter","up_axis":"Y",
"track":{"length_m":round(float(L),1),"closed_loop":True,"width_min_m":round(float(W.min()),2),"width_max_m":round(float(W.max()),2),"min_corner_radius_m":round(float(1/np.abs(curv).max()),1),"elevation_range_m":r3([P[:,1].min(),P[:,1].max()])},
"spawnPoint":pose(st-10),
"startingGrid":[pose(st-10-k*4)|{"lateral_offset_m":(-4 if k%2==0 else 4)} for k in range(12)],
"checkpointInterval_m":450,
"checkpoints":[{"id":k,"s_m":k*450,"half_width_m":round(float(hw[(st+int(k*450/L*M))%M]+1.5),2),**pose(st+int(k*450/L*M))} for k in range(int(L//450)+1)],
"road":{"material":"road_asphalt","roughness":0.76,"metalness":0.0,"gripMultiplier":1.0,"normalScale":1.0,"anisotropy":16},
"surfaces":[{"name":"asphalt","offset_from_edge_m":[-12,0],"gripMultiplier":1.0},{"name":"curb/sand","offset_from_edge_m":[0,0.75],"gripMultiplier":0.72},{"name":"cobblestone","offset_from_edge_m":[0.75,1.5],"gripMultiplier":0.62}],
"barriers":{"offset_from_edge_m":1.5,"restitution":0.25,"friction":0.4},
"sun":{"direction_to_sun":r3(sun),"color":"#ffb46a","intensity":4.2,"shadowType":"PCFSoftShadowMap","shadowMapSize":4096,"shadowHalfSize_m":90},
"ibl":{"type":"procedural_sunset_equirect","zenith":[0.1,0.22,0.5],"horizon":[1.0,0.55,0.28],"ground":[0.18,0.13,0.09],"sunIntensity":30,"environmentIntensity":0.95},
"hemisphere":{"sky":"#c9cfee","ground":"#a0704a","intensity":0.55},"toneMapping":{"type":"ACESFilmicToneMapping","exposure":0.95},
"fog":{"type":"FogExp2","color":"#e9ab82","density":0.00072},
"bloom":{"strength":0.28,"radius":0.5,"threshold":1.05},
"ssr":{"target":"Sea_Surface","waterLevel_m":0,"steps":56,"maxDistance_m":450,"rippleStrength":0.06,"scrollSpeed":1.0},
"ssao":{"radius_m":1.2,"intensity":1.1,"samples":12},
"wind":{"materials_prefix":"foliage_","strength_m":0.12,"frequency_hz":0.45},"fabric":{"materials":["banner_fabric","awning_red","awning_blue","sail"],"amplitude_m":0.07},
"boats":{"nodes":boats,"bob_m":0.22,"roll_rad":0.04},"gulls":{"flocks":flocks,"perFlock":9,"flapHz":2.2},"dustMotes":{"count":700,"box_m":[50,12,50],"size_m":0.05},
"centerline":[{"s":round(float(S[i]),1),"p":r3(P[i]),"f":r3(T[i]),"r":r3(R[i]),"w":round(float(W[i]),2),"k":round(float(curv[i]),5)} for i in range(0,M,3)]}
json.dump(cfg,open(os.path.join(OUT,'coastal_track_config.json'),'w'),separators=(',',':'))
print(json.dumps(cfg["track"]),f"villa/stand={len(pads)} instances={sum(map(len,INST.values()))} nodes={len(gl['nodes'])} MB={len(BIN)/1e6:.1f}")
try: import bpy
except ImportError: bpy=None
if bpy:
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=GLB)
    for root in [o for o in bpy.data.objects if o.name.startswith("COL_")]:
        col=bpy.data.collections.new(root.name[4:]); bpy.context.scene.collection.children.link(col)
        for o in [root,*root.children_recursive]:
            for c in list(o.users_collection): c.objects.unlink(o)
            col.objects.link(o)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT,'coastal_highway.blend'))
    print("Blender: collections",[c.name for c in bpy.context.scene.collection.children],"objects",len(bpy.data.objects))
