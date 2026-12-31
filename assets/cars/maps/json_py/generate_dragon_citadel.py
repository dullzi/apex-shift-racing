"""Dragon Spine Citadel & Ruined Colosseum -> dragon_citadel.glb + dragon_citadel_config.json
Jalankan: blender -b -P generate_dragon_citadel.py -- OUTPUT_DIR   (atau: python dengan modul bpy)"""
import bpy, bmesh, math, json, sys, random
import numpy as np
from mathutils import Vector, Matrix, noise as mn

random.seed(11); rng = np.random.default_rng(11)
OUT = sys.argv[sys.argv.index("--")+1] if "--" in sys.argv else (sys.argv[1] if len(sys.argv)>1 else ".")
bpy.ops.wm.read_factory_settings(use_empty=True)
TAU = math.tau

# ---------- TEKSTUR PBR ----------
def noise(n, cell):
    g = rng.random((cell,cell)).astype(np.float32); x = np.arange(n)*cell/n
    i = x.astype(int); f = x-i; f = f*f*(3-2*f); j = (i+1)%cell
    r = g[i]*(1-f)[:,None] + g[j]*f[:,None]
    return r[:,i]*(1-f) + r[:,j]*f
def cells(n, count, jit=.8):
    """Jarak antar dua pusat Voronoi terdekat (retakan/batu), tileable."""
    s = n/count; yy,xx = np.mgrid[0:n,0:n].astype(np.float32)
    xx = xx+(noise(n,16)-.5)*s*.35; yy = yy+(noise(n,16)-.5)*s*.35
    pts = (rng.random((count,count,2))-.5)*jit
    gx,gy = np.floor(xx/s).astype(int), np.floor(yy/s).astype(int)
    d1 = np.full((n,n),1e9,np.float32); d2 = d1.copy()
    for a in (-1,0,1):
        for b in (-1,0,1):
            cx,cy = gx+a, gy+b; o = pts[cy%count, cx%count]
            d = np.hypot(xx-(cx+.5+o[...,0])*s, yy-(cy+.5+o[...,1])*s).astype(np.float32)
            d2 = np.where(d<d1, d1, np.minimum(d2,d)); d1 = np.minimum(d1,d)
    return (d2-d1)/s
def image(name, rgb, data=False):
    n = rgb.shape[0]; im = bpy.data.images.new(name, n, n, alpha=True)
    if data: im.colorspace_settings.name = "Non-Color"
    a = np.ones((n,n,4), np.float32); a[...,:3] = np.clip(rgb,0,1)
    im.pixels.foreach_set(a.ravel()); im.pack(); return im
def normalmap(h, k):
    dx = (np.roll(h,-1,1)-np.roll(h,1,1))*k; dy = (np.roll(h,-1,0)-np.roll(h,1,0))*k
    v = np.dstack([-dx,-dy,np.ones_like(h)]); return v/np.linalg.norm(v,axis=2)[...,None]*.5+.5

