#!/usr/bin/env python3
"""Pack the surface detail textures (data/tex/) from Poly Haven CC0 scans.

  python3 tools/pack_textures.py <folder with the downloaded 1k JPGs>

Download each set's 1k diffuse and OpenGL normal JPG from Poly Haven (CC0), e.g.
https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sparse_grass/sparse_grass_diff_1k.jpg and ..._nor_gl_1k.jpg:
sparse_grass, red_laterite_soil_stones, aerial_asphalt_01, concrete_pavement, white_plaster_rough_01,
concrete_floor_worn_001. Only luminance detail is kept (mean 0.5, so x2 in the shader keeps a surface's colour);
normals keep x and y, two sets per file. See src/textures.js for how the game reads them.
"""
import os, sys
import numpy as np
from PIL import Image

SRC = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'tex')
GROUND = ['sparse_grass', 'red_laterite_soil_stones', 'aerial_asphalt_01', 'concrete_pavement']
WALL = ['white_plaster_rough_01', 'concrete_floor_worn_001']


def load(n, m):
    return np.asarray(Image.open(os.path.join(SRC, f'{n}_{m}_1k.jpg')).convert('RGB')).astype(np.float32) / 255


def detail(n):
    lum = load(n, 'diff') @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    return np.clip(lum / lum.mean() * 0.5, 0, 1)


def nxy(n):
    a = load(n, 'nor_gl')
    return a[..., 0], a[..., 1]


def save(chs, name, size, q):
    img = (np.clip(np.stack(chs, -1), 0, 1) * 255 + 0.5).astype(np.uint8)
    os.makedirs(os.path.join(OUT, str(size)), exist_ok=True)
    im = Image.fromarray(img, 'RGBA' if img.shape[-1] == 4 else 'RGB').resize((size, size), Image.LANCZOS)
    im.save(os.path.join(OUT, str(size), f'{name}.webp'), quality=q, alpha_quality=q, method=6)


if __name__ == '__main__':
    gd = [detail(n) for n in GROUND]
    save(gd, 'ground_detail', 1024, 50); save(gd, 'ground_detail', 512, 60)
    a, b = nxy(GROUND[0]), nxy(GROUND[1]); save([a[0], a[1], b[0], b[1]], 'ground_normal_a', 512, 55)
    a, b = nxy(GROUND[2]), nxy(GROUND[3]); save([a[0], a[1], b[0], b[1]], 'ground_normal_b', 512, 55)
    dp, dr = detail(WALL[0]), detail(WALL[1]); wd = [dp, dr, np.full_like(dp, 0.5)]
    save(wd, 'wall_detail', 1024, 62); save(wd, 'wall_detail', 512, 62)
    a, b = nxy(WALL[0]), nxy(WALL[1]); save([a[0], a[1], b[0], b[1]], 'wall_normal', 512, 70)
