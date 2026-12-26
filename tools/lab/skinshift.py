"""skinshift.py gallery: colour of the lit half of each face in the photo's light and in the studio (Lab), and what the scan calls its skin"""
import cv2, numpy as np, glob, sys, os, json
S = '/tmp/claude-0/s/339152170138/scratchpad/'
g = sys.argv[1]
for f in sorted(glob.glob(f'{S}build/gallery/{g}/raw/*_face_photo.png')):
    key = os.path.basename(f)[:3]
    a, b = cv2.imread(f), cv2.imread(f.replace('_photo.png', '_studio.png'))
    if b is None or a.shape != b.shape: continue
    la, lb = [cv2.cvtColor(np.float32(x) / 255, cv2.COLOR_BGR2LAB) for x in (a, b)]
    # skin: hue of skin in both pictures, near the middle
    h, w = a.shape[:2]
    y, x = np.mgrid[:h, :w]
    mid = (np.abs(x / w - .5) < .22) & (np.abs(y / h - .47) < .2)
    def skin(l): return (l[..., 1] > 4) & (l[..., 2] > 4) & (l[..., 0] > 25) & (np.arctan2(l[..., 2], l[..., 1]) > .35)
    m = mid & skin(la) & skin(lb)
    if m.sum() < 2000: print(key, 'too little skin', m.sum()); continue
    # the lighter half of it
    t = m & (la[..., 0] > np.median(la[..., 0][m])); u = m & (lb[..., 0] > np.median(lb[..., 0][m]))
    A, B = np.median(la[t], 0), np.median(lb[u], 0)
    print(key, 'photo L %.0f a %.0f b %.0f' % tuple(A), '| studio L %.0f a %.0f b %.0f' % tuple(B), '| hue %.0f -> %.0f' % tuple(np.degrees(np.arctan2(v[2], v[1])) for v in (A, B)), '| chroma %.0f -> %.0f' % tuple(np.hypot(v[1], v[2]) for v in (A, B)))
