/** leantest.ts aside tilt: how far traced edges are from the true ones when the front leans, with the code of ROOT */
import { traceGlasses } from '@/fit/glasses'
const { MM, outlineAt, wearing } = await import('/home/user/3DYou/tests/fit/spectacles.ts')
for (const pair of process.argv.slice(2)) {
  const [aside, tilt] = pair.split(':').map(Number), { input } = await wearing({ aside, front: { tilt } }), found = traceGlasses(input)
  if (!found) { console.log(pair, 'nothing'); continue }
  const list: number[] = []; for (let u = 14 * MM; u < 60 * MM; u += MM) for (let v = -34 * MM; v < 20 * MM; v += MM) if (Math.abs(outlineAt(u, v)) < 0.5 * MM) list.push(Math.abs(Math.max(found.frame(u, v), found.lens(u, v)) - outlineAt(u, v)) / MM)
  list.sort((a, b) => a - b); console.log((process.env.ROOT ?? '').split('/').pop(), pair, 'tilt', found.front.tilt.toFixed(3), 'roll', found.front.roll.toFixed(3), 'shift', (found.front.shift / MM).toFixed(1), 'depth', (found.front.depth / MM).toFixed(1), 'bend', found.front.bend.toFixed(2), 'outline usual', list[list.length >> 1].toFixed(2), 'most', list[Math.floor(list.length * 0.95)].toFixed(2))
}
