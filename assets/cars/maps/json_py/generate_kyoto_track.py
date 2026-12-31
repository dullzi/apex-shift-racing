"""
Kyoto Old Town & Shrine Touge - generator lintasan (GLB + JSON).

Jalankan:
    blender -b -P generate_kyoto_track.py -- --out ./build
atau (pip install bpy):
    python generate_kyoto_track.py --out ./build

Diuji dengan Blender 4.5 LTS. Koordinat Blender Z-up; JSON ditulis Y-up (three.js).
"""
import bpy, bmesh, math, random, json, os, sys
import numpy as np
from mathutils import Vector, Matrix

ARGV = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
OUT = os.path.abspath(ARGV[ARGV.index("--out") + 1] if "--out" in ARGV else "./build")
os.makedirs(OUT, exist_ok=True)
random.seed(1603)
rng = np.random.default_rng(1603)
bpy.ops.wm.read_factory_settings(use_empty=True)
SCENE = bpy.context.scene

HALF = 4.0                       # setengah lebar aspal (m)
BRIDGE_X = (55.0, 65.0)          # kanal di bawah jembatan batu

# ---------------------------------------------------------------- tekstur PBR
def vnoise(n, cells, seed):
    """value noise periodik (tileable)."""
    g = np.random.default_rng(seed).random((cells, cells))
    t = np.arange(n) * cells / n
    i = t.astype(int); f = t - i; f = f * f * (3 - 2 * f)
    j = (i + 1) % cells
    a = g[np.ix_(i, i)]; b = g[np.ix_(i, j)]; c = g[np.ix_(j, i)]; d = g[np.ix_(j, j)]
    fx = f[None, :]; fy = f[:, None]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy

def fbm(n, base, seed, octs=5):
    s = 0; amp = 1; tot = 0
    for o in range(octs):
        s = s + amp * vnoise(n, min(base * 2 ** o, n), seed + o); tot += amp; amp *= .55
    return s / tot

def image(name, rgb, data=False):
    n = rgb.shape[0]
    img = bpy.data.images.new(name, n, n, alpha=True)
    if data: img.colorspace_settings.name = "Non-Color"
    px = np.ones((n, n, 4), np.float32); px[..., :3] = np.clip(rgb, 0, 1)
    img.pixels.foreach_set(px.ravel()); img.pack()
    return img

def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    v = np.dstack([-dx, -dy, np.ones_like(h)])
    v /= np.linalg.norm(v, axis=2, keepdims=True)
    return v * .5 + .5

