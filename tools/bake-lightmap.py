#!/usr/bin/env python3
"""Bake the arena lightmap with Blender Cycles (Blender as a Python module, `pip install bpy`).

    python3 -m http.server 8123                     # from the repo root
    node tools/playtest.mjs --scenario lmexport --dump /tmp/lm/scene.json
    python -I tools/bake-lightmap.py --scene /tmp/lm/scene.json \
        --hdr /path/to/qwantani_dusk_2_puresky_4k.hdr --out assets [--samples 256]

The scene dump holds the arena exactly as the game builds it, including the
lightmap UVs (uv1) laid out by js/world/lightmap.js and their hash.
What is baked: Cycles DIFFUSE pass, direct + indirect, without surface colour,
i.e. the light arriving at every texel / pi. In the game: diffuse = albedo x value.
  * sky: the same dusk HDRI the player sees (same rotation and exposure)
  * the yard lamps (point / spot) with physical inverse-square falloff; their power
    is matched to the old hand-tuned falloff at 40 % of each lamp's range
  * light emitted by the glowing strips and fixtures, and all bounce light
Floor paint decals are baked separately (lifted 2 cm, invisible to rays).
Output: <out>/lightmap/arena.jpg, encoded per channel as (L / (1 + L))^(1/2.2) with
L = value / scale, plus a `lightmap` entry in <out>/manifest.json.
"""
import argparse, base64, json, math, os, sys, time
import numpy as np
from PIL import Image
import bpy
import mathutils

SCALE = 0.5          # encoding: L = value / SCALE
LAMP_REF = 0.4       # match the old falloff at this fraction of each lamp's range
PAINT_LIFT = 0.02    # metres


def arr(s, dt=np.float32):
    return np.frombuffer(base64.b64decode(s), dt)


def to_blender(v):  # three.js (y up) -> Blender (z up)
    v = v.reshape(-1, 3)
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def read_hdr(path):
    d = open(path, 'rb').read()
    end = d.index(b'\n\n') + 2
    le = d.index(b'\n', end)
    dims = d[end:le].split()
    H, W = int(dims[1]), int(dims[3])
    pos = le + 1
    img = np.zeros((H, W, 4), np.uint8)
    for y in range(H):
        pos += 4
        for c in range(4):
            x = 0
            while x < W:
                n = d[pos]; pos += 1
                if n > 128:
                    n -= 128; img[y, x:x + n, c] = d[pos]; pos += 1
                else:
                    img[y, x:x + n, c] = np.frombuffer(d[pos:pos + n], np.uint8); pos += n
                x += n
    e = img[..., 3].astype(np.int32)
    scale = np.where(e > 0, np.ldexp(1.0, e - 136), 0.0)
    return img[..., :3].astype(np.float32) * scale[..., None]