def material(name, color, rough=.8, metal=0, tex=None, emit=None, strength=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree
    b = t.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color,1); b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    def node(im):
        q = t.nodes.new("ShaderNodeTexImage"); q.image = im; return q
    if tex:
        alb,rgh,nrm,em = tex
        t.links.new(node(alb).outputs["Color"], b.inputs["Base Color"])
        sep = t.nodes.new("ShaderNodeSeparateColor"); t.links.new(node(rgh).outputs["Color"], sep.inputs["Color"])
        t.links.new(sep.outputs["Green"], b.inputs["Roughness"])
        nm = t.nodes.new("ShaderNodeNormalMap"); t.links.new(node(nrm).outputs["Color"], nm.inputs["Color"])
        t.links.new(nm.outputs["Normal"], b.inputs["Normal"])
        if em:
            t.links.new(node(em).outputs["Color"], b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value = strength
    if emit:
        b.inputs["Emission Color"].default_value = (*emit,1); b.inputs["Emission Strength"].default_value = strength
    return m

def stone_set(name, n, count, base, var, rough, k, moss=0.0, ember=0.0, ash=0.0):
    e = cells(n,count); fine = noise(n,n//4); mid = noise(n,32); big = noise(n,6)
    joint = np.clip(1-e/.07,0,1)
    col = np.array(base)*(1+((fine-.5)*.35+(mid-.5)*var+(big-.5)*var)[...,None])*(1-joint[...,None]*.6)
    for amt,tint,cell in ((ash,(.30,.28,.26),10),(moss,(.16,.19,.08),14)):
        if amt:
            w = np.clip((noise(n,cell)*.7+noise(n,64)*.3-(1-amt))*5,0,1)[...,None]
            col = col*(1-w)+np.array(tint)*(.8+fine[...,None]*.4)*w
    em = None
    if ember:
        glow = joint*np.clip((noise(n,5)-(1-ember))*6,0,1)
        em = image(name+"_e", glow[...,None]*np.array((1.0,.28,.03)))
    r = rough+(mid-.5)*.3+joint*.1
    h = np.clip(e/.15,0,1)*.8+fine*.25+mid*.4
    return (image(name+"_a",col), image(name+"_r",np.dstack([r]*3),True), image(name+"_n",normalmap(h,k),True), em)

M = {}
M["road"] = material("road",(1,1,1), tex=stone_set("road",2048,28,(.20,.18,.18),.3,.62,2.2))
M["ground"] = material("ground",(1,1,1), tex=stone_set("ground",2048,11,(.14,.12,.12),.7,.9,4,moss=.36,ember=.2,ash=.45), strength=1.8)
M["stone"] = material("stone",(1,1,1), tex=stone_set("stone",1024,6,(.31,.28,.26),.55,.82,3,moss=.28))
M["cliff"] = material("cliff",(1,1,1), tex=stone_set("cliff",1024,5,(.17,.14,.14),.9,.88,6,ash=.2))
M["obsidian"] = material("obsidian",(1,1,1), tex=stone_set("obsidian",1024,7,(.05,.045,.06),.4,.38,1.0,ember=.4), strength=2.5)
M["bone"] = material("bone",(1,1,1), tex=stone_set("bone",1024,9,(.58,.50,.37),.45,.68,2))
M["iron"] = material("iron",(.035,.03,.028), .42, .85)
M["cloth"] = material("cloth",(.22,.008,.008), .85)
M["lava"] = material("lava",(.3,.04,0), .5, emit=(1,.22,.015), strength=5)
M["flame"] = material("flame",(1,.45,.05), .5, emit=(1,.4,.04), strength=7)
M["mark"] = material("mark",(.5,.36,.16), .5)

# ---------- MESH ----------
scene = bpy.context.scene; GROUPS = {}
def group(name):
    if name not in GROUPS:
        col = bpy.data.collections.new(name); scene.collection.children.link(col)
        e = bpy.data.objects.new(name,None); col.objects.link(e); GROUPS[name] = (col,e)
    return GROUPS[name]
def put(grp, mesh, loc=(0,0,0), yaw=0, scale=(1,1,1), name=None, tilt=0):
    col,e = group(grp); o = bpy.data.objects.new(name or mesh.name, mesh); col.objects.link(o)
    o.parent = e; o.location = loc; o.rotation_euler = (tilt,0,yaw); o.scale = scale; return o
def uv_box(me, tile):
    uv = me.uv_layers.new(name="UVMap")
    for p in me.polygons:
        ax = max(range(3), key=lambda i: abs(p.normal[i]))
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co
            a,b = [(c.y,c.z),(c.x,c.z),(c.x,c.y)][ax]; uv.data[li].uv = (a/tile,b/tile)
def finish(name, bm, mat, tile=6, smooth=True, sharp=40):
    bm.normal_update(); me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    me.materials.append(M[mat]); uv_box(me,tile)
    if smooth:
        me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(sharp))
    return me
def block(name, size, mat="stone", bevel=.25, tile=6, base=True):
    bm = bmesh.new(); bmesh.ops.create_cube(bm,size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel,min(size)*.3), segments=3, affect='EDGES', profile=.6)
    if base: bmesh.ops.translate(bm, vec=(0,0,size[2]/2), verts=bm.verts)
    return finish(name,bm,mat,tile,sharp=60)
