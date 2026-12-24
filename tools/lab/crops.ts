/** crops.ts keys... : crops_<key>.json with the places of mouth, eyes and face in the photo, as shares of it, for near.cjs and near.py */
import { writeFileSync } from 'node:fs'
import { loadReading, S } from './lib'
import { raw } from './stage'
for (const key of process.argv.slice(2)) {
  const r = (await loadReading(key)) as any, { width: w, height: h } = raw(key), f = r.face.points, at = (id: number) => [f[id * 3], f[id * 3 + 1]]
  const box = (ids: number[], more: number, aspect: number, W: number) => {
    const [xs, ys] = [0, 1].map((c) => ids.map((i) => at(i)[c])), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
    let bw = (Math.max(...xs) - Math.min(...xs)) * more, bh = (Math.max(...ys) - Math.min(...ys)) * more
    if (bw / bh < aspect) bw = bh * aspect; else bh = bw / aspect
    return { crop: [(cx - bw / 2) / w, (cy - bh / 2) / h, (cx + bw / 2) / w, (cy + bh / 2) / h], size: [W, Math.round(W / aspect)] }
  }
  const out = {
    mouth: box([61, 291, 0, 17], 1.35, 1.6, 480),
    eyes: box([33, 133, 263, 362, 159, 145, 386, 374], 1.25, 3.2, 720),
    eyer: box([33, 133, 159, 145], 1.7, 1.6, 420), eyel: box([263, 362, 386, 374], 1.7, 1.6, 420),
    face: box([10, 152, 234, 454], 1.15, 0.85, 460),
  }
  writeFileSync(`${S}/lab/crops_${key}.json`, JSON.stringify(out)); console.log(key, w, h, 'mouth px', ((out.mouth.crop[2] - out.mouth.crop[0]) * w).toFixed(0))
}