def srgb_to_lin(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def sky_image(hdr_path, sky, sky_scale):
    """The sky exactly as js/world/arena.js makePhotoSky draws it, as an equirect in
    the game's own (u, v) convention; the world shader below maps directions to it."""
    hdr = read_hdr(hdr_path)
    H, W = hdr.shape[:2]
    hdr = hdr.reshape(H // 2, 2, W // 2, 2, 3).mean((1, 3))  # 2x box downsample
    H, W = hdr.shape[:2]
    el = (0.5 - (np.arange(H) + 0.5) / H) * math.pi          # row 0 = zenith
    below = math.radians(sky['below_deg'])
    src = np.clip(np.round((0.5 - np.maximum(el, -below) / math.pi) * H - 0.5).astype(int), 0, H - 1)
    img = hdr[src]                                            # the game clamps below -12 deg
    y = np.sin(el)
    t = np.clip(-y / 0.2, 0, 1); t = t * t * (3 - 2 * t)
    img = img * (sky_scale * (1 - 0.5 * t))[:, None, None]
    return img, el


def lamp_power(L):
    d = LAMP_REF * L['range']
    fall = (1 - LAMP_REF ** 2) ** 2 / (1 + d * d * L.get('k', 0.08))
    return L['intensity'] * fall * 4 * math.pi ** 2 * d * d  # Blender: E/pi = P / (4 pi^2 d^2)


def build_mesh(name, parts, lift=0.0):
    """parts: list of (dump, material_index). One Blender mesh, vertex colours, uv 'lm'."""
    P, N, C, U, I, M = [], [], [], [], [], []
    base = 0
    for g, mi in parts:
        p = arr(g['position']).reshape(-1, 3); n = arr(g['normal']).reshape(-1, 3)
        P.append(p + n * lift); N.append(n)
        C.append(arr(g['color']).reshape(-1, 3))
        U.append(arr(g['uv1']).reshape(-1, 2) if 'uv1' in g else np.zeros((len(p), 2), np.float32))
        idx = arr(g['index'], np.uint32).astype(np.int64)
        I.append(idx + base); M.append(np.full(len(idx) // 3, mi, np.int32))
        base += len(p)
    P = to_blender(np.concatenate(P)); N = to_blender(np.concatenate(N))
    C = np.concatenate(C); U = np.concatenate(U); I = np.concatenate(I); M = np.concatenate(M)
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(P)); me.vertices.foreach_set('co', P.astype(np.float32).ravel())
    me.loops.add(len(I)); me.loops.foreach_set('vertex_index', I.astype(np.int32))
    nt = len(I) // 3
    me.polygons.add(nt); me.polygons.foreach_set('loop_start', np.arange(0, len(I), 3, dtype=np.int32))
    me.polygons.foreach_set('material_index', M)
    me.update()
    uvl = me.uv_layers.new(name='lm')
    uvl.data.foreach_set('uv', U[I].astype(np.float32).ravel())
    ca = me.color_attributes.new('col', 'FLOAT_COLOR', 'POINT')
    ca.data.foreach_set('color', np.concatenate([C, np.ones((len(C), 1), np.float32)], 1).ravel())
    me.shade_smooth()
    me.normals_split_custom_set_from_vertices(N.tolist())
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def diffuse_mat(name, rgb, target=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfDiffuse')
    attr = nt.nodes.new('ShaderNodeVertexColor'); attr.layer_name = 'col'
    mul = nt.nodes.new('ShaderNodeVectorMath'); mul.operation = 'MULTIPLY'
    mul.inputs[1].default_value = tuple(float(x) for x in rgb)
    nt.links.new(attr.outputs['Color'], mul.inputs[0])
    nt.links.new(mul.outputs[0], bsdf.inputs['Color'])
    nt.links.new(bsdf.outputs[0], out.inputs['Surface'])
    if target is not None:
        tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = target
        tex.select = True; nt.nodes.active = tex
    return m


def emission_mat(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission'); em.inputs['Strength'].default_value = 1.0
    attr = nt.nodes.new('ShaderNodeVertexColor'); attr.layer_name = 'col'
    nt.links.new(attr.outputs['Color'], em.inputs['Color'])
    nt.links.new(em.outputs[0], out.inputs['Surface'])
    return m


def world_sky(img, u_rot):
    """Background = game sky. Direction (Blender) -> three.js -> the game's u, v."""
    H, W = img.shape[:2]
    bim = bpy.data.images.new('sky', W, H, float_buffer=True, alpha=False)
    bim.colorspace_settings.name = 'Linear Rec.709'  # before writing: changing it reloads (blanks) the image
    px = np.concatenate([img[::-1], np.ones((H, W, 1), np.float32)], 2)  # Blender rows are bottom-up
    bim.pixels.foreach_set(px.astype(np.float32).ravel())
    bim.pack()
    w = bpy.data.worlds.new('sky'); bpy.context.scene.world = w; w.use_nodes = True
    nt = w.node_tree; nt.nodes.clear()
    L = nt.links.new
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ'); L(tc.outputs['Generated'], sep.inputs[0])
    # three: x = bx, y = bz, z = -by ; u = atan2(z, x) / 2pi + 0.5 + rot ; v = 0.5 + asin(y) / pi
    negy = nt.nodes.new('ShaderNodeMath'); negy.operation = 'MULTIPLY'; negy.inputs[1].default_value = -1
    L(sep.outputs['Y'], negy.inputs[0])
    at = nt.nodes.new('ShaderNodeMath'); at.operation = 'ARCTAN2'
    L(negy.outputs[0], at.inputs[0]); L(sep.outputs['X'], at.inputs[1])
    u = nt.nodes.new('ShaderNodeMath'); u.operation = 'MULTIPLY_ADD'
    u.inputs[1].default_value = 1 / (2 * math.pi); u.inputs[2].default_value = 0.5 + u_rot
    L(at.outputs[0], u.inputs[0])
    cl = nt.nodes.new('ShaderNodeMath'); cl.operation = 'MINIMUM'; cl.inputs[1].default_value = 1.0
    L(sep.outputs['Z'], cl.inputs[0])
    cl2 = nt.nodes.new('ShaderNodeMath'); cl2.operation = 'MAXIMUM'; cl2.inputs[1].default_value = -1.0
    L(cl.outputs[0], cl2.inputs[0])
    asn = nt.nodes.new('ShaderNodeMath'); asn.operation = 'ARCSINE'; L(cl2.outputs[0], asn.inputs[0])
    v = nt.nodes.new('ShaderNodeMath'); v.operation = 'MULTIPLY_ADD'
    v.inputs[1].default_value = 1 / math.pi; v.inputs[2].default_value = 0.5
    L(asn.outputs[0], v.inputs[0])
    comb = nt.nodes.new('ShaderNodeCombineXYZ'); L(u.outputs[0], comb.inputs['X']); L(v.outputs[0], comb.inputs['Y'])
    tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = bim; tex.extension = 'REPEAT'; tex.interpolation = 'Linear'
    L(comb.outputs[0], tex.inputs['Vector'])
    bg = nt.nodes.new('ShaderNodeBackground'); L(tex.outputs['Color'], bg.inputs['Color'])
    out = nt.nodes.new('ShaderNodeOutputWorld'); L(bg.outputs[0], out.inputs['Surface'])


def add_lamp(i, L, gain):
    spot = 'dir' in L
    ld = bpy.data.lights.new(f'lamp{i}', 'SPOT' if spot else 'POINT')
    ld.energy = lamp_power(L) * gain
    ld.color = (L['r'], L['g'], L['b'])
    soft = bool(L.get('noShadow'))
    ld.shadow_soft_size = 0.3 if soft else 0.12
    if hasattr(ld, 'use_soft_falloff'):
        ld.use_soft_falloff = soft  # the low strip lights sit 35 cm above the floor
    if soft:
        if hasattr(ld, 'use_shadow'): ld.use_shadow = False
        if hasattr(ld, 'cycles') and hasattr(ld.cycles, 'cast_shadow'): ld.cycles.cast_shadow = False
    if spot:
        co, ci = L['cosOuter'], L['cosInner']
        ld.spot_size = min(math.pi, 2 * math.acos(max(-1.0, min(1.0, co))))
        ld.spot_blend = max(0.0, min(1.0, (ci - co) / max(1e-4, 1 - co)))
    ob = bpy.data.objects.new(f'lamp{i}', ld)
    ob.location = (L['x'], -L['z'], L['y'])
    if spot:
        d = L['dir']
        ob.rotation_euler = mathutils.Vector((d[0], -d[2], d[1])).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(ob)
    return ld.energy


def moon_light(strength):
    """The game's key light (scene.js: DirectionalLight 0xa9bcff, intensity 1, from SUN_DIR).
    Blender sun strength = irradiance, three directional colour x intensity = irradiance."""
    if strength <= 0:
        return
    ld = bpy.data.lights.new('moon', 'SUN')
    ld.energy = strength
    ld.color = (0.3968, 0.5029, 1.0)  # 0xa9bcff in linear sRGB
    ld.angle = math.radians(1.5)
    ob = bpy.data.objects.new('moon', ld)
    d = (-0.42, 0.78, -0.46)  # SUN_DIR (three), direction towards the light
    ob.rotation_euler = mathutils.Vector((-d[0], d[2], -d[1])).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(ob)


def bake(objs, img, W, H):
    px = np.zeros((H, W, 4), np.float32)
    img.pixels.foreach_set(px.ravel())
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=0, use_clear=False,
                        target='IMAGE_TEXTURES')
    img.pixels.foreach_get(px.ravel())
    return px  # bottom-up rows; alpha = 1 where a texel was baked


def blur_masked(rgb, mask, sigma):
    """Normalised Gaussian blur over baked texels only. Charts are >= 4 texels apart,
    so a radius-3 kernel never mixes two charts."""
    r = 3
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2); k /= k.sum()
    def sep(a):
        out = np.zeros_like(a)
        for i, w in enumerate(k):
            out += w * np.roll(a, i - r, 0)
        a2 = out; out = np.zeros_like(a)
        for i, w in enumerate(k):
            out += w * np.roll(a2, i - r, 1)
        return out
    m = mask[..., None].astype(np.float32)
    num = sep(rgb * m); den = sep(m)
    return np.where(m > 0, num / np.maximum(den, 1e-6), rgb)


def dilate(rgb, mask, n):
    rgb = rgb.copy(); mask = mask.copy()
    for _ in range(n):
        acc = np.zeros_like(rgb); cnt = np.zeros(mask.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            m = np.roll(np.roll(mask, dy, 0), dx, 1)
            acc += np.roll(np.roll(rgb, dy, 0), dx, 1) * m[..., None]; cnt += m
        new = (~mask) & (cnt > 0)
        rgb[new] = acc[new] / cnt[new][:, None]
        mask = mask | new
    return rgb


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--scene', required=True)
    ap.add_argument('--hdr', required=True)
    ap.add_argument('--out', default='assets')
    ap.add_argument('--samples', type=int, default=256)
    ap.add_argument('--blur', type=float, default=0.8, help='denoise sigma in texels (0 = off)')
    ap.add_argument('--lamp-gain', type=float, default=1.0)
    ap.add_argument('--sky-gain', type=float, default=1.0)
    ap.add_argument('--moon', type=float, default=1.0, help='strength of the moon (the game key light) in the bake')
    ap.add_argument('--no-lamps', action='store_true', help='calibration: sky + moon only')
    ap.add_argument('--no-sky', action='store_true', help='calibration: lamps + glow only')
    ap.add_argument('--no-write', action='store_true', help='calibration: do not touch the assets')
    ap.add_argument('--raw', help='also save the float result (.npy) here')
    a = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])

    S = json.load(open(a.scene))
    man_path = os.path.join(a.out, 'manifest.json')
    manifest = json.load(open(man_path))
    lay = S['layout']; W, H = lay['width'], lay['height']
    print('layout', lay, flush=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = a.samples
    sc.cycles.use_denoising = False
    sc.cycles.max_bounces = 6; sc.cycles.diffuse_bounces = 4
    sc.cycles.glossy_bounces = 0; sc.cycles.transmission_bounces = 0
    sc.cycles.volume_bounces = 0; sc.cycles.transparent_max_bounces = 2
    sc.cycles.caustics_reflective = False; sc.cycles.caustics_refractive = False
    sc.cycles.sample_clamp_indirect = 8.0
    sc.cycles.seed = 1

    # sky (same rotation / exposure as the game)
    sky = manifest['sky']
    gx, gz = 0.75, -0.66  # SKY.glowDir (x, z) in arena.js
    glowU = math.atan2(gz, gx) / (2 * math.pi) + 0.5
    sky_scale = 0.06 * a.sky_gain  # SKY_PHOTO.scale
    img, el = sky_image(a.hdr, sky, sky_scale)
    world_sky(img, sky['glow_u'] - glowU)
    # reference: light / pi on an unoccluded upward surface from the sky alone
    lum = img @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    w = (np.sin(np.maximum(el, 0)) * np.cos(el))[:, None] * (math.pi / img.shape[0]) * (2 * math.pi / img.shape[1])
    sky_up = float((lum * w).sum() / math.pi)
    print(f'sky: upward diffuse reference {sky_up:.4f}', flush=True)

    # materials: mean linear albedo of each photo texture x vertex colour, minus metal
    alb = {}
    for slot in ('ground', 'concrete', 'container', 'metal', 'crate'):
        t = srgb_to_lin(np.asarray(Image.open(os.path.join(a.out, 'tex', f'{slot}_albedo.jpg')).convert('RGB'), np.float32) / 255)
        arm = np.asarray(Image.open(os.path.join(a.out, 'tex', f'{slot}_arm.jpg')).convert('RGB'), np.float32).mean((0, 1)) / 255
        g = S['meshes'][slot]['mat']
        metal = g['metalness'] * (arm[2] if g['hasMetalMap'] else 1.0)
        alb[slot] = t.mean((0, 1)) * arm[0] * (1 - metal)
        print(f'  {slot}: diffuse albedo {np.round(alb[slot], 3)} (metal {metal:.2f})', flush=True)

    target = bpy.data.images.new('lm', W, H, float_buffer=True, alpha=True)
    target.colorspace_settings.name = 'Linear Rec.709'
    target_p = bpy.data.images.new('lm_paint', W, H, float_buffer=True, alpha=True)
    target_p.colorspace_settings.name = 'Linear Rec.709'

    slots = ['ground', 'concrete', 'container', 'metal', 'crate']
    main_ob = build_mesh('arena', [(S['meshes'][k], i) for i, k in enumerate(slots)])
    for k in slots:
        main_ob.data.materials.append(diffuse_mat(k, alb[k], target))
    paint_ob = build_mesh('paint', [(S['meshes']['paint'], 0)], lift=PAINT_LIFT)
    paint_ob.data.materials.append(diffuse_mat('paint', (0.5, 0.5, 0.5), target_p))
    for attr in ('visible_camera', 'visible_diffuse', 'visible_glossy', 'visible_transmission', 'visible_volume_scatter', 'visible_shadow'):
        setattr(paint_ob, attr, False)
    glow_ob = build_mesh('glow', [(S['glow'], 0)])
    glow_ob.data.materials.append(emission_mat('glow'))
    far_ob = build_mesh('far', [(S['far'], 0)])
    far_ob.data.materials.append(diffuse_mat('far', (0.03, 0.03, 0.035)))
    if a.no_sky:
        bpy.context.scene.world = None
        a.moon = 0
    else:
        moon_light(a.moon)
    if a.no_lamps:
        glow_ob.hide_render = True
    else:
        total_w = sum(add_lamp(i, L, a.lamp_gain) for i, L in enumerate(S['lamps']))
        print(f'lamps: {len(S["lamps"])}, total {total_w:.0f} W', flush=True)

    t0 = time.time()
    px = bake([main_ob], target, W, H)
    t1 = time.time()
    print(f'bake main {t1 - t0:.0f}s', flush=True)
    pp = bake([paint_ob], target_p, W, H)
    t2 = time.time()
    print(f'bake paint {t2 - t1:.0f}s', flush=True)
    mask = px[..., 3] > 0.5
    pm = pp[..., 3] > 0.5
    rgb = px[..., :3].copy()
    rgb[pm] = pp[..., :3][pm]
    mask |= pm
    print(f'covered texels {mask.mean() * 100:.1f}%', flush=True)
    if a.raw:
        np.save(a.raw, np.concatenate([rgb, mask[..., None]], 2))
    if a.no_write:
        return
    if a.blur > 0:
        rgb = blur_masked(rgb, mask, a.blur)
    rgb = dilate(rgb, mask, 2)

    L = np.maximum(rgb, 0) / SCALE
    enc = (L / (1 + L)) ** (1 / 2.2)
    enc = enc[::-1]  # top-down file rows; the game loads it with flipY
    os.makedirs(os.path.join(a.out, 'lightmap'), exist_ok=True)
    f = os.path.join(a.out, 'lightmap', 'arena.jpg')
    Image.fromarray((np.clip(enc, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f, quality=90, subsampling=0, optimize=True)
    lum_lm = rgb[mask] @ np.array([0.2126, 0.7152, 0.0722])
    manifest['lightmap'] = {
        'file': 'lightmap/arena.jpg', 'hash': lay['hash'], 'width': W, 'height': H,
        'texels_per_m': round(lay['density'], 3), 'scale': SCALE, 'specRef': round(sky_up, 4),
        'samples': a.samples, 'bake_seconds': round(t2 - t0), 'lamp_ref': LAMP_REF,
        'lamp_gain': a.lamp_gain, 'sky_gain': a.sky_gain, 'moon': a.moon, 'bytes': os.path.getsize(f),
        'engine': f'Blender {bpy.app.version_string} Cycles',
    }
    with open(man_path, 'w') as fo:
        json.dump(manifest, fo, indent=1, ensure_ascii=False)
    print(f'wrote {f} {os.path.getsize(f) // 1024} KB; light/pi median {np.median(lum_lm):.3f}, p99 {np.percentile(lum_lm, 99):.2f}', flush=True)


if __name__ == '__main__':
    main()