def material(name, color, rough, height=None, strength=2.0, metal=0.0,
             emit=None, emit_strength=0.0, double=False):
    """color: tuple atau array (n,n,3) sRGB; rough: float atau array (n,n)."""
    m = bpy.data.materials.new(name); m.use_nodes = True
    m.use_backface_culling = not double
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    def tex(img):
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = img; return t
    if isinstance(color, np.ndarray):
        nt.links.new(tex(image(name + "_albedo", color)).outputs[0], b.inputs["Base Color"])
    else:
        b.inputs["Base Color"].default_value = (*[c ** 2.2 for c in color], 1)
    if isinstance(rough, np.ndarray):
        orm = np.dstack([np.ones_like(rough), rough, np.full_like(rough, metal)])
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tex(image(name + "_orm", orm, True)).outputs[0], sep.inputs[0])
        nt.links.new(sep.outputs["Green"], b.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], b.inputs["Metallic"])
    else:
        b.inputs["Roughness"].default_value = rough
        b.inputs["Metallic"].default_value = metal
    if height is not None:
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(tex(image(name + "_normal", normal_from_height(height, strength), True)).outputs[0], nm.inputs["Color"])
        nt.links.new(nm.outputs[0], b.inputs["Normal"])
    if emit is not None:
        if isinstance(emit, np.ndarray):
            nt.links.new(tex(image(name + "_emit", emit)).outputs[0], b.inputs["Emission Color"])
        else:
            b.inputs["Emission Color"].default_value = (*[c ** 2.2 for c in emit], 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    return m

def tint(base, var): return np.clip(np.array(base)[None, None, :] * var[..., None], 0, 1)

def asphalt():
    n = 1024
    grain = vnoise(n, 512, 1); big = fbm(n, 4, 2); mid = fbm(n, 16, 3)
    wet = np.clip((fbm(n, 3, 9) - .50) * 7, 0, 1)                    # wetness mask / genangan
    crack = (np.abs(fbm(n, 6, 21) - .5) < .004).astype(float)
    alb = tint((.19, .19, .21), .65 + .5 * big + .5 * (grain - .5) + .25 * (mid - .5))
    alb *= (1 - .45 * wet - .35 * crack)[..., None]
    rough = np.clip(.52 + .3 * (mid - .5) + .2 * (grain - .5), .3, .75) * (1 - wet) + .045 * wet
    h = (grain * .35 + mid * .4) * (1 - wet * .95) - crack * .6
    return material("asphalt_wet", alb, rough, h, 2.2)

def stones(name, nx, ny, base, wet_amt, seed):
    n = 512
    y, x = np.mgrid[0:n, 0:n] / n
    x = x + (fbm(n, 8, seed) - .5) * .02; y = y + (fbm(n, 8, seed + 7) - .5) * .02
    row = np.floor(y * ny); u = x * nx + (row % 2) * .5
    fx = u % 1; fy = (y * ny) % 1
    edge = np.minimum(np.minimum(fx, 1 - fx) / nx, np.minimum(fy, 1 - fy) / ny) * n
    bevel = np.clip(edge / 6, 0, 1)
    ids = (np.floor(u).astype(int) % nx) + (row.astype(int) % ny) * nx
    tone = np.random.default_rng(seed).random(nx * ny)[ids]
    moss = np.clip((fbm(n, 5, seed + 3) - .55) * 5, 0, 1) * (1 - bevel * .7)
    alb = tint(base, (.7 + .5 * tone) * (.45 + .55 * bevel) * (.75 + .5 * fbm(n, 32, seed + 4)))
    alb = alb * (1 - moss[..., None]) + np.array((.10, .16, .07)) * moss[..., None]
    wet = np.clip((fbm(n, 4, seed + 5) - .45) * 5, 0, 1) * wet_amt
    rough = np.clip(.72 - .2 * tone, 0, 1) * (1 - wet) + .1 * wet
    h = bevel * .8 + fbm(n, 24, seed + 6) * .35
    return material(name, alb, rough, h, 3.0)

def wood(name, base, rough=.6):
    n = 512
    warp = fbm(n, 4, 31)
    x = np.arange(n)[None, :] / n
    grain = .5 + .5 * np.sin((x * 40 + warp * 6) * 2 * math.pi)
    plank = ((np.arange(n) % 64) < 3)[None, :].repeat(n, 0)
    v = .7 + .25 * grain + .5 * (fbm(n, 8, 33) - .5)
    alb = tint(base, v * np.where(plank, .35, 1))
    return material(name, alb, np.clip(rough + .25 * (warp - .5), 0, 1), grain * .25 - plank * 1.0, 1.5)

def mottled(name, base, rough, seed, amp=.55, strength=1.5, **kw):
    n = 256
    a = fbm(n, 6, seed); b = fbm(n, 32, seed + 1)
    return material(name, tint(base, 1 + amp * (a - .5) + .3 * (b - .5)),
                    np.clip(rough + .3 * (a - .5), .04, 1), b, strength, **kw)

def shoji():
    n = 256; y, x = np.mgrid[0:n, 0:n]
    frame = ((x % 64) < 5) | ((y % 51) < 4)
    glow = tint((1.0, .72, .40), .55 + .6 * fbm(n, 5, 71))
    glow[frame] = 0
    alb = np.where(frame[..., None], np.array((.09, .05, .03)), np.array((.62, .55, .42)))
    return material("shoji_glass", alb, .28, emit=glow, emit_strength=.55)

def vending_front():
    n = 256; a = np.zeros((n, n, 3)) + np.array((.75, .82, .88))
    cols = [(.8, .1, .1), (.1, .4, .8), (.1, .6, .3), (.9, .65, .1), (.5, .2, .6)]
    for r in range(3):
        y0 = 100 + r * 48
        a[y0 - 6:y0, 12:244] = (.25, .27, .3)
        for c in range(7):
            x0 = 20 + c * 32
            a[y0:y0 + 30, x0:x0 + 18] = cols[(r * 3 + c) % 5]
            a[y0 + 30:y0 + 36, x0 + 5:x0 + 13] = (.9, .9, .9)
    a[20:78, 20:236] = (.12, .14, .18); a[36:52, 160:220] = (.02, .02, .02)
    return material("vending_panel", a, .18, emit=a, emit_strength=1.1)

def noren(name, base):
    n = 256; y, x = np.mgrid[0:n, 0:n]
    r = np.hypot(x - 128, y - 128)
    a = tint(base, .75 + .5 * fbm(n, 24, 81))
    a[((r > 38) & (r < 50)) | ((np.abs(x - 128) < 6) & (r < 30)) | ((np.abs(y - 128) < 6) & (r < 30))] = (.88, .84, .72)
    return material(name, a, .9, fbm(n, 64, 82), 1.0, emit=a, emit_strength=.08, double=True)

M = dict(
    asphalt=asphalt(),
    cobble=stones("cobble_damp", 10, 10, (.30, .30, .31), .8, 101),
    bridge=stones("bridge_stone_slick", 6, 8, (.33, .34, .33), 1.0, 141),
    block=stones("stone_block", 4, 6, (.38, .37, .34), .3, 121),
    wood=wood("wood_dark", (.22, .13, .08)),
    wood2=wood("wood_weathered", (.36, .25, .16), .7),
    vermil=wood("torii_vermilion", (.80, .16, .07), .38),
    plaster=mottled("plaster_aged", (.66, .60, .49), .85, 201),
    tile=mottled("roof_tile", (.16, .18, .22), .32, 211),
    concrete=mottled("concrete_wet", (.30, .30, .29), .45, 221),
    iron=mottled("iron_grate", (.11, .11, .12), .38, 231, metal=.9),
    chrome=material("bike_metal", (.55, .57, .6), .3, metal=1),
    rubber=mottled("rubber", (.04, .04, .045), .7, 241),
    ground=mottled("ground_soil", (.09, .10, .07), .9, 251),
    water=mottled("canal_water", (.015, .035, .055), .05, 261, .2, .5),
    bark=mottled("sakura_bark", (.20, .13, .11), .85, 271, 1.0, 4.0),
    petal=material("sakura_petal", (.96, .68, .77), .7, emit=(.9, .5, .65), emit_strength=.07, double=True),
    petal2=material("sakura_petal_pale", (.99, .84, .88), .7, emit=(.9, .7, .75), emit_strength=.06, double=True),
    leaf=material("bamboo_leaf", (.16, .34, .12), .5, double=True),
    pot=mottled("glazed_pot", (.16, .24, .32), .2, 281),
    shoji=shoji(),
    vend=vending_front(),
    vbody=mottled("vending_body", (.62, .09, .08), .3, 291),
    noren_i=noren("noren_indigo", (.07, .11, .27)),
    noren_r=noren("noren_red", (.50, .07, .06)),
    lant_r=material("chochin_red", (.75, .09, .04), .7, emit=(1, .16, .04), emit_strength=3.2),
    lant_o=material("chochin_orange", (.9, .38, .06), .7, emit=(1, .45, .08), emit_strength=2.8),
)

# ---------------------------------------------------------------- mesh helper
CACHE = {}

def link(name, me, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    o = bpy.data.objects.new(name, me)
    o.location = loc; o.rotation_euler = rot; o.scale = scale
    SCENE.collection.objects.link(o)
    return o

def cube_uv(bm, tile):
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal; ax = max(range(3), key=lambda i: abs(n[i]))
        for l in f.loops:
            c = l.vert.co
            p = (c.y, c.z) if ax == 0 else (c.x, c.z) if ax == 1 else (c.x, c.y)
            l[uv].uv = (p[0] / tile, p[1] / tile)

def finish(bm, name, mat, tile=2.0, smooth=False, uv=True):
    bm.normal_update()
    if uv: cube_uv(bm, tile)
    for f in bm.faces: f.smooth = smooth
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    me.materials.append(mat)
    return me

def bbox_mesh(dims, mat, bevel=.03, tile=2.0):
    key = ("box", tuple(round(d, 3) for d in dims), mat.name, bevel, tile)
    if key not in CACHE:
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=dims, verts=bm.verts)
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(dims) * .3),
                        segments=1, profile=.5, affect="EDGES")
        CACHE[key] = finish(bm, "bx_" + mat.name, mat, tile)
    return CACHE[key]

def lathe(key, profile, seg, mat, rib=0.0):
    """profile: list (radius, z)."""
    if key not in CACHE:
        bm = bmesh.new()
        rings = []
        for i, (r, z) in enumerate(profile):
            k = 1 - rib * (i % 2)
            rings.append([bm.verts.new((r * k * math.cos(a), r * k * math.sin(a), z))
                          for a in (j * 2 * math.pi / seg for j in range(seg))])
        for a, b in zip(rings, rings[1:]):
            for j in range(seg):
                bm.faces.new((a[j], a[(j + 1) % seg], b[(j + 1) % seg], b[j]))
        bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
        CACHE[key] = finish(bm, key, mat, 1.0, smooth=True)
    return CACHE[key]

