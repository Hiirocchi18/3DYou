"""mkraw.py keys...: raw/<key>.bin (width, height, RGBA) of photos in photos/real, turned as their EXIF says."""
import sys, glob, struct
from PIL import Image, ImageOps
Image.MAX_IMAGE_PIXELS = 60_000_000
S = '/tmp/claude-0/s/339152170138/scratchpad'
for key in sys.argv[1:]:
    path = glob.glob(f'{S}/photos/real/{key}_*.jpg')[0]
    im = ImageOps.exif_transpose(Image.open(path)).convert('RGBA')
    open(f'{S}/lab/raw/{key}.bin', 'wb').write(struct.pack('<II', *im.size) + im.tobytes())
    print(key, im.size)
