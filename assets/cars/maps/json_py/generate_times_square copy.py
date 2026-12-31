"""Prototipe sirkuit Times Square -> times-square.glb + .json. Butuh numpy pillow scipy."""

import io, sys, json, struct, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy.spatial import ConvexHull

rng = np.random.default_rng(7)
OUT = sys.argv[1] if len(sys.argv) > 1 else "."
N, WIDTH, DECK = 600, 18.0, 14.0
HW = WIDTH / 2
UP = np.array([0.0, 1.0, 0.0])

# ---------- LINTASAN (closed Catmull-Rom, jarak antar sample seragam) ----------
ctrl = np.array([(520,0),(520,180),(470,300),(340,350),(100,330),(-120,360),(-380,350),(-500,260),
                 (-520,80),(-470,-80),(-520,-240),(-420,-350),(-180,-350),(60,-290),(300,-350),
                 (450,-310),(520,-180)], float)
def catmull(p, k=80):
    out = []
    for i in range(len(p)):
        a,b,c,d = (p[(i+j-1) % len(p)] for j in range(4))
        for t in np.linspace(0,1,k,endpoint=False):
            out.append(.5*(2*b+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t**3))
    return np.array(out)
d = catmull(ctrl); d = np.vstack([d, d[:1]])
s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(d,axis=0),axis=1))]
L = s[-1]; u = np.arange(N)*L/N
P = np.c_[np.interp(u,s,d[:,0]), DECK+2.0*np.sin(2*np.pi*u/L*2), np.interp(u,s,d[:,1])]
F = np.roll(P,-1,0)-np.roll(P,1,0); F /= np.linalg.norm(F,axis=1)[:,None]
R = np.cross(F,UP); R /= np.linalg.norm(R,axis=1)[:,None]
STEP = L/N
at = lambda i,off=0,h=0: P[i%N] + R[i%N]*off + UP*h

# ---------- TEKSTUR PBR PROSEDURAL ----------
def noise(n, cell):
    g = rng.random((cell,cell)).astype(np.float32)
    g = np.tile(g,(3,3))
    im = Image.fromarray(g, "F").resize((3*n,3*n), Image.BICUBIC)
    return np.asarray(im)[n:2*n, n:2*n]
def img(a): return Image.fromarray(np.clip(a,0,255).astype(np.uint8))
def normal_from(h, strength):
    dx = (np.roll(h,-1,1)-np.roll(h,1,1))*strength
    dy = (np.roll(h,-1,0)-np.roll(h,1,0))*strength
    v = np.dstack([-dx,-dy,np.ones_like(h)]); v /= np.linalg.norm(v,axis=2)[...,None]
    return img((v*.5+.5)*255)

def asphalt(n=2048):
    fine, mid, big = noise(n,1024), noise(n,64), noise(n,6)
    crack = Image.new("L",(n,n),0); dr = ImageDraw.Draw(crack)
    for _ in range(60):
        x,y = rng.uniform(0,n,2); a = rng.uniform(0,6.3)
        for _ in range(int(rng.integers(12,45))):
            a += rng.normal(0,.5); nx,ny = x+9*math.cos(a), y+9*math.sin(a)
            dr.line([x,y,nx,ny], fill=255, width=1); x,y = nx,ny
    c = np.asarray(crack,float)/255
    base = 38 + (fine-.5)*34 + (mid-.5)*14 + (big-.5)*16 - c*22
    col = np.dstack([base*.97, base, base*1.07])
    wet = np.clip((noise(n,5)-.52)*5,0,1)          # tambalan basah mengkilap
    rough = 150 + (mid-.5)*80 + (fine-.5)*40 - wet*80 + c*60
    orm = np.dstack([np.full((n,n),255.), rough, np.zeros((n,n))])
    return img(col*(1-wet[...,None]*.1)), img(orm), normal_from(fine*.6+mid*.3-c, .7)

