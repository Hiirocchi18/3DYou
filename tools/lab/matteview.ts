/** matteview.ts key…: photo crop of the body view with the matte, classes and pose marks drawn (lab/mv_<key>.png) */
import { loadReading, png, S } from './lib'
for (const key of process.argv.slice(2)) {
  const r = await loadReading(key), v = r.body, n = v.size, k = Math.max(1, Math.round(n / 512)), w = Math.floor(n / k), out = new Uint8Array(w * 3 * w * 3)
  const px = (X: number, Y: number, c: number[]) => { if (X >= 0 && Y >= 0 && X < w * 3 && Y < w) for (let j = 0; j < 3; j++) out[(Y * w * 3 + X) * 3 + j] = c[j] }
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const i = y * k * n + x * k, a = v.matte.data[i], rgb = [0, 1, 2].map((c) => v.image.data[i * 4 + c])
    px(x, y, rgb.map((c) => Math.min(255, c * 1.6 + 12))); px(w + x, y, rgb.map((c, j) => (c * 1.6 + 12) * a + [60, 200, 90][j] * (1 - a)))
    const C = v.classes as any, f = [C.clothes.data[i], C.bodySkin.data[i] + C.faceSkin.data[i], C.hair.data[i], C.other.data[i]]; px(2 * w + x, y, [255 * f[1] + 80 * f[0] + 255 * f[3], 80 * f[0] + 160 * f[1] + 255 * f[3], 200 * f[0] + 200 * f[2]])
  }
  const at = (x: number, y: number) => [((x - v.crop.cx) / v.crop.half + 1) * w / 2, ((y - v.crop.cy) / v.crop.half + 1) * w / 2]
  const names = 'nose,,,,,,,ear_l,ear_r,,,shoulder_l,shoulder_r,elbow_l,elbow_r,wrist_l,wrist_r,little_l,little_r,fore_l,fore_r,thumb_l,thumb_r,hip_l,hip_r,knee_l,knee_r,ankle_l,ankle_r,heel_l,heel_r,toe_l,toe_r'.split(',')
  console.log(key, r.width, r.height, 'crop', JSON.stringify(v.crop), 'hands', !!r.hands.l, !!r.hands.r)
  r.pose.forEach((p: any, i: number) => { if (!names[i]) return; const [X, Y] = at(p.x, p.y); console.log('  ', names[i].padEnd(11), p.x.toFixed(0), p.y.toFixed(0), 'z', p.z?.toFixed(2), 'seen', p.visibility?.toFixed(2), p.presence?.toFixed(2) ?? ''); for (let d = -5; d <= 5; d++) for (const o of [0, 1]) { const c = i % 2 ? [255, 60, 60] : [60, 160, 255]; px(Math.round(X + d), Math.round(Y) + o, c); px(Math.round(X) + o, Math.round(Y + d), c) } })
  png(`${S}/lab/mv_${key}.png`, w * 3, w, out, 3)
}
