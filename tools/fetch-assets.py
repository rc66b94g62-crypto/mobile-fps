#!/usr/bin/env python3
"""Download CC0 assets from Poly Haven and prepare them for mobile WebGL.

    python3 -I tools/fetch-assets.py --raw /path/to/download-cache --out assets

Textures (1k Diffuse / normal (OpenGL) / ARM = AO-Rough-Metal):
  * albedo is calibrated: mean linear reflectance is scaled to a measured
    real-world value (Filament / Unreal material tables), optionally desaturated
    so per-object paint colours can be applied by vertex colour
  * ARM is reduced to 512 px (low-frequency data), everything saved as JPEG
Sky: the 4k HDR equirect is cropped to the upper hemisphere (+ a strip below the
horizon), divided by SKY_RANGE and stored as an sRGB JPEG; the game multiplies
it back (dusk skies stay well below SKY_RANGE, so nothing clips).
Writes assets/manifest.json with real-world tile sizes, authors and licence.
Requires numpy + Pillow only. All Poly Haven assets are CC0.
"""
import argparse, io, json, os, sys, urllib.request
import numpy as np
from PIL import Image

UA = {'User-Agent': 'ironyard-asset-fetch/1.0'}
API = 'https://api.polyhaven.com'

# slot -> (asset id, target mean linear albedo, desaturation 0..1, why)
MATERIALS = {
    'ground':    ('asphalt_02',        0.11, 0.0, 'aged asphalt 0.10-0.18'),
    'concrete':  ('concrete_wall_008', 0.26, 0.35, 'aged concrete 0.20-0.30 (tinted per wall)'),
    'container': ('container_side',    0.55, 1.0, 'neutral detail; paint colour from vertex colour'),
    'metal':     ('metal_plate_02',    0.45, 0.85, 'neutral detail; paint colour from vertex colour'),
    'crate':     ('wood_planks_grey',  0.50, 0.70, 'neutral detail; paint colour from vertex colour'),
}
SKY = ('qwantani_dusk_2_puresky', '4k')
SKY_RANGE = 8.0       # stored value = linear / SKY_RANGE
SKY_BELOW = 12.0      # degrees kept below the horizon
TEX_RES = 1024
ARM_RES = 512


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def cached(raw, url):
    p = os.path.join(raw, url.rsplit('/', 1)[1])
    if not os.path.exists(p):
        print('  download', url, flush=True)
        data = get(url)
        with open(p, 'wb') as f:
            f.write(data)
    return p