def tube_add(bm, pts, radii, seg=8):
    rings = []
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        a = d.orthogonal().normalized(); b = d.cross(a)
        rings.append([bm.verts.new(p + (a * math.cos(t) + b * math.sin(t)) * radii[i])
                      for t in (j * 2 * math.pi / seg for j in range(seg))])
    # putar ring agar tidak terpelintir
    for i in range(1, len(rings)):
        prev = rings[i - 1]
        off = min(range(seg), key=lambda k: (rings[i][k].co - prev[0].co).length)
        rings[i] = rings[i][off:] + rings[i][:off]
        for j in range(seg):
            bm.faces.new((prev[j], prev[(j + 1) % seg], rings[i][(j + 1) % seg], rings[i][j]))

def tube(name, pts, radii, mat, seg=8):
    bm = bmesh.new(); tube_add(bm, [Vector(p) for p in pts], radii, seg)
    return finish(bm, name, mat, 1.0, smooth=True)

def grid_mesh(name, rows, uvs, mat, smooth=True):
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new()
    vs = [[bm.verts.new(p) for p in r] for r in rows]
    for i in range(len(rows) - 1):
        for j in range(len(rows[0]) - 1):
            idx = ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))
            f = bm.faces.new([vs[a][b] for a, b in idx])
            for l, (a, b) in zip(f.loops, idx): l[uvl].uv = uvs[a][b]
    return finish(bm, name, mat, smooth=smooth, uv=False)

# ---------------------------------------------------------------- centerline
CORNERS = [(0, 0), (90, 0), (90, 60), (150, 60), (150, 150), (60, 150), (60, 110), (0, 110)]
RADIUS = 11.0

def build_centerline(step=1.0):
    pts = []
    n = len(CORNERS)
    for i in range(n):
        p0, p1, p2 = (Vector(CORNERS[k % n]) for k in (i - 1, i, i + 1))
        d0 = (p1 - p0).normalized(); d1 = (p2 - p1).normalized()
        a = p1 - d0 * RADIUS; c = a + Vector((-d0.y, d0.x)) * RADIUS * (1 if d0.cross(d1) > 0 else -1)
        turn = math.pi / 2 * (1 if d0.cross(d1) > 0 else -1)
        a0 = math.atan2(a.y - c.y, a.x - c.x)
        arc = [c + RADIUS * Vector((math.cos(a0 + turn * t / 16), math.sin(a0 + turn * t / 16))) for t in range(17)]
        pts.extend(arc)
    # mulai di ujung busur sudut (0,0), lalu resample rata
    pts = pts[16:] + pts[:16]
    pts.append(pts[0])
    cum = [0]
    for a, b in zip(pts, pts[1:]): cum.append(cum[-1] + (b - a).length)
    L = cum[-1]; m = int(L / step); out = []; k = 0
    for i in range(m):
        s = i * L / m
        while cum[k + 1] < s: k += 1
        out.append(pts[k].lerp(pts[k + 1], (s - cum[k]) / max(cum[k + 1] - cum[k], 1e-9)))
    return out, L

XY, LENGTH = build_centerline()
N = len(XY); DS = LENGTH / N
KEYS = [(0, 0), (100, 0), (225, 4.2), (345, 8.0), (410, 8.0), (500, 3.5), (565, 0), (LENGTH, 0)]

def on_bridge(p): return abs(p.y) < 2 and BRIDGE_X[0] - 1 <= p.x <= BRIDGE_X[1] + 1

def elev(i):
    s = i * DS
    for (s0, z0), (s1, z1) in zip(KEYS, KEYS[1:]):
        if s0 <= s <= s1:
            t = (s - s0) / (s1 - s0); z = z0 + (z1 - z0) * t * t * (3 - 2 * t); break
    p = XY[i]
    if abs(p.y) < 2 and 50 <= p.x <= 70:
        z += .45 * math.cos((p.x - 60) / 10 * math.pi / 2) ** 2       # punuk jembatan
    return z

C = [Vector((p.x, p.y, elev(i))) for i, p in enumerate(XY)]
T = [(Vector((XY[(i + 1) % N].x - XY[i - 1].x, XY[(i + 1) % N].y - XY[i - 1].y, 0))).normalized() for i in range(N)]
LEFT = [Vector((-t.y, t.x, 0)) for t in T]
CA = np.array([(p.x, p.y) for p in XY])

def idx(s): return int(round(s / DS)) % N
def at(i, off=0.0, dz=0.0): return C[i % N] + LEFT[i % N] * off + Vector((0, 0, dz))
def road_dist(x, y): return float(np.min(np.hypot(CA[:, 0] - x, CA[:, 1] - y)))
def yaw(i): return math.atan2(T[i % N].y, T[i % N].x)

def surface(i):
    if on_bridge(XY[i]): return "bridge"
    if 340 <= i * DS <= 440: return "cobble"
    return "asphalt"

# ---------------------------------------------------------------- jalan + edge dressing
def ribbon(name, mat, a, b, idxs, tile, z_a=0.0, z_b=0.0, cols=2, crown=0.0):
    rows, uvs = [], []
    for k in idxs:
        r, u = [], []
        for j in range(cols):
            t = j / (cols - 1); off = a + (b - a) * t
            r.append(at(k, off, z_a + (z_b - z_a) * t + crown * math.sin(math.pi * t)))
            u.append((off / tile, k * DS / tile))
        rows.append(r); uvs.append(u)
    return link(name, grid_mesh(name, rows, uvs, mat))

def runs(pred):
    out, cur = [], []
    for k in range(N + 1):
        if pred(k % N): cur.append(k)
        else:
            if len(cur) > 1: out.append(cur)
            cur = []
    if len(cur) > 1: out.append(cur)
    return out

for surf, mat, tile in (("asphalt", M["asphalt"], 8.0), ("cobble", M["cobble"], 3.2), ("bridge", M["bridge"], 3.0)):
    for n_, r in enumerate(runs(lambda k: surface(k) == surf)):
        r = r + [r[-1] + 1]
        # kolom diurut kanan -> kiri agar normal menghadap ke atas
        ribbon(f"ROAD_{surf}_{n_}", mat, -HALF, HALF, r, tile, cols=9, crown=.06)

def over_canal(k): return BRIDGE_X[0] - .5 < XY[k % N].x < BRIDGE_X[1] + .5 and abs(XY[k % N].y) < 2

