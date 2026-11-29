# VoidTV cards: the last step of the void room's pictures (see void.py). Licence: GPL-2.0-or-later (play/LICENSE).
# python finish.py <dir the PNGs are in>
# Adds the soft glow round the table's two lights, as light that spreads past its edge, and writes the .webp files beside this file.
import os, sys
import numpy as np
from PIL import Image, ImageFilter

src, out = sys.argv[1], os.path.dirname(os.path.abspath(__file__))


def blur(a, r):
    return np.stack([np.asarray(Image.fromarray(np.clip(a[..., i], 0, 255).astype('uint8')).filter(ImageFilter.GaussianBlur(r))).astype(float) for i in range(3)], -1)


Image.open(src + '/space.png').convert('RGB').save(out + '/void-space.webp', quality=90, method=6)
for name in ('table', 'table-tall'):
    im = np.asarray(Image.open(src + '/' + name + '.png').convert('RGBA')).astype(float)
    a = im[..., 3:] / 255
    rgb = im[..., :3] * a
    # Only the two lights glow: what is strongly coloured and bright, never the white shine on the rail.
    strong = (rgb.max(-1) > 170) & (rgb.max(-1) - rgb.min(-1) > 110)
    lights = np.where(strong[..., None], rgb, 0)
    k = im.shape[1] / (1290 if name == 'table-tall' else 2560)
    glow = blur(lights, 9 * k) * .55 + blur(lights, 30 * k) * .75
    made = 255 - (255 - rgb) * (255 - np.clip(glow, 0, 255)) / 255      # light added to light
    alpha = np.maximum(a[..., 0], np.clip(glow.max(-1) / 255, 0, 1))
    straight = np.where(alpha[..., None] > .002, made / np.maximum(alpha[..., None], .002), 0)
    res = np.dstack([np.clip(straight, 0, 255), alpha * 255]).round().astype('uint8')
    made = Image.fromarray(res, 'RGBA')
    if name == 'table':
        made = made.resize((1920, 1080), Image.LANCZOS)      # what a TV's browser draws; the upright one is a tablet's, at its own size
    made.save(out + '/void-' + name + '.webp', quality=84, method=6)      # the glow's see-through edge is kept whole: squeezed, it shows steps
for f in sorted(os.listdir(out)):
    if f.endswith('.webp'):
        print(f, '%d KB' % (os.path.getsize(out + '/' + f) // 1024), Image.open(out + '/' + f).size)
