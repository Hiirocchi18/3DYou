/** hues.ts keys...: the hue that large irises show in their calm places (irisHue), per eye, against what counted before */
import { byteToLinear } from '@/core/image'
import { OPENINGS } from '@/fit/skin'
import { blackOf } from '@/photo/black'
import { irisHue, lightEyes, unmixEye } from '@/scan/unmix'
import { loadReading } from './lib'
import { raw } from './stage'
const srgb = (c: any) => [...c].map((v: number) => Math.round(255 * Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))).join(',')
for (const key of process.argv.slice(2)) try {
  const reading = await loadReading(key), image = raw(key); if (!reading.face) { console.log(key, 'no face'); continue }
  const points = reading.face.points, veil = blackOf(image as any)
  const at = (id: number): [number, number] => [points[id * 3], points[id * 3 + 1]], px = (i: number, j: number, c: number) => byteToLinear(image.data[(Math.max(0, Math.min(image.height - 1, j)) * image.width + Math.max(0, Math.min(image.width - 1, i))) * 4 + c])
  const colour = (x: number, y: number) => { const [i, j] = [Math.floor(x - 0.5), Math.floor(y - 0.5)], [u, v] = [x - 0.5 - i, y - 0.5 - j]; return [0, 1, 2].map((c) => Math.max(0, (px(i, j, c) * (1 - u) + px(i + 1, j, c) * u) * (1 - v) + (px(i, j + 1, c) * (1 - u) + px(i + 1, j + 1, c) * u) * v - veil[c])) as any }
  const out = [{ centre: 468, sides: [469, 471], opening: OPENINGS[0] }, { centre: 473, sides: [474, 476], opening: OPENINGS[1] }].map(({ centre, sides, opening }) => {
    const [a, b] = sides.map(at), radius = Math.hypot(a[0] - b[0], a[1] - b[1]) / 2
    const e = unmixEye(colour, { opening: (opening as number[]).map(at), iris: at(centre), radius }, { white: [0.29, 0.24, 0.2] as any, iris: [0.05, 0.02, 0.008] as any, pupil: [0.002, 0.002, 0.002] as any })
    const h = e.calm && irisHue(e.calm, e.white)
    return `r ${radius.toFixed(1)} white ${srgb(e.white)} calm ${e.calm ? srgb(e.calm) : '-'} ${h ? `red ${h.red.toFixed(2)} blue ${h.blue.toFixed(2)} cool ${h.cool.toFixed(2)}` : ''} (before ${lightEyes(e.iris, e.white).toFixed(2)})`
  })
  console.log(key, out.join(' | '))
} catch (e: any) { console.log(key, e.message) }