def srgb_to_lin(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def read_hdr(path):
    d = open(path, 'rb').read()
    end = d.index(b'\n\n') + 2
    le = d.index(b'\n', end)
    dims = d[end:le].split()
    H, W = int(dims[1]), int(dims[3])
    pos = le + 1
    img = np.zeros((H, W, 4), np.uint8)
    for y in range(H):
        pos += 4  # scanline header (new RLE)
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


def save_jpg(arr01, path, q):
    Image.fromarray((np.clip(arr01, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=q, optimize=True, progressive=True)
    return os.path.getsize(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', required=True)
    ap.add_argument('--out', default='assets')
    a = ap.parse_args()
    os.makedirs(a.raw, exist_ok=True)
    tex_dir = os.path.join(a.out, 'tex'); sky_dir = os.path.join(a.out, 'sky')
    os.makedirs(tex_dir, exist_ok=True); os.makedirs(sky_dir, exist_ok=True)
    manifest = {'license': 'CC0 1.0 (Poly Haven)', 'materials': {}, 'sky': None}
    total = 0
    for slot, (aid, target, desat, why) in MATERIALS.items():
        print(slot, aid, flush=True)
        files = json.loads(get(f'{API}/files/{aid}'))
        info = json.loads(get(f'{API}/info/{aid}'))
        alb = np.asarray(Image.open(cached(a.raw, files['Diffuse']['1k']['jpg']['url'])).convert('RGB'), np.float32) / 255
        nor = Image.open(cached(a.raw, files['nor_gl']['1k']['jpg']['url'])).convert('RGB')
        arm = Image.open(cached(a.raw, files['arm']['1k']['jpg']['url'])).convert('RGB')
        lin = srgb_to_lin(alb)
        lum = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        lin = lin * (1 - desat) + lum[..., None] * desat
        before = float(lum.mean())
        lin = lin * (target / max(1e-4, float((lin @ np.array([0.2126, 0.7152, 0.0722])).mean())))
        if alb.shape[0] != TEX_RES:
            lin = np.asarray(Image.fromarray((lin_to_srgb(lin) * 255).astype(np.uint8)).resize((TEX_RES, TEX_RES), Image.LANCZOS), np.float32) / 255
            lin = srgb_to_lin(lin)
        s1 = save_jpg(lin_to_srgb(lin), os.path.join(tex_dir, f'{slot}_albedo.jpg'), 88)
        nor = nor.resize((TEX_RES, TEX_RES), Image.LANCZOS) if nor.size[0] != TEX_RES else nor
        nor.save(os.path.join(tex_dir, f'{slot}_normal.jpg'), quality=90, optimize=True, progressive=True)
        s2 = os.path.getsize(os.path.join(tex_dir, f'{slot}_normal.jpg'))
        arm_s = arm.resize((ARM_RES, ARM_RES), Image.LANCZOS)
        arm_s.save(os.path.join(tex_dir, f'{slot}_arm.jpg'), quality=92, optimize=True)
        s3 = os.path.getsize(os.path.join(tex_dir, f'{slot}_arm.jpg'))
        am = np.asarray(arm_s, np.float32).mean((0, 1)) / 255
        dims = info.get('dimensions') or [2000, 2000]
        manifest['materials'][slot] = {
            'id': aid, 'name': info.get('name'), 'authors': list((info.get('authors') or {}).keys()),
            'size_m': round(dims[0] / 1000, 3), 'albedo_mean_linear': target, 'albedo_before': round(before, 3),
            'arm_mean': [round(float(x), 3) for x in am], 'note': why,
            'url': f'https://polyhaven.com/a/{aid}',
        }
        total += s1 + s2 + s3
        print(f'  albedo {before:.3f} -> {target}  ARM mean AO/R/M {am.round(2)}  files {(s1 + s2 + s3) // 1024} KB', flush=True)

    sid, res = SKY
    print('sky', sid, flush=True)
    files = json.loads(get(f'{API}/files/{sid}'))
    info = json.loads(get(f'{API}/info/{sid}'))
    hdr = read_hdr(cached(a.raw, files['hdri'][res]['hdr']['url']))
    H, W = hdr.shape[:2]
    rows = int(round(H * (90 + SKY_BELOW) / 180))
    sky = hdr[:rows] / SKY_RANGE
    clipped = float((sky > 1).mean())
    rng = np.random.default_rng(1)
    enc = lin_to_srgb(sky) + (rng.random(sky.shape, dtype=np.float32) - 0.5) / 255  # dither against banding
    s = save_jpg(enc, os.path.join(sky_dir, 'dusk.jpg'), 88)
    lumrow = (hdr[: H // 2] @ np.array([0.2126, 0.7152, 0.0722])).mean(1)
    hz = hdr[int(H * 0.47):int(H * 0.5)].mean((0, 1))
    glow_row = hdr[int(H * 0.44):int(H * 0.49)] @ np.array([0.2126, 0.7152, 0.0722])
    glow_u = float(glow_row.mean(0).argmax()) / W
    manifest['sky'] = {
        'id': sid, 'name': info.get('name'), 'authors': list((info.get('authors') or {}).keys()),
        'file': 'sky/dusk.jpg', 'range': SKY_RANGE, 'below_deg': SKY_BELOW, 'width': W, 'rows': rows,
        'horizon_rgb': [round(float(x), 4) for x in hz], 'zenith_lum': round(float(lumrow[0]), 4),
        'glow_u': round(glow_u, 4), 'clipped_fraction': clipped, 'url': f'https://polyhaven.com/a/{sid}',
    }
    total += s
    print(f'  sky {W}x{rows} {s // 1024} KB, clipped {clipped:.5f}, horizon {hz.round(3)}, glow_u {glow_u:.3f}', flush=True)
    with open(os.path.join(a.out, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1, ensure_ascii=False)
    print('total', total // 1024, 'KB')


if __name__ == '__main__':
    sys.exit(main())
