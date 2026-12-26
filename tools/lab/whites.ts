/** whites.ts keys...: with the light as estimated, how bright (own colour, strongest channel) the brightest cloth would be: percentiles of all cloth, of the brightest cluster; and the depth of the skin */
import { byteToLinear, linearToLab } from '@/core/image'
import { least, lightOn, shade } from '@/bake/light'
import { loadReading } from './lib'
for (const key of process.argv.slice(2)) try {
  const r = (await loadReading(key)) as any, view = r.body, mask = view.matte, t = performance.now(), m = lightOn(view, mask, null), L = (c: any) => linearToLab(c[0], c[1], c[2])[0]
  const { size, normals: map, classes, image } = view, weakest = least(m.light), lit = [0, 0, 0], own: number[] = [], raws: number[] = [], burnt: number[] = []
  for (let y = 0; y < size; y += 3) for (let x = 0; x < size; x += 3) {
    const i = y * size + x; if (mask.data[i] < 0.95 || map.data[i * 3 + 2] < 0.15 || classes.clothes.data[i] < 0.85) continue
    const rgb = [0, 1, 2].map((c) => byteToLinear(image.data[i * 4 + c])); shade(m.light, map.data[i * 3], map.data[i * 3 + 1], map.data[i * 3 + 2], lit)
    own.push(Math.max(...rgb.map((v, c) => v / Math.max(weakest, lit[c])))); raws.push(Math.max(...rgb)); burnt.push(Math.min(...rgb) > 0.88 ? 1 : 0)
  }
  own.sort((a, b) => a - b); raws.sort((a, b) => a - b); const p = (l: number[], q: number) => (l.length ? l[Math.min(l.length - 1, Math.floor(q * l.length))].toFixed(2) : '-')
  console.log(key, 'skin L', L(m.albedo[0]).toFixed(0), '| cloth', own.length, 'own p50/80/90/95/98', [0.5, 0.8, 0.9, 0.95, 0.98].map((q) => p(own, q)).join(' '), '| photo p95', p(raws, 0.95), 'burnt', (burnt.reduce((a, b) => a + b, 0) / Math.max(1, burnt.length)).toFixed(2), '| clusters', m.albedo.slice(1).map((c: any) => Math.max(...c).toFixed(2)).join(' '), `${(performance.now() - t).toFixed(0)} ms`)
} catch (e: any) { console.log(key, String(e.message).slice(0, 80)) }
