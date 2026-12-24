import { loadBody } from './lib'
import { averageShape } from '@/body/BodyModel'
const m = await loadBody(), p = m.shape(averageShape())
for (const v of [132, 227, 343, 12001, 5402, 12364, 5767, 12161, 5564]) console.log(v, [0, 1, 2].map((c) => (p[v * 3 + c] * 1000).toFixed(1)).join(' '))
for (const s of ['l', 'r'] as const) { const c = [0, 0, 0], l = m.jointVertices[`eye_${s}`]; for (const v of l) for (let k = 0; k < 3; k++) c[k] += p[v * 3 + k] / l.length; console.log('eye', s, c.map((v) => (v * 1000).toFixed(1)).join(' ')) }
