/** mouthpix2.ts key : srgb of the pixels down the middle columns of the opening */
import { settleLips } from '@/fit/lips'
import { loadReading } from './lib'
import { raw } from './stage'
for (const key of process.argv.slice(2)) { const r = (await loadReading(key)) as any, image = raw(key), f = settleLips(r.face, { x: 0, y: 0, scale: 1, image } as any), at = (i: number) => [f.points[i * 3], f.points[i * 3 + 1]]
  for (const [u, l] of [[82, 87], [13, 14], [312, 317]]) { const [a, b] = [at(u), at(l)]; console.log(key, Array.from({ length: Math.ceil(b[1] - a[1]) + 3 }, (_, i) => { const y = Math.round(a[1] - 1 + i), x = Math.round((a[0] + b[0]) / 2), o = (y * image.width + x) * 4; return [...image.data.slice(o, o + 3)].join(',') }).join(' | ')) } }