land = [r for r in runs(lambda k: not over_canal(k))]
for side in (1, -1):
    for n_, r in enumerate(land):
        def strip(name, mat, o0, o1, z0, z1, tile, w=side):
            a, b, za, zb = o0 * w, o1 * w, z0, z1
            if w < 0: a, b, za, zb = b, a, zb, za
            ribbon(f"{name}_{w}_{n_}", mat, a, b, r, tile, za, zb)
        strip("gutter_floor", M["concrete"], HALF + .06, HALF + .50, -.14, -.14, 1.5)
        strip("gutter_lip_in", M["concrete"], HALF, HALF + .06, 0, -.14, 1.0)
        strip("gutter_lip_out", M["concrete"], HALF + .50, HALF + .56, -.14, .09, 1.0)
        strip("sidewalk", M["block"], HALF + .56, HALF + 1.8, .09, .09, 2.0)
        strip("lot", M["cobble"], HALF + 1.8, HALF + 3.2, .08, .08, 3.2)
    for k in range(0, N, 3):
        if over_canal(k): continue
        rz = (0, 0, yaw(k))
        grate = at(k, side * (HALF + .28), -.01)
        for b in range(6):
            link("grate_bar", bbox_mesh((.06, .44, .025), M["iron"], .006), grate + T[k] * (b * .13 - .33), rz)
        for e in (-.21, .21):
            link("grate_rail", bbox_mesh((.8, .03, .03), M["iron"], .006), grate + LEFT[k] * e, rz)
        if k % 6 == 0:
            link("bollard", bbox_mesh((.24, .24, .55), M["block"], .07), at(k, side * (HALF + .75), .36), rz)
        else:
            link("post", bbox_mesh((.13, .13, .85), M["wood2"], .03), at(k, side * (HALF + .75), .5), rz)
            if not over_canal(k + 3):
                p0 = at(k, side * (HALF + .75), .78); p1 = at(k + 3, side * (HALF + .75), .78)
                d = p1 - p0
                link("rail", bbox_mesh((1.0, .08, .08), M["wood2"], .015), (p0 + p1) / 2,
                     (0, -math.asin(d.z / d.length), math.atan2(d.y, d.x)), (d.length, 1, 1))
    # dinding penahan di bawah area elevasi
    for k in range(0, N, 3):
        z = C[k].z
        if z > .25 and not over_canal(k):
            link("retaining", bbox_mesh((3.25, .5, 1.0), M["block"], .06), at(k, side * (HALF + 3.0), z * -.5),
                 (0, 0, yaw(k)), (1, 1, z + .05))

# tanah dasar (terpotong di kanal) + air + jembatan
def plane(name, mat, x0, x1, y0, y1, z, tile):
    rows = [[(x0, y0, z), (x1, y0, z)], [(x0, y1, z), (x1, y1, z)]]
    uvs = [[(x0 / tile, y0 / tile), (x1 / tile, y0 / tile)], [(x0 / tile, y1 / tile), (x1 / tile, y1 / tile)]]
    link(name, grid_mesh(name, rows, uvs, mat, False))

plane("ground_w", M["ground"], -45, BRIDGE_X[0], -45, 195, -.2, 6)
plane("ground_e", M["ground"], BRIDGE_X[1], 195, -45, 195, -.2, 6)
plane("ground_n", M["ground"], BRIDGE_X[0], BRIDGE_X[1], 28, 195, -.2, 6)
plane("canal_water", M["water"], *BRIDGE_X, -45, 28, -1.9, 4)
for x in BRIDGE_X:
    link("canal_wall", bbox_mesh((.5, 53, 2.2), M["block"], .08), (x, -18.5, -1.25))
    link("canal_wall2", bbox_mesh((.5, 20, 2.2), M["block"], .08), (x, 18.0, -1.25))
# lengkung jembatan
for y in (-HALF - .35, HALF + .35):
    for a in range(13):
        t = math.pi * a / 12
        link("arch_stone", bbox_mesh((1.3, .7, .5), M["block"], .09), (60 - 4.6 * math.cos(t), y, -1.75 + 1.75 * math.sin(t)),
             (0, -math.atan2(1.75 * math.cos(t), 4.6 * math.sin(t)), 0))
    for k in range(idx(40), idx(62)):
        if BRIDGE_X[0] - 1.5 < XY[k].x < BRIDGE_X[1] + 1.5:
            p = at(k, y, .35)
            link("parapet", bbox_mesh((.95, .4, .7), M["block"], .09), p)
            link("parapet_cap", bbox_mesh((1.02, .55, .14), M["bridge"], .05), p + Vector((0, 0, .42)))

# ---------------------------------------------------------------- bangunan machiya
def place(M4, name, me, local, rot=(0, 0, 0), scale=(1, 1, 1)):
    w = M4 @ Matrix.Translation(local) @ Matrix.LocRotScale(None, __import__("mathutils").Euler(rot), Vector(scale))
    loc, q, sc = w.decompose()
    return link(name, me, loc, q.to_euler(), sc)

def roof_mesh(width, depth, rise):
    """atap genteng: gelombang kawara + lereng cekung + sudut terangkat; +Y = depan."""
    key = f"roof_{width}_{depth}_{rise}"
    if key not in CACHE:
        nx = int(width / .28) * 4 + 1; rows, uvs = [], []
        for j in range(10):
            v = j / 9; side = abs(v * 2 - 1)               # 0 di bubungan, 1 di lisplang
            r, u = [], []
            for i in range(nx):
                x = -width / 2 + width * i / (nx - 1)
                ridge = max(0, math.cos(x / .28 * 2 * math.pi)) ** .5 if math.cos(x / .28 * 2 * math.pi) > 0 else 0
                z = rise * (1 - side) ** 1.45 + .075 * ridge + .22 * side ** 2 * abs(2 * x / width) ** 6
                z -= .025 * ((v * 9) % 1)                   # tumpang-tindih genteng
                r.append(((x), (v - .5) * depth, z)); u.append((x / 1.5, v * depth / 1.5))
            rows.append(r); uvs.append(u)
        CACHE[key] = grid_mesh(key, rows, uvs, M["tile"])
        CACHE[key].materials[0].use_backface_culling = False
    return CACHE[key]

def cloth_mesh(mat):
    key = "noren_" + mat.name
    if key not in CACHE:
        rows = [[(x, .06 * math.sin(x * 9) * (1 - v), -.85 * (1 - v)) for x in np.linspace(-.29, .29, 9)] for v in np.linspace(0, 1, 7)]
        uvs = [[(i / 8, j / 6) for i in range(9)] for j in range(7)]
        CACHE[key] = grid_mesh(key, rows, uvs, mat)
    return CACHE[key]

