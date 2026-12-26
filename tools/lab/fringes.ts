// fringes.ts keys...: where the background shines through at the edge of a person (fringe_<key>.png: red), share of the inside that it takes, and the time
import { fringeOf } from '@/bake/fringe'
import { distanceTo } from '@/core/image'
import { loadReading, png, S } from './lib'
for (const key of process.argv.slice(2)) {
  const r = await loadReading(key)
  const parts: Uint8ClampedArray[] = []
  for (const name of ['body', 'head'] as const) {
    const v = r[name]
    const border = distanceTo({ ...v.matte, data: v.matte.data.map((a) => 1 - a) }, 0.5)
    const t0 = performance.now()
    const f = fringeOf(v, border)
    const ms = performance.now() - t0
    let [inside, lost, edge] = [0, 0, 0]
    const unit = v.size / (2 * v.crop.half)
    for (let i = 0; i < f.data.length; i++) if (border.data[i] > 0) { inside++; lost += f.data[i]; if (border.data[i] <= 4 * unit) edge++ }
    console.log(key, name, 'size', v.size, 'unit', unit.toFixed(2), 'lost', ((100 * lost) / inside).toFixed(2) + ' % of all,', ((100 * lost) / edge).toFixed(0) + ' % of the outermost four pixels', ms.toFixed(0), 'ms')
    const out = new Uint8ClampedArray(v.size * v.size * 3)
    for (let i = 0; i < f.data.length; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = v.image.data[i * 4 + c] * (1 - f.data[i]) + [255, 0, 0][c] * f.data[i]
    png(`${S}/lab/fringe_${key}_${name}.png`, v.size, v.size, out)
  }
}
