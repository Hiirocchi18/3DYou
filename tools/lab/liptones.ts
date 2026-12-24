import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { hueOf } from '@/bake/shadows'
import { luminance } from '@/core/image'
for (const key of process.argv.slice(2)) {
  const { scan } = deserialize(readFileSync(`${process.env.S ?? '/tmp/claude-0/s/339152170138/scratchpad'}/lab/${process.env.NAME ?? 'pc'}_${key}.bin`))
  const { skin, lips, brows, hair } = scan.tones
  const rel = (a: number[]) => { const [w, r] = hueOf(a), [w0, r0] = hueOf(skin); return `L ${Math.log(luminance(a[0], a[1], a[2]) / luminance(skin[0], skin[1], skin[2])).toFixed(2)} warm ${(w - w0).toFixed(2)} rosy ${(r - r0).toFixed(2)}` }
  console.log(key, 'skin', skin.map((v: number) => v.toFixed(3)).join(' '), '| lips', lips.map((v: number) => v.toFixed(3)).join(' '), rel(lips), '| brows', rel(brows), '| hair', rel(hair))
}