def quad_front(key, w, h, mat):
    if key not in CACHE:
        rows = [[(w / 2, 0, -h / 2), (-w / 2, 0, -h / 2)], [(w / 2, 0, h / 2), (-w / 2, 0, h / 2)]]
        CACHE[key] = grid_mesh(key, rows, [[(0, 0), (1, 0)], [(0, 1), (1, 1)]], mat, False)
    return CACHE[key]

LANTERNS = []

def chochin(pos, scale=1.0, orange=False):
    mat = M["lant_o" if orange else "lant_r"]
    prof = [(.09, .30)] + [(.24 * math.sin(math.pi * (.14 + .72 * i / 12)) + .03, .26 - .52 * i / 12) for i in range(13)] + [(.09, -.30)]
    link("chochin", lathe("chochin_" + mat.name, prof, 14, mat, .06), pos, scale=(scale,) * 3)
    for dz in (.32, -.32):
        link("chochin_cap", lathe("chochin_cap", [(.11, -.04), (.12, 0), (.11, .04)], 12, M["wood"]),
             Vector(pos) + Vector((0, 0, dz * scale)), scale=(scale,) * 3)

def bicycle(M4, local):
    if "bike_wheel" not in CACHE:
        circ = [Vector((.33 * math.cos(a), 0, .33 * math.sin(a))) for a in np.linspace(0, 2 * math.pi, 25)]
        CACHE["bike_wheel"] = tube("bike_wheel", circ, [.028] * 25, M["rubber"], 6)
        bm = bmesh.new()
        R, F, BB, S, H = (Vector(p) for p in ((-.52, 0, .34), (.52, 0, .34), (-.05, 0, .30), (-.2, 0, .78), (.34, 0, .80)))
        for a, b in ((R, BB), (R, S), (BB, S), (BB, H), (S, H), (H, F), (H, Vector((.30, 0, .98))),
                     (Vector((.30, -.22, .98)), Vector((.30, .22, .98))), (S, Vector((-.23, 0, .88))),
                     (Vector((-.33, 0, .89)), Vector((-.13, 0, .89)))):
            tube_add(bm, [a, b], [.018, .018], 6)
        for c in (R, F):
            for k in range(6):
                a = k * math.pi / 6; d = Vector((math.cos(a), 0, math.sin(a))) * .31
                tube_add(bm, [c - d, c + d], [.004, .004], 4)
        CACHE["bike_frame"] = finish(bm, "bike_frame", M["chrome"], 1.0, True)
    place(M4, "bike_frame", CACHE["bike_frame"], local)
    for x in (-.52, .52):
        place(M4, "bike_wheel", CACHE["bike_wheel"], Vector(local) + Vector((x, 0, .34)))

def plant(M4, local, bamboo):
    local = Vector(local)
    place(M4, "pot", lathe("pot", [(.16, 0), (.24, .08), (.26, .34), (.29, .38)], 14, M["pot"]), local)
    if "leafclump" not in CACHE:
        bm = bmesh.new()
        for _ in range(90):
            c = Vector((random.gauss(0, .13), random.gauss(0, .13), random.gauss(0, .09)))
            a = Vector((random.uniform(-1, 1), random.uniform(-1, 1), random.uniform(-.6, .6))).normalized()
            b = a.orthogonal().normalized()
            bm.faces.new([bm.verts.new(c + v) for v in (a * .11, b * .022, -a * .11, -b * .022)])
        CACHE["leafclump"] = finish(bm, "leafclump", M["leaf"], 1.0)
    if bamboo:
        for k in range(4):
            off = Vector((random.uniform(-.12, .12), random.uniform(-.1, .1), 0)); h = random.uniform(1.2, 2.0)
            place(M4, "bamboo_cane", lathe("cane", [(.025, 0), (.022, .48), (.03, .5), (.02, .52), (.018, 1.0)], 7, M["leaf"]),
                  local + off + Vector((0, 0, .3)), scale=(1, 1, h))
            place(M4, "leaves", CACHE["leafclump"], local + off + Vector((0, 0, .3 + h)))
    else:
        place(M4, "bonsai_trunk", CACHE.setdefault("bonsai", tube("bonsai", [(0, 0, 0), (.1, 0, .18), (-.06, .02, .33), (.08, 0, .46)],
              [.07, .05, .035, .02], M["bark"])), local + Vector((0, 0, .34)))
        for p in ((.1, 0, .82), (-.2, 0, .68), (.26, 0, .6)):
            place(M4, "leaves", CACHE["leafclump"], local + Vector(p), scale=(.9, .9, .55))