def concrete(n=512, base=112, tint=(1,.98,.95)):
    v = base + (noise(n,256)-.5)*24 + (noise(n,8)-.5)*22
    streak = np.asarray(Image.fromarray(noise(n,48),"F").resize((n,n//12)).resize((n,n)))
    v -= np.clip(streak-.55,0,1)*80
    return img(np.dstack([v*t for t in tint])), normal_from(noise(n,200), 1.0)

def rust(n=256):
    m = np.clip((noise(n,12)+noise(n,48)-1.0)*3,0,1)[...,None]
    g = 1+(noise(n,128)-.5)[...,None]*.4
    return img((np.array([105,108,112])*(1-m)+np.array([122,66,34])*m)*g)

def facade(n=512, cols=8, rows=8):
    base = Image.new("RGB",(n,n),(30,33,40)); em = Image.new("RGB",(n,n),(0,0,0))
    b, e = ImageDraw.Draw(base), ImageDraw.Draw(em); c = n//cols
    lit = set(rng.choice(cols*rows, round(cols*rows*.15), replace=False).tolist())
    for r in range(rows):
        b.rectangle([0,r*c,n,r*c+7], fill=(52,55,62))
        for k in range(cols):
            box = [k*c+6, r*c+12, k*c+c-6, r*c+c-5]
            b.rectangle(box, fill=(12+int(rng.integers(6)),18,28), outline=(60,64,72))
            if r*cols+k in lit:
                col = [(150,105,55),(120,130,145),(105,85,50)][int(rng.integers(3))]
                e.rectangle(box, fill=col)
                e.rectangle([box[0],box[1],box[2],box[1]+int(rng.integers(8,30))], fill=tuple(v//3 for v in col))
                e.line([(box[0]+box[2])//2,box[1],(box[0]+box[2])//2,box[3]], fill=(10,8,5), width=3)
    return base, em

def font(sz):
    for f in ("DejaVuSans-Bold.ttf","arialbd.ttf"):
        try: return ImageFont.truetype(f,sz)
        except OSError: pass
    return ImageFont.load_default(sz)

def sign(title, sub):
    im = Image.new("RGB",(512,192),(8,92,56)); q = ImageDraw.Draw(im)
    q.rounded_rectangle([6,6,505,185], 14, outline=(225,232,228), width=5)
    q.text((256,66), title, font=font(48), fill=(240,244,240), anchor="mm")
    q.text((256,138), sub, font=font(34), fill=(240,244,240), anchor="mm")
    return im

def chevron():
    im = Image.new("RGB",(256,128),(235,186,18)); q = ImageDraw.Draw(im)
    for x in (20,100,180):
        q.polygon([(x,8),(x+30,8),(x+70,64),(x+30,120),(x,120),(x+40,64)], fill=(16,16,16))
    return im

def skid(w=128,h=1024):
    a = np.zeros((h,w))
    fade = np.sin(np.linspace(0,math.pi,h))**.7
    for x in (30,98):
        a += np.exp(-((np.arange(w)-x)/9.0)**2)[None,:]*fade[:,None]
    a *= .55+.45*np.asarray(Image.fromarray(rng.random((256,64)).astype(np.float32),"F").resize((w,h)))
    return img(np.dstack([np.full((h,w),6)]*3+[a*190]))

def paint(n=256):
    a = 235 - np.clip(noise(n,40)-.45,0,1)*330
    return img(np.dstack([np.full((n,n),205),np.full((n,n),208),np.full((n,n),200),a]))

# ---------- MATERIAL ----------
gl = {"asset":{"version":"2.0","generator":"night-expressway.py"},"scene":0,"scenes":[{"nodes":[]}],
      "nodes":[],"meshes":[],"materials":[],"textures":[],"images":[],
      "samplers":[{"wrapS":10497,"wrapT":10497,"magFilter":9729,"minFilter":9987}],
      "accessors":[],"bufferViews":[],"extensionsUsed":["KHR_materials_emissive_strength"]}
blob = bytearray(); MAT = {}
def view(data, target=None):
    while len(blob)%4: blob.append(0)
    v = {"buffer":0,"byteOffset":len(blob),"byteLength":len(data)}
    if target: v["target"] = target
    blob.extend(data); gl["bufferViews"].append(v); return len(gl["bufferViews"])-1
def tex(im, fmt="JPEG"):
    bio = io.BytesIO(); im.save(bio, fmt, **({"quality":86} if fmt=="JPEG" else {}))
    gl["images"].append({"bufferView":view(bio.getvalue()),"mimeType":f"image/{fmt.lower()}"})
    gl["textures"].append({"source":len(gl["images"])-1,"sampler":0})
    return {"index":len(gl["textures"])-1}
def material(name, color=(1,1,1,1), rough=.8, metal=0, base=None, orm=None, normal=None,
             emis=None, emis_tex=None, strength=1, blend=False, double=False):
    pbr = {"baseColorFactor":list(color),"roughnessFactor":rough,"metallicFactor":metal}
    if base: pbr["baseColorTexture"] = base
    if orm: pbr["metallicRoughnessTexture"] = orm; pbr["roughnessFactor"]=1; pbr["metallicFactor"]=1
    m = {"name":name,"pbrMetallicRoughness":pbr,"doubleSided":double}
    if normal: m["normalTexture"] = normal
    if emis or emis_tex:
        m["emissiveFactor"] = list(emis or (1,1,1))
        if emis_tex: m["emissiveTexture"] = emis_tex
        m["extensions"] = {"KHR_materials_emissive_strength":{"emissiveStrength":strength}}
    if blend: m["alphaMode"] = "BLEND"
    MAT[name] = len(gl["materials"]); gl["materials"].append(m)

a_col,a_orm,a_nrm = asphalt()
material("asphalt", base=tex(a_col), orm=tex(a_orm), normal=tex(a_nrm))
c_col,c_nrm = concrete(); ct, cn = tex(c_col), tex(c_nrm)
material("concrete", base=ct, normal=cn, rough=.82)
material("kerb", color=(1,.93,.82,1), base=ct, normal=cn, rough=.7)
material("tunnel", color=(.55,.57,.6,1), base=ct, normal=cn, rough=.55, double=True)
material("rust", base=tex(rust()), rough=.48, metal=.75, double=True)
material("steel", color=(.22,.24,.27,1), rough=.3, metal=.95)
material("paint", base=tex(paint(),"PNG"), rough=.35, blend=True)
material("skid", base=tex(skid(),"PNG"), rough=.55, blend=True)
material("puddle", color=(.02,.03,.05,.45), rough=.025, metal=.35, blend=True)
material("reflect", color=(.8,.82,.85,1), rough=.25, emis=(.5,.52,.55), strength=.5)
material("lamp", color=(1,.7,.33,1), emis=(1,.456,.089), strength=7)
# ---------- PEMBUAT GEOMETRI ----------
class Mesh:
    def __init__(s): s.p,s.n,s.t,s.i,s.c = [],[],[],[],0
    def add(s,p,n,t,i):
        s.p.append(p); s.n.append(n); s.t.append(t); s.i.append(np.asarray(i)+s.c); s.c+=len(p)
G = {}
def mesh(node, mat): return G.setdefault((node,mat), Mesh())

def strip(node, mat, a, b, ua=(0,1), tile=8.0, vs=None):
    """Pita antara dua polyline. Normal = cross(b-a, maju)."""
    a,b = np.asarray(a,float), np.asarray(b,float); k = len(a)
    across = b-a; along = np.gradient(a,axis=0)
    n = np.cross(across,along); n /= np.linalg.norm(n,axis=1)[:,None]+1e-9
    if vs is None: vs = np.r_[0,np.cumsum(np.linalg.norm(np.diff(a,axis=0),axis=1))]/tile
    p = np.empty((2*k,3)); p[0::2],p[1::2] = a,b
    t = np.empty((2*k,2)); t[0::2] = np.c_[np.full(k,ua[0]),vs]; t[1::2] = np.c_[np.full(k,ua[1]),vs]
    idx = [j for q in range(k-1) for j in (2*q,2*q+1,2*q+3, 2*q,2*q+3,2*q+2)]
    mesh(node,mat).add(p, np.repeat(n,2,0), t, idx)

def line(off, h, i0=0, i1=N):
    return np.array([at(i,off,h) for i in range(i0,i1+1)])
def sweep(node, mat, profile, i0=0, i1=N, tile=4.0, width=2.0):
    for (o1,h1),(o2,h2) in zip(profile, profile[1:]):
        w = math.hypot(o2-o1,h2-h1)
        strip(node,mat,line(o1,h1,i0,i1),line(o2,h2,i0,i1),(0,w/width),tile)

def box(node, mat, size, pos, fwd=(1,0,0), bevel=.12, tile=(4,4)):
    """Box dengan chamfer di semua rusuk, UV proyeksi per sisi."""
    h = np.array(size,float)/2; b = min(bevel, h.min()*.6)
    pts = []
    for sg in np.ndindex(2,2,2):
        sg = np.array(sg)*2-1
        for ax in range(3):
            q = sg*(h-b); q[ax] = sg[ax]*h[ax]; pts.append(q)
    pts = np.array(pts); hull = ConvexHull(pts)
    f = np.array(fwd,float); f[1]=0; f /= np.linalg.norm(f)
    M = np.array([np.cross(f,UP), UP, f])
    P_,N_,T_ = [],[],[]
    for tri,eq in zip(hull.simplices, hull.equations):
        v = pts[tri]; nn = eq[:3]
        if np.dot(np.cross(v[1]-v[0],v[2]-v[0]),nn) < 0: v = v[[0,2,1]]
        ax = int(np.argmax(np.abs(nn)))
        if ax==1: uv = np.c_[v[:,0]/tile[0], v[:,2]/tile[1]]
        else: uv = np.c_[v[:,2 if ax==0 else 0]/tile[0], -(v[:,1]+h[1])/tile[1]]
        P_.extend(v@M+pos); N_.extend([nn@M]*3); T_.extend(uv)
    mesh(node,mat).add(np.array(P_),np.array(N_),np.array(T_),range(len(P_)))

def quad(node, mat, center, right, up, w, h):
    c,r,up = np.array(center),np.array(right),np.array(up)
    p = np.array([c-r*w/2-up*h/2, c+r*w/2-up*h/2, c+r*w/2+up*h/2, c-r*w/2+up*h/2])
    n = np.cross(r,up); 
    mesh(node,mat).add(p, np.tile(n,(4,1)), np.array([(0,1),(1,1),(1,0),(0,0)],float), [0,1,2,0,2,3])

# ================= NEW YORK: sirkuit dekat Times Square =================
N, WIDTH = 600, 18.0; HW = WIDTH/2
AA = 2  # supersampling agar tepi tekstur tidak bergerigi
X0, X1, Z0, Z1, RC = -190.0, 0.0, -300.0, 300.0, 40.0
def arc(cx,cz,a0,a1): return [(cx+RC*math.cos(a), cz+RC*math.sin(a)) for a in np.linspace(a0,a1,30)]
d = np.array([(X1,Z1-RC)] + arc(X1-RC,Z0+RC,0,-math.pi/2) + arc(X0+RC,Z0+RC,-math.pi/2,-math.pi)
             + arc(X0+RC,Z1-RC,math.pi,math.pi/2) + arc(X1-RC,Z1-RC,math.pi/2,0))
s = np.r_[0,np.cumsum(np.linalg.norm(np.diff(d,axis=0),axis=1))]; L = s[-1]; u = np.arange(N)*L/N
P = np.c_[np.interp(u,s,d[:,0]), np.zeros(N), np.interp(u,s,d[:,1])]
F = np.roll(P,-1,0)-np.roll(P,1,0); F /= np.linalg.norm(F,axis=1)[:,None]
R = np.cross(F,UP); R /= np.linalg.norm(R,axis=1)[:,None]; STEP = L/N

def canvas(w,h,c): im = Image.new("RGB",(w*AA,h*AA),c); return im, ImageDraw.Draw(im)
def down(im): return im.resize((im.width//AA, im.height//AA), Image.LANCZOS)

def facade_ny(wall, trim, glass, n=1024):
    b,q = canvas(n,n,wall); e,qe = canvas(n,n,(0,0,0)); c = n*AA//8
    grain = img((noise(n*AA,512)-.5)*40+128)
    b = Image.blend(b, Image.merge("RGB",[grain]*3), .12); q = ImageDraw.Draw(b)
    for r in range(8):
        q.rectangle([0,r*c,n*AA,r*c+14], fill=trim)
        for k in range(8):
            x,y = k*c+52, r*c+44; box_ = [x,y,x+c-104,y+c-68]
            q.rectangle([x-12,y-12,box_[2]+12,box_[3]+12], fill=trim)
            q.rectangle(box_, fill=glass)
            q.rectangle([x-18,box_[3]+8,box_[2]+18,box_[3]+22], fill=trim)
            if rng.random()<.28:
                col = [(255,190,105),(190,215,255),(255,225,170)][int(rng.integers(3))]
                qe.rectangle(box_, fill=col); qe.rectangle([x,y,box_[2],y+int(rng.integers(10,70))], fill=tuple(v//3 for v in col))
                qe.line([(x+box_[2])//2,y,(x+box_[2])//2,box_[3]], fill=(30,20,10), width=8)
            q.line([(x+box_[2])//2,y,(x+box_[2])//2,box_[3]], fill=trim, width=7)
            q.line([x,(y+box_[3])//2,box_[2],(y+box_[3])//2], fill=trim, width=5)
    return down(b), down(e)

STYLES = [((118,54,40),(188,160,128),(22,30,46)), ((176,156,124),(214,200,170),(28,40,58)),
          ((38,72,104),(120,150,175),(24,66,96)), ((62,64,74),(128,130,138),(16,22,32))]
for i,st in enumerate(STYLES):
    b,e = facade_ny(*st)
    material(f"fac{i}", base=tex(b), emis_tex=tex(e), strength=1.2, rough=.5 if i<2 else .18, metal=0 if i<2 else .5)

ADS = [("NEON COLA","Segarkan malammu",(225,20,60),(255,140,0)), ("SKYLINE","THE MUSICAL",(60,10,120),(230,40,170)),
       ("TURBO X","Born to drift",(0,40,120),(0,210,230)), ("NEEREE MOTORS","New 2027 lineup",(10,10,14),(120,20,20)),
       ("PIXELPHONE","See the night",(0,110,90),(170,240,60)), ("BROADWAY NIGHTS","Tonight 8 PM",(120,0,0),(255,200,30)),
       ("HYPERNOVA","Energy drink",(20,0,60),(0,160,255)), ("CITY FM 99.1","Music never sleeps",(200,60,0),(255,40,120))]
for i,(t,sb,c1,c2) in enumerate(ADS):
    w,h = 1024,512; g = np.linspace(0,1,w*AA)[None,:,None]
    a = np.array(c1)*(1-g)+np.array(c2)*g; im = img(np.repeat(a,h*AA,0)); q = ImageDraw.Draw(im,"RGBA")
    for _ in range(14):
        x,y,rr = rng.uniform(0,w*AA), rng.uniform(0,h*AA), rng.uniform(40,320)
        q.ellipse([x-rr,y-rr,x+rr,y+rr], outline=(255,255,255,55), width=12)
    size = 150
    while q.textlength(t,font=font(size*AA)) > w*AA*.88: size -= 6
    q.text((w,h*.82), t, font=font(size*AA), fill=(255,255,255), anchor="mm", stroke_width=6, stroke_fill=(0,0,0))
    q.text((w,h*1.42), sb, font=font(52*AA), fill=(255,246,210), anchor="mm")
    q.rectangle([24,24,w*AA-24,h*AA-24], outline=(255,255,255,220), width=14)
    x = tex(down(im)); material(f"ad{i}", base=x, emis_tex=x, strength=.9, rough=.3, double=True)

SHOPS = ["PIZZA","DINER","DELI 24H","BOOKS","THEATER","COFFEE"]
for i,t in enumerate(SHOPS):
    im,q = canvas(512,256,(30,24,22))
    col = [(230,60,50),(40,170,190),(240,170,30),(90,190,90),(200,60,160),(150,100,60)][i]
    for x in range(20,1000,196): q.rectangle([x,200,x+170,500], fill=(255,205,130), outline=(40,30,25), width=10)
    q.rectangle([0,0,1024,150], fill=col)
    q.text((512,76), t, font=font(96), fill=(255,255,255), anchor="mm")
    x = tex(down(im)); material(f"shop{i}", base=x, emis_tex=x, strength=.55, rough=.3)
    material(f"awning{i}", color=tuple((v/255)**2.2 for v in col)+(1,), rough=.7)

for nm,c,r_,m_ in [("taxi",(.95,.56,.01),.22,.3),("glass",(.01,.02,.04),.05,.6),("tire",(.006,.006,.007),.85,0),
                   ("chrome",(.6,.62,.66),.15,1),("green",(.01,.12,.05),.4,.6),("red",(.55,.01,.01),.35,.2),
                   ("leaf",(.02,.11,.03),.9,0),("yellow",(.9,.55,.02),.5,0)]:
    material(nm, color=c+(1,), rough=r_, metal=m_)
for nm,c in [("head",(1,.92,.75)),("tail",(1,.02,.01)),("go",(.02,1,.35))]:
    material(nm, color=c+(1,), emis=c, strength=4)

def rbox(node, mat, size, pos, fwd=(1,0,0), r=.3, k=12):
    """Kotak membulat dengan smooth normal (tidak bersudut / patah-patah)."""
    h = np.array(size,float)/2; r = min(r, h.min()*.98)
    f = np.array(fwd,float); f /= np.linalg.norm(f); M = np.array([np.cross(f,UP),UP,f]); t = np.linspace(-1,1,k+1)
    for ax in range(3):
        a,b = (ax+1)%3, (ax+2)%3
        for sg in (-1,1):
            v = np.zeros((k+1,k+1,3)); v[...,ax] = sg*h[ax]
            v[...,a] = t[None,:]*h[a]; v[...,b] = t[:,None]*h[b]; v = v.reshape(-1,3)
            inner = np.clip(v,-(h-r),h-r); n = v-inner; n /= np.linalg.norm(n,axis=1)[:,None]; v = inner+r*n
            idx = []
            for j in range(k):
                for i in range(k):
                    q = j*(k+1)+i; tri = [q,q+1,q+k+2, q,q+k+2,q+k+1]
                    idx += tri if sg>0 else tri[::-1]
            mesh(node,mat).add(v@M+pos, n@M, v[:,[a,b]], idx)

def cyl(node, mat, p0, p1, r0, r1=None, k=20):
    p0,p1 = np.array(p0,float),np.array(p1,float); r1 = r0 if r1 is None else r1
    z = (p1-p0)/np.linalg.norm(p1-p0); x = np.cross(z,[1,0,0] if abs(z[0])<.9 else [0,0,1]); x /= np.linalg.norm(x); y = np.cross(z,x)
    a = np.linspace(0,2*math.pi,k+1); n = np.outer(np.cos(a),x)+np.outer(np.sin(a),y)
    v = np.empty((2*k+2,3)); v[0::2] = p0+n*r0; v[1::2] = p1+n*r1
    idx = [j for i in range(k) for j in (2*i,2*i+2,2*i+3, 2*i,2*i+3,2*i+1)]
    mesh(node,mat).add(v, np.repeat(n,2,0), np.c_[np.repeat(a/6.28,2), np.tile([0,1],k+1)], idx)
    for c,rr,nn,fl in ((p0,r0,-z,True),(p1,r1,z,False)):
        cap = np.vstack([c, c+n[:-1]*rr]); ci = []
        for i in range(k):
            tri = [0,1+i,1+(i+1)%k]; ci += tri[::-1] if fl else tri
        mesh(node,mat).add(cap, np.tile(nn,(k+1,1)), cap[:,[0,2]], ci)

# ---------- JALAN ----------
sweep("Road","asphalt",[(-HW,0),(HW,0)], tile=14, width=14)
for sd in (-1,1):
    def side(node,mat,prof,**kw):
        pr = [(sd*x,y) for x,y in prof]; sweep(node,mat,pr if sd>0 else pr[::-1],**kw)
    side("Kerbs","kerb",[(HW,0),(HW+.05,.14),(HW+.12,.18),(HW+.45,.18)])
    side("Sidewalk","concrete",[(HW+.45,.18),(HW+7,.18)], tile=3, width=3)
    sweep("Lines","paint",[(sd*(HW-.5)-.09,.012),(sd*(HW-.5)+.09,.012)], tile=3, width=.2)
    sweep("YellowLines","yellow",[(sd*.18-.07,.012),(sd*.18+.07,.012)])
    for i in range(0,N,4):
        strip("Lines","paint",line(sd*4.4-.08,.013,i,i+2),line(sd*4.4+.08,.013,i,i+2),tile=3)
def near(x,z): return int(np.argmin((P[:,0]-x)**2+(P[:,2]-z)**2))
for x,z in [(0,-230),(0,-130),(0,-30),(0,70),(0,170),(0,245),(-190,-120),(-190,100),(-95,-300),(-95,300)]:
    i = near(x,z)
    for off in np.arange(-HW+1,HW-.5,1.35):
        box("Crosswalks","reflect",(.65,.012,3.6),at(i,off,.014),F[i],.004)
zones, items, lights = [], [], []
for i in [near(0,200),near(0,40),near(0,-80),near(0,-210),near(-190,0),near(-190,180),near(-100,300)]:
    off = float(rng.uniform(-4,4)); c = at(i,off,.02); m = 48; a = np.linspace(0,2*math.pi,m,endpoint=False)
    rad = 1+.2*np.sin(3*a+rng.uniform(0,6))+.1*np.sin(5*a)
    rim = np.array([c+F[i]*math.cos(t)*5*k+R[i]*math.sin(t)*2*k for t,k in zip(a,rad)])
    idx = [j for q in range(m) for j in (0,1+q,1+(q+1)%m)]
    if np.cross(rim[0]-c,rim[1]-c)[1] < 0: idx = [j for q in range(m) for j in (0,1+(q+1)%m,1+q)]
    mesh("Puddles","puddle").add(np.vstack([c,rim]),np.tile(UP,(m+1,1)),np.zeros((m+1,2)),idx)
    zones.append({"type":"puddle","center":c,"forward":F[i],"halfLength":5,"halfWidth":2,"gripMultiplier":.75})

# ---------- TAKSI, BARRIER, FURNITUR JALAN ----------
def taxi(name,i,off):
    f,r,p = F[i],R[i],at(i,off)
    rbox(name,"taxi",(2.0,.7,4.6),p+UP*.72,f,.32)
    rbox(name,"glass",(1.82,.72,2.5),p+UP*1.3-f*.2,f,.34)
    rbox(name,"taxi",(1.68,.14,1.55),p+UP*1.68-f*.3,f,.07)
    rbox(name,"head",(.8,.2,.34),p+UP*1.84-f*.3,f,.08)
    for sx in (-1,1):
        for sz in (-1,1):
            c = p+r*sx*.93+f*sz*1.45+UP*.38
            cyl(name,"tire",c-r*.16,c+r*.16,.38,k=28); cyl(name,"chrome",c+r*sx*.165,c+r*sx*.18,.2)
        rbox(name,"head",(.42,.16,.08),p+r*sx*.62+f*2.29+UP*.8,f,.04,4)
        rbox(name,"tail",(.46,.16,.08),p+r*sx*.62-f*2.29+UP*.82,f,.04,4)
    items.append({"type":"taxi","node":name,"sample":i,"position":p,"forward":f,"halfWidth":1.05,"halfLength":2.35})
for n,(x,z,off) in enumerate([(0,215,4.5),(0,110,-4.5),(0,-55,6),(0,-175,-2.5),(-190,-180,4),(-190,40,-4.5),(-190,210,3),(-60,-300,-4)]):
    taxi(f"Taxi_{n+1}",near(x,z),off)
for n,i in enumerate(range(near(-190,-90),near(-190,-90)+16,2)):
    name = f"Barrier_{n+1}"; p = at(i,HW-2.2)
    rbox(name,"concrete",(.6,.9,3),p+UP*.45,F[i],.18,6); rbox(name,"yellow",(.64,.16,2.7),p+UP*.6,F[i],.06,4)
    items.append({"type":"barrier","node":name,"sample":i,"position":p,"forward":F[i],"halfWidth":.35,"halfLength":1.5})
for k,i in enumerate(range(0,N,10)):
    sd = 1 if k%2 else -1; b = at(i,sd*(HW+1.2)); top = b+UP*8; tip = at(i,sd*(HW-1.2),8.3)
    cyl("Lamps","green",b,b+UP*.7,.3,.18); cyl("Lamps","green",b,top,.14,.09)
    cyl("Lamps","green",top,tip,.07); rbox("Lamps","green",(.5,.22,.9),tip,R[i],.1,6)
    rbox("LampHeads","lamp",(.3,.08,.55),tip-UP*.14,R[i],.03,4)
    lights.append({"type":"street","position":tip-UP*.4,"color":"#ffb454","intensity":130,"distance":30})
for k,i in enumerate(range(5,N,17)):
    sd = 1 if k%2 else -1; b = at(i,sd*(HW+2.6))
    cyl("Hydrants","red",b,b+UP*.75,.22,.18); cyl("Hydrants","red",b+UP*.75,b+UP*.95,.2,.04)
    cyl("Hydrants","red",b+UP*.5-F[i]*.32,b+UP*.5+F[i]*.32,.1)
    t = at(i+6,sd*(HW+4)); cyl("Trees","tire",t,t+UP*2.6,.16,.1)
    for o,sz in [((0,3.4,0),2.0),((.6,3.0,.3),1.4),((-.5,3.1,-.4),1.5)]:
        rbox("Trees","leaf",(sz,sz,sz),t+np.array(o),r=sz,k=8)
for x,z in [(0,-130),(0,70),(0,245),(-190,100)]:
    i = near(x,z)
    for sd in (-1,1):
        b = at(i,sd*(HW+1)); cyl("Signals","chrome",b,b+UP*6,.11)
        cyl("Signals","chrome",b+UP*5.8,at(i,sd*(HW-3),5.8),.07)
        h = at(i,sd*(HW-3),5.2); rbox("Signals","taxi",(.45,1.3,.4),h,F[i],.12,6)
        rbox("Signals","go",(.24,.24,.06),h-UP*.4-F[i]*.21,F[i],.03,6)

# ---------- GEDUNG, BILLBOARD, TOKO ----------
def overlaps(a,b): return abs(a[0]-b[0])<a[2]+b[2] and abs(a[1]-b[1])<a[3]+b[3]
placed = [(0,-352,17,19),(0,362,13,17)]; count = 0
for row,depth in [(0,22),(1,30)]:
    i = 0
    while i < N:
        w = float(rng.uniform(17,27))
        for sd in (-1,1):
            f = F[i]
            if max(abs(f[0]),abs(f[2])) < .99: continue
            off = HW+7.5+depth/2+row*28
            c = at(i,sd*off); hx,hz = ((depth/2,w/2) if abs(f[2])>.5 else (w/2,depth/2))
            me = (c[0],c[2],hx,hz)
            if np.min(np.hypot(np.maximum(abs(P[:,0]-c[0])-hx,0), np.maximum(abs(P[:,2]-c[2])-hz,0))) < HW+7: continue
            if any(overlaps(me,q) for q in placed): continue
            placed.append(me); count += 1
            st = int(rng.integers(4)); H = float(rng.uniform(24,55) if row==0 else rng.uniform(55,130))
            node = f"City_{count%8}"; inward = -R[i]*sd; y = 0
            for frac,sc in ((.62,1.0),(.26,.8),(.12,.58)):
                h = max(3.5,round(H*frac/3.5)*3.5)
                box(node,f"fac{st}",(depth*sc,h,w*sc*.96),(c[0],y+h/2,c[2]),f,.45,(20,28)); y += h
                box(node,"concrete",(depth*sc+.9,.5,w*sc*.96+.9),(c[0],y+.25,c[2]),f,.16); y += .5
            cyl(node,"chrome",(c[0],y,c[2]),(c[0],y+float(rng.uniform(3,9)),c[2]),.2,.04,8)
            if row: continue
            face = c+inward*(depth/2+.12); right = np.cross(inward*-1,UP); sh = int(rng.integers(6))
            quad("Shops",f"shop{sh}",face+UP*2.2,right,UP,w*.9,4.2)
            rbox("Awnings",f"awning{sh}",(1.6,.22,w*.86),face+inward*.7+UP*4.3,f,.1,4)
            square = abs(c[0])<50 and -270 < c[2] < 280
            if square or rng.random()<.18:
                y2 = 6.0
                for _ in range(3 if square else 1):
                    bh = float(rng.uniform(6,10))
                    if y2+bh > H*.62-1: break
                    mid = face+inward*.35+UP*(y2+bh/2)
                    box("BillboardFrames","steel",(.3,bh+.4,w*.9+.4),mid-inward*.2,f,.1)
                    quad("Billboards",f"ad{int(rng.integers(8))}",mid,right,UP,w*.9,bh); y2 += bh+1.2
                if square: lights.append({"type":"billboard","position":face+inward*3+UP*9,
                            "color":["#ff3d81","#35d6ff","#ffd23d","#8b5cff"][count%4],"intensity":220,"distance":40})
        i += max(1,int(round((w+.6)/STEP)))
# Menara ikonik di ujung selatan lurusan
y = 0
for wd,h in ((30,24),(24,26),(16,22)):
    box("Tower","fac3",(wd,h,wd*.9),(0,y+h/2,-352),(0,0,1),.8,(20,28))
    for sc,yy in ((.82,y+h*.3),(.82,y+h*.74)):
        quad("Tower",f"ad{int(yy)%8}",(0,yy,-352+wd*.45+.2),(1,0,0),UP,wd*sc,h*.34)
    y += h
cyl("Tower","chrome",(0,y,-352),(0,y+18,-352),.5,.05); rbox("Tower","lamp",(2.4,2.4,2.4),(0,y+19,-352),r=1.2)
# Tangga merah menyala di ujung utara
for k in range(10):
    rbox("RedSteps","red",(22,.6,1.6),(0,.3+k*.6,350+k*1.6),r=.14,k=6)
    box("RedSteps","tail",(22,.06,.08),(0,.6+k*.6,349.2+k*1.6),(0,0,1),.01)
quad("Ground","concrete",(-95,-.06,0),(1,0,0),(0,0,-1),1100,1300); mesh("Ground","concrete").t[-1] *= 220
# ---------- TULIS GLB ----------
def acc(a, kind, ctype, target, mm=False):
    d = {"bufferView":view(a.tobytes(),target),"componentType":ctype,"count":len(a),"type":kind}
    if mm: d["min"],d["max"] = a.min(0).tolist(), a.max(0).tolist()
    gl["accessors"].append(d); return len(gl["accessors"])-1
nodes = {}
for (node,mat),m in G.items():
    pr = {"attributes":{"POSITION":acc(np.concatenate(m.p).astype("<f4"),"VEC3",5126,34962,True),
                        "NORMAL":acc(np.concatenate(m.n).astype("<f4"),"VEC3",5126,34962),
                        "TEXCOORD_0":acc(np.concatenate(m.t).astype("<f4"),"VEC2",5126,34962)},
          "indices":acc(np.concatenate(m.i).astype("<u4"),"SCALAR",5125,34963),"material":MAT[mat]}
    nodes.setdefault(node,[]).append(pr)
for name,prims in nodes.items():
    gl["meshes"].append({"name":name,"primitives":prims})
    gl["nodes"].append({"name":name,"mesh":len(gl["meshes"])-1})
    gl["scenes"][0]["nodes"].append(len(gl["nodes"])-1)
while len(blob)%4: blob.append(0)
gl["buffers"] = [{"byteLength":len(blob)}]
js = json.dumps(gl,separators=(",",":")).encode(); js += b" "*(-len(js)%4)
with open(f"{OUT}/times-square.glb","wb") as f:
    f.write(struct.pack("<III",0x46546C67,2,28+len(js)+len(blob)))
    f.write(struct.pack("<II",len(js),0x4E4F534A)+js+struct.pack("<II",len(blob),0x004E4942)+bytes(blob))

def clean(o):
    if isinstance(o,np.ndarray): return [round(float(v),3) for v in o]
    if isinstance(o,dict): return {k:clean(v) for k,v in o.items()}
    if isinstance(o,(list,tuple)): return [clean(v) for v in o]
    return o.item() if isinstance(o,np.generic) else o
data = {"width":WIDTH,"length":round(L),"closed":True,"bridgeSampleRange":[0,0],"zones":zones,"points":list(P),
        "items":items,"lights":lights,"start":{"sample":0,"position":P[0],"forward":F[0]},
        "atmosphere":{"toneMapping":"ACESFilmic","exposure":1.15,"fogType":"FogExp2","fogColor":"#232443",
                      "fogDensity":.0024,"moonColor":"#9db8ff","moonIntensity":.9,"lampColor":"#ffb454"}}
json.dump(clean(data), open(f"{OUT}/times-square.json","w"), separators=(",",":"))
print("segitiga",sum(len(np.concatenate(m.i))//3 for m in G.values()),"| panjang",round(L),"| gedung",count)
