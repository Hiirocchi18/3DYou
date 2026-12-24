/** trace.ts key 'dx,dy;dx,dy' : mean values of all steps for the texels that show places of the photo, in mm from the middle between the irises. Needs body_<key>.bin and facedebug.sh */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { linear } from '@/bake/texels'
import { loadReading, S } from './lib'
const [key, spec, name = 'pt'] = process.argv.slice(2), r = (await loadReading(key)) as any, f = r.face.points, mid = [0, 1].map((c) => (f[468 * 3 + c] + f[473 * 3 + c]) / 2), unit = Math.hypot(f[468 * 3] - f[473 * 3], f[468 * 3 + 1] - f[473 * 3 + 1]) / 63
const spots = spec.split(';').map((s) => s.split(',').map((v, c) => mid[c] + +v * unit)), seen: Map<number, any>[] = spots.map(() => new Map()), even = new Map<number, any>()
;(globalThis as any).ON_TEXEL = (pixel: number, at: number[], v: any) => spots.forEach(([x, y], i) => { if (Math.hypot(at[0] - x, at[1] - y) < 1.2) seen[i].set(pixel, v) })
;(globalThis as any).ON_EVEN = (pixel: number, v: any) => { if (seen.some((m) => m.has(pixel))) even.set(pixel, v) }
process.argv = [process.argv[0], process.argv[1], key]
await import('./skin')
const { scan } = deserialize(readFileSync(`${S}/lab/${process.env.NAME ?? name}_${key}.bin`)) as any, map = scan.body.color, mean = (list: any[], k: string) => { const v = list.map((o) => o[k]); return Array.isArray(v[0]) ? v[0].map((_: number, c: number) => (v.reduce((s, a) => s + a[c], 0) / v.length).toFixed(3)).join(' ') : (v.reduce((s, a) => s + a, 0) / v.length).toFixed(3) }
spots.forEach((p, i) => { const a = [...seen[i].values()], e = [...seen[i].keys()].map((k) => even.get(k)).filter(Boolean); console.log(`\n[${spec.split(';')[i]}] pixel ${p.map((v) => v.toFixed(0))} texels ${a.length}`); if (!a.length) return; console.log(Object.keys(a[0]).map((k) => `${k} ${mean(a, k)}`).join(' | ')); if (e.length) console.log(Object.keys(e[0]).map((k) => `${k} ${mean(e, k)}`).join(' | '))
  const end = [...seen[i].keys()].map((k) => [0, 1, 2].map((c) => linear[map.data[k * 4 + c]])); console.log('final', [0, 1, 2].map((c) => (end.reduce((s, v) => s + v[c], 0) / end.length).toFixed(3)).join(' ')) })