def rock(name, mat, rough=.35, sub=4, tile=8, seed=0):
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1)
    for v in bm.verts:
        n = v.co.normalized(); o = Vector((seed*7.3,0,0))
        v.co = n*(1+mn.fractal(n*1.7+o,1,2,4)*rough*1.6+abs(mn.noise(n*3.5+o))*rough*.7)
    return finish(name,bm,mat,tile,sharp=38)
def tube(bm, pts, radii, k=14):
    """Tabung meruncing halus sepanjang polyline."""
    rings = []
    for i,p in enumerate(pts):
        p = Vector(p); t = (Vector(pts[min(i+1,len(pts)-1)])-Vector(pts[max(i-1,0)])).normalized()
        x = t.orthogonal().normalized() if i==0 else (x-t*x.dot(t)).normalized(); y = t.cross(x)
        rings.append([bm.verts.new(p+(x*math.cos(a)+y*math.sin(a))*radii[i]) for a in (TAU*j/k for j in range(k))])
    for a,b in zip(rings,rings[1:]):
        for j in range(k): bm.faces.new((a[j],a[(j+1)%k],b[(j+1)%k],b[j]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
def bez(a,b,c,d,n=14):
    a,b,c,d = map(Vector,(a,b,c,d))
    return [a*(1-t)**3+b*3*t*(1-t)**2+c*3*t*t*(1-t)+d*t**3 for t in (i/(n-1) for i in range(n))]
def lin(a,b,n): return [a+(b-a)*i/(n-1) for i in range(n)]

# ---------- LINTASAN (Catmull-Rom, ~3000 m) ----------
ctrl = [(470,0),(440,230),(270,380),(40,330),(-190,420),(-410,310),(-480,60),(-390,-150),(-450,-330),(-220,-430),(30,-350),(250,-420),(420,-260)]
C = np.array(ctrl,float); d = []
for i in range(len(C)):
    a,b,c,e = (C[(i+j-1)%len(C)] for j in range(4))
    for t in np.linspace(0,1,100,endpoint=False):
        d.append(.5*(2*b+(c-a)*t+(2*a-5*b+4*c-e)*t*t+(3*b-a-3*c+e)*t**3))
d = np.array(d); d *= 3000/np.linalg.norm(np.diff(np.vstack([d,d[:1]]),axis=0),axis=1).sum()
d = np.vstack([d,d[:1]]); s = np.r_[0,np.cumsum(np.linalg.norm(np.diff(d,axis=0),axis=1))]; L = s[-1]
N = 750; u = np.arange(N)*L/N; XY = np.c_[np.interp(u,s,d[:,0]), np.interp(u,s,d[:,1])]
T = np.roll(XY,-1,0)-np.roll(XY,1,0); T /= np.linalg.norm(T,axis=1)[:,None]; RT = np.c_[T[:,1],-T[:,0]]
BRIDGES = [(170,200),(520,550)]; RIB = (330,400)
W = np.full(N,24.0); Z = np.zeros(N)
for a,b in BRIDGES:
    for i in range(a-20,b+21):
        k = min(1,max(0,min(i-a+20,b+20-i)/20)); W[i] = 24-5*k; Z[i] = 2.2*k
def pos(i,off=0,z=0):
    i %= N; return Vector((XY[i,0]+RT[i,0]*off, XY[i,1]+RT[i,1]*off, Z[i]+z))
def yaw(i): return math.atan2(T[i%N,1],T[i%N,0])
def clear(x,y,r): return np.min(np.hypot(XY[:,0]-x,XY[:,1]-y)-W/2) > r+3

def ribbon(grp,name,a,b,mat,tile,vs=None):
    bm = bmesh.new(); uv = bm.loops.layers.uv.new("UVMap"); va = [bm.verts.new(p) for p in a]; vb = [bm.verts.new(p) for p in b]
    l = 0
    for i in range(len(a)-1):
        step = (a[i+1]-a[i]).length; f = bm.faces.new((va[i],vb[i],vb[i+1],va[i+1]))
        w0,w1 = (vb[i]-va[i] if False else (b[i]-a[i]).length)/tile, (b[i+1]-a[i+1]).length/tile
        for lp,c in zip(f.loops,((0,l),(w0,l),(w1,l+step/tile),(0,l+step/tile))): lp[uv].uv = c
        l += step/tile
    bm.normal_update(); me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(M[mat]); me.shade_smooth()
    return put(grp,me,name=name)
rng_ = range(N+1)
ribbon("Track","Road",[pos(i,-W[i%N]/2,.05) for i in rng_],[pos(i,W[i%N]/2,.05) for i in rng_],"road",12)
for sd in (-1,1):
    edge = lambda off,z: [pos(i,sd*(W[i%N]/2+off),z) for i in rng_]
    def side(n,o0,z0,o1,z1,mat,tile):
        a,b = edge(o0,z0),edge(o1,z1)
        ribbon("Track",n,*((a,b) if sd>0 else (b,a)),mat,tile)
    side(f"Kerb{sd}",0,.05,.25,.45,"stone",3); side(f"KerbTop{sd}",.25,.45,1.2,.45,"stone",3)
    side(f"Skirt{sd}",1.2,.45,1.6,-3,"cliff",5)
    side(f"EdgeLine{sd}",-.8,.07,-.55,.07,"mark",3)
merlon = block("Merlon",(1.6,.7,1.1),bevel=.15,tile=3)
for i in range(0,N,2):
    for sd in (-1,1): put("Barriers",merlon,pos(i,sd*(W[i]/2+.8),.4),yaw(i))

# ---------- TANAH, PARIT LAVA, JEMBATAN ----------
bm = bmesh.new(); bmesh.ops.create_grid(bm,x_segments=220,y_segments=220,size=720)
for v in bm.verts:
    dist = np.min(np.hypot(XY[:,0]-v.co.x,XY[:,1]-v.co.y))
    k = min(1,max(0,(dist-22)/30))
    v.co.z = -.35 + k*mn.fractal(Vector((v.co.x/60,v.co.y/60,0)),1,2,4)*3
put("Terrain",finish("Ground",bm,"ground",72,sharp=80))
def ground_z(x,y): return -.35+mn.fractal(Vector((x/60,y/60,0)),1,2,4)*3
grate = block("GrateBar",(.35,9,.25),"iron",.06)
for bi,(a,b) in enumerate(BRIDGES):
    m = (a+b)//2; c = pos(m); dirv = Vector((RT[m,0],RT[m,1],0))
    for sign in (-1,1):   # celah lava melintang di kedua sisi jembatan
        pts = [Vector((c.x,c.y,0))+dirv*sign*(14+j*7)+Vector((T[m,0],T[m,1],0))*mn.noise(Vector((j*.7,bi,sign)))*9 for j in range(16)]
        side_ = Vector((T[m,0],T[m,1],0))
        a_ = [Vector((p.x,p.y,ground_z(p.x,p.y)+.6))-side_*3.5*sign for p in pts]
        b_ = [Vector((p.x,p.y,ground_z(p.x,p.y)+.6))+side_*3.5*sign for p in pts]
        ribbon("Lava",f"Fissure{bi}_{sign}",a_,b_,"lava",8)
        for j in (3,4,5):
            for q in range(-6,7):
                p = pts[j]+dirv*sign*q*.9; put("GrateBridges",grate,(p.x,p.y,ground_z(p.x,p.y)+1),yaw(m))
    for i in range(a,b+1,6):
        for sd in (-1,1): put("BridgePiers",block(f"Pier{i}{sd}",(2.2,2.2,6),bevel=.4),pos(i,sd*(W[i]/2+1.6),-4),yaw(i))

# ---------- PATUNG (part digabung lalu voxel remesh + smooth) ----------
def statue(name, voxel):
    bm = bmesh.new()
    def ball(c,s):
        r = bmesh.ops.create_icosphere(bm,subdivisions=3,radius=1)
        bmesh.ops.transform(bm,matrix=Matrix.Translation(c)@Matrix.Diagonal((*s,1)),verts=r['verts'])
    def limb(pts,r0,r1): tube(bm,pts,lin(r0,r1,len(pts)))
    ball((0,0,17),(7,6,8)); ball((0,-1.5,25),(8.5,6.5,7)); ball((0,-4,33),(4.2,4.8,4)); ball((0,-8,31.5),(2.4,3.2,1.8))
    for sx in (-1,1):
        limb(bez((sx*2.5,-4,35),(sx*6,-3,39),(sx*9,-5,40),(sx*8,-9,43)),1.5,.15)       # tanduk
        limb(bez((sx*7,-2,28),(sx*14,-4,24),(sx*12,-10,18),(sx*9,-11,8)),3.2,1.7)     # lengan
        limb(bez((sx*5,1,15),(sx*13,-5,17),(sx*10,4,9),(sx*9,-4,3)),4,1.9)            # kaki
        for f in (-1.6,0,1.6):
            limb(bez((sx*9+f,-11,8),(sx*9+f*1.6,-13,7),(sx*9+f*1.8,-14,4),(sx*9+f*1.8,-13,1.5)),1,.2)
            limb(bez((sx*9+f,-4,3),(sx*9+f*1.5,-6,3),(sx*9+f*1.6,-8,2),(sx*9+f*1.6,-9,.6)),1.1,.25)
        arm = bez((sx*5,3,29),(sx*14,8,40),(sx*19,8,46),(sx*24,6,45))
        limb(arm,2,.6)
        for tip in ((sx*30,8,28),(sx*24,10,18),(sx*15,9,15)):                          # rangka & membran sayap
            bone = bez(arm[-1],(arm[-1]+Vector(tip))/2+Vector((sx*3,0,4)),tip,tip,10); limb(bone,.7,.25)
        for p,q in (((sx*24,6,45),(sx*30,8,28)),((sx*30,8,28),(sx*24,10,18)),((sx*24,10,18),(sx*15,9,15)),((sx*15,9,15),(sx*5,4,20))):
            limb([Vector((sx*14,7,31)),(Vector(p)+Vector(q))/2],1.1,.8)
            vs = [bm.verts.new(v) for v in ((sx*9,5,29),p,q)]; f = bm.faces.new(vs)
            ex = bmesh.ops.extrude_face_region(bm,geom=[f])
            bmesh.ops.translate(bm,vec=(0,.9,0),verts=[v for v in ex['geom'] if isinstance(v,bmesh.types.BMVert)])
    limb(bez((0,5,14),(0,18,8),(14,18,2),(17,3,2),20),3,.3)
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new("tmp",me); scene.collection.objects.link(o)
    r = o.modifiers.new("r",'REMESH'); r.mode = 'VOXEL'; r.voxel_size = voxel
    sm = o.modifiers.new("s",'SMOOTH'); sm.iterations = 4; sm.factor = .6
    dc = o.modifiers.new("d",'DECIMATE'); dc.ratio = .45
    out = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); out.validate()
    bpy.data.objects.remove(o); out.name = name; out.materials.clear(); out.materials.append(M["stone"]); uv_box(out,9); out.shade_smooth()
    return out
gargoyle = statue("Gargoyle",.55)
put("CentralStatue",block("Plinth",(42,42,6),bevel=1.2),(0,0,-.5))
put("CentralStatue",gargoyle,(0,0,5.3),yaw=math.pi/2)     # puncak ~ 51 m, figur ~45 m
eye = rock("Eye","flame",0,2)
for sx in (-1.6,1.6): put("CentralStatue",eye,(8.4,sx,39.3),scale=(.55,.55,.4))

# ---------- ARENA, KATEDRAL, PLAZA ----------
def disc(grp,name,r,z,mat,c=(0,0)):
    bm = bmesh.new(); bmesh.ops.create_circle(bm,cap_ends=True,segments=72,radius=r)
    put(grp,finish(name,bm,mat,18,False),(c[0],c[1],z))
disc("Plazas","ObsidianPlaza",48,2.4,"obsidian")
tier = block("TierBlock",(9,6,3),bevel=.35); banner_pole = block("Pole",(.3,.3,9),"iron",.06)
bm = bmesh.new(); g = bmesh.ops.create_grid(bm,x_segments=8,y_segments=14,size=1)
for v in bm.verts:
    px,py = v.co.x, v.co.y; z = py*2.6-2.6
    if py < -.95: z += abs(math.sin(px*9))*1.3
    v.co = (px*1.4, math.sin(px*3+py*2)*.18, z)
banner = finish("Banner",bm,"cloth",3,sharp=80); M["cloth"].use_backface_culling = False
def flag(p,yw):
    put("Banners",banner_pole,p,yw); put("Banners",banner,(p[0],p[1],p[2]+8.7),yw)
for ring,(rad,n) in enumerate(((70,46),(79,52),(88,58))):
    for k in range(n):
        a = TAU*k/n
        if (k%(n//4)) < 3 or random.random()<.14: continue        # 4 gerbang + bagian runtuh
        x,y = rad*math.cos(a), rad*math.sin(a)
        for lv in range(ring+1):
            if lv==ring and random.random()<.3: continue
            put("Colosseum",tier,(x,y,lv*3-.6),a+math.pi/2+random.uniform(-.02,.02))
        if ring==2 and k%5==0: flag((x,y,7.5),a+math.pi/2)
bm = bmesh.new()
tube(bm,[(0,0,0),(0,0,1.2),(0,0,1.6),(0,0,14),(0,0,15),(0,0,17)],[2,1.9,1.15,.95,1.7,1.5],20)
pillar = finish("GothicPillar",bm,"stone",5,sharp=50)
bm = bmesh.new(); tube(bm,bez((0,0,0),(0,0,13),(3,0,18),(9,0,19)),lin(1.4,.7,14),8); tube(bm,[(0,0,0),(0,0,24),(0,0,30)],[1.7,1.3,.05],8)
buttress = finish("Buttress",bm,"stone",5)
bm = bmesh.new(); tube(bm,[(0,0,0),(0,0,.3),(0,0,2),(0,0,2.5),(0,0,2.9)],[1,.35,.3,1,1.25],16); brazier = finish("Brazier",bm,"iron",3)
flame = rock("Flame","flame",.3,2,seed=4)
boulder = [rock(f"Debris{i}","stone",.45,2,4,i) for i in range(3)]
lights = []
def fire(p):
    put("Braziers",brazier,p); put("Flames",flame,(p[0],p[1],p[2]+3.4),random.random()*6,(.6,.6,1.1))
    lights.append((p[0],p[1],p[2]+4))
for k in range(20):
    a = TAU*(k+.5)/20; x,y = 104*math.cos(a), 104*math.sin(a)
    if clear(x,y,4):
        h = random.choice((1,1,.75,.4)); put("Cathedral",pillar,(x,y,ground_z(x,y)),scale=(1,1,h))
        if k%2==0 and clear(x*1.13,y*1.13,10): put("Cathedral",buttress,(x*1.13,y*1.13,ground_z(x*1.13,y*1.13)-.5),a+math.pi)
for k in range(16):
    a = TAU*k/16; fire((56*math.cos(a),56*math.sin(a),0))
cobble = block("Cobble",(3.2,3.2,.5),bevel=.2,tile=4)
for k in range(8):
    a = TAU*k/8+.35
    for j in range(60):
        x,y = (95+j*3.3)*math.cos(a), (95+j*3.3)*math.sin(a)
        if not clear(x,y,2): break
        put("Paths",cobble,(x,y,ground_z(x,y)-.1),a+random.uniform(-.15,.15))
def scatter(grp,meshes,count,rmin,rmax,smin,smax,sz=.7):
    done = 0
    while done < count:
        a = random.random()*TAU; r = math.sqrt(random.uniform(rmin**2,rmax**2)); x,y = r*math.cos(a), r*math.sin(a)
        s_ = random.uniform(smin,smax)
        if not clear(x,y,s_*1.6): continue
        put(grp,random.choice(meshes),(x,y,ground_z(x,y)),random.random()*TAU,(s_,s_,s_*sz)); done += 1
scatter("Debris",boulder,500,52,640,.5,2.6)
ruin = block("RuinPillar",(3,3,11),bevel=.5)
scatter("RuinPillars",[ruin,pillar],90,115,300,.6,1.2,1.3)
for k in range(30):
    a = TAU*k/30; r = 190+40*math.sin(k*2.1); x,y = r*math.cos(a), r*math.sin(a)
    if clear(x,y,6): fire((x,y,ground_z(x,y)))
for i in range(0,N,15):
    for sd in (-1,1): fire(tuple(pos(i,sd*(W[i]/2+4),0)))

# ---------- TULANG RUSUK NAGA ----------
bm = bmesh.new()
for sx in (-1,1):
    tube(bm,bez((sx*17,0,-2),(sx*25,0,15),(sx*13,0,27),(sx*.8,0,24),22),lin(1.7,.75,22),16)
tube(bm,[(0,-3.2,24),(0,0,25),(0,3.2,24)],[1.5,2.3,1.5]); tube(bm,[(0,0,25),(0,-1,28),(0,-3,30)],[1.3,.8,.1])
rib = finish("DragonRib",bm,"bone",6,sharp=60)
for i in range(RIB[0],RIB[1]+1,6):
    k = math.sin(math.pi*(i-RIB[0])/(RIB[1]-RIB[0])); put("DragonRibcage",rib,pos(i),yaw(i)-math.pi/2,(1,1,.82+.3*k))
    put("DragonRibcage",block(f"Vertebra{i}",(9,3,2.4),"bone",.9),pos(i+3,0,24*(.82+.3*k)-.6),yaw(i))
bm = bmesh.new()
tube(bm,bez((0,0,0),(0,8,3),(0,16,0),(0,24,-4)),lin(7,1.6,14),20)
for sx in (-1,1):
    tube(bm,bez((sx*4,1,3),(sx*10,-4,9),(sx*12,-10,11),(sx*9,-16,15)),lin(2,.1,14))
    for j in range(7): tube(bm,[(sx*(4.8-j*.45),5+j*2.6,-1),(sx*(4.4-j*.45),5.5+j*2.6,-5.5)],[.7,.05],8)
skull = finish("DragonSkull",bm,"bone",6,sharp=60)
put("DragonRibcage",skull,pos(RIB[0]-6,0,28),yaw(RIB[0])+math.pi/2)

# ---------- PERIMETER: TEBING, BENTENG, AIR TERJUN LAVA, GERBANG ----------
cliffs = [rock(f"Cliff{i}","cliff",.42,4,14,i+9) for i in range(3)]
wall = block("CastleWall",(30,6,16),bevel=.6,tile=8); tower = block("Tower",(10,10,30),bevel=1,tile=8)
bm = bmesh.new(); tube(bm,[(0,0,0),(0,0,14)],[6.4,.05],8); spire = finish("Spire",bm,"obsidian",8)
tooth = block("Battlement",(3,6.6,3),bevel=.35)
for k in range(96):
    a = TAU*k/96; r = 610+random.uniform(-20,30); x,y = r*math.cos(a), r*math.sin(a)
    put("Cliffs",cliffs[k%3],(x,y,8),random.random()*6,(random.uniform(24,36),random.uniform(24,36),random.uniform(40,95)))
for k in range(72):
    a = TAU*k/72; x,y = 555*math.cos(a), 555*math.sin(a)
    if not clear(x,y,18): continue
    put("CastleWalls",wall,(x,y,-1),a+math.pi/2)
    for j in (-12,-6,0,6,12): put("CastleWalls",tooth,(x-j*math.sin(a),y+j*math.cos(a),15),a+math.pi/2)
    if k%4==0:
        put("CastleWalls",tower,(x*.985,y*.985,-1),a); put("CastleWalls",spire,(x*.985,y*.985,29),a)
for a in (.5,1.7,2.9,4.1,5.4):
    pts = [(566-j*1.8+mn.noise(Vector((j*.6,a,0)))*5, 70-j*3.6) for j in range(21)]
    mk = lambda o: [Vector((r*math.cos(a)-(o*(.5+j/20)+mn.noise(Vector((j*.5,o,a)))*4)*math.sin(a), r*math.sin(a)+(o*(.5+j/20)+mn.noise(Vector((j*.5,o,a)))*4)*math.cos(a), h)) for j,(r,h) in enumerate(pts)]
    ribbon("LavaFalls",f"Fall{int(a*10)}",mk(-5),mk(5),"lava",10)
guard = statue("Guardian",.8)
start = 0; yw = yaw(0)
for sd in (-1,1):
    put("StartArch",guard,pos(0,sd*40,-1),yw-math.pi/2+math.pi,(.7,.7,.7))
    put("StartArch",block(f"ArchLeg{sd}",(5,5,17),bevel=.8),pos(0,sd*16.5,-1),yw)
    fire(tuple(pos(3,sd*16.5,0)))
bm = bmesh.new(); tube(bm,bez((-16.5,0,15),(-10,0,27),(10,0,27),(16.5,0,15),24),[2.2]*24,8)
put("StartArch",finish("ArchCurve",bm,"stone",5),pos(0),yw-math.pi/2)
for i in range(10,N,25):
    for sd in (-1,1): flag(tuple(pos(i,sd*(W[i]/2+2.5),0)),yaw(i))

# ---------- EXPORT ----------
bpy.ops.export_scene.gltf(filepath=f"{OUT}/dragon_citadel.glb", export_format='GLB', export_gpu_instances=True,
    export_image_format='JPEG', export_jpeg_quality=85, export_yup=True)
conv = lambda p: [round(float(p[0]),2), round(float(p[2]),2), round(float(-p[1]),2)]   # ke koordinat Three.js (Y atas)
fwd = lambda i: conv((T[i,0],T[i,1],0))
cfg = {"name":"Dragon Spine Citadel & Ruined Colosseum","length":round(float(L)),"closed":True,
 "spawnPoint":{"position":conv(pos(4,0,.6)),"forward":fwd(4)},
 "checkpoints":[{"id":k,"distance":k*400,"position":conv(pos(round(k*400/L*N),0,.1)),"forward":fwd(round(k*400/L*N)),
                 "width":round(float(W[round(k*400/L*N)]),1)} for k in range(int((L-1)//400)+1)],
 "road":{"widthMain":24,"widthBridge":19,"albedo":"2048","roughness":.62,"metalness":0,"grip":1.0,"textureTileMeters":12},
 "points":[conv(pos(i,0,.05)) for i in range(N)], "widths":[round(float(w),2) for w in W],
 "fog":{"type":"FogExp2","color":"#4a1c1c","density":.0017},
 "sky":{"top":"#0e0a1c","middle":"#5a1f2e","horizon":"#d9772f"},
 "lighting":{"toneMapping":"ACESFilmic","exposure":1.15,"sun":{"color":"#ff9a52","intensity":2.6,"direction":[-.6,.45,.35]},
             "hemisphere":{"sky":"#8a5a8c","ground":"#2a120c","intensity":1.1},"envIntensity":.35,"shadowMapSize":2048,
             "brazier":{"color":"#ff9a3c","intensity":220,"distance":34,"poolSize":12}},
 "bloom":{"strength":.55,"radius":.45,"threshold":.85},"ssao":{"kernelRadius":6,"minDistance":.002,"maxDistance":.08},
 "particles":{"embers":1800,"color":"#ff7a1a"},"wyverns":{"count":9,"radius":260,"altitude":130},
 "brazierPositions":[conv(p) for p in lights]}
json.dump(cfg, open(f"{OUT}/dragon_citadel_config.json","w"), separators=(",",":"))
print("panjang",round(float(L)),"| objek",len(scene.objects),"| checkpoint",len(cfg["checkpoints"]))