def machiya(M4, w, shop, lot_no):
    """M4: titik tengah fasad di tanah; +Y lokal menghadap jalan."""
    D = 6.0
    wall = M["plaster"] if lot_no % 3 else M["wood2"]
    def box(dims, mat, pos, bev=.035, rot=(0, 0, 0)):
        place(M4, "house_part", bbox_mesh(dims, mat, bev), pos, rot)
    base_h = M4.translation.z + .3                                            # pondasi sampai tanah
    place(M4, "foundation", bbox_mesh((w + .1, D + .1, 1.0), M["block"], .06), (0, -D / 2, -base_h / 2), (0, 0, 0), (1, 1, base_h))
    box((w - .1, D - .5, 3.0), M["wood"], (0, -D / 2 - .25, 1.5), .08)
    box((w - .3, D - .8, 2.2), wall, (0, -D / 2 - .4, 4.15), .08)
    for x in (-w / 2 + .1, w / 2 - .1):
        box((.2, .24, 5.3), M["wood"], (x, -.1, 2.65))
    for z, y in ((2.62, .02), (3.22, -.28), (5.18, -.28)):
        box((w, .22, .2), M["wood"], (0, y, z))
    # pintu geser shoji
    pane = quad_front("door_pane", 1.05, 2.1, M["shoji"])
    door_n = int((w - .6) // 1.15)
    for i in range(door_n):
        x = (i - (door_n - 1) / 2) * 1.15
        place(M4, "sliding_door", pane, (x, -.18 - .02 * (i % 2), 1.18))
        box((.09, .08, 2.2), M["wood"], (x - .56, -.12, 1.2), .015)
    box((w - .4, .5, .14), M["block"], (0, .02, .1))
    # jendela atas + kisi koshi
    win = quad_front("win_pane", 1.3, 1.1, M["shoji"])
    for x in (-w / 4, w / 4):
        if random.random() < .75:
            place(M4, "window", win, (x, -.39, 4.15))
        else:
            box((1.3, .05, 1.1), M["wood"], (x, -.4, 4.15), .01)
        for k in range(9):
            box((.05, .07, 1.2), M["wood"], (x - .64 + k * .16, -.33, 4.15), .012)
    place(M4, "eave_roof", roof_mesh(w + .3, 2.0, .45), (0, -.15, 2.95), (0, 0, 0), (1, 1, 1))
    place(M4, "main_roof", roof_mesh(w + .5, D + .9, 1.5), (0, -D / 2 - .2, 5.25))
    box((w + .55, .26, .2), M["tile"], (0, -D / 2 - .2, 6.82), .09)
    for x in (-w / 2 - .2, w / 2 + .2):
        box((.3, .34, .34), M["tile"], (x, -D / 2 - .2, 6.94), .12)
    if shop:
        cloth = cloth_mesh(M["noren_r" if lot_no % 2 else "noren_i"])
        for i in range(4):
            place(M4, "noren", cloth, ((i - 1.5) * .6, .2, 2.45))
        box((2.7, .07, .07), M["wood2"], (0, .2, 2.47), .02)
        for x in (-w / 2 + .45, w / 2 - .45):
            chochin(M4 @ Vector((x, .55, 2.05)), 1.0, lot_no % 4 == 0)
        box((1.5, .4, .1), M["wood2"], (-w / 2 + 1.2, .55, .5))              # bangku
        for dx in (-.6, .6):
            box((.1, .3, .45), M["wood"], (-w / 2 + 1.2 + dx, .55, .25), .02)
    if lot_no % 3 == 0:                                                       # vending machine
        x = w / 2 - .6
        box((.95, .7, 1.9), M["vbody"], (x, .42, 1.03), .09)
        place(M4, "vending_front", quad_front("vend_q", .82, 1.7, M["vend"]), (x, .775, 1.05), (0, 0, 0))
    elif lot_no % 3 == 1:
        bicycle(M4, (w / 2 - 1.2, .75, .1))
    else:                                                                     # rak payung
        x = w / 2 - .8
        for z in (.15, .6):
            box((.7, .28, .05), M["iron"], (x, .4, z), .012)
        for k in range(4):
            u = x - .24 + k * .16
            place(M4, "umbrella", lathe("umbrella", [(.008, 0), (.018, .12), (.065, .62), (.012, .8), (.012, .94)], 9, M["noren_i"]),
                  (u, .4, .12), (random.uniform(-.1, .1), random.uniform(-.1, .1), 0))
    for x in (-w / 2 + .35, -w / 2 + .95):
        if random.random() < .7:
            plant(M4, (x, .95 if shop else .5, .08), random.random() < .5)

placed = []   # (x, y, radius)
SHRINE = Vector((105, 171))

def free(cx, cy, w, fx, fy, nx, ny):
    """cek footprint w x 6 m terhadap jalan, kanal, kuil, bangunan lain."""
    for u in (-.5, 0, .5):
        for v in (0, .5, 1.0):
            x = cx + fx * u * w - nx * v * 6; y = cy + fy * u * w - ny * v * 6
            if road_dist(x, y) < HALF + 2.0: return False
            if BRIDGE_X[0] - 2 < x < BRIDGE_X[1] + 2 and y < 28: return False
            if abs(x - SHRINE.x) < 17 and abs(y - SHRINE.y) < 16: return False
    bx, by = cx - nx * 3, cy - ny * 3
    return all(math.hypot(bx - px, by - py) > (w + pw) * .46 for px, py, pw in placed)

lot_no = 0
for side in (1, -1):
    s = 2.0
    while s < LENGTH - 2:
        w = random.choice((5.5, 6.5, 7.5)); k = idx(s + w / 2)
        nrm = -LEFT[k] * side                      # normal fasad -> jalan
        p = at(k, side * (HALF + 3.0))
        ax = Vector((nrm.y, -nrm.x, 0))            # sumbu X lokal
        if free(p.x, p.y, w, ax.x, ax.y, nrm.x, nrm.y):
            M4 = Matrix.Translation((p.x, p.y, C[k].z)) @ Matrix.Rotation(math.atan2(nrm.y, nrm.x) - math.pi / 2, 4, "Z")
            machiya(M4, w, lot_no % 4 != 2, lot_no)
            placed.append((p.x - nrm.x * 3, p.y - nrm.y * 3, w)); lot_no += 1
            s += w + random.uniform(.25, .7)
        else:
            s += 1.5

# ---------------------------------------------------------------- lampion melintang
for s in [x for x in range(12, int(LENGTH), 24) if not 14 <= x <= 28]:
    k = idx(s)
    span = HALF + 2.2
    pts = [at(k, o, 5.6 - .55 * (1 - (o / span) ** 2)) for o in np.linspace(-span, span, 13)]
    link("cable", tube("cable", pts, [.018] * 13, M["rubber"], 5))
    for j in (2, 4, 6, 8, 10):
        p = pts[j] - Vector((0, 0, .42))
        chochin(p, .95, j % 4 == 0)
    LANTERNS.append(pts[6] - Vector((0, 0, .6)))
    for o in (-span, span):
        link("pole", bbox_mesh((.18, .18, 5.9), M["wood"], .05), at(k, o, 2.95), (0, 0, yaw(k)))

# ---------------------------------------------------------------- torii
def torii(i, span, h):
    M4 = Matrix.Translation(C[i]) @ Matrix.Rotation(yaw(i) - math.pi / 2, 4, "Z")   # X lokal = melintang
    col = lathe(f"torii_col_{h}", [(.48, 0), (.46, .2), (.38, h * .6), (.34, h)], 24, M["vermil"])
    for sx in (-1, 1):
        place(M4, "torii_column", col, (sx * span, 0, 0), (0, -sx * .025, 0))
        place(M4, "torii_base", lathe("torii_base", [(.68, 0), (.66, .35), (.52, .48)], 20, M["rubber"]), (sx * span, 0, 0))
    place(M4, "torii_nuki", bbox_mesh((span * 2 + 1.6, .38, .45), M["vermil"], .08), (0, 0, h - 1.15))
    place(M4, "torii_plaque", bbox_mesh((.9, .2, .85), M["wood"], .06), (0, 0, h - .5))
    for dz, th, extra, mat in ((.15, .42, 2.0, M["vermil"]), (.55, .30, 2.7, M["rubber"])):   # shimaki + kasagi
        hw = span + extra / 2
        sec = [(-.34, -th / 2), (.34, -th / 2), (.34, th / 2), (-.34, th / 2), (-.34, -th / 2)]
        rows = [[(x, y, h + dz + .55 * abs(x / hw) ** 3 + z) for y, z in sec]
                for x in np.linspace(-hw, hw, 29)]
        uvs = [[(r[0][0] / 2, j / 4) for j in range(5)] for r in rows]
        me = grid_mesh("kasagi", rows, uvs, mat, False)
        place(M4, "torii_kasagi", me, (0, 0, 0))
    for sx in (-.55, .55):
        chochin(M4 @ Vector((sx * span, 0, h - 2.1)), 1.5)
    LANTERNS.append(M4 @ Vector((0, 0, h - 2.0)))

FINISH_S = 21.0
torii(idx(FINISH_S), 5.3, 6.4)
torii(idx(355), 5.3, 5.8)
for r in range(2):                                  # garis start/finish kotak-kotak
    for c in range(16):
        if (r + c) % 2 == 0:
            k = idx(FINISH_S)
            link("finish_tile", bbox_mesh((.5, .5, .012), M["plaster"], .003),
                 at(k, -3.75 + c * .5, .065) + T[k] * (r * .5 - .25), (0, 0, yaw(k)))

# ---------------------------------------------------------------- kuil, tangga, toro
Z_SH = 8.0
def sb(dims, mat, pos, bev=.06): link("shrine_part", bbox_mesh(dims, mat, bev), pos)
sb((28, 22, Z_SH + .6), M["block"], (105, 172, (Z_SH + .6) / 2 - .4), .2)
for i in range(6):
    sb((12, .6, .22), M["block"], (105, 161.2 + i * .55, Z_SH + .25 + i * .2))
base = Z_SH + 1.4
sb((14, 9, .5), M["wood2"], (105, 173, base))
for x in (-6, -2, 2, 6):
    for y in (169.5, 176.5):
        sb((.45, .45, 4), M["vermil"], (105 + x, y, base + 2.2))
sb((11, 5.5, 3.6), M["plaster"], (105, 174, base + 2.0))
for x in (-3, 0, 3):
    link("shrine_door", quad_front("shrine_door", 2.2, 2.8, M["shoji"]), (105 + x, 171.2, base + 1.7), (0, 0, math.pi))
link("shrine_roof", roof_mesh(17, 13, 3.6), (105, 173, base + 4.1))
sb((17.2, .5, .4), M["tile"], (105, 173, base + 7.85), .16)
for x in (96, 100, 110, 114):
    for dims, mat, dz in (((.7, .7, .3), "block", .15), ((.3, .3, 1.1), "block", .8), ((.75, .75, .18), "block", 1.45),
                          ((.45, .45, .45), "shoji", 1.77), ((.9, .9, .22), "tile", 2.1)):
        sb(dims, M[mat], (x, 162.5, Z_SH + .2 + dz), .08)
LANTERNS.append(Vector((105, 163, Z_SH + 3)))

# ---------------------------------------------------------------- sakura + kelopak
def petal_cluster(mat):
    key = "cluster_" + mat.name
    if key not in CACHE:
        bm = bmesh.new()
        for _ in range(80):
            d = Vector((random.gauss(0, 1), random.gauss(0, 1), random.gauss(0, 1))).normalized()
            c = d * random.random() ** .4 * .65
            a = d.orthogonal().normalized() * .085; b = d.cross(a) * .75
            bm.faces.new([bm.verts.new(c + v) for v in (a, b * .9 + a * .2, -a * .7, -b + a * .2)])
        CACHE[key] = finish(bm, key, mat, 1.0)
    return CACHE[key]

def sakura_variant(v):
    bm = bmesh.new(); tips = []
    def branch(p, d, length, r, depth):
        mid = p + d * length * .5 + Vector((random.uniform(-.3, .3), random.uniform(-.3, .3), .1))
        end = p + d * length + Vector((random.uniform(-.3, .3), random.uniform(-.3, .3), 0))
        tube_add(bm, [p, mid, end], [r, r * .8, r * .6], 9 if depth == 0 else 6)
        if depth >= 2:
            tips.extend([mid, end, end + Vector((random.uniform(-.6, .6), random.uniform(-.6, .6), random.uniform(-.2, .5)))]); return
        for k in range(3):
            a = k * 2.1 + random.uniform(-.6, .6)
            nd = (d * .4 + Vector((math.cos(a), math.sin(a), random.uniform(.05, .7)))).normalized()
            branch(end, nd, length * random.uniform(.65, .9), r * .55, depth + 1)
    branch(Vector((0, 0, 0)), Vector((.12, .05, 1)).normalized(), 2.4, .28, 0)
    return finish(bm, f"sakura_trunk_{v}", M["bark"], 1.0, True), tips

VARS = [sakura_variant(v) for v in range(3)]
trees, tries = [], 0
cands = [(k, side) for k in range(0, N, 4) for side in (1, -1)]
random.shuffle(cands)
for k, side in cands + [(idx(360), 1)]:
    if len(trees) >= 20: break
    p = at(k, side * (HALF + random.uniform(3.0, 5.0)))
    if road_dist(p.x, p.y) < HALF + 2.6: continue
    if BRIDGE_X[0] - 1 < p.x < BRIDGE_X[1] + 1 and p.y < 28: continue
    if any(math.hypot(p.x - a, p.y - b) < w * .6 + .6 for a, b, w in placed): continue
    if any(math.hypot(p.x - t.x, p.y - t.y) < 9 for t in trees): continue
    if abs(p.x - SHRINE.x) < 15 and abs(p.y - SHRINE.y) < 12: continue
    trees.append(p)
trees += [Vector((94, 166, Z_SH + .2)), Vector((117, 167, Z_SH + .2)), Vector((50, 9, 0)), Vector((70, -9, 0))]
for n_, p in enumerate(trees):
    trunk, tips = VARS[n_ % 3]; a = random.uniform(0, 6.28); sc = random.uniform(.85, 1.1)
    link("sakura_trunk", trunk, p, (0, 0, a), (sc,) * 3)
    if p.z > .3: link("tree_mound", bbox_mesh((1.4, 1.4, 1.0), M["block"], .2), (p.x, p.y, p.z / 2 - .3), scale=(1, 1, p.z + .3))
    R = Matrix.Rotation(a, 3, "Z")
    for t in tips:
        q = p + R @ (t * sc)
        link("sakura_blossom", petal_cluster(M["petal" if random.random() < .65 else "petal2"]), q,
             (random.random() * 6, random.random() * 6, random.random() * 6), (random.uniform(.8, 1.35),) * 3)

def fallen_patch():
    bm = bmesh.new()
    for _ in range(45):
        c = Vector((random.gauss(0, .5), random.gauss(0, .22), random.uniform(0, .004)))
        a = random.uniform(0, 6.28)
        u = Vector((math.cos(a), math.sin(a), 0)) * .045; w = Vector((-u.y, u.x, 0)) * .7
        bm.faces.new([bm.verts.new(c + v) for v in (u, w, -u, -w)])
    return finish(bm, "fallen_petals", M["petal"], 1.0)

patch = fallen_patch()
for k in range(0, N, 2):
    for side in (1, -1):
        near = any((C[k] - t).xy.length < 12 for t in trees)
        if not over_canal(k) and random.random() < (.8 if near else .1):
            off = side * random.uniform(2.9, 3.8)
            z = .07 + .06 * math.sin(math.pi * (off + HALF) / (2 * HALF))
            link("petal_scatter", patch, at(k, off, z), (0, 0, yaw(k)))

# ---------------------------------------------------------------- export GLB
# satu induk bersama: syarat exporter agar mesh berulang jadi EXT_mesh_gpu_instancing
ROOT = bpy.data.objects.new("KyotoTrack", None); SCENE.collection.objects.link(ROOT)
for o in list(SCENE.collection.objects):
    if o is not ROOT: o.parent = ROOT
glb = os.path.join(OUT, "kyoto_track.glb")
bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", export_yup=True, export_apply=False,
                          export_gpu_instances=True, export_image_format="AUTO", export_tangents=False)

