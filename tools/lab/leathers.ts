/** leathers.ts keys...: whether shoes were taken for skin (ROOT = a snapshot that prints LEATHER in src/photo/leather.ts) */
import { leatherIn } from '@/photo/leather'
import { pixelsPerMetre } from '@/photo/scale'
import { png, S, storedReading } from './lib'
for (const key of process.argv.slice(2)) {
  const r = await storedReading(key)
  console.log(key)
  const c = leatherIn(r.body, r.pose, pixelsPerMetre(r.pose))
  if (!c) continue
  const n = r.body.size, out = new Uint8ClampedArray(n * n * 3)
  for (let i = 0; i < n * n; i++) { const m = r.body.classes.bodySkin.data[i] - c.bodySkin.data[i]; for (let k = 0; k < 3; k++) out[i * 3 + k] = r.body.image.data[i * 4 + k] * (1 - 0.7 * m) + (k === 1 ? 255 * 0.7 * m : 0) }
  png(`${S}/lab/leather_${key}.png`, n, n, out); console.log('  mended')
}
