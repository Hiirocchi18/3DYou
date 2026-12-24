/** teethrows.ts : rows of the teeth in the base mesh and in the drawn mesh, against lips and jaw */
import { readFileSync } from 'node:fs'
import { averageShape } from '@/body/BodyModel'
import { readPack } from '@/core/pack'
import { loadBody } from './lib'
const model = await loadBody(), rest = model.shape(averageShape()), jaw = model.express(rest.slice(), { jawOpen: 1 } as any)
const list = Array.from({ length: 15128 - 14998 }, (_, i) => 14998 + i), y = (v: number) => rest[v * 3 + 1] * 1000, z = (v: number) => rest[v * 3 + 2] * 1000, x = (v: number) => rest[v * 3] * 1000
const moves = list.map((v) => ({ v, y: y(v), z: z(v), x: x(v), d: (jaw[v * 3 + 1] - rest[v * 3 + 1]) * 1000, dz: (jaw[v * 3 + 2] - rest[v * 3 + 2]) * 1000 }))
const lower = moves.filter((m) => m.d < -2), upper = moves.filter((m) => m.d >= -2)
for (const [n, l] of [['upper', upper], ['lower', lower]] as const) console.log(n, l.length, 'ids', Math.min(...l.map((m) => m.v)), Math.max(...l.map((m) => m.v)), 'y', Math.min(...l.map((m) => m.y)).toFixed(1), Math.max(...l.map((m) => m.y)).toFixed(1), 'z', Math.min(...l.map((m) => m.z)).toFixed(1), Math.max(...l.map((m) => m.z)).toFixed(1), 'jaw moves', Math.min(...l.map((m) => m.d)).toFixed(1), Math.max(...l.map((m) => m.d)).toFixed(1))
for (const m of moves.filter((m) => Math.abs(m.x) < 6 && m.z > 136)) console.log(m.v, 'x', m.x.toFixed(1), 'y', m.y.toFixed(1), 'z', m.z.toFixed(1), 'jaw', m.d.toFixed(1), m.dz.toFixed(1))
const pack = await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/head/head.pack')) as any), A = pack.arrays as any, ids = A['teeth.ids'], w = A['teeth.weights'], off = A['teeth.offsets'], scale = pack.data.parts.teeth.scale
console.log('scale', JSON.stringify(scale), 'bound to', Math.min(...ids), Math.max(...ids), 'vertices', ids.length / 3)
const place = (p: Float32Array) => { const s = scale.map((a: any, c: number) => a ? Math.abs(rest[a.a * 3 + c] - rest[a.b * 3 + c]) / a.size : 1); return Float32Array.from(off, (o: number, i: number) => { const k = i - (i % 3), c = i % 3; return w[k] * p[ids[k] * 3 + c] + w[k + 1] * p[ids[k + 1] * 3 + c] + w[k + 2] * p[ids[k + 2] * 3 + c] + o * s[c] }) }
const T = place(rest), J = place(jaw), front: any[] = []
for (let i = 0; i < T.length / 3; i++) front.push({ i, x: T[i * 3] * 1000, y: T[i * 3 + 1] * 1000, z: T[i * 3 + 2] * 1000, d: (J[i * 3 + 1] - T[i * 3 + 1]) * 1000 })
const F = front.filter((f) => Math.abs(f.x) < 7 && f.z > 135), up = F.filter((f) => f.d > -4), lo = F.filter((f) => f.d <= -4)
const show = (n: string, l: any[]) => console.log(n, l.length, 'y', Math.min(...l.map((f) => f.y)).toFixed(1), Math.max(...l.map((f) => f.y)).toFixed(1), 'z', Math.min(...l.map((f) => f.z)).toFixed(1), Math.max(...l.map((f) => f.z)).toFixed(1), 'jaw', Math.min(...l.map((f) => f.d)).toFixed(1), Math.max(...l.map((f) => f.d)).toFixed(1))
show('drawn upper', up); show('drawn lower', lo)
{ const lo2 = front.filter((f) => Math.abs(f.x) < 7 && f.d < -4), z1 = Math.max(...lo2.map((f) => f.z)), near = lo2.filter((f) => f.z > z1 - 4); show('drawn lower front', near); const top = near.reduce((a, f) => (f.y > a.y ? f : a)); console.log('edge of the lower row', top)
const up2 = up.reduce((a, f) => (f.y < a.y ? f : a)); console.log('edge of the upper row', up2, 'front of upper crown z', Math.max(...up.filter((f) => f.y < up2.y + 6).map((f) => f.z)).toFixed(1))
for (const u of ['mouthLowerDownLeft', 'mouthUpperUpLeft', 'mouthFunnel', 'mouthPucker', 'mouthClose', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthPressLeft', 'mouthSmileLeft', 'jawForward', 'mouthStretchLeft']) { const q = model.express(rest.slice(), { [u]: 1 } as any), d = (v: number) => [0, 1, 2].map((c) => ((q[v * 3 + c] - rest[v * 3 + c]) * 1000).toFixed(1)).join(' '); console.log(u.padEnd(20), 'upper rim', d(520), '| lower rim', d(523), '| lower teeth', d(15010)) } }