# ---------------------------------------------------------------- config JSON
def j(v): return [round(v.x, 3), round(v.z, 3), round(-v.y, 3)]       # Blender -> three.js

def gate(name, s):
    i = idx(s)
    return {"id": name, "s": round(s, 1), "position": j(C[i]), "forward": j(T[i]),
            "width": HALF * 2, "height": 5.0, "depth": 2.0}

sp = idx(12)
zones = []
for surf in ("asphalt", "cobble", "bridge"):
    for r in runs(lambda k: surface(k) == surf):
        zones.append({"surface": surf, "sStart": round(r[0] * DS, 1), "sEnd": round(r[-1] * DS, 1)})

config = {
    "meta": {"name": "Kyoto Old Town & Shrine Touge", "units": "meter", "upAxis": "Y",
             "lapLength": round(LENGTH, 1), "roadWidth": HALF * 2, "model": "kyoto_track.glb"},
    "spawnPoint": {"position": j(at(sp, -1.8, .5)), "forward": j(T[sp]),
                   "yaw": round(math.atan2(T[sp].x, -T[sp].y), 4), "yawConvention": "rotation.y, depan mobil = +Z"},
    "startGrid": [j(at(idx(16 - r * 3), (1.8 if r % 2 else -1.8), .5)) for r in range(6)],
    "finishLine": gate("finish", FINISH_S),
    "checkpoints": [gate(f"CP{n + 1}", s) for n, s in enumerate((100, 190, 280, 370, 460, 545))],
    "road": {
        "surfaces": {
            "asphalt": {"material": "asphalt_wet", "roughness": .42, "wetRoughness": .045, "metalness": 0.0,
                        "gripMultiplier": .85, "anisotropy": 16},
            "cobble": {"material": "cobble_damp", "roughness": .55, "metalness": 0.0, "gripMultiplier": .72, "anisotropy": 16},
            "bridge": {"material": "bridge_stone_slick", "roughness": .2, "metalness": 0.0, "gripMultiplier": .55, "anisotropy": 16},
        },
        "zones": sorted(zones, key=lambda z: z["sStart"]),
        "brakingZones": [{"name": "bridge_braking", "sStart": 40, "sEnd": 58, "gripMultiplier": .55}],
        "centerline": [j(C[i]) for i in range(0, N, 3)],
    },
    "rendering": {
        "toneMapping": "ACESFilmic", "exposure": 1.1, "shadowMap": "PCFSoft", "shadowMapSize": 2048,
        "environmentIntensity": .55,
        "fog": {"type": "FogExp2", "color": "#0b1530", "density": .011},
        "hemisphere": {"sky": "#3a558c", "ground": "#1a1410", "intensity": .9},
        "moon": {"color": "#9db8ff", "intensity": 1.1, "direction": [-.4, .8, .45]},
        "lanternLight": {"color": "#ff7a30", "intensity": 28, "distance": 18, "decay": 2, "maxActive": 12},
        "bloom": {"strength": .42, "radius": .35, "threshold": .92},
        "ssr": {"opacity": .5, "maxDistance": 18, "thickness": .6, "blur": True},
        "ssao": {"type": "GTAO", "radius": .5, "intensity": 1.0},
    },
    "lanternLights": [j(p) for p in LANTERNS],
}
with open(os.path.join(OUT, "kyoto_track_config.json"), "w") as f:
    json.dump(config, f, indent=1)

tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in SCENE.collection.objects if o.type == "MESH")
print(f"OK lap={LENGTH:.0f}m buildings={lot_no} trees={len(trees)} objects={len(SCENE.collection.objects)} "
      f"meshes={len(bpy.data.meshes)} tris={tris} glb={os.path.getsize(glb) / 1e6:.1f}MB")

# pratinjau opsional: --preview
if "--preview" in ARGV:
    w = bpy.data.worlds.new("w"); SCENE.world = w; w.use_nodes = True
    bg = w.node_tree.nodes["Background"]; bg.inputs[0].default_value = (.03, .06, .16, 1); bg.inputs[1].default_value = 1.6
    sun = bpy.data.lights.new("moon", "SUN"); sun.energy = 1.2; sun.color = (.6, .72, 1)
    link("moon", sun, rot=(.7, -.4, 0))
    for p in LANTERNS:
        l = bpy.data.lights.new("l", "POINT"); l.energy = 260; l.color = (1, .45, .18); link("l", l, p)
    cam = bpy.data.cameras.new("cam"); cam.lens = 24; co = link("cam", cam); SCENE.camera = co
    SCENE.render.engine = "CYCLES"; SCENE.cycles.samples = 24; SCENE.cycles.use_denoising = True
    SCENE.render.resolution_x, SCENE.render.resolution_y = 960, 540
    SCENE.view_settings.view_transform = "AgX"; SCENE.view_settings.exposure = .4
    for name, pos, look in (("start", at(idx(3), -1, 2.2), at(idx(30), 0, 2.5)),
                            ("bridge", at(idx(36), 1, 2.4), at(idx(65), 0, 1.0)),
                            ("aerial", Vector((-30, -40, 95)), Vector((80, 80, 0)))):
        co.location = pos; co.rotation_euler = (look - pos).to_track_quat("-Z", "Y").to_euler()
        SCENE.render.filepath = os.path.join(OUT, f"preview_{name}.png")
        bpy.ops.render.render(write_still=True)
