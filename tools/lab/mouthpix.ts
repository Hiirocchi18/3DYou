/** mouthpix.ts keys... : what the photo shows from the upper to the lower lip, in the middle of the mouth. Luminance, red/green, blue/green against the skin of the cheeks. */
import { settleLips } from '@/fit/lips'
import { byteToLinear, luminance } from '@/core/image'
import { loadReading } from './lib'
import { raw } from './stage'
for (const key of process.argv.slice(2)) {
  const r = (await loadReading(key)) as any, image = raw(key), detail = { x: 0, y: 0, scale: 1, image }, face = settleLips(r.face, detail as any), f = face.points, at = (id: number) => [f[id * 3], f[id * 3 + 1]]
  const px = (x: number, y: number) => { x -= 0.5; y -= 0.5; const [i, j] = [Math.floor(x), Math.floor(y)], [u, v] = [x - i, y - j]; return [0, 1, 2].map((c) => { const g = (a: number, b: number) => byteToLinear(image.data[(Math.min(image.height - 1, b) * image.width + Math.min(image.width - 1, a)) * 4 + c]); return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v }) }
  const UP = [81, 82, 13, 312, 311], LOW = [178, 87, 14, 317, 402], cheek = [50, 280, 205, 425].map((i) => px(at(i)[0], at(i)[1])), skin = [0, 1, 2].map((c) => cheek.map((v) => v[c]).sort((a, b) => a - b)[2])
  const width = Math.hypot(at(78)[0] - at(308)[0], at(78)[1] - at(308)[1]), gap = Math.hypot(at(13)[0] - at(14)[0], at(13)[1] - at(14)[1])
  console.log(`\n${key} width ${width.toFixed(1)} px, gap ${gap.toFixed(1)} px = ${((gap / width) * 50).toFixed(1)} mm, jawOpen ${(face.expression as any).jawOpen?.toFixed(2)} (read ${(r.face.expression as any).jawOpen?.toFixed(2)}), skin ${skin.map((v) => v.toFixed(3))}`)
  if (gap < 1.5) continue
  const lines: string[][] = [[], [], []]
  for (let t = -0.4; t <= 1.41; t += Math.max(0.1, 0.5 / gap)) { const sum = [0, 0, 0]; UP.forEach((u, k) => { const [a, b] = [at(u), at(LOW[k])]; px(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t).forEach((v, c) => (sum[c] += v / 5)) })
    lines[0].push(t.toFixed(1).padStart(5)); lines[1].push((luminance(sum[0], sum[1], sum[2]) / luminance(skin[0], skin[1], skin[2])).toFixed(2).padStart(5)); lines[2].push((sum[0] / sum[1] / (skin[0] / skin[1])).toFixed(2).padStart(5)) }
  console.log('  t  ', lines[0].join('')); console.log('  lum', lines[1].join('')); console.log('  r/g', lines[2].join(''))
}
